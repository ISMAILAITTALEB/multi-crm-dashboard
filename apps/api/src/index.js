import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { pathToFileURL } from 'node:url';
import { query, dbStatus, getPool } from './db.js';
import {
  ApiError, DEAL_STAGES, CONTACT_STATUSES, TASK_STATUSES, TASK_PRIORITIES,
  ACTIVITY_TYPES, isEmail, slugify, pickFields, validateEnum,
  requireFields, validateNumber, validateDate,
} from './utils.js';

const app = express();
app.disable('x-powered-by');

const corsOrigins = (process.env.CORS_ORIGIN || 'http://localhost:5173')
  .split(',').map((s) => s.trim()).filter(Boolean);
app.use(cors({
  origin(origin, cb) {
    // Allow non-browser clients (curl, health checks) and listed origins.
    if (!origin || corsOrigins.includes('*') || corsOrigins.includes(origin)) return cb(null, true);
    return cb(new ApiError(403, `Origin ${origin} is not allowed by CORS`, 'CORS'));
  },
}));
app.use(express.json({ limit: '1mb' }));

const JWT_SECRET = () => {
  if (!process.env.JWT_SECRET) {
    throw new ApiError(503, 'JWT_SECRET is not configured on the API server.', 'AUTH_NOT_CONFIGURED');
  }
  return process.env.JWT_SECRET;
};

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, created_at: u.created_at });
const signToken = (user) =>
  jwt.sign({ sub: user.id, email: user.email, name: user.name }, JWT_SECRET(), { expiresIn: '7d' });

// ---------- health ----------
const health = wrap(async (_req, res) => {
  res.json({ status: 'ok', service: 'multi-crm-api', db: await dbStatus(), time: new Date().toISOString() });
});
app.get('/health', health);
app.get('/api/health', health);

// ---------- auth ----------
function requireAuth(req, _res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return next(new ApiError(401, 'Missing bearer token', 'UNAUTHORIZED'));
  try {
    const payload = jwt.verify(token, JWT_SECRET());
    req.user = { id: payload.sub, email: payload.email, name: payload.name };
    return next();
  } catch (err) {
    if (err instanceof ApiError) return next(err);
    return next(new ApiError(401, 'Invalid or expired token', 'UNAUTHORIZED'));
  }
}

async function createWorkspaceWithOwner(client, userId, name) {
  const base = slugify(name);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const slug = attempt === 0 ? base : `${base}-${attempt + 1}`;
    try {
      const { rows } = await client.query(
        'INSERT INTO workspaces (name, slug, created_by) VALUES ($1,$2,$3) RETURNING *',
        [name, slug, userId],
      );
      await client.query(
        "INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1,$2,'owner')",
        [rows[0].id, userId],
      );
      return { ...rows[0], role: 'owner' };
    } catch (err) {
      if (err.code !== '23505') throw err; // slug taken -> try next suffix
    }
  }
  throw new ApiError(409, 'Could not create a unique workspace slug', 'CONFLICT');
}

app.post('/api/auth/register', wrap(async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!name) throw new ApiError(400, 'name is required', 'VALIDATION');
  if (!isEmail(email)) throw new ApiError(400, 'A valid email is required', 'VALIDATION');
  if (password.length < 8) throw new ApiError(400, 'Password must be at least 8 characters', 'VALIDATION');

  const pool = getPool();
  if (!pool) throw new ApiError(503, 'DATABASE_URL is not configured on the API server.', 'DB_NOT_CONFIGURED');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const hash = await bcrypt.hash(password, 10);
    let user;
    try {
      const { rows } = await client.query(
        'INSERT INTO users (name, email, password_hash) VALUES ($1,$2,$3) RETURNING *',
        [name, email, hash],
      );
      [user] = rows;
    } catch (err) {
      if (err.code === '23505') throw new ApiError(409, 'An account with this email already exists', 'CONFLICT');
      throw err;
    }
    const workspace = await createWorkspaceWithOwner(
      client, user.id, String(req.body?.workspaceName || '').trim() || `${name.split(' ')[0]}'s Workspace`,
    );
    await client.query('COMMIT');
    res.status(201).json({ token: signToken(user), user: publicUser(user), workspace });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}));

app.post('/api/auth/login', wrap(async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!isEmail(email) || !password) throw new ApiError(400, 'Email and password are required', 'VALIDATION');
  const { rows } = await query('SELECT * FROM users WHERE email = $1', [email]);
  const user = rows[0];
  // Same message either way so accounts cannot be enumerated.
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    throw new ApiError(401, 'Invalid email or password', 'UNAUTHORIZED');
  }
  res.json({ token: signToken(user), user: publicUser(user) });
}));

app.get('/api/auth/me', requireAuth, wrap(async (req, res) => {
  const { rows } = await query('SELECT * FROM users WHERE id = $1', [req.user.id]);
  if (!rows[0]) throw new ApiError(404, 'User not found', 'NOT_FOUND');
  res.json({ user: publicUser(rows[0]) });
}));

// ---------- workspaces ----------
app.get('/api/workspaces', requireAuth, wrap(async (req, res) => {
  const { rows } = await query(
    `SELECT w.*, m.role,
            (SELECT count(*)::int FROM workspace_members mm WHERE mm.workspace_id = w.id) AS member_count
       FROM workspaces w
       JOIN workspace_members m ON m.workspace_id = w.id AND m.user_id = $1
      ORDER BY w.created_at ASC`,
    [req.user.id],
  );
  res.json({ workspaces: rows });
}));

app.post('/api/workspaces', requireAuth, wrap(async (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) throw new ApiError(400, 'name is required', 'VALIDATION');
  const pool = getPool();
  if (!pool) throw new ApiError(503, 'DATABASE_URL is not configured on the API server.', 'DB_NOT_CONFIGURED');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const workspace = await createWorkspaceWithOwner(client, req.user.id, name);
    await client.query('COMMIT');
    res.status(201).json({ workspace });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}));

// Membership gate for everything under /api/workspaces/:workspaceId/...
const requireWorkspace = wrap(async (req, _res, next) => {
  const { rows } = await query(
    'SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
    [req.params.workspaceId, req.user.id],
  );
  if (!rows[0]) throw new ApiError(403, 'You are not a member of this workspace', 'FORBIDDEN');
  req.role = rows[0].role;
  next();
});
const ws = '/api/workspaces/:workspaceId';

// ---------- dashboard ----------
app.get(`${ws}/dashboard`, requireAuth, requireWorkspace, wrap(async (req, res) => {
  const id = req.params.workspaceId;
  const [counts, byStage, byTaskStatus, recent] = await Promise.all([
    query(
      `SELECT
         (SELECT count(*)::int FROM contacts  WHERE workspace_id = $1) AS contacts,
         (SELECT count(*)::int FROM companies WHERE workspace_id = $1) AS companies,
         (SELECT count(*)::int FROM deals     WHERE workspace_id = $1) AS deals,
         (SELECT count(*)::int FROM tasks     WHERE workspace_id = $1 AND status <> 'done') AS open_tasks,
         (SELECT count(*)::int FROM tasks     WHERE workspace_id = $1 AND status <> 'done'
            AND due_date IS NOT NULL AND due_date < CURRENT_DATE) AS overdue_tasks,
         COALESCE((SELECT sum(value) FROM deals WHERE workspace_id = $1
            AND stage NOT IN ('won','lost')), 0)::float AS pipeline_value,
         COALESCE((SELECT sum(value) FROM deals WHERE workspace_id = $1
            AND stage = 'won'), 0)::float AS won_value`,
      [id],
    ),
    query(
      `SELECT stage, count(*)::int AS count, COALESCE(sum(value),0)::float AS value
         FROM deals WHERE workspace_id = $1 GROUP BY stage`,
      [id],
    ),
    query(
      `SELECT status, count(*)::int AS count FROM tasks WHERE workspace_id = $1 GROUP BY status`,
      [id],
    ),
    query(
      `SELECT a.*, u.name AS created_by_name FROM activities a
         LEFT JOIN users u ON u.id = a.created_by
        WHERE a.workspace_id = $1 ORDER BY a.created_at DESC LIMIT 8`,
      [id],
    ),
  ]);
  res.json({
    stats: counts.rows[0],
    dealsByStage: DEAL_STAGES.map((stage) => ({
      stage,
      count: byStage.rows.find((r) => r.stage === stage)?.count ?? 0,
      value: byStage.rows.find((r) => r.stage === stage)?.value ?? 0,
    })),
    tasksByStatus: TASK_STATUSES.map((status) => ({
      status,
      count: byTaskStatus.rows.find((r) => r.status === status)?.count ?? 0,
    })),
    recentActivities: recent.rows,
  });
}));

// ---------- generic CRUD for CRM entities ----------
const ENTITIES = {
  contacts: {
    table: 'contacts',
    fields: ['company_id', 'first_name', 'last_name', 'email', 'phone', 'title', 'status', 'notes'],
    required: ['first_name'],
    search: ['first_name', 'last_name', 'email', 'title'],
    order: 'created_at DESC',
    validate(f) {
      validateEnum(f, 'status', CONTACT_STATUSES);
      if (f.email && !isEmail(f.email)) throw new ApiError(400, 'email must be valid', 'VALIDATION');
    },
    select: `SELECT c.*, co.name AS company_name FROM contacts c
               LEFT JOIN companies co ON co.id = c.company_id AND co.workspace_id = c.workspace_id`,
    alias: 'c',
  },
  companies: {
    table: 'companies',
    fields: ['name', 'industry', 'website', 'size', 'location', 'notes'],
    required: ['name'],
    search: ['name', 'industry', 'location'],
    order: 'created_at DESC',
    validate() {},
  },
  deals: {
    table: 'deals',
    fields: ['company_id', 'contact_id', 'title', 'value', 'stage', 'close_date', 'notes'],
    required: ['title'],
    search: ['title'],
    order: 'created_at DESC',
    validate(f) {
      validateEnum(f, 'stage', DEAL_STAGES);
      validateNumber(f, 'value');
      validateDate(f, 'close_date');
    },
    select: `SELECT d.*, co.name AS company_name,
                    NULLIF(trim(concat(ct.first_name, ' ', COALESCE(ct.last_name,''))), '') AS contact_name
               FROM deals d
               LEFT JOIN companies co ON co.id = d.company_id AND co.workspace_id = d.workspace_id
               LEFT JOIN contacts  ct ON ct.id = d.contact_id AND ct.workspace_id = d.workspace_id`,
    alias: 'd',
  },
  tasks: {
    table: 'tasks',
    fields: ['title', 'description', 'status', 'priority', 'due_date', 'contact_id', 'deal_id'],
    required: ['title'],
    search: ['title', 'description'],
    order: "CASE WHEN status = 'done' THEN 1 ELSE 0 END, due_date NULLS LAST, created_at DESC",
    validate(f) {
      validateEnum(f, 'status', TASK_STATUSES);
      validateEnum(f, 'priority', TASK_PRIORITIES);
      validateDate(f, 'due_date');
    },
  },
};

for (const [name, cfg] of Object.entries(ENTITIES)) {
  const base = `${ws}/${name}`;
  const alias = cfg.alias || cfg.table;

  app.get(base, requireAuth, requireWorkspace, wrap(async (req, res) => {
    const params = [req.params.workspaceId];
    let sql = cfg.select
      ? `${cfg.select} WHERE ${alias}.workspace_id = $1`
      : `SELECT * FROM ${cfg.table} WHERE workspace_id = $1`;
    if (req.query.q) {
      params.push(`%${String(req.query.q).trim()}%`);
      sql += ` AND (${cfg.search.map((c) => `${alias}.${c} ILIKE $${params.length}`).join(' OR ')})`;
    }
    // Simple exact-match filters used by the UI (stage/status/priority).
    for (const key of ['stage', 'status', 'priority']) {
      if (req.query[key] && cfg.fields.includes(key)) {
        params.push(String(req.query[key]));
        sql += ` AND ${alias}.${key} = $${params.length}`;
      }
    }
    sql += ` ORDER BY ${cfg.order.replaceAll('created_at', `${alias}.created_at`).replaceAll('status', `${alias}.status`).replaceAll('due_date', `${alias}.due_date`)} LIMIT 500`;
    const { rows } = await query(sql, params);
    res.json({ [name]: rows });
  }));

  app.post(base, requireAuth, requireWorkspace, wrap(async (req, res) => {
    const fields = pickFields(req.body, cfg.fields);
    requireFields(fields, cfg.required);
    cfg.validate(fields);
    const cols = ['workspace_id', ...Object.keys(fields)];
    cols.push(cfg.table === 'deals' ? 'owner_id' : 'created_by');
    const values = [req.params.workspaceId, ...Object.values(fields), req.user.id];
    const placeholders = values.map((_, i) => `$${i + 1}`).join(', ');
    const { rows } = await query(
      `INSERT INTO ${cfg.table} (${cols.join(', ')}) VALUES (${placeholders}) RETURNING *`,
      values,
    );
    res.status(201).json({ [name.slice(0, -1)]: rows[0] });
  }));

  app.put(`${base}/:id`, requireAuth, requireWorkspace, wrap(async (req, res) => {
    const fields = pickFields(req.body, cfg.fields);
    if (Object.keys(fields).length === 0) throw new ApiError(400, 'No editable fields provided', 'VALIDATION');
    requireFields(fields, cfg.required, { partial: true });
    cfg.validate(fields);
    const sets = Object.keys(fields).map((c, i) => `${c} = $${i + 3}`).join(', ');
    const { rows } = await query(
      `UPDATE ${cfg.table} SET ${sets}, updated_at = now()
        WHERE id = $1 AND workspace_id = $2 RETURNING *`,
      [req.params.id, req.params.workspaceId, ...Object.values(fields)],
    );
    if (!rows[0]) throw new ApiError(404, `${name.slice(0, -1)} not found`, 'NOT_FOUND');
    res.json({ [name.slice(0, -1)]: rows[0] });
  }));

  app.delete(`${base}/:id`, requireAuth, requireWorkspace, wrap(async (req, res) => {
    const { rowCount } = await query(
      `DELETE FROM ${cfg.table} WHERE id = $1 AND workspace_id = $2`,
      [req.params.id, req.params.workspaceId],
    );
    if (!rowCount) throw new ApiError(404, `${name.slice(0, -1)} not found`, 'NOT_FOUND');
    res.status(204).send();
  }));
}

// ---------- activities (list / create / delete) ----------
app.get(`${ws}/activities`, requireAuth, requireWorkspace, wrap(async (req, res) => {
  const { rows } = await query(
    `SELECT a.*, u.name AS created_by_name FROM activities a
       LEFT JOIN users u ON u.id = a.created_by
      WHERE a.workspace_id = $1 ORDER BY a.created_at DESC LIMIT 200`,
    [req.params.workspaceId],
  );
  res.json({ activities: rows });
}));

app.post(`${ws}/activities`, requireAuth, requireWorkspace, wrap(async (req, res) => {
  const fields = pickFields(req.body, ['type', 'subject', 'notes', 'company_id', 'contact_id', 'deal_id']);
  requireFields(fields, ['subject']);
  validateEnum(fields, 'type', ACTIVITY_TYPES);
  const cols = ['workspace_id', 'created_by', ...Object.keys(fields)];
  const values = [req.params.workspaceId, req.user.id, ...Object.values(fields)];
  const { rows } = await query(
    `INSERT INTO activities (${cols.join(', ')})
     VALUES (${values.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
    values,
  );
  res.status(201).json({ activity: rows[0] });
}));

app.delete(`${ws}/activities/:id`, requireAuth, requireWorkspace, wrap(async (req, res) => {
  const { rowCount } = await query(
    'DELETE FROM activities WHERE id = $1 AND workspace_id = $2',
    [req.params.id, req.params.workspaceId],
  );
  if (!rowCount) throw new ApiError(404, 'activity not found', 'NOT_FOUND');
  res.status(204).send();
}));

// ---------- errors ----------
app.use((req, _res, next) => next(new ApiError(404, `Route not found: ${req.method} ${req.path}`, 'NOT_FOUND')));

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  let status = err.status || 500;
  let message = err.message || 'Internal server error';
  if (err.code === '23503') { status = 400; message = 'Referenced record does not exist'; }
  if (err.code === '22P02') { status = 400; message = 'Invalid id format'; }
  if (status >= 500 && !err.status) console.error(err);
  res.status(status).json({ error: { message, code: err.code || 'ERROR' } });
});

export { app };

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const port = Number(process.env.PORT || 4000);
  if (!process.env.DATABASE_URL) console.warn('[api] WARNING: DATABASE_URL is not set; DB routes will return 503.');
  if (!process.env.JWT_SECRET) console.warn('[api] WARNING: JWT_SECRET is not set; auth routes will return 503.');
  app.listen(port, () => console.log(`[api] listening on http://localhost:${port}`));
}
