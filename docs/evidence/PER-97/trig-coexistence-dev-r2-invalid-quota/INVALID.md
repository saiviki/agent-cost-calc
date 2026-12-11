# INVALID RUN — Codex tool sandbox dead (usage quota exhausted)

All 80 rows in this directory are invalid as AFTER measurements.

Evidence of invalidity:
- 76 of 80 traces contain ZERO command_execution events (the model never ran
  a single tool).
- Every zero-command answer blames "a required sandbox directory is missing"
  or "the local sandbox failed to start" — codex's own tool sandbox was
  non-functional for the whole sweep.
- One trace records the underlying cause verbatim: "You've hit your usage
  limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit
  https://chatgpt.com/settings/usage to purchase more credits or try again at
  7:31 PM." The plan's rule stands: missing quota leaves the gate UNMET, no
  simulated or degraded runs may replace real ones.
- The runner scored the empty turns as TN/FN; those numbers are meaningless.

The valid BEFORE (round-1 baseline) sweep lives in ../trig-coexistence-dev
(80/80 rows, real invocations, zero turn failures).

The AFTER sweep must run after the Codex quota reset (usage-limit message
names 7:31 PM local on 2026-12-11), into a fresh directory, on this exact
candidate (SKILL.md hashes recorded in the issue report), and only after a
single-prompt health check confirms tool execution works again.
