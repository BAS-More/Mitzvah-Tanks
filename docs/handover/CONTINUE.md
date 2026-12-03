# Continue Mitzvah Tank Melbourne

## Current field-pilot continuation

Fetch `origin/main`. The follow-up merged through [PR #2](https://github.com/BAS-More/Mitzvah-Tanks/pull/2) at [main at 02fd3de](https://github.com/BAS-More/Mitzvah-Tanks/commit/02fd3de17e6be4e282a98698a5e2670c61d68574), and its branch no longer exists on GitHub. The first implementation, `df7931b`, merged in [PR #1](https://github.com/BAS-More/Mitzvah-Tanks/pull/1) and has the same tree as [main at 923ed1d](https://github.com/BAS-More/Mitzvah-Tanks/commit/923ed1debac84e5aa9da56a00947edbdd5ed165d). The tested follow-up, including the review kit, evidence and handover, is [999475a](https://github.com/BAS-More/Mitzvah-Tanks/commit/999475a554261a181baf0e12d31af7f30c17b125). The subsequent commit updates documentation links. The [pilot report](../validation/FIELD-PILOT.md) gives the signed-in results, and the [full task register](TODO.md) covers all 54 source items and ten workbook addenda.

Two later changes are on [main at a0bf6eb](https://github.com/BAS-More/Mitzvah-Tanks/commit/a0bf6ebfe8aac48855e0fccc700ff85779c3ce83). [PR #8](https://github.com/BAS-More/Mitzvah-Tanks/pull/8) lets schedulers edit a shift, and it merged at [6b6c190](https://github.com/BAS-More/Mitzvah-Tanks/commit/6b6c19019a1339cd7eca580e1a7d883d9cdedb90). [PR #9](https://github.com/BAS-More/Mitzvah-Tanks/pull/9) lets the relay and minute jobs reach a private ChatGPT Site, and it merged at a0bf6eb. Phone and email sign-in, server and screens together, is built, committed and pushed on 4 December 2026 ([PR #10](https://github.com/BAS-More/Mitzvah-Tanks/pull/10)), and not deployed, with the accessibility fixes, the relay clean-up and replacing a lost Admin contact (screens on My account, the Admin home and the member list). Its publishing steps are in [community operations](../community-operations.md#publishing-phone-and-email-sign-in). Real email, invitation, screen and WhatsApp behaviour is NOT YET VERIFIED.

From a clean checkout, fast-forward local `main`. Carry local edits safely before switching. The final command prints the exact build under review.

```sh
git fetch origin main
git switch main
git merge --ff-only origin/main
git rev-parse HEAD
```

The [current handover](HANDOVER.md) lists the operating inputs and restore steps. Seven items meet local criteria, fourteen need device/provider/hosting qualification and four have [owner direction recorded](../owner-decisions.md). The last verified deployed release remains private version 33.

1. Start with **Ari → Fleet → View tank → View shift** for **Tank 01 · Caulfield**. Thursday 3 December’s 09:00–14:00 shift runs from Caulfield Park to Carnegie and back. Then open that shift as Daniel (Driver) and Mendel (Bochur) and accept each assignment. Run `npm ci`, `npm run build` and `python3 qa-support/accounts/field_fleet_ui.py` from the repository root. The [test](../../qa-support/accounts/field_fleet_ui.py) creates the sample accounts and runs each browser session in isolation.
2. Enter **Admin → Practice** only to review the fictional workspace. The [signed-in Caulfield review package and video](../artifacts/signed-in-shift/README.md) show both staff acceptances through the implementation published at `df7931b`. The older Caulfield practice package predates this work. Current signed-in roster, custody and outreach records live in the field API. Use [the workflow map](../graphs/workflows.md) and [storage map](../graphs/architecture.md) to trace them.
3. Preserve Avi’s decisions. Prior condition may be explicitly accepted without another video. A new inspection needs an original. A missing driver comes before a pending handover.
4. Re-run the integrated tests after changes and record the exact tested commit. The [physical and owner gates](../validation/FIELD-PILOT.md) include a real QR scan, custody/camera, locked-phone GPS, actual OneDrive recovery and opt-in handset delivery. Use the [WAHA host and private relay runbook](../validation/WHATSAPP-PILOT.md) for WhatsApp. Keep the current release audience until an operator approves rollout.

5. For WAHA, run `python3 docs/validation/field-waha-e2e.py` on loopback. It exercises real application and relay code against a synthetic WAHA endpoint. On the approved private host, verify the link using `python3 ops/waha/relay.py --status-only` with sending disabled, then inspect the Admin heartbeat. Pairing a genuine WAHA engine and testing a closed handset remain field work. [WhatsApp pilot](../validation/WHATSAPP-PILOT.md)

## Historical version-33 continuation

The following text records the starting instructions and evidence from the original handover.

Work in [BAS-More/Mitzvah-Tanks](https://github.com/BAS-More/Mitzvah-Tanks), branch `main`. The application checkpoint is `cb78f7b744b78325ac960810c38b44d65e4c56e2`. The corresponding successfully deployed Sites release is version 33 at managed source `e35e226c81f23054bdc39c5a05e6cf82bca66e97`. The subsequent GitHub handover commit adds design, evidence, memory and recovery files. Use `git log -1 -- docs/handover/HANDOVER.md` to identify it. Fetch current `main` and compare before acting. There was no open PR at handover time.

Start with a brief update to Avi. Read [the handover](HANDOVER.md), [workflow map](../graphs/workflows.md), [implementation map](../graphs/architecture.md) and [local validation](../validation/EVIDENCE.md). Look for newer repository instructions. Preserve intervening work. The reviewed [canvas dashboard](../canvas/README.md) uses embedded fictional records. The actual app already has a clickable dispatch view. Use the main app’s data and navigation for any implementation.

If asked to continue implementation, start with the first field pilot workflow. Build via `npm ci && npm run build`. Run `npm run dev -- --host 127.0.0.1 --local-admin-fixture`. Open `/phones` and `/practice`, then trace organiser assignment to the signed-in driver and bochur. Record where the real role homes stop and the Admin practice simulation begins. Work one shift end to end with synthetic identities. Preserve membership checks and the separate private media/profile paths. Check the handover clip rule and alert ordering with Avi if a code change depends on those choices.

Run the [smoke runner](../validation/smoke.py) against the changed build. It covers actual preview navigation for four roles, an invitation and 19 practice tour steps. The [archived QA suites](../../qa-support/README.md) provide additional coverage by revision. Record observed failures, skips and checks using real devices separately. The existing evidence establishes local behaviour, and Sites confirmed deployment of version 33. GPS refresh, a two-phone visit to the public QR, background/cloud media transfer and WhatsApp delivery still need implementation or field acceptance. The [connector review](../artifacts/connector-review/Mitzvah_Tanks_WhatsApp_Connector_Review.pdf) is the starting point for messaging work.

The [source history](../history/README.md) and [artifact index](../artifacts/README.md) preserve prior work. Reuse them. A change of hosting audience, real-data rollout, external messages or a new deployment requires its own task. Report the exact commit, tested path and remaining gap when handing back.
