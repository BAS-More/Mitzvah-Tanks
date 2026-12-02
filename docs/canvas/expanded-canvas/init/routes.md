# Routes
A buildless client UI using vanilla JS, semantic HTML and CSS. scripts/build.mjs embeds assets into one fieldbook document and creates the worker. Root is the fieldbook using in-app tabs, /tour is the guided walkthrough, /checklist is the build checklist, /fieldbook.html is the portable demo, and #visit=<token> is the public QR demo view.

```js
function renderer(){return ({Overview:dashboard,Roster:()=>viewRoster(),Handovers:()=>viewHandovers(),Drivers:()=>viewDrivers(),Stock:()=>viewStock(),Mivtzoim:()=>viewOutreach(),Connections:()=>viewConnections(),Operations:()=>viewOperations(),Expenses:()=>viewExpenses(),Messages:()=>viewMessages(),Architecture:()=>document.querySelector('#architecture').innerHTML})[tab]()}
```

