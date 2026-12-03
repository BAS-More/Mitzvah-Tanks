# Host proof for sign-in (Task 0 gate)

Status: **run on a throwaway public ChatGPT Site on 2026-12-03.** All required checks passed, and Avi chose to stay on ChatGPT Sites. The run proves `ctx.waitUntil` exists, not that background work completes.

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

## Results (2026-12-03)

| Check | Pass when | Load 1 | Load 2 | Result |
|---|---|---|---|---|
| `fetchStatus` | 401, or another Resend response | 401 | 401 | pass |
| `waitUntil` | `true` | `true` | `true` | pass |
| `cookieEchoed` | `false` on load 1, `true` on load 2 | `false` | `true` | pass |
| `clientAddressHeaders` | informational (record which names appear) | `cf-connecting-ip`, `x-real-ip` | same | recorded |

## Volume and charges

One claim every 5 seconds is 12 per minute, 17,280 per day, **518,400 requests per month** (30 days).

Published charges, looked up 2026-12-03 from official pages only (figures are as read on those pages that day):

- **ChatGPT Sites** ([pricing FAQ](https://learn.chatgpt.com/docs/pricing), [usage and cost](https://learn.chatgpt.com/codex/sites/usage-and-cost)): hosting is free through 2027-01-31; usage shows in the app from 2027-01-01; charges above the monthly allowance start 2027-02-01 for Plus, Pro and Business. Rates: 15 credits per 100,000 requests (a page visit typically makes 30-50 requests); 25 credits per month for a Site with storage (an empty database counts); 150 credits per GiB-month of database storage; 3.75 credits per GiB-month of file storage. Monthly allowance: 125 credits Plus, 375 Pro. The page says all your sites share one hosting allowance; hosting is separate from Codex usage. CPU-time and outbound-fetch charges: not published for Sites (not listed on the page).
- **Cloudflare Workers** ([pricing](https://developers.cloudflare.com/workers/platform/pricing/), [limits](https://developers.cloudflare.com/workers/platform/limits/)): Free plan is 100,000 requests per day and 10 ms CPU time per invocation. Paid plan includes 10 million requests and 30 million CPU ms per month, then $0.30 per million requests and $0.02 per million CPU ms. Outbound subrequests are not billed.
- **Cloudflare D1** ([pricing](https://developers.cloudflare.com/d1/platform/pricing/)): Free is 5 million rows read and 100,000 rows written per day. Paid includes 25 billion rows read and 50 million rows written per month.

Fit: Cloudflare: 17,280 requests per day is about 17% of the Free daily cap and 518,400 per month is about 5% of the Paid inclusion, so requests fit. Whether each claim stays under 10 ms CPU (Free) is not measured, and D1 rows per claim are not estimated. ChatGPT Sites: 518,400 requests is about 78 credits (5.184 x 15), plus 25 for storage, about 103 credits per month, against 125 on Plus (375 on Pro). That is before database storage, page visits (30-50 requests each) and any other Site on the same account, which share the one allowance. **The Plus margin is thin (about 22 credits); Pro has ample room.** No Sites charges apply before 2027-02-01.

## Decision

Decision: **ChatGPT Sites** (Avi, 2026-12-03). Check hosting usage in the app in January 2027, before charges start on 2027-02-01.
