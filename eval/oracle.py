#!/usr/bin/env python3
"""E1 independent oracle.

Computes expected session totals and costs DIRECTLY from the declared synthetic
records below and the pinned price snapshot. It deliberately does NOT import or
read any production parsing/pricing code (skill/lite/*), and it does not parse
the fixture JSONL either — the expected totals come from this hand-declared
table, which was written while authoring the fixtures.

Contract (matches the skill's output schema):
  - totals are summed over DEDUPLICATED assistant records keyed by
    message.id (streaming partials collapse to the last record per id);
  - type=result / type=user lines are never summed;
  - records with no usable usage object are counted as recordsWithoutUsage and
    excluded from token sums;
  - unknown model ids are unsupported: their tokens stay in tokenTotals but
    contribute UNKNOWN cost, never 0;
  - cost = tokens / 1_000_000 * pricePerM, rounded to 6 decimal places per
    bucket (2 for session total);
  - cacheHitRate = cacheRead / (uncachedInput + cacheRead + cacheWrite),
    unrounded float (0 when denominator is 0).
"""
import json
import os

SNAPSHOT_DATE = "2026-08-16T14:38:35.901Z"
# Pinned prices from src/lib/pricing.generated.json (per million tokens).
# None in a rate field means the snapshot entry does not carry that rate —
# the cost of those tokens is UNKNOWN, not zero.
PRICES = {
    "claude-sonnet-4-6": {"input": 3, "output": 15, "cacheRead": 0.3, "cacheWrite": 3.75},
    "claude-haiku-4-5": {"input": 1, "output": 5, "cacheRead": 0.1, "cacheWrite": 1.25},
    "claude-opus-4-7": {"input": 5, "output": 25, "cacheRead": 0.5, "cacheWrite": 6.25},
    "llama-3.3-70b": {"input": 0.71, "output": 0.71, "cacheRead": None, "cacheWrite": None},
}

# Hand-declared usage per assistant record: (input, output, cacheRead, cacheWrite)
# key order = record order in the fixture; duplicates share a message id.
DECLARED = {
    "F01-ordinary": {
        "session-alpha.jsonl": [
            ("msg_f01a", "claude-sonnet-4-6", (1200, 340, 800, 0)),
            ("msg_f01b", "claude-sonnet-4-6", (900, 500, 0, 600)),
            ("msg_f01c", "claude-sonnet-4-6", (2000, 150, 1500, 100)),
        ]
    },
    "F02-streamed-dedup": {
        "session.jsonl": [
            # msg_f02a streamed 3x: 40, 60, 80 output -> counted ONCE with final 80
            ("msg_f02a", "claude-sonnet-4-6", (1000, 80, 0, 0)),
            ("msg_f02b", "claude-sonnet-4-6", (500, 120, 400, 0)),
        ]
    },
    "F03-mixed-models": {
        "session.jsonl": [
            ("msg_f03s", "claude-sonnet-4-6", (800, 200, 1200, 0)),
            ("msg_f03h", "claude-haiku-4-5", (600, 100, 0, 200)),
            ("msg_f03o", "claude-opus-4-7", (1000, 300, 500, 0)),
        ]
    },
    "F04-cache-tiers": {
        "session.jsonl": [
            ("msg_f04a", "claude-sonnet-4-6", (500, 200, 3000, 800)),
            ("msg_f04b", "claude-sonnet-4-6", (700, 100, 1000, 0)),
        ]
    },
    "F05-missing-usage": {
        "session.jsonl": [
            ("msg_f05a", "claude-sonnet-4-6", (400, 100, 0, 0)),
            # f05b: usage key absent; f05c: empty usage {}; f05d: only output_tokens
        ]
    },
    "F06-malformed-truncated": {
        "session.jsonl": [
            ("msg_f06a", "claude-sonnet-4-6", (300, 70, 0, 0)),
            ("msg_f06b", "claude-sonnet-4-6", (100, 30, 0, 0)),
            # line 3 malformed, line 5 truncated -> skipped, disclosed
        ]
    },
    "F07-unknown-model": {
        "session.jsonl": [
            ("msg_f07a", "claude-sonnet-4-6", (1000, 200, 0, 0)),
            ("msg_f07b", "claude-future-9", (500, 100, 200, 50)),  # unsupported
        ]
    },
    "F08-explicit-selection": {
        "session-alpha.jsonl": [  # session-beta.jsonl must stay unread
            ("msg_f08a", "claude-sonnet-4-6", (2000, 400, 1000, 300)),
        ]
    },
    "F10-missing-cache-rates": {
        "session.jsonl": [
            # llama-3.3-70b is bundled but has NO cacheRead/cacheWrite rates;
            # session carries nonzero cache tokens -> both buckets UNKNOWN.
            ("msg_f10a", "llama-3.3-70b", (1000, 100, 2000, 3000)),
        ]
    },
    "F09-empty-log": {"session.jsonl": []},
}

# Hand-calculated skipped-record expectations.
MALFORMED_LINES = {"F06-malformed-truncated": 2}  # 1 parse failure + 1 truncated
RECORDS_WITHOUT_USAGE = {"F05-missing-usage": 3}
UNKNOWN_MODELS = {"F07-unknown-model": ["claude-future-9"]}
# Known models whose bundled entry lacks these rates while the fixture carries
# nonzero tokens in those buckets (rates unknown -> those buckets UNKNOWN).
MISSING_CACHE_RATES = {"F10-missing-cache-rates": ["llama-3.3-70b"]}


def r6(x):
    return round(x, 6)


def compute(fixture, fname):
    recs = DECLARED[fixture][fname]
    totals = {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0}
    per_model = {}
    for _mid, model, (i, o, cr, cw) in recs:
        totals["input"] += i
        totals["output"] += o
        totals["cacheRead"] += cr
        totals["cacheWrite"] += cw
        m = per_model.setdefault(model, {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0})
        m["input"] += i
        m["output"] += o
        m["cacheRead"] += cr
        m["cacheWrite"] += cw
    denom = totals["input"] + totals["cacheRead"] + totals["cacheWrite"]
    cache_hit = (totals["cacheRead"] / denom) if denom else 0.0

    total_cost = 0.0
    models_out = {}
    partial_models = []
    for model, m in per_model.items():
        p = PRICES.get(model)
        if p is None:
            models_out[model] = {
                "tokens": m,
                "costUsd": None,
                "supported": False,
            }
            continue
        c = {
            "input": r6(m["input"] / 1e6 * p["input"]),
            "output": r6(m["output"] / 1e6 * p["output"]),
            # Missing rate x nonzero tokens -> UNKNOWN (None), never 0.
            "cacheRead": r6(m["cacheRead"] / 1e6 * p["cacheRead"]) if p["cacheRead"] is not None else None,
            "cacheWrite": r6(m["cacheWrite"] / 1e6 * p["cacheWrite"]) if p.get("cacheWrite") is not None else None,
        }
        parts = [c[k] for k in ("input", "output", "cacheRead") if c[k] is not None]
        if c["cacheWrite"] is not None:
            parts.append(c["cacheWrite"])
        # A model is only fully supported when every bucket with nonzero
        # tokens was priced; otherwise it is PARTIAL (unknown components).
        model_partial = (
            (p["cacheRead"] is None and m["cacheRead"] > 0)
            or (p.get("cacheWrite") is None and m["cacheWrite"] > 0)
        )
        if model_partial:
            partial_models.append(model)
            models_out[model] = {
                "tokens": m,
                "costUsd": c,
                "supported": "partial",
                "totalUsd": round(sum(parts), 6),
                "partial": True,
            }
            # Its priced buckets still count toward the session's priced total.
            total_cost += sum(parts)
            continue
        models_out[model] = {"tokens": m, "costUsd": c, "supported": True,
                             "totalUsd": round(sum(parts), 6)}
        total_cost += sum(parts)

    return {
        "fixture": fixture,
        "file": fname,
        "recordCount": len(recs),
        "tokenTotals": totals,
        "cacheHitRate": cache_hit,
        "cacheDenominator": denom,
        "models": models_out,
        # Session cost is a number only when every model was fully priced:
        # unknown models OR partial (missing-rate) components make it PARTIAL.
        "sessionCostUsd": (
            round(total_cost, 2)
            if not UNKNOWN_MODELS.get(fixture) and not MISSING_CACHE_RATES.get(fixture)
            else None
        ),
        "malformedLines": MALFORMED_LINES.get(fixture, 0),
        "recordsWithoutUsage": RECORDS_WITHOUT_USAGE.get(fixture, 0),
        "unknownModels": UNKNOWN_MODELS.get(fixture, []),
        "modelsMissingCacheRates": MISSING_CACHE_RATES.get(fixture, []),
    }


def main():
    out = {}
    for fixture, files in DECLARED.items():
        for fname in files:
            out[fixture] = compute(fixture, fname)
    here = os.path.dirname(os.path.abspath(__file__))
    path = os.path.join(here, "expected", "oracle-expected.json")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2, sort_keys=True)
        f.write("\n")
    print("wrote", path)
    for k, v in out.items():
        print(f"  {k}: records={v['recordCount']} tokens={v['tokenTotals']} "
              f"cacheHit={v['cacheHitRate']:.4f} cost=${v['sessionCostUsd']}")


if __name__ == "__main__":
    main()
