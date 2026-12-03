import { env } from "cloudflare:workers";
import { createMcpHandler } from "agents/mcp/server";
import { McpServer, ResourceNotFoundError, ResourceTemplate } from "@modelcontextprotocol/server";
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
import { getTenant } from "./tenant";

// A recoverable error: the model reads the text and can fix its next call.
function toolError(message: string) {
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

const notFound = (id: string) =>
  toolError(`No note has the id "${id}". Call list_notes to see the notes and their ids, then try again.`);

// Builds a fresh MCP server for ONE request. Nothing about a request is kept
// between calls: the notes themselves live in Workers KV (env.NOTES).
export function buildServer(): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-04", version: "0.3.0" });
  const kv = env.NOTES;

  // RESOURCES: data the user or app chooses to attach to a chat. Each note is
  // one resource at note://{id}; its content is the note's text.
  server.registerResource(
    "note",
    new ResourceTemplate("note://{id}", {
      list: async (ctx) => {
        const { notes } = await listNotes(kv, getTenant(ctx), { limit: 100 });
        return {
          resources: notes.map((n) => ({
            uri: `note://${n.id}`,
            name: n.id,
            title: n.title,
            description: n.tags.length ? `Tags: ${n.tags.join(", ")}` : "No tags",
            mimeType: "text/markdown",
          })),
        };
      },
    }),
    {
      title: "Sales note",
      description: "One of Stockroom's sales notes. Attach it to give the model the note's full text.",
      mimeType: "text/markdown",
    },
    async (uri, variables, ctx) => {
      const id = NoteId.safeParse(Array.isArray(variables.id) ? variables.id[0] : variables.id);
      const note = id.success ? await getNote(kv, getTenant(ctx), id.data) : null;
      if (!note) throw new ResourceNotFoundError(uri.href, `No note at ${uri.href}. List the resources to see the notes.`);
      const tags = note.tags.length ? `\n\nTags: ${note.tags.join(", ")}` : "";
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "text/markdown",
            text: `# ${note.title}\n\n${note.body}${tags}\n\nSaved ${note.createdAt}`,
          },
        ],
      };
    },
  );

  // PROMPTS: a ready-made request the USER picks from a menu. It only writes
  // the opening message; the model then uses the tools and resources.
  server.registerPrompt(
    "summarize_notes",
    {
      title: "Summarize my notes",
      description: "Summarize the sales notes, optionally only those with one tag, as a short weekly update.",
      argsSchema: z.object({
        tag: Tag.optional().describe('Only summarize notes with this tag, for example "follow-up"'),
      }),
    },
    async ({ tag }) => ({
      description: tag ? `Summary of the notes tagged "${tag}"` : "Summary of all notes",
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text:
              `Summarize my Stockroom sales notes${tag ? ` tagged "${tag}"` : ""} as a short weekly update for my manager.\n\n` +
              `1. Call list_notes${tag ? ` with tag "${tag}"` : ""} to find them (follow nextCursor if there are more).\n` +
              "2. Read each one with get_note (or the note://{id} resource if it's attached).\n" +
              "3. Group them by customer, and give one line per customer: what they want and the next step.\n" +
              "4. End with a list of follow-ups that have no date yet.\n\n" +
              "Only use what the notes say. If there are no notes, say so instead of inventing any.",
          },
        },
      ],
    }),
  );

  server.registerTool(
    "list_notes",
    {
      title: "List notes",
      description:
        "List your own sales notes, showing each note's id, title, tags and date (not the text). " +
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
    async ({ tag, limit, cursor }, ctx) => {
      const result = await listNotes(kv, getTenant(ctx), { tag, limit, cursor });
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
    async ({ id }, ctx) => {
      const note = await getNote(kv, getTenant(ctx), id);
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
    async (input, ctx) => {
      const note = await createNote(kv, getTenant(ctx), input);
      // A new note is a new resource, so tell listening clients the list changed.
      mcpHandler.notify.resourcesChanged();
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
    async ({ id }, ctx) => {
      const deleted = await deleteNote(kv, getTenant(ctx), id);
      if (!deleted) return notFound(id);
      mcpHandler.notify.resourcesChanged();
      return {
        content: [{ type: "text", text: `Deleted note ${id}.` }],
        structuredContent: { deleted: true as const, id },
      };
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

// Created once when the Worker starts. It holds no request data. Its notify
// controls publish "list changed" events to clients that hold an open
// subscriptions/listen stream on THIS copy of the Worker. Another copy, in
// another place, has its own streams and won't hear them (see NOTES.md).
// `legacy: "reject"` serves only 2026-07-28 requests, as Better Auth's MCP
// plugin recommends: every request carries its own token and protocol version.
export const mcpHandler = createMcpHandler(buildServer, { route: "/mcp", legacy: "reject" });

