import { env } from "cloudflare:workers";
import { createMcpHandler } from "agents/mcp/server";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  Note,
  NoteId,
  NoteInput,
  NoteSummary,
  Tag,
  createNote,
  deleteNote,
  getNote,
  listNotes,
} from "./notes";

// A recoverable error: the model reads the text and can fix its next call.
function toolError(message: string) {
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

const notFound = (id: string) =>
  toolError(`No note has the id "${id}". Call list_notes to see the notes and their ids, then try again.`);

// Builds a fresh MCP server for ONE request. Nothing about a request is kept
// between calls: the notes themselves live in Workers KV (env.NOTES).
function buildServer(): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-02", version: "0.2.0" });
  const kv = env.NOTES;

  server.registerTool(
    "list_notes",
    {
      title: "List notes",
      description:
        "List the sales notes, showing each note's id, title, tags and date (not the text). " +
        "Use this first when the user asks what notes exist, or to find a note's id before reading or deleting it. " +
        "Optionally filter by one tag.",
      inputSchema: z.object({
        tag: Tag.optional().describe('Only show notes with this tag, for example "follow-up"'),
        limit: z.number().int().min(1).max(50).default(20).describe("How many notes to return, 1 to 50"),
        cursor: z.string().max(1000).optional().describe("Pass nextCursor from the previous call to get the next page"),
      }),
      outputSchema: z.object({ notes: z.array(NoteSummary), nextCursor: z.string().nullable() }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ tag, limit, cursor }) => {
      const result = await listNotes(kv, { tag, limit, cursor });
      const lines = result.notes.map((n) => `- ${n.title} (${n.id})${n.tags.length ? ` [${n.tags.join(", ")}]` : ""}`);
      const text =
        result.notes.length === 0
          ? tag
            ? `No notes have the tag "${tag}".`
            : "There are no notes yet."
          : `${result.notes.length} note(s):\n${lines.join("\n")}${result.nextCursor ? "\nMore notes exist: call again with nextCursor." : ""}`;
      return { content: [{ type: "text", text }], structuredContent: result };
    },
  );

  server.registerTool(
    "get_note",
    {
      title: "Read a note",
      description:
        "Read one sales note in full, including its text. Use this when the user wants to see what a note says. " +
        "Needs the note's id: call list_notes first if you don't have it.",
      inputSchema: z.object({ id: NoteId }),
      outputSchema: Note,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ id }) => {
      const note = await getNote(kv, id);
      if (!note) return notFound(id);
      return {
        content: [{ type: "text", text: `${note.title}\n\n${note.body}` }],
        structuredContent: note,
      };
    },
  );

  server.registerTool(
    "create_note",
    {
      title: "Save a new note",
      description:
        "Save a new sales note with a title, text and optional tags. Use this when the user asks you to write down, " +
        "save or remember something, such as what a customer said on a call. Returns the new note's id.",
      inputSchema: NoteInput,
      outputSchema: Note,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (input) => {
      const note = await createNote(kv, input);
      return {
        content: [{ type: "text", text: `Saved "${note.title}" as ${note.id}.` }],
        structuredContent: note,
      };
    },
  );

  server.registerTool(
    "delete_note",
    {
      title: "Delete a note",
      description:
        "Permanently delete one sales note. Only use this when the user clearly asks to delete or remove a note. " +
        "It can't be undone. Needs the note's id: call list_notes first if you don't have it.",
      inputSchema: z.object({ id: NoteId }),
      outputSchema: z.object({ deleted: z.literal(true), id: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ id }) => {
      const deleted = await deleteNote(kv, id);
      if (!deleted) return notFound(id);
      return {
        content: [{ type: "text", text: `Deleted note ${id}.` }],
        structuredContent: { deleted: true as const, id },
      };
    },
  );

  return server;
}

// Created once when the Worker starts. It holds no request data.
const mcpHandler = createMcpHandler(buildServer, { route: "/mcp" });

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/mcp") {
      return mcpHandler(request, env, ctx);
    }
    return new Response("learn-mcp-step-02: the MCP endpoint is /mcp", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
