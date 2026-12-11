https://learn-mcp-step-14.asadurrehmanhq.workers.dev/mcp

# Step 14 notes: Long-running work with Tasks

## What I built

I added the MCP Tasks extension to the Step 13 Workflow. `generate_sales_report` returns a task handle straight away, and `tasks/get`, `tasks/cancel` and `tasks/update` read or change it. I also kept `start_sales_report` and `get_report_status` as the fallback for clients without Tasks. The code passed the typecheck and the test suite (102 tests) before I deployed.

## Screenshots

- `claude.png`: the Claude chat. It shows the 12-month and 18-month requests refused with "needs MCP Tasks", and the fallback report waiting for admin approval.
- `chatgpt.png`: the same test in ChatGPT, with the same result.

## What happened, and how I got past it

**1. I created the Neon branch in the wrong project.** I made a new project called "Stockroom Step 14" by mistake. Each step should be a branch in the project that holds the other steps, not a new project. The empty project is still there, and I learned to check the project name before I create anything.

**2. The Neon branch limit.** Neon's free plan allows 10 branches per project, and my shared project was full with steps 5 to 13. None of those branches could go, because none of those steps has been graded yet. The fix was the second project route in `docs/costs-and-cleanup.md`. I copied nothing across. Instead I rebuilt the step 14 database from the migrations and the demo data scripts.

**3. The Cloudflare Hyperdrive limit.** My default Cloudflare account already had 10 Hyperdrive configs (one per database for steps 6 to 10), so the step 14 enterprise config was refused. The fix was to bind this step folder to the second Cloudflare account that steps 11 and 12 already used (`cf auth activate second-account`). I deleted the one step 14 config I had made on the default account first.

**4. PowerShell broke the JSON.** `cf hyperdrive create --body (Get-Content hyperdrive.json -Raw)` failed with "Invalid JSON". Windows PowerShell removes the double quotes inside the value before the program gets them. The fix was a small script, `.cloudflare/hyperdrive-create.mjs`, that reads the file itself and gives `cf` the whole body.

**5. The first deploy needs the sign-in secret.** Cloudflare won't create a new Worker until `BETTER_AUTH_SECRET` is set, and you can't set it before the Worker exists. The fix was to deploy with a secrets file, `npm run deploy -- --secrets-file <file>`, and delete the file straight after.

**6. A password went into the chat.** I pasted a Neon owner connection string into the chat, and a database password was printed twice while I was checking files. I reset the owner password, and I kept the password out of the chat from then on.

**7. Claude and ChatGPT don't send the Tasks capability here.** Both clients connected and signed in, and the sales tools worked. But `generate_sales_report` refused the 12-month and 18-month requests with "needs MCP Tasks", because neither client advertised the Tasks extension. That is the server doing what it was built to do, so the task, progress, form and cancel steps could not be tested in these two clients. The fallback tools completed the report and left it waiting for approval.

## What I would do differently next time

- **Check the limits before step 5 and step 7, not at step 14.** Neon branches (10 per project), Cloudflare D1 databases and Hyperdrive configs (10 per account) all fill up as the steps grow. Choose the second project or second account when you start, and write the choice in `NOTES.md`.
- **Use the Hyperdrive helper from the start.** Passing JSON through PowerShell breaks, so use a script that reads the file.
- **Don't run helper scripts that do many jobs at once.** One provisioning script I found in my folder created databases, set passwords and deployed in one go. I deleted it. Small, separate commands are easier to check.
- **Check the client support matrix before testing a Tasks feature.** I would have saved time by knowing that these clients don't send the capability yet.
- **Never paste a connection string into a chat.** Keep it in `.env.owner` only.

## Client support

- Claude (web chat): Tasks not advertised in this connection, so the task tests could not run.
- ChatGPT: the same. The fallback tools work.
- I have not yet checked the [client support matrix](https://modelcontextprotocol.io/extensions/client-matrix) for the current status, and I'll update this note once I have.

## Reflection

What I learned: A remote MCP server has to fit the limits of each service it uses, such as Neon branches, Hyperdrive configs and sign-in databases, and those limits decide where each step lives. I also learned that a Tasks feature only works when the client tells the server it supports Tasks.
What was hard, and how I got past it: The hardest part was the limits and the account setup. Neon refused a new branch, Cloudflare refused a Hyperdrive config, and PowerShell broke the JSON. I got past each one by checking the limit first, moving the step to the second account, and using a small script to hand the file to the Cloudflare CLI.
What I will learn next on my own: I want to test the Tasks features in a client that supports them, and plan the database and account limits before I reach a step like this one. I also want to set secrets without ever pasting them into a chat.