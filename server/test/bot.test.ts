import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import type { BotClient } from "../src/bot.js";
import { openDb } from "../src/db.js";

let app: ReturnType<typeof createApp>;
let clock = new Date("2026-12-11T09:00:00+07:00");
let sent: { chatId: string; text: string }[] = [];
let failNext: number | null = null;

const client: BotClient = {
  getMe: async () => ({ ok: true, result: { id: "1", account_name: "bot.test" } }),
  setWebhook: async () => ({ ok: true }),
  sendMessage: async (chatId, text) => {
    if (failNext !== null) {
      const code = failNext;
      failNext = null;
      return { ok: false, errorCode: code, description: "fail" };
    }
    sent.push({ chatId, text });
    return { ok: true };
  },
};

async function call(user: string, method: string, path: string, body?: unknown) {
  const res = await app.request(path, {
    method,
    headers: { "X-Dev-User": user, "X-Dev-Name": user, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json()) as any };
}

async function botSays(chatId: string, text: string, secret = "hook-secret") {
  const res = await app.request("/bot/webhook", {
    method: "POST",
    headers: { "X-Bot-Api-Secret-Token": secret, "Content-Type": "application/json" },
    body: JSON.stringify({
      event_name: "message.text.received",
      message: { message_id: "m1", date: 1, from: { id: chatId, display_name: "x", is_bot: false }, chat: { id: chatId, chat_type: "PRIVATE" }, text },
    }),
  });
  return res.status;
}

const at = (hhmm: string) => (clock = new Date(`2026-12-11T${hhmm}:00+07:00`));

beforeEach(() => {
  clock = new Date("2026-12-11T09:00:00+07:00");
  sent = [];
  failNext = null;
  app = createApp({
    db: openDb(":memory:"),
    devAuth: true,
    joinGate: true,
    signingSecret: "test-secret",
    now: () => clock,
    verifyToken: async () => {
      throw new Error("no tokens");
    },
    bot: { client, webhookSecret: "hook-secret", monthlyLimit: 100 },
  });
});

async function setupTeam() {
  await call("admin", "GET", "/api/me");
  const { code } = (await call("admin", "POST", "/api/admin/join-code", { code: "random" })).data;
  await call("u1", "GET", "/api/me");
  await call("u1", "POST", "/api/join", { code });
  const r = (await call("admin", "POST", "/api/admin/restaurants", { name: "Quán A" })).data;
  const dish = (await call("admin", "POST", `/api/admin/restaurants/${r.id}/menu-items`, { name: "Cơm gà", price: 40000 })).data;
  const round = (
    await call("admin", "POST", "/api/admin/rounds", {
      date: "2026-12-11",
      restaurantIds: [r.id],
      times: { openTime: "09:45", softCloseTime: "10:30", hardCloseTime: "10:40", remindFromTime: "14:00", voucherDeadlineTime: "18:30" },
    })
  ).data;
  return { restaurantId: r.id as number, dishId: dish.id as number, roundId: round.id as number };
}

async function link(user: string, chatId: string) {
  const { code } = (await call(user, "POST", "/api/me/bot/code")).data;
  expect(code).toMatch(/^[A-Z2-9]{6}$/);
  expect(await botSays(chatId, `mã của mình: ${code.toLowerCase()}`)).toBe(200);
}

describe("Zalo Bot reminders", () => {
  it("links a member by code; rejects a wrong webhook secret", async () => {
    await setupTeam();
    expect((await call("u1", "GET", "/api/me/bot")).data).toMatchObject({ enabled: true, linked: false });
    expect(await botSays("chat-u1", "hello", "wrong")).toBe(403);
    expect(sent).toHaveLength(0);

    await botSays("chat-u1", "hello");
    expect(sent.pop()!.text).toContain("lấy mã kết nối");

    await link("u1", "chat-u1");
    expect(sent.pop()).toMatchObject({ chatId: "chat-u1", text: expect.stringContaining("Đã kết nối với u1") });
    expect((await call("u1", "GET", "/api/me/bot")).data).toMatchObject({ linked: true, muted: false });

    // a used code cannot be reused by someone else
    await botSays("chat-other", "TẮT");
    expect(sent.pop()!.text).toContain("lấy mã kết nối");
  });

  it("sends open / closing / voucher reminders once, only to those who need them", async () => {
    const { restaurantId, dishId, roundId } = await setupTeam();
    await link("u1", "chat-u1");
    await link("admin", "chat-admin");
    sent = [];

    at("09:30");
    expect(await app.botTick()).toEqual({ due: 0, sent: 0 });

    at("09:50");
    expect((await app.botTick()).sent).toBe(2);
    expect(sent.map((s) => s.chatId).sort()).toEqual(["chat-admin", "chat-u1"]);
    expect(sent[0].text).toContain("Đã mở đặt cơm trưa 11/12");
    expect(sent[0].text).toContain("Quán A");
    sent = [];
    expect((await app.botTick()).sent).toBe(0); // never twice

    // u1 orders; only admin (no order) gets the closing reminder
    expect((await call("u1", "PUT", `/api/rounds/${roundId}/orders/${restaurantId}`, { items: [{ menuItemId: dishId, quantity: 1 }] })).status).toBe(200);
    at("10:20");
    await app.botTick();
    expect(sent).toEqual([{ chatId: "chat-admin", text: expect.stringContaining("Còn 10 phút nữa chốt đơn") }]);
    sent = [];

    // voucher: u1 has an unpaid order
    at("14:05");
    await app.botTick();
    expect(sent).toEqual([{ chatId: "chat-u1", text: expect.stringContaining("Quán A: quán còn thiếu 40.000đ (bạn chưa gửi") }]);
  });

  it("TẮT mutes reminders; the monthly guard stops sending", async () => {
    await setupTeam();
    await link("u1", "chat-u1");
    await botSays("chat-u1", "tắt");
    expect(sent.pop()!.text).toContain("Đã tắt");
    expect((await call("u1", "GET", "/api/me/bot")).data.muted).toBe(true);
    at("09:50");
    expect((await app.botTick()).due).toBe(0);

    await call("u1", "PATCH", "/api/me/bot", { muted: false });
    failNext = 429;
    expect(await app.botTick()).toEqual({ due: 1, sent: 0 });
    const status = (await call("admin", "GET", "/api/admin/bot")).data;
    expect(status).toMatchObject({ enabled: true, linkedCount: 1, lastError: { code: 429 } });
  });

  it("admin setup registers the webhook on this server's URL", async () => {
    await call("admin", "GET", "/api/me");
    const res = await call("admin", "POST", "/api/admin/bot/setup", { name: "Bot Lunch Time" });
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ botName: "Bot Lunch Time", webhookUrl: "https://localhost/bot/webhook" });
    expect((await call("admin", "POST", "/api/admin/bot/test")).data.error.code).toBe("bot_not_linked");
  });

  it("cron connects the webhook by itself once the token is set (public URL configured)", async () => {
    const hooks: string[] = [];
    let tokenOk = false;
    const auto = createApp({
      db: openDb(":memory:"),
      devAuth: true,
      signingSecret: "s",
      now: () => clock,
      verifyToken: async () => {
        throw new Error("no tokens");
      },
      bot: {
        client: {
          ...client,
          getMe: async () => (tokenOk ? { ok: true, result: { account_name: "bot.x" } } : { ok: false, errorCode: 401, description: "Unauthorized" }),
          setWebhook: async (url) => (hooks.push(url), { ok: true }),
        },
        webhookSecret: "hook-secret",
        monthlyLimit: 100,
        publicUrl: "https://lunch.example.dev",
        displayName: "Bot Lunch Time",
      },
    });
    const health = async () => ((await (await auto.request("/api/health")).json()) as any).bot;

    await auto.botTick(); // bad token: error recorded, no webhook
    expect(await health()).toMatchObject({ enabled: true, connected: false, lastError: { code: 401 } });
    tokenOk = true;
    await auto.botTick(); // retried at most every 30 min
    expect(hooks).toEqual([]);
    clock = new Date(clock.getTime() + 31 * 60e3);
    await auto.botTick();
    expect(hooks).toEqual(["https://lunch.example.dev/bot/webhook"]);
    expect(await health()).toMatchObject({ connected: true, botName: "Bot Lunch Time", lastError: null });
    clock = new Date(clock.getTime() + 60 * 60e3);
    await auto.botTick(); // already connected for this token
    expect(hooks).toHaveLength(1);
  });
});
