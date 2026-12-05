# Application checkpoint validation

## Current signed-in field evidence · 3 December 2026 AEDT

The tested implementation, review kit, handover and recorded results are preserved at [999475a](https://github.com/BAS-More/Mitzvah-Tanks/commit/999475a554261a181baf0e12d31af7f30c17b125), merged in [PR #2](https://github.com/BAS-More/Mitzvah-Tanks/pull/2) at [main at 02fd3de](https://github.com/BAS-More/Mitzvah-Tanks/commit/02fd3de17e6be4e282a98698a5e2670c61d68574). The implementation first merged in [PR #1](https://github.com/BAS-More/Mitzvah-Tanks/pull/1) at [main at 923ed1d](https://github.com/BAS-More/Mitzvah-Tanks/commit/923ed1debac84e5aa9da56a00947edbdd5ed165d). The post-fix aggregate runner and guided smoke passed. All twelve ordered migrations applied on fresh SQLite with passing integrity and foreign-key checks. Seven of the 25 unfinished items meet local functional criteria, fourteen require device, provider or deployment checks, and four have [owner direction recorded](../owner-decisions.md). [Reviewed smoke output](field-smoke-results.txt) · [Field acceptance table](FIELD-PILOT.md)

**Re-run on 3 December 2026 AEDT, Windows 11 and WSL Ubuntu.** On unmodified `main` at `02fd3de`, the build and the Caulfield walkthrough passed. `d1-adapter` failed on Node 22.23.1 and 24.14.0 because a comment-only SQL remainder returned a finalized statement, and `account-ui` failed on Windows because of a `--single-process` browser flag. With the two fixes on branch `fix/qa-portability`, 29 checks passed on Windows with Node 22.23.1, Python 3.14 and Chromium 1243, using a local compatibility shim for Unix process signals. The relay suite (17 tests) passed in WSL, and the WhatsApp integration passed in WSL on Node 24.18.1 with no real sends.

**Phone and email sign-in, 4 December 2026 AEDT, Windows 11 and WSL Ubuntu.** On `ff5db44` ([PR #10](https://github.com/BAS-More/Mitzvah-Tanks/pull/10)) 40 of 40 checks passed on Windows, with the relay suite in WSL. `field-waha-e2e.py` was not run (no Node 24 in WSL); it passed on 5 December, below. Email and WhatsApp were synthetic services and the database was local SQLite. Hosted D1, Resend, a paired phone and a screen reader are NOT YET VERIFIED.

**Sign-in delivery order, 4 December 2026 AEDT, Windows 11 and WSL Ubuntu.** "Delivery begins only after the reply is ready" in `auth.mjs` failed 8 of 12 runs on main: sending a code was timed before the sign-in cookie was sealed, so it could start before the reply. [PR #16](https://github.com/BAS-More/Mitzvah-Tanks/pull/16) builds the reply first. The test now slows sealing so the order is checked every run: the old code failed 6 of 6, the fix passed 20 of 20, and the full suite passed 40 of 40 on `903fe78`. Hosted timing and a real email are NOT YET VERIFIED.

**Encrypted backup, 4 December 2026 AEDT, Windows 11 and WSL Ubuntu.** On `f573083` ([PR #13](https://github.com/BAS-More/Mitzvah-Tanks/pull/13)) 39 of 40 regression checks passed. `auth.mjs` failed at "delivery begins only after the reply is ready", a real fault later fixed in [PR #16](https://github.com/BAS-More/Mitzvah-Tanks/pull/16), where the code was sent before the sign-in cookie was sealed: it passed 4 of 5 reruns, and failed 2 of 4 runs on the code of main at `38e532b`. The [site test](../../qa-support/component/backup.mjs) passed 12 of 12 groups. The [full drill](drive-backup.py) compared every included row and every file after a restore between two local sites with made-up records, and the [checksum test](drive-backup-digest.py) passed. `field-waha-e2e.py` was not run on this commit; it passed on `38e532b` with a synthetic WAHA service. ChatGPT Sites, Google Drive, the Windows tasks and their notice are NOT YET VERIFIED. Later that day `42c6de5` was published as version 2 of the new Site. Without a token, `POST /api/v1/backup`, `/api/v1/restore/database` and `/api/v1/restore/object` each answered 403, and the health check answered 200. This does not prove a hosted backup or restore.

**Hosted backup and restore, 4 December 2026 AEDT, Windows 11 and ChatGPT Sites.** Main at [d7b211a](https://github.com/BAS-More/Mitzvah-Tanks/commit/d7b211a) was published as version 3 of the new Site (Site commit `53bd70e4`) and its five settings were entered. The health check answered 200; without a token, `POST /api/v1/backup` and `/api/v1/restore/database` answered 403; `/api/v1/members` signed out answered 401; and an empty `POST /api/auth/start` answered 400 `invalid_contact`, so sign-in is configured. The first hosted backup, `fieldbook-20261204T071053Z.mtbackup` (6,621 bytes), was saved to Google Drive, and `verify` with the unlocking key reported 35 tables, 0 rows and 0 files. `schedule.ps1` registered the daily backup (3 am, 1 pm and at sign-in) and the 6 pm check. With Google Drive for desktop closed, the check wrote `ALERT.txt` ("the backup folder is missing"). A second Site, "Mitzvah Tank Fieldbook (restore test)", was published from the same commit with its own empty database and storage. `restore` was first refused (403) until that Site was shared with Everyone and redeployed after `FIELD_RESTORE_TOKEN` was added, then reported 35 tables and 0 files restored, all matching. Because the live database held no rows or files, row and file restore on ChatGPT Sites, a real sign-in, email and the Windows notice are NOT YET VERIFIED.

**WhatsApp integration and regression, 5 December 2026 AEDT, Windows 11 and WSL Ubuntu.** On main at [be35453](https://github.com/BAS-More/Mitzvah-Tanks/commit/be35453), `field-waha-e2e.py` passed all six groups in WSL (Python 3.12.3, Node 24.23.0, OpenSSL 3.0.13), after the loopback test CA gained a key usage extension in [PR #19](https://github.com/BAS-More/Mitzvah-Tanks/pull/19). This closes the gap left by the phone and email sign-in entry above. On `d7b211a`, all 43 checks from `qa-support/run-current.sh` and the guided smoke runner passed (`drive-backup.py` on a rerun, after the missing `cryptography` package was installed in the test environment), and the relay suite passed 78 of 78 in WSL. WAHA was a synthetic service with zero external connections; a paired handset and a real WhatsApp exchange are NOT YET VERIFIED.

| Check | Observed result and environment |
| --- | --- |
| Staff and practice | The local regression and browser smoke covered Fleet → View tank → View shift in three independent signed-in accounts, cover and stock, membership/positions, invitations, four role homes, 19 practice lessons and six review/install assets. The guided smoke reported zero uncaught page errors. [Roster walkthrough](../../qa-support/accounts/field_fleet_ui.py) · [Guided smoke](smoke.py) |
| Operational records | SQLite, local private-object fixtures and Chromium exercised custody/returns and export, media, receipts, protected offline cards, delegated follow-up access and loss of access when a contact owner leaves the crew. Two independent mobile browser profiles completed a visitor-to-owner request. The local recovery drill verified originals and rejected damaged backups. [Custody results](CUSTODY.md) · [Visitor test](outreach.py) · [Recovery drill](community-backup.py) |
| WhatsApp relay | Seventeen host checks passed. The integration runner used the built staff and machine Workers, SQLite, separate production relay processes, a durable journal and loopback TLS. It verified number proof, pickup timing, refusal/backoff, recovery after a lost response, quoted ACK, receipts, crew SOS, opt-out and a pending alert delivered once after reconnect. Admin saw the heartbeat become stale, unpaired and current again. The WAHA HTTP service was a fixture. Real engine executions, handset pairings and external sends were zero. [Integration runner](field-waha-e2e.py) · [Host checks](../../ops/waha/test_relay.py) · [Field acceptance](WHATSAPP-PILOT.md) |
| Earlier signed-in review | The local ZIP and video record the first signed-in implementation using synthetic identities. Local fixture commit `30f02ce` and published `df7931b` have identical Git tree `8d51e02585f5f01e78238d8a21414c484c27cb3b`. The bundled Worker SHA-256 is `84ab5ce482d4d3874be9d40d2020fb51b973bb95790c7aaedf0c57c90b940ab1`. The current PR includes later qualification and the twelfth migration for the relay heartbeat. [Review the recording and package](../artifacts/signed-in-shift/README.md) |

Use Node 24, npm, Python 3.11+, OpenSSL, Playwright and Chromium. Install QA dependencies using the [fixture setup instructions](../../qa-support/README.md). From the repository root run the following. Use the optional `--chromium` flag on the guided runner for a custom browser path and set `CHROMIUM_EXECUTABLE` for the other browser fixtures.

```sh
npm ci
npm ci --prefix qa-support
npm run build
node scripts/build-visitor.mjs
node scripts/build-wa-relay.mjs
bash qa-support/run-current.sh
python3 docs/validation/smoke.py .
```

The aggregate runner includes the [standalone WAHA integration](field-waha-e2e.py) and [community restore drill](community-backup.py). To isolate either result, run `python3 docs/validation/field-waha-e2e.py` or `python3 docs/validation/community-backup.py`. The remaining field checks concern real private hosting, identities, paired phones, an authorised OneDrive tenant, scheduling and recovery. The [current handover](../handover/HANDOVER.md) names the owner and inputs for each.

## Historical version-33 validation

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
