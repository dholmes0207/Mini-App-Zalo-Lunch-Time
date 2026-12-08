/**
 * Cloudflare Workers entry. All requests go to ONE Durable Object ("main") that owns the
 * SQLite database (users, menus, orders, vouchers + images). One instance is plenty for a
 * 20–30 person team and gives strongly consistent, synchronous SQL.
 */
import { DurableObject } from "cloudflare:workers";
import { createApp } from "./app.js";
import { createZaloVerifier } from "./auth.js";
import { doDb } from "./do-db.js";

export interface Env {
  LUNCH: DurableObjectNamespace<LunchDO>;
  /** Zalo App secret key – set with `wrangler secret put ZALO_APP_SECRET`. */
  ZALO_APP_SECRET: string;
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
  /** "1" only in local `wrangler dev` (.dev.vars). Never set in production. */
  AUTH_DEV?: string;
}

export class LunchDO extends DurableObject<Env> {
  private app: ReturnType<typeof createApp>;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.app = createApp({
      db: doDb(ctx.storage),
      joinGate: true,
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
    });
  }

  async fetch(request: Request): Promise<Response> {
    return this.app.fetch(request);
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
} satisfies ExportedHandler<Env>;
