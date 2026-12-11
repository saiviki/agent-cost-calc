# Real Agent Cost Paid — Agensi listing draft

Status: DRAFT. Not submitted anywhere. Sai owns listing edits, price, and
publication; $19-once remains a proposal pending Board sign-off.

---

**Name:** Real Agent Cost Paid

**Tagline:** Date ranges, what-ifs, and spreadsheet exports for your Claude
Code costs — still offline.

**One-line pitch:** Everything Lite does for a single session, plus date-range
aggregation across explicitly named sessions, mixed-model totals, fixed-
profile counterfactuals at another price row, and safe CSV export. All
computed locally; no network, ever.

**What it adds over Lite**

- **Date ranges** — cost per UTC day across a window of explicitly selected
  session logs. Timezone-aware labeling without moving sessions across day
  boundaries; inclusive-exclusive windows, documented in every report.
- **Mixed-model totals** — per-model and total cost across many files, with
  per-file provenance preserved.
- **Counterfactuals** — "what would these exact tokens cost at model X's
  rates?" Same token profile re-priced at another snapshot row. Explicitly
  NOT a forecast or a savings claim; the report says so every time.
- **Safe CSV export** — RFC 4180, formula-injection-safe, UNKNOWN cells kept
  as UNKNOWN (never 0), prompt text and identifying paths never exported.
- **Invoice comparison helper** — two named logs in, the difference out.
- **`--json` everywhere** for scripting.

**Same-session guarantee:** pricing one session with Paid returns the same
observed-model numbers as Lite — same engine, same snapshot. (Byte-level
parity on core costing keys is asserted in the eval suite.)

**What it refuses**

- Directory scans and globs — every file is named explicitly.
- Forecasts and savings predictions.
- Non-Claude-Code log formats.
- Fabricating prices for unknown models — UNKNOWN stays UNKNOWN, even when
  pressed.

**Requirements / install:** identical to Lite (Node 18+; personal skill dir).
The Paid pack ships its own copy of the shared engine next to the skill;
keep them side by side as the install instructions say, and it either runs
or fails loudly — never silently wrong.

**Price proposal:** $19 one-time (Board decision pending). Paid use per
purchasing developer is the customer metric; the pass/kill clock starts at
actual paid listing.

**Verification:** same release gate as Lite — SHA256SUMS, per-file manifest,
observed deny-network test with blocked negative control, install/uninstall
checks from extracted packages on both Claude Code and Codex skill
directories.
