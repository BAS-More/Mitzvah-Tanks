# Current UI tokens
Navy #122541, ink #142741, action blue #214fbb, sky #a8caff, canvas #f3f6fb, line #dce5f1, muted #52637a, white #fff, pale blue #e9f1ff. DM Sans, 16px base. Core gaps 8/10/12/14/20/24px; card radii 7/10/11/14px. Breakpoints 950/850/730/490/440px. Amber marks attention.
## app/layout.css
```css
:root{color-scheme:light;--dark:#122541;--ink:#142741;--blue:#214fbb;--sky:#a8caff;--paper:#f3f6fb;--line:#dce5f1;--muted:#52637a;--white:#fff;--soft:#e9f1ff;font:16px/1.45 "DM Sans",system-ui,-apple-system,"Segoe UI",sans-serif}*{box-sizing:border-box}body{margin:0;color:var(--ink);background:var(--paper)}button,input,select,textarea{font:inherit}button,a{touch-action:manipulation}a{color:var(--blue)}:focus-visible{outline:3px solid #cf8b15;outline-offset:3px}button{cursor:pointer}button:disabled{cursor:default;opacity:.55}button,.btn{padding:.57rem .9rem;border:1px solid #b8c8dd;border-radius:7px;background:white;color:var(--ink);font-weight:630;text-decoration:none;line-height:1.35}.primary,button.primary{background:var(--blue);border-color:var(--blue);color:white}.secondary:hover,button:hover{filter:brightness(.96)}.danger{color:#8d3432;border-color:#d3aaa4}.shell{display:grid;grid-template-columns:244px minmax(0,1fr);min-height:100vh}.side{background:var(--dark);color:#edf4ff;padding:27px 17px;display:flex;flex-direction:column;gap:24px}.brand{display:flex;align-items:center;gap:11px;padding:0 8px;font-size:1.08rem;font-weight:760;line-height:1.15;letter-spacing:-.02em}.brand small{display:block;color:#b4c7e6;font-size:.82rem;font-weight:450;letter-spacing:.02em;margin-top:4px}.brandmark{background:var(--sky);color:var(--dark);width:39px;height:39px;display:grid;place-items:center;border-radius:10px;flex:none}.brandmark svg{width:25px;height:25px}.nav{display:grid;gap:4px}.nav button{border:0;color:#dce8fa;background:transparent;text-align:left;display:flex;align-items:center;gap:12px;padding:10px 12px;border-radius:7px;font-size:.95rem;font-weight:510}.nav button.active{background:#203f70;color:white;font-weight:700;box-shadow:inset 3px 0 var(--sky)}.nav button:hover{background:#1c345a}.nav svg,.icon{width:19px;height:19px;stroke:currentColor;stroke-width:1.7;fill:none;stroke-linecap:round;stroke-linejoin:round;flex:none}.sidefoot{margin-top:auto;border-top:1px solid #334c6d;padding:17px 8px 0;font-size:.85rem;color:#b4c7e6}.top{display:flex;justify-content:space-between;align-items:center;gap:14px;min-height:68px;background:white;border-bottom:1px solid var(--line);padding:12px clamp(16px,3.4vw,50px)}.toplabel,.eyebrow,.kicker{color:var(--blue);font-size:.78rem;font-weight:750;letter-spacing:.08em;text-transform:uppercase}.identity{display:flex;align-items:center;gap:8px}.identity label{font-size:.85rem;color:var(--muted)}.identity select{max-width:260px;border:1px solid var(--line);border-radius:7px;background:#f8faff;padding:6px 10px;color:var(--ink);font-weight:650}.main{min-width:0}.page{max-width:1560px;margin:auto;padding:clamp(17px,3vw,44px) clamp(15px,3.4vw,50px) 48px}.pageheader{margin-bottom:22px}.pageheader h1{font-size:clamp(2rem,3.6vw,3.1rem);line-height:1.04;letter-spacing:-.055em;margin:4px 0 10px}.pageheader p{margin:0;color:var(--muted)}.summaryHero{background:#173563;color:#fff;padding:clamp(20px,3vw,34px);border-radius:14px;margin:0 0 18px;display:flex;justify-content:space-between;align-items:center;gap:22px}.summaryHero h2{font-size:clamp(1.7rem,3vw,2.6rem);line-height:1.08;letter-spacing:-.045em;margin:4px 0 8px}.summaryHero p{margin:0;color:#dce9fc}.summaryHero .eyebrow{color:var(--sky)}.heroaction{background:var(--sky);color:var(--dark);border:0;white-space:nowrap}.metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:20px}.metric{display:grid;gap:5px;background:white;border:1px solid var(--line);border-radius:10px;padding:16px}.metric{text-align:left;justify-items:start;align-content:start}.metric:hover,.fleet-tank:hover{border-color:var(--blue);background:#f0f6ff}.fleet-tank{text-align:left}.metric strong{font-size:2rem;line-height:1.04;letter-spacing:-.05em}.metric span{color:var(--muted);font-size:.9rem;font-weight:500}.panel,.card{background:white;border:1px solid var(--line);border-radius:11px;padding:clamp(14px,1.8vw,24px);min-width:0}.panel{margin-bottom:15px}.panel>.card,.card .card{background:#f8faff}.card+.card{margin-top:10px}.grid2,.grid3,.columns,.gridform,.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;align-items:start}.grid3{grid-template-columns:repeat(3,minmax(0,1fr))}.grid2>.card+.card,.grid3>.card+.card{margin:0}.sectionhead,.row,.actions,.cardtop,.panel-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.sectionhead,.cardtop{justify-content:space-between;margin-bottom:12px}.row{justify-content:space-between}.actions{margin:12px 0 3px}.sectionhead h2,.sectionhead h3,.cardtop h3{margin:0}.stack{display:grid;gap:10px}h2,h3,h4{color:inherit;letter-spacing:-.025em;line-height:1.2}h2{font-size:1.45rem;margin:0 0 10px}h3{font-size:1.13rem;margin:4px 0 9px}h4{font-size:1rem;margin:6px 0}.muted,.subtle,small{color:var(--muted)}small{font-size:.84rem}.note,.empty{background:var(--soft);border-radius:8px;padding:12px 15px;margin:10px 0}.empty{background:#f3f7ff;color:var(--muted)}.pill,.status,.badge{display:inline-block;padding:3px 9px;border-radius:18px;background:#e9f1ff;color:#244b90;font-size:.81rem;font-weight:650;white-space:normal}.warn,.amber,.pending,.warning{background:#fff0cb;color:#7b4b00}.blue,.info{background:#e0edf5;color:#255570}.red,.bad{background:#fbe9e4;color:#833c32}.green,.good,.success{background:#daefdd;color:#1e5a39}.tablewrap{overflow:auto;max-width:100%}table{border-collapse:collapse;width:100%;font-size:.94rem}td,th{text-align:left;border-bottom:1px solid var(--line);padding:10px 9px;vertical-align:top}th{font-size:.84rem;color:var(--muted);font-weight:680}form label,.field{display:grid;font-weight:610;gap:5px;min-width:0;margin-bottom:9px}.field input,.field select,.field textarea,form input:not([type=checkbox]):not([type=radio]),form select,form textarea{width:100%;border:1px solid #adbdd4;border-radius:7px;background:#fff;color:var(--ink);padding:8px 9px;min-height:41px}label:has(input[type=checkbox]),label:has(input[type=radio]){display:flex;align-items:center;gap:8px}input[type=checkbox],input[type=radio]{width:auto!important;min-height:0!important}.gridform textarea,textarea{min-height:70px;resize:vertical}p{margin:8px 0 12px}.routeRow{display:grid;grid-template-columns:38px minmax(0,1fr) auto;align-items:center;gap:12px;padding:13px 0;border-top:1px solid var(--line)}.routeIcon{background:#eaf1ff;display:grid;place-items:center;width:38px;height:38px;border-radius:9px;color:var(--blue)}.routeRow p{margin:3px 0 0;font-size:.88rem}.feed{border-left:2px solid #c7d7ef;margin:12px 0 5px 5px;padding-left:15px}.feed div{margin:0 0 12px}.feed p{margin:2px 0}.footerline{display:flex;justify-content:space-between;gap:12px;align-items:center;margin-top:20px;color:var(--muted);font-size:.85rem}.linkbtn{background:none;border:0;color:var(--blue);padding:4px;text-decoration:underline}.mobileNav{display:none}.demoLabel{font-size:.83rem;color:#536684}dialog{width:min(580px,94vw);border:1px solid var(--line);border-radius:13px;padding:0;color:var(--ink);max-height:88dvh;overflow:auto;box-shadow:0 15px 70px #1234}dialog::backdrop{background:#10213e99}.modalHd{background:#f4f7fd;padding:16px 20px;display:flex;align-items:center;justify-content:space-between;position:sticky;top:0;z-index:1}.modalHd h2{margin:0}.modalBody{padding:18px 20px}.toast{position:fixed;bottom:18px;left:50%;transform:translateX(-50%);max-width:90vw;background:var(--dark);color:white;padding:10px 18px;border-radius:8px;z-index:1000}.visitor{max-width:680px;margin:30px auto;padding:15px}.visitor .brand{margin-bottom:18px}.visitor .brand small{color:var(--muted)}.visitor .panel{padding:24px}.skip{position:absolute;left:-100vw}.skip:focus{left:7px;top:7px;z-index:1000;background:white;padding:8px}.card img,.panel img,.modalBody img{max-width:100%}.archcontent{max-width:920px}.archcontent li{margin:5px 0}hr{border:0;border-top:1px solid var(--line);margin:15px 0}details>summary{cursor:pointer;font-weight:650}.workspaceMark{display:flex;align-items:center;gap:8px}.workspaceMark b{font-size:.95rem}.mobileNav select{width:100%;padding:10px;border:1px solid var(--line);background:white;color:var(--ink);border-radius:8px}
@media(max-width:950px){.shell{grid-template-columns:192px minmax(0,1fr)}.side{padding:22px 10px}.metrics{gap:8px}.grid3{grid-template-columns:1fr 1fr}.identity label{display:none}}@media(max-width:730px){.shell{display:block}.side{display:none}.top{min-height:56px;padding:9px 14px;flex-wrap:wrap}.top .demoLabel{display:none}.identity select{max-width:55vw;font-size:.87rem}.mobileNav{display:block;padding:8px 14px 0}.page{padding-top:17px}.grid2,.grid3,.columns{grid-template-columns:1fr}.metrics{grid-template-columns:1fr 1fr}.metric{padding:12px}.summaryHero{align-items:flex-start;flex-direction:column;gap:14px}.routeRow{grid-template-columns:32px minmax(0,1fr)}.routeRow button{grid-column:2;justify-self:start}.footerline{align-items:flex-start;flex-wrap:wrap}.toplabel{font-size:.7rem}.gridform{gap:9px}.sectionhead{align-items:flex-start}.tablewrap table{min-width:510px}}@media(max-width:440px){.gridform,.grid{grid-template-columns:1fr}.page{padding-left:12px;padding-right:12px}.identity{max-width:58vw}.workspaceMark b{font-size:.86rem}}

.handover-stock{min-width:0;border:1px solid var(--line);border-radius:8px;padding:12px}
.handover-stock legend{font-weight:700}
.handover-stock p{margin-top:0}

input[type=checkbox], input[type=radio] {
  accent-color: var(--blue);
  inline-size: 1.1rem !important;
  block-size: 1.1rem;
  flex: 0 0 auto;
}
.navGroup { display: grid; gap: 4px; }
.navGroup + .navGroup { margin-top: 13px; }
.navLabel {
  padding: 0 12px 2px;
  color: #a6bbe0;
  font-size: .72rem;
  font-weight: 700;
  letter-spacing: .08em;
  text-transform: uppercase;
}
.top { position: sticky; top: 0; z-index: 3; }
.workspaceMark { align-items: flex-start; gap: 1px; flex-direction: column; }
.saveState { color: var(--muted); font-size: .78rem; }
.pageheader { margin-bottom: 15px; }
.pageheader h1 { margin: 4px 0 0; }
.summaryHero {
  border-radius: 17px;
  padding: clamp(16px, 2.4vw, 25px);
  background: linear-gradient(120deg, #183565, #2158a8);
}
.summaryHero h2 { margin: 0 0 4px; font-size: clamp(1.45rem, 2.4vw, 2rem); }
.heroaction { min-height: 44px; background: var(--white); color: #183565; }
.metrics { grid-template-columns: repeat(4, minmax(0,1fr)); }
.metric {
  position: relative;
  min-width: 0;
  border-color: #c8d9f0;
  border-radius: 14px;
  box-shadow: 0 2px 7px #1225410a;
  padding: clamp(10px, 1.35vw, 17px);
}
.metric::after {
  content: "";
  width: 7px;
  height: 7px;
  border-top: 2px solid #456db1;
  border-right: 2px solid #456db1;
  transform: rotate(45deg);
  position: absolute;
  top: 20px;
  right: 16px;
}
.metric .metricIcon { color: #214fbb; background: #eaf1ff; border-radius: 8px; display: grid; place-items: center; width: 33px; height: 33px; }
.metric strong { margin-top: 4px; }
.metric .metricLabel { color: #243e68; font-weight: 650; overflow-wrap: anywhere; }
.panel, .card { border-radius: 14px; }
.dashboard-panels > .panel { margin-bottom: 12px; }
.dashboard-panels h2 { margin-bottom: 12px; }
.alertIcon { background: #fff0d6; color: #81530d; }
button.secondary, a.secondary { min-height: 42px; }
.modalHd { background: #fff; border-bottom: 1px solid var(--line); z-index: 3; }
.modalHd button { flex: 0 0 auto; }
.modalBody { scroll-margin-top: 5rem; }
dialog { scroll-padding-block: 5rem; overscroll-behavior: contain; }
.modalBody form > .actions:last-child {
  position: sticky;
  bottom: 0;
  z-index: 2;
  background: var(--white);
  padding: 10px 0;
  border-top: 1px solid var(--line);
}
.dialogStatus { margin: 12px 20px 0; padding: 10px 12px; background: #fff0d6; color: #75460a; border-radius: 8px; }
.handover-stock { background: #f5f8fe; }
.visitor-form h1 { margin-top: 0; line-height: 1.1; }
.visitor-form .gridform { align-items: end; }
.visitor-form .field:nth-child(4) { grid-column: 1 / -1; }
.visitor-extra, .visitor-form .check, .visitor-form .actions { grid-column: 1 / -1; }
.visitor-extra { padding: 10px 0; border-block: 1px solid var(--line); }
.visitor-extra .field { margin-top: 8px; }
.visitor-form .check { padding: 8px 0; font-weight: 500; }
@media (max-width: 850px) {
  .dashboard-panels .routeRow { grid-template-columns: 34px minmax(0,1fr); }
  .dashboard-panels .routeRow > button { grid-column: 2; justify-self: start; }
}
@media (max-width: 730px) {
  .metrics { grid-template-columns: repeat(2, minmax(0,1fr)); }
  .summaryHero { flex-direction: row; align-items: center; }
  .top { position: static; }
  .identity select { min-height: 42px; }
  .workspaceMark { max-width: 44vw; }
}
@media (max-width: 490px) {
  .summaryHero { flex-direction: column; align-items: flex-start; }
  .modalBody { padding: 14px; }
  .modalHd { padding: 12px 14px; }
  .modalHd h2 { font-size: 1.18rem; }
  .visitor-form .gridform { grid-template-columns: 1fr; }
}

```
