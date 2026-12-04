# Runtime, storage and integration memory

## Signed-in field architecture

The first implementation merged in [PR #1](https://github.com/BAS-More/Mitzvah-Tanks/pull/1) at [main at 923ed1d](https://github.com/BAS-More/Mitzvah-Tanks/commit/923ed1debac84e5aa9da56a00947edbdd5ed165d). This map includes the follow-up merged in [PR #2](https://github.com/BAS-More/Mitzvah-Tanks/pull/2) at [main at 02fd3de](https://github.com/BAS-More/Mitzvah-Tanks/commit/02fd3de17e6be4e282a98698a5e2670c61d68574), as tested at [999475a](https://github.com/BAS-More/Mitzvah-Tanks/commit/999475a554261a181baf0e12d31af7f30c17b125). Later merges: [PR #8](https://github.com/BAS-More/Mitzvah-Tanks/pull/8) lets schedulers edit a shift, and [PR #9](https://github.com/BAS-More/Mitzvah-Tanks/pull/9) lets the relay and minute jobs reach a private ChatGPT Site. Both are on [main at a0bf6eb](https://github.com/BAS-More/Mitzvah-Tanks/commit/a0bf6ebfe8aac48855e0fccc700ff85779c3ce83).

The staff home resolves membership and position grants, then serves relational field records for the tank and shift. `/api/v1/field/` is the versioned surface. `/api/v1/community` exposes public community settings and `/api/v1/health` reports readiness. A community has its own staff identity boundary, D1 database and private object bucket. [Community configuration and recovery](../community-operations.md) · [Implementation and acceptance register](../validation/FIELD-PILOT.md)

```mermaid
flowchart TD
    Staff["Signed-in staff home"] --> API["Field API and member grants"]
    API --> DB["Community D1"]
    API --> Objects["Private receipt, licence, photo and video originals"]
    Guest["Visitor-only Worker"] --> DB
    DB --> Archive["Scheduled walkaround archive"]
    Objects --> Archive
    Archive --> Graph["Authorised OneDrive folder"]
    Relay["Private WAHA relay and paired host"] --> Jobs["Validated delivery jobs and receipts"]
    Jobs --> DB
```

| Surface | Source and boundary |
| --- | --- |
| Roster, custody, shift status, stock, outreach, finance | Staff actions resolve the signed-in member, role grants and allowed tank/assignment. Writes use field tables. [Roster](../../worker/field-roster.mjs) · [Custody](../../worker/field-custody.mjs) · [Status](../../worker/field-status.mjs) · [Fleet](../../worker/field-fleet.mjs) · [Outreach](../../worker/field-outreach.mjs) · [Media and finance](../../worker/field-media.mjs) |
| Anonymous visitor | A separate deployable entry serves the opaque invitation form and submission. It shares the relevant community database and exposes no staff routes. [Visitor Worker](../../worker/field-visitor.mjs) |
| Offline shift cards | The volunteer explicitly saves a minimal encrypted device copy. Reconnect authenticates the member before replay. [Offline client](../../app/field-offline.js) |
| Provider jobs | The scheduler can advance a verified-original walkaround archive. The private WAHA machine relay checks the recipient, assignment and delivery state. The approved operator provisions and qualifies both. [OneDrive](../field-media-archive.md) · [WAHA](../validation/WHATSAPP-PILOT.md) |
| Practice and historical packaging | The Admin sample workspace and earlier self-contained review package use a separate fictional roster. The proposed Next.js/NestJS/PostgreSQL stack remains a separate architectural decision. [Signed-in review package and recording](../artifacts/signed-in-shift/README.md) · [Historical artifacts](../artifacts/README.md) · [Proposal](../Mitzvah_Tank_Architecture.md) |

### Linked-device host and recovery boundary

The private Linux host stores the WAHA linked session and the relay’s SQLite journal. Its outbound authenticated requests reach a machine-only HTTPS Worker bound to the community D1 database. The relay checks identity, permissions, consent and job eligibility before a send. A separate heartbeat reports the current session state to D1 even when sending is disabled. The Worker timestamps the most recent report and only the Admin setup view exposes it. [Machine Worker](../../worker/field-whatsapp-relay.mjs) · [Host recovery](../../ops/waha/README.md)

```mermaid
flowchart TD
    Host["WAHA host and relay journal"] -->|Session heartbeat| Machine["Private machine Worker"]
    Host -->|Job claim and receipt| Machine
    Machine --> State["Community D1"]
    State --> Admin["Admin setup and latest check-in"]
    State --> Staff["Member reminder and help status"]
```

The [local integration](../validation/field-waha-e2e.py) uses both application Workers and the production Python relay. The WAHA device API is synthetic. Production recovery requires a matched D1/R2 snapshot, archived encryption key, linked-session volume and matching private journal. Restore into isolation, verify original bytes and role access, and resume one relay after checking the paired identity. [Data recovery](../community-operations.md) · [Pilot and host inputs](../validation/WHATSAPP-PILOT.md)

### Phone and email sign-in

Sign-in sets a session cookie (`__Host-mt_session`) after a six-digit code. The code goes by email or WhatsApp. `worker/auth.mjs` holds the contacts, codes, sessions and `/api/auth/*` routes. On each request, `accountIdentity` in `worker/members.mjs` reads the session and checks that the member is still active. Identity no longer comes from a platform header. `REIMBURSEMENT_MEMBERS` is now keyed by member id, and an entry with an old key gives practice mode without an error. Server and screens are merged, and hosted sign-in is NOT YET VERIFIED. They include replacing a lost Admin contact, with screens on My account, the Admin home and the member list. Real email, invitation, screen and WhatsApp behaviour is NOT YET VERIFIED. [Auth module](../../worker/auth.mjs) · [Members](../../worker/members.mjs)

```mermaid
flowchart LR
    Person["Phone or email at sign-in"] --> Auth["worker/auth.mjs: codes, sessions, limits"]
    Auth -->|Email code and notices| Resend["Resend"]
    Auth -->|WhatsApp code job| Queue["D1 code queue"]
    Relay["Linux WAHA relay"] -->|Claims with the sign-in token| Queue
    Relay -->|Check-in with the reminder token| Beat["field_wa_heartbeat"]
    Beat -->|Offer phone codes or treat WhatsApp as out| Auth
    Jobs["Minute jobs: signin and recovery"] --> Auth
    Auth --> D1["D1 tables from migration 0012"]
    Auth --> Identity["accountIdentity in worker/members.mjs"]
```

### Encrypted backup

Merged in [PR #13](https://github.com/BAS-More/Mitzvah-Tanks/pull/13) and [PR #14](https://github.com/BAS-More/Mitzvah-Tanks/pull/14), and published on the new Site without its settings. Backup and restore are tested on local sites only. The site encrypts each piece to a public key, so Drive and the PC hold nothing readable without the unlocking key. [Worker](../../worker/backup.mjs) · [PC tool](../../ops/backup/backup.py) · [Design](../superpowers/specs/2026-12-04-drive-backup-design.md) · [Setup and limits](../community-operations.md#encrypted-backup-to-google-drive)

```mermaid
flowchart LR
    DB["Community D1"] --> Export["/api/v1/backup: encrypted pieces"]
    Objects["Private object bucket"] --> Export
    Export --> PC["PC tool: checks, fingerprints, alerts"]
    PC --> Drive["Google Drive folder: encrypted copies"]
    Drive --> Restore["PC tool with the unlocking key"]
    Restore --> Empty["/api/v1/restore: a new, empty site only"]
```

## Historical version-33 runtime

Source checkpoint `e35e226c81f23054bdc39c5a05e6cf82bca66e97`. Each solid edge below represents a path in the checked-in source. The table below distinguishes the current implementation from proposed production services. Runtime checks and deployment evidence belong to the handover for the revision being reviewed.

```mermaid
flowchart TD
    Browser["Browser or installed web shortcut"] --> Router["Sites Worker router"]
    Router --> Accounts["Member, position and crew-invitation APIs"]
    Router -->|Active Admin| Practice["Practice workspace and sample APIs"]
    Accounts --> D1["D1: membership tables and versioned demo workspace"]
    Practice --> D1
    Practice --> Object["R2: walkaround video and receipt images"]
    Router -->|Active member| Profile["Reimbursement profile handler"]
    Profile -->|Explicit identity mapping| Object
    Practice --> Cache["Browser cache of sample state"]
    Portable["Downloaded Fieldbook"] --> Cache
```

- The client is HTML, CSS and JavaScript. The Node build assembles the Worker bundle, portable Fieldbook, a guided tour and a review checklist. The tour runs an isolated practice frame. The service worker shows a reconnect screen on navigation failure. [Build](../../scripts/build.mjs) · [Tour builder](../../scripts/tour/build.mjs) · [Service worker](../../worker/sw.js)
- D1 holds members, positions, invitations and one versioned sample workspace. A normal sample update uses the expected version. The browser handles conflicting writes and keeps a device copy. This snapshot contains the sample roster, custody, stock, messages and visitor follow-ups. [Schema](../../db/schema.ts) · [Migrations](../../drizzle) · [State and refresh](../../app/core.js) · [Worker API](../../worker/api.mjs)
- The hosted Worker expects bindings `DB` and `BUCKET`. Membership uses the platform’s trusted identity and an optional `FIELD_INITIAL_ADMIN_ID` bootstrap value in version 33. The sign-in branch replaces that value with `FIELD_INITIAL_ADMIN_EMAIL`, which `worker/auth.mjs` reads while no Admin has ever existed. Bank profile access additionally uses an explicit `REIMBURSEMENT_MEMBERS` identity mapping. The shared claim holds a reference or summary and the private profile sits separately in object storage. [Hosting manifest](../../.openai/hosting.json) · [Membership](../../worker/members.mjs) · [Private profiles](../../worker/reimbursement-profile.mjs)

## External services and delivery state

| Area | Implemented in this source | Outstanding or proposed |
| --- | --- | --- |
| Maps and handover locations | Pre-mapped scheduled stops, Google Maps directions links, one-off sample location/ETA with consent. | Driver-device GPS, 15-minute refresh and dependable pairing of both drivers during handoff. [Dispatch map](../../app/dispatch.js) · [Driver tools](../../app/driver.js) |
| WhatsApp and reminders | Handover reminder text, calendar export, invite sharing via WhatsApp or email composers, and separate internal crew conversations. | Automatic delivery, delivery status and live handset verification. Architecture notes record simulated OpenWA checks. [Reminders](../../app/driver.js) · [Invite sharing](../../app/account-invites.js) · [Integration proposal](../../app/architecture.html) |
| Walkaround and licence | Hosted Admin practice can upload a walkaround clip up to 40 MiB to R2 before key receipt. Licence capture uses sample data and keeps selected photos in the current tab. | Production licence storage with access controls, resumable low-data/background uploads and any Drive/OneDrive integration. [Driver tools](../../app/driver.js) · [Binary storage](../../worker/api.mjs) |
| Public outreach | A practice QR resolves to a sample visitor form that captures context, consent and a follow-up owner. | An independently accessible public endpoint and a two-phone submission checked with real member access rules. [Visitor flow](../../app/crew.js) · [Route gates](../../worker/entry.js) |
| City rollout | Melbourne timezone, hardcoded Melbourne identity and one sample workspace. The source includes a production architecture proposal. | Tenant-scoped records, independent city configuration, production API and the proposed TypeScript/React/Next.js, NestJS and PostgreSQL stack. [Interface](../../app/core.js) · [Proposed architecture](../../app/architecture.html) |

## How to interpret the evidence

The repository contains a build command, development preview, 19 tour steps and a manual review checklist. At the source checkpoint, the package defines no `test` script and the tracked tree has no CI workflow. The local preview supplies a SQLite-backed D1 adapter and can synthesize an Admin only on loopback. It provides no `BUCKET` binding. A successful preview of roster data therefore does not establish hosted video or receipt storage. [Package commands](../../package.json) · [Local preview](../../scripts/preview.mjs) · [Tour steps](../../scripts/tour/steps.json) · [Checklist](../../app/checklist.md)

The [Superdesign draft](https://p.superdesign.dev/draft/dc151046-1ee2-4820-b6d8-1a74e1d158c9) records an organiser dashboard design. Its browser checks concerned draft interactions. For source behaviour use the Worker routes and feature modules above. See the [role and workflow map](workflows.md) for the effect on each user.
