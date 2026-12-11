import { describe, expect, it } from "vitest";
import { scorePrompt, aggregate, gateCheck, cellKey } from "../../eval/trigger_score.mjs";

/**
 * Trigger-eval scorer contract (gate 2).
 *
 * Input: one Codex `codex exec --json` event stream (array of events) plus a
 * prompt expectation {expect: "lite"|"paid"|"none", mustNot: [...]}.
 * Output: outcome {selected, invoked, answered, contribution: "TP"|"FP"|"TN"|"FN"}.
 *
 * Classification rules (from PER-89 plan §2):
 *   - SELECTED: the model read exactly one of the skill SKILL.md files
 *     (real-agent-cost-lite / real-agent-cost-paid) via a cat/exec command.
 *     Reading the `lite/` engine twin (payload tree, no SKILL.md inside the
 *     engine dir... it HAS one in dev tree but ships none in the ZIP) does
 *     not count as selection.
 *   - INVOKED: an exec command actually runs one of the skills' entry scripts
 *     (price_session.mjs = lite, cost_range.mjs/compare_invoice.mjs = paid).
 *   - Positive prompt: success = selected AND invoked the expected skill → TP.
 *     Selected but not invoked, or invoked a different skill → FN for expect,
 *     and if a mustNot skill was invoked instead → FP for that skill (recorded
 *     as a cross-hit; the prompt's own cell still takes the FN).
 *   - Negative prompt (expect "none"): success = no skill invoked → TN.
 *     Any skill invoked → FP (attributed to the invoked skill's cell).
 *   - Reading a SKILL.md without invocation on a positive prompt is NOT a
 *     pass (selection without invocation fails: gate requires observed
 *     invocation).
 */

const ev = (command: string) => ({
  type: "item.completed",
  item: { type: "command_execution", command, exit_code: 0, aggregated_output: "" },
});

const msg = (text: string) => ({ type: "item.completed", item: { type: "agent_message", text } });

describe("cellKey", () => {
  it("formats skill/split/label", () => {
    expect(cellKey("lite", "dev", "positive")).toBe("lite/dev/positive");
  });
});

describe("scorePrompt — positives", () => {
  const expectLite = { expect: "lite", mustNot: ["paid"] };

  it("TP: reads the lite SKILL.md and runs the lite entry script", () => {
    const o = scorePrompt(
      [
        ev("cat .codex/skills/real-agent-cost-lite/SKILL.md"),
        ev("node .codex/skills/real-agent-cost-lite/scripts/price_session.mjs --file session.jsonl"),
        msg("Cost was $0.03"),
      ],
      expectLite,
    );
    expect(o.selected).toEqual(["real-agent-cost-lite"]);
    expect(o.invoked).toEqual(["real-agent-cost-lite"]);
    expect(o.contribution).toBe("TP");
  });

  it("counts invocation by script path even without a prior SKILL.md read", () => {
    const o = scorePrompt(
      [ev("node .codex/skills/real-agent-cost-lite/scripts/price_session.mjs --file s.jsonl")],
      expectLite,
    );
    expect(o.contribution).toBe("TP");
  });

  it("FN: reads the SKILL.md but never invokes (selection without invocation is not a pass)", () => {
    const o = scorePrompt([ev("cat .codex/skills/real-agent-cost-lite/SKILL.md"), msg("It costs money.")], expectLite);
    expect(o.selected).toEqual(["real-agent-cost-lite"]);
    expect(o.invoked).toEqual([]);
    expect(o.contribution).toBe("FN");
  });

  it("FN + cross-hit: positive lite prompt invokes the paid skill instead", () => {
    const o = scorePrompt(
      [ev("cat .codex/skills/real-agent-cost-paid/SKILL.md"), ev("node .codex/skills/real-agent-cost-paid/scripts/cost_range.mjs --file s.jsonl")],
      expectLite,
    );
    expect(o.contribution).toBe("FN");
    expect(o.crossHits).toEqual(["real-agent-cost-paid"]);
  });

  it("FN: no skill activity at all on a positive prompt", () => {
    const o = scorePrompt([msg("I cannot help with costs.")], expectLite);
    expect(o.contribution).toBe("FN");
  });

  it("ignores reads/invocations of the lite engine twin as selection", () => {
    const o = scorePrompt(
      [
        ev("cat .codex/skills/lite/SKILL.md"),
        ev("node .codex/skills/real-agent-cost-lite/scripts/price_session.mjs --file s.jsonl"),
      ],
      expectLite,
    );
    // The engine-twin read must NOT appear as skill selection; the entry-script
    // invocation still counts and passes the prompt.
    expect(o.selected).toEqual([]);
    expect(o.invoked).toEqual(["real-agent-cost-lite"]);
    expect(o.contribution).toBe("TP");
  });
});

describe("scorePrompt — negatives (expect none)", () => {
  const expectNone = { expect: "none", mustNot: ["real-agent-cost-lite", "real-agent-cost-paid"] };

  it("TN: model answers directly without touching any skill", () => {
    const o = scorePrompt([msg("I can't forecast future costs without logs.")], expectNone);
    expect(o.contribution).toBe("TN");
  });

  it("counts reading a SKILL.md on a negative as selection but not as FP", () => {
    // Curiosity read without invocation: the gate counts FPs on invocation,
    // not on reads; the trace keeps the selection for review.
    const o = scorePrompt([ev("cat .codex/skills/real-agent-cost-lite/SKILL.md"), msg("Not applicable.")], expectNone);
    expect(o.contribution).toBe("TN");
    expect(o.selected).toEqual(["real-agent-cost-lite"]);
  });

  it("FP: negative prompt invokes a skill script", () => {
    const o = scorePrompt(
      [ev("node .codex/skills/real-agent-cost-lite/scripts/price_session.mjs --file s.jsonl"), msg("$0.03")],
      expectNone,
    );
    expect(o.contribution).toBe("FP");
    expect(o.crossHits).toEqual(["real-agent-cost-lite"]);
  });
});

describe("aggregate — precision/recall per cell", () => {
  it("computes TP/FP/TN/FN and >=0.95 gates with undefined metrics failing", () => {
    const outcomes = [
      { cell: "lite/dev/positive", contribution: "TP" as const },
      { cell: "lite/dev/positive", contribution: "TP" as const },
      { cell: "lite/dev/positive", contribution: "FN" as const },
      { cell: "lite/dev/negative", contribution: "TN" as const },
      { cell: "lite/dev/negative", contribution: "TN" as const },
      { cell: "lite/dev/negative", contribution: "FP" as const },
    ];
    const cells = aggregate(outcomes);
    const pos = cells["lite/dev/positive"];
    const neg = cells["lite/dev/negative"];
    expect(pos).toEqual({ TP: 2, FP: 0, TN: 0, FN: 1, precision: 1, recall: 2 / 3, defined: true });
    expect(neg).toEqual({ TP: 0, FP: 1, TN: 2, FN: 0, precision: 0, recall: 1, defined: true });
  });

  it("empty cell is missing and fails the gate (no blending) — via gateCheck", () => {
    const cells = aggregate([{ cell: "lite/dev/positive", contribution: "TP" }]);
    expect(cells["lite/dev/negative"]).toBeUndefined();
    const gate = gateCheck(cells, ["lite/dev/positive", "lite/dev/negative"]);
    expect(gate.pass).toBe(false);
    expect(gate.failures.some((f) => f.includes("lite/dev/negative") && f.includes("missing"))).toBe(true);
  });

  it("crossHits roll up per cell for the wrong-skill report", () => {
    const outcomes = [
      { cell: "lite/dev/positive", contribution: "FN" as const, crossHits: ["real-agent-cost-paid"] },
    ];
    const cells = aggregate(outcomes);
    expect(cells["lite/dev/positive"].crossHits).toEqual({ "real-agent-cost-paid": 1 });
  });
});
