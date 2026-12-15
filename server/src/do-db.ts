/** Cloudflare Durable Object (SQLite storage) implementation of the DB interface. */
import type { DB } from "./db-types.js";
import { applySchema, migrate } from "./schema.js";

const bind = (params: unknown[]) =>
  params.map((p) => {
    if (p === undefined) return null;
    if (typeof p === "boolean") return p ? 1 : 0;
    if (typeof p === "bigint") return Number(p);
    if (p instanceof Uint8Array) return p.buffer.slice(p.byteOffset, p.byteOffset + p.byteLength);
    return p;
  }) as (string | number | null | ArrayBuffer)[];

export function doDb(storage: DurableObjectStorage): DB {
  const sql = storage.sql;
  const db: DB = {
    prepare(query) {
      return {
        get: (...p) => sql.exec(query, ...bind(p)).toArray()[0],
        all: (...p) => sql.exec(query, ...bind(p)).toArray(),
        run: (...p) => {
          const cur = sql.exec(query, ...bind(p));
          cur.toArray();
          const id = (sql.exec("SELECT last_insert_rowid() AS id").one() as { id: number }).id;
          return { changes: cur.rowsWritten, lastInsertRowid: id };
        },
      };
    },
    exec: (query) => void sql.exec(query).toArray(),
    transaction: (fn) => ((...args: never[]) => storage.transactionSync(() => fn(...args))) as never,
  };
  applySchema(db.exec);
  migrate(db);
  return db;
}
