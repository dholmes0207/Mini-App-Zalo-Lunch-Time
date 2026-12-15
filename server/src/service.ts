import type { DB } from "./db-types.js";
import { badRequest, conflict, forbidden, notFound } from "./errors.js";
import { imageStamps } from "./images.js";
import {
  DEFAULT_TIMES,
  displayDate,
  formatVnd,
  isoToVnTime,
  roundStatus,
  vnDate,
  vnToIso,
  weekday,
  type RoundStatus,
  type RoundTimes,
} from "./time.js";

// ---------- row types ----------
export type UserRow = {
  id: number;
  zalo_id: string;
  zalo_name: string | null;
  display_name: string | null;
  avatar_url: string | null;
  role: "user" | "admin";
  status: "active" | "blocked";
  created_at: string;
};
type RestaurantRow = {
  id: number;
  name: string;
  voucher_name: string | null;
  contact: string | null;
  note: string | null;
  is_active: number;
  auto_include: number;
};
type MenuItemRow = {
  id: number;
  restaurant_id: number;
  name: string;
  price: number;
  description: string | null;
  is_active: number;
  sort_order: number;
};
export type RoundRow = {
  id: number;
  date: string;
  open_at: string;
  soft_close_at: string;
  hard_close_at: string;
  voucher_deadline_at: string;
  remind_from_at: string;
  finalized_at: string | null;
};
type OrderRow = {
  id: number;
  round_id: number;
  user_id: number;
  restaurant_id: number;
  total_amount: number;
  note: string | null;
  is_late: number;
  status: "active" | "cancelled";
  created_at: string;
  updated_at: string;
};
type OrderItemRow = {
  id: number;
  order_id: number;
  menu_item_id: number | null;
  name_snapshot: string;
  price_snapshot: number;
  quantity: number;
  note: string | null;
};

export type OrderInput = {
  items: { menuItemId: number; quantity: number; note?: string | null }[];
  note?: string | null;
};

// ---------- helpers ----------
const iso = (d: Date) => d.toISOString();

export function userName(u: Pick<UserRow, "display_name" | "zalo_name" | "id">) {
  return u.display_name?.trim() || u.zalo_name?.trim() || `Người dùng #${u.id}`;
}

export function audit(db: DB, actorId: number | null, action: string, entity: string, entityId: number | null, data: unknown, now: Date) {
  db.prepare(
    "INSERT INTO audit_logs (actor_id, action, entity, entity_id, data, created_at) VALUES (?,?,?,?,?,?)",
  ).run(actorId, action, entity, entityId, data === undefined ? null : JSON.stringify(data), iso(now));
}

// ---------- users ----------
/** AI image reading (costs OpenAI tokens): admins always, other members only when an admin allowed it. */
export function hasAiAccess(db: DB, u: Pick<UserRow, "id" | "role">) {
  return u.role === "admin" || !!db.prepare("SELECT 1 FROM ai_ocr_access WHERE user_id=?").get(u.id);
}

export const isPending = (db: DB, userId: number) => !!db.prepare("SELECT 1 FROM pending_members WHERE user_id=?").get(userId);

/** The app owner: set in settings, else the first admin. Only the owner grants admin rights and restaurants. */
export function ownerId(db: DB): number | null {
  const set = db.prepare("SELECT value FROM app_settings WHERE key='owner_user_id'").get() as { value: string } | undefined;
  if (set) return Number(set.value);
  return (db.prepare("SELECT MIN(id) AS id FROM users WHERE role='admin'").get() as { id: number | null }).id;
}
export const isOwner = (db: DB, u: Pick<UserRow, "id" | "role">) => u.role === "admin" && ownerId(db) === u.id;

/** Restaurants an admin manages; null = all of them (no limit set, or the owner). Members: []. */
export function adminScope(db: DB, u: Pick<UserRow, "id" | "role">): number[] | null {
  if (u.role !== "admin") return [];
  if (isOwner(db, u)) return null;
  const ids = (db.prepare("SELECT restaurant_id FROM admin_restaurants WHERE user_id=? ORDER BY restaurant_id").all(u.id) as { restaurant_id: number }[]).map(
    (r) => r.restaurant_id,
  );
  return ids.length ? ids : null;
}
export function canManageRestaurant(db: DB, u: Pick<UserRow, "id" | "role">, restaurantId: number) {
  const scope = adminScope(db, u);
  return scope === null || scope.includes(restaurantId);
}

/** Owner only: limit an admin to some restaurants ([] = every restaurant). */
export function setAdminRestaurants(db: DB, actor: UserRow, userId: number, restaurantIds: number[], now: Date) {
  if (!isOwner(db, actor)) throw forbidden("Chỉ chủ app mới phân quyền quán cho admin");
  const u = db.prepare("SELECT * FROM users WHERE id=?").get(userId) as UserRow | undefined;
  if (!u) throw notFound("Không tìm thấy thành viên");
  if (u.role !== "admin") throw badRequest("not_admin", "Cấp quyền admin trước rồi mới chọn quán");
  const ids = [...new Set(restaurantIds)];
  db.transaction(() => {
    db.prepare("DELETE FROM admin_restaurants WHERE user_id=?").run(userId);
    for (const rid of ids) {
      if (!db.prepare("SELECT 1 FROM restaurants WHERE id=?").get(rid)) throw notFound("Không tìm thấy quán");
      db.prepare("INSERT INTO admin_restaurants (user_id, restaurant_id) VALUES (?,?)").run(userId, rid);
    }
  })();
  audit(db, actor.id, "admin.restaurants", "user", userId, { restaurantIds: ids }, now);
  return publicUser(db, u);
}

export function publicUser(db: DB, u: UserRow) {
  return {
    /** Signed in with Zalo but not yet in the team (needs the team code or an admin's approval). */
    pending: isPending(db, u.id),
    id: u.id,
    name: userName(u),
    zaloName: u.zalo_name,
    displayName: u.display_name,
    avatarUrl: u.avatar_url,
    role: u.role,
    status: u.status,
    createdAt: u.created_at,
    /** May use AI image reading (admins always). */
    aiOcr: hasAiAccess(db, u),
    /** Explicitly allowed by an admin (what the toggle in Members shows for non-admins). */
    aiOcrGranted: !!db.prepare("SELECT 1 FROM ai_ocr_access WHERE user_id=?").get(u.id),
    /** The app owner (grants admin rights and restaurants). */
    isOwner: isOwner(db, u),
    /** Admin limited to these restaurants; [] = every restaurant. */
    adminRestaurantIds: u.role === "admin" ? (adminScope(db, u) ?? []) : [],
  };
}

/** Find or create the user for a verified Zalo ID. First user ever (or a configured ID) becomes admin. */
export function upsertUser(
  db: DB,
  zaloId: string,
  now: Date,
  opts: { adminZaloIds?: string[]; name?: string; joinGate?: boolean } = {},
): UserRow {
  const existing = db.prepare("SELECT * FROM users WHERE zalo_id = ?").get(zaloId) as UserRow | undefined;
  const forcedAdmin = opts.adminZaloIds?.includes(zaloId) ?? false;
  if (existing) {
    // no join gate (internal testers only): anyone still waiting from before gets in
    if (!opts.joinGate) db.prepare("DELETE FROM pending_members WHERE user_id=?").run(existing.id);
    if (forcedAdmin && existing.role !== "admin") {
      db.prepare("UPDATE users SET role='admin' WHERE id=?").run(existing.id);
      existing.role = "admin";
    }
    return existing;
  }
  const hasAdmin = db.prepare("SELECT 1 FROM users WHERE role='admin' LIMIT 1").get();
  const role = forcedAdmin || !hasAdmin ? "admin" : "user";
  const info = db
    .prepare("INSERT INTO users (zalo_id, zalo_name, role, created_at) VALUES (?,?,?,?)")
    .run(zaloId, opts.name ?? null, role, iso(now));
  if (opts.joinGate && role !== "admin") {
    db.prepare("INSERT OR IGNORE INTO pending_members (user_id, created_at) VALUES (?,?)").run(info.lastInsertRowid, iso(now));
  }
  return db.prepare("SELECT * FROM users WHERE id = ?").get(info.lastInsertRowid) as UserRow;
}

export function updateProfile(db: DB, userId: number, p: { zaloName?: string | null; avatarUrl?: string | null; displayName?: string | null }) {
  const u = db.prepare("SELECT * FROM users WHERE id=?").get(userId) as UserRow;
  db.prepare("UPDATE users SET zalo_name=?, avatar_url=?, display_name=? WHERE id=?").run(
    p.zaloName !== undefined ? p.zaloName : u.zalo_name,
    p.avatarUrl !== undefined ? p.avatarUrl : u.avatar_url,
    p.displayName !== undefined ? p.displayName?.trim() || null : u.display_name,
    userId,
  );
  return db.prepare("SELECT * FROM users WHERE id=?").get(userId) as UserRow;
}

export function listUsers(db: DB) {
  return (db.prepare("SELECT * FROM users ORDER BY role DESC, created_at").all() as UserRow[]).map((u) => publicUser(db, u));
}

export function updateUserAdmin(
  db: DB,
  actor: UserRow,
  userId: number,
  p: { role?: "user" | "admin"; status?: "active" | "blocked"; aiOcr?: boolean; approve?: boolean },
  now: Date,
) {
  const u = db.prepare("SELECT * FROM users WHERE id=?").get(userId) as UserRow | undefined;
  if (!u) throw notFound("Không tìm thấy thành viên");
  if (u.id === actor.id && (p.role === "user" || p.status === "blocked")) {
    throw badRequest("self_demote", "Bạn không thể tự gỡ quyền admin hoặc tự khoá chính mình");
  }
  // admin rights are the owner's call; nobody can touch the owner
  const roleChange = p.role !== undefined && p.role !== u.role;
  if ((roleChange || (u.role === "admin" && p.status !== undefined)) && !isOwner(db, actor)) {
    throw forbidden("Chỉ chủ app mới cấp / gỡ quyền admin hoặc khoá admin");
  }
  if (isOwner(db, u) && u.id !== actor.id && (p.role !== undefined || p.status !== undefined)) throw forbidden("Không đổi được quyền của chủ app");
  if (p.role === "user") db.prepare("DELETE FROM admin_restaurants WHERE user_id=?").run(userId);
  db.prepare("UPDATE users SET role=?, status=? WHERE id=?").run(p.role ?? u.role, p.status ?? u.status, userId);
  if (p.aiOcr === true) db.prepare("INSERT OR IGNORE INTO ai_ocr_access (user_id, granted_by, granted_at) VALUES (?,?,?)").run(userId, actor.id, iso(now));
  if (p.aiOcr === false) db.prepare("DELETE FROM ai_ocr_access WHERE user_id=?").run(userId);
  if (p.approve || p.role === "admin") db.prepare("DELETE FROM pending_members WHERE user_id=?").run(userId);
  audit(db, actor.id, "user.update", "user", userId, p, now);
  return publicUser(db, db.prepare("SELECT * FROM users WHERE id=?").get(userId) as UserRow);
}

/** Allow (or stop) AI image reading for every active member at once. Returns how many changed. */
export function setAiAccessForAll(db: DB, actor: UserRow, allowed: boolean, now: Date) {
  let changed = 0;
  if (allowed) {
    for (const u of db.prepare("SELECT id FROM users WHERE status='active' AND role<>'admin' AND id NOT IN (SELECT user_id FROM pending_members)").all() as { id: number }[])
      changed += db.prepare("INSERT OR IGNORE INTO ai_ocr_access (user_id, granted_by, granted_at) VALUES (?,?,?)").run(u.id, actor.id, iso(now)).changes;
  } else {
    changed = db.prepare("DELETE FROM ai_ocr_access").run().changes;
  }
  audit(db, actor.id, allowed ? "ai_ocr.grant_all" : "ai_ocr.revoke_all", "user", null, { changed }, now);
  return { changed };
}

// ---------- newest Mini App version (for the fixed /app link) ----------
export function latestAppVersion(db: DB): number | null {
  const row = db.prepare("SELECT value FROM app_settings WHERE key='app_version'").get() as { value: string } | undefined;
  return row ? Number(row.value) : null;
}
/** Keep the highest version reported (an old shortcut must not pull the link back); `force` sets it as is. */
export function reportAppVersion(db: DB, version: number, now: Date, force = false) {
  const cur = latestAppVersion(db);
  if (!force && cur !== null && version <= cur) return;
  db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('app_version', ?)").run(String(version));
  db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('app_version_at', ?)").run(iso(now));
}

// ---------- join code ----------
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I

export function getJoinCode(db: DB): string | null {
  return (db.prepare("SELECT value FROM app_settings WHERE key='join_code'").get() as { value: string } | undefined)?.value ?? null;
}

/** code: a new code, "random" to generate one, or null to stop accepting new members by code. */
export function setJoinCode(db: DB, actor: UserRow, code: string | null, now: Date) {
  let value = code;
  if (code === "random") {
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    value = Array.from(bytes, (b) => CODE_CHARS[b % CODE_CHARS.length]).join("");
  }
  if (value === null) db.prepare("DELETE FROM app_settings WHERE key='join_code'").run();
  else {
    value = value.trim().toUpperCase();
    if (!/^[A-Z0-9]{4,20}$/.test(value)) throw badRequest("bad_code", "Mã nhóm gồm 4–20 chữ cái hoặc số, không dấu");
    db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('join_code', ?)").run(value);
  }
  audit(db, actor.id, "join_code.set", "settings", null, { enabled: value !== null }, now);
  return { code: value };
}

/** A pending member enters the team code. */
export function joinWithCode(db: DB, user: UserRow, code: string, now: Date) {
  if (!isPending(db, user.id)) return;
  const expected = getJoinCode(db);
  if (!expected) throw badRequest("join_closed", "Nhóm chưa có mã. Nhờ admin duyệt bạn trong mục Thành viên.");
  if (code.trim().toUpperCase() !== expected) throw badRequest("wrong_code", "Mã nhóm không đúng");
  db.prepare("DELETE FROM pending_members WHERE user_id=?").run(user.id);
  audit(db, user.id, "user.join", "user", user.id, {}, now);
}

// ---------- restaurants & menu ----------
type Stamps = ReturnType<typeof imageStamps>;
function menuDto(m: MenuItemRow, stamps: Stamps) {
  return {
    id: m.id,
    restaurantId: m.restaurant_id,
    name: m.name,
    price: m.price,
    description: m.description,
    isActive: !!m.is_active,
    sortOrder: m.sort_order,
    /** updated_at of the dish photo (null = none); the API layer turns it into `imageUrl`. */
    imageAt: stamps.dish.get(m.id) ?? null,
  };
}
function restaurantDto(r: RestaurantRow, menu: MenuItemRow[], stamps: Stamps) {
  return {
    id: r.id,
    name: r.name,
    voucherName: r.voucher_name,
    contact: r.contact,
    note: r.note,
    isActive: !!r.is_active,
    /** Put in the round that opens by itself every weekday. */
    autoInclude: !!r.auto_include,
    voucherQrAt: stamps.restaurant.get(`${r.id}:voucher_qr`) ?? null,
    payQrAt: stamps.restaurant.get(`${r.id}:pay_qr`) ?? null,
    menu: menu.map((m) => menuDto(m, stamps)),
  };
}

export type Restaurant = ReturnType<typeof restaurantDto>;

export function listRestaurants(db: DB, opts: { activeOnly?: boolean; ids?: number[] } = {}) {
  let rows = db.prepare("SELECT * FROM restaurants ORDER BY is_active DESC, name").all() as RestaurantRow[];
  if (opts.ids) rows = rows.filter((r) => opts.ids!.includes(r.id));
  if (opts.activeOnly) rows = rows.filter((r) => r.is_active);
  const items = db.prepare("SELECT * FROM menu_items ORDER BY sort_order, name").all() as MenuItemRow[];
  const stamps = imageStamps(db);
  return rows.map((r) =>
    restaurantDto(
      r,
      items.filter((m) => m.restaurant_id === r.id && (!opts.activeOnly || m.is_active)),
      stamps,
    ),
  );
}

export type RestaurantInput = {
  name?: string;
  voucherName?: string | null;
  contact?: string | null;
  note?: string | null;
  isActive?: boolean;
  autoInclude?: boolean;
};

export function createRestaurant(db: DB, actor: UserRow, p: RestaurantInput & { name: string }, now: Date) {
  const info = db
    .prepare("INSERT INTO restaurants (name, voucher_name, contact, note, is_active, auto_include, created_at) VALUES (?,?,?,?,?,?,?)")
    .run(p.name.trim(), p.voucherName ?? null, p.contact ?? null, p.note ?? null, p.isActive === false ? 0 : 1, p.autoInclude === false ? 0 : 1, iso(now));
  audit(db, actor.id, "restaurant.create", "restaurant", Number(info.lastInsertRowid), p, now);
  return listRestaurants(db, { ids: [Number(info.lastInsertRowid)] })[0];
}

export function updateRestaurant(db: DB, actor: UserRow, id: number, p: RestaurantInput, now: Date) {
  const r = db.prepare("SELECT * FROM restaurants WHERE id=?").get(id) as RestaurantRow | undefined;
  if (!r) throw notFound("Không tìm thấy quán");
  db.prepare("UPDATE restaurants SET name=?, voucher_name=?, contact=?, note=?, is_active=?, auto_include=? WHERE id=?").run(
    p.name?.trim() ?? r.name,
    p.voucherName !== undefined ? p.voucherName : r.voucher_name,
    p.contact !== undefined ? p.contact : r.contact,
    p.note !== undefined ? p.note : r.note,
    p.isActive === undefined ? r.is_active : p.isActive ? 1 : 0,
    p.autoInclude === undefined ? r.auto_include : p.autoInclude ? 1 : 0,
    id,
  );
  audit(db, actor.id, "restaurant.update", "restaurant", id, p, now);
  return listRestaurants(db, { ids: [id] })[0];
}

export type MenuItemInput = { name?: string; price?: number; description?: string | null; isActive?: boolean; sortOrder?: number };

export function createMenuItem(db: DB, actor: UserRow, restaurantId: number, p: MenuItemInput & { name: string; price: number }, now: Date) {
  if (!db.prepare("SELECT 1 FROM restaurants WHERE id=?").get(restaurantId)) throw notFound("Không tìm thấy quán");
  const info = db
    .prepare("INSERT INTO menu_items (restaurant_id, name, price, description, is_active, sort_order) VALUES (?,?,?,?,?,?)")
    .run(restaurantId, p.name.trim(), p.price, p.description ?? null, p.isActive === false ? 0 : 1, p.sortOrder ?? 0);
  audit(db, actor.id, "menu.create", "menu_item", Number(info.lastInsertRowid), p, now);
  return menuDto(db.prepare("SELECT * FROM menu_items WHERE id=?").get(info.lastInsertRowid) as MenuItemRow, imageStamps(db));
}

export function updateMenuItem(db: DB, actor: UserRow, id: number, p: MenuItemInput, now: Date) {
  const m = db.prepare("SELECT * FROM menu_items WHERE id=?").get(id) as MenuItemRow | undefined;
  if (!m) throw notFound("Không tìm thấy món");
  db.prepare("UPDATE menu_items SET name=?, price=?, description=?, is_active=?, sort_order=? WHERE id=?").run(
    p.name?.trim() ?? m.name,
    p.price ?? m.price,
    p.description !== undefined ? p.description : m.description,
    p.isActive === undefined ? m.is_active : p.isActive ? 1 : 0,
    p.sortOrder ?? m.sort_order,
    id,
  );
  audit(db, actor.id, "menu.update", "menu_item", id, p, now);
  return menuDto(db.prepare("SELECT * FROM menu_items WHERE id=?").get(id) as MenuItemRow, imageStamps(db));
}

export function deleteMenuItem(db: DB, actor: UserRow, id: number, now: Date) {
  db.prepare("DELETE FROM menu_item_images WHERE menu_item_id=?").run(id);
  const info = db.prepare("DELETE FROM menu_items WHERE id=?").run(id);
  if (!info.changes) throw notFound("Không tìm thấy món");
  audit(db, actor.id, "menu.delete", "menu_item", id, undefined, now);
}

/**
 * Save dishes read from a menu photo (after the admin reviewed them).
 * A dish whose name already exists in this restaurant (case-insensitive) is updated and shown again;
 * others are added. With `hideMissing`, dishes not in the list are hidden (never deleted: old orders keep them).
 * Returns the menu item id for each input row, in order, so the client can upload the dish photos.
 */
export function saveMenuFromPhoto(
  db: DB,
  actor: UserRow,
  restaurantId: number,
  p: { items: { name: string; price: number; description?: string | null }[]; hideMissing: boolean },
  now: Date,
) {
  if (!db.prepare("SELECT 1 FROM restaurants WHERE id=?").get(restaurantId)) throw notFound("Không tìm thấy quán");
  const existing = db.prepare("SELECT * FROM menu_items WHERE restaurant_id=?").all(restaurantId) as MenuItemRow[];
  const byName = new Map(existing.map((m) => [m.name.trim().toLowerCase(), m]));
  const ids: number[] = [];
  const stats = { created: 0, updated: 0, hidden: 0 };
  db.transaction(() => {
    p.items.forEach((it, i) => {
      const name = it.name.trim();
      const key = name.toLowerCase();
      const old = byName.get(key);
      if (old) {
        db.prepare("UPDATE menu_items SET name=?, price=?, description=?, is_active=1, sort_order=? WHERE id=?").run(
          name,
          it.price,
          it.description ?? old.description,
          i,
          old.id,
        );
        ids.push(old.id);
        stats.updated++;
      } else {
        const info = db
          .prepare("INSERT INTO menu_items (restaurant_id, name, price, description, is_active, sort_order) VALUES (?,?,?,?,1,?)")
          .run(restaurantId, name, it.price, it.description ?? null, i);
        const id = Number(info.lastInsertRowid);
        byName.set(key, { id, restaurant_id: restaurantId, name, price: it.price, description: it.description ?? null, is_active: 1, sort_order: i });
        ids.push(id);
        stats.created++;
      }
    });
    if (p.hideMissing) {
      const keep = new Set(ids);
      for (const m of existing)
        if (!keep.has(m.id) && m.is_active) {
          db.prepare("UPDATE menu_items SET is_active=0 WHERE id=?").run(m.id);
          stats.hidden++;
        }
    }
  })();
  audit(db, actor.id, "menu.from_photo", "restaurant", restaurantId, { count: p.items.length, hideMissing: p.hideMissing, ...stats }, now);
  return { ids, ...stats };
}

// ---------- rounds ----------
function roundRestaurantIds(db: DB, roundId: number): number[] {
  return (db.prepare("SELECT restaurant_id FROM round_restaurants WHERE round_id=?").all(roundId) as { restaurant_id: number }[]).map(
    (r) => r.restaurant_id,
  );
}

export function roundDto(db: DB, r: RoundRow, now: Date) {
  const sent = db.prepare("SELECT restaurant_id, sent_at FROM round_restaurants WHERE round_id=?").all(r.id) as {
    restaurant_id: number;
    sent_at: string | null;
  }[];
  return {
    id: r.id,
    date: r.date,
    status: roundStatus(r, now) as RoundStatus,
    openAt: r.open_at,
    softCloseAt: r.soft_close_at,
    hardCloseAt: r.hard_close_at,
    remindFromAt: r.remind_from_at,
    voucherDeadlineAt: r.voucher_deadline_at,
    finalizedAt: r.finalized_at,
    times: {
      openTime: isoToVnTime(r.open_at),
      softCloseTime: isoToVnTime(r.soft_close_at),
      hardCloseTime: isoToVnTime(r.hard_close_at),
      remindFromTime: isoToVnTime(r.remind_from_at),
      voucherDeadlineTime: isoToVnTime(r.voucher_deadline_at),
    },
    restaurantIds: sent.map((s) => s.restaurant_id),
    sentRestaurantIds: sent.filter((s) => s.sent_at).map((s) => s.restaurant_id),
  };
}

export function getRound(db: DB, id: number): RoundRow {
  const r = db.prepare("SELECT * FROM rounds WHERE id=?").get(id) as RoundRow | undefined;
  if (!r) throw notFound("Không tìm thấy đợt đặt cơm");
  return r;
}

export function getRoundByDate(db: DB, date: string): RoundRow | undefined {
  return db.prepare("SELECT * FROM rounds WHERE date=?").get(date) as RoundRow | undefined;
}

/** A non-finalized round whose ordering window (open..hard close) contains `now`. */
export function getOpenRound(db: DB, now: Date): RoundRow | undefined {
  const t = iso(now);
  return db
    .prepare("SELECT * FROM rounds WHERE finalized_at IS NULL AND open_at <= ? AND hard_close_at > ? ORDER BY date LIMIT 1")
    .get(t, t) as RoundRow | undefined;
}

function validateTimes(t: RoundTimes) {
  const re = /^([01]\d|2[0-3]):[0-5]\d$/;
  for (const [k, v] of Object.entries(t)) if (!re.test(v)) throw badRequest("bad_time", `Giờ không hợp lệ: ${k}=${v}`);
  if (!(t.openTime < t.softCloseTime && t.softCloseTime <= t.hardCloseTime)) {
    throw badRequest("bad_time", "Giờ mở phải trước giờ hết hạn, và giờ hết hạn không được sau giờ khoá");
  }
  if (!(t.hardCloseTime <= t.remindFromTime && t.remindFromTime <= t.voucherDeadlineTime)) {
    throw badRequest("bad_time", "Giờ nhắc voucher phải sau giờ khoá đơn và trước hạn chót voucher");
  }
}

function setRoundRestaurants(db: DB, roundId: number, ids: number[]) {
  if (!ids.length) throw badRequest("no_restaurant", "Cần chọn ít nhất 1 quán");
  const unique = [...new Set(ids)];
  for (const id of unique) {
    const r = db.prepare("SELECT is_active FROM restaurants WHERE id=?").get(id) as { is_active: number } | undefined;
    if (!r) throw notFound(`Không tìm thấy quán #${id}`);
    if (!r.is_active) throw badRequest("restaurant_hidden", "Không thể mở quán đang bị ẩn");
  }
  const current = roundRestaurantIds(db, roundId);
  const removed = current.filter((id) => !unique.includes(id));
  for (const id of removed) {
    const has = db.prepare("SELECT 1 FROM orders WHERE round_id=? AND restaurant_id=? AND status='active' LIMIT 1").get(roundId, id);
    if (has) throw conflict("restaurant_has_orders", "Không thể bỏ quán đã có người đặt. Hãy huỷ các đơn trước.");
    db.prepare("DELETE FROM round_restaurants WHERE round_id=? AND restaurant_id=?").run(roundId, id);
  }
  for (const id of unique.filter((id) => !current.includes(id))) {
    db.prepare("INSERT INTO round_restaurants (round_id, restaurant_id) VALUES (?,?)").run(roundId, id);
  }
}

export function createRound(db: DB, actor: UserRow, p: { date: string; restaurantIds: number[]; times?: Partial<RoundTimes> }, now: Date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.date)) throw badRequest("bad_date", "Ngày không hợp lệ");
  if (getRoundByDate(db, p.date)) throw conflict("round_exists", "Ngày này đã có đợt đặt cơm");
  const t: RoundTimes = { ...DEFAULT_TIMES, ...p.times };
  validateTimes(t);
  return db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO rounds (date, open_at, soft_close_at, hard_close_at, remind_from_at, voucher_deadline_at, created_by, created_at)
         VALUES (?,?,?,?,?,?,?,?)`,
      )
      .run(
        p.date,
        vnToIso(p.date, t.openTime),
        vnToIso(p.date, t.softCloseTime),
        vnToIso(p.date, t.hardCloseTime),
        vnToIso(p.date, t.remindFromTime),
        vnToIso(p.date, t.voucherDeadlineTime),
        actor.id,
        iso(now),
      );
    const id = Number(info.lastInsertRowid);
    setRoundRestaurants(db, id, p.restaurantIds);
    audit(db, actor.id, "round.create", "round", id, p, now);
    return roundDto(db, getRound(db, id), now);
  })();
}

export function updateRound(
  db: DB,
  actor: UserRow,
  id: number,
  p: { restaurantIds?: number[]; times?: Partial<RoundTimes>; openNow?: boolean },
  now: Date,
) {
  const r = getRound(db, id);
  if (r.finalized_at) throw conflict("round_finalized", "Đợt đã chốt, không sửa được");
  const cur = roundDto(db, r, now).times;
  const t: RoundTimes = { ...cur, ...p.times };
  validateTimes(t);
  return db.transaction(() => {
    let openAt = vnToIso(r.date, t.openTime);
    if (p.openNow) openAt = iso(now);
    db.prepare(
      "UPDATE rounds SET open_at=?, soft_close_at=?, hard_close_at=?, remind_from_at=?, voucher_deadline_at=? WHERE id=?",
    ).run(
      openAt,
      vnToIso(r.date, t.softCloseTime),
      vnToIso(r.date, t.hardCloseTime),
      vnToIso(r.date, t.remindFromTime),
      vnToIso(r.date, t.voucherDeadlineTime),
      id,
    );
    if (p.restaurantIds) setRoundRestaurants(db, id, p.restaurantIds);
    audit(db, actor.id, "round.update", "round", id, p, now);
    return roundDto(db, getRound(db, id), now);
  })();
}

// ---------- round opened automatically every weekday ----------
export type AutoRound = {
  enabled: boolean;
  /** 1 = Monday … 5 = Friday (0 = Sunday, 6 = Saturday). */
  weekdays: number[];
  times: RoundTimes;
};
const AUTO_ROUND_DEFAULT: AutoRound = { enabled: true, weekdays: [1, 2, 3, 4, 5], times: { ...DEFAULT_TIMES } };

export function getAutoRound(db: DB): AutoRound {
  const row = db.prepare("SELECT value FROM app_settings WHERE key='auto_round'").get() as { value: string } | undefined;
  if (!row) return AUTO_ROUND_DEFAULT;
  try {
    const v = JSON.parse(row.value) as Partial<AutoRound>;
    return { ...AUTO_ROUND_DEFAULT, ...v, times: { ...AUTO_ROUND_DEFAULT.times, ...v.times } };
  } catch {
    return AUTO_ROUND_DEFAULT;
  }
}

export function setAutoRound(db: DB, actor: UserRow, p: Partial<AutoRound>, now: Date) {
  const cur = getAutoRound(db);
  const next: AutoRound = {
    enabled: p.enabled ?? cur.enabled,
    weekdays: p.weekdays ? [...new Set(p.weekdays)].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort() : cur.weekdays,
    times: { ...cur.times, ...p.times },
  };
  validateTimes(next.times);
  db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('auto_round', ?)").run(JSON.stringify(next));
  audit(db, actor.id, "auto_round.update", "settings", null, next, now);
  return next;
}

/**
 * Open today's round by itself on the chosen weekdays (no admin needed): default times, every active restaurant
 * marked "tự có trong đợt". Does nothing when today already has a round or an admin deleted today's round.
 * Admins still change today's restaurants / times as usual.
 */
export function ensureAutoRound(db: DB, now: Date): RoundRow | null {
  const date = vnDate(now);
  const existing = getRoundByDate(db, date);
  if (existing) return existing;
  const cfg = getAutoRound(db);
  if (!cfg.enabled || !cfg.weekdays.includes(weekday(date))) return null;
  if (db.prepare("SELECT 1 FROM app_settings WHERE key=?").get(`auto_round_skip:${date}`)) return null;
  // too late today (e.g. the app first opened in the evening): no point opening an already locked round
  if (now.getTime() >= Date.parse(vnToIso(date, cfg.times.hardCloseTime))) return null;
  const ids = (db.prepare("SELECT id FROM restaurants WHERE is_active=1 AND auto_include=1 ORDER BY name").all() as { id: number }[]).map((r) => r.id);
  if (!ids.length) return null;
  const t = cfg.times;
  const id = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO rounds (date, open_at, soft_close_at, hard_close_at, remind_from_at, voucher_deadline_at, created_by, created_at)
         VALUES (?,?,?,?,?,?,NULL,?)`,
      )
      .run(
        date,
        vnToIso(date, t.openTime),
        vnToIso(date, t.softCloseTime),
        vnToIso(date, t.hardCloseTime),
        vnToIso(date, t.remindFromTime),
        vnToIso(date, t.voucherDeadlineTime),
        iso(now),
      );
    const rid = Number(info.lastInsertRowid);
    setRoundRestaurants(db, rid, ids);
    audit(db, null, "round.auto_create", "round", rid, { date, restaurantIds: ids }, now);
    return rid;
  })();
  return getRound(db, id);
}

export function deleteRound(db: DB, actor: UserRow, id: number, now: Date) {
  const round = getRound(db, id);
  // a day off: do not open it again by itself
  if (round.date >= vnDate(now)) {
    db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, '1')").run(`auto_round_skip:${round.date}`);
  }
  if (db.prepare("SELECT 1 FROM orders WHERE round_id=? LIMIT 1").get(id)) {
    throw conflict("round_has_orders", "Đợt đã có đơn, không xoá được");
  }
  db.prepare("DELETE FROM round_restaurant_closures WHERE round_id=?").run(id);
  db.prepare("DELETE FROM rounds WHERE id=?").run(id);
  audit(db, actor.id, "round.delete", "round", id, undefined, now);
}

export function listRounds(db: DB, now: Date, limit = 30) {
  return (db.prepare("SELECT * FROM rounds ORDER BY date DESC LIMIT ?").all(limit) as RoundRow[]).map((r) => roundDto(db, r, now));
}

export function markSent(db: DB, actor: UserRow, roundId: number, restaurantId: number, sent: boolean, now: Date) {
  const info = db
    .prepare("UPDATE round_restaurants SET sent_at=? WHERE round_id=? AND restaurant_id=?")
    .run(sent ? iso(now) : null, roundId, restaurantId);
  if (!info.changes) throw notFound("Quán không có trong đợt này");
  audit(db, actor.id, sent ? "round.sent" : "round.unsent", "round", roundId, { restaurantId }, now);
}

// ---------- orders ----------
function orderDto(db: DB, o: OrderRow) {
  const items = db.prepare("SELECT * FROM order_items WHERE order_id=? ORDER BY id").all(o.id) as OrderItemRow[];
  const rest = db.prepare("SELECT name FROM restaurants WHERE id=?").get(o.restaurant_id) as { name: string };
  return {
    id: o.id,
    roundId: o.round_id,
    userId: o.user_id,
    restaurantId: o.restaurant_id,
    restaurantName: rest.name,
    totalAmount: o.total_amount,
    note: o.note,
    isLate: !!o.is_late,
    status: o.status,
    createdAt: o.created_at,
    updatedAt: o.updated_at,
    items: items.map((i) => ({
      id: i.id,
      menuItemId: i.menu_item_id,
      name: i.name_snapshot,
      price: i.price_snapshot,
      quantity: i.quantity,
      note: i.note,
    })),
  };
}

export function listUserOrders(db: DB, roundId: number, userId: number) {
  return (
    db.prepare("SELECT * FROM orders WHERE round_id=? AND user_id=? AND status='active' ORDER BY created_at").all(roundId, userId) as OrderRow[]
  ).map((o) => orderDto(db, o));
}

/**
 * Who ordered what in a round, shown to everyone while ordering so people can follow each other's picks:
 * names and dishes (name × quantity), no prices, amounts or notes.
 */
export function roundOrderers(db: DB, roundId: number) {
  const rows = db
    .prepare(
      `SELECT o.id, o.restaurant_id, o.user_id, u.display_name, u.zalo_name, u.avatar_url FROM orders o JOIN users u ON u.id=o.user_id
       WHERE o.round_id=? AND o.status='active' ORDER BY o.created_at, o.id`,
    )
    .all(roundId) as { id: number; restaurant_id: number; user_id: number; display_name: string | null; zalo_name: string | null; avatar_url: string | null }[];
  type Item = { menuItemId: number | null; name: string; quantity: number };
  const byRestaurant = new Map<number, { people: { userId: number; name: string; avatarUrl: string | null; items: Item[] }[]; dishes: Map<string, Item> }>();
  for (const r of rows) {
    const items = (
      db.prepare("SELECT menu_item_id, name_snapshot, quantity FROM order_items WHERE order_id=? ORDER BY id").all(r.id) as {
        menu_item_id: number | null;
        name_snapshot: string;
        quantity: number;
      }[]
    ).map((i) => ({ menuItemId: i.menu_item_id, name: i.name_snapshot, quantity: i.quantity }));
    const entry = byRestaurant.get(r.restaurant_id) ?? { people: [], dishes: new Map<string, Item>() };
    entry.people.push({ userId: r.user_id, name: userName({ ...r, id: r.user_id }), avatarUrl: r.avatar_url, items });
    for (const i of items) {
      const key = i.menuItemId !== null ? `id:${i.menuItemId}` : `name:${i.name}`;
      const d = entry.dishes.get(key) ?? { ...i, quantity: 0 };
      d.quantity += i.quantity;
      entry.dishes.set(key, d);
    }
    byRestaurant.set(r.restaurant_id, entry);
  }
  return {
    /** Distinct people with at least one order. */
    peopleCount: new Set(rows.map((r) => r.user_id)).size,
    restaurants: [...byRestaurant.entries()].map(([restaurantId, e]) => ({
      restaurantId,
      people: e.people,
      /** Dishes ordered so far at this restaurant, most popular first. */
      dishes: [...e.dishes.values()].sort((a, b) => b.quantity - a.quantity),
    })),
  };
}

/**
 * Create or replace a user's order at one restaurant for a round.
 * `byAdmin` skips the time window (but never a finalized round) and records an audit entry.
 */
export function upsertOrder(
  db: DB,
  p: { roundId: number; userId: number; restaurantId: number; input: OrderInput; actor: UserRow; byAdmin?: boolean },
  now: Date,
) {
  const round = getRound(db, p.roundId);
  const status = roundStatus(round, now);
  if (status === "finalized") throw conflict("round_finalized", "Đợt đã chốt, không sửa được đơn");
  if (!p.byAdmin) {
    if (status === "scheduled") throw conflict("round_not_open", "Chưa đến giờ đặt cơm");
    if (status === "locked") throw conflict("round_locked", "Đã hết giờ đặt cơm. Liên hệ admin nếu cần sửa đơn.");
  }
  if (!roundRestaurantIds(db, p.roundId).includes(p.restaurantId)) {
    throw badRequest("restaurant_not_in_round", "Quán này không mở bán hôm nay");
  }
  const target = db.prepare("SELECT * FROM users WHERE id=?").get(p.userId) as UserRow | undefined;
  if (!target) throw notFound("Không tìm thấy thành viên");

  const items = p.input.items;
  if (!items.length) throw badRequest("empty_order", "Đơn phải có ít nhất 1 món");

  // No limit on how many restaurants a person orders from (one order per restaurant).

  const resolved = items.map((it) => {
    const m = db.prepare("SELECT * FROM menu_items WHERE id=?").get(it.menuItemId) as MenuItemRow | undefined;
    if (!m || m.restaurant_id !== p.restaurantId) throw badRequest("bad_item", "Món không thuộc quán này");
    if (!m.is_active && !p.byAdmin) throw badRequest("item_hidden", `Món "${m.name}" hiện không bán`);
    if (!Number.isInteger(it.quantity) || it.quantity < 1 || it.quantity > 50) throw badRequest("bad_quantity", "Số lượng phải từ 1 đến 50");
    return { m, quantity: it.quantity, note: it.note?.trim() || null };
  });
  const total = resolved.reduce((s, r) => s + r.m.price * r.quantity, 0);
  const late = !p.byAdmin && status === "late" ? 1 : 0;

  return db.transaction(() => {
    const existing = db
      .prepare("SELECT * FROM orders WHERE round_id=? AND user_id=? AND restaurant_id=?")
      .get(p.roundId, p.userId, p.restaurantId) as OrderRow | undefined;
    let orderId: number;
    if (existing) {
      orderId = existing.id;
      db.prepare("UPDATE orders SET total_amount=?, note=?, is_late=?, status='active', updated_at=? WHERE id=?").run(
        total,
        p.input.note?.trim() || null,
        existing.status === "active" ? Math.max(existing.is_late, late) : late,
        iso(now),
        orderId,
      );
      db.prepare("DELETE FROM order_items WHERE order_id=?").run(orderId);
    } else {
      const info = db
        .prepare(
          "INSERT INTO orders (round_id, user_id, restaurant_id, total_amount, note, is_late, status, created_at, updated_at) VALUES (?,?,?,?,?,?,'active',?,?)",
        )
        .run(p.roundId, p.userId, p.restaurantId, total, p.input.note?.trim() || null, late, iso(now), iso(now));
      orderId = Number(info.lastInsertRowid);
    }
    const ins = db.prepare(
      "INSERT INTO order_items (order_id, menu_item_id, name_snapshot, price_snapshot, quantity, note) VALUES (?,?,?,?,?,?)",
    );
    for (const r of resolved) ins.run(orderId, r.m.id, r.m.name, r.m.price, r.quantity, r.note);
    if (p.byAdmin) audit(db, p.actor.id, "order.admin_upsert", "order", orderId, { userId: p.userId, input: p.input }, now);
    return orderDto(db, db.prepare("SELECT * FROM orders WHERE id=?").get(orderId) as OrderRow);
  })();
}

export function cancelOrder(db: DB, p: { orderId: number; actor: UserRow; byAdmin?: boolean }, now: Date) {
  const o = db.prepare("SELECT * FROM orders WHERE id=?").get(p.orderId) as OrderRow | undefined;
  if (!o || o.status !== "active") throw notFound("Không tìm thấy đơn");
  if (!p.byAdmin && o.user_id !== p.actor.id) throw forbidden();
  const status = roundStatus(getRound(db, o.round_id), now);
  if (status === "finalized") throw conflict("round_finalized", "Đợt đã chốt, không huỷ được đơn");
  if (!p.byAdmin && status === "locked") throw conflict("round_locked", "Đã hết giờ, không huỷ được đơn. Liên hệ admin.");
  if (db.prepare("SELECT 1 FROM payments WHERE order_id=? LIMIT 1").get(o.id)) {
    throw conflict("order_has_payments", "Đơn đã có ảnh voucher. Xoá các ảnh trước khi huỷ đơn.");
  }
  db.prepare("UPDATE orders SET status='cancelled', updated_at=? WHERE id=?").run(iso(now), o.id);
  if (p.byAdmin) audit(db, p.actor.id, "order.admin_cancel", "order", o.id, { userId: o.user_id }, now);
}

// ---------- summary ----------
export function roundSummary(db: DB, roundId: number, now: Date) {
  const round = getRound(db, roundId);
  const dto = roundDto(db, round, now);
  const restaurants = listRestaurants(db, { ids: dto.restaurantIds });
  const orders = db
    .prepare(
      `SELECT o.*, u.display_name, u.zalo_name FROM orders o JOIN users u ON u.id = o.user_id
       WHERE o.round_id=? AND o.status='active' ORDER BY o.created_at`,
    )
    .all(roundId) as (OrderRow & { display_name: string | null; zalo_name: string | null })[];

  const perRestaurant = restaurants.map((r) => {
    const rOrders = orders.filter((o) => o.restaurant_id === r.id).map((o) => ({ ...orderDto(db, o), userName: userName({ ...o, id: o.user_id }) }));
    // Same dish name sold at several prices (e.g. sizes) → label with the price so the restaurant can tell them apart.
    const pricesByName = new Map<string, Set<number>>();
    const remember = (name: string, price: number) => pricesByName.set(name, (pricesByName.get(name) ?? new Set()).add(price));
    for (const m of r.menu) remember(m.name, m.price);
    for (const o of rOrders) for (const i of o.items) remember(i.name, i.price);
    const label = (name: string, price: number) => ((pricesByName.get(name)?.size ?? 0) > 1 ? `${name} (${formatVnd(price)})` : name);

    const dishMap = new Map<string, { name: string; quantity: number }>();
    for (const o of rOrders)
      for (const i of o.items) {
        const name = label(i.name, i.price);
        const cur = dishMap.get(name) ?? { name, quantity: 0 };
        cur.quantity += i.quantity;
        dishMap.set(name, cur);
      }
    const dishes = [...dishMap.values()];
    const labelled = rOrders.map((o) => ({ ...o, items: o.items.map((i) => ({ ...i, name: label(i.name, i.price) })) }));
    const totalPortions = dishes.reduce((s, d) => s + d.quantity, 0);
    const totalAmount = rOrders.reduce((s, o) => s + o.totalAmount, 0);
    const sent = dto.sentRestaurantIds.includes(r.id);
    const summary = { restaurantId: r.id, restaurantName: r.name, contact: r.contact, sent, dishes, totalPortions, totalAmount, orders: labelled };
    // Two ways to share: to the team group (with names) and to the restaurant (no names, so who ordered stays private).
    return { ...summary, text: restaurantText(round.date, summary, true), textForRestaurant: restaurantText(round.date, summary, false) };
  });

  return {
    round: dto,
    restaurants: perRestaurant,
    totalOrders: orders.length,
    totalAmount: orders.reduce((s, o) => s + o.total_amount, 0),
  };
}

function restaurantText(
  date: string,
  s: {
    restaurantName: string;
    dishes: { name: string; quantity: number }[];
    totalPortions: number;
    totalAmount: number;
    orders: { userName: string; isLate: boolean; note: string | null; items: { name: string; quantity: number; note: string | null }[] }[];
  },
  withNames: boolean,
) {
  const lines = [`🍱 ${s.restaurantName} – ${displayDate(date)}`];
  if (!s.orders.length) return lines.concat("(Chưa có đơn)").join("\n");
  for (const d of s.dishes) lines.push(`${d.name} x${d.quantity}`);
  lines.push(`Tổng: ${s.totalPortions} suất – ${formatVnd(s.totalAmount)}`);
  if (withNames) {
    // the team group sees who ordered what
    lines.push("", "Chi tiết:");
    s.orders.forEach((o, i) => {
      const items = o.items.map((it) => `${it.name} x${it.quantity}${it.note ? ` (${it.note})` : ""}`).join("; ");
      lines.push(`${i + 1}. ${o.userName}: ${items}${o.note ? ` – ${o.note}` : ""}`);
    });
  } else {
    // the restaurant only needs the totals, plus the notes it has to cook by
    const notes = s.orders.flatMap((o) => [
      ...o.items.filter((it) => it.note).map((it) => `${it.name} x${it.quantity}: ${it.note}`),
      ...(o.note ? [o.note] : []),
    ]);
    if (notes.length) lines.push("", "Ghi chú:", ...notes.map((n) => `- ${n}`));
  }
  return lines.join("\n");
}
