# Pipeline CRM — Multi-User, Multi-Workspace Dashboard

**Live demo:** https://multi-crm-dashboard.vercel.app (use “Fill demo login”)
· **Portfolio:** https://ismail-portfolio-dun.vercel.app

A polished, full-stack CRM dashboard built for split hosting:
a React frontend on **Vercel**, an Express API + PostgreSQL on **Railway**.

Users register, get their own workspace, can create/switch between
workspaces, and manage contacts, companies, a kanban deal pipeline,
tasks and an activity log. Every CRM record is scoped by `workspace_id`
and the API verifies workspace membership (with roles:
`owner` / `admin` / `member`) before any read or write.

## Architecture

```
multi-crm-dashboard/
├── apps/
│   ├── web/                  # Vite + React frontend  -> Vercel
│   │   ├── src/App.jsx       # Dashboard UI (auth, overview, kanban, CRUD)
│   │   ├── src/api.js        # API client (VITE_API_URL)
│   │   └── vercel.json       # SPA rewrite + build config
│   └── api/                  # Node + Express API     -> Railway
│       ├── src/index.js      # Routes: auth, workspaces, dashboard, CRUD
│       ├── src/db.js         # pg pool (+ opt-in SSL for hosted Postgres)
│       ├── db/migrations/    # SQL schema (001_init.sql)
│       ├── scripts/          # migrate.js, seed.js
│       ├── test/             # Smoke tests (node --test, no DB needed)
│       ├── railway.json      # Railway build/deploy/healthcheck config
│       └── Dockerfile        # Alternative container deploy
├── docker-compose.yml        # Local Postgres (+ API)
└── package.json              # Convenience scripts
```

**Stack:** React 18 + Vite · Express 4 · PostgreSQL (`pg`) ·
bcryptjs password hashing · JWT auth (7-day tokens) · no ORM, plain SQL.

**Database tables:** `users`, `workspaces`, `workspace_members` (roles),
`companies`, `contacts`, `deals`, `tasks`, `activities` — plus
`schema_migrations` tracking applied migrations.

**API surface** (all JSON, errors as `{ "error": { "message", "code" } }`):

| Method | Route | Notes |
|---|---|---|
| GET | `/health`, `/api/health` | Reports `db: up/down/not_configured` |
| POST | `/api/auth/register` | Creates user + first workspace |
| POST | `/api/auth/login` | Returns JWT |
| GET | `/api/auth/me` | Current user |
| GET/POST | `/api/workspaces` | List yours / create one |
| GET | `/api/workspaces/:id/dashboard` | Stats, deals by stage, tasks by status, recent activity |
| GET/POST/PUT/DELETE | `/api/workspaces/:id/contacts` | `?q=` search, `?status=` filter |
| GET/POST/PUT/DELETE | `/api/workspaces/:id/companies` | `?q=` search |
| GET/POST/PUT/DELETE | `/api/workspaces/:id/deals` | `?q=`, `?stage=` |
| GET/POST/PUT/DELETE | `/api/workspaces/:id/tasks` | `?q=`, `?status=`, `?priority=` |
| GET/POST/DELETE | `/api/workspaces/:id/activities` | Activity log |

## Local setup

Prerequisites: Node ≥ 20, and PostgreSQL (via Docker Compose below, or
any local/hosted Postgres you point `DATABASE_URL` at).

```bash
# 1. Start Postgres (and optionally the API in Docker)
docker compose up -d db
#    …or the whole backend:  docker compose up -d --build

# 2. API
cd apps/api
cp .env.example .env        # defaults match docker-compose
npm install
npm run migrate             # create tables
npm run seed                # optional demo data (see below)
npm run dev                 # http://localhost:4000  (GET /health to check)

# 3. Frontend (new terminal)
cd apps/web
cp .env.example .env        # VITE_API_URL=http://localhost:4000
npm install
npm run dev                 # http://localhost:5173
```

From the repo root you can also use: `npm run dev:api`, `npm run dev:web`,
`npm run migrate`, `npm run seed`, `npm run build:web`, `npm run test:api`.

### Demo account (seeded, local/demo only)

`npm run seed` creates a demo workspace (“Acme Demo”) with sample
companies, contacts, deals, tasks and activities, plus:

- **Email:** `demo@crm.local`
- **Password:** `Demo1234!`

These credentials exist only where you run the seed. **Do not seed a
production database you care about without removing/changing this
account** — anyone who reads this README knows the password.

### Environment variables

API (`apps/api/.env`, Railway variables in production):

| Variable | Example | Purpose |
|---|---|---|
| `DATABASE_URL` | `postgres://crm:…@localhost:5432/crm` | Postgres connection string |
| `JWT_SECRET` | long random string | Signs auth tokens — keep secret |
| `PORT` | `4000` | API port (Railway injects this) |
| `CORS_ORIGIN` | `http://localhost:5173` | Allowed frontend origin(s), comma-separated |
| `PGSSLMODE` | `require` (optional) | Enable SSL to hosted Postgres; or put `?sslmode=require` in `DATABASE_URL`. Leave unset locally / on Railway's private network |

Frontend (`apps/web/.env`, Vercel env vars in production):

| Variable | Example | Purpose |
|---|---|---|
| `VITE_API_URL` | `http://localhost:4000` | Base URL of the API. Falls back to `http://localhost:4000` if unset |

No secrets are committed: `.env` files are git-ignored, only
`.env.example` templates are tracked.

## Deployment

### 1. API + Postgres on Railway

1. Create a Railway project → **Add PostgreSQL** (Railway provides
   `DATABASE_URL`).
2. **New service → Deploy from GitHub repo** (or `railway up` from the
   CLI), and set the service **Root Directory** to `apps/api`.
   `apps/api/railway.json` already defines the start command
   (`npm run migrate && npm start`, so migrations run on every deploy)
   and a `/health` healthcheck. A `Dockerfile` is included if you
   prefer container builds.
3. Set service variables:
   - `DATABASE_URL` → reference the Postgres service variable
     (`${{Postgres.DATABASE_URL}}`). Use the **private/internal** URL;
     it does not need SSL, so leave `PGSSLMODE` unset. If you instead
     use a public Postgres URL that requires SSL, set `PGSSLMODE=require`.
   - `JWT_SECRET` → a long random string (e.g. `openssl rand -hex 32`).
   - `CORS_ORIGIN` → your Vercel URL, e.g. `https://your-app.vercel.app`
     (add preview domains comma-separated if needed).
   - `PORT` is injected by Railway automatically.
4. Deploy, then open the service's public domain + `/health` and check
   `"db": "up"`.
5. (Optional) Seed demo data once, from your machine or a Railway shell:
   `DATABASE_URL=<public-url> npm --prefix apps/api run seed`.
   Remember the demo-account warning above.

### 2. Frontend on Vercel

1. **Add New Project** → import the repo, set **Root Directory** to
   `apps/web`. Vercel detects Vite; `apps/web/vercel.json` sets the
   build command, `dist` output and the SPA rewrite.
2. Add environment variable `VITE_API_URL` = your Railway API public URL
   (e.g. `https://your-api.up.railway.app`, no trailing slash).
3. Deploy. Then go back to Railway and make sure `CORS_ORIGIN` exactly
   matches the Vercel production domain, and redeploy the API if you
   changed it.

### Order of operations

Deploy Railway (API + DB) first so you have the API URL for Vercel,
then deploy Vercel, then set `CORS_ORIGIN` on Railway to the Vercel
domain and redeploy the API. Migrations run automatically on API start;
run the seed manually only if you want demo data.

## Tests & verification

```bash
npm --prefix apps/api test        # smoke tests, no DB required
npm --prefix apps/web run build   # production frontend build
```

## Notes & limits

- Auth is email/password + JWT stored in `localStorage`. There is no
  email verification, password reset, or member-invite flow yet — roles
  exist in the schema/API (`owner`/`admin`/`member`) and membership is
  enforced, but inviting teammates is future work.
- Lists return up to 500 rows; search/filtering happens server-side via
  `?q=` and client-side in the UI.
