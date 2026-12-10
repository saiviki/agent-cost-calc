# Example 2 — cached mixed-model date range (UTC day window, timezone reported)

Synthetic inputs: the three F11 sessions (all synthetic; no real data).

Commands (offline):
    node skill/paid/scripts/cost_range.mjs \
      --file eval/fixtures/F11-date-range/s1.jsonl \
      --file eval/fixtures/F11-date-range/s2.jsonl \
      --file eval/fixtures/F11-date-range/s3.jsonl \
      --from 2026-12-01 --to 2026-12-02 --timezone Asia/Kolkata

Expected (frozen oracle, eval/expected/e2-expected.json):
- sessions selected: 2 (s1 + s2; s3's UTC day 2026-12-02 falls outside
  [2026-12-01, 2026-12-02) even though its IST local date is 2026-12-03)
- window token totals: input 3000, output 490, cache-read 800, cache-write 300
- range cost: $0.02 (per-session displayed costs summed)
- the timezone label Asia/Kolkata appears in the output WITHOUT moving any
  session across a day boundary
- per-session rows show mixed models (sonnet + haiku) with cache tiers
