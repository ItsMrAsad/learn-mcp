// A DELIBERATELY BAD tool, kept only to compare with the good ones in
// index.ts. It is never registered on the server, so no client can call it.
// See DESIGN-COMPARISON.md for why each choice here is a mistake.

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

export function registerBadNotesTool(server: McpServer): void {
  server.registerTool(
    // Vague name: "do" what? The model can't tell it apart from other tools.
    "notes",
    {
      // No title, no description: the model must guess what this is for.
      inputSchema: z.object({
        // One loose "action" string instead of separate tools: any value is accepted.
        action: z.string(),
        // Anything at all: no required fields, no limits, no hints.
        data: z.any(), // `any` on purpose, to show what an unchecked input looks like
      }),
      // No annotations: the client can't tell a read from a delete.
    },
    async ({ action, data }) => {
      // Throws instead of returning an error the model can act on.
      if (action !== "list" && action !== "get" && action !== "create" && action !== "delete") {
        throw new Error("bad action");
      }
      // Returns raw JSON with no summary and no structured content.
      return { content: [{ type: "text", text: JSON.stringify({ action, data }) }] };
    },
  );
}
