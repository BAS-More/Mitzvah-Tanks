# Mitzvah-Tanks

Fieldbook for Mitzvah Tank Melbourne, including a guided walkthrough with practice data.

## Run locally

Use Node.js 22.13 or later.

```sh
npm ci
npm run build
npm run dev -- --host 127.0.0.1
```

Open http://localhost:5173/tour for the walkthrough. The local preview uses an in-memory database.

`npm run build` generates the server bundle in `dist/` and standalone pages in `public/`. The hosting configuration contains the storage binding names. A Sites deployment requires its own project configuration.
