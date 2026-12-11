# Example 1 — single session (paired: Lite and Paid must agree)

Synthetic input: `eval/fixtures/F01-ordinary/session.jsonl` is the SAME file
both commands below read; no real session data anywhere.

Commands (offline):
    node skill/lite/scripts/price_session.mjs --file eval/fixtures/F01-ordinary/session.jsonl
    node skill/paid/scripts/cost_range.mjs   --file eval/fixtures/F01-ordinary/session.jsonl

Paired expectation (the Paid-value proof): token totals, per-model costs,
cache hit rate, session cost ($0.03), snapshot date, and limitations are
EQUAL across the two outputs. The Paid run adds only the `mode`/`files`
provenance keys.
