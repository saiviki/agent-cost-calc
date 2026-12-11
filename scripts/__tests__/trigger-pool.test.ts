import { describe, expect, it } from "vitest";
import { runPool } from "../../eval/trigger_runner.mjs";

describe("runPool", () => {
  it("runs every task and preserves per-task results by index", async () => {
    const jobs = [1, 2, 3, 4, 5].map((n) => async () => n * 10);
    const results = await runPool(jobs, 2);
    expect(results.map((r) => r.ok)).toEqual([true, true, true, true, true]);
    expect(results.map((r) => (r.ok ? r.value : null))).toEqual([10, 20, 30, 40, 50]);
  });

  it("captures rejected tasks without killing the pool", async () => {
    const jobs = [
      async () => 1,
      async () => {
        throw new Error("boom");
      },
      async () => 3,
    ];
    const results = await runPool(jobs, 2);
    expect(results[0]).toEqual({ ok: true, value: 1 });
    expect(results[1]?.ok).toBe(false);
    if (!results[1]?.ok) expect(results[1].error).toBe("boom");
    expect(results[2]).toEqual({ ok: true, value: 3 });
  });

  it("never exceeds the concurrency cap", async () => {
    let inFlight = 0;
    let peak = 0;
    const jobs = Array.from({ length: 8 }, () => async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 10));
      inFlight -= 1;
      return true;
    });
    await runPool(jobs, 3);
    expect(peak).toBeLessThanOrEqual(3);
  });

  it("empty job list resolves immediately", async () => {
    expect(await runPool([], 4)).toEqual([]);
  });
});
