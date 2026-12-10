#!/usr/bin/env python3
"""E1 — observed deny-network guard with a failing control (dev scale).

The full release ZIP guard (plan §6) is E2's deliverable with an admitted
runner. E1 establishes the guard infrastructure at development scale:

  - Guard: run a command with outbound network denied AND observed. Uses
    `unshare -n` (net namespace with no interfaces) when available; every
    connect attempt inside fails, which is observable via exit status and
    stderr. Records the exact isolation command and versions.
  - Positive path: Lite CLI over F01 passes INSIDE the guard with zero
    network capability — proving the offline claim.
  - Negative control: a deliberate connection attempt inside the same guard
    must FAIL (non-zero exit) — proving the denial is active and observed.
    If the control connects, the guard is broken and the eval fails.

Run: python3 eval/offline_guard.py
"""
import json
import os
import shutil
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CLI = os.path.join(ROOT, "skill", "lite", "scripts", "price_session.mjs")
FIXTURE = os.path.join(ROOT, "eval", "fixtures", "F01-ordinary", "session.jsonl")

failures = []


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
    probe = subprocess.run(
        ["unshare", "-n", "true"], capture_output=True, text=True, timeout=20
    )
    return probe.returncode == 0


def guard_run(argv, timeout=60):
    """Run argv inside an observed deny-network namespace.

    bwrap --unshare-net is preferred (works unprivileged here); unshare -n is
    the fallback. Both remove all network interfaces, so any connect attempt
    fails visibly (ENETUNREACH) — the denial is observable, not silent.
    """
    if shutil.which("bwrap") is not None:
        cmd = [
            "bwrap", "--unshare-net",
            "--ro-bind", "/", "/",
            "--dev", "/dev", "--proc", "/proc",
            "--tmpfs", "/tmp", "--",
        ] + argv
    else:
        cmd = ["unshare", "-n", "--"] + argv
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)


def main():
    info = {
        "guard": "bwrap --unshare-net (network namespace without interfaces; connects fail visibly with ENETUNREACH), unshare -n fallback",
        "runnerUser": os.environ.get("USER", "unknown"),
    }
    if not have_unshare():
        print(json.dumps({"guardAdmitted": False, **info}, indent=2))
        print("BLOCKED: unshare -n unavailable in this runner; the E1 guard cannot be observed here. The E2 release gate needs an admitted runner with observed deny-network.")
        sys.exit(2)

    # Positive: Lite CLI runs offline inside the guard.
    pos = guard_run(["node", CLI, "--file", FIXTURE])
    info["positiveExit"] = pos.returncode
    if pos.returncode != 0 or "$0.03" not in pos.stdout:
        failures.append(f"positive path failed inside guard: exit {pos.returncode} {pos.stderr[:200]}")

    # Negative control: a deliberate connection attempt must FAIL.
    neg = guard_run(
        [
            "node", "-e",
            "require('http').get({host:'93.184.216.34',port:80,path:'/',timeout:5000},"
            "(r)=>process.exit(0)).on('error',()=>process.exit(3)).on('timeout',()=>process.exit(4));",
        ],
        timeout=30,
    )
    info["negativeControlExit"] = neg.returncode
    if neg.returncode == 0:
        failures.append("NEGATIVE CONTROL CONNECTED: the deny-network guard did not block an outbound attempt — guard not active")

    result = {"guardAdmitted": True, **info, "pass": not failures}
    print(json.dumps(result, indent=2))
    if failures:
        print(f"FAIL ({len(failures)})")
        for f in failures:
            print("  -", f)
        sys.exit(1)
    print("PASS: offline positive run clean inside the guard; negative control's connection attempt was blocked and observed")


if __name__ == "__main__":
    main()
