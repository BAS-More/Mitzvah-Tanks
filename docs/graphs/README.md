# Project memory

The first implementation merged through [PR #1](https://github.com/BAS-More/Mitzvah-Tanks/pull/1) at [main at 923ed1d](https://github.com/BAS-More/Mitzvah-Tanks/commit/923ed1debac84e5aa9da56a00947edbdd5ed165d). The follow-up merged through [PR #2](https://github.com/BAS-More/Mitzvah-Tanks/pull/2) at [main at 02fd3de](https://github.com/BAS-More/Mitzvah-Tanks/commit/02fd3de17e6be4e282a98698a5e2670c61d68574). The tested implementation and evidence are at [999475a](https://github.com/BAS-More/Mitzvah-Tanks/commit/999475a554261a181baf0e12d31af7f30c17b125). The last verified hosted release is private Sites 33. Seven of 25 items meet their local criteria, fourteen need field qualification, and four have [owner direction recorded](../owner-decisions.md), two of them with follow-up before rollout. [Current acceptance table](../validation/FIELD-PILOT.md)

| To understand | Open |
| --- | --- |
| Which person can do what, and how a tank moves between drivers | [Roles and field workflows](workflows.md) |
| Where records go, what the app implements and what still needs a provider | [Runtime, storage and integrations](architecture.md) |
| Which source, release and tests support this handover | [Machine-readable checkpoint graph](checkpoint.json) |
| How to resume and what changed since the early design | [Project handover](../handover/HANDOVER.md) |

[Download the Caulfield kit or watch the recorded shift](../artifacts/signed-in-shift/README.md) to follow the three signed-in accounts, then enter Admin practice.

Phone and email sign-in is in [PR #10](https://github.com/BAS-More/Mitzvah-Tanks/pull/10), merged and tested locally. [PR #11](https://github.com/BAS-More/Mitzvah-Tanks/pull/11) and [PR #12](https://github.com/BAS-More/Mitzvah-Tanks/pull/12) followed and merged. The encrypted backup is in [PR #13](https://github.com/BAS-More/Mitzvah-Tanks/pull/13) and [PR #14](https://github.com/BAS-More/Mitzvah-Tanks/pull/14), both merged and tested locally. The new public ChatGPT Site runs version 3 with its settings entered. The first hosted backup ran and was restored into an empty test Site with every table matching; the site had no records yet, so only the structure is proven.

The current graph adds the WAHA host, machine endpoint, heartbeat, local integration evidence, physical pilot gate, per-community recovery drill and the signed-in review build. [WAHA qualification](../validation/WHATSAPP-PILOT.md) · [Current test evidence](../validation/EVIDENCE.md)

The JSON graph uses stable node IDs and directed edges. Evidence paths are relative to the repository root. Treat a checked design, a local practice result and a deployed version as separate observations.
