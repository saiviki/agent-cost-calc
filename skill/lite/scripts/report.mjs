// PER-96 E1 — Lite report builder.
// Assembles the priced, human/JSON-readable report for ONE explicitly
// selected session. Unknown models are UNKNOWN, never zero; partial data
// always carries visible limitations. No log content is ever emitted —
// only ids, models, token counts, and prices.

import { priceUsage, cacheHitRate } from "./pricing.mjs";

const r6 = (x) => Math.round(x * 1e6) / 1e6;

function groupByModel(records) {
  const groups = new Map();
  for (const r of records) {
    const key = r.model ?? "(no model field)";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  return groups;
}

/**
 * Build the Lite report object for one parsed session.
 * @param {ReturnType<import("./parser.mjs").parseSession>} session
 * @param {ReturnType<import("./pricing.mjs").loadPricing>} pricing
 */
export function buildReport(session, pricing) {
  const limitations = [...session.limitations];
  const unknownModels = new Set();
  const missingRateModels = new Set();
  const modelsOut = {};
  let pricedTotal = 0;
  let hasUnknown = false;

  for (const [model, recs] of groupByModel(session.records)) {
    const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    for (const r of recs) {
      usage.input += r.input;
      usage.output += r.output;
      usage.cacheRead += r.cacheRead;
      usage.cacheWrite += r.cacheWrite;
    }
    const entry = model === "(no model field)" ? undefined : pricing.byId(model);
    if (!entry) {
      hasUnknown = true;
      if (model !== "(no model field)") unknownModels.add(model);
      modelsOut[model] = {
        tokens: usage,
        costUsd: null,
        supported: false,
      };
      continue;
    }
    const cost = priceUsage(entry, usage);
    pricedTotal += cost.total;
    if (cost.partial) {
      // Known model, but the bundled snapshot lacks a rate for a bucket that
      // carries tokens: those buckets stay UNKNOWN (null), never 0.
      hasUnknown = true;
      missingRateModels.add(model);
      modelsOut[model] = {
        tokens: usage,
        costUsd: {
          input: cost.input,
          output: cost.output,
          cacheRead: cost.cacheRead,
          cacheWrite: cost.cacheWrite,
        },
        totalUsd: cost.total,
        supported: "partial",
        partial: true,
        unknownBuckets: cost.unknownBuckets,
      };
      continue;
    }
    modelsOut[model] = {
      tokens: usage,
      costUsd: {
        input: cost.input,
        output: cost.output,
        cacheRead: cost.cacheRead,
        cacheWrite: cost.cacheWrite,
      },
      totalUsd: cost.total,
      supported: true,
    };
  }

  if (unknownModels.size > 0) {
    limitations.push(
      "session cost is PARTIAL: token totals include model(s) missing from the bundled " +
        "snapshot; their cost is UNKNOWN, not zero",
    );
  }
  for (const model of [...missingRateModels].sort()) {
    const buckets = modelsOut[model].unknownBuckets;
    const bucketText = buckets.includes("cacheRead") && buckets.includes("cacheWrite")
      ? "cache-read/cache-write"
      : buckets[0] === "cacheRead"
        ? "cache-read"
        : "cache-write";
    limitations.push(
      `session cost is PARTIAL: the bundled snapshot has no ${bucketText} rate for ${model}; ` +
        `that component is UNKNOWN, not zero (${buckets.join(", ")} tokens kept in totals)`,
    );
  }

  const denom = session.totals.input + session.totals.cacheRead + session.totals.cacheWrite;

  return {
    session: {
      recordCount: session.records.length,
      sourceModel: session.sourceModel ?? null,
    },
    totals: session.totals,
    cacheDenominator: denom,
    cacheHitRate: cacheHitRate(session.totals),
    cacheWriteDurations: Object.keys(session.cacheWriteDurations).length
      ? session.cacheWriteDurations
      : null,
    models: modelsOut,
    unknownModels: [...unknownModels].sort(),
    modelsMissingCacheRates: [...missingRateModels].sort(),
    sessionCostUsd: hasUnknown ? null : r6(pricedTotal) != null ? Math.round(pricedTotal * 100) / 100 : null,
    limitations,
    pricingSnapshot: pricing.snapshot,
    calculatorLink:
      "https://agent-cost-calc-saiviki.vercel.app (static link — the skill never opens or fetches it)",
  };
}
