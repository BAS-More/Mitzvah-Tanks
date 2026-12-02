# Melbourne custody and evidence

The signed-in Driver opens **My driving shifts → View shift → Tank keys and condition**. Each action uses the approved member identity and the current shift assignment. An authorised Organiser opens the same shift through **Fleet → View tank → View shift**. Admin practice has its own fictional state.

## Key receipt and return

1. For a tank’s first pickup, the assigned driver accepts the shift, records the condition, odometer and fuel, and uploads the original walkaround. The driver checks every on-board stock quantity and confirms physical receipt of the keys. Video capture time can be supplied when known. Upload completion and key receipt have separate timestamps.
2. For a change of driver, the outgoing driver confirms physical release. The incoming driver reviews the previous report. They can explicitly accept that report without filming again, or record a new inspection with its own verified original. A change to the prior report or the stock catalogue requires another review. Duplicate submissions preserve the original receipt and count each item once.
3. For a final return, choose **Return keys to hire desk**. Enter the key recipient, odometer and fuel. Confirm the existing condition still matches, or record the new condition and its original walkaround. The return ends driver custody. The next driver can review the recorded return and explicitly accept it.
4. An operator can review a difference under **Stock, partners and driver cover → Tank stock → Shift stock history**. The count, operator review and original receipt remain on record.

## Lookup and disputed condition

Open **Custody history and time lookup** on a shift. Times use the configured community time zone. A repeated local hour requires choosing its first or second occurrence. A receipt starts the driver’s interval, and a release ends it. The lookup distinguishes a named hire-desk recipient, a gap between drivers and a time before the first receipt.

A discrepancy entered at receipt opens a dispute. The driver or authorised reviewer can also use **Raise a dispute** afterwards. A reviewer with handover write and condition read access records an outcome and a reason. The saved event identifies the signed-in reviewer, server time and cited original. Decisions and hold changes append to the case history. An operator can place or lift an evidence hold with a reason. These records support an enquiry. A financial or legal decision requires a separate process.

**Download transfer evidence ZIP** retrieves the manifest and private originals for that transfer. The browser checks each original against its recorded SHA-256 before creating the ZIP. If a file is unavailable or a digest differs, the download stops. **Download tank history JSON** includes transfers, returns, disputed-condition decisions, hold events and references to the private originals. Export links require a current authorised account.

## Operator settings and storage

| Item | Operation |
| --- | --- |
| `DB` | The application stores membership, roster and audit records in D1. Apply the ordered repository migrations, including custody, field media and fleet stock, before enabling these operations. |
| `BUCKET` | The media service retains the original private walkaround. Custody evidence pins both the original ID and digest. The accepting driver can use the prior report without another upload. |
| `FIELD_CUSTODY_RETENTION_POLICY` | Optional operator-supplied retention wording shown with the case and included in exports. The operator determines the applicable period and configures the organisation’s storage lifecycle and backup processes. The application retains audit rows after a hold is lifted. |
| `FIELD_TIME_ZONE` | The lookup interprets entered times in this IANA zone. Absolute event timestamps are stored in UTC. Melbourne uses `Australia/Melbourne` by default. |

## Signed-in API

All routes below are relative to `/api/v1/field/custody`. The unversioned `/api/field/custody` alias serves the same handlers.

| Operation | Route | Result |
| --- | --- | --- |
| Open a shift | `GET ?shift=<shiftId>` | Visible receipt, relevant prior condition, current stock snapshot and permitted actions |
| Record key receipt | `POST /receive` | Verified inspection or explicit acceptance of the exact prior report, confirmed stock and a server-timed receipt |
| Release keys | `POST /release` | Authenticated outgoing driver and time of release |
| Record hire-desk return | `POST /return` | Key recipient, odometer, fuel, condition, evidence and return time |
| Look up custody | `GET /history?tank=<tankId>&at=<zoned timestamp>` | Recorded holder or key-release interval and paginated transfer history |
| Read/write case history | `GET /events?shift=<shiftId>` and `POST /events` | Disputes, reviewer decisions, evidence holds and their current states |
| Export a manifest | `GET /export?shift=<shiftId>` or `GET /export?tank=<tankId>` | Authorised snapshot and original media references |

## Verification

On 3 December 2026 AEDT, the integrated browser pilot exercised the built Worker with three synthetic signed-in accounts, SQLite, and a process-local replacement for private object storage. Daniel received the tank after a new inspection and a count of eight kits against ten expected. He released the keys. Eli accepted Daniel’s condition without a new video and returned the keys to a named hire desk. The next driver saw the new odometer and fuel values. Ari recorded a dispute decision and hold, reconciled the stock difference, and downloaded a ZIP whose manifest and original were opened independently. Chromium recorded zero uncaught page errors.

| Reproducible check | Covered behaviour |
| --- | --- |
| `node qa-support/component/field-custody.mjs` | Genuine SQLite constraints and immutable audit history, stock concurrency, separate driver actions, retries, permissions, prior report variation, new return inspection and timestamp lookup |
| `python qa-support/component/field-custody-ui.py` | Exact original file bytes in the ZIP, rejection of a digest mismatch, and time-zone/DST handling |
| `python qa-support/component/field-custody-pilot.py` | Signed-in browser journey against the built Worker, transfer, final return, stock discrepancy review and export |

Run `npm ci` and `npm run build` first. The browser checks require Python Playwright and Chromium. Set `CHROMIUM_EXECUTABLE` to use an installed browser. Hosted identity, storage retention, real-device filming and cross-device pickup require field acceptance in the intended environment.
