/**
 * Zalo Bot (bot.zaloplatforms.com, beta) – personal reminders while the Mini App cannot send
 * notifications itself (that needs a published app + verified OA).
 *
 *  - A member gets a short code in the app (Tôi → Nhắc giờ qua Zalo) and sends it to the bot;
 *    the webhook links the bot chat to the member.
 *  - A cron tick (every 5 min in working hours) sends, at most once per round each:
 *      open     – ordering opened, to members who haven't ordered yet
 *      closing  – ~15 min before the order cut-off, to members who still haven't ordered
 *      voucher  – from "remind from" time, to members whose order is not (fully) paid
 *  - Free plan: 50 users per bot, 3,000 messages a month → monthly guard (BOT_MONTHLY_LIMIT).
 *
 * The bot token is part of the API URL: never log URLs or the token.
 */
import type { DB } from "./db-types.js";
import { badRequest } from "./errors.js";
import { isCovered, poolTotals } from "./payments.js";
import { audit, isPending, userName, type UserRow } from "./service.js";
import { displayDate, formatVnd, isoToVnTime, vnDate } from "./time.js";

// ---------- API client ----------
export type BotResult = { ok: boolean; errorCode?: number; description?: string; result?: Record<string, unknown> };

export interface BotClient {
  getMe(): Promise<BotResult>;
  setWebhook(url: string, secretToken: string): Promise<BotResult>;
  sendMessage(chatId: string, text: string): Promise<BotResult>;
}

export function zaloBotClient(token: string, fetchFn: typeof fetch = fetch): BotClient {
  const call = async (method: string, params: Record<string, unknown>): Promise<BotResult> => {
    try {
      const res = await fetchFn(`https://bot-api.zaloplatforms.com/bot${token}/${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error_code?: number; description?: string; result?: Record<string, unknown> };
      return { ok: !!j.ok, errorCode: j.error_code ?? (j.ok ? undefined : res.status), description: j.description, result: j.result };
    } catch (e) {
      // network error text only (the URL holds the token, so it is never included)
      return { ok: false, errorCode: 0, description: (e as Error).name };
    }
  };
  return {
    getMe: () => call("getMe", {}),
    setWebhook: (url, secretToken) => call("setWebhook", { url, secret_token: secretToken }),
    sendMessage: (chatId, text) => call("sendMessage", { chat_id: chatId, text: text.slice(0, 2000) }),
  };
}

export type BotConfig = {
  client: BotClient;
  /** Value Zalo sends back in X-Bot-Api-Secret-Token. */
  webhookSecret: string;
  monthlyLimit: number;
  /** Public base URL (e.g. https://lunch-time.x.workers.dev): lets the cron connect the webhook by itself. */
  publicUrl?: string;
  /** Name members search for on Zalo, when no admin has set one. */
  displayName?: string;
};

// ---------- settings / usage ----------
const getSetting = (db: DB, key: string) => (db.prepare("SELECT value FROM app_settings WHERE key=?").get(key) as { value: string } | undefined)?.value ?? null;
const setSetting = (db: DB, key: string, value: string) => db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES (?,?)").run(key, value);

const month = (now: Date) => vnDate(now).slice(0, 7);
export const usedThisMonth = (db: DB, now: Date) =>
  (db.prepare("SELECT count FROM bot_usage WHERE month=?").get(month(now)) as { count: number } | undefined)?.count ?? 0;
const countMessage = (db: DB, now: Date) =>
  db.prepare("INSERT INTO bot_usage (month, count) VALUES (?,1) ON CONFLICT(month) DO UPDATE SET count=count+1").run(month(now));

function recordError(db: DB, r: BotResult, now: Date) {
  setSetting(db, "bot_last_error", JSON.stringify({ at: now.toISOString(), code: r.errorCode ?? null, description: (r.description ?? "").slice(0, 200) }));
}

async function send(db: DB, bot: BotConfig, chatId: string, text: string, now: Date): Promise<BotResult> {
  if (usedThisMonth(db, now) >= bot.monthlyLimit) return { ok: false, errorCode: 429, description: "monthly limit (app)" };
  countMessage(db, now);
  const r = await bot.client.sendMessage(chatId, text);
  if (!r.ok) recordError(db, r, now);
  return r;
}

export const botName = (db: DB) => getSetting(db, "bot_name");

// ---------- linking ----------
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_TTL_MS = 30 * 60e3;

export function linkStatus(db: DB, userId: number) {
  const l = db.prepare("SELECT muted, linked_at FROM bot_links WHERE user_id=?").get(userId) as { muted: number; linked_at: string } | undefined;
  return { linked: !!l, muted: !!l?.muted, linkedAt: l?.linked_at ?? null };
}

export function createLinkCode(db: DB, userId: number, now: Date) {
  db.prepare("DELETE FROM bot_link_codes WHERE user_id=? OR expires_at < ?").run(userId, now.toISOString());
  let code = "";
  do {
    code = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => CODE_CHARS[b % CODE_CHARS.length]).join("");
  } while (db.prepare("SELECT 1 FROM bot_link_codes WHERE code=?").get(code));
  const expiresAt = new Date(now.getTime() + CODE_TTL_MS).toISOString();
  db.prepare("INSERT INTO bot_link_codes (code, user_id, expires_at) VALUES (?,?,?)").run(code, userId, expiresAt);
  return { code, expiresAt };
}

export function setMuted(db: DB, userId: number, muted: boolean) {
  const r = db.prepare("UPDATE bot_links SET muted=? WHERE user_id=?").run(muted ? 1 : 0, userId);
  if (!r.changes) throw badRequest("bot_not_linked", "Bạn chưa kết nối Zalo Bot");
  return linkStatus(db, userId);
}

export function unlink(db: DB, userId: number, now: Date) {
  db.prepare("DELETE FROM bot_links WHERE user_id=?").run(userId);
  audit(db, userId, "bot.unlink", "user", userId, {}, now);
  return linkStatus(db, userId);
}

// ---------- webhook ----------
export type BotUpdate = {
  event_name?: string;
  message?: { from?: { id?: string; display_name?: string; is_bot?: boolean }; chat?: { id?: string; chat_type?: string }; text?: string };
};

const HELP_LINKED =
  "Bot sẽ tự nhắn bạn khi mở đặt cơm, gần giờ chốt đơn (nếu bạn chưa đặt) và khi chưa gửi voucher.\nNhắn TẮT để ngừng nhận nhắc, BẬT để nhận lại.";

/** Handles one webhook update; returns the reply text (or null for no reply). Exported for tests. */
export function replyFor(db: DB, update: BotUpdate, now: Date, appName: string): { chatId: string; text: string } | null {
  const m = update.message;
  const chatId = m?.chat?.id;
  if (!chatId || m?.from?.is_bot) return null;
  if (m?.chat?.chat_type && m.chat.chat_type !== "PRIVATE") return null; // groups: stay silent
  if (update.event_name !== "message.text.received") {
    return { chatId, text: `Đây là bot tự động của ${appName}, chỉ đọc tin nhắn chữ. ${HELP_LINKED}` };
  }
  const text = (m?.text ?? "").trim();
  const upper = text.toUpperCase();
  const linked = db.prepare("SELECT user_id, muted FROM bot_links WHERE chat_id=?").get(chatId) as { user_id: number; muted: number } | undefined;

  const codeMatch = upper.match(/\b[A-Z2-9]{6}\b/g)?.find((c) => db.prepare("SELECT 1 FROM bot_link_codes WHERE code=?").get(c));
  if (codeMatch) {
    const row = db.prepare("SELECT user_id, expires_at FROM bot_link_codes WHERE code=?").get(codeMatch) as { user_id: number; expires_at: string };
    db.prepare("DELETE FROM bot_link_codes WHERE code=?").run(codeMatch);
    if (row.expires_at < now.toISOString()) return { chatId, text: "Mã đã hết hạn. Mở app → Tôi → Nhắc giờ qua Zalo để lấy mã mới." };
    const user = db.prepare("SELECT * FROM users WHERE id=?").get(row.user_id) as UserRow | undefined;
    if (!user || user.status !== "active" || isPending(db, user.id)) return { chatId, text: "Tài khoản này chưa vào nhóm đặt cơm." };
    db.transaction(() => {
      db.prepare("DELETE FROM bot_links WHERE chat_id=? OR user_id=?").run(chatId, user.id);
      db.prepare("INSERT INTO bot_links (user_id, chat_id, muted, linked_at) VALUES (?,?,0,?)").run(user.id, chatId, now.toISOString());
    })();
    audit(db, user.id, "bot.link", "user", user.id, {}, now);
    return { chatId, text: `✅ Đã kết nối với ${userName(user)} trong ${appName}. Đây là bot tự động.\n${HELP_LINKED}` };
  }
  if (!linked) {
    return {
      chatId,
      text: `Chào bạn! Đây là bot nhắc giờ tự động của ${appName}. Để nhận nhắc, mở app → Tôi → Nhắc giờ qua Zalo, lấy mã kết nối rồi gửi mã đó vào đây.`,
    };
  }
  if (/^(TẮT|TAT|STOP|OFF)$/.test(upper)) {
    db.prepare("UPDATE bot_links SET muted=1 WHERE chat_id=?").run(chatId);
    return { chatId, text: "Đã tắt nhắc giờ. Nhắn BẬT để nhận lại." };
  }
  if (/^(BẬT|BAT|START|ON)$/.test(upper)) {
    db.prepare("UPDATE bot_links SET muted=0 WHERE chat_id=?").run(chatId);
    return { chatId, text: "Đã bật nhắc giờ." };
  }
  return { chatId, text: `${linked.muted ? "Nhắc giờ đang TẮT." : "Nhắc giờ đang BẬT."}\n${HELP_LINKED}` };
}

export async function handleWebhook(db: DB, bot: BotConfig, update: BotUpdate, now: Date, appName: string) {
  const reply = replyFor(db, update, now, appName);
  if (reply) await send(db, bot, reply.chatId, reply.text, now);
}

// ---------- reminders ----------
type Recipient = { userId: number; chatId: string };
export type Reminder = Recipient & { roundId: number; kind: "open" | "closing" | "voucher"; text: string };

const OPEN_STOP_BEFORE_CLOSE_MS = 20 * 60e3; // too close to cut-off → the "closing" message covers it
const CLOSING_LEAD_MS = 15 * 60e3;

/** Reminders that are due now and not sent yet. Exported for tests. */
export function dueReminders(db: DB, now: Date, appName: string): Reminder[] {
  const round = db.prepare("SELECT * FROM rounds WHERE date=? AND finalized_at IS NULL").get(vnDate(now)) as
    | { id: number; date: string; open_at: string; soft_close_at: string; hard_close_at: string; remind_from_at: string; voucher_deadline_at: string }
    | undefined;
  if (!round) return [];
  const t = now.getTime();
  const at = (iso: string) => Date.parse(iso);
  const recipients = db
    .prepare(
      `SELECT b.user_id AS userId, b.chat_id AS chatId FROM bot_links b JOIN users u ON u.id=b.user_id
       WHERE b.muted=0 AND u.status='active' AND b.user_id NOT IN (SELECT user_id FROM pending_members)`,
    )
    .all() as Recipient[];
  if (!recipients.length) return [];
  const sent = new Set(
    (db.prepare("SELECT kind, user_id FROM bot_sent WHERE round_id=?").all(round.id) as { kind: string; user_id: number }[]).map((r) => `${r.kind}:${r.user_id}`),
  );
  const ordered = new Set(
    (db.prepare("SELECT DISTINCT user_id FROM orders WHERE round_id=? AND status='active'").all(round.id) as { user_id: number }[]).map((r) => r.user_id),
  );
  const out: Reminder[] = [];
  const add = (kind: Reminder["kind"], r: Recipient, text: string) => {
    if (!sent.has(`${kind}:${r.userId}`)) out.push({ ...r, roundId: round.id, kind, text });
  };
  const day = displayDate(round.date).slice(0, 5);
  const close = isoToVnTime(round.soft_close_at);

  if (t >= at(round.open_at) && t < at(round.soft_close_at) - OPEN_STOP_BEFORE_CLOSE_MS) {
    const names = (
      db.prepare("SELECT r.name FROM round_restaurants rr JOIN restaurants r ON r.id=rr.restaurant_id WHERE rr.round_id=? ORDER BY r.name").all(round.id) as {
        name: string;
      }[]
    )
      .map((r) => r.name)
      .join(", ");
    const text = [`🍱 Đã mở đặt cơm trưa ${day}.`, names && `Quán: ${names}.`, `Nhận đơn đến ${close}. Vào ${appName} để đặt nhé!`, "(Nhắn TẮT để ngừng nhận nhắc)"]
      .filter(Boolean)
      .join("\n");
    for (const r of recipients) if (!ordered.has(r.userId)) add("open", r, text);
  }

  if (t >= at(round.soft_close_at) - CLOSING_LEAD_MS && t < at(round.soft_close_at)) {
    const mins = Math.max(1, Math.round((at(round.soft_close_at) - t) / 60e3));
    const text = `⏰ Còn ${mins} phút nữa chốt đơn cơm trưa (${close}) mà bạn chưa đặt món hôm nay. Vào ${appName} để đặt nhé!`;
    for (const r of recipients) if (!ordered.has(r.userId)) add("closing", r, text);
  }

  if (t >= at(round.remind_from_at) && t < at(round.voucher_deadline_at)) {
    const deadline = isoToVnTime(round.voucher_deadline_at);
    const orders = db
      .prepare(
        `SELECT o.id, o.user_id, o.total_amount, o.restaurant_id, r.name AS restaurant_name FROM orders o JOIN restaurants r ON r.id=o.restaurant_id
         WHERE o.round_id=? AND o.status='active'
           AND NOT EXISTS (SELECT 1 FROM round_restaurant_closures c WHERE c.round_id=o.round_id AND c.restaurant_id=o.restaurant_id)`,
      )
      .all(round.id) as { id: number; user_id: number; total_amount: number; restaurant_id: number; restaurant_name: string }[];
    // Vouchers are pooled per restaurant: remind only for restaurants whose total is still short.
    const lines = new Map<number, string[]>();
    for (const o of orders) {
      const pool = poolTotals(db, round.id, o.restaurant_id);
      if (isCovered(pool.status)) continue;
      const sent = (
        db
          .prepare(
            `SELECT COALESCE(SUM(p.amount),0) s FROM payments p JOIN orders x ON x.id=p.order_id
             WHERE x.round_id=? AND x.restaurant_id=? AND x.status='active' AND p.submitted_by=?`,
          )
          .get(round.id, o.restaurant_id, o.user_id) as { s: number }
      ).s;
      const mine = sent === 0 ? `bạn chưa gửi, đơn của bạn ${formatVnd(o.total_amount)}` : `bạn đã gửi ${formatVnd(sent)}, đơn của bạn ${formatVnd(o.total_amount)}`;
      const line = `- ${o.restaurant_name}: quán còn thiếu ${formatVnd(-pool.diff)} (${mine})`;
      lines.set(o.user_id, [...(lines.get(o.user_id) ?? []), line]);
    }
    for (const r of recipients) {
      const l = lines.get(r.userId);
      if (l) add("voucher", r, [`🧾 Nhắc gửi voucher cơm trưa ${day} (hạn ${deadline}):`, ...l, `Vào ${appName} để gửi ảnh voucher / chuyển khoản cho quán.`].join("\n"));
    }
  }
  return out;
}

/** Cron tick: send what is due. Each reminder is recorded before sending, so it is never sent twice. */
/**
 * Connects the webhook without an admin (token just set, or replaced by a new bot's token).
 * Tries at most once every 30 minutes so a bad token does not hammer the API.
 */
export async function autoSetup(db: DB, bot: BotConfig, now: Date) {
  if (!bot.publicUrl || getSetting(db, "bot_webhook_for") === bot.webhookSecret.slice(0, 12)) return false;
  const tried = getSetting(db, "bot_setup_tried_at");
  if (tried && now.getTime() - Date.parse(tried) < 30 * 60e3) return false;
  setSetting(db, "bot_setup_tried_at", now.toISOString());
  try {
    await setup(db, bot, null, new URL("/bot/webhook", bot.publicUrl).toString(), null, now);
    return true;
  } catch {
    return false; // error is stored in bot_last_error (shown in /api/health and the admin card)
  }
}

export async function runTick(db: DB, bot: BotConfig, now: Date, appName: string) {
  await autoSetup(db, bot, now);
  const due = dueReminders(db, now, appName);
  let sentCount = 0;
  for (const r of due) {
    db.prepare("INSERT OR IGNORE INTO bot_sent (round_id, kind, user_id, sent_at, ok) VALUES (?,?,?,?,0)").run(r.roundId, r.kind, r.userId, now.toISOString());
    const res = await send(db, bot, r.chatId, r.text, now);
    if (res.ok) {
      sentCount++;
      db.prepare("UPDATE bot_sent SET ok=1 WHERE round_id=? AND kind=? AND user_id=?").run(r.roundId, r.kind, r.userId);
    } else if (res.errorCode === 429) break; // monthly quota used up
  }
  return { due: due.length, sent: sentCount };
}

// ---------- admin ----------
export function adminStatus(db: DB, bot: BotConfig | undefined, now: Date) {
  const err = getSetting(db, "bot_last_error");
  return {
    enabled: !!bot,
    connected: !!bot && getSetting(db, "bot_webhook_for") === bot.webhookSecret.slice(0, 12),
    botName: botName(db),
    /** From Zalo getMe at the last connect (null = not connected yet). */
    canJoinGroups: getSetting(db, "bot_can_join_groups") === null ? null : getSetting(db, "bot_can_join_groups") === "true",
    webhookUrl: getSetting(db, "bot_webhook_url"),
    linkedCount: (db.prepare("SELECT COUNT(*) AS n FROM bot_links").get() as { n: number }).n,
    sentThisMonth: usedThisMonth(db, now),
    monthlyLimit: bot?.monthlyLimit ?? 0,
    lastError: err ? (JSON.parse(err) as { at: string; code: number | null; description: string }) : null,
  };
}

/** Registers the webhook with Zalo and stores the bot's name (admin can override the display name). */
export async function setup(db: DB, bot: BotConfig, actor: UserRow | null, webhookUrl: string, name: string | null, now: Date) {
  const me = await bot.client.getMe();
  if (!me.ok) {
    recordError(db, me, now);
    throw badRequest("bot_token", `Zalo Bot từ chối token (mã ${me.errorCode ?? "?"}). Kiểm tra lại ZALO_BOT_TOKEN.`);
  }
  const wh = await bot.client.setWebhook(webhookUrl, bot.webhookSecret);
  if (!wh.ok) {
    recordError(db, wh, now);
    throw badRequest("bot_webhook", `Không cài được webhook (mã ${wh.errorCode ?? "?"}): ${(wh.description ?? "").slice(0, 120)}`);
  }
  setSetting(db, "bot_webhook_url", webhookUrl);
  setSetting(db, "bot_webhook_for", bot.webhookSecret.slice(0, 12));
  const finalName = name?.trim() || botName(db) || bot.displayName?.trim() || String(me.result?.account_name ?? "Zalo Bot");
  setSetting(db, "bot_name", finalName.slice(0, 60));
  setSetting(db, "bot_can_join_groups", String(me.result?.can_join_groups === true));
  db.prepare("DELETE FROM app_settings WHERE key='bot_last_error'").run();
  audit(db, actor?.id ?? null, "bot.setup", "settings", null, { webhookUrl, auto: !actor }, now);
  return adminStatus(db, bot, now);
}

/** Admin: send a test message to themselves (must be linked). */
export async function sendTest(db: DB, bot: BotConfig, actor: UserRow, now: Date, appName: string) {
  const l = db.prepare("SELECT chat_id FROM bot_links WHERE user_id=?").get(actor.id) as { chat_id: string } | undefined;
  if (!l) throw badRequest("bot_not_linked", "Bạn chưa kết nối Zalo Bot (mục Tôi → Nhắc giờ qua Zalo)");
  const r = await send(db, bot, l.chat_id, `🔔 Tin thử từ ${appName}: bot nhắc giờ đang hoạt động.`, now);
  if (!r.ok) throw badRequest("bot_send", `Gửi thử thất bại (mã ${r.errorCode ?? "?"}): ${(r.description ?? "").slice(0, 120)}`);
  return { ok: true };
}
