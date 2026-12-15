import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { openDb } from "../src/db.js";

const DATE = "2026-12-04";
const at = (hhmm: string) => new Date(`${DATE}T${hhmm}:00+07:00`);

let clock = at("08:00");
let app: ReturnType<typeof createApp>;

function call(user: string, method: string, path: string, body?: unknown) {
  return app.request(path, {
    method,
    headers: { "X-Dev-User": user, "X-Dev-Name": user, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
async function json(user: string, method: string, path: string, body?: unknown) {
  const res = await call(user, method, path, body);
  return { status: res.status, data: (await res.json()) as any };
}

/** Admin (first user) creates 3 restaurants with 2 dishes each and a round for DATE. */
async function seed() {
  const rest: { id: number; menu: { id: number; price: number }[] }[] = [];
  for (const name of ["Quán A", "Quán B", "Quán C"]) {
    const r = await json("admin", "POST", "/api/admin/restaurants", { name });
    const m1 = await json("admin", "POST", `/api/admin/restaurants/${r.data.id}/menu-items`, { name: `${name} cơm gà`, price: 50000 });
    const m2 = await json("admin", "POST", `/api/admin/restaurants/${r.data.id}/menu-items`, { name: `${name} bún bò`, price: 60000 });
    rest.push({ id: r.data.id, menu: [m1.data, m2.data] });
  }
  const round = await json("admin", "POST", "/api/admin/rounds", { date: DATE, restaurantIds: rest.map((r) => r.id) });
  expect(round.status).toBe(201);
  return { rest, roundId: round.data.id as number };
}

beforeEach(() => {
  clock = at("08:00");
  app = createApp({
    db: openDb(":memory:"),
    devAuth: true,
    signingSecret: "test-secret",
    now: () => clock,
    verifyToken: async () => {
      throw new Error("no real tokens in tests");
    },
  });
});

describe("auth", () => {
  it("rejects requests without token", async () => {
    const res = await app.request("/api/me");
    expect(res.status).toBe(401);
  });

  it("first user becomes admin, next users are normal", async () => {
    expect((await json("admin", "GET", "/api/me")).data.role).toBe("admin");
    expect((await json("u1", "GET", "/api/me")).data.role).toBe("user");
  });

  it("non-admin cannot use admin APIs", async () => {
    await json("admin", "GET", "/api/me");
    expect((await call("u1", "GET", "/api/admin/users")).status).toBe(403);
  });

  it("blocked user is rejected", async () => {
    await json("admin", "GET", "/api/me");
    const u1 = await json("u1", "GET", "/api/me");
    await json("admin", "PATCH", `/api/admin/users/${u1.data.id}`, { status: "blocked" });
    expect((await call("u1", "GET", "/api/today")).status).toBe(403);
  });

  it("admin cannot demote themselves", async () => {
    const me = await json("admin", "GET", "/api/me");
    expect((await json("admin", "PATCH", `/api/admin/users/${me.data.id}`, { role: "user" })).status).toBe(400);
  });
});

describe("round time window (09:45 / 10:15 / 10:30)", () => {
  it("status follows server clock", async () => {
    await seed();
    const status = async () => (await json("u1", "GET", `/api/today?date=${DATE}`)).data.round.status;
    clock = at("09:44");
    expect(await status()).toBe("scheduled");
    clock = at("09:45");
    expect(await status()).toBe("open");
    clock = at("10:15");
    expect(await status()).toBe("late");
    clock = at("10:30");
    expect(await status()).toBe("locked");
  });

  it("blocks ordering before open and after lock, marks late orders", async () => {
    const { rest, roundId } = await seed();
    const order = { items: [{ menuItemId: rest[0].menu[0].id, quantity: 1 }] };
    const path = `/api/rounds/${roundId}/orders/${rest[0].id}`;

    clock = at("09:00");
    expect((await json("u1", "PUT", path, order)).status).toBe(409);

    clock = at("10:00");
    const ok = await json("u1", "PUT", path, order);
    expect(ok.status).toBe(200);
    expect(ok.data.isLate).toBe(false);

    clock = at("10:20");
    const late = await json("u2", "PUT", path, order);
    expect(late.data.isLate).toBe(true);

    clock = at("10:31");
    const locked = await json("u3", "PUT", path, order);
    expect(locked.status).toBe(409);
    expect(locked.data.error.code).toBe("round_locked");
  });

  it("admin can edit after lock (audited)", async () => {
    const { rest, roundId } = await seed();
    const u1 = await json("u1", "GET", "/api/me");
    clock = at("11:00");
    const res = await json("admin", "PUT", `/api/admin/rounds/${roundId}/orders`, {
      userId: u1.data.id,
      restaurantId: rest[1].id,
      items: [{ menuItemId: rest[1].menu[1].id, quantity: 2 }],
    });
    expect(res.status).toBe(200);
    expect(res.data.totalAmount).toBe(120000);
  });

  it("rejects invalid times", async () => {
    const r = await json("admin", "POST", "/api/admin/restaurants", { name: "X" });
    const bad = await json("admin", "POST", "/api/admin/rounds", {
      date: DATE,
      restaurantIds: [r.data.id],
      times: { openTime: "10:45" },
    });
    expect(bad.status).toBe(400);
  });
});

describe("today", () => {
  it("shows tomorrow's round when it was opened early", async () => {
    const { roundId } = await seed(); // round for DATE
    clock = new Date(`2026-12-03T23:00:00+07:00`); // the evening before
    expect((await json("u1", "GET", "/api/today")).data.round).toBeNull();
    await json("admin", "PATCH", `/api/admin/rounds/${roundId}`, { openNow: true });
    const today = await json("u1", "GET", "/api/today");
    expect(today.data.round.id).toBe(roundId);
    expect(today.data.round.status).toBe("open");
    expect(today.data.date).toBe(DATE);
  });
});

describe("orders", () => {
  it("computes total from menu prices and snapshots prices", async () => {
    const { rest, roundId } = await seed();
    clock = at("10:00");
    const res = await json("u1", "PUT", `/api/rounds/${roundId}/orders/${rest[0].id}`, {
      items: [
        { menuItemId: rest[0].menu[0].id, quantity: 2, note: "ít cơm" },
        { menuItemId: rest[0].menu[1].id, quantity: 1 },
      ],
    });
    expect(res.data.totalAmount).toBe(2 * 50000 + 60000);

    await json("admin", "PATCH", `/api/admin/menu-items/${rest[0].menu[0].id}`, { price: 99000 });
    const today = await json("u1", "GET", `/api/today?date=${DATE}`);
    expect(today.data.myOrders[0].totalAmount).toBe(160000);
  });

  it("has no limit on how many restaurants a person orders from", async () => {
    const { rest, roundId } = await seed();
    clock = at("10:00");
    const put = (i: number) =>
      json("u1", "PUT", `/api/rounds/${roundId}/orders/${rest[i].id}`, { items: [{ menuItemId: rest[i].menu[0].id, quantity: 1 }] });
    expect((await put(0)).status).toBe(200);
    expect((await put(1)).status).toBe(200);
    expect((await put(2)).status).toBe(200);
    const today = await json("u1", "GET", `/api/today?date=${DATE}`);
    expect(today.data.myOrders).toHaveLength(3);
    // updating an existing order is still fine (still one order per restaurant)
    expect((await put(1)).status).toBe(200);
  });

  it("shows everyone who ordered what, per restaurant (names and dishes, no prices)", async () => {
    const { rest, roundId } = await seed();
    clock = at("10:00");
    const order = (u: string, i: number) =>
      json(u, "PUT", `/api/rounds/${roundId}/orders/${rest[i].id}`, { items: [{ menuItemId: rest[i].menu[0].id, quantity: 1 }] });
    await order("u1", 0);
    await order("u2", 0);
    await order("u2", 1);
    await json("u1", "PUT", `/api/rounds/${roundId}/orders/${rest[0].id}`, {
      items: [{ menuItemId: rest[0].menu[0].id, quantity: 1 }, { menuItemId: rest[0].menu[1].id, quantity: 2, note: "ít cay" }],
    });
    const today = (await json("u3", "GET", `/api/today?date=${DATE}`)).data; // u3 has not ordered, not an admin
    expect(today.orderers.peopleCount).toBe(2);
    const a = today.orderers.restaurants.find((r: any) => r.restaurantId === rest[0].id);
    expect(a.people.map((p: any) => p.name)).toEqual(["u1", "u2"]);
    expect(a.people[0].items).toEqual([
      { menuItemId: rest[0].menu[0].id, name: "Quán A cơm gà", quantity: 1 },
      { menuItemId: rest[0].menu[1].id, name: "Quán A bún bò", quantity: 2 },
    ]);
    expect(a.dishes.map((d: any) => [d.name, d.quantity])).toEqual([
      ["Quán A cơm gà", 2],
      ["Quán A bún bò", 2],
    ]);
    const b = today.orderers.restaurants.find((r: any) => r.restaurantId === rest[1].id);
    expect(b.people.map((p: any) => p.name)).toEqual(["u2"]);
    // no prices, amounts or notes of other people
    const raw = JSON.stringify(today.orderers);
    expect(raw).not.toContain("50000");
    expect(raw).not.toContain("ít cay");
  });

  it("cancel frees a restaurant slot", async () => {
    const { rest, roundId } = await seed();
    clock = at("10:00");
    const put = (i: number) =>
      json("u1", "PUT", `/api/rounds/${roundId}/orders/${rest[i].id}`, { items: [{ menuItemId: rest[i].menu[0].id, quantity: 1 }] });
    const a = await put(0);
    await put(1);
    expect((await json("u1", "DELETE", `/api/orders/${a.data.id}`)).status).toBe(200);
    expect((await put(2)).status).toBe(200);
  });

  it("users cannot cancel other people's orders", async () => {
    const { rest, roundId } = await seed();
    clock = at("10:00");
    const a = await json("u1", "PUT", `/api/rounds/${roundId}/orders/${rest[0].id}`, { items: [{ menuItemId: rest[0].menu[0].id, quantity: 1 }] });
    expect((await json("u2", "DELETE", `/api/orders/${a.data.id}`)).status).toBe(403);
  });

  it("rejects items from another restaurant, hidden items and empty orders", async () => {
    const { rest, roundId } = await seed();
    clock = at("10:00");
    const path = `/api/rounds/${roundId}/orders/${rest[0].id}`;
    expect((await json("u1", "PUT", path, { items: [{ menuItemId: rest[1].menu[0].id, quantity: 1 }] })).status).toBe(400);
    expect((await json("u1", "PUT", path, { items: [] })).status).toBe(400);
    await json("admin", "PATCH", `/api/admin/menu-items/${rest[0].menu[1].id}`, { isActive: false });
    expect((await json("u1", "PUT", path, { items: [{ menuItemId: rest[0].menu[1].id, quantity: 1 }] })).status).toBe(400);
  });

  it("rejects restaurants not opened in the round", async () => {
    const { roundId } = await seed();
    const other = await json("admin", "POST", "/api/admin/restaurants", { name: "Quán D" });
    const m = await json("admin", "POST", `/api/admin/restaurants/${other.data.id}/menu-items`, { name: "x", price: 1 });
    clock = at("10:00");
    const res = await json("u1", "PUT", `/api/rounds/${roundId}/orders/${other.data.id}`, { items: [{ menuItemId: m.data.id, quantity: 1 }] });
    expect(res.status).toBe(400);
  });

  it("cannot remove a restaurant that already has orders from a round", async () => {
    const { rest, roundId } = await seed();
    clock = at("10:00");
    await json("u1", "PUT", `/api/rounds/${roundId}/orders/${rest[0].id}`, { items: [{ menuItemId: rest[0].menu[0].id, quantity: 1 }] });
    const res = await json("admin", "PATCH", `/api/admin/rounds/${roundId}`, { restaurantIds: [rest[1].id] });
    expect(res.status).toBe(409);
  });
});

describe("summary", () => {
  it("aggregates dishes per restaurant and builds copy text", async () => {
    const { rest, roundId } = await seed();
    clock = at("10:00");
    await json("u1", "PUT", "/api/me/profile", { displayName: "Nam" });
    await json("u2", "PUT", "/api/me/profile", { displayName: "Lan" });
    await json("u1", "PUT", `/api/rounds/${roundId}/orders/${rest[0].id}`, {
      items: [{ menuItemId: rest[0].menu[0].id, quantity: 1, note: "ít cơm" }],
    });
    await json("u2", "PUT", `/api/rounds/${roundId}/orders/${rest[0].id}`, {
      items: [
        { menuItemId: rest[0].menu[0].id, quantity: 2 },
        { menuItemId: rest[0].menu[1].id, quantity: 1 },
      ],
    });
    const s = await json("admin", "GET", `/api/admin/rounds/${roundId}/summary`);
    const a = s.data.restaurants.find((r: any) => r.restaurantId === rest[0].id);
    expect(a.totalPortions).toBe(4);
    expect(a.totalAmount).toBe(50000 + 160000);
    expect(a.dishes).toEqual([
      { name: "Quán A cơm gà", quantity: 3 },
      { name: "Quán A bún bò", quantity: 1 },
    ]);
    expect(a.text).toContain("🍱 Quán A – 04/12/2026");
    expect(a.text).toContain("Tổng: 4 suất – 210.000đ");
    expect(a.text).toContain("1. Nam: Quán A cơm gà x1 (ít cơm)");
    expect(a.text).toContain("2. Lan: ");
    // the restaurant's copy has the same dishes and notes but no names
    expect(a.textForRestaurant).toContain("Tổng: 4 suất – 210.000đ");
    // the restaurant only gets the totals and the notes to cook by, no per-person list
    expect(a.textForRestaurant).not.toContain("Chi tiết");
    expect(a.textForRestaurant).toContain("Ghi chú:\n- Quán A cơm gà x1: ít cơm");
    expect(a.textForRestaurant).not.toContain("Nam");
    expect(a.textForRestaurant).not.toContain("Lan");
    expect(s.data.totalOrders).toBe(2);
  });

  it("keeps same-name dishes with different prices apart and labels them with the price", async () => {
    const { rest, roundId } = await seed();
    const small = await json("admin", "POST", `/api/admin/restaurants/${rest[0].id}/menu-items`, { name: "Bún Ốc", price: 50000 });
    const big = await json("admin", "POST", `/api/admin/restaurants/${rest[0].id}/menu-items`, { name: "Bún Ốc", price: 70000 });
    clock = at("10:00");
    await json("u1", "PUT", `/api/rounds/${roundId}/orders/${rest[0].id}`, { items: [{ menuItemId: small.data.id, quantity: 1 }] });
    await json("u2", "PUT", `/api/rounds/${roundId}/orders/${rest[0].id}`, { items: [{ menuItemId: big.data.id, quantity: 2 }] });
    const s = await json("admin", "GET", `/api/admin/rounds/${roundId}/summary`);
    const a = s.data.restaurants.find((r: any) => r.restaurantId === rest[0].id);
    expect(a.dishes).toEqual([
      { name: "Bún Ốc (50.000đ)", quantity: 1 },
      { name: "Bún Ốc (70.000đ)", quantity: 2 },
    ]);
    expect(a.text).toContain("Bún Ốc (70.000đ) x2");
    // unique names stay unlabelled
    expect(a.text).not.toContain("cơm gà (");
  });
});

describe("menu export/import", () => {
  it("round-trips restaurants and menus and is idempotent", async () => {
    const { exportMenus, importMenus } = await import("../src/menu-io.js");
    const src = openDb(":memory:");
    const now = new Date();
    src.prepare("INSERT INTO restaurants (name, voucher_name, is_active, created_at) VALUES ('Là Cuốn','Là Cuốn',1,?)").run(now.toISOString());
    src.prepare("INSERT INTO menu_items (restaurant_id, name, price, is_active) VALUES (1,'Bún Ốc',50000,1),(1,'Bún Ốc',70000,1),(1,'Nem Lụi',90000,0)").run();
    const file = exportMenus(src);
    expect(file.restaurants[0].menu).toHaveLength(3);

    const dst = openDb(":memory:");
    expect(importMenus(dst, file)).toMatchObject({ restaurantsCreated: 1, itemsCreated: 3 });
    expect(importMenus(dst, file)).toMatchObject({ restaurantsCreated: 0, itemsCreated: 0, itemsUpdated: 3 });
    const again = exportMenus(dst);
    expect(again.restaurants).toEqual(file.restaurants);
  });
});

describe("static", () => {
  it("serves the app icon publicly", async () => {
    const res = await app.request("/static/icon.png");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(new Uint8Array(await res.arrayBuffer()).slice(1, 4)).toEqual(new TextEncoder().encode("PNG"));
  });
});
