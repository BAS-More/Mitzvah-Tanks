# Host proof for sign-in (Task 0 gate)

Status: **not yet run on a real host.** Nothing below is proven until Avi fills in the results.

## What it checks

`worker.js` is a tiny standalone Worker with no secrets, database or storage. `GET /` returns JSON:

| Field | Meaning |
|---|---|
| `fetchStatus` | HTTP status from a keyless `POST https://api.resend.com/emails` (10 s timeout). If the call fails, the error name (for example `TimeoutError`). |
| `waitUntil` | `true` if `ctx.waitUntil` is a function. |
| `cookieEchoed` | `true` if the browser sent back the `__Host-mt_probe=1` cookie set by an earlier load. |
| `clientAddressHeaders` | Names only (never values) of `cf-connecting-ip`, `x-forwarded-for`, `x-real-ip` that were present. |

Any other path or method returns 404. Every response is `Cache-Control: no-store`.

`check.mjs` tests the file locally with a fake `fetch` (`node qa-support/host-proof/check.mjs`). It does not test a host.

## Steps

1. Open ChatGPT (the one you use to publish Sites).
2. Attach or paste the contents of `qa-support/host-proof/worker.js`.
3. Paste this prompt:

   > Publish the attached worker.js as a brand-new, separate, throwaway public ChatGPT Site. Do not attach a D1 database or R2 storage. Use it exactly as given, as an ES-module Worker. Change nothing else, and leave all my existing Sites alone. Tell me the new Site's address.

4. Open the new address in a browser. Copy the JSON.
5. Reload the same address. Copy the JSON again.
6. Fill in the table below and the decision line. If any required row fails, the answer is Cloudflare.
7. When done, ask ChatGPT to unpublish the throwaway Site (optional).

## Results (to be filled in)

| Check | Pass when | Load 1 | Load 2 | Result |
|---|---|---|---|---|
| `fetchStatus` | 401, or another Resend response | | | not run |
| `waitUntil` | `true` | | | not run |
| `cookieEchoed` | `false` on load 1, `true` on load 2 | | | not run |
| `clientAddressHeaders` | informational (record which names appear) | | | not run |

## Volume and charges

One claim every 5 seconds is 12 per minute, 17,280 per day, **518,400 requests per month** (30 days).

Published charges, looked up 2026-12-03 from official pages only (figures are as read on those pages that day):

- **ChatGPT Sites** ([help article](https://help.openai.com/en/articles/20001339-creating-and-using-chatgpt-sites)): Sites hosting is currently included with ChatGPT Plus and Pro, and usage and storage limits still apply. Running, hosting and traffic usage is counted separately from Codex usage. **No request, CPU-time or outbound-fetch figures are published on that page, so whether 518,400 requests per month fits cannot be determined from published charges.** Only database size (10 GB per Site) is stated.
- **Cloudflare Workers** ([pricing](https://developers.cloudflare.com/workers/platform/pricing/)): Free plan is 100,000 requests per day and 10 ms CPU time per invocation. Paid plan includes 10 million requests and 30 million CPU ms per month, then $0.30 per million requests and $0.02 per million CPU ms. Outbound subrequests are not billed.
- **Cloudflare D1** ([pricing](https://developers.cloudflare.com/d1/platform/pricing/)): Free is 5 million rows read and 100,000 rows written per day. Paid includes 25 billion rows read and 50 million rows written per month.

Fit: 17,280 requests per day is about 17% of the Cloudflare Free daily request cap, and 518,400 per month is about 5% of the Paid inclusion, so request volume fits on Cloudflare. Whether each claim stays under 10 ms CPU (Free) is not measured here. D1 rows per claim are not estimated. For Sites the volume is unverified until OpenAI publishes limits.

## Decision

Decision: pending
