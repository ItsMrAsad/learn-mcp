import { describe, expect, it } from "vitest";
import casesFile from "../evals/cases.json";
import { rpcAs, signUp, tenantFor } from "./helpers";

// Keeps the eval set honest against the server it tests. A renamed tool or a
// dropped argument fails here, before anyone spends API credits on the eval run.

type Case = {
  id: number;
  persona: "manager" | "staff";
  prompt: string;
  tool: string;
  args: Record<string, unknown>;
  widget: "sales" | "orders" | "form" | "task" | "none";
  connector?: boolean;
};
type LiveTool = { name: string; inputSchema: { properties?: Record<string, unknown> }; annotations?: { readOnlyHint?: boolean } };

const cases = casesFile.cases as Case[];

// The tools that open a widget. Kept here so a case can't claim a widget the tool does not show.
const WIDGET_TOOLS: Record<string, Case["widget"]> = {
  get_sales_summary: "sales",
  list_orders: "orders",
  open_order_form: "form",
  get_report_status: "task",
  generate_sales_report: "task",
};

// The tools the server really has right now, read from tools/list.
async function liveTools(): Promise<Map<string, LiveTool>> {
  const u = await signUp("EvalChecker");
  const tenant = await tenantFor(u.userId, u.orgId);
  const listed = (await rpcAs(tenant, "tools/list", {})).result.tools as LiveTool[];
  return new Map(listed.map((t) => [t.name, t]));
}

describe("the eval set (evals/cases.json)", () => {
  it("has 30 cases with unique ids, a real prompt, a known persona and a known widget", () => {
    expect(cases).toHaveLength(30);
    expect(new Set(cases.map((c) => c.id)).size).toBe(30);
    for (const c of cases) {
      expect(c.prompt.length).toBeGreaterThan(10);
      expect(["manager", "staff"]).toContain(c.persona);
      expect(["sales", "orders", "form", "task", "none"]).toContain(c.widget);
    }
  });

  it("names only tools the server really has", async () => {
    const tools = await liveTools();
    const missing = cases.filter((c) => !tools.has(c.tool)).map((c) => `${c.id}: ${c.tool}`);
    expect(missing).toEqual([]);
  });

  it("expects only arguments that the tool really takes", async () => {
    const tools = await liveTools();
    const unknown = cases.flatMap((c) =>
      Object.keys(c.args)
        .filter((key) => !(key in (tools.get(c.tool)?.inputSchema.properties ?? {})))
        .map((key) => `${c.id}: ${c.tool}.${key}`),
    );
    expect(unknown).toEqual([]);
  });

  it("expects a widget only where the tool really opens one", () => {
    const wrong = cases
      .filter((c) => (WIDGET_TOOLS[c.tool] ?? "none") !== c.widget)
      .map((c) => `${c.id}: ${c.tool} expects ${c.widget}`);
    expect(wrong).toEqual([]);
  });

  it("sends through the connector only read-only tools, and keeps that run short", async () => {
    const tools = await liveTools();
    const writes = cases
      .filter((c) => c.connector && tools.get(c.tool)?.annotations?.readOnlyHint !== true)
      .map((c) => `${c.id}: ${c.tool}`);
    expect(writes).toEqual([]);
    expect(cases.filter((c) => c.connector).length).toBeLessThanOrEqual(12);
  });
});
