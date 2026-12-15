/**
 * Cloudflare Workers entry. All requests go to ONE Durable Object ("main") that owns the
 * SQLite database (users, menus, orders, vouchers + images). One instance is plenty for a
 * 20–30 person team and gives strongly consistent, synchronous SQL.
 */
import { DurableObject } from "cloudflare:workers";
import { createApp } from "./app.js";
import { createZaloVerifier } from "./auth.js";
import { zaloBotClient } from "./bot.js";
import { hmacHex } from "./crypto.js";
import { doDb } from "./do-db.js";

export interface Env {
  LUNCH: DurableObjectNamespace<LunchDO>;
  /** Zalo App secret key – set with `wrangler secret put ZALO_APP_SECRET`. */
  ZALO_APP_SECRET: string;
  /** "1" = new members must enter the team code (off: every tester who opens the app gets in). */
  JOIN_GATE?: string;
  /** Mini App ID, for the fixed link /app (redirects to the newest version). */
  ZALO_MINI_APP_ID?: string;
  /** "LIVE" once the app is published (then /app opens the live app); default Testing. */
  MINI_APP_ENV?: string;
  /** Optional: comma-separated Zalo user IDs that are always admin. */
  ADMIN_ZALO_IDS?: string;
  /** Optional: separate secret for signing image/ZIP links. */
  SIGNING_SECRET?: string;
  /** OpenAI API key for AI OCR (`wrangler secret put OPENAI_API_KEY`). Unset = on-device OCR only. */
  OPENAI_API_KEY?: string;
  /** Model name, e.g. "gpt-5.4-mini" (wrangler.toml [vars]). */
  OPENAI_MODEL?: string;
  OPENAI_REASONING_EFFORT?: string;
  OCR_PER_USER_DAILY?: string;
  OCR_GLOBAL_DAILY?: string;
  /** Zalo Bot token (bot.zaloplatforms.com) for reminders – `wrangler secret put ZALO_BOT_TOKEN`. Unset = off. */
  ZALO_BOT_TOKEN?: string;
  /** Messages per month the app may send (free plan: 3,000 incl. replies). */
  BOT_MONTHLY_LIMIT?: string;
  /** This Worker's public URL – the cron registers `${PUBLIC_URL}/bot/webhook` with Zalo by itself. */
  PUBLIC_URL?: string;
  /** Bot name shown to members ("tìm bot … trên Zalo") until an admin sets one. */
  BOT_DISPLAY_NAME?: string;
  /** "1" only in local `wrangler dev` (.dev.vars). Never set in production. */
  AUTH_DEV?: string;
}

export class LunchDO extends DurableObject<Env> {
  private app!: ReturnType<typeof createApp>;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => {
      const botToken = env.ZALO_BOT_TOKEN?.trim();
      this.app = createApp({
        db: doDb(ctx.storage),
        joinGate: env.JOIN_GATE === "1",
        autoRound: true,
        miniApp: env.ZALO_MINI_APP_ID ? { appId: env.ZALO_MINI_APP_ID, env: env.MINI_APP_ENV === "LIVE" ? "LIVE" : "TESTING" } : undefined,
        // trim(): a pasted secret may carry a trailing newline/space
        verifyToken: createZaloVerifier({ appSecret: env.ZALO_APP_SECRET.trim() }),
        signingSecret: env.SIGNING_SECRET || `links:${env.ZALO_APP_SECRET.trim()}`,
        devAuth: env.AUTH_DEV === "1",
        ocr: env.OPENAI_API_KEY?.trim()
          ? {
              apiKey: env.OPENAI_API_KEY.trim(),
              model: env.OPENAI_MODEL || "gpt-5.4-mini",
              reasoningEffort: env.OPENAI_REASONING_EFFORT || undefined,
              perUserDaily: Number(env.OCR_PER_USER_DAILY) || 30,
              globalDaily: Number(env.OCR_GLOBAL_DAILY) || 500,
            }
          : undefined,
        adminZaloIds: (env.ADMIN_ZALO_IDS ?? "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        bot: botToken
          ? {
              client: zaloBotClient(botToken),
              // derived from the token, so there is no extra secret to manage
              webhookSecret: await hmacHex(botToken, "zalo-bot-webhook"),
              monthlyLimit: Number(env.BOT_MONTHLY_LIMIT) || 2500,
              publicUrl: env.PUBLIC_URL || undefined,
              displayName: env.BOT_DISPLAY_NAME || undefined,
            }
          : undefined,
      });
    });
  }

  async fetch(request: Request): Promise<Response> {
    return this.app.fetch(request);
  }

  /** Called by the cron trigger (RPC). */
  async botTick() {
    return this.app.botTick();
  }
}

export default {
  async fetch(request, env): Promise<Response> {
    if (!env.ZALO_APP_SECRET) {
      return new Response("Server chưa có ZALO_APP_SECRET. Chạy: npx wrangler secret put ZALO_APP_SECRET", { status: 500 });
    }
    const stub = env.LUNCH.get(env.LUNCH.idFromName("main"));
    return stub.fetch(request);
  },
  async scheduled(_event, env, ctx): Promise<void> {
    // also opens today's round on time (even without the bot)
    if (!env.ZALO_APP_SECRET) return;
    const stub = env.LUNCH.get(env.LUNCH.idFromName("main"));
    ctx.waitUntil(
      stub.botTick().then(
        (r) => r.due && console.log("bot tick", r),
        (e) => console.error("bot tick failed", (e as Error).message),
      ),
    );
  },
} satisfies ExportedHandler<Env>;
