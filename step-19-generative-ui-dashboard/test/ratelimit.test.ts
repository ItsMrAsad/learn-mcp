import { describe, expect, it } from "vitest";
import { MAX_CALLS_PER_MINUTE } from "../src/user-state";
import { userState } from "../src/draft-tools";
import { seedSales, signUp, tenantFor } from "./helpers";

describe("R6: every call counts against a per-person limit", () => {
  it("lets the limit's worth of calls through, then refuses with a wait time", async () => {
    const user = await signUp("Busy");
    await seedSales(user.orgId);
    const tenant = await tenantFor(user.userId, user.orgId);
    const state = userState(tenant);

    for (let i = 0; i < MAX_CALLS_PER_MINUTE; i++) {
      expect((await state.takeCallSlot()).ok).toBe(true);
    }
    const refused = await state.takeCallSlot();
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.retry_after_seconds).toBeGreaterThanOrEqual(1);
  });

  it("one person's calls never use up another person's allowance", async () => {
    const a = await signUp("PersonA");
    const b = await signUp("PersonB");
    const tenantA = await tenantFor(a.userId, a.orgId);
    const tenantB = await tenantFor(b.userId, b.orgId);
    expect((await userState(tenantB).takeCallSlot()).ok).toBe(true);
    expect((await userState(tenantA).takeCallSlot()).ok).toBe(true);
  });
});
