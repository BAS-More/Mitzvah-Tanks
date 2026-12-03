# Private ChatGPT Sites test

> **Superseded in part.** Phone and email sign-in replaces the identity and bypass steps below. Those steps are marked Superseded. The site must be public, not private. The replacement steps are described in [Publishing phone and email sign-in](../community-operations.md#publishing-phone-and-email-sign-in). They are NOT YET VERIFIED (Tasks 4 to 7).

This test decides whether ChatGPT Sites can host the signed-in pilot. It has not been run. Use a new site with its own empty D1 database and R2 bucket, and sample data only. Leave the existing private version 33 and its database unchanged.

OpenAI documents D1, R2, hosted secrets and a bypass token for service calls. Its page lists only an email and a name header for the signed-in visitor, while this app identifies people by `oai-authenticated-user-id`. Step 2 settles that. [OpenAI: data and connections](https://learn.chatgpt.com/docs/sites/data-and-connections)

## Operator steps

1. In ChatGPT, ask to create a new private site from this repository at `main`, with new D1 and R2 resources bound as `DB` and `BUCKET`. Ask it to run `npm ci` and `npm run build`, and to apply every file in `drizzle/` in `drizzle/meta/_journal.json` order. Stop if it proposes to reuse the existing site, its database or its bucket. Superseded: keep link access set to **Just me**. The site must be public (see the banner above).
2. Superseded: the identity check below is replaced by phone and email sign-in. Identity now comes from a session cookie. Pass: JSON containing a non-empty `subject`. An `unauthenticated` reply means Sites does not send the user ID, so stop here.
3. In the site settings, add these as hosted values or secrets, then publish again. Create each token privately and keep it out of chats, files and Git.

   | Name | Value |
   | --- | --- |
   | `FIELD_INITIAL_ADMIN_EMAIL` | The email of the first Admin. Replaces `FIELD_INITIAL_ADMIN_ID`. The Worker reads it in `worker/auth.mjs`. |
   | `FIELD_JOBS_TOKEN` | Secret: at least 32 random characters |
   | `FIELD_WA_RELAY_TOKEN` | Secret: a different value, at least 32 random characters |
   | `FIELD_WA_RELAY_ORIGIN` | The site's exact HTTPS origin |

   Leave `FIELD_WA_ENABLE_SEND` unset, so nothing is sent. Reload the site and check that the owner is Admin.
4. Superseded: do not generate a Sign in with ChatGPT bypass token for sign-in. Sign-in does not use ChatGPT, and the site must be public. Whether the minute jobs need a bypass token on a public site is NOT YET VERIFIED.

## Machine checks

Run these on Linux or WSL from the repository root, under a private state folder. Each `init` asks for the tokens with hidden input.

```sh
python3 ops/waha/host.py jobs-init --state ~/.local/state/mitzvah-sites-test
python3 ops/waha/jobs.py --once --state ~/.local/state/mitzvah-sites-test
python3 ops/waha/host.py init --state ~/.local/state/mitzvah-sites-test
python3 ops/waha/relay.py --status-only --state ~/.local/state/mitzvah-sites-test
```

Use fictional numbers in `init`, such as `15550100100` for the sender and `15550100101` for the test recipient. Without WAHA running, the last command ends with `Connection check unavailable`. It still reports to the site first, so the result is read in Admin.

| Check | Pass |
| --- | --- |
| Signed-in identity | Superseded. Identity comes from the session cookie. NOT YET VERIFIED on a hosted site. |
| Jobs | `jobs.py --once` prints `ok` |
| Sign-in gate | Superseded. Sign-in no longer passes through a ChatGPT gate. |
| Jobs token | With a wrong jobs token and the bypass token, the result is `HTTP 403` |
| Relay | Admin → **WhatsApp reminders → Delivery setup and queue** shows a fresh check-in |
| Forged identity | Superseded. No code in `worker`, `app`, `scripts` or `ops` reads `oai-authenticated-*` headers. Sessions replace it. NOT YET VERIFIED on a hosted site. |
| Storage | One sample receipt uploads and reads back |

A sign-in page can answer with success, so `jobs.py` accepts only the exact job report. `HTTP 302` or `unexpected reply` usually means the gate refused the token.

**Decision.** If identity, jobs, relay or forged identity fails, use a separate Cloudflare deployment. The forged-identity check mattered most while the app trusted that header. It is superseded now, because identity comes from sessions. A pass does not qualify the anonymous visitor form: a private site can intercept it, and one public visitor site sharing this database is undocumented. Review the Sites terms before storing real licences, bank details or visitor information.
