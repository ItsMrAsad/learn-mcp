# Manual pass, claude.ai or Claude Desktop, and ChatGPT

Run each prompt in a **new chat** with this server connected. Record the first try and the final result (after you fix a description and rerun). Mark pass only when the right tool runs with the right arguments and the expected widget opens. Note what the model did instead.

| # | Prompt | Expected tool | Expected widget | Claude: first try | Claude: final | ChatGPT: first try | ChatGPT: final | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Show me revenue by month for this year. | `get_sales_summary` | sales | Tool ran, no widget, "No sales in that range" | | Tool ran, widget reported, empty data | | New company with no sales. Not a pass yet. |
| 2 | What are our top 5 products by revenue? | `answer_business_question` | none | | | | | |
| 3 | Who are our top customers? | `answer_business_question` | none | | | | | |
| 4 | What is our average order value? | `answer_business_question` | none | | | | | |
| 5 | Which customers keep coming back to buy? | `answer_business_question` | none | | | | | |
| 6 | Which are our largest orders ever? | `answer_business_question` | none | | | | | |
| 7 | Which products have not been selling? | `answer_business_question` | none | | | | | |
| 8 | How is our revenue split between cities? | `answer_business_question` | none | | | | | |
| 9 | Compare our product prices with each other. | `compare_designs` | none | | | | | |
| 10 | Start the 2026 sales report in the background. | `start_sales_report` | none | | | | | |
| 11 | Is report run r-1001 finished yet? | `get_report_status` | task | | | | | |
| 12 | Approve report run r-1001. | `approve_report` | none | | | | | |
| 13 | Who is on our team? | `list_company_members` | none | | | | | |
| 14 | Invite jo@example.com as a member. | `invite_member` | none | | | | | |
| 15 | Remove jo@example.com from the company. | `remove_member` | none | | | | | |
| 16 | What currency and fiscal year do we use? | `get_company_settings` | none | | | | | |
| 17 | Change our currency to USD. | `update_company_settings` | none | | | | | |
| 18 | Set our sales playbook: targets are monthly, sign off as the sales team. | `update_company_playbook` | none | | | | | |
| 19 | Show me the orders from January to March 2026. | `list_orders` | orders | Tool ran, no widget, "No orders match" | | Tool ran, widget reported, empty data | | New company with no orders. Not a pass yet. |
| 20 | Find order 1042. | `list_orders` | orders | | | | | |
| 21 | Show every order for customer 7. | `list_orders` | orders | | | | | |
| 22 | Which orders included product 12? | `list_orders` | orders | | | | | |
| 23 | Take an order for customer 3: two units of product 5. | `create_order` | none | | | | | |
| 24 | Add 3 of product 9 to my draft for customer 4. | `add_to_draft` | none | | | | | |
| 25 | What is in my draft right now? | `view_draft` | none | | | | | |
| 26 | Send my draft as an order. | `submit_draft` | none | | | | | |
| 27 | Throw away my draft and start again. | `clear_draft` | none | | | | | |
| 28 | Open the order form so I can fill it in. | `open_order_form` | form | Refused: needs one customer and one product. No widget | | Tool ran, widget reported, no options | | The company has no customers or products. Not a pass yet. |
| 29 | How is import 17 going? | `get_import_status` | none | | | | | |
| 30 | What does our refund policy say? | `search_sales_policy` | none | | | | | |
