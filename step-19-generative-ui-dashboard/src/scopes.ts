// Scopes limit what a connection may do, per tool (step 16, risk R3). A token
// carries the scopes the person approved on the consent page. The server
// checks the one scope a tool needs on every call, so a token issued for
// reading cannot write, and a token for writing cannot manage the company.

export const READ_SCOPE = "stockroom:read";
export const WRITE_SCOPE = "stockroom:write";
export const ADMIN_SCOPE = "stockroom:admin";

// Every scope this server offers. Better Auth advertises them, so clients ask for them.
export const ALL_SCOPES = [READ_SCOPE, WRITE_SCOPE, ADMIN_SCOPE] as const;

// The scope each tool needs. The server refuses any tool that has no entry
// here (fail closed), and a test checks that every registered tool is listed.
export const TOOL_SCOPES: Record<string, (typeof ALL_SCOPES)[number]> = {
  // Reading: nothing is changed.
  answer_business_question: READ_SCOPE,
  compare_designs: READ_SCOPE,
  describe_schema: READ_SCOPE,
  find_products: READ_SCOPE,
  get_company_settings: READ_SCOPE,
  get_import_status: READ_SCOPE,
  get_report_status: READ_SCOPE,
  get_sales_summary: READ_SCOPE,
  list_company_members: READ_SCOPE,
  list_my_companies: READ_SCOPE,
  list_orders: READ_SCOPE,
  list_recent_events: READ_SCOPE,
  open_order_form: READ_SCOPE,
  search_sales_policy: READ_SCOPE,
  show_kpis: READ_SCOPE,
  view_draft: READ_SCOPE,

  // Writing: orders, drafts, imports, reports, subscriptions and policy text.
  add_policy_document: WRITE_SCOPE,
  add_to_draft: WRITE_SCOPE,
  bulk_import_orders: WRITE_SCOPE,
  clear_draft: WRITE_SCOPE,
  create_order: WRITE_SCOPE,
  generate_sales_report: WRITE_SCOPE,
  start_sales_report: WRITE_SCOPE,
  submit_draft: WRITE_SCOPE,
  subscribe_to_events: WRITE_SCOPE,

  // Company management: members, roles, settings, the playbook and report approval.
  approve_report: ADMIN_SCOPE,
  invite_member: ADMIN_SCOPE,
  remove_member: ADMIN_SCOPE,
  update_company_playbook: ADMIN_SCOPE,
  update_company_settings: ADMIN_SCOPE,
};

/** The scope a tool needs, or undefined when the tool is not listed (the server then refuses it). */
export function scopeFor(toolName: string): (typeof ALL_SCOPES)[number] | undefined {
  return TOOL_SCOPES[toolName];
}

/** The sentence a model shows the person when a connection lacks a scope. */
export function missingScopeMessage(scope: string): string {
  return `This connection does not have the "${scope}" permission for this action. ` +
    "Disconnect Stockroom and connect it again, and approve the permissions on the consent page.";
}
