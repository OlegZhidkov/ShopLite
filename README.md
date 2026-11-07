# ShopLite

Controlled e-commerce application for evaluating QA skills and AI agent workflows.

- Frontend: React + Vite + TypeScript (`client/`)
- Backend: Node.js + Express + TypeScript (`server/`)
- Database: SQLite via Node's built-in `node:sqlite`
- Tests: Vitest + Supertest (`server/`, `client/`), Playwright (`e2e/`)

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

## Checks

```sh
npm run typecheck
npm run lint
npm test
npm run build
```

End-to-end tests (`npm run test:e2e`) require Playwright browsers, which are installed separately with explicit approval.

## Production build

```sh
npm run build
SHOPLITE_HOST=127.0.0.1 SHOPLITE_PORT=3001 NODE_ENV=production npm start -w @shoplite/server
```
