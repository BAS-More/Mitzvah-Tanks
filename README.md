# Mitzvah-Tanks

## Signed-in Melbourne field pilot

[PR #1](https://github.com/BAS-More/Mitzvah-Tanks/pull/1) connects the Organiser, Driver and Bochur to the same shift through their member accounts. Start on the organiser’s **Fleet → View tank → View shift**, then accept the driving and riding assignments in two independent signed-in sessions. The [Caulfield walkthrough and 25-item acceptance table](docs/validation/FIELD-PILOT.md) give the exact route, test commands and field checks. The [full to-do register](docs/handover/TODO.md) includes the practice-only checklist and workbook addenda.

The branch runs on the existing Worker, D1 and private object storage. The historical deployed release below is version 33. Its phone comparison, practice workspace and guided tour have a separate fictional roster.

Fieldbook for Mitzvah Tank Melbourne, including a guided walkthrough with practice data.

## Project handover

Start with the [3 December 2026 handover](docs/handover/HANDOVER.md) for the verified app, design and deployment checkpoints. The [project memory graphs](docs/graphs/README.md) map roles, custody, data and integrations. A [continuation prompt](docs/handover/CONTINUE.md) gives the next agent the starting point for the field pilot.

The [canvas archive](docs/canvas/README.md) preserves the clickable dashboard. The [review index](docs/artifacts/README.md), [test evidence](docs/validation/EVIDENCE.md) and [historical source recovery instructions](docs/history/README.md) preserve the material behind the handover.

## Run locally

Use Node.js 22.13 or later.

```sh
npm ci
npm run build
npm run dev -- --host 127.0.0.1 --local-admin-fixture
```

Open http://127.0.0.1:5173/phones to try the Admin, Organiser, Driver and Bochur screens, or open http://127.0.0.1:5173/tour for the guided walkthrough. The local preview uses an in-memory database. The flag enables a synthetic admin on loopback for reviewing the account and invitation screens. Omit the flag to check the signed-out experience.

`npm run build` generates the server bundle in `dist/` and standalone pages in `public/`. The hosting configuration contains the storage binding names. A Sites deployment requires its own project configuration.

