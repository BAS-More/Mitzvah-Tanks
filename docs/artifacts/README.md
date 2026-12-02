# Melbourne project artifacts

Use the [feature register and role workbook](../Mitzvah_Tanks_Features_and_Roles.xlsx) to find the original operational requirement. The [acceptance checklist](../Mitzvah_Tank_Build_Checklist.md) gives a practice route through the roles. The [architecture proposal](../Mitzvah_Tank_Architecture.md) records the proposed production stack. Use the repository handover for the current implementation and test results.

| Material | What it preserves |
| --- | --- |
| [One signed-in Caulfield shift](signed-in-shift/README.md) | A 47-second Chromium recording and an interactive local walkthrough. See Daniel and Mendel accept on the same field record, then open the separate Admin practice workspace. |
| [33 walkthrough captures](guided-tour/README.md) | An 18-step fictional shift, from the organiser’s fleet dashboard to a message reaching the driver’s screen within the exercise. Each step links to the exact captured screen. |
| [Before redesign](before-redesign/) | Three earlier screens for comparing the dashboard, expense receipt and visitor form. |
| [Historical fieldbook](historical-standalones/Mitzvah_Tank_Fieldbook.html) and [guided tour](historical-standalones/Mitzvah_Tank_Guided_Tour.html) | Original self-contained downloads. Download the raw HTML and open it in a browser to use the early practice experience. For current features, build the app from the repository root. |
| [Four phone home screens](phone-homes/) and [comparison sheet](../../review/Mitzvah-Tanks-phone-homes.png) | Separate Admin, Organiser, Driver and Bochur screens and the original composite, from the December role review. |
| [Role controls](../../review/mitzvah-role-controls.jpg) and [position preview](../../review/mitzvah-position-preview.jpg) | Organiser and assistant position settings with fictional practice identities. |
| [Dashboard design brief](../../design/dashboard-brief.md), [design system](../../design/design-system.md), [five options](../../design/dashboard-options/) and [comparison sheet](../../review/Mitzvah_Tank_Melbourne_Dashboard_Options.png) | Five dashboard alternatives and their editable HTML. The [early comparison sheet and alternate bus illustration](design-studies/) preserve the visual exploration. |
| [Practice receipt images](receipt-fixtures/) | Two synthetic expense attachments with test references and AUD totals for checking receipt selection and display. |
| [Connector review, 3 December 2026](connector-review/Mitzvah_Tanks_WhatsApp_Connector_Review.pdf) | Dated WAHA and OpenWA findings, technical limitations and the proposed two-phone pilot. The review distinguishes rmyndharis/OpenWA from open-wa/wa-automate-nodejs. Actual message delivery still needs a pilot. |
| [Phone distribution research](../mobile-distribution.md) | Home-screen installation, invitation routes and alternatives considered for volunteers. |
| [Deployment archive recovery](deployment-archive-map.md) | All 34 saved TAR and TAR.GZ builds mapped to matching complete deployment trees in the managed Sites history. The GitHub checkout has a separate revision history. |

The two original review ZIPs contain the same 33 tour frames and three pre-redesign images preserved individually here. The smaller final dashboard-sheet JPEG was a preview of the [full-resolution comparison](../../review/Mitzvah_Tank_Melbourne_Dashboard_Options.png). The connector review can be regenerated with [render-review.py](connector-review/render-review.py), ReportLab and DejaVu Sans.

## Workbook sources

The [workbook source archive](../workbook-sources/README.md) preserves the feature register builder, its input data and an earlier unfinished daily-runbook draft. The released role workbook reproduced all 842 populated cells. The earlier draft stops at its stock check before export.

## External visual references

The Melbourne and New York organisations’ source logos, campaign photos and the Manhattan historical photograph were research references. Redistribution permission was unverified. Their publishers retain the source material. The deployable app uses the [existing project asset](../../app/assets/mitzva-tanks-office.webp).

- Melbourne campaign. [Mitzva Tanks Melbourne](https://www.gofundme.com/f/mitzvatanks)
- Brooklyn office and tank history. [Mitzvah Tank Office](https://www.mitzvahtanks.com/)
- New York parade campaign. [Tank Parade](https://tankparade.com/)
