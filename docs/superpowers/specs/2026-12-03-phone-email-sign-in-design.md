# Sign in with a phone number or email

Status: approved by Avi on 3 December 2026. Nothing is built.

## Why

Staff sign in with ChatGPT today, and not everyone has ChatGPT. Avi asked for sign-in by phone number with a code received on WhatsApp, and also by email, using our own codes and the existing WhatsApp relay, with no Meta approval.

## Goals

- A person an Admin has invited signs in with a phone number (WhatsApp code) or an email (email code). Both lead to the same account.
- No ChatGPT account is needed anywhere in the app.
- If WhatsApp is down, email still works.
- Admin cannot be locked out by losing one of the two.

## Non-goals

Passwords, SMS, Meta's official API, Twilio, passkeys, self-registration, visitor sign-in, and migrating live data (there is none; private version 33 stays untouched).

## Anti-goals

- Anyone learning, from the screen or its timing, whether a number or email belongs to a member.
- The relay becoming a way to send arbitrary text to arbitrary numbers.
- A forged header signing anyone in.

## Constraints

- The Worker is one file built by `scripts/build.mjs` with D1 and R2. Every protected route checks `currentAccount` (`worker/members.mjs`).
- The relay (`ops/waha/relay.py`) pulls work from the Worker on a 15-second loop. It is an unofficial linked-device connection, so WhatsApp can block the sender. It runs on its own Linux machine.
- The site must be public at its host, because a private ChatGPT Site asks for ChatGPT sign-in first. Sites and Cloudflare are both possible; host choice is separate.
- Outbound HTTPS from a ChatGPT Site is untested here. Prove it before relying on Sites for email codes.

## Approaches

| Approach | Trade-off | Outcome |
| --- | --- | --- |
| A. Twilio Verify | Less security code. US$0.05 per sign-in, and Meta verification for WhatsApp | Not picked |
| B. Own codes through Meta and an email service | Official and reliable. Meta verification, about 1–2 weeks | Picked, then changed |
| C. Own codes through the existing relay, plus an email service | No Meta approval. Slower, ban risk, relay outage blocks WhatsApp codes | **Avi's choice** |

Why C: no Meta approval. Email is the way around its main weakness.

## What people see

```text
Sign in to Mitzvah Tank Melbourne
[ Phone number or email            ]
( Send code )

We sent a code if that number or email has access.
[ 6-digit code ]   ( Sign in )
Resend in 60 s · Use email instead
```

A phone entry sends by WhatsApp; an email entry sends by email. Australian numbers starting `04` are stored as `614…`; other countries need `+`. When the relay has no fresh `paired` check-in, a phone entry shows "WhatsApp is unavailable, use email" to everyone, without looking the number up.

## Parts

**Contacts.** New `account_contacts(member_id, kind, value, verified_at)`, unique on `(kind,value)`. `kind` is `phone` or `email`; a member has at most one of each. Only a verified contact can sign in. A contact belonging to any other active or revoked member is refused. An Admin can replace another member's contact after the extra check; that ends the member's sessions and the new contact must be verified. Only another Admin can do it for an Admin. New members have `subject='member:'+id` and may have an empty email.

**Invites.** Admin gives a name, position, and a phone or email or both. Accepting needs both the secret single-use link, as today, and a code sent to an invited contact, so a mistyped or recycled number alone gains nothing. Admin-position invites need both contacts. Invites expire after 7 days. `crew_invites` may be rebuilt for a nullable email, a phone, and one pending invite per contact. `/api/account/request` is removed; the `pending` and `unassigned` states stay in the schema, unused.

**Codes.** Six digits from a secure random source, valid 10 minutes, used once, five attempts per challenge. Stored as HMAC-SHA-256 under `FIELD_AUTH_SECRET` (at least 32 characters). Each challenge is tied by cookie to the browser that started it, so a request from elsewhere cannot cancel someone's code; up to three may be live per contact. Per contact: one send per 60 seconds, 5 an hour, 10 a day, counted for known and unknown contacts alike under an HMAC of the contact. Site-wide: 60 an hour and 300 a day, counting real sends only, so random addresses cannot use it up. A per-address limit applies where the host gives a trustworthy client address. Expired rows are removed by the minute job. Replies are identical for unknown contacts when the send is anonymous. A signed-in send that a limit refuses gets 429 `too_many_requests` with the time to try again, except that a limit on a new contact caused by other people's codes keeps the plain reply. Delivery runs after the reply (`ctx.waitUntil`, with a direct-await fallback for callers without `ctx`). Remaining risk, accepted: someone who knows a member's contact can use up its daily sends. Existing sessions and the other contact still work.

**Sessions.** A 32-byte random value in the `__Host-mt_session` cookie (Secure, HttpOnly, SameSite=Lax); only its SHA-256 is stored, in `account_sessions`. Ends after 30 days without use or 90 days in total. Member status is read on every request, so revoking access takes effect at once. Sign-out is a POST that deletes the session and locks the offline copy, as today. My account offers "Sign out everywhere".

**Identity switch.** Identity comes from the session only, never an `oai-authenticated-*` header. That includes the direct reads in `worker/reimbursement-profile.mjs` (`rbMember`, which becomes async) and `expenseReceipt` in `worker/api.mjs`. Receipt ownership uses the member's `subject`. `REIMBURSEMENT_MEMBERS` stays operator config, keyed by the member id shown in the Admin member list. The offline copy stores the contacts verified when it was saved, and either unlocks it. All ChatGPT sign-in and sign-out links go.

**Extra check.** A code entered in the last 15 minutes is required to change members, positions, invites or contacts, or to open another person's bank details or licence file. A person's own records and offline actions are exempt. The code goes to the member's other verified contact, or the same one if they have only one. Once `FIELD_AUTH_ENABLE_WHATSAPP` is on, an Admin without both contacts verified can reach only My account until the second is added; `worker/entry.js` enforces that in one place. Decided by Avi on 2026-12-04: while WhatsApp is out (switch off, settings invalid, or no good relay check-in, paired and reporting codes, for at least 10 minutes; a failed read is not an outage), an active Admin's check meant for the phone goes to that Admin's own verified email (other members wait), and an Admin with only a verified email is let in. The server decides at the start and tests again in the claim, so such a code is refused once WhatsApp is back or the Admin is demoted. Email being down changes nothing. A check passed this way cannot change the Admin's own contacts, at the start or at the code, until a normal check is passed; the 24 hour lost-contact route stays the only way. An Admin with only a verified email has a normal check and can still add a first phone. An outage can be provoked by getting the sender's WhatsApp account banned. Accepted risk: during an outage, control of an Admin's email is enough to make Admin changes.

**First Admin and recovery.** `FIELD_INITIAL_ADMIN_EMAIL` replaces `FIELD_INITIAL_ADMIN_ID`. The first code sign-in with it becomes Admin only while no Admin has ever existed, keeping today's `owner_bootstrap` rule. A second Admin is recommended. If every Admin loses both contacts, the operator repairs the database by hand; there is no back door.

**Replacing a lost contact (Admin).** Approved by Avi on 2026-12-03: an Admin who lost one contact may replace it using the other, after a 24-hour wait and a notice to all other Admins. The details below are the builder's calls.
- Start: an active Admin with two contacts, signed in, with a code entered in the last 15 minutes on the remaining contact. It names the new contact of the same kind as the lost one. One request per member may be open. This code permits only this request and its completion; all other Admin changes keep the strict extra check.
- Notice: email to every other active Admin with a verified email, to the member's own remaining email, and to the lost contact if it is an email. No phone notice (the relay sends only codes); the member's own signed-in pages and other Admins' member list show the open request. If email is unavailable, the start is refused and nothing is written.
- Wait: 24 hours, then 7 days to complete. Completing needs a fresh code on the remaining contact and a code on the new contact, and replaces the lost contact in one guarded write: still active, still Admin, both old contacts unchanged, not cancelled, the new contact free. It ends every other session of the member and sends the notice again.
- Cancel: any other Admin (with the normal extra check), the member, or any code proved on the lost contact. A change of either contact or of the member's status or role cancels it too.
- A sole Admin follows the same rules; there is then no other Admin to notify.

**Email.** Resend's HTTP API (free: 3,000 a month, 100 a day). `FIELD_EMAIL_API_KEY` and `FIELD_EMAIL_FROM` are hosted values; a domain Avi controls must be verified there. The site-wide daily cap for email is 90.

**WhatsApp.** A separate queue, `account_code_jobs`, not the reminder outbox: a code must never wait behind reminders, and it needs no reminder consent record. A job holds the phone and the code encrypted (AES-GCM, key derived from `FIELD_AUTH_SECRET`); both are erased when claimed or expired. A job expires with its code and is never retried after an unknown result.
The relay gains a `claim-code` action. The Worker returns only `{id, phone, code}`. The relay accepts a code only if it is six digits and writes the message itself from a fixed text, so the Worker cannot use it to send other text. These jobs do not use `approvedNumbers`; the relay applies its own cap of 30 code messages an hour. Its ledger stores the job id but neither the code nor a fingerprint of it. `claim-code` needs its own `FIELD_AUTH_RELAY_TOKEN`, different from the reminder token. The relay machine is inside the sign-in trust boundary: whoever controls it, its token, or the linked WhatsApp account (which keeps sent messages) can read live codes. The heartbeat reports whether codes are enabled, so the sign-in page offers WhatsApp only when it can send. Both sides have a separate switch (`FIELD_AUTH_ENABLE_WHATSAPP`, `enableCodes`), off by default. Reminder sending rules do not change.
The relay loop wakes every 5 seconds for codes and does its full pass every 15. Target: 20 seconds typical. Check host request charges for that polling before choosing a host.

**Ban risk.** Invite messages ask people to save the sender and message it once. Do not use a personal number as sender.

## Failure behaviour

| Failure | Result |
| --- | --- |
| Relay down or unpaired | Phone entry points to email |
| Email service down | Email entry says try later; WhatsApp still works |
| Both down | Existing sessions continue; no new sign-ins |
| `FIELD_AUTH_SECRET` missing or short | Sign-in closed with 503 |
| Database down | 503, as today |

## Testing

Test-first for: wrong, expired and reused codes; attempt and send limits under concurrent requests; identical replies for unknown contacts; forged headers; session theft from another challenge; revocation; first-Admin claim; last-Admin rule; invite acceptance by either contact; contact uniqueness; extra-check expiry; relay refusing any non-six-digit code and enforcing its cap. Existing suites that inject `oai-authenticated-*` headers move to one shared helper that creates a session. Browser tests cover phone entry, email entry and iPhone-width layout. `scripts/preview.mjs` creates a local Admin session.

## Build order

0. Prove on the public ChatGPT test site: outbound HTTPS, `ctx.waitUntil`, a `__Host-` cookie, a client address, and what 5-second polling costs. If any needed one fails, the target is Cloudflare.
1. Contacts, sessions, email codes and the identity switch, with every existing suite green.
2. Invites, first Admin, extra check, contact replacement.
3. WhatsApp queue and relay.
4. Operator guide, host test, documents.

The target uses its own new database, never version 33's.

## Left to the builder

Table column details, file layout, wording, and the shared test helper's shape.
