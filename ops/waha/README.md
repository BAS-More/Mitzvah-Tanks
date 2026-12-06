# Private linked-device WhatsApp pilot

This kit links one dedicated WhatsApp account to an existing Linux host. WAHA runs locally. A small Python service pulls eligible reminders from the Fieldbook, checks consent and the current assignment with the Worker, sends through WAHA, and reports message receipts and replies. The host makes outbound connections. Its WAHA API and temporary pairing page bind to loopback.

## 1. Prepare the approved host and Worker

Use an existing Linux amd64 or arm64 machine with persistent storage, Python 3.9+, systemd user services, OpenSSL for the tests, and either rootless Podman or Docker Engine 28+ on a local Unix socket. Run the kit under one dedicated service account in a stable checkout. Check available capacity before starting the image. The connector review uses two vCPUs and 4 GB RAM as its planning figure.

Prepare the Fieldbook machine endpoint at `https://<relay-origin>/api/linked-device/relay`. The admin creates a high-entropy relay token in the existing secret manager. Configure that exact HTTPS origin, the dedicated sending number, the approved test recipients and the same token at the Worker. Start with sending disabled locally. With phone and email sign-in the site is public, so this endpoint has no ChatGPT gate and needs no `sitesToken`. That is NOT YET VERIFIED on a hosted public site. A private ChatGPT Site, the older mode, does need it (see section 2). The Worker’s configuration and member opt-in process are documented in the [pilot instructions](../../docs/validation/WHATSAPP-PILOT.md).

Run from the project checkout on the approved Linux host.

```sh
python3 ops/waha/test_relay.py
python3 ops/waha/host.py init
python3 ops/waha/host.py up
```

`init` prompts privately for the relay token, then for an optional Sites bypass token, then for an optional sign-in code token (see "Sign-in codes through this relay"), and creates a separate local WAHA API credential. It saves them in the service account’s mode-0600 configuration at `~/.local/state/mitzvah-waha/relay.json` inside a mode-0700 directory. Supply real numbers only for the approved phone pilot, with the country code and digits. `up` is the first command that pulls a container and changes the host. It creates one private container network, the session volume `mitzvah-waha-pilot-sessions`, and a named container. Repeating the command checks the existing container before starting it.

## 2. Pair the dedicated phone in person

From the operator’s workstation, open an SSH tunnel to the approved host using its normal SSH alias and service account. Keep the terminal open.

```sh
ssh -N -L 127.0.0.1:3816:127.0.0.1:3816 approved-waha-host
```

In a second terminal on that host run the following.

```sh
python3 ops/waha/host.py pair
```

Open the temporary loopback link it prints in the workstation browser. On the **dedicated sending phone**, open WhatsApp → **Linked devices → Link a device** and scan the QR displayed in that page. The sender number must match the configured business number. The three-minute pairing page closes on success or expiry. QR image bytes stay in memory. Keep the temporary URL private. The pairing command runs interactively, outside systemd and container logs.

```sh
python3 ops/waha/host.py status
python3 ops/waha/relay.py --once
```

`status` prints the session state and aggregate outbound counts. `--once` checks the actual GOWS engine, message-store configuration, expected phone and empty callback list. With local sends disabled it still imports eligible inbound verification messages, opt-outs and receipts.

In the older private-Site mode, where the endpoint is a private ChatGPT Site, `init` also accepts that site’s bypass token as `sitesToken`. The relay sends it to the Worker origin only, never to WAHA. This path is untested on a real site. Do not set it for a public site. [Sites test](../../docs/validation/SITES-TEST.md)

## 3. Start the relay after reboot

The host’s existing service manager supervises the relay. The generated user unit uses absolute paths to this checkout, plus an `ExecStartPre` check that starts or reuses the pinned private WAHA container. A single-process file lock protects the account’s outbound ledger. For rootless Podman, the user manager also supplies the login runtime directory.

```sh
mkdir -p ~/.config/systemd/user
python3 ops/waha/host.py unit > ~/.config/systemd/user/mitzvah-wa-relay.service
systemctl --user daemon-reload
systemctl --user enable --now mitzvah-wa-relay.service
systemctl --user status mitzvah-wa-relay.service
loginctl show-user "$USER" -p Linger
```

For unattended boot before login, an authorised host administrator can enable lingering for the service account with `loginctl enable-linger ACCOUNT`. With Docker Engine, its daemon must already be enabled at boot. After an authorised test restart, check the unit, the paired account and the pending counts. Stop the systemd unit before running a diagnostic one-shot manually.

## 4. Enable and verify one deliberate send

1. Use two approved test recipients. Each member signs into their own Fieldbook home, opts in, and sends the one-time verification text from the approved WhatsApp number. The number needs its country code; spaces, dashes, dots and brackets are fine (`+61 435 770 777`), anything else is refused. Verify the masked number and consent on the member’s screen.
2. Set the Worker’s send flag for the authorised pilot. Change only `enableSends` to `true` in the existing private `relay.json`. Keep its permissions at 0600. The relay rereads configuration every poll.
3. Trigger one planned shift reminder. Match the actual handset message, time, recipient and subsequent linked receipt with the corresponding Fieldbook record. Use WhatsApp’s **Reply** on that reminder to send **ACK** and verify the acknowledgement in the app.
4. Test **STOP** on the approved receiving phone before another due reminder, then check the absence of a further send. Change the driver and confirm the previous recipient’s reminder is cancelled. Complete the dedicated two-phone acceptance record before relying on this channel.

Setting `enableSends` back to `false` pauses new local claims while preserving inbound processing. An in-flight send can still reach the phone. Stopping the service stops inbound processing too.

## Daily health check

`health.py` checks the host once a day and alerts the operator only when something is wrong. It checks four things:
- the relay unit is active;
- WAHA is `WORKING` as the configured sender;
- the Worker accepts the relay's check-in;
- nothing is stuck. An incoming event counts as stuck if it is still pending after a 2-minute recheck, and a send counts as stuck if it has been in `sending` or `retry` for over an hour.

It never reads chat contents and never prints secrets.

The alert goes by WhatsApp from the linked sender. If that fails, for example because WhatsApp is the problem, it goes by email through Resend. On Sundays a healthy run sends a one-line all-clear, so a quiet week still shows the check ran. Exit status is 1 when it finds a problem.

Private settings sit beside `relay.json` in `~/.local/state/mitzvah-waha/alert.json`, mode 0600:

```json
{"phone": "<operator WhatsApp digits>", "email": "<operator email>", "resendKey": "<Resend sending-only key>", "from": "Mitzvah Tank relay <onboarding@resend.dev>"}
```

Resend's `onboarding@resend.dev` sender delivers only to the Resend account owner's address. Use a verified domain for any other recipient.

```sh
python3 ops/waha/health.py --test-alert   # one WhatsApp and one email, then exit
python3 ops/waha/health.py --all-clear    # full check, send the all-clear even on a weekday
```

The user units:

```ini
# ~/.config/systemd/user/mitzvah-wa-health.service
[Unit]
Description=Mitzvah Tank WhatsApp relay daily health check
[Service]
Type=oneshot
ExecStart=/usr/bin/python3 %h/Mitzvah-Tanks/ops/waha/health.py

# ~/.config/systemd/user/mitzvah-wa-health.timer
[Unit]
Description=Run the Mitzvah Tank relay health check every morning
[Timer]
OnCalendar=*-*-* 08:00:00 Australia/Melbourne
Persistent=true
RandomizedDelaySec=300
[Install]
WantedBy=timers.target
```

Then run `systemctl --user daemon-reload && systemctl --user enable --now mitzvah-wa-health.timer`. Run the synthetic tests with `cd ops/waha && python3 -m unittest test_health`.

## Delivery recovery and access

- The Worker durably leases an eligible job. The host records the lease in SQLite, revalidates it with the Worker immediately before transmission, and stores the WAHA message ID after provider acceptance. An interrupted submission becomes **unknown**. A duplicate lease returns the persisted outcome. Only an explicit rate-limit refusal qualifies for automatic retry. An operator reconciles unknowns against the dedicated sending account before arranging any replacement message.
- The Worker and host maintain independent allowlists. Inbound polling reads only those direct chats. A number hidden behind a WhatsApp LID must resolve to the approved phone. The relay retains inbound event identifiers for deduplication and clears each pending reply body after recording it at the Worker. It polls known outgoing IDs for refreshed delivery/read status for seven days. A quoted ACK must correlate to a specific outgoing message for that recipient.
- Use a dedicated WhatsApp account for this pilot. WAHA’s local session store contains linked-device credentials and message history. Protect the named volume, the private config and SQLite directory using the host’s existing access and encrypted-backup controls. Keep the service, container engine and its local host accounts trusted. Back up a consistent stopped instance before replacing the host; resume **one** linked instance. Never use a snapshot to resend an uncertain job.
- WAHA has no webhook destination here. Media fetching, link previews, QR output, container logs, Swagger and the dashboard are disabled. The Python relay validates certificates and hostnames on the external HTTPS connection and rejects redirects. Keep ports 3815 and 3816 off all public ingress and reverse proxies.

## Sign-in codes through this relay

The sign-in feature adds a second job type for six-digit sign-in codes. The Worker queues each code and the relay claims it. The bullets below state what the code does (`ops/waha/relay.py`, `worker/auth.mjs`). Delivery through WAHA has not been verified on a real device.

- The relay claims codes with the `codeToken` in `relay.json`. It must equal the Worker's `FIELD_AUTH_RELAY_TOKEN`, which must be at least 32 characters and differ from `FIELD_AUTH_SECRET` and every other token (`worker/auth.mjs`). A mismatch gets HTTP 403 `unauthorised_relay` and is not silent: the relay prints `Code step failed (HTTP 403)` in its full pass, or `Code check unavailable (HTTP 403)` in the 5-second code pass. A line that has not changed is not printed again.
- Any request to the relay path that carries an `Origin` header gets HTTP 403 `origin_refused` before either token is checked, because browsers send that header and the relay never does (`worker/field-whatsapp-relay.mjs`). A hosted relay that gets `origin_refused` has a host adding the header, not a wrong token.
- Every relay request sends `User-Agent: mitzvah-tank-relay` (`Client.request` in `ops/waha/relay.py`). Cloudflare in front of the hosted site refuses Python's default User-Agent with HTTP 403 and a Cloudflare error 1010 body, before the Worker sees the request. That 403 looked like a wrong token until the body was read (6 December 2026).
- The relay refuses its whole `relay.json`, so reminders stop as well, if `codeToken` is shorter than 32 printable characters or equals `relayToken`, `wahaKey` or `sitesToken`, or if `enableCodes` is `true` without a `codeToken` (`code_settings` in `ops/waha/relay.py`).
- The relay sends only codes that match six digits (`ops/waha/relay.py:27`), using one fixed text (`CODE_TEXT`, line 28).
- Code sending is off unless `enableCodes` is `true` in `relay.json` (`tick` and `tick_codes` in `ops/waha/relay.py` test it, and the config check is in `code_settings`). The Worker also needs `FIELD_AUTH_ENABLE_WHATSAPP` set to `true`, and offers WhatsApp only while the relay's check-in is paired, reports codes and is under 60 seconds old.
- To enable codes on a new host, run `python3 ops/waha/host.py init`. It asks for a code token (hidden) and saves `codeToken` with `enableCodes` set to `false`. Then edit `relay.json` by hand and set `enableCodes` to `true`. The relay rereads the file every poll.
- `init` refuses to run when `relay.json` already exists. On an existing host, edit `relay.json` by hand: add `codeToken` and set `enableCodes` to `true`. Keep the file's mode at 0600 and never write the token in a chat or in Git.
- Deploy the Worker with this feature before you turn `enableCodes` on. A relay that reports `codes` to an older Worker is rejected with HTTP 400 `invalid_heartbeat`, which, by reading the code, stops the reminder pass. This was traced from the code and has not been run.
- With codes on, the relay checks the link again between the steps of a slow reminder pass, whenever a check-in or a code look is due, so a code does not wait for the whole pass. Each check is two WAHA calls, so it lengthens a slow pass. Figures from a simulation on a fake clock (one approved phone, no jobs, a fixed time per WAHA call), not from a real host: a pass of 25 seconds at 5 seconds per call becomes 45 seconds, and 60 becomes 108 at 12 seconds per call, which is the client timeout. The limit for check-ins is in the connectivity section below. A batch of up to five codes also checks in between its claims, only for the check-in: it never starts another code step or reports results, and if the link cannot be verified as the dedicated sender (lost, wrong sender, unexpected session settings or a WAHA error) the batch ends, the pass ends with it, and the rest stay unclaimed at the Worker. A check-in that merely fails does not end the batch. The log line names the cause, for example `LinkLost after ValueError`. Results being reported are checked the same way between results, while the link is paired. If the link is lost during a pass, the pass ends. A `--once` run exits 1 when the code step failed or rejected a job, when a code send was refused by WAHA, its outcome is unknown or it was interrupted by a crash, or a claimed code went unsent because of the hourly cap or a repeated job id (a code is never sent again), or when the link was lost mid-pass.
- The relay stops at 30 code messages in any rolling hour, counted from its own `codes` table (`CODE_HOURLY_CAP`, `ops/waha/relay.py:29`). Every reserved attempt counts toward the 30, whether it ended accepted, failed or unknown. Times are kept in whole seconds, so an attempt stays in the count until the clock is more than 3600 whole seconds past its recorded second, and can count for up to a second longer than an hour.
- Use a dedicated sender. Do not use a personal number. NOT YET VERIFIED. This is operator practice and no code checks it.
- The Worker returns the plaintext code to the relay in the claim reply (`{job: {id, phone, code}}`). So the relay host, its token and the linked WhatsApp account can all see live codes. Protect the host as described above.
- If the relay is down or unpaired, phone sign-in answers `whatsapp_unavailable` and points people to email. Email sign-in still works. An Admin with only an email and with WhatsApp on is then limited to My account. NOT YET VERIFIED with a real outage.

## Pinned images and checks

The selected GOWS images match WAHA tag `2026.11.1`. Their immutable manifest digests were independently recalculated from the bytes returned by Docker Registry. The launcher selects a digest by host architecture.

| Linux architecture | Registry tag | SHA-256 manifest digest |
| --- | --- | --- |
| amd64 | `gows-2026.11.1` | `21fe3a3be3f500764ab7705609ad045e147845726423e896a90f7ba4ca179b76` |
| arm64 | `gows-arm-2026.11.1` | `748ea1b7d5d58fda52f1041a6e69c9d84fd8d491fdef055086b25b683e4df720` |

The tests use synthetic participants and simulated services. They cover authorised sends, consent withdrawal after claim, duplicate and lost responses, persisted restart state, identity mapping, receipt progression, private container settings, refusal of the wrong session configuration, TLS certificate rejection and redirect refusal. Starting the pinned image on the target host, reboot recovery, pairing and actual phone delivery require the physical pilot.

### Isolated verification on 3 December 2026, Melbourne time

The cloud executor reported Linux 6.18.64 x86_64, an unprivileged user, zero permitted/effective/bounding capabilities, no-new-privileges and a seccomp filter. Docker, Podman, containerd, OCI runtimes and their local service sockets were absent. A Bubblewrap check using a read-only userspace and isolated namespaces ended before application startup with `loopback: Failed to create NETLINK_ROUTE socket: Operation not permitted`. No host daemon was installed. Neither the OCI image nor its GOWS process executed here.

The two registry manifests were downloaded as metadata and hashed. Examination of the pinned public source established that GOWS returns an outbound ID from the sending JID, looks up stored messages by stanza, and reconstructs history IDs from the stored chat address. A direct outgoing receipt has `fromMe=true`, `from=chat`, and `to=null`. A direct reply can quote the bare stanza ID. The local tests use those shapes, including a phone-addressed send later stored under its verified LID. The relay requires the same direct recipient and stanza before advancing the stored receipt. It continues past a short nonempty history page because conversion can remove entries after provider pagination. A regression test places an opt-out on the following page. [GOWS send response](https://github.com/devlikeapro/waha/blob/985aa2de9cadd2eb9320418b669da98ed69fba30/src/core/engines/gows/session.gows.core.ts#L1372-L1385) · [History and ID lookup](https://github.com/devlikeapro/waha/blob/985aa2de9cadd2eb9320418b669da98ed69fba30/src/core/engines/gows/session.gows.core.ts#L2849-L2939) · [Quoted stanza](https://github.com/devlikeapro/waha/blob/985aa2de9cadd2eb9320418b669da98ed69fba30/src/core/engines/gows/session.gows.core.ts#L3327-L3351) · [Direct message addressing](https://github.com/devlikeapro/waha/blob/985aa2de9cadd2eb9320418b669da98ed69fba30/src/core/engines/gows/session.gows.core.ts#L3633-L3659)

[Project connector review](../../docs/artifacts/connector-review/Mitzvah_Tanks_WhatsApp_Connector_Review.pdf) · [Tagged WAHA session types](https://github.com/devlikeapro/waha/blob/2026.11.1/src/structures/sessions.dto.ts) · [WAHA sessions and QR](https://waha.devlike.pro/docs/how-to/sessions/) · [Session storage](https://waha.devlike.pro/docs/how-to/storages/) · [GOWS engines and tags](https://waha.devlike.pro/docs/how-to/engines/) · [WAHA security](https://waha.devlike.pro/docs/how-to/security/) · [Receiving messages](https://waha.devlike.pro/docs/how-to/receive-messages/) · [LID mapping](https://waha.devlike.pro/docs/how-to/contacts/) · [Docker loopback port publishing](https://docs.docker.com/engine/network/port-publishing/) · [Systemd lingering](https://www.freedesktop.org/software/systemd/man/latest/loginctl.html) · [Registry amd64](https://hub.docker.com/v2/repositories/devlikeapro/waha/tags/gows-2026.11.1) · [Registry arm64](https://hub.docker.com/v2/repositories/devlikeapro/waha/tags/gows-arm-2026.11.1)

### Verify connectivity before allowing sends

Apply migrations through `0012_account_auth.sql` first: the updated Worker writes the `codes` column that 0012 adds on every check-in, even with both send flags off and sign-in codes off, so 0011 alone is enough only for the older Worker. Then run `python3 ops/waha/relay.py --status-only` on the approved host, or add `--state /path/to/private/state` for a custom location. Keep both send flags off. The check reads the session, verifies its engine and dedicated sender when linked, then submits the state to the configured machine endpoint. It never requests a delivery or reads chat history. Admin can open **WhatsApp reminders → Delivery setup and queue** to see when the Worker last heard from the host. The service renews its heartbeat about every 30 seconds when WAHA answers quickly. After 60 seconds without a check-in, Admin sees the relay as offline. A slow WAHA stretches the gap. Keep each WAHA call under about 8 seconds, on every host whether sign-in codes are on or off. In a simulation on a fake clock (one approved phone, 900 seconds, the Worker's real check-in rule, not a real host) the longest gap between recorded check-ins was, with codes on, 54 seconds at 9 seconds per call, then 60 at 10, which is on the 60-second limit, and 38 and 41 at 11 and 12, which is unexplained, so nothing is claimed there. With codes off it was 55 at 10 seconds per call, 60 at 11, 62.5 at 11.5 and 65 at 12. At 8 seconds it was 53 with codes on and 45 with codes off. The relay's own timeout for a WAHA call is 12 seconds. `python3 ops/waha/relay.py --once` exits 0 when it prints `waiting-for-pairing` or `unavailable`, so exit 0 does not show a healthy link: read the word it prints (`ready` is the healthy one).
