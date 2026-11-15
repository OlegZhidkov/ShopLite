# ShopLite – Build Specification

**Version:** 1.11  
**Status:** Approved functional scope; fully implemented and verified (final verification approved 2026-11-11)

## Change log

| Version | Change |
|---|---|
| 1.0 | Initial approved functional scope. |
| 1.1 | Resolved specification gaps: categories table, session timeouts, configurable Secure cookie, authenticated carts, cart quantity limits, cart-item addressing, card validation, cart checkout lifecycle, order numbers, ownership response, health endpoint, validation limits, search normalization, process model, bind address per environment and allowlist-based release packaging. Final clarifications: categories endpoint returns active categories with active products; `CHECKOUT_IN_PROGRESS` is the single error for carts being checked out; at most one `OPEN` cart per customer via a partial unique index; `CHECKED_OUT` carts are retained. Phase 2 design decisions: partial unique index covers `OPEN` and `CHECKING_OUT`; exact order number format; STRICT tables; `journal_mode=DELETE`; session token hashes; card last four digits only; synchronous-only transactions; seed catalogue and credentials handling; migrations and database tools excluded from the candidate release. |
| 1.2 | Product availability rule (§3.2.1): a product is available only when both the product and its category are active. Applies to listings, product detail, search, category filters, adding to the cart and checkout. Unavailable products remain in the database, and historical order items remain readable. |
| 1.3 | Phase 3 pre-implementation clarifications: API request conventions and response contracts (§4.1–§4.3), session cookie name and attributes, registration starts a session, approved country list, checkout failure handling and recovery (§3.4.3), single database connection per server process, test database initialization (§7.1). |
| 1.4 | Checkout price and name snapshot (§3.4.1): captured once at reservation; the snapshot is both the amount charged and the source of the order items. Finalize re-checks availability and stock only. |
| 1.5 | Phase 4 frontend contract. New §3.6: pages and routes, handling for each kind of 401, `next` parameter validation, cart count as the sum of quantities, stock messages from the API `stock` field only, USD display formatting, checkout result handling, and test selectors by accessible role and label. New §8.4: optional `SHOPLITE_STATIC_DIR`, request handling order, HTML-only frontend fallback, caching rules, security headers, no source maps. §4: the JSON 404 rule now applies to paths under `/api`. |
| 1.6 | New §4.4: the exact customer-facing error messages for registration and login (validation, duplicate email, invalid credentials). §4.1 and §4.3 refer to it. The validation rules themselves are unchanged. |
| 1.7 | §4.4 renamed "Customer-facing error messages" and extended with the exact messages for the product query (`search`, `categoryId`) and for cart items (`productId`, `quantity`). The validation rules themselves are unchanged. |
| 1.8 | §4.4 extended with the exact checkout validation messages (`fullName`, `address`, `city`, `postalCode`, `country`, `cardNumber`) and their check order. The validation rules, the 402 and 409 messages and all status codes are unchanged. |
| 1.9 | §2: UI testing moves to a separate test automation project; Playwright is no longer part of this repository. Application behavior is unchanged. |
| 1.10 | Obsolete experiment and candidate references removed (§1, §6, §8; former §8.3 removed, so former §8.4 "Frontend serving" is now §8.3). Documentation aligned with verified implementation behavior: `POST /cart/items` and `PATCH /cart/items/:id` check order (§3.3, §4.1), payment delay setting (§3.4.2), request body size limit (§4.1, §4.4), search pattern matching (§3.2), auth initialization failure and post-login navigation (§3.6.2), unconfirmed checkout outcome (§3.6.4), bind address rules (§8.2), seed password use in tests (§7.1), status codes (§4: 403/`FORBIDDEN` removed, 402 and 500 listed), production build requirements (§8.1), acceptance criteria wording (§10). Application behavior is unchanged. |
| 1.11 | §4: added `docs/openapi.yaml`, an OpenAPI 3.0 description of the API derived from §4. Application behavior is unchanged. |

## 1. Purpose

ShopLite is a small e-commerce application for evaluating AI-powered QA skills and workflows. It is a single, completed application that implements the behavior specified in this document.

The application provides a realistic but controlled shopping experience with a browser UI and documented HTTP API.

The application is for local QA evaluation only. It is not a production e-commerce system.

This document is the developer/evaluator reference for the application.

## 2. Technology Stack

- Frontend: React + TypeScript
- Backend: Node.js + Express + TypeScript
- Database: SQLite using Node's built-in `node:sqlite`
- Package management: npm workspaces
- UI development/build: Vite
- Unit/API testing: Vitest + Supertest
- UI testing: in a separate test automation project (not part of this repository)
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
- The browser receives an opaque session cookie named `shoplite_session`.
- Cookie must be HTTP-only and SameSite=Lax, with `Path=/`. It has no `Max-Age` or `Expires`; expiry is enforced by the server.
- The cookie `Secure` attribute is configurable (`SHOPLITE_COOKIE_SECURE`): disabled for local HTTP, enabled for HTTPS.
- Successful registration and successful login each create a new session and set the cookie. If the request already carries a valid session, that session is deleted first.
- Each authenticated request refreshes the idle timeout: the new idle expiry is the earlier of (now + 30 minutes) and the absolute expiry. A session is expired when the current time is at or after either expiry; an expired session is deleted and the request is treated as unauthenticated.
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
- Search is a case-insensitive substring match, implemented as a match of the lowercased search text against a normalized lowercase product name. The characters `%`, `_` and `\` in the search text are matched literally, not as wildcards.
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
- `POST /api/v1/cart/items` with a valid body checks, in order: cart state (**409 CHECKOUT_IN_PROGRESS**), then the product (**404 NOT_FOUND** if missing or unavailable), then the resulting-quantity limit (**400 VALIDATION_ERROR**). This is an exception to the general check order (§4.1).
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
| Country | One value from the approved country list below (ISO 3166-1 alpha-2 code) |
| Card number | One of the predefined test cards |

Approved country list:

| Code | Country |
|---|---|
| AU | Australia |
| CA | Canada |
| DE | Germany |
| ES | Spain |
| FR | France |
| GB | United Kingdom |
| IE | Ireland |
| IT | Italy |
| NL | Netherlands |
| US | United States |

The API accepts only these codes, in upper case. The frontend uses the same list.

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
2. **Reserve (short atomic transaction):** in a single synchronous SQLite transaction, transition the customer's cart from `OPEN` to `CHECKING_OUT` with a conditional update. If the customer's current cart is `CHECKING_OUT`, or the conditional update changes no row, return **409 CHECKOUT_IN_PROGRESS**. In the same transaction, verify the cart is not empty (**409 CART_EMPTY**), all products are available per §3.2.1 (**409 PRODUCT_UNAVAILABLE**) and stock is sufficient (**409 INSUFFICIENT_STOCK**); if any check fails, the transaction leaves the cart `OPEN`. If all checks pass, the same transaction captures the **reservation snapshot**: for each cart item, the product ID, product name, unit price and quantity, and the total computed from them.
3. **Simulated payment (asynchronous):** call the simulated payment provider with the reservation snapshot's total as the amount. **No SQLite transaction may be open across this or any other `await`.**
4. **Finalize (short atomic transaction):**
   - On **success:** re-verify availability (§3.2.1) and stock, create the order and order items from the reservation snapshot, decrement stock, and set the cart to `CHECKED_OUT`. If re-verification fails, set the cart back to `OPEN` and return 409.
   - Finalize never re-reads product names or prices. If a product's name or price changes between reservation and finalize, the order still records the snapshot values, and the order total equals the amount charged.
   - On **decline:** set the cart back to `OPEN` and return **402 PAYMENT_DECLINED**. Do not create an order, decrement inventory or change cart items.
5. **Recovery:** on server startup, any cart left in `CHECKING_OUT` is returned to `OPEN` (see §3.4.3).

Defense in depth: `orders.cart_id` is unique, so at most one order can exist per cart.

#### 3.4.2 Simulated payment provider

- The payment provider is an injectable component behind an interface.
- Its processing delay is configurable by the evaluator through server configuration at startup: `SHOPLITE_PAYMENT_DELAY_MS`, a whole number of milliseconds from 0 to 30000, default 0. It is not adjustable through any HTTP endpoint.
- Automated tests may inject a controllable provider (for example, one that waits for a test-controlled signal) to run concurrent checkout scenarios deterministically.

#### 3.4.3 Checkout failure handling and recovery

A reserved cart is always returned to `OPEN` unless an order was created for it. Releasing a cart is a conditional update (`CHECKING_OUT` → `OPEN`) in its own short transaction. It never changes cart items, stock or orders.

| Situation after the cart is reserved | Cart | Order / stock | Response |
|---|---|---|---|
| Payment declined | Released to `OPEN` | Unchanged | 402 PAYMENT_DECLINED |
| Payment succeeded; finalize re-check finds an unavailable product | Released to `OPEN` | Unchanged | 409 PRODUCT_UNAVAILABLE |
| Payment succeeded; finalize re-check finds insufficient stock | Released to `OPEN` | Unchanged | 409 INSUFFICIENT_STOCK |
| Payment provider throws or rejects | Released to `OPEN` | Unchanged | 500 INTERNAL_ERROR |
| Finalize transaction fails unexpectedly (rolled back) | Released to `OPEN` | Unchanged | 500 INTERNAL_ERROR |
| Releasing the cart itself fails | Stays `CHECKING_OUT` until the next startup recovery | Unchanged | 500 INTERNAL_ERROR |
| Process stops between reserve and finalize | `CHECKING_OUT` until the next startup recovery | Unchanged | None (request lost) |

Rules:
- Finalize is a single transaction: the order, order items, stock decrements and the `CHECKED_OUT` transition either all happen or none do. A cart is never `CHECKED_OUT` without an order, and an order never exists for a cart that is not `CHECKED_OUT`.
- A checkout continues to completion even if the client disconnects. The outcome is visible afterwards through the cart and order endpoints.
- Payment is simulated, so a successful payment that is not followed by an order involves no real charge, and no refund is needed. The customer can simply retry.
- **Startup recovery** runs once, after the database is opened and before the server starts listening. Because there is exactly one server process per evaluation run (§8.1), no checkout can be in progress at that moment, so every `CHECKING_OUT` cart belongs to an interrupted checkout and is returned to `OPEN`. No payment is retried. Startup also deletes expired sessions. Only the number of recovered carts and deleted sessions is logged.
- On shutdown, the server stops accepting connections and waits up to 10 seconds for in-flight requests. Anything still interrupted is handled by startup recovery.

Implementation acceptance criteria (each verified by an automated test):
- A failed finalize transaction leaves no order, no order items and no stock change.
- A cart whose release failed is `CHECKING_OUT` until startup recovery, which returns it to `OPEN`.
- A successful checkout is never reopened: releases are conditional on `CHECKING_OUT`, and no error path changes a `CHECKED_OUT` cart or its order.
- Concurrent checkout requests for the same cart create at most one order; the others receive **409 CHECKOUT_IN_PROGRESS**.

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

### 3.6 Browser application

The browser application is a React single-page application. It uses the API (§4) as its only source of truth: every price, total, stock level, availability flag and order detail it shows comes from an API response. The client never computes totals, stock or prices.

#### 3.6.1 Pages and routes

| Route | Page | Access |
|---|---|---|
| `/` | Product catalogue: product list, search box and category filter. Search and filter are kept in the URL query (`?search=…&categoryId=…`), so results can be bookmarked and the back button works. | Public |
| `/products/:id` | Product details, with a quantity (1–99) and an "Add to cart" action. | Public |
| `/register` | Registration form. | Public |
| `/login` | Login form. | Public |
| `/cart` | Shopping cart: change quantities, remove items, totals. | Protected |
| `/checkout` | Checkout: shipping details, country, card number. | Protected |
| `/orders/:id/confirmation` | Order confirmation. Loads the order from `GET /orders/:id`, so it also works after a page reload. | Protected |
| `/orders` | Order history. | Protected |
| `/orders/:id` | Order details. | Protected |
| any other path | "Page not found". | Public |

A header on every page shows the store name and links to the catalogue, the cart (with the cart count) and the order history. It also shows either the login and register links, or the customer's name and a logout action.

There is no admin UI (§9).

#### 3.6.2 Authentication state and HTTP 401

The session exists only in the HTTP-only cookie (§3.1). The client never stores session tokens or business data in `localStorage`, `sessionStorage` or other browser storage.

On application start, the client calls `GET /auth/me` once. Each kind of 401 is handled differently:

| Situation | Behaviour |
|---|---|
| `GET /auth/me` at start returns 401 | The visitor is anonymous. No redirect: public pages render normally. |
| A protected route is opened while anonymous | Redirect to `/login?next=<intended path and query>` before any protected content renders. While the initial `GET /auth/me` is pending, protected routes show a loading state, not their content. |
| `POST /auth/login` returns 401 | Show the API's error message ("Invalid email or password.") on the login form. Stay on the login page. No redirect and no change to the `next` parameter. |
| Any other API request returns 401 (for example, the session expired) | Clear the authenticated state, then redirect to `/login?next=<current path and query>`. |
| `POST /auth/logout` returns 401 | The session had already ended. Treat it as a successful logout. |

If the initial `GET /auth/me` fails for any reason other than 401 (for example, a network error or a 5xx response), the page content is replaced by a "ShopLite is unavailable" message with a Retry button, which repeats the `GET /auth/me` check.

After a successful login or registration, the client takes the customer from the response and navigates to the validated `next` path, or to `/` if there is none. The cart count is loaded at the same time; navigation does not wait for it. A logged-in customer who opens `/login` or `/register` is sent to the validated `next` path, or to `/`. After logout, the client clears the authenticated state and navigates to `/`.

#### 3.6.3 The `next` parameter

The `next` value is used only if it is a safe, same-origin application path. All of these must hold:

- It starts with a single `/`. It does not start with `//` or `/\`, and it contains no backslash and no control characters.
- It is not an absolute URL and has no scheme (for example `https:` or `javascript:`).
- When it is resolved against the current origin, the result has the same origin.
- Its path is not `/login` or `/register`. This prevents redirect loops.

If any check fails, the client ignores the value and uses `/`. When the client redirects to login, `next` carries the intended path and query string, URL-encoded, so filters and search terms are kept.

#### 3.6.4 Page behaviour

- **Money:** amounts are integer cents in all API data. The client formats them only for display, as US dollars (for example, `2499` displays as `$24.99`).
- **Cart count:** the header shows `Cart.itemCount`, which is the sum of item quantities, not the number of distinct lines. For example, two lines with quantities 2 and 3 show 5. It is refreshed after every cart change, after login, registration and logout, and after checkout. An anonymous visitor sees no count. If the cart cannot be loaded (for example, 409 CHECKOUT_IN_PROGRESS), the header keeps the last known count.
- **Stock messages:**
  - These messages use only the `stock` field from the API (Product and CartItem, §4.2). The client never derives stock.
  - **Product details** shows the current stock or "Out of stock". Adding to the cart is still allowed, because cart quantities may exceed stock and stock is validated at checkout (§3.3).
  - **The cart** shows "Only N in stock" on any item whose quantity is greater than its `stock`, and "Out of stock" when `stock` is 0.
- **Unavailable cart items:** an item with `"available": false` is marked unavailable and can still be removed. While the cart contains one, the cart page explains why checkout is blocked, and the checkout action is disabled. The server still enforces this rule (409 PRODUCT_UNAVAILABLE).
- **Checkout form:**
  - The country field is a list of the approved countries (§3.4), shown by name and sent as the code.
  - The client does not repeat the server's validation rules beyond marking required fields. Server 400 messages are shown on the form.
  - The submit control is disabled while the request is in flight. This prevents accidental double submission; preventing duplicate orders remains the server's job (§3.4.1).
- **Checkout results:**
  - **201:** the client navigates to `/orders/:id/confirmation`.
  - **402 PAYMENT_DECLINED:** a "payment declined" message is shown. The shipping details stay filled in, the card number is cleared, and the customer can try again.
  - **409 CART_EMPTY, PRODUCT_UNAVAILABLE or INSUFFICIENT_STOCK:** the API message is shown with a link back to the cart.
  - **409 CHECKOUT_IN_PROGRESS:** a "checkout already in progress" message is shown.
  - **500:** a generic error is shown.
  - **Network failure, or a success response that cannot be read:** the client shows that it could not confirm whether the order was placed, with a link to the order history (`/orders`).
- **Errors in general:** the client shows the `message` from the standard error structure (§4). For a 500 response, it shows a generic message. Network failures generally display a generic error message. Checkout network failures are an exception: the application explains that it could not confirm whether the order was placed (see Checkout results). It never shows stack traces or internal details.
- **Accessibility:** semantic HTML, a visible label for every form control, and error messages announced to screen readers (`role="alert"`). The client's own tests select elements by role, label and accessible name. `data-testid` attributes are not used unless an element cannot be reliably selected through its accessible interface.

## 4. API

Use REST endpoints under `/api/v1`.

An OpenAPI 3.0 description of these endpoints is in `docs/openapi.yaml`. If it disagrees with this section, this section governs.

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

Any path under `/api` that is not listed returns 404 with the standard error structure, for every method and every `Accept` header. Paths outside `/api` belong to the frontend (§8.3).

Use standard HTTP status codes, including 200, 201, 204, 400, 401, 402, 404, 409 and 500.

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

### 4.1 Request conventions

- Request and response bodies are JSON (`Content-Type: application/json`). Endpoints without a request body ignore any body sent.
- On endpoints that take a request body, the body is limited to 16 KB (16,384 bytes). A larger body returns **400 VALIDATION_ERROR** with the message `Request body is too large.` (§4.4).
- Request bodies are validated with Zod. Unknown fields are rejected with **400 VALIDATION_ERROR**. The error message names the first invalid field, in the form `field: message`; it never contains internal details. The exact messages for registration, login, the product query and cart items are fixed in §4.4.
- String fields are trimmed before length checks, except `password`, which is used exactly as sent.
- Email addresses are trimmed and stored as entered; uniqueness and login use the lowercase form.
- Monetary amounts are integer cents (`priceCents`, `unitPriceCents`, `lineTotalCents`, `totalCents`). Timestamps are ISO-8601 UTC strings.
- A path ID (`:id`) that is not a positive integer returns **404 NOT_FOUND**, the same as a non-existent ID.
- Check order, applied on every endpoint, except as noted below:
  1. **Authentication.** A protected endpoint without a valid session returns **401 UNAUTHENTICATED** before its body, query or path is validated.
  2. **Request validation.** Invalid body, query or path values return **400 VALIDATION_ERROR** (a malformed path ID returns 404, as above). Public endpoints start at this step.
  3. **Resources and business rules.** Existence (**404**), availability, stock, cart state and other conflicts (**409**, **402**) are checked only after the request is valid.
- Exceptions and clarifications to this check order:
  - `POST /cart/items`: the resulting-quantity limit is a business rule checked after the cart state and the product. With a valid body, the order is **409 CHECKOUT_IN_PROGRESS**, then **404 NOT_FOUND** (missing or unavailable product), then **400 VALIDATION_ERROR** (`quantity: The resulting quantity would exceed 99.`).
  - `PATCH /cart/items/:id`: the request body is validated before the path ID. An invalid body returns **400** even when the path ID is malformed.

### 4.2 Response objects

**Customer**

    { "id": 1, "email": "alice@shoplite.test", "firstName": "Alice", "lastName": "Anders" }

**Category**

    { "id": 1, "name": "Electronics" }

**Product** (only available products are ever returned)

    { "id": 1, "categoryId": 1, "categoryName": "Electronics", "name": "Wireless Mouse",
      "description": "...", "priceCents": 2499, "stock": 50 }

**Cart**

    { "id": 2, "items": [CartItem, ...], "itemCount": 3, "totalCents": 7497 }

- `itemCount` is the sum of item quantities. `totalCents` is the sum of `lineTotalCents` over **all** items at current prices, including unavailable items: it represents the current cart contents, not a purchasable amount.
- While any item has `"available": false`, `POST /checkout` returns **409 PRODUCT_UNAVAILABLE** and the cart stays `OPEN`. The customer must remove unavailable items (`DELETE /cart/items/:id`) before checking out.
- Items are ordered by cart-item ID. An empty cart has `"items": []`, `itemCount` 0 and `totalCents` 0.

**CartItem**

    { "id": 1, "productId": 1, "productName": "Wireless Mouse", "unitPriceCents": 2499,
      "quantity": 3, "lineTotalCents": 7497, "available": true, "stock": 50 }

- `available` follows §3.2.1. An unavailable item stays in the cart until the customer removes it; checkout rejects the cart while it contains one.

**OrderSummary**

    { "id": 1, "orderNumber": "SL-000001", "status": "CONFIRMED", "totalCents": 5649,
      "itemCount": 3, "createdAt": "2026-01-02T10:00:00.000Z" }

**Order**

    { "id": 1, "orderNumber": "SL-000001", "status": "CONFIRMED", "totalCents": 5649,
      "createdAt": "2026-01-02T10:00:00.000Z",
      "shipping": { "fullName": "...", "address": "...", "city": "...", "postalCode": "...", "country": "GB" },
      "cardLast4": "1111",
      "items": [ { "id": 1, "productId": 5, "productName": "Ceramic Coffee Mug",
                   "unitPriceCents": 1250, "quantity": 2, "lineTotalCents": 2500 } ] }

Internal fields (password hashes, session data, product and category active flags, customer and cart IDs on orders) are never returned.

### 4.3 Endpoint contracts

| Endpoint | Request | Success | Errors |
|---|---|---|---|
| `GET /health` | – | 200 `{"status":"ok"}` | – |
| `POST /auth/register` | `{ firstName, lastName, email, password }` | 201 `{ "customer": Customer }`, sets the session cookie | 400, 409 EMAIL_ALREADY_REGISTERED (messages: §4.4) |
| `POST /auth/login` | `{ email, password }` | 200 `{ "customer": Customer }`, sets the session cookie | 400, 401 UNAUTHENTICATED (same response for unknown email and wrong password; messages: §4.4) |
| `POST /auth/logout` | – | 204, deletes the session and clears the cookie | 401 |
| `GET /auth/me` | – | 200 `{ "customer": Customer }` | 401 |
| `GET /products` | Query: `search` (optional, 1–100 characters after trimming; empty means no search), `categoryId` (optional, positive integer). Other query parameters are ignored; a repeated parameter is a 400. | 200 `{ "products": [Product] }`, ordered by product ID. An unknown or inactive `categoryId` gives an empty list. | 400 (messages: §4.4) |
| `GET /products/:id` | – | 200 `{ "product": Product }` | 404 NOT_FOUND (non-existent or unavailable) |
| `GET /categories` | – | 200 `{ "categories": [Category] }`, ordered by ID | – |
| `GET /cart` | – | 200 `{ "cart": Cart }` (creates an empty `OPEN` cart if none is current) | 401, 409 CHECKOUT_IN_PROGRESS |
| `POST /cart/items` | `{ productId, quantity }` | 200 `{ "cart": Cart }` | 400 (also when the resulting quantity would exceed 99; messages: §4.4), 401, 404 NOT_FOUND, 409 CHECKOUT_IN_PROGRESS |
| `PATCH /cart/items/:id` | `{ quantity }` | 200 `{ "cart": Cart }` | 400 (messages: §4.4), 401, 404 NOT_FOUND, 409 CHECKOUT_IN_PROGRESS |
| `DELETE /cart/items/:id` | – | 200 `{ "cart": Cart }` | 401, 404 NOT_FOUND, 409 CHECKOUT_IN_PROGRESS |
| `POST /checkout` | `{ fullName, address, city, postalCode, country, cardNumber }` | 201 `{ "order": Order }` | 400 (messages: §4.4), 401, 402 PAYMENT_DECLINED, 409 CHECKOUT_IN_PROGRESS / CART_EMPTY / PRODUCT_UNAVAILABLE / INSUFFICIENT_STOCK, 500 (§3.4.3) |
| `GET /orders` | – | 200 `{ "orders": [OrderSummary] }`, newest first | 401 |
| `GET /orders/:id` | – | 200 `{ "order": Order }` | 401, 404 NOT_FOUND (non-existent or another customer's) |

All paths are under `/api/v1`. `cardNumber` must exactly match a predefined test card (digits only, no spaces). Checkout for a customer with no current cart returns **409 CART_EMPTY** and does not create a cart.

### 4.4 Customer-facing error messages

These messages are part of the contract. They are written for customers, and the browser application shows them as received (§3.6.4). For a validation error, the client attaches the text after `field: ` to that field; it does not repeat the rules.

**`POST /auth/register`: 400 VALIDATION_ERROR** (first invalid field only)

| Condition (§3.1) | `message` |
|---|---|
| `firstName` missing, not a string, or empty after trimming | `firstName: First name is required.` |
| `firstName` over 50 characters after trimming | `firstName: First name must be at most 50 characters.` |
| `lastName` missing, not a string, or empty after trimming | `lastName: Last name is required.` |
| `lastName` over 50 characters after trimming | `lastName: Last name must be at most 50 characters.` |
| `email` missing, not a string, empty or not a valid address | `email: Enter a valid email address.` |
| `email` over 254 characters after trimming | `email: Email must be at most 254 characters.` |
| `password` missing, not a string, or shorter than 8 characters | `password: Password must be at least 8 characters.` |

**`POST /auth/login`: 400 VALIDATION_ERROR**

| Condition | `message` |
|---|---|
| `email` missing, not a string, empty or not a valid address | `email: Enter a valid email address.` |
| `email` over 254 characters after trimming | `email: Email must be at most 254 characters.` |
| `password` missing, not a string, or empty | `password: Password is required.` |

**`GET /products`: 400 VALIDATION_ERROR** (query parameters)

| Condition | `message` |
|---|---|
| `search` over 100 characters after trimming | `search: Search must be at most 100 characters.` |
| `search` given more than once | `search: Search must be given only once.` |
| `categoryId` empty, or not a positive whole number within the safe-integer range | `categoryId: Category must be a positive whole number.` |
| `categoryId` given more than once | `categoryId: Category must be given only once.` |

`search` is checked before `categoryId`. An unknown or inactive `categoryId` is not an error: it gives an empty list (§4.3).

**`POST /cart/items` and `PATCH /cart/items/:id`: 400 VALIDATION_ERROR** (request body)

| Condition | `message` |
|---|---|
| `productId` (POST only) missing, not a number, not a whole number, 0 or less, or above 2^53 − 1 | `productId: Product ID must be a positive whole number.` |
| `quantity` missing, not a number, not a whole number, or outside 1–99 | `quantity: Quantity must be a whole number from 1 to 99.` |
| POST: the cart's quantity for that product plus `quantity` would exceed 99 | `quantity: The resulting quantity would exceed 99.` |

`productId` is checked before `quantity`. A valid `productId` for a missing or unavailable product is not a validation error; it is **404 NOT_FOUND** (§3.3).

**`POST /checkout`: 400 VALIDATION_ERROR** (request body, rules: §3.4)

| Condition | `message` |
|---|---|
| `fullName` missing, not a string, or empty after trimming | `fullName: Full name is required.` |
| `fullName` over 100 characters after trimming | `fullName: Full name must be at most 100 characters.` |
| `address` missing, not a string, or empty after trimming | `address: Address is required.` |
| `address` over 200 characters after trimming | `address: Address must be at most 200 characters.` |
| `city` missing, not a string, or empty after trimming | `city: City is required.` |
| `city` over 100 characters after trimming | `city: City must be at most 100 characters.` |
| `postalCode` missing, not a string, or empty after trimming | `postalCode: Postal code is required.` |
| `postalCode` 1 character, or over 16 characters, after trimming | `postalCode: Postal code must be 2 to 16 characters.` |
| `postalCode` contains anything other than letters, digits, spaces and hyphens | `postalCode: Postal code may contain only letters, digits, spaces and hyphens.` |
| `country` missing, or not one of the approved codes in upper case | `country: Select a country from the list.` |
| `cardNumber` missing, or not exactly one of the predefined test cards | `cardNumber: This card number is not supported.` |

Fields are checked in the order `fullName`, `address`, `city`, `postalCode`, `country`, `cardNumber`. Only the first failing field is reported, with the first failing condition for that field in the order listed. An unsupported card number (400) is distinct from a supported card that is declined (402 PAYMENT_DECLINED). The card message never contains the submitted number.

**Other authentication errors**

| Response | `message` |
|---|---|
| Register, 409 EMAIL_ALREADY_REGISTERED | `An account with this email address already exists.` |
| Login, 401 UNAUTHENTICATED (unknown email or wrong password) | `Invalid email or password.` |

Rules:
- Registration fields are checked in the order `firstName`, `lastName`, `email`, `password`. Only the first failing field is reported.
- Messages never contain the submitted values, passwords and card numbers included.
- Bodies that aren't valid requests at all (malformed JSON, a body that isn't an object, unknown fields) also return 400 VALIDATION_ERROR. Their messages are not fixed by this section.
- On endpoints that take a request body, a body over 16 KB returns 400 VALIDATION_ERROR with the message `Request body is too large.` (§4.1).
- Validation messages for other endpoints are not fixed by the contract unless the specification states them.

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
- The seed data is in the ShopLite source project (`server/db/seed/`).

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

The server process opens exactly one SQLite connection at startup (`SHOPLITE_DB_PATH`) and uses it for all requests. The database file must already exist with the expected schema version (§5.1).

The frontend must not determine authoritative prices, inventory or order totals.

The backend is responsible for business rules and data integrity.

### 7.1 Test database initialization

Automated server tests never use the evaluator's databases, snapshots or `SHOPLITE_DB_PATH`.

- Each test gets its own fresh in-memory SQLite database (`:memory:`). It is created by the test helper (`server/test/helpers/test-db.ts`): the same connection settings as the server, then the migrations, then the deterministic seed. Tests are therefore independent of each other and of execution order.
- Only test helpers and database tools may run migrations or seeding. Application code (`server/src/`) never does (§5.1).
- The application is built for tests with the same factory the server uses. The test passes the open database, a controllable clock, the configuration and the payment provider directly. No environment variables are read and no port is bound; API tests send requests in-process with Supertest.
- As in production, one connection serves the whole app, so concurrent-checkout tests run concurrent requests against that single connection.
- Tests that need a database file (startup and snapshot tests) create it in a temporary directory and delete it afterwards.
- Tests never log in with or display the seed customers' passwords. The seed tests read them, through the seed data, only to verify the seeded password values and the stored hashes; their assertions compare booleans only. Tests that need a logged-in customer either register a new customer, or, for a seeded customer such as Customer A or B, create a session directly through the session repository.
- In-memory databases cannot use `journal_mode=DELETE`; the connection settings are verified against file databases in the database tests.

## 8. Operational Requirements

### 8.1 Runtime

- Application runs locally.
- One server process per evaluation run.
- SQLite busy timeout: 5 seconds.
- Express serves the production-built frontend (§8.3).
- Provide a simple health endpoint (`GET /api/v1/health`).
- Provide startup and shutdown instructions.
- Provide useful server logs.
- Do not expose stack traces or internal file paths to clients.
- Do not include source maps in the production frontend build (§8.3) or the production server build.
- Do not include seed data, database migrations or database tools in the production server build.
- Do not expose database reset, database or administrative endpoints.

### 8.2 Bind address

The bind address must be set explicitly for each environment through an environment variable. There is no implicit default to a wildcard address.

| Environment | Bind address |
|---|---|
| Development | `127.0.0.1` |
| Evaluator runs | `127.0.0.1` |

Rules:
- The bind address (`SHOPLITE_HOST`) must be an explicit IP address. Hostnames are refused.
- The server must refuse to start if the bind address is empty, `::`, any address in `0.0.0.0/8` (including `0.0.0.0`), or otherwise a wildcard.
- The application must not be exposed to the physical LAN or the internet.

### 8.3 Frontend serving

**Configuration:** `SHOPLITE_STATIC_DIR` is optional.

- **When it is set:** it names the directory containing the production frontend build. It is resolved to an absolute path at startup. The server refuses to start, with a clear message and exit code 1, if the value is empty, is not a directory, or the directory has no `index.html`.
- **When it is not set:** the server runs in API-only mode. All non-API paths return 404 with the standard error structure. During development, the Vite dev server serves the frontend and forwards `/api` requests to the API server.

**Request handling order** (production):

1. **Security headers** are set on every response, including API responses, errors and static files:
   - `Content-Security-Policy: default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'`
   - `X-Content-Type-Options: nosniff`
   - `X-Frame-Options: DENY`
   - `Referrer-Policy: same-origin`
2. **API routes** (`/api/v1/...`). API responses carry `Cache-Control: no-store`.
3. **Unknown `/api` paths** return a JSON 404 (§4). They never reach the static files or the fallback.
4. **Static files** from `SHOPLITE_STATIC_DIR`. No directory listings and no dotfiles.
5. **Frontend fallback:** the server returns `index.html` with status 200 only when all of these are true:
   - the method is GET or HEAD;
   - the path is outside `/api` and outside `/assets/`;
   - no static file matched;
   - the `Accept` header includes `text/html`.

   Unknown frontend routes are therefore handled by the client's "Page not found" page. Anything else that is not found returns 404, never `index.html`. This includes a missing JavaScript or CSS file, a request without `Accept: text/html`, and any non-GET method.

**Caching:**

| Response | `Cache-Control` |
|---|---|
| Content-hashed build assets (`/assets/*`, file names containing a content hash) | `public, max-age=31536000, immutable` |
| `index.html`, whether served directly or as the fallback | `no-store` |
| Any other static file | `no-cache` |

**Implementation assumption (hashed assets):** a file counts as content-hashed only when its path matches Vite's default output naming, `assets/<name>-<8-character hash>.<ext>`, where the hash uses the characters `A–Z`, `a–z`, `0–9`, `_` and `-`.
- The production-build test fails if any built file doesn't match this pattern.
- If the Vite configuration or version changes the asset naming, the caching rule (`server/src/http/static-site.ts`) and its tests (`server/test/static/`) must change in the same commit.
- An unhashed file placed under `/assets/` by hand whose name happens to match the pattern (for example `user-settings.css`) would be cached as immutable. Every file in `/assets/` is generated by Vite, so the build never contains such a file.

**Build:** the production frontend build contains no source maps: no `.map` files and no `sourceMappingURL` comments.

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

The application must demonstrate:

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
22. The browser application provides every page in §3.6.1. Prices, totals, stock and availability are shown only from API data.
23. Protected pages redirect anonymous visitors to login and, after login, return them to the intended path and query. Unsafe or looping `next` values fall back to `/`. A failed login stays on the login form with the error message.
24. The header cart count equals the sum of item quantities.
25. In production, Express serves the frontend following §8.3: request handling order, an HTML-only fallback, `no-store` on `index.html`, immutable caching for hashed assets only, and security headers on every response. Unknown `/api` paths return a JSON 404, and a missing asset returns 404, never `index.html`.
26. The production frontend build contains no source maps.
