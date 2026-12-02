# Melbourne field pilot implementation and acceptance list

Original handover baseline on GitHub main was `6ee66809bfe4b4518a02a4ebd8c1d2ab6d766d0a`. The live [app checklist](../../app/checklist.md) has 54 numbered items. At the checkpoint 29 were working in the fictional workspace, 16 partial, one simulated, and eight planned. The older 52-row handover omits 53 and 54. The workbook adds ten supporting capabilities listed below.

Avi approved an explicit signed-in acceptance of an existing condition report without another video. A new inspection still requires evidence. An uncovered shift takes priority over a pending handover. Keep the authorised private audience until a rollout is approved.

## Current branch disposition

The original 25 items below are preserved in checklist order. The first signed-in implementation merged in [PR #1](https://github.com/BAS-More/Mitzvah-Tanks/pull/1) at [main at 923ed1d](https://github.com/BAS-More/Mitzvah-Tanks/commit/923ed1debac84e5aa9da56a00947edbdd5ed165d). Follow-up fixes, tests and operator evidence merged in [PR #2](https://github.com/BAS-More/Mitzvah-Tanks/pull/2) at [main at 02fd3de](https://github.com/BAS-More/Mitzvah-Tanks/commit/02fd3de17e6be4e282a98698a5e2670c61d68574), with the tested source at [999475a](https://github.com/BAS-More/Mitzvah-Tanks/commit/999475a554261a181baf0e12d31af7f30c17b125). The last verified hosted deployment is private version 33.

| Disposition | Count | Source IDs |
| --- | ---: | --- |
| Meets the functional criterion with local synthetic accounts | 7 | 03, 13, 25, 27, 37, 44, 49 |
| Device, identity, provider, scheduler or rollout qualification remains | 14 | 15, 16, 20, 21, 26, 30, 31, 38, 41, 46, 51, 52, 53, 54 |
| Owner direction recorded; 23 and 50 have follow-up before rollout | 4 | 06, 19, 23, 50 |

Each of the 25 has a [branch result and remaining acceptance criterion](../validation/FIELD-PILOT.md). The [handover](HANDOVER.md) lists exactly what each operator and owner must provide. The WAHA relay, heartbeat and recovery run end to end against a simulated WAHA service. Actual delivery to opted-in handsets is pending. [WhatsApp pilot](../validation/WHATSAPP-PILOT.md)

## Unfinished at the checkpoint

| ID | Area | Completion condition |
|---|---|---|
| 03 | Delegated responsibilities | Apply the signed-in position and tank restrictions to each field operation, including finance and stock. |
| 06 | External organisations and supporters | Manage external organisations and linked eligibility evidence. Decided: none of partner logins, donation receipts or sponsor accounting for the pilot. [Owner decisions](../owner-decisions.md) |
| 13 | Driver replacement | Offer cover, accept or decline, prevent simultaneous acceptance, update handover and supersede obsolete reminders. |
| 15 | Offline shift card | Show last sync. Save a minimal card by explicit choice, protect it offline, and replay queued actions for the same active member with conflict handling. |
| 16 | Driver registration and approval | Restrict licence originals and reviewer access. Record eligibility and expiry. Confirm actual licence and hire-agency approval outside the fixture. |
| 19 | Responsibility and disputed damage | Track disputed damage, evidence, named reviewer, timing and resolution. Decided: liability is determined outside the app. [Owner decisions](../owner-decisions.md) |
| 20 | Walkaround video | Link the preserved original to a new inspection. Accept the prior report with explicit signed-in confirmation and no new clip. Exercise camera and playback on fleet handsets. |
| 21 | Low-data OneDrive upload | Defer transfers on metered links when requested. Resume an interrupted original, verify its digest, and qualify Graph/OneDrive against an authorised drive. |
| 23 | Fine or damage enquiry | Look up the person holding a tank at a timestamp; export evidence and preserve its audit trail. Decided: 12 months, subject to confirmation and operator storage setup. [Owner decisions](../owner-decisions.md) |
| 25 | Two-driver check-in and ETA | Show outbound and inbound status, ETA and last update to the counterpart and scoped organiser. |
| 26 | GPS while on shift | Record consent, collect a position while on shift, refresh every 15 minutes, show stale positions and end sharing on handover. Exercise the intended phone when locked. |
| 27 | Crew status | Quick crew status including Arrived, On the move and Need help; show the assigned organiser the update. |
| 30 | WhatsApp | Pair the dedicated number with WAHA, verify opt-in, poll acknowledgements, and reconcile retries without duplicate sends. Verify sent, delivered and replied on consenting devices. |
| 31 | Automatic reminders | Schedule against the active assignment. Cancel superseded reminders, record acknowledgement and escalate exceptions. |
| 37 | Outreach totals | Calculate period totals, share a run summary and report first-time tefillin separately. |
| 38 | Photos taken by bochrim | Preserve the uploaded original, author and scoped consent. Qualify the physical camera and authorised publication path. |
| 41 | Scannable visitor entry | Show a public visitor form on the second device with an isolated, opaque invitation. Qualify entry through the actual hosting access policy. |
| 44 | Public contacts and staff access | Enforce role and community access; expire and revoke one-use invitations; restrict visitor contact details and private notes. |
| 46 | Receipts and reimbursement | Use member and finance identities for original receipts and private repayment profiles. Preserve one claim total and recorded repayment. Qualify handset camera; a bank transfer is external. |
| 49 | Central data and API | Put shifts, participants and grants in scoped operational storage, independent of practice; handle duplicate and concurrent writes. |
| 50 | Shared public product | Publish an architecture decision and stable versioned API for the existing product. Decided direction: public, on the existing stack. The public rollout still needs its own acceptance. [Owner decisions](../owner-decisions.md) |
| 51 | Worldwide access | Use one set of isolated bindings per community, local timezone, currency and cutoff, readiness monitoring and verified recovery. Qualify before onboarding a real community. |
| 52 | Live pilot acceptance | After fixes run regression, restore and multi-client tests. Obtain physical evidence for GPS, QR, custody, uploads, notifications, expense camera and provider replies. |
| 53 | Automatic WhatsApp pickup reminders | Pair the designated linked-device session and verify recipient opt-in for pickup reminders. Calculate leave-by from a current travel estimate. Supersede old assignments and verify delivery with the app closed. |
| 54 | Crew SOS | Deliver an SOS from an assigned member to an authorised organiser, track acknowledgement and verify the external alert on a separate device. |

## Practice capabilities requiring signed-in acceptance

A green practice test proves only the sample workflow. Confirm matching member access, writes, isolation and any named physical-device outcome before declaring the operational equivalent complete.

| ID | Practice capability | Checkpoint behaviour to exercise |
|---|---|---|
| 01 | Organiser overview | Review all sample tanks, crew assignments, open handovers, low stock, follow-up counts and recent activity. The navigator opens the underlying records. |
| 02 | Four staff perspectives | Switch between organiser, assistant administrator, driver and bochur. The separate visitor form is accessible from a meeting invitation. |
| 04 | Hire agency and preparation tasks | Assign a named owner, tank, responsibility and due date for pickup paperwork, return instructions, speaker testing or supplies. Mark tasks complete. |
| 05 | Issues and escalation | Report a tank or fleet issue such as a shortage or damaged equipment. The organiser can assign ownership and mark it resolved. |
| 07 | Organiser return cutoff | Set a Melbourne date and return-by time before Shabbos. The overview flags shifts ending after it. The organiser supplies the operational cutoff. |
| 08 | Weekly plan | Move between weeks. Create a tank shift with date, pickup time/place, destination, return time/place and crew limit; edit its assignment. |
| 09 | Driver availability and self-selection | Enter multiple availability windows. An approved driver can take an open shift or accept an administrator’s assignment. |
| 10 | Roster clashes | Try overlapping shifts for the same tank, driver or bochur. The roster rejects conflicts and permits adjoining time slots. |
| 11 | Crew numbers | Set the tank’s bochrim limit and seats including the driver. Override the volunteer limit for an individual shift. Join as a passenger or meet the crew on site. |
| 12 | Volunteer standby | A full shift or full seating moves a request to standby. The organiser can accept or decline; approving an extra bochur can raise the shift limit with confirmation. Seated passengers remain within the seat count. |
| 14 | Whole-tank reservations | Reserve an inclusive date range for an organisation. Overlapping reservations of the same tank are refused. Booked organisation names appear on shifts. |
| 17 | Two-driver handover | The outgoing driver releases the keys; the incoming approved driver acknowledges actual receipt. Separate event times and identities remain available with the rostered time and meeting point. |
| 18 | Prior condition or new inspection | The recipient can inspect, enter odometer/fuel/damage, or explicitly accept the displayed prior condition. If there is no prior record, the prototype requires a first inspection. |
| 22 | Final return | The driver records the hire desk/key recipient, timestamp, odometer, fuel level and condition. The next exchange can carry forward the condition record. |
| 24 | Common Google Maps meeting point | Both parties can open directions to the same handover destination. People can use Google Maps’ own trip-sharing feature separately. |
| 28 | Crew communications | Search the active roster by person, role or tank. Everyone, roles and tank crews add their members to the To line, where you can remove individual names. Combined selections reach each person once. Choose separate messages for one-to-one replies or a group conversation for shared replies. |
| 29 | Phone-calendar reminder | Download the handover event with the meeting point, Melbourne time and a 30-minute reminder. Import it into the phone calendar to test delivery. |
| 32 | Stock and equipment catalogues | Edit consumables under Tank stock and reusable gear under Equipment inventory. Track setup and pack-down per shift. Record the consumable stocktake between shifts from shift details. |
| 33 | Stocktake and discrepancy | Confirm the expected quantity or enter the actual count. The movement records the responsible person, time and difference. A mismatch opens an organiser issue. Count at any time in Tank stock. Key receipt also requires confirmation of the on-board quantities, and the counts are retained with the handover. |
| 34 | Restock and transfer | Receive supplies or move a quantity between tanks. Both balances change together in the demo; the destination can receive a new matching item. An incompatible unit or excess quantity is rejected. |
| 35 | Activity and stock in one entry | Record an item distribution once to update the outreach count and reduce the tank balance. Record tefillin or learning as an activity while retaining reusable equipment. |
| 36 | Shift debrief | Enter stop, activity, quantity and optional notes. Review timestamped entries in the shift timeline, including multiple activities at the same stop. |
| 39 | One-time bochur profile | Save name and mobile once and reuse the selected bochur’s profile in later invitations. His own mobile is omitted from the visitor form. |
| 40 | A shared landing page with meeting context | Create a QR invitation bound to the bochur, shift, tank, stop, time and how they met. Name and stop are prefilled; the bochur can correct the stop and select the activity. |
| 42 | Optional follow-up details | Enter a fictional name, select phone/WhatsApp/email and one contact detail, add an optional request and personal note, and consent to contact. A used invitation shows a confirmation. |
| 43 | Central follow-up workflow | On the shared hosted workspace, submissions from tanks are available in the organiser view. Each request defaults to the originating bochur. The organiser can reassign it and the owner can mark it in progress, contacted or closed. A local file keeps this workflow within its browser. |
| 45 | Expense requests | A driver or bochur can request petrol or another expense, identifying the tank, amount, category and purpose. The organiser or finance assistant can pre-approve or decline it. |
| 47 | Finance overview | Use the finance view to see who spent what, amounts awaiting review, approved amounts to pay and amounts marked paid. |
| 48 | Playable artefact | Use the responsive HTML/CSS/JavaScript interface on a phone or desktop and switch roles with the fictional people selector. Reset the sample to try another scenario. |

## Workbook addenda

| ID | Capability | Existing limit or acceptance condition |
|---|---|---|
| X01 | Add and duplicate vehicles | The new tank needs its own identity and number plate. |
| X02 | Map & Dispatch | Pins represent named roster locations. Live tracking is planned under 26. |
| X03 | Fleet Board and Shift Timeline | Management views cover the fleet. A participant timeline follows that person's assignments. |
| X04 | Evening Operations | Uses roster, recorded custody and sample cutoff data. |
| X05 | Bochur skills and suggestions | Frequency comes from stored participant profiles. |
| X06 | Visitor landing-page designer | A design can be used per tank. A physical-device logo upload remains to be verified. |
| X07 | Compact tasks and external assignments | External assignment prepares a draft. The user completes delivery in their chosen app. |
| X08 | Excel, Word, PDF and device share | File export is available to the organiser or assigned owner. Share targets depend on device/browser. |
| X09 | Dynamic recipient line and reply modes | A pending driving licence does not deactivate a participant. This is a Fieldbook inbox feature (28). |
| X10 | Private repayment profile and receipt gallery | Real profiles require authenticated mappings. The camera needs a physical device check (46). |

## Field and provider prerequisites

Use synthetic accounts for automation. Verify two physical fleet phones and a consenting recipient before recording delivery, background GPS, camera or closed-app notification acceptance. OneDrive qualification needs the approved folder and scoped app identity. WhatsApp qualification needs the designated handset, a private WAHA relay on the approved host, participant opt-in and receipt verification. No live payment is part of the reimbursement workflow.

The [handover](HANDOVER.md), [workflow map](../graphs/workflows.md) and [evidence](../validation/EVIDENCE.md) record both the field branch and the earlier deployed checkpoint. Record results per item in the [current pilot report](../validation/FIELD-PILOT.md).
