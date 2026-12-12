-- 0004: Third normal form (3NF), as real tables.
--
-- Rule: be in 2NF, and no non-key column may depend on another non-key column
-- (no "transitive" dependencies).
-- Broken by:
--   - orders_2nf: customer_name and customer_city depend on customer_email,
--     not on the order. So the same customer's city can differ between orders
--     (Karachi Foods shows "Karachi" and "Karachi (Korangi)").
--   - products_2nf: category is a name repeated on every product in it; a
--     typo would split one category in two.
-- Fix: customers and categories get their own tables, and orders and products
-- point at them by key.
--
-- Every table is owned by a company. org_id is part of every primary key AND
-- every foreign key, so a row can only ever point at a row of the SAME company
-- (book lesson 19.7). Row-level security comes in step 6.

CREATE TABLE categories (
  org_id      text   NOT NULL,
  category_id bigint GENERATED ALWAYS AS IDENTITY,
  name        text   NOT NULL CHECK (length(trim(name)) > 0),
  PRIMARY KEY (org_id, category_id),
  UNIQUE (org_id, name)
);

CREATE TABLE customers (
  org_id      text   NOT NULL,
  customer_id bigint GENERATED ALWAYS AS IDENTITY,
  name        text   NOT NULL CHECK (length(trim(name)) > 0),
  email       text   NOT NULL CHECK (email = lower(email) AND email LIKE '%_@_%'),
  city        text   NOT NULL,
  PRIMARY KEY (org_id, customer_id),
  UNIQUE (org_id, email)
);

CREATE TABLE products (
  org_id      text          NOT NULL,
  product_id  bigint        GENERATED ALWAYS AS IDENTITY,
  category_id bigint        NOT NULL,
  name        text          NOT NULL CHECK (length(trim(name)) > 0),
  list_price  numeric(12,2) NOT NULL CHECK (list_price >= 0),
  PRIMARY KEY (org_id, product_id),
  UNIQUE (org_id, name),
  FOREIGN KEY (org_id, category_id) REFERENCES categories (org_id, category_id)
);

CREATE TABLE orders (
  org_id      text   NOT NULL,
  order_id    bigint GENERATED ALWAYS AS IDENTITY,
  order_ref   text   NOT NULL,
  customer_id bigint NOT NULL,
  order_date  date   NOT NULL,
  PRIMARY KEY (org_id, order_id),
  UNIQUE (org_id, order_ref),
  FOREIGN KEY (org_id, customer_id) REFERENCES customers (org_id, customer_id)
);

CREATE TABLE order_items (
  org_id     text          NOT NULL,
  order_id   bigint        NOT NULL,
  line_no    int           NOT NULL CHECK (line_no > 0),
  product_id bigint        NOT NULL,
  quantity   int           NOT NULL CHECK (quantity > 0),
  -- A COPY of the price at the time of sale, on purpose: prices change, and an
  -- old order must keep the price it was actually sold at.
  unit_price numeric(12,2) NOT NULL CHECK (unit_price >= 0),
  PRIMARY KEY (org_id, order_id, line_no),
  FOREIGN KEY (org_id, order_id) REFERENCES orders (org_id, order_id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, product_id) REFERENCES products (org_id, product_id)
);

CREATE INDEX orders_org_date_idx ON orders (org_id, order_date);
CREATE INDEX order_items_org_product_idx ON order_items (org_id, product_id);

-- Builds one company's normalized tables from its rows in staging.flat_sales,
-- through the 1NF and 2NF views. Used for the demo company below, and by
-- scripts/seed-company.ts to give a signed-in user's company the same data.
CREATE FUNCTION staging.load_company(p_org text) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO categories (org_id, name)
  SELECT DISTINCT org_id, category FROM staging.products_2nf WHERE org_id = p_org
  ON CONFLICT (org_id, name) DO NOTHING;

  -- A customer's name and city come from their MOST RECENT order.
  INSERT INTO customers (org_id, name, email, city)
  SELECT DISTINCT ON (customer_email) org_id, customer_name, customer_email, customer_city
  FROM staging.orders_2nf WHERE org_id = p_org
  ORDER BY customer_email, order_date DESC, order_ref DESC
  ON CONFLICT (org_id, email) DO NOTHING;

  INSERT INTO products (org_id, category_id, name, list_price)
  SELECT p.org_id, c.category_id, p.product_name, p.list_price
  FROM staging.products_2nf p
  JOIN categories c ON c.org_id = p.org_id AND c.name = p.category
  WHERE p.org_id = p_org
  ON CONFLICT (org_id, name) DO NOTHING;

  INSERT INTO orders (org_id, order_ref, customer_id, order_date)
  SELECT o.org_id, o.order_ref, cu.customer_id, o.order_date
  FROM staging.orders_2nf o
  JOIN customers cu ON cu.org_id = o.org_id AND cu.email = o.customer_email
  WHERE o.org_id = p_org
  ON CONFLICT (org_id, order_ref) DO NOTHING;

  INSERT INTO order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
  SELECT l.org_id, o.order_id, l.line_no, p.product_id, l.quantity, l.unit_price
  FROM staging.order_lines_2nf l
  JOIN orders o   ON o.org_id = l.org_id AND o.order_ref = l.order_ref
  JOIN products p ON p.org_id = l.org_id AND p.name = l.product_name
  WHERE l.org_id = p_org
  ON CONFLICT (org_id, order_id, line_no) DO NOTHING;
$$;

-- Copies the demo company's spreadsheet to another company, then builds its
-- normalized tables. Safe to run twice: it does nothing if the company
-- already has orders.
CREATE FUNCTION staging.seed_company(p_org text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_org IS NULL OR p_org = '' OR p_org = 'org_demo' THEN
    RAISE EXCEPTION 'seed_company needs a real company id';
  END IF;
  IF EXISTS (SELECT 1 FROM orders WHERE org_id = p_org) THEN
    RETURN;
  END IF;
  INSERT INTO staging.flat_sales
    (org_id, order_ref, order_date, customer_name, customer_email, customer_city, product_names, categories, unit_prices, quantities)
  SELECT p_org, order_ref, order_date, customer_name, customer_email, customer_city, product_names, categories, unit_prices, quantities
  FROM staging.flat_sales WHERE org_id = 'org_demo' ORDER BY row_id;
  PERFORM staging.load_company(p_org);
END;
$$;

SELECT staging.load_company('org_demo');
