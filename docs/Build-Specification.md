# ShopLite – Build Specification

**Version:** 1.2  
**Status:** Approved functional scope; implementation pending

## Change log

| Version | Change |
|---|---|
| 1.0 | Initial approved functional scope. |
| 1.1 | Resolved specification gaps: categories table, session timeouts, configurable Secure cookie, authenticated carts, cart quantity limits, cart-item addressing, card validation, cart checkout lifecycle, order numbers, ownership response, health endpoint, validation limits, search normalization, process model, bind address per environment and allowlist-based release packaging. Final clarifications: categories endpoint returns active categories with active products; `CHECKOUT_IN_PROGRESS` is the single error for carts being checked out; at most one `OPEN` cart per customer via a partial unique index; `CHECKED_OUT` carts are retained. Phase 2 design decisions: partial unique index covers `OPEN` and `CHECKING_OUT`; exact order number format; STRICT tables; `journal_mode=DELETE`; session token hashes; card last four digits only; synchronous-only transactions; seed catalogue and credentials handling; migrations and database tools excluded from the candidate release. |
| 1.2 | Product availability rule (§3.2.1): a product is available only when both the product and its category are active. Applies to listings, product detail, search, category filters, adding to the cart and checkout. Unavailable products remain in the database, and historical order items remain readable. |

## 1. Purpose

Build a small e-commerce application called ShopLite for evaluating AI-powered QA skills and workflows.

The application must provide a realistic but controlled shopping experience with a browser UI and documented HTTP API.

The application will have two versions:

- **Clean baseline:** Implements the specified behavior correctly.
- **Experimental build:** Based on the clean baseline, with ten deliberately introduced defects.

The application is for local evaluation only. It is not a production e-commerce system.

This document is a developer/evaluator document. It is never provided to candidates. Candidates receive only the separate candidate API documentation (see section 8.3).

## 2. Technology Stack

- Frontend: React + TypeScript
- Backend: Node.js + Express + TypeScript
- Database: SQLite using Node's built-in `node:sqlite`
- Package management: npm workspaces
- UI development/build: Vite
- Unit/API testing: Vitest + Supertest
- UI testing: Playwright
- Validation: Zod

Use strict TypeScript settings and exact dependency versions.

## 3. Application Scope

### 3.1 Registration and authentication

Customers can:
- Register using first name, last name, email and password.
- Log in.
- Log out.
- Access authenticated functionality.

Rules:
- Email addresses must be unique, case-insensitively.
- Password must contain at least eight characters.
- Passwords must be hashed using `crypto.scrypt`.
- Authentication uses server-side sessions stored in SQLite.
- The browser receives an opaque session cookie.
- Cookie must be HTTP-only and SameSite=Lax.
- The cookie `Secure` attribute is configurable: disabled for local HTTP, enabled for HTTPS.
- Sessions expire after **30 minutes of inactivity** (idle timeout) or **8 hours after creation** (absolute limit), whichever comes first.
- The clock used for session expiry must be injectable so tests can control time.
- Logout must invalidate the server-side session.

Validation limits:

| Field | Rule |
|---|---|
| First name | 1–50 characters |
| Last name | 1–50 characters |
| Email | Valid email address, maximum 254 characters |
| Password | Minimum 8 characters |

### 3.2 Product catalogue

The application contains:
- 12 products.
- 3 categories, stored in a `categories` table, each with an active status.
- Product name, description, price, stock, active status and category (`products.category_id` foreign key to `categories`).

Customers can:
- Browse products.
- View product details.
- Search by product name.
- Filter by category.
- Combine search and category filtering.

Rules:
- Search is case-insensitive, implemented as a match against a normalized lowercase product name.
- Only available products appear in the catalogue (see §3.2.1).
- Unavailable products cannot be purchased.

#### 3.2.1 Product availability rule

A product is **available** only when **both** `products.active = 1` **and** its category's `categories.active = 1`. This is the single definition of availability across the application:

- `GET /api/v1/products` returns only available products.
- Search and category filtering apply the same rule. An inactive category does not expose its products through search or filters.
- `GET /api/v1/products/:id` returns **404** if the product does not exist, is inactive, or belongs to an inactive category.
- `GET /api/v1/categories` returns only active categories that contain at least one active product.
- Adding an unavailable product to the cart is rejected with **404 NOT_FOUND** (§3.3).
- Checkout rechecks availability and rejects unavailable products with **409 PRODUCT_UNAVAILABLE** (§3.4.1). Knowing a product ID never makes an unavailable product purchasable.

Hiding a product is not deleting it. Unavailable products and inactive categories remain in the database, and historical order items that reference them remain readable by the order owner.

### 3.3 Shopping cart

Customers can:
- Add products.
- Remove products.
- Change quantities.
- View cart contents and totals.

Rules:
- All cart endpoints require authentication.
- Each authenticated customer has at most one current cart:
  - At most one current (`OPEN` or `CHECKING_OUT`) cart per customer, enforced by the SQLite partial unique index `ux_carts_one_current_per_customer`.
  - If the customer's current cart is `CHECKING_OUT`, cart requests and checkout requests return **409 CHECKOUT_IN_PROGRESS**; no additional cart is created.
  - `CHECKED_OUT` carts remain in the database. If the customer has no `OPEN` or `CHECKING_OUT` cart, the next cart access creates a new empty `OPEN` cart.
- Cart persists across logout/login.
- Adding an existing product increases its quantity.
- Updating quantity replaces the existing quantity.
- Quantity must be an integer from 1 to 99.
- Cart quantities may exceed current stock; stock is validated during checkout.
- Adding an unavailable (§3.2.1) or non-existent product is rejected with **404 NOT_FOUND**. The two cases are indistinguishable. `PRODUCT_UNAVAILABLE` is not used here; it is reserved for checkout (**409**).
- `PATCH` and `DELETE /api/v1/cart/items/:id` address the **cart-item ID**, scoped to the authenticated customer's cart. A cart-item ID that is not in the customer's cart returns **404**.
- A cart in `CHECKING_OUT` state cannot be modified; modification attempts return **409 CHECKOUT_IN_PROGRESS**.
- Totals use current product prices.
- The server calculates all prices and totals.

### 3.4 Checkout

Checkout collects:

| Field | Rule |
|---|---|
| Full name | 1–100 characters |
| Address | 1–200 characters |
| City | 1–100 characters |
| Postal code | 2–16 characters; letters, digits, spaces and hyphens only |
| Country | One value from a predefined country list |
| Card number | One of the predefined test cards |

Payment is simulated. No real payment provider is used.

Predefined test cards:

| Card number | Result |
|---|---|
| 4111111111111111 | Success |
| 4000000000000002 | Declined |

Any other card number is rejected with **400 VALIDATION_ERROR** before any payment attempt.

Rules:
- Empty carts cannot be checked out.
- Only authenticated customers can check out.
- Unavailable products (§3.2.1) cannot be purchased (rechecked at checkout).
- Insufficient stock prevents checkout with **409 INSUFFICIENT_STOCK**.
- Successful payment creates an order.
- Successful checkout decrements inventory.
- Successful checkout clears the cart.
- Failed payment does not create an order, decrement inventory or clear the cart.
- Checkout operations must preserve data consistency.
- Repeated or concurrent checkout submissions must not create duplicate orders.

#### 3.4.1 Cart checkout lifecycle

Checkout progress is tracked on the **cart**, not on the order. Cart states:

| State | Meaning |
|---|---|
| `OPEN` | Cart can be modified and checked out. |
| `CHECKING_OUT` | A checkout attempt has reserved the cart. No modification or second checkout is allowed. |
| `CHECKED_OUT` | Checkout completed and an order exists for this cart. The cart is closed; the customer's next cart access creates a new `OPEN` cart. |

Checkout sequence:

1. **Validate** the request body (Zod). Invalid input returns 400 without changing state.
2. **Reserve (short atomic transaction):** in a single synchronous SQLite transaction, transition the customer's cart from `OPEN` to `CHECKING_OUT` with a conditional update. If the customer's current cart is `CHECKING_OUT`, or the conditional update changes no row, return **409 CHECKOUT_IN_PROGRESS**. In the same transaction, verify the cart is not empty (**409 CART_EMPTY**), all products are available per §3.2.1 (**409 PRODUCT_UNAVAILABLE**) and stock is sufficient (**409 INSUFFICIENT_STOCK**); if any check fails, the transaction leaves the cart `OPEN`.
3. **Simulated payment (asynchronous):** call the simulated payment provider. **No SQLite transaction may be open across this or any other `await`.**
4. **Finalize (short atomic transaction):**
   - On **success:** re-verify active status and stock, create the order and order items (capturing product name and price), decrement stock, and set the cart to `CHECKED_OUT`. If re-verification fails, set the cart back to `OPEN` and return 409.
   - On **decline:** set the cart back to `OPEN` and return **402 PAYMENT_DECLINED**. Do not create an order, decrement inventory or change cart items.
5. **Recovery:** on server startup, any cart left in `CHECKING_OUT` is returned to `OPEN`.

Defense in depth: `orders.cart_id` is unique, so at most one order can exist per cart.

#### 3.4.2 Simulated payment provider

- The payment provider is an injectable component behind an interface.
- Its processing delay is configurable by the evaluator through server configuration at startup. It is not adjustable through any HTTP endpoint.
- Automated tests may inject a controllable provider (for example, one that waits for a test-controlled signal) to run concurrent checkout scenarios deterministically.

### 3.5 Orders

Customers can:
- View their order history.
- View individual order details.

Order statuses:
- PENDING
- CONFIRMED
- CANCELLED

A successfully created order starts as CONFIRMED. `PENDING` and `CANCELLED` exist in the data model but are not produced by any customer flow in this version. `PENDING` is **not** used to represent an in-progress checkout (see 3.4.1).

Rules:
- Customers can only access their own orders.
- A request for another customer's order returns **404**, identical to a non-existent order.
- Each order has an internal integer primary key and a unique customer-facing order number in the format `SL-` followed by six digits (for example `SL-000123`).
- Order items must preserve the product name and price at purchase time.
- Order totals must be consistent with their item snapshots.

## 4. API

Use REST endpoints under `/api/v1`.

| Method | Endpoint | Auth |
|---|---|---|
| GET | /api/v1/health | No |
| POST | /api/v1/auth/register | No |
| POST | /api/v1/auth/login | No |
| POST | /api/v1/auth/logout | Yes |
| GET | /api/v1/auth/me | Yes |
| GET | /api/v1/products | No |
| GET | /api/v1/products/:id | No |
| GET | /api/v1/categories | No |
| GET | /api/v1/cart | Yes |
| POST | /api/v1/cart/items | Yes |
| PATCH | /api/v1/cart/items/:id | Yes |
| DELETE | /api/v1/cart/items/:id | Yes |
| POST | /api/v1/checkout | Yes |
| GET | /api/v1/orders | Yes |
| GET | /api/v1/orders/:id | Yes |

`GET /api/v1/health` returns `{"status":"ok"}` and nothing else.

`GET /api/v1/categories` returns only active categories that contain at least one active product. It supports the category filter in the UI.

Any route not listed returns 404 with the standard error structure.

Use standard HTTP status codes, including 200, 201, 204, 400, 401, 403, 404 and 409.

JSON error structure:

    {
      "error": {
        "code": "INSUFFICIENT_STOCK",
        "message": "Requested quantity is not available."
      }
    }

Error codes (minimum set):

| Code | Status |
|---|---|
| VALIDATION_ERROR | 400 |
| UNAUTHENTICATED | 401 |
| FORBIDDEN | 403 |
| NOT_FOUND | 404 |
| EMAIL_ALREADY_REGISTERED | 409 |
| CART_EMPTY | 409 |
| CHECKOUT_IN_PROGRESS | 409 |
| INSUFFICIENT_STOCK | 409 |
| PRODUCT_UNAVAILABLE | 409 |
| PAYMENT_DECLINED | 402 |
| INTERNAL_ERROR | 500 |

`CHECKOUT_IN_PROGRESS` is the only error code for a cart that is being checked out. Do not add a separate code for the same condition.

`PAYMENT_DECLINED` (402) is returned only for a supported test card that is declined. Unsupported card numbers return 400 `VALIDATION_ERROR`.

The API must validate incoming requests and return predictable error responses.

## 5. Data Model

Required entities:

- customers
- sessions
- categories
- products
- carts
- cart_items
- orders
- order_items

Use integer cents for monetary values. Do not use floating-point arithmetic for money.

Use foreign keys and appropriate uniqueness constraints, including:

- `customers.email_normalized` unique.
- `categories.name` unique; `categories.active` boolean.
- `products.category_id` → `categories.id`.
- `products.name` restricted to printable ASCII; `products.name_normalized` is a stored generated column (`lower(name)`) used for search.
- `carts.status` constrained to `OPEN`, `CHECKING_OUT`, `CHECKED_OUT`.
- At most one current cart per customer, enforced by the partial unique index `ux_carts_one_current_per_customer` (`UNIQUE (customer_id) WHERE status IN ('OPEN', 'CHECKING_OUT')`). `CHECKED_OUT` carts are retained.
- `carts.checked_out_at` is set if and only if the cart is `CHECKED_OUT`.
- `cart_items` has a single integer primary key (the cart-item ID used by the API) and `(cart_id, product_id)` unique.
- `cart_items.quantity` constrained to 1–99.
- `orders.order_number` unique and exactly `SL-` followed by six digits (enforced with `length(order_number) = 9` and `GLOB 'SL-[0-9][0-9][0-9][0-9][0-9][0-9]'`).
- `orders.cart_id` unique.
- `orders.status` constrained to `PENDING`, `CONFIRMED`, `CANCELLED`.
- `order_items.line_total_cents` equals `unit_price_cents * quantity`.

### 5.1 Storage and data protection rules

- All tables are SQLite `STRICT` tables.
- Connection settings: `foreign_keys=ON`, `busy_timeout=5000`, `journal_mode=DELETE`, `synchronous=FULL`, `trusted_schema=OFF`.
- `PRAGMA user_version` records the schema version. The server refuses to open a database with a different schema version, and refuses to open a database file that does not exist.
- The server never runs migrations or seeding.
- Timestamps are ISO-8601 UTC text supplied by the application (injectable clock) or by the seed. SQLite time functions are not used for stored values.
- Sessions store only the SHA-256 hash of the session token. The raw token exists only in the cookie.
- Orders store only the last four digits of the card number. Full card numbers are never stored or logged.
- Passwords are stored as `scrypt$N$r$p$<salt>$<hash>`.

## 6. Initial Test Data

Seed:
- 12 products.
- 3 categories.
- 2 customer accounts: **Customer A** and **Customer B**.
- **One existing CONFIRMED order owned by Customer B**, with its order items.
- Products with different prices and stock levels.
- At least one inactive product.
- At least one low-stock product.

Use deterministic IDs, fixed timestamps and fixed password salts so the seeded database is reproducible.

Seed catalogue (approved). Categories: 1 Electronics, 2 Home & Kitchen, 3 Books (all active).

| ID | Category | Product | Price | Stock (post-order) | Active |
|---|---|---|---|---|---|
| 1 | Electronics | Wireless Mouse | $24.99 | 50 | Yes |
| 2 | Electronics | Mechanical Keyboard | $89.99 | 20 | Yes |
| 3 | Electronics | USB-C Charger 65W | $34.50 | 3 (low stock) | Yes |
| 4 | Electronics | Noise-Cancelling Headphones | $199.00 | 10 | Yes |
| 5 | Home & Kitchen | Ceramic Coffee Mug | $12.50 | 100 | Yes |
| 6 | Home & Kitchen | French Press | $32.00 | 15 | Yes |
| 7 | Home & Kitchen | Chef's Knife | $59.99 | 8 | Yes |
| 8 | Home & Kitchen | Bamboo Cutting Board | $22.75 | 0 (out of stock) | Yes |
| 9 | Books | Testing in Practice | $39.99 | 25 | Yes |
| 10 | Books | Exploratory Testing Field Guide | $27.00 | 12 | Yes |
| 11 | Books | SQL for Testers | $31.49 | 30 | Yes |
| 12 | Books | Legacy Systems Handbook | $44.00 | 5 | No |

Customers: 1 = Customer A, 2 = Customer B (fictional names, `.test` email addresses).

Customer B's seeded order:

- Cart 1 belongs to Customer B and is `CHECKED_OUT`.
- Order 1, `SL-000001`, `CONFIRMED`: 2 × Ceramic Coffee Mug ($25.00) and 1 × SQL for Testers ($31.49), total $56.49.

**Stock values are post-order quantities.** The stock column is the stock remaining after `SL-000001`. In particular, Ceramic Coffee Mug (100) and SQL for Testers (30) already exclude the items in that order. Seeding the order never adjusts stock.

Initial state also includes: no sessions, no `OPEN` or `CHECKING_OUT` carts and no orders for Customer A.

The exact values are defined in `server/db/seed/seed-data.ts`.

Seed customer passwords:

- Two strong, fictional test passwords, generated once during implementation and stored as literal values in `server/db/seed/seed-passwords.ts`, a separate file imported by the seed data. They are never regenerated by later seed runs.
- `seed-passwords.ts` is kept separate from `seed-data.ts` so the seed data can be reviewed and edited without displaying the passwords. Its contents are never displayed in terminal output, responses, test reports or logs.
- Each customer has a distinct, fixed password salt, so the stored hashes are reproducible.
- Passwords are never printed in chat, terminal logs or test output.
- The seed data is in the ShopLite source project (`server/db/seed/`), which is not candidate-accessible, and is excluded from the candidate release allowlist.
- The evaluator's copy for candidate materials is kept outside the ShopLite project, in `~/Projects/ShopLite-evaluator/credentials/seed-customers.md`.

The evaluator controls the database reset process.

## 7. Architecture

Logical architecture:

Browser → React application → Express API → SQLite

Backend layers:

Routes → Controllers → Services → Repositories → Database

Only the repository layer may execute SQL queries.

Use parameterized SQL statements.

Synchronous SQLite transactions must be short and must never span an `await`:

- Transactions are opened only through the transaction helper, never by repositories.
- Transaction callbacks are synchronous by design. The helper's TypeScript signature rejects callbacks that return a Promise. This is the primary safeguard.
- A targeted, type-aware ESLint rule checks every callback passed to the transaction helper: it must be an inline, non-async function, and it must not contain `await`, nested async functions, Promise-returning calls, `new Promise`, or timer and microtask scheduling.
- Known limitation: the lint rule cannot detect asynchronous work hidden inside an external synchronous function called from the callback (for example, a synchronous helper defined elsewhere that schedules a timer). Synchronous repositories, the runtime check and code review cover this case.
- Services may perform asynchronous work (such as simulated payment) outside transactions. Asynchronous operations are not banned in the service layer in general.
- Repositories are synchronous; they contain no `async` functions and no `await`.
- The helper also detects a Promise-like return value at runtime as a defensive check. This check cannot cancel asynchronous work that has already started, so it is a last line of defense, not the primary control.
- Migrations, seeding and database tools run outside the application layers. They also use parameterized SQL.

The frontend must not determine authoritative prices, inventory or order totals.

The backend is responsible for business rules and data integrity.

## 8. Operational Requirements

### 8.1 Runtime

- Application runs locally.
- One server process per evaluation run.
- SQLite busy timeout: 5 seconds.
- Express serves the production-built frontend.
- Provide a simple health endpoint (`GET /api/v1/health`).
- Provide startup and shutdown instructions.
- Provide useful server logs.
- Do not expose stack traces or internal file paths to clients.
- Do not include source maps in the candidate release.
- Do not expose evaluator reset, database or administrative endpoints.

### 8.2 Bind address

The bind address must be set explicitly for each environment through an environment variable. There is no implicit default to a wildcard address.

| Environment | Bind address |
|---|---|
| Development | `127.0.0.1` |
| Evaluator runs | `127.0.0.1` |
| Candidate VM runs | The host's UTM host-only network address |

Rules:
- The server must refuse to start if the bind address is `0.0.0.0`, `::`, empty, or otherwise a wildcard.
- The application must not be exposed to the physical LAN or the internet.
- No shared folders between the host and the candidate VM.

### 8.3 Candidate release and documentation

- The candidate release is assembled from an **explicit allowlist** of build outputs. The repository is never copied wholesale and then pruned.
- The candidate release contains only: the production server runtime, the production frontend build, required production dependencies and the candidate API documentation.
- Migrations, seed data, database tools, snapshots and manifests are never part of the candidate release.
- Candidate API documentation is a separate document written for candidates. It must not reveal the existence, nature or count of seeded defects.
- Automated keyword scanning of candidate materials may be used as an additional check only; it is not a security control on its own. Release contents are verified against the allowlist and reviewed by the evaluator.

## 9. Explicit Exclusions

Do not implement:
- Real payment processing.
- Email delivery.
- External shipping integration.
- Refund processing.
- Admin UI.
- Production-scale infrastructure.
- Third-party authentication.
- Real customer data.

## 10. Acceptance Criteria

The clean baseline must demonstrate:

1. Customer registration and login work.
2. Duplicate email registration is rejected case-insensitively.
3. Logout invalidates the session.
4. Sessions expire after the idle timeout and the absolute limit (verified with an injected clock).
5. Product search and category filters work individually and together.
6. Unavailable products (inactive, or in an inactive category) are hidden from listings, search, filters and product detail, and cannot be added to the cart or purchased; historical orders containing them remain readable.
7. Cart quantities and totals are correct, and quantities outside 1–99 are rejected.
8. Cart persists across logout/login.
9. Checkout validates stock.
10. Successful payment creates exactly one order with a unique `SL-` order number.
11. Declined payment preserves the cart and inventory, and returns the cart to `OPEN`.
12. Unsupported card numbers are rejected with 400 VALIDATION_ERROR.
13. Inventory is decremented correctly after successful checkout.
14. Orders are accessible only by their owners: Customer B can access the seeded order; Customer A receives 404.
15. Concurrent checkout submissions cannot create duplicate orders, verified under controlled, synchronized concurrent requests.
16. No SQLite transaction is held open across an `await`.
17. The server refuses wildcard bind addresses.
18. Database reset restores the deterministic initial state, verified logically.
19. Cart and checkout requests while the cart is `CHECKING_OUT` return 409 CHECKOUT_IN_PROGRESS and never create a second cart.
20. After a successful checkout, the `CHECKED_OUT` cart is retained and the next cart access returns a new empty `OPEN` cart.
21. The categories endpoint returns only active categories containing active products.
