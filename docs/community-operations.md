# Community configuration and recovery

Use one application release per community with its own site, D1 database and private R2 bucket. Sign-in, member invitations, the roster, visitor tokens, banking information and object keys remain inside those bindings. Never attach an existing community’s database or bucket to another one. The public settings do not select the data source. A change of community or audience is a separate release operation.

| Deployment binding | Melbourne default | Purpose |
| --- | --- | --- |
| `FIELD_COMMUNITY_NAME` | `Melbourne` | Public community name |
| `FIELD_TIME_ZONE` | `Australia/Melbourne` | IANA timezone for local appointments and formatted timestamps |
| `FIELD_LOCALE` | `en-AU` | Local dates and numbers |
| `FIELD_CURRENCY` | `AUD` | Three-letter currency for the community |
| `FIELD_RETURN_CUTOFF` | `16:30` | Default Friday local fleet return target. Confirm the actual date and cutoff with the organiser. |
| `FIELD_VISITOR_ORIGIN` | Same origin | Optional approved HTTPS origin for isolated public visitor forms |
| `DB`, `BUCKET` | Per-community private resources | Membership, field records and originals |
| `FIELD_INITIAL_ADMIN_EMAIL` | Assigned by operator | Email address of the first administrator. Replaces `FIELD_INITIAL_ADMIN_ID`. Read by `worker/auth.mjs`. It applies only while no Admin has ever existed, so it cannot help a database that already has an Admin row (see "Upgrading a database in place"). |
| `FIELD_AUTH_SECRET` | Secret, assigned by operator | Keys sign-in code hashes and sessions. Sign-in is closed with HTTP 503 when it is missing, shorter than 32 characters, or reused as another token. In that state the code routes (start, verify, the extra check, contact links) and the member's own replacement routes answer 503 `sign_in_unavailable`, `/api/auth/options` answers `{"whatsapp":false}`, and sign-out still works. People already signed in stay signed in, because the cookie is checked without the secret, but they cannot pass the extra check again. Read from the code, not run. Changing the secret on a live site is not tested. |
| `FIELD_AUTH_RELAY_TOKEN` | Secret, assigned by operator | Token for the relay to claim sign-in codes. At least 32 characters, and different from `FIELD_AUTH_SECRET` and every other token. Otherwise claims are refused and WhatsApp counts as unavailable. |
| `FIELD_EMAIL_API_KEY` | Secret, assigned by operator | Resend API key for sign-in email. |
| `FIELD_EMAIL_FROM` | Assigned by operator | Sender address on a Resend domain that Avi controls. |
| `FIELD_AUTH_ENABLE_WHATSAPP` | Off when unset | Set to exactly `true`. WhatsApp is offered only with this switch, a valid `FIELD_AUTH_RELAY_TOKEN` and a relay check-in that is paired, reports codes enabled and is under 60 seconds old. Once it is on, an Admin with fewer than two verified contacts, the first Admin included, can use only My account, except an Admin with a verified email while WhatsApp is out (see "When WhatsApp is out" below). |

1. Obtain the community name, timezone, currency, return cutoff, support contact and first administrator email address through the operator. Decide which staff can access private originals and who will operate backups.
2. Prepare a separate deployment with fresh bindings. The site itself must be public for sign-in by code, while its D1 database and R2 bucket stay private. Then apply this revision's migrations in `drizzle/meta/_journal.json` order. Configure the settings above. For an existing deployment, export and verify a pre-migration recovery point.
3. Inspect `GET /api/v1/community`. Probe `GET /api/v1/health` from the deployment’s authorised monitoring environment. HTTP 200 confirms valid settings and an accessible roster schema. HTTP 503 signals a configuration, database or schema fault. Exercise a private synthetic upload and read separately to confirm the bucket binding. Escalate repeated failures to the named community operator, with the timestamp, revision and HTTP status. Exclude account details, bearer URLs and media from alerts.
4. Use active sample memberships from this deployment for role acceptance. Verify that an unrelated anonymous visitor can use only their invitation. In the older private-Site mode, a private outer Sites audience can intercept the visitor request before the Worker runs. A public site has not been tested for this. When separate visitor access is needed, `node scripts/build-visitor.mjs` creates `dist/visitor/index.mjs`. This Worker exposes only the token-bound visitor form. Assign it the same community DB and settings, with no private bucket, staff identity or admin token. Configure `FIELD_VISITOR_ORIGIN` on the staff deployment to the approved HTTPS visitor origin. The public origin requires separate hosting approval and qualification. Do not change the staff audience to run a test.
5. The Admin practice workspace retains the fictional Melbourne roster. The proposed React/Next.js, NestJS and PostgreSQL stack is a distinct architecture project. The field API here runs on the existing Worker and D1.

## Publishing phone and email sign-in

Phone and email sign-in, server and screens together, is merged and on a new public ChatGPT Site where nobody can sign in until its settings are entered, with the accessibility fixes, the relay clean-up and replacing a lost Admin contact (screens on My account, the Admin home and the member list) (see "Replacing a lost Admin contact" below).

### Before you publish

- Ship the whole feature together. Never ship part of it.
- Database access on ChatGPT Sites has not been confirmed. NOT YET VERIFIED. The hosting operator is the person or service that runs the site's hosting account and can open its D1 database. Do not start an in-place upgrade until that person has shown they can run SQL against the live database and take a backup of it. After 0012 and the new code, nobody can sign in until the repair below has been run.
- Use a public site. The [design spec](superpowers/specs/2026-12-03-phone-email-sign-in-design.md) says a private ChatGPT Site asks for ChatGPT sign-in first. That was not tested. The host proof of 3 December 2026 used a public throwaway site and did not test a private one. [Host proof record](../qa-support/host-proof/README.md) The older private-Site test steps in [Sites test](validation/SITES-TEST.md) apply only to the earlier pilot, before sign-in by code.
- The spec says to use a new database, never the one behind version 33. To upgrade a database in place, follow "Upgrading a database in place" below.
- Update `ops/waha/jobs.py` and the Worker together. `jobs.py` accepts only a report with exactly the jobs `reminders`, `messaging`, `archive`, `signin` and `recovery` (`ops/waha/jobs.py:12`). With only one of them updated, every run prints `unexpected reply`, or `HTTP 503` while a job fails.
- Any database that applied an earlier `0012_account_auth.sql` must be rebuilt from scratch. The migration changed in place before release. Do not apply the new file on top of it.
- An Admin invite with only one contact is refused when it is created (`worker/member-invites.mjs:41`). Re-issue any such invite with both contacts.
- The machine Worker, built by `scripts/build-wa-relay.mjs`, needs `FIELD_AUTH_SECRET` and `FIELD_AUTH_RELAY_TOKEN`. It needs `FIELD_AUTH_ENABLE_WHATSAPP` set to `true` for code claims.
- A relay `codeToken` that differs from the Worker's `FIELD_AUTH_RELAY_TOKEN` gets HTTP 403 `unauthorised_relay` for every claim. It is not silent. In the full 15-second pass the relay prints `Code step failed (HTTP 403)` and still does reminders. In the 5-second code-only pass it prints `Code check unavailable (HTTP 403)`. A line that has not changed is not printed again. The Worker answers 403 for any wrong or missing code token. Separately, the relay refuses its whole `relay.json`, so reminders stop too, when `codeToken` is under 32 printable characters or equals `relayToken`, `wahaKey` or `sitesToken` (`ops/waha/relay.py`, `code_settings`).
- `docs/validation/field-waha-e2e.py` passed on Linux (WSL, Node 24.23.0) on 4 December 2026, with synthetic WAHA and no real handset. Run it again on the release revision.

### What a limit tells

A send stopped by the site or address limit gets the plain "sent" reply, signed in or not, because those counters could tell whether a contact belongs to a member or was asked for lately. No code arrives and the screen says to wait. A signed-in member is told a time only for their own limits. The challenge cookie is sealed and sent on every reply, so a refused send looks like an accepted one. A refused repeat for the same contact keeps the code on its way.

### Hosted values

Enter each value by name in the hosting settings. Never put a value in a chat, a file or Git.

- `FIELD_AUTH_SECRET` and `FIELD_AUTH_RELAY_TOKEN` each have at least 32 characters. They must differ from each other and from every other token, secret or key the Worker holds.
- The app refuses to sign anyone in if `FIELD_AUTH_SECRET` is missing, shorter than 32 characters, or reused as another token. Nothing else shows this: the health check still says ready and sign-in answers 503.
- `FIELD_AUTH_ENABLE_WHATSAPP` must be exactly `true`. `True` or `1` count as off.
- Set the other values from the table at the top of this page.

### Upgrading a database in place

Tested on copies of a database built from migrations 0000 to 0012 with sample members, invitations, receipts and a paired relay check-in. Not tested on a live host.

1. Back up first, as in "Backup and isolated restore". Confirm before this point that the hosting operator can run SQL on the live database (NOT YET VERIFIED for ChatGPT Sites). Do not apply 0012 until then. Check that `SELECT count(*) FROM crew_invites WHERE email = ''` is 0. A hand-made invitation with an empty email stops migration 0012.
2. Apply `0012_account_auth.sql`. Do steps 1 to 3 of the repair in step 5 now, before you deploy the new code, then deploy the new code, then do step 4 of the repair (sign in). Old code on the new schema still works (tested on a copy with no contact rows; with a contact row present it was not run), so the gap in step 4 stays closed for that Admin. New code on an old schema answers `GET /api/v1/health` with ready, while sign-in answers 503 and the minute job reports `signin` and `recovery` failed (read from the code, not run).
3. Migration 0012 drops and rebuilds `crew_invites` through a table named `crew_invites_new`. A run that stops partway can leave rows in `crew_invites_new` and lose pending invitations. Do not run it again on top. Restore the backup and start again.
4. At deploy everyone is signed out. The old release kept no sessions, so none carry over. Once both 0012 and the new code are in place, no one can sign in: `account_contacts` is empty and the migration does not fill it. This is every member, not only Admins. A repair made between the migration and the new code means the repaired Admin can sign in as soon as the new code is live, but everyone else still needs a link. `FIELD_INITIAL_ADMIN_EMAIL` cannot help, because it works only while no Admin row has ever existed (`worker/auth.mjs`, `authNoAdminEver`).
5. Repair one Admin by hand, as below. Steps 1 to 3 (find, insert, check) go before the deploy in step 2. Step 4 (sign in) goes after it.
6. If WhatsApp is on (`FIELD_AUTH_ENABLE_WHATSAPP` is `true`) and the relay has had a good check-in (paired, reporting codes) in the last 10 minutes, an Admin with only an email reaches only My account and cannot issue links. Either keep WhatsApp off until every Admin has both contacts, or have the repaired Admin add and verify a phone in My account first. Adding a second contact ends the extra check, so the Admin is asked for a new code, sent to the other contact, before the next change. That Admin gives each other member a contact, one at a time. An Admin may do this for a member who is active. A pending member must be activated first, or the answer is 409 `member_not_active`. The Admin route returns a single-use link that lasts 7 days, which the member opens and then enters a code sent to that contact. There is no bulk path, so ten members need ten links. The routes are `POST /api/account/members/<member id>/contact` and `POST /api/auth/contact-link/start` and `/redeem`. The screens that show and open the link are in the same local branch. With WhatsApp off, an Admin with one contact passes the extra check at sign-in. It lasts 15 minutes, after which the Admin repeats it, and the code goes to that same contact. Both steps ran through the Worker on a copy.
7. `REIMBURSEMENT_MEMBERS` is now keyed by the member id, not by the old ChatGPT user id. An entry with an old key gives practice mode with status 200 and no error. To convert, take each old key and run `SELECT id FROM account_members WHERE subject = '<OLD KEY>'`, then use that id as the key. Check by signing in as that member and requesting `GET /api/reimbursement-profile?person=<personId>`. The reply `"mode":"linked"` means the key matches. `"mode":"practice"` means it does not. Run on a copy through the Worker. Members created by the new code have a subject of the form `member:<id>`.

#### Repair: give one Admin a verified email

This is a hand edit of the database. It skips every rule the Worker enforces for contacts, including the extra check and the proof that the person holds the address. A wrong address hands the Admin account to whoever controls that mailbox. A wrong member id is refused by the statement. Only the operator who holds write access to the community's D1 database does it, with Avi's approval, for an Admin whose identity Avi has confirmed in person. Nothing records the edit, so write down the date, the member and the address yourself. Do not do it on the live database without the backup from step 1.

Placeholders below are the only things to replace. Never write a real address or id into a file in the repository.

1. Find the Admin. Take `id` from the one active Admin that you confirmed.

   ```sql
   SELECT id, name, email, role, status, position_id FROM account_members WHERE role = 'admin' AND status = 'active';
   ```

   Only an Admin whose position is `admin` (or empty) can give other members links.

2. Run this one statement. `<ADMIN_EMAIL_LOWERCASE>` is the address in lower case with no spaces, normally the `email` column from step 1. Where the console takes bound parameters, bind those two placeholders instead of pasting them. The time expression stays as written: it gives `now - 5 minutes` in epoch milliseconds, so both times are in the past and have 13 digits. Wrangler's `d1 execute --remote --command` takes only literal SQL, so with it you paste the two values. Wrangler and the Cloudflare dashboard's D1 console are what a Cloudflare D1 database offers. Neither has been run here. Whether ChatGPT Sites gives any console to its D1 database is NOT YET VERIFIED. If it gives none, the hosting operator has to run the statement, and the upgrade must not start before that is settled.

   ```sql
   INSERT INTO account_contacts (member_id, kind, value, verified_at, created_at)
   SELECT id, 'email', '<ADMIN_EMAIL_LOWERCASE>',
          (CAST(strftime('%s','now') AS INTEGER) - 300) * 1000,
          (CAST(strftime('%s','now') AS INTEGER) - 300) * 1000
   FROM account_members
   WHERE id = '<ADMIN_MEMBER_ID>' AND status = 'active' AND role = 'admin' AND COALESCE(position_id, role) = 'admin';
   ```

   It inserts one row, or none if the id is wrong, is not an active Admin, or is revoked. The table allows one address per member (`member_id`, `kind`) and one holder per address (`kind`, `value`), so a second run, a second address for the same member or an address held by another member fails with a UNIQUE error. Phone numbers, if you ever add one the same way, are digits only and start `614` for an Australian mobile.

3. Check it.

   ```sql
   SELECT m.id, m.role, m.status, c.kind, c.value, c.verified_at, c.created_at
   FROM account_members m LEFT JOIN account_contacts c ON c.member_id = m.id
   WHERE m.role = 'admin' AND m.status = 'active' ORDER BY m.id, c.kind;
   ```

   Expect one row for that Admin with kind `email`, the address as typed and two 13-digit numbers in the past. Other Admins show empty columns.
4. Sign in as that Admin with the email code. If you tried before the repair, wait a minute first: a contact gets one code every 60 seconds, even an unknown one.
5. To undo, run both statements. The second ends sessions, which belong to the member and not to the contact. The session may already be gone, in which case it deletes nothing.

   ```sql
   DELETE FROM account_contacts WHERE member_id = '<ADMIN_MEMBER_ID>' AND kind = 'email' AND value = '<ADMIN_EMAIL_LOWERCASE>';
   DELETE FROM account_sessions WHERE member_id = '<ADMIN_MEMBER_ID>';
   ```

   After the undo no code is sent for that address. If the member's email was replaced after the repair, the first statement deletes nothing, because it matches the address you inserted, and the replacement stays. To see the member's contacts and remove exactly that row, list them with the first statement below, then run the second with the address it shows:

   ```sql
   SELECT member_id, kind, value, verified_at FROM account_contacts WHERE member_id = '<ADMIN_MEMBER_ID>';
   DELETE FROM account_contacts WHERE member_id = '<ADMIN_MEMBER_ID>' AND kind = 'email' AND value = '<CURRENT_ADDRESS>';
   ```

   Both statements name the member, so the DELETE cannot touch another member's row. Tested on a copy: with another member's address it deleted 0 rows, with the member's own it deleted 1. Run the session statement as well.

What the tests showed on copies: upper-case letters in the stored address mean no email is ever sent, because the Worker looks up the lower-case form. A time in the future lets the code go out but it never verifies. Every time in these tables is in epoch milliseconds. After the repair the Admin signed in, listed members, and ran the order in step 6 above.

With `FIELD_AUTH_ENABLE_WHATSAPP` on, an Admin with fewer than two verified contacts, the first Admin included, can reach only My account until a second contact is added. While WhatsApp is out (see "When WhatsApp is out"), an Admin with a verified email is let in. A hand-inserted phone row would satisfy that, but then nobody proved the number, and the extra check sends its code there. Prefer adding the phone from My account once the relay reports codes, as below.

### Resend domain

1. In Resend, verify a domain that Avi controls.
2. Set `FIELD_EMAIL_FROM` to an address on that domain. Set `FIELD_EMAIL_API_KEY` to a Resend key.
3. The site sends at most 90 sign-in emails a UTC day. The spec gives Resend's free plan as 100 a day.
4. With either setting missing, every email entry answers 503 `email_unavailable`, whoever the address belongs to. When both are set and Resend refuses or times out after the reply, the person still sees the normal reply and no email arrives. That failure shows nowhere. How Resend behaves in practice is NOT YET VERIFIED. It needs a real Resend account and a test site.
5. A phone entry answers 503 `whatsapp_unavailable` for everyone when WhatsApp is not on, not paired or not reporting codes.

### Enabling WhatsApp codes

WhatsApp is offered only when all of these hold: `FIELD_AUTH_ENABLE_WHATSAPP` is `true`, `FIELD_AUTH_RELAY_TOKEN` is valid, `FIELD_AUTH_SECRET` is at least 32 characters and not reused as another token, and the relay's latest check-in is paired, reports codes enabled and is under 60 seconds old (`worker/auth.mjs`, `authWhatsAppAvailable`). The relay side is in [the host kit](../ops/waha/README.md#sign-in-codes-through-this-relay). To see whether the relay reports codes, ask the Worker: `curl -s -X POST https://<SITE>/api/auth/options` answers `{"whatsapp":true}` only when every condition above holds. Tested on a copy: `true` with a fresh paired check-in that reports codes, and `false` when the check-in was 90 seconds old, did not report codes, was unpaired, when the switch was off, or the relay token or `FIELD_AUTH_SECRET` was short. The Admin screen **WhatsApp reminders → Delivery setup and queue** shows the check-in but not whether it reports codes. `/api/auth/options` answers `false` while `FIELD_AUTH_ENABLE_WHATSAPP` is off, even with a good check-in, so it cannot be used before the switch is on. Before switching on, read what the Worker recorded with SQL against the live database (needs the same database access as the migration, NOT YET VERIFIED for ChatGPT Sites): `SELECT state, engine, codes, seen_at, good_at FROM field_wa_heartbeat WHERE singleton = 1`. Proceed only if `state` is `paired`, `codes` is 1 and `seen_at` (Unix seconds) is under 60 seconds old; repeat it twice about 30 seconds apart to see `seen_at` move. No row means the relay has never checked in. After switching on, confirm with `/api/auth/options`. On the relay host `python3 ops/waha/host.py status` prints `Sign-in codes: True` when `enableCodes` is on in `relay.json`. That is the local setting, not what the Worker recorded. Set the switch on only after the relay reports codes: an Admin with fewer than two verified contacts is then limited to My account, and adding a phone needs WhatsApp to work. The switch looks only at the setting, not at the relay, so a relay outage afterwards leaves such an Admin in the same state.

### When WhatsApp is out

- WhatsApp counts as out when `FIELD_AUTH_ENABLE_WHATSAPP` is off, when its settings are invalid, or when there has been no good relay check-in (paired and reporting codes) for at least 10 minutes. No check-in ever recorded counts as out. A failed database read does not. Bad check-ins do not reset the 10 minutes: the time of the last good one is kept in `field_wa_heartbeat.good_at`. This is separate from the 60 second rule for sending codes (`worker/auth.mjs`, `authWhatsAppOutSql`).
- While it is out, an active Admin's extra check that would go to the phone goes to that Admin's own verified email instead, and the screen says so. A code sent this way is refused if WhatsApp is back, or the person is no longer an active Admin, before it is entered. For every other member with both contacts the check still answers 503 `whatsapp_unavailable` and waits. A check already passed keeps its 15 minutes.
- A check passed this way cannot change the Admin's own contacts: adding or replacing one answers 403 `normal_check_required`, at the start and at the code, until a normal check is passed, even after WhatsApp is back. A lost contact is replaced with "I have lost this contact" and its 24 hour wait. While the switch is off, an Admin signed in by email with two contacts cannot change their own contacts in My account. An Admin with only a verified email has a normal check, sent to that email, and can still add a first phone once WhatsApp codes work. Other Admin actions are allowed, including replacing another member's contact.
- While it is out, an Admin with only a verified email is let in. When it is back, that Admin is limited to My account again. An Admin with only a phone, or with no verified contact, is not let in by this rule.
- Risk, accepted by Avi on 2026-12-04: during an outage, control of an Admin's email is enough to sign in as that Admin and make Admin changes. The same holds all the time while the switch is off. An outage can be provoked: getting the sender's WhatsApp account banned stops the relay's good check-ins, and after 10 minutes WhatsApp counts as out. Between 60 seconds and 10 minutes without a check-in, a check meant for the phone answers 503 and waits.

### Dedicated sender

- Send WhatsApp sign-in codes only from a dedicated linked account. Never use a personal number. Sending codes from a personal number risks a WhatsApp ban. NOT YET VERIFIED. This is operator practice and no code checks it.
- When an invitation has a phone, the share and copy text says the code comes from one Mitzvah Tank number and asks the person to save that number and message it once (`app/account-invites.js`). The text does not print the number. Read from the code; the screen was not run on a phone. NOT YET VERIFIED.
- A phone-only invitation is refused with 503 `whatsapp_unavailable` when `FIELD_AUTH_ENABLE_WHATSAPP` is not `true` or the relay token or `FIELD_AUTH_SECRET` is not valid. The screen then says to add an email. When those settings are fine but the relay is out of touch (stale check-in, not paired, or not reporting codes), the invitation is still created and the answer carries the warning `whatsapp_unreachable`. The screen warns that the person cannot use a phone-only link until codes work again (`worker/member-invites.mjs`). Read from the code, not run.

### First Admin, recovery and open limits

- On a new database the first code sign-in with `FIELD_INITIAL_ADMIN_EMAIL` becomes Admin. It does so only while no Admin has ever existed. Only an email can be the first Admin. NOT YET VERIFIED on a hosted site.
- Add a second Admin. The spec recommends this.
- If every Admin loses both contacts, the operator repairs the database by hand, as above. There is no back door.
- Open product decisions, with no fix promised: a sole Admin who loses the phone can replace it from My account using the code sent to the email, after the 24 hour wait. That was not run end to end. The operator's hand repair also works, and it ends no sessions: delete that member's sessions too. An Admin with only an email, while the relay is down and WhatsApp is on, cannot add a phone. Once the relay has been down for 10 minutes that Admin is let in (see "When WhatsApp is out"); before that the Admin is limited to My account.

### Replacing a lost Admin contact

Status: the server and the screens are built. Neither has run on a host, and the screens have not been run on a phone. NOT YET VERIFIED. The statements below were read from `worker/auth.mjs`, migration 0012 and the screen code (`app/account-recovery.js`, `app/account.html`) unless a test is named.

- Screens: on My account, an Admin with a verified phone and a verified email sees "I have lost this contact" beside each. It explains the 24 hour wait, the 7 days, who is emailed, the three starts a day and the sign-out of other devices. It then asks for a code on the remaining contact and starts the request with the new contact. An open request shows on the Admin home as "Contact replacement in progress", with "Complete replacement" once the wait is over and "Cancel the request". My account points to that box. In the member list another Admin sees "Cancel contact replacement" on a member's open request. These are the only places in the code that show a request. When a limit refuses a code for a signed-in person (the extra check, adding a contact, a replacement), the answer is 429 `too_many_requests` with a time, and the screen says no new code was sent and when to try again (rounded up to the minute). For a new contact the limit is judged only by codes that member asked for, so a limit caused by other people's codes keeps the plain reply and the screen may stay silent (`authLimitStatement` in `worker/auth.mjs`). Read from the code, not run.

- What it does: an active Admin with a verified phone and a verified email replaces the one they lost. They prove the other contact with a code and name the new contact of the same kind. An email goes out first (see who is told), then a 24 hour wait. After that a fresh code on the remaining contact and a code on the new contact finish it. The new contact replaces the old one and the member's other sessions end. A new contact already held by another member gets no code, with the same reply as a sent code, and finishing answers 409 `contact_unavailable`.
- Times: a request opens when the email provider has accepted the notice. It can be completed from 24 hours later (`authRecoveryWaitMs`) until 7 days after that (`authRecoveryWindowMs`). An Admin can start 3 times a day (`authRecoveryDayMax`, counted per UTC day). The minute job `recovery` deletes cancelled, expired and finished requests and sends completion notices again every 15 minutes until the provider accepts them.
- Who is told: by email only, the start notice and the completion notice go to every other active Admin with a verified email and to the member's own old contacts that are emails. A phone is never messaged. An Admin with no verified email hears nothing.
- Who can cancel: the member from any of their sessions, with no code; any other active Admin, with the normal extra check from the last 15 minutes (never their own request). It also cancels itself when either contact, or the member's status, role or position, changes, and when a code is proved on the lost contact, which means signing in with the old contact cancels it (database triggers in 0012).
- M4, repairs: use `UPDATE`, not `INSERT OR REPLACE`, to change a contact. Tested on a copy of the migrated schema (SQLite 3.50.4, default settings): `INSERT OR REPLACE` left an open request open, and `UPDATE` cancelled it. With `recursive_triggers` on, `INSERT OR REPLACE` cancelled it too. The D1 setting was not checked.
- M8, the 90 emails a day: a start spends one of the site's 90 emails a day for every address it tells. When the day's count would pass 90, a start is refused with 503 `email_unavailable`, so a day of other sign-in emails can block an honest start.
- N4, provider errors: a refusal that sent nothing (HTTP 400, 401, 403, 404, 413 or 422) gives the start and the emails back. Any other answer, including a 5xx, a 429 or a timeout, may have sent the notice, so the request is closed and the start stays spent. Three such answers in one day use up that Admin's three starts. The reply is 503 `email_unavailable`.
- N6, repeats: a completion notice that was tried and not confirmed is sent again after 15 minutes. If the first try had in fact been delivered, a person gets the notice twice.
- N7, the provider's monthly limit: the Worker counts emails per day only, never per month. If the email provider's own monthly limit is reached, sign-in emails, starts and notices all fail, and nothing in the app says why. The limit of the plan in use was not checked.
- M7, no record: the minute job deletes cancelled and finished requests. Nothing keeps that a replacement happened or who cancelled it. If that is needed, the notice emails are the only trace.
- R1, a hung email provider: the Worker's email call times out at 10 seconds and a run can last about 28 seconds, but `ops/waha/jobs.py` gives up after 12 seconds and prints `Jobs unavailable (` followed by the error name. The job can still be running. Notices that were tried resume after 15 minutes. Read from the code, not run.
- Update `ops/waha/jobs.py` and the Worker together, as above. The report must list exactly five jobs.

### Rolling back and restoring

- Old code runs on the new schema (tested on a copy: sign-in by the old header, members, invitations, roster and the minute job). There is no supported down migration. A script that undid 0012 on a copy worked on a clean upgrade and failed as soon as one invitation with a phone and no email existed. Roll back by deploying the old code, or by restoring the backup, which loses later writes. Old code reads the ChatGPT headers, so it also needs the site to be private again. That last step was inferred from the spec, not run.
- A restore brings back old sessions and unexpired sign-in challenges, including a queued WhatsApp code job. A snapshot older than a sign-out, a "Sign out everywhere" or a contact replacement revives those sessions. Right after any restore, run these three statements in this order, then check the member list, because members, contacts and revocations also go back to the snapshot. Tested on a copy: the old cookie worked again after the restore and was refused after these.

  ```sql
  DELETE FROM account_code_jobs;
  DELETE FROM account_challenges;
  DELETE FROM account_sessions;
  ```

  Contacts and members are kept. The database export holds phone numbers and email addresses in clear text. Protect it like the other private records.

### Usage check in January 2027

- Check ChatGPT Sites hosting usage in the app in January 2027. Charges above the monthly allowance start on 1 February 2027.
- The host proof estimated about 103 credits a month at one relay claim every 5 seconds. That figure already includes the 25 credits a month for a site with storage. Database storage and page visits come on top. The Plus allowance is 125 credits. Pro has more room.

## Backup and isolated restore

For a local pilot, quiesce all writers and obtain the SQLite database file and a directory mirroring **every private object key**. Preserve HTTP/custom object metadata in the provider export as well. The standard in-memory preview discards its database on shutdown, so it is unsuitable as a durable backup source. Create a snapshot only in approved private storage and protect access as carefully as the original licence, claim and visitor information.

```sh
python3 scripts/community-backup.py create /private/pilot.sqlite /private/objects /private/backups/pilot-01
python3 scripts/community-backup.py restore /private/backups/pilot-01 /private/recovery/pilot-01
```

`create` takes a SQLite read snapshot, writes transactional SQL and SHA-256 fingerprints each regular object file. `restore` requires a new destination and verifies hashes, SQLite integrity, foreign keys and indexed field-media part sizes and checksums. Before the recovered directory becomes available, it also reassembles completed originals in part order to verify their byte counts and hashes. Stop the application’s writers, including background uploaders, for the entire capture. This is a coordinated backup of two stores. A database snapshot alone cannot reconstruct a private original. Restrict operating-system access and encryption to the operator's approved backup storage. Keep an independently protected fingerprint of the manifest for provenance. A matching internal checksum detects damage, not a maliciously replaced archive.

With authorised provider access, export D1 SQL to protected storage and record the database identity, app revision, migration state and a recovery timestamp/bookmark. For supported D1 deployments, `wrangler d1 export <database> --remote --output=<private-file.sql>` produces a portable export. Retain any archive session encryption key independently in the approved secret manager. Capture the corresponding entire private R2 bucket, including reimbursement and archive state, with S3-compatible List/Get/Head operations, retaining object keys, byte lengths, content types, custom metadata and an independent SHA-256 inventory. The hosting operator may need to provide these controls for managed Sites bindings. [D1 import and export](https://developers.cloudflare.com/d1/best-practices/import-export-data/) · [R2 S3 operations](https://developers.cloudflare.com/r2/api/s3/api/)

Recover into fresh staging resources first. Import the SQL, restore the original object keys and their metadata, apply later migrations once if necessary, then exercise membership, a previously submitted visitor form, a private receipt and a completed walkaround as their authorised users. Check both the allowed and denied access cases. Verify object checksums and inventory before any separate traffic cutover. Preserve the previous service for rollback. D1 Time Travel is available on supported provider databases and also requires a matching private-object recovery point. [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)

## Encrypted backup to Google Drive

Tested on local sites with made-up records. On ChatGPT Sites one hosted backup was restored into an empty test site on 4 December 2026, but the site held no records, so only the structure is proven. Repeat the restore once the first real records are in, before relying on it. [Design](superpowers/specs/2026-12-04-drive-backup-design.md)

The PC fetches the backup and Google Drive for desktop uploads it. Drive only ever holds encrypted files. The PC must be on, with Drive signed in. Python 3.11 or later is needed. `keygen`, `verify` and `restore` also need the `cryptography` package.

1. `python ops/backup/backup.py keygen <a new folder in your user profile, outside Drive, OneDrive and shared folders>`. The key file is not locked with a password, and on Windows only that folder's permissions protect it. Put `private.pem` in the password manager, check that it opens there, then delete the file. Without it no backup can ever be opened.
2. In the site's settings enter `FIELD_BACKUP_PUBLIC_KEY` (the contents of `public.txt`) and `FIELD_BACKUP_TOKEN` (at least 32 random characters, used for nothing else). Redeploy. `FIELD_AUTH_SECRET` must already be set.
3. `python ops/backup/backup.py init <site address> <Drive folder> <public.txt>` asks for the token. Make a new folder for each site. Windows protects the token so that only this Windows user on this PC can read it.
4. `python ops/backup/backup.py run`, then `verify <backup> <private.pem>`. Check that the file has finished uploading in Drive.
5. `pwsh -File ops/backup/schedule.ps1` copies the tool to `%LOCALAPPDATA%\MitzvahTankBackup` and registers two tasks: the daily backup, and a daily check that a recent copy exists. They run only while this Windows user is signed in. A start that was missed runs later. Run it again after the tool changes.
6. Copy `sha256.txt` from that folder to the password manager, and again each month with a `verify` of the newest copy. Without its fingerprint a copy is refused on another PC.

A failed or late backup shows a Windows notice and writes `ALERT.txt` in `%LOCALAPPDATA%\MitzvahTankBackup`. Nothing alerts while the PC is off, Python is missing or both tasks are disabled. A copy whose database or total is under half the size of the last accepted one alerts until you run `run --accept-smaller`, and removes nothing. Such a copy is kept but never takes the place of an accepted one. Drive needs room for up to 82 full copies. The tool keeps the newest copy of each of the last 30 days and 12 months that have one, separately for accepted copies and for held copies (those that alerted as too small). Only copies listed in `sha256.txt` count as recent or are ever removed, and `verify` and `restore` refuse any other file. On another PC, give the fingerprint with `--sha256`.

The tool sees that the file is in the Drive folder. It cannot see whether Drive has uploaded it.

**Restore** goes only into a new, empty site with the same code and database version. Keep it away from members and keep `FIELD_WA_ENABLE_SEND` off, because the restored queue can hold unsent messages. Share the new site with Everyone, because the tool cannot sign in to ChatGPT. Set `FIELD_RESTORE_TOKEN` (new, at least 32 random characters) and redeploy: a variable added in Settings is not seen until the site is redeployed. Then run `python ops/backup/backup.py restore <backup> <private.pem> <new site address>`. It checks the whole file before sending anything, then compares every table and file. Remove `FIELD_RESTORE_TOKEN` and redeploy. It ends only when the bucket holds exactly the backup's files, and it never replaces a file. If the tool reports a failure after it began, start again with another new site.

After a restore, check these before members return. Sign-in sessions, codes and contact replacements are not in a backup, so everyone signs in again and Admins start any replacement again. Contact links are blanked too, so send them again. Crew and visitor invitations that were withdrawn after the backup are back: withdraw them again. Keep `FIELD_EMAIL_API_KEY` unset until then.

Keep every `FIELD_` setting of the site in the password manager too: a backup holds none. A new `FIELD_AUTH_SECRET` is fine for sign-in. Archive jobs in progress need the old `FIELD_ARCHIVE_SESSION_KEY`.

Known limits: the whole database travels as one piece, so a very large one (an estimated 10 MB or more) can exceed the host's memory and fails with an alert. A backup does not say which code version made it, so note the commit you deploy and the date. Restoring needs more than 50 database statements in one call, and the host's limit is NOT YET VERIFIED.

## Unattended jobs

Configure a scheduler for the same community and database bindings. A native Worker cron trigger calls the exported scheduled handler. On a host without Worker cron, an authorised scheduler may POST to `/api/v1/jobs/tick` using a dedicated bearer token matching the secret `FIELD_JOBS_TOKEN` (at least 32 random characters). Keep both the scheduler secret and any required host service-access credential outside source control. No member account grants permission to invoke jobs. Run at one-minute intervals for pickup and help timing. On a Linux host, `python3 ops/waha/host.py jobs-init` stores the private settings and `python3 ops/waha/host.py jobs-unit` prints a service that calls the endpoint every minute. Both accept the bypass token of a private ChatGPT Site, which applies only to the older private-Site mode. Whether the minute job needs a bypass token on a public site is NOT YET VERIFIED. [Sites test](validation/SITES-TEST.md) Configure the gateway separately so it can collect consented deliveries while the app is closed.

A successful response lists the result for `reminders`, `messaging`, `archive`, `signin` (clean-up of sign-in data) and `recovery` (clean-up and emails of Admin contact replacements). `ops/waha/jobs.py` and the Worker must be updated together, because `jobs.py` refuses a report with a missing or an extra job. `recovery` reports failed while an email about a completed replacement is unsent, and for one run when an address was refused for good (HTTP 400 or 422) while another address was told. No record of that refusal is kept: the next run deletes the finished request, and the HTTP 503 names only the job `recovery`, not the notice or the address. There is no restricted queue to check. The replacement stands in every case, but the person at a refused address may never learn of it. To detect it, alert on every HTTP 503 and keep the response with the time, then look in the email provider's send log (Resend) for refused sends of the completion notice around that time. A refusal that passes without anyone looking leaves nothing to find except that log. Alert the operator on HTTP 503. Qualification includes a real unattended invocation, receipt of the expected reminder on a closed handset, and a missing or wrong credential receiving HTTP 403.
