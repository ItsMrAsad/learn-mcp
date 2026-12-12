import {
  SkillsExtension,
  skillEntry,
  type Skill,
  type SkillSource,
  type SkillReadResult,
} from "@modelcontextprotocol/server/ext/skills";
import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import { loadPlaybook, renderPlaybook } from "./playbook";

// Skills over MCP: packaged know-how the server sends to every connected client.
// Each skill is a SKILL.md (frontmatter plus instructions). The shared skill is
// the same for everyone; the company playbook is built per caller.

const SHARED_PATH = "monthly-sales-review/SKILL.md";
const PLAYBOOK_PATH = "company-playbook/SKILL.md";

// Kept in code (not a separate file) so the Worker bundle and the tests read the same text.
export const MONTHLY_SALES_REVIEW = `---
name: monthly-sales-review
description: Prepare a monthly sales review for the signed-in company, with headline cards, a sales chart, an order table and a short summary with recommendations. Use it when the user asks for a monthly review, a month-end summary or how the month went.
---

# Monthly sales review

Work through these steps in order. Use only the tools this server offers, and keep every figure you report to the numbers those tools return.

1. Show the headline numbers. Call \`show_kpis\` with the date range the user gave. If they gave no range, use the last three months. The tool opens the headline cards by itself, so say briefly what they show.
2. Show the trend. Call \`get_sales_summary\` with \`group_by\` set to \`month\` and the same date range. The tool opens the sales chart by itself, so name the best and the weakest month, then move on.
3. Look at the detail behind the biggest month. Call \`list_orders\` for that month's date range. Read one page and note \`next_cursor\`. Only follow the cursor if the user asked for every order.
4. Check the targets. If the company playbook skill is loaded, compare the totals with its sales targets. If it is not loaded, say that you could not compare with targets.
5. Write the summary in plain words, in this order:
   - Total orders, units and revenue for the period, with the best and weakest month.
   - One sentence on the trend against the targets, or a note that no target was available.
   - Two or three recommendations. Each one names the figure it is based on.
6. Say what you could not check. Mention any page you did not read or any missing target.

Do not invent customers, products or figures. If a tool returns an error, report it and ask the user whether to try again.
`;

const SHARED_URI = `skill://${SHARED_PATH}`;
const PLAYBOOK_URI = `skill://${PLAYBOOK_PATH}`;

/** Builds the playbook skill for ONE caller. It reads only that caller's company. */
async function playbookFor(ctx: ServerContext): Promise<string> {
  return renderPlaybook(await loadPlaybook(ctx));
}

/**
 * The skill source. Each method receives the request's context, so the
 * company comes from the verified token, never from a skill URI.
 */
const source: SkillSource = {
  async list(_params, ctx) {
    const shared = await skillEntry("monthly-sales-review", { "SKILL.md": MONTHLY_SALES_REVIEW });
    const playbook = await skillEntry("company-playbook", { "SKILL.md": await playbookFor(ctx) });
    return { skills: [shared, playbook] satisfies Skill[] };
  },

  async get(uri, ctx) {
    if (uri === SHARED_URI) return skillEntry("monthly-sales-review", { "SKILL.md": MONTHLY_SALES_REVIEW });
    if (uri === PLAYBOOK_URI) return skillEntry("company-playbook", { "SKILL.md": await playbookFor(ctx) });
    return undefined;
  },

  async read(uri, ctx): Promise<SkillReadResult | undefined> {
    if (uri === SHARED_URI) return { text: MONTHLY_SALES_REVIEW, mimeType: "text/markdown" };
    if (uri === PLAYBOOK_URI) return { text: await playbookFor(ctx), mimeType: "text/markdown" };
    return undefined;
  },
};

// Lists and skill contents depend on the caller (the playbook does), so every
// answer is private: a shared cache must never hand one company's skill to another.
// The lifetime is short, so an admin's edit reaches members within a minute.
export function attachSkills(server: McpServer): void {
  new SkillsExtension({
    source,
    cacheHint: { cacheScope: "private", ttlMs: 60_000 },
    strict: true,
  }).attach(server);
}
