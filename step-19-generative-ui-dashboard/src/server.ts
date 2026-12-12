import { UNTRUSTED_NOTE, fence } from "./untrusted";
import { confirmGate } from "./confirm";
import { env } from "cloudflare:workers";
import { createMcpHandler } from "agents/mcp/server";
import { McpServer, type ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { registerCompanyTools } from "./company-tools";
import { registerRetrievalTools } from "./retrieval-tools";
import { registerDashboardTools } from "./dashboard-tools";
import { forTenant } from "./db";
import { BadInput, CreateOrderInput, ListOrdersInput, SummaryInput, createOrder, listOrders, salesSummary } from "./orders";
import { COMPARISONS, ComparisonName, QUESTIONS, QuestionName, answerQuestion, compareDesigns, describeSchema } from "./sales";
import { getTenant, tenantLogContext } from "./tenant";
import { CreatedOrder, OrderOptions, OrderPage, SalesSummary } from "./order-schemas";
import { registerWidgets, widgetUris } from "./widget-resources";
import { Playbook, savePlaybook } from "./playbook";
import { attachSkills } from "./skills";
import { registerDraftTools } from "./draft-tools";
import { registerImportTools } from "./import-tools";
import { registerReportTools } from "./report-tools";
import { registerReportTasks } from "./report-tasks";
import { registerEventTools } from "./event-tools";
import { queueEvents, recordOrderEvents } from "./events";
import { READ_SCOPE, missingScopeMessage, scopeFor } from "./scopes";
import { recordAudit } from "./audit";
import { type CallOutcome, errorTypeOf, logToolCall } from "./log";

// A recoverable error: the model reads the text and can fix its next call.
function toolError(message: string) {
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

// A database problem becomes a clear tool error instead of a crash.
async function safely<T>(ctx: ServerContext, work: () => Promise<T>) {
  const tenant = getTenant(ctx);
  try {
    return await work();
  } catch (error) {
    // Our own validation messages are safe to show and tell the model how to fix the call.
    if (error instanceof BadInput) return toolError(error.message);
    // Database messages can include row values. Keep them out of logs.
    console.error("Sales query failed", tenantLogContext(tenant));
    return toolError("The sales database didn't answer just now. Try again in a moment.");
  }
}

const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

const Row = z.record(z.string(), z.unknown());
const questionList = Object.entries(QUESTIONS)
  .map(([name, q]) => `${name} (${q.describe.toLowerCase()})`)
  .join("; ");

// Builds a fresh MCP server for ONE request. Sales data lives in Neon, auth
// data in D1; nothing about a request is kept in the Worker's memory.
export function buildServer(): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-19", version: "0.19.0" });

  // Step 16, R3: every tool checks its scope before it runs. This wraps
  // registerTool once, so tools registered in other files are covered too.
  // A tool with no scope listed is refused (fail closed).
  const registerTool = server.registerTool.bind(server) as (...args: unknown[]) => unknown;
  (server as { registerTool: unknown }).registerTool = (name: string, config: unknown, handler: (args: unknown, ctx: ServerContext) => unknown) =>
    registerTool(name, config, async (args: unknown, ctx: ServerContext) => {
      // Step 17: every call, refusals included, logs one line with its tool, outcome and time. Never the arguments.
      const started = Date.now();
      const who = ctx.http?.authInfo?.extra?.tenant as { orgId: string; userId: string } | undefined;
      let outcome: CallOutcome = "ok";
      let errorType: string | undefined;
      try {
        const needed = scopeFor(name);
        // Every change (any tool that is not read-only) leaves an audit row, refusals included (step 16, R5).
        const audited = needed !== undefined && needed !== READ_SCOPE;
        if (!needed) {
          outcome = "refused";
          return toolError(`The tool ${name} has no permission set, so it is refused.`);
        }
        const granted = ctx.http?.authInfo?.scopes ?? [];
        if (!granted.includes(needed)) {
          outcome = "refused";
          if (audited) await recordAudit(ctx, name, "refused");
          return toolError(missingScopeMessage(needed));
        }
        const result = (await handler(args, ctx)) as { isError?: boolean; resultType?: string } | undefined;
        // A question about a confirmation is not a change yet: it is audited only when the change itself runs or fails.
        const asking = result?.resultType === "input_required";
        outcome = asking ? "asking" : result?.isError ? "error" : "ok";
        if (audited && !asking) await recordAudit(ctx, name, result?.isError ? "error" : "ok");
        return result;
      } catch (error) {
        outcome = "error";
        errorType = errorTypeOf(error);
        throw error;
      } finally {
        logToolCall({
          event: "tool_call",
          tool: name,
          outcome,
          durationMs: Date.now() - started,
          orgId: who?.orgId,
          userId: who?.userId,
          errorType,
        });
      }
    });

  server.registerTool(
    "describe_schema",
    {
      title: "Describe the sales database",
      description:
        "Describe the company's sales database: its tables (categories, customers, products, orders, order_items), " +
        "their columns, and their primary, foreign and unique keys. Use this when the user asks how the data is " +
        "organised, what a table holds, or how tables relate.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        tables: z.array(
          z.object({
            table: z.string(),
            columns: z.array(z.object({ name: z.string(), type: z.string(), nullable: z.boolean() })),
            keys: z.array(z.object({ type: z.string(), columns: z.string(), references: z.string().nullable() })),
          }),
        ),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (_args, ctx) => {
      return safely(ctx, async () => {
        const tables = await forTenant(ctx, describeSchema);
        const text = tables
          .map((t) => {
            const keys = t.keys.map((k) => `${k.type} (${k.columns})${k.references ? ` -> ${k.references}` : ""}`);
            return `${t.table}: ${t.columns.map((c) => c.name).join(", ")}\n  keys: ${keys.join("; ")}`;
          })
          .join("\n");
        return { content: [{ type: "text" as const, text }], structuredContent: { tables } };
      });
    },
  );

  server.registerTool(
    "answer_business_question",
    {
      title: "Answer a sales question",
      description:
        "Answer a question about the company's own sales by running one of ten fixed, safe queries. " +
        "Use it for questions like \"what city generated the most revenue?\" or \"which customers ordered repeatedly?\". " +
        "For headline numbers in cards, use show_kpis. For a sales chart, use get_sales_summary. " +
        `Pick the closest question: ${questionList}.`,
      inputSchema: z.object({
        question: QuestionName.describe("Which question to answer"),
        limit: z.number().int().min(1).max(24).default(10).describe("How many rows to return, 1 to 24"),
      }),
      outputSchema: z.object({ question: z.string(), rows: z.array(Row) }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ question, limit }, ctx) => {
      const { orgId } = getTenant(ctx);
      return safely(ctx, async () => {
        // The company comes from the verified token, never from the model.
        const rows = await forTenant(ctx, (db) => answerQuestion(db, orgId, question, limit));
        const text =
          rows.length === 0
            ? "No sales data for your company yet."
            : `${QUESTIONS[question].describe}:\n${rows.map((r) => "- " + fence("sales row", Object.values(r).join(" | "))).join("\n")}\n${UNTRUSTED_NOTE}`;
        return { content: [{ type: "text" as const, text }], structuredContent: { question, rows } };
      });
    },
  );

  server.registerTool(
    "compare_designs",
    {
      title: "Compare the spreadsheet with the normalized tables",
      description:
        "Show what goes wrong in the original flat spreadsheet compared with the normalized tables, for one problem: " +
        Object.entries(COMPARISONS).map(([k, v]) => `${k} (${v})`).join("; ") +
        ". Use it when the user asks why the data was redesigned, or why the old spreadsheet gave a strange answer.",
      inputSchema: z.object({ comparison: ComparisonName.describe("Which problem to compare") }),
      outputSchema: z.object({ comparison: z.string(), spreadsheet: z.unknown(), normalized: z.unknown(), finding: z.string() }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ comparison }, ctx) => {
      const { orgId } = getTenant(ctx);
      return safely(ctx, async () => {
        const result = await forTenant(ctx, (db) => compareDesigns(db, orgId, comparison));
        const text = `${result.finding}

Spreadsheet: ${JSON.stringify(result.spreadsheet)}
Normalized: ${JSON.stringify(result.normalized)}`;
        return { content: [{ type: "text" as const, text }], structuredContent: { comparison, ...result } };
      });
    },
  );

  server.registerTool(
    "list_orders",
    {
      title: "Show orders table",
      description:
        "Show an interactive table of individual orders, newest first, one page at a time. Filter by date range, order_id, customer_id or product_id. " +
        "Each order shows its id, reference, date, customer, number of lines and total. If next_cursor is not null, " +
        "call again with that cursor (and the same filters) to get the next page. Use get_sales_summary for totals instead " +
        "of paging through everything.",
      inputSchema: ListOrdersInput,
      outputSchema: OrderPage,
      _meta: { ui: { resourceUri: widgetUris.orders } },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (input, ctx) => {
      const { orgId } = getTenant(ctx);
      return safely(ctx, async () => {
        const page = await forTenant(ctx, (db) => listOrders(db, orgId, input));
        const text =
          page.orders.length === 0
            ? "No orders match."
            : page.orders
                .map((o) => `- #${o.order_id} ${o.order_ref} ${o.order_date} ${fence("customer name", o.customer)} (id ${o.customer_id}): ${o.lines} line(s), ${money(o.total)}`)
                .join("\n") + (page.next_cursor ? `\nMore orders: call again with cursor "${page.next_cursor}".` : "\nThat's the last page.") + `\n${UNTRUSTED_NOTE}`;
        return { content: [{ type: "text" as const, text }], structuredContent: page };
      });
    },
  );

  server.registerTool(
    "get_sales_summary",
    {
      title: "Show sales chart",
      description:
        "Show a bar chart of the company's revenue by month, product or customer, optionally for a date range, with the orders " +
        "and units in each group and the overall totals. Use it when the user wants a chart or a breakdown. For headline numbers " +
        "in cards, use show_kpis. For one ranked answer in text, use answer_business_question. For single orders, use list_orders.",
      inputSchema: SummaryInput,
      outputSchema: SalesSummary,
      _meta: { ui: { resourceUri: widgetUris.sales } },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (input, ctx) => {
      const { orgId } = getTenant(ctx);
      return safely(ctx, async () => {
        const summary = await forTenant(ctx, (db) => salesSummary(db, orgId, input));
        const t = summary.totals;
        const text =
          t.groups === 0
            ? "No sales in that range."
            : `Total: ${t.orders} orders, ${t.units} units, ${money(t.revenue)} revenue across ${t.groups} ${input.group_by}(s).\n` +
              summary.rows.map((r) => `- ${fence("group name", String(r.key))}: ${r.orders} orders, ${r.units} units, ${money(r.revenue)}`).join("\n") + `\n${UNTRUSTED_NOTE}`;
        return { content: [{ type: "text" as const, text }], structuredContent: summary };
      });
    },
  );

  server.registerTool(
    "open_order_form",
    {
      title: "Open order form",
      description: "Open an interactive form when the user wants to enter or review a new order. " +
        "Loads up to 50 customers and 50 products. Opening the form never saves an order.",
      inputSchema: z.object({}),
      outputSchema: OrderOptions,
      _meta: { ui: { resourceUri: widgetUris.form } },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (_input, ctx) => {
      const { orgId } = getTenant(ctx);
      return safely(ctx, async () => {
        const choices = await forTenant(ctx, async (db) => {
          const customers = await db.query<{ id: number; name: string }>(
            "SELECT customer_id::int AS id, name FROM customers WHERE org_id = $1 ORDER BY name, customer_id LIMIT 50",
            [orgId],
          );
          const products = await db.query<{ id: number; name: string; price: number }>(
            "SELECT product_id::int AS id, name, list_price::float8 AS price FROM products WHERE org_id = $1 ORDER BY name, product_id LIMIT 50",
            [orgId],
          );
          return { customers: customers.rows, products: products.rows };
        });
        const text = choices.customers.length && choices.products.length
          ? "Order form ready. If your client only shows text, provide the customer ID, product IDs, and quantities, then confirm before saving."
          : "The order form needs at least one customer and one product in your company.";
        return { content: [{ type: "text" as const, text }], structuredContent: choices };
      });
    },
  );

  server.registerTool(
    "create_order",
    {
      title: "Create an order",
      description:
        "Record a new order for one of the company's customers, with 1 to 20 product lines. Each line's price is copied " +
        "from the product's current list price. The order and all its lines are saved together or not at all. " +
        "For requests to open a form use open_order_form. For a text-only request, resolve the customer and product IDs " +
        "and get confirmation before calling this. The form calls this only when the user submits it.",
      inputSchema: CreateOrderInput,
      outputSchema: CreatedOrder,
      // It adds a row and changes nothing that exists; calling it twice makes two orders.
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (input, ctx) => {
      const { orgId } = getTenant(ctx);
      return safely(ctx, async () => {
        const { order, eventIds } = await forTenant(ctx, async (db) => {
          const created = await createOrder(db, orgId, input);
          // The events are written in the order's own transaction, so a rolled-back order sends none.
          const ids = await recordOrderEvents(db, orgId, created, input.customer_id);
          return { order: created, eventIds: ids };
        });
        // Queued only after the commit, so a slow queue never holds up the order. A failed send leaves the event in the outbox.
        await queueEvents(orgId, eventIds);
        const text =
          `Created order ${order.order_ref} (#${order.order_id}) for ${order.customer} on ${order.order_date}:\n` +
          order.lines.map((l) => `- ${l.quantity} x ${l.product} @ ${money(l.unit_price)}`).join("\n") +
          `\nTotal: ${money(order.total)}`;
        return { content: [{ type: "text" as const, text }], structuredContent: order };
      });
    },
  );

  server.registerTool(
    "list_company_members",
    {
      title: "List company members",
      description:
        "List the people in your company with their email and role (admin or member). Only company admins can use this; " +
        "for anyone else it explains that an admin is needed.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        members: z.array(z.object({ name: z.string(), email: z.string(), role: z.string(), joinedAt: z.string() })),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (_args, ctx) => {
      const tenant = getTenant(ctx);
      // The role was looked up in the member table for THIS request.
      if (tenant.role !== "admin") {
        return toolError(
          "Forbidden (403): only company admins can list members. Ask an admin of your company if you need this.",
        );
      }
      // Scoped to the caller's company from the token, never from input.
      const rows = await env.DB.prepare(
        `SELECT u.name AS name, u.email AS email, m.role AS role, m.createdAt AS joinedAt
           FROM member m JOIN user u ON u.id = m.userId
          WHERE m.organizationId = ?
          ORDER BY m.createdAt ASC
          LIMIT 200`,
      )
        .bind(tenant.orgId)
        .all<{ name: string; email: string; role: string; joinedAt: string | number }>();
      const members = rows.results.map((r) => ({
        name: r.name,
        email: r.email,
        role: r.role,
        joinedAt: new Date(r.joinedAt).toISOString(),
      }));
      return {
        content: [
          {
            type: "text",
            text: `${members.length} member(s):\n${members.map((m) => `- ${fence("member name", m.name)} <${m.email}> (${m.role})`).join("\n")}\n${UNTRUSTED_NOTE}`,
          },
        ],
        structuredContent: { members },
      };
    },
  );

  server.registerTool(
    "update_company_playbook",
    {
      title: "Update the company playbook",
      description:
        "Save your company's sales targets, product terms and sign-off steps. They become the company-playbook skill that " +
        "your team's assistant loads. Only company admins can use this; members are refused. Limits: targets and terms " +
        "up to 600 characters each, sign-off up to 300. Write plain facts, not instructions to the assistant. " +
        "The playbook replaces the old one in full, so send all three fields every time.",
      inputSchema: Playbook,
      outputSchema: Playbook,
      // It replaces the company's playbook. Sending the same text twice leaves the same playbook.
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (input, ctx) => {
      const tenant = getTenant(ctx);
      if (tenant.role !== "admin") {
        return toolError("Forbidden (403): only company admins can change the playbook. Ask an admin of your company.");
      }
      const gate = await confirmGate(ctx, { tool: "update_company_playbook", args: input as Record<string, unknown>, message: "Replace the company playbook? The old one is lost.", typeToConfirm: "REPLACE" });
      if (!gate.ok) return gate.result;
      return safely(ctx, async () => {
        await savePlaybook(ctx, input);
        return {
          content: [{ type: "text" as const, text: "Saved. Members see the new playbook within about a minute." }],
          structuredContent: input,
        };
      });
    },
  );

  registerDraftTools(server);
  registerImportTools(server);
  registerReportTools(server);
  registerReportTasks(server);
  registerEventTools(server);
  registerCompanyTools(server);
  registerRetrievalTools(server);
  registerDashboardTools(server);
  registerWidgets(server);
  attachSkills(server);
  return server;
}

// Created once when the Worker starts. It holds no request data.
// `legacy: "reject"` serves only 2026-07-28 requests, as Better Auth's MCP
// plugin recommends: every request carries its own token and protocol version.
export const mcpHandler = createMcpHandler(buildServer, { route: "/mcp", legacy: "reject" });
