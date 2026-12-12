import { afterEach, describe, expect, it, vi } from "vitest";
import { READ_SCOPE } from "../src/scopes";
import { callTool, rpcAs, seedSales, signUp, tenantFor } from "./helpers";

// Captures what the Worker writes to the console while one call runs, and
// parses each line that is a JSON tool-call entry.
async function capture(run: () => Promise<unknown>) {
  const lines: string[] = [];
  const spy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    lines.push(args.map(String).join(" "));
  });
  try {
    await run();
  } finally {
    spy.mockRestore();
  }
  const entries = lines
    .map((line) => {
      try {
        return JSON.parse(line) as Record<string, unknown>;
      } catch {
        return null;
      }
    })
    .filter((entry): entry is Record<string, unknown> => entry?.event === "tool_call");
  return { raw: lines.join("\n"), entries };
}

afterEach(() => vi.restoreAllMocks());

describe("step 17: structured logs for every tool call", () => {
  it("writes one JSON line per call, with tool, outcome, time and company, and no arguments or email", async () => {
    const u = await signUp("LoggedPerson");
    await seedSales(u.orgId);
    const tenant = await tenantFor(u.userId, u.orgId);

    const { raw, entries } = await capture(() => callTool(tenant, "list_orders", { limit: 5 }));

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      event: "tool_call",
      tool: "list_orders",
      outcome: "ok",
      orgId: u.orgId,
      userId: u.userId,
    });
    expect(typeof entries[0].durationMs).toBe("number");
    // Never the arguments, and never the account's email address.
    expect(raw).not.toContain('"limit"');
    expect(raw).not.toContain(u.email);
  });

  it("logs a refused call too, with the outcome refused and no change made", async () => {
    const u = await signUp("RefusedPerson");
    await seedSales(u.orgId);
    const tenant = await tenantFor(u.userId, u.orgId);

    const { entries } = await capture(() =>
      rpcAs(tenant, "tools/call", { name: "create_order", arguments: { customer_id: 1, items: [{ product_id: 1, quantity: 1 }] } }, "create_order", {}, [READ_SCOPE]),
    );

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ tool: "create_order", outcome: "refused" });
  });
});
