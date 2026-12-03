# Private ChatGPT Sites test (earlier pilot)

> **Superseded in part.** This page describes the earlier test of a private ChatGPT Site, before sign-in by code. With phone and email sign-in the site is public. The identity and bypass steps below apply only to that earlier private-Site mode and are marked Superseded. The steps for the public site are in [Publishing phone and email sign-in](../community-operations.md#publishing-phone-and-email-sign-in). Their hosted behaviour is NOT YET VERIFIED.

This test was written to decide whether a private ChatGPT Site could host the pilot that signed people in with ChatGPT. It has not been run, and with sign-in by code it will not be run in this form. Use a new site with its own empty D1 database and R2 bucket, and sample data only. Leave the existing private version 33 and its database unchanged.

OpenAI documents D1, R2, hosted secrets and a bypass token for service calls. Its page lists only an email and a name header for the signed-in visitor. The app before sign-in by code identified people by `oai-authenticated-user-id`, and step 2 was to settle that. The app now identifies people by a session cookie instead. [OpenAI: data and connections](https://learn.chatgpt.com/docs/sites/data-and-connections)

## Operator steps

1. In ChatGPT, ask to create a new private site from this repository at `main`, with new D1 and R2 resources bound as `DB` and `BUCKET`. Ask it to run `npm ci` and `npm run build`, and to apply every file in `drizzle/` in `drizzle/meta/_journal.json` order. Stop if it proposes to reuse the existing site, its database or its bucket. Private-Site mode only: keep link access set to **Just me**. For sign-in by code the site must be public.
2. Superseded, private-Site mode only: this identity check is replaced by phone and email sign-in, where identity comes from a session cookie. It passed when the reply held a non-empty `subject`. An `unauthenticated` reply meant Sites did not send the user ID.
3. In the site settings, add these as hosted values or secrets, then publish again. Create each token privately and keep it out of chats, files and Git.

   | Name | Value |
   | --- | --- |
   | `FIELD_INITIAL_ADMIN_EMAIL` | The email of the first Admin. Replaces `FIELD_INITIAL_ADMIN_ID`. The Worker reads it in `worker/auth.mjs`. |
   | `FIELD_AUTH_SECRET` | Secret: at least 32 random characters, different from every other token |
   | `FIELD_EMAIL_API_KEY`, `FIELD_EMAIL_FROM` | The Resend key, and a sender on a domain you control (see community operations) |
   | `FIELD_JOBS_TOKEN` | Secret: at least 32 random characters |
   | `FIELD_WA_RELAY_TOKEN` | Secret: a different value, at least 32 random characters |
   | `FIELD_WA_RELAY_ORIGIN` | The site's exact HTTPS origin |

   Leave `FIELD_WA_ENABLE_SEND` unset, so nothing is sent. Then sign in with the first Admin's email: the first Admin is made by an emailed code, and nothing recognises the site owner by identity any more.
4. Private-Site mode only: generate a Sign in with ChatGPT bypass token for the minute jobs and the relay. Sign-in by code does not use ChatGPT and the site must be public. Whether the minute jobs need a bypass token on a public site is NOT YET VERIFIED.

## Machine checks

Run these on Linux or WSL from the repository root, under a private state folder. Each `init` asks for the tokens with hidden input. Press Enter at the optional prompts you do not need: the bypass token outside private-Site mode, and the sign-in code token unless you test codes.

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
| Sign-in gate | Superseded, private-Site mode only. Sign-in by code does not pass through a ChatGPT gate. |
| Jobs token (private-Site mode) | With a wrong jobs token and the bypass token, the result is `HTTP 403`. On a public site, whether a bypass token is needed is NOT YET VERIFIED. |
| Relay | Admin → **WhatsApp reminders → Delivery setup and queue** shows a fresh check-in |
| Forged identity | Superseded. No code in `worker`, `app`, `scripts` or `ops` reads `oai-authenticated-*` headers. Sessions replace it. NOT YET VERIFIED on a hosted site. |
| Storage | One sample receipt uploads and reads back |

A sign-in page can answer with success, so `jobs.py` accepts only the exact job report. `HTTP 302` or `unexpected reply` usually means the gate refused the token.

**Decision (private-Site mode).** If identity, jobs, relay or forged identity failed, the plan was a separate Cloudflare deployment. The forged-identity check would have mattered most while the app trusted that header. It is superseded, because identity comes from sessions, and no code under `worker`, `app`, `scripts` or `ops` reads an `oai-authenticated-*` header. A pass would not have qualified the anonymous visitor form: a private site can intercept it, and one public visitor site sharing this database is undocumented. Review the Sites terms before storing real licences, bank details or visitor information.
