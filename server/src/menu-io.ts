import { z } from "zod";
import type { DB } from "./db-types.js";

/** Portable restaurants + menus (no users, orders or IDs) – used to back up / seed a database. */
export const menuFileSchema = z.object({
  exportedAt: z.string().optional(),
  restaurants: z.array(
    z.object({
      name: z.string().min(1),
      voucherName: z.string().nullish(),
      contact: z.string().nullish(),
      note: z.string().nullish(),
      isActive: z.boolean().default(true),
      menu: z.array(
        z.object({
          name: z.string().min(1),
          price: z.number().int().min(0),
          description: z.string().nullish(),
          isActive: z.boolean().default(true),
        }),
      ),
    }),
  ),
});
export type MenuFile = z.infer<typeof menuFileSchema>;

export function exportMenus(db: DB, now = new Date()): MenuFile {
  const rs = db.prepare("SELECT * FROM restaurants ORDER BY id").all() as {
    id: number;
    name: string;
    voucher_name: string | null;
    contact: string | null;
    note: string | null;
    is_active: number;
  }[];
  const items = db.prepare("SELECT * FROM menu_items WHERE restaurant_id=? ORDER BY sort_order, id");
  return {
    exportedAt: now.toISOString(),
    restaurants: rs.map((r) => ({
      name: r.name,
      voucherName: r.voucher_name,
      contact: r.contact,
      note: r.note,
      isActive: !!r.is_active,
      menu: (items.all(r.id) as { name: string; price: number; description: string | null; is_active: number }[]).map((m) => ({
        name: m.name,
        price: m.price,
        description: m.description,
        isActive: !!m.is_active,
      })),
    })),
  };
}

/**
 * Idempotent import: restaurants matched by name (case-insensitive), dishes by (name, price)
 * within the restaurant. Existing rows are updated, missing ones created, nothing is deleted.
 */
export function importMenus(db: DB, data: MenuFile, now = new Date()) {
  const stats = { restaurantsCreated: 0, restaurantsUpdated: 0, itemsCreated: 0, itemsUpdated: 0 };
  db.transaction(() => {
    for (const r of data.restaurants) {
      const existing = db.prepare("SELECT id FROM restaurants WHERE lower(name) = lower(?)").get(r.name) as { id: number } | undefined;
      let rid: number;
      if (existing) {
        rid = existing.id;
        db.prepare("UPDATE restaurants SET voucher_name=?, contact=?, note=?, is_active=? WHERE id=?").run(
          r.voucherName ?? null,
          r.contact ?? null,
          r.note ?? null,
          r.isActive ? 1 : 0,
          rid,
        );
        stats.restaurantsUpdated++;
      } else {
        rid = Number(
          db
            .prepare("INSERT INTO restaurants (name, voucher_name, contact, note, is_active, created_at) VALUES (?,?,?,?,?,?)")
            .run(r.name, r.voucherName ?? null, r.contact ?? null, r.note ?? null, r.isActive ? 1 : 0, now.toISOString()).lastInsertRowid,
        );
        stats.restaurantsCreated++;
      }
      r.menu.forEach((m, i) => {
        const item = db
          .prepare("SELECT id FROM menu_items WHERE restaurant_id=? AND lower(name)=lower(?) AND price=?")
          .get(rid, m.name, m.price) as { id: number } | undefined;
        if (item) {
          db.prepare("UPDATE menu_items SET description=?, is_active=?, sort_order=? WHERE id=?").run(m.description ?? null, m.isActive ? 1 : 0, i, item.id);
          stats.itemsUpdated++;
        } else {
          db.prepare("INSERT INTO menu_items (restaurant_id, name, price, description, is_active, sort_order) VALUES (?,?,?,?,?,?)").run(
            rid,
            m.name,
            m.price,
            m.description ?? null,
            m.isActive ? 1 : 0,
            i,
          );
          stats.itemsCreated++;
        }
      });
    }
  })();
  return stats;
}
