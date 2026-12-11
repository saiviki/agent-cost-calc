# Board publish runbook — Real Agent Cost (Lite + Paid)

Status: DRAFT for Board review. Target: every step below is copy-paste or a
single command; total wall time well under 15 minutes once the gate passes.
Nothing here may run before the eight-part gate passes and Sai explicitly
approves publication (Board-only action).

## Preconditions (all must be TRUE, verified in the issue report)

1. Eight-row gate checklist: all PASS on the exact candidate (report doc has
   the table; UNKNOWN anywhere = not publishable).
2. Draft PR #9 approved by the Reviewer stage and merged by Sai (merge is
   Board-only; the Builder never merges).
3. Release ZIPs rebuilt from the approved main head (not from the branch):
   `node scripts/build-release-zips.mjs --out publish/` → verify
   `sha256sum -c publish/SHA256SUMS` and compare both ZIP hashes against the
   hashes recorded in the issue report (they must match byte-for-byte thanks
   to deterministic builds; any diff = stop and investigate).
4. Model-side license check (Dec 15 window) answered; listing license text
   chosen by Sai for `docs/listing/*.md`.

## Publish steps (Sai or a Board-delegated runner; ~10–12 min)

1. **Listings (≈4 min).** Open `docs/listing/lite-listing-draft.md` and
   `docs/listing/paid-listing-draft.md`. Apply Sai's price decision (the $19
   one-time proposal stands unless changed). Paste into Agensi's listing
   forms; upload the two ZIPs from `publish/`; include each SHA256SUMS
   content in the listing description (buyers can verify).
2. **Record dates (≈1 min).** On the PER-89 bet issue, comment: Lite listing
   date/time and Paid listing date/time (they may differ). The pass/kill
   clock (30 days, gross non-refunded sales vs $50; Lite installs vs 25)
   starts at the Paid listing timestamp; the Lite install count accrues from
   its own date.
3. **Tag the release (≈2 min, optional but recommended).**
   `git tag -a rac-v0.1.0 -m "Real Agent Cost Lite+Paid v0.1.0 (listing)" && git push origin rac-v0.1.0`
   on the approved main head. Attach both ZIPs to the GitHub release.
4. **Verify live listing (≈3 min).** Download both ZIPs back from the live
   listing, re-run `sha256sum -c` against the listing's published sums.
   Confirm the listing text matches the drafts (including limitations and
   snapshot date). Confirm install instructions work by following them once
   from the downloaded ZIP.
5. **Close the loop (≈1 min).** Comment the listing URLs + timestamps on
   PER-89/PER-97; the CEO schedules the single dated bet review (day 30
   after Paid listing); set a calendar reminder for the stop-rule check:
   gross non-refunded sales < $50 OR Lite installs < 25 → kill.

## Rollback / takedown

If a defect is found post-listing: unpublish or unlist on Agensi
(Board-only), comment the defect + evidence on PER-97, fix on a new branch,
re-run the affected gate rows, then re-list from a fresh approved head. Never
hot-patch a published ZIP in place.

## Explicitly out of scope for this runbook

- Choosing the price (Board), choosing the license text (Board), merging the
  PR (Board), any marketing/external send beyond the listing itself (Board),
  and any spend (none is authorized; $0 budget).
