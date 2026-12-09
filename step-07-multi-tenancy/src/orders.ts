import type { Client } from "pg";
import { z } from "zod";

// The order tools: a paged list, a summary, and a write. Every query filters
// on org_id = $1 (the caller's company) AND runs inside forTenant, so
// row-level security checks it a second time. Keeping both matters: the
// query check in test/isolation.test.ts runs these queries with RLS bypassed,
// and only the explicit filter keeps them correct there.

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

// --- list_orders ----------------------------------------------------------

export const ListOrdersInput = z.object({
  date_from: isoDate.optional().describe("Only orders on or after this date (YYYY-MM-DD)"),
  date_to: isoDate.optional().describe("Only orders on or before this date (YYYY-MM-DD)"),
  customer_id: z.number().int().positive().optional().describe("Only this customer's orders"),
  product_id: z.number().int().positive().optional().describe("Only orders that include this product"),
  order_id: z.number().int().positive().optional().describe("Find one order by its ID within this company"),
  limit: z.number().int().min(1).max(50).default(20).describe("Orders per page, 1 to 50"),
  cursor: z.string().max(200).optional().describe("The next_cursor from the previous page, to get the next page"),
});
export type ListOrdersInput = z.infer<typeof ListOrdersInput>;

export class BadInput extends Error {}

// A cursor is the (date, id) of the last order on the page, base64url-encoded.
// Keyset paging stays fast and stable even when new orders arrive.
type Cursor = { d: string; id: number };
const encodeCursor = (c: Cursor) => btoa(JSON.stringify(c)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function decodeCursor(raw: string): Cursor {
  try {
    const c = JSON.parse(atob(raw.replace(/-/g, "+").replace(/_/g, "/")));
    if (typeof c.d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(c.d) && Number.isInteger(c.id)) return c;
  } catch {
    // fall through
  }
  throw new BadInput("That cursor isn't valid. Start again without a cursor.");
}

export const LIST_ORDERS_SQL = `
  SELECT o.order_id::int AS order_id, o.order_ref, o.order_date::text AS order_date,
         c.customer_id::int AS customer_id, c.name AS customer,
         count(oi.line_no)::int AS lines,
         coalesce(sum(oi.quantity * oi.unit_price), 0)::float8 AS total
    FROM orders o
    JOIN customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
    LEFT JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
   WHERE o.org_id = $1
     AND ($2::date IS NULL OR o.order_date >= $2::date)
     AND ($3::date IS NULL OR o.order_date <= $3::date)
     AND ($4::bigint IS NULL OR o.customer_id = $4::bigint)
     AND ($5::bigint IS NULL OR EXISTS (
           SELECT 1 FROM order_items x
            WHERE x.org_id = o.org_id AND x.order_id = o.order_id AND x.product_id = $5::bigint))
     AND ($6::date IS NULL OR (o.order_date, o.order_id) < ($6::date, $7::bigint))
     AND ($9::bigint IS NULL OR o.order_id = $9::bigint)
   GROUP BY o.order_id, o.order_ref, o.order_date, c.customer_id, c.name
   ORDER BY o.order_date DESC, o.order_id DESC
   LIMIT $8`;

export async function listOrders(db: Client, orgId: string, input: ListOrdersInput) {
  const after = input.cursor ? decodeCursor(input.cursor) : null;
  // Ask for one extra row: if it comes back, there is another page.
  const { rows } = await db.query(LIST_ORDERS_SQL, [
    orgId,
    input.date_from ?? null,
    input.date_to ?? null,
    input.customer_id ?? null,
    input.product_id ?? null,
    after?.d ?? null,
    after?.id ?? null,
    input.limit + 1,
    input.order_id ?? null,
  ]);
  const page = rows.slice(0, input.limit) as {
    order_id: number; order_ref: string; order_date: string; customer_id: number; customer: string; lines: number; total: number;
  }[];
  const last = page.at(-1);
  const next_cursor = rows.length > input.limit && last ? encodeCursor({ d: last.order_date, id: last.order_id }) : null;
  return { orders: page, next_cursor };
}

// --- get_sales_summary ----------------------------------------------------

export const SummaryInput = z.object({
  group_by: z.enum(["month", "product", "customer"]).describe("Total the sales by month, by product or by customer"),
  date_from: isoDate.optional().describe("Only sales on or after this date (YYYY-MM-DD)"),
  date_to: isoDate.optional().describe("Only sales on or before this date (YYYY-MM-DD)"),
  limit: z.number().int().min(1).max(24).default(12).describe("How many groups to return, 1 to 24 (the biggest first, or by month)"),
});
export type SummaryInput = z.infer<typeof SummaryInput>;

const GROUPS = {
  month: { key: "to_char(o.order_date, 'YYYY-MM')", order: "key ASC" },
  product: { key: "p.name", order: "revenue DESC" },
  customer: { key: "c.name", order: "revenue DESC" },
} as const;

export function summarySql(groupBy: SummaryInput["group_by"]) {
  const g = GROUPS[groupBy];
  return `
    SELECT ${g.key} AS key,
           count(DISTINCT o.order_id)::int AS orders,
           sum(oi.quantity)::int AS units,
           sum(oi.quantity * oi.unit_price)::float8 AS revenue
      FROM orders o
      JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
      JOIN products p     ON p.org_id = oi.org_id AND p.product_id = oi.product_id
      JOIN customers c    ON c.org_id = o.org_id AND c.customer_id = o.customer_id
     WHERE o.org_id = $1
       AND ($2::date IS NULL OR o.order_date >= $2::date)
       AND ($3::date IS NULL OR o.order_date <= $3::date)
     GROUP BY 1
     ORDER BY ${g.order}`;
}

export async function salesSummary(db: Client, orgId: string, input: SummaryInput) {
  const { rows } = await db.query(summarySql(input.group_by), [orgId, input.date_from ?? null, input.date_to ?? null]);
  const all = rows as { key: string; orders: number; units: number; revenue: number }[];
  // The totals cover every group; only the top `limit` groups are listed, so
  // the answer stays small however much data there is.
  const totals = {
    orders: all.reduce((s, r) => s + r.orders, 0),
    units: all.reduce((s, r) => s + r.units, 0),
    revenue: Math.round(all.reduce((s, r) => s + r.revenue, 0) * 100) / 100,
    groups: all.length,
  };
  return { group_by: input.group_by, rows: all.slice(0, input.limit), totals };
}

// --- create_order ---------------------------------------------------------

export const CreateOrderInput = z.object({
  customer_id: z.number().int().positive().describe("The customer placing the order (from list_orders or answer_business_question)"),
  order_date: isoDate.optional().describe("The order date (YYYY-MM-DD). Defaults to today."),
  items: z
    .array(
      z.object({
        product_id: z.number().int().positive().describe("The product"),
        quantity: z.number().int().min(1).max(10_000).describe("How many, 1 to 10,000"),
      }),
    )
    .min(1)
    .max(20)
    .refine((items) => new Set(items.map((i) => i.product_id)).size === items.length, "List each product once")
    .describe("1 to 20 lines, each product once"),
});
export type CreateOrderInput = z.infer<typeof CreateOrderInput>;

export async function createOrder(db: Client, orgId: string, input: CreateOrderInput) {
  // "Not found" reads the same whether the row doesn't exist or belongs to
  // another company: under RLS both simply return no row, so nothing tells a
  // caller that another company's customer 7 exists.
  const customer = await db.query(`SELECT customer_id::int AS id, name FROM customers WHERE org_id = $1 AND customer_id = $2`, [
    orgId,
    input.customer_id,
  ]);
  if (customer.rowCount === 0) throw new BadInput(`Customer ${input.customer_id} not found.`);

  const ids = input.items.map((i) => i.product_id);
  const products = await db.query<{ id: number; name: string; price: string }>(
    `SELECT product_id::int AS id, name, list_price AS price FROM products WHERE org_id = $1 AND product_id = ANY($2::bigint[])`,
    [orgId, ids],
  );
  const byId = new Map(products.rows.map((p) => [p.id, p]));
  const missing = ids.find((id) => !byId.has(id));
  if (missing !== undefined) throw new BadInput(`Product ${missing} not found.`);

  // The order and all its lines are written in the caller's transaction
  // (forTenant), so they all succeed or none do.
  const order = await db.query<{ order_id: number; order_ref: string; order_date: string }>(
    `WITH next AS (SELECT nextval(pg_get_serial_sequence('public.orders', 'order_id')) AS id)
     INSERT INTO orders (org_id, order_id, order_ref, customer_id, order_date) OVERRIDING SYSTEM VALUE
     SELECT $1, id, 'WEB-' || id, $2, coalesce($3::date, current_date) FROM next
     RETURNING order_id::int AS order_id, order_ref, order_date::text AS order_date`,
    [orgId, input.customer_id, input.order_date ?? null],
  );
  const { order_id, order_ref, order_date } = order.rows[0];

  const lines = input.items.map((item, i) => {
    // unit_price is COPIED from today's list price, as designed in step 5,
    // so this order keeps its price when the list price changes later.
    const p = byId.get(item.product_id)!;
    return { line_no: i + 1, product_id: p.id, product: p.name, quantity: item.quantity, unit_price: Number(p.price) };
  });
  for (const l of lines) {
    await db.query(
      `INSERT INTO order_items (org_id, order_id, line_no, product_id, quantity, unit_price) VALUES ($1, $2, $3, $4, $5, $6)`,
      [orgId, order_id, l.line_no, l.product_id, l.quantity, l.unit_price],
    );
  }
  const total = Math.round(lines.reduce((s, l) => s + l.quantity * l.unit_price, 0) * 100) / 100;
  return { order_id, order_ref, order_date, customer: customer.rows[0].name, lines, total };
}
