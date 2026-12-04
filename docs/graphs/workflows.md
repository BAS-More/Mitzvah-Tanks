# Melbourne roles and field workflows

## Signed-in workflows

The first implementation merged in [PR #1](https://github.com/BAS-More/Mitzvah-Tanks/pull/1) at [main at 923ed1d](https://github.com/BAS-More/Mitzvah-Tanks/commit/923ed1debac84e5aa9da56a00947edbdd5ed165d). This map includes the follow-up merged in [PR #2](https://github.com/BAS-More/Mitzvah-Tanks/pull/2) at [main at 02fd3de](https://github.com/BAS-More/Mitzvah-Tanks/commit/02fd3de17e6be4e282a98698a5e2670c61d68574), as tested at [999475a](https://github.com/BAS-More/Mitzvah-Tanks/commit/999475a554261a181baf0e12d31af7f30c17b125).

One field shift links actual member IDs for the appointed organiser, driver and bochur. The [Caulfield fixture](../../qa-support/accounts/field_fleet_ui.py) uses separate account contexts for Ari, Daniel and Mendel. The organiser follows **Fleet → View tank → View shift**. Both participants open **View shift** from their own homes. Their acceptance changes the record on the organiser’s screen. [Video and interactive kit](../artifacts/signed-in-shift/README.md) · [Walkthrough and acceptance register](../validation/FIELD-PILOT.md)

```mermaid
flowchart TD
    Fleet["Organiser schedules shift and assigns crew"] --> Driver["Driver accepts driving shift"]
    Fleet --> Bochur["Bochur accepts riding assignment"]
    Driver --> Custody["Inspect or accept prior report and receive keys"]
    Driver --> Cover["Release assignment and request eligible cover"]
    Cover --> Replace["Replacement accepts"]
    Bochur --> Outreach["Issue a single-use visitor invitation"]
    Outreach --> Consent["Visitor chooses contact and gives consent"]
    Consent --> Follow["Assigned owner handles follow-up"]
```

- A qualified driver can record an inspection, accept the displayed prior condition and complete a dated release or final return. New inspections retain an original recording. The organiser can resolve a stock discrepancy or review disputed damage. [Custody and evidence](../validation/CUSTODY.md)
- The organiser sees a member’s **Need help** status and can acknowledge it. A real WAHA alert also needs a linked phone, approved host, verified recipient and opt-in. [Delivery qualification](../validation/WHATSAPP-PILOT.md)
- Opening **Admin → Practice** or the guided tour switches to its separate fictional people and shift records. The diagrams below preserve that earlier workspace.

### Pickup, help and recovery

```mermaid
flowchart TD
    Verified["Participant verifies number and consent"] --> Pickup["Due pickup reminder"]
    Crew["Assigned crew raises Need help"] --> Help["Eligible organiser alert"]
    Pickup --> Relay["Private relay checks current eligibility"]
    Help --> Relay
    Relay --> Linked["Paired host submits through WAHA"]
    Linked --> Receipt["Receipt or quoted ACK is reconciled"]
    Linked --> Uncertain["Interrupted handoff"]
    Uncertain --> Journal["Recover existing message ID or record unknown"]
```

On the private host, the relay reports its session state while sending is disabled. **Admin → WhatsApp reminders → Delivery setup and queue** displays the most recent server-timed check-in. Sixty seconds without a fresh check-in marks the host offline. The [loopback integration](../validation/field-waha-e2e.py) drove the actual Workers and relay against a synthetic WAHA endpoint through a disconnect and reconnection. A field operator must still pair the dedicated handset and verify delivery and replies from the intended recipients. [Physical pilot](../validation/WHATSAPP-PILOT.md)

## Historical version-33 workflows

These maps describe the application source at `e35e226c81f23054bdc39c5a05e6cf82bca66e97`. Use them to decide which account, route and test records a change affects. The field workflows below run in an Admin’s practice workspace using sample people. A real signed-in member has a separate account home.

## Phone and email sign-in

This workflow is in [PR #10](https://github.com/BAS-More/Mitzvah-Tanks/pull/10) and is merged; hosted sign-in is NOT YET VERIFIED. The rules and limits are in the [community runbook](../community-operations.md#publishing-phone-and-email-sign-in).

```mermaid
flowchart TD
    Start["Enter phone or email"] --> Code["Enter the six-digit code"]
    Invite["Open an invitation link"] --> Code
    Code --> Home["Role home"]
    Home -->|Admin change| Check{"Extra check needed?"}
    Check -->|No| Change["Change is saved"]
    Check -->|Yes| Second["Code to the other contact"]
    Second --> Change
    Second -->|Active Admin and WhatsApp is out| Email["Code to own verified email"]
    Email --> Change
    Email -.->|Not allowed| Own["Change own contacts"]
    Home -->|Admin lost one contact| Lost["Code on the remaining contact starts a request"]
    Lost --> Wait["24-hour wait, other Admins emailed"]
    Wait --> Complete["Code on the remaining and the new contact"]
    Wait -->|Any Admin, or a code on the lost contact| Cancel["Request cancelled"]
    Complete --> Home
```

## From account to workspace

```mermaid
flowchart TD
    Member["Signed-in member"] --> Request["Request access"]
    Admin["Active Admin"] --> Invite["Create an email-bound crew invitation"]
    Member --> Redeem["Redeem invitation at /join"]
    Invite --> Redeem
    Request --> Assign["Admin approves a position"]
    Assign --> Home["Home for the assigned base role"]
    Redeem --> Home
    Home -->|Admin| Settings["Manage members, positions and invitations"]
    Home -->|Admin| Practice["Open the practice workspace"]
    Home -->|Organiser, Driver or Bochur| Profile["View member profile and role home"]
```

The Worker checks the member’s status and resolves the assigned position before serving a role home. Built-in account roles are `admin`, `organiser`, `driver` and `bochur`. Practice uses `assistant` for the delegated organiser. Changing the practice persona changes which sample tools are shown. Only active Admins may open hosted practice. [Worker routes](../../worker/entry.js) · [Membership](../../worker/members.mjs) · [Position grants](../../worker/positions.mjs) · [Invitation redemption](../../worker/member-invites.mjs) · [Role homes](../../app/account.html)

## From weekly roster to custody

```mermaid
flowchart TD
    Shift["Organiser schedules a tank shift"] --> Driver["Approved driver claims or is assigned"]
    Shift --> Crew["Bochur requests to ride or meet on site"]
    Crew -->|At capacity| Standby["Organiser reviews standby request"]
    Driver --> Release["Outgoing driver or hire desk releases keys"]
    Release --> Review["Incoming driver reviews recorded condition"]
    Review --> Inspect["Record a new inspection"]
    Review -->|Previous condition exists| Accept["Accept recorded condition"]
    Inspect --> Receive["Upload clip, confirm stock and receive keys"]
    Accept --> Receive
    Receive --> Return["Record hire-desk return or plan next handover"]
```

The roster checks approved drivers, conflicting shifts, booking periods, crew capacity and passenger seats. Shift details carry pickup, scheduled destination and return information. Crew who meet on site do not occupy a passenger seat. A transfer records key release and receipt separately. The current receipt form requires video in both condition modes. An earlier requested workflow allowed accepting without a walkaround. Confirm which behaviour should govern the field pilot before changing this control. [Roster](../../app/roster.js) · [Handover and licence flow](../../app/driver.js) · [Media handler](../../worker/api.mjs)

## Field actions and records

| Who in practice | Action | Result and owner |
| --- | --- | --- |
| Admin | Select a tank, shift, handover or stock alert from dispatch. | The selected record opens with its next action. The dispatch view currently sorts handover alerts ahead of uncovered shifts and stock. The reviewed canvas puts uncovered shifts first. [Dispatch](../../app/dispatch.js) · [Canvas](https://p.superdesign.dev/draft/dc151046-1ee2-4820-b6d8-1a74e1d158c9) |
| Delegated organiser | Manage work within assigned areas such as drivers, bochrim, equipment, stock or finance. | Role home links to duties and outstanding work. Task ownership and scope determine which records are visible. [Role home](../../app/role-home.js) · [Operations](../../app/ops.js) |
| Driver or rostered crew | Count stock and complete equipment checks. | Counts and movements remain attached to the tank or shift and appear in later reviews. [Stock](../../app/crew.js) · [Equipment](../../app/equipment.js) |
| Bochur | Log mivtzoim, quantities, shift notes and a photo with its sharing choice. | Distributing an item changes stock. Other outreach counts remain activity records. [Crew and stock](../../app/crew.js) |
| Bochur and visitor | Create a Let’s connect QR for a shift, person, stop and meeting type. Visitor enters a preferred channel, optional notes and consent. | The sample follow-up retains its source and owner. An organiser can reassign it. This visitor path runs in practice. The `/join` route above handles staff onboarding. [Visitor flow](../../app/crew.js) · [Form designs](../../app/visitor-templates.js) · [Exports](../../app/follow-up-export.js) |
| Crew and organisers | Send team messages or raise a crew SOS. | Messages resolve to selected participants. SOS creates an organiser-visible issue. The walkthrough isolates its sample alerts. [Messages](../../app/crew-messages.js) · [SOS](../../app/sos.js) |
| Claimant and finance reviewer | Request pre-approval, submit a receipt, approve or decline, and record reimbursement. | Claim state, photos and payment records progress separately. Marking paid records a payment made elsewhere. [Claim workflow](../../app/ops.js) · [Receipt photos](../../app/expense-media.js) |

See [runtime and integrations](architecture.md) for the data boundaries behind these flows.
