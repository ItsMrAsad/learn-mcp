-- 0002: First normal form (1NF).
--
-- Rule: every cell holds ONE value, and every row can be told apart by a key.
-- Broken by: product_names, categories, unit_prices and quantities, which
-- sometimes hold several values ("A; B"). And row_id is just a row counter,
-- not a fact about the sale.
--
-- Fix: split the squeezed cells into one row per product, give each row a real
-- key (org_id, order_ref, line_no), and give each value its proper type.
-- A view, so it always reflects the spreadsheet as loaded.

CREATE VIEW staging.sales_1nf AS
SELECT
  f.org_id,
  f.order_ref,
  -- Line numbers count across the original rows of the same order.
  row_number() OVER (PARTITION BY f.org_id, f.order_ref ORDER BY f.row_id, p.n)::int AS line_no,
  f.order_date::date                       AS order_date,
  trim(f.customer_name)                    AS customer_name,
  lower(trim(f.customer_email))            AS customer_email,
  trim(f.customer_city)                    AS customer_city,
  trim(p.product_name)                     AS product_name,
  trim(split_part(f.categories, ';', p.n::int))              AS category,
  trim(split_part(f.unit_prices, ';', p.n::int))::numeric(12, 2) AS unit_price,
  trim(split_part(f.quantities, ';', p.n::int))::int          AS quantity
FROM staging.flat_sales f
CROSS JOIN LATERAL unnest(string_to_array(f.product_names, ';')) WITH ORDINALITY AS p(product_name, n);
