// PER-97 E2 — Paid date-range aggregation over explicitly selected sessions.
// Reuses the LITE parser/pricing/report modules so a single-session Paid run
// is the Lite report by construction. Pure ESM, offline, no dependencies.
//
// Window semantics (declared, tested, and printed on every output):
// - Day keys are UTC calendar dates taken from each log line's own timestamp.
// - A --timezone label is VALIDATED (IANA name) and REPORTED, but it never
//   changes the day bucketing; the window bounds compare against UTC days.
// - Window [--from, --to) is inclusive at --from, exclusive at --to, in
//   UTC day order.
// - Per-session costs round to cents (Lite rule); the window total is the
//   sum of the displayed per-session costs, so the rows and the total always
//   agree. This is stated in the output notes.

import { parseSession } from "../../lite/scripts/parser.mjs";
import { loadPricing } from "../../lite/scripts/pricing.mjs";
import { buildReport } from "../../lite/scripts/report.mjs";

const UTC_DAY_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/** The UTC calendar day of a session = the day of its FIRST assistant timestamp. */
export function firstUtcDay(text) {
  for (const rawLine of String(text).split("\n")) {
    const line = rawLine.trim();
    if (line === "") continue;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== "object" || parsed.type !== "assistant") continue;
    const ts = parsed.timestamp;
    if (typeof ts === "string" && UTC_DAY_RE.test(ts)) return ts.slice(0, 10);
  }
  return null;
}

/** Validate an IANA timezone label; throw a clear error when unknown. */
export function validateTimezone(tz) {
  if (typeof tz !== "string" || tz.trim() === "") {
    const e = new Error("invalid timezone: pass an IANA name such as UTC or Asia/Kolkata");
    e.code = "BAD_TIMEZONE";
    throw e;
  }
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
  } catch {
    const e = new Error(`invalid timezone "${tz}": not an IANA timezone name (examples: UTC, Asia/Kolkata)`);
    e.code = "BAD_TIMEZONE";
    throw e;
  }
}

/** Parse and validate the window options; returns {from,to} or nulls. */
export function parseWindow(opts = {}) {
  const from = opts.from ?? null;
  const to = opts.to ?? null;
  if (from == null && to == null) return { from: null, to: null };
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  if (from == null || to == null || !dateRe.test(from) || !dateRe.test(to)) {
    const e = new Error("invalid date window: --from and --to are required together, as YYYY-MM-DD dates");
    e.code = "BAD_WINDOW";
    throw e;
  }
  if (from >= to) {
    const e = new Error("invalid date window: --from must be strictly before --to");
    e.code = "BAD_WINDOW";
    throw e;
  }
  return { from, to };
}

/**
 * Aggregate explicitly selected sessions ({name, text}[]) over an optional
 * UTC day window. Returns per-session rows plus window totals.
 */
export function buildRange(files, opts = {}) {
  const timezone = opts.timezone ?? "UTC";
  validateTimezone(timezone);
  const { from, to } = parseWindow(opts);
  if (!Array.isArray(files) || files.length === 0) {
    const e = new Error(
      "no sessions: pass one or more --file flags (explicit selection only; directory scanning is not supported)",
    );
    e.code = "NO_USAGE_RECORDS";
    throw e;
  }
  const pricing = loadPricing();
  const notes = [
    `Dates: sessions are grouped by the UTC calendar date of each log's own timestamps; the requested timezone (${timezone}) is reported but does not change day bucketing.`,
    "Rounding: each session cost is rounded to cents; totals are the sum of the displayed per-session costs.",
  ];

  const sessions = [];
  const excluded = [];
  for (const f of files) {
    const day = firstUtcDay(f.text);
    if (day == null) {
      excluded.push({ name: f.name, reason: "no timestamped assistant record; excluded from the day window" });
      continue;
    }
    if (from != null && (day < from || day >= to)) continue;
    const session = parseSession(f.text);
    const report = buildReport(session, pricing);
    sessions.push({ name: f.name, utcDay: day, ...report });
  }
  if (excluded.length) {
    for (const x of excluded) notes.push(`${x.name}: ${x.reason}`);
  }
  if (from != null && sessions.length === 0) {
    notes.push(
      `no sessions selected: the window [${from}, ${to}) matched none of the provided sessions (their UTC days fall outside it)`,
    );
  }

  const totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let totalCostUsd = 0;
  let anyNull = false;
  for (const s of sessions) {
    totals.input += s.totals.input;
    totals.output += s.totals.output;
    totals.cacheRead += s.totals.cacheRead;
    totals.cacheWrite += s.totals.cacheWrite;
    if (s.sessionCostUsd == null) anyNull = true;
    else totalCostUsd += s.sessionCostUsd;
  }
  const limitations = [];
  for (const s of sessions) {
    for (const l of s.limitations) limitations.push(`${s.name}: ${l}`);
  }
  return {
    mode: from != null ? "date-range" : "all-sessions",
    window: from != null ? { from, to, boundsNote: "[from, to) inclusive-exclusive, compared against UTC day keys" } : null,
    timezone,
    sessions,
    totals,
    // Empty selection: nothing was measured, so no number is shown — an
    // invented $0.00 could be misread as "usage existed and was free".
    totalCostUsd: sessions.length === 0 || anyNull ? null : Math.round(totalCostUsd * 100) / 100,
    limitations,
    notes,
    pricingSnapshot: pricing.snapshot,
  };
}
