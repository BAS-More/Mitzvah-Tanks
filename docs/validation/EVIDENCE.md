# Application checkpoint validation

On 3 December 2026 in Melbourne, a local checkout of Sites source commit `e35e226c81f23054bdc39c5a05e6cf82bca66e97` (2 December 2026 at 23:35 AEDT) passed the following checks. A detached clone supplied the application code. The source worktree on branch `main` was clean before and after the checks. The fresh build produced the same tracked files as the source commit.

| Check | Result | Evidence |
| --- | --- | --- |
| Install the locked dependency | Passed | `npm ci --offline --ignore-scripts --no-audit --no-fund` installed `fflate@0.8.2` in the detached clone. |
| Build Worker and review pages | Passed | `npm run build` exited successfully. `git diff --exit-code HEAD -- public dist` found zero changed bytes in tracked output. |
| JavaScript syntax | Passed | `node --check` passed for all 34 JavaScript files in `app/`, `scripts/` and `worker/`, and for `dist/server/index.js`. |
| Database migrations | Passed | A fresh SQLite 3.53.1 database applied all four migrations in journal order with foreign keys enabled. `PRAGMA integrity_check` returned `ok`. `PRAGMA foreign_key_check` returned no rows. |
| Member access through the browser | Passed | A signed-out visitor saw the sign-in page. A synthetic Admin approved requests for Organiser, Driver and Bochur. Each member reached the correct role home and retained it after reload. |
| Invitation through the browser | Passed | Admin created a Driver invitation for an example.invalid address. Its intended fixture account followed the copied link, finished setup and reached Driver home. |
| Review journeys | Passed | A synthetic Admin opened the practice workspace and phone preview. Selecting each of the 19 guided lessons landed on its specified fictional person and tab, with no tour error. |
| Downloads and install assets | Passed | The checklist, standalone Fieldbook download, PWA manifest, service worker and both app icons each returned a successful response with a nonempty body. |
| Browser runtime | Passed | Chromium reported zero uncaught page errors across the journeys above. |

## Reproduce the browser checks

Run the following from the application root with Node 24, Python, Playwright and its Chromium browser installed. The application provides the build and local preview. The accompanying [smoke runner](smoke.py) creates its own loopback preview on a free port, uses an in-memory database and shuts down afterwards. The optional `--chromium` flag accepts an existing Chromium executable. The Python browser tooling is a QA prerequisite separate from the npm lockfile.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
python docs/validation/smoke.py .
```

Verified runtime versions were Node 24.22.3, npm 11.19.1, Python 3.12.14, Playwright 1.62.0 and Chromium 131.0.6778.0. All member identities and invitations were local fixtures. These checks establish preview behaviour. Hosted authentication, hosted D1/R2, live messages, mobile location, cross-device handovers and real-world uploads still need environment-specific acceptance. The package declares `build` and `dev` scripts and has no project-defined `npm test` command.

## Build fingerprints

The fieldbook was also rebuilt and the browser smoke runner repeated from public GitHub application checkpoint `cb78f7b744b78325ac960810c38b44d65e4c56e2`. All four fingerprints matched. Four account roles, the local invitation, 19 lessons and six assets passed again with zero uncaught page errors. See the [additional QA suites](../../qa-support/README.md) for 14 current test entry points and separate results for three historical checkpoints.

| Output | SHA-256 |
| --- | --- |
| `dist/server/index.js` | `aa2b909ba4d621edd3582ad714f6fe58ee8ead67752ecdceb99b83461eb987e1` |
| `public/fieldbook.html` | `63ff34cb0c551447b2ad8b8dc138b05323eb38a5a5c5cb2f43a8ee9b5515a326` |
| `public/tour.html` | `0a9813f80418c23be26e73316f224cac24536b1319318eefe524cadc4599ed92` |
| `public/checklist.html` | `4b022e968f2813d4ba1db5c1038a9c3b49d6e01251baa994e28c8e3a67d38bc8` |
