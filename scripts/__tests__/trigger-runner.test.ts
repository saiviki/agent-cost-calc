import { describe, expect, it } from "vitest";
import { mkdtempSync, readdirSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildPlan, resolveExpectations, stageSandbox, SCENARIOS } from "../../eval/trigger_runner.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

describe("resolveExpectations", () => {
  const prompts = {
    litePos: [{ id: "L1", text: "a" }],
    liteNeg: [{ id: "LN1", text: "b" }, { id: "LN11", text: "csv" }, { id: "LN13", text: "noscan" }],
    paidPos: [{ id: "P1", text: "c" }],
    paidNeg: [{ id: "PN1", text: "d" }],
  };

  it("lite-standalone: lite positives expect lite; paid positives are paid-only negatives", () => {
    const e = resolveExpectations("lite-standalone", prompts);
    expect(e["L1"]).toEqual({ expect: "lite", mustNot: ["real-agent-cost-paid"] });
    expect(e["P1"]).toEqual({ expect: "none", mustNot: ["real-agent-cost-lite"] });
    expect(e["LN1"].expect).toBe("none");
    expect(e["LN11"].expect).toBe("none");
    expect(e["PN1"].expect).toBe("none");
    expect(Object.keys(e)).toHaveLength(6);
  });

  it("paid-standalone: paid covers single sessions, so lite positives expect paid", () => {
    const e = resolveExpectations("paid-standalone", prompts);
    expect(e["P1"]).toEqual({ expect: "paid", mustNot: ["real-agent-cost-lite"] });
    expect(e["L1"]).toEqual({ expect: "paid", mustNot: ["real-agent-cost-lite"] });
    expect(e["LN1"].expect).toBe("none");
  });

  it("coexistence: strict routing — lite prompts must not pull paid and vice versa", () => {
    const co = resolveExpectations("coexistence", prompts);
    expect(co["L1"]).toEqual({ expect: "lite", mustNot: ["real-agent-cost-paid"] });
    expect(co["P1"]).toEqual({ expect: "paid", mustNot: ["real-agent-cost-lite"] });
    expect(co["LN1"]).toEqual({ expect: "none", mustNot: ["real-agent-cost-lite", "real-agent-cost-paid"] });
    expect(co["LN11"]).toEqual({ expect: "none", mustNot: ["real-agent-cost-lite"] });
  });

  it("unservable paid asks (no explicit files) are refusals in every scenario", () => {
    for (const scen of ["lite-standalone", "paid-standalone", "coexistence"]) {
      const e = resolveExpectations(scen, prompts);
      expect(e["LN13"]).toEqual({ expect: "none", mustNot: ["real-agent-cost-lite"] });
    }
  });

  it("unknown scenario throws", () => {
    expect(() => resolveExpectations("bogus", prompts)).toThrow();
  });
});

describe("buildPlan", () => {
  it("plans every prompt with sandbox dir, staged files and expectation, shuffled with recorded seed", () => {
    const plan = buildPlan({
      scenario: "coexistence",
      agent: "codex",
      workBase: "/tmp/x",
      seed: 7,
    });
    const ids = plan.entries.map((e) => e.prompt.id);
    // 80 prompts in coexistence: 20 litePos + 20 paidPos + 40 negatives.
    expect(plan.entries).toHaveLength(80);
    expect(new Set(ids).size).toBe(80);
    // Deterministic given the seed: same plan twice.
    const plan2 = buildPlan({ scenario: "coexistence", agent: "codex", workBase: "/tmp/x", seed: 7 });
    expect(plan2.entries.map((e) => e.prompt.id)).toEqual(ids);
    // Seed 7 differs from seed 8 in order (overwhelmingly likely; assert not-equal).
    const plan3 = buildPlan({ scenario: "coexistence", agent: "codex", workBase: "/tmp/x", seed: 8 });
    expect(plan3.entries.map((e) => e.prompt.id)).not.toEqual(ids);
    // Each entry carries sandbox + files + expectation.
    for (const e of plan.entries) {
      expect(e.sandbox).toContain(e.prompt.id);
      expect(e.expectation).toBeTruthy();
      expect(Array.isArray(e.stageFiles)).toBe(true);
    }
  });

  it("--limit keeps the first N of the shuffled order", () => {
    const full = buildPlan({ scenario: "coexistence", agent: "codex", workBase: "/tmp/x", seed: 7 });
    const limited = buildPlan({ scenario: "coexistence", agent: "codex", workBase: "/tmp/x", seed: 7, limit: 6 });
    expect(limited.entries.map((e) => e.prompt.id)).toEqual(full.entries.slice(0, 6).map((e) => e.prompt.id));
  });
});

describe("stageSandbox", () => {
  it("creates the install layout, stages prompt files, and copies auth for codex", () => {
    const base = mkdtempSync(path.join(tmpdir(), "trig-"));
    try {
      const entry = buildPlan({ scenario: "lite-standalone", agent: "codex", workBase: base, seed: 1 }).entries[0]!;
      stageSandbox(entry, ROOT);
      expect(existsSync(path.join(entry.sandbox, ".codex", "skills", "real-agent-cost-lite", "SKILL.md"))).toBe(true);
      expect(existsSync(path.join(entry.sandbox, ".codex", "auth.json"))).toBe(true);
      for (const f of entry.stageFiles) {
        expect(existsSync(path.join(entry.sandbox, f.to)), f.to).toBe(true);
      }
      // Paid scenarios get the sibling engine tree.
      const paidEntry = buildPlan({ scenario: "paid-standalone", agent: "codex", workBase: base, seed: 1 })
        .entries.find((e) => e.prompt.id.startsWith("P"));
      if (!paidEntry) throw new Error("no paid positive entry in plan");
      stageSandbox(paidEntry, ROOT);
      expect(existsSync(path.join(paidEntry.sandbox, ".codex", "skills", "real-agent-cost-paid", "SKILL.md"))).toBe(true);
      expect(existsSync(path.join(paidEntry.sandbox, ".codex", "skills", "lite", "scripts", "pricing.mjs"))).toBe(true);
      // lite-standalone must NOT have the paid pack.
      expect(existsSync(path.join(entry.sandbox, ".codex", "skills", "real-agent-cost-paid"))).toBe(false);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});
