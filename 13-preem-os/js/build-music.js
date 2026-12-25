/* ===================== BUILD ===================== */
let BK='All';
const KINDS=['All','Work','Side','Past','Extracurricular'];
function vBuild(){
  const t=today(), tasks=all('tasks');
  const projs=all('projects').filter(p=>BK==='All'||p.kind===BK).sort((a,b)=>({Active:0,Live:1,Backburner:2,Stalled:3}[a.status]??1)-({Active:0,Live:1,Backburner:2,Stalled:3}[b.status]??1)||(a.o||0)-(b.o||0));
  const cnt=k=>all('projects').filter(p=>k==='All'||p.kind===k).length;
  const act=all('projects').filter(p=>p.status==='Active').length, live=all('projects').filter(p=>p.status==='Live').length;
  return `
  <div class="between" style="margin:6px 2px 14px"><h1>Build</h1><button class="btn sm p" onclick="projForm()">+ Project</button></div>
  <div class="grid">
    <div class="card full"><div class="f3">
      <div><div class="hint">Active</div><div class="big sm">${act}</div></div>
      <div><div class="hint">Shipped</div><div class="big sm" style="color:var(--green)">${live}</div></div>
      <div><div class="hint">Open tasks</div><div class="big sm">${tasks.filter(x=>!x.done).length}</div></div></div>
      <div class="seg" style="margin-top:12px">${KINDS.map(k=>`<button class="pill ${BK===k?'on':''}" onclick="BK='${k}';render()">${k} ${cnt(k)}</button>`).join('')}</div></div>
    ${projs.map(p=>{const ts=tasks.filter(x=>x.proj===p.id),open=ts.filter(x=>!x.done),pct=ts.length?(ts.length-open.length)/ts.length:0;
      return `<div class="card half">
        <div class="chead"><div class="lbl ${p.kind==='Work'?'v':p.kind==='Past'?'m':p.kind==='Extracurricular'?'c':''}">${esc(p.kind||'Side')}</div>
          <div class="row" style="gap:4px"><div class="pill ${p.status==='Live'?'g':p.status==='Stalled'?'r':p.status==='Active'?'v':''}">${p.status==='Live'?'Shipped':esc(p.status||'Active')}</div><button class="x" onclick="projForm('${p.id}')" aria-label="Edit">✎</button></div></div>
        <div style="font-size:16px;font-weight:650;line-height:1.3">${esc(p.name)}</div>
        ${p.note?`<div class="sub" style="margin-top:5px">${esc(p.note)}</div>`:''}
        ${ts.length?`<div class="between" style="margin:10px 0 6px"><div class="hint">${ts.length-open.length}/${ts.length} done</div><div class="hint">${Math.round(pct*100)}%</div></div><div class="bar"><i style="width:${Math.round(pct*100)}%"></i></div>`:''}
        <div style="margin-top:6px">${open.slice(0,4).map(x=>`<div class="item"><button class="tick" onclick="togTask('${x.id}')" aria-label="Mark done: ${esc(x.title)}"></button><div class="t">${esc(x.title)}</div>
          <div class="pill ${daysBetween(iso(new Date(x.c||now())),t)>=5?'r':''}">${daysBetween(iso(new Date(x.c||now())),t)}d</div><button class="x" onclick="drop('tasks','${x.id}');render()" aria-label="Delete">✕</button></div>`).join('')}</div>
        ${p.status!=='Live'||p.kind!=='Past'?`<input style="margin-top:8px" placeholder="Next action…" onkeydown="if(event.key==='Enter'){addTask(this.value,'${p.id}');this.value=''}">`:''}
        ${p.kind==='Work'&&NOTION_MN?`<a class="hint" style="display:inline-block;margin-top:8px" href="${NOTION_MN}" target="_blank" rel="noopener">Open in Notion →</a>`:''}
      </div>`}).join('')||'<div class="card full"><div class="sub">No projects here.</div></div>'}

    <div class="card full"><div class="chead"><div class="lbl">Loose tasks</div></div>
      ${tasks.filter(x=>(!x.proj||!one('projects',x.proj))&&!x.done).map(x=>`<div class="item"><button class="tick" onclick="togTask('${x.id}')" aria-label="Mark done: ${esc(x.title)}"></button><div class="t">${esc(x.title)}</div><button class="x" onclick="drop('tasks','${x.id}');render()" aria-label="Delete">✕</button></div>`).join('')||'<div class="sub">Empty.</div>'}
      <input style="margin-top:9px" placeholder="Add a loose task…" onkeydown="if(event.key==='Enter'){addTask(this.value,'');this.value=''}"></div>

    ${NOTION.pages.length?`<div class="card full"><div class="chead"><div class="lbl m">Notion</div><div class="hint">${NOTION.synced?'snapshot '+short(NOTION.synced):''}</div></div>
      ${NOTION.pages.map(([n,d,u])=>`<div class="item"><div class="t">${esc(n)}<div class="hint">${esc(d)}</div></div>${/^https:\/\//.test(u)?`<a class="btn sm" href="${esc(u)}" target="_blank" rel="noopener">Open</a>`:''}</div>`).join('')}
      <div class="hint" style="margin-top:8px">A snapshot from Notion. Ask Claude to resync when Notion changes.</div></div>`:''}

    <div class="card full"><div class="chead"><div class="lbl">Done this week</div></div>
      ${tasks.filter(x=>x.done&&x.dAt&&iso(new Date(x.dAt))>=weekStart(t)).map(x=>`<div class="item done"><button class="tick on" onclick="togTask('${x.id}')" aria-label="Mark not done"></button><div class="t">${esc(x.title)}</div></div>`).join('')||'<div class="sub">Nothing closed yet this week.</div>'}</div>
  </div>`;
}
function projForm(id){
  const p=id?one('projects',id)||{}:{kind:BK==='All'?'Side':BK,status:'Active'};
  sheet(sheetHead(id?esc(p.name||''):'New project')+`
   <div class="fl">Name</div><input id="pN" value="${esc(p.name||'')}" placeholder="What you are building">
   <div class="fl">One line</div><input id="pNo" value="${esc(p.note||'')}" placeholder="What done looks like">
   <div class="f2"><div><div class="fl">Type</div><select id="pK">${KINDS.slice(1).map(k=>`<option ${p.kind===k?'selected':''}>${k}</option>`).join('')}</select></div>
     <div><div class="fl">Status</div><select id="pS">${[['Active','Active'],['Live','Shipped'],['Backburner','Backburner'],['Stalled','Stalled']].map(([v,l])=>`<option value="${v}" ${p.status===v?'selected':''}>${l}</option>`).join('')}</select></div></div>
   <div class="row" style="gap:8px;margin-top:14px">
     <button class="btn p" style="flex:1" onclick="put('projects','${id||uid()}',{name:$('#pN').value.trim()||'Untitled',note:$('#pNo').value.trim(),kind:$('#pK').value,status:$('#pS').value${id?'':',o:now()'}});closeSheet();render();toast('Saved')">Save</button>
     ${id?`<button class="btn" onclick="delProject('${id}')">Delete</button>`:''}</div>`);
}
function delProject(id){
  const n=all('tasks').filter(x=>x.proj===id).length;
  sheet(sheetHead('Are you sure?','m')+`<div class="sub">Delete this project${n?' and its '+n+' task'+(n===1?'':'s'):''}?</div><div class="row" style="gap:8px;margin-top:14px">
    <button class="btn" style="flex:1;background:var(--red-fill);color:#1a0606;border:0;font-weight:700" onclick="dropProject('${id}')">Delete</button>
    <button class="btn" style="flex:1" onclick="closeSheet()">Cancel</button></div>`);
}
// a named function: inside an onclick attribute, all() would be document.all
function dropProject(id){all('tasks').filter(x=>x.proj===id).forEach(x=>drop('tasks',x.id));drop('projects',id);closeSheet();render();toast('Deleted')}
function addTask(title,proj){if(!title.trim())return;put('tasks',uid(),{title:title.trim(),proj:proj||'',done:false,c:now()});render()}
function quickAdd(){const i=$('#qadd');if(i&&i.value.trim()){addTask(i.value,'');toast('Captured')}}
function togTask(id){const x=one('tasks',id);if(!x)return;put('tasks',id,{done:!x.done,dAt:!x.done?now():null});render()}

/* ===================== MUSIC ===================== */
function vMusic(){
  const t=today(), cons=all('concerts').sort((a,b)=>(a.date||'9999').localeCompare(b.date||'9999'));
  const up=cons.filter(c=>!c.date||c.date>=t), past=cons.filter(c=>c.date&&c.date<t);
  const tunes=all('tunes'), R=REPLAY, hrs=R?Math.round(R.minutes/60):0;
  const groups=[['Gym','Gym'],['Ride','Ride'],['Late night','Late night'],['Hindi','Hindi']];
  const plCard=p=>`<a class="pl" href="${esc(amSearch(p[0]))}" target="_blank" rel="noopener"><div class="sw" style="background:linear-gradient(135deg,${p[3]})"></div><div style="font-weight:600;font-size:14px">${esc(p[0])}</div><small>${esc(p[2])}</small></a>`;
  return `
  <div class="between" style="margin:6px 2px 14px"><h1>Music</h1><div class="row" style="gap:6px"><button class="btn sm" onclick="addConcert()">+ Gig</button><button class="btn sm" onclick="addTune()">+ Track</button></div></div>
  <div class="grid">
    ${R?`<div class="card full replay" style="color:#fff">
      <div class="between"><div style="font-weight:700;font-size:18px">Replay ${REPLAY.year}</div><a class="btn sm" style="background:rgba(0,0,0,.35);border-color:rgba(255,255,255,.3);color:#fff;text-decoration:none" href="${REPLAY.url}" target="_blank" rel="noopener">Open playlist</a></div>
      <div style="margin-top:14px"><div class="big" style="font-size:46px">${REPLAY.minutes.toLocaleString('en-IN')}</div><div style="opacity:.85;font-size:14px">minutes listened · about ${hrs} hours · ${Math.round(REPLAY.minutes/365)} min a day</div></div>
      <div class="rp" style="margin-top:16px;background:rgba(0,0,0,.55);border-radius:14px;padding:12px">
        <div><div style="font-size:12px;opacity:.7">Top artists</div>${REPLAY.artists.map((a,i)=>`<div class="art"><b>${i+1}</b><span>${esc(a)}</span></div>`).join('')}</div>
        <div><div style="font-size:12px;opacity:.7">Top songs</div>${REPLAY.songs.map(([s,a],i)=>`<div class="art"><b>${i+1}</b><span>${esc(s)}<br><small style="opacity:.6">${esc(a)}</small></span></div>`).join('')}</div>
        <div><div style="font-size:12px;opacity:.7">Top albums</div>${REPLAY.albums.map(([s,a],i)=>`<div class="art"><b>${i+1}</b><span>${esc(s)}<br><small style="opacity:.6">${esc(a)}</small></span></div>`).join('')}</div>
      </div>
    </div>`:''}

    <div class="card full"><div class="chead"><div class="lbl o">Playlists by moment</div><div class="hint">opens Apple Music search</div></div>
      ${groups.map(([g,tag])=>{const l=PLAYLISTS.filter(p=>p[2]===tag);return l.length?`<div class="lbl m" style="margin:8px 0 6px">${g}</div><div class="scroll-x">${l.map(plCard).join('')}</div>`:''}).join('')}
    </div>

    <div class="card full"><div class="chead"><div class="lbl v">Artist playlists</div><div class="pill">${PLAYLISTS.filter(p=>p[1]==='Artists').length}</div></div>
      <div class="scroll-x">${PLAYLISTS.filter(p=>p[1]==='Artists').map(plCard).join('')}</div></div>

    <div class="card full"><div class="chead"><div class="lbl m">More moods</div></div>
      <div class="scroll-x">${PLAYLISTS.filter(p=>p[1]==='Mood'&&!['Gym','Ride','Late night','Hindi'].includes(p[2])).map(plCard).join('')}</div></div>

    <div class="card full"><div class="chead"><div class="lbl v">Gigs</div><div class="pill">${up.length} upcoming</div></div>
      ${up.length?up.map(c=>`<div class="item"><div class="pill ${c.date?(daysBetween(t,c.date)<14?'g':'v'):''}">${c.date?daysBetween(t,c.date)+'d':'TBA'}</div>
        <div class="t">${esc(c.artist)}<div class="hint" style="margin-top:2px">${esc(c.venue||'')}${c.date?' · '+esc(nice(c.date)):''}</div></div>
        <div class="pill ${c.status==='Tickets'?'g':'r'}">${esc(c.status||'Want')}</div><button class="x" onclick="confirmDel('concerts','${c.id}','Remove this gig?')" aria-label="Delete">✕</button></div>`).join('')
        :`<div class="sub">No gigs tracked. Weeknd, Travis or Seedhe Maut in town? Add it and it lands on the calendar.</div>`}
      ${past.length?`<div class="lbl m" style="margin:12px 0 4px">Been there</div>${past.slice(-6).reverse().map(c=>`<div class="item"><div class="pill">${esc((c.date||'').slice(0,7))}</div><div class="t">${esc(c.artist)} <span class="hint">· ${esc(c.venue||'')}</span></div><button class="x" onclick="confirmDel('concerts','${c.id}','Remove this gig?')" aria-label="Delete">✕</button></div>`).join('')}`:''}
    </div>

    ${bucketCard()}

    ${tunes.length?`<div class="card full"><div class="chead"><div class="lbl">Saved tracks</div></div><div class="scroll-x">${tunes.map(x=>`<div class="pl" style="position:relative">${x.url&&/^https:\/\//.test(x.url)?`<a href="${esc(x.url)}" target="_blank" rel="noopener" style="color:inherit;text-decoration:none">`:'<div>'}<div class="lbl v">${x.url?'▶ ':''}${esc(x.tag||'')}</div><div style="font-size:14px;font-weight:600">${esc(x.title)}</div><small>${esc(x.artist||'')}</small>${x.url&&/^https:\/\//.test(x.url)?'</a>':'</div>'}<button class="x" style="position:absolute;top:4px;right:4px" onclick="confirmDel('tunes','${x.id}','Remove this track?')" aria-label="Remove ${esc(x.title)}">✕</button></div>`).join('')}</div></div>`:''}

    <div class="card full"><div class="sub">${R?`Stats are from your Replay ${R.year} screenshot. `:''}Apple Music has no API this page can reach, so listening stats are entered by hand in js/data.js.</div></div>
  </div>`;
}
let BKOPEN=false;
function bucketCard(){
  const L=all('bucket').sort((a,b)=>(a.o||999)-(b.o||999)), seen=L.filter(x=>x.seen), want=L.filter(x=>!x.seen);
  const row=x=>`<div class="item"><button class="tick ${x.seen?'on':''}" onclick="togBucket('${x.id}')" aria-label="Seen ${esc(x.artist)}" aria-pressed="${!!x.seen}"></button>
    <div class="t">${esc(x.artist)}${x.times>1?` <span class="pill v">${x.times}×</span>`:''}${(x.notes||[]).length?`<div class="hint" style="margin-top:3px">${x.notes.map(esc).join(' · ')}</div>`:''}</div>
    <button class="x" onclick="editBucket('${x.id}')" aria-label="Edit ${esc(x.artist)}">✎</button></div>`;
  return `<div class="card full"><div class="chead"><div class="lbl v">Concert ticklist</div><div class="pill g">${seen.length} of ${L.length} seen</div></div>
    <div class="bar" style="margin-bottom:12px"><i style="width:${L.length?Math.round(seen.length/L.length*100):0}%;background:var(--green)"></i></div>
    <div class="lbl m" style="margin:4px 0">Still to see · ${want.length}</div>${want.map(row).join('')||'<div class="sub">All seen.</div>'}
    <div class="row" style="gap:7px;margin:10px 0"><input id="bkAdd" placeholder="Add an artist…" onkeydown="if(event.key==='Enter')addBucket()"><button class="btn p" onclick="addBucket()">Add</button></div>
    <button class="btn sm gh" style="width:100%" onclick="BKOPEN=!BKOPEN;render()">${BKOPEN?'Hide':'Show'} seen · ${seen.length}</button>
    ${BKOPEN?seen.map(row).join(''):''}</div>`;
}
function togBucket(id){const x=one('bucket',id);put('bucket',id,{seen:!x.seen,times:!x.seen?Math.max(1,x.times||0):x.times});render();toast(!x.seen?'Seen ✓':'Back on the list')}
function addBucket(){const v=$('#bkAdd').value.trim();if(!v)return;put('bucket','bk_'+uid(),{artist:v,seen:false,times:0,notes:[],o:now()});render();toast('Added')}
function editBucket(id){
  const x=one('bucket',id);
  sheet(sheetHead(esc(x.artist))+`<div class="fl">Artist</div><input id="bkA" value="${esc(x.artist)}">
   <div class="f2"><div><div class="fl">Seen</div><select id="bkS"><option value="0" ${x.seen?'':'selected'}>Not yet</option><option value="1" ${x.seen?'selected':''}>Seen</option></select></div>
     <div><div class="fl">Times</div><input id="bkT" type="number" inputmode="numeric" value="${esc(x.times||'')}"></div></div>
   <div class="fl">Shows (one per line)</div><textarea id="bkN" placeholder="Rolling Loud, Delhi tour…">${esc((x.notes||[]).join('\n'))}</textarea>
   <div class="row" style="gap:8px;margin-top:14px"><button class="btn p" style="flex:1" onclick="saveBucket('${id}')">Save</button>
   <button class="btn" onclick="confirmDel('bucket','${id}',(one('bucket','${id}')||{}).artist+': remove from the list?')">Remove</button></div>`);
}
function saveBucket(id){
  const seen=$('#bkS').value==='1', notes=$('#bkN').value.split('\n').map(s=>s.trim()).filter(Boolean);
  put('bucket',id,{artist:$('#bkA').value.trim()||'Artist',seen,times:+$('#bkT').value||(seen?Math.max(1,notes.length):0),notes});
  closeSheet();render();toast('Saved');
}
function addConcert(){
  sheet(sheetHead('Add a gig')+`<div class="fl">Artist</div><input id="cA" placeholder="Who"><div class="fl">Venue / city</div><input id="cV" placeholder="Where">
   <div class="f2"><div><div class="fl">Date</div><input id="cD" type="date"></div><div><div class="fl">Status</div><select id="cS"><option>Want</option><option>Tickets</option></select></div></div>
   <button class="btn p" style="width:100%;margin-top:14px" onclick="put('concerts',uid(),{artist:$('#cA').value.trim()||'TBA',venue:$('#cV').value.trim(),date:$('#cD').value,status:$('#cS').value});closeSheet();render();toast('Added')">Save</button>`);
}
function addTune(){
  sheet(sheetHead('Add a track')+`<div class="fl">Title</div><input id="tT" placeholder="Track or playlist"><div class="fl">Artist</div><input id="tA" placeholder="Artist">
   <div class="fl">Apple Music link</div><input id="tU" placeholder="https://music.apple.com/…">
   <div class="fl">Tag</div><select id="tG"><option>Gym</option><option>Run</option><option>Study</option><option>Drive</option><option>Wind down</option></select>
   <button class="btn p" style="width:100%;margin-top:14px" onclick="put('tunes',uid(),{title:$('#tT').value.trim()||'Untitled',artist:$('#tA').value.trim(),url:$('#tU').value.trim(),tag:$('#tG').value});closeSheet();render();toast('Added')">Save</button>`);
}

/* ===================== day sheet / settings ===================== */
function openDay(ds){
  const d=day(ds), ev=eventsOn(ds), rs=runsOn(ds), ss=studyOn(ds);
  sheet(sheetHead(esc(nice(ds)))+`
   ${ev.length?ev.map(e=>agRow(e,ds)).join(''):''}
   ${d.gym?`<div class="item"><span class="pill o">Gym</span><div class="t">${esc(musclesOf(d).map(m=>MN[m]).join(' + ')||d.split||'Session')}</div></div>`:''}
   ${rs.map(r=>`<div class="item"><span class="pill g">Run</span><div class="t">${r.km} km · ${fmtMin(r.mins)} · ${esc(r.place||'')}${runInfo(r)?' · '+esc(runInfo(r)):''}</div></div>`).join('')}
   ${ss.map(s=>`<div class="item"><span class="pill on">${esc((EXAMS[s.exam]||{}).name||'')}</span><div class="t">${esc(s.section||'')} · ${fmtMin(s.mins||0)}</div></div>`).join('')}
   <div class="f3" style="margin-top:12px"><button class="btn sm" onclick="logGym('${ds}')">Gym</button><button class="btn sm" onclick="logRun('${ds}')">Run</button><button class="btn sm" onclick="logStudy('${ds}')">Study</button></div>
   <button class="btn sm" style="width:100%;margin-top:8px" onclick="addEvent('${ds}')">+ Event</button>`);
}
function openSettings(){
  sheet(sheetHead('Settings')+`
   <div class="sub"><b>Sync</b>: ${S.db?'on. Saved to your Claude account, so this page follows you across devices.':'off. Everything is saved in this browser only. Inside Claude it also syncs to your account; here, use Export and Import to move your data.'}</div>
   <div class="sub" style="margin-top:11px"><b>Notion</b>: projects and the exam syllabus come from ${NOTION.synced?'a snapshot of your Notion ('+short(NOTION.synced)+')':'js/data.js'}. For live reading, sign in to the Notion connector in claude.ai settings, then ask Claude to wire it.</div>
   <div class="sub" style="margin-top:9px"><b>Google Calendar</b>: not signed in. This calendar works on its own; sign in to the Google Calendar connector and ask Claude to pull your events in.</div>
   <div class="sub" style="margin-top:11px"><b>GitHub backup</b>: ${(()=>{const b=meta('backup');return b.at?'last saved '+esc(nice(b.at.slice(0,10)))+(b.n?' · '+b.n+' records':''):'not backed up yet'})()}${meta('backupAsk').at?' · asked '+esc(short(iso(new Date(meta('backupAsk').at)))):''}. The page can't reach GitHub itself, so Claude does it: tap the button, then paste the message to Claude.</div>
   <button class="btn p" style="width:100%;margin-top:10px" onclick="backupGH()">Back up to GitHub</button>
   <div class="row wrap" style="gap:8px;margin-top:10px"><button class="btn" onclick="setExamDates()">Exam dates</button><button class="btn" onclick="setGoal()">Body targets</button><button class="btn" onclick="exportJSON()">Export data</button><button class="btn" onclick="$('#impF').click()">Import data</button></div>
   <input type="file" id="impF" accept="application/json,.json" style="display:none" onchange="importJSON(this.files[0])">`);
}
async function backupGH(){
  put('meta','backupAsk',{at:now()});
  const msg='Back up Preem OS to GitHub';
  try{await navigator.clipboard.writeText(msg);toast('Copied: paste it to Claude')}catch(e){toast('Tell Claude: '+msg)}
  openSettings();
}
// Merges an export (or a GitHub backup) back in: per record, the newer "u" wins.
async function importJSON(f){
  if(!f)return;
  try{
    const j=JSON.parse(await f.text());let n=0;
    if(!j||typeof j!=='object'||!COLS.some(c=>j[c]&&typeof j[c]==='object'))throw new Error('not an export');
    COLS.forEach(c=>{const src=j[c];if(!src||typeof src!=='object')return;
      Object.entries(src).forEach(([id,v])=>{const cur=S.data[c][id];if(v&&typeof v==='object'&&(!cur||(v.u||0)>(cur.u||0))){S.data[c][id]=v;saveLocal(c);if(S.db){try{S.db.doc(c+'/'+id).set(v)}catch(e){}}n++}})});
    closeSheet();render();toast(n?'Imported '+n+' records':'Nothing newer to import');
  }catch(e){toast('That file is not a Preem OS export')}
}
async function exportJSON(){
  const json=JSON.stringify(S.data,null,2), name='preemos-'+today()+'.json';
  try{const dl=await claude.use('downloads');if(dl&&dl.save){await dl.save({filename:name,data:new Blob([json],{type:'application/json'})});toast('Exported');return}}catch(e){}
  // in a normal browser, save a file (it used to only copy to the clipboard outside Claude)
  if(typeof claude==='undefined'){try{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([json],{type:'application/json'}));a.download=name;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1500);toast('Saved '+name);return}catch(e){}}
  try{await navigator.clipboard.writeText(json);toast('Copied to clipboard')}catch(e){toast('Export unavailable here')}
}

/* ===================== render ===================== */
function render(){
  const v={home:vHome,calendar:vCalendar,gym:vGym,exams:vExams,build:vBuild,music:vMusic}[TAB]||vHome;
  try{$('#app').innerHTML=v()}catch(e){$('#app').innerHTML='<div class="card"><div class="sub">Something broke drawing this tab: '+esc(e.message)+'</div></div>';console.error(e)}
  drawNav();
  placeToggle();
}
// the light / dark button (shared/theme.js) sits next to the settings gear on Home; other tabs keep it parked out of the way
let TT=null;
function placeToggle(){
  TT=TT||document.getElementById('theme-toggle');if(!TT)return;
  TT.classList.remove('float');
  const slot=document.querySelector('#app [data-theme-toggle]')||document.getElementById('tt-park');
  if(slot&&TT.parentNode!==slot)slot.appendChild(TT);
}
document.addEventListener('DOMContentLoaded',placeToggle);
loadLocal(); render(); connectDB();
// left open past midnight (a phone tab), the page kept showing yesterday as "today": redraw when the date changes,
// checked every minute and when the tab comes back, unless a form is open
let drawnDay=today();
function dayCheck(){if(today()!==drawnDay&&!$('#sheet').classList.contains('on')){drawnDay=today();render()}}
setInterval(dayCheck,60000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)dayCheck()});
