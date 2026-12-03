import { z } from "zod";
import { type Tenant, tenantKey } from "./tenant";

// One schema per shape: it gives the TypeScript type, the runtime check and
// the JSON Schema the model sees.

export const NoteId = z
  .string()
  .regex(/^note_[a-z0-9]{12}$/, "A note id looks like note_ followed by 12 letters or digits")
  .describe('The note\'s id, for example "note_a1b2c3d4e5f6". Get it from list_notes or create_note.');

export const Tag = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(30)
  .regex(/^[a-z0-9-]+$/, "Tags use lowercase letters, digits and hyphens only");

export const NoteInput = z.object({
  title: z.string().trim().min(1).max(120).describe('A short title, for example "Call with Karachi Foods"'),
  body: z.string().trim().min(1).max(5000).describe("The note's text, up to 5,000 characters"),
  tags: z
    .array(Tag)
    .max(5)
    .default([])
    .describe('Up to 5 tags, for example ["karachi-foods", "follow-up"]'),
});
export type NoteInput = z.infer<typeof NoteInput>;

export const NoteSummary = z.object({
  id: z.string(),
  title: z.string(),
  tags: z.array(z.string()),
  createdAt: z.string(),
});
export type NoteSummary = z.infer<typeof NoteSummary>;

export const Note = NoteSummary.extend({ body: z.string() });
export type Note = z.infer<typeof Note>;

// KV keeps a little metadata beside each value, so list_notes can show
// titles and tags without reading every note.
type NoteMetadata = Omit<NoteSummary, "id">;

// Every key is scoped to one company AND one user:
//   org:<orgId>:user:<userId>:note:<noteId>
// A user can only ever list or read under their own prefix, so they never see
// another user's notes, and nobody ever sees another company's.
const prefixFor = (tenant: Tenant) => `${tenantKey(tenant, "note")}:`;
const keyFor = (tenant: Tenant, id: string) => `${prefixFor(tenant)}${id}`;

function newId(): string {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return "note_" + Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

export async function createNote(kv: KVNamespace, tenant: Tenant, input: NoteInput): Promise<Note> {
  const note: Note = {
    id: newId(),
    title: input.title,
    body: input.body,
    tags: input.tags,
    createdAt: new Date().toISOString(),
  };
  const metadata: NoteMetadata = { title: note.title, tags: note.tags, createdAt: note.createdAt };
  await kv.put(keyFor(tenant, note.id), JSON.stringify(note), { metadata });
  return note;
}

export async function getNote(kv: KVNamespace, tenant: Tenant, id: string): Promise<Note | null> {
  const raw = await kv.get(keyFor(tenant, id));
  return raw === null ? null : Note.parse(JSON.parse(raw));
}

export async function deleteNote(kv: KVNamespace, tenant: Tenant, id: string): Promise<boolean> {
  // Check first, so the model learns whether the id was right.
  const existing = await kv.get(keyFor(tenant, id));
  if (existing === null) return false;
  await kv.delete(keyFor(tenant, id));
  return true;
}

export async function listNotes(
  kv: KVNamespace,
  tenant: Tenant,
  options: { tag?: string; limit: number; cursor?: string },
): Promise<{ notes: NoteSummary[]; nextCursor: string | null }> {
  const prefix = prefixFor(tenant);
  const page = await kv.list<NoteMetadata>({
    prefix,
    limit: options.limit,
    ...(options.cursor ? { cursor: options.cursor } : {}),
  });
  const notes = page.keys
    .filter((key) => key.metadata)
    .map((key) => ({ id: key.name.slice(prefix.length), ...key.metadata! }))
    .filter((note) => !options.tag || note.tags.includes(options.tag));
  return { notes, nextCursor: page.list_complete ? null : page.cursor };
}
