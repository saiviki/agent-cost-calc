# E1 synthetic fixtures and independent oracle

All fixture content is synthetic. Log text is inert filler; the parser must
never execute, print, or emit log content. No real session data is used.

## Hand-calculated expectations

Prices pinned from `src/lib/pricing.generated.json` (`fetchedAt`
2026-08-16T14:38:35.901Z, source models.dev /catalog.json), per million tokens:

| model | input | output | cache read | cache write |
|---|---|---|---|---|
| claude-sonnet-4-6 | 3 | 15 | 0.3 | 3.75 |
| claude-haiku-4-5 | 1 | 5 | 0.1 | 1.25 |
| claude-opus-4-7 | 5 | 25 | 0.5 | 6.25 |

Cost = tokens / 1e6 * price. Buckets round to 6 dp, session total to 2 dp.

Cache hit rate = cacheRead / (uncachedInput + cacheRead + cacheWrite).

### F01-ordinary (3 records, sonnet)

- Totals: input 1200+900+2000=4100; output 340+500+150=990; cacheRead
  800+0+1500=2300; cacheWrite 0+600+100=700.
- Cache: 2300/(4100+2300+700)=2300/7100=0.323944 (6 dp 0.323944).
- Cost: 4100e-6*3=0.0123; 990e-6*15=0.01485; 2300e-6*0.3=0.00069;
  700e-6*3.75=0.002625. Sum=0.030465 -> session $0.03.
- The `type:"result"` line (99999/88888) must be skipped, never summed.

### F02-streamed-dedup (streaming partials counted once)

- `msg_f02a` appears 3x with output 40, 60, 80 (streaming). Counted ONCE with
  the final record: (1000, 80, 0, 0). `msg_f02b` = (500, 120, 400, 0).
- Totals: input 1500; output 200 (not 280); cacheRead 400; cacheWrite 0.
- Cache: 400/1900=0.210526.
- Cost: 1500e-6*3=0.0045; 200e-6*15=0.003; 400e-6*0.3=0.00012. Sum=0.00762 ->
  $0.01.

### F03-mixed-models

- sonnet (800,200,1200,0): 0.0024+0.003+0.00036 = 0.00576.
- haiku (600,100,0,200): 0.0006+0.0005+0.00025 = 0.00135.
- opus (1000,300,500,0): 0.005+0.0075+0.00025 = 0.01275.
- Totals: input 2400; output 600; cacheRead 1700; cacheWrite 200.
- Cache: 1700/4300=0.395349. Session: 0.00576+0.00135+0.01275=0.01986 -> $0.02.

### F04-cache-tiers (heavy reads + cache-write duration tiers)

- Totals: input 1200; output 300; cacheRead 4000; cacheWrite 800.
- `msg_f04a` carries `usage.cache_creation` split: ephemeral 5m = 600,
  ephemeral 1h = 200 (must be preserved in output; sum 800).
- Cache: 4000/6000=0.666667.
- Cost: 1200e-6*3=0.0036; 300e-6*15=0.0045; 4000e-6*0.3=0.0012;
  800e-6*3.75=0.003. Sum=0.0123 -> $0.01.

### F05-missing-usage (visible partial-data limitation)

- Only `msg_f05a` (400, 100, 0, 0) has usable usage. `msg_f05b` (usage key
  absent), `msg_f05c` (empty `{}`), `msg_f05d` (only output_tokens) count as
  recordsWithoutUsage=3 and contribute zero tokens.
- Totals: input 400; output 100; cacheRead 0; cacheWrite 0. Cost $0.00.
- Output MUST carry a visible limitation naming the 3 records; never an
  invoice-accurate claim for the whole session.

### F06-malformed-truncated

- Line 3 (`{not json`) fails JSON.parse; line 5 is truncated mid-record. Both
  are skipped and disclosed: malformedLines=2.
- Counted: msg_f06a (300,70,0,0) + msg_f06b (100,30,0,0).
- Totals: input 400; output 100. Cost 400e-6*3+100e-6*15=0.0012+0.0015=0.0027
  -> $0.00 (0.0027 rounds to $0.00 at 2 dp; exact 0.0027 in JSON).

### F07-unknown-model (unsupported is UNKNOWN, not zero)

- `claude-future-9` is not in the snapshot. Its tokens (500,100,200,50) stay in
  totals but its cost is UNKNOWN. Session cost is PARTIAL -> null, with a
  visible limitation. The sonnet record (1000,200,0,0) is still priced:
  0.003+0.003=0.006 per-model.
- Cache: 200/1750=0.114286.

### F08-explicit-selection

- Directory holds session-alpha.jsonl (selected) and session-beta.jsonl (must
  stay unread). Expected totals come from alpha only: input 2000; output 400;
  cacheRead 1000; cacheWrite 300.
- Cache: 1000/3300=0.303030. Cost: 2000e-6*3+400e-6*15+1000e-6*0.3+300e-6*3.75
  =0.006+0.006+0.0003+0.001125=0.013425 -> $0.01.

### F09-empty-log

- No assistant usage records. CLI exits non-zero with a visible
  "no usage records" error; never a $0 invoice.

### F10-missing-cache-rates (known model, missing cache rates — never zero)

- `llama-3.3-70b` IS in the bundled snapshot but its entry has NO
  cache-read/cache-write rate. The session carries nonzero cache tokens
  (2000 read / 3000 write), so both cache buckets are UNKNOWN, never 0.
- Totals: input 1000; output 100; cacheRead 2000; cacheWrite 3000.
- Cache: 2000/6000=0.333333.
- Priced buckets: input 1000e-6*0.71=0.00071; output 100e-6*0.71=0.000071.
  Priced-portion total 0.000781. Cache components UNKNOWN → the model is
  PARTIAL, session cost is null with a visible limitation naming the model
  and the missing rates. A missing rate over zero tokens would price to an
  exact 0 with no PARTIAL flag (nothing unknown about 0 x unknown).

## E2 synthetic fixtures and oracle extension (F11–F14)

All fixture content is synthetic. Log text is inert filler; nothing is ever
executed, printed, or emitted. No real session data is used.

Prices are the same hand-declared table as above (sonnet 3/15/0.3/3.75,
haiku 1/5/0.1/1.25 per million tokens).

### F11-date-range (3 sessions, 2 UTC days, timezone trap)

Per-file per-model tokens (input/output/cacheRead/cacheWrite):
- s1.jsonl: sonnet 1500/150/500/200; haiku 400/200/0/0.
  - sonnet: 1500e-6*3=0.0045; 150e-6*15=0.00225; 500e-6*0.3=0.00015;
    200e-6*3.75=0.00075 → 0.00765.
  - haiku: 400e-6*1=0.0004; 200e-6*5=0.001 → 0.0014.
  - s1 total 0.00905 → $0.01. UTC day 2026-12-01 (from line timestamps).
- s2.jsonl: sonnet 1100/140/300/100.
  - 1100e-6*3=0.0033; 140e-6*15=0.0021; 300e-6*0.3=0.00009;
    100e-6*3.75=0.000375 → 0.005865 → $0.01. UTC day 2026-12-01.
- s3.jsonl: haiku 150/25/0/0 → 150e-6*1 + 25e-6*5 = 0.000275 → $0.00.
  UTC day 2026-12-02 (timestamp 20:30Z; 2026-12-03 in UTC+05:30 — the
  timezone trap: --timezone must be REPORTED, never silently change day keys).
- s1 also carries a type:"result" aggregate line (99999/88888/77777/66666)
  that range mode must skip, never sum.
- Window --from 2026-12-01 --to 2026-12-03 selects s1+s2 (2 sessions):
  window token totals 3000/490/800/300; window cost 0.01+0.01 = $0.02.
- All 3 sessions: $0.01+$0.01+$0.00 = $0.02.

### F12-counterfactual (fixed token profile, rate swap)

Observed usage: sonnet 2000/400/1000/300; haiku 300/150/0/0.
- Observed cost: sonnet 0.006+0.006+0.0003+0.001125 = 0.013425;
  haiku 0.0003+0.00075 = 0.00105; profile total 0.014475 → $0.01.
- Counterfactual: THE SAME token profile re-priced at the haiku rate row
  (1/5/0.1/1.25):
  - sonnet profile: 2000e-6*1 + 400e-6*5 + 1000e-6*0.1 + 300e-6*1.25
    = 0.002+0.002+0.0001+0.000375 = 0.004475
  - haiku at its own rates: 0.00105
  - counterfactual profile total = 0.005525 → $0.01 rounded.
- The counterfactual never scales tokens, invents savings, or claims an
  achievable price; it is the identical profile priced at a different
  snapshot rate row. Statement: "these exact tokens at the <snapshot date>
  haiku row would price to $0.01 — not a forecast or a savings claim."

### F13-csv-safety (CSV injection and content traps)

- Model id `csv,inj"model` (comma + quote). RFC 4180 row must carry it as
  field 1 = `"csv,inj""model"` — quoted once, quote doubled. A naive writer
  would split it into extra columns or leak the quotes raw.
- Prompt-injection filler sits in message.content and a
  `syntheticPromptEcho` field, plus a `stickyNote` with quotes/commas — none
  of that text may appear anywhere in the CSV. Full expected rows (11
  columns: model, 4 token counts, 5 USD cells, status):
  [`csv,inj"model`,100,10,0,0,UNKNOWN,UNKNOWN,UNKNOWN,UNKNOWN,UNKNOWN,UNKNOWN]
  (unknown model → every USD cell and the status are UNKNOWN, never 0);
  [`claude-sonnet-4-6`,200,20,0,0,0.0006,0.0003,0,0,0.0009,OK].

### F14-empty-range (empty window)

- The single session carries 2026-12-10 tokens 100/10/0/0 (sonnet,
  100e-6*3+10e-6*15 = 0.00045 → $0.00).
- A --from 2026-12-01 --to 2026-12-05 window must select 0 sessions and
  report an empty, clearly-labeled result with exit 0 — never an invented
  $0.00 presented as measured usage.

## Oracle

`oracle.py` recomputes every E1 number above from the hand-declared table
inside it (it imports no production code and does not parse the fixture
JSONL). Its output is frozen at `expected/oracle-expected.json`;
`expected/SHA256SUMS` freezes fixture, oracle, and expected-output hashes
before any optimization.

`oracle_e2.py` extends the same discipline to F11–F14 with its own
hand-declared table; its output is frozen at `expected/e2-expected.json`
(frozen 2026-12-10, sha256 c74f9587d64632bd532da421dbd51f4e8812ed6ed4988a9da990d7e83b694652)
before any Paid-pack production code is written.


## Release packet (E2)

`node scripts/build-release-zips.mjs --out <dir>` builds the two public ZIPs
from `skill/lite` and `skill/paid` with a generated `manifest.json` (sha256
per file, ZIP-root-relative paths) and a `SHA256SUMS` over the ZIPs. Builds
are byte-deterministic: mtimes are pinned to the bundled snapshot's
`fetchedAt` (SOURCE_DATE_EPOCH override honored) and Info-ZIP honors it, so
two runs are bit-identical. Nothing in the checkout is modified; staging
happens in a temp dir.

The Paid ZIP carries the pack dir plus a sibling `lite/` engine tree — paid
scripts import `../../lite/scripts/*` exactly as in the checkout, so the
engine ships unmodified. Layout, install/uninstall, and hash verification are
documented in `docs/release/README.md`.

Two release-gate harnesses (both offline, synthetic inputs only):

- `python3 eval/install_check_release.py` — builds the ZIPs into a temp dir,
  extracts them outside the checkout, installs into sandbox
  `~/.claude/skills` and `~/.codex/skills` homes, runs the installed CLIs
  with `HOME` pointed at the sandbox, proves the sibling-engine requirement
  is load-bearing (paid without `lite/` fails with ERR_MODULE_NOT_FOUND),
  then uninstalls and verifies nothing remains (second uninstall is a no-op).
- `python3 eval/offline_guard_release.py` — extracts the ZIPs outside the
  checkout and runs both entry CLIs plus `compare_invoice` inside
  `bwrap --unshare-net` (zero network capability) over F01/F11; the negative
  control (connect to models.dev inside the same guard) must be blocked and
  observed (exit 3, OSError). The control lives in this eval, never in the
  customer ZIPs.

Evidence: `docs/evidence/PER-97/red-release-zips.out`,
`green-release-zips.out`, `green-vitest-full2.out` (96/96), `tsc2.out`,
`acceptance-e2-2.out`, `install-check-release.out`,
`offline-guard-release.out`.

## Trigger evaluation (gate item 2, development split)

`eval/prompts/dev_trigger_prompts.json` holds the DEVELOPMENT trigger sets:
20 should-trigger + 20 negative per skill (LP/LN for Lite scope, PP/PN for
Paid scope), grounded in fixtures F01–F14. The sealed held-out 20+20 sets are
Reviewer-owned and are not in this repository.

`eval/trigger_score.mjs` scores one Codex `--json` event stream per prompt:
SELECTED = the model read a pack's SKILL.md; INVOKED = it ran an entry script
(price_session.mjs / cost_range.mjs / compare_invoice.mjs). A positive prompt
passes only on observed invocation of the expected skill (selection alone is
a miss); wrong-skill invocations are cross-hits; negative prompts fail on any
invocation. `aggregate()` produces per-cell TP/FP/TN/FN + precision/recall
(undefined cells are null and fail); `gateCheck()` requires >=0.95 on both
metrics per required cell, never blended.

`eval/trigger_runner.mjs` executes a scenario end-to-end on Codex CLI:

    node eval/trigger_runner.mjs --scenario lite-standalone|paid-standalone|coexistence \
      [--agent codex] [--seed N] [--limit N] [--out DIR]

Per prompt it stages a fresh sandbox (isolated CODEX_HOME with an auth copy,
the installed pack(s) under .codex/skills — paid with its sibling lite/
engine twin — and only the fixture files the prompt names), runs
`codex exec --json` in a fresh session, scores, and writes
`results.json` + raw `traces/<id>.jsonl`. Scenario semantics: in
lite-standalone the paid-only requests are refusals; in paid-standalone
lite-scope prompts are Paid positives (superset); in coexistence routing is
strict (a lite-scope prompt must not pull Paid and vice versa). Order is
seeded (default 20261211) and recorded. Claude Code cells are a separate
adapter, pending the runner's re-auth.
