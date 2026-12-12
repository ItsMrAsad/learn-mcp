# Observability: where to look when something breaks

This server writes three kinds of data. Each answers a different question.

| Question | Where to look | What it holds |
| --- | --- | --- |
| What happened to this call? | **Logs** (Workers Logs) | One JSON line per tool call |
| Where did the time go? | **Traces** | The spans of one request: database transactions and queue sends |
| Is the server healthy overall? | **Metrics** (Workers metrics and analytics) | Requests, errors and CPU time over time |

Open the dashboard for your Worker, `learn-mcp-step-17`, under **Observability**. For live lines while you test, run `npx cf observability tail` from the step folder.

## Logs: one line per tool call

Every call to a tool writes one line like this:

```json
{"event":"tool_call","tool":"list_orders","outcome":"ok","durationMs":42,"orgId":"…","userId":"…"}
```

- `tool`: the tool that ran.
- `outcome`: `ok`, `error`, `refused` (the token lacks the tool's scope, or the call hit the per-person limit), or `asking` (a confirmation question, not a change yet).
- `durationMs`: how long the call took, in milliseconds.
- `orgId` and `userId`: the company and the person, as IDs.
- `errorType`: the class of a thrown error, such as `TypeError`, never its message.

**Never logged:** the arguments, the result text, a token, an email address or a secret. A log line is kept for days and read by people who should not see customer data, so the logger (`src/log.ts`) takes only these fields. The test `test/logs.test.ts` checks that no argument and no email reaches the log.

Useful filters in Workers Logs:

- `event = "tool_call" AND outcome = "error"`: calls that failed, with their tool name.
- `event = "tool_call" AND outcome = "refused"`: calls a client made without the permission it needed.
- `durationMs > 2000`: calls that were slow.

## Traces: where a slow call waited

Each request is a trace. Custom spans mark the parts this server owns:

- `neon.transaction`: one span for each database transaction (`src/tenant-data.ts`). A long span means the database was slow, or the connection through Hyperdrive was.
- `queue.send.import_batches` and `queue.send.event`: the time to hand work to a queue (`src/import-tools.ts` and `src/events.ts`).

Cloudflare adds its own spans for fetch calls, KV and D1. If a trace has no `neon.transaction` span, the call never reached the database. That usually means a refusal or a validation error, which the log line will show.

Traces are kept (`observability.traces.persist` is on in `cloudflare.config.ts`), so you can open an old trace from the dashboard.

## Metrics: is the server healthy?

Open **Metrics** for the Worker. Watch the error rate, the request count and the CPU time per request. A rise in CPU time with no rise in requests usually means one tool got slower, so find its log lines with `durationMs` and its trace.

## Common problems

| What the client says | First place to look | What to check |
| --- | --- | --- |
| "The tool is not available" or it never runs | Logs, filter by the tool name | Is there any line for it? If not, the client never called it: check the tool list and its description |
| "Missing permission" | Logs with `outcome = "refused"` | The connection's scopes, from step 16 |
| "Something went wrong" | Logs with `outcome = "error"` | The `errorType` tells you the class of failure |
| It is slow | Traces, then `durationMs` in the logs | Is `neon.transaction` long? Then look at the database and Hyperdrive |
| A queued import never finishes | Logs for `queue.send.import_batches`, then the import's status tool | Did the send span appear? Did the consumer log an error? |

## Not covered yet

- The steps of `GenerateSalesReport` (the Workflow) have no custom spans yet.
- Logs carry no trace ID, so a log line and its trace are matched by time and by the tool name.
