import { env } from "cloudflare:workers";
import type { Client } from "pg";
import { z } from "zod";
import { readMembershipRole, tenantEnvelope, type Tenant } from "./tenant";
import { resolveRoute, withTenantTransaction } from "./tenant-data";

// Bulk order imports. The tool (bulk_import_orders) checks the CSV's header
// and size, records an import, and puts batches of rows on a queue. The
// Worker's queue() handler (src/index.ts) calls importBatch() for each batch,
// in the background, and setAsideBatch() for batches that failed repeatedly.

export const IMPORT_QUEUE = "learn-mcp-step-18-order-imports";
export const IMPORT_DLQ = "learn-mcp-step-18-order-imports-dlq";
// Production and staging queue names differ only by the Worker's name, so the
// consumer matches the end of the name rather than the whole of it.
export const isImportDeadLetter = (queue: string): boolean => queue.endsWith("-order-imports-dlq");

// Limits. A CSV in a tool argument passes through the model's context, so it stays small.
export const MAX_IMPORT_ROWS = 500;
export const MAX_CSV_CHARS = 50_000;
export const BATCH_SIZE = 50;

export const CSV_HEADER = "customer_id,product_id,quantity,order_date";
export const REFUSED_REASON = "The person who started this import is no longer a member of the company, so the rest of it was not written.";

// What goes on the queue. The tenant envelope comes from the verified request,
// never from the CSV, and the consumer checks it again before writing anything.
export const ImportBatch = z.object({
  importId: z.number().int().positive(),
  tenant: z.object({
    orgId: z.string().min(1),
    userId: z.string().min(1),
    requestId: z.string().min(1),
  }),
  rows: z
    .array(z.object({ row_no: z.number().int().positive(), line: z.string().max(300) }))
    .min(1)
    .max(BATCH_SIZE),
});
export type ImportBatch = z.infer<typeof ImportBatch>;

export type ParsedRow = { customer_id: number; product_id: number; quantity: number; order_date: string };

// --- CSV --------------------------------------------------------------------

/** Checks the header and size, and returns the data lines (blank lines are skipped). */
export function splitCsv(text: string): { ok: true; lines: string[] } | { ok: false; error: string } {
  if (text.length > MAX_CSV_CHARS) {
    return { ok: false, error: `The CSV is too big (over ${MAX_CSV_CHARS} characters). Split it into smaller files.` };
  }
  const all = text.split(/\r?\n/).map((l) => l.trim());
  const [header, ...rest] = all.filter((l, i) => l.length > 0 || i === 0);
  if (header?.toLowerCase() !== CSV_HEADER) {
    return { ok: false, error: `The first line must be exactly: ${CSV_HEADER}` };
  }
  const lines = rest.filter((l) => l.length > 0);
  if (lines.length === 0) return { ok: false, error: "The CSV has a header but no rows." };
  if (lines.length > MAX_IMPORT_ROWS) {
    return { ok: false, error: `The CSV has ${lines.length} rows; the limit is ${MAX_IMPORT_ROWS} per import. Split it into several imports.` };
  }
  return { ok: true, lines };
}

/**
 * Checks one row. Commas inside values aren't supported (no quoted fields), so
 * a row is exactly four plain values. Returns the reason in words the user can act on.
 */
export function parseRow(line: string): { ok: true; row: ParsedRow } | { ok: false; reason: string } {
  const cells = line.split(",").map((c) => c.trim());
  if (cells.length !== 4) {
    return { ok: false, reason: `Expected 4 values (${CSV_HEADER}), found ${cells.length}.` };
  }
  const [customer, product, quantity, date] = cells;
  if (!/^\d+$/.test(customer) || Number(customer) < 1) return { ok: false, reason: `customer_id "${customer}" must be a whole number above 0.` };
  if (!/^\d+$/.test(product) || Number(product) < 1) return { ok: false, reason: `product_id "${product}" must be a whole number above 0.` };
  const qty = Number(quantity);
  if (!/^\d+$/.test(quantity) || qty < 1 || qty > 10_000) return { ok: false, reason: `quantity "${quantity}" must be between 1 and 10000.` };
  // Rejects impossible dates such as 2026-02-30, which JavaScript would roll over.
  const d = new Date(`${date}T00:00:00Z`);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(d.getTime()) && d.toISOString().startsWith(date);
  if (!valid) return { ok: false, reason: `order_date "${date}" must be a real date in YYYY-MM-DD form.` };
  return { ok: true, row: { customer_id: Number(customer), product_id: Number(product), quantity: qty, order_date: date } };
}

// --- writing ----------------------------------------------------------------

/** Runs `work` in one transaction for the import's company, on the right database for its tier. */
async function inCompany<T>(orgId: string, work: (db: Client) => Promise<T>): Promise<T> {
  const route = await resolveRoute(orgId);
  return withTenantTransaction(env[route.binding], orgId, work);
}

async function alreadyRecorded(db: Client, orgId: string, importId: number, rowNo: number): Promise<boolean> {
  const { rowCount } = await db.query(
    `SELECT 1 FROM import_rows WHERE org_id = $1 AND import_id = $2 AND row_no = $3`,
    [orgId, importId, rowNo],
  );
  return (rowCount ?? 0) > 0;
}

async function recordFailure(db: Client, orgId: string, importId: number, rowNo: number, reason: string) {
  await db.query(
    `INSERT INTO import_rows (org_id, import_id, row_no, status, reason) VALUES ($1, $2, $3, 'failed', $4)`,
    [orgId, importId, rowNo, reason],
  );
}

/** Writes one row as an order, or records why it was not written. Runs inside the batch's transaction. */
async function writeRow(db: Client, orgId: string, importId: number, rowNo: number, line: string) {
  // A redelivered batch finds its earlier rows here and skips them, so a retry never makes a second order.
  if (await alreadyRecorded(db, orgId, importId, rowNo)) return;

  const parsed = parseRow(line);
  if (!parsed.ok) return recordFailure(db, orgId, importId, rowNo, parsed.reason);
  const { customer_id, product_id, quantity, order_date } = parsed.row;

  // Under row-level security, another company's customer or product is simply not found.
  const customer = await db.query(`SELECT 1 FROM customers WHERE org_id = $1 AND customer_id = $2`, [orgId, customer_id]);
  if (customer.rowCount === 0) return recordFailure(db, orgId, importId, rowNo, `Customer ${customer_id} was not found in your company.`);
  const product = await db.query<{ price: string }>(
    `SELECT list_price AS price FROM products WHERE org_id = $1 AND product_id = $2`,
    [orgId, product_id],
  );
  if (product.rowCount === 0) return recordFailure(db, orgId, importId, rowNo, `Product ${product_id} was not found in your company.`);

  // One order per row. The reference is unique per company, so a duplicate can't be saved twice.
  const order = await db.query<{ order_id: number }>(
    `WITH next AS (SELECT nextval(pg_get_serial_sequence('public.orders', 'order_id')) AS id)
     INSERT INTO orders (org_id, order_id, order_ref, customer_id, order_date) OVERRIDING SYSTEM VALUE
     SELECT $1, id, $2, $3, $4::date FROM next
     RETURNING order_id::int AS order_id`,
    [orgId, `IMP-${importId}-${rowNo}`, customer_id, order_date],
  );
  const orderId = order.rows[0].order_id;
  // The price is copied from the list price, as in create_order.
  await db.query(
    `INSERT INTO order_items (org_id, order_id, line_no, product_id, quantity, unit_price) VALUES ($1, $2, 1, $3, $4, $5)`,
    [orgId, orderId, product_id, quantity, product.rows[0].price],
  );
  await db.query(
    `INSERT INTO import_rows (org_id, import_id, row_no, status, order_id) VALUES ($1, $2, $3, 'done', $4)`,
    [orgId, importId, rowNo, orderId],
  );
}

/**
 * The consumer's work for one batch. Every step runs before any write:
 * the import must exist in this company, must not be refused, and the user who
 * started it must still be a member right now. A failure here throws, so the
 * queue retries the batch; a refusal is recorded and the batch is acknowledged.
 */
export async function importBatch(body: ImportBatch): Promise<"written" | "refused" | "skipped"> {
  const { orgId, userId } = body.tenant;

  // Checked at run time, not when the import started: a removed member loses the right to write.
  const role = await readMembershipRole(userId, orgId);

  return inCompany(orgId, async (db) => {
    const { rows } = await db.query<{ refused_reason: string | null }>(
      `SELECT refused_reason FROM imports WHERE org_id = $1 AND import_id = $2`,
      [orgId, body.importId],
    );
    // An import that doesn't exist in this company is dropped: its rows can't be written here.
    if (rows.length === 0) return "skipped";
    if (rows[0].refused_reason) return "skipped";

    if (!role) {
      await db.query(`UPDATE imports SET refused_reason = $3 WHERE org_id = $1 AND import_id = $2`, [orgId, body.importId, REFUSED_REASON]);
      return "refused";
    }

    for (const row of body.rows) {
      await writeRow(db, orgId, body.importId, row.row_no, row.line);
    }
    return "written";
  });
}

/**
 * The dead-letter consumer. A batch lands here after its retries run out.
 * Its rows are marked failed, so the import still finishes instead of waiting forever.
 */
export async function setAsideBatch(body: ImportBatch): Promise<void> {
  const { orgId } = body.tenant;
  await inCompany(orgId, async (db) => {
    const { rowCount } = await db.query(`SELECT 1 FROM imports WHERE org_id = $1 AND import_id = $2`, [orgId, body.importId]);
    if (rowCount === 0) return;
    for (const row of body.rows) {
      if (await alreadyRecorded(db, orgId, body.importId, row.row_no)) continue;
      await recordFailure(
        db,
        orgId,
        body.importId,
        row.row_no,
        "This row failed again and again, so it was set aside. Fix it and import it again in a new CSV.",
      );
    }
  });
}

/** Builds the message body the tool sends, from the verified tenant. */
export function batchBody(importId: number, tenant: Tenant, rows: { row_no: number; line: string }[]): ImportBatch {
  return { importId, tenant: tenantEnvelope(tenant, tenant.requestId), rows };
}
