import { env } from "cloudflare:workers";
import { createMcpHandler } from "agents/mcp/server";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { withDb } from "./db";
import { COMPARISONS, ComparisonName, QUESTIONS, QuestionName, answerQuestion, compareDesigns, describeSchema } from "./sales";
import { getTenant } from "./tenant";

// A recoverable error: the model reads the text and can fix its next call.
function toolError(message: string) {
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

// A database problem becomes a clear tool error instead of a crash.
async function safely<T>(work: () => Promise<T>) {
  try {
    return await work();
  } catch (error) {
    console.error("sales query failed:", (error as Error).message);
    return toolError("The sales database didn't answer just now. Try again in a moment.");
  }
}

const Row = z.record(z.string(), z.unknown());
const questionList = Object.entries(QUESTIONS)
  .map(([name, q]) => `${name} (${q.describe.toLowerCase()})`)
  .join("; ");

// Builds a fresh MCP server for ONE request. Sales data lives in Neon, auth
// data in D1; nothing about a request is kept in the Worker's memory.
export function buildServer(): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-05", version: "0.5.0" });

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
      getTenant(ctx); // signed in, or this fails closed
      return safely(async () => {
        const tables = await withDb((db) => describeSchema(db));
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
        "Use it for questions like \"who bought the most?\", \"what sells best?\" or \"how did each month go?\". " +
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
      return safely(async () => {
        // The company comes from the verified token, never from the model.
        const rows = await withDb((db) => answerQuestion(db, orgId, question, limit));
        const text =
          rows.length === 0
            ? "No sales data for your company yet."
            : `${QUESTIONS[question].describe}:\n${rows.map((r) => "- " + Object.values(r).join(" | ")).join("\n")}`;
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
      return safely(async () => {
        const result = await withDb((db) => compareDesigns(db, orgId, comparison));
        const text = `${result.finding}

Spreadsheet: ${JSON.stringify(result.spreadsheet)}
Normalized: ${JSON.stringify(result.normalized)}`;
        return { content: [{ type: "text" as const, text }], structuredContent: { comparison, ...result } };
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
            text: `${members.length} member(s):\n${members.map((m) => `- ${m.name} <${m.email}> (${m.role})`).join("\n")}`,
          },
        ],
        structuredContent: { members },
      };
    },
  );

  return server;
}

// Created once when the Worker starts. It holds no request data.
// `legacy: "reject"` serves only 2026-07-28 requests, as Better Auth's MCP
// plugin recommends: every request carries its own token and protocol version.
export const mcpHandler = createMcpHandler(buildServer, { route: "/mcp", legacy: "reject" });
