import { createMcpHandler } from "agents/mcp/server";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// Builds a fresh MCP server for ONE request. The handler below calls this on
// every request, so nothing about one caller can leak into another's answer.
function buildServer(): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-01", version: "0.1.0" });

  server.registerTool(
    "greet",
    {
      title: "Greet someone",
      description:
        "Say hello to a person by name. Use this when the user asks you to greet or welcome someone.",
      inputSchema: z.object({
        name: z.string().trim().min(1).max(100).describe("The person's name, for example \"Asad\""),
      }),
      outputSchema: z.object({ greeting: z.string() }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ name }) => {
      const greeting = `Hello, ${name}! Welcome to Stockroom.`;
      return {
        content: [{ type: "text", text: greeting }],
        structuredContent: { greeting },
      };
    },
  );

  server.registerTool(
    "get_time",
    {
      title: "Get the current time",
      description:
        "Get the current date and time, optionally in an IANA timezone such as \"Asia/Karachi\" or \"Europe/London\". Defaults to UTC.",
      inputSchema: z.object({
        timezone: z
          .string()
          .max(64)
          .optional()
          .describe("An IANA timezone name, for example \"Asia/Karachi\". Leave out for UTC."),
      }),
      outputSchema: z.object({ timezone: z.string(), time: z.string(), iso: z.string() }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ timezone }) => {
      const zone = timezone ?? "UTC";
      const now = new Date();
      let time: string;
      try {
        time = new Intl.DateTimeFormat("en-GB", {
          timeZone: zone,
          dateStyle: "full",
          timeStyle: "long",
        }).format(now);
      } catch {
        // A recoverable error: tell the model what went wrong so it can retry.
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `"${zone}" is not a valid IANA timezone. Try a name like "Asia/Karachi" or "America/New_York".`,
            },
          ],
        };
      }
      const result = { timezone: zone, time, iso: now.toISOString() };
      return {
        content: [{ type: "text", text: `It is ${time} in ${zone}.` }],
        structuredContent: result,
      };
    },
  );

  return server;
}

// The handler is created once, when the Worker starts. It holds no request
// data: it only knows how to build a server per request and serve /mcp.
const mcpHandler = createMcpHandler(buildServer, { route: "/mcp" });

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/mcp") {
      return mcpHandler(request, env, ctx);
    }
    return new Response("learn-mcp-step-01: the MCP endpoint is /mcp", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
