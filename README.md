# Mitzvah-Tanks

Fieldbook for Mitzvah Tank Melbourne, including a guided walkthrough with practice data.

## Run locally

Use Node.js 22.13 or later.

```sh
npm ci
npm run build
npm run dev -- --host 127.0.0.1 --local-admin-fixture
```

Open http://127.0.0.1:5173/phones to try the Admin, Organiser, Driver and Bochur screens, or open http://127.0.0.1:5173/tour for the guided walkthrough. The local preview uses an in-memory database. The flag enables a synthetic admin on loopback for reviewing the account and invitation screens. Omit the flag to check the signed-out experience.

`npm run build` generates the server bundle in `dist/` and standalone pages in `public/`. The hosting configuration contains the storage binding names. A Sites deployment requires its own project configuration.

