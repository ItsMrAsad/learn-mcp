// Runs the eval set in evals/cases.json against Claude, in two parts.
//
//   1. Choice only. Claude gets your server's tool definitions and each prompt.
//      We check which tool it picks and with which arguments. Nothing is run.
//   2. Connector. The read-only prompts (connector: true) with your server attached through the MCP
//      connector, so Claude really calls the tools. Write tools are not in this part.
//
// The results go to evals/results.md. Widgets are NOT checked here: the API
// cannot show them, so record them in evals/manual-pass.md by hand.
//
// Put these in .dev.vars (never commit it):
//   ANTHROPIC_API_KEY  your Claude API key (costs a little per run)
//   EVAL_MCP_URL       the /mcp address of the server you test, e.g. your step 18 Worker
//   EVAL_MCP_TOKEN     a bearer token for a test user of that server
// Optional: EVAL_MODEL (default claude-sonnet-5-5).

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const { cases } = JSON.parse(readFileSync(join(root, "evals/cases.json"), "utf8"));
const env = { ...readDevVars(), ...process.env };
const model = env.EVAL_MODEL || "claude-sonnet-5-5";
const MCP_PROTOCOL = "2026-07-28";
// The MCP connector beta. Its tool list can be pinned, so a server change shows up as a diff.
const CONNECTOR_BETA = "mcp-client-2026-09-15";

function readDevVars() {
  const path = join(root, ".dev.vars");
  if (!existsSync(path)) return {};
  return Object.fromEntries(
    readFileSync(path, "utf8")
      .split(/\r?\n/)
      .map((line) => line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/))
      .filter(Boolean)
      .map((m) => [m[1], m[2]]),
  );
}

function need(name) {
  const value = env[name];
  if (!value || value.startsWith("replace-with")) throw new Error(`Set ${name} in .dev.vars first.`);
  return value;
}

async function claude(body, beta) {
  const headers = {
    "content-type": "application/json",
    "x-api-key": need("ANTHROPIC_API_KEY"),
    "anthropic-version": "2023-06-01",
  };
  if (beta) headers["anthropic-beta"] = beta;
  const res = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`Claude API answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

// Reads tools/list from your server. The reply may be plain JSON or one SSE event.
async function listTools() {
  const res = await fetch(need("EVAL_MCP_URL"), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${need("EVAL_MCP_TOKEN")}`,
      "mcp-method": "tools/list",
      "mcp-protocol-version": MCP_PROTOCOL,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: {
        _meta: {
          "io.modelcontextprotocol/protocolVersion": MCP_PROTOCOL,
          "io.modelcontextprotocol/clientInfo": { name: "stockroom-evals", version: "1.0.0" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`tools/list answered ${res.status}: ${text.slice(0, 300)}`);
  const json = text.trimStart().startsWith("{") ? JSON.parse(text) : JSON.parse(text.split("\n").filter((l) => l.startsWith("data:")).pop().slice(5));
  if (!json.result?.tools) throw new Error(`tools/list had no tools: ${text.slice(0, 300)}`);
  return json.result.tools;
}

// The arguments we expect must all be present with the same values. Extra arguments are fine.
const argsMatch = (expected = {}, actual = {}) =>
  Object.entries(expected).every(([key, value]) => JSON.stringify(actual?.[key]) === JSON.stringify(value));

const mark = (ok) => (ok ? "PASS" : "FAIL");

// Part 1: which tool does Claude pick, and with which arguments?
async function choicePart(tools) {
  const defs = tools.map(({ name, description, inputSchema }) => ({ name, description, input_schema: inputSchema }));
  const rows = [];
  for (const c of cases) {
    const reply = await claude({ model, max_tokens: 1024, tools: defs, messages: [{ role: "user", content: c.prompt }] });
    const picked = reply.content.find((block) => block.type === "tool_use");
    const pass = picked?.name === c.tool && argsMatch(c.args, picked?.input);
    rows.push({ id: c.id, expected: c.tool, got: picked?.name ?? "(no tool)", args: JSON.stringify(picked?.input ?? {}), pass });
  }
  return rows;
}

// Part 2: read-only prompts, with the server attached through the connector.
async function connectorPart() {
  const rows = [];
  for (const c of cases.filter((c) => c.connector)) {
    const reply = await claude(
      {
        model,
        max_tokens: 2048,
        mcp_servers: [{ type: "url", url: need("EVAL_MCP_URL"), name: "stockroom", authorization_token: need("EVAL_MCP_TOKEN") }],
        tools: [{ type: "mcp_toolset", mcp_server_name: "stockroom" }],
        messages: [{ role: "user", content: c.prompt }],
      },
      CONNECTOR_BETA,
    );
    const first = reply.content.find((block) => block.type === "mcp_tool_use");
    rows.push({ id: c.id, expected: c.tool, got: first?.name ?? "(no tool)", pass: first?.name === c.tool });
  }
  return rows;
}

function table(rows, withArgs) {
  const head = withArgs ? "| # | Expected tool | Claude picked | Arguments | Result |\n| --- | --- | --- | --- | --- |" : "| # | Expected tool | Claude picked | Result |\n| --- | --- | --- | --- |";
  const body = rows.map((r) => (withArgs ? `| ${r.id} | \`${r.expected}\` | \`${r.got}\` | \`${r.args}\` | ${mark(r.pass)} |` : `| ${r.id} | \`${r.expected}\` | \`${r.got}\` | ${mark(r.pass)} |`));
  return [head, ...body].join("\n");
}

const choice = await choicePart(await listTools());
const connector = await connectorPart();
const passed = (rows) => rows.filter((r) => r.pass).length;
const today = new Date().toISOString().slice(0, 10);

const report = [
  `# Automated eval run, ${today}`,
  "",
  `Model: \`${model}\`. Cases: ${cases.length}.`,
  "",
  `## Part 1: choice only (${passed(choice)} of ${choice.length} passed)`,
  "",
  table(choice, true),
  "",
  `## Part 2: connector, read-only cases (${passed(connector)} of ${connector.length} passed)`,
  "",
  table(connector, false),
  "",
].join("\n");

writeFileSync(join(root, "evals/results.md"), report);
console.log(`Part 1 (choice): ${passed(choice)} of ${choice.length} passed`);
console.log(`Part 2 (connector): ${passed(connector)} of ${connector.length} passed`);
console.log("Wrote evals/results.md");
if (passed(choice) < choice.length || passed(connector) < connector.length) process.exitCode = 1;
