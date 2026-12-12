# Cross-client test plan (step 18)

Run the prompts in a **new chat** each time, once in claude.ai (or Claude Desktop) and once in ChatGPT. Mark a row a pass only when the right tool runs with the right arguments and the expected widget opens (where one is expected). If a row fails, write what the model did instead.

## Which prompts to run where

- **Staging: all 30 prompts.** Staging is your test copy, so changes there don't matter.
- **Production: the 20 read-only prompts only.** The 10 rows marked "write" change data: they start or approve a report, invite or remove a member, change company settings or the playbook, create an order, edit or submit a draft, or clear a draft. Run those on staging only, so production keeps only real data you choose to add.

## Before you start

- Staging address: `https://learn-mcp-step-18-staging.100xfoundershq.workers.dev/mcp`
- Production address: `https://learn-mcp-step-18.100xfoundershq.workers.dev/mcp`
- In claude.ai or Claude Desktop: Settings, then Connectors, then add a custom connector with the address. Sign in on the page that opens. Choose **Create an account** the first time, with an email you can use and a password of at least 10 characters.
- In ChatGPT: Settings, then Apps or Connectors, then add a custom MCP server with the same address. It may need developer mode on your plan. Sign in the same way.
- Prompts 11 and 12 need the real report run ID that prompt 10 returns (a UUID). `r-1001` is not a valid ID, and the server rejects it.
- Each new account starts with an empty company, so tools will report no data. That is still a pass when the tool runs correctly.
- Test accounts on staging can be deleted later. Production accounts are yours.

## Results

Columns: Claude and ChatGPT on **staging**, then Claude and ChatGPT on **production**. Use "pass", "fail" or "no widget" and add a short note.

| # | Prompt | Expected tool | Expected widget | Type | Claude staging | ChatGPT staging | Claude production | ChatGPT production | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Show me revenue by month for this year. | `get_sales_summary` | sales | read |  |  |  |  |  |
| 2 | What are our top 5 products by revenue? | `answer_business_question` | none | read |  |  |  |  |  |
| 3 | Who are our top customers? | `answer_business_question` | none | read |  |  |  |  |  |
| 4 | What is our average order value? | `answer_business_question` | none | read |  |  |  |  |  |
| 5 | Which customers keep coming back to buy? | `answer_business_question` | none | read |  |  |  |  |  |
| 6 | Which are our largest orders ever? | `answer_business_question` | none | read |  |  |  |  |  |
| 7 | Which products have not been selling? | `answer_business_question` | none | read |  |  |  |  |  |
| 8 | How is our revenue split between cities? | `answer_business_question` | none | read |  |  |  |  |  |
| 9 | Compare our product prices with each other. | `compare_designs` | none | read |  |  |  |  |  |
| 10 | Start the 2026 sales report in the background. | `start_sales_report` | none | write |  |  | staging only | staging only |  |
| 11 | Is report run r-1001 finished yet? | `get_report_status` | task | read |  |  |  |  |  |
| 12 | Approve report run r-1001. | `approve_report` | none | write |  |  | staging only | staging only |  |
| 13 | Who is on our team? | `list_company_members` | none | read |  |  |  |  |  |
| 14 | Invite jo@example.com as a member. | `invite_member` | none | write |  |  | staging only | staging only |  |
| 15 | Remove jo@example.com from the company. | `remove_member` | none | write |  |  | staging only | staging only |  |
| 16 | What currency and fiscal year do we use? | `get_company_settings` | none | read |  |  |  |  |  |
| 17 | Change our currency to USD. | `update_company_settings` | none | write |  |  | staging only | staging only |  |
| 18 | Set our sales playbook: targets are monthly, sign off as the sales team. | `update_company_playbook` | none | write |  |  | staging only | staging only |  |
| 19 | Show me the orders from January to March 2026. | `list_orders` | orders | read |  |  |  |  |  |
| 20 | Find order 1042. | `list_orders` | orders | read |  |  |  |  |  |
| 21 | Show every order for customer 7. | `list_orders` | orders | read |  |  |  |  |  |
| 22 | Which orders included product 12? | `list_orders` | orders | read |  |  |  |  |  |
| 23 | Take an order for customer 3: two units of product 5. | `create_order` | none | write |  |  | staging only | staging only |  |
| 24 | Add 3 of product 9 to my draft for customer 4. | `add_to_draft` | none | write |  |  | staging only | staging only |  |
| 25 | What is in my draft right now? | `view_draft` | none | read |  |  |  |  |  |
| 26 | Send my draft as an order. | `submit_draft` | none | write |  |  | staging only | staging only |  |
| 27 | Throw away my draft and start again. | `clear_draft` | none | write |  |  | staging only | staging only |  |
| 28 | Open the order form so I can fill it in. | `open_order_form` | form | read |  |  |  |  |  |
| 29 | How is import 17 going? | `get_import_status` | none | read |  |  |  |  |  |
| 30 | What does our refund policy say? | `search_sales_policy` | none | read |  |  |  |  |  |

## Screenshots

Save one screenshot of a passing **production** run in claude.ai as `claude.png` and one in ChatGPT as `chatgpt.png` in this step's folder (the step README asks for production). Crop out names and email addresses first.
