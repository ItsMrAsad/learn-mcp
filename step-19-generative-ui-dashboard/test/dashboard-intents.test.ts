import { describe, expect, it } from "vitest";
import intentsFile from "../evals/dashboard-intents.json";
import { widgetUris } from "../src/widget-resources";
import { rpcAs, signUp, tenantFor } from "./helpers";

// Keeps the 20 intent prompts honest against the server they test. A renamed tool,
// or a tool that opens a different widget, fails here before anyone runs the prompts
// in Claude or ChatGPT. Whether a client really picks these tools is checked by hand.

type Intent = { id: number; intent: string; prompt: string; tools: string[]; widgets: string[] };
type Listed = { name: string; annotations?: { readOnlyHint?: boolean }; _meta?: { ui?: { resourceUri?: string } } };

// The widget names used in the JSON file, and the URI the server gives each one.
const WIDGET_URIS: Record<string, string> = {
  kpis: widgetUris.kpis,
  sales: widgetUris.sales,
  orders: widgetUris.orders,
  "order-form": widgetUris.form,
  "task-status": widgetUris.task,
  none: "none",
};

const intents = intentsFile.intents as Intent[];

async function listedTools(): Promise<Map<string, Listed>> {
  const user = await signUp("IntentChecker");
  const tenant = await tenantFor(user.userId, user.orgId);
  const listed = (await rpcAs(tenant, "tools/list", {})).result.tools as Listed[];
  return new Map(listed.map((tool) => [tool.name, tool]));
}

describe("the dashboard intents (evals/dashboard-intents.json)", () => {
  it("has 20 prompts: two for each of ten intents, with unique ids", () => {
    expect(intents).toHaveLength(20);
    expect(new Set(intents.map((i) => i.id)).size).toBe(20);
    expect(new Set(intents.map((i) => i.intent)).size).toBe(10);
    for (const i of intents) {
      expect(i.prompt.length).toBeGreaterThan(10);
      expect(i.tools.length).toBe(i.widgets.length);
      for (const widget of i.widgets) expect(Object.keys(WIDGET_URIS)).toContain(widget);
    }
  });

  it("names only tools the server really has", async () => {
    const tools = await listedTools();
    const missing = intents.flatMap((i) => i.tools.filter((tool) => !tools.has(tool)).map((tool) => `${i.id}: ${tool}`));
    expect(missing).toEqual([]);
  });

  it("expects each tool to open the widget the intent lists, and text answers to open none", async () => {
    const tools = await listedTools();
    const wrong = intents.flatMap((i) =>
      i.tools.map((tool, index) => {
        const expected = WIDGET_URIS[i.widgets[index]];
        const actual = tools.get(tool)?._meta?.ui?.resourceUri ?? "none";
        return actual === expected ? null : `${i.id}: ${tool} opens ${actual}, expected ${expected}`;
      }),
    ).filter((line): line is string => line !== null);
    expect(wrong).toEqual([]);
  });

  it("uses only read-only tools, because the eval must never change data", async () => {
    const tools = await listedTools();
    const writes = intents.flatMap((i) => i.tools.filter((tool) => tools.get(tool)?.annotations?.readOnlyHint !== true).map((tool) => `${i.id}: ${tool}`));
    expect(writes).toEqual([]);
  });
});
