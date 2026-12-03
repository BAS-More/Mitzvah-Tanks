# Community configuration and recovery

Use one application release per community with an independent Sites identity scope, D1 database and private R2 bucket. Sign-in, member invitations, the roster, visitor tokens, banking information and object keys remain inside those bindings. Never attach an existing community’s database or bucket to another one. The public settings do not select the data source. A change of community or audience is a separate release operation.

| Deployment binding | Melbourne default | Purpose |
| --- | --- | --- |
| `FIELD_COMMUNITY_NAME` | `Melbourne` | Public community name |
| `FIELD_TIME_ZONE` | `Australia/Melbourne` | IANA timezone for local appointments and formatted timestamps |
| `FIELD_LOCALE` | `en-AU` | Local dates and numbers |
| `FIELD_CURRENCY` | `AUD` | Three-letter currency for the community |
| `FIELD_RETURN_CUTOFF` | `16:30` | Default Friday local fleet return target. Confirm the actual date and cutoff with the organiser. |
| `FIELD_VISITOR_ORIGIN` | Same origin | Optional approved HTTPS origin for isolated public visitor forms |
| `DB`, `BUCKET` | Per-community private resources | Membership, field records and originals |
| `FIELD_INITIAL_ADMIN_EMAIL` | Assigned by operator | Email address of the first administrator. Replaces `FIELD_INITIAL_ADMIN_ID`. Read by `worker/auth.mjs`. It applies only while no Admin has ever existed. |
| `FIELD_AUTH_SECRET` | Secret, assigned by operator | Keys sign-in code hashes and sessions. Sign-in is closed with HTTP 503 when it is missing, shorter than 32 characters, or reused as another token. |
| `FIELD_AUTH_RELAY_TOKEN` | Secret, assigned by operator | Token for the relay to claim sign-in codes. At least 32 characters, and different from `FIELD_AUTH_SECRET` and every other token. Otherwise claims are refused and WhatsApp counts as unavailable. |
| `FIELD_EMAIL_API_KEY` | Secret, assigned by operator | Resend API key for sign-in email. |
| `FIELD_EMAIL_FROM` | Assigned by operator | Sender address on a Resend domain that Avi controls. |
| `FIELD_AUTH_ENABLE_WHATSAPP` | Off when unset | Set to exactly `true` to offer WhatsApp sign-in codes. |

1. Obtain the community name, timezone, currency, return cutoff, support contact and first administrator email address through the operator. Decide which staff can access private originals and who will operate backups.
2. Prepare a separate private deployment with fresh bindings, then apply this revision's migrations in `drizzle/meta/_journal.json` order. Configure the settings above. For an existing deployment, export and verify a pre-migration recovery point.
3. Inspect `GET /api/v1/community`. Probe `GET /api/v1/health` from the deployment’s authorised monitoring environment. HTTP 200 confirms valid settings and an accessible roster schema. HTTP 503 signals a configuration, database or schema fault. Exercise a private synthetic upload and read separately to confirm the bucket binding. Escalate repeated failures to the named community operator, with the timestamp, revision and HTTP status. Exclude account details, bearer URLs and media from alerts.
4. Use active sample memberships from this deployment for role acceptance. Verify that an unrelated anonymous visitor can use only their invitation. A private outer Sites audience can intercept the visitor request before the Worker runs. When separate visitor access is needed, `node scripts/build-visitor.mjs` creates `dist/visitor/index.mjs`. This Worker exposes only the token-bound visitor form. Assign it the same community DB and settings, with no private bucket, staff identity or admin token. Configure `FIELD_VISITOR_ORIGIN` on the staff deployment to the approved HTTPS visitor origin. The public origin requires separate hosting approval and qualification. Do not change the staff audience to run a test.
5. The Admin practice workspace retains the fictional Melbourne roster. The proposed React/Next.js, NestJS and PostgreSQL stack is a distinct architecture project. The field API here runs on the existing Worker and D1.

## Publishing phone and email sign-in

Phone and email sign-in is on branch `feat/phone-email-sign-in`. It is not on `main` yet.

- Ship the whole feature together. Never ship part of it.
- Back up the D1 database before you apply migration `0012_account_auth.sql`. The migration drops and rebuilds `crew_invites`. A run that stops partway can lose pending invitations.
- Sign-in needs a public site. A private ChatGPT Site asks for ChatGPT sign-in first. The host proof of 3 December 2026 used a public throwaway site. It did not test a private one. [Host proof record](../qa-support/host-proof/README.md)

- Release `ops/waha/jobs.py` and the Worker together. `jobs.py` expects a `signin` job in the report (`ops/waha/jobs.py:12`).
- Any database that applied an earlier `0012_account_auth.sql` must be rebuilt from scratch. The migration changed in place in five commits on the branch, and it is not released. Do not apply the new file on top of it.
- Existing Admins have no contacts after migration 0012. The migration adds no backfill. The operator repairs contacts by hand before those Admins can sign in with a code.
- An Admin invite with only one contact is refused when it is created (`worker/member-invites.mjs:41`). Re-issue any such invite with both contacts.
- The machine Worker, built by `scripts/build-wa-relay.mjs`, needs `FIELD_AUTH_SECRET` and `FIELD_AUTH_RELAY_TOKEN`. It needs `FIELD_AUTH_ENABLE_WHATSAPP` set to `true` for code claims.
- A relay token that differs between the Worker and `relay.json` gets HTTP 403 `unauthorised_relay`. The relay's code pass prints no reason for it (`ops/waha/relay.py`, `code_pass`). Check the Worker reply to find the cause.
- `docs/validation/field-waha-e2e.py` has not run on Linux. The ledger records no Node 24 in WSL on this machine. Run it on Linux before release.

### Hosted values

Enter each value by name in the hosting settings. Never put a value in a chat, a file or Git.

- `FIELD_AUTH_SECRET` and `FIELD_AUTH_RELAY_TOKEN` each have at least 32 characters. They must differ from each other and from every other token.
- The app refuses to sign anyone in if `FIELD_AUTH_SECRET` is missing, shorter than 32 characters, or reused as another token.
- Set the other values from the table at the top of this page.

### Resend domain

1. In Resend, verify a domain that Avi controls.
2. Set `FIELD_EMAIL_FROM` to an address on that domain. Set `FIELD_EMAIL_API_KEY` to a Resend key.
3. The site sends at most 90 sign-in emails a day. The spec gives Resend's free plan as 100 a day. What happens when Resend fails is NOT YET VERIFIED (Task 4).

### Dedicated sender

- Send WhatsApp sign-in codes only from a dedicated linked account. Never use a personal number. Sending codes from a personal number risks a WhatsApp ban. NOT YET VERIFIED (Task 7).
- Invite messages ask recipients to save the sender and message it once. NOT YET VERIFIED (Task 5).

### First Admin and recovery

NOT YET VERIFIED (Tasks 4 and 5).

- The first code sign-in with `FIELD_INITIAL_ADMIN_EMAIL` becomes Admin. It does so only while no Admin has ever existed.
- Add a second Admin. The spec recommends this.
- If every Admin loses both contacts, the operator repairs the database by hand. There is no back door.

### Usage check in January 2027

- Check ChatGPT Sites hosting usage in the app in January 2027. Charges above the monthly allowance start on 1 February 2027.
- The host proof estimated about 103 credits a month at one relay claim every 5 seconds, plus storage. The Plus allowance is 125 credits. Pro has more room.

## Backup and isolated restore

For a local pilot, quiesce all writers and obtain the SQLite database file and a directory mirroring **every private object key**. Preserve HTTP/custom object metadata in the provider export as well. The standard in-memory preview discards its database on shutdown, so it is unsuitable as a durable backup source. Create a snapshot only in approved private storage and protect access as carefully as the original licence, claim and visitor information.

```sh
python3 scripts/community-backup.py create /private/pilot.sqlite /private/objects /private/backups/pilot-01
python3 scripts/community-backup.py restore /private/backups/pilot-01 /private/recovery/pilot-01
```

`create` takes a SQLite read snapshot, writes transactional SQL and SHA-256 fingerprints each regular object file. `restore` requires a new destination and verifies hashes, SQLite integrity, foreign keys and indexed field-media part sizes and checksums. Before the recovered directory becomes available, it also reassembles completed originals in part order to verify their byte counts and hashes. Stop the application’s writers, including background uploaders, for the entire capture. This is a coordinated backup of two stores. A database snapshot alone cannot reconstruct a private original. Restrict operating-system access and encryption to the operator's approved backup storage. Keep an independently protected fingerprint of the manifest for provenance. A matching internal checksum detects damage, not a maliciously replaced archive.

With authorised provider access, export D1 SQL to protected storage and record the database identity, app revision, migration state and a recovery timestamp/bookmark. For supported D1 deployments, `wrangler d1 export <database> --remote --output=<private-file.sql>` produces a portable export. Retain any archive session encryption key independently in the approved secret manager. Capture the corresponding entire private R2 bucket, including reimbursement and archive state, with S3-compatible List/Get/Head operations, retaining object keys, byte lengths, content types, custom metadata and an independent SHA-256 inventory. The hosting operator may need to provide these controls for managed Sites bindings. [D1 import and export](https://developers.cloudflare.com/d1/best-practices/import-export-data/) · [R2 S3 operations](https://developers.cloudflare.com/r2/api/s3/api/)

Recover into fresh staging resources first. Import the SQL, restore the original object keys and their metadata, apply later migrations once if necessary, then exercise membership, a previously submitted visitor form, a private receipt and a completed walkaround as their authorised users. Check both the allowed and denied access cases. Verify object checksums and inventory before any separate traffic cutover. Preserve the previous service for rollback. D1 Time Travel is available on supported provider databases and also requires a matching private-object recovery point. [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)

## Unattended jobs

Configure a scheduler for the same community and database bindings. A native Worker cron trigger calls the exported scheduled handler. On a host without Worker cron, an authorised scheduler may POST to `/api/v1/jobs/tick` using a dedicated bearer token matching the secret `FIELD_JOBS_TOKEN` (at least 32 random characters). Keep both the scheduler secret and any required host service-access credential outside source control. No member account grants permission to invoke jobs. Run at one-minute intervals for pickup and help timing. On a Linux host, `python3 ops/waha/host.py jobs-init` stores the private settings and `python3 ops/waha/host.py jobs-unit` prints a service that calls the endpoint every minute. Both accept the bypass token of a private ChatGPT Site. [Sites test](validation/SITES-TEST.md) Configure the gateway separately so it can collect consented deliveries while the app is closed.

A successful response lists the result for reminders, messaging and archive. Check failed jobs in the corresponding restricted queue and alert the operator on HTTP 503. Qualification includes a real unattended invocation, receipt of the expected reminder on a closed handset, and a missing or wrong credential receiving HTTP 403.
