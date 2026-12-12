# Step 18 notes

**Live `/mcp` URL (production):** https://learn-mcp-step-18.100xfoundershq.workers.dev/mcp

Staging, the copy I test first: https://learn-mcp-step-18-staging.100xfoundershq.workers.dev/mcp

Both are in my third Cloudflare account. A request with no sign-in gets a 401 back, with the sign-in details.

## What I built

- Two environments from the same code: production (`learn-mcp-step-18`) and staging (`learn-mcp-step-18-staging`), both set up in `cloudflare.config.ts`. Staging is for testing before a release. Production is the real URL.
- Each environment has its own sign-in database (D1), settings cache (KV), two Hyperdrive connections to Neon (one shared, one enterprise), two queues with dead-letter queues, and a Workflow for the sales report.
- The queue consumers match queue names by their ending, so the staging and production queues both work.
- `cross-client-test-plan.md`: the 30 prompts from the eval set, with the expected tool and widget for each, and a column for each client and each environment. Ten of the prompts change data, so they run on staging only.

I built this with Claude. Claude ran the commands on my computer, and I approved each deploy before it ran.

## What I ran

- `npm run typecheck`: passed.
- `npm run check:architecture`: passed, 7 rules checked.
- `npm run check:secrets`: passed.
- `npm test`: passed. 23 test files and 148 tests, all passed.
- Staging deploy (`npm run deploy:staging`) and production deploy (`npm run deploy`): both succeeded. The two secrets, `BETTER_AUTH_SECRET` and `CONFIRM_KEY`, were set during the deploy from a temporary file. Claude made new random values and deleted the file straight after. I never typed them, and they are not in this folder.
- Checks with no sign-in: a request to `/mcp` with no token gets a 401 on both addresses. The sign-in page and the protected-resource metadata both return 200.
- A full sign-in test on staging, with a throwaway account: sign-up, choosing a company, consent, and a token for `/mcp`. The token's audience is the `/mcp` address. The server listed 29 tools and 4 widgets. `get_sales_summary` and `answer_business_question` both returned results with no errors.
- After that test I deleted the eight throwaway accounts and six test client registrations from staging's sign-in database. Production's sign-in database was not touched.

I have not tested production with a sign-in account yet. That is the next step, in claude.ai and ChatGPT.

## What the tests showed

**Production, read-only prompts (claude.ai and ChatGPT).** The company is empty, so most answers were "no data". Each tool ran and gave a clear answer.
- Revenue by month (`get_sales_summary`): ran. No sales in that range. ChatGPT also opened the sales chart.
- Top products, top customers, average order value and repeat customers (`answer_business_question`): ran. No sales data yet.
- Orders (`list_orders`): ChatGPT showed two order tables.
- Order form (`open_order_form`): in Claude it ran but did not open, because the company has no customers or products. ChatGPT showed an order form.
- Import 17 (`get_import_status`): an error, because no such import exists in this company. That is expected for an empty company.
- Refund policy (`search_sales_policy`): ran. No policy documents are loaded.
- Report run r-1001 (`get_report_status`): rejected on input. The tool needs a real run ID (a UUID), which `start_sales_report` returns. The prompt was wrong, not the server.
- ChatGPT's own summary: 12 calls succeeded, 2 returned tool errors, and 1 report call was rejected on input. It said no business data was changed.

**Staging, write prompts on the test company.**
- Change currency to USD (`update_company_settings`): not done. The server asks for the word SAVE before it changes anything. In Claude the word was not typed, so nothing changed. In ChatGPT the step was blocked, because the client said it cannot show the confirmation step.
- Update playbook (`update_company_playbook`): not done. The server asks for REPLACE, which was not typed.
- Invite jo@example.com (`invite_member`): worked. It created an invitation and returned an accept link. The invitation is still pending on staging.
- Remove jo@example.com (`remove_member`): cancelled at the confirmation. The invitation is still pending.
- Start the 2026 sales report (`start_sales_report`) and check its status: worked. The run is queued, not finished.
- Steps 5 to 8 of the staging test (approve report, draft and order, clear draft) are not in the screenshots yet.

## Screenshots

Production, read-only prompts:

![Claude: production read-only answers](claude.png)

![ChatGPT: production read-only audit](chatgpt.png)

![ChatGPT: production plugin settings](chatgpt-plugin-prod.png)

![Claude: production reports and team](claude-prod-reports.png)

![ChatGPT: production audit, final checks](chatgpt-prod-audit-checks.png)

Staging, write prompts:

![ChatGPT: staging currency change blocked](chatgpt-staging-currency.png)

![Claude: staging write tests](claude-staging-writes.png)

Earlier checks from 12 December. The screenshots do not show which server they used.

![Claude: earlier server check](claude-earlier-check-1.png)

![Claude: earlier three requests](claude-earlier-check-2.png)

![ChatGPT: earlier tool list](chatgpt-earlier-check-1.png)

![ChatGPT: earlier tool checks](chatgpt-earlier-check-2.png)

## What I still have to do

- Fix the ChatGPT confirmation gap (see Known limits), then retest the write prompts in ChatGPT.
- Finish the staging write tests, steps 5 to 8, in Claude and ChatGPT.
- Check the screenshots below for anything private the crop missed.
- Record the project defence (up to five minutes) and add its link here.
- Write the Reflection at the bottom of this file, in my own words.
- Commit in GitHub Desktop. Tag `step-18-done` only after the items above are done, then push.

## Known limits

- ChatGPT cannot confirm writes. Six tools ask for a typed word first: `update_company_settings`, `update_company_playbook`, `remove_member`, `clear_draft`, `bulk_import_orders` and `approve_report`. The step asks for a plain fallback for clients without that form. This copy, carried over from step 17, does not have one, so those writes are blocked in ChatGPT.
- Test prompts 11 and 12 use `r-1001`, which is not a valid run ID. Use the ID that prompt 10 returns.
- The `jo@example.com` invitation is still pending on staging.
- No custom domain. The step asks for one, and a domain costs money, so I am using the `workers.dev` addresses.
- Neon: the Free plan allows 10 branches per project. Each project now has `step-18` and `step-18-staging`, both made from `step-17`. Check the branch count in the Neon console before adding more.
- Hyperdrive: the account now uses 8 of its 10 free configs.
- The test "expires a draft when the approval wait times out" prints an uncaught `WorkflowTimeoutError`. The test passes. The error comes from forcing the timeout on purpose, as in step 17.
- The automated eval run (`npm run evals`) has not been run. It needs an Anthropic API key and a test token.

## Reflection

*(Write three lines in your own words: what you learned, what was hard and how you got past it, and what you will learn next on your own. Claude won't write this part.)*

## Practice

Practice: (your answers, for example `1 B, 2 C, ...`)
