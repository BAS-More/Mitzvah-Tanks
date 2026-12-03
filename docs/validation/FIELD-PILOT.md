# Melbourne signed-in field pilot

The first signed-in implementation merged in [PR #1](https://github.com/BAS-More/Mitzvah-Tanks/pull/1). The tree at [main at 923ed1d](https://github.com/BAS-More/Mitzvah-Tanks/commit/923ed1debac84e5aa9da56a00947edbdd5ed165d) matches `df7931b`. The follow-up merged in [PR #2](https://github.com/BAS-More/Mitzvah-Tanks/pull/2) at [main at 02fd3de](https://github.com/BAS-More/Mitzvah-Tanks/commit/02fd3de17e6be4e282a98698a5e2670c61d68574). Its tested source, recorded results, review kit and handover are at [999475a](https://github.com/BAS-More/Mitzvah-Tanks/commit/999475a554261a181baf0e12d31af7f30c17b125). The latest documentation update reconciles these references. The last verified hosted deployment remains private Sites version 33. The observations below use synthetic accounts, local storage and browser or provider fixtures. [Hosted checkpoint evidence](EVIDENCE.md)

Two later changes are on [main at a0bf6eb](https://github.com/BAS-More/Mitzvah-Tanks/commit/a0bf6ebfe8aac48855e0fccc700ff85779c3ce83). [PR #8](https://github.com/BAS-More/Mitzvah-Tanks/pull/8) lets schedulers edit a shift. It merged at [6b6c190](https://github.com/BAS-More/Mitzvah-Tanks/commit/6b6c19019a1339cd7eca580e1a7d883d9cdedb90). [PR #9](https://github.com/BAS-More/Mitzvah-Tanks/pull/9) lets the relay and minute jobs reach a private ChatGPT Site. It merged at a0bf6eb.

## Completion count

Seven of the 25 requested items meet their functional criteria with signed-in sample accounts and local regression evidence. Eighteen have outstanding acceptance criteria. The production sign-off count is zero. The existing private deployment runs version 33.

| Outcome on this branch | Count | Checklist IDs |
| --- | ---: | --- |
| Requested behaviour demonstrated locally | 7 | 03, 13, 25, 27, 37, 44, 49 |
| Requires a real device, identity, provider, scheduler or rollout qualification | 14 | 15, 16, 20, 21, 26, 30, 31, 38, 41, 46, 51, 52, 53, 54 |
| Owner direction recorded; 23 and 50 have follow-up before rollout | 4 | 06, 19, 23, 50 |

The 3 December 2026 post-fix run passed the full current regression runner and the 19-step guided browser smoke. Four role homes, invitation redemption, six review and install assets, three-person custody, delegated access, two independent mobile browser profiles and a synthetic backup restore passed. The relay host suite passed 17 tests using synthetic services. The main Worker and both auxiliary entry points built and passed syntax checks. All twelve migrations applied on SQLite with passing integrity and foreign-key checks. No real messages were sent.

A signed-in scheduler can edit a shift’s date, times and places after the shift is created. A new date or time returns the driver and crew to assigned, and each person accepts again. A place-only change keeps acceptance and reissues the assignment and pickup notices. Changing the pickup or return place also ends any live location sharing on the shift. Date and time edits are refused for a clash, missing hire approval, recorded outreach or received keys, or if the shift would move ahead of one whose keys were already received. A released shift cannot be edited. The signed-in app still has no week view and no per-shift crew limit, so the signed-in equivalent of practice capability 08 remains partial. [Component check](../../qa-support/component/field-shift-edit.mjs)

The [WhatsApp integration test](field-waha-e2e.py) runs the real Python relay, staff Worker and machine Worker together on loopback with a simulated WAHA device service. It exercises pickup reminders, quoted replies, delivery receipts, lost responses and opt-out. The Admin saw the link expire and reconnect. A pending SOS went out exactly once after reconnection, and the acknowledgement reached the crew member. A live WhatsApp exchange still requires pairing the designated handset.

## Reproduce one Melbourne shift

Use Node 24, npm, Python 3 with Playwright, and Chromium. From the repository root, run the following. [QA environment setup](../../qa-support/README.md)

```sh
npm ci
npm run build
python3 qa-support/accounts/field_fleet_ui.py
```

The runner starts its own loopback preview and opens a separate browser context per account. Set `CHROMIUM_EXECUTABLE` to use an existing compatible Chromium. The fixture seeds staff membership through the account routes. Each person then uses the normal signed-in home at `/`. [Browser walkthrough source](../../qa-support/accounts/field_fleet_ui.py)

| Step | Account and screen | What to look for |
| --- | --- | --- |
| 1 | **Ari, Organiser → Fleet → View tank → View shift** | After creating Tank 01 · Caulfield and scheduling Thursday 3 December 2026, open the same shift again from Fleet. It runs 09:00–14:00 from Caulfield Park to Carnegie and returns to Caulfield Park. Daniel is assigned to drive and Mendel to ride. |
| 2 | **Daniel, Driver → My driving shifts → View shift** | Choose **Accept driving shift**. The shift records Daniel’s acceptance. |
| 3 | **Mendel, Bochur → My outreach shifts → View shift → Accept crew assignment** | Mendel accepts riding. Ari sees these records on the same shift. |
| 4 | **Ari → Driver cover**, then **Daniel → Release driving assignment** | Eli receives the replacement offer and accepts. Ari’s shift shows Eli. Daniel loses access through the released assignment. The same walkthrough exercises a ten-to-eight kit stocktake. |

**Practice boundary.** The signed-in path above reads and writes the field roster. The boundary is opening **Admin → Practice** (`/practice`), the practice role selector, or the separate tour/phone review. Those screens use fictional people and a separate roster. A matching display name gives the practice person no access to a signed-in shift. The private review library contains the original Caulfield video (`Mitzvah_Tank_Melbourne_Caulfield_Shift.mp4`) and self-contained review package (`Mitzvah-Tank-Caulfield-Live-Review.zip`). Both show the earlier version-33 boundary. Reproduce the current branch with the walkthrough above. [Original review archive](../artifacts/README.md)

## Status of all 25 unfinished checkpoint items

The app register had 54 numbered items. Twenty-nine already had a working *practice* route. The following 25 were unfinished. The [full register](../handover/TODO.md) also lists the 29 practice capabilities and ten workbook addenda. A local result describes the named behaviour and environment. Use the final column when arranging field acceptance or resolving product scope.

| ID | Feature | Present on this branch | Remaining acceptance or decision |
| --- | --- | --- | --- |
| 03 | Delegated responsibilities | Member, position, tank and assignment checks govern operational actions including stock, outreach and finance. | Verify the intended grants with the appointed staff on the private pilot. |
| 06 | External organisations | Staff record hire agencies, suppliers, sponsors, booking dates and named approval evidence. | Decided: none for the pilot. [Decision record](../external-organisations-decision.md) |
| 13 | Missing driver and cover | A missing driver takes priority over a pending handover. Eligible drivers can accept or decline cover. One acceptance wins, the roster changes and stale reminders are excluded. | Exercise a real cover change with the on-duty team when the private pilot opens. |
| 15 | Offline card | Explicit passphrase-protected device save, last-sync time, queued actions, same-account replay and conflict handling. | Confirm offline unlock, reconnection and browser storage behaviour on fleet phones. |
| 16 | Driver and hire approval | Private licence original, scoped review, expiry and tank hire eligibility gate assignment. | The named reviewer verifies genuine licence and agency approval. |
| 19 | Disputed damage | A case identifies the report, reviewer, decision, timestamps, evidence and hold history. | Decided: determined outside the app. [Owner decisions](../owner-decisions.md) |
| 20 | Walkaround | A first or changed inspection requires an original. The incoming driver may explicitly accept the previous report without a new clip. | Film, transfer custody and play the original back on the intended phones. |
| 21 | Low-data OneDrive | The phone can defer on metered or unknown links and resume with its original file. The archive worker resumes completed walkarounds into a configured Graph folder and verifies downloaded bytes in fixtures. | Approve the Microsoft tenant, app, folder and transfer hosts. Provision the scheduler and interrupt a real upload. [Archive procedure](../field-media-archive.md) |
| 23 | Fine or damage enquiry | Zoned timestamp lookup, immutable custody history, original digest verification, JSON and evidence ZIP export. | Decided: 12 months. The operator still configures the storage lifecycle and qualifies the actual evidence store. [Owner decisions](../owner-decisions.md) [Custody evidence](CUSTODY.md) |
| 25 | Two-driver ETA | Scoped counterpart and organiser views show handover status, ETA and update time. | Compare both drivers’ screens at a physical handover. |
| 26 | Shift GPS | Consent, foreground refresh every 15 minutes, stale timestamps and release/end-sharing controls. | Record behaviour with permission denied, connection loss and phone locked. Background updates remain unverified. |
| 27 | Crew status | Assigned crew can record their status or request help. The scoped organiser sees the update. | Confirm the real organiser sees a member’s status on a separate device. |
| 30 | WhatsApp | WAHA host, private relay, recipient proof, opt-in, retries, receipts and reply reconciliation have local contracts. | Pair the designated handset, provision the relay, and record real sent, delivered and replied outcomes with consenting recipients. [Pilot procedure](WHATSAPP-PILOT.md) |
| 31 | Automatic reminders | Assignment-aware scheduling, cancellation, acknowledgement and overdue/escalation handling. | Provision the scheduler and observe a timed reminder and its escalation. |
| 37 | Outreach totals | Rostered staff can record activities and share a period summary. First-time tefillin is counted within the tefillin total. | The organiser can compare the summary with a pilot shift’s actual counts. |
| 38 | Bochur photos | Private original, author, consent scope and withdrawal controls. | Qualify physical camera capture. Confirm the authorised publication workflow for an actual photo. |
| 41 | Visitor QR | Two independent browser contexts exercise the QR/form/owner flow. A visitor-only origin exposes just invitation operations. | Set the approved visitor origin and verify an anonymous scan on a second physical phone under actual hosting rules. |
| 44 | Contact privacy | Expiring, revocable, one-use invitations, explicit consent, optional private notes, scoped owner/reviewer access and reassignment. | Validate hosted staff identity and the visitor-only origin’s access policy. |
| 46 | Receipts and repayment | A member submits an original receipt. Finance approves and records payment. The private repayment profile is restricted and a claim is counted once. | Test the phone camera. Finance confirms any actual bank payment independently. |
| 49 | Central data and API | Versioned field APIs use membership, relational shift records, concurrency controls and private object references. Practice uses separate storage records. | Provision and validate migrations and bindings in the approved environment. |
| 50 | Shared public product | The same Worker/D1 artifact serves a versioned API. The existing stack and alternative production stack are documented. | Decided direction: public, existing stack, no rewrite. Rollout acceptance remains. [Owner decisions](../owner-decisions.md) [Deployment decision](../community-operations.md) |
| 51 | Community isolation and recovery | Separate community bindings, local timezone/currency/cutoff, health, and a checked SQLite plus private-object restore. | Operator provisions each community, validates recovery on its real provider and accepts onboarding. [Recovery procedure](../community-operations.md) |
| 52 | Pilot acceptance | Focused local checks exercise the account handoff, custody, offline, media, outreach, privacy and recovery. Reproduction commands are below. | Record the two-physical-phone exercise, real identity, provider delivery, cameras and recovery. |
| 53 | WhatsApp pickup | Leave-by uses a current travel estimate. Changed assignments supersede jobs and late jobs are checked before send. | With opt-in and linked WAHA session, check the actual timed reminder on a recipient’s closed app. |
| 54 | Crew SOS | An assigned member raises **Need help**. The scoped organiser can acknowledge it. Verified opted-in organisers can be queued for an external alert. | Exercise the private relay and delivery to a separate handset. Record the organiser’s acknowledgement. |

## Phone and email sign-in

Sign-in with a six-digit code sent by email or WhatsApp needs no ChatGPT account. Server and screens together are on the local branch `feat/phone-email-sign-in`. It is not pushed, not in main and not deployed. Accessibility fixes, replacing a lost Admin contact and the relay clean-up are not merged.

- Built in code on the branch: contacts and their rules, codes with limits, cookie sessions, the `/api/auth/*` routes, the extra check on sensitive writes, and the WhatsApp code queue. The server review covered commit d5942d4 and left one test-only issue open, whose fix is not reviewed yet. Identity comes from the session. The `oai-authenticated-*` header is not read.
- NOT YET VERIFIED: email delivery failures, the site cap of 90 emails a day, the first Admin from `FIELD_INITIAL_ADMIN_EMAIL`, and the cleanup job.
- NOT YET VERIFIED: invitations by phone or email, the extra check before sensitive changes, and contact replacement.
- NOT YET VERIFIED: the sign-in and account screens, at phone width.
- NOT YET VERIFIED: WhatsApp sign-in codes and the relay claim.

Publishing steps are in [community operations](../community-operations.md#publishing-phone-and-email-sign-in).

## Reproduce the other checks

Build the two additional artifacts before exercising their isolated entry points. Set up the QA dependencies with the [current QA instructions](../../qa-support/README.md). The commands below can be run from the repository root.

```sh
node scripts/build-visitor.mjs
node scripts/build-wa-relay.mjs
bash qa-support/run-current.sh
python3 docs/validation/smoke.py .
python3 docs/validation/outreach.py . --browser
python3 docs/validation/community-backup.py
node docs/validation/field-status-delivery.mjs
python3 docs/validation/field-status-two-profiles.py
python3 ops/waha/test_relay.py
```

The [custody walkthrough](CUSTODY.md) checks original bytes in a ZIP, release, prior-report acceptance, final return, discrepancy handling and a timestamp enquiry. The [community recovery drill](community-backup.py) reconstructs a synthetic database and objects from a bundle. The [WAHA procedure](WHATSAPP-PILOT.md) identifies the approved number, machine origin and host-side steps required for a delivery claim. Keep the signed-in site private and use the approved visitor-only origin for the field QR test.
