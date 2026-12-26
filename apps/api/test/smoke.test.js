import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

// Smoke tests that need no database: the API must start, report health,
// validate input, and reject unauthenticated requests cleanly.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
delete process.env.DATABASE_URL;

const { app } = await import('../src/index.js');
const { isEmail, slugify, pickFields, validateEnum, DEAL_STAGES } = await import('../src/utils.js');
const { sslConfig } = await import('../src/db.js');

let server;
let base;
before(async () => {
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('health reports ok and unconfigured db', async () => {
  const res = await fetch(`${base}/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, 'ok');
  assert.equal(body.db, 'not_configured');
});

test('protected route without token is 401', async () => {
  const res = await fetch(`${base}/api/workspaces`);
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error.code, 'UNAUTHORIZED');
});

test('register validates input before touching the db', async () => {
  const res = await fetch(`${base}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'A', email: 'not-an-email', password: 'short' }),
  });
  assert.equal(res.status, 400);
});

test('unknown route is a JSON 404', async () => {
  const res = await fetch(`${base}/api/nope`);
  assert.equal(res.status, 404);
  assert.match((await res.json()).error.message, /Route not found/);
});

test('validation helpers', () => {
  assert.equal(isEmail('a@b.co'), true);
  assert.equal(isEmail('nope'), false);
  assert.equal(slugify("Ismail's CRM!"), 'ismail-s-crm');
  assert.deepEqual(pickFields({ name: '  Acme ', evil: 1, notes: '' }, ['name', 'notes']),
    { name: 'Acme', notes: null });
  assert.throws(() => validateEnum({ stage: 'bogus' }, 'stage', DEAL_STAGES), /stage must be one of/);
});

test('ssl only when explicitly requested', () => {
  delete process.env.PGSSLMODE;
  assert.equal(sslConfig('postgres://u:p@localhost:5432/db'), undefined);
  assert.deepEqual(sslConfig('postgres://u:p@host:5432/db?sslmode=require'),
    { rejectUnauthorized: false });
});
