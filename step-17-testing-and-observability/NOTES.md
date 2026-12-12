# Step 17 notes

**Live `/mcp` URL:** https://learn-mcp-step-17.100xfoundershq.workers.dev/mcp

I first deployed it on 11 December 2026 and deployed it again on 12 December, both to my third Cloudflare account. A request with no sign-in gets a 401 back, with the sign-in details.

## What I built

- Tests that run inside the Workers runtime (Vitest with Cloudflare's plugin). They use a real Postgres (PGlite) with the same migrations as Neon, so a bad SQL statement fails in the tests.
- Integration and isolation tests that call the server over MCP as two different companies and users.
- `evals/cases.json` with 30 prompts. Each one has the expected tool, arguments and widget. `evals/manual-pass.md` is the table for the manual pass in Claude and ChatGPT.
- Logs: one JSON line per tool call (`src/log.ts`). The test `test/logs.test.ts` checks that no argument or email gets logged.
- `OBSERVABILITY.md`: where to look when something breaks, and which custom spans exist (`neon.transaction`, the queue sends).
- `ARCHITECTURE.md`: seven rules, and `scripts/check-architecture.sh` checks them. I wrote the rules from what the code already does, then checked them.
- `.github/workflows/step-17-tests.yml`: CI runs the secrets scan, typecheck, the architecture check and the tests on every push.

I built this with Claude. I read the rules and the check before I accepted them.

## What I ran

- `npm run typecheck`: passed.
- `npm run check:architecture`: passed, 7 rules checked.
- `npm run check:secrets`: first failed on my local `.env.owner` file. That file is git-ignored, so I made the scan skip it, the same way it already skips `.dev.vars`. After that change it passed.
- `npm test`: 23 test files and 148 tests, all passed. The run took about 3.5 minutes on my computer.

## First checks in Claude and ChatGPT

I connected the server in claude.ai and in ChatGPT, and ran three prompts from the manual pass: revenue by month, orders from January to March, and opening the order form. Both clients called the right tools, and no data was changed.

The company I signed in with is new. It has no sales, orders, customers or products yet. So Claude got "No sales in that range" and "No orders match", and the order form refused to open. ChatGPT says its widgets opened, but I still have to check that by eye. Step 16 had the same empty result, and it was fine there because the company was new. For step 17 these three are not passes yet.

![Claude results](claude.png)

![ChatGPT results](chatgpt.png)

The full tool lists are in `claude-tools.png` and `chatgpt-tools.png`.

## What I still have to do

- Run the manual pass: all 30 prompts in claude.ai (or Claude Desktop) and in ChatGPT. Write the results in `evals/manual-pass.md`. I have done the first three.
- Break the architecture on purpose: add a direct database driver import to one tool, run `npm run check:architecture`, and paste the failure here. Then undo the edit.
- Commit in GitHub Desktop, tag `step-17-done`, and push.

## Known limits

- The automated eval run (`npm run evals`) needs the staging server and an Anthropic API key, so it has not been run.
- The test "expires a draft when the approval wait times out" prints an uncaught `WorkflowTimeoutError` from the test runtime. The test passes. The error comes from forcing the timeout on purpose, so I left it.

## Practice

Practice: (your answers, for example `1 B, 2 C, ...`)

