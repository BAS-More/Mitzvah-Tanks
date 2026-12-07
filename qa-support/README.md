# Mitzvah Tank test harnesses

Release-review work merged into `main` through PR #1 and PR #2 adds signed-in field tests to the original practice and account suites. The numbered practice checks and archived release suites keep their original fixtures. [Branch and acceptance evidence, 3 December 2026 Melbourne time](../docs/validation/FIELD-PILOT.md)

## Run the current checks

From this directory in a checkout, use Bash, Node 24, npm, Python 3.11+ and OpenSSL. The browser fixtures start and stop loopback servers using Unix process-group signals. The verified environment used Node 24.22.3, Python 3.12 and Playwright 1.62.0.

```bash
QA_DIR="$PWD"
PROJECT_ROOT="$(git rev-parse --show-toplevel)"
(cd "$PROJECT_ROOT" && npm ci && npm run build)
npm ci --prefix "$QA_DIR"
python3 -m venv "$QA_DIR/.venv"
"$QA_DIR/.venv/bin/python" -m pip install -r "$QA_DIR/requirements.txt"
npx -y playwright@1.63.0 install chromium-headless-shell
PYTHON="$QA_DIR/.venv/bin/python" bash "$QA_DIR/run-current.sh"
```

Playwright is pinned to 1.62.0 in [requirements.txt](requirements.txt): 1.65 times out on the fake-clock "Send code again" clicks in the account tests. The runner stops at the start if another version is installed.

The browser is pinned separately, to Chromium 153 (headless shell build 1243, installed by Playwright 1.63.0). Chromium 151, which Playwright 1.62.0 installs, does not send the `online` event to a page that the service worker served while offline, so the offline-queue checks cannot reconnect. The runner uses build 1243 from the Playwright browser cache and stops at the start if it is missing. An existing compatible browser can be selected instead with `CHROMIUM_EXECUTABLE`. Set `MT_APP_ROOT` to run against a different built checkout. The project uses `node:sqlite` and a fresh in-memory database for each preview test. All account records, test payment details and media fixtures are synthetic.

## Signed-in field and WhatsApp checks

The current runner exercises the organiser’s **Fleet → View tank → View shift** path, Driver and Bochur sign-in, replacement offers, custody, stock, private media, visitor intake, spending approvals and offline recovery. The two-profile browser tests use synthetic identities. [Current runner](run-current.sh) · [Field-pilot evidence](../docs/validation/FIELD-PILOT.md)

For the messaging path, the local integration connects the staff and machine Workers, SQLite and the production relay code to a simulated WAHA device over loopback. It checks pickup and help alerts, receipt IDs, quoted acknowledgements, interrupted delivery and opt-out. The separate relay suite exercises Linux setup and provider response handling. These results qualify the local implementation. The protected Sites version 33 release predates this branch. Installation, pairing, independent handset receipt and reboot recovery on the designated host remain pilot acceptance steps. [Integrated test](../docs/validation/field-waha-e2e.py) · [Relay tests](../ops/waha/test_relay.py) · [WhatsApp pilot](../docs/validation/WHATSAPP-PILOT.md)

## Original account and practice checkpoint

The 14 entry points listed below passed against Sites source `e35e226c81f23054bdc39c5a05e6cf82bca66e97` on 3 December 2026 Melbourne time. The checks ran locally. The Sites identity provider and real phone delivery require separate live acceptance.

| Files | Verified coverage |
| --- | --- |
| `accounts/accounts.py`, `ui.py` | Membership requests, approval, role homes, administrator access, revocation and restoration. The browser exercised all 19 practice walkthrough steps. |
| `accounts/invites.py`, `positions.py` | Bulk invitations, assigned positions, redemption by a matching account, revocation, position editing and stale-version responses. |
| `accounts/preview-safety.py`, `sw_check.py`, `d1-adapter.mjs` | Local administrator fixture boundaries, service worker cache cleanup, SQLite transaction rollback, metadata and statement behaviour in the preview adapter. |
| `component/account-sqlite-smoke.mjs`, `crew-invite-sql.mjs` | SQL-backed member, position and invitation operations including concurrent changes. |
| `component/account-position-ui.py`, `account-ui.py`, `invite-ui-smoke.cjs`, `mobile-guide-tests.cjs` | Position editor, account navigation, client-side invitation states and mobile installation controls. |
| `component/backup.mjs` | Encrypted export and restore. The full drill, `docs/validation/drive-backup.py`, needs Python 3.11 and the `cryptography` package. |
| `component/receipt-cas.mjs` | Multiple receipts, eight-image limit, append, retry, conflicting updates, rollback, finance approval and ownership checks using an in-memory object store. |

An early isolated account UI fixture assumed that `/#settings` opened practice. The current application preserves that fragment on the account home and displays the Positions screen. The recovered component check loads the current account modules, supplies the position catalogue fixture and asserts the current URL and visible heading. The full browser suite also exercises the normal member UI against the local worker.

## Earlier releases

The hashes below identify commits in the Sites source history. Use a matching built source tree as the current directory, or set `MT_APP_ROOT` to one. Install this archive’s npm dependencies for the DOM tests and Python Playwright for the browser tests.

| Directory | Source revision and use |
| --- | --- |
| `historical/fieldbook` | `eb1613d62eba3ac792890e7ffe4c2567558c6b7e`. All ten entry points passed against an export of that revision, including `decode`, `smoke`, `finance`, `keys`, `roster-stock`, `visitor`, `conflict`, `api`, `tour` and `site-review` (each a `.cjs` file). They cover the original 18-step tour and independently decode its QR image. |
| `historical/messages` | `0c706f975ea35f07a891ec95de1a7ad10c910754`. The local worker used for the archive checks matched that release byte for byte. `role-home-buttons.py`, `tour19.py` and `shared-search.py` passed. Other recovered scripts preserve earlier iterations of messaging, recipient selection, position settings and screen capture. Their expected recipient lists and labels refer to the sample data of their iteration. |
| `historical/expenses` | `5601d3e210c84ad9c98cf3daa785aa7d6be20747` is the source-era checkpoint. Both entry points passed against an export of this revision. Run `npm install --prefix "$QA_DIR/historical/expenses"` for its pinned canvas library, then `node "$QA_DIR/historical/expenses/practice.mjs"` and `node "$QA_DIR/historical/expenses/run.mjs"`. These use synthetic receipts, SQLite and an in-memory bucket. |

Example for a built historical checkout:

```bash
cd "$MT_APP_ROOT"
node "$QA_DIR/historical/fieldbook/tour.cjs"
```

## Initial API tests

The [initial standalone API tests](historical/initial-api/README.md) retain their matching early handler and SQLite migration. All four passed on Node 24.22.3. Run them independently of the current Worker.

## WhatsApp connector evidence

[Selected upstream results](openwa/upstream-tests.json) record the original isolated evaluation of [rmyndharis/OpenWA](https://github.com/rmyndharis/OpenWA/tree/89ef2e3add08c36928d85bc4db9c5095858ed1a0), version 0.34.0. The idempotent-send suite passed 13 tests. Seven selected endpoint and webhook tests passed across two suites, and their filter skipped 41 other cases. These results establish local message handling and callback behaviour. Device pairing, an actual WhatsApp delivery and delivery reliability remain unverified.

The connector review also considered a separate project, `open-wa/wa-automate-nodejs` v5.15.0 at `ce140547966c343a51bfb4b2bf7ba1575fa2237d`. The original ancillary test notes record 51 tagged integration tests and five additional loopback checks against a fake sender. Keep evidence for these two projects separate when selecting a provider.

Generated worker copies, third-party checkout contents, dependency installations, raw session stores, browser state, credentials and scratch mirrors are excluded. The current fixtures use the project’s own local preview and repository source. Superseded fixture-only server copies and baseline duplicates are represented by their final test suite.
