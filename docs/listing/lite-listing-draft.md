# Real Agent Cost Lite — Agensi listing draft

Status: DRAFT. Not submitted anywhere. Sai owns listing edits and
publication; $19-once remains a proposal pending Board sign-off.

---

**Name:** Real Agent Cost Lite

**Tagline:** What did that Claude Code session actually cost? Offline,
local, honest.

**One-line pitch:** Prices one Claude Code session log from its own usage
records — tokens, cache-hit rate, USD — computed entirely on your machine
with a dated price snapshot baked in. No account access, no telemetry, no
network.

**What it does**

- Reads one explicitly named Claude Code session JSONL file.
- Reports input/output/cache-read/cache-write token totals, the measured
  cache-hit rate with its denominator, per-model and total USD cost.
- Handles mixed-model sessions (per-model breakdown) and cache-heavy logs.
- Streams partial records are deduplicated (last record wins).
- States every limitation verbatim: unknown models, missing cache rates,
  malformed lines. Unknown cost is reported as UNKNOWN — never silently
  zero.

**What it refuses (and tells you why)**

- Date ranges, multi-file aggregates, what-if re-pricing, CSV export —
  those are the Paid edition.
- Forward-looking forecasts ("how much will next month cost") — it
  measures, it does not predict.
- Scanning directories or expanding globs — you always name the file.
- Non-Claude-Code logs (ChatGPT, Codex CLI, Cursor exports).

**Requirements:** Claude Code (for the logs) and Node.js 18+. Installs as a
personal skill into `~/.claude/skills/` or `~/.codex/skills/`. Uninstall is
deleting the folder.

**Honest limits**

- Prices come from a dated models.dev snapshot shipped inside the pack
  (2026-08-16); they can be stale. Every report prints the snapshot date.
- Cache-cost reporting needs the snapshot to carry cache rates for the
  model; where missing, the cache cost is UNKNOWN, not zero.

**Price proposal:** $19 one-time (Board decision pending). Free Lite installs
are the acquisition funnel for the Paid edition.

**Verification:** every released ZIP ships with a SHA256SUMS and a per-file
manifest; the offline claim is enforced with an observed deny-network test
including a blocked negative control (see the repository's
`eval/offline_guard_release.py`).
