# PER-96 E1 evidence

Commands (run from repo root, offline after checkout):

| file | command | exit |
|---|---|---|
| red-vitest.out | `npx vitest run eval/__tests__/e1-acceptance.test.ts` (before skill/lite existed) | 1 |
| red-acceptance.out | `python3 eval/acceptance.py` (before skill/lite existed) | 1 |
| green-vitest-full.out | `npx vitest run` (72/72) | 0 |
| green-acceptance.out | `python3 eval/acceptance.py` | 0 |
| text-delivery-sim.out | `python3 eval/text_delivery_sim.py` | 0 |
| offline-guard.out | `python3 eval/offline_guard.py` | 0 |
| tsc.out | `npx tsc --noEmit` | 0 |

All hashes in green-hashes.txt / red-hashes.txt.
