import { env, tracing } from "cloudflare:workers";
import type { Client } from "pg";
import { z } from "zod";
import { resolveRoute, withTenantTransaction } from "./tenant-data";

// Business events. Two kinds so far:
//   order.created           a new order was saved (one per order)
//   sales.threshold_reached this month's sales passed the company's threshold (once per month)
//
// Each event is written to the outbox table (db/migrations/0014_events.sql) in
// the SAME transaction as the change that caused it. After the commit, a small
// queue message points at the row. The queue never carries the payload, so a
// lost message can't lose an event: list_recent_events reads the outbox.

export const EVENT_TYPES = ["order.created", "sales.threshold_reached"] as const;
export const EventType = z.enum(EVENT_TYPES);
export type EventType = z.infer<typeof EventType>;

// The queue and its dead-letter queue. The step number keeps later steps from
// consuming this step's messages (the same rule as the import queue).
export const EVENTS_QUEUE = "learn-mcp-step-18-events";
export const EVENTS_DLQ = "learn-mcp-step-18-events-dlq";
// Matches the production and staging names alike (see isImportDeadLetter in imports.ts).
export const isEventsQueue = (queue: string): boolean => queue.endsWith("-events") || queue.endsWith("-events-dlq");
export const isEventsDeadLetter = (queue: string): boolean => queue.endsWith("-events-dlq");

// Small payloads. A client that needs more calls a tool, which applies the
// usual checks. customer_name is text from the business's own records, so it
// is data, not instructions, and it is cut short.
export const OrderCreatedPayload = z.object({
  order_id: z.number().int(),
  order_ref: z.string(),
  order_date: z.string(),
  customer_id: z.number().int(),
  customer_name: z.string().max(120),
  line_count: z.number().int(),
  total: z.number(),
});
export type OrderCreatedPayload = z.infer<typeof OrderCreatedPayload>;

export const ThresholdPayload = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  total: z.number(),
  threshold: z.number(),
});
export type ThresholdPayload = z.infer<typeof ThresholdPayload>;

// What goes on the queue: which company, and which outbox row.
export const EventMessage = z.object({
  orgId: z.string().min(1),
  eventId: z.uuid(),
});
export type EventMessage = z.infer<typeof EventMessage>;

const round2 = (n: number) => Math.round(n * 100) / 100;

// Inserts one event. The unique key makes a repeat a no-op, so this returns null
// when the event already exists.
async function insertEvent(db: Client, orgId: string, type: EventType, dedupeKey: string, payload: unknown): Promise<string | null> {
  const { rows } = await db.query<{ event_id: string }>(
    `INSERT INTO outbox_events (org_id, event_type, dedupe_key, payload)
     VALUES ($1, $2, $3, $4::jsonb)
     ON CONFLICT (org_id, event_type, dedupe_key) DO NOTHING
     RETURNING event_id`,
    [orgId, type, dedupeKey, JSON.stringify(payload)],
  );
  return rows[0]?.event_id ?? null;
}

/**
 * Writes the events for one new order, inside the order's own transaction.
 * Returns the IDs of the events that are new, so the caller can queue them after the commit.
 */
export async function recordOrderEvents(
  db: Client,
  orgId: string,
  order: { order_id: number; order_ref: string; order_date: string; customer: string; lines: unknown[]; total: number },
  customerId: number,
): Promise<string[]> {
  const created = OrderCreatedPayload.parse({
    order_id: order.order_id,
    order_ref: order.order_ref,
    order_date: order.order_date,
    customer_id: customerId,
    customer_name: order.customer.slice(0, 120),
    line_count: order.lines.length,
    total: order.total,
  });
  const ids = [await insertEvent(db, orgId, "order.created", String(order.order_id), created)];

  const threshold = await recordThresholdIfCrossed(db, orgId, order.order_date);
  ids.push(threshold);
  return ids.filter((id): id is string => id !== null);
}

/**
 * Sends sales.threshold_reached once per month, the first time the month's
 * total reaches the company's threshold. The threshold lives in
 * company_settings (step 7); 0 turns the event off.
 */
async function recordThresholdIfCrossed(db: Client, orgId: string, orderDate: string): Promise<string | null> {
  const { rows: [settings] } = await db.query<{ threshold: number }>(
    `SELECT sales_threshold::float8 AS threshold FROM public.company_settings WHERE org_id = $1`,
    [orgId],
  );
  const threshold = settings?.threshold ?? 0;
  if (threshold <= 0) return null;

  const month = orderDate.slice(0, 7);
  // This runs in the order's transaction, so the order just written is counted.
  const { rows: [sum] } = await db.query<{ total: number }>(
    `SELECT coalesce(sum(oi.quantity * oi.unit_price), 0)::float8 AS total
       FROM orders o
       JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
      WHERE o.org_id = $1 AND to_char(o.order_date, 'YYYY-MM') = $2`,
    [orgId, month],
  );
  if (sum.total < threshold) return null;

  const payload = ThresholdPayload.parse({ month, total: round2(sum.total), threshold: round2(threshold) });
  return insertEvent(db, orgId, "sales.threshold_reached", month, payload);
}

/** Sends one queue message per new event, after the commit. A failed send is logged, and the outbox row still holds the event. */
export async function queueEvents(orgId: string, eventIds: string[]): Promise<void> {
  for (const eventId of eventIds) {
    try {
      // Step 17: a span for each queue send, next to the trace of the call that caused it.
      await tracing.enterSpan("queue.send.event", () => env.EVENTS.send(EventMessage.parse({ orgId, eventId })));
    } catch {
      // Log the company and event ID only, never the payload.
      console.error("Could not queue an event; it stays in the outbox", { company: orgId, eventId });
    }
  }
}

export const EventView = z.object({
  event_id: z.string(),
  type: EventType,
  created_at: z.string(),
  payload: z.record(z.string(), z.unknown()),
});
export type EventView = z.infer<typeof EventView>;

/** The newest events of the given types, read from the outbox. Read-only, so it can't change anything. */
export async function listRecentEvents(db: Client, orgId: string, types: EventType[], limit: number): Promise<EventView[]> {
  const { rows } = await db.query<{ event_id: string; event_type: EventType; created_at: Date; payload: Record<string, unknown> }>(
    `SELECT event_id, event_type, created_at, payload
       FROM outbox_events
      WHERE org_id = $1 AND event_type = ANY($2::text[])
      ORDER BY created_at DESC, event_id DESC
      LIMIT $3`,
    [orgId, types, limit],
  );
  return rows.map((r) => ({
    event_id: r.event_id,
    type: r.event_type,
    created_at: new Date(r.created_at).toISOString(),
    payload: r.payload,
  }));
}

/**
 * The consumer's work for one event. Marking a row published twice changes
 * nothing, so a redelivered message is harmless. This is where a push or
 * webhook delivery would fan the event out to subscribers.
 */
export async function publishEvent(message: EventMessage): Promise<void> {
  const route = await resolveRoute(message.orgId);
  await withTenantTransaction(env[route.binding], message.orgId, async (db) => {
    await db.query(
      `UPDATE outbox_events SET published_at = coalesce(published_at, now())
        WHERE org_id = $1 AND event_id = $2`,
      [message.orgId, message.eventId],
    );
  });
}

/**
 * The queue handler for the events queue and its dead-letter queue. A message
 * that can't be parsed is dropped, since retrying it can't help. A message
 * whose work fails is retried. The dead-letter queue only logs, because the
 * outbox row is still there.
 */
export async function handleEventBatch(batch: MessageBatch<unknown>): Promise<void> {
  if (isEventsDeadLetter(batch.queue)) {
    for (const message of batch.messages) {
      console.error("An event message was set aside; the event stays in the outbox", { queue: batch.queue });
      message.ack();
    }
    return;
  }
  for (const message of batch.messages) {
    const parsed = EventMessage.safeParse(message.body);
    if (!parsed.success) {
      console.error("Dropped a malformed event message", { queue: batch.queue });
      message.ack();
      continue;
    }
    try {
      await publishEvent(parsed.data);
      message.ack();
    } catch {
      console.error("Event publish failed, will retry", { company: parsed.data.orgId });
      message.retry();
    }
  }
}
