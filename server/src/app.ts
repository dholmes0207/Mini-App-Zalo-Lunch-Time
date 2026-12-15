import { zipSync } from "fflate";
import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import type { VerifyToken } from "./auth.js";
import * as bot from "./bot.js";
import { hmacHex, safeEqual } from "./crypto.js";
import { ICON_PNG_BASE64 } from "./icon.js";
import type { DB } from "./db-types.js";
import { badRequest, forbidden, HttpError, notFound } from "./errors.js";
import { importMenus, menuFileSchema } from "./menu-io.js";
import * as images from "./images.js";
import * as ocr from "./ocr.js";
import * as pay from "./payments.js";
import * as svc from "./service.js";
import { vnDate } from "./time.js";

export type AppDeps = {
  db: DB;
  verifyToken: VerifyToken;
  now?: () => Date;
  /** Accept `X-Dev-User: <zaloId>` instead of a real token. Local testing only. */
  devAuth?: boolean;
  adminZaloIds?: string[];
  /** Secret used to sign image / ZIP download links (img tags cannot send auth headers). */
  signingSecret: string;
  /** Server-side OCR via OpenAI; omitted = disabled (clients use on-device OCR). */
  ocr?: ocr.OcrConfig;
  /** Internal app: new users must enter the team code (or be approved by an admin) before using anything. */
  joinGate?: boolean;
  /** Open a round by itself on the configured weekdays (production on; tests opt in). */
  autoRound?: boolean;
  /** Zalo Bot reminders; omitted = disabled (no ZALO_BOT_TOKEN). */
  bot?: bot.BotConfig;
  /** The Mini App, for the fixed link /app that always opens its newest version. */
  miniApp?: { appId: string; env: "TESTING" | "LIVE" };
};

/** Short app name used in bot messages. */
const BOT_APP_NAME = "Lunch Time";

type Env = { Variables: { user: svc.UserRow } };

const hhmm = z.string().regex(/^\d{2}:\d{2}$/);
const timesSchema = z
  .object({
    openTime: hhmm,
    softCloseTime: hhmm,
    hardCloseTime: hhmm,
    remindFromTime: hhmm,
    voucherDeadlineTime: hhmm,
  })
  .partial();
const orderSchema = z.object({
  items: z
    .array(
      z.object({
        menuItemId: z.number().int(),
        quantity: z.number().int(),
        note: z.string().max(200).nullish(),
      }),
    )
    .max(30),
  note: z.string().max(300).nullish(),
});
const restaurantSchema = z.object({
  name: z.string().trim().min(1).max(100),
  voucherName: z.string().trim().max(200).nullish(),
  contact: z.string().trim().max(200).nullish(),
  note: z.string().trim().max(500).nullish(),
  isActive: z.boolean().optional(),
  autoInclude: z.boolean().optional(),
});
const menuSchema = z.object({
  name: z.string().trim().min(1).max(100),
  price: z.number().int().min(0).max(10_000_000),
  description: z.string().trim().max(300).nullish(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});

async function body<T extends z.ZodTypeAny>(c: Context, schema: T): Promise<z.infer<T>> {
  const json = await c.req.json().catch(() => {
    throw new HttpError(400, "bad_json", "Dữ liệu gửi lên không hợp lệ");
  });
  const r = schema.safeParse(json);
  if (!r.success) {
    const first = r.error.issues[0];
    throw new HttpError(400, "validation", `Dữ liệu không hợp lệ: ${first.path.join(".")} ${first.message}`);
  }
  return r.data;
}

const idParam = (c: Context, name: string) => {
  const n = Number(c.req.param(name));
  if (!Number.isInteger(n) || n <= 0) throw notFound();
  return n;
};

export function createApp(deps: AppDeps) {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  const app = new Hono<Env>();

  app.use("*", cors({ origin: "*", allowHeaders: ["Authorization", "Content-Type", "X-Zalo-User-Id", "X-Dev-User", "X-Dev-Name"] }));

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: { code: err.code, message: err.message } }, err.status);
    console.error(err);
    return c.json({ error: { code: "internal", message: "Lỗi hệ thống, vui lòng thử lại" } }, 500);
  });

  // Last auth failure reason (Zalo's error text only – no token/secret) to diagnose deployments.
  let lastAuthError: { at: string; reason: string } | null = null;
  // Last OpenAI OCR failure (error text only, never the key).
  let lastOcrError: { at: string; reason: string } | null = null;
  app.get("/api/health", (c) =>
    c.json({
      ok: true,
      build: "2026-12-15-auto-round-scopes",
      time: now().toISOString(),
      lastAuthError,
      // no token or secret here – only whether the bot is connected and how much it sent
      bot: (({ enabled, connected, botName, canJoinGroups, linkedCount, sentThisMonth, monthlyLimit, lastError }) => ({
        enabled,
        connected,
        botName,
        canJoinGroups,
        linkedCount,
        sentThisMonth,
        monthlyLimit,
        lastError,
      }))(bot.adminStatus(db, deps.bot, now())),
      ocr: deps.ocr
        ? {
            enabled: true,
            model: deps.ocr.model,
            usedToday: ocr.usageToday(db, vnDate(now())),
            globalDaily: deps.ocr.globalDaily,
            tokens: ocr.tokenStats(db, vnDate(now())),
            lastError: lastOcrError,
          }
        : { enabled: false },
    }),
  );

  // Public app icon (thumbnail for "share app" cards in Zalo chats).
  const iconBytes = Uint8Array.from(atob(ICON_PNG_BASE64), (ch) => ch.charCodeAt(0));
  app.get("/static/icon.png", (c) =>
    c.body(iconBytes as unknown as ArrayBuffer, 200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" }),
  );

  // ---- signed file links (no auth header possible for <img> / downloads) ----
  const LINK_TTL = 2 * 3600;
  const signLink = async (path: string) => {
    const exp = Math.floor(now().getTime() / 1000) + LINK_TTL;
    return `${path}?exp=${exp}&sig=${await hmacHex(deps.signingSecret, `${path}:${exp}`)}`;
  };
  const checkLink = async (c: Context) => {
    const exp = Number(c.req.query("exp"));
    const sig = c.req.query("sig") ?? "";
    if (!exp || exp < now().getTime() / 1000) throw new HttpError(403, "link_expired", "Link đã hết hạn, hãy mở lại từ app");
    if (!safeEqual(sig, await hmacHex(deps.signingSecret, `${c.req.path}:${exp}`))) throw forbidden("Link không hợp lệ");
  };
  const withImages = async (payments: pay.PaymentDto[]) =>
    Promise.all(payments.map(async (p) => ({ ...p, imageUrl: p.hasImage ? await signLink(`/files/payments/${p.id}`) : null })));
  const withPaymentState = async <T extends { id: number; totalAmount: number }>(o: T) => {
    const st = pay.orderPaymentState(db, o);
    return { ...o, payment: { ...st, payments: await withImages(st.payments) } };
  };

  // Menu images (restaurant QR codes, dish photos): link signed with the image version instead of an
  // expiry, so the URL stays stable (cacheable) until the image changes.
  const imgLink = async (path: string, ver: string) => `${path}?v=${encodeURIComponent(ver)}&sig=${await hmacHex(deps.signingSecret, `img:${path}:${ver}`)}`;
  const checkImgLink = async (c: Context) => {
    const v = c.req.query("v") ?? "";
    if (!v || !safeEqual(c.req.query("sig") ?? "", await hmacHex(deps.signingSecret, `img:${c.req.path}:${v}`))) throw forbidden("Link không hợp lệ");
  };
  type MenuDto = svc.Restaurant["menu"][number];
  const withDishUrl = async (m: MenuDto) => ({ ...m, imageUrl: m.imageAt ? await imgLink(`/files/menu-items/${m.id}`, m.imageAt) : null });
  const withRestaurantUrls = async (r: svc.Restaurant) => ({
    ...r,
    voucherQrUrl: r.voucherQrAt ? await imgLink(`/files/restaurants/${r.id}/voucher_qr`, r.voucherQrAt) : null,
    payQrUrl: r.payQrAt ? await imgLink(`/files/restaurants/${r.id}/pay_qr`, r.payQrAt) : null,
    menu: await Promise.all(r.menu.map(withDishUrl)),
  });
  const restaurantsWithUrls = (list: svc.Restaurant[]) => Promise.all(list.map(withRestaurantUrls));

  const serveImage = (c: Context, img: images.StoredImage | null) => {
    if (!img) throw notFound("Ảnh không tồn tại");
    return c.body(img.bytes as unknown as ArrayBuffer, 200, { "Content-Type": img.mime, "Cache-Control": "public, max-age=604800, immutable" });
  };
  // ---- fixed link that always opens the newest Mini App version ----
  // Testing links carry a version number (zalo.me/s/<id>/?env=TESTING&version=N), so every deploy used to need a new
  // link / shortcut. /app redirects to the newest version the server knows (each build reports its own number).
  const appLink = () => {
    const m = deps.miniApp;
    if (!m) return null;
    const v = svc.latestAppVersion(db);
    return m.env === "LIVE" || !v ? `https://zalo.me/s/${m.appId}/` : `https://zalo.me/s/${m.appId}/?env=TESTING&version=${v}`;
  };
  app.get("/app", (c) => {
    const link = appLink();
    if (!link) throw notFound();
    c.header("Cache-Control", "no-store");
    return c.redirect(link, 302);
  });
  app.get("/api/app-version", (c) => c.json({ latest: svc.latestAppVersion(db), link: appLink(), env: deps.miniApp?.env ?? null }));

  app.get("/files/restaurants/:id/:kind", async (c) => {
    await checkImgLink(c);
    return serveImage(c, images.getRestaurantImage(db, idParam(c, "id"), c.req.param("kind")));
  });
  app.get("/files/menu-items/:id", async (c) => {
    await checkImgLink(c);
    return serveImage(c, images.getMenuItemImage(db, idParam(c, "id")));
  });

  app.get("/files/payments/:id", async (c) => {
    await checkLink(c);
    const img = pay.getPaymentImage(db, idParam(c, "id"));
    if (!img) throw notFound("Ảnh đã bị xoá (quá 3 ngày) hoặc không tồn tại");
    return c.body(img.bytes as unknown as ArrayBuffer, 200, { "Content-Type": img.mime, "Cache-Control": "private, max-age=3600" });
  });
  app.get("/files/zip/:roundId/:restaurantId", async (c) => {
    await checkLink(c);
    const { filename, files } = pay.zipEntries(db, idParam(c, "roundId"), idParam(c, "restaurantId"), now());
    const zip = zipSync(files, { level: 0 });
    return c.body(zip as unknown as ArrayBuffer, 200, {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${filename}"`,
    });
  });

  // ---- Zalo Bot webhook (public; authenticated by the secret token Zalo echoes back) ----
  app.post("/bot/webhook", async (c) => {
    if (!deps.bot) return c.json({ message: "disabled" }, 404);
    if (!safeEqual(c.req.header("X-Bot-Api-Secret-Token") ?? "", deps.bot.webhookSecret)) return c.json({ message: "forbidden" }, 403);
    const update = (await c.req.json().catch(() => ({}))) as bot.BotUpdate;
    try {
      await bot.handleWebhook(db, deps.bot, update, now(), BOT_APP_NAME);
    } catch (e) {
      console.error("bot webhook failed", (e as Error).message);
    }
    return c.json({ message: "Success" });
  });

  // ---- housekeeping: drop voucher images older than 3 days (at most once an hour) ----
  let lastCleanup = 0;
  app.use("/api/*", async (_c, next) => {
    const t = now().getTime();
    if (t - lastCleanup > 3600e3) {
      lastCleanup = t;
      try {
        pay.cleanupImages(db, now());
      } catch (e) {
        console.error("cleanup failed", e);
      }
    }
    await next();
  });

  // ---- auth ----
  const tokenOwner = new Map<string, string>(); // access token -> claimed Zalo ID (geo-restricted mode)
  app.use("/api/*", async (c, next) => {
    let zaloId: string | undefined;
    const devUser = c.req.header("X-Dev-User");
    if (deps.devAuth && devUser) {
      zaloId = `dev:${devUser}`;
    } else {
      const auth = c.req.header("Authorization") ?? "";
      const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
      if (!token) throw new HttpError(401, "unauthenticated", "Chưa đăng nhập");
      let verified: Awaited<ReturnType<VerifyToken>>;
      try {
        verified = await deps.verifyToken(token);
      } catch (e) {
        // Visible in `wrangler tail` / server logs. Never log the token itself.
        console.error("auth: Zalo token verification failed:", (e as Error).message);
        lastAuthError = { at: now().toISOString(), reason: (e as Error).message.slice(0, 300) };
        throw new HttpError(401, "invalid_token", "Phiên đăng nhập Zalo không hợp lệ, hãy mở lại app");
      }
      if (verified.zaloId) {
        zaloId = verified.zaloId;
      } else {
        // Token is genuine but Zalo hides the ID from non-Vietnam IPs (Cloudflare):
        // use the ID the Mini App read via zmp-sdk getUserID(), pinned to this token.
        const claimed = c.req.header("X-Zalo-User-Id")?.trim() ?? "";
        if (!/^\d{5,30}$/.test(claimed)) throw new HttpError(401, "missing_user_id", "Thiếu thông tin tài khoản Zalo, hãy mở lại app");
        const bound = tokenOwner.get(token);
        if (bound && bound !== claimed) throw new HttpError(401, "invalid_token", "Phiên đăng nhập Zalo không hợp lệ, hãy mở lại app");
        if (!bound) {
          tokenOwner.set(token, claimed);
          if (tokenOwner.size > 2000) tokenOwner.delete(tokenOwner.keys().next().value!);
        }
        zaloId = claimed;
      }
    }
    const user = svc.upsertUser(db, zaloId, now(), {
      adminZaloIds: deps.adminZaloIds,
      name: deps.devAuth ? c.req.header("X-Dev-Name") : undefined,
      joinGate: deps.joinGate,
    });
    if (user.status === "blocked") throw forbidden("Tài khoản của bạn đã bị khoá");
    const open = c.req.path === "/api/me" || c.req.path === "/api/join" || c.req.path === "/api/me/profile";
    if (!open && svc.isPending(db, user.id)) throw new HttpError(403, "not_member", "Bạn chưa vào nhóm. Nhập mã nhóm do admin cung cấp.");
    c.set("user", user);
    await next();
  });

  const requireAdmin = async (c: Context<Env>, next: () => Promise<void>) => {
    if (c.get("user").role !== "admin") throw forbidden();
    await next();
  };

  // ---- me ----
  // aiOcr is only true when the server actually has AI reading enabled, so the app doesn't ask in vain.
  const meDto = (u: svc.UserRow) => {
    const p = svc.publicUser(db, u);
    return { ...p, aiOcr: p.aiOcr && !!deps.ocr };
  };
  app.get("/api/me", (c) => c.json(meDto(c.get("user"))));
  // Each build reports its version number when opened; the newest one is what /app opens. The owner can also set it.
  app.post("/api/app-version", async (c) => {
    const p = await body(c, z.object({ version: z.number().int().min(1).max(100000), force: z.boolean().optional() }));
    if (p.force && !svc.isOwner(db, c.get("user"))) throw forbidden("Chỉ chủ app đặt lại được số phiên bản");
    svc.reportAppVersion(db, p.version, now(), !!p.force);
    return c.json({ latest: svc.latestAppVersion(db), link: appLink(), env: deps.miniApp?.env ?? null });
  });
  // Wrong-code throttle: 10 tries per user per hour (kept in memory; enough for a small team).
  const joinTries = new Map<number, { n: number; until: number }>();
  app.post("/api/join", async (c) => {
    const { code } = await body(c, z.object({ code: z.string().max(40) }));
    const u = c.get("user");
    const t = joinTries.get(u.id);
    const nowMs = now().getTime();
    if (t && t.until > nowMs && t.n >= 10) throw new HttpError(429, "too_many_tries", "Nhập sai quá nhiều lần, thử lại sau 1 giờ");
    try {
      svc.joinWithCode(db, u, code, now());
    } catch (e) {
      if (e instanceof HttpError && e.code === "wrong_code") {
        joinTries.set(u.id, t && t.until > nowMs ? { n: t.n + 1, until: t.until } : { n: 1, until: nowMs + 3600e3 });
      }
      throw e;
    }
    joinTries.delete(u.id);
    return c.json(meDto(u));
  });
  app.put("/api/me/profile", async (c) => {
    const p = await body(
      c,
      z.object({
        zaloName: z.string().max(100).nullish(),
        avatarUrl: z.string().url().max(1000).nullish(),
        displayName: z.string().max(50).nullish(),
      }),
    );
    return c.json(meDto(svc.updateProfile(db, c.get("user").id, p)));
  });

  // ---- Zalo Bot reminders (me) ----
  const myBot = (u: svc.UserRow) => ({ enabled: !!deps.bot, botName: bot.botName(db), ...bot.linkStatus(db, u.id) });
  app.get("/api/me/bot", (c) => c.json(myBot(c.get("user"))));
  app.post("/api/me/bot/code", (c) => {
    if (!deps.bot) throw badRequest("bot_disabled", "Nhắc giờ qua Zalo chưa được bật");
    return c.json({ ...myBot(c.get("user")), ...bot.createLinkCode(db, c.get("user").id, now()) });
  });
  app.patch("/api/me/bot", async (c) => {
    const { muted } = await body(c, z.object({ muted: z.boolean() }));
    bot.setMuted(db, c.get("user").id, muted);
    return c.json(myBot(c.get("user")));
  });
  app.delete("/api/me/bot", (c) => {
    bot.unlink(db, c.get("user").id, now());
    return c.json(myBot(c.get("user")));
  });

  // ---- today (user view) ----
  app.get("/api/today", async (c) => {
    const t = now();
    const requested = c.req.query("date");
    // Today's round; otherwise any round currently taking orders (e.g. tomorrow's round opened early).
    // weekdays open by themselves (no admin needed)
    const round = requested
      ? svc.getRoundByDate(db, requested)
      : ((deps.autoRound ? svc.ensureAutoRound(db, t) : svc.getRoundByDate(db, vnDate(t))) ?? svc.getOpenRound(db, t));
    const date = round?.date ?? requested ?? vnDate(t);
    if (!round) return c.json({ date, serverTime: t.toISOString(), round: null, restaurants: [], myOrders: [], orderers: { peopleCount: 0, restaurants: [] } });
    const dto = svc.roundDto(db, round, t);
    return c.json({
      date,
      serverTime: t.toISOString(),
      round: dto,
      restaurants: await restaurantsWithUrls(svc.listRestaurants(db, { ids: dto.restaurantIds, activeOnly: true })),
      myOrders: await Promise.all(svc.listUserOrders(db, round.id, c.get("user").id).map(withPaymentState)),
      // everyone can see how many people ordered and who, per restaurant (names only)
      orderers: svc.roundOrderers(db, round.id),
    });
  });

  app.put("/api/rounds/:roundId/orders/:restaurantId", async (c) => {
    const input = await body(c, orderSchema);
    const user = c.get("user");
    const order = svc.upsertOrder(
      db,
      { roundId: idParam(c, "roundId"), restaurantId: idParam(c, "restaurantId"), userId: user.id, input, actor: user },
      now(),
    );
    return c.json(order);
  });

  app.delete("/api/orders/:orderId", (c) => {
    svc.cancelOrder(db, { orderId: idParam(c, "orderId"), actor: c.get("user") }, now());
    return c.json({ ok: true });
  });

  // ---- vouchers (phase 1b) ----
  app.get("/api/orders/:orderId/payments", async (c) => {
    const orderId = idParam(c, "orderId");
    const row = db
      .prepare(
        `SELECT o.*, u.display_name, u.zalo_name FROM orders o JOIN users u ON u.id=o.user_id WHERE o.id=? AND o.status='active'`,
      )
      .get(orderId) as { round_id: number; user_id: number; display_name: string | null; zalo_name: string | null } | undefined;
    if (!row) throw notFound("Không tìm thấy đơn");
    const round = svc.getRound(db, row.round_id);
    const order = svc.listUserOrders(db, row.round_id, row.user_id).find((o) => o.id === orderId)!;
    const restaurant = svc.listRestaurants(db, { ids: [order.restaurantId] })[0];
    const r = restaurant ? await withRestaurantUrls(restaurant) : null;
    return c.json({
      round: svc.roundDto(db, round, now()),
      order: await withPaymentState(order),
      restaurantQr: { voucherQrUrl: r?.voucherQrUrl ?? null, payQrUrl: r?.payQrUrl ?? null },
      ownerName: svc.userName({ ...row, id: row.user_id }),
      isMine: row.user_id === c.get("user").id,
    });
  });

  app.get("/api/rounds/:roundId/payable-orders", (c) => {
    const rid = c.req.query("restaurantId");
    return c.json(pay.payableOrders(db, idParam(c, "roundId"), rid ? Number(rid) : undefined));
  });

  const sha256Hex = async (bytes: Uint8Array) =>
    Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (b) => b.toString(16).padStart(2, "0")).join("");

  const paymentForm = async (c: Context) => {
    const form = await c.req.parseBody();
    const image = form["image"];
    if (!(image instanceof File)) throw badRequest("no_image", "Thiếu ảnh");
    const str = (k: string) => (typeof form[k] === "string" && form[k] !== "" ? (form[k] as string) : null);
    const num = (k: string) => (str(k) === null ? null : Number(str(k)));
    const type = str("type");
    if (type !== "voucher" && type !== "transfer") throw badRequest("bad_type", "Loại ảnh không hợp lệ");
    const input: pay.PaymentInput = {
      type,
      voucherCode: str("voucherCode"),
      denomination: num("denomination"),
      usesCount: num("usesCount"),
      amount: num("amount"),
      ocrRestaurantName: str("ocrRestaurantName"),
      ocrUsedAt: str("ocrUsedAt"),
      ocrRawText: str("ocrRawText"),
      editedFields: str("editedFields"),
    };
    const bytes = new Uint8Array(await image.arrayBuffer());
    input.imageSha = await sha256Hex(bytes);
    return { input, image: { mime: image.type, bytes } };
  };

  app.post("/api/orders/:orderId/payments", async (c) => {
    const { input, image } = await paymentForm(c);
    const created = pay.submitPayment(db, { orderId: idParam(c, "orderId"), actor: c.get("user"), input, image }, now());
    return c.json((await withImages([created]))[0], 201);
  });

  // ---- vouchers pooled per restaurant ----
  app.get("/api/rounds/:roundId/pools", (c) => c.json(pay.roundPools(db, idParam(c, "roundId"))));
  app.get("/api/rounds/:roundId/restaurants/:restaurantId/payments", async (c) => {
    const roundId = idParam(c, "roundId");
    const restaurantId = idParam(c, "restaurantId");
    const pool = pay.restaurantPool(db, roundId, restaurantId);
    const restaurant = svc.listRestaurants(db, { ids: [restaurantId] })[0];
    const r = restaurant ? await withRestaurantUrls(restaurant) : null;
    const me = c.get("user");
    const myOrder = svc.listUserOrders(db, roundId, me.id).find((o) => o.restaurantId === restaurantId) ?? null;
    return c.json({
      round: svc.roundDto(db, svc.getRound(db, roundId), now()),
      pool: { ...pool, payments: await withImages(pool.payments) },
      myOrder,
      restaurantQr: { voucherQrUrl: r?.voucherQrUrl ?? null, payQrUrl: r?.payQrUrl ?? null },
    });
  });
  app.post("/api/rounds/:roundId/restaurants/:restaurantId/payments", async (c) => {
    const { input, image } = await paymentForm(c);
    const created = pay.submitPoolPayment(
      db,
      { roundId: idParam(c, "roundId"), restaurantId: idParam(c, "restaurantId"), actor: c.get("user"), input, image },
      now(),
    );
    return c.json((await withImages([created]))[0], 201);
  });

  // Read a voucher / transfer screenshot with the OpenAI model (falls back to on-device OCR on any error).
  const aiRead = async (c: Context<Env>, kind: ocr.OcrKind, image: unknown) => {
    if (!deps.ocr) throw new HttpError(503, "ocr_disabled", "Đọc ảnh bằng AI chưa được bật");
    if (!svc.hasAiAccess(db, c.get("user"))) throw forbidden("Bạn chưa được admin cho phép đọc ảnh bằng AI");
    if (!(image instanceof File)) throw badRequest("no_image", "Thiếu ảnh");
    if (!/^image\/(jpeg|png|webp)$/.test(image.type)) throw badRequest("bad_image", "Ảnh phải là JPG, PNG hoặc WEBP");
    if (image.size > pay.MAX_IMAGE_BYTES) throw badRequest("image_too_big", "Ảnh quá lớn (tối đa 3MB)");
    ocr.takeQuota(db, deps.ocr, vnDate(now()), c.get("user").id);
    const t0 = Date.now();
    try {
      const bytes = new Uint8Array(await image.arrayBuffer());
      const fields = await ocr.runOcr(deps.ocr, kind, { mime: image.type, bytes }, (u) => ocr.addTokens(db, vnDate(now()), u));
      // the voucher later sent with this image is checked against what was read here
      if (kind !== "menu") pay.saveOcrRead(db, await sha256Hex(bytes), kind, fields, now());
      return c.json({ kind, fields, ms: Date.now() - t0 });
    } catch (e) {
      ocr.refundQuota(db, vnDate(now()), c.get("user").id);
      lastOcrError = { at: now().toISOString(), reason: String((e as Error).message ?? e).slice(0, 300) };
      console.error("ocr:", lastOcrError.reason);
      throw new HttpError(503, "ocr_failed", "Không đọc được ảnh bằng AI");
    }
  };
  app.post("/api/ocr", async (c) => {
    const form = await c.req.parseBody();
    const kind = form["kind"];
    if (kind !== "voucher" && kind !== "transfer") throw badRequest("bad_kind", "Loại ảnh không hợp lệ");
    return aiRead(c, kind, form["image"]);
  });

  app.delete("/api/payments/:id", (c) => {
    pay.deletePayment(db, { paymentId: idParam(c, "id"), actor: c.get("user") }, now());
    return c.json({ ok: true });
  });

  // ---- admin ----
  app.use("/api/admin/*", requireAdmin);

  // Admins the owner limited to some restaurants manage orders / vouchers / menu of those only.
  const scope = (c: Context<Env>) => svc.adminScope(db, c.get("user"));
  const fullAdminOnly = (c: Context<Env>) => {
    if (scope(c)) throw forbidden("Việc này chỉ admin quản lý mọi quán làm được");
  };
  const ownRestaurant = (c: Context<Env>, restaurantId: number) => {
    if (!svc.canManageRestaurant(db, c.get("user"), restaurantId)) throw forbidden("Bạn không được phân quản lý quán này");
  };
  const restaurantOfMenuItem = (id: number) =>
    (db.prepare("SELECT restaurant_id FROM menu_items WHERE id=?").get(id) as { restaurant_id: number } | undefined)?.restaurant_id ?? 0;
  const restaurantOfOrder = (id: number) =>
    (db.prepare("SELECT restaurant_id FROM orders WHERE id=?").get(id) as { restaurant_id: number } | undefined)?.restaurant_id ?? 0;
  const inScope = <T extends { restaurantId: number }>(c: Context<Env>, list: T[]) => {
    const s = scope(c);
    return s ? list.filter((r) => s.includes(r.restaurantId)) : list;
  };

  app.get("/api/admin/rounds/:id/vouchers", async (c) => {
    const ov = pay.roundVoucherOverview(db, idParam(c, "id"), now());
    const restaurants = await Promise.all(
      inScope(c, ov.restaurants).map(async (r) => ({
        ...r,
        orders: await Promise.all(r.orders.map(async (o) => ({ ...o, payments: await withImages(o.payments) }))),
      })),
    );
    return c.json({ ...ov, restaurants });
  });
  app.post("/api/admin/rounds/:id/finalize", async (c) => {
    fullAdminOnly(c);
    const p = await body(c, z.object({ finalized: z.boolean() }));
    pay.finalizeRound(db, c.get("user"), idParam(c, "id"), p.finalized, now());
    return c.json({ ok: true });
  });
  app.post("/api/admin/rounds/:id/restaurants/:restaurantId/close", async (c) => {
    ownRestaurant(c, idParam(c, "restaurantId"));
    const p = await body(c, z.object({ closed: z.boolean() }));
    pay.closeRestaurantVouchers(db, c.get("user"), idParam(c, "id"), idParam(c, "restaurantId"), p.closed, now());
    return c.json({ ok: true });
  });
  app.get("/api/admin/rounds/:id/restaurants/:restaurantId/zip-link", async (c) => {
    ownRestaurant(c, idParam(c, "restaurantId"));
    const path = `/files/zip/${idParam(c, "id")}/${idParam(c, "restaurantId")}`;
    return c.json({ path: await signLink(path) });
  });
  app.patch("/api/admin/payments/:id", async (c) => {
    const ofPayment = db.prepare("SELECT order_id FROM payments WHERE id=?").get(idParam(c, "id")) as { order_id: number } | undefined;
    if (ofPayment) ownRestaurant(c, restaurantOfOrder(ofPayment.order_id));
    const p = await body(
      c,
      z.object({
        voucherCode: z.string().optional(),
        denomination: z.number().int().optional(),
        usesCount: z.number().int().optional(),
        amount: z.number().int().optional(),
        clearFlags: z.boolean().optional(),
      }),
    );
    return c.json(pay.adminUpdatePayment(db, c.get("user"), idParam(c, "id"), p, now()));
  });
  app.post("/api/admin/import-menu", async (c) => {
    fullAdminOnly(c);
    const data = await body(c, menuFileSchema);
    return c.json(importMenus(db, data, now()));
  });

  app.get("/api/admin/bot", (c) => c.json(bot.adminStatus(db, deps.bot, now())));
  app.post("/api/admin/bot/setup", async (c) => {
    fullAdminOnly(c);
    if (!deps.bot) throw badRequest("bot_disabled", "Server chưa có ZALO_BOT_TOKEN");
    const { name } = await body(c, z.object({ name: z.string().max(60).nullish() }));
    const url = new URL("/bot/webhook", c.req.url);
    url.protocol = "https:";
    return c.json(await bot.setup(db, deps.bot, c.get("user"), url.toString(), name ?? null, now()));
  });
  app.post("/api/admin/bot/test", async (c) => {
    fullAdminOnly(c);
    if (!deps.bot) throw badRequest("bot_disabled", "Server chưa có ZALO_BOT_TOKEN");
    return c.json(await bot.sendTest(db, deps.bot, c.get("user"), now(), BOT_APP_NAME));
  });
  app.get("/api/admin/users", (c) => c.json(svc.listUsers(db)));
  app.get("/api/admin/join-code", (c) => c.json({ code: svc.getJoinCode(db) }));
  app.post("/api/admin/join-code", async (c) => {
    fullAdminOnly(c);
    const p = await body(c, z.object({ code: z.string().max(40).nullable() }));
    return c.json(svc.setJoinCode(db, c.get("user"), p.code, now()));
  });
  app.post("/api/admin/users/ai-ocr", async (c) => {
    fullAdminOnly(c);
    const p = await body(c, z.object({ allowed: z.boolean() }));
    return c.json(svc.setAiAccessForAll(db, c.get("user"), p.allowed, now()));
  });
  app.patch("/api/admin/users/:id", async (c) => {
    fullAdminOnly(c);
    const p = await body(
      c,
      z.object({
        role: z.enum(["user", "admin"]).optional(),
        status: z.enum(["active", "blocked"]).optional(),
        aiOcr: z.boolean().optional(),
        approve: z.literal(true).optional(),
      }),
    );
    return c.json(svc.updateUserAdmin(db, c.get("user"), idParam(c, "id"), p, now()));
  });

  // owner only: which restaurants an admin manages ([] = all)
  app.put("/api/admin/users/:id/restaurants", async (c) => {
    const p = await body(c, z.object({ restaurantIds: z.array(z.number().int()).max(100) }));
    return c.json(svc.setAdminRestaurants(db, c.get("user"), idParam(c, "id"), p.restaurantIds, now()));
  });

  app.get("/api/admin/restaurants", async (c) => {
    const s = scope(c);
    return c.json(await restaurantsWithUrls(svc.listRestaurants(db, s ? { ids: s } : {})));
  });
  app.post("/api/admin/restaurants", async (c) => {
    fullAdminOnly(c);
    const p = await body(c, restaurantSchema);
    return c.json(await withRestaurantUrls(svc.createRestaurant(db, c.get("user"), p, now())), 201);
  });
  app.patch("/api/admin/restaurants/:id", async (c) => {
    ownRestaurant(c, idParam(c, "id"));
    const p = await body(c, restaurantSchema.partial());
    return c.json(await withRestaurantUrls(svc.updateRestaurant(db, c.get("user"), idParam(c, "id"), p, now())));
  });
  app.post("/api/admin/restaurants/:id/menu-items", async (c) => {
    ownRestaurant(c, idParam(c, "id"));
    const p = await body(c, menuSchema);
    return c.json(await withDishUrl(svc.createMenuItem(db, c.get("user"), idParam(c, "id"), p, now())), 201);
  });
  app.patch("/api/admin/menu-items/:id", async (c) => {
    ownRestaurant(c, restaurantOfMenuItem(idParam(c, "id")));
    const p = await body(c, menuSchema.partial());
    return c.json(await withDishUrl(svc.updateMenuItem(db, c.get("user"), idParam(c, "id"), p, now())));
  });

  // ---- menu images & menu from photo ----
  const formImage = async (c: Context) => {
    const image = (await c.req.parseBody())["image"];
    if (!(image instanceof File)) throw badRequest("no_image", "Thiếu ảnh");
    return { mime: image.type, bytes: new Uint8Array(await image.arrayBuffer()) };
  };
  const restaurantImageKind = (c: Context) => {
    const k = c.req.param("kind") ?? "";
    if (!images.isRestaurantImageKind(k)) throw notFound();
    return k;
  };
  app.post("/api/admin/restaurants/:id/images/:kind", async (c) => {
    ownRestaurant(c, idParam(c, "id"));
    const id = idParam(c, "id");
    const kind = restaurantImageKind(c);
    images.setRestaurantImage(db, id, kind, await formImage(c), now());
    svc.audit(db, c.get("user").id, "restaurant.image_set", "restaurant", id, { kind }, now());
    return c.json(await withRestaurantUrls(svc.listRestaurants(db, { ids: [id] })[0]));
  });
  app.delete("/api/admin/restaurants/:id/images/:kind", async (c) => {
    ownRestaurant(c, idParam(c, "id"));
    const id = idParam(c, "id");
    const kind = restaurantImageKind(c);
    images.deleteRestaurantImage(db, id, kind);
    svc.audit(db, c.get("user").id, "restaurant.image_delete", "restaurant", id, { kind }, now());
    return c.json({ ok: true });
  });
  app.post("/api/admin/menu-items/:id/image", async (c) => {
    ownRestaurant(c, restaurantOfMenuItem(idParam(c, "id")));
    const id = idParam(c, "id");
    images.setMenuItemImage(db, id, await formImage(c), now());
    return c.json({ ok: true });
  });
  app.delete("/api/admin/menu-items/:id/image", (c) => {
    ownRestaurant(c, restaurantOfMenuItem(idParam(c, "id")));
    images.deleteMenuItemImage(db, idParam(c, "id"));
    return c.json({ ok: true });
  });
  app.post("/api/admin/menu-ocr", async (c) => aiRead(c, "menu", (await c.req.parseBody())["image"]));
  app.post("/api/admin/restaurants/:id/menu-from-photo", async (c) => {
    ownRestaurant(c, idParam(c, "id"));
    const p = await body(
      c,
      z.object({
        items: z
          .array(z.object({ name: menuSchema.shape.name, price: menuSchema.shape.price, description: menuSchema.shape.description }))
          .min(1)
          .max(150),
        hideMissing: z.boolean().default(false),
      }),
    );
    return c.json(svc.saveMenuFromPhoto(db, c.get("user"), idParam(c, "id"), p, now()));
  });
  app.delete("/api/admin/menu-items/:id", (c) => {
    ownRestaurant(c, restaurantOfMenuItem(idParam(c, "id")));
    svc.deleteMenuItem(db, c.get("user"), idParam(c, "id"), now());
    return c.json({ ok: true });
  });

  app.get("/api/admin/rounds", (c) => {
    if (deps.autoRound) svc.ensureAutoRound(db, now());
    return c.json(svc.listRounds(db, now()));
  });
  const autoRoundSchema = z.object({
    enabled: z.boolean().optional(),
    weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
    times: z
      .object({
        openTime: hhmm.optional(),
        softCloseTime: hhmm.optional(),
        hardCloseTime: hhmm.optional(),
        remindFromTime: hhmm.optional(),
        voucherDeadlineTime: hhmm.optional(),
      })
      .optional(),
  });
  app.get("/api/admin/auto-round", (c) => c.json(svc.getAutoRound(db)));
  app.put("/api/admin/auto-round", async (c) => {
    fullAdminOnly(c);
    const input = await body(c, autoRoundSchema);
    return c.json(svc.setAutoRound(db, c.get("user"), input as Partial<svc.AutoRound>, now()));
  });
  app.post("/api/admin/rounds", async (c) => {
    fullAdminOnly(c);
    const p = await body(
      c,
      z.object({ date: z.string(), restaurantIds: z.array(z.number().int()).min(1), times: timesSchema.optional() }),
    );
    return c.json(svc.createRound(db, c.get("user"), p, now()), 201);
  });
  app.patch("/api/admin/rounds/:id", async (c) => {
    fullAdminOnly(c);
    const p = await body(
      c,
      z.object({ restaurantIds: z.array(z.number().int()).min(1).optional(), times: timesSchema.optional(), openNow: z.boolean().optional() }),
    );
    return c.json(svc.updateRound(db, c.get("user"), idParam(c, "id"), p, now()));
  });
  app.delete("/api/admin/rounds/:id", (c) => {
    fullAdminOnly(c);
    svc.deleteRound(db, c.get("user"), idParam(c, "id"), now());
    return c.json({ ok: true });
  });
  app.get("/api/admin/rounds/:id/summary", (c) => {
    const sum = svc.roundSummary(db, idParam(c, "id"), now());
    if (!scope(c)) return c.json(sum);
    const restaurants = inScope(c, sum.restaurants);
    return c.json({
      ...sum,
      restaurants,
      totalOrders: restaurants.reduce((n, r) => n + r.orders.length, 0),
      totalAmount: restaurants.reduce((n, r) => n + r.totalAmount, 0),
    });
  });
  app.post("/api/admin/rounds/:id/restaurants/:restaurantId/sent", async (c) => {
    ownRestaurant(c, idParam(c, "restaurantId"));
    const p = await body(c, z.object({ sent: z.boolean() }));
    svc.markSent(db, c.get("user"), idParam(c, "id"), idParam(c, "restaurantId"), p.sent, now());
    return c.json({ ok: true });
  });

  app.put("/api/admin/rounds/:roundId/orders", async (c) => {
    const p = await body(c, orderSchema.extend({ userId: z.number().int(), restaurantId: z.number().int() }));
    ownRestaurant(c, p.restaurantId);
    const order = svc.upsertOrder(
      db,
      { roundId: idParam(c, "roundId"), restaurantId: p.restaurantId, userId: p.userId, input: p, actor: c.get("user"), byAdmin: true },
      now(),
    );
    return c.json(order);
  });
  app.delete("/api/admin/orders/:orderId", (c) => {
    ownRestaurant(c, restaurantOfOrder(idParam(c, "orderId")));
    svc.cancelOrder(db, { orderId: idParam(c, "orderId"), actor: c.get("user"), byAdmin: true }, now());
    return c.json({ ok: true });
  });

  return Object.assign(app, {
    /** Cron tick (Worker scheduled handler → Durable Object): sends due bot reminders. */
    botTick: async () => {
      // the cron also opens today's round on time, so the "đã mở đặt cơm" reminder goes out without anyone opening the app
      if (deps.autoRound) svc.ensureAutoRound(db, now());
      return deps.bot ? bot.runTick(db, deps.bot, now(), BOT_APP_NAME) : { due: 0, sent: 0 };
    },
  });
}
