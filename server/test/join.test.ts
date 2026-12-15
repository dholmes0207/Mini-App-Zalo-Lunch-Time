import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { openDb } from "../src/db.js";

let app: ReturnType<typeof createApp>;

async function call(user: string, method: string, path: string, body?: unknown) {
  const res = await app.request(path, {
    method,
    headers: { "X-Dev-User": user, "X-Dev-Name": user, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json()) as any };
}

beforeEach(() => {
  app = createApp({
    db: openDb(":memory:"),
    devAuth: true,
    joinGate: true,
    signingSecret: "test-secret",
    now: () => new Date("2026-12-08T08:00:00+07:00"),
    verifyToken: async () => {
      throw new Error("no tokens");
    },
  });
});

describe("join gate (internal app)", () => {
  it("first user is admin and in; later users wait until they enter the team code", async () => {
    expect((await call("admin", "GET", "/api/me")).data).toMatchObject({ role: "admin", pending: false });

    const me = (await call("u1", "GET", "/api/me")).data;
    expect(me).toMatchObject({ role: "user", pending: true });
    const blocked = await call("u1", "GET", "/api/today");
    expect(blocked.status).toBe(403);
    expect(blocked.data.error.code).toBe("not_member");
    // a pending user may still set their display name
    expect((await call("u1", "PUT", "/api/me/profile", { displayName: "U Một" })).status).toBe(200);

    // no code yet
    expect((await call("u1", "POST", "/api/join", { code: "ABCD" })).data.error.code).toBe("join_closed");

    // admin sets a code (members cannot)
    expect((await call("u1", "POST", "/api/admin/join-code", { code: "random" })).status).toBe(403);
    expect((await call("admin", "POST", "/api/admin/join-code", { code: "a b" })).data.error.code).toBe("bad_code");
    const { code } = (await call("admin", "POST", "/api/admin/join-code", { code: "random" })).data;
    expect(code).toMatch(/^[A-Z2-9]{6}$/);
    expect((await call("admin", "GET", "/api/admin/join-code")).data.code).toBe(code);

    expect((await call("u1", "POST", "/api/join", { code: "WRONG1" })).data.error.code).toBe("wrong_code");
    const joined = await call("u1", "POST", "/api/join", { code: ` ${code.toLowerCase()} ` });
    expect(joined.status).toBe(200);
    expect(joined.data.pending).toBe(false);
    expect((await call("u1", "GET", "/api/today")).status).toBe(200);

    // turning the code off: new people can only be approved by an admin
    await call("admin", "POST", "/api/admin/join-code", { code: null });
    await call("u2", "GET", "/api/me");
    const users = (await call("admin", "GET", "/api/admin/users")).data as any[];
    const u2 = users.find((u) => u.name === "u2");
    expect(u2.pending).toBe(true);
    expect((await call("admin", "PATCH", `/api/admin/users/${u2.id}`, { approve: true })).data.pending).toBe(false);
    expect((await call("u2", "GET", "/api/today")).status).toBe(200);
  });

  it("limits wrong code attempts", async () => {
    await call("admin", "GET", "/api/me");
    await call("admin", "POST", "/api/admin/join-code", { code: "LUNCH2026" });
    for (let i = 0; i < 10; i++) await call("u1", "POST", "/api/join", { code: `NOPE${i}` });
    const r = await call("u1", "POST", "/api/join", { code: "LUNCH2026" });
    expect(r.status).toBe(429);
  });

  it("pending members are not included when AI is enabled for the whole team", async () => {
    await call("admin", "GET", "/api/me");
    await call("u1", "GET", "/api/me");
    expect((await call("admin", "POST", "/api/admin/users/ai-ocr", { allowed: true })).data.changed).toBe(0);
  });
});

describe("no join gate (testers only)", () => {
  it("lets every new tester in, and lets in those still waiting from when the gate was on", async () => {
    const db = openDb(":memory:");
    const make = (joinGate: boolean) =>
      createApp({
        db,
        devAuth: true,
        joinGate,
        signingSecret: "test-secret",
        now: () => new Date("2026-12-08T08:00:00+07:00"),
        verifyToken: async () => {
          throw new Error("no tokens");
        },
      });
    app = make(true);
    await call("admin", "GET", "/api/me");
    expect((await call("u1", "GET", "/api/me")).data.pending).toBe(true);

    app = make(false);
    expect((await call("u1", "GET", "/api/me")).data.pending).toBe(false);
    expect((await call("u1", "GET", "/api/today")).status).toBe(200);
    expect((await call("u2", "GET", "/api/me")).data).toMatchObject({ role: "user", pending: false });
  });
});
