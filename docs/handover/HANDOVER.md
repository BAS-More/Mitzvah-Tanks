# Mitzvah Tank Melbourne handover

## Current field-pilot handover · 3 December 2026 AEDT

The first implementation merged through [PR #1](https://github.com/BAS-More/Mitzvah-Tanks/pull/1) at `df7931b`. Its Git tree matches [main at 923ed1d](https://github.com/BAS-More/Mitzvah-Tanks/commit/923ed1debac84e5aa9da56a00947edbdd5ed165d). The follow-up merged through [PR #2](https://github.com/BAS-More/Mitzvah-Tanks/pull/2) at [main at 02fd3de](https://github.com/BAS-More/Mitzvah-Tanks/commit/02fd3de17e6be4e282a98698a5e2670c61d68574). It adds delegated-access fixes, linked-device recovery and heartbeat testing, the archived review kit and the detailed handover. The exact tested source with those artifacts is [999475a](https://github.com/BAS-More/Mitzvah-Tanks/commit/999475a554261a181baf0e12d31af7f30c17b125). The subsequent documentation change records the PR transition. Later, [PR #8](https://github.com/BAS-More/Mitzvah-Tanks/pull/8) let schedulers edit a shift, and it merged at [6b6c190](https://github.com/BAS-More/Mitzvah-Tanks/commit/6b6c19019a1339cd7eca580e1a7d883d9cdedb90). [PR #9](https://github.com/BAS-More/Mitzvah-Tanks/pull/9) let the relay and minute jobs reach a private ChatGPT Site, and it merged at [main at a0bf6eb](https://github.com/BAS-More/Mitzvah-Tanks/commit/a0bf6ebfe8aac48855e0fccc700ff85779c3ce83). The last verified hosted release remains private Sites version 33 at managed source `e35e226c81f23054bdc39c5a05e6cf82bca66e97`. The original handover baseline is `6ee66809bfe4b4518a02a4ebd8c1d2ab6d766d0a`.

### One shift, three signed-in people

Ari opens **Organiser → Fleet → View tank → View shift** for **Tank 01 · Caulfield**, Thursday 3 December 2026, 09:00–14:00 Melbourne time. Daniel opens **Driver → My driving shifts → View shift → Accept driving shift**. Mendel opens **Bochur → My outreach shifts → View shift → Accept crew assignment** and confirms his travel arrangement. Ari reopens the shift to see both responses. A replacement or removed member loses access when the assignment changes. The simulation begins when an Admin opens **Practice** or a reviewer selects a practice persona in the tour or phone comparison. It has separate fictional people, shifts and records. [Browser fixture](../../qa-support/accounts/field_fleet_ui.py) · [Feature-by-feature walkthrough](../validation/FIELD-PILOT.md)

The local `Mitzvah-Tank-Signed-In-Shift-Review.zip` opens at Ari’s dashboard with this staff sequence. Extract it and run `node review.mjs`, or open `Start-Windows.cmd` with Node installed. The companion `Mitzvah_Tank_Signed_In_Caulfield_Shift.mp4` shows the two acceptances and return to Ari before entering Admin practice. Both used the first signed-in implementation. The package identifies its local build as `30f02ce`, whose tree equals published commit [df7931b](https://github.com/BAS-More/Mitzvah-Tanks/commit/df7931b3209e80dd2c4e46e65ec0e0a63310ce69). Its in-memory roles, Caulfield Park route and eleven migrations date from that build. The maintained Chromium fixture uses Carnegie as its destination and also tests replacement cover. The earlier `Mitzvah-Tank-Caulfield-Live-Review.zip` and `Mitzvah_Tank_Melbourne_Caulfield_Shift.mp4` capture the version-33 practice boundary. The review kit and video are archived in the repository with their chapters and launch instructions. [Review kit and recording](../artifacts/signed-in-shift/README.md) · [Current validation](../validation/EVIDENCE.md)

### What the branch establishes

Seven of the original 25 unfinished items meet their requested behaviour with local synthetic accounts. Fourteen require a physical device, provider or environment. Four have [owner direction recorded](../owner-decisions.md). Production sign-offs stand at zero. The [acceptance table](../validation/FIELD-PILOT.md) maps all 25 IDs to a result and remaining criterion. The [source register](TODO.md) includes the other 29 practice-capable items and the ten workbook addenda.

| Area | Handoff to the next operator |
| --- | --- |
| Shift, access and custody | Signed-in roster, position and tank restrictions, driver cover, stock counts, two-driver custody/ETA, original media and finance records are implemented. A missing driver comes first. A new inspection requires its original. The incoming driver can explicitly accept the displayed prior report without a new clip. [Custody evidence](../validation/CUSTODY.md) |
| Visitors and outreach | A rostered Bochur issues a one-use visitor link. The volunteer can record outreach and first-time tefillin. Consent and follow-up details stay on the authorised account path. A separately hosted visitor-only form can receive the anonymous QR scan. [Outreach test](../validation/outreach.py) |
| WhatsApp | The production Python relay, staff Worker, machine Worker, migrated SQLite and durable host journal exchange real requests over loopback TLS in the integration test. A synthetic WAHA service supplies pairing state, delivery receipts and WhatsApp replies. Evidence covers pickup, quoted acknowledgements, help, consent, opt-out, rejection/backoff, lost responses, restart and a pending alert delivered once after reconnect. The test ran with zero real WAHA engines, paired handsets or external sends. [Integration test](../validation/field-waha-e2e.py) · [Operator procedure](../validation/WHATSAPP-PILOT.md) |
| Verify the link before enabling sends | Apply migration `0011_field_wa_heartbeat.sql`. With both send gates off, run `python3 ops/waha/relay.py --status-only` on the approved relay host. **Admin → WhatsApp reminders → Delivery setup and queue** shows the Worker-timestamped latest check-in. The service reports roughly every 30 seconds when WAHA answers quickly. At 60 seconds without a fresh report it shows offline and the phone state becomes unknown. [Host kit](../../ops/waha/README.md) |

### Phone and email sign-in (built, not deployed)

Phone and email sign-in, server and screens together, is built, committed and pushed on 4 December 2026 ([PR #10](https://github.com/BAS-More/Mitzvah-Tanks/pull/10)), and not deployed, with the accessibility fixes, the relay clean-up and replacing a lost Admin contact (screens on My account, the Admin home and the member list). Real email, invitation, screen and WhatsApp behaviour is NOT YET VERIFIED. Publishing steps, including the repair an upgraded database needs, are in the [community runbook](../community-operations.md#publishing-phone-and-email-sign-in).

Local results are in the [evidence](../validation/EVIDENCE.md). Before publishing: confirm D1 access on the host, rebuild any database that has an earlier `0012`, run `field-waha-e2e.py` on Linux with Node 24, try sign-in, an extra check, an invitation and a lost-contact request on a test Site, and update the Worker and `ops/waha/jobs.py` together.

### Inputs required for a field sign-off

| Owner | Supply or decide |
| --- | --- |
| Avi and the responsible organisation | [Decisions of 3 December 2026](../owner-decisions.md). **06** and **19** need no further build. **23** Set the 12-month storage lifecycle and evidence-hold responsibilities. **50** Accept the rollout and security checks before any public access. [Partner decision](../external-organisations-decision.md) |
| Hosting operator | An approved staff deployment (public for sign-in by code, with its D1 and R2 private), first Admin email, and a separate approved HTTPS visitor origin with the same D1. Confirm community name, timezone, locale, currency, cutoff and monitoring owner. Provision a minute scheduler by cron or protected jobs endpoint. [Community runbook](../community-operations.md) |
| WhatsApp host operator and participants | Approved amd64/arm64 Linux host with persistent storage, systemd, Podman or supported Docker, a private HTTPS machine endpoint, shared relay credential in secret management, dedicated WhatsApp handset and number, and opt-in test recipients. Qualify the pinned WAHA engine, pairing/restart, closed-app pickup, delivery receipts, quoted acknowledgement, SOS and STOP. [Host kit](../../ops/waha/README.md) · [Phone pilot](../validation/WHATSAPP-PILOT.md) |
| Microsoft 365 administrator | Authorised tenant, scoped app registration and secret, drive/folder IDs, permitted transfer hosts and separately retained archive-session encryption key. Qualify an interrupted real walkaround upload and compare the retrieved original. [Archive runbook](../field-media-archive.md) |
| Fleet and finance leads | Two suitable fleet phones, consensual GPS and a pilot route, authorised staff profiles, real licence/agency evidence, and permission to test the cameras. Check QR, offline replay, lock/reconnect behaviour, keys, photos/receipts and stock. Finance records the actual payment through its existing banking process. [Acceptance register](../validation/FIELD-PILOT.md) |

### Recovery and verification

Fetch and fast-forward `main` using the [continuation commands](CONTINUE.md). Prior published implementation and qualification checkpoints are `df7931b` and [e54cf4f](https://github.com/BAS-More/Mitzvah-Tanks/commit/e54cf4fcb07ae9bf90830f82afe1f6c83c8b76c1). The old release can be reproduced from the [version-33 source archive](../history/README.md). To recover operational data, quiesce writers including scheduled jobs, retain the matched D1 export and complete private R2 inventory plus metadata and digests, and preserve the archive key in secret management. Restore into fresh isolated resources, verify database integrity and original byte checksums, then test allowed and denied access before any cutover. For WAHA, recover a consistent stopped session volume and private relay configuration/journal. Restart one instance, verify its dedicated number and heartbeat, and reconcile any uncertain handoff before resuming. [Community restore](../community-operations.md) · [Linked-device recovery](../../ops/waha/README.md)

Run the [current regression and guided smoke](../validation/EVIDENCE.md) after changes. Record the tested Git revision, device/host, timing and outcome when carrying out the field pilot. Keep private records, contact details, job credentials, pairing codes, device session stores and original personal media out of Git.

## Historical version-33 handover

**3 December 2026, Melbourne.** The existing GitHub application builds the same Worker and three standalone pages as the deployed Sites version 33. This handover preserves the design iterations, original code history, review material and reproducible local tests. The app is suitable for reviewing the fictional Melbourne operation. The next implementation milestone is a real shift under the signed-in Driver and Bochur roles.

## Exact checkpoints

| Record | Verified state |
| --- | --- |
| GitHub application | [BAS-More/Mitzvah-Tanks, main at cb78f7b](https://github.com/BAS-More/Mitzvah-Tanks/commit/cb78f7b744b78325ac960810c38b44d65e4c56e2). The handover commit descends from this revision. Use `git log -1 -- docs/handover/HANDOVER.md` to identify the handover revision in your clone. No open pull requests were returned at the checkpoint. |
| Hosted application | [Mitzvah Tank Fieldbook](https://mitzvahtankmel.avi770771415.chatgpt.site), version **33**, managed source `e35e226c81f23054bdc39c5a05e6cf82bca66e97`. The hosting service returned a successful deployment and custom access policy on 3 December AEDT. No release or access change was requested in this handoff. |
| Source parity | Application, Worker, build scripts, DB schema and migrations matched the GitHub source byte for byte. The public hosting manifest carries the binding names. Site identity belongs to the managed checkout. GitHub excludes reproducible build outputs. |
| Design checkpoint | [Clickable organiser dashboard](https://p.superdesign.dev/draft/dc151046-1ee2-4820-b6d8-1a74e1d158c9), v3. The archived exporter reproduces the exact reviewed file. The application independently evolved into a map and dispatch workspace. [Design history](../canvas/README.md) |
| Historical recovery | [35 source snapshots and restore instructions](../history/README.md). [34 original deployment archives mapped to their managed source revisions](../artifacts/deployment-archive-map.md). |

## What someone can do today

| Surface | What works at this checkpoint | Where to start |
| --- | --- | --- |
| Signed-in accounts | Request access, redeem an invitation for the intended email, assign a position and open the matching Admin, Organiser, Driver or Bochur home. | [Role and workflow map](../graphs/workflows.md) |
| Admin practice | Rehearse weekly rosters, tank assignments, driver custody, outsourced hire periods, stocktakes, outreach, crew messages and expenses with fictional records. The role selector changes the practice persona. | [Guided feature checklist](../Mitzvah_Tank_Build_Checklist.md) · [Feature and role workbook](../Mitzvah_Tanks_Features_and_Roles.xlsx) |
| Connected services | The Worker supports D1 and R2, with separate handlers for member records, receipts, inspection clips and reimbursement profiles. Drivers can open Google Maps directions. Crew can open a WhatsApp or email composer. | [Runtime and integration map](../graphs/architecture.md) |
| Review and design | The archived Superdesign v3 demonstrates four clickable summaries, tank-to-shift details and issue drill-downs. The main app, six dashboard concepts, role screenshots and dated evidence can be reviewed independently. | [Canvas replay](../canvas/README.md) · [Review materials](../artifacts/README.md) |

## Verification

| Evidence | Result | Scope |
| --- | --- | --- |
| Clean builds from both code checkpoints | Identical SHA-256 for the Worker, Fieldbook, tour and checklist. | Node 24.22.3, npm 11.19.1. [Fingerprints and commands](../validation/EVIDENCE.md) |
| Browser test | Four role homes, invitation acceptance, all 19 tour lessons and six downloadable or install assets passed. Chromium reported zero uncaught page errors. | Fresh loopback application with synthetic identities and in-memory storage. Reran from the GitHub checkout. [Smoke runner](../validation/smoke.py) |
| Source checks | All four migrations applied to an empty SQLite database. Syntax checks passed on 34 JS sources and the built Worker. | [Validation record](../validation/EVIDENCE.md) |
| Design replay | Both the original reference and the archived clickable v3 reproduced byte for byte. | [Replay instructions](../canvas/README.md) |
| Authored QA and research | Recovered local membership, field, media and messaging test material. The test index identifies current checks and older fixtures. | [QA inventory](../../qa-support/README.md) · [WhatsApp connector review](../artifacts/connector-review/Mitzvah_Tanks_WhatsApp_Connector_Review.pdf) |

## Resume the field pilot

1. **Start with one shift.** Open the local `/phones` review, then `/practice`. Trace a Melbourne tank from an organiser’s assignment to the intended driver and bochur. List which records their signed-in homes can read and write. At this checkpoint most operational tools remain in the Admin practice workspace. Use synthetic accounts and a fresh pilot workspace.
2. **Reconcile the handover decision.** The earlier brief offered an inspection or an explicit “I accept” path. The current receipt form requires a clip for both choices. Record the intended rule with Avi before changing custody behaviour. Confirm that one outgoing release and one incoming acceptance identify the driver and timestamps, including after a retry. [Driver flow](../../app/driver.js)
3. **Reconcile dispatch priorities.** The reviewed design put an uncovered shift ahead of a pending handover. The current dispatch module prioritises handovers, then driver openings, then stock. Keep direct tank-row navigation and verify the record opened by each alert. [Dispatch module](../../app/dispatch.js)
4. **Run the two-phone checks.** With an authorised test environment, exercise role permissions, key exchange, inspection media, retry after interrupted upload, a visitor QR, and a reminder with acknowledgement. Record the phone, role, fixture, timestamp and outcome. The 15-minute GPS refresh, public visitor intake, low-data Drive uploads and scheduled WhatsApp delivery still require implementation or live acceptance. Keep the two similarly named OpenWA projects distinct when reading the [provider review](../artifacts/connector-review/Mitzvah_Tanks_WhatsApp_Connector_Review.pdf).
5. **Record the result.** Update the [memory graphs](../graphs/README.md), evidence and continuation prompt when the tested boundary changes. A live pilot, an app-store release and a rollout to another city each require their own acceptance.

## Getting back into the project

Clone the repository and read its root [README](../../README.md) for local startup. The checkpoint contained no previously tracked `AGENTS.md`, mandatory repository reading gate or CI workflow. The [continuation prompt](CONTINUE.md) supplies a copy-ready starting point. The [original architecture proposal](../Mitzvah_Tank_Architecture.md) describes a future production stack. Current implementation details live in the [runtime map](../graphs/architecture.md). No real account records, receipts, licence photos, operational GPS traces or credentials form part of this handover.
