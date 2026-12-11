#!/usr/bin/env python3
"""E2 — release ZIPs: deny-network guard over EXTRACTED packages (plan §6).

Builds the two release ZIPs, extracts them OUTSIDE the checkout, and runs the
packs' entry CLIs inside an observed deny-network namespace:

  - Guard: `bwrap --unshare-net` (network namespace with no interfaces; every
    connect attempt fails visibly with ENETUNREACH), `unshare -n` fallback.
    The exact command and versions are recorded in the output.
  - Positive: both packs run their entry CLIs over the shared synthetic
    fixtures INSIDE the guard with zero network capability and exit 0.
  - Negative control: a deliberate connection attempt inside the SAME guard
    must fail non-zero — proving the denial is active and observed. The
    control lives in this eval, never inside the customer ZIPs.

Run: python3 eval/offline_guard_release.py
Exit 0 = every check passed; the JSON summary and full log go to stdout.
"""
import json
import os
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
BUILD = os.path.join(ROOT, "scripts", "build-release-zips.mjs")
F01 = os.path.join(ROOT, "eval", "fixtures", "F01-ordinary", "session.jsonl")
F11 = [os.path.join(ROOT, "eval", "fixtures", "F11-date-range", n) for n in ("s1.jsonl", "s2.jsonl", "s3.jsonl")]

LITE_ZIP = "real-agent-cost-lite-0.1.0-e1.zip"
PAID_ZIP = "real-agent-cost-paid-0.1.0-e2.zip"


def make_guard_visible_dir(prefix):
    """Create a world-readable/executable dir under the REAL /tmp.

    The bwrap guard binds the real / but replaces /tmp with a fresh tmpfs, so
    paths under a private run tmpdir are invisible inside the guard; extracted
    packs must live under the real /tmp to be reachable. Non-root bwrap
    children also cannot traverse mode-700 dirs, hence the fixed 755 mode.
    """
    d = os.path.join("/tmp", f"{prefix}{os.getpid()}-{os.urandom(4).hex()}")
    os.makedirs(d, mode=0o755, exist_ok=True)
    os.chmod(d, 0o755)
    return d


def rm_guard_visible_dir(d):
    if d and os.path.isdir(d):
        subprocess.run(["chmod", "-R", "u+rwx", d], capture_output=True)
        shutil.rmtree(d, ignore_errors=True)

failures = []


def fail(case, msg):
    failures.append(f"{case}: {msg}")
    print(f"FAIL {case}: {msg}")


def ok(case, msg):
    print(f"ok   {case}: {msg}")


def have_unshare():
    if shutil.which("bwrap") is not None:
        probe = subprocess.run(
            ["bwrap", "--unshare-net", "--ro-bind", "/", "/", "--dev", "/dev", "true"],
            capture_output=True, text=True, timeout=20,
        )
        if probe.returncode == 0:
            return True
    if shutil.which("unshare") is None:
        return False
    probe = subprocess.run(["unshare", "-n", "true"], capture_output=True, text=True, timeout=20)
    return probe.returncode == 0


def guard_cmd(argv, extra_binds=()):
    if shutil.which("bwrap") is not None:
        cmd = ["bwrap", "--unshare-net", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp"]
        # The fresh /tmp tmpfs hides real-/tmp paths; re-bind the work dir at
        # the same path so the extracted packs are visible (read-only).
        for b in extra_binds:
            cmd += ["--ro-bind", b, b]
        return cmd + ["--"] + argv
    return ["unshare", "-n", "--"] + argv


def guard_run(argv, timeout=120, extra_binds=()):
    return subprocess.run(guard_cmd(argv, extra_binds), capture_output=True, text=True, timeout=timeout)


def main():
    info = {
        "guard": "bwrap --unshare-net (network namespace without interfaces; connects fail visibly with ENETUNREACH), unshare -n fallback",
        "runnerUser": os.environ.get("USER", "unknown"),
    }
    if not have_unshare():
        print(json.dumps({"guardAdmitted": False, **info}, indent=2))
        print("BLOCKED: no observed deny-network namespace available on this runner; the release guard cannot run here.")
        return 2
    print(json.dumps({"guardAdmitted": True, **info}, indent=2))

    work = make_guard_visible_dir("rac-guard-")
    try:
        # Build + extract outside the checkout.
        out_dir = os.path.join(work, "zips")
        p = subprocess.run(["node", BUILD, "--out", out_dir], capture_output=True, text=True, timeout=120)
        if p.returncode != 0:
            fail("build", f"build-release-zips exited {p.returncode}: {p.stderr[:300]}")
            return 1
        extracted = os.path.join(work, "extracted")
        for name, sub in ((LITE_ZIP, "lite"), (PAID_ZIP, "paid")):
            d = os.path.join(extracted, sub)
            os.makedirs(d, exist_ok=True)
            q = subprocess.run(["unzip", "-q", os.path.join(out_dir, name), "-d", d], capture_output=True, text=True, timeout=60)
            if q.returncode != 0:
                fail("extract", f"unzip {name} exited {q.returncode}")
                return 1
        ok("extract", "release ZIPs extracted outside the checkout")

        lite_cli = os.path.join(extracted, "lite", "real-agent-cost-lite", "scripts", "price_session.mjs")
        paid_cli = os.path.join(extracted, "paid", "real-agent-cost-paid", "scripts", "cost_range.mjs")

        # Positive: Lite CLI over F01 inside the guard.
        p = guard_run(["node", lite_cli, "--file", F01, "--json"], extra_binds=(work,))
        print(f"== lite price_session (extracted, inside guard) exit={p.returncode}")
        if p.returncode != 0:
            fail("lite-guard", f"exit {p.returncode}: {p.stderr[:200]}")
        else:
            out = json.loads(p.stdout)
            if out.get("sessionCostUsd") != 0.03:
                fail("lite-guard", f"unexpected session cost {out.get('sessionCostUsd')}")
            else:
                ok("lite-guard", "extracted Lite prices F01 at $0.03 with zero network")

        # Positive: Paid CLI over F11 inside the guard (range mode).
        p = guard_run(["node", paid_cli, "--file", F11[0], "--file", F11[1], "--file", F11[2],
                       "--from", "2026-12-01", "--to", "2026-12-02", "--json"], extra_binds=(work,))
        print(f"== paid cost_range F11 window (extracted, inside guard) exit={p.returncode}")
        if p.returncode != 0:
            fail("paid-guard", f"exit {p.returncode}: {p.stderr[:200]}")
        else:
            out = json.loads(p.stdout)
            sessions = out.get("sessions")
            if out.get("totalCostUsd") != 0.02 or not isinstance(sessions, list) or len(sessions) != 2:
                fail("paid-guard", f"unexpected range summary: totalCostUsd={out.get('totalCostUsd')} sessions={len(sessions) if isinstance(sessions, list) else type(sessions).__name__}")
            else:
                ok("paid-guard", "extracted Paid range over F11 = 2 sessions, $0.02, zero network")

        # Positive: compare_invoice (paid helper) inside the guard.
        p = guard_run(["node", os.path.join(extracted, "paid", "real-agent-cost-paid", "scripts", "compare_invoice.mjs"),
                       "--file", F01, "--file", F11[0]], extra_binds=(work,))
        print(f"== paid compare_invoice (extracted, inside guard) exit={p.returncode}")
        if p.returncode != 0:
            fail("compare-guard", f"exit {p.returncode}: {p.stderr[:200]}")
        else:
            ok("compare-guard", "extracted compare_invoice runs with zero network")

        # Negative control: deliberate connection attempt inside the SAME guard
        # must fail non-zero (the denial is active and observable). Python is
        # preinstalled on this runner and is part of this eval, not the ZIPs.
        control = "import socket\ntry:\n    socket.create_connection(('models.dev', 443), timeout=5)\n    print('CONNECTED')\nexcept OSError as e:\n    print('BLOCKED', type(e).__name__)\n    raise SystemExit(3)\n"
        p = guard_run(["python3", "-c", control], timeout=60)
        print(f"== negative control (inside same guard) exit={p.returncode} stdout={p.stdout.strip()!r}")
        if p.returncode == 0 or "CONNECTED" in p.stdout:
            fail("negative-control", "connection attempt SUCCEEDED inside the guard — guard is broken")
        elif p.returncode != 3:
            fail("negative-control", f"control failed with unexpected exit {p.returncode} (want 3): {p.stderr[:200]}")
        else:
            ok("negative-control", "connection attempt inside the guard was blocked and observed (exit 3, OSError)")

        print()
        if failures:
            print(f"FAIL: {len(failures)} release-guard failure(s)")
            return 1
        print("PASS: both extracted release packs run their CLIs inside the observed deny-network guard with zero network; negative control blocked and observed")
        return 0
    finally:
        rm_guard_visible_dir(work)


if __name__ == "__main__":
    sys.exit(main())
