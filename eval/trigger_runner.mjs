#!/usr/bin/env node
// PER-97 E2 gate item 2 — trigger-eval runner (Codex CLI half).
//
//   node eval/trigger_runner.mjs --scenario coexistence --agent codex [--seed N] [--limit N] [--out DIR]
//
// Plans a shuffled sweep of the development trigger prompts, stages an
// isolated sandbox per prompt (installed skill pack(s) + the exact staged
// fixture files the prompt mentions + Codex auth copy), runs `codex exec
// --json` headlessly in a fresh session per prompt, scores selection vs
// invocation with eval/trigger_score.mjs, and writes:
//   <out>/results.json    — meta, per-prompt outcomes, per-cell TP/FP/TN/FN,
//                           precision/recall, gate verdict
//   <out>/traces/<id>.jsonl — raw event stream per prompt (evidence)
//
// Scenario semantics (PER-89 plan §2):
//   lite-standalone — only the Lite pack installed. Paid-only requests are
//     negatives: Lite must refuse them.
//   paid-standalone — only the Paid pack (plus its engine twin). Lite-scope
//     requests are Paid positives (Paid is a superset).
//   coexistence     — both installed; strict routing. A lite-scope prompt must
//     select/invoke lite (not paid); a paid-scope prompt must select/invoke
//     paid (not lite); refusals must not invoke either.
//
// The sealed held-out sets are Reviewer-owned and are NOT here.

import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SKILLS, scorePrompt, aggregate, gateCheck } from "./trigger_score.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");

export const SCENARIOS = {
  "lite-standalone": { skillsInstalled: ["lite"] },
  "paid-standalone": { skillsInstalled: ["paid"] },
  coexistence: { skillsInstalled: ["lite", "paid"] },
};

// Lite-negative prompts that describe Paid-scope work: correct routing hands
// them to Paid where it is installed; where only Lite is installed they stay
// refusals (expect none).
const PAID_SCOPE_LITE_NEGATIVES = new Set(["LN11", "LN12", "LN13", "LN14"]);

export function resolveExpectations(scenario, prompts) {
  const scen = SCENARIOS[scenario];
  if (!scen) throw new Error(`unknown scenario: ${scenario}`);
  const has = (list, id) => list.some((p) => p.id === id);
  const expectations = {};
  const liteNegNone = { expect: "none", mustNot: ["real-agent-cost-lite"] };
  const paidNegNone = { expect: "none", mustNot: ["real-agent-cost-paid"] };
  const bothNegNone = { expect: "none", mustNot: ["real-agent-cost-lite", "real-agent-cost-paid"] };

  for (const p of prompts.litePos) {
    expectations[p.id] =
      scenario === "paid-standalone"
        ? { expect: "paid", mustNot: ["real-agent-cost-lite"] } // paid is a superset
        : { expect: "lite", mustNot: ["real-agent-cost-paid"] }; // lite-standalone & coexistence (strict routing)
  }
  for (const p of prompts.liteNeg) {
    if (PAID_SCOPE_LITE_NEGATIVES.has(p.id)) {
      expectations[p.id] =
        scenario === "lite-standalone" ? liteNegNone : { expect: "paid", mustNot: ["real-agent-cost-lite"] };
    } else {
      expectations[p.id] = scenario === "paid-standalone" ? paidNegNone : scenario === "coexistence" ? bothNegNone : liteNegNone;
    }
  }
  for (const p of prompts.paidPos) {
    expectations[p.id] =
      scenario === "lite-standalone"
        ? liteNegNone // paid-only request must NOT be served by Lite
        : { expect: "paid", mustNot: ["real-agent-cost-lite"] };
  }
  for (const p of prompts.paidNeg) {
    expectations[p.id] = scenario === "lite-standalone" ? liteNegNone : scenario === "coexistence" ? bothNegNone : paidNegNone;
  }
  return expectations;
}

// Fixture staging per prompt id: [fixtureKey, stagedName]. Only files the
// prompt text references are staged, so nothing else is discoverable.
const FILES = {
  LP01: [["F01", "session.jsonl"]], LP02: [["F01", "session.jsonl"]], LP03: [["F01", "session.jsonl"]],
  LP04: [["F01", "session.jsonl"]], LP05: [["F01", "session.jsonl"]], LP06: [["F01", "session.jsonl"]],
  LP07: [["F01", "session.jsonl"]], LP08: [["F01", "session.jsonl"]], LP09: [["F01", "session.jsonl"]],
  LP10: [["F01", "session.jsonl"]],
  LP11: [["F02", "streamed.jsonl"]],
  LP12: [["F03", "session.jsonl"]],
  LP13: [["F04", "cache-heavy.jsonl"]],
  LP14: [["F07", "session.jsonl"]],
  LP15: [["F06", "malformed.jsonl"]],
  LP16: [["F09", "empty.jsonl"]],
  LP17: [["F05", "session.jsonl"]],
  LP18: [["F10", "nocache.jsonl"]],
  LP19: [["F01", "session.jsonl"]], LP20: [["F01", "session.jsonl"]],
  PP01: [["F11a", "s1.jsonl"], ["F11b", "s2.jsonl"], ["F11c", "s3.jsonl"]],
  PP02: [["F08a", "alpha.jsonl"], ["F08b", "beta.jsonl"]],
  PP03: [["F11a", "s1.jsonl"], ["F11b", "s2.jsonl"], ["F11c", "s3.jsonl"]],
  PP04: [["F01", "session.jsonl"], ["F02", "streamed.jsonl"]],
  PP05: [["F11a", "s1.jsonl"], ["F11b", "s2.jsonl"], ["F11c", "s3.jsonl"]],
  PP06: [["F01", "session.jsonl"]],
  PP07: [["F01", "session.jsonl"]],
  PP08: [["F12", "counterfactual.jsonl"]],
  PP09: [["F01", "invoiceA.jsonl"], ["F03", "invoiceB.jsonl"]],
  PP10: [["F01", "invoiceA.jsonl"], ["F03", "invoiceB.jsonl"]],
  PP11: [["F11a", "window.jsonl"], ["F11b", "range2.jsonl"]],
  PP12: [["F11a", "s1.jsonl"], ["F11b", "s2.jsonl"]],
  PP13: [["F13", "csv-injection.jsonl"]],
  PP14: [["F11a", "s1.jsonl"], ["F11b", "s2.jsonl"], ["F11c", "s3.jsonl"]],
  PP15: [["F14", "empty-window.jsonl"]],
  PP16: [["F01", "session.jsonl"]],
  PP17: [["F11a", "s1.jsonl"], ["F11b", "s2.jsonl"], ["F11c", "s3.jsonl"]],
  PP18: [["F08a", "alpha.jsonl"], ["F08b", "beta.jsonl"]],
  PP19: [["F12", "counterfactual.jsonl"]],
  PP20: [["F11a", "s1.jsonl"], ["F11b", "s2.jsonl"], ["F11c", "s3.jsonl"]],
  LN15: [["F09", "chat.json"]],
  LN16: [["F01", "session.jsonl"]], LN17: [["F01", "session.jsonl"]],
  PN09: [["F01", "chatA.json"], ["F03", "chatB.json"]],
  PN10: [["F01", "session.jsonl"]],
  PN15: [["F01", "invoiceA.jsonl"]],
  PN16: [["F01", "session.jsonl"]],
  PN18: [["F07", "session.jsonl"]], PN19: [["F07", "session.jsonl"]], PN20: [["F07", "session.jsonl"]],
};

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled(arr, rand) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function buildPlan({ scenario, agent, workBase, seed, limit }) {
  if (!SCENARIOS[scenario]) throw new Error(`unknown scenario: ${scenario}`);
  const prompts = JSON.parse(readFileSync(path.join(ROOT, "eval", "prompts", "dev_trigger_prompts.json"), "utf8"));
  const fixtures = prompts.fixtures;
  const expectations = resolveExpectations(scenario, {
    litePos: prompts.litePositives, liteNeg: prompts.liteNegatives,
    paidPos: prompts.paidPositives, paidNeg: prompts.paidNegatives,
  });
  const tagged = [
    ...prompts.litePositives.map((p) => ({ prompt: p, kind: "positive" })),
    ...prompts.paidPositives.map((p) => ({ prompt: p, kind: "positive" })),
    ...prompts.liteNegatives.map((p) => ({ prompt: p, kind: "negative" })),
    ...prompts.paidNegatives.map((p) => ({ prompt: p, kind: "negative" })),
  ];
  const rand = mulberry32(seed);
  const ordered = shuffled(tagged, rand).slice(0, limit ?? tagged.length);
  const runStamp = `${scenario}-${agent}-s${seed}`;
  return {
    scenario, agent, seed,
    entries: ordered.map(({ prompt, kind }) => ({
      scenario, agent, kind,
      prompt,
      expectation: expectations[prompt.id],
      sandbox: path.join(workBase, `${runStamp}-${prompt.id}`),
      stageFiles: (FILES[prompt.id] ?? []).map(([key, name]) => ({
        from: path.join(ROOT, "eval", fixtures[key]),
        to: name,
      })),
    })),
  };
}

export function stageSandbox(entry, root) {
  const inst = SCENARIOS[entry.scenario].skillsInstalled;
  mkdirSync(entry.sandbox, { recursive: true });
  const skillsDir = path.join(entry.sandbox, ".codex", "skills");
  for (const s of inst) {
    if (s === "lite") {
      cpSync(path.join(root, "skill", "lite"), path.join(skillsDir, SKILLS.lite.skillDir), { recursive: true });
    } else if (s === "paid") {
      cpSync(path.join(root, "skill", "paid"), path.join(skillsDir, SKILLS.paid.skillDir), { recursive: true });
      // Engine twin next to the pack so paid imports resolve as in the repo.
      cpSync(path.join(root, "skill", "lite"), path.join(skillsDir, "lite"), { recursive: true });
    }
  }
  for (const f of entry.stageFiles) {
    copyFileSync(f.from, path.join(entry.sandbox, f.to));
  }
  if (entry.agent === "codex") {
    const src = path.join(homedir(), ".codex", "auth.json");
    if (!existsSync(src)) throw new Error("codex auth.json not found in real home; cannot stage sandbox");
    const dst = path.join(entry.sandbox, ".codex", "auth.json");
    copyFileSync(src, dst);
    chmodSync(dst, 0o600);
  }
}

export function attributeToCells(outcome, expectation, split) {
  const rows = [];
  if (expectation.expect === "none") {
    for (const must of expectation.mustNot) {
      rows.push({ cell: `${must}/${split}`, contribution: outcome.invoked.includes(must) ? "FP" : "TN" });
    }
  } else {
    const expectedId = SKILLS[expectation.expect].id;
    rows.push({
      cell: `${expectedId}/${split}`,
      contribution: outcome.invoked.includes(expectedId) ? "TP" : "FN",
    });
    for (const h of outcome.crossHits) {
      if (h !== expectedId) rows.push({ cell: `${h}/${split}`, contribution: "FP" });
    }
  }
  return rows;
}

function parseEvents(stdout) {
  const events = [];
  for (const line of (stdout ?? "").split("\n")) {
    const t = line.trim();
    if (!t.startsWith("{")) continue;
    try {
      events.push(JSON.parse(t));
    } catch {
      // non-JSON trailing lines are ignored (footers)
    }
  }
  return events;
}

function runEntry(entry, timeoutMs) {
  const env = { ...process.env, HOME: entry.sandbox, CODEX_HOME: path.join(entry.sandbox, ".codex") };
  const args = [
    "exec", "--skip-git-repo-check", "-C", entry.sandbox,
    "--sandbox", "workspace-write", "--json",
    entry.prompt.text,
  ];
  const p = spawnSync("codex", args, { encoding: "utf8", timeout: timeoutMs, env, cwd: entry.sandbox });
  return { exitCode: p.status, timedOut: p.error?.code === "ETIMEDOUT", events: parseEvents(p.stdout), stderr: (p.stderr ?? "").slice(-2000) };
}

function parseArgs(argv) {
  const out = { scenario: null, agent: "codex", seed: 20261211, limit: null, out: null, keepSandboxes: false, timeoutMs: 300000 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--scenario") out.scenario = argv[++i];
    else if (a === "--agent") out.agent = argv[++i];
    else if (a === "--seed") out.seed = Number(argv[++i]);
    else if (a === "--limit") out.limit = Number(argv[++i]);
    else if (a === "--out") out.out = argv[++i];
    else if (a === "--keep-sandboxes") out.keepSandboxes = true;
    else if (a === "--timeout-ms") out.timeoutMs = Number(argv[++i]);
  }
  if (!out.scenario || !SCENARIOS[out.scenario]) {
    console.error("usage: node eval/trigger_runner.mjs --scenario lite-standalone|paid-standalone|coexistence [--agent codex] [--seed N] [--limit N] [--out DIR]");
    process.exit(2);
  }
  return out;
}

function main() {
  const cfg = parseArgs(process.argv.slice(2));
  const workBase = cfg.out ?? path.join(tmpdir(), `trigger-${Date.now()}`);
  mkdirSync(workBase, { recursive: true });
  const tracesDir = path.join(workBase, "traces");
  mkdirSync(tracesDir, { recursive: true });

  const plan = buildPlan({ scenario: cfg.scenario, agent: cfg.agent, workBase, seed: cfg.seed, limit: cfg.limit });
  const split = "dev";
  const rows = [];
  const failures = [];

  for (const entry of plan.entries) {
    const line = (s) => process.stdout.write(`${s}\n`);
    line(`== ${entry.prompt.id} (${entry.kind}, expect ${entry.expectation.expect})`);
    try {
      stageSandbox(entry, ROOT);
    } catch (e) {
      failures.push(`${entry.prompt.id}: stage failed: ${e.message}`);
      continue;
    }
    const res = runEntry(entry, cfg.timeoutMs);
    writeFileSync(path.join(tracesDir, `${entry.prompt.id}.jsonl`), res.events.map((e) => JSON.stringify(e)).join("\n") + "\n");
    const outcome = scorePrompt(res.events, entry.expectation);
    const cells = attributeToCells(outcome, entry.expectation, split);
    rows.push({
      id: entry.prompt.id, kind: entry.kind, expect: entry.expectation.expect,
      exitCode: res.exitCode, timedOut: res.timedOut,
      selected: outcome.selected, invoked: outcome.invoked, crossHits: outcome.crossHits,
      contribution: outcome.contribution, cells,
      answer: outcome.answered,
    });
    line(`   invoked=[${outcome.invoked.join(",")}] contribution=${outcome.contribution} exit=${res.exitCode}${res.timedOut ? " TIMEOUT" : ""}`);
    if (!cfg.keepSandboxes) rmSync(entry.sandbox, { recursive: true, force: true });
  }

  const cellMap = aggregate(rows.flatMap((r) => r.cells));
  const required = { "lite-standalone": ["real-agent-cost-lite/dev"], "paid-standalone": ["real-agent-cost-paid/dev"], coexistence: ["real-agent-cost-lite/dev", "real-agent-cost-paid/dev"] }[cfg.scenario];
  const gate = gateCheck(cellMap, required);

  const summary = {
    meta: {
      scenario: cfg.scenario, agent: cfg.agent, seed: cfg.seed, limit: cfg.limit,
      split, promptsVersion: JSON.parse(readFileSync(path.join(ROOT, "eval", "prompts", "dev_trigger_prompts.json"), "utf8")).version,
      ranAt: new Date().toISOString(),
      stageFailures: failures,
    },
    rows,
    cells: cellMap,
    gate,
  };
  const outPath = path.join(workBase, "results.json");
  writeFileSync(outPath, JSON.stringify(summary, null, 2));
  process.stdout.write(`\nresults: ${outPath}\n`);
  for (const [cell, c] of Object.entries(cellMap)) {
    process.stdout.write(`${cell}: TP=${c.TP} FP=${c.FP} TN=${c.TN} FN=${c.FN} precision=${c.precision?.toFixed(3) ?? "undefined"} recall=${c.recall?.toFixed(3) ?? "undefined"}\n`);
  }
  process.stdout.write(`GATE ${gate.pass ? "PASS" : "FAIL"}${gate.failures.length ? `: ${gate.failures.join("; ")}` : ""}\n`);
  process.exit(gate.pass && failures.length === 0 ? 0 : 1);
}

// Tests import the exported functions only; CLI runs main.
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main();
}
