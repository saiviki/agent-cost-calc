# INVALID RUN #2 — Codex quota exhausted again, mid-sweep

Invalid as AFTER measurements. Evidence:

- 59 of 80 traces record `turn.failed` with "You've hit your usage limit …
  try again at Dec 15th, 2026 5:21 AM."
- Only 21 traces contain any command_execution at all; the first ~13 prompts
  ran real tools (exit 0) and then the allowance died mid-sweep.
- The health-check prompt at 19:45 IST succeeded (8 tool commands, correct
  $0.03), so the earlier "7:31 PM" reset briefly restored a small allowance
  that this sweep immediately consumed. The new limit does not reset until
  Dec 15, 2026, 05:21.

Rule applied (plan §5): missing quota leaves the gate UNMET; no partial or
degraded runs may be cited. Nothing in this directory may be used as an
AFTER score.

Disposition: the AFTER sweep is deferred until the Dec 15 05:21 reset, then
run in one go (80 prompts, ~19 min at concurrency 4) immediately after a
fresh single-prompt health check. The valid BEFORE sweep remains
../trig-coexistence-dev. The tuned candidate (round-1 SKILL.md changes,
hashes in the issue report) is unchanged and waiting.
