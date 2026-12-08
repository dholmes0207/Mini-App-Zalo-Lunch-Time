/**
 * Minimal synchronous SQL interface shared by
 *  - Node: better-sqlite3 (local dev, tests)            → src/db.ts
 *  - Cloudflare: Durable Object SQLite storage (prod)    → src/do-db.ts
 * Shaped like better-sqlite3 so the service code stays simple and synchronous.
 */
export type RunResult = { changes: number; lastInsertRowid: number | bigint };

export interface Stmt {
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
  run(...params: unknown[]): RunResult;
}

export interface DB {
  prepare(sql: string): Stmt;
  /** Runs one statement without parameters. */
  exec(sql: string): void;
  /** Wraps fn so that calling the result runs it atomically. */
  transaction<F extends (...args: never[]) => unknown>(fn: F): F;
}

/** BLOB columns come back as Buffer (Node) or ArrayBuffer (Workers). */
export function toBytes(v: unknown): Uint8Array {
  if (v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  throw new Error("Not a blob");
}
