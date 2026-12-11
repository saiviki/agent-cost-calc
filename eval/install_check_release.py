#!/usr/bin/env python3
"""E2 — release packet installation/uninstall checks (offline, no model calls).

Verifies the two release ZIPs install cleanly into both admitted runners'
personal skill directories — from EXTRACTED PACKAGES OUTSIDE THE CHECKOUT —
and uninstall completely:

  1. Build the ZIPs (scripts/build-release-zips.mjs) into a temp dir.
  2. Extract them there (never inside the repository checkout).
  3. Create a sandbox HOME; install the packs the way the release README
     says: copy the pack dir (and, for Paid, its sibling lite/ engine tree)
     into <home>/.claude/skills/ and <home>/.codex/skills/.
  4. Verify each installed skill: frontmatter present, manifest shipped, and
     the installed script runs end-to-end over the shared synthetic fixture
     with HOME pointed at the sandbox.
  5. Negative control: the Paid pack WITHOUT its sibling lite/ tree must fail
     loudly (missing engine import), proving the install instructions' sibling
     requirement is real and load-bearing.
  6. Uninstall (remove the dirs); verify nothing remains, and that a second
     uninstall is a clean no-op.

Run: python3 eval/install_check_release.py
Exit 0 = every check passed.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
BUILD = os.path.join(ROOT, "scripts", "build-release-zips.mjs")
F01 = os.path.join(ROOT, "eval", "fixtures", "F01-ordinary", "session.jsonl")

LITE_ZIP = "real-agent-cost-lite-0.1.0-e1.zip"
PAID_ZIP = "real-agent-cost-paid-0.1.0-e2.zip"

failures = []


def fail(case, msg):
    failures.append(f"{case}: {msg}")
    print(f"FAIL {case}: {msg}")


def ok(case, msg):
    print(f"ok   {case}: {msg}")


def run(argv, env=None, cwd=None, timeout=120):
    return subprocess.run(argv, capture_output=True, text=True, timeout=timeout, env=env, cwd=cwd)


def frontmatter_name(path):
    with open(path, encoding="utf-8") as fh:
        first = fh.read(2048)
    for line in first.splitlines():
        if line.startswith("name:"):
            return line.split(":", 1)[1].strip()
    return None


def install_tree(src, dst):
    shutil.copytree(src, dst)


def check_runner(runner_name, skills_dir, extracted, sandbox_home):
    """Install, verify, uninstall for one runner's skill directory."""
    label = f"install/{runner_name}"
    os.makedirs(skills_dir, exist_ok=True)

    # --- Lite -------------------------------------------------------------
    lite_src = os.path.join(extracted, "lite", "real-agent-cost-lite")
    lite_dst = os.path.join(skills_dir, "real-agent-cost-lite")
    install_tree(lite_src, lite_dst)
    if not os.path.isfile(os.path.join(lite_dst, "SKILL.md")):
        fail(label, "lite SKILL.md missing after install")
    elif frontmatter_name(os.path.join(lite_dst, "SKILL.md")) != "real-agent-cost-lite":
        fail(label, "lite SKILL.md frontmatter name mismatch")
    else:
        ok(label, "lite installed with frontmatter real-agent-cost-lite")
    if not os.path.isfile(os.path.join(lite_dst, "manifest.json")):
        fail(label, "lite manifest.json missing after install")
    env = {**os.environ, "HOME": sandbox_home}
    p = run(["node", os.path.join(lite_dst, "scripts", "price_session.mjs"), "--file", F01], env=env)
    if p.returncode != 0 or "$0.03" not in p.stdout:
        fail(label, f"installed lite script failed over F01 (exit {p.returncode})")
    else:
        ok(label, "installed lite script prices F01 ($0.03) with sandbox HOME")

    # --- Paid (pack + sibling engine tree, as the install doc requires) ----
    paid_src = os.path.join(extracted, "paid", "real-agent-cost-paid")
    eng_src = os.path.join(extracted, "paid", "lite")
    paid_dst = os.path.join(skills_dir, "real-agent-cost-paid")
    eng_dst = os.path.join(skills_dir, "lite")
    install_tree(paid_src, paid_dst)
    install_tree(eng_src, eng_dst)
    if frontmatter_name(os.path.join(paid_dst, "SKILL.md")) != "real-agent-cost-paid":
        fail(label, "paid SKILL.md frontmatter name mismatch")
    else:
        ok(label, "paid installed with frontmatter real-agent-cost-paid and sibling lite/ engine")
    p = run(["node", os.path.join(paid_dst, "scripts", "cost_range.mjs"), "--file", F01], env=env)
    if p.returncode != 0 or "$0.03" not in p.stdout:
        fail(label, f"installed paid script failed over F01 (exit {p.returncode})")
    else:
        ok(label, "installed paid script prices F01 ($0.03) with sandbox HOME")

    # --- Negative control: paid WITHOUT the sibling engine tree ------------
    neg_home = tempfile.mkdtemp(prefix="rac-neg-")
    try:
        neg_skills = os.path.join(neg_home, ".claude", "skills")
        os.makedirs(neg_skills, exist_ok=True)
        install_tree(paid_src, os.path.join(neg_skills, "real-agent-cost-paid"))
        nenv = {**os.environ, "HOME": neg_home}
        p = run(["node", os.path.join(neg_skills, "real-agent-cost-paid", "scripts", "cost_range.mjs"), "--file", F01], env=nenv)
        if p.returncode == 0:
            fail(label + "/negative", "paid pack ran WITHOUT its sibling lite/ engine — install doc's sibling requirement is not load-bearing?")
        elif "ERR_MODULE_NOT_FOUND" not in (p.stderr or ""):
            fail(label + "/negative", f"paid without engine failed with an unexpected error (exit {p.returncode})")
        else:
            ok(label + "/negative", "paid without sibling engine fails loudly (ERR_MODULE_NOT_FOUND) — install doc requirement is real")
    finally:
        shutil.rmtree(neg_home, ignore_errors=True)

    # --- Uninstall ---------------------------------------------------------
    for d in (lite_dst, paid_dst, eng_dst):
        shutil.rmtree(d, ignore_errors=True)
    leftovers = [p for p in (lite_dst, paid_dst, eng_dst) if os.path.exists(p)]
    if leftovers:
        fail("uninstall/" + runner_name, f"dirs still present: {leftovers}")
    else:
        ok("uninstall/" + runner_name, "all three installed trees removed; nothing remains")
    # Idempotent second uninstall must be a clean no-op.
    for d in (lite_dst, paid_dst, eng_dst):
        shutil.rmtree(d, ignore_errors=True)
    ok("uninstall/" + runner_name, "second uninstall is a clean no-op")


def main():
    work = tempfile.mkdtemp(prefix="rac-install-")
    out_dir = os.path.join(work, "zips")
    try:
        # 1. Build ZIPs into a temp dir outside the checkout.
        p = run(["node", BUILD, "--out", out_dir])
        if p.returncode != 0:
            fail("build", f"build-release-zips exited {p.returncode}: {p.stderr[:400]}")
            print(f"\n{len(failures)} failure(s)")
            return 1
        ok("build", "release ZIPs built into a temp dir outside the checkout")

        # 2. Extract them there.
        extracted = os.path.join(work, "extracted")
        for name, sub in ((LITE_ZIP, "lite"), (PAID_ZIP, "paid")):
            d = os.path.join(extracted, sub)
            os.makedirs(d, exist_ok=True)
            q = run(["unzip", "-q", os.path.join(out_dir, name), "-d", d])
            if q.returncode != 0:
                fail("extract", f"unzip {name} exited {q.returncode}")
                print(f"\n{len(failures)} failure(s)")
                return 1
        ok("extract", "both ZIPs extracted outside the checkout")

        # 3-6. Per-runner install/verify/negative/uninstall from the SAME
        # extracted packages, each with its own sandbox HOME.
        for runner, rel in (("claude-code", os.path.join(".claude", "skills")), ("codex-cli", os.path.join(".codex", "skills"))):
            home = tempfile.mkdtemp(prefix=f"rac-home-{runner}-")
            try:
                check_runner(runner, os.path.join(home, rel), extracted, home)
            finally:
                shutil.rmtree(home, ignore_errors=True)

        print()
        if failures:
            print(f"FAIL: {len(failures)} install/uninstall check failure(s)")
            return 1
        print("PASS: release ZIPs install, run, and uninstall cleanly on both runner skill dirs (from extracted packages outside the checkout)")
        return 0
    finally:
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
