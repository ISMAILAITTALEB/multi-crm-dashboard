import pg from 'pg';

const { Pool } = pg;

// Hosted Postgres sometimes requires SSL (public endpoints), while local
// Docker and Railway's private network do not. Enable SSL only when asked:
// PGSSLMODE=require, or sslmode=require in the connection string.
export function sslConfig(connectionString = process.env.DATABASE_URL || '') {
  const wantsSsl =
    process.env.PGSSLMODE === 'require' ||
    /[?&]sslmode=require\b/.test(connectionString);
  return wantsSsl ? { rejectUnauthorized: false } : undefined;
}

let pool = null;

export function getPool() {
  if (!process.env.DATABASE_URL) return null;
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: sslConfig(),
      connectionTimeoutMillis: 5000,
    });
    pool.on('error', (err) => console.error('[db] pool error:', err.message));
  }
  return pool;
}

export async function query(text, params) {
  const p = getPool();
  if (!p) {
    const err = new Error('DATABASE_URL is not configured on the API server.');
    err.status = 503;
    err.code = 'DB_NOT_CONFIGURED';
    throw err;
  }
  return p.query(text, params);
}

export async function dbStatus() {
  if (!process.env.DATABASE_URL) return 'not_configured';
  try {
    await query('SELECT 1');
    return 'up';
  } catch {
    return 'down';
  }
}
