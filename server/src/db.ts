/** Node / better-sqlite3 implementation of the DB interface (local dev + tests). */
import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { DB } from "./db-types.js";
import { applySchema, migrate } from "./schema.js";

export type { DB } from "./db-types.js";

// better-sqlite3 only binds Buffers for BLOBs.
const bind = (params: unknown[]) => params.map((p) => (p instanceof Uint8Array && !Buffer.isBuffer(p) ? Buffer.from(p) : p));

export function openDb(path: string): DB {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const raw = new Database(path);
  raw.pragma("journal_mode = WAL");
  raw.pragma("foreign_keys = ON");
  applySchema((sql) => raw.exec(sql));
  const db: DB = {
    prepare(sql) {
      const s = raw.prepare(sql);
      return {
        get: (...p) => s.get(...bind(p)),
        all: (...p) => s.all(...bind(p)),
        run: (...p) => s.run(...bind(p)),
      };
    },
    exec: (sql) => void raw.exec(sql),
    transaction: (fn) => raw.transaction(fn as never) as never,
  };
  migrate(db);
  return db;
}
