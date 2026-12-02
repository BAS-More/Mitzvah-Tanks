# Workbook sources

## Feature and role register

The [feature register builder](build-feature-register.mjs) reads the [authored descriptions and role proposals](data.json) and the versioned [app checklist](../../app/checklist.md). The [released workbook](../Mitzvah_Tanks_Features_and_Roles.xlsx) contains the 2 December review. Those role proposals and statuses describe that checkpoint.

Run the following from the repository root in a Node.js environment with `@oai/artifact-tool` available for import. The dated checkpoint used the Codex spreadsheet runtime. Pass a separate output directory to preserve the released workbook.

```sh
node docs/workbook-sources/build-feature-register.mjs workbook-output app/checklist.md
```

The recovered builder regenerated the three released sheets. All 842 populated cells matched the committed workbook, including 729 on Feature register, 33 on Role proposal and 80 on Connected workflows. The portable source omits the original screenshot and duplicate file-copy steps.

## Early daily runbook draft

The [daily runbook builder](build-runbook.mjs) predates the app and the feature register. It models a day brief, crews, stops and stock. It remains an unfinished historical draft. Reproduce its last verification from the repository root with the same spreadsheet runtime.

```sh
node docs/workbook-sources/build-runbook.mjs workbook-output
```

On Node.js 24.22.3 with the recovered spreadsheet runtime, the original embedded assertion for Stock K65 failed. The sample crew was entered, but the formula returned `Assign crew on Crews` when the assertion expected an empty warning. Execution stops before XLSX export. No released daily-runbook workbook was found. The original formulas and checks are preserved for anyone who resumes this work.
