#!/usr/bin/env python3
"""E2 acceptance harness (development) — Paid pack over the frozen oracle.

Single offline acceptance command for the Paid deliverable:

  python3 eval/acceptance_e2.py

Runs the Paid CLI over the E2 fixtures and compares against
eval/expected/e2-expected.json (independent hand-declared table in
eval/oracle_e2.py). Also checks:
  - Lite/Paid single-session parity (F01: byte-equal JSON minus provenance keys)
  - the three paired synthetic examples on disk (eval/examples/)
  - compare_invoice.py on synthetic inputs (exact totals, UNKNOWN semantics)
Exit 0 = all assertions pass.
"""
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
PAID_CLI = os.path.join(ROOT, "skill", "paid", "scripts", "cost_range.mjs")
LITE_CLI = os.path.join(ROOT, "skill", "lite", "scripts", "price_session.mjs")
COMPARE = os.path.join(ROOT, "skill", "paid", "scripts", "compare_invoice.mjs")
EXPECTED = os.path.join(HERE, "expected", "e2-expected.json")
FIX = lambda *p: os.path.join(HERE, "fixtures", *p)

failures = []


def fail(case, msg):
    failures.append(f"{case}: {msg}")


def run(argv):
    return subprocess.run(argv, capture_output=True, text=True, timeout=120)


def close(a, b, tol=1e-9):
    return abs(a - b) <= tol


def main():
    expected = json.load(open(EXPECTED, encoding="utf-8"))["results"]

    # ---- F11 window + timezone ---------------------------------------------
    files = [FIX("F11-date-range", f) for f in ("s1.jsonl", "s2.jsonl", "s3.jsonl")]
    argv = ["node", PAID_CLI] + sum([["--file", f] for f in files], [])
    p = run(argv + ["--from", "2026-12-01", "--to", "2026-12-02", "--json"])
    if p.returncode != 0:
        fail("F11-window", f"exit {p.returncode}: {p.stderr[:300]}")
    else:
        r = json.loads(p.stdout)
        exp = expected["F11-date-range"]
        # The CLI prefixes ordinal + basename per --file flag; mirror that here.
        # Expected selection: exactly the sessions whose UTC day is inside the window.
        in_window = {k: v for k, v in exp["utcDayKeys"].items() if "2026-12-01" <= v < "2026-12-02"}
        prefixed = {f"session-{i:02d}-{k}": v for i, (k, v) in enumerate(exp["utcDayKeys"].items(), 1) if k in in_window}
        if len(r["sessions"]) != exp["windowSessionsSelected"]:
            fail("F11-window", f"selected {len(r['sessions'])}, expected {exp['windowSessionsSelected']}")
        if r["totals"] != exp["windowTotals"]:
            fail("F11-window", f"totals {r['totals']} != {exp['windowTotals']}")
        if r["totalCostUsd"] != exp["windowCostUsd"]:
            fail("F11-window", f"totalCostUsd {r['totalCostUsd']} != {exp['windowCostUsd']}")
        days = {s["name"]: s["utcDay"] for s in r["sessions"]}
        if days != prefixed:
            fail("F11-window", f"day keys {days} != {prefixed}")
    p = run(argv + ["--from", "2026-12-01", "--to", "2026-12-03", "--timezone", "Asia/Kolkata", "--json"])
    if p.returncode != 0:
        fail("F11-tz", f"exit {p.returncode}")
    else:
        r = json.loads(p.stdout)
        exp = expected["F11-date-range"]
        if len(r["sessions"]) != 3 or r["totals"] != exp["window3SessionsTotals"]:
            fail("F11-tz", f"3-session window wrong: {len(r['sessions'])} sessions, {r['totals']}")
        if r["timezone"] != "Asia/Kolkata":
            fail("F11-tz", "requested timezone must be reported verbatim")
        if {s["name"]: s["utcDay"] for s in r["sessions"]} != {
            f"session-{i:02d}-{k}": v for i, (k, v) in enumerate(exp["utcDayKeys"].items(), 1)
        }:
            fail("F11-tz", "timezone label must not move UTC day keys")

    # ---- F12 counterfactual -------------------------------------------------
    p = run(["node", PAID_CLI, "--file", FIX("F12-counterfactual", "session.jsonl"),
             "--counterfactual", "claude-haiku-4-5", "--json"])
    if p.returncode != 0:
        fail("F12", f"exit {p.returncode}: {p.stderr[:300]}")
    else:
        j = json.loads(p.stdout)
        exp = expected["F12-counterfactual"]
        cf = j["counterfactual"]
        if cf["tokenProfile"] != {"claude-sonnet-4-6": [2000, 400, 1000, 300], "claude-haiku-4-5": [300, 150, 0, 0]}:
            fail("F12", f"tokenProfile drift: {cf['tokenProfile']}")
        if not close(cf["rows"]["claude-sonnet-4-6"], exp["counterfactualHaikuRates"]["sonnetProfileAtHaikuRates"]):
            fail("F12", f"sonnet row {cf['rows']['claude-sonnet-4-6']}")
        if not close(cf["profileTotalUsd"], exp["counterfactualHaikuRates"]["profileTotalUsd"]):
            fail("F12", f"profileTotalUsd {cf['profileTotalUsd']}")
    p = run(["node", PAID_CLI, "--file", FIX("F12-counterfactual", "session.jsonl"),
             "--counterfactual", "claude-future-9", "--json"])
    if p.returncode != 0:
        fail("F12-unknown", f"exit {p.returncode}")
    else:
        cf = json.loads(p.stdout)["counterfactual"]
        if cf["status"] != "PARTIAL" or cf["rows"]["claude-sonnet-4-6"] != "UNKNOWN":
            fail("F12-unknown", f"unknown target must stay UNKNOWN: {cf}")

    # ---- F13 CSV ------------------------------------------------------------
    p = run(["node", PAID_CLI, "--file", FIX("F13-csv-safety", "session.jsonl"), "--csv"])
    if p.returncode != 0:
        fail("F13", f"exit {p.returncode}")
    else:
        exp = expected["F13-csv-safety"]
        lines = p.stdout.strip().split("\n")
        if lines[0] != ",".join(exp["header"]):
            fail("F13", "CSV header mismatch")
        if '"csv,inj""model"' not in lines[1]:
            fail("F13", "hostile model id not RFC-escaped")
        for banned in exp["forbidden"]:
            if banned in p.stdout:
                fail("F13", f"log content leaked into CSV: {banned!r}")

    # ---- F14 empty window ---------------------------------------------------
    p = run(["node", PAID_CLI, "--file", FIX("F14-empty-range", "session.jsonl"),
             "--from", "2026-12-01", "--to", "2026-12-05", "--json"])
    if p.returncode != 0:
        fail("F14", f"exit {p.returncode}: empty range must exit 0")
    else:
        r = json.loads(p.stdout)
        if r["sessions"] or r["totalCostUsd"] is not None:
            fail("F14", f"empty window must be empty with null cost: {r['sessions']}, {r['totalCostUsd']}")

    # ---- Lite/Paid parity (F01) --------------------------------------------
    lite = run(["node", LITE_CLI, "--file", FIX("F01-ordinary", "session.jsonl"), "--json"])
    paid = run(["node", PAID_CLI, "--file", FIX("F01-ordinary", "session.jsonl"), "--json"])
    if lite.returncode != 0 or paid.returncode != 0:
        fail("parity", f"exits {lite.returncode}/{paid.returncode}")
    else:
        lj, pj = json.loads(lite.stdout), json.loads(paid.stdout)
        for k in ("totals", "cacheHitRate", "sessionCostUsd", "models", "pricingSnapshot"):
            if lj[k] != pj[k]:
                fail("parity", f"key {k} differs between Lite and Paid for the same session")

    # ---- compare_invoice.py synthetic tests ---------------------------------
    a = FIX("F01-ordinary", "session.jsonl")
    b = FIX("F12-counterfactual", "session.jsonl")
    p = run(["node", COMPARE, "--file", a, "--file", b, "--json"])
    if p.returncode != 0:
        fail("compare", f"exit {p.returncode}: {p.stderr[:300]}")
    else:
        j = json.loads(p.stdout)
        exp = expected["F12-counterfactual"]["observedTotalUsd"]  # F12 observed 0.01
        if j["rows"][1]["file"] != os.path.basename(b) or j["rows"][1]["sessionCostUsd"] != exp:
            fail("compare", f"F12 row wrong: {j['rows'][1]}")
        if not isinstance(j["differenceUsd"], (int, float)):
            fail("compare", f"differenceUsd must be numeric here: {j.get('differenceUsd')}")
    # unknown-model file (F07) against priced file: difference must be null
    p = run(["node", COMPARE, "--file", a, "--file", FIX("F07-unknown-model", "session.jsonl"), "--json"])
    if p.returncode != 0:
        fail("compare-unknown", f"exit {p.returncode}: {p.stderr[:300]}")
    else:
        j = json.loads(p.stdout)
        if j["differenceUsd"] is not None:
            fail("compare-unknown", f"difference must be null when a side is PARTIAL: {j['differenceUsd']}")

    # ---- paired examples on disk --------------------------------------------
    for name in ("01-single-session", "02-cached-mixed-range", "03-csv-export"):
        d = os.path.join(HERE, "examples", name)
        if not os.path.isdir(d):
            fail("examples", f"missing example dir {name}")
            continue
        for fname in os.listdir(d):
            if fname.endswith(".output") and os.path.getsize(os.path.join(d, fname)) == 0:
                fail("examples", f"empty capture {name}/{fname}")

    if failures:
        print(f"FAIL ({len(failures)} assertion failures)")
        for f in failures:
            print("  -", f)
        sys.exit(1)
    print("PASS: all Paid acceptance assertions match the independent E2 oracle")


if __name__ == "__main__":
    main()
