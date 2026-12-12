import type { Client } from "pg";
import { z } from "zod";

// The model never writes SQL. It picks one of these named questions, and the
// server runs a fixed query for it. $1 is ALWAYS the caller's company (from
// the token, via the tenant module) and $2 the row limit.

const revenue = "sum(oi.quantity * oi.unit_price)";

export const QUESTIONS = {
  monthly_revenue: {
    describe: "Revenue and number of orders for each month",
    sql: `SELECT to_char(o.order_date, 'YYYY-MM') AS month, count(DISTINCT o.order_id)::int AS orders, ${revenue} AS revenue
            FROM orders o JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
           WHERE o.org_id = $1 GROUP BY 1 ORDER BY 1 LIMIT $2`,
  },
  top_products: {
    describe: "Best-selling products by revenue, with units sold",
    sql: `SELECT p.name AS product, sum(oi.quantity)::int AS units, ${revenue} AS revenue
            FROM order_items oi JOIN products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
           WHERE oi.org_id = $1 GROUP BY p.name ORDER BY revenue DESC LIMIT $2`,
  },
  top_customers: {
    describe: "Customers who spent the most, with their city and order count",
    sql: `SELECT c.name AS customer, c.city, count(DISTINCT o.order_id)::int AS orders, ${revenue} AS revenue
            FROM customers c
            JOIN orders o ON o.org_id = c.org_id AND o.customer_id = c.customer_id
            JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
           WHERE c.org_id = $1 GROUP BY c.name, c.city ORDER BY revenue DESC LIMIT $2`,
  },
  revenue_by_category: {
    describe: "Revenue for each product category",
    sql: `SELECT cat.name AS category, ${revenue} AS revenue
            FROM order_items oi
            JOIN products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
            JOIN categories cat ON cat.org_id = p.org_id AND cat.category_id = p.category_id
           WHERE oi.org_id = $1 GROUP BY cat.name ORDER BY revenue DESC LIMIT $2`,
  },
  revenue_by_city: {
    describe: "Revenue by the customer's city",
    sql: `SELECT c.city, count(DISTINCT c.customer_id)::int AS customers, ${revenue} AS revenue
            FROM customers c
            JOIN orders o ON o.org_id = c.org_id AND o.customer_id = c.customer_id
            JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
           WHERE c.org_id = $1 GROUP BY c.city ORDER BY revenue DESC LIMIT $2`,
  },
  average_order_value: {
    describe: "Average value of an order, per month",
    sql: `SELECT month, round(avg(total), 2) AS average_order_value, count(*)::int AS orders
            FROM (SELECT to_char(o.order_date, 'YYYY-MM') AS month, ${revenue} AS total
                    FROM orders o JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
                   WHERE o.org_id = $1 GROUP BY o.order_id, month) t
           GROUP BY month ORDER BY month LIMIT $2`,
  },
  repeat_customers: {
    describe: "Customers who ordered more than once, and how often",
    sql: `SELECT c.name AS customer, count(*)::int AS orders, min(o.order_date) AS first_order, max(o.order_date) AS last_order
            FROM customers c JOIN orders o ON o.org_id = c.org_id AND o.customer_id = c.customer_id
           WHERE c.org_id = $1 GROUP BY c.name HAVING count(*) > 1 ORDER BY orders DESC LIMIT $2`,
  },
  largest_orders: {
    describe: "The biggest orders by value",
    sql: `SELECT o.order_ref, o.order_date, c.name AS customer, ${revenue} AS total
            FROM orders o
            JOIN customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
            JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
           WHERE o.org_id = $1 GROUP BY o.order_ref, o.order_date, c.name ORDER BY total DESC LIMIT $2`,
  },
  slow_movers: {
    describe: "Products with the fewest units sold in the last 90 days of data",
    sql: `WITH last AS (SELECT max(order_date) AS d FROM orders WHERE org_id = $1)
          SELECT p.name AS product, coalesce(sum(oi.quantity) FILTER (WHERE o.order_date > last.d - 90), 0)::int AS units_last_90_days
            FROM products p CROSS JOIN last
            LEFT JOIN order_items oi ON oi.org_id = p.org_id AND oi.product_id = p.product_id
            LEFT JOIN orders o ON o.org_id = oi.org_id AND o.order_id = oi.order_id
           WHERE p.org_id = $1 GROUP BY p.name ORDER BY units_last_90_days ASC, p.name LIMIT $2`,
  },
  price_changes: {
    describe: "Products sold at more than one price during the year",
    sql: `SELECT p.name AS product, min(oi.unit_price) AS lowest_price, max(oi.unit_price) AS highest_price, p.list_price AS current_list_price
            FROM order_items oi JOIN products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
           WHERE oi.org_id = $1 GROUP BY p.name, p.list_price HAVING min(oi.unit_price) <> max(oi.unit_price)
           ORDER BY p.name LIMIT $2`,
  },
} as const;

export type QuestionName = keyof typeof QUESTIONS;
export const QuestionName = z.enum(Object.keys(QUESTIONS) as [QuestionName, ...QuestionName[]]);

export async function answerQuestion(db: Client, orgId: string, question: QuestionName, limit: number) {
  const { rows } = await db.query(QUESTIONS[question].sql, [orgId, limit]);
  return rows as Record<string, unknown>[];
}

// --- describe_schema ------------------------------------------------------

const BUSINESS_TABLES = ["categories", "customers", "products", "orders", "order_items"];

export async function describeSchema(db: Client) {
  // Read from Postgres' own catalog, so the answer always matches the real
  // tables. Only the business tables are described.
  const columns = await db.query<{ table_name: string; column_name: string; data_type: string; is_nullable: string }>(
    `SELECT table_name, column_name, data_type, is_nullable
       FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = ANY($1)
      ORDER BY table_name, ordinal_position`,
    [BUSINESS_TABLES],
  );
  const keys = await db.query<{ table_name: string; constraint_type: string; columns: string; references: string | null }>(
    `SELECT tc.table_name, tc.constraint_type,
            string_agg(kcu.column_name, ', ' ORDER BY kcu.ordinal_position) AS columns,
            max(ccu.table_name) AS references
       FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kcu
         ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
       LEFT JOIN information_schema.constraint_column_usage ccu
         ON tc.constraint_type = 'FOREIGN KEY' AND ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
      WHERE tc.table_schema = 'public' AND tc.table_name = ANY($1)
        AND tc.constraint_type IN ('PRIMARY KEY', 'FOREIGN KEY', 'UNIQUE')
      GROUP BY tc.table_name, tc.constraint_name, tc.constraint_type
      ORDER BY tc.table_name, tc.constraint_type`,
    [BUSINESS_TABLES],
  );
  return BUSINESS_TABLES.map((table) => ({
    table,
    columns: columns.rows
      .filter((c) => c.table_name === table)
      .map((c) => ({ name: c.column_name, type: c.data_type, nullable: c.is_nullable === "YES" })),
    keys: keys.rows
      .filter((k) => k.table_name === table)
      .map((k) => ({ type: k.constraint_type, columns: k.columns, references: k.references })),
  }));
}

// --- compare_designs ------------------------------------------------------

export const COMPARISONS = {
  customer_cities: "Does each customer have one city? (an update anomaly in the spreadsheet)",
  product_prices: "Does each product have one price? (and why order lines keep their own)",
  total_revenue: "Can the spreadsheet's revenue be added up directly? (cells with several values)",
} as const;
export type ComparisonName = keyof typeof COMPARISONS;
export const ComparisonName = z.enum(Object.keys(COMPARISONS) as [ComparisonName, ...ComparisonName[]]);

export async function compareDesigns(db: Client, orgId: string, comparison: ComparisonName) {
  if (comparison === "customer_cities") {
    const flat = await db.query(
      `SELECT customer_name AS customer, array_agg(DISTINCT customer_city ORDER BY customer_city) AS cities_in_spreadsheet
         FROM staging.flat_sales WHERE org_id = $1
        GROUP BY customer_name HAVING count(DISTINCT customer_city) > 1`,
      [orgId],
    );
    const normalized = await db.query(
      `SELECT name AS customer, city FROM customers WHERE org_id = $1 AND name = ANY($2) ORDER BY name`,
      [orgId, flat.rows.map((r) => r.customer)],
    );
    return {
      spreadsheet: flat.rows,
      normalized: normalized.rows,
      finding:
        flat.rows.length === 0
          ? "No customer has two cities in this company's spreadsheet."
          : "The spreadsheet repeats the city on every order line, so when it was typed differently later, the same customer ended up with two cities (an update anomaly). In 3NF the city is stored once, in customers, and every order points at that one row.",
    };
  }

  if (comparison === "product_prices") {
    const flat = await db.query(
      `SELECT product_name AS product, array_agg(DISTINCT unit_price ORDER BY unit_price) AS prices_in_spreadsheet
         FROM staging.sales_1nf WHERE org_id = $1
        GROUP BY product_name HAVING count(DISTINCT unit_price) > 1 ORDER BY product_name`,
      [orgId],
    );
    const normalized = await db.query(
      `SELECT name AS product, list_price FROM products WHERE org_id = $1 AND name = ANY($2) ORDER BY name`,
      [orgId, flat.rows.map((r) => r.product)],
    );
    return {
      spreadsheet: flat.rows,
      normalized: normalized.rows,
      finding:
        "Prices rose during the year. The spreadsheet has no single place for 'the price', so a product shows several. In 3NF the product has one current list_price, and each order line keeps a copy of the price it was sold at, on purpose, so old orders still add up correctly.",
    };
  }

  // total_revenue
  const naive = await db.query(
    `SELECT count(*)::int AS rows_counted,
            count(*) FILTER (WHERE unit_prices LIKE '%;%')::int AS rows_skipped,
            coalesce(sum(unit_prices::numeric * quantities::int) FILTER (WHERE unit_prices NOT LIKE '%;%'), 0) AS revenue
       FROM staging.flat_sales WHERE org_id = $1`,
    [orgId],
  );
  const normalized = await db.query(
    `SELECT count(*)::int AS order_lines, coalesce(sum(quantity * unit_price), 0) AS revenue FROM order_items WHERE org_id = $1`,
    [orgId],
  );
  return {
    spreadsheet: naive.rows[0],
    normalized: normalized.rows[0],
    finding:
      "Some spreadsheet cells hold several products and prices (\"350; 1450\"), which isn't a number, so a simple sum has to skip those rows and comes out too low. 1NF splits them into one value per cell, so the normalized total is complete.",
  };
}
