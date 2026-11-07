-- ShopLite schema version 1 (Build Specification v1.1, sections 5 and 5.1).
-- Applied by server/tools/db/migrate.ts inside a single transaction.
-- Never edit this file after the baseline is tagged; add a new migration instead.

CREATE TABLE schema_migrations (
  id        INTEGER PRIMARY KEY,
  name      TEXT    NOT NULL UNIQUE,
  checksum  TEXT    NOT NULL
) STRICT;

CREATE TABLE categories (
  id          INTEGER PRIMARY KEY,
  name        TEXT    NOT NULL UNIQUE CHECK (length(name) BETWEEN 1 AND 50),
  active      INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at  TEXT    NOT NULL
) STRICT;

CREATE TABLE products (
  id               INTEGER PRIMARY KEY,
  category_id      INTEGER NOT NULL REFERENCES categories (id) ON DELETE RESTRICT,
  name             TEXT    NOT NULL CHECK (length(name) BETWEEN 1 AND 100 AND name NOT GLOB '*[^ -~]*'),
  name_normalized  TEXT    GENERATED ALWAYS AS (lower(name)) STORED,
  description      TEXT    NOT NULL CHECK (length(description) BETWEEN 1 AND 1000),
  price_cents      INTEGER NOT NULL CHECK (price_cents > 0),
  stock            INTEGER NOT NULL CHECK (stock >= 0),
  active           INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at       TEXT    NOT NULL,
  updated_at       TEXT    NOT NULL
) STRICT;
CREATE UNIQUE INDEX ux_products_name_normalized ON products (name_normalized);
CREATE INDEX ix_products_active_category ON products (active, category_id);

CREATE TABLE customers (
  id                INTEGER PRIMARY KEY,
  email             TEXT    NOT NULL CHECK (length(email) BETWEEN 3 AND 254),
  email_normalized  TEXT    NOT NULL UNIQUE,
  first_name        TEXT    NOT NULL CHECK (length(first_name) BETWEEN 1 AND 50),
  last_name         TEXT    NOT NULL CHECK (length(last_name) BETWEEN 1 AND 50),
  password_hash     TEXT    NOT NULL CHECK (password_hash GLOB 'scrypt$*'),
  created_at        TEXT    NOT NULL,
  updated_at        TEXT    NOT NULL
) STRICT;

CREATE TABLE sessions (
  token_hash           TEXT    PRIMARY KEY CHECK (length(token_hash) = 64),
  customer_id          INTEGER NOT NULL REFERENCES customers (id) ON DELETE CASCADE,
  created_at           TEXT    NOT NULL,
  last_seen_at         TEXT    NOT NULL,
  idle_expires_at      TEXT    NOT NULL,
  absolute_expires_at  TEXT    NOT NULL
) STRICT;
CREATE INDEX ix_sessions_customer ON sessions (customer_id);

CREATE TABLE carts (
  id              INTEGER PRIMARY KEY,
  customer_id     INTEGER NOT NULL REFERENCES customers (id) ON DELETE RESTRICT,
  status          TEXT    NOT NULL CHECK (status IN ('OPEN', 'CHECKING_OUT', 'CHECKED_OUT')),
  created_at      TEXT    NOT NULL,
  updated_at      TEXT    NOT NULL,
  checked_out_at  TEXT,
  CHECK ((status = 'CHECKED_OUT') = (checked_out_at IS NOT NULL))
) STRICT;
CREATE UNIQUE INDEX ux_carts_one_current_per_customer
  ON carts (customer_id) WHERE status IN ('OPEN', 'CHECKING_OUT');
CREATE INDEX ix_carts_customer_status ON carts (customer_id, status);

CREATE TABLE cart_items (
  id          INTEGER PRIMARY KEY,
  cart_id     INTEGER NOT NULL REFERENCES carts (id) ON DELETE CASCADE,
  product_id  INTEGER NOT NULL REFERENCES products (id) ON DELETE RESTRICT,
  quantity    INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  created_at  TEXT    NOT NULL,
  updated_at  TEXT    NOT NULL,
  UNIQUE (cart_id, product_id)
) STRICT;

CREATE TABLE orders (
  id                    INTEGER PRIMARY KEY,
  order_number          TEXT    NOT NULL UNIQUE CHECK (
                          length(order_number) = 9
                          AND order_number GLOB 'SL-[0-9][0-9][0-9][0-9][0-9][0-9]'
                        ),
  customer_id           INTEGER NOT NULL REFERENCES customers (id) ON DELETE RESTRICT,
  cart_id               INTEGER NOT NULL UNIQUE REFERENCES carts (id) ON DELETE RESTRICT,
  status                TEXT    NOT NULL CHECK (status IN ('PENDING', 'CONFIRMED', 'CANCELLED')),
  total_cents           INTEGER NOT NULL CHECK (total_cents > 0),
  shipping_full_name    TEXT    NOT NULL CHECK (length(shipping_full_name) BETWEEN 1 AND 100),
  shipping_address      TEXT    NOT NULL CHECK (length(shipping_address) BETWEEN 1 AND 200),
  shipping_city         TEXT    NOT NULL CHECK (length(shipping_city) BETWEEN 1 AND 100),
  shipping_postal_code  TEXT    NOT NULL CHECK (
                          length(shipping_postal_code) BETWEEN 2 AND 16
                          AND shipping_postal_code NOT GLOB '*[^A-Za-z0-9 -]*'
                        ),
  shipping_country      TEXT    NOT NULL CHECK (length(shipping_country) = 2),
  card_last4            TEXT    NOT NULL CHECK (length(card_last4) = 4 AND card_last4 NOT GLOB '*[^0-9]*'),
  created_at            TEXT    NOT NULL
) STRICT;
CREATE INDEX ix_orders_customer ON orders (customer_id, id);

CREATE TABLE order_items (
  id                INTEGER PRIMARY KEY,
  order_id          INTEGER NOT NULL REFERENCES orders (id) ON DELETE RESTRICT,
  product_id        INTEGER NOT NULL REFERENCES products (id) ON DELETE RESTRICT,
  product_name      TEXT    NOT NULL,
  unit_price_cents  INTEGER NOT NULL CHECK (unit_price_cents > 0),
  quantity          INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  line_total_cents  INTEGER NOT NULL CHECK (line_total_cents = unit_price_cents * quantity),
  UNIQUE (order_id, product_id)
) STRICT;
