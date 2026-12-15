import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { openDb } from "../src/db.js";

let app: ReturnType<typeof createApp>;
let clock = new Date("2026-12-14T10:00:00+07:00");

async function call(user: string, method: string, path: string, body?: unknown) {
  const res = await app.request(path, {
    method,
    headers: { "X-Dev-User": user, "X-Dev-Name": user, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json()) as any };
}

beforeEach(() => {
  clock = new Date("2026-12-14T10:00:00+07:00");
  app = createApp({
    db: openDb(":memory:"),
    devAuth: true,
    signingSecret: "test-secret",
    now: () => clock,
    verifyToken: async () => {
      throw new Error("no tokens");
    },
  });
});

/** owner (first admin) + Lan + Nam; restaurants A, B; Nam orders at A, u3 at B. */
async function setup() {
  await call("owner", "GET", "/api/me");
  const ids: Record<string, number> = {};
  for (const u of ["lan", "nam", "u3"]) ids[u] = (await call(u, "GET", "/api/me")).data.id;
  const A = (await call("owner", "POST", "/api/admin/restaurants", { name: "Quán A" })).data.id as number;
  const B = (await call("owner", "POST", "/api/admin/restaurants", { name: "Quán B" })).data.id as number;
  const dA = (await call("owner", "POST", `/api/admin/restaurants/${A}/menu-items`, { name: "Cơm", price: 40000 })).data.id;
  const dB = (await call("owner", "POST", `/api/admin/restaurants/${B}/menu-items`, { name: "Bún", price: 45000 })).data.id;
  const roundId = (await call("owner", "POST", "/api/admin/rounds", { date: "2026-12-14", restaurantIds: [A, B] })).data.id as number;
  await call("nam", "PUT", `/api/rounds/${roundId}/orders/${A}`, { items: [{ menuItemId: dA, quantity: 1 }] });
  const o3 = (await call("u3", "PUT", `/api/rounds/${roundId}/orders/${B}`, { items: [{ menuItemId: dB, quantity: 1 }] })).data.id;
  return { ids, A, B, dA, dB, roundId, o3 };
}

describe("admins per restaurant", () => {
  it("only the owner grants admin rights and picks restaurants; no pick = every restaurant", async () => {
    const { ids, A } = await setup();
    expect((await call("owner", "GET", "/api/me")).data).toMatchObject({ isOwner: true, adminRestaurantIds: [] });

    expect((await call("owner", "PATCH", `/api/admin/users/${ids.lan}`, { role: "admin" })).status).toBe(200);
    // an admin (not owner) cannot make admins nor demote the owner
    expect((await call("lan", "PATCH", `/api/admin/users/${ids.nam}`, { role: "admin" })).status).toBe(403);
    const ownerId = (await call("owner", "GET", "/api/me")).data.id;
    expect((await call("lan", "PATCH", `/api/admin/users/${ownerId}`, { status: "blocked" })).status).toBe(403);
    expect((await call("lan", "PUT", `/api/admin/users/${ids.lan}/restaurants`, { restaurantIds: [] })).status).toBe(403);
    // but may still manage members (approve / AI) while unrestricted
    expect((await call("lan", "PATCH", `/api/admin/users/${ids.nam}`, { aiOcr: true })).status).toBe(200);

    const r = await call("owner", "PUT", `/api/admin/users/${ids.lan}/restaurants`, { restaurantIds: [A] });
    expect(r.data).toMatchObject({ role: "admin", isOwner: false, adminRestaurantIds: [A] });
    expect((await call("owner", "PUT", `/api/admin/users/${ids.u3}/restaurants`, { restaurantIds: [A] })).data.error.code).toBe("not_admin");
  });

  it("an admin limited to restaurant A manages A's orders, vouchers and menu only", async () => {
    const { ids, A, B, dA, roundId, o3 } = await setup();
    await call("owner", "PATCH", `/api/admin/users/${ids.lan}`, { role: "admin" });
    await call("owner", "PUT", `/api/admin/users/${ids.lan}/restaurants`, { restaurantIds: [A] });

    const sum = (await call("lan", "GET", `/api/admin/rounds/${roundId}/summary`)).data;
    expect(sum.restaurants.map((r: any) => r.restaurantName)).toEqual(["Quán A"]);
    expect(sum).toMatchObject({ totalOrders: 1, totalAmount: 40000 });
    expect((await call("lan", "GET", `/api/admin/rounds/${roundId}/vouchers`)).data.restaurants).toHaveLength(1);
    expect((await call("lan", "GET", "/api/admin/restaurants")).data.map((r: any) => r.id)).toEqual([A]);

    // A: order for someone, mark sent, edit menu – ok
    const put = (rid: number, menuItemId: number) =>
      call("lan", "PUT", `/api/admin/rounds/${roundId}/orders`, { userId: ids.u3, restaurantId: rid, items: [{ menuItemId, quantity: 2 }] });
    expect((await put(A, dA)).status).toBe(200);
    expect((await call("lan", "POST", `/api/admin/rounds/${roundId}/restaurants/${A}/sent`, { sent: true })).status).toBe(200);
    expect((await call("lan", "POST", `/api/admin/restaurants/${A}/menu-items`, { name: "Cơm 2", price: 45000 })).status).toBe(201);

    // B and app-wide settings – no
    expect((await call("lan", "POST", `/api/admin/rounds/${roundId}/restaurants/${B}/sent`, { sent: true })).status).toBe(403);
    expect((await call("lan", "DELETE", `/api/admin/orders/${o3}`)).status).toBe(403);
    expect((await call("lan", "PATCH", `/api/admin/restaurants/${B}`, { name: "x" })).status).toBe(403);
    expect((await call("lan", "POST", "/api/admin/restaurants", { name: "Quán C" })).status).toBe(403);
    expect((await call("lan", "PATCH", `/api/admin/rounds/${roundId}`, { restaurantIds: [A] })).status).toBe(403);
    expect((await call("lan", "PUT", "/api/admin/auto-round", { enabled: false })).status).toBe(403);
    expect((await call("lan", "POST", `/api/admin/rounds/${roundId}/finalize`, { finalized: true })).status).toBe(403);
    expect((await call("lan", "PATCH", `/api/admin/users/${ids.nam}`, { aiOcr: true })).status).toBe(403);

    // removing the limit gives every restaurant back; removing admin clears it
    await call("owner", "PUT", `/api/admin/users/${ids.lan}/restaurants`, { restaurantIds: [] });
    expect((await call("lan", "GET", `/api/admin/rounds/${roundId}/summary`)).data.restaurants).toHaveLength(2);
    await call("owner", "PATCH", `/api/admin/users/${ids.lan}`, { role: "user" });
    expect((await call("lan", "GET", `/api/admin/rounds/${roundId}/summary`)).status).toBe(403);
  });
});

describe("fixed link /app", () => {
  it("redirects to the newest version reported by the builds; old builds cannot pull it back", async () => {
    app = createApp({
      db: openDb(":memory:"),
      devAuth: true,
      signingSecret: "s",
      now: () => clock,
      verifyToken: async () => {
        throw new Error("no tokens");
      },
      miniApp: { appId: "123", env: "TESTING" },
    });
    await call("owner", "GET", "/api/me");
    let res = await app.request("/app");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://zalo.me/s/123/");

    expect((await call("u1", "POST", "/api/app-version", { version: 26 })).data).toMatchObject({
      latest: 26,
      link: "https://zalo.me/s/123/?env=TESTING&version=26",
    });
    await call("u1", "POST", "/api/app-version", { version: 25 }); // an old shortcut opened
    res = await app.request("/app");
    expect(res.headers.get("location")).toBe("https://zalo.me/s/123/?env=TESTING&version=26");
    expect(((await (await app.request("/api/app-version")).json()) as any).latest).toBe(26);

    // only the owner may set it back by hand
    expect((await call("u1", "POST", "/api/app-version", { version: 20, force: true })).status).toBe(403);
    expect((await call("owner", "POST", "/api/app-version", { version: 20, force: true })).data.latest).toBe(20);
  });
});
