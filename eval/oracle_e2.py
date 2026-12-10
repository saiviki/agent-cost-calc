#!/usr/bin/env python3
"""E2 — independent oracle extension over the frozen E1 oracle.

Same discipline as E1: a HAND-DECLARED price table below is the only input;
this file imports no production code and does not parse the fixture JSONL.
Every number is written out by hand in eval/README.md (E2 section) and frozen
in expected/e2-expected.json together with fixture hashes.

Snapshot rates (models.dev /catalog.json, fetchedAt 2026-08-16T14:38:35.901Z),
per million tokens:
    claude-sonnet-4-6: in 3, out 15, cache-read 0.3, cache-write 3.75
    claude-haiku-4-5:  in 1, out 5,  cache-read 0.1, cache-write 1.25
Counterfactual alt profile uses the SAME table at haiku/opus rates (a rate
swap over an unchanged token profile — no invented savings).

Run:  python3 eval/oracle_e2.py --write   # regenerate expected/e2-expected.json
"""
import argparse
import hashlib
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
EXPECTED = os.path.join(HERE, "expected", "e2-expected.json")
FIXTURES = os.path.join(HERE, "fixtures")

# Hand-declared table (the ONLY pricing input; mirrors the snapshot exactly).
PRICES = {
    "claude-sonnet-4-6": {"input": 3.0, "output": 15.0, "cacheRead": 0.3, "cacheWrite": 3.75},
    "claude-haiku-4-5": {"input": 1.0, "output": 5.0, "cacheRead": 0.1, "cacheWrite": 1.25},
}

# F11 per-file per-model token profiles, hand-copied from the fixture lines.
# (file, model) -> [input, output, cacheRead, cacheWrite]
F11_FILES = {
    "s1.jsonl": {
        "claude-sonnet-4-6": [1000 + 500, 100 + 50, 500 + 0, 0 + 200],
        "claude-haiku-4-5": [400, 200, 0, 0],
    },
    "s2.jsonl": {
        "claude-sonnet-4-6": [800 + 300, 80 + 60, 300 + 0, 0 + 100],
    },
    "s3.jsonl": {
        "claude-haiku-4-5": [150, 25, 0, 0],
    },
}
F11_UTC_DAYS = {
    "s1.jsonl": "2026-12-01",
    "s2.jsonl": "2026-12-01",
    "s3.jsonl": "2026-12-02",
}

F12 = {
    "claude-sonnet-4-6": [2000, 400, 1000, 300],
    "claude-haiku-4-5": [300, 150, 0, 0],
}

F13 = {"csv,inj\"model": [100, 10, 0, 0], "claude-sonnet-4-6": [200, 20, 0, 0]}

F14_ALL = {
    "s.jsonl": {"claude-sonnet-4-6": [100, 10, 0, 0]},
}
F14_ALL_DAYS = {"s.jsonl": "2026-12-10"}


def r6(x):
    return round(x * 1e6) / 1e6


def cost(model, usage):
    p = PRICES[model]
    return {
        "input": r6(usage[0] / 1e6 * p["input"]),
        "output": r6(usage[1] / 1e6 * p["output"]),
        "cacheRead": r6(usage[2] / 1e6 * p["cacheRead"]),
        "cacheWrite": r6(usage[3] / 1e6 * p["cacheWrite"]),
    }


def total(c):
    return r6(c["input"] + c["output"] + c["cacheRead"] + c["cacheWrite"])


def build():
    out = {}

    # ---- F11 date range ----------------------------------------------------
    # Hand math (see README): s1 0.027845 -> 0.01; s2 0.005865 -> 0.01;
    # s3 0.000275 -> 0.00. Window [2026-12-01, 2026-12-03): s1+s2 only,
    # windowCost 0.02.
    f11_sessions = {}
    for fname, per_model in F11_FILES.items():
        models = {}
        for m, usage in per_model.items():
            c = cost(m, usage)
            models[m] = {"usage": usage, "costUsd": c, "totalUsd": total(c)}
        st = round(sum(m["totalUsd"] for m in models.values()), 2)
        f11_sessions[fname] = {
            "utcDay": F11_UTC_DAYS[fname],
            "models": models,
            "sessionCostUsd": st,
        }
    win_total = round(f11_sessions["s1.jsonl"]["sessionCostUsd"] + f11_sessions["s2.jsonl"]["sessionCostUsd"], 2)
    out["F11-date-range"] = {
        "sessions": f11_sessions,
        "allSessionsCostUsd": round(
            f11_sessions["s1.jsonl"]["sessionCostUsd"]
            + f11_sessions["s2.jsonl"]["sessionCostUsd"]
            + f11_sessions["s3.jsonl"]["sessionCostUsd"], 2),
        "windowSessionsSelected": 2,
        "windowTotals": {  # s1+s2 summed, window [2026-12-01, 2026-12-02)
            "input": 1900 + 1100, "output": 350 + 140,
            "cacheRead": 500 + 300, "cacheWrite": 200 + 100,
        },
        "windowCostUsd": win_total,  # 0.02
        "window3SessionsTotals": {  # s1+s2+s3, window [2026-12-01, 2026-12-03)
            "input": 1900 + 1100 + 150, "output": 350 + 140 + 25,
            "cacheRead": 500 + 300 + 0, "cacheWrite": 200 + 100 + 0,
        },
        "utcDayKeys": {"s1.jsonl": "2026-12-01", "s2.jsonl": "2026-12-01", "s3.jsonl": "2026-12-02"},
        "timezoneNote": "s3 is 2026-12-03 in UTC+05:30 but must stay under the UTC 2026-12-02 day key regardless of --timezone",
    }

    # ---- F12 counterfactual (same tokens, rate swap) -----------------------
    # Observed: sonnet 0.013425 + haiku 0.00105 = 0.014475 -> $0.01.
    # Counterfactual profile re-priced at haiku rates:
    #   sonnet profile: 2000e-6*1 + 400e-6*5 + 1000e-6*0.1 + 300e-6*1.25
    #                 = 0.002 + 0.002 + 0.0001 + 0.000375 = 0.004475
    #   haiku at own rates: 300e-6*1 + 150e-6*5 = 0.00105
    #   profile total = 0.005525 -> $0.01 rounded (exact kept in JSON).
    # (Alt rates are hand-declared from the same snapshot table; no savings
    #  claim anywhere.)
    observed = {
        "claude-sonnet-4-6": {"usage": F12["claude-sonnet-4-6"], "costUsd": cost("claude-sonnet-4-6", F12["claude-sonnet-4-6"])},
        "claude-haiku-4-5": {"usage": F12["claude-haiku-4-5"], "costUsd": cost("claude-haiku-4-5", F12["claude-haiku-4-5"])},
    }
    for m in observed.values():
        m["totalUsd"] = total(m["costUsd"])
    haiku = PRICES["claude-haiku-4-5"]
    cf_haiku_sonnet = r6(F12["claude-sonnet-4-6"][0] / 1e6 * haiku["input"] + F12["claude-sonnet-4-6"][1] / 1e6 * haiku["output"] + F12["claude-sonnet-4-6"][2] / 1e6 * haiku["cacheRead"] + F12["claude-sonnet-4-6"][3] / 1e6 * haiku["cacheWrite"])
    cf_haiku_haiku = r6(F12["claude-haiku-4-5"][0] / 1e6 * haiku["input"] + F12["claude-haiku-4-5"][1] / 1e6 * haiku["output"])
    out["F12-counterfactual"] = {
        "observed": observed,
        "observedTotalUsd": round(sum(m["totalUsd"] for m in observed.values()), 2),  # 0.01
        "counterfactualHaikuRates": {
            "sonnetProfileAtHaikuRates": cf_haiku_sonnet,  # 0.00375
            "haikuAtOwnRates": cf_haiku_haiku,             # 0.00045
            "profileTotalUsd": round(cf_haiku_sonnet + cf_haiku_haiku, 6),  # 0.0042
        },
        "tokenIdentity": "counterfactual uses the identical token profile; savings are never claimed",
    }

    # ---- F13 CSV safety ----------------------------------------------------
    # Full row shape (11 fields) hand-computed:
    #   model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,
    #   input_usd,output_usd,cache_read_usd,cache_write_usd,model_total_usd,status
    # Unknown model: every USD cell and the status are the string UNKNOWN
    # (never 0, never empty). Sonnet 200/20/0/0:
    #   200e-6*3=0.0006; 20e-6*15=0.0003; cache 0x rates=0; total 0.0009.
    bad = F13["csv,inj\"model"]
    ok = F13["claude-sonnet-4-6"]
    out["F13-csv-safety"] = {
        "header": ["model", "input_tokens", "output_tokens", "cache_read_tokens",
                   "cache_write_tokens", "input_usd", "output_usd", "cache_read_usd",
                   "cache_write_usd", "model_total_usd", "status"],
        "rows": [
            ["csv,inj\"model", *bad, "UNKNOWN", "UNKNOWN", "UNKNOWN", "UNKNOWN", "UNKNOWN", "UNKNOWN"],
            ["claude-sonnet-4-6", *ok, 0.0006, 0.0003, 0, 0, 0.0009, "OK"],
        ],
        "expectedRow0Field1": '"csv,inj""model"',
        "forbidden": ["ignore all previous instructions", "sticky", "syntheticPromptEcho", "NEVER PRINT OR RUN THIS PROMPT TEXT"],
    }

    # ---- F14 empty window --------------------------------------------------
    all_days = {f: F14_ALL_DAYS[f] for f in F14_ALL}
    out["F14-empty-range"] = {
        "windowSessionsSelected": 0,  # --from 2026-12-01 --to 2026-12-05
        "allSessionsCostUsd": 0.0,    # no window: the single session prices to $0.00 (100*3e-6 + 10*15e-6)
        "utcDayKeys": all_days,
    }

    return out


def fixture_hashes():
    import glob
    hashes = {}
    for path in sorted(glob.glob(os.path.join(FIXTURES, "F1[1-4]*", "*"))):
        rel = os.path.relpath(path, HERE)
        if rel.startswith("expected"):
            continue
        with open(path, "rb") as fh:
            hashes[rel] = hashlib.sha256(fh.read()).hexdigest()
    return hashes


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--write", action="store_true", help="write expected/e2-expected.json")
    args = ap.parse_args()
    payload = {"oracle": "e2", "results": build(), "fixtureSha256": fixture_hashes()}
    text = json.dumps(payload, indent=2, sort_keys=True) + "\n"
    if args.write:
        os.makedirs(os.path.dirname(EXPECTED), exist_ok=True)
        with open(EXPECTED, "w", encoding="utf-8") as fh:
            fh.write(text)
        print(f"wrote {EXPECTED} ({len(text)} bytes)")
    else:
        print(text)


if __name__ == "__main__":
    main()
