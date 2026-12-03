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
| `FIELD_INITIAL_ADMIN_ID` | Assigned by operator | Site-specific identity for the first administrator |

1. Obtain the community name, timezone, currency, return cutoff, support contact and first administrator identity through the operator. Decide which staff can access private originals and who will operate backups.
2. Prepare a separate private deployment with fresh bindings, then apply this revision's migrations in `drizzle/meta/_journal.json` order. Configure the settings above. For an existing deployment, export and verify a pre-migration recovery point.
3. Inspect `GET /api/v1/community`. Probe `GET /api/v1/health` from the deployment’s authorised monitoring environment. HTTP 200 confirms valid settings and an accessible roster schema. HTTP 503 signals a configuration, database or schema fault. Exercise a private synthetic upload and read separately to confirm the bucket binding. Escalate repeated failures to the named community operator, with the timestamp, revision and HTTP status. Exclude account details, bearer URLs and media from alerts.
4. Use active sample memberships from this deployment for role acceptance. Verify that an unrelated anonymous visitor can use only their invitation. A private outer Sites audience can intercept the visitor request before the Worker runs. When separate visitor access is needed, `node scripts/build-visitor.mjs` creates `dist/visitor/index.mjs`. This Worker exposes only the token-bound visitor form. Assign it the same community DB and settings, with no private bucket, staff identity or admin token. Configure `FIELD_VISITOR_ORIGIN` on the staff deployment to the approved HTTPS visitor origin. The public origin requires separate hosting approval and qualification. Do not change the staff audience to run a test.
5. The Admin practice workspace retains the fictional Melbourne roster. The proposed React/Next.js, NestJS and PostgreSQL stack is a distinct architecture project. The field API here runs on the existing Worker and D1.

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
