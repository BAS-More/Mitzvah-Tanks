import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import {Workbook, SpreadsheetFile} from '@oai/artifact-tool';
import path from 'node:path';
const out = path.resolve(process.argv[2] || 'workbook-output');
const wb=Workbook.create();
const brief=wb.worksheets.add('Day brief');
const runs=wb.worksheets.add('Crews');
const stops=wb.worksheets.add('Stops');
const stock=wb.worksheets.add('Stock');
const navy='#213759', blue='#2E5375', pale='#FFF7DF', ink='#1E303C', dim='#496171', calc='#EFF5F7', line='#CBD5DA';
const ids=Array.from({length:16},(_,i)=>'R'+String(i+1).padStart(2,'0'));
const categories=['Menorah kits','Shabbat candle kits','Guides','Other consumable','Reusable equipment'];
const statuses=['Planned','Confirmed','Visited','Skipped'];
function val(s,c,x){s.getRange(c).values=[[x]];}
function f(s,c,x){s.getRange(c).formulas=[[x]];}
function col(i){return String.fromCharCode(65+i);}
function span(s,range,t){s.mergeCells(range);val(s,range.split(':')[0],t);}
function base(s,widths,end){const last=col(widths.length-1);const all=s.getRange('A1:'+last+end);all.format.font={name:'Arial',size:11,color:ink};all.format.rowHeight=22;all.format.verticalAlignment='center';s.showGridLines=false; widths.forEach((w,i)=>s.getRange(col(i)+'1:'+col(i)+end).format.columnWidthPx=w);s.getRange('A1:'+last+'1').format.rowHeight=7;}
function heading(s,last,title,subtitle){span(s,'A2:'+last+'2',title);s.getRange('A2:'+last+'2').format.font={name:'Arial',size:17,color:navy,bold:true};s.getRange('A2:'+last+'2').format.rowHeight=31;s.getRange('A2:'+last+'2').format.borders={bottom:{style:'medium',color:blue}};span(s,'A3:'+last+'3',subtitle);s.getRange('A3:'+last+'3').format.font={name:'Arial',size:11,color:dim,italic:true};}
function header(s,r,items){const rr=s.getRange('A'+r+':'+col(items.length-1)+r);rr.values=[items];rr.format={fill:navy,font:{name:'Arial',size:11,color:'#FFFFFF',bold:true},wrapText:true,verticalAlignment:'center',horizontalAlignment:'center',rowHeight:31};}
function grid(s,range,bg){const r=s.getRange(range);r.format.fill=bg;r.format.borders={insideHorizontal:{style:'thin',color:'#E0E5E4'}};}
function list(s,range,values){s.getRange(range).dataValidation={rule:{type:'list',values}};}
function whole(s,range){s.dataValidations.add({range,rule:{type:'whole',operator:'between',formula1:0,formula2:100000}});}
function check(s,range,anchor){s.getRange(range).conditionalFormats.addCustom('LEN('+anchor+')>0',{fill:'#FCE2D6',font:{color:'#8B2E18',bold:true}});}
function rowForm(s,letter,start,end,fn){s.getRange(letter+start+':'+letter+end).formulas=Array.from({length:end-start+1},(_,i)=>[fn(start+i)]);}
base(brief,[185,165,150,120],24);heading(brief,'D','Mitzvah Tank runbook','One workbook per operating day. One coordinator keeps the master copy.');brief.tabColor=navy;
val(brief,'A5','Run date');brief.getRange('B5').setNumberFormat('ddd d mmm yyyy');val(brief,'C5','Coordinator');grid(brief,'B5',pale);grid(brief,'D5',pale);
header(brief,7,['Reported today','Total','Reported today','Total']);
const metrics=[
['Assigned crews','=COUNTA(Crews!B6:B21)','Stops listed','=COUNTA(Stops!C6:C105)'],
['Stops visited','=COUNTIF(Stops!F6:F105,"Visited")','Stops skipped','=COUNTIF(Stops!F6:F105,"Skipped")'],
['Tefillin occasions','=SUM(Stops!G6:G105)','Of these, first time','=SUM(Stops!H6:H105)'],
['Menorah kits given','=SUM(Stops!I6:I105)','Candle kits given','=SUM(Stops!J6:J105)'],
['Guides given','=SUM(Stops!K6:K105)','Stock rows to review','=COUNTIF(Stock!K6:K65,"?*")'],
['Crew rows to review','=COUNTIF(Crews!H6:H21,"?*")','Stop rows to review','=COUNTIF(Stops!L6:L105,"?*")']];
metrics.forEach(([a,b,c,d],i)=>{let r=8+i;val(brief,'A'+r,a);f(brief,'B'+r,b);val(brief,'C'+r,c);f(brief,'D'+r,d);});
grid(brief,'B8:B13',calc);grid(brief,'D8:D13',calc);
span(brief,'A15:D15','How the crew uses this workbook');brief.getRange('A15:D15').format={fill:navy,font:{name:'Arial',size:11,bold:true,color:'#FFFFFF'},rowHeight:24};
const notes=[
'Before leaving  ·  Enter the date and coordinator above. Assign each vehicle and shift a run code on Crews. Give the crew its code and return time.',
'Plan the route  ·  On Stops, add the run code, stop order, venue, local times and whether the visit is confirmed. Use public venue names or an agreed stop code.',
'Pack  ·  On Stock, enter the run code, item type and opening quantity. Count reusable tefillin sets separately from kits to give away.',
'At each stop  ·  Set Visited or Skipped and enter anonymous activity totals. First-time tefillin occasions are optional and are included in the total.',
'On return  ·  Count actual stock and enter any top-ups, losses or other issues. Resolve messages in each Review column before reporting the day’s totals.',
'Working offline  ·  Give each crew its own rows to record. The coordinator copies the returned input cells to the master once per crew. Separate files do not sync.',
'Amber cells take entries. Blue-grey cells calculate. Enter zero for a confirmed count of none. A blank means the crew has not supplied a count.'
];notes.forEach((t,i)=>{const row=i+16;span(brief,'A'+row+':D'+row,t);const x=brief.getRange('A'+row+':D'+row);x.format.wrapText=true;x.format.rowHeight=35;});
base(runs,[77,140,135,130,145,110,115,181],21);heading(runs,'H','Crew assignments','Use one run code for each crew and shift. Give the driver and crew lead the agreed departure and return times.');
header(runs,5,['Run code','Vehicle / team','Crew lead','Driver','Meeting point','Depart by','Return by','Review']);
grid(runs,'A6:A21',calc);grid(runs,'B6:G21',pale);grid(runs,'H6:H21',calc);runs.getRange('A6:A21').values=ids.map(x=>[x]);runs.getRange('F6:G21').setNumberFormat('hh:mm');
rowForm(runs,'H',6,21,r=>'=IF(COUNTA(B'+r+':G'+r+')=0,"",IF(B'+r+'="","Add vehicle",IF(C'+r+'="","Add crew lead",IF(D'+r+'="","Add driver",IF(E'+r+'="","Add meeting point",IF(COUNT(F'+r+':G'+r+')<2,"Add shift times",IF(G'+r+'<F'+r+',"Check return time","")))))))');
check(runs,'H6:H21','H6');runs.freezePanes.freezeRows(5);
base(stops,[80,67,194,94,94,108,101,100,94,94,77,204],105);heading(stops,'L','Stops & activity','One row per visit. Times are local. Record totals only. Count a first-time tefillin occasion within the tefillin total.');
header(stops,5,['Run code','Order','Venue or stop code','Planned arrival','Planned leave','Stop status','Tefillin occasions','Of these, first time','Menorah kits given','Shabbat candle kits','Guides given','Review']);
grid(stops,'A6:K105',pale);grid(stops,'L6:L105',calc);stops.getRange('D6:E105').setNumberFormat('hh:mm');list(stops,'A6:A105',ids);list(stops,'F6:F105',statuses);whole(stops,'G6:K105');stops.dataValidations.add({range:'B6:B105',rule:{type:'whole',operator:'between',formula1:1,formula2:100}});
rowForm(stops,'L',6,105,r=>'=IF(COUNTA(A'+r+':K'+r+')=0,"",IF(COUNTIFS(Crews!$A$6:$A$21,A'+r+',Crews!$B$6:$B$21,"?*")=0,"Assign crew on Crews",IF(OR(B'+r+'="",C'+r+'=""),"Add order and venue",IF(COUNTIFS($A$6:$A$105,A'+r+',$B$6:$B$105,B'+r+')>1,"Duplicate stop order",IF(F'+r+'="","Set stop status",IF(AND(COUNT(D'+r+':E'+r+')=2,E'+r+'<D'+r+'),"Check visit times",IF(AND(ISNUMBER(H'+r+'),OR(G'+r+'="",H'+r+'>G'+r+')),"Check first-time count",IF(AND(COUNT(G'+r+':K'+r+')>0,F'+r+'<>"Visited"),"Check status or tallies",IF(AND(F'+r+'="Visited",COUNT(G'+r+',I'+r+':K'+r+')<4),"Complete activity totals","")))))))))');
check(stops,'L6:L105','L6');stops.freezePanes.freezeRows(5);
base(stock,[80,153,162,85,83,89,110,104,95,94,194],65);heading(stock,'K','Packing & returns','One row per run and item. Stop tallies feed distributed kits and guides. Enter losses, transfers or other items given away under Other out.');
header(stock,5,['Run code','Item type','Item label if other','Packed','Top-up','Given at stops','Other out','Expected return','Actual return','Difference','Review']);
grid(stock,'A6:E65',pale);grid(stock,'F6:F65',calc);grid(stock,'G6:G65',pale);grid(stock,'H6:H65',calc);grid(stock,'I6:I65',pale);grid(stock,'J6:K65',calc);
list(stock,'A6:A65',ids);list(stock,'B6:B65',categories);for(const range of ['D6:E65','G6:G65','I6:I65'])whole(stock,range);
rowForm(stock,'F',6,65,r=>'=IF(OR(A'+r+'="",B'+r+'=""),"",IF(B'+r+'="Menorah kits",SUMIF(Stops!$A$6:$A$105,A'+r+',Stops!$I$6:$I$105),IF(B'+r+'="Shabbat candle kits",SUMIF(Stops!$A$6:$A$105,A'+r+',Stops!$J$6:$J$105),IF(B'+r+'="Guides",SUMIF(Stops!$A$6:$A$105,A'+r+',Stops!$K$6:$K$105),0))))');
rowForm(stock,'H',6,65,r=>'=IF(OR(D'+r+'="",F'+r+'=""),"",D'+r+'+E'+r+'-F'+r+'-G'+r+')');
rowForm(stock,'J',6,65,r=>'=IF(OR(H'+r+'="",I'+r+'=""),"",I'+r+'-H'+r+')');
rowForm(stock,'K',6,65,r=>'=IF(COUNTA(A'+r+':E'+r+',G'+r+',I'+r+')=0,"",IF(COUNTIFS(Crews!$A$6:$A$21,A'+r+',Crews!$B$6:$B$21,"?*")=0,"Assign crew on Crews",IF(B'+r+'="","Select item type",IF(AND(OR(B'+r+'="Reusable equipment",B'+r+'="Other consumable"),C'+r+'=""),"Add item label",IF(IF(OR(B'+r+'="Reusable equipment",B'+r+'="Other consumable"),COUNTIFS($A$6:$A$65,A'+r+',$B$6:$B$65,B'+r+',$C$6:$C$65,C'+r+'),COUNTIFS($A$6:$A$65,A'+r+',$B$6:$B$65,B'+r+'))>1,"Duplicate item in run",IF(D'+r+'="","Enter packed count",IF(H'+r+'<0,"Check stock out",IF(I'+r+'="","Count on return",IF(J'+r+'<>0,"Reconcile difference","")))))))))');
check(stock,'K6:K65','K6');stock.freezePanes.freezeRows(5);
// Exercise the linked workbook, then clear the temporary crew and records.
runs.getRange('B6:G6').values=[['Test 1','Lead','Driver','Depot',0.45,0.75]];
stops.getRange('A105:K105').values=[['R01',1,'Test venue',0.48,0.60,'Visited',5,2,3,1,4]];
stock.getRange('A65:E65').values=[['R01','Menorah kits',null,10,2]];val(stock,'G65',1);val(stock,'I65',8);
wb.recalculate();
for(const [s,c,want] of [[brief,'B8',1],[brief,'B9',1],[brief,'B10',5],[brief,'D10',2],[brief,'B11',3],[brief,'D11',1],[stock,'F65',3],[stock,'H65',8],[stock,'J65',0],[stock,'K65',''],[stops,'L105','']])assert.equal(s.getRange(c).values[0][0],want,s.name+' '+c);
val(stops,'H105',6);val(stock,'I65',7);wb.recalculate();assert.equal(stops.getRange('L105').values[0][0],'Check first-time count');assert.equal(stock.getRange('K65').values[0][0],'Reconcile difference');assert.equal(brief.getRange('D12').values[0][0],1);assert.equal(brief.getRange('D13').values[0][0],1);
for(const [s,c] of [[runs,'B6:G6'],[stops,'A105:K105'],[stock,'A65:E65'],[stock,'G65'],[stock,'I65']])s.getRange(c).clear({applyTo:'contents'});
wb.recalculate();for(const col of ['B','D'])for(let i=8;i<=13;i++)assert.equal(brief.getRange(col+i).values[0][0],0,'blank '+col+i);
const diag=await wb.inspect({kind:'region',sheetId:'Day brief',range:'A7:D13',maxChars:2000,tableMaxRows:8,tableMaxCols:4});console.log(diag.ndjson);
const scan=await wb.inspect({kind:'match',searchTerm:'#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A|#NUM!|#NULL!|#SPILL!|#CALC!',options:{useRegex:true,maxResults:2},summary:'Formula error scan'});console.log(scan.ndjson);
await fs.mkdir(out,{recursive:true});
const file = path.join(out, 'Mitzvah_Tank_Runbook.xlsx');
await (await SpreadsheetFile.exportXlsx(wb)).save(file);
console.log(file);
