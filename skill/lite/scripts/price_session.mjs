#!/usr/bin/env node
// PER-96 E1 — Real Agent Cost Lite CLI.
// Prices ONE explicitly selected Claude Code session JSONL, offline.
//
// Usage:
//   node price_session.mjs --file <session.jsonl> [--json]
//
// Explicit selection only: you must pass --file. The tool never scans
// home directories, never touches the network, and never prints log content.
// Text output renders a small table; --json emits the machine report.

import { readFileSync } from "node:fs";
import { parseSession } from "./parser.mjs";
import { loadPricing } from "./pricing.mjs";
import { buildReport } from "./report.mjs";

function argFile(argv) {
  const i = argv.indexOf("--file");
  if (i === -1 || i + 1 >= argv.length) {
    const e = new Error(
      "no usage records: pass --file <session.jsonl> to select one session explicitly",
    );
    e.code = "NO_USAGE_RECORDS";
    throw e;
  }
  return argv[i + 1];
}

function fmtUsd(v) {
  if (v == null) return "UNKNOWN";
  return `$${v.toFixed(v < 0.01 && v > 0 ? 4 : 2)}`;
}

function renderText(rep) {
  const lines = [];
  lines.push("Real Agent Cost Lite — one session, offline");
  lines.push(`Records counted: ${rep.session.recordCount}`);
  const t = rep.totals;
  lines.push(
    `Tokens — input ${t.input} | output ${t.output} | cache-read ${t.cacheRead} | cache-write ${t.cacheWrite}`,
  );
  lines.push(
    `Cache hit: ${(rep.cacheHitRate * 100).toFixed(1)}% (cache-read / (${t.input} uncached + ${t.cacheRead} read + ${t.cacheWrite} write))`,
  );
  if (rep.cacheWriteDurations) {
    const parts = Object.entries(rep.cacheWriteDurations).map(([k, v]) => `${k}=${v}`);
    lines.push(`Cache-write duration tiers: ${parts.join(", ")}`);
  }
  lines.push("");
  for (const [model, m] of Object.entries(rep.models)) {
    if (m.supported === true) {
      lines.push(
        `${model}: $${m.totalUsd.toFixed(6)} (in ${m.costUsd.input} / out ${m.costUsd.output} / cache-read ${m.costUsd.cacheRead} / cache-write ${m.costUsd.cacheWrite})`,
      );
    } else if (m.supported === "partial") {
      const bucketText = m.unknownBuckets.includes("cacheRead") && m.unknownBuckets.includes("cacheWrite")
        ? "cache-read + cache-write"
        : m.unknownBuckets[0] === "cacheRead"
          ? "cache-read"
          : "cache-write";
      lines.push(
        `${model}: $${m.totalUsd.toFixed(6)} priced so far (in ${m.costUsd.input} / out ${m.costUsd.output} / cache-read ${m.costUsd.cacheRead ?? "UNKNOWN"} / cache-write ${m.costUsd.cacheWrite ?? "UNKNOWN"})`,
      );
      lines.push(
        `${model}: cost PARTIAL — the bundled snapshot has no ${bucketText} rate; that component is UNKNOWN, not zero`,
      );
    } else {
      lines.push(`${model}: cost UNKNOWN (not in the bundled snapshot)`);
    }
  }
  lines.push("");
  lines.push(
    rep.sessionCostUsd == null
      ? "Session cost: PARTIAL (UNKNOWN components above — see limitations)"
      : `Session cost: ${fmtUsd(rep.sessionCostUsd)}`,
  );
  const snap = rep.pricingSnapshot;
  lines.push(`Prices: ${snap.source}, snapshot ${snap.fetchedAt} (offline — may be stale)`);
  if (rep.limitations.length) {
    lines.push("Limitations:");
    for (const l of rep.limitations) lines.push(`  - ${l}`);
  }
  lines.push(`Calculator: ${rep.calculatorLink}`);
  return lines.join("\n");
}

function main() {
  const argv = process.argv.slice(2);
  const json = argv.includes("--json");
  let file;
  try {
    file = argFile(argv);
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  let text;
  try {
    text = readFileSync(file, "utf-8");
  } catch (e) {
    console.error(`cannot read ${file}: ${e.message}`);
    process.exit(2);
  }
  let session;
  try {
    session = parseSession(text);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
  const report = buildReport(session, loadPricing());
  if (json) {
    // Development-only counters for the acceptance harness: skipped-record
    // disclosures at parse level, merged into the report.
    console.log(JSON.stringify({
      ...report,
      malformedLines: session.malformedLines,
      recordsWithoutUsage: session.recordsWithoutUsage,
    }, null, 2));
  } else {
    console.log(renderText(report));
  }
  process.exit(0);
}

main();
