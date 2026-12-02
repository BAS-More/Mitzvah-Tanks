# Routes
- / — application shell, default dashboard and role-dependent sections.
- /#visit=… — visitor form.
- /tour — guided tour with isolated practice shell.
- /checklist — acceptance checklist.
- /fieldbook.html — portable download.
## worker/entry.js


```js
export default {async fetch(req,env){
const url=new URL(req.url);if(url.pathname.startsWith('/api/'))return handleApi(req,env);
if(req.method!=='GET'&&req.method!=='HEAD')return new Response('Method not allowed',{status:405});
function asset(body,type,extras={}){return new Response(req.method==='HEAD'?null:body,{headers:{'Content-Type':type,'Cache-Control':'private, no-cache','X-Content-Type-Options':'nosniff',...extras}})}
if(url.pathname==='/')return asset(HTML,'text/html; charset=utf-8',{'X-Fieldbook-Shell':'demo'});
if(url.pathname==='/tour'||url.pathname==='/tour/')return asset(TOUR,'text/html; charset=utf-8');
if(url.pathname==='/checklist'||url.pathname==='/checklist/')return asset(CHECKLIST,'text/html; charset=utf-8');
if(url.pathname==='/fieldbook.html')return asset(PORTABLE,'text/html; charset=utf-8',{'Content-Disposition':'attachment; filename="Mitzvah-Tank-Fieldbook.html"'});
if(url.pathname==='/sw.js')return asset(SW,'application/javascript; charset=utf-8',{'Service-Worker-Allowed':'/'});
if(url.pathname==='/manifest.json')return asset(MANIFEST,'application/manifest+json');
if(url.pathname==='/QR-LICENSE.txt')return asset(LICENSE,'text/plain; charset=utf-8');
if(ICONS[url.pathname])return asset(Uint8Array.from(atob(ICONS[url.pathname]),x=>x.charCodeAt(0)),'image/png');
return new Response('Page not found',{status:404})}};
```
