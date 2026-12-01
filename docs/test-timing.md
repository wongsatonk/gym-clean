# Test timing (measured 2026-12-01, MacBook Pro, 14 cores)

Re-measure after big test changes: `npx vitest run --reporter=json --outputFile=…` and
`PLAYWRIGHT_JSON_OUTPUT_NAME=… npx playwright test --reporter=json,dot`.

## `npm run check` — about 23 s on the Mac (2.4 min on CI)

| Step | Wall |
|---|---|
| `tsc` app (tsconfig.json) | 4.4 s |
| `tsc` node (tsconfig.node.json, incl. e2e) | 1.6 s |
| `eslint .` | 5.8 s |
| `vitest run` (318 files, ~8,480 tests, all cores) | 9.3 s |
| `node --test scripts/*.test.mjs` | 2.3 s |

Slowest unit files: fuelController 4.0 s, backup 2.3 s, headCounter 2.2 s, healthHost 1.5 s,
coach 1.2 s. Fine as is. Two timing-sensitive tests can fail under heavy load (another
Playwright run or several agents at once) and pass alone: `nutrition/search.test.ts`
"50k rows in under 50 ms" and `trainer/coach.test.ts` copy check. Re-run alone before chasing.

## `npm run e2e` (Playwright) — about 21.5 min on the Mac before the change

| Phase | Tests | Wall (Mac) | Share |
|---|---|---|---|
| `mobile` + `pwa`, parallel | 406 | 3.2 min | 15% |
| `mobile-person-camera`, one at a time | 6 | 1.7 min | 8% |
| `mobile-clips`, one at a time | 42 | **16.7 min** | **77%** |

The clip specs replay recorded sets on the wall clock and wait on purpose (13 s breaks, rest
clocks): hands-free-break 5.9 min (7 tests), focus-cues 4.3 min, hands-free 4.2 min,
learning 2.0 min, coach-voice 0.3 min. Slowest parallel files: camera 3.7 min of test time,
first-run 2.2, food-photo 1.3, camera-layout 0.9.

### Change 1: clip specs side by side on the Mac

`E2E_CLIP_WORKERS=4` (playwright.config.ts) runs 4 clip specs at once:
**42/42 passed, 16.7 → 4.9 min** (twice in a row, no flakes). Default stays 1, so CI and a busy
machine are unchanged. Full local run ≈ 3.2 + 1.7 + 4.9 ≈ **10 min** (was 21.5).

```
E2E_CLIP_WORKERS=4 npm run e2e
```

Don't use it while another Playwright run or heavy build is going (the specs count frames on
the wall clock; starved of CPU they read 0 reps).

### Change 2: CI parallel phase in 6 shards (was 4)

Last CI run (46569103513, 1.17.0): total 11 min; the four parallel shards took 9.4, 8.5, 4.4
and 4.9 min (uneven: the slow camera.spec tests landed together). Six shards spread the same
1,270 s of test time thinner; the clip phase is already split 8 ways (1.7–5.9 min each).
Check the next CI run's job times and adjust.

## Everyday loop (unchanged)

- During a task: `npm run check` + `npm run e2e:changed` (only specs touched since main).
- Once per milestone (verifier): full `npm run e2e`, now with `E2E_CLIP_WORKERS=4` on the Mac.
