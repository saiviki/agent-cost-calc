#!/usr/bin/env node
// PER-97 E2 — Real Agent Cost Paid CLI.
// Prices explicitly selected Claude Code session JSONL files, offline:
//   - single session or an aggregate over multiple --file selections
//   - optional UTC-day date window (--from YYYY-MM-DD --to YYYY-MM-DD)
//   - fixed-profile counterfactual at another snapshot rate row
//   - safe RFC 4180 CSV export (--csv)
// Explicit --file selection only: the tool never scans directories, never
// touches the network, and never prints log or prompt content.
//
// Usage:
//   node cost_range.mjs --file <s.jsonl> [--file <s2.jsonl> ...]
//                       [--from 2026-12-01 --to 2026-12-03]
//                       [--timezone UTC] [--csv] [--json]
//                       [--counterfactual <model-id>]

import { readFileSync } from "node:fs";
import { buildRange } from "./range.mjs";
import { buildPaidReport } from "./report_paid.mjs";
import { counterfactual } from "./counterfactual.mjs";
import { toCsv } from "./csv.mjs";
import { loadPricing } from "../../lite/scripts/pricing.mjs";

function usageError(message) {
  console.error(message);
  console.error("usage: node cost_range.mjs --file <session.jsonl> [--file more.jsonl] [--from YYYY-MM-DD --to YYYY-MM-DD] [--timezone UTC] [--csv] [--json] [--counterfactual <model>]");
  process.exit(2);
}

function argValues(argv, flag) {
  const out = [];
  let i = 0;
  while (i < argv.length) {
    if (argv[i] === flag) {
      if (i + 1 >= argv.length) usageError(`missing value for ${flag}`);
      out.push(argv[i + 1]);
      i += 2;
    } else {
      i += 1;
    }
  }
  return out;
}

function fmtUsd(v) {
  if (v == null) return "UNKNOWN";
  return `$${v.toFixed(v > 0 && v < 0.01 ? 4 : 2)}`;
}

function renderRangeText(r) {
  const lines = [];
  lines.push("Real Agent Cost Paid — session range, offline");
  lines.push(`Mode: ${r.mode} | timezone: ${r.timezone} (day keys are UTC dates; the timezone label never moves a session across days)`);
  if (r.window) lines.push(`Window: [${r.window.from}, ${r.window.to}) — ${r.window.boundsNote}`);
  lines.push(`Sessions selected: ${r.sessions.length}`);
  for (const s of r.sessions) {
    const t = s.totals;
    const cost = s.sessionCostUsd == null ? "PARTIAL (UNKNOWN components — see limitations)" : fmtUsd(s.sessionCostUsd);
    lines.push(`  ${s.name} [${s.utcDay}] tokens in ${t.input} / out ${t.output} / cache-read ${t.cacheRead} / cache-write ${t.cacheWrite} — session cost ${cost}`);
  }
  const t = r.totals;
  lines.push(
    `Window tokens — input ${t.input} | output ${t.output} | cache-read ${t.cacheRead} | cache-write ${t.cacheWrite}`,
  );
  lines.push(
    r.totalCostUsd == null
      ? "Range cost: PARTIAL (one or more sessions carry UNKNOWN components — see limitations)"
      : `Range cost: ${fmtUsd(r.totalCostUsd)}`,
  );
  lines.push("");
  for (const n of r.notes) lines.push(`Note: ${n}`);
  const snap = r.pricingSnapshot;
  lines.push(`Prices: ${snap.source}, snapshot ${snap.fetchedAt} (offline — may be stale)`);
  if (r.limitations.length) {
    lines.push("Limitations:");
    for (const l of r.limitations) lines.push(`  - ${l}`);
  }
  lines.push(`Calculator: https://agent-cost-calc-saiviki.vercel.app (static link — the skill never opens or fetches it)`);
  return lines.join("\n");
}

function renderSingleText(rep, cf) {
  const lines = [];
  lines.push("Real Agent Cost Paid — offline session cost");
  lines.push(`Files: ${rep.files.join(", ")} (${rep.mode})`);
  const t = rep.totals;
  lines.push(
    `Tokens — input ${t.input} | output ${t.output} | cache-read ${t.cacheRead} | cache-write ${t.cacheWrite}`,
  );
  lines.push(
    `Cache hit: ${(rep.cacheHitRate * 100).toFixed(1)}% (cache-read / (${t.input} uncached + ${t.cacheRead} read + ${t.cacheWrite} write))`,
  );
  for (const [model, m] of Object.entries(rep.models)) {
    if (m.supported === true) {
      lines.push(`${model}: $${m.totalUsd.toFixed(6)} (in ${m.costUsd.input} / out ${m.costUsd.output} / cache-read ${m.costUsd.cacheRead} / cache-write ${m.costUsd.cacheWrite})`);
    } else if (m.supported === "partial") {
      lines.push(`${model}: cost PARTIAL — a bundled rate is missing; the unknown component is UNKNOWN, not zero`);
    } else {
      lines.push(`${model}: cost UNKNOWN (not in the bundled snapshot)`);
    }
  }
  lines.push(
    rep.sessionCostUsd == null
      ? "Session cost: PARTIAL (UNKNOWN components above — see limitations)"
      : `Session cost: ${fmtUsd(rep.sessionCostUsd)}`,
  );
  if (cf) {
    lines.push("");
    lines.push(`Counterfactual (rate row: ${cf.targetRatesModel}) — status ${cf.status}`);
    for (const [model, row] of Object.entries(cf.rows)) {
      lines.push(`  ${model}: ${typeof row === "number" ? `$${row.toFixed(6)}` : row}`);
    }
    if (cf.profileTotalUsd != null) {
      lines.push(`  profile total: $${cf.profileTotalUsd.toFixed(6)}`);
    }
    lines.push(`  ${cf.disclaimer}`);
  }
  lines.push("");
  const snap = rep.pricingSnapshot;
  lines.push(`Prices: ${snap.source}, snapshot ${snap.fetchedAt} (offline — may be stale)`);
  if (rep.limitations.length) {
    lines.push("Limitations:");
    for (const l of rep.limitations) lines.push(`  - ${l}`);
  }
  lines.push(`Calculator: https://agent-cost-calc-saiviki.vercel.app (static link — the skill never opens or fetches it)`);
  return lines.join("\n");
}

function main() {
  const argv = process.argv.slice(2);
  const json = argv.includes("--json");
  const csv = argv.includes("--csv");

  const known = new Set(["--file", "--from", "--to", "--timezone", "--csv", "--json", "--counterfactual"]);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--") && !known.has(argv[i])) {
      usageError(`unknown option ${argv[i]}: pass explicit --file <session.jsonl> flags (directory scanning is not supported)`);
    }
  }

  const files = argValues(argv, "--file");
  if (files.length === 0) {
    usageError("no usage records: pass --file <session.jsonl> to select sessions explicitly (never a directory)");
  }
  const names = files.map((p, idx) => `session-${String(idx + 1).padStart(2, "0")}-${p.split("/").pop()}`);
  const from = argv.includes("--from") ? argv[argv.indexOf("--from") + 1] : undefined;
  const to = argv.includes("--to") ? argv[argv.indexOf("--to") + 1] : undefined;
  const timezone = argv.includes("--timezone") ? argv[argv.indexOf("--timezone") + 1] : "UTC";
  const cfModelIdx = argv.indexOf("--counterfactual");
  const cfModel = cfModelIdx !== -1 ? argv[cfModelIdx + 1] : undefined;

  let texts;
  try {
    texts = files.map((p, idx) => ({ name: names[idx], text: readFileSync(p, "utf-8") }));
  } catch (e) {
    console.error(`cannot read a session file: ${e.message}`);
    process.exit(2);
  }

  try {
    // Counterfactual mode: observed report + fixed-profile restatement.
    if (cfModel !== undefined) {
      const rep = buildPaidReport(texts);
      const cf = counterfactual(rep, loadPricing(), { rates: cfModel });
      if (json) console.log(JSON.stringify({ observed: rep, counterfactual: cf }, null, 2));
      else console.log(renderSingleText(rep, cf));
      process.exit(0);
    }
    // Date-window mode.
    if (from !== undefined || to !== undefined) {
      const r = buildRange(texts, { from, to, timezone });
      if (csv) console.log(toCsv(r, { range: true }));
      else if (json) console.log(JSON.stringify(r, null, 2));
      else console.log(renderRangeText(r));
      process.exit(0);
    }
    // Single/aggregate mode (no window).
    const rep = buildPaidReport(texts);
    if (csv) console.log(toCsv(rep));
    else if (json) console.log(JSON.stringify(rep, null, 2));
    else console.log(renderSingleText(rep));
    process.exit(0);
  } catch (e) {
    console.error(e.message);
    process.exit(e.code === "NO_USAGE_RECORDS" ? 1 : 2);
  }
}

main();
