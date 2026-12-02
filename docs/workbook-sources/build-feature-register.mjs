import fs from 'node:fs/promises';
import {Workbook, SpreadsheetFile} from '@oai/artifact-tool';
import path from 'node:path';
const out = path.resolve(process.argv[2] || 'workbook-output');
const checklist = path.resolve(process.argv[3] || 'app/checklist.md');
const d = JSON.parse(await fs.readFile(new URL('./data.json', import.meta.url), 'utf8'));
const data=x=>x.trim().split('\n').map(x=>x.split('|'));
const adjust=v=>typeof v!=='string'?v:v.replace(/assistant administrator/gi,'¤').replace(/organisers/gi,'Admins').replace(/organiser/gi,'Admin').replace(/assistants/gi,'Organisers').replace(/assistant/gi,'Organiser').replace(/¤/g,'Organiser');
const actions=new Map(data(d.roles).map(([id,...x])=>[id,x]));
const caps=new Map(data(d.cap).map(([id,...x])=>[id,x]));
const text=await fs.readFile(checklist,'utf8');
let area='',rows=[];for(const line of text.split('\n')){
 if(line.startsWith('## '))area=line.slice(3);
 const m=line.match(/^- \[ \] \*\*(\d+) · (Working|Partial|Simulated|Planned) · (.*?)\.\*\*/);
 if(m)rows.push([m[1],area,m[3],m[2],...caps.get(m[1]),...actions.get(m[1]),'app/checklist.md · '+m[1]]);
}
rows.sort((a,b)=>Number(a[0])-Number(b[0]));
for(const x of data(d.extra))rows.push(x);
const sideRoles=data(d.proposals).map(r=>r.map(adjust));
sideRoles[0][2]='Hold full programme rights. Own vehicles, bookings, roster, access grants, deadlines and escalations.';
sideRoles[0][4]='Full programme authority. Live personal and financial records still require authenticated, audited access.';
sideRoles[1][2]='Work under the Admin. Operate only assigned areas such as equipment, stock, drivers, bochurim, hire logistics or finance.';
const flows=data(d.flows).map(r=>r.map(adjust));
const regs=rows.map(r=>r.map(adjust));
regs.push(['R01','Access management','Custom positions and permissions','Planned','Requested design. Admin creates and names a position, selects the features it can see and the actions it can perform, and assigns it to people.','Example: a Stock Coordinator can view and update Tank One stock. Finance and repayment details remain outside its grants. The six existing delegated scopes are the starting point.','Create positions and grant feature, action and tank access. Assign and review named positions.','Use granted controls. A named position may narrow the delegated workload.','Use only explicitly granted additional responsibilities.','Use only explicitly granted additional responsibilities.','Avi’s requirement · 2 Dec 2026']);
sideRoles[0][3]='Create named custom positions under the proposed model and assign people to them. Choose view and control rights per feature, action and tank.';
sideRoles[1][5]='Agree how existing Hire agency, Equipment, Stock, Drivers, Bochrim and Finance scopes map into named custom positions.';
const w=Workbook.create(),navy='#112B45',teal='#086963',ink='#173247',muted='#455F72';
function writeTable(name,title,summary,note,headers,body,widths,tableName){
 const s=w.worksheets.add(name);s.showGridLines=false;
 const num=body.length+5, last=String.fromCharCode(64+headers.length);
 s.getRange('A1:'+last+'1').merge();s.getRange('A1').values=[[title]];
 s.getRange('A2:'+last+'2').merge();s.getRange('A2').values=[[summary]];
 s.getRange('A3:'+last+'3').merge();s.getRange('A3').values=[[note]];
 s.getRange('A5:'+last+num).values=[headers,...body];
 for(let i=0;i<widths.length;i++){const col=String.fromCharCode(65+i);s.getRange(col+'1:'+col+num).format.columnWidth=widths[i];}
 s.getRange('A1:'+last+num).format.font={name:'Calibri',size:11,color:ink};
 s.getRange('A1:'+last+num).format.verticalAlignment='center';
 const t=s.tables.add('A5:'+last+num,true,tableName);t.showFilterButton=true;t.showBandedRows=false;t.style='TableStyleLight1';
 const fmt=(a,c,b,size)=>{let x=s.getRange(a).format;x.fill=c;x.font={name:'Calibri',bold:b,size,color:(c===navy||c===teal)?'#FFFFFF':ink};};
 fmt('A1:'+last+'1',navy,true,18);fmt('A2:'+last+'2','#D8EBE9',true,11);fmt('A3:'+last+'3','#EDF3F4',false,11);fmt('A5:'+last+'5',teal,true,11);
 s.getRange('A1:'+last+'1').format.rowHeight=38;s.getRange('A2:'+last+'2').format.rowHeight=27;s.getRange('A3:'+last+'3').format.rowHeight=27;s.getRange('A4:'+last+'4').format.rowHeight=6;s.getRange('A5:'+last+'5').format.rowHeight=34;
 s.getRange('A5:'+last+num).format.wrapText=true;
 body.forEach((row,i)=>{
   const n=i+6;const range=s.getRange('A'+n+':'+last+n);
   if(i%2===1)range.format.fill='#F2F6F7';
   const span=row.map((v,j)=>String(v).split(/\s+/).reduce((st,z)=>{if(st.line&&st.line+z.length+1>Math.max(5,widths[j]*0.91-1)){st.num++;st.line=z.length;}else st.line+=z.length+(st.line?1:0);return st;},{num:1,line:0}).num);
   range.format.rowHeight=Math.max(29,Math.max(...span)*16+10);
   if(name==='Feature register'){
     const shade={Working:'#D7ECE3',Partial:'#FBE9C9',Simulated:'#E0E8F4',Planned:'#E8E9EE'}[row[3]];fmt('D'+n,shade,true,10);
     if(!i||i===54)s.getRange('A'+n+':'+last+n).format.borders={top:{style:'thin',color:'#779396'}};
   }
 });
 s.freezePanes.freezeRows(5);return s;
}
const register=writeTable('Feature register','Mitzvah Tanks  /  Feature register','2 December 2026   •   54 numbered checklist items, 10 implementation details (X01–X10), and one new request (R01).','Status describes the prototype. The four activity columns propose responsibilities. A dash means no direct responsibility is proposed.',
 ['ID','Area','Feature','Status','Available behaviour or design','Limit or condition','Admin · proposed','Organiser · proposed','Driver · proposed','Bochur · proposed','Source'],regs,[9,25,34,16,53,49,32,32,31,31,37],'Features');
const roles=writeTable('Role proposal','Mitzvah Tanks  /  Role proposal','Proposed naming   •   Former Organiser becomes Admin with full rights. Former Assistant Organiser becomes Organiser with delegated rights.','Driver and Bochur keep their names. These are planning labels. Screen wording and prototype permissions may differ until the role changes are implemented.',
 ['Role','Proposed home','Primary responsibility','Handoff','Access boundary','Review decision'],sideRoles,[19,48,51,49,51,51],'Roles');
const flow=writeTable('Connected workflows','Mitzvah Tanks  /  Connected workflows','Review how one person’s action changes the next person’s task. Use the IDs to find detailed capabilities and limitations.','The real-world checks in the last column remain important even where a sample workflow runs end to end.',
 ['No.','Workflow','Trigger','Next action','Outcome and recipient','Feature IDs','Operating condition'],flows,[9,34,46,51,52,27,49],'Workflows');
await fs.mkdir(out,{recursive:true});
const book = await SpreadsheetFile.exportXlsx(w);
await book.save(path.join(out, 'Mitzvah_Tanks_Features_and_Roles.xlsx'));
