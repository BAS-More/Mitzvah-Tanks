# Phone and Email Sign-in Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Invited members sign in with a phone (WhatsApp code) or an email (email code), with no ChatGPT account.

**Architecture:** A new `worker/auth.mjs` owns contacts, code challenges and cookie sessions. `accountIdentity` resolves the session, so `currentAccount` and its callers keep their shape. Email goes through Resend after the reply; WhatsApp codes wait in an encrypted queue that the Linux relay claims.

**Tech Stack:** Cloudflare-style Worker, D1, R2, Web Crypto, Resend HTTP API, Python standard-library relay, `node:sqlite` and Playwright tests.

**Spec:** `docs/superpowers/specs/2026-12-03-phone-email-sign-in-design.md`

## Global Constraints

- No new npm or Python dependency.
- Worker modules share one scope through `scripts/build.mjs`; prefix new top-level names with `auth`. Add `auth` to that module list before `members`.
- Codes: six digits, 10 minutes, one use, five attempts per challenge, three live challenges per contact.
- Per contact: one send per 60 s, 5 an hour, 10 a day, known or unknown. Site: 60 an hour, 300 a day, 90 emails a day, real sends only.
- Sessions: 30 days idle, 90 days total. Cookie `__Host-mt_session`; challenge cookie `__Host-mt_challenge`. Both `Secure; HttpOnly; SameSite=Lax; Path=/`.
- Never trust an `oai-authenticated-*` header. Never log, return or store in plain text a code, session value or provider key.
- `FIELD_AUTH_SECRET` and `FIELD_AUTH_RELAY_TOKEN`: at least 32 characters, different from each other and from every other token.
- Limits are enforced inside the SQL write, not by read-then-write.
- Git: stage explicit paths, run `gitleaks git --pre-commit --staged --no-banner --redact .` before each commit, never push or merge without Avi's OK. Subagents never run `git checkout -- <path>`, `git restore`, `git reset --hard`, `git clean`, `git stash`, `git branch -D` or `git worktree remove --force`; work is committed and merged before any deletion.

## Review Focus

1. A code pasted with spaces ("123 456") signs in. (Task 2)
2. `0412 345 678`, `+61 412 345 678` and `61412345678` are one contact; `Name@Example.com` equals `name@example.com`. (Task 1)
3. Several phone-only members, all with an empty email, can be invited and activated. (Task 5)
4. Two tabs submit the same correct code at once: exactly one session is created. (Task 2)
5. A relay outage between requesting a code and claiming it never delivers an expired code. (Task 7)

---

### Task 0: Host proof (gate)

**Files:** Create `qa-support/host-proof/worker.js`, `qa-support/host-proof/README.md`

**Interfaces:** Produces the decision "Sites" or "Cloudflare", recorded in the README.

- [ ] **Step 1:** Write a standalone Worker whose `GET /` returns JSON `{fetchStatus, waitUntil, cookieEchoed, clientAddressHeaders}`: it fetches `https://api.resend.com/emails` with no key, reports only the status, reports whether `ctx.waitUntil` is a function, sets `__Host-mt_probe=1` and reports whether it came back, and lists the names (never values) of present headers among `cf-connecting-ip`, `x-forwarded-for`, `x-real-ip`.
- [ ] **Step 2:** Avi publishes it to a separate, throwaway ChatGPT Site (not the test site's code). Open it twice. Pass: `fetchStatus` is 401 (or another Resend response), `waitUntil` true, `cookieEchoed` true on the second load.
- [ ] **Step 3:** Work out monthly requests at one claim every 5 s (518,400) against the host's published charges. Record the result and the decision. Any required failure means Cloudflare.
- [ ] **Step 4:** Commit `test: add host proof for sign-in`.

Tasks 1 to 7 do not depend on the outcome and may run in parallel with Avi's part.

### Task 1: Schema, contacts and hashing

**Files:** Create `drizzle/0012_account_auth.sql`, `worker/auth.mjs`, `qa-support/component/auth.mjs`. Modify `drizzle/meta/_journal.json`, `scripts/build.mjs`, `qa-support/run-current.sh`.

**Interfaces – Produces:**
- Tables `account_contacts`, `account_challenges`, `account_send_counts`, `account_sessions`, `account_code_jobs`; `crew_invites` rebuilt with nullable `email`, nullable `phone`, a check that one is present, and one pending invite per email and per phone.
- `authContact(value: unknown): {kind:'phone'|'email', value:string} | null`
- `authSecretReady(env): boolean`
- `authMac(env, purpose: string, value: string): Promise<string>` (hex HMAC-SHA-256)
- `authSeal(env, text): Promise<string>`, `authOpen(env, sealed): Promise<string>` (AES-GCM; key by HKDF from `FIELD_AUTH_SECRET`)

- [ ] **Step 1:** Write tests in `qa-support/component/auth.mjs`:

```js
for (const v of ['0412 345 678','+61 412 345 678','61412345678'])
  assert.deepEqual(authContact(v), {kind:'phone', value:'61412345678'});
assert.deepEqual(authContact(' Name@Example.com '), {kind:'email', value:'name@example.com'});
for (const v of ['', '12345', '0312', 'a@b', 'a b@c.com', 'x'.repeat(250)+'@c.com', null, {}]) assert.equal(authContact(v), null);
assert.notEqual(await authMac(env,'code','1'), await authMac(env,'session','1'));
assert.equal(await authOpen(env, await authSeal(env,'123456')), '123456');
assert.equal(authSecretReady({FIELD_AUTH_SECRET:'short'}), false);
// account_contacts refuses the same (kind,value) twice; crew_invites refuses a row with neither contact
// and accepts two pending phone-only invites with NULL email and different phones
```

- [ ] **Step 2:** Run `node qa-support/component/auth.mjs`. Expected: FAIL, `authContact` missing.
- [ ] **Step 3:** Implement. Phone and email rules follow the tests; numbers are 8 to 15 digits after normalising.
- [ ] **Step 4:** Run `npm run build && node qa-support/component/auth.mjs`. Expected: PASS. Run `node qa-support/component/crew-invite-sql.mjs`. Expected: PASS against the rebuilt table.
- [ ] **Step 5:** Commit `feat: add sign-in schema and contact rules`.

### Task 2: Code challenges and sessions

**Files:** Modify `worker/auth.mjs`, `worker/entry.js` (`fetch(req, env, ctx)`, route `/api/auth/*`), `qa-support/component/auth.mjs`

**Interfaces – Consumes:** Task 1. **Produces:**
- `POST /api/auth/start {contact, inviteToken?}` → 202 `{sent:true}` and the challenge cookie
- `POST /api/auth/verify {code}` → 200 `{signedIn:true}` and the session cookie, or 401 `{error:'wrong_or_expired_code'}`
- `POST /api/auth/sign-out`, `POST /api/auth/sign-out-everywhere` → 200
- `authSession(request, env): Promise<{memberId, sessionId, checkedAt} | null>`
- `authCreateSession(env, memberId): Promise<string>` (the `Set-Cookie` value)
- `authDeliver(env, contact, code, challengeId): Promise<void>`, replaced by Tasks 4 and 7

- [ ] **Step 1:** Write failing tests, one per line, driving the built Worker with a fake `authDeliver` sink: correct code signs in; `"123 456"` signs in; wrong code five times blocks the sixth even if correct; expired at 600 s; reuse refused; a code from another browser's challenge refused; two concurrent correct verifies create one `account_sessions` row; unknown and known contacts give equal status, body and header names; second send inside 60 s, sixth in an hour and eleventh in a day deliver nothing but still answer 202; random unknown contacts do not move the site counters; three live challenges per contact; a cross-origin POST is 403; session dies at 30 idle days and at 90 total days; sign-out deletes one row and sign-out-everywhere all of the member's; a revoked member's session is refused at once; missing or short secret gives 503.
- [ ] **Step 2:** Run. Expected: FAIL with 404 on `/api/auth/start`.
- [ ] **Step 3:** Implement. Use `crypto.getRandomValues` with rejection sampling for the code; refresh `last_used` at most hourly; compare MACs in constant time; claim a challenge with one conditional UPDATE; run delivery through `ctx?.waitUntil` and otherwise await it.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit `feat: add code challenges and sessions`.

### Task 3: Identity switch

**Files:** Modify `worker/members.mjs`, `worker/member-invites.mjs`, `worker/positions.mjs`, `worker/reimbursement-profile.mjs`, `worker/api.mjs` (`expenseReceipt`), `worker/field-media.mjs` (4 `rbMember` calls), `scripts/preview.mjs`, every test using `oai-authenticated-*` (`git grep -l "oai-auth" -- qa-support scripts docs/validation`). Create `qa-support/session-fixture.mjs`.

**Interfaces – Produces:**
- `accountIdentity(request, env): Promise<{subject, email, name, memberId, checkedAt} | null>`
- `rbMember(request, env): Promise<object | null>`, keyed by member id; `expenseReceipt` uses `subject`
- `sessionCookie(db, memberId): Promise<string>` for Node tests
- Preview, with the local fixture flag only: header `x-preview-member` becomes a local session for that member

- [ ] **Step 1:** Add tests: every `oai-authenticated-*` header, alone or with an invalid cookie, gives 401 on session, roster, receipt and reimbursement routes; a valid session succeeds; the preview ignores `x-preview-member` without the fixture flag.
- [ ] **Step 2:** Run. Expected: FAIL, forged header returns 200.
- [ ] **Step 3:** Implement, await every changed call, remove `/api/account/request` and its tests, and move the suites to the fixture.
- [ ] **Step 4:** Run `qa-support/run-current.sh`. Expected: every check passes; `git grep -n "oai-authenticated" -- worker app scripts` prints nothing.
- [ ] **Step 5:** Commit `feat: identify members by session`.

### Task 4: Email delivery and first Admin

**Files:** Modify `worker/auth.mjs`, `worker/members.mjs`, `worker/field-jobs.mjs`, `ops/waha/jobs.py`, `ops/waha/test_relay.py`. Test: `qa-support/component/auth.mjs`

**Interfaces – Produces:** `authSendEmail(env, to, code): Promise<boolean>`; `authCleanup(env): Promise<void>`, added to `fieldRunJobs` as `signin` (and to `JOBS` in `jobs.py`); first-Admin claim by `FIELD_INITIAL_ADMIN_EMAIL`.

- [ ] **Step 1:** Failing tests with a fake `fetch`: one POST to `https://api.resend.com/emails` with bearer key and `FIELD_EMAIL_FROM`; provider failure or missing key still answers 202 and logs no address or code; the 91st email in a day is not sent; the initial email becomes Admin only while no Admin has ever existed (keep `owner_bootstrap`); two concurrent claims make one Admin; another email never does; cleanup removes expired challenges, sessions, jobs and old counters only. `jobs.py` accepts the four-job report and refuses the old three.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run the Node test and the relay suite. Expected: PASS.
- [ ] **Step 5:** Commit `feat: send sign-in codes by email`.

### Task 5: Invites, contacts and the extra check

**Files:** Modify `worker/member-invites.mjs`, `worker/members.mjs`, `worker/positions.mjs`, `worker/field-media.mjs`, `worker/auth.mjs`, `worker/entry.js`. Tests: `qa-support/component/crew-invite-sql.mjs`, `qa-support/component/auth.mjs`

**Interfaces – Produces:**
- Invite create body `{email?, phone?, name, role, positionId}`; acceptance is `start` with `inviteToken`, then `verify`, then `POST /api/invites/redeem {token, name}`
- `POST /api/auth/check/start`, `POST /api/auth/check/verify {code}`
- `authRecent(identity): boolean` (15 minutes); a gated route answers 403 `{error:'check_required'}`
- `POST /api/account/contacts {kind, value}` (own) and `POST /api/account/members/:id/contact` (Admin)

- [ ] **Step 1:** Failing tests: link without code, and code without link, both refused; either invited contact accepts; Admin invite needs both contacts; a contact held by another active or revoked member is refused; two phone-only invites both activate; an unverified contact cannot sign in; contact replacement ends sessions and no Admin can replace their own Admin contact that way; member, position, invite and contact writes, another person's payee details and another person's licence original need the check; own records and offline actions do not; the check goes to the other contact when there is one; with `FIELD_AUTH_ENABLE_WHATSAPP='true'` an Admin lacking a verified contact reaches only My account; last-Admin rule unchanged.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run both tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat: invite by phone or email and recheck sensitive actions`.

### Task 6: Screens

**Files:** Modify `app/account.html`, `app/account-invites.js`, `app/field-offline.js`, `app/field-offline.html`. Create `app/account-sign-in.js`. Modify `scripts/build.mjs`. Test: `qa-support/component/account-ui.py`, `qa-support/component/field-offline.py`, `qa-support/component/invite-ui-smoke.cjs`

**Interfaces – Consumes:** Task 2 and 5 routes. **Produces:** the spec's sign-in screen, My account contacts, an in-place prompt on `check_required` that then retries the action, sign-out by POST, offline unlock by either saved contact.

- [ ] **Step 1:** Failing browser tests at 375 px and desktop: phone entry, email entry, wrong code message, 60-second resend, `autocomplete="one-time-code"` and `inputmode="numeric"`, WhatsApp-unavailable message identical for any number, invite join keeps its token through sign-in, extra-check prompt retries once, offline copy unlocks with phone or email, no "ChatGPT" text anywhere.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run the three tests and `qa-support/run-current.sh`. Expected: PASS.
- [ ] **Step 5:** Commit `feat: add phone and email sign-in screens`.

### Task 7: WhatsApp codes

**Files:** Modify `worker/auth.mjs`, `worker/field-whatsapp-relay.mjs`, `ops/waha/relay.py`, `ops/waha/host.py`, `ops/waha/test_relay.py`, `drizzle/0012_account_auth.sql` (`codes` column on `field_wa_heartbeat`; unreleased, so edit in place). Test: `qa-support/component/auth.mjs`

**Interfaces – Produces:** relay action `{action:'claim-code'}` under `FIELD_AUTH_RELAY_TOKEN` → `{job:{id, phone, code}|null}`; heartbeat gains optional `codes:boolean`; relay config gains `codeToken` and `enableCodes` (default false).
Message text, fixed in the relay: `Your Mitzvah Tank sign-in code is 123456. It expires in 10 minutes. Do not share it.`

- [ ] **Step 1:** Failing Worker tests: reminder token refused on `claim-code` and the reverse; claim erases the sealed code and happens once; an expired or used challenge is never returned; `FIELD_AUTH_ENABLE_WHATSAPP` unset queues nothing; phone entry says unavailable unless a `paired` heartbeat with `codes:true` is under 60 s old.
- [ ] **Step 2:** Failing relay tests: any code not matching `[0-9]{6}\Z` or bad phone sends nothing; text is exactly as above; the 31st send in an hour is refused and the cap survives a restart; the ledger file contains neither the code nor its hash; timeout is never resent; codes are sent while a reminder is pending; `enableCodes:false` never claims; reminder `approvedNumbers` still blocks reminders; old heartbeats without `codes` still work.
- [ ] **Step 3:** Run both. Expected: FAIL. **Step 4:** Implement; wake every 5 s, full pass every 15 s. **Step 5:** Run both. Expected: PASS.
- [ ] **Step 6:** Commit `feat: send sign-in codes through the WhatsApp relay`.

### Task 8: Documents and whole check

**Files:** Modify `docs/community-operations.md`, `ops/waha/README.md`, `docs/graphs/architecture.md`, `docs/validation/FIELD-PILOT.md`, `docs/validation/SITES-TEST.md`, `README.md`, `HANDOVER.md`, `docs/handover/CONTINUE.md`

- [ ] **Step 1:** Document hosted values, Resend domain setup, first Admin, recovery, relay token, dedicated sender, and that the site must be public. Mark SITES-TEST.md superseded for identity and bypass steps. State only what was verified.
- [ ] **Step 2:** Run `qa-support/run-current.sh` and a security review of the branch diff. Expected: all checks pass, no unresolved finding. Report any check this machine cannot run by name (`field-waha-e2e.py` needs Node 24 in WSL).
- [ ] **Step 3:** Commit `docs: describe phone and email sign-in`. Ask Avi before pushing.
