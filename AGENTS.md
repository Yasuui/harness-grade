# harness-grade

Run `npm run verify` before you call anything done. It type checks, tests, builds, and grades this repo.
For the site, also run `npm --prefix site run build` and `npm --prefix site run test:e2e`.

## Rules

- `src/` runs in browsers. Only `src/cli.ts` and `src/sources/local.ts` may import from `node:`.
- `src/grade.ts` stays pure: no network, clock, randomness or model calls. The same commit always gets the same grade.
- A wrong "broken" is worse than a missed one. When a reference is ambiguous, return `unchecked`.
- Changing `src/refs.ts` means running `npm run calibrate` and updating [the measured error rate](docs/CALIBRATION.md).
- Every rule about an agent needs a source in `src/citations.ts` that you opened yourself. Do not add one from memory.
- Never print repository text without `plain()` from `src/report.ts`. It is untrusted.
- No runtime dependencies in the root package.

## Where things are

`src/load.ts` says what each agent reads. `src/refs.ts` checks paths and commands. `src/grade.ts` holds the points.
The rubric is in [docs/RUBRIC.md](docs/RUBRIC.md), and the reasons behind it are in [docs/DECISIONS.md](docs/DECISIONS.md).
