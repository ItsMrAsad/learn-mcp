import { createExecutionContext, createMessageBatch, getQueueResult } from "cloudflare:test";
import { env } from "cloudflare:workers";
import worker from "../src/index";
import { describe, expect, it } from "vitest";
import { asOwner, callTool, isError, seedSales, signUp, tenantFor } from "./helpers";
import { BATCH_SIZE, CSV_HEADER, IMPORT_DLQ, IMPORT_QUEUE, MAX_IMPORT_ROWS, batchBody, parseRow, splitCsv } from "../src/imports";

// Runs the Worker's queue() handler on one batch of messages, the way the
// queue runtime would, and reports which messages were acknowledged or retried.
async function consume(queue: string, bodies: ReturnType<typeof batchBody>[]) {
  const batch = createMessageBatch(
    queue,
    bodies.map((body, i) => ({ id: `msg-${i}-${crypto.randomUUID()}`, timestamp: new Date(), body, attempts: 1 })),
  );
  const ctx = createExecutionContext();
  // Called in-process: the batch holds test-only objects that cannot cross the runtime boundary.
  await worker.queue!(batch, env, ctx);
  return getQueueResult(batch, ctx);
}

async function firstIds(orgId: string) {
  return asOwner(async (db) => {
    const c = await db.query<{ id: number }>("SELECT customer_id::int AS id FROM customers WHERE org_id = $1 ORDER BY customer_id LIMIT 1", [orgId]);
    const p = await db.query<{ id: number }>("SELECT product_id::int AS id FROM products WHERE org_id = $1 ORDER BY product_id LIMIT 1", [orgId]);
    return { customer: c.rows[0].id, product: p.rows[0].id };
  });
}

// Records an import directly, as bulk_import_orders does, for tests that
// must control the timing of the consumer.
async function insertImport(orgId: string, userId: string, rows: number): Promise<number> {
  return asOwner(async (db) => {
    const r = await db.query<{ import_id: number }>(
      "INSERT INTO imports (org_id, started_by, total_rows) VALUES ($1, $2, $3) RETURNING import_id::int AS import_id",
      [orgId, userId, rows],
    );
    return r.rows[0].import_id;
  });
}

async function ordersFor(orgId: string, importId: number): Promise<number> {
  return asOwner(async (db) => {
    const r = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM orders WHERE org_id = $1 AND order_ref LIKE $2", [orgId, `IMP-${importId}-%`]);
    return r.rows[0].n;
  });
}

async function importRow(orgId: string, importId: number) {
  return asOwner(async (db) => {
    const r = await db.query<{ refused_reason: string | null }>("SELECT refused_reason FROM imports WHERE org_id = $1 AND import_id = $2", [orgId, importId]);
    return r.rows[0];
  });
}

const rowsOf = (lines: string[]) => lines.map((line, i) => ({ row_no: i + 1, line }));

describe("bulk order imports", () => {
  it("queues the rows, writes the good ones and reports each bad one with its reason", async () => {
    const user = await signUp("Importer");
    await seedSales(user.orgId);
    const tenant = await tenantFor(user.userId, user.orgId);
    const { customer, product } = await firstIds(user.orgId);

    const lines = [
      `${customer},${product},2,2026-12-01`,
      `${customer},${product},0,2026-12-01`, // quantity too small
      `99999999,${product},1,2026-12-01`, // customer not in this company
      `${customer},${product},1,2026-02-30`, // not a real date
    ];
    const started = await callTool(tenant, "bulk_import_orders", { csv: [CSV_HEADER, ...lines].join("\n") });
    expect(isError(started)).toBe(false);
    const importId: number = started.result.structuredContent.import_id;
    expect(started.result.structuredContent.rows_queued).toBe(4);

    // The queue delivers the batch; run its consumer on the same rows.
    const result = await consume(IMPORT_QUEUE, [batchBody(importId, tenant, rowsOf(lines))]);
    expect(result.retryMessages).toHaveLength(0);

    const status = await callTool(tenant, "get_import_status", { import_id: importId });
    const s = status.result.structuredContent;
    expect(s.done).toBe(1);
    expect(s.failed).toBe(3);
    expect(s.finished).toBe(true);
    const reasons = s.failures.map((f: { reason: string }) => f.reason).join(" | ");
    expect(reasons).toContain("quantity");
    expect(reasons).toContain("was not found");
    expect(reasons).toContain("real date");
    expect(await ordersFor(user.orgId, importId)).toBe(1);
  });

  it("writes each row once, even when the same batch is delivered again", async () => {
    const user = await signUp("Retried");
    await seedSales(user.orgId);
    const tenant = await tenantFor(user.userId, user.orgId);
    const { customer, product } = await firstIds(user.orgId);
    const lines = [`${customer},${product},3,2026-12-02`, `${customer},${product},4,2026-12-03`];
    const importId = await insertImport(user.orgId, user.userId, lines.length);
    const body = batchBody(importId, tenant, rowsOf(lines));

    await consume(IMPORT_QUEUE, [body]);
    expect(await ordersFor(user.orgId, importId)).toBe(2);

    // Delivered again after a lost acknowledgement: nothing new is written.
    const again = await consume(IMPORT_QUEUE, [body]);
    expect(again.retryMessages).toHaveLength(0);
    expect(await ordersFor(user.orgId, importId)).toBe(2);
  });

  it("stops the whole import when the person who started it is no longer a member", async () => {
    const user = await signUp("Removed");
    await seedSales(user.orgId);
    const tenant = await tenantFor(user.userId, user.orgId);
    const { customer, product } = await firstIds(user.orgId);
    const lines = [`${customer},${product},1,2026-12-04`, `${customer},${product},2,2026-12-05`];
    const importId = await insertImport(user.orgId, user.userId, lines.length);

    // Removed from the company after the import started, before its batch runs.
    await env.DB.prepare(`DELETE FROM member WHERE userId = ? AND organizationId = ?`).bind(user.userId, user.orgId).run();

    await consume(IMPORT_QUEUE, [batchBody(importId, tenant, rowsOf(lines))]);
    expect((await importRow(user.orgId, importId)).refused_reason).toContain("no longer a member");
    expect(await ordersFor(user.orgId, importId)).toBe(0);

    // A later batch of the same import is refused too.
    await consume(IMPORT_QUEUE, [batchBody(importId, tenant, rowsOf(lines))]);
    expect(await ordersFor(user.orgId, importId)).toBe(0);
  });

  it("marks the rows of a dead-letter batch failed, so the import still finishes", async () => {
    const user = await signUp("Stuck");
    await seedSales(user.orgId);
    const tenant = await tenantFor(user.userId, user.orgId);
    const { customer, product } = await firstIds(user.orgId);
    const lines = [`${customer},${product},1,2026-12-06`, `${customer},${product},1,2026-12-07`];
    const importId = await insertImport(user.orgId, user.userId, lines.length);

    await consume(IMPORT_DLQ, [batchBody(importId, tenant, rowsOf(lines))]);

    const status = await callTool(tenant, "get_import_status", { import_id: importId });
    const s = status.result.structuredContent;
    expect(s.finished).toBe(true);
    expect(s.failed).toBe(2);
    expect(s.failures[0].reason).toContain("set aside");
    expect(await ordersFor(user.orgId, importId)).toBe(0);
  });

  it("never lets one company write into or read another company's import", async () => {
    const owner = await signUp("Owner");
    await seedSales(owner.orgId);
    const ownerTenant = await tenantFor(owner.userId, owner.orgId);
    const other = await signUp("Stranger");
    await seedSales(other.orgId);
    const otherTenant = await tenantFor(other.userId, other.orgId);
    const { customer, product } = await firstIds(owner.orgId);

    const lines = [`${customer},${product},1,2026-12-08`];
    const importId = await insertImport(owner.orgId, owner.userId, 1);

    // The other company's token, carrying this import's ID: the consumer finds no such import there.
    await consume(IMPORT_QUEUE, [batchBody(importId, otherTenant, rowsOf(lines))]);
    expect(await ordersFor(owner.orgId, importId)).toBe(0);

    // The other company can't read it either.
    const peek = await callTool(otherTenant, "get_import_status", { import_id: importId });
    expect(isError(peek)).toBe(true);

    // And the owner still can, as their own import.
    const mine = await callTool(ownerTenant, "get_import_status", { import_id: importId });
    expect(mine.result.structuredContent.total_rows).toBe(1);
  });

  it("refuses a CSV with the wrong header, no rows, or more rows than the limit", async () => {
    expect(splitCsv("customer,product,qty,date\n1,1,1,2026-01-01").ok).toBe(false);
    expect(splitCsv(CSV_HEADER).ok).toBe(false);
    const tooMany = [CSV_HEADER, ...Array.from({ length: MAX_IMPORT_ROWS + 1 }, () => "1,1,1,2026-01-01")].join("\n");
    expect(splitCsv(tooMany).ok).toBe(false);
    const fine = [CSV_HEADER, ...Array.from({ length: MAX_IMPORT_ROWS }, () => "1,1,1,2026-01-01")].join("\n");
    expect(splitCsv(fine).ok).toBe(true);
  });

  it("checks each row's values before any write", () => {
    expect(parseRow("1,2,3,2026-01-01").ok).toBe(true);
    expect(parseRow("1,2,3").ok).toBe(false);
    expect(parseRow("1,2,10001,2026-01-01").ok).toBe(false);
    expect(parseRow("1,2,3,01/02/2026").ok).toBe(false);
    expect(BATCH_SIZE).toBe(50);
  });
});
