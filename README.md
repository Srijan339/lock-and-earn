# Lock & Earn

**Live Demo:** https://lock-and-earn.netlify.app

Lock & Earn is a split-stack productivity app:

- Angular frontend
- Express backend
- PostgreSQL database (with JSON repository fallback for local development)
- Firebase Auth for Google sign-in
- AI coach endpoint with OpenAI-ready backend integration

## Local development

Install dependencies:

```bash
npm install
```

Frontend:

```bash
npm start
```

Backend (JSON dev store — initializes git-ignored `backend/data/dev-db.local.json` from the synthetic seed `backend/data/dev-db.json` on first run):

```bash
npm run api:start
```

Backend (PostgreSQL):

```powershell
$env:DB_PROVIDER="postgres"
$env:DATABASE_URL="postgres://lock_and_earn_app:CHANGE_ME@127.0.0.1:5433/lock_and_earn"
$env:AUTO_MIGRATE="false"
npm run api:start
```

## Local URLs

- Frontend: `http://localhost:4200`
- Backend API: `http://localhost:4001/api`
- API health: `http://localhost:4001/api/health`

## Frontend deployment: Netlify

The frontend is configured via [`netlify.toml`](netlify.toml).

Build settings:

- Build command: `npm run build`
- Publish directory: `dist/app/browser`

Set this environment variable in Netlify:

- `APP_API_BASE_URL=https://YOUR-BACKEND.onrender.com/api`

The build writes [`public/runtime-config.js`](public/runtime-config.js) automatically from that environment variable using [`scripts/write-runtime-config.js`](scripts/write-runtime-config.js).

## Backend deployment: Render

The backend is configured via [`render.yaml`](render.yaml).

Required environment variables in Render:

- `DATABASE_URL`
- `FRONTEND_ORIGIN=https://YOUR-NETLIFY-SITE.netlify.app`
- `OPENAI_API_KEY` (optional for live AI coaching; falls back to deterministic coaching when unset)

Optional PostgreSQL TLS environment variables:

- `DATABASE_SSL_ROOT_CERT` (optional PEM CA certificate string or readable `.pem` file path when your managed PostgreSQL provider uses a custom root CA; non-local connections verify TLS certificates with `rejectUnauthorized: true` by default)
- `DATABASE_SSL_REJECT_UNAUTHORIZED` (emergency compatibility override only — set to `false` only if a reviewed provider cannot use verified TLS; emits a prominent startup warning)

Default backend settings:

- `DB_PROVIDER=postgres`
- `AUTO_MIGRATE=false`
- `AI_COACH_MODEL=gpt-4.1-mini`

Health check:

- `/api/health`

## Authentication setup

In Firebase Authentication, enable Google sign-in and add these authorized domains:

- `localhost`
- `127.0.0.1`
- your Netlify hostname, for example `your-site.netlify.app`

For backend token verification (required for all protected `/api/*` endpoints), configure Firebase Admin credentials via environment variables (never commit service-account JSON files):

- `FIREBASE_PROJECT_ID`
- `FIREBASE_CLIENT_EMAIL`
- `FIREBASE_PRIVATE_KEY` (with `\n` escaped newlines)

Alternatively, set `FIREBASE_SERVICE_ACCOUNT_JSON` or `GOOGLE_APPLICATION_CREDENTIALS`.

## PostgreSQL

Production schema:

- [`docs/schema.sql`](docs/schema.sql)

Repo-local Postgres verification instance:

- host: `127.0.0.1`
- port: `5433`
- database: `lock_and_earn`
- user: `lock_and_earn_app`

## Architecture docs

- [`docs/architecture.md`](docs/architecture.md)
- [`docs/api-contract.md`](docs/api-contract.md)
- [`docs/schema.sql`](docs/schema.sql)
