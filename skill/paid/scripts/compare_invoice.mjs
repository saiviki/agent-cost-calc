#!/usr/bin/env node
// PER-97 E2 — synthetic-tested invoice comparison helper.
// Compares the per-model/session cost of TWO explicitly selected session
// files (each priced by the shared Lite engine) and prints the difference.
// If either side is PARTIAL (unknown model, missing cache rate), the
// difference is null with a visible reason — never a number over UNKNOWN
// components. No log content is printed.
//
// Usage:
//   node compare_invoice.mjs --file <a.jsonl> --file <b.jsonl> [--json]
import { readFileSync } from "node:fs";
import { buildPaidReport } from "./report_paid.mjs";

function die(msg) {
  console.error(msg);
  console.error("usage: node compare_invoice.mjs --file <a.jsonl> --file <b.jsonl> [--json]");
  process.exit(2);
}

const argv = process.argv.slice(2);
const json = argv.includes("--json");
const files = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--file") {
    if (i + 1 >= argv.length) die("missing value for --file");
    files.push(argv[i + 1]);
    i += 1;
  }
}
if (files.length !== 2) die("compare needs exactly two --file flags (invoice A and invoice B)");

let texts;
try {
  texts = files.map((p) => ({ name: p.split("/").pop(), text: readFileSync(p, "utf-8") }));
} catch (e) {
  die(`cannot read a session file: ${e.message}`);
}

const reports = texts.map((t) => buildPaidReport([t]));
const rows = reports.map((rep, idx) => ({
  file: texts[idx].name,
  sessionCostUsd: rep.sessionCostUsd,
  totals: rep.totals,
  limitations: rep.limitations,
}));
const [a, b] = reports;
let differenceUsd = null;
let reason = null;
if (a.sessionCostUsd == null || b.sessionCostUsd == null) {
  reason =
    "difference is UNKNOWN: at least one session cost is PARTIAL " +
    "(unknown model or missing cache rate); a difference over UNKNOWN components is not a number";
} else {
  differenceUsd = Math.round((b.sessionCostUsd - a.sessionCostUsd) * 100) / 100;
}
const out = { rows, differenceUsd, reason };
if (reason) out.limitation = reason;
if (json) {
  console.log(JSON.stringify(out, null, 2));
} else {
  for (const r of rows) {
    console.log(`${r.file}: ${r.sessionCostUsd == null ? "PARTIAL (see limitations)" : "$" + r.sessionCostUsd.toFixed(2)}`);
    for (const l of r.limitations) console.log(`  - ${l}`);
  }
  console.log(differenceUsd == null ? reason : `Difference (B - A): ${differenceUsd >= 0 ? "+" : ""}$${Math.abs(differenceUsd).toFixed(2)}`);
}
