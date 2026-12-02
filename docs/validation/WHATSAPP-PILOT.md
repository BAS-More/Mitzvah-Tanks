# WAHA linked-device pilot

The selected connector is self-hosted **devlikeapro/waha 2026.11.1**, the first recommendation in the [connector review](../artifacts/connector-review/Mitzvah_Tanks_WhatsApp_Connector_Review.pdf). The staff application prepares reminders. A private Linux relay pulls the next eligible job over authenticated HTTPS and sends it through the local, explicitly paired WAHA session. The number, host, pairing and actual two-handset acceptance must be supplied for a live pilot.

## Staff application

Apply the repository migrations, including `0006_field_status.sql` and `0010_field_whatsapp.sql`. Configure a periodic worker tick, normally once per minute. The tick only queues due messages in D1. It can run while member browsers are closed. Confirm the trigger on the selected host. Leave sending disabled while configuring infrastructure.

| Binding | Purpose |
| --- | --- |
| `FIELD_WA_ENABLE_SEND` | The literal `true` enables pairing challenges, queueing and eligible job leases |
| `FIELD_WA_APPROVED_NUMBERS` | Comma-separated E.164 recipient numbers expressly authorised for this pilot |
| `FIELD_WA_BUSINESS_NUMBER` | The dedicated linked number to which the approved participants send verification messages |
| `FIELD_WA_RELAY_TOKEN` | High-entropy machine credential, at least 32 characters, held only by the trusted relay and the endpoint |
| `FIELD_WA_RELAY_ORIGIN` | Exact trusted HTTPS origin, no trailing slash. Required for the separate machine endpoint |

An Admin can inspect **WhatsApp reminders → Delivery setup and queue** for redacted binding presence and queue totals. The screen confirms configuration only. Physical pairing, browser session persistence and delivery to a real phone require the on-host and handset checks below.

## Private relay and WAHA

Use the [linked-device host kit](../../ops/waha/) for the approved Linux machine. Bind WAHA to loopback and restrict its API access to the single paired session. Keep all linked-session keys and the relay's SQLite journal on persistent private storage. Disable media downloads, link previews and QR/payload logging. The reviewed WAHA sender did not validate certificates for external webhooks. Leave WAHA webhooks unset; the relay polls approved direct chats and known outgoing message IDs locally. The private relay makes the external Fieldbook connection over HTTPS with normal certificate and hostname validation. Never disable TLS validation. [Pinned WAHA source](https://github.com/devlikeapro/waha/tree/985aa2de9cadd2eb9320418b669da98ed69fba30) · [WAHA webhook sender](https://github.com/devlikeapro/waha/blob/985aa2de9cadd2eb9320418b669da98ed69fba30/src/modules/waha-webhook/WebhookPlugin.sender.ts)

If the staff site requires interactive platform authentication, build `node scripts/build-wa-relay.mjs` and provision `dist/wa-relay/index.mjs` on an authorised private HTTPS machine-access origin, with the **same community D1** database and the five bindings above. Apply suitable network/service access controls for the chosen host. The endpoint serves only authenticated POST requests to `/api/linked-device/relay`. Other paths return 404, browser-origin requests are rejected, and the service has no member, visitor or media routes. It can neither pair a phone nor send a message by itself. Leave the staff site's audience unchanged. A trusted private relay can use the equivalent route on the staff origin if the approved machine already has access.

The local process claims a job, journals the claim durably, asks Fieldbook to revalidate eligibility immediately before sending, and calls WAHA's local `POST /api/sendText` for that one direct chat. It reports the returned message ID or a conservative outcome. Persist events from local polling before advancing the corresponding cursor. Forward only the relevant approved direct-chat reply text or receipt. The normalised relay protocol uses `claim`, `validate`, `result` and `events`. Stop the relay if its linked session identity changes. [Pinned WAHA message API](https://github.com/devlikeapro/waha/blob/985aa2de9cadd2eb9320418b669da98ed69fba30/src/api/chatting.controller.ts) · [Receipt codes](https://github.com/devlikeapro/waha/blob/985aa2de9cadd2eb9320418b669da98ed69fba30/src/structures/enums.dto.ts)

## Consent, timing and scope

1. The member signs into the intended Fieldbook account. In **WhatsApp reminders**, they enter their approved number, give reminder consent, and choose **Verify my number**. From the same number they send the displayed `VERIFY …` text to the dedicated linked number within ten minutes. The private relay delivers this inbound proof. The account shows the masked verified number after refresh.
2. The organiser also opts in to **Receive WhatsApp Need help alerts for my tanks**. External help alerts require a current crew reporter, the tank's mapped organiser, the organiser's permission, number verification, the allowlist and that extra opt-in. The reporter can see the organiser's acknowledgement in the signed-in shift.
3. In the signed-in shift, the participant records their estimated driving minutes and reminder lead. With pickup at 09:00, a 20-minute drive and a ten-minute lead, the local reminder is due at 08:30 for an 08:40 leave-by. The plain-text reminder includes tank, time, meeting point, estimate, leave-by and a directions link. Crew meeting on site receive their scheduled destination. With no estimate, the initial reminder is due 30 minutes before pickup and asks the recipient to check their own departure time. Updating the plan or shift retires the prior notice. No phone coordinates are sent to WAHA.
4. **Opt out** in the signed-in account or send **STOP** from the verified phone. Queued or retryable jobs are cancelled and a leased job must still pass pre-send validation. Messages already handed to the linked device can complete. Switching off the global gate stops further claims; already verified members can still opt out.

## Pilot acceptance

- From the repository root, run `node docs/validation/field-status-delivery.mjs` with Node 24. It runs the compiled relay-only Worker against in-memory D1 and uses synthetic local relay requests. It checks scope, queue timing, assignment checks, signed-in number ownership, job validation, unknown outcome handling, reply/receipt deduplication and opt-out. No network delivery or device pairing occurs. Run `python docs/validation/field-status-two-profiles.py` against the built local preview to exercise separate organiser and Bochur browser sessions.
- On the authorised devices, trigger a pickup reminder. Confirm the planned time and pickup, personal travel estimate, leave-by and Google Maps destination. Reply **ACK** using WhatsApp's reply-to-message action. An unquoted ACK is recorded as a reply without changing a reminder. Confirm acknowledgement in the member's app.
- From an assigned crew member's shift tap **Need help**. Confirm it on the mapped organiser's other handset and send a quoted ACK. Check the crew member sees the acknowledgment after refreshing. Repeat with the organiser opted out, the crew member reassigned, and an unrelated organiser. Record device labels, times and outcomes without storing phone numbers.
- **Accepted** records a message ID returned by WAHA. Server, device and read receipts update the corresponding delivery states. A missed response or a crash after handoff becomes **unknown**, which is never automatically sent again. Use the persistent journal to reconcile a known acceptance. Retry only an explicit, pre-handoff rejection. Physical restart, pairing retention, missed-event recovery and live delivery still need verification on the chosen host.
