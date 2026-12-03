# Bootcamp feedback: Step 02

Problems I ran into, and how to get past them. Checked on 3 December 2026.

**1. Wrangler offers to add the KV binding for you, with the wrong name.**
After `wrangler kv namespace create`, Wrangler asks "Would you like Wrangler to add it on your behalf?" and suggests the binding name `learn_mcp_step_02_notes`. The step's code expects `NOTES`. Answer **n**, and put the id it printed into your config under the binding `NOTES` (or ask Claude to).

**2. The first test can time out.**
The test runtime takes a few seconds to start, and the first test sometimes passes the 5-second limit. If you see "Test timed out in 5000ms", ask Claude to raise the test timeout.

**3. Claude may delete without asking.**
Marking `delete_note` as destructive is only a hint. In my test Claude deleted the note straight away, because of its own permission settings for the connector. Don't count on the client to ask: Step 16 adds a confirmation on the server.

**4. Notes are shared between Claude and ChatGPT.**
Both clients use the same server and storage, so deleting a note in one makes it disappear in the other. That's expected, but it can be confusing when you test one after the other. Create a fresh note in each client before you take its screenshot.
