import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { createZaloVerifier } from "./auth.js";
import { openDb } from "./db.js";

const port = Number(process.env.PORT ?? 8787);
const devAuth = process.env.AUTH_DEV === "1";
const appSecret = (process.env.ZALO_APP_SECRET ?? "").trim();
if (!appSecret && !devAuth) {
  console.error("Missing ZALO_APP_SECRET (Zalo App secret key from developers.zalo.me). See .env.example");
  process.exit(1);
}
const db = openDb(process.env.DB_PATH ?? "./data/lunch.db");

const app = createApp({
  db,
  joinGate: true,
  verifyToken: createZaloVerifier({ appSecret }),
  devAuth,
  ocr: process.env.OPENAI_API_KEY?.trim()
    ? {
        apiKey: process.env.OPENAI_API_KEY.trim(),
        model: process.env.OPENAI_MODEL || "gpt-5.4-mini",
        reasoningEffort: process.env.OPENAI_REASONING_EFFORT || undefined,
        perUserDaily: Number(process.env.OCR_PER_USER_DAILY) || 30,
        globalDaily: Number(process.env.OCR_GLOBAL_DAILY) || 500,
      }
    : undefined,
  signingSecret: process.env.SIGNING_SECRET || `links:${appSecret || "dev-only"}`,
  adminZaloIds: (process.env.ADMIN_ZALO_IDS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
});

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`Lunch Time API listening on http://localhost:${info.port}${devAuth ? "  [AUTH_DEV=1 – dev login enabled]" : ""}`);
});
