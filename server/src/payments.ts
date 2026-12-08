/** Phase 1b: vouchers / bank transfers attached to orders, checks, finalize, ZIP data, image retention. */
import type { DB } from "./db-types.js";
import { toBytes } from "./db-types.js";
import { badRequest, conflict, forbidden, notFound } from "./errors.js";
import { audit, getRound, userName, type UserRow } from "./service.js";
import { displayDate, formatVnd, roundStatus } from "./time.js";

export const DENOMINATIONS = [50000, 10000] as const;
export const IMAGE_RETENTION_DAYS = 3;
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

export type PaymentFlag = "restaurant_unverified" | "date_mismatch" | "date_unverified";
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
};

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
  return { total, paid, diff, status, flags, payments, closedAt: orderClosedAt(db, order.id) };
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
  const isAdmin = p.actor.role === "admin";
  if (status === "finalized") throw conflict("round_finalized", "Admin đã chốt ngày, không gửi thêm được");
  if (!isAdmin && status !== "locked") throw conflict("not_yet", "Chỉ gửi voucher sau khi đã khoá đơn");
  assertRestaurantOpen(db, order);

  if (!/^image\/(jpeg|png|webp)$/.test(p.image.mime)) throw badRequest("bad_image", "Ảnh phải là JPG, PNG hoặc WEBP");
  if (p.image.bytes.byteLength > MAX_IMAGE_BYTES) throw badRequest("image_too_big", "Ảnh quá lớn (tối đa 3MB)");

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

    const dup = db
      .prepare(
        `SELECT p.created_at, u.display_name, u.zalo_name, u.id FROM payments p JOIN users u ON u.id = p.submitted_by WHERE p.voucher_code=?`,
      )
      .get(code) as (Pick<UserRow, "display_name" | "zalo_name" | "id"> & { created_at: string }) | undefined;
    if (dup) throw conflict("duplicate_voucher", `Voucher ${code} đã được ${userName(dup)} gửi trước đó`);

    if (ocrName) {
      const matched = matchRestaurant(db, ocrName);
      if (matched !== null && matched !== order.restaurant_id) {
        const rn = (db.prepare("SELECT name FROM restaurants WHERE id=?").get(order.restaurant_id) as { name: string }).name;
        throw conflict("wrong_restaurant", `Voucher này dùng tại "${ocrName}", không phải quán ${rn} của đơn`);
      }
      if (matched === null) flags.push("restaurant_unverified");
    } else flags.push("restaurant_unverified");

    const d = parseUsedDate(usedAt);
    if (!d) flags.push("date_unverified");
    else if (d !== round.date) flags.push("date_mismatch");
  } else {
    amount = Number(p.input.amount);
    if (!Number.isInteger(amount) || amount < 1000 || amount > 2_000_000) throw badRequest("bad_amount", "Số tiền chuyển khoản không hợp lệ");
  }

  const late = Date.parse(round.voucher_deadline_at) < now.getTime() ? 1 : 0;
  const id = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO payments (order_id, submitted_by, type, voucher_code, denomination, uses_count, amount,
           ocr_restaurant_name, ocr_used_at, ocr_raw_text, flags, is_late, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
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
      );
    const pid = Number(info.lastInsertRowid);
    db.prepare("INSERT INTO payment_images (payment_id, mime, data, created_at) VALUES (?,?,?,?)").run(pid, p.image.mime, p.image.bytes, iso(now));
    if (order.user_id !== p.actor.id) audit(db, p.actor.id, "payment.on_behalf", "payment", pid, { orderId: order.id }, now);
    return pid;
  })();
  return paymentDto(db, db.prepare("SELECT * FROM payments WHERE id=?").get(id) as PaymentRow);
}

export function deletePayment(db: DB, p: { paymentId: number; actor: UserRow }, now: Date) {
  const pay = db.prepare("SELECT * FROM payments WHERE id=?").get(p.paymentId) as PaymentRow | undefined;
  if (!pay) throw notFound("Không tìm thấy ảnh");
  const order = getOrder(db, pay.order_id);
  const isAdmin = p.actor.role === "admin";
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
      const dup = db.prepare("SELECT id FROM payments WHERE voucher_code=? AND id<>?").get(code, id);
      if (dup) throw conflict("duplicate_voucher", `Mã ${code} đã có ở ảnh khác`);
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

  const restaurants = rs.map((r) => {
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
      count50,
      count10,
      voucherTotal,
      transferTotal,
      imageCount: pays.filter((p) => p.hasImage).length,
      notDone: os.filter((o) => o.status === "none" || o.status === "short").length,
      text: lines.join("\n"),
      orders: os,
    };
  });

  // Restaurants whose vouchers were already closed are done – don't remind for them.
  const pending = orderViews.filter((o) => (o.status === "none" || o.status === "short") && o.closedAt === null);
  const restaurantName = (id: number) => rs.find((r) => r.id === id)?.name ?? "";
  const remindText = pending.length
    ? [
        `📣 Nhắc gửi voucher – ${displayDate(round.date)} (hạn ${new Date(Date.parse(round.voucher_deadline_at) + 7 * 3600e3).toISOString().slice(11, 16)})`,
        ...pending.map(
          (o) => `- ${o.userName} (${restaurantName(o.restaurantId)}): ${o.status === "none" ? `chưa gửi ${formatVnd(o.total)}` : `còn thiếu ${formatVnd(-o.diff)}`}`,
        ),
      ].join("\n")
    : "";

  return {
    roundId,
    date: round.date,
    status: roundStatus(round, now),
    counts: {
      orders: orderViews.length,
      none: orderViews.filter((o) => o.status === "none").length,
      short: orderViews.filter((o) => o.status === "short").length,
      done: orderViews.filter((o) => o.status === "exact" || o.status === "over").length,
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
