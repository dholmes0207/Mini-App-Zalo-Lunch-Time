/**
 * Long-lived images that belong to the menu, not to a day:
 * - per restaurant: the QR to apply a voucher ("voucher_qr") and the bank-transfer QR ("pay_qr");
 * - per dish: a small photo (usually cropped from the menu photo).
 * Unlike voucher screenshots these are never cleaned up automatically.
 */
import type { DB } from "./db-types.js";
import { badRequest, notFound } from "./errors.js";

export const RESTAURANT_IMAGE_KINDS = ["voucher_qr", "pay_qr"] as const;
export type RestaurantImageKind = (typeof RESTAURANT_IMAGE_KINDS)[number];

const MAX_QR_BYTES = 1024 * 1024;
const MAX_DISH_BYTES = 400 * 1024;
const MIME = /^image\/(jpeg|png|webp)$/;

export type StoredImage = { mime: string; bytes: Uint8Array; updatedAt: string };

function check(image: { mime: string; bytes: Uint8Array }, max: number) {
  if (!MIME.test(image.mime)) throw badRequest("bad_image", "Ảnh phải là JPG, PNG hoặc WEBP");
  if (!image.bytes.byteLength) throw badRequest("no_image", "Thiếu ảnh");
  if (image.bytes.byteLength > max) throw badRequest("image_too_big", `Ảnh quá lớn (tối đa ${Math.round(max / 1024)} KB)`);
}

export function isRestaurantImageKind(k: string): k is RestaurantImageKind {
  return (RESTAURANT_IMAGE_KINDS as readonly string[]).includes(k);
}

export function setRestaurantImage(db: DB, restaurantId: number, kind: RestaurantImageKind, image: { mime: string; bytes: Uint8Array }, now: Date) {
  if (!db.prepare("SELECT 1 FROM restaurants WHERE id=?").get(restaurantId)) throw notFound("Không tìm thấy quán");
  check(image, MAX_QR_BYTES);
  db.prepare("INSERT OR REPLACE INTO restaurant_images (restaurant_id, kind, mime, data, updated_at) VALUES (?,?,?,?,?)").run(
    restaurantId,
    kind,
    image.mime,
    image.bytes,
    now.toISOString(),
  );
}

export function deleteRestaurantImage(db: DB, restaurantId: number, kind: RestaurantImageKind) {
  db.prepare("DELETE FROM restaurant_images WHERE restaurant_id=? AND kind=?").run(restaurantId, kind);
}

export function getRestaurantImage(db: DB, restaurantId: number, kind: string): StoredImage | null {
  const r = db.prepare("SELECT mime, data, updated_at FROM restaurant_images WHERE restaurant_id=? AND kind=?").get(restaurantId, kind) as
    | { mime: string; data: Uint8Array | ArrayBuffer; updated_at: string }
    | undefined;
  return r ? { mime: r.mime, bytes: new Uint8Array(r.data as ArrayBuffer), updatedAt: r.updated_at } : null;
}

export function setMenuItemImage(db: DB, menuItemId: number, image: { mime: string; bytes: Uint8Array }, now: Date) {
  if (!db.prepare("SELECT 1 FROM menu_items WHERE id=?").get(menuItemId)) throw notFound("Không tìm thấy món");
  check(image, MAX_DISH_BYTES);
  db.prepare("INSERT OR REPLACE INTO menu_item_images (menu_item_id, mime, data, updated_at) VALUES (?,?,?,?)").run(
    menuItemId,
    image.mime,
    image.bytes,
    now.toISOString(),
  );
}

export function deleteMenuItemImage(db: DB, menuItemId: number) {
  db.prepare("DELETE FROM menu_item_images WHERE menu_item_id=?").run(menuItemId);
}

export function getMenuItemImage(db: DB, menuItemId: number): StoredImage | null {
  const r = db.prepare("SELECT mime, data, updated_at FROM menu_item_images WHERE menu_item_id=?").get(menuItemId) as
    | { mime: string; data: Uint8Array | ArrayBuffer; updated_at: string }
    | undefined;
  return r ? { mime: r.mime, bytes: new Uint8Array(r.data as ArrayBuffer), updatedAt: r.updated_at } : null;
}

/** updated_at of every stored image, used to build cache-busting links without loading the blobs. */
export function imageStamps(db: DB) {
  const restaurant = new Map<string, string>();
  for (const r of db.prepare("SELECT restaurant_id, kind, updated_at FROM restaurant_images").all() as {
    restaurant_id: number;
    kind: string;
    updated_at: string;
  }[])
    restaurant.set(`${r.restaurant_id}:${r.kind}`, r.updated_at);
  const dish = new Map<number, string>();
  for (const r of db.prepare("SELECT menu_item_id, updated_at FROM menu_item_images").all() as { menu_item_id: number; updated_at: string }[])
    dish.set(r.menu_item_id, r.updated_at);
  return { restaurant, dish };
}
