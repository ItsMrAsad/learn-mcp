import { confirmGate } from "./confirm";
import { exports as workerExports } from "cloudflare:workers";
import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { forTenant } from "./db";
import { BadInput, createOrder } from "./orders";
import { CreatedOrder } from "./order-schemas";
import { getTenant, tenantLogContext, tenantObjectName, type Tenant } from "./tenant";
import { DRAFT_TTL_MS, MAX_DRAFT_LINES, MAX_WRITES_PER_MINUTE, type UserState } from "./user-state";

// The draft lives in the signed-in user's UserState object, so one user's draft
// is never visible to another user or company. The name comes from the verified
// token (org:<orgId>:user:<userId>), never from tool input.
export function userState(tenant: Tenant) {
  // The generated types don't see this Worker's own exports yet, so we name the
  // namespace type here. At runtime it is the class cloudflare.config.ts declares.
  const namespace = workerExports.UserState as unknown as DurableObjectNamespace<UserState> | undefined;
  if (!namespace) throw new Error("UserState is not declared in cloudflare.config.ts");
  return namespace.get(namespace.idFromName(tenantObjectName(tenant)));
}

// A recoverable error: the model reads the text and can fix its next call.
function toolError(message: string) {
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

const ProductLine = z.object({
  product_id: z.number().int().positive().describe("The product to add"),
  quantity: z.number().int().min(1).max(10_000).describe("How many units to add, 1 to 10,000"),
});

const AddToDraftInput = z.object({
  customer_id: z.number().int().positive().describe("The customer the order is for. Every line of one draft is for the same customer"),
  ...ProductLine.shape,
});

// Tools with no arguments still take an empty, strict object, as the repo convention asks.
const NoInput = z.object({});

const DraftView = z.object({
  customer_id: z.number().nullable(),
  lines: z.array(ProductLine),
  expires_at: z.string().nullable().describe("When the draft is dropped if nobody changes it"),
});

/** Checks the per-user write limit first. Returns a tool error when the limit is spent. */
export async function checkWriteLimit(tenant: Tenant) {
  const slot = await userState(tenant).takeWriteSlot();
  if (!slot.ok) {
    return toolError(
      `Too many changes in the last minute (the limit is ${MAX_WRITES_PER_MINUTE}). ` +
        `Wait ${slot.retry_after_seconds} seconds, then try again. Reading the draft with view_draft is not limited.`,
    );
  }
  return null;
}

export function registerDraftTools(server: McpServer): void {
  server.registerTool(
    "add_to_draft",
    {
      title: "Add a product to the draft order",
      description:
        "Add units of one product to the signed-in user's draft order, for one customer. The draft is kept between messages " +
        "until it is submitted or cleared, and is dropped after a day with no changes. Adding a product that is already on " +
        `the draft raises its quantity. A draft holds at most ${MAX_DRAFT_LINES} products. Nothing is saved as an order yet.`,
      inputSchema: AddToDraftInput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (input, ctx: ServerContext) => {
      const tenant = getTenant(ctx);
      const limited = await checkWriteLimit(tenant);
      if (limited) return limited;
      const result = await userState(tenant).addLine(input.customer_id, { product_id: input.product_id, quantity: input.quantity });
      if ("error" in result) return toolError(result.error);
      const lines = result.draft.lines.map((l) => `- product ${l.product_id} x ${l.quantity}`).join("\n");
      return {
        content: [{ type: "text" as const, text: `Draft for customer ${result.draft.customer_id}:\n${lines}\nNot saved as an order yet. Call submit_draft to save it.` }],
      };
    },
  );

  server.registerTool(
    "view_draft",
    {
      title: "View the draft order",
      description: "Show the signed-in user's draft order: its customer, its product lines, and when it expires. Reading the draft changes nothing.",
      inputSchema: NoInput,
      outputSchema: DraftView,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (_input, ctx: ServerContext) => {
      const tenant = getTenant(ctx);
      const draft = await userState(tenant).getDraft();
      const structured = draft
        ? {
            customer_id: draft.customer_id,
            lines: draft.lines,
            expires_at: new Date(draft.updated_at + DRAFT_TTL_MS).toISOString(),
          }
        : { customer_id: null, lines: [], expires_at: null };
      const text = draft
        ? `Draft for customer ${draft.customer_id}, ${draft.lines.length} product line(s). Expires ${structured.expires_at}.`
        : "There is no draft order. Use add_to_draft to start one.";
      return { content: [{ type: "text" as const, text }], structuredContent: structured };
    },
  );

  server.registerTool(
    "clear_draft",
    {
      title: "Clear the draft order",
      description: "Throw away the signed-in user's draft order. Nothing is saved, and the draft's lines cannot be recovered afterwards.",
      inputSchema: NoInput,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (_input, ctx: ServerContext) => {
      const tenant = getTenant(ctx);
      const gate = await confirmGate(ctx, { tool: "clear_draft", args: {}, message: "Throw away the draft order? Its lines cannot be recovered.", typeToConfirm: "CLEAR" });
      if (!gate.ok) return gate.result;
      const limited = await checkWriteLimit(tenant);
      if (limited) return limited;
      await userState(tenant).clearDraft();
      return { content: [{ type: "text" as const, text: "The draft order is cleared." }] };
    },
  );

  server.registerTool(
    "submit_draft",
    {
      title: "Submit the draft order",
      description:
        "Save the signed-in user's draft as an order for its customer, using the same rules as create_order, then clear the draft. " +
        "If the order cannot be saved, the draft is kept so the user can fix it and submit again. Confirm the lines with the user before calling this.",
      inputSchema: NoInput,
      outputSchema: CreatedOrder,
      // Submitting twice can create two orders if the first reply is lost, so it is not idempotent.
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (_input, ctx: ServerContext) => {
      const tenant = getTenant(ctx);
      const limited = await checkWriteLimit(tenant);
      if (limited) return limited;
      const state = userState(tenant);
      const draft = await state.getDraft();
      if (!draft) return toolError("There is no draft to submit. Add products with add_to_draft first.");
      try {
        const order = await forTenant(ctx, (db) =>
          createOrder(db, tenant.orgId, { customer_id: draft.customer_id, items: draft.lines }),
        );
        // Clear only the draft we saved. If a line was added during the save, keep it.
        await state.clearDraftIfUnchanged(draft.updated_at);
        const text =
          `Created order ${order.order_ref} (#${order.order_id}) for ${order.customer} on ${order.order_date}:\n` +
          order.lines.map((l) => `- ${l.quantity} x ${l.product}`).join("\n") +
          `\nTotal: ${order.total}`;
        return { content: [{ type: "text" as const, text }], structuredContent: order };
      } catch (error) {
        if (error instanceof BadInput) return toolError(`${error.message} The draft is kept, so you can change it and submit again.`);
        // Keep database text, which can include row values, out of logs.
        console.error("Submitting a draft failed", tenantLogContext(tenant));
        return toolError("The order could not be saved, so the draft is kept. Try submit_draft again shortly.");
      }
    },
  );
}
