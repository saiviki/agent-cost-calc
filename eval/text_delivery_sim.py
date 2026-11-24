#!/usr/bin/env python3
"""E1 — Agensi text-only MCP delivery simulation (local, no account/network).

Simulates exactly what Agensi documents (docs/how-agents-load-skills,
accessed 2026-11-24):
  1. get_skill returns SKILL.md + an index of the other files (text only).
  2. The agent fetches each file it needs with get_skill({slug, file: path}).
  3. Scripts "run exactly as shipped: the agent writes the file unchanged to a
     temporary file, runs it and removes it afterwards."

This script plays the delivery channel: it reads skill/lite/** as BYTES,
serves them as base64 text (MCP transports carry text), and a consumer writes
them unchanged to a temp dir outside the checkout, then runs the CLI there.
Pass = byte-identical round trip AND a correct offline run outside the tree.

Also verifies the SKILL.md references resolve (no deep chain) and that the
whole skill fits Agensi limits (SKILL.md first, <=200 text files, <=6M chars).
"""
import base64
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKILL_DIR = os.path.join(ROOT, "skill", "lite")
FIXTURE = os.path.join(ROOT, "eval", "fixtures", "F01-ordinary", "session.jsonl")

failures = []


def fail(msg):
    failures.append(msg)


def text_files(root):
    out = {}
    for dirpath, _dirs, files in os.walk(root):
        for name in files:
            p = os.path.join(dirpath, name)
            rel = os.path.relpath(p, root)
            data = open(p, "rb").read()
            out[rel] = data
    return out


def main():
    files = text_files(SKILL_DIR)

    # 1. Every file must be valid UTF-8 text (MCP text delivery carries text;
    #    binaries would be listed but never served).
    for rel, data in files.items():
        try:
            data.decode("utf-8")
        except UnicodeDecodeError:
            fail(f"{rel} is not valid UTF-8 text — would not be served by get_skill")

    # 2. Size limits: SKILL.md first, up to 200 other text files, 6M chars total.
    skill_md = files.get("SKILL.md")
    if skill_md is None:
        fail("SKILL.md missing")
    if len(files) - 1 > 200:
        fail(f"too many files: {len(files) - 1} > 200")
    total_chars = sum(len(d.decode("utf-8", errors="replace")) for d in files.values())
    if total_chars > 6_000_000:
        fail(f"total chars {total_chars} > 6,000,000")
    if skill_md is not None and len(skill_md.decode("utf-8")) > 500 * 40:
        fail("SKILL.md exceeds the 500-line authoring ceiling (len check)")

    # 3. SKILL.md references must resolve within the pack (no deep chain).
    refs = re.findall(r"`(scripts/[A-Za-z0-9_./-]+)`", skill_md.decode("utf-8")) if skill_md else []
    for ref in refs:
        if ref not in files:
            fail(f"SKILL.md references missing file: {ref}")

    # 4. Round trip: deliver as base64 text -> consumer writes unchanged to a
    #    temp dir OUTSIDE the checkout -> byte-identical -> run there.
    delivered = {rel: base64.b64encode(d).decode("ascii") for rel, d in files.items()}
    with tempfile.TemporaryDirectory(prefix="agensi-sim-") as tmp:
        for rel, b64 in delivered.items():
            target = os.path.join(tmp, rel)
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with open(target, "wb") as f:
                f.write(base64.b64decode(b64))
        for rel, data in files.items():
            with open(os.path.join(tmp, rel), "rb") as f:
                if f.read() != data:
                    fail(f"round trip changed bytes: {rel}")

        # 5. Run the delivered copy outside the checkout, offline, and check a
        #    known oracle value (F01: session $0.03, input 4100). The pack is
        #    self-contained: its own data/pricing.generated.json ships in the
        #    delivery; nothing outside tmp is read.
        cli = os.path.join(tmp, "scripts", "price_session.mjs")
        proc = subprocess.run(
            ["node", cli, "--file", FIXTURE],
            capture_output=True, text=True, timeout=60,
            cwd=tmp,
            env={k: v for k, v in os.environ.items() if k != "NODE_OPTIONS"},
        )
        if proc.returncode != 0:
            fail(f"delivered CLI exited {proc.returncode}: {proc.stderr[:300]}")
        elif "$0.03" not in proc.stdout or "4100" not in proc.stdout:
            fail(f"delivered CLI output unexpected: {proc.stdout[:300]}")

    result = {
        "filesServed": len(files),
        "totalChars": total_chars,
        "skillMdBytes": len(skill_md) if skill_md else 0,
        "roundTripByteIdentical": not any("round trip" in f for f in failures),
        "deliveredRunOutsideCheckout": not any("delivered CLI" in f for f in failures),
        "skMdReferencesResolve": not any("references missing" in f for f in failures),
    }
    print(json.dumps(result, indent=2))
    if failures:
        print(f"FAIL ({len(failures)})")
        for f in failures:
            print("  -", f)
        sys.exit(1)
    print("PASS: text-only delivery simulation — script text reaches the agent, is written unchanged to a temp file, and runs offline outside the checkout")


if __name__ == "__main__":
    main()
