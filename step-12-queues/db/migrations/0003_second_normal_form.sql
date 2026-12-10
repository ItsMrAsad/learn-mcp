-- 0003: Second normal form (2NF).
--
-- Rule: be in 1NF, and every non-key column must depend on the WHOLE key, not
-- just part of it.
-- Broken by: in sales_1nf the key is (org_id, order_ref, line_no), but
--   - order_date, customer_name, customer_email and customer_city depend only
--     on (org_id, order_ref): they are facts about the ORDER, not the line;
--   - category depends only on the product, not on the line.
-- That's why the spreadsheet repeats them on every line.
--
-- Fix: split into an order table, an order-line table and a product table.

-- One row per order: facts that depend on the order alone.
CREATE VIEW staging.orders_2nf AS
SELECT DISTINCT ON (org_id, order_ref)
  org_id, order_ref, order_date, customer_name, customer_email, customer_city
FROM staging.sales_1nf
ORDER BY org_id, order_ref, line_no;

-- One row per order line: facts that need the whole key.
CREATE VIEW staging.order_lines_2nf AS
SELECT org_id, order_ref, line_no, product_name, unit_price, quantity
FROM staging.sales_1nf;

-- One row per product: its category, and its LATEST price as the list price.
CREATE VIEW staging.products_2nf AS
SELECT DISTINCT ON (s.org_id, s.product_name)
  s.org_id, s.product_name, s.category, s.unit_price AS list_price
FROM staging.sales_1nf s
ORDER BY s.org_id, s.product_name, s.order_date DESC, s.order_ref DESC;
