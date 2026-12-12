import { confirmGate } from "./confirm";
import { env, tracing } from "cloudflare:workers";
import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { forTenant } from "./db";
import { BATCH_SIZE, MAX_CSV_CHARS, batchBody, splitCsv, type ImportBatch } from "./imports";
import { getTenant, tenantLogContext } from "./tenant";

// A recoverable error: the model reads the text and can fix its next call.
function toolError(message: string) {
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

const BulkImportInput = z.object({
  csv: z
    .string()
    .min(1)
    .max(MAX_CSV_CHARS)
    .describe(
      "The orders as CSV text. The first line must be exactly customer_id,product_id,quantity,order_date. " +
        "Each row is one order with one product, for example 97,97,12,2026-12-01. Up to 500 rows. No quoted fields or commas inside values.",
    ),
});

const ImportStarted = z.object({
  import_id: z.number(),
  rows_queued: z.number(),
  batches: z.number(),
});

const ImportStatus = z.object({
  import_id: z.number(),
  total_rows: z.number(),
  done: z.number(),
  failed: z.number(),
  finished: z.boolean().describe("True when every row is done or failed, or the import was stopped"),
  refused_reason: z.string().nullable(),
  failures: z.array(z.object({ row_no: z.number(), reason: z.string() })).describe("Up to 20 failed rows, with reasons"),
  more_failures: z.number().describe("Failed rows not listed above"),
});

const StatusInput = z.object({
  import_id: z.number().int().positive().describe("The import ID that bulk_import_orders returned"),
});

export function registerImportTools(server: McpServer): void {
  server.registerTool(
    "bulk_import_orders",
    {
      title: "Import orders from CSV",
      description:
        "Start a background import of many orders from CSV text. It checks the header and the row limit, then queues the rows and " +
        "returns an import ID straight away. Rows are written in the background, so use get_import_status with that ID to see progress " +
        "and any rows that failed, and why. Each row is one order with one product. Rows that are wrong are not written and are reported.",
      inputSchema: BulkImportInput,
      outputSchema: ImportStarted,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ csv }, ctx: ServerContext) => {
      const tenant = getTenant(ctx);
      const gate = await confirmGate(ctx, { tool: "bulk_import_orders", args: { csv }, message: "Import the orders in this CSV? Every valid row becomes an order.", typeToConfirm: "IMPORT" });
      if (!gate.ok) return gate.result;
      const checked = splitCsv(csv);
      if (!checked.ok) return toolError(checked.error);

      const rows = checked.lines.map((line, i) => ({ row_no: i + 1, line }));
      const chunks: (typeof rows)[] = [];
      for (let i = 0; i < rows.length; i += BATCH_SIZE) chunks.push(rows.slice(i, i + BATCH_SIZE));

      try {
        // The import row and its queue messages are written together. If sending fails,
        // the transaction rolls back, so no import is left waiting for rows that never came.
        const importId = await forTenant(ctx, async (db) => {
          const { rows: [created] } = await db.query<{ import_id: number }>(
            `INSERT INTO imports (org_id, started_by, total_rows) VALUES ($1, $2, $3) RETURNING import_id::int AS import_id`,
            [tenant.orgId, tenant.userId, rows.length],
          );
          const id = created.import_id;
          const queue = env.ORDER_IMPORTS as Queue<ImportBatch>;
          // Step 17: a span for the queue send, so a trace shows how long handing the batches over took.
          await tracing.enterSpan("queue.send.import_batches", () =>
            queue.sendBatch(chunks.map((chunk) => ({ body: batchBody(id, tenant, chunk) }))),
          );
          return id;
        });

        const text =
          `Import ${importId} started: ${rows.length} row(s) in ${chunks.length} batch(es), being written in the background. ` +
          `Check it with get_import_status and import_id ${importId}.`;
        return {
          content: [{ type: "text" as const, text }],
          structuredContent: { import_id: importId, rows_queued: rows.length, batches: chunks.length },
        };
      } catch {
        // Keep database and queue messages out of logs; they can include row values.
        console.error("Starting an import failed", tenantLogContext(tenant));
        return toolError("The import could not be started, so nothing was queued. Try again in a moment.");
      }
    },
  );

  server.registerTool(
    "get_import_status",
    {
      title: "Check an order import",
      description:
        "Show progress for one of the signed-in user's order imports: how many rows are done, how many failed and why, and whether " +
        "the import has finished. Use it after bulk_import_orders, and again until finished is true. Only the imports this user started are shown.",
      inputSchema: StatusInput,
      outputSchema: ImportStatus,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ import_id }, ctx: ServerContext) => {
      const tenant = getTenant(ctx);
      return forTenant(ctx, async (db) => {
        // Scoped to the company (RLS) and to the user who started it.
        const { rows: [imp] } = await db.query<{ total_rows: number; refused_reason: string | null; done: number; failed: number }>(
          `SELECT i.total_rows,
                  i.refused_reason,
                  (SELECT count(*) FROM import_rows r WHERE r.org_id = i.org_id AND r.import_id = i.import_id AND r.status = 'done')::int AS done,
                  (SELECT count(*) FROM import_rows r WHERE r.org_id = i.org_id AND r.import_id = i.import_id AND r.status = 'failed')::int AS failed
             FROM imports i
            WHERE i.org_id = $1 AND i.import_id = $2 AND i.started_by = $3`,
          [tenant.orgId, import_id, tenant.userId],
        );
        if (!imp) return toolError(`No import ${import_id} was started by you in your company. Check the import ID.`);

        const failures = await db.query<{ row_no: number; reason: string }>(
          `SELECT row_no, reason FROM import_rows
            WHERE org_id = $1 AND import_id = $2 AND status = 'failed'
            ORDER BY row_no LIMIT 20`,
          [tenant.orgId, import_id],
        );
        const finished = imp.refused_reason !== null || imp.done + imp.failed >= imp.total_rows;
        const structured = {
          import_id,
          total_rows: imp.total_rows,
          done: imp.done,
          failed: imp.failed,
          finished,
          refused_reason: imp.refused_reason,
          failures: failures.rows,
          more_failures: Math.max(0, imp.failed - failures.rows.length),
        };
        const lines = [
          `Import ${import_id}: ${imp.done} of ${imp.total_rows} row(s) done, ${imp.failed} failed. ${finished ? "Finished." : "Still running."}`,
          ...(imp.refused_reason ? [`Stopped: ${imp.refused_reason}`] : []),
          ...failures.rows.map((f) => `- row ${f.row_no}: ${f.reason}`),
          ...(structured.more_failures ? [`...and ${structured.more_failures} more failed row(s).`] : []),
        ];
        return { content: [{ type: "text" as const, text: lines.join("\n") }], structuredContent: structured };
      });
    },
  );
}
