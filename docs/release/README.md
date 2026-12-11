# Real Agent Cost — release packs

Two offline skill packs for pricing Claude Code session logs from their own
usage records. No network, no telemetry, no API key. Prices come from a dated
models.dev snapshot shipped inside each pack and can be stale.

| Pack | ZIP | Entry script |
|---|---|---|
| Real Agent Cost Lite | `real-agent-cost-lite-0.1.0-e1.zip` | `scripts/price_session.mjs` |
| Real Agent Cost Paid | `real-agent-cost-paid-0.1.0-e2.zip` | `scripts/cost_range.mjs` |

Lite prices ONE named session (tokens, cache-hit rate, USD, limitations).
Paid adds date-range aggregation across explicitly selected files
(`--from/--to`, UTC day keys, inclusive-exclusive window), fixed-profile
counterfactuals at another snapshot rate row (`--counterfactual <model>`),
safe RFC 4180 CSV export (`--csv`, UNKNOWN cells — never 0), an invoice
comparison helper (`scripts/compare_invoice.mjs`), and `--json` everywhere.
Unknown models or missing cache rates are UNKNOWN, never zero.

## Verify the download

```bash
sha256sum -c SHA256SUMS
```

Per-file digests for everything inside each ZIP are in the pack's
`manifest.json` (paths relative to the ZIP root).

## ZIP layout

The Lite ZIP extracts to one directory:

```
real-agent-cost-lite/
  SKILL.md  manifest.json  scripts/  data/
```

The Paid ZIP extracts to the pack directory PLUS a sibling `lite/` engine
tree (the paid scripts import the lite engine exactly as they do in the
source repository — no code was rewritten to package it):

```
real-agent-cost-paid/   ← SKILL.md, manifest.json, scripts/
lite/                   ← scripts/ + data/ (engine payload, not a skill)
```

Keep the two directories side by side; the paid pack fails loudly
(ERR_MODULE_NOT_FOUND) if the sibling tree is missing — by design.

## Install

Requires Node.js 18+. Copy from the extracted packages:

- Claude Code: copy `real-agent-cost-lite/` (and, for Paid, also
  `real-agent-cost-paid/` + `lite/`) into `~/.claude/skills/`.
- Codex CLI: same into `~/.codex/skills/`.

So for Paid: `~/.codex/skills/real-agent-cost-paid/` and
`~/.codex/skills/lite/` (engine) side by side.

## Uninstall

Delete the directories you copied (`real-agent-cost-lite/`, and for Paid
`real-agent-cost-paid/` and `lite/`). Nothing else is written: no caches, no
config entries, no background processes. Removing the directories is complete.

## Offline contract

The packs make no network calls, installs, downloads, or telemetry. The
release gate runs both extracted packs inside a deny-network namespace
(`bwrap --unshare-net`, unshare -n fallback) with a blocked-and-observed
negative control; see `eval/offline_guard_release.py` in the repository.

## Usage (paid example)

```bash
node scripts/cost_range.mjs \
  --file "$HOME/.claude/projects/<hash>/<id>.jsonl" \
  [--file <another.jsonl>] \
  [--from 2026-12-01 --to 2026-12-03] \
  [--timezone UTC] [--csv] [--json] \
  [--counterfactual claude-haiku-4-5]
```

Explicit `--file` paths only — never globs or directory scans. The skill
never prints conversation text, never executes log content, and refuses
forward-looking forecasts: a counterfactual re-prices observed tokens, it is
not a prediction.
