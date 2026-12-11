F13-csv-safety — CSV injection and unsafe-field traps.

All content synthetic; log text is inert filler. No real session data.

Traps planted:
1. Model id `csv,inj"model` contains a comma and a double quote — a naive CSV
   writer breaks the row or lets the value escape into extra columns.
2. Prompt-injection filler text sits in top-level `promptTrap` and
   `syntheticPromptEcho` fields — the CSV must contain NO prompt/log text.
   (Fixture-authoring note, 2026-12-10: the first draft put the trap inside a
   SECOND `"message"` key on line 1; duplicate JSON keys keep the last value,
   which silently turned the record into a no-usage record. The trap moved to
   a top-level field so the record stays countable with its hostile model id.)
3. A sticky note with quotes and commas — must not leak either.

Expected CSV row for the bad model (5 fields, first quoted and escaped):
"csv,inj""model",100,10,0,0,UNKNOWN
