# Mitzvah Tank Fieldbook

## Signed-in field architecture · 3 December 2026, Melbourne

On `main`, each signed-in member opens a role home. The organiser follows **Fleet → View tank → View shift**. The assigned Driver and Bochur can open the same shift in their own accounts. The Worker checks membership, duties, tank and assignment before reading or changing field records in D1. Private originals use a separately authorised R2 path. The Admin’s `/practice` workspace retains its fictional roster and persona selector. [Signed-in pilot and test evidence](validation/FIELD-PILOT.md)

For WhatsApp, the staff Worker queues eligible reminders in D1. The private Linux relay pulls a job over authenticated HTTPS, rechecks recipient consent and assignment, and uses a dedicated WAHA linked-device session. The local integration exercised the Workers and relay against a simulated device service. The first implementation merged through [PR #1](https://github.com/BAS-More/Mitzvah-Tanks/pull/1) at [main at 923ed1d](https://github.com/BAS-More/Mitzvah-Tanks/commit/923ed1debac84e5aa9da56a00947edbdd5ed165d). The tested follow-up, taken from [999475a](https://github.com/BAS-More/Mitzvah-Tanks/commit/999475a554261a181baf0e12d31af7f30c17b125), merged through PR #2 at [main at 02fd3de](https://github.com/BAS-More/Mitzvah-Tanks/commit/02fd3de17e6be4e282a98698a5e2670c61d68574). The last verified hosted release is private Sites version 33. Deployment of `main`, pairing the dedicated phone and confirming delivery and replies on two handsets remain pending. [PR #2](https://github.com/BAS-More/Mitzvah-Tanks/pull/2) · [WhatsApp acceptance](validation/WHATSAPP-PILOT.md) · [Linux host kit](../ops/waha/README.md)

## Original architecture proposal · 2 December 2026

**Publish one mobile-friendly web application at an HTTPS address.** Drivers, bochrim and organisers open an invitation or scan a QR code in their existing browser. They can add the app to their home screen. A visitor opens the public “Let’s connect” form directly. Android, iPhone and desktop users can all participate without either app store. [Next.js PWA guide](https://nextjs.org/docs/app/guides/progressive-web-apps)

### What the original practice prototype demonstrates

The prototype uses HTML, CSS and JavaScript, sample records, and a role switcher for one Melbourne community. All four staff views operate on the same workspace. The prototype supports a private hosted workspace with a versioned SQLite-compatible D1 store; an offline copy can use browser storage on one device. Use the sync indicator to identify the current mode. External integrations, licence review, notification delivery and media uploads are simulated unless the interface explicitly opens an external app, such as Google Maps. The role switcher is a testing control. Enter sample information only.

### Proposed public application

| Layer | Decision | Purpose |
|---|---|---|
| Web and phone | TypeScript, React and Next.js PWA | A single URL, responsive UI, home-screen access, offline shift card and user-initiated media capture. |
| API | TypeScript, NestJS, versioned REST under /v1 and an OpenAPI contract | One server applies permissions and validates the same rules for every client. The contract also supports future integrations. |
| Central database | PostgreSQL, versioned migrations and organisation-scoped rows | Keep people, assignments, custody, stock, expenses and follow-ups consistent. |
| Identity | Standards-based sign-in using OIDC, server sessions, membership and scoped roles | The head administrator can manage their community. Assistants receive specific duties. Drivers and bochrim see their assignments. |
| Media | Private object storage for sensitive files, OneDrive through Microsoft Graph for inspection media | Store access-controlled file references and upload status in PostgreSQL. A Google Drive adapter can be added when another organisation needs it. |
| Jobs | A small worker using PostgreSQL for scheduled work and a transactional outbox | Generate reminders, cancel superseded jobs on reassignment, retry temporary failures and record delivery outcomes. |

The browser calls the API over HTTPS. The API checks the user's community and role before accepting each change, writes the change and its history in one database transaction, and returns the saved record. The worker handles time-based notifications separately. External-service credentials stay on the server. [NestJS OpenAPI](https://docs.nestjs.com/openapi/introduction) · [PostgreSQL row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)

### How the records fit together

- **Organisation and access.** An organisation owns tanks, memberships, shifts and stock. Use an organisation ID in scoped keys and foreign keys; enforce row-level security with a restricted runtime database role. An organisation booking a tank gets access only to its authorised window and data. Test attempted reads and writes across communities.
- **Roster and keys.** A shift records planned times, volunteer capacity, riding seats, driver and meeting point. Custody records the actual key exchange and both confirmations, recording whether the incoming driver selected a new inspection or accepted an identified previous version. Flag overlaps and enforce one active custodian per tank in a transaction. Retain revisions and corrections.
- **Stock and activity.** Record loading, distribution, adjustment and transfer as movements. One distribution entry updates the activity and stock together. Tefillin occasions change the activity tally only. A transfer updates both tanks atomically. Capture counted discrepancies and the person who confirmed them.
- **Follow-up.** One public form accepts an opaque invitation tied to a bochur and meeting context. Contact details stay out of the QR. Record the requested contact method and permission, then create one assigned follow-up. The admin can reassign it. Use expiring, revocable invitations, submission limits and duplicate handling.
- **Time and money.** Store event times as UTC instants, the local time zone for every organisation, and the organiser's local operating and pre-Shabbos cutoffs. Track an expense's currency, amount in minor units, approver, receipt and reimbursement status. Scope access to finance assistants and the relevant submitter.
- **Connectivity.** Cache the current shift and last sync time. Give eligible queued submissions unique operation IDs so retries apply changes once. Revalidate current assignments, capacity and custody on the server after reconnecting. Mark conflicting records for confirmation. Cached documents containing sensitive details need their own access and expiry rules.

### Integration choices

| Feature | First usable option | Production upgrade |
|---|---|---|
| Handover navigation | The two drivers open the same Google Maps destination. Trip-progress sharing is voluntary inside Maps. | With consented coordinates, calculate both ETAs via the Routes API. Label every position with its update time. End shift sharing at handover. |
| Messaging | Calendar alert plus a prefilled WhatsApp message the user sends. | Server scheduler and opt-in reminder templates through the official WhatsApp Business Platform. OpenWA is an optional pilot on a dedicated number with a second channel. |
| Walkaround | Capture before accepting keys, record known damage and retain a local original. Show “pending upload” separately from “received”. | Store small metadata first and upload original evidence when the driver selects Wi-Fi or authorises mobile data. Resume interrupted uploads, verify remote completion and allow reopening the upload screen. Limit licence files to authorised reviewers. |

A mobile browser can suspend when the screen locks. Use a timestamped last update and a manual crew check-in when the phone stops reporting. An upload can pause until the browser reopens. A 15-minute schedule is an operating target, not guaranteed background tracking. If a community later needs uninterrupted vehicle telemetry, a consented vehicle device can call the same API. [Google Maps URLs](https://developers.google.com/maps/documentation/urls/get-started) · [Google Routes billing](https://developers.google.com/maps/documentation/routes/usage-and-billing) · [Microsoft Graph resumable uploads](https://learn.microsoft.com/en-us/graph/api/driveitem-createuploadsession?view=graph-rest-1.0) · [Browser geolocation](https://www.w3.org/TR/geolocation/)

### Reuse decision

The prototype uses the MIT-licensed node-qrcode encoder. The MIT volunteer-manager project was reviewed at commit 250286f451bd308b89e62d002c25adbffa976a0a. Its FastAPI, SQLAlchemy and Jinja implementation covers places and waitlists; its one-unit equipment checkout per volunteer would need redesign for bulk tank stock, driver custody and outreach QR follow-up. The prototype contains no code from that project. SholomP/Mivtzoim served as route-planning reference only; its repository licence was unconfirmed. OpenWA v0.34.0 was assessed separately: 20 focused gateway and retry checks passed using a simulated WhatsApp connection. A real two-phone send, receipt and reply remain the pilot gate. OpenWA's maintainers disclose account-restriction risk. [QR encoder](https://github.com/soldair/node-qrcode) · [Volunteer manager](https://github.com/osmosBe/volunteer-manager/tree/250286f451bd308b89e62d002c25adbffa976a0a) · [Mivtzoim](https://github.com/SholomP/Mivtzoim) · [OpenWA](https://github.com/rmyndharis/OpenWA)

### Release sequence

1. **Clickable sandbox.** Walk through both driver identities and the bochur, assistant, organiser and visitor experiences with sample data. Agree on labels, permissions, exceptions, the stocktake workflow and which steps are essential on the day.
2. **Controlled Melbourne pilot.** Implement production identity, the relational schema and protected APIs first. Migrate agreed domain rules and fixtures from the prototype; start the pilot with a clean database and authorised records. On two real phones test roster changes, key handover, duplicate stock submission, offline recovery, QR follow-up, notification receipt and resumable upload. Verify backup restore, restricted files and privacy controls before collecting actual licences or media.
3. **Public web launch.** Add community onboarding, tenant isolation tests, delegated roles, retention controls, local calendars/currency, monitoring and support. Roll out community by community at the same public URL. Home-screen installation remains optional. Both app stores can stay outside the entire rollout.

**Hosting and costs.** Prefer existing Linux hosting after checking capacity, backup/restore and service isolation. Plan against the stated AUD 20/month additional hosting ceiling. This decision authorises no new spend. Price traffic, cloud media and optional messaging/API usage with pilot volumes before enabling paid services.
