F11-date-range — three synthetic sessions across two UTC days.

All content synthetic; log text is inert filler. No real session data.

Sessions (UTC timestamps carried on each assistant line):
- s1.jsonl: 2026-12-01T10:15:00Z and 10:16Z (sonnet) + 10:17Z (haiku).
  Also carries a type:"result" aggregate (99999/88888/77777/66666) that must
  be skipped, never summed, in range mode.
- s2.jsonl: 2026-12-01T11:00Z and 11:01Z (sonnet).
- s3.jsonl: 2026-12-02T20:30:00Z (haiku).

Timezone check: 2026-12-02T20:30Z is 2026-12-03T02:00 in UTC+05:30 — under an
Asia/Kolkata view this session falls on 2026-12-03, while the UTC day key
stays 2026-12-02. The UTC day grouping must not change with --timezone; the
timezone choice is reported, never silently applied to the bucketing.

Per-session token totals (input, output, cacheRead, cacheWrite):
- s1: 1900 / 350 / 500 / 200
- s2: 1100 / 140 / 300 / 100
- s3: 150 / 25 / 0 / 0
