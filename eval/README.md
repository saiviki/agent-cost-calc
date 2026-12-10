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

## Oracle

`oracle.py` recomputes every number above from the hand-declared table inside
it (it imports no production code and does not parse the fixture JSONL). Its
output is frozen at `expected/oracle-expected.json`; `expected/SHA256SUMS`
freezes fixture, oracle, and expected-output hashes before any optimization.
