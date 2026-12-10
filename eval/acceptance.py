#!/usr/bin/env python3
"""E1 acceptance harness (development).

Runs the Lite CLI over every E1 fixture, captures structured JSON, and compares
against eval/expected/oracle-expected.json. Exit 0 = all assertions pass.

This is the single offline acceptance command for PER-96:

  python3 eval/acceptance.py

The oracle (eval/oracle.py) never imports production code; this harness compares
production output to frozen oracle values.
"""
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
CLI = os.path.join(ROOT, "skill", "lite", "scripts", "price_session.mjs")
EXPECTED = os.path.join(HERE, "expected", "oracle-expected.json")

FIXTURE_FILES = {
    "F01-ordinary": "session.jsonl",
    "F02-streamed-dedup": "session.jsonl",
    "F03-mixed-models": "session.jsonl",
    "F04-cache-tiers": "session.jsonl",
    "F05-missing-usage": "session.jsonl",
    "F06-malformed-truncated": "session.jsonl",
    "F07-unknown-model": "session.jsonl",
    "F08-explicit-selection": "session-alpha.jsonl",
    "F10-missing-cache-rates": "session.jsonl",
    "F09-empty-log": "session.jsonl",
}

TOK_KEYS = ("input", "output", "cacheRead", "cacheWrite")
failures = []


def fail(case, msg):
    failures.append(f"{case}: {msg}")


def run_cli(path):
    proc = subprocess.run(
        ["node", CLI, "--file", path, "--json"],
        capture_output=True, text=True, timeout=60,
    )
    return proc


def close(a, b, tol=1e-9):
    return abs(a - b) <= tol


def main():
    expected = json.load(open(EXPECTED, encoding="utf-8"))
    for fixture, fname in FIXTURE_FILES.items():
        path = os.path.join(HERE, "fixtures", fixture, fname)
        exp = expected[fixture]
        proc = run_cli(path)
        if fixture == "F09-empty-log":
            if proc.returncode == 0:
                fail(fixture, f"expected non-zero exit for empty log, got 0")
            else:
                out = (proc.stdout + proc.stderr)
                if "no usage records" not in out:
                    fail(fixture, "expected visible 'no usage records' error")
            continue

        if proc.returncode != 0:
            fail(fixture, f"CLI exited {proc.returncode}: {proc.stderr[:400]}")
            continue
        got = json.loads(proc.stdout)

        # Token totals must match exactly.
        for k in TOK_KEYS:
            if got["totals"][k] != exp["tokenTotals"][k]:
                fail(fixture, f"totals.{k}: got {got['totals'][k]}, expected {exp['tokenTotals'][k]}")
        # Record count (deduplicated).
        if got["session"]["recordCount"] != exp["recordCount"]:
            fail(fixture, f"recordCount: got {got['session']['recordCount']}, expected {exp['recordCount']}")
        # Cache hit rate within 1e-6.
        if not close(got["cacheHitRate"], exp["cacheHitRate"], 1e-6):
            fail(fixture, f"cacheHitRate: got {got['cacheHitRate']}, expected {exp['cacheHitRate']}")
        # Skipped-record disclosures.
        if got.get("malformedLines", 0) != exp["malformedLines"]:
            fail(fixture, f"malformedLines: got {got.get('malformedLines')}, expected {exp['malformedLines']}")
        if got.get("recordsWithoutUsage", 0) != exp["recordsWithoutUsage"]:
            fail(fixture, f"recordsWithoutUsage: got {got.get('recordsWithoutUsage')}, expected {exp['recordsWithoutUsage']}")

        if fixture == "F07-unknown-model":
            if got["sessionCostUsd"] is not None:
                fail(fixture, "unknown model: sessionCostUsd must be null (partial), not a number")
            if got.get("unknownModels") != exp["unknownModels"]:
                fail(fixture, f"unknownModels: got {got.get('unknownModels')}")
            m = got["models"].get("claude-sonnet-4-6")
            if not m or not close(m["totalUsd"], 0.006, 1e-9):
                fail(fixture, f"sonnet priced portion: got {m}")
        elif fixture == "F10-missing-cache-rates":
            # Known model, missing cache rates, nonzero cache tokens:
            # cache buckets must be UNKNOWN (null), never 0; session cost
            # must be PARTIAL (null) with a visible limitation naming the
            # model and the missing rates.
            m = got["models"].get("llama-3.3-70b")
            if not m:
                fail(fixture, "llama-3.3-70b missing from models output")
            else:
                cu = m.get("costUsd") or {}
                if cu.get("cacheRead") is not None:
                    fail(fixture, f"missing cacheRead rate must yield null (UNKNOWN), got {cu.get('cacheRead')}")
                if cu.get("cacheWrite") is not None:
                    fail(fixture, f"missing cacheWrite rate must yield null (UNKNOWN), got {cu.get('cacheWrite')}")
                if not close(cu.get("input"), 0.00071, 1e-9):
                    fail(fixture, f"priced input bucket wrong: {cu.get('input')}")
                if not close(cu.get("output"), 0.000071, 1e-9):
                    fail(fixture, f"priced output bucket wrong: {cu.get('output')}")
                if m.get("supported") == True:
                    fail(fixture, "model with unknown cache rates must not be marked fully supported")
                if not close(m.get("totalUsd"), 0.000781, 1e-9):
                    fail(fixture, f"priced-portion totalUsd wrong: {m.get('totalUsd')}")
            if got["sessionCostUsd"] is not None:
                fail(fixture, "missing cache rates: sessionCostUsd must be null (partial), not a number")
            lims = " ".join(got.get("limitations", [])).lower()
            if "llama-3.3-70b" not in lims:
                fail(fixture, f"limitation must name the affected model: {lims}")
            if "cache" not in lims:
                fail(fixture, f"limitation must name the missing cache rates: {lims}")
        elif fixture == "F05-missing-usage":
            lims = " ".join(got.get("limitations", [])).lower()
            if "without usage" not in lims:
                fail(fixture, f"missing limitation text about records without usage: {lims}")
        elif fixture == "F06-malformed-truncated":
            lims = " ".join(got.get("limitations", [])).lower()
            if "malformed" not in lims and "skipped" not in lims:
                fail(fixture, f"missing limitation text about skipped records: {lims}")
        else:
            if got["sessionCostUsd"] != exp["sessionCostUsd"]:
                fail(fixture, f"sessionCostUsd: got {got['sessionCostUsd']}, expected {exp['sessionCostUsd']}")

        # Dated snapshot + provenance must be present.
        if got.get("pricingSnapshot", {}).get("fetchedAt") != "2026-08-16T14:38:35.901Z":
            fail(fixture, f"snapshot date: got {got.get('pricingSnapshot')}")
        if got.get("pricingSnapshot", {}).get("source") != "models.dev /catalog.json":
            fail(fixture, "snapshot source missing")

    # F08 negative: default (no --file) inside the F08 dir would be ambiguous;
    # explicit file must NOT equal beta totals.
    beta = run_cli(os.path.join(HERE, "fixtures", "F08-explicit-selection", "session-beta.jsonl"))
    if beta.returncode == 0:
        b = json.loads(beta.stdout)
        if b["totals"]["input"] != 777777:
            fail("F08-beta-control", "beta control run should see its own totals")

    # Cache-write duration tiers preserved (F04).
    f04 = json.loads(run_cli(os.path.join(HERE, "fixtures", "F04-cache-tiers", "session.jsonl")).stdout)
    cc = f04.get("cacheWriteDurations") or {}
    if cc.get("ephemeral_5m_input_tokens") != 600 or cc.get("ephemeral_1h_input_tokens") != 200:
        fail("F04-durations", f"cache-write durations not preserved: {cc}")

    if failures:
        print(f"FAIL ({len(failures)} assertion failures)")
        for f in failures:
            print("  -", f)
        sys.exit(1)
    print("PASS: all E1 fixture assertions match the independent oracle")


if __name__ == "__main__":
    main()
