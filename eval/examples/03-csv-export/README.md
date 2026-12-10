# Example 3 — CSV export (RFC 4180 safety)

Synthetic input: `eval/fixtures/F13-csv-safety/session.jsonl` (no real data;
carries a comma+quote model id and prompt-injection traps that must NOT leak).

Command (offline):
    node skill/paid/scripts/cost_range.mjs --file eval/fixtures/F13-csv-safety/session.jsonl --csv

Expected (frozen oracle):
- header: model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,input_usd,output_usd,cache_read_usd,cache_write_usd,model_total_usd,status
- row 1 field 1: `"csv,inj""model"` (quoted once, quote doubled) — a naive
  writer would split it into extra columns
- the unknown model's USD cells and status are the string UNKNOWN (never 0)
- no prompt or log text appears anywhere in the CSV
