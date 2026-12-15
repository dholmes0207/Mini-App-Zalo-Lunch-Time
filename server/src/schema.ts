import type { DB } from "./db-types.js";

/** Schema statements, applied on every start (all idempotent). */
export const SCHEMA: string[] = [
  `CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY,
    zalo_id       TEXT NOT NULL UNIQUE,
    zalo_name     TEXT,
    display_name  TEXT,
    avatar_url    TEXT,
    role          TEXT NOT NULL DEFAULT 'user'   CHECK (role IN ('user','admin')),
    status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','blocked')),
    created_at    TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS restaurants (
    id            INTEGER PRIMARY KEY,
    name          TEXT NOT NULL,
    voucher_name  TEXT,
    contact       TEXT,
    note          TEXT,
    is_active     INTEGER NOT NULL DEFAULT 1,
    auto_include  INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS menu_items (
    id            INTEGER PRIMARY KEY,
    restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
    name          TEXT NOT NULL,
    price         INTEGER NOT NULL CHECK (price >= 0),
    description   TEXT,
    is_active     INTEGER NOT NULL DEFAULT 1,
    sort_order    INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS rounds (
    id                  INTEGER PRIMARY KEY,
    date                TEXT NOT NULL UNIQUE,
    open_at             TEXT NOT NULL,
    soft_close_at       TEXT NOT NULL,
    hard_close_at       TEXT NOT NULL,
    voucher_deadline_at TEXT NOT NULL,
    remind_from_at      TEXT NOT NULL,
    finalized_at        TEXT,
    finalized_by        INTEGER REFERENCES users(id),
    created_by          INTEGER REFERENCES users(id),
    created_at          TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS round_restaurants (
    round_id      INTEGER NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
    restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
    sent_at       TEXT,
    PRIMARY KEY (round_id, restaurant_id)
  )`,
  `CREATE TABLE IF NOT EXISTS orders (
    id            INTEGER PRIMARY KEY,
    round_id      INTEGER NOT NULL REFERENCES rounds(id),
    user_id       INTEGER NOT NULL REFERENCES users(id),
    restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
    total_amount  INTEGER NOT NULL,
    note          TEXT,
    is_late       INTEGER NOT NULL DEFAULT 0,
    status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled')),
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL,
    UNIQUE (round_id, user_id, restaurant_id)
  )`,
  `CREATE TABLE IF NOT EXISTS order_items (
    id             INTEGER PRIMARY KEY,
    order_id       INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    menu_item_id   INTEGER REFERENCES menu_items(id) ON DELETE SET NULL,
    name_snapshot  TEXT NOT NULL,
    price_snapshot INTEGER NOT NULL,
    quantity       INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 50),
    note           TEXT
  )`,
  // A voucher screenshot or a bank-transfer screenshot counted towards one order.
  `CREATE TABLE IF NOT EXISTS payments (
    id                  INTEGER PRIMARY KEY,
    order_id            INTEGER NOT NULL REFERENCES orders(id),
    submitted_by        INTEGER NOT NULL REFERENCES users(id),
    type                TEXT NOT NULL CHECK (type IN ('voucher','transfer')),
    voucher_code        TEXT, -- not unique: a multi-use 10k voucher shows the same code on every use (see payments.ts)
    denomination        INTEGER,
    uses_count          INTEGER,
    amount              INTEGER NOT NULL CHECK (amount > 0),
    ocr_restaurant_name TEXT,
    ocr_used_at         TEXT,
    ocr_raw_text        TEXT,
    flags               TEXT NOT NULL DEFAULT '[]',
    is_late             INTEGER NOT NULL DEFAULT 0,
    image_deleted_at    TEXT,
    created_at          TEXT NOT NULL,
    image_sha           TEXT -- SHA-256 of the uploaded image: the same screenshot cannot be sent twice
  )`,
  `CREATE TABLE IF NOT EXISTS payment_images (
    payment_id INTEGER PRIMARY KEY REFERENCES payments(id) ON DELETE CASCADE,
    mime       TEXT NOT NULL,
    data       BLOB NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS audit_logs (
    id         INTEGER PRIMARY KEY,
    actor_id   INTEGER REFERENCES users(id),
    action     TEXT NOT NULL,
    entity     TEXT NOT NULL,
    entity_id  INTEGER,
    data       TEXT,
    created_at TEXT NOT NULL
  )`,
  // Admin closed voucher collection for one restaurant of a round (before finalizing the whole day).
  `CREATE TABLE IF NOT EXISTS round_restaurant_closures (
    round_id      INTEGER NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
    restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
    closed_at     TEXT NOT NULL,
    closed_by     INTEGER REFERENCES users(id),
    PRIMARY KEY (round_id, restaurant_id)
  )`,
  // Server-side OCR calls per user per day (cost guard).
  `CREATE TABLE IF NOT EXISTS ocr_usage (
    date    TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    count   INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (date, user_id)
  )`,
  // Members allowed to use AI (OpenAI) image reading. Admins always are; everyone else reads on the phone.
  `CREATE TABLE IF NOT EXISTS ai_ocr_access (
    user_id    INTEGER PRIMARY KEY REFERENCES users(id),
    granted_by INTEGER,
    granted_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS restaurant_images (
    restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
    kind          TEXT NOT NULL CHECK (kind IN ('voucher_qr','pay_qr')),
    mime          TEXT NOT NULL,
    data          BLOB NOT NULL,
    updated_at    TEXT NOT NULL,
    PRIMARY KEY (restaurant_id, kind)
  )`,
  `CREATE TABLE IF NOT EXISTS menu_item_images (
    menu_item_id INTEGER PRIMARY KEY REFERENCES menu_items(id),
    mime         TEXT NOT NULL,
    data         BLOB NOT NULL,
    updated_at   TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ocr_tokens (
    date              TEXT PRIMARY KEY,
    calls             INTEGER NOT NULL DEFAULT 0,
    input_tokens      INTEGER NOT NULL DEFAULT 0,
    output_tokens     INTEGER NOT NULL DEFAULT 0,
    reasoning_tokens  INTEGER NOT NULL DEFAULT 0
  )`,
  // What the AI read on an image (by SHA-256 of the uploaded bytes): the voucher sent with that image is
  // checked against it, so a value changed by hand after reading (10k → 50k) is caught. Kept 7 days.
  `CREATE TABLE IF NOT EXISTS ocr_reads (
    image_sha   TEXT PRIMARY KEY,
    kind        TEXT NOT NULL,
    fields      TEXT NOT NULL,
    created_at  TEXT NOT NULL
  )`,
  // Admins limited to some restaurants (orders, vouchers, menu of those only). No row = manages every restaurant.
  `CREATE TABLE IF NOT EXISTS admin_restaurants (
    user_id       INTEGER NOT NULL REFERENCES users(id),
    restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
    PRIMARY KEY (user_id, restaurant_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_orders_round ON orders(round_id)`,
  `CREATE INDEX IF NOT EXISTS idx_menu_rest ON menu_items(restaurant_id)`,
  `CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(order_id)`,
  `CREATE INDEX IF NOT EXISTS idx_payments_code ON payments(voucher_code)`,
  // Join gate (internal app): new members wait here until they enter the team code or an admin approves them.
  `CREATE TABLE IF NOT EXISTS pending_members (
    user_id    INTEGER PRIMARY KEY REFERENCES users(id),
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS app_settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
  // Zalo Bot reminders (src/bot.ts)
  `CREATE TABLE IF NOT EXISTS bot_links (
    user_id   INTEGER PRIMARY KEY REFERENCES users(id),
    chat_id   TEXT NOT NULL UNIQUE,
    muted     INTEGER NOT NULL DEFAULT 0,
    linked_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS bot_link_codes (
    code       TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id),
    expires_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS bot_sent (
    round_id INTEGER NOT NULL,
    kind     TEXT NOT NULL,
    user_id  INTEGER NOT NULL,
    sent_at  TEXT NOT NULL,
    ok       INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (round_id, kind, user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS bot_usage (
    month TEXT PRIMARY KEY,
    count INTEGER NOT NULL DEFAULT 0
  )`,
];

export function applySchema(exec: (sql: string) => void) {
  for (const s of SCHEMA) exec(s);
}

const PAYMENT_COLUMNS =
  "id, order_id, submitted_by, type, voucher_code, denomination, uses_count, amount, ocr_restaurant_name, ocr_used_at, ocr_raw_text, flags, is_late, image_deleted_at, created_at";

/**
 * One-off migrations for databases created by older versions (run after applySchema, idempotent).
 *  - 2026-12-14: payments.voucher_code was UNIQUE, which rejected the 2nd use of a multi-use 10k voucher
 *    (same code, new usage time). SQLite cannot drop a column constraint, so payments and payment_images
 *    are rebuilt in one transaction. payment_images is dropped first so the drop of payments never
 *    cascades to the images.
 */
export function migrate(db: DB) {
  rebuildPaymentsWithoutUniqueCode(db);
  // 2026-12-14: payments.image_sha (added after the rebuild above, which already includes it)
  const sql = (db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='payments'").get() as { sql: string }).sql;
  if (!/image_sha/.test(sql)) db.exec("ALTER TABLE payments ADD COLUMN image_sha TEXT");
  db.exec("CREATE INDEX IF NOT EXISTS idx_payments_image_sha ON payments(image_sha)");
  // 2026-12-15: restaurants.auto_include – in the round opened automatically every weekday (all but "bún cá chấm")
  const rsql = (db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='restaurants'").get() as { sql: string }).sql;
  if (!/auto_include/.test(rsql)) {
    db.exec("ALTER TABLE restaurants ADD COLUMN auto_include INTEGER NOT NULL DEFAULT 1");
    const rows = db.prepare("SELECT id, name FROM restaurants").all() as { id: number; name: string }[];
    const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase();
    for (const r of rows) if (/bun\s*ca\s*cham/.test(plain(r.name))) db.prepare("UPDATE restaurants SET auto_include=0 WHERE id=?").run(r.id);
  }
}

function rebuildPaymentsWithoutUniqueCode(db: DB) {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='payments'").get() as { sql: string } | undefined;
  if (!row || !/voucher_code\s+TEXT\s+UNIQUE/i.test(row.sql)) return;
  const paymentsDef = SCHEMA.find((x) => x.includes("CREATE TABLE IF NOT EXISTS payments ("))!;
  const imagesDef = SCHEMA.find((x) => x.includes("CREATE TABLE IF NOT EXISTS payment_images ("))!;
  db.transaction(() => {
    db.exec(paymentsDef.replace("IF NOT EXISTS payments (", "payments_v2 ("));
    db.exec(imagesDef.replace("IF NOT EXISTS payment_images (", "payment_images_v2 (").replace("REFERENCES payments(id)", "REFERENCES payments_v2(id)"));
    db.exec(`INSERT INTO payments_v2 (${PAYMENT_COLUMNS}) SELECT ${PAYMENT_COLUMNS} FROM payments`);
    db.exec("INSERT INTO payment_images_v2 (payment_id, mime, data, created_at) SELECT payment_id, mime, data, created_at FROM payment_images");
    db.exec("DROP TABLE payment_images");
    db.exec("DROP TABLE payments");
    db.exec("ALTER TABLE payments_v2 RENAME TO payments");
    db.exec("ALTER TABLE payment_images_v2 RENAME TO payment_images");
    db.exec("CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(order_id)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_payments_code ON payments(voucher_code)");
  })();
}
