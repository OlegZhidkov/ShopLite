# ShopLite – Implementation Task Plan

**Version:** 1.3  
**Status:** Complete. Phase 6 (final verification) approved 2026-11-11; Phases 5 and 7–10 dropped.  
**Implements:** Build Specification v1.1

## Change log

| Version | Change |
|---|---|
| 1.1 | Initial approved task plan. |
| 1.2 | Aligned with Build Specification v1.1: bind address per environment, allowlist release packaging, cart checkout lifecycle, controlled concurrency testing, seeded order ownership, logical database verification, frozen baseline controls and evaluator-only material locations. |
| 1.3 | Scope change (2026-11-11): the candidate experiment is dropped; the goal is a correctly working application only. Phases 5, 7, 8, 9 and 10 are dropped. Phase 6 becomes final verification, without UI tests, the baseline tag or the commit-blocking hooks. The `e2e/` workspace and Playwright are removed; browser test automation moves to a separate project. |

## Scope change (v1.3)

The candidate experiment is dropped. Principles 3, 4, 6 and 8, the `ShopLite-experimental` and candidate VM locations, and every mention of defects, candidates, releases and UTM below are kept as history only and no longer apply. Browser test automation lives in a separate project, not in this repository.

## Guiding principles

1. Build a correct application before introducing defects.
2. Test the clean baseline thoroughly.
3. Introduce defects individually and deliberately.
4. Keep evaluator tools and defect information outside the candidate-accessible environment.
5. Do not modify the user's separate Playwright project.
6. Do not install UTM until the application is ready for candidate testing.
7. No remote Git repository. Use local Git only. No pushing.
8. Do not change file system permissions on the user's home or project directories. Candidate separation is provided by the UTM VM.
9. Every phase ends at an approval gate. No phase starts without explicit approval.

## Locations

| Location | Contents | Candidate access |
|---|---|---|
| `~/Projects/ShopLite/` | Local Git repository. Branch `main` contains the clean baseline: source, tests, migrations, seed, developer/evaluator documents (`docs/`), candidate API documentation source (`docs/candidate/`). | None |
| `~/Projects/ShopLite-experimental/` | Git worktree for `experimental/v1.0.0`, created in Phase 7 from the exact `baseline-v1.0.0` tag. Convenience only, not a security boundary. | None |
| `~/Projects/ShopLite-evaluator/` | Evaluator-only material outside the repository: defect catalogue, technical corrections, golden snapshots and manifests, release records, packaged releases, run directories and logs, seed credentials, evaluator CLI. | None |
| Candidate UTM VM | Browser and HTTP access to the running candidate release, candidate API documentation, customer credentials, payment test cards. | Full |

## Phase 0 – Planning

- Review and approve the Build Specification.
- Review and approve this task plan.
- Confirm the architecture and isolation approach.
- Confirm the evaluator-only materials are stored separately.

No dependencies or application code should be created during this phase. Only the planning documents are updated.

## Phase 1 – Project foundation

- Initialize a local Git repository with default branch `main`.
- Configure local Git identity only (not global):
  - `user.name` = `OlegZhidkov`
  - `user.email` = `66171566+OlegZhidkov@users.noreply.github.com`
- Do not add a remote.
- Create the npm workspace structure (`server`, `client`, `e2e`). (`e2e` was removed in v1.3.)
- Pin the Node version (`.nvmrc`, `engines`, `engine-strict=true`).
- Configure `.npmrc` with `ignore-scripts=true` and `save-exact=true`.
- Configure strict TypeScript (TypeScript 6.0.3, matching the supported `typescript-eslint` range):
  - Server: `module`/`moduleResolution` `NodeNext`, `rewriteRelativeImportExtensions`, `verbatimModuleSyntax`, `erasableSyntaxOnly`.
  - Source uses explicit `.ts` relative import extensions so Node 24 runs it directly (built-in type stripping, no `tsx`); the production build rewrites them to `.js`.
- Dependency selection: newest stable version that is at least 14 days old and compatible (14-day cooldown), applied to the whole tree with `npm install --before=<cutoff>`. Policy recorded in `docs/dependency-exceptions.md`.
- No Prettier; ESLint only.
- Create the frontend and backend skeletons.
- Configure linting and testing.
- Create `.gitignore` (including `node_modules/`, `dist/`, `*.db`, `*.db-*`, `.env*` except `.env.example`, `.idea/`, `coverage/`, `test-results/`).
- Use exact dependency versions.
- Install with scripts disabled.
- List every dependency that declares an install script; for each, report its purpose and whether the project works without it. Exceptions require explicit approval and are recorded in `docs/dependency-exceptions.md`.

**Approval gate:** Review the skeleton, dependency list and install-script report before proceeding.

## Phase 2 – Database

- Create the SQLite database layer using `node:sqlite` (`server/src/db/`):
  - Connection settings per Build Specification §5.1 (`STRICT` tables, `foreign_keys=ON`, `busy_timeout=5000`, `journal_mode=DELETE`, `synchronous=FULL`, `trusted_schema=OFF`).
  - Refuse to open a missing database file or a database with an unexpected `user_version`.
  - Synchronous-only transaction helper: TypeScript signature rejects Promise-returning callbacks; runtime Promise detection as a defensive check only; nested transactions refused.
  - Local type-aware ESLint rule `shoplite/sync-transaction-callback`, applied to every `runInTransaction` call: the callback must be inline and non-async, and must not contain `await`, nested async functions, Promise-returning calls, `new Promise`, timers or microtask scheduling. Renaming the helper on import is disallowed so the rule cannot be bypassed. The rule has its own tests. Known limitation: it cannot detect async work hidden inside an external synchronous function.
  - Asynchronous work remains allowed in services outside transactions.
  - `server/src/repositories/` and `server/src/db/` contain no `async` functions or `await`.
- Add schema migrations (`server/db/migrations/`, plain SQL, checksummed):
  - All entities, including `categories.active`, the cart status lifecycle (`OPEN`, `CHECKING_OUT`, `CHECKED_OUT`) and `ux_carts_one_current_per_customer` (`UNIQUE (customer_id) WHERE status IN ('OPEN', 'CHECKING_OUT')`).
  - `orders.order_number` unique, exactly `SL-` plus six digits (length check and GLOB), and `orders.cart_id` unique.
  - Session token hashes only; card last four digits only.
- Implement repositories (the only application layer that executes SQL). Repositories are synchronous and never open transactions.
- Implement deterministic seed data (`server/db/seed/seed-data.ts`, in the ShopLite source project): the approved 12-product catalogue (Build Specification §6, including low-stock, out-of-stock and inactive products), 3 categories, Customer A, Customer B and Customer B's CONFIRMED order `SL-000001`. Use fixed IDs and timestamps. Stock values are post-order quantities; seeding the order does not adjust stock.
- Seed passwords:
  - Generate two strong fictional test passwords once, with a one-time command that is not stored in the repository and prints nothing.
  - Store them as literal values in `server/db/seed/seed-passwords.ts` (separate from `seed-data.ts`, which imports it), with distinct, fixed salts per customer. Seed runs never generate new passwords. `seed-passwords.ts` is excluded from the candidate release with the rest of `server/db/`.
  - Never print passwords in chat, terminal logs or test output.
  - Write the evaluator's copy to `~/Projects/ShopLite-evaluator/credentials/seed-customers.md` (approved; the only evaluator path that may be created or modified).
- Create database tools in `server/tools/db/` (migrate, seed, build snapshot, verify, restore). Tools require explicit paths. During Phase 2, snapshots are built only in temporary directories.
- Create logical database verification:
  - Integrity and foreign key checks.
  - Schema hash.
  - Per-table row counts and canonical row hashes.
  - Seed invariants (for example: no sessions, only the seeded order, seeded stock levels, Customer B owns the seeded order).
  - Consistency mode for any valid state (order totals, stock bounds, cart/order links, one current cart per customer).
  - File checksum recorded as a secondary signal only.
- Add connection, transaction, migration, schema constraint, seed, snapshot/verify/restore and repository tests.
- `server/db/` and `server/tools/` are outside `server/src/` and are never compiled into the release.

**Approval gate:** Verify schema, seed and reset behavior.

## Phase 3 – Backend API

Implement in this order:

1. Configuration, including the explicit bind address (refuse wildcard addresses), Secure cookie setting, session timeouts and payment provider settings.
2. Registration.
3. Login and logout.
4. Session management (30-minute idle, 8-hour absolute, injectable clock).
5. Product catalogue.
6. Search (normalized lowercase name), category filtering and the categories endpoint (active categories containing active products only).
7. Cart operations (authenticated, quantities 1–99, cart-item IDs scoped to the customer's cart, inactive products rejected with 404, 409 CHECKOUT_IN_PROGRESS while the cart is `CHECKING_OUT`, new `OPEN` cart created on next access after `CHECKED_OUT`).
8. Checkout and simulated payment:
   - Short atomic reservation transaction (`OPEN` → `CHECKING_OUT`).
   - Simulated payment outside any transaction; no transaction open across an `await`. Declines return 402 PAYMENT_DECLINED; unsupported cards return 400 VALIDATION_ERROR.
   - Short atomic finalize transaction (order creation, stock decrement, `CHECKED_OUT`) or release (back to `OPEN`).
   - Startup recovery of carts left in `CHECKING_OUT`.
   - Injectable payment provider with evaluator-configured delay and a test-controllable variant.
9. Order history and details (owner-scoped; another customer's order returns 404).
10. Health endpoint.

Add unit and API tests throughout.

Clean-behavior tests required in this phase:

- Concurrent checkout under controlled synchronization: several checkout requests for the same cart are held at the payment step and released together; exactly one order is created and the other requests receive 409. Repeat enough times to show the result is stable.
- Order ownership: Customer B can access the seeded order; Customer A receives 404.

**Approval gate:** Review API behavior and tests.

## Phase 4 – Frontend

Implement:

- Registration page.
- Login page.
- Product catalogue.
- Product details.
- Shopping cart.
- Checkout.
- Order confirmation.
- Order history.
- Order details.

Use the API as the source of truth for business data.

Build the production frontend without source maps and configure Express to serve it.

**Approval gate:** Review the complete browser application.

## Phase 5 – Evaluator tooling

**Dropped in v1.3.** Evaluator tooling and release packaging served only the candidate experiment. Database snapshots, restore and the production run commands already exist (see `README.md`).

## Phase 6 – Final verification

Verify:

- TypeScript compilation.
- Linting.
- Unit tests.
- API tests.
- Production build and the production smoke test.
- Database integrity (logical verification).
- Inventory consistency.
- Authentication and session invalidation.
- Session expiry.
- Order ownership.
- Concurrent checkout behavior under controlled synchronization.
- Wildcard bind address refusal.
- Dependency audit.

UI tests are out of scope here; they live in the separate test automation project. No baseline tag, commit-blocking hooks or release records are created.

**Approval gate:** Review the verification results. After approval the application is complete.

**Result:** Approved 2026-11-11. All checks passed at commit `b583db2`, including an API customer journey against the production server and a check that the compiled server refuses wildcard bind addresses.

## Phase 7 – Experimental build

**Dropped in v1.3.** No defects are introduced.

## Phase 8 – Candidate release

**Dropped in v1.3.**

## Phase 9 – Candidate environment

**Dropped in v1.3.** UTM is not installed.

## Phase 10 – Experiment readiness

**Dropped in v1.3.**
