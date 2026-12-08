import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { openDb } from "../src/db.js";
import type { OcrConfig } from "../src/ocr.js";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);
const USAGE = { input_tokens: 1500, output_tokens: 120, output_tokens_details: { reasoning_tokens: 64 } };
const openaiReply = (obj: unknown, status = 200) =>
  new Response(
    JSON.stringify(status === 200 ? { output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(obj) }] }], usage: USAGE } : obj),
    { status },
  );

function make(ocr?: Partial<OcrConfig> & { fetchFn?: typeof fetch }) {
  return createApp({
    db: openDb(":memory:"),
    devAuth: true,
    signingSecret: "s",
    verifyToken: async () => {
      throw new Error("no tokens");
    },
    ocr: ocr ? { apiKey: "sk-test", model: "gpt-5.4-mini", reasoningEffort: "low", perUserDaily: 2, globalDaily: 3, ...ocr } : undefined,
  });
}
async function as(app: ReturnType<typeof make>, user: string, method: string, path: string, body?: unknown) {
  const res = await app.request(path, {
    method,
    headers: { "X-Dev-User": user, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json()) as any };
}
/** u1 (first user) is admin; give everyone else AI access. */
async function allowAll(app: ReturnType<typeof make>, ...users: string[]) {
  await as(app, "u1", "GET", "/api/me");
  for (const u of users) await as(app, u, "GET", "/api/me");
  expect((await as(app, "u1", "POST", "/api/admin/users/ai-ocr", { allowed: true })).status).toBe(200);
}
async function read(app: ReturnType<typeof make>, user: string, kind = "voucher") {
  const fd = new FormData();
  fd.append("kind", kind);
  fd.append("image", new File([JPEG], "v.jpg", { type: "image/jpeg" }));
  const res = await app.request("/api/ocr", { method: "POST", headers: { "X-Dev-User": user }, body: fd });
  return { status: res.status, data: (await res.json()) as any };
}

describe("AI OCR endpoint", () => {
  it("is disabled without an API key", async () => {
    const r = await read(make(), "u1");
    expect(r.status).toBe(503);
    expect(r.data.error.code).toBe("ocr_disabled");
  });

  it("sends the image with a strict JSON schema and returns cleaned voucher fields", async () => {
    const fetchFn = vi.fn(async () =>
      openaiReply({ code: "TCBNVBWED94A(2)", denomination: 10000, usesCount: 2, restaurantName: "Là cuốn - Vincom", usedAt: "14:08 02/12/2026" }),
    );
    const r = await read(make({ fetchFn: fetchFn as unknown as typeof fetch }), "u1");
    expect(r.status).toBe(200);
    expect(r.data.fields).toEqual({ code: "TCBNVBWED94A", denomination: 10000, usesCount: 2, restaurantName: "Là cuốn - Vincom", usedAt: "14:08 02/12/2026" });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.openai.com/v1/responses");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk-test");
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe("gpt-5.4-mini");
    expect(body.text.format).toMatchObject({ type: "json_schema", strict: true, name: "voucher" });
    expect(body.input[0].content[1].image_url).toMatch(/^data:image\/jpeg;base64,/);
    expect(body.store).toBe(false);
  });

  it("drops invalid values (e.g. a denomination that does not exist)", async () => {
    const fetchFn = vi.fn(async () => openaiReply({ code: null, denomination: 20000, usesCount: 0, restaurantName: "", usedAt: null }));
    const r = await read(make({ fetchFn: fetchFn as unknown as typeof fetch }), "u1");
    expect(r.data.fields).toEqual({ code: null, denomination: null, usesCount: null, restaurantName: null, usedAt: null });
  });

  it("reads transfer amounts", async () => {
    const fetchFn = vi.fn(async () => openaiReply({ amount: 10000 }));
    const r = await read(make({ fetchFn: fetchFn as unknown as typeof fetch }), "u1", "transfer");
    expect(r.data.fields).toEqual({ amount: 10000 });
  });

  it("enforces per-user and team daily limits", async () => {
    const fetchFn = vi.fn(async () => openaiReply({ amount: 10000 }));
    const app = make({ fetchFn: fetchFn as unknown as typeof fetch });
    await allowAll(app, "u2", "u3");
    expect((await read(app, "u1", "transfer")).status).toBe(200);
    expect((await read(app, "u1", "transfer")).status).toBe(200);
    const third = await read(app, "u1", "transfer");
    expect(third.status).toBe(429);
    expect(third.data.error.code).toBe("ocr_user_limit");
    expect((await read(app, "u2", "transfer")).status).toBe(200); // team total = 3
    expect((await read(app, "u3", "transfer")).data.error.code).toBe("ocr_global_limit");
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("OpenAI errors return 503, do not use up the quota, and show in /api/health", async () => {
    const fetchFn = vi.fn(async () => openaiReply({ error: { message: "The model `gpt-5.4-mini` does not exist" } }, 404));
    const app = make({ fetchFn: fetchFn as unknown as typeof fetch });
    for (let i = 0; i < 3; i++) expect((await read(app, "u1")).data.error.code).toBe("ocr_failed");
    const health = (await (await app.request("/api/health")).json()) as any;
    expect(health.ocr.enabled).toBe(true);
    expect(health.ocr.usedToday).toBe(0);
    expect(health.ocr.lastError.reason).toContain("does not exist");
    expect(JSON.stringify(health)).not.toContain("sk-test");
  });

  it("retries without the reasoning setting when the model rejects it", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(openaiReply({ error: { message: "Unsupported value: 'reasoning.effort'" } }, 400))
      .mockResolvedValueOnce(openaiReply({ amount: 20000 }));
    const r = await read(make({ fetchFn: fetchFn as unknown as typeof fetch }), "u1", "transfer");
    expect(r.data.fields.amount).toBe(20000);
    expect(JSON.parse((fetchFn.mock.calls[1] as any)[1].body).reasoning).toBeUndefined();
  });

  it("adds up OpenAI token usage per day in /api/health", async () => {
    const fetchFn = vi.fn(async () => openaiReply({ amount: 10000 }));
    const app = make({ fetchFn: fetchFn as unknown as typeof fetch, perUserDaily: 10, globalDaily: 10 });
    await allowAll(app, "u2");
    let health = (await (await app.request("/api/health")).json()) as any;
    expect(health.ocr.tokens.today).toMatchObject({ calls: 0, total: 0 });
    await read(app, "u1", "transfer");
    await read(app, "u2", "voucher");
    health = (await (await app.request("/api/health")).json()) as any;
    expect(health.ocr.tokens.today).toMatchObject({ calls: 2, input: 3000, output: 240, reasoning: 128, total: 3240, avgPerCall: 1620 });
    expect(health.ocr.tokens.lastDays).toHaveLength(1);
    expect(health.ocr.tokens.lastDays[0]).toMatchObject({ calls: 2, total: 3240 });
  });

  it("only admins and members allowed by an admin may use AI reading", async () => {
    const fetchFn = vi.fn(async () => openaiReply({ amount: 10000 }));
    const app = make({ fetchFn: fetchFn as unknown as typeof fetch });
    const admin = (await as(app, "u1", "GET", "/api/me")).data;
    expect(admin.aiOcr).toBe(true);
    const u2 = (await as(app, "u2", "GET", "/api/me")).data;
    expect(u2.aiOcr).toBe(false);

    const denied = await read(app, "u2", "transfer");
    expect(denied.status).toBe(403);
    expect(fetchFn).not.toHaveBeenCalled();
    expect((await as(app, "u2", "PATCH", `/api/admin/users/${u2.id}`, { aiOcr: true })).status).toBe(403);

    // one member
    expect((await as(app, "u1", "PATCH", `/api/admin/users/${u2.id}`, { aiOcr: true })).data).toMatchObject({ aiOcr: true, aiOcrGranted: true });
    expect((await as(app, "u2", "GET", "/api/me")).data.aiOcr).toBe(true);
    expect((await read(app, "u2", "transfer")).status).toBe(200);
    await as(app, "u1", "PATCH", `/api/admin/users/${u2.id}`, { aiOcr: false });
    expect((await read(app, "u2", "transfer")).status).toBe(403);

    // whole team at once; later newcomers are not included
    await as(app, "u3", "GET", "/api/me");
    expect((await as(app, "u1", "POST", "/api/admin/users/ai-ocr", { allowed: true })).data.changed).toBe(2);
    expect((await read(app, "u3", "transfer")).status).toBe(200);
    expect((await as(app, "u4", "GET", "/api/me")).data.aiOcr).toBe(false);
    await as(app, "u1", "POST", "/api/admin/users/ai-ocr", { allowed: false });
    expect((await read(app, "u2", "transfer")).status).toBe(403);
    expect((await read(app, "u1", "transfer")).status).toBe(200); // admins always
  });

  it("reports aiOcr=false when the server has no OpenAI key, even for admins", async () => {
    expect((await as(make(), "u1", "GET", "/api/me")).data.aiOcr).toBe(false);
  });
});
