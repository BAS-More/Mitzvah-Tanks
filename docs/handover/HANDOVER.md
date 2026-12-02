# Mitzvah Tank Melbourne handover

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
