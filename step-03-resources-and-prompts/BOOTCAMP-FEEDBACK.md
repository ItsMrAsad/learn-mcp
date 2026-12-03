# Bootcamp feedback: Step 03

Problems I ran into, and how to get past them. Checked on 4 December 2026.

**1. Removing and re-adding the connector every step is a hassle.**
On a paid Claude plan you can keep more than one custom connector. Add a new one for each step instead of removing the old one, and turn on only the current step's connector in each chat.

**2. The notification test can't run in the test runtime.**
The step asks you to watch the list-changed notification with two curl commands, and that works with `npm run dev`. But an automated test of the same thing fails with "Cannot perform I/O on behalf of a different request". Check the round trip by hand with curl, and let the automated test check only that the listen stream opens.

**3. Reading a resource or a prompt needs an extra header.**
If you test with curl or your own test code, `resources/read` and `prompts/get` fail with "the required Mcp-Name header is absent" unless you send the note's URI or the prompt's name in the `Mcp-Name` header. Ask Claude to add it.

**4. Clients don't show resources and prompts the same way.**
Claude's connector page lists only the tools. ChatGPT didn't show the note or the prompt in a menu, but asking in plain words worked. If you can't find them in a client, use the MCP Inspector's Resources and Prompts tabs for the screenshot, which the checklist allows.
