# Private ChatGPT Sites test

This test decides whether ChatGPT Sites can host the signed-in pilot. It has not been run. Use a **new, private** site with its own empty D1 database and R2 bucket, and sample data only. Leave the existing private version 33 and its database unchanged.

OpenAI documents D1, R2, hosted secrets and a bypass token for service calls. Its page lists only an email and a name header for the signed-in visitor, while this app identifies people by `oai-authenticated-user-id`. Step 2 settles that. [OpenAI: data and connections](https://learn.chatgpt.com/docs/sites/data-and-connections)

## Operator steps

1. In ChatGPT, ask to create a new private site from this repository at `main`, with new D1 and R2 resources bound as `DB` and `BUCKET`. Ask it to run `npm ci` and `npm run build`, and to apply every file in `drizzle/` in `drizzle/meta/_journal.json` order. Stop if it proposes to reuse the existing site, its database or its bucket. Keep link access set to **Just me**.
2. Signed in as the owner, open `/api/account/session` on the new site. Pass: JSON containing a non-empty `subject`. An `unauthenticated` reply means Sites does not send the user ID, so stop here.
3. In the site settings, add these as hosted values or secrets, then publish again. Create each token privately and keep it out of chats, files and Git.

   | Name | Value |
   | --- | --- |
   | `FIELD_INITIAL_ADMIN_ID` | The `subject` from step 2 |
   | `FIELD_JOBS_TOKEN` | Secret: at least 32 random characters |
   | `FIELD_WA_RELAY_TOKEN` | Secret: a different value, at least 32 random characters |
   | `FIELD_WA_RELAY_ORIGIN` | The site's exact HTTPS origin |

   Leave `FIELD_WA_ENABLE_SEND` unset, so nothing is sent. Reload the site and check that the owner is Admin.
4. Ask ChatGPT to generate a Sign in with ChatGPT bypass token for this site. Anyone holding it can pass the site's sign-in gate. Generating another token replaces it.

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
| Signed-in identity | Step 2 returns a `subject`, and it is unchanged after signing out and in again |
| Jobs | `jobs.py --once` prints `ok` |
| Sign-in gate | Without the bypass token in `jobs.json`, the result is not `ok` |
| Jobs token | With a wrong jobs token and the bypass token, the result is `HTTP 403` |
| Relay | Admin → **WhatsApp reminders → Delivery setup and queue** shows a fresh check-in |
| Forged identity | A request with the bypass token and an invented `oai-authenticated-user-id` header to `/api/account/session` returns `unauthenticated` |
| Storage | One sample receipt uploads and reads back |

A sign-in page can answer with success, so `jobs.py` accepts only the exact job report. `HTTP 302` or `unexpected reply` usually means the gate refused the token.

**Decision.** If identity, jobs, relay or forged identity fails, use a separate Cloudflare deployment. The forged-identity check matters most, because the app trusts that header. A pass does not qualify the anonymous visitor form: a private site can intercept it, and one public visitor site sharing this database is undocumented. Review the Sites terms before storing real licences, bank details or visitor information.
