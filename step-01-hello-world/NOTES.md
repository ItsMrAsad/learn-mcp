Live MCP URL: https://learn-mcp-step-01.iammrqureshi.workers.dev/mcp

# Step 01 notes: my first remote MCP server

Stockroom wanted proof that its customers can reach a server of mine from Claude and ChatGPT. So this step is a small remote MCP server on Cloudflare Workers with two read-only tools, `greet` and `get_time`. No sign-in, no storage, nothing kept between requests.

**Done when:** the server answers `greet` and `get_time` at its public `/mcp` URL, and both Claude and ChatGPT call it and show the answer.

## What I did, in order

1. **Updated Node.js.** I had v24.15.0, but the MCP Inspector needs 24.22.1 or later. I ran `winget upgrade OpenJS.NodeJS.LTS` and got v26.14.0.
2. **Set up the project** in this folder: `package.json`, `wrangler.jsonc`, `tsconfig.json` and `src/index.ts`, with the Worker named `learn-mcp-step-01`.
3. **Installed the packages.** npm 11 skipped the install scripts for `esbuild` and `workerd` (Cloudflare's build tools), so Wrangler couldn't work yet. I allowed just those two with `npm approve-scripts esbuild workerd`.
4. **Added the two tools**, each with a Zod input schema, a short answer and structured content.
5. **Wrote the tests.** My first run failed twice (see "Problems I hit"), I fixed the requests, and then all 3 passed.
6. **Tested locally in the MCP Inspector** (v2.17.0): added the server as `streamable-http` at `http://127.0.0.1:8787/mcp`, connected, listed both tools, and called `get_time` with `Asia/Karachi`.
7. **Deployed** with `npx wrangler login` and `npm run deploy`, and called `greet` on the live URL to make sure it answers.
8. **Connected it in ChatGPT** as a custom MCP server named "Stockroom", with no authentication. ChatGPT called `greet` and answered "Hello, Asad! Welcome to Stockroom."
9. **Connected it in Claude** as a custom connector named "Stockroom". Claude showed both tools as read-only and called `get_time` and `greet`.

## What is in this folder

| File | What it is |
| --- | --- |
| `src/index.ts` | The whole server: `buildServer()` makes a new `McpServer` with both tools for each request, and the handler serves `/mcp` |
| `test/stateless.test.ts` | 3 tests that run inside the Workers runtime |
| `wrangler.jsonc` | Worker name, entry file and compatibility date (2026-12-03) |
| `tsconfig.json` | Strict TypeScript, type-check only. Wrangler bundles the code |
| `vitest.config.ts` | Runs the tests with Cloudflare's Vitest plugin |
| `worker-configuration.d.ts` | Made by `wrangler types`. I don't edit it |
| `claude.png`, `chatgpt.png` | Claude and ChatGPT calling my tools |
| `claude-connector.png`, `chatgpt-plugin.png` | The Stockroom server added in each client's settings |

## The tools

| Tool | Input | Answer |
| --- | --- | --- |
| `greet` | `name`, required, 1 to 100 characters | "Hello, <name>! Welcome to Stockroom." |
| `get_time` | `timezone`, optional, like `Asia/Karachi`. UTC if left out | The date and time in that timezone |

## Run it

From inside `step-01-hello-world/`:

```powershell
npm install
npm run dev
```

The server is then at `http://127.0.0.1:8787/mcp`.

## Test it

```powershell
npm run typecheck
npm test
```

The tests:
- send 20 `greet` calls at the same time, each with a different name, and check every answer has only its own name. This proves nothing leaks from one request into another;
- call `get_time` with `Mars/Olympus` and check it returns a clear error instead of crashing;
- call `greet` with an empty name and check it is refused.

By hand: run `npx @modelcontextprotocol/inspector`, add a server with transport `streamable-http` and URL `http://127.0.0.1:8787/mcp`, connect, and call the tools.

## Deploy it

```powershell
npx wrangler login
npm run deploy
```

## Connect it

- **Claude:** Customize → Connectors → Add custom connector. Name `Stockroom`, URL the live `/mcp` URL above, no sign-in.
- **ChatGPT:** Plugins → add a custom MCP server. Name `Stockroom`, the same URL, **No authentication** (it showed OAuth by default, and I changed it).

Test prompt for both: `Use Stockroom to greet Asad`.

## Problems I hit, and how I fixed them

- **Old Node.js.** v24.15.0 is too old for the Inspector, so I updated it first.
- **Install scripts blocked.** npm 11 doesn't run install scripts until you approve them, so I approved only `esbuild` and `workerd`.
- **"Missing Host header" (403).** The handler refuses requests without a `Host` it trusts, to protect against DNS-rebinding attacks. A real client always sends one, so the fix was in my test, not the server.
- **"Mcp-Method header is absent" (400).** The 2026-07-28 spec wants the method and tool name in the headers (`Mcp-Method`, `Mcp-Name`) as well as the body, and the server checks they match. I added them to my test requests.
- **Old protocol version refused.** The server only accepts `2026-07-28`, so older protocol versions get "Unsupported protocol version".

## What I chose, and why

- **Handler once, server per request.** The handler holds no request data, so it is made once when the Worker starts. The `McpServer` is made fresh for every request, so no caller's data can end up in another caller's answer.
- **Both tools are read-only** (`readOnlyHint: true`), so Claude and ChatGPT know they change nothing. Claude listed them under "Read-only tools".
- **A bad timezone is a tool error** (`isError: true`) with a hint like "Asia/Karachi", so the model can explain it and try again.
- **I kept the Worker name `learn-mcp-step-01`.** I wanted "Stockroom" in the URL, but the bootcamp expects `learn-mcp-step-NN`, so I used "Stockroom" only as the connector name in Claude and ChatGPT.
- **Logs are on** (`observability` in `wrangler.jsonc`), so I can see the Worker's logs in the Cloudflare dashboard.

## Versions

| Package | Version |
| --- | --- |
| `agents` | 0.34.1 (Cloudflare's `createMcpHandler`) |
| `@modelcontextprotocol/server` | 2.4.0 (MCP SDK v2, the version `agents` asks for) |
| `zod` | 4.6.7 |
| `wrangler` | 4.170.0 |
| `typescript` | 7.0.2 |
| `vitest` | 5.1.2 |
| `@cloudflare/vitest-plugin` | 1.10.2 |

Node.js v26.14.0, npm 11.17.0.

## Known limits

- No sign-in yet: anyone with the URL can call the two tools. Sign-in comes in Step 04.
- No secrets in this step, so there is no `.dev.vars`. My Wrangler login token is stored in my user folder, not in this repo.
- On Claude's Free plan I can only have one custom connector, so for Step 02 I'll change the Stockroom connector to the new URL.
