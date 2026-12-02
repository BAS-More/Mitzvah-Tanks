# Melbourne organiser dashboard canvas

Open [the interactive review draft](drafts/v3-clickable-dashboard.html) in a browser. Choose **3 Tanks in fleet**, **Tank 01 · Caulfield** and **View shift** to see the planned pickup, driver, destination and return time. The Counts and Needs attention buttons use fictional records embedded in the draft. Their values stay fixed when someone edits the application.

The hosted [preview](https://p.superdesign.dev/draft/dc151046-1ee2-4820-b6d8-1a74e1d158c9) and [editable canvas](https://superdesign.dev/teams/df956581-46d9-4ee8-b2ee-b75340a3fd7f/projects/4376f6c2-d6a5-494a-81fe-009ec2eb6469) share draft ID `dc151046-1ee2-4820-b6d8-1a74e1d158c9`. These archived HTML files preserve each design version independently of later edits to the canvas. The app has continued to evolve since the reference snapshot. Use the repository’s current app and handover for its implementation status.

## Design history

| Stage | Saved reference | What it preserves |
| --- | --- | --- |
| Original organiser dashboard | [Reference HTML](reference/original-dashboard.html) | Local render of the earlier app with its fixture data. |
| Canvas v1 | [Baseline](drafts/v1-baseline.html) | First generated rendering of the reference layout. |
| Canvas v2 | [First redesign](drafts/v2-first-redesign.html) | Generated hierarchy and layout exploration. Some prototype controls were incomplete. |
| Canvas v3 | [Clickable dashboard](drafts/v3-clickable-dashboard.html) | Export retrieved from the canvas. Its bytes match the wired HTML submitted to it. |
| Reusable component | [Organiser navigation](components/organiser-navigation.html) | Source used for the canvas navigation component. |
| Review inputs | [Dashboard brief](reference/dashboard-brief.md), [design prompt](reference/redesign-prompt.txt), [design system](.superdesign/design-system.md) | Include direct tank-row access, a distinct needs-driver state, the planned location and shift drill-down. |
| Context for resuming | [Canvas identifiers and fingerprints](.superdesign/resume.json), [historical screen inventory](.superdesign/init/pages.md) | The inventory and five sibling analysis files describe the app at design time. Paths stored in the metadata are relative to that historical project. |

The earlier Chrome walkthrough exercised all four summary cards, the Caulfield tank-to-shift path, the CBD tank row, the Bayside unassigned-shift alert, a tank-specific stock alert and keyboard open/close. It also checked the presence of two Directions links in the Caulfield record. Those links represent planned stops. Sample count changes, live tracking, custody writes, uploads and reminder delivery require the application. The historical walkthrough screenshots and other review materials are indexed in the [artifact archive](../artifacts/README.md).

## Later canvas branches

The later [canvas state](expanded-canvas/resume.json) records the same project and original draft, with a revised [comparison brief](expanded-canvas/dashboard-brief.md) and a new [screen inventory](expanded-canvas/init/pages.md). Its timestamps place it after the three-version redesign above. The perspective table below follows its explicit parent relationships. Historical concept exports and comparison images are listed in the [artifact archive](../artifacts/README.md).

| Draft | Parent | Canvas version recorded | Focus |
| --- | --- | --- | --- |
| Organiser Overview | Original dashboard | 3 | Tank assignments and alerts side by side |
| Map & Dispatch | Organiser Overview | 3 | Scheduled stops and the dispatch rail |
| Fleet Board | Organiser Overview | 3 | Tank cards showing assignments and status |
| Shift Timeline | Organiser Overview | 3 | Shift lanes with custody handover |
| Evening Operations | Organiser Overview | 3 | Dense dispatch table and alerts |
| Civic Operations Dashboard | Map & Dispatch | 1 | Map and switchable organiser work views |

## Reproduce the local render

The eight [fixture files](replay/app) match Site source revision `f794c71c056aeff50d93ffdd2f39811cacd9ffa7`. The [historical renderer](replay/render-drafts.mjs) reads that app code and CSS to produce the original reference and wired v3. The generated v1 and v2 files are preserved as returned by the design service. Those two layouts reference external Tailwind, font and icon assets. The exact v3 export references the hosted brandmark. Its [SVG source](replay/app/assets/brandmark.svg) is included for offline recovery.

From this directory, run the following command using Node.js with no package installation. The verifier renders into a new temporary directory, compares the two outputs byte for byte and prints their SHA-256 digests.

```sh
node replay/verify.mjs
```
