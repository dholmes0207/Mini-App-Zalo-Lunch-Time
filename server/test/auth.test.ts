import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createZaloVerifier } from "../src/auth.js";

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("createZaloVerifier", () => {
  it("sends access_token + appsecret_proof and returns the Zalo id", async () => {
    const fetchFn = vi.fn(async () => reply({ id: "123", error: 0, message: "Success" }));
    const verify = createZaloVerifier({ appSecret: "s3cret", fetchFn: fetchFn as unknown as typeof fetch });
    expect(await verify("tok")).toEqual({ zaloId: "123" });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("graph.zalo.me/v2.0/me");
    const headers = init.headers as Record<string, string>;
    expect(headers.access_token).toBe("tok");
    expect(headers.appsecret_proof).toBe(createHmac("sha256", "s3cret").update("tok").digest("hex"));
  });

  it("caches verified tokens", async () => {
    const fetchFn = vi.fn(async () => reply({ id: "123", error: 0 }));
    const verify = createZaloVerifier({ appSecret: "x", fetchFn: fetchFn as unknown as typeof fetch });
    await verify("tok");
    await verify("tok");
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("rejects Zalo error responses", async () => {
    const fetchFn = vi.fn(async () => reply({ error: -501, message: "Invalid access token" }));
    const verify = createZaloVerifier({ appSecret: "x", fetchFn: fetchFn as unknown as typeof fetch });
    await expect(verify("bad")).rejects.toThrow(/-501/);
  });
});

describe("geo-restricted Graph responses (server outside Vietnam)", () => {
  it("verifier treats -501 'not inside Vietnam' as a valid token without an ID", async () => {
    const fetchFn = vi.fn(async () =>
      reply({ error: -501, message: "Personal information is limited due to IP address not inside Vietnam: 1.2.3.4" }),
    );
    const verify = createZaloVerifier({ appSecret: "x", fetchFn: fetchFn as unknown as typeof fetch });
    expect(await verify("tok")).toEqual({ zaloId: null, geoRestricted: true });
    expect(await verify("tok")).toEqual({ zaloId: null, geoRestricted: true }); // cached
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("other -501 messages are still rejected", async () => {
    const fetchFn = vi.fn(async () => reply({ error: -501, message: "Invalid access token" }));
    const verify = createZaloVerifier({ appSecret: "x", fetchFn: fetchFn as unknown as typeof fetch });
    await expect(verify("bad")).rejects.toThrow();
  });
});

describe("app auth in geo-restricted mode", async () => {
  const { createApp } = await import("../src/app.js");
  const { openDb } = await import("../src/db.js");
  const make = () =>
    createApp({
      db: openDb(":memory:"),
      signingSecret: "s",
      verifyToken: async (t) => {
        if (t === "bad") throw new Error("Zalo token rejected: error=452");
        return { zaloId: null, geoRestricted: true };
      },
    });
  const me = (app: ReturnType<typeof make>, token: string, id?: string) =>
    app.request("/api/me", { headers: { Authorization: `Bearer ${token}`, ...(id ? { "X-Zalo-User-Id": id } : {}) } });

  it("uses the app-provided Zalo user ID when the token is genuine", async () => {
    const app = make();
    const r = await me(app, "tok-a", "1655805839584095977");
    expect(r.status).toBe(200);
    expect(((await r.json()) as any).role).toBe("admin");
  });

  it("rejects invalid tokens even with an ID", async () => {
    expect((await me(make(), "bad", "1655805839584095977")).status).toBe(401);
  });

  it("requires a well-formed ID", async () => {
    const app = make();
    expect((await me(app, "tok-a")).status).toBe(401);
    expect((await me(app, "tok-a", "abc")).status).toBe(401);
  });

  it("pins the ID to the token (cannot switch identity with the same token)", async () => {
    const app = make();
    expect((await me(app, "tok-a", "1111111111")).status).toBe(200);
    expect((await me(app, "tok-a", "2222222222")).status).toBe(401);
    expect((await me(app, "tok-b", "2222222222")).status).toBe(200);
  });
});
