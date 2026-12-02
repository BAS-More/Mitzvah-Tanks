# Mitzvah Tank Melbourne — feature and acceptance register

**Melbourne review · 3 December 2026 · signed-in branch `field/melbourne-signed-in-operations`**

For the signed-in review, start at Organiser home and select Fleet → View tank → View shift. Open the assigned Driver and Bochur accounts to see that same shift. Local tests use sample accounts. The last documented hosted release is private Sites version 33. Branch rollout and real handset acceptance remain open. The repository’s `docs/validation/FIELD-PILOT.md` records the signed-in results.

**Practice baseline · 2 December 2026 · source revision `27a78b511a15`**

Use the name selector to try the organiser, assistants, drivers and bochrim. Start with Daniel and Eli for the tank handover, then Mendel for Mivtzoim and the visitor invitation. Use fictional contacts, receipts and evidence. The checkboxes are for your acceptance after trying each item. The status beside each box describes the practice baseline unless the item explicitly identifies a signed-in pilot result.

**Working** means the specified fictional workflow runs in the prototype. **Partial** identifies the part implemented and the part outstanding. **Simulated** means the screen demonstrates an action using sample data. **Planned** means the production or pilot feature still needs implementation or operational verification.

## Organiser, assistants and fleet

- [ ] **01 · Working · Organiser overview.** In Needs attention, open a shift missing its driver. These shifts appear before open handovers and low stock. Select an alert to open its record.
- [ ] **02 · Working · Four staff perspectives.** Switch between organiser, assistant administrator, driver and bochur. The separate visitor form is accessible from a meeting invitation.
- [ ] **03 · Partial · Delegated responsibilities.** Assign combinations of hire agency, equipment/speakers, stock/menorahs, drivers, bochrim and finance to assistants. The demo filters several actions by scope. All assistants currently have stock-management capability. Production permissions must apply on the server.
- [ ] **04 · Working · Hire agency and preparation tasks.** Assign a named owner, tank, responsibility and due date for pickup paperwork, return instructions, speaker testing or supplies. Mark tasks complete.
- [ ] **05 · Working · Issues and escalation.** Report a tank or fleet issue such as a shortage or damaged equipment. The organiser can assign ownership and mark it resolved.
- [ ] **06 · Partial · External organisations and supporters.** Reserve a tank for a named organisation. A hire agency, supplier or funder coordination task can be entered as a staff task. Dedicated external logins, donation receipts and sponsor accounting would need a separate scope decision.
- [ ] **07 · Working · Organiser return cutoff.** Set a Melbourne date and return-by time before Shabbos. The overview flags shifts ending after it. The organiser supplies the operational cutoff.

## Weekly roster and assignments

- [ ] **08 · Working · Weekly plan.** Move between weeks. Create a tank shift with date, pickup time/place, destination, return time/place and crew limit; edit its assignment.
- [ ] **09 · Working · Driver availability and self-selection.** Enter multiple availability windows. An approved driver can take an open shift or accept an administrator’s assignment.
- [ ] **10 · Working · Roster clashes.** Try overlapping shifts for the same tank, driver or bochur. The roster rejects conflicts and permits adjoining time slots.
- [ ] **11 · Working · Crew numbers.** Set the tank’s bochrim limit and seats including the driver. Override the volunteer limit for an individual shift. Join as a passenger or meet the crew on site.
- [ ] **12 · Working · Volunteer standby.** A full shift or full seating moves a request to standby. The organiser can accept or decline; approving an extra bochur can raise the shift limit with confirmation. Seated passengers remain within the seat count.
- [ ] **13 · Partial · Driver replacement.** Reassign an eligible driver, see the new acceptance requirement and update a pending handover. Drivers can record availability. A dedicated driver standby offer, cancellation and escalation flow remains open.
- [ ] **14 · Working · Whole-tank reservations.** Reserve an inclusive date range for an organisation. Overlapping reservations of the same tank are refused. Booked organisation names appear on shifts.
- [ ] **15 · Partial · Offline shift cards.** Signed-in drivers and bochurim can opt in to save a minimal shift card with a device passphrase. Unlock it offline to see the last sync time and queue acceptance or withdrawal. Reconnect with the same account to confirm the action. A stale assignment remains visible for review and discard. Test reconnect and conflicts on the two pilot phones.

## Drivers, condition and custody

- [ ] **16 · Partial · Driver registration and approval.** Edit a sample driver’s name and phone, attach a sample licence record and approve them as organiser. Actual licence capture, identity checks, restricted document storage and hire-agency eligibility verification still need implementation.
- [ ] **17 · Working · Two-driver handover.** The outgoing driver releases the keys; the incoming approved driver acknowledges actual receipt. Separate event times and identities remain available with the rostered time and meeting point.
- [ ] **18 · Working · Prior condition or new inspection.** The incoming driver can read the previous condition, tick the acceptance and confirm key receipt without a new video. A first inspection or a new walkaround requires an odometer reading, fuel level, condition notes and a clip.
- [ ] **19 · Partial · Responsibility and disputed damage.** The record preserves the acceptance choice, recorded condition and time of custody. An issue can record a disagreement. A formal dispute decision, a full signed evidence history and any allocation of financial or legal liability remain outside the demo.
- [ ] **20 · Partial · Walkaround video.** For a new inspection, record one full lap with a supported phone camera or choose an MP4, MOV or WebM file up to 40 MB. Upload the video, then confirm receipt separately to link it to the hosted handover. Replay it from the handover card. Verify capture and playback on the fleet’s phones.
- [ ] **21 · Planned · Low-data OneDrive upload.** Add a Wi-Fi preference, resumable transfer and a OneDrive connection. The hosted prototype keeps the original video in private storage.
- [ ] **22 · Working · Final return.** The driver records the hire desk/key recipient, timestamp, odometer, fuel level and condition. The next exchange can carry forward the condition record.
- [ ] **23 · Partial · Fine or damage enquiry.** Use the actual key-release, receipt and return records to review who held the vehicle. A time-based lookup, export for the hire company and protected audit retention remain to add.

## Maps, messages and reminders

- [ ] **24 · Working · Common Google Maps meeting point.** Both parties can open directions to the same handover destination. People can use Google Maps’ own trip-sharing feature separately.
- [ ] **25 · Simulated · Two-driver check-in and ETA.** Outgoing and incoming drivers enter a sample place, ETA and status such as On my way, Waiting here, Running late or Need help. Their counterpart and organiser can see the updates and timestamps.
- [ ] **26 · Planned · GPS while on shift.** Obtain the driver’s permission at pickup, aim for a position every 15 minutes, and end sharing on handover. The demo labels sample positions older than 15 minutes as overdue. It does not read GPS, calculate travel time, run behind a locked phone or draw a live fleet map. Qualify the chosen phone or tank-mounted device.
- [ ] **27 · Partial · Crew status.** Drivers can post check-ins and bochrim can report by direct message. Implement quick Arrived/On the move/Need help operations updates for assigned bochrim, including alerting the organiser.
- [ ] **54 · Partial · Crew SOS.** In practice, record an SOS and review it in Tasks & issues. In the signed-in pilot, a sample crew member raised Need help and the opted-in organiser acknowledged the alert through a simulated WhatsApp device. Confirm notification and acknowledgement on separate physical phones.
- [ ] **28 · Working · Crew communications.** Search the active roster by person, role or tank. Everyone, roles and tank crews add their members to the To line, where you can remove individual names. Combined selections reach each person once. Choose separate messages for one-to-one replies or a group conversation for shared replies.
- [ ] **29 · Working · Phone-calendar reminder.** Download the handover event with the meeting point, Melbourne time and a 30-minute reminder. Import it into the phone calendar to test delivery.
- [ ] **30 · Partial · WhatsApp.** The practice handover opens a message draft. Earlier OpenWA checks used a simulated connection. The signed-in field pilot uses WAHA with a private relay. Local tests exercised consent, delivery receipts, quoted replies and restart recovery. Pair the dedicated number and verify the exchange on consenting test phones.
- [ ] **31 · Planned · Automatic reminders.** Schedule notifications against the current assignment, cancel superseded jobs, notify both parties of a change, wait for acceptance and escalate unanswered or late handovers. A previously downloaded calendar file cannot update itself.
- [ ] **53 · Partial · Automatic WhatsApp pickup reminders.** The signed-in pilot queues a reminder for a verified, opted-in recipient and checks the current assignment before sending. Locally tested content includes tank, pickup point, shift time, member-entered driving estimate, leave-by time and directions. Automatic travel-time estimates remain open. Check delivery on a real phone with the Fieldbook closed.

## Mivtzoim, stock and media

- [ ] **32 · Working · Stock and equipment catalogues.** Edit consumables under Tank stock and reusable gear under Equipment inventory. Track setup and pack-down per shift. Record the consumable stocktake between shifts from shift details.
- [ ] **33 · Working · Stocktake and discrepancy.** Confirm the expected quantity or enter the actual count. The movement records the responsible person, time and difference. A mismatch opens an organiser issue. Count at any time in Tank stock. Key receipt also requires confirmation of the on-board quantities, and the counts are retained with the handover.
- [ ] **34 · Working · Restock and transfer.** Receive supplies or move a quantity between tanks. Both balances change together in the demo; the destination can receive a new matching item. An incompatible unit or excess quantity is rejected.
- [ ] **35 · Working · Activity and stock in one entry.** Record an item distribution once to update the outreach count and reduce the tank balance. Record tefillin or learning as an activity while retaining reusable equipment.
- [ ] **36 · Working · Shift debrief.** Enter stop, activity, quantity and optional notes. Review timestamped entries in the shift timeline, including multiple activities at the same stop.
- [ ] **37 · Partial · Outreach totals.** The shift timeline shows individual activity quantities. Dedicated period totals, a shareable run summary and a first-time-tefillin subset remain possible reporting additions.
- [ ] **38 · Partial · Photos taken by bochrim.** Attach a sample image or use a supported device’s image picker/camera. The demo saves a small preview, caption, shift/tank, time and team-only/publication-permitted label. Original media, individual consent records and publication controls remain pilot work.

## Let’s connect

- [ ] **39 · Working · One-time bochur profile.** Save name and mobile once and reuse the selected bochur’s profile in later invitations. His own mobile is omitted from the visitor form.
- [ ] **40 · Working · A shared landing page with meeting context.** Create a QR invitation bound to the bochur, shift, tank, stop, time and how they met. Name and stop are prefilled; the bochur can correct the stop and select the activity.
- [ ] **41 · Partial · Scannable visitor entry.** The hosted prototype produces an actual QR code with an opaque invitation ID; its private-site access rules still apply. The standalone HTML previews the form on the same device. An isolated public submission endpoint is required before general visitor use.
- [ ] **42 · Working · Optional follow-up details.** Enter a fictional name, select phone/WhatsApp/email and one contact detail, add an optional request and personal note, and consent to contact. A used invitation shows a confirmation.
- [ ] **43 · Working · Central follow-up workflow.** On the shared hosted workspace, submissions from tanks are available in the organiser view. Each request defaults to the originating bochur. The organiser can reassign it and the owner can mark it in progress, contacted or closed. A local file keeps this workflow within its browser.
- [ ] **44 · Planned · Public contacts and staff access.** Enforce individual staff sign-in, organisation boundaries and server-side access rules. Give each visitor access only to their form, make invitations expirable/revocable and protect private notes and contact information.

## Spending and receipts

- [ ] **45 · Working · Expense requests.** A driver or bochur can request petrol or another expense, identifying the tank, amount, category and purpose. The organiser or finance assistant can pre-approve or decline it.
- [ ] **46 · Partial · Receipts and reimbursement.** All participant roles can attach multiple receipt photos to a claim with one total amount and purpose, reuse saved repayment details, and track the claim through review and recorded repayment. The walkthrough uses fictional bank details. Verify physical phone capture and provision authenticated participant and finance identities before live use.
- [ ] **47 · Working · Finance overview.** Use the finance view to see who spent what, amounts awaiting review, approved amounts to pay and amounts marked paid.

## Architecture and public rollout

- [ ] **48 · Working · Playable artefact.** Use the responsive HTML/CSS/JavaScript interface on a phone or desktop and switch roles with the fictional people selector. Reset the sample to try another scenario.
- [ ] **49 · Partial · Central data and API.** The hosted build includes a Cloudflare Worker and a version-checked D1 demo record. The save indicator distinguishes shared and local operation. The single fictional snapshot, role switcher and local fallback are prototype mechanisms.
- [ ] **50 · Planned · Shared public product.** Build an HTTPS progressive web app with TypeScript, React and Next.js. Use NestJS, a versioned REST API and PostgreSQL for shared domain records and per-community permissions. The same API can serve future mobile clients.
- [ ] **51 · Planned · Worldwide access.** Provide organisation onboarding, local dates, currencies, operating cutoffs, isolated records, support, monitoring and backup recovery. A community can first use the web app by link or home-screen shortcut. Native app-store packages can be a later decision.
- [ ] **52 · Planned · Live pilot acceptance.** With synthetic data first, exercise two actual phones, driver replacement, real receipt/reply, locked-screen location behaviour, private licence access, visitor QR isolation, interrupted media upload, duplicate stock submission and restore from backup before daily operational use.

## First review route

1. As organiser, change a shift, allocate a task and reserve a tank for a date range.
2. As Daniel, release Tank 01. As Eli, compare the condition or record an inspection, receive the keys and try the sample upload, Maps directions and calendar export.
3. As Mendel, distribute kits, count the remaining stock, record tefillin and create an invitation. Submit one fictional follow-up in the visitor form.
4. As organiser, reassign the follow-up, resolve an inventory discrepancy and follow a petrol reimbursement through approval. Record any differences between the screens and the team’s real process against the numbered items.
