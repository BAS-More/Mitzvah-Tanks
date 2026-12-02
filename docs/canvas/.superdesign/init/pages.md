# Pages

## Dashboard and fleet
- Entry: app/core.js
- Dependencies: Roster details app/roster.js, handover cards and directions app/driver.js, visible tanks app/crew.js
- Shared stylesheet: app/layout.css

## Weekly roster
- Entry: app/roster.js
- Dependencies: Role and dialog app/core.js, dates and assignments app/seed.js
- Shared stylesheet: app/layout.css

## Driver handover
- Entry: app/driver.js
- Dependencies: Dialog and persona app/core.js, tank stock app/crew.js, roster helpers app/roster.js
- Shared stylesheet: app/layout.css

## Visitor follow-up
- Entry: app/crew.js
- Dependencies: App shell app/core.js, QR library app/assets/qr.js, sample data app/seed.js
- Shared stylesheet: app/layout.css

## Tour
- Entry: scripts/tour/tour.template.html
- Dependencies: scripts/tour/build.mjs, scripts/tour/steps.json, scripts/tour/practice-frame.js, public/fieldbook.html
- Shared stylesheet: app/layout.css

## Checklist
- Entry: scripts/checklist.mjs
- Dependencies: app/checklist.md
- Shared stylesheet: app/layout.css

## Operations and expenses
- Entry: app/ops.js
- Dependencies: App shell app/core.js, demo state app/seed.js
- Shared stylesheet: app/layout.css
