# Bootcamp feedback: Step 00 and Step 01

Problems I ran into, and how to get past them. Checked on 3 December 2026.

## Step 00

**1. The Node.js update gives you version 26, not 24.**
The README asks for Node 24, but the update now installs Node 26. That's fine: everything in Step 01 works on it. On Windows, update with `winget upgrade OpenJS.NodeJS.LTS`, then open a new terminal.

## Step 01

**2. Wrangler doesn't work right after `npm install`.**
npm now asks you to approve some packages before they finish installing. If you see warnings about "allow-scripts", ask Claude to approve only `esbuild` and `workerd` (Cloudflare's build tools).

**3. The test from instruction 5 fails the first time.**
The new MCP version is strict about what each request must include. If the test fails with "Missing Host header" or "Mcp-Method header is absent", the server is fine: ask Claude to fix the test's requests for the 2026-07-28 spec.

**4. The MCP Inspector looks different.**
It opens with three demo servers already listed, which you can ignore. Click **Add Servers**, change **Transport** to **streamable-http** (it starts on stdio), paste your local URL, then turn on your server's switch.

**5. ChatGPT asks for OAuth.**
When you add your server in ChatGPT, Authentication is set to **OAuth**. Change it to **No authentication**, because this step has no sign-in yet.

**6. In Claude, the connector shows up under Plugins.**
After you add it, look for it on the **Plugins** page. That's also where you'll find it again to change its URL in the next step.

**7. Tip: use the same connector name in every step.**
Each step has a new URL, and Claude's Free plan allows only one custom connector. I named mine **Stockroom** and only change the URL each step, so it's easy to follow.
