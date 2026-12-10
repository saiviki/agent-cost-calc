// PER-97 E2 — safe CSV export of a per-model cost report.
// RFC 4180 quoting: a field containing a comma, quote, or newline is wrapped
// in double quotes with interior quotes doubled. Only token counts and USD
// cost cells are exported — never log content, prompt text, or file paths.
// USD cells are plain JSON numbers (never Excel formulas: they cannot start
// with = + - @). Unknown or partial data exports the string UNKNOWN, never 0
// and never an empty cell.

const HEADER = [
  "model",
  "input_tokens",
  "output_tokens",
  "cache_read_tokens",
  "cache_write_tokens",
  "input_usd",
  "output_usd",
  "cache_read_usd",
  "cache_write_usd",
  "model_total_usd",
  "status",
];

function csvField(v) {
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function money(v) {
  return v == null ? "UNKNOWN" : v;
}

function modelRow(model, m) {
  const cu = m.costUsd ?? {};
  const t = m.tokens ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  if (m.supported === true) {
    return [
      model, t.input, t.output, t.cacheRead, t.cacheWrite,
      cu.input, cu.output, cu.cacheRead, cu.cacheWrite, m.totalUsd, "OK",
    ];
  }
  if (m.supported === "partial") {
    return [
      model, t.input, t.output, t.cacheRead, t.cacheWrite,
      money(cu.input), money(cu.output), money(cu.cacheRead), money(cu.cacheWrite),
      money(m.totalUsd), "PARTIAL",
    ];
  }
  // Not in the snapshot at all: every cost cell is UNKNOWN.
  return [
    model, t.input, t.output, t.cacheRead, t.cacheWrite,
    "UNKNOWN", "UNKNOWN", "UNKNOWN", "UNKNOWN", "UNKNOWN", "UNKNOWN",
  ];
}

/**
 * Render a report (or a date-range with per-session rows) as RFC 4180 CSV.
 * @param {object} report a buildReport/buildPaidReport result, or a
 *   buildRange result (sessions[] each carrying models) when opts.range
 * @param {{range?: boolean, pathLabel?: boolean}} opts
 */
export function toCsv(report, opts = {}) {
  const header = opts.range ? ["session", ...HEADER] : HEADER;
  const lines = [header.map(csvField).join(",")];
  const emit = (prefix, models) => {
    for (const [model, m] of Object.entries(models)) {
      lines.push([...(prefix ? [prefix] : []), ...modelRow(model, m)].map(csvField).join(","));
    }
  };
  if (opts.range && Array.isArray(report.sessions)) {
    for (const s of report.sessions) emit(s.name, s.models);
  } else {
    emit(null, report.models);
  }
  return lines.join("\n") + "\n";
}

export { HEADER as CSV_HEADER };
