// Structured logs for tool calls (step 17). One JSON line per call, so Workers
// Logs can filter and count by tool, company, outcome and duration.
//
// Only these fields are logged. Never the arguments, the result text, a token,
// an email address or a secret: a log line is kept for days and read by people
// who should not see customer data.

export type CallOutcome = "ok" | "error" | "refused" | "asking";

export type ToolCallLog = {
  event: "tool_call";
  tool: string;
  outcome: CallOutcome;
  durationMs: number;
  orgId?: string;
  userId?: string;
  // The class name of a thrown error (for example "TypeError"), never its message:
  // messages can carry data.
  errorType?: string;
};

export function logToolCall(fields: ToolCallLog): void {
  console.log(JSON.stringify(fields));
}

// The error class name, or "unknown" for anything that is not an Error.
export function errorTypeOf(error: unknown): string {
  return error instanceof Error ? error.name : "unknown";
}
