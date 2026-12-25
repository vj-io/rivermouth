/**
 * One small database door: query(), tx() and boot-time schema setup.
 *
 * DATABASE_URL set  -> PostgreSQL through node-postgres.
 * DATABASE_URL unset -> PGlite, a real Postgres compiled to WASM and stored in PGLITE_DIR
 *                       (default .data/pglite; "memory://" in tests). A fresh clone runs with no setup.
 *
 * Conventions, the same on both drivers:
 *  - timestamptz comes back as an ISO-8601 UTC string, bigint and numeric as numbers, jsonb parsed.
 *  - pass jsonb parameters through json(value) and cast in SQL: `... values ($1::jsonb)`.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadRegistryFile } from '../lib/registry-file.ts';

export type Row = Record<string, unknown>;
export interface Db {
  query<T = Row>(text: string, params?: unknown[]): Promise<T[]>;
}
interface Driver extends Db {
  exec(sql: string): Promise<void>;
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export const json = (value: unknown): string => JSON.stringify(value ?? null);

const TIMESTAMPTZ = 1184, INT8 = 20, NUMERIC = 1700;
const parseTs = (v: string) => new Date(v.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00')).toISOString();

async function openPg(url: string): Promise<Driver> {
  const { default: pg } = await import('pg');
  const types = {
    getTypeParser(oid: number, format?: 'text' | 'binary') {
      if (oid === TIMESTAMPTZ) return parseTs;
      if (oid === INT8 || oid === NUMERIC) return Number;
      return pg.types.getTypeParser(oid, format as 'text');
    },
  };
  const pool = new pg.Pool({ connectionString: url, max: 8, types: types as never, options: '-c timezone=UTC' });
  pool.on('error', (e) => console.error(JSON.stringify({ step: 'db_pool', error: e.message })));
  return {
    query: async (text, params) => (await pool.query(text, params as unknown[])).rows,
    exec: async (sql) => { await pool.query(sql); },
    async tx(fn) {
      const c = await pool.connect();
      try {
        await c.query('begin');
        const out = await fn({ query: async (t, p) => (await c.query(t, p as unknown[])).rows });
        await c.query('commit');
        return out;
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally { c.release(); }
    },
    close: () => pool.end(),
  };
}

async function openPglite(dir: string): Promise<Driver> {
  const { PGlite } = await import('@electric-sql/pglite');
  if (!dir.startsWith('memory://')) mkdirSync(dir, { recursive: true });
  const db = await PGlite.create(dir, {
    parsers: { [TIMESTAMPTZ]: parseTs, [INT8]: Number, [NUMERIC]: Number },
  });
  await db.exec("set timezone to 'UTC'");
  return {
    query: async (text, params) => (await db.query(text, params as unknown[])).rows as never,
    exec: async (sql) => { await db.exec(sql); },
    tx: (fn) => db.transaction((t) => fn({ query: async (text, p) => (await t.query(text, p as unknown[])).rows as never })) as never,
    close: () => db.close(),
  };
}

async function open(): Promise<Driver> {
  const url = process.env.DATABASE_URL;
  const d = url ? await openPg(url) : await openPglite(process.env.PGLITE_DIR ?? join(process.cwd(), '.data', 'pglite'));
  await d.exec(readFileSync(join(process.cwd(), 'db', 'schema.sql'), 'utf8'));
  for (const b of loadRegistryFile().rivers) {
    await d.query('insert into water_bodies (slug) values ($1) on conflict do nothing', [b.slug]);
  }
  return d;
}

// Kept on globalThis so Next's dev reloads and separately bundled routes share one connection.
const g = globalThis as { __rivermouthDb?: Promise<Driver> };
function driver(): Promise<Driver> {
  g.__rivermouthDb ??= open().catch((e) => { g.__rivermouthDb = undefined; throw e; });
  return g.__rivermouthDb;
}

export const db: Db = { query: async (text, params) => (await driver()).query(text, params) };
/** Runs fn in one transaction. Inside it, use the handle you are given: PGlite has a single connection. */
export async function tx<T>(fn: (db: Db) => Promise<T>): Promise<T> { return (await driver()).tx(fn); }
export async function closeDb(): Promise<void> {
  const d = g.__rivermouthDb; g.__rivermouthDb = undefined;
  if (d) await (await d).close();
}
export const usingEmbeddedDb = () => !process.env.DATABASE_URL;
