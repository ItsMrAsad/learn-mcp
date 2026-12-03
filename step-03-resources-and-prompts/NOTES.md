Live MCP URL: https://learn-mcp-step-03.iammrqureshi.workers.dev/mcp

# Step 03: resources and prompts

Stockroom's reps wanted to attach a customer's notes to a chat, and managers wanted one quick way to ask for a weekly summary. Those aren't new actions, so I didn't add new tools. Attaching a note is a **resource**, and the ready-made summary request is a **prompt**. The four notes tools from Step 02 are still there.

**Done when:** every note can be attached as `note://{id}`, the `summarize_notes` prompt works with or without a tag, and it all works in Claude and ChatGPT.

Step 01 and Step 02 are still live at their own URLs.

## What I did

1. Copied Step 02 into this folder and renamed it to `learn-mcp-step-03`.
2. Made a new KV namespace for this step's notes (`learn-mcp-step-03-notes`), bound as `NOTES`. I said **no** when Wrangler offered to add it, because it picks the wrong name.
3. Made every note a resource at `note://{id}`, so it can be attached to a chat.
4. Added the `summarize_notes` prompt, with an optional tag.
5. Made the server send a "list changed" message when a note is added or deleted.
6. Ran the tests (11 of 11 pass), deployed, and added a new Stockroom connector for this step in Claude and ChatGPT.

## Tool, resource or prompt?

| | Who uses it | In my server |
| --- | --- | --- |
| **Tool** | The model decides to call it | Save, list, read and delete notes |
| **Resource** | The user attaches it, like a file | Each note, as `note://{id}` |
| **Prompt** | The user picks it from a menu | `summarize_notes` |

`get_note` and the `note://` resource return the same note, and that's on purpose: the tool is for the model, the resource is for the user. I don't think anything needs to move yet.

## The "list changed" message

A client opens a listening stream, and when a note is added or deleted the server tells it the list changed. I tested it with two curl commands against `npm run dev`: one kept the stream open, the other created a note, and the message arrived.

It has a limit: the server only remembers open streams inside one running copy of the Worker, and Cloudflare runs many copies. So a client listening on another copy won't hear it. That's okay here, because the message is only a hint to refresh, and the real list always comes from KV. Later steps (Durable Objects, Events) fix this properly.

## Why prompts are rarely used

Users have to find a prompt in a menu and pick it themselves, and clients show prompts differently or not at all. A prompt also only writes the first message for you.

A skill (Step 10) works better: the model picks it by itself when it fits the task, only its short description loads at first, and it works the same way in any client that supports skills. A weekly summary would make a good skill.

## Run it

```powershell
npm install
npm test
npm run dev
npm run deploy
```

To see the resources and the prompt directly: `npx @modelcontextprotocol/inspector`, add the server as `streamable-http`, and open the Resources and Prompts tabs.

## What I saw

- **Claude** saved a note with the right tool and tag (`claude.png`), and the connector page shows this step's server (`claude-connector.png`).
- **ChatGPT** summarized my notes tagged `follow-up` when I asked in plain words (`chatgpt.png`, `chatgpt-plugin.png`).

## Problems I hit

- The automated test for the "list changed" message failed, because Cloudflare's test runtime won't let one request write into another request's stream. It works with `npm run dev`, so I tested that part by hand and kept a smaller automated test.
- Reading a resource or a prompt needs the `Mcp-Name` header, so my test requests needed it too.
- Removing and re-adding the connector every step is a hassle, so I now add a new connector for each step instead.

## Known limits

- Everyone still shares the same notes. Step 04 adds sign-in.
- The resource list shows up to 100 notes.
