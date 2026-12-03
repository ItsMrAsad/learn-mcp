Live MCP URL: https://learn-mcp-step-02.iammrqureshi.workers.dev/mcp

# Step 02 notes: designing good tools

Stockroom's sales reps need somewhere to keep notes about their customers, and the model has to pick the right action every time. So in this step the hello-world tools became a small notes toolset, stored in Workers KV, with names, descriptions and schemas written for the model.

**Done when:** the four notes tools work in Claude and ChatGPT, the notes survive between requests because they live in KV, and the model picks the right tool from normal wording without me naming it.

Step 01 is still live at https://learn-mcp-step-01.iammrqureshi.workers.dev/mcp.

## What I did, in order

1. **Copied Step 01** into this folder (code and config only, not the README, notes or screenshots) and renamed everything from `learn-mcp-step-01` to `learn-mcp-step-02`, so both steps stay live side by side.
2. **Replaced the two demo tools** with `list_notes`, `get_note`, `create_note` and `delete_note`.
3. **Stored the notes in Workers KV.** I created the namespace with `npx wrangler kv namespace create learn-mcp-step-02-notes`, answered **n** when Wrangler offered to add it (it would have used the binding name `learn_mcp_step_02_notes`), and bound it as `NOTES` in `wrangler.jsonc`.
4. **Added structured output and annotations** to every tool.
5. **Made the errors useful**, so a wrong id tells the model what to do next.
6. **Wrote a deliberately bad tool** and compared it with the good ones in `DESIGN-COMPARISON.md`.
7. **Tested**: typecheck clean, 5 of 5 tests passing.
8. **Deployed**, checked the live server lists all four tools with the right annotations, and pointed my "Stockroom" connector in Claude and ChatGPT at the new URL.
9. **Tried prompts that don't name any tool**, in Claude and ChatGPT.

## The tools

| Tool | What it does | Annotation |
| --- | --- | --- |
| `list_notes` | Lists notes (id, title, tags, date), optionally by one tag, 1 to 50 at a time with a cursor for more | read-only |
| `get_note` | Reads one note in full | read-only |
| `create_note` | Saves a note: title (1 to 120 characters), text (1 to 5,000) and up to 5 tags | write |
| `delete_note` | Deletes one note for good | destructive |

Every tool returns a short sentence plus `structuredContent` that matches its output schema. Note ids look like `note_` plus 12 letters or digits, and anything else is refused straight away.

## Why KV and not memory

A Worker can run as many copies at once, in many places, and any copy can be stopped at any time. A note kept in a variable would only exist in one copy, and would be gone on the next request or restart. KV is shared by every copy, so a note saved from Claude was there for ChatGPT a minute later. Each note is stored under `note:<id>`, with its title, tags and date kept as KV metadata so `list_notes` doesn't have to read every note.

## What is in this folder

| File | What it is |
| --- | --- |
| `src/index.ts` | The server and the four tools |
| `src/notes.ts` | The Zod schemas and the KV reads and writes |
| `src/bad-design.ts` | The deliberately bad `notes` tool. It is never registered, so no client can call it |
| `DESIGN-COMPARISON.md` | Why the good tools get picked correctly more often than the bad one |
| `test/stateless.test.ts` | 5 tests in the Workers runtime |
| `wrangler.jsonc` | Worker name, compatibility date and the `NOTES` KV binding |
| `vitest.config.ts`, `tsconfig.json`, `worker-configuration.d.ts` | Test and type-check settings, and generated types |
| `claude.png` | Claude saving a note from "Write down that Karachi Foods wants 20 cartons next month, and tag it follow-up" |
| `claude-delete.png` | Claude deleting it from "Remove the Karachi Foods note" |
| `claude-connector.png` | Claude's connector page, listing the read-only tools and the write/delete tools separately |
| `chatgpt.png` | ChatGPT checking the notes from "Show me what the Karachi Foods note says" |
| `chatgpt-plugin.png` | The Stockroom plugin in ChatGPT |

## Run, test and deploy

From inside `step-02-tool-design/`:

```powershell
npm install
npm run typecheck
npm test
npm run dev        # http://127.0.0.1:8787/mcp, with a local copy of KV
npm run deploy
```

The tests check that:
- a note can be created, listed, filtered by tag, read and deleted, each in a separate request, so the data really comes from KV;
- a wrong id gives a clear error that says to call `list_notes`;
- bad input is refused (empty title, text over 5,000 characters, more than 5 tags, a badly formed id, a limit of 500);
- 20 notes created at the same time all get their own id and title;
- the read tools are read-only, `delete_note` is destructive, and the bad tool is never exposed.

## What I saw in Claude and ChatGPT

- **Claude** picked "Save a new note" for "Write down that…", tagged it `follow-up`, and picked delete for "Remove the Karachi Foods note".
- Claude's connector page groups the tools as **Read-only tools** (`get_note`, `list_notes`) and **Write/delete tools** (`create_note`, `delete_note`), which comes straight from the annotations.
- **ChatGPT** answered "Show me what the Karachi Foods note says" by checking the notes and saying there were none. That was correct: I had deleted the note in Claude a minute earlier. Both clients use the same server and the same KV, so this also showed the data is shared and not kept in memory.
- Claude deleted the note without asking me first, even though `delete_note` is marked destructive. Whether a client asks depends on its own permission settings for the connector, so the annotation is a hint, not a guarantee. Step 16 adds a real confirmation on the server.

## What I chose, and why

- **Four small tools instead of one**, each with a verb in its name, so the model picks by meaning.
- **Descriptions say when to use each tool and what to call first**, for example "call list_notes first if you don't have the id".
- **Tight schemas**: required fields, length limits, an id format and at most 5 tags, so mistakes are caught before they reach KV.
- **Tags are cleaned up** to lowercase, so "Follow-Up" and "follow-up" are the same tag.
- **`delete_note` checks the note exists first**, so a wrong id is reported instead of silently "deleting" nothing.
- **The KV id is in `wrangler.jsonc`.** It isn't a secret: it only works with my Cloudflare login.

## Known limits

- No sign-in yet, so everyone shares the same notes. Step 03 keeps this, and Step 04 gives each user their own notes.
- KV can take up to a minute to show a change everywhere, so a note might not appear in `list_notes` from another location straight away.
- The tag filter is applied to each page of results, so a page can have fewer notes than the limit when filtering.
- The test runtime takes a few seconds to start, so I raised the test timeout to 20 seconds.
