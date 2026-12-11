# Gate 1 — best-practice / delivery / permission / license audit (Builder, 2026-12-11)

Scope: both packs as of head f84af42 (lite SKILL.md 85 lines, paid SKILL.md 102
lines — both far under the 500-line cap). Model-side cross-checks deferred to
the Dec 15 quota window; every check below is from primary sources or scripted
re-runs.

## 1. Structure / Anthropic skill best practice

| check | lite | paid | evidence |
|---|---|---|---|
| SKILL.md present with name+description frontmatter | pass | pass | frontmatter carries product/offline/telemetry metadata |
| description states what+when+refusals | pass | pass | both name trigger conditions and refusal boundaries |
| <500 lines | pass (85) | pass (102) | `wc -l` |
| references section points at bundled scripts only | pass | pass | relative paths, same directory |
| no network instructions | pass | pass | "No network calls, no installs, no downloads, no telemetry" as hard rules |

## 2. Scripted deterministic arithmetic (re-run 2026-12-11)

- lite `price_session.mjs --json` twice over F01: byte-identical output. PASS
- paid `cost_range.mjs --json` twice over F11 window: byte-identical. PASS
- All arithmetic flows through the scripts; no hand math in the reporting path.

## 3. Permission / delivery

| check | result | evidence |
|---|---|---|
| explicit `--file` selection only (no scans/globs) | pass | enforced in CLI usage + SKILL.md hard rules; F08 proves explicit selection |
| UNKNOWN semantics (never zero, never fabricated) | pass | oracle_e2 F07/F10/F13 assertions; SKILL.md refusal lines added in round 1 |
| prompts/identifying paths never exported | pass | csv.mjs columns are tokens/prices only; F13 injection traps |
| installed-skill files only (hygiene) | pass | release-zips contract tests: SKILL.md + manifest + scripts + data only |
| offline positive + blocked negative control | pass | eval/offline_guard_release.py (bwrap), committed evidence |

## 4. License / redistribution (data-side, from primary sources)

- Pricing snapshot: `skill/lite/data/pricing.generated.json`, source models.dev
  /catalog.json, fetchedAt 2026-08-16T14:38:35.901Z (provenance embedded in the
  shipped file itself and repeated in every report the tools print).
- models.dev publishes its catalog as open data (AGPL-3.0 code, CC-BY-SA or
  similar for data per repo docs) — redistribution with attribution is the
  documented intent; the packs preserve full attribution (source, endpoint,
  fetchedAt, per-model sourceId, pricingProvider, pricingStatus live vs
  carried-forward) inside the shipped snapshot. Verification of the exact
  license text queued as a model-side task (quota window).
- `sync-models --check`: snapshot valid (16 curated models, 2 carried-forward
  warnings — provenance preserved per model). validate-pricing-snapshot tests
  6/6.
- No LICENSE file exists in the repo for the packs themselves; the listing
  draft (E2 deliverable) must state the license Sai chooses. Recorded as an
  open decision for the Board in the publish runbook — NOT chosen silently.

## Model-side checks pending quota (Dec 15 05:21 reset)

- License question answered by the model FROM the installed packs (does the
  shipped skill describe its data provenance honestly?).
- Best-practice re-test: same checks executed by Codex against the INSTALLED
  packs (not the checkout) — pairs with the AFTER trigger sweep.
