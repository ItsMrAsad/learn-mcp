https://learn-mcp-step-15.asadurrehmanhq.workers.dev/mcp

# Step 15 notes: Events

## What I built

I copied Step 14 into `step-15-events` and gave it its own resources: a new D1 sign-in database, a new KV namespace, two Hyperdrive configs (shared and enterprise), two Neon branches, and four queues (order imports and events, each with a dead-letter queue).

For events, I added two event types: `order.created` and `sales.threshold_reached`. Each event is written to an `outbox_events` table in the same transaction as the sale, so an event is never lost if the write succeeds. After the write, the Worker sends the event ID to the events queue. The queue consumer marks the event as published. Clients choose their events with `subscribe_to_events`, which saves the list in each user's Durable Object. `list_recent_events` returns the events for the subscribed types, so clients without Events support still get them.

The test suite passed (15 files, 109 tests). The Worker is deployed, and `/mcp` asks for sign-in as it should.

## Screenshots

- `claude.png`: Claude after subscribing to `order.created`.
- `chatgpt.png`: ChatGPT after subscribing to `order.created`. It shows `sales.threshold_reached` as not subscribed, which is correct.
- `claude-no-products.png`: Claude's order test failing, because the company had no products or customers yet.

I still need a screenshot of an event that arrives. The screenshots above show the subscriptions, not a received event.

## Client support

I did not check the support matrix myself yet. The step's note says Claude had no Events support in November 2026, and ChatGPT had webhook-only support. In my tests, Claude and ChatGPT both accepted `subscribe_to_events`, but I have not yet seen an event arrive through either client.

## What happened, and how I got past it

1. **Neon branch count.** I thought the enterprise project was full. It was not. It had 8 branches, and I had misread the banner. I created the `step-15` branch from `step-14`.
2. **Password typed as SQL.** In the Neon SQL Editor, I first ran my password as SQL, which failed. I cleared the editor and ran the `ALTER ROLE` line again, as the step describes.
3. **Hyperdrive JSON in PowerShell.** `cf hyperdrive create --body (Get-Content ...)` said the JSON was invalid, because PowerShell removed the quotes. I used the helper script `.cloudflare/hyperdrive-create.mjs` from Step 14, which reads the file directly.
4. **Missing queues.** The first deploy failed because the import dead-letter queue did not exist. I created all four queues with `cf queues create`.
5. **Queue name already taken.** The deploy tried to create queues that already existed. I used `cf deploy --no-provision`.
6. **Deploy errors about consumers.** Some earlier attempts had left queue consumers behind, so the deploy failed with "already has a consumer". I deleted only the step 15 consumers, after I checked that they belonged to `learn-mcp-step-15`, and I recreated the events consumer.
7. **The CLI and the dashboard disagreed.** `cf queues consumers list` showed no consumer on the events queue, but creating one said it already existed. The Cloudflare dashboard showed the consumer linked to `learn-mcp-step-15`, and its settings matched the config. I trusted the dashboard for the link, then confirmed the settings with the CLI.
8. **Test run hung.** The test run printed `WorkflowTimeoutError` noise and did not finish. Old test processes were still running, so I stopped them. The next clean run passed.
9. **Secrets during deploy.** The deploy needed the auth secret. I wrote it to a temporary file, used `--secrets-file`, and deleted the file after each attempt. I never pasted a secret into chat.

## What I learned

- A deploy can change queue consumers even when it reports an error. After each deploy, I should check the consumers in the dashboard and in the CLI.
- Check the project and branch names before I create anything in Neon.
- PowerShell can break JSON passed in a command. A small script that reads a file is safer.
- Test processes can keep running after a failed run. Check for them before running the tests again.

## What I would improve

- Add a step in the README to run `npm run db:seed` for the test email, with the expected output, so the product and customer lists are not empty during the client test.
- Fix the seed script's error text, which still says "Step 09".
- Add a check after deploy that lists the queue consumers, so the learner knows whether the events queue is linked.
- Make `scripts/app-role.ts` match the Step 6 notes about the password, or change the notes to match the script.
- Test the order event end to end. The client test is not finished until an `order.created` event arrives in Claude or ChatGPT.

## Project defence

Not recorded yet.

## Reflection

1. What I learned: events need the database write and the queue message to stay in step, so the outbox pattern protects against lost events. I also learned to check queue consumers after every deploy.
2. What was hard and how I got past it: the deploy kept changing queue consumers. I fixed it by checking the dashboard and the CLI, and by using `--no-provision` so the deploy did not recreate queues.
3. What I will learn next on my own: how the Events extension delivers messages when a client supports it, and how to test the whole event flow in one run.
