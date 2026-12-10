// PER-97 E2 — fixed-profile counterfactual.
// Takes the OBSERVED report (built by the shared Lite report builder) and
// re-prices THE SAME token profile at a DIFFERENT snapshot rate row.
// It never scales tokens, models different behaviour, or claims savings.

import { priceUsage } from "../../lite/scripts/pricing.mjs";

const r6 = (x) => Math.round(x * 1e6) / 1e6;

/**
 * @param {ReturnType<import("../../lite/scripts/report.mjs").buildReport>} report
 * @param {ReturnType<import("../../lite/scripts/pricing.mjs").loadPricing>} pricing
 * @param {{rates: string}} opts the snapshot model whose RATE ROW prices the profile
 */
export function counterfactual(report, pricing, opts = {}) {
  const ratesId = opts.rates;
  const entry = ratesId == null ? undefined : pricing.byId(ratesId);
  const tokenProfile = {};
  const rows = {};
  let total = 0;
  let partial = false;

  for (const [model, m] of Object.entries(report.models)) {
    tokenProfile[model] = [m.tokens.input, m.tokens.output, m.tokens.cacheRead, m.tokens.cacheWrite];
  }
  if (!entry) {
    // Unknown target rate row: every row stays UNKNOWN; nothing is priced to 0
    // and no rate is fabricated.
    for (const model of Object.keys(tokenProfile)) rows[model] = "UNKNOWN";
    partial = true;
  } else {
    for (const [model, t] of Object.entries(tokenProfile)) {
      const usage = { input: t[0], output: t[1], cacheRead: t[2], cacheWrite: t[3] };
      const c = priceUsage(entry, usage);
      if (c.partial) {
        rows[model] = "UNKNOWN"; // target row lacks a needed rate — UNKNOWN, never 0
        partial = true;
      } else {
        rows[model] = c.total;
        total += c.total;
      }
    }
  }

  const disclaimer =
    "Counterfactual: the SAME token profile re-priced at the bundled snapshot's rate row for " +
    `${ratesId ?? "(unknown model)"}. This is not a forecast, not achievable savings, and not a ` +
    "different usage pattern — the observed tokens are unchanged and only the snapshot rate differs.";

  return {
    tokenProfile,
    rows,
    profileTotalUsd: partial ? null : r6(total),
    status: partial ? "PARTIAL" : "OK",
    targetRatesModel: ratesId ?? null,
    targetRatesFound: !!entry,
    disclaimer,
    pricingSnapshot: report.pricingSnapshot,
  };
}
