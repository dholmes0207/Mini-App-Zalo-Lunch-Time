import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { openDb } from "../src/db.js";

let app: ReturnType<typeof createApp>;
let clock = new Date("2026-12-14T08:00:00+07:00"); // Monday

async function call(user: string, method: string, path: string, body?: unknown) {
  const res = await app.request(path, {
    method,
    headers: { "X-Dev-User": user, "X-Dev-Name": user, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json()) as any };
}

beforeEach(async () => {
  clock = new Date("2026-12-14T08:00:00+07:00");
  app = createApp({
    db: openDb(":memory:"),
    devAuth: true,
    autoRound: true,
    signingSecret: "test-secret",
    now: () => clock,
    verifyToken: async () => {
      throw new Error("no tokens");
    },
  });
  await call("admin", "GET", "/api/me");
  for (const name of ["Là Cuốn", "Bún cá chấm Hà Nội", "Won Won"]) await call("admin", "POST", "/api/admin/restaurants", { name });
});

describe("round opened automatically on weekdays", () => {
  it("opens Mon–Fri at 09:45 / 10:15 / 10:30 with every restaurant marked for it", async () => {
    const rests = (await call("admin", "GET", "/api/admin/restaurants")).data as any[];
    const bunCa = rests.find((r) => r.name.startsWith("Bún cá"));
    // new restaurants are in by default; turn one off like "bún cá chấm"
    expect(bunCa.autoInclude).toBe(true);
    await call("admin", "PATCH", `/api/admin/restaurants/${bunCa.id}`, { name: bunCa.name, autoInclude: false });

    const today = (await call("u1", "GET", "/api/today")).data;
    expect(today.round).toMatchObject({
      date: "2026-12-14",
      status: "scheduled",
      times: { openTime: "09:45", softCloseTime: "10:15", hardCloseTime: "10:30" },
    });
    expect(today.restaurants.map((r: any) => r.name).sort()).toEqual(["Là Cuốn", "Won Won"]);

    // admins still change today's restaurants as usual
    const all = rests.map((r) => r.id);
    expect((await call("admin", "PATCH", `/api/admin/rounds/${today.round.id}`, { restaurantIds: all })).status).toBe(200);
    expect((await call("u1", "GET", "/api/today")).data.restaurants).toHaveLength(3);

    clock = new Date("2026-12-14T09:50:00+07:00");
    expect((await call("u1", "GET", "/api/today")).data.round.status).toBe("open");
  });

  it("not on weekends, not when turned off, and not again on a day the admin deleted", async () => {
    clock = new Date("2026-12-15T11:00:00+07:00"); // Tuesday, after 10:30 – not opened that late
    expect((await call("u1", "GET", "/api/today")).data.round).toBeNull();

    clock = new Date("2026-12-19T09:00:00+07:00"); // Saturday
    expect((await call("u1", "GET", "/api/today")).data.round).toBeNull();

    clock = new Date("2026-12-21T09:00:00+07:00"); // Monday
    const r = (await call("u1", "GET", "/api/today")).data.round;
    expect(r.date).toBe("2026-12-21");
    expect((await call("admin", "DELETE", `/api/admin/rounds/${r.id}`)).status).toBe(200);
    expect((await call("u1", "GET", "/api/today")).data.round).toBeNull(); // a day off stays off

    await call("admin", "PUT", "/api/admin/auto-round", { enabled: false });
    clock = new Date("2026-12-22T09:00:00+07:00");
    expect((await call("u1", "GET", "/api/today")).data.round).toBeNull();

    const cfg = (await call("admin", "PUT", "/api/admin/auto-round", { enabled: true, weekdays: [2], times: { openTime: "09:30" } })).data;
    expect(cfg).toMatchObject({ enabled: true, weekdays: [2], times: { openTime: "09:30", softCloseTime: "10:15" } });
    expect((await call("u1", "GET", "/api/today")).data.round.times.openTime).toBe("09:30");
    expect((await call("u1", "PUT", "/api/admin/auto-round", { enabled: false })).status).toBe(403);
  });
});
