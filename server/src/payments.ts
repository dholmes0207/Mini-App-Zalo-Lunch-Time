/** Phase 1b: vouchers / bank transfers attached to orders, checks, finalize, ZIP data, image retention. */
import type { DB } from "./db-types.js";
import { toBytes } from "./db-types.js";
import { badRequest, conflict, forbidden, notFound } from "./errors.js";
import { audit, canManageRestaurant, getRound, userName, type UserRow } from "./service.js";
import { displayDate, formatVnd, roundStatus } from "./time.js";

export const DENOMINATIONS = [50000, 10000] as const;
export const IMAGE_RETENTION_DAYS = 3;
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

/** code_reused: same voucher code as another image but a different usage time (multi-use 10k vouchers). */
/** manual_edit: a value read from the image was changed by hand before sending (admin should look). */
export type PaymentFlag = "restaurant_unverified" | "date_mismatch" | "date_unverified" | "code_reused" | "manual_edit";
export type PayStatus = "none" | "short" | "exact" | "over";

type PaymentRow = {
  id: number;
  order_id: number;
  submitted_by: number;
  type: "voucher" | "transfer";
  voucher_code: string | null;
  denomination: number | null;
  uses_count: number | null;
  amount: number;
  ocr_restaurant_name: string | null;
  ocr_used_at: string | null;
  flags: string;
  is_late: number;
  image_deleted_at: string | null;
  created_at: string;
};
type OrderLite = { id: number; round_id: number; user_id: number; restaurant_id: number; total_amount: number; status: string };

export type PaymentInput = {
  type: "voucher" | "transfer";
  voucherCode?: string | null;
  denomination?: number | null;
  usesCount?: number | null;
  amount?: number | null;
  ocrRestaurantName?: string | null;
  ocrUsedAt?: string | null;
  ocrRawText?: string | null;
  /** SHA-256 of the uploaded image bytes (computed by the server) – the same screenshot cannot be sent twice. */
  imageSha?: string | null;
  /** Fields the sender changed after the app read the image ("denomination,usedAt"…), as reported by the app. */
  editedFields?: string | null;
};

/** Remember what the AI read on an image, to check the payment later sent with the same image. */
export function saveOcrRead(db: DB, imageSha: string, kind: string, fields: unknown, now: Date) {
  db.prepare("INSERT OR REPLACE INTO ocr_reads (image_sha, kind, fields, created_at) VALUES (?,?,?,?)").run(imageSha, kind, JSON.stringify(fields), iso(now));
}

function ocrReadFor(db: DB, imageSha: string | null, kind: string): Record<string, unknown> | null {
  if (!imageSha) return null;
  const row = db.prepare("SELECT fields FROM ocr_reads WHERE image_sha=? AND kind=?").get(imageSha, kind) as { fields: string } | undefined;
  try {
    return row ? (JSON.parse(row.fields) as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const iso = (d: Date) => d.toISOString();

/** "Là cuốn - Vincom" -> "la cuon vincom" */
export function normalizeName(s: string) {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function slug(s: string) {
  return normalizeName(s).replace(/ /g, "_") || "x";
}

/** Extract YYYY-MM-DD from "14:08 02/12/2026" / "02/12/2026". */
export function parseUsedDate(s: string | null | undefined): string | null {
  const m = s?.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!m) return null;
  return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

/** "15:57 11/12/2026" (any spacing) → "2026-12-11 15:57"; null when the time cannot be read. */
export function usedAtKey(s: string | null | undefined): string | null {
  const m = s?.match(/(\d{1,2})\s*[:h]\s*(\d{2})\D+(\d{1,2})\s*\/\s*(\d{1,2})\s*\/\s*(\d{4})/);
  if (!m) return null;
  return `${m[5]}-${m[4].padStart(2, "0")}-${m[3].padStart(2, "0")} ${m[1].padStart(2, "0")}:${m[2]}`;
}

/**
 * A 10k voucher can be used several times: every use gives a new "Áp dụng voucher thành công" screen with
 * the SAME code but a different usage time. So a code may appear on several images, as long as the usage
 * times differ. Same code + same time (or a time we cannot compare) = the same screenshot sent twice.
 * Returns true when the code was already used (another use of the same voucher → flag it for the admin).
 */
function checkVoucherReuse(db: DB, code: string, usedAt: string | null, exceptId: number | null): boolean {
  const same = db
    .prepare(
      `SELECT p.id, p.ocr_used_at, u.display_name, u.zalo_name, u.id AS uid FROM payments p JOIN users u ON u.id = p.submitted_by
       WHERE p.voucher_code=? AND p.id<>?`,
    )
    .all(code, exceptId ?? 0) as { id: number; ocr_used_at: string | null; display_name: string | null; zalo_name: string | null; uid: number }[];
  if (!same.length) return false;
  const key = usedAtKey(usedAt);
  const clash = same.find((x) => !key || !usedAtKey(x.ocr_used_at) || usedAtKey(x.ocr_used_at) === key);
  if (clash) {
    const who = userName({ display_name: clash.display_name, zalo_name: clash.zalo_name, id: clash.uid });
    throw conflict(
      "duplicate_voucher",
      key && usedAtKey(clash.ocr_used_at) === key
        ? `Ảnh voucher ${code} (dùng lúc ${usedAt}) đã được ${who} gửi trước đó`
        : `Mã ${code} đã được ${who} gửi. Nếu đây là một lượt dùng khác của voucher này, hãy nhập đúng "Thời gian sử dụng" trên ảnh`,
    );
  }
  return true;
}

function getOrder(db: DB, id: number): OrderLite {
  const o = db.prepare("SELECT id, round_id, user_id, restaurant_id, total_amount, status FROM orders WHERE id=?").get(id) as OrderLite | undefined;
  if (!o || o.status !== "active") throw notFound("Không tìm thấy đơn");
  return o;
}

export function paymentDto(db: DB, p: PaymentRow) {
  const by = db.prepare("SELECT id, display_name, zalo_name FROM users WHERE id=?").get(p.submitted_by) as Pick<UserRow, "id" | "display_name" | "zalo_name">;
  return {
    id: p.id,
    orderId: p.order_id,
    submittedBy: p.submitted_by,
    submittedByName: userName(by),
    type: p.type,
    voucherCode: p.voucher_code,
    denomination: p.denomination,
    usesCount: p.uses_count,
    amount: p.amount,
    ocrRestaurantName: p.ocr_restaurant_name,
    ocrUsedAt: p.ocr_used_at,
    flags: JSON.parse(p.flags) as PaymentFlag[],
    isLate: !!p.is_late,
    hasImage: !p.image_deleted_at,
    createdAt: p.created_at,
  };
}
export type PaymentDto = ReturnType<typeof paymentDto>;

/** When the admin closed voucher collection for this round + restaurant (null = still open). */
export function restaurantClosedAt(db: DB, roundId: number, restaurantId: number): string | null {
  const row = db
    .prepare("SELECT closed_at FROM round_restaurant_closures WHERE round_id=? AND restaurant_id=?")
    .get(roundId, restaurantId) as { closed_at: string } | undefined;
  return row?.closed_at ?? null;
}

function orderClosedAt(db: DB, orderId: number): string | null {
  const row = db
    .prepare(
      `SELECT c.closed_at FROM orders o JOIN round_restaurant_closures c ON c.round_id=o.round_id AND c.restaurant_id=o.restaurant_id WHERE o.id=?`,
    )
    .get(orderId) as { closed_at: string } | undefined;
  return row?.closed_at ?? null;
}

function assertRestaurantOpen(db: DB, order: OrderLite) {
  if (restaurantClosedAt(db, order.round_id, order.restaurant_id)) {
    const rn = (db.prepare("SELECT name FROM restaurants WHERE id=?").get(order.restaurant_id) as { name: string }).name;
    throw conflict("restaurant_closed", `Admin đã chốt voucher quán ${rn}, không thay đổi được nữa`);
  }
}

export function orderPaymentState(db: DB, order: { id: number; total_amount?: number; totalAmount?: number }) {
  const total = order.total_amount ?? order.totalAmount ?? 0;
  const rows = db.prepare("SELECT * FROM payments WHERE order_id=? ORDER BY id").all(order.id) as PaymentRow[];
  const paid = rows.reduce((s, r) => s + r.amount, 0);
  const diff = paid - total;
  const status: PayStatus = rows.length === 0 ? "none" : diff < 0 ? "short" : diff === 0 ? "exact" : "over";
  const payments = rows.map((r) => paymentDto(db, r));
  const flags = [...new Set(payments.flatMap((p) => p.flags))];
  const o = db.prepare("SELECT round_id, restaurant_id FROM orders WHERE id=?").get(order.id) as { round_id: number; restaurant_id: number } | undefined;
  const pool = o ? poolTotals(db, o.round_id, o.restaurant_id) : { total, paid, diff, status, orderCount: 1 };
  return { total, paid, diff, status, flags, payments, closedAt: orderClosedAt(db, order.id), pool };
}

export const isCovered = (s: PayStatus) => s === "exact" || s === "over";

/**
 * Vouchers are pooled per restaurant: what counts is that all vouchers / transfers sent for a restaurant
 * cover the sum of its orders (some people send more, some less). Totals only, cheap.
 */
export function poolTotals(db: DB, roundId: number, restaurantId: number) {
  const o = db
    .prepare("SELECT COALESCE(SUM(total_amount),0) total, COUNT(*) n FROM orders WHERE round_id=? AND restaurant_id=? AND status='active'")
    .get(roundId, restaurantId) as { total: number; n: number };
  const p = db
    .prepare(
      `SELECT COALESCE(SUM(p.amount),0) paid, COUNT(p.id) n FROM payments p JOIN orders o ON o.id=p.order_id
       WHERE o.round_id=? AND o.restaurant_id=? AND o.status='active'`,
    )
    .get(roundId, restaurantId) as { paid: number; n: number };
  const diff = p.paid - o.total;
  const status: PayStatus = p.n === 0 ? "none" : diff < 0 ? "short" : diff === 0 ? "exact" : "over";
  return { total: o.total, paid: p.paid, diff, status, orderCount: o.n };
}
export type PoolTotals = ReturnType<typeof poolTotals>;

/**
 * One restaurant's pool in detail: totals, everyone who ordered there (with what they sent themselves),
 * helpers who sent vouchers without ordering there, and every voucher / transfer of the pool.
 */
export function restaurantPool(db: DB, roundId: number, restaurantId: number) {
  const rest = db.prepare("SELECT id, name FROM restaurants WHERE id=?").get(restaurantId) as { id: number; name: string } | undefined;
  if (!rest || !db.prepare("SELECT 1 FROM round_restaurants WHERE round_id=? AND restaurant_id=?").get(roundId, restaurantId)) {
    throw notFound("Quán không có trong đợt này");
  }
  const orders = db
    .prepare(
      `SELECT o.id, o.user_id, o.total_amount, u.display_name, u.zalo_name FROM orders o JOIN users u ON u.id=o.user_id
       WHERE o.round_id=? AND o.restaurant_id=? AND o.status='active' ORDER BY o.created_at, o.id`,
    )
    .all(roundId, restaurantId) as { id: number; user_id: number; total_amount: number; display_name: string | null; zalo_name: string | null }[];
  const rows = db
    .prepare(
      `SELECT p.* FROM payments p JOIN orders o ON o.id=p.order_id
       WHERE o.round_id=? AND o.restaurant_id=? AND o.status='active' ORDER BY p.id`,
    )
    .all(roundId, restaurantId) as PaymentRow[];
  const payments = rows.map((r) => paymentDto(db, r));
  const sentBy = new Map<number, number>();
  for (const p of payments) sentBy.set(p.submittedBy, (sentBy.get(p.submittedBy) ?? 0) + p.amount);
  const people = orders.map((o) => ({
    userId: o.user_id,
    userName: userName({ ...o, id: o.user_id }),
    orderId: o.id as number | null,
    orderTotal: o.total_amount,
    sent: sentBy.get(o.user_id) ?? 0,
  }));
  for (const p of payments) {
    if (people.some((x) => x.userId === p.submittedBy)) continue;
    people.push({ userId: p.submittedBy, userName: p.submittedByName, orderId: null, orderTotal: 0, sent: sentBy.get(p.submittedBy) ?? 0 });
  }
  return {
    roundId,
    restaurantId,
    restaurantName: rest.name,
    closedAt: restaurantClosedAt(db, roundId, restaurantId),
    ...poolTotals(db, roundId, restaurantId),
    people,
    payments,
  };
}
export type RestaurantPool = ReturnType<typeof restaurantPool>;

/** Every restaurant of a round with its pool totals (for "nộp hộ" – help any restaurant that is still short). */
export function roundPools(db: DB, roundId: number) {
  getRound(db, roundId);
  const rs = db
    .prepare(`SELECT r.id, r.name FROM round_restaurants rr JOIN restaurants r ON r.id=rr.restaurant_id WHERE rr.round_id=? ORDER BY r.name`)
    .all(roundId) as { id: number; name: string }[];
  return rs
    .map((r) => ({ restaurantId: r.id, restaurantName: r.name, closed: restaurantClosedAt(db, roundId, r.id) !== null, ...poolTotals(db, roundId, r.id) }))
    .filter((r) => r.orderCount > 0);
}

/**
 * Which order a voucher sent "for the restaurant" is stored on (payments always belong to an order):
 * the sender's own order there if they have one, otherwise the order that is the most short on its own
 * (oldest first on a tie). Only the restaurant total matters for "đủ", this just keeps the records tidy.
 */
export function pickPoolOrder(db: DB, roundId: number, restaurantId: number, userId: number): number {
  const orders = db
    .prepare("SELECT id, user_id, total_amount FROM orders WHERE round_id=? AND restaurant_id=? AND status='active' ORDER BY created_at, id")
    .all(roundId, restaurantId) as { id: number; user_id: number; total_amount: number }[];
  if (!orders.length) throw notFound("Quán này chưa có ai đặt");
  const own = orders.find((o) => o.user_id === userId);
  if (own) return own.id;
  let best = orders[0];
  let bestDiff = Infinity;
  for (const o of orders) {
    const paid = (db.prepare("SELECT COALESCE(SUM(amount),0) s FROM payments WHERE order_id=?").get(o.id) as { s: number }).s;
    const d = paid - o.total_amount;
    if (d < bestDiff) {
      bestDiff = d;
      best = o;
    }
  }
  return best.id;
}

/** Which restaurant (if any) does the name read from the voucher belong to? */
function matchRestaurant(db: DB, ocrName: string): number | null {
  const n = normalizeName(ocrName);
  if (n.length < 3) return null;
  const rs = db.prepare("SELECT id, name, voucher_name FROM restaurants").all() as { id: number; name: string; voucher_name: string | null }[];
  let best: { id: number; len: number } | null = null;
  for (const r of rs) {
    for (const cand of [r.voucher_name, r.name]) {
      if (!cand) continue;
      const c = normalizeName(cand);
      if (c.length >= 3 && (n.includes(c) || c.includes(n)) && (!best || c.length > best.len)) best = { id: r.id, len: c.length };
    }
  }
  return best?.id ?? null;
}

export function submitPayment(
  db: DB,
  p: { orderId: number; actor: UserRow; input: PaymentInput; image: { mime: string; bytes: Uint8Array } },
  now: Date,
) {
  const order = getOrder(db, p.orderId);
  const round = getRound(db, order.round_id);
  const status = roundStatus(round, now);
  // an admin limited to some restaurants is a plain member for the others
  const isAdmin = p.actor.role === "admin" && canManageRestaurant(db, p.actor, order.restaurant_id);
  if (status === "finalized") throw conflict("round_finalized", "Admin đã chốt ngày, không gửi thêm được");
  if (!isAdmin && status !== "locked") throw conflict("not_yet", "Chỉ gửi voucher sau khi đã khoá đơn");
  assertRestaurantOpen(db, order);

  if (!/^image\/(jpeg|png|webp)$/.test(p.image.mime)) throw badRequest("bad_image", "Ảnh phải là JPG, PNG hoặc WEBP");
  if (p.image.bytes.byteLength > MAX_IMAGE_BYTES) throw badRequest("image_too_big", "Ảnh quá lớn (tối đa 3MB)");

  const imageSha = p.input.imageSha ?? null;
  if (imageSha) {
    const same = db
      .prepare(
        `SELECT p.created_at, p.voucher_code, u.display_name, u.zalo_name, u.id FROM payments p JOIN users u ON u.id=p.submitted_by WHERE p.image_sha=?`,
      )
      .get(imageSha) as (Pick<UserRow, "display_name" | "zalo_name" | "id"> & { created_at: string; voucher_code: string | null }) | undefined;
    if (same) throw conflict("duplicate_image", `Ảnh này đã được ${userName(same)} gửi trước đó${same.voucher_code ? ` (mã ${same.voucher_code})` : ""}`);
  }

  const flags: PaymentFlag[] = [];
  let code: string | null = null;
  let denomination: number | null = null;
  let uses: number | null = null;
  let amount: number;

  const ocrName = p.input.ocrRestaurantName?.trim() || null;
  const usedAt = p.input.ocrUsedAt?.trim() || null;

  if (p.input.type === "voucher") {
    code = (p.input.voucherCode ?? "").toUpperCase().replace(/\s+/g, "");
    if (!/^[A-Z0-9]{6,24}$/.test(code)) throw badRequest("bad_code", "Mã voucher không hợp lệ");
    denomination = Number(p.input.denomination);
    if (!DENOMINATIONS.includes(denomination as never)) throw badRequest("bad_denomination", "Mệnh giá chỉ có 50.000đ hoặc 10.000đ");
    uses = Number(p.input.usesCount ?? 1);
    if (!Number.isInteger(uses) || uses < 1 || uses > 20) throw badRequest("bad_uses", "Số lượt phải từ 1 đến 20");
    amount = denomination * uses;

    // Only a voucher used on the day of this round counts: no old screenshots, no date left out.
    const usedDate = parseUsedDate(usedAt);
    const roundDay = round.date.split("-").reverse().join("/");
    if (!usedDate) {
      throw badRequest("no_used_date", `Thiếu ngày sử dụng trên voucher. Nhập "Thời gian sử dụng" đúng như trên ảnh (ngày ${roundDay})`);
    }
    if (usedDate !== round.date) {
      throw conflict(
        "wrong_used_date",
        `Voucher này dùng ngày ${usedDate.split("-").reverse().join("/")}, không phải ngày ${roundDay} của đợt. Kiểm tra lại ảnh hoặc "Thời gian sử dụng"`,
      );
    }

    // What the AI read on this very image: the value cannot be raised by hand.
    const read = ocrReadFor(db, imageSha, "voucher");
    if (read) {
      const vnd = (n: number) => formatVnd(n);
      if (typeof read.denomination === "number" && read.denomination !== denomination) {
        throw conflict("denomination_mismatch", `Ảnh ghi mệnh giá ${vnd(read.denomination)}, không phải ${vnd(denomination)}`);
      }
      if (typeof read.usesCount === "number" && read.usesCount !== uses) {
        throw conflict("uses_mismatch", `Ảnh ghi ${read.usesCount} lượt sử dụng, không phải ${uses} lượt`);
      }
      const readKey = usedAtKey(read.usedAt as string | null);
      if ((typeof read.code === "string" && read.code !== code) || (readKey && readKey !== usedAtKey(usedAt))) flags.push("manual_edit");
    }

    if (checkVoucherReuse(db, code, usedAt, null)) flags.push("code_reused");

    if (ocrName) {
      const matched = matchRestaurant(db, ocrName);
      if (matched !== null && matched !== order.restaurant_id) {
        const rn = (db.prepare("SELECT name FROM restaurants WHERE id=?").get(order.restaurant_id) as { name: string }).name;
        throw conflict("wrong_restaurant", `Voucher này dùng tại "${ocrName}", không phải quán ${rn} của đơn`);
      }
      if (matched === null) flags.push("restaurant_unverified");
    } else flags.push("restaurant_unverified");

  } else {
    amount = Number(p.input.amount);
    if (!Number.isInteger(amount) || amount < 1000 || amount > 2_000_000) throw badRequest("bad_amount", "Số tiền chuyển khoản không hợp lệ");
    const read = ocrReadFor(db, imageSha, "transfer");
    if (read && typeof read.amount === "number" && read.amount !== amount) flags.push("manual_edit");
  }
  if (p.input.editedFields?.trim() && !flags.includes("manual_edit")) flags.push("manual_edit");

  const late = Date.parse(round.voucher_deadline_at) < now.getTime() ? 1 : 0;
  const id = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO payments (order_id, submitted_by, type, voucher_code, denomination, uses_count, amount,
           ocr_restaurant_name, ocr_used_at, ocr_raw_text, flags, is_late, created_at, image_sha)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        order.id,
        p.actor.id,
        p.input.type,
        code,
        denomination,
        uses,
        amount,
        ocrName,
        usedAt,
        p.input.ocrRawText?.slice(0, 2000) ?? null,
        JSON.stringify(flags),
        late,
        iso(now),
        imageSha,
      );
    const pid = Number(info.lastInsertRowid);
    db.prepare("INSERT INTO payment_images (payment_id, mime, data, created_at) VALUES (?,?,?,?)").run(pid, p.image.mime, p.image.bytes, iso(now));
    if (order.user_id !== p.actor.id) audit(db, p.actor.id, "payment.on_behalf", "payment", pid, { orderId: order.id }, now);
    return pid;
  })();
  return paymentDto(db, db.prepare("SELECT * FROM payments WHERE id=?").get(id) as PaymentRow);
}

/** Send a voucher / transfer for a restaurant's pool (own order there, or "nộp hộ" without ordering there). */
export function submitPoolPayment(
  db: DB,
  p: { roundId: number; restaurantId: number; actor: UserRow; input: PaymentInput; image: { mime: string; bytes: Uint8Array } },
  now: Date,
) {
  restaurantPool(db, p.roundId, p.restaurantId); // 404 when the restaurant is not in this round
  const orderId = pickPoolOrder(db, p.roundId, p.restaurantId, p.actor.id);
  return submitPayment(db, { orderId, actor: p.actor, input: p.input, image: p.image }, now);
}

export function deletePayment(db: DB, p: { paymentId: number; actor: UserRow }, now: Date) {
  const pay = db.prepare("SELECT * FROM payments WHERE id=?").get(p.paymentId) as PaymentRow | undefined;
  if (!pay) throw notFound("Không tìm thấy ảnh");
  const order = getOrder(db, pay.order_id);
  const isAdmin = p.actor.role === "admin" && canManageRestaurant(db, p.actor, order.restaurant_id);
  if (!isAdmin && pay.submitted_by !== p.actor.id) throw forbidden("Chỉ người gửi hoặc admin mới xoá được");
  if (roundStatus(getRound(db, order.round_id), now) === "finalized") throw conflict("round_finalized", "Admin đã chốt ngày, không xoá được");
  assertRestaurantOpen(db, order);
  db.transaction(() => {
    db.prepare("DELETE FROM payment_images WHERE payment_id=?").run(pay.id);
    db.prepare("DELETE FROM payments WHERE id=?").run(pay.id);
    audit(db, p.actor.id, "payment.delete", "payment", pay.id, { orderId: pay.order_id, code: pay.voucher_code }, now);
  })();
}

export function adminUpdatePayment(
  db: DB,
  actor: UserRow,
  id: number,
  p: { voucherCode?: string; denomination?: number; usesCount?: number; amount?: number; clearFlags?: boolean },
  now: Date,
) {
  const pay = db.prepare("SELECT * FROM payments WHERE id=?").get(id) as PaymentRow | undefined;
  if (!pay) throw notFound("Không tìm thấy ảnh");
  let { voucher_code: code, denomination, uses_count: uses, amount } = pay;
  if (pay.type === "voucher") {
    if (p.voucherCode !== undefined) {
      code = p.voucherCode.toUpperCase().replace(/\s+/g, "");
      if (!/^[A-Z0-9]{6,24}$/.test(code)) throw badRequest("bad_code", "Mã voucher không hợp lệ");
      if (code !== pay.voucher_code) checkVoucherReuse(db, code, pay.ocr_used_at, id);
    }
    if (p.denomination !== undefined) {
      if (!DENOMINATIONS.includes(p.denomination as never)) throw badRequest("bad_denomination", "Mệnh giá chỉ có 50.000đ hoặc 10.000đ");
      denomination = p.denomination;
    }
    if (p.usesCount !== undefined) {
      if (!Number.isInteger(p.usesCount) || p.usesCount < 1 || p.usesCount > 20) throw badRequest("bad_uses", "Số lượt phải từ 1 đến 20");
      uses = p.usesCount;
    }
    amount = (denomination ?? 0) * (uses ?? 1);
  } else if (p.amount !== undefined) {
    if (!Number.isInteger(p.amount) || p.amount < 1000) throw badRequest("bad_amount", "Số tiền không hợp lệ");
    amount = p.amount;
  }
  db.prepare("UPDATE payments SET voucher_code=?, denomination=?, uses_count=?, amount=?, flags=? WHERE id=?").run(
    code,
    denomination,
    uses,
    amount,
    p.clearFlags ? "[]" : pay.flags,
    id,
  );
  audit(db, actor.id, "payment.admin_update", "payment", id, p, now);
  return paymentDto(db, db.prepare("SELECT * FROM payments WHERE id=?").get(id) as PaymentRow);
}

/** Orders of the same round + restaurant, for "gửi hộ" (send on behalf of someone). */
export function payableOrders(db: DB, roundId: number, restaurantId?: number) {
  const rows = db
    .prepare(
      `SELECT o.id, o.user_id, o.restaurant_id, o.total_amount, u.display_name, u.zalo_name, r.name AS restaurant_name
       FROM orders o JOIN users u ON u.id=o.user_id JOIN restaurants r ON r.id=o.restaurant_id
       WHERE o.round_id=? AND o.status='active' ${restaurantId ? "AND o.restaurant_id=?" : ""} ORDER BY r.name, u.display_name, u.zalo_name`,
    )
    .all(...(restaurantId ? [roundId, restaurantId] : [roundId])) as {
    id: number;
    user_id: number;
    restaurant_id: number;
    total_amount: number;
    display_name: string | null;
    zalo_name: string | null;
    restaurant_name: string;
  }[];
  return rows.map((o) => {
    const st = orderPaymentState(db, o);
    return {
      orderId: o.id,
      userId: o.user_id,
      userName: userName({ ...o, id: o.user_id }),
      restaurantId: o.restaurant_id,
      restaurantName: o.restaurant_name,
      total: st.total,
      paid: st.paid,
      diff: st.diff,
      status: st.status,
      closed: st.closedAt !== null,
    };
  });
}

// ---------- admin overview ----------
export function roundVoucherOverview(db: DB, roundId: number, now: Date) {
  const round = getRound(db, roundId);
  const rs = db
    .prepare(
      `SELECT r.id, r.name FROM round_restaurants rr JOIN restaurants r ON r.id = rr.restaurant_id WHERE rr.round_id=? ORDER BY r.name`,
    )
    .all(roundId) as { id: number; name: string }[];
  const orders = db
    .prepare(
      `SELECT o.*, u.display_name, u.zalo_name FROM orders o JOIN users u ON u.id=o.user_id
       WHERE o.round_id=? AND o.status='active' ORDER BY u.display_name, u.zalo_name`,
    )
    .all(roundId) as (OrderLite & { display_name: string | null; zalo_name: string | null })[];

  const orderViews = orders.map((o) => ({
    orderId: o.id,
    userId: o.user_id,
    userName: userName({ ...o, id: o.user_id }),
    restaurantId: o.restaurant_id,
    ...orderPaymentState(db, o),
  }));

  const pools = new Map(rs.map((r) => [r.id, restaurantPool(db, roundId, r.id)]));
  /**
   * Pooled per restaurant: once a restaurant is covered every order there counts as done; otherwise an
   * order is judged by what its owner sent themselves (vouchers sent "hộ" still help the restaurant total).
   */
  const effective = (o: (typeof orderViews)[number]): PayStatus => {
    const pool = pools.get(o.restaurantId);
    if (pool && isCovered(pool.status)) return "exact";
    const sent = pool?.people.find((p) => p.userId === o.userId)?.sent ?? 0;
    return sent === 0 ? "none" : sent < o.total ? "short" : "exact";
  };

  const restaurants = rs.map((r) => {
    const pool = pools.get(r.id)!;
    const os = orderViews.filter((o) => o.restaurantId === r.id);
    const pays = os.flatMap((o) => o.payments);
    const count50 = pays.filter((p) => p.type === "voucher" && p.denomination === 50000).reduce((s, p) => s + (p.usesCount ?? 1), 0);
    const count10 = pays.filter((p) => p.type === "voucher" && p.denomination === 10000).reduce((s, p) => s + (p.usesCount ?? 1), 0);
    const voucherTotal = pays.filter((p) => p.type === "voucher").reduce((s, p) => s + p.amount, 0);
    const transferTotal = pays.filter((p) => p.type === "transfer").reduce((s, p) => s + p.amount, 0);
    const orderTotal = os.reduce((s, o) => s + o.total, 0);
    const lines = [
      `🧾 Voucher ${r.name} – ${displayDate(round.date)}`,
      `Voucher 50k × ${count50}, 10k × ${count10} = ${formatVnd(voucherTotal)}`,
      ...(transferTotal ? [`Chuyển khoản: ${formatVnd(transferTotal)}`] : []),
      `Tổng: ${formatVnd(voucherTotal + transferTotal)} / đơn ${formatVnd(orderTotal)} · ${pays.length} ảnh`,
    ];
    return {
      restaurantId: r.id,
      restaurantName: r.name,
      closedAt: restaurantClosedAt(db, roundId, r.id),
      orderCount: os.length,
      orderTotal,
      /** Pool: everything sent for this restaurant vs. its orders. */
      paidTotal: pool.paid,
      diff: pool.diff,
      poolStatus: pool.status,
      people: pool.people,
      count50,
      count10,
      voucherTotal,
      transferTotal,
      imageCount: pays.filter((p) => p.hasImage).length,
      notDone: os.filter((o) => effective(o) !== "exact").length,
      text: lines.join("\n"),
      orders: os.map((o) => ({ ...o, sent: pool.people.find((p) => p.userId === o.userId)?.sent ?? 0 })),
    };
  });

  // Restaurants already covered or whose vouchers were closed are done – don't remind for them.
  const restaurantName = (id: number) => rs.find((r) => r.id === id)?.name ?? "";
  const shortPools = rs.map((r) => pools.get(r.id)!).filter((p) => p.orderCount > 0 && !isCovered(p.status) && p.closedAt === null);
  const remindText = shortPools.length
    ? [
        `📣 Nhắc gửi voucher – ${displayDate(round.date)} (hạn ${new Date(Date.parse(round.voucher_deadline_at) + 7 * 3600e3).toISOString().slice(11, 16)})`,
        ...shortPools.flatMap((p) => {
          const who = orderViews.filter((o) => o.restaurantId === p.restaurantId && effective(o) !== "exact");
          return [
            `🍽 ${restaurantName(p.restaurantId)}: còn thiếu ${formatVnd(-p.diff)} (đơn ${formatVnd(p.total)}, đã gửi ${formatVnd(p.paid)})`,
            ...who.map((o) => {
              const sent = p.people.find((x) => x.userId === o.userId)?.sent ?? 0;
              return `- ${o.userName}: ${sent === 0 ? `chưa gửi (đơn ${formatVnd(o.total)})` : `đã gửi ${formatVnd(sent)} / đơn ${formatVnd(o.total)}`}`;
            }),
          ];
        }),
        "Ai còn voucher có thể nộp hộ cho quán trong app.",
      ].join("\n")
    : "";

  return {
    roundId,
    date: round.date,
    status: roundStatus(round, now),
    counts: {
      orders: orderViews.length,
      none: orderViews.filter((o) => effective(o) === "none").length,
      short: orderViews.filter((o) => effective(o) === "short").length,
      done: orderViews.filter((o) => effective(o) === "exact").length,
      flagged: orderViews.filter((o) => o.flags.length > 0).length,
    },
    remindText,
    restaurants,
  };
}

export function finalizeRound(db: DB, actor: UserRow, roundId: number, finalized: boolean, now: Date) {
  const r = getRound(db, roundId);
  if (finalized && Date.parse(r.hard_close_at) > now.getTime()) throw conflict("not_locked", "Chỉ chốt được sau giờ khoá đơn");
  db.prepare("UPDATE rounds SET finalized_at=?, finalized_by=? WHERE id=?").run(finalized ? iso(now) : null, finalized ? actor.id : null, roundId);
  audit(db, actor.id, finalized ? "round.finalize" : "round.unfinalize", "round", roundId, undefined, now);
}

/**
 * Close (or reopen) voucher collection for ONE restaurant, so the admin can send its vouchers
 * as soon as everyone ordering there is done instead of waiting for the daily deadline.
 */
export function closeRestaurantVouchers(db: DB, actor: UserRow, roundId: number, restaurantId: number, closed: boolean, now: Date) {
  const r = getRound(db, roundId);
  if (r.finalized_at) throw conflict("round_finalized", "Đợt đã chốt ngày, không đổi được");
  if (!db.prepare("SELECT 1 FROM round_restaurants WHERE round_id=? AND restaurant_id=?").get(roundId, restaurantId)) {
    throw notFound("Quán không có trong đợt này");
  }
  if (closed && Date.parse(r.hard_close_at) > now.getTime()) throw conflict("not_locked", "Chỉ chốt được sau giờ khoá đơn");
  if (closed) {
    db.prepare("INSERT OR REPLACE INTO round_restaurant_closures (round_id, restaurant_id, closed_at, closed_by) VALUES (?,?,?,?)").run(
      roundId,
      restaurantId,
      iso(now),
      actor.id,
    );
  } else {
    db.prepare("DELETE FROM round_restaurant_closures WHERE round_id=? AND restaurant_id=?").run(roundId, restaurantId);
  }
  audit(db, actor.id, closed ? "restaurant.vouchers_close" : "restaurant.vouchers_reopen", "round", roundId, { restaurantId }, now);
}

// ---------- images / zip ----------
export function getPaymentImage(db: DB, paymentId: number) {
  const row = db.prepare("SELECT mime, data FROM payment_images WHERE payment_id=?").get(paymentId) as { mime: string; data: unknown } | undefined;
  if (!row) return null;
  return { mime: row.mime, bytes: toBytes(row.data) };
}

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export function zipEntries(db: DB, roundId: number, restaurantId: number, now: Date) {
  const ov = roundVoucherOverview(db, roundId, now);
  const r = ov.restaurants.find((x) => x.restaurantId === restaurantId);
  if (!r) throw notFound("Quán không có trong đợt này");
  const files: Record<string, Uint8Array> = {};
  for (const o of r.orders) {
    o.payments.forEach((p, i) => {
      const img = getPaymentImage(db, p.id);
      if (!img) return;
      const kind = p.type === "transfer" ? "CK" : `${(p.denomination ?? 0) / 1000}k${(p.usesCount ?? 1) > 1 ? `x${p.usesCount}` : ""}`;
      files[`${slug(o.userName)}_DH${o.orderId}_${i + 1}_${kind}.${EXT[img.mime] ?? "jpg"}`] = img.bytes;
    });
  }
  files["tom_tat.txt"] = new TextEncoder().encode(r.text + "\n");
  return { filename: `${slug(r.restaurantName)}_${ov.date}.zip`, files };
}

/** Delete images older than the retention period (text data is kept). Returns how many were removed. */
export function cleanupImages(db: DB, now: Date, days = IMAGE_RETENTION_DAYS) {
  db.prepare("DELETE FROM ocr_reads WHERE created_at < ?").run(new Date(now.getTime() - 7 * 86400e3).toISOString());
  const cutoff = new Date(now.getTime() - days * 86400e3).toISOString();
  const old = db.prepare("SELECT payment_id FROM payment_images WHERE created_at < ?").all(cutoff) as { payment_id: number }[];
  if (!old.length) return 0;
  db.transaction(() => {
    for (const { payment_id } of old) {
      db.prepare("DELETE FROM payment_images WHERE payment_id=?").run(payment_id);
      db.prepare("UPDATE payments SET image_deleted_at=? WHERE id=?").run(iso(now), payment_id);
    }
  })();
  return old.length;
}
