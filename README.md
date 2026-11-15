# ShopLite

Controlled e-commerce application for evaluating QA skills and AI agent workflows.

- Frontend: React + Vite + TypeScript (`client/`)
- Backend: Node.js + Express + TypeScript (`server/`)
- Database: SQLite via Node's built-in `node:sqlite`
- Tests: Vitest + Supertest (`server/`, `client/`). Browser test automation lives in a separate project.

Developer and evaluator documents are in `docs/`. They are never provided to candidates.

## Requirements

- Node.js 24.21.0 (see `.nvmrc`) and npm 11.19 or later
- No global packages are required; all tools are local dev dependencies.

## Install

```sh
nvm use
npm ci
```

Lifecycle scripts are disabled by `.npmrc` (`ignore-scripts=true`). See `docs/dependency-exceptions.md`.

## Configuration

Copy `.env.example` to `.env`. `SHOPLITE_HOST` is required and must be an explicit IP address; wildcard addresses (`0.0.0.0`, `::`) are refused.

## Development

```sh
npm run dev:server   # Express API on http://127.0.0.1:3001 (Node runs the TypeScript source directly)
npm run dev:client   # Vite dev server on http://127.0.0.1:5173, proxying /api to the server
```

Stop either process with `Ctrl+C`. The server shuts down gracefully on `SIGINT`/`SIGTERM`.

## API reference

The HTTP API is described in OpenAPI 3.0 format in `docs/openapi.yaml`. Open it in Swagger Editor or any OpenAPI viewer. The contract itself is in `docs/Build-Specification.md` §4.

## Checks

```sh
npm run typecheck
npm run lint
npm test
npm run build
```

## Production build

Build both workspaces, create a database from the baseline snapshot, and run the compiled server with the frontend. Databases and snapshots live outside the repository; `DATA` below is any directory you choose.

```sh
npm run build                     # client/dist (no source maps) and server/dist

DATA="$HOME/shoplite-data"
mkdir -p "$DATA"

# Once: build the read-only baseline snapshot and its manifest.
npm run db:build-snapshot -w @shoplite/server -- --out "$DATA/baseline.db"

# Each time you want a fresh start: restore the snapshot to the run database.
# This refuses to run while a server is using the database.
npm run db:restore -w @shoplite/server -- \
  --snapshot "$DATA/baseline.db" --manifest "$DATA/baseline.db.manifest.json" --target "$DATA/shoplite.db"

NODE_ENV=production \
SHOPLITE_HOST=127.0.0.1 SHOPLITE_PORT=3001 \
SHOPLITE_DB_PATH="$DATA/shoplite.db" \
SHOPLITE_STATIC_DIR="$PWD/client/dist" \
SHOPLITE_COOKIE_SECURE=false \
npm start -w @shoplite/server
```

Then open http://127.0.0.1:3001. Stop the server with `Ctrl+C` (graceful shutdown) before restoring the database again. `SHOPLITE_COOKIE_SECURE=false` is the default, written out because this local address uses plain HTTP; never set it to `true` without HTTPS. See `.env.example` for every setting.

`npm test` includes an automated production smoke test (`server/test/static/production-smoke.test.ts`). It runs the same steps against temporary copies: both builds, a fresh snapshot and restore, the compiled server on a free local port, frontend serving, a customer journey, the logs and a graceful `SIGTERM`. It never uses your run database or the real `dist` folders.
