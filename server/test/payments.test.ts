import { unzipSync } from "fflate";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { openDb } from "../src/db.js";
import type { DB } from "../src/db-types.js";
import { saveOcrRead } from "../src/payments.js";

const DATE = "2026-12-04";
const at = (hhmm: string, date = DATE) => new Date(`${date}T${hhmm}:00+07:00`);
let clock = at("08:00");
let app: ReturnType<typeof createApp>;
let db: DB;

const H = (u: string) => ({ "X-Dev-User": u, "X-Dev-Name": u });
async function json(user: string, method: string, path: string, body?: unknown) {
  const res = await app.request(path, {
    method,
    headers: { ...H(user), "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json()) as any };
}

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);
/** Every screenshot is different (the server rejects the same image twice). */
let imgSeq = 0;
const newImage = () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ++imgSeq & 0xff, imgSeq >> 8, 3, 4, 0xff, 0xd9]);
let codeSeq = 0;
const newCode = () => `TCBNVTEST${String(++codeSeq).padStart(3, "0")}`;

async function upload(user: string, orderId: number, fields: Record<string, string | number>, image = newImage()) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
  fd.append("image", new File([image], "v.jpg", { type: "image/jpeg" }));
  const res = await app.request(`/api/orders/${orderId}/payments`, { method: "POST", headers: H(user), body: fd });
  return { status: res.status, data: (await res.json()) as any };
}
const voucher = (denomination: number, extra: Record<string, string | number> = {}) => ({
  type: "voucher",
  voucherCode: newCode(),
  denomination,
  usesCount: 1,
  ocrRestaurantName: "Quán A - Vincom Mega Mall Ocean Park",
  ocrUsedAt: `11:30 04/12/2026`,
  ...extra,
});

/** Admin + 2 restaurants; u1 orders 70k at A, u2 orders 50k at A, u3 orders 50k at B. Clock ends at 11:00 (locked). */
async function setup() {
  await json("admin", "GET", "/api/me");
  const a = await json("admin", "POST", "/api/admin/restaurants", { name: "Quán A", voucherName: "Quán A - Vincom" });
  const b = await json("admin", "POST", "/api/admin/restaurants", { name: "Quán B" });
  const a70 = await json("admin", "POST", `/api/admin/restaurants/${a.data.id}/menu-items`, { name: "Cơm 70", price: 70000 });
  const a50 = await json("admin", "POST", `/api/admin/restaurants/${a.data.id}/menu-items`, { name: "Cơm 50", price: 50000 });
  const b50 = await json("admin", "POST", `/api/admin/restaurants/${b.data.id}/menu-items`, { name: "Bún 50", price: 50000 });
  const round = await json("admin", "POST", "/api/admin/rounds", { date: DATE, restaurantIds: [a.data.id, b.data.id] });
  clock = at("10:00");
  const o1 = await json("u1", "PUT", `/api/rounds/${round.data.id}/orders/${a.data.id}`, { items: [{ menuItemId: a70.data.id, quantity: 1 }] });
  const o2 = await json("u2", "PUT", `/api/rounds/${round.data.id}/orders/${a.data.id}`, { items: [{ menuItemId: a50.data.id, quantity: 1 }] });
  const o3 = await json("u3", "PUT", `/api/rounds/${round.data.id}/orders/${b.data.id}`, { items: [{ menuItemId: b50.data.id, quantity: 1 }] });
  clock = at("11:00");
  return { roundId: round.data.id as number, A: a.data.id as number, B: b.data.id as number, o1: o1.data.id, o2: o2.data.id, o3: o3.data.id };
}

beforeEach(() => {
  clock = at("08:00");
  codeSeq = 0;
  db = openDb(":memory:");
  app = createApp({
    db,
    devAuth: true,
    signingSecret: "test-secret",
    now: () => clock,
    verifyToken: async () => {
      throw new Error("no tokens");
    },
  });
});

describe("submitting vouchers", () => {
  it("is only allowed after orders are locked", async () => {
    const s = await setup();
    clock = at("10:20");
    const r = await upload("u1", s.o1, voucher(50000));
    expect(r.status).toBe(409);
    expect(r.data.error.code).toBe("not_yet");
  });

  it("sums 50k + 10k×2 to exactly cover a 70k order", async () => {
    const s = await setup();
    expect((await upload("u1", s.o1, voucher(50000))).status).toBe(201);
    let today = await json("u1", "GET", "/api/today");
    expect(today.data.myOrders[0].payment).toMatchObject({ total: 70000, paid: 50000, diff: -20000, status: "short" });
    const r = await upload("u1", s.o1, voucher(10000, { usesCount: 2 }));
    expect(r.data.amount).toBe(20000);
    today = await json("u1", "GET", "/api/today");
    expect(today.data.myOrders[0].payment).toMatchObject({ paid: 70000, diff: 0, status: "exact" });
  });

  it("marks overpayment as over (not refunded)", async () => {
    const s = await setup();
    await upload("u2", s.o2, voucher(50000));
    await upload("u2", s.o2, voucher(10000));
    const today = await json("u2", "GET", "/api/today");
    expect(today.data.myOrders[0].payment).toMatchObject({ status: "over", diff: 10000 });
  });

  it("rejects a voucher code that was already submitted", async () => {
    const s = await setup();
    const v = voucher(50000);
    expect((await upload("u1", s.o1, v)).status).toBe(201);
    const dup = await upload("u2", s.o2, v);
    expect(dup.status).toBe(409);
    expect(dup.data.error.code).toBe("duplicate_voucher");
  });

  it("accepts another use of a multi-use 10k voucher (same code, different time) and flags it", async () => {
    const s = await setup();
    const code = newCode();
    const first = await upload("u1", s.o1, voucher(10000, { voucherCode: code, ocrUsedAt: "15:56 04/12/2026" }));
    expect(first.status).toBe(201);
    expect(first.data.flags).not.toContain("code_reused");
    // second use of the same voucher a minute later (another screenshot)
    const second = await upload("u2", s.o2, voucher(10000, { voucherCode: code, ocrUsedAt: "15:57  04/12/2026" }));
    expect(second.status).toBe(201);
    expect(second.data.flags).toContain("code_reused");
    // the same screenshot again (same time, spacing differs) is still a duplicate
    const again = await upload("u1", s.o1, voucher(10000, { voucherCode: code, ocrUsedAt: "15:57 4/12/2026" }));
    expect(again.status).toBe(409);
    expect(again.data.error.message).toContain("dùng lúc");
    // only the date, no time: we cannot tell the uses apart → ask for it
    const noTime = await upload("u1", s.o1, voucher(10000, { voucherCode: code, ocrUsedAt: "04/12/2026" }));
    expect(noTime.status).toBe(409);
    expect(noTime.data.error.message).toContain("Thời gian sử dụng");
  });

  it("rejects the same screenshot sent twice, even with edited fields", async () => {
    const s = await setup();
    const shot = newImage();
    expect((await upload("u1", s.o1, voucher(10000, { ocrUsedAt: "15:56 04/12/2026" }), shot)).status).toBe(201);
    // same image file, the code and time typed differently
    const again = await upload("u2", s.o2, voucher(10000, { ocrUsedAt: "15:58 04/12/2026" }), shot);
    expect(again.status).toBe(409);
    expect(again.data.error.code).toBe("duplicate_image");
    // transfers too
    const tr = newImage();
    expect((await upload("u1", s.o1, { type: "transfer", amount: 20000 }, tr)).status).toBe(201);
    expect((await upload("u1", s.o1, { type: "transfer", amount: 20000 }, tr)).data.error.code).toBe("duplicate_image");
  });

  it("only accepts a voucher used on the round's day (no old screenshots, no missing date)", async () => {
    const s = await setup();
    const old = await upload("u1", s.o1, voucher(10000, { ocrUsedAt: "15:57 03/12/2026" }));
    expect(old.status).toBe(409);
    expect(old.data.error.code).toBe("wrong_used_date");
    expect(old.data.error.message).toContain("03/12/2026");
    const none = await upload("u1", s.o1, voucher(10000, { ocrUsedAt: "" }));
    expect(none.status).toBe(400);
    expect(none.data.error.code).toBe("no_used_date");
    expect((await upload("u1", s.o1, voucher(10000, { ocrUsedAt: "11:57 04/12/2026" }))).status).toBe(201);
  });

  it("checks the sent values against what the AI read on the same image", async () => {
    const s = await setup();
    const shot = newImage();
    // what /api/ocr read on this image (stored by the image's SHA-256)
    const sha = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", shot)), (b) => b.toString(16).padStart(2, "0")).join("");
    const code = newCode();
    saveOcrRead(db, sha, "voucher", { code, denomination: 10000, usesCount: 2, restaurantName: null, usedAt: "14:37 04/12/2026" }, clock);

    const raised = await upload("u1", s.o1, voucher(50000, { voucherCode: code, usesCount: 2, ocrUsedAt: "14:37 04/12/2026" }), shot);
    expect(raised.status).toBe(409);
    expect(raised.data.error.code).toBe("denomination_mismatch");
    expect(raised.data.error.message).toContain("10.000đ");
    const moreUses = await upload("u1", s.o1, voucher(10000, { voucherCode: code, usesCount: 5, ocrUsedAt: "14:37 04/12/2026" }), shot);
    expect(moreUses.data.error.code).toBe("uses_mismatch");

    // a code / time typed differently is let through but flagged for the admin
    const edited = await upload("u1", s.o1, voucher(10000, { voucherCode: newCode(), usesCount: 2, ocrUsedAt: "14:37 04/12/2026" }), shot);
    expect(edited.status).toBe(201);
    expect(edited.data.flags).toContain("manual_edit");
  });

  it("flags values the app reports as changed by hand", async () => {
    const s = await setup();
    expect((await upload("u1", s.o1, voucher(10000))).data.flags).not.toContain("manual_edit");
    expect((await upload("u1", s.o1, voucher(10000, { editedFields: "denomination" }))).data.flags).toContain("manual_edit");
  });

  it("rejects bad denominations", async () => {
    const s = await setup();
    expect((await upload("u1", s.o1, voucher(20000))).status).toBe(400);
  });

  it("blocks a voucher used at another known restaurant, flags unknown names", async () => {
    const s = await setup();
    const wrong = await upload("u1", s.o1, voucher(50000, { ocrRestaurantName: "Quán B - Vincom" }));
    expect(wrong.status).toBe(409);
    expect(wrong.data.error.code).toBe("wrong_restaurant");

    const unknown = await upload("u1", s.o1, voucher(10000, { ocrRestaurantName: "Một quán lạ" }));
    expect(unknown.data.flags).toEqual(["restaurant_unverified"]);

    const noName = await upload("u1", s.o1, voucher(10000, { ocrRestaurantName: "" }));
    expect(noName.data.flags).toEqual(["restaurant_unverified"]);
  });

  it("lets someone else send a voucher on behalf of the order owner", async () => {
    const s = await setup();
    const r = await upload("u2", s.o1, voucher(50000));
    expect(r.status).toBe(201);
    expect(r.data.submittedByName).toBe("u2");
    const pay = await json("u1", "GET", `/api/orders/${s.o1}/payments`);
    expect(pay.data.order.payment.paid).toBe(50000);
    expect(pay.data.isMine).toBe(true);
    const payable = await json("u2", "GET", `/api/rounds/${s.roundId}/payable-orders?restaurantId=${s.A}`);
    expect(payable.data.map((o: any) => o.userName).sort()).toEqual(["u1", "u2"]);
  });

  it("accepts bank transfer screenshots with an amount", async () => {
    const s = await setup();
    await upload("u1", s.o1, voucher(50000));
    const t = await upload("u1", s.o1, { type: "transfer", amount: 20000 });
    expect(t.status).toBe(201);
    expect(t.data).toMatchObject({ type: "transfer", amount: 20000, voucherCode: null });
    const today = await json("u1", "GET", "/api/today");
    expect(today.data.myOrders[0].payment.status).toBe("exact");
  });

  it("marks submissions after 18:30 as late", async () => {
    const s = await setup();
    clock = at("18:31");
    const r = await upload("u1", s.o1, voucher(50000));
    expect(r.data.isLate).toBe(true);
  });

  it("only the submitter or an admin can delete", async () => {
    const s = await setup();
    const r = await upload("u1", s.o1, voucher(50000));
    expect((await json("u2", "DELETE", `/api/payments/${r.data.id}`)).status).toBe(403);
    expect((await json("u1", "DELETE", `/api/payments/${r.data.id}`)).status).toBe(200);
  });

  it("an order with payments cannot be cancelled", async () => {
    const s = await setup();
    await upload("u1", s.o1, voucher(50000));
    const r = await json("admin", "DELETE", `/api/admin/orders/${s.o1}`);
    expect(r.status).toBe(409);
  });
});

async function uploadPool(user: string, roundId: number, restaurantId: number, fields: Record<string, string | number>, image = newImage()) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
  fd.append("image", new File([image], "v.jpg", { type: "image/jpeg" }));
  const res = await app.request(`/api/rounds/${roundId}/restaurants/${restaurantId}/payments`, { method: "POST", headers: H(user), body: fd });
  return { status: res.status, data: (await res.json()) as any };
}

describe("vouchers pooled per restaurant", () => {
  it("counts the restaurant total, so one person's extra covers another's shortfall", async () => {
    const s = await setup(); // Quán A: u1 70k + u2 50k = 120k
    await upload("u1", s.o1, voucher(50000));
    await upload("u2", s.o2, voucher(50000));
    let pool = (await json("u2", "GET", `/api/rounds/${s.roundId}/restaurants/${s.A}/payments`)).data.pool;
    expect(pool).toMatchObject({ total: 120000, paid: 100000, diff: -20000, status: "short", orderCount: 2 });
    // u2 sends 2×10k more for the restaurant: u2 is "over" on their own, u1 still short, but the restaurant is covered
    expect((await uploadPool("u2", s.roundId, s.A, voucher(10000, { usesCount: 2 }))).status).toBe(201);
    pool = (await json("u1", "GET", `/api/rounds/${s.roundId}/restaurants/${s.A}/payments`)).data.pool;
    expect(pool).toMatchObject({ paid: 120000, diff: 0, status: "exact" });
    expect(pool.people).toEqual([
      expect.objectContaining({ userName: "u1", orderTotal: 70000, sent: 50000 }),
      expect.objectContaining({ userName: "u2", orderTotal: 50000, sent: 70000 }),
    ]);
    const ov = (await json("admin", "GET", `/api/admin/rounds/${s.roundId}/vouchers`)).data;
    const a = ov.restaurants.find((r: any) => r.restaurantId === s.A);
    expect(a).toMatchObject({ poolStatus: "exact", diff: 0, notDone: 0 });
    expect(ov.remindText).not.toContain("Quán A");
    expect(ov.remindText).toContain("Quán B");
    // the home screen shows the restaurant status on each order
    const today = (await json("u1", "GET", `/api/today?date=${DATE}`)).data;
    expect(today.myOrders[0].payment.pool).toMatchObject({ status: "exact", diff: 0 });
  });

  it("lets someone who did not order there send for the restaurant, stored on the most short order", async () => {
    const s = await setup();
    await upload("u2", s.o2, voucher(50000)); // u2 covered, u1 owes 70k
    const r = await uploadPool("u3", s.roundId, s.A, voucher(50000)); // u3 ordered at B only
    expect(r.status).toBe(201);
    expect(r.data.orderId).toBe(s.o1);
    const pool = (await json("u3", "GET", `/api/rounds/${s.roundId}/restaurants/${s.A}/payments`)).data;
    expect(pool.myOrder).toBeNull();
    expect(pool.pool).toMatchObject({ paid: 100000, diff: -20000 });
    expect(pool.pool.people.at(-1)).toMatchObject({ userName: "u3", orderId: null, orderTotal: 0, sent: 50000 });
    // voucher name must still match the restaurant
    const wrong = await uploadPool("u3", s.roundId, s.A, voucher(10000, { ocrRestaurantName: "Quán B" }));
    expect(wrong.data.error.code).toBe("wrong_restaurant");
    // list of pools for "nộp hộ"
    const pools = (await json("u3", "GET", `/api/rounds/${s.roundId}/pools`)).data;
    expect(pools.map((p: any) => [p.restaurantName, p.diff])).toEqual([
      ["Quán A", -20000],
      ["Quán B", -50000],
    ]);
  });

  it("sends own pool vouchers to the sender's own order, and refuses restaurants without orders or not in the round", async () => {
    const s = await setup();
    const r = await uploadPool("u2", s.roundId, s.A, voucher(50000));
    expect(r.data.orderId).toBe(s.o2);
    const c = await json("admin", "POST", "/api/admin/restaurants", { name: "Quán C" });
    expect((await uploadPool("u2", s.roundId, c.data.id, voucher(50000))).status).toBe(404);
    expect((await json("u2", "GET", `/api/rounds/${s.roundId}/restaurants/${c.data.id}/payments`)).status).toBe(404);
  });
});

describe("admin: overview, finalize, files", () => {
  it("overview lists only people who ordered and builds the reminder text", async () => {
    const s = await setup();
    await json("nobody", "GET", "/api/me"); // a member who did not order today
    await upload("u1", s.o1, voucher(50000));
    await upload("u2", s.o2, voucher(50000));
    const ov = await json("admin", "GET", `/api/admin/rounds/${s.roundId}/vouchers`);
    expect(ov.data.counts).toMatchObject({ orders: 3, none: 1, short: 1, done: 1 });
    expect(ov.data.remindText).toContain("Quán A: còn thiếu 20.000đ");
    expect(ov.data.remindText).toContain("- u1: đã gửi 50.000đ / đơn 70.000đ");
    expect(ov.data.remindText).toContain("Quán B: còn thiếu 50.000đ");
    expect(ov.data.remindText).toContain("- u3: chưa gửi (đơn 50.000đ)");
    expect(ov.data.remindText).not.toContain("u2");
    expect(ov.data.remindText).not.toContain("nobody");
    const a = ov.data.restaurants.find((r: any) => r.restaurantId === s.A);
    expect(a).toMatchObject({ count50: 2, count10: 0, voucherTotal: 100000, orderTotal: 120000 });
    expect(a.orders[0].payments[0].imageUrl).toMatch(/^\/files\/payments\/\d+\?exp=\d+&sig=[0-9a-f]+$/);
  });

  it("finalize locks uploads and deletes; unfinalize reopens", async () => {
    const s = await setup();
    const r = await upload("u1", s.o1, voucher(50000));
    expect((await json("admin", "POST", `/api/admin/rounds/${s.roundId}/finalize`, { finalized: true })).status).toBe(200);
    expect((await upload("u1", s.o1, voucher(10000))).data.error.code).toBe("round_finalized");
    expect((await json("u1", "DELETE", `/api/payments/${r.data.id}`)).status).toBe(409);
    await json("admin", "POST", `/api/admin/rounds/${s.roundId}/finalize`, { finalized: false });
    expect((await upload("u1", s.o1, voucher(10000))).status).toBe(201);
  });

  it("closes vouchers for one restaurant early; others stay open; reopen works", async () => {
    const s = await setup();
    const close = (rid: number, closed: boolean, user = "admin") =>
      json(user, "POST", `/api/admin/rounds/${s.roundId}/restaurants/${rid}/close`, { closed });

    clock = at("10:20");
    expect((await close(s.A, true)).status).toBe(409); // not locked yet
    clock = at("11:00");
    expect((await close(s.A, true, "u1")).status).toBe(403);

    const r = await upload("u1", s.o1, voucher(50000));
    expect((await close(s.A, true)).status).toBe(200);

    expect((await upload("u2", s.o2, voucher(50000))).data.error.code).toBe("restaurant_closed");
    expect((await json("u1", "DELETE", `/api/payments/${r.data.id}`)).data.error.code).toBe("restaurant_closed");
    expect((await upload("u3", s.o3, voucher(50000, { ocrRestaurantName: "Quán B" }))).status).toBe(201); // B still open

    const mine = await json("u2", "GET", `/api/orders/${s.o2}/payments`);
    expect(mine.data.order.payment.closedAt).toBeTruthy();

    const ov = await json("admin", "GET", `/api/admin/rounds/${s.roundId}/vouchers`);
    expect(ov.data.restaurants.find((x: any) => x.restaurantId === s.A).closedAt).toBeTruthy();
    expect(ov.data.restaurants.find((x: any) => x.restaurantId === s.B).closedAt).toBeNull();
    expect(ov.data.remindText).not.toContain("u2"); // closed restaurant is not reminded

    expect((await close(s.A, false)).status).toBe(200);
    expect((await upload("u2", s.o2, voucher(50000))).status).toBe(201);
  });

  it("cannot finalize before orders are locked", async () => {
    const s = await setup();
    clock = at("10:00");
    expect((await json("admin", "POST", `/api/admin/rounds/${s.roundId}/finalize`, { finalized: true })).status).toBe(409);
  });

  it("serves images only through valid, unexpired signed links", async () => {
    const s = await setup();
    const r = await upload("u1", s.o1, voucher(50000), JPEG);
    const url = r.data.imageUrl as string;
    const ok = await app.request(url);
    expect(ok.status).toBe(200);
    expect(new Uint8Array(await ok.arrayBuffer())).toEqual(JPEG);
    expect((await app.request(url.replace(/sig=./, "sig=0"))).status).toBe(403);
    clock = at("14:00");
    expect((await app.request(url)).status).toBe(403);
  });

  it("builds a ZIP per restaurant with named files and a summary", async () => {
    const s = await setup();
    await json("u1", "PUT", "/api/me/profile", { displayName: "Nguyễn Văn Nam" });
    await upload("u1", s.o1, voucher(50000));
    await upload("u1", s.o1, voucher(10000, { usesCount: 2 }));
    const link = await json("admin", "GET", `/api/admin/rounds/${s.roundId}/restaurants/${s.A}/zip-link`);
    const res = await app.request(link.data.path);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Disposition")).toContain("quan_a_2026-12-04.zip");
    const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
    expect(Object.keys(files).sort()).toEqual([`nguyen_van_nam_DH${s.o1}_1_50k.jpg`, `nguyen_van_nam_DH${s.o1}_2_10kx2.jpg`, "tom_tat.txt"]);
    expect(new TextDecoder().decode(files["tom_tat.txt"])).toContain("Voucher 50k × 1, 10k × 2 = 70.000đ");
  });

  it("admin can correct OCR results and clear flags", async () => {
    const s = await setup();
    const r = await upload("u1", s.o1, voucher(10000, { ocrRestaurantName: "" }));
    const fixed = await json("admin", "PATCH", `/api/admin/payments/${r.data.id}`, { denomination: 50000, usesCount: 1, clearFlags: true });
    expect(fixed.data).toMatchObject({ amount: 50000, flags: [] });
  });

  it("deletes images after 3 days but keeps the voucher data", async () => {
    const s = await setup();
    const r = await upload("u1", s.o1, voucher(50000));
    clock = new Date(at("11:01").getTime() + 3 * 86400e3);
    const ov = await json("admin", "GET", `/api/admin/rounds/${s.roundId}/vouchers`); // triggers hourly cleanup
    const p = ov.data.restaurants.find((x: any) => x.restaurantId === s.A).orders.find((o: any) => o.orderId === s.o1).payments[0];
    expect(p).toMatchObject({ id: r.data.id, hasImage: false, imageUrl: null, voucherCode: r.data.voucherCode, amount: 50000 });
  });

  it("imports the saved menu file", async () => {
    await json("admin", "GET", "/api/me");
    const r = await json("admin", "POST", "/api/admin/import-menu", {
      restaurants: [{ name: "Là Cuốn", menu: [{ name: "Bún Ốc", price: 50000 }] }],
    });
    expect(r.data).toMatchObject({ restaurantsCreated: 1, itemsCreated: 1 });
  });
});

describe("migration: voucher_code no longer unique", () => {
  it("rebuilds an old payments table, keeping payments and images", async () => {
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const Database = (await import("better-sqlite3")).default;
    const path = join(mkdtempSync(join(tmpdir(), "lunch-mig-")), "old.db");
    // an old database: create the current schema, then swap payments for the old UNIQUE definition
    openDb(path);
    const raw = new Database(path);
    raw.pragma("foreign_keys = OFF");
    const def = (raw.prepare("SELECT sql FROM sqlite_master WHERE name='payments'").get() as { sql: string }).sql;
    raw.exec("DROP TABLE payment_images; DROP TABLE payments;");
    raw.exec(def.replace(/voucher_code\s+TEXT,/, "voucher_code TEXT UNIQUE,"));
    raw.exec(`CREATE TABLE payment_images (payment_id INTEGER PRIMARY KEY REFERENCES payments(id) ON DELETE CASCADE, mime TEXT NOT NULL, data BLOB NOT NULL, created_at TEXT NOT NULL)`);
    raw.exec(`INSERT INTO users (id, zalo_id, created_at) VALUES (1,'z1','t')`);
    raw.exec(`INSERT INTO restaurants (id, name, created_at) VALUES (1,'A','t')`);
    raw.exec(`INSERT INTO rounds (id, date, open_at, soft_close_at, hard_close_at, voucher_deadline_at, remind_from_at, created_at) VALUES (1,'2026-12-04','a','b','c','d','e','t')`);
    raw.exec(`INSERT INTO orders (id, round_id, user_id, restaurant_id, total_amount, created_at, updated_at) VALUES (1,1,1,1,10000,'t','t')`);
    raw.exec(`INSERT INTO payments (id, order_id, submitted_by, type, voucher_code, denomination, uses_count, amount, created_at) VALUES (7,1,1,'voucher','TCBNVOLD01',10000,1,10000,'t')`);
    raw.exec(`INSERT INTO payment_images (payment_id, mime, data, created_at) VALUES (7,'image/jpeg',x'ffd8ffd9','t')`);
    expect((raw.prepare("SELECT sql FROM sqlite_master WHERE name='payments'").get() as { sql: string }).sql).toMatch(/TEXT UNIQUE/);
    raw.close();

    const db = openDb(path); // runs the migration
    expect((db.prepare("SELECT sql FROM sqlite_master WHERE name='payments'").get() as { sql: string }).sql).not.toMatch(/UNIQUE/);
    expect((db.prepare("SELECT sql FROM sqlite_master WHERE name='payments'").get() as { sql: string }).sql).toMatch(/image_sha/);
    expect(db.prepare("SELECT id, voucher_code FROM payments").all()).toEqual([{ id: 7, voucher_code: "TCBNVOLD01" }]);
    expect(db.prepare("SELECT payment_id FROM payment_images").all()).toEqual([{ payment_id: 7 }]);
    expect((db.prepare("SELECT sql FROM sqlite_master WHERE name='payment_images'").get() as { sql: string }).sql).toMatch(/REFERENCES "?payments"?\(id\)/);
    // the same code can now be stored twice
    db.prepare(`INSERT INTO payments (order_id, submitted_by, type, voucher_code, denomination, uses_count, amount, created_at) VALUES (1,1,'voucher','TCBNVOLD01',10000,1,10000,'t')`).run();
    // cascade still works: deleting a payment removes its image
    db.prepare("DELETE FROM payments WHERE id=7").run();
    expect(db.prepare("SELECT COUNT(*) n FROM payment_images").get()).toEqual({ n: 0 });
    openDb(path); // idempotent
  });
});
