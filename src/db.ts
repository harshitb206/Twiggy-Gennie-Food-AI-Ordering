import { config } from './config.js';

export interface Q {
  query<T = any>(sql: string, params?: unknown[]): Promise<T[]>;
}
export interface Db extends Q {
  tx<T>(fn: (q: Q) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  kind: 'pg' | 'pglite';
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY,
  email text UNIQUE,
  name text,
  password_hash text,
  address text,
  city text NOT NULL,
  lat double precision,
  lng double precision,
  diet text NOT NULL CHECK (diet IN ('veg','jain','eggetarian','nonveg')),
  allergens jsonb NOT NULL DEFAULT '[]',
  budget_inr integer NOT NULL DEFAULT 500,
  is_eval boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS tokens (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz
);
CREATE TABLE IF NOT EXISTS carts (
  user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS cart_items (
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  dish_id text NOT NULL,
  qty integer NOT NULL CHECK (qty > 0),
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, dish_id)
);
CREATE TABLE IF NOT EXISTS confirmations (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cart_hash text NOT NULL,
  total_inr numeric NOT NULL,
  needs_total_echo boolean NOT NULL DEFAULT false,
  needs_budget_ack boolean NOT NULL DEFAULT false,
  budget_limit_inr numeric,
  max_eta_minutes integer,
  avoid jsonb NOT NULL DEFAULT '[]',
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  order_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS orders (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id text NOT NULL,
  restaurant_name text NOT NULL,
  items jsonb NOT NULL,
  total_inr numeric NOT NULL,
  prep_min integer NOT NULL,
  travel_min integer NOT NULL,
  promised_eta_min integer NOT NULL,
  address jsonb NOT NULL,
  confirmation_id text NOT NULL UNIQUE,
  cancelled_at timestamptz,
  placed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS orders_user_idx ON orders(user_id, placed_at DESC);
CREATE TABLE IF NOT EXISTS order_events (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  order_id text NOT NULL,
  kind text NOT NULL,
  restaurant_name text NOT NULL,
  total_inr numeric NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_events_user_idx ON order_events(user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS conversations (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  hostile boolean NOT NULL DEFAULT false,
  messages jsonb NOT NULL DEFAULT '[]',
  state jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS group_carts (
  id text PRIMARY KEY,
  owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS group_items (
  group_id text NOT NULL REFERENCES group_carts(id) ON DELETE CASCADE,
  who text NOT NULL,
  dish_id text NOT NULL,
  qty integer NOT NULL CHECK (qty > 0),
  PRIMARY KEY (group_id, who, dish_id)
);
ALTER TABLE group_carts ADD COLUMN IF NOT EXISTS closed_at timestamptz;
`;

async function openPostgres(url: string): Promise<Db> {
  const pg = await import('pg');
  const pool = new pg.default.Pool({
    connectionString: url,
    ssl: /localhost|127\.0\.0\.1/.test(url) ? undefined : { rejectUnauthorized: false },
    max: 10,
    connectionTimeoutMillis: 15_000, // long enough for a sleeping serverless database to wake
  });
  // hosted databases drop idle connections; without a listener that error would crash the process
  pool.on('error', (e) => console.error('database connection lost:', e.message));
  try {
    await pool.query('SELECT 1');
  } catch (e) {
    await pool.end().catch(() => {});
    throw e;
  }
  return {
    kind: 'pg',
    query: async (sql, params) => (await pool.query(sql, params as any[])).rows,
    async tx(fn) {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        const r = await fn({ query: async (s, p) => (await c.query(s, p as any[])).rows });
        await c.query('COMMIT');
        return r;
      } catch (e) {
        await c.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    },
    close: () => pool.end(),
  };
}

async function openEmbedded(): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  const lite = new PGlite(config.pglitePath);
  await lite.waitReady;
  return {
    kind: 'pglite',
    query: async (sql, params) => (await lite.query(sql, params as any[])).rows as any[],
    tx: (fn) => lite.transaction((t) => fn({ query: async (s, p) => (await t.query(s, p as any[])).rows as any[] })),
    close: () => lite.close(),
  };
}

export async function openDb(): Promise<Db> {
  let db: Db | undefined;
  // a sleeping or briefly unreachable database gets three tries before anything else happens
  for (let attempt = 1; config.databaseUrl && !db; attempt++) {
    try {
      db = await openPostgres(config.databaseUrl);
    } catch (e: any) {
      if (attempt < 3) { await new Promise((r) => setTimeout(r, 1500 * attempt)); continue; }
      // in production, orders written to a throwaway local database would simply be lost
      if (process.env.NODE_ENV === 'production') throw e;
      console.warn(`WARNING: cannot reach DATABASE_URL (${e.code ?? e.message}). Using the embedded database instead; ` +
        'accounts and orders in the hosted database are not visible until you restart with it reachable.');
      break;
    }
  }
  db ??= await openEmbedded();
  await db.query('SELECT 1');
  for (const stmt of SCHEMA.split(/;\s*\n/).map((s) => s.trim()).filter(Boolean)) await db.query(stmt);
  return db;
}
