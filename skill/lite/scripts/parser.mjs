// PER-96 E1 — usage-only Claude Code session JSONL parser.
// Pure synchronous ESM. No network, no telemetry, no dependencies.
// Parses usage records ONLY; log text content is never executed, printed,
// or emitted. See docs/SPEC-trace-parser.md (historic, c48c6ad) for the
// field contract this preserves: usage.input_tokens is the required primary
// field; cache_read_input_tokens / cache_creation_input_tokens are the cache
// tiers; type:"result" lines are session aggregates and are never summed.

const TOKEN_FIELDS = ["input", "output", "cacheRead", "cacheWrite"];

function readToken(usage, jsonKey) {
  const value = usage ? usage[jsonKey] : undefined;
  if (value === undefined || value === null) return 0;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

/**
 * Parse raw Claude Code session JSONL text into usage records.
 * @param {string} text raw file contents
 * @returns {{
 *   records: Array<{messageId: string, model: string|undefined,
 *     input: number, output: number, cacheRead: number, cacheWrite: number,
 *     durations: Record<string, number>}>,
 *   totals: {input: number, output: number, cacheRead: number, cacheWrite: number},
 *   cacheWriteDurations: Record<string, number>,
 *   malformedLines: number,
 *   recordsWithoutUsage: number,
 *   sourceModel: string|undefined,
 *   limitations: string[],
 * }}
 */
export function parseSession(text) {
  if (typeof text !== "string" || text.trim() === "") {
    const e = new Error("no usage records: input is empty");
    e.code = "NO_USAGE_RECORDS";
    throw e;
  }

  const byId = new Map(); // messageId -> record (streaming partials collapse; last wins)
  let malformedLines = 0;
  let recordsWithoutUsage = 0;
  let lineNo = 0;
  let sourceModel;

  for (const rawLine of text.split("\n")) {
    lineNo += 1;
    const line = rawLine.trim();
    if (line === "") continue;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      malformedLines += 1;
      continue;
    }
    if (!parsed || typeof parsed !== "object") {
      malformedLines += 1;
      continue;
    }
    // Session-level aggregates (type "result") and user turns are never summed.
    if (parsed.type !== "assistant") continue;
    const message = parsed.message;
    const usage = message && typeof message === "object" ? message.usage : undefined;
    // A record counts as a usage record only when usage.input_tokens is a
    // usable non-negative number; otherwise it is disclosed and excluded.
    const hasInput =
      usage &&
      typeof usage === "object" &&
      typeof usage.input_tokens === "number" &&
      Number.isFinite(usage.input_tokens) &&
      usage.input_tokens >= 0;
    if (!hasInput) {
      recordsWithoutUsage += 1;
      continue;
    }
    const durations = {};
    const cacheCreation =
      usage.cache_creation && typeof usage.cache_creation === "object"
        ? usage.cache_creation
        : undefined;
    if (cacheCreation) {
      for (const [k, v] of Object.entries(cacheCreation)) {
        if (typeof v === "number" && Number.isFinite(v) && v >= 0) {
          durations[k] = (durations[k] ?? 0) + Math.floor(v);
        }
      }
    }
    const model = typeof message.model === "string" && message.model !== "" ? message.model : undefined;
    if (sourceModel === undefined && model !== undefined) sourceModel = model;
    const record = {
      messageId: typeof message.id === "string" && message.id !== "" ? message.id : `line:${lineNo}`,
      model,
      input: readToken(usage, "input_tokens"),
      output: readToken(usage, "output_tokens"),
      cacheRead: readToken(usage, "cache_read_input_tokens"),
      cacheWrite: readToken(usage, "cache_creation_input_tokens"),
      durations,
    };
    byId.set(record.messageId, record); // last record for an id wins
  }

  const records = [...byId.values()];
  const totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const cacheWriteDurations = {};
  for (const r of records) {
    totals.input += r.input;
    totals.output += r.output;
    totals.cacheRead += r.cacheRead;
    totals.cacheWrite += r.cacheWrite;
    for (const [k, v] of Object.entries(r.durations)) {
      cacheWriteDurations[k] = (cacheWriteDurations[k] ?? 0) + v;
    }
  }

  const limitations = [];
  if (malformedLines > 0) {
    limitations.push(
      `${malformedLines} malformed or truncated line(s) skipped; totals cover the parseable records only`,
    );
  }
  if (recordsWithoutUsage > 0) {
    limitations.push(
      `${recordsWithoutUsage} assistant record(s) without usage (no usable usage object) excluded from totals`,
    );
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

export { TOKEN_FIELDS };
