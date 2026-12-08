import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { openDb } from "../src/db.js";

const DATE = "2026-12-08";
const at = (hhmm: string) => new Date(`${DATE}T${hhmm}:00+07:00`);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

let clock = at("08:00");
let fetchFn: ReturnType<typeof vi.fn>;
let app: ReturnType<typeof createApp>;

async function json(user: string, method: string, path: string, body?: unknown) {
  const res = await app.request(path, {
    method,
    headers: { "X-Dev-User": user, "X-Dev-Name": user, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json()) as any };
}
async function upload(user: string, path: string, bytes = PNG, type = "image/png") {
  const fd = new FormData();
  fd.append("image", new File([bytes], "x.png", { type }));
  const res = await app.request(path, { method: "POST", headers: { "X-Dev-User": user }, body: fd });
  return { status: res.status, data: (await res.json()) as any };
}
const restaurants = async () => (await json("admin", "GET", "/api/admin/restaurants")).data as any[];

beforeEach(() => {
  clock = at("08:00");
  fetchFn = vi.fn();
  app = createApp({
    db: openDb(":memory:"),
    devAuth: true,
    signingSecret: "test-secret",
    now: () => clock,
    verifyToken: async () => {
      throw new Error("no tokens");
    },
    ocr: { apiKey: "sk-test", model: "gpt-5.4-mini", perUserDaily: 10, globalDaily: 10, fetchFn: fetchFn as unknown as typeof fetch },
  });
});

describe("restaurant QR images", () => {
  it("admin uploads voucher / transfer QR; links work, are tamper-proof, and reach the pay page", async () => {
    const r = (await json("admin", "POST", "/api/admin/restaurants", { name: "Quán A" })).data;
    const dish = (await json("admin", "POST", `/api/admin/restaurants/${r.id}/menu-items`, { name: "Cơm gà", price: 30000 })).data;
    expect(r.voucherQrUrl).toBeNull();

    expect((await upload("u1", `/api/admin/restaurants/${r.id}/images/voucher_qr`)).status).toBe(403);
    expect((await upload("admin", `/api/admin/restaurants/${r.id}/images/other`)).status).toBe(404);
    expect((await upload("admin", `/api/admin/restaurants/${r.id}/images/voucher_qr`, PNG, "text/plain")).data.error.code).toBe("bad_image");

    const up = await upload("admin", `/api/admin/restaurants/${r.id}/images/voucher_qr`);
    expect(up.status).toBe(200);
    expect(up.data.voucherQrUrl).toMatch(/^\/files\/restaurants\/\d+\/voucher_qr\?v=.+&sig=[0-9a-f]+$/);
    expect(up.data.payQrUrl).toBeNull();
    await upload("admin", `/api/admin/restaurants/${r.id}/images/pay_qr`);

    const listed = (await restaurants())[0];
    const img = await app.request(listed.voucherQrUrl);
    expect(img.status).toBe(200);
    expect(img.headers.get("Content-Type")).toBe("image/png");
    expect(new Uint8Array(await img.arrayBuffer())).toEqual(PNG);
    expect((await app.request(listed.voucherQrUrl.replace(/sig=./, "sig=0"))).status).toBe(403);
    expect((await app.request(listed.voucherQrUrl.replace("voucher_qr", "pay_qr"))).status).toBe(403);

    // pay page of an order at this restaurant shows both QR codes
    await json("admin", "POST", "/api/admin/rounds", { date: DATE, restaurantIds: [r.id] });
    clock = at("10:00");
    const today = (await json("u1", "GET", "/api/today")).data;
    expect(today.restaurants[0].payQrUrl).toBeTruthy();
    const order = (await json("u1", "PUT", `/api/rounds/${today.round.id}/orders/${r.id}`, { items: [{ menuItemId: dish.id, quantity: 1 }] })).data;
    const payPage = (await json("u1", "GET", `/api/orders/${order.id}/payments`)).data;
    expect(payPage.restaurantQr.voucherQrUrl).toBe(listed.voucherQrUrl);
    expect(payPage.restaurantQr.payQrUrl).toBe(listed.payQrUrl);

    expect((await json("admin", "DELETE", `/api/admin/restaurants/${r.id}/images/voucher_qr`)).status).toBe(200);
    expect((await restaurants())[0].voucherQrUrl).toBeNull();
    expect((await app.request(listed.voucherQrUrl)).status).toBe(404);
  });
});

describe("dish photos", () => {
  it("upload, show in menu, remove with the dish", async () => {
    const r = (await json("admin", "POST", "/api/admin/restaurants", { name: "Quán A" })).data;
    const dish = (await json("admin", "POST", `/api/admin/restaurants/${r.id}/menu-items`, { name: "Cơm gà", price: 30000 })).data;
    expect(dish.imageUrl).toBeNull();
    expect((await upload("admin", `/api/admin/menu-items/${dish.id}/image`, new Uint8Array(500 * 1024), "image/jpeg")).data.error.code).toBe(
      "image_too_big",
    );
    expect((await upload("admin", `/api/admin/menu-items/${dish.id}/image`)).status).toBe(200);
    const url = (await restaurants())[0].menu[0].imageUrl;
    expect((await app.request(url)).status).toBe(200);

    expect((await json("admin", "DELETE", `/api/admin/menu-items/${dish.id}/image`)).status).toBe(200);
    expect((await restaurants())[0].menu[0].imageUrl).toBeNull();

    await upload("admin", `/api/admin/menu-items/${dish.id}/image`);
    expect((await json("admin", "DELETE", `/api/admin/menu-items/${dish.id}`)).status).toBe(200);
    expect((await app.request((await restaurants())[0].menu[0]?.imageUrl ?? url)).status).toBe(404);
  });
});

describe("menu from photo", () => {
  it("AI reads dishes, prices and photo boxes (cleaned); admin only", async () => {
    fetchFn.mockResolvedValue(
      new Response(
        JSON.stringify({
          output: [
            {
              type: "message",
              content: [
                {
                  type: "output_text",
                  text: JSON.stringify({
                    items: [
                      { name: " Cơm gà xối mỡ ", price: 45000, description: null, photo: { x: 100, y: 50, w: 300, h: 200 } },
                      { name: "Trà đá", price: null, description: "", photo: { x: 990, y: 990, w: 300, h: 300 } },
                      { name: "", price: 1, description: null, photo: null },
                    ],
                  }),
                },
              ],
            },
          ],
          usage: { input_tokens: 2000, output_tokens: 400 },
        }),
      ),
    );
    await json("admin", "GET", "/api/me");
    const fd = () => {
      const f = new FormData();
      f.append("image", new File([PNG], "menu.png", { type: "image/png" }));
      return f;
    };
    expect((await app.request("/api/admin/menu-ocr", { method: "POST", headers: { "X-Dev-User": "u1" }, body: fd() })).status).toBe(403);
    const res = await app.request("/api/admin/menu-ocr", { method: "POST", headers: { "X-Dev-User": "admin" }, body: fd() });
    const data = (await res.json()) as any;
    expect(res.status).toBe(200);
    expect(data.fields.items).toEqual([
      { name: "Cơm gà xối mỡ", price: 45000, description: null, photo: { x: 100, y: 50, w: 300, h: 200 } },
      { name: "Trà đá", price: null, description: null, photo: null }, // box clipped to 10×10 → dropped
    ]);
    const body = JSON.parse((fetchFn.mock.calls[0] as any)[1].body);
    expect(body.text.format.name).toBe("menu");
    expect(body.text.format.strict).toBe(true);
  });

  it("saves reviewed dishes: updates same-name dishes, adds new ones, optionally hides the rest", async () => {
    const r = (await json("admin", "POST", "/api/admin/restaurants", { name: "Quán A" })).data;
    const old1 = (await json("admin", "POST", `/api/admin/restaurants/${r.id}/menu-items`, { name: "Cơm gà", price: 30000 })).data;
    const old2 = (await json("admin", "POST", `/api/admin/restaurants/${r.id}/menu-items`, { name: "Bún bò", price: 40000 })).data;
    await json("admin", "PATCH", `/api/admin/menu-items/${old1.id}`, { isActive: false });

    expect((await json("u1", "POST", `/api/admin/restaurants/${r.id}/menu-from-photo`, { items: [{ name: "X", price: 1 }] })).status).toBe(403);
    const saved = await json("admin", "POST", `/api/admin/restaurants/${r.id}/menu-from-photo`, {
      items: [
        { name: "Phở bò", price: 50000 },
        { name: "cơm gà", price: 35000, description: "Gà ta" },
      ],
      hideMissing: true,
    });
    expect(saved.status).toBe(200);
    expect(saved.data).toMatchObject({ created: 1, updated: 1, hidden: 1 });
    expect(saved.data.ids[1]).toBe(old1.id);

    const menu = (await restaurants())[0].menu as any[];
    const byId = new Map(menu.map((m) => [m.id, m]));
    expect(byId.get(old1.id)).toMatchObject({ name: "cơm gà", price: 35000, description: "Gà ta", isActive: true, sortOrder: 1 });
    expect(byId.get(old2.id)).toMatchObject({ isActive: false });
    expect(byId.get(saved.data.ids[0])).toMatchObject({ name: "Phở bò", price: 50000, isActive: true, sortOrder: 0 });

    expect((await json("admin", "POST", `/api/admin/restaurants/${r.id}/menu-from-photo`, { items: [] })).status).toBe(400);
  });
});
