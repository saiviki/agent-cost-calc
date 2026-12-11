// PER-97 E2 — Paid report builder.
// Wraps the shared Lite report builder: sessions are merged (records keep
// their file identity via a name-prefixed message id so dedup never crosses
// files), and one Lite report is produced for the merged usage. A
// single-session Paid report therefore equals the Lite report by
// construction. No log content is ever emitted.

import { parseSession } from "../../lite/scripts/parser.mjs";
import { loadPricing } from "../../lite/scripts/pricing.mjs";
import { buildReport } from "../../lite/scripts/report.mjs";

/**
 * Merge parsed sessions into one parseSession-shaped object.
 * Message ids are prefixed with the file name so streaming dedup stays
 * per-file and can never collapse records across sessions.
 */
export function mergeParsed(parsed) {
  const records = [];
  const totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const cacheWriteDurations = {};
  let malformedLines = 0;
  let recordsWithoutUsage = 0;
  let sourceModel;
  const limitations = [];
  for (const { name, session } of parsed) {
    for (const r of session.records) {
      records.push({ ...r, messageId: `${name}#${r.messageId}` });
    }
    totals.input += session.totals.input;
    totals.output += session.totals.output;
    totals.cacheRead += session.totals.cacheRead;
    totals.cacheWrite += session.totals.cacheWrite;
    for (const [k, v] of Object.entries(session.cacheWriteDurations)) {
      cacheWriteDurations[k] = (cacheWriteDurations[k] ?? 0) + v;
    }
    malformedLines += session.malformedLines;
    recordsWithoutUsage += session.recordsWithoutUsage;
    if (sourceModel === undefined) sourceModel = session.sourceModel;
    for (const l of session.limitations) limitations.push(`${name}: ${l}`);
  }
  if (records.length === 0) {
    const e = new Error("no usage records: no assistant lines carried a usable usage object");
    e.code = "NO_USAGE_RECORDS";
    throw e;
  }
  return {
    records,
    totals,
    cacheWriteDurations,
    malformedLines,
    recordsWithoutUsage,
    sourceModel,
    limitations,
  };
}

/**
 * Build the Paid report for explicitly selected sessions ({name, text}[]).
 * No window here (that is range.mjs); this is the single/aggregate view.
 */
export function buildPaidReport(files, _opts = {}) {
  if (!Array.isArray(files) || files.length === 0) {
    const e = new Error(
      "no sessions: pass one or more --file flags (explicit selection only; directory scanning is not supported)",
    );
    e.code = "NO_USAGE_RECORDS";
    throw e;
  }
  const pricing = loadPricing();
  const parsed = files.map((f) => ({ name: f.name, session: parseSession(f.text) }));
  const report = buildReport(mergeParsed(parsed), pricing);
  return {
    ...report,
    mode: files.length === 1 ? "single-session" : "aggregate",
    files: files.map((f) => f.name),
  };
}
