import { DurableObject } from "cloudflare:workers";

// One UserState object per signed-in user (named org:<orgId>:user:<userId>).
// It holds small, exact state that must not be out of date: a draft order built
// over several tool calls, and a count of recent write calls for the rate limit.
// It is NOT the business database. Orders are saved to Neon when submitted.

export const MAX_WRITES_PER_MINUTE = 20;
// Every /mcp call counts, reads included, so one person cannot run up the cost or flood the server.
export const MAX_CALLS_PER_MINUTE = 240;
const WINDOW_MS = 60_000;
export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000; // a draft untouched for a day is dropped
export const MAX_DRAFT_LINES = 20; // the same limit as create_order
const MAX_QUANTITY = 10_000;

const DRAFT_KEY = "draft";
const WRITES_KEY = "writes";
const CALLS_KEY = "calls";
const SUBSCRIPTIONS_KEY = "subscriptions";

export type DraftLine = { product_id: number; quantity: number };
export type Draft = { customer_id: number; lines: DraftLine[]; updated_at: number };
export type WriteSlot = { ok: true; remaining: number } | { ok: false; retry_after_seconds: number };

export class UserState extends DurableObject<Env> {
  // Why this is safe without locks: a Durable Object runs one request at a time,
  // and an input gate holds other requests back while a storage call is in
  // progress. So "read the count, then write it back" can't interleave with
  // another call for the same user, even when the calls arrive together.

  /** Counts one write against the per-minute limit, or says when to retry. */
  async takeWriteSlot(): Promise<WriteSlot> {
    return this.takeSlot(WRITES_KEY, MAX_WRITES_PER_MINUTE);
  }

  /** Counts one /mcp call against the per-minute call limit, for every tool, read or write. */
  async takeCallSlot(): Promise<WriteSlot> {
    return this.takeSlot(CALLS_KEY, MAX_CALLS_PER_MINUTE);
  }

  private async takeSlot(key: string, max: number): Promise<WriteSlot> {
    const now = Date.now();
    const recent = ((await this.ctx.storage.get<number[]>(key)) ?? []).filter((t) => now - t < WINDOW_MS);
    if (recent.length >= max) {
      await this.ctx.storage.put(key, recent);
      // recent[0] is the oldest call in the window; its slot frees up first.
      const retryMs = recent[0] + WINDOW_MS - now;
      return { ok: false, retry_after_seconds: Math.max(1, Math.ceil(retryMs / 1000)) };
    }
    recent.push(now);
    await this.ctx.storage.put(key, recent);
    return { ok: true, remaining: max - recent.length };
  }

  /** The event types this user wants to hear about. Kept per user, so one user's choice never reaches another. */
  async getSubscriptions(): Promise<string[]> {
    return (await this.ctx.storage.get<string[]>(SUBSCRIPTIONS_KEY)) ?? [];
  }

  /** Replaces the subscriptions in full. The caller has already checked each type against the known events. */
  async setSubscriptions(types: string[]): Promise<string[]> {
    const unique = [...new Set(types)];
    if (unique.length === 0) await this.ctx.storage.delete(SUBSCRIPTIONS_KEY);
    else await this.ctx.storage.put(SUBSCRIPTIONS_KEY, unique);
    return unique;
  }

  async getDraft(): Promise<Draft | null> {
    return (await this.ctx.storage.get<Draft>(DRAFT_KEY)) ?? null;
  }

  /** Adds units of one product, or raises the quantity if it is already on the draft. */
  async addLine(customerId: number, line: DraftLine): Promise<{ draft: Draft } | { error: string }> {
    const draft: Draft = (await this.getDraft()) ?? { customer_id: customerId, lines: [], updated_at: 0 };
    if (draft.customer_id !== customerId) {
      return {
        error: `The draft is for customer ${draft.customer_id}. Call clear_draft first if you want to start one for customer ${customerId}.`,
      };
    }
    const existing = draft.lines.find((l) => l.product_id === line.product_id);
    if (existing) {
      const total = existing.quantity + line.quantity;
      if (total > MAX_QUANTITY) return { error: `Product ${line.product_id} would reach ${total} units. The limit is ${MAX_QUANTITY}.` };
      existing.quantity = total;
    } else {
      if (draft.lines.length >= MAX_DRAFT_LINES) {
        return { error: `A draft holds at most ${MAX_DRAFT_LINES} products. Submit it or clear it first.` };
      }
      draft.lines.push(line);
    }
    draft.updated_at = Date.now();
    await this.ctx.storage.put(DRAFT_KEY, draft);
    // Each change pushes the expiry back a day, so only idle drafts are dropped.
    await this.ctx.storage.setAlarm(draft.updated_at + DRAFT_TTL_MS);
    return { draft };
  }

  async clearDraft(): Promise<void> {
    await this.ctx.storage.delete(DRAFT_KEY);
    await this.ctx.storage.deleteAlarm();
  }

  /**
   * Clears the draft only if nobody changed it since the caller read it. This
   * stops a line added during a submit from being lost with the old draft.
   */
  async clearDraftIfUnchanged(updatedAt: number): Promise<boolean> {
    const draft = await this.getDraft();
    if (!draft || draft.updated_at !== updatedAt) return false;
    await this.clearDraft();
    return true;
  }

  /** Runs when the alarm fires: drop the draft if it has been idle for a day. */
  async alarm(): Promise<void> {
    const draft = await this.getDraft();
    if (!draft) return;
    const expiresAt = draft.updated_at + DRAFT_TTL_MS;
    if (Date.now() >= expiresAt) {
      await this.clearDraft();
    } else {
      await this.ctx.storage.setAlarm(expiresAt);
    }
  }
}
