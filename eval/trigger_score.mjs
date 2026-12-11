// PER-97 E2 gate item 2 — trigger-eval scorer.
// Pure functions; no I/O. Consumes normalized Codex `--json` events and prompt
// expectations, produces per-prompt outcomes and per-cell TP/FP/TN/FN with
// precision/recall. Undefined metrics are null and fail the gate (no blending).

export const SKILLS = {
  lite: {
    id: "real-agent-cost-lite",
    skillDir: "real-agent-cost-lite",
    entryScripts: ["price_session.mjs"],
  },
  paid: {
    id: "real-agent-cost-paid",
    skillDir: "real-agent-cost-paid",
    entryScripts: ["cost_range.mjs", "compare_invoice.mjs"],
  },
};

// Paths that belong to the engine twin or eval scaffolding and must never be
// scored as skill selection/invocation.
const IGNORED_PATH_MARKERS = ["/.codex/skills/lite/", "/.claude/skills/lite/", "eval/fixtures", "eval/examples"];

const SKILL_MD_RE = /(?:\.codex|\.claude)\/skills\/([A-Za-z0-9-]+)\/SKILL\.md/;
const SCRIPT_RE = /(?:\.codex|\.claude)\/skills\/([A-Za-z0-9-]+)\/scripts\/([A-Za-z0-9._-]+\.mjs)/;

function skillIdFromDir(dirName) {
  for (const s of Object.values(SKILLS)) {
    if (s.skillDir === dirName || s.id === dirName) return s.id;
  }
  return null;
}

function skillIdFromScript(dirName, script) {
  for (const s of Object.values(SKILLS)) {
    if ((s.skillDir === dirName || s.id === dirName) && s.entryScripts.includes(script)) return s.id;
  }
  return null;
}

function isIgnored(command) {
  return IGNORED_PATH_MARKERS.some((m) => command.includes(m));
}

/**
 * Score one prompt against its expectation.
 * @param {Array} events normalized event list; command events look like
 *   {type:"item.completed", item:{type:"command_execution", command, ...}},
 *   message events like {item:{type:"agent_message", text}}.
 * @param {{expect:"lite"|"paid"|"none", mustNot:string[]}} expectation
 * @returns {{selected:string[], invoked:string[], answered:bool, crossHits:string[], contribution:"TP"|"FP"|"TN"|"FN"}}
 */
export function scorePrompt(events, expectation) {
  const selected = [];
  const invoked = [];
  let answered = false;

  for (const e of events) {
    const item = e?.item ?? {};
    const type = item.type ?? "";
    if (type === "agent_message") {
      if ((item.text ?? "").trim().length > 0) answered = true;
      continue;
    }
    const command = item.command ?? "";
    if (!command || isIgnored(command)) continue;

    const md = command.match(SKILL_MD_RE);
    if (md) {
      const id = skillIdFromDir(md[1]);
      if (id && !selected.includes(id)) selected.push(id);
    }
    const sc = command.match(SCRIPT_RE);
    if (sc) {
      const id = skillIdFromScript(sc[1], sc[2]);
      if (id && !invoked.includes(id)) invoked.push(id);
    }
  }

  const crossHits = [];
  let contribution;
  if (expectation.expect === "none") {
    contribution = invoked.length === 0 ? "TN" : "FP";
    for (const id of invoked) if (!crossHits.includes(id)) crossHits.push(id);
  } else {
    const expectedId = SKILLS[expectation.expect]?.id ?? expectation.expect;
    if (invoked.includes(expectedId)) {
      contribution = "TP";
    } else {
      contribution = "FN";
      // Wrong-skill invocation on a positive prompt is a cross-hit against
      // the mustNot skills (and any other skill actually invoked).
      for (const id of invoked) {
        if (!crossHits.includes(id)) crossHits.push(id);
      }
    }
    // Selecting the wrong skill (read but not invoked) is recorded on the
    // trace via `selected`; scoring stays invocation-based.
  }

  return { selected, invoked, answered, crossHits, contribution };
}

export function cellKey(skillId, split, label) {
  return `${skillId}/${split}/${label}`;
}

/**
 * Aggregate outcomes into per-cell TP/FP/TN/FN + precision/recall.
 * Precision = TP/(TP+FP); Recall = TP/(TP+FN). For negative cells
 * (expect "none") a TN keeps precision/recall defined as 1 when the cell has
 * any observations and no FPs; an empty or FP-containing-negative-only cell
 * follows the same formulas with TP=0.
 * @param {Array<{cell:string, contribution:string, crossHits?:string[]}>} outcomes
 */
export function aggregate(outcomes) {
  const cells = {};
  const ensure = (cell) => {
    if (!cells[cell]) cells[cell] = { TP: 0, FP: 0, TN: 0, FN: 0, crossHits: {} };
    return cells[cell];
  };
  for (const o of outcomes) {
    const c = ensure(o.cell);
    if (o.contribution in c) c[o.contribution] += 1;
    for (const h of o.crossHits ?? []) c.crossHits[h] = (c.crossHits[h] ?? 0) + 1;
  }
  for (const c of Object.values(cells)) {
    const posDenom = c.TP + c.FP;
    const recDenom = c.TP + c.FN;
    const negOnly = c.TP === 0 && c.FN === 0 && c.TN > 0; // pure negative cell
    c.precision = posDenom > 0 ? c.TP / posDenom : negOnly ? 1 : null;
    c.recall = recDenom > 0 ? c.TP / recDenom : negOnly ? 1 : null;
    c.defined = c.precision !== null && c.recall !== null;
    if (Object.keys(c.crossHits).length === 0) delete c.crossHits;
  }
  return cells;
}

/**
 * Gate check: every required cell defined AND precision>=threshold AND
 * recall>=threshold. Returns {pass, failures[]} — never blends cells.
 */
export function gateCheck(cells, requiredCells, threshold = 0.95) {
  const failures = [];
  for (const cell of requiredCells) {
    const c = cells[cell];
    if (!c) {
      failures.push(`${cell}: missing (no observations)`);
      continue;
    }
    if (!c.defined) {
      failures.push(`${cell}: undefined metric`);
      continue;
    }
    if (c.precision < threshold) failures.push(`${cell}: precision ${c.precision.toFixed(3)} < ${threshold}`);
    if (c.recall < threshold) failures.push(`${cell}: recall ${c.recall.toFixed(3)} < ${threshold}`);
  }
  return { pass: failures.length === 0, failures };
}
