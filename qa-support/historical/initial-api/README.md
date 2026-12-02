# Initial Fieldbook API tests

These four tests exercise the original single-document demo handler with in-memory SQLite. The folder contains the handler and first migration from the same historical source. It runs independently of a live service or account. Other archived API exercises cover later implementations.

From the repository root, use Node.js 22.13 or later.

```sh
node --test qa-support/historical/initial-api/api.test.mjs
```

Rechecked with Node.js 24.22.3. All four tests passed. They cover initial and repeated writes, conflict handling, concurrent writes, invalid input, oversized submissions, unsupported methods, missing database bindings and rejected cross-origin writes. Those results apply to the archived handler in this folder.
