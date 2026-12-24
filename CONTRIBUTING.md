# Contributing

The most useful thing you can send is a wrong finding. Open an issue with the repository, the commit and the line.

```bash
npm install
npm run verify            # types, tests, build, and a grade of this repository
npm run calibrate         # grades the pinned public repositories; needs git and network access
npm --prefix site install
npm --prefix site run dev # the site, at http://localhost:3000
```

- **A wrong finding**: add the case to `test/refs.test.ts`, fix `src/refs.ts`, run `npm run calibrate`, and update `docs/CALIBRATION.md`.
- **A change in what an agent loads**: link the vendor's page in the pull request, then change `src/load.ts`, `src/citations.ts` and the table in `docs/RUBRIC.md`.
- **A new check**: it needs a published source, a test that passes, a test that fails, and an answer to "how would someone game this?"

`AGENTS.md` has the rules that apply to every change, whether a person or an agent writes it.
