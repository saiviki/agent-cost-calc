// PER-96 E1 — observed-model deterministic pricing over the bundled snapshot.
// Pure ESM. Reads the dated pricing.generated.json shipped in the repository.
// No network access; prices become stale, and every output says so.

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
// The Lite pack bundles its own dated snapshot copy so it is self-contained
// (Agensi delivers text files only — nothing outside the pack may be read).
const SNAPSHOT_PATH = join(HERE, "..", "data", "pricing.generated.json");

/**
 * Load the bundled pricing snapshot.
 * Reuses the repository's existing contract (id, per-million prices, cache
 * tiers, provenance). Unknown models resolve to `undefined` — unsupported
 * stays UNKNOWN, never zero.
 */
export function loadPricing() {
  const snapshot = require(SNAPSHOT_PATH);
  const entries = new Map(snapshot.models.map((m) => [m.id, m]));
  return {
    snapshot: {
      source: snapshot.source,
      fetchedAt: snapshot.fetchedAt,
      sourceEndpoint: snapshot.sourceEndpoint,
    },
    byId: (id) => entries.get(id),
  };
}

const r6 = (x) => Math.round(x * 1e6) / 1e6;

/**
 * Price one usage totals object for a known model entry.
 * @param {object} modelEntry entry from pricing.generated.json
 * @param {{input:number, output:number, cacheRead:number, cacheWrite:number}} usage
 * @returns {{input:number, output:number, cacheRead:number, cacheWrite:number|null, total:number}}
 */
export function priceUsage(modelEntry, usage) {
  const input = r6((usage.input / 1e6) * modelEntry.inputPricePerM);
  const output = r6((usage.output / 1e6) * modelEntry.outputPricePerM);
  const cacheRead = modelEntry.cacheReadPricePerM != null
    ? r6((usage.cacheRead / 1e6) * modelEntry.cacheReadPricePerM)
    : 0;
  const cacheWrite = modelEntry.cacheWritePricePerM != null
    ? r6((usage.cacheWrite / 1e6) * modelEntry.cacheWritePricePerM)
    : null;
  const total = r6(input + output + cacheRead + (cacheWrite ?? 0));
  return { input, output, cacheRead, cacheWrite, total };
}

/**
 * Measured cache-hit rate: cacheRead / (uncachedInput + cacheRead + cacheWrite).
 * 0 when the denominator is 0. Unrounded.
 */
export function cacheHitRate(totals) {
  const denom = totals.input + totals.cacheRead + totals.cacheWrite;
  if (denom <= 0) return 0;
  return totals.cacheRead / denom;
}

export { r6 };
