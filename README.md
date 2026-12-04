# Mitzvah-Tanks

## Signed-in Melbourne field pilot

The first signed-in shift implementation merged through [PR #1](https://github.com/BAS-More/Mitzvah-Tanks/pull/1) into [main at 923ed1d](https://github.com/BAS-More/Mitzvah-Tanks/commit/923ed1debac84e5aa9da56a00947edbdd5ed165d). The follow-up merged through [PR #2](https://github.com/BAS-More/Mitzvah-Tanks/pull/2) into [main at 02fd3de](https://github.com/BAS-More/Mitzvah-Tanks/commit/02fd3de17e6be4e282a98698a5e2670c61d68574). It contains the tested implementation, smoke results, review kit and handover at [999475a](https://github.com/BAS-More/Mitzvah-Tanks/commit/999475a554261a181baf0e12d31af7f30c17b125). The latest documentation change records the PR transition. Start on the organiser’s **Fleet → View tank → View shift**, then accept the driving and riding assignments in two independent signed-in sessions. The [Caulfield walkthrough and 25-item acceptance table](docs/validation/FIELD-PILOT.md) give the exact route, test commands and field checks. The [full to-do register](docs/handover/TODO.md) includes the practice-only checklist and workbook addenda.

Two later changes are on [main at a0bf6eb](https://github.com/BAS-More/Mitzvah-Tanks/commit/a0bf6ebfe8aac48855e0fccc700ff85779c3ce83). [PR #8](https://github.com/BAS-More/Mitzvah-Tanks/pull/8) lets schedulers edit a shift. It merged at [6b6c190](https://github.com/BAS-More/Mitzvah-Tanks/commit/6b6c19019a1339cd7eca580e1a7d883d9cdedb90). [PR #9](https://github.com/BAS-More/Mitzvah-Tanks/pull/9) lets the relay and minute jobs reach a private ChatGPT Site. It merged at a0bf6eb.

Phone and email sign-in, server and screens together, merged on 4 December 2026 ([PR #10](https://github.com/BAS-More/Mitzvah-Tanks/pull/10)), with the accessibility fixes, the relay clean-up and replacing a lost Admin contact (screens on My account, the Admin home and the member list). Its publishing steps are in [community operations](docs/community-operations.md#publishing-phone-and-email-sign-in). Real email, invitation, screen and WhatsApp behaviour is NOT YET VERIFIED.

[PR #11](https://github.com/BAS-More/Mitzvah-Tanks/pull/11) fixed sign-in review findings and [PR #12](https://github.com/BAS-More/Mitzvah-Tanks/pull/12) kept limits and the sign-in cookie from telling anything about other people's contacts; both merged on 4 December 2026, PR #12 at [38e532b](https://github.com/BAS-More/Mitzvah-Tanks/commit/38e532bfd602f066fcbb64dd9a3ba8fa1d4fb584). A new public ChatGPT Site was published that day. The older private version 33 was not changed. The encrypted backup to Google Drive merged on 4 December 2026 ([PR #13](https://github.com/BAS-More/Mitzvah-Tanks/pull/13) and [PR #14](https://github.com/BAS-More/Mitzvah-Tanks/pull/14), main at [42c6de5](https://github.com/BAS-More/Mitzvah-Tanks/commit/42c6de5e16b7984b4bb7a998ef232118920c4018)). The new Site now runs version 3, built from main at [d7b211a](https://github.com/BAS-More/Mitzvah-Tanks/commit/d7b211a) with the sign-in delivery fix ([PR #16](https://github.com/BAS-More/Mitzvah-Tanks/pull/16)), and its five settings are entered. Sign-in answers there, but no real sign-in has been tried and email sending is not set up. The first hosted backup ran that evening and opened with the unlocking key, and the daily backup and its check are installed as Windows tasks. The backup was restored into a second, empty test Site and every table matched. The site held no members or files yet, so this proves the structure only: repeat the restore once the first real records are in, before relying on it. Setup and limits are in [community operations](docs/community-operations.md#encrypted-backup-to-google-drive). An independent storage connection is the next stage and has not been designed.

The branch runs on the existing Worker, D1 and private object storage. Of 25 originally unfinished items, **7 meet their local functional criteria**, **14 need field or provider qualification**, and **4 have [owner direction recorded](docs/owner-decisions.md)**. The last verified hosted release is private Sites version 33. The phone comparison, practice workspace and guided tour use a separate fictional roster.

For a local reproduction, run the one-shift fixture after building. It opens the signed-in roles in three browser contexts. The interactive review kit opens directly at Ari’s dashboard. The 47-second recording follows the same three accounts. [Download the kit or watch the recording](docs/artifacts/signed-in-shift/README.md) · [Handover and recovery](docs/handover/HANDOVER.md) · [Full regression commands](docs/validation/EVIDENCE.md)

```sh
npm ci
npm run build
python3 qa-support/accounts/field_fleet_ui.py
```

The [WAHA pilot](docs/validation/WHATSAPP-PILOT.md) includes the relay heartbeat, recovery and a loopback integration check. Actual pairing and delivery require the approved host and real handsets.

## Project handover

Start with the [3 December 2026 handover](docs/handover/HANDOVER.md) for the verified app, design and deployment checkpoints. The [project memory graphs](docs/graphs/README.md) map roles, custody, data and integrations. A [continuation prompt](docs/handover/CONTINUE.md) gives the next agent the starting point for the field pilot.

The [canvas archive](docs/canvas/README.md) preserves the clickable dashboard. The [review index](docs/artifacts/README.md), [test evidence](docs/validation/EVIDENCE.md) and [historical source recovery instructions](docs/history/README.md) preserve the material behind the handover.

## Run locally

Use Node.js 22.13 or later.

```sh
npm ci
npm run build
npm run dev -- --host 127.0.0.1 --local-admin-fixture
```

Open http://127.0.0.1:5173/phones to try the Admin, Organiser, Driver and Bochur screens, or open http://127.0.0.1:5173/tour for the guided walkthrough. The local preview uses an in-memory database. The flag enables a synthetic admin on loopback for reviewing the account and invitation screens. Omit the flag to check the signed-out experience.

`npm run build` generates the server bundle in `dist/` and standalone pages in `public/`. The hosting configuration contains the storage binding names. A Sites deployment requires its own project configuration.

