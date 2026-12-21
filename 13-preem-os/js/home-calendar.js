/* ===================== HOME ===================== */
function nowPlaylist(){
  // first playlist with the tag; the day of year rotates through ties so it is not always the same one
  const h=new Date().getHours(), t=today(), doy=+t.slice(5,7)*31+ +t.slice(8);
  const pick=f=>{const l=PLAYLISTS.filter(f);return l.length?l[doy%l.length][0]:null};
  const tag=g=>pick(p=>p[2]===g);
  if(!day(t).gym&&h>=17&&h<22&&tag('Gym'))return [tag('Gym'),'Gym time'];
  if((h>=23||h<4)&&tag('Late night'))return [tag('Late night'),'Late night'];
  if(h<11&&pick(p=>p[1]==='Artists'))return [pick(p=>p[1]==='Artists'),'Morning'];
  if(h>=18&&tag('Ride'))return [tag('Ride'),'Evening ride'];
  return [(PLAYLISTS[doy%Math.max(1,PLAYLISTS.length)]||['Apple Music'])[0],'Afternoon'];
}
function vHome(){
  const t=today(), d=day(t), h=new Date().getHours();
  const greet=h<5?'Still up':h<12?'Good morning':h<17?'Good afternoon':h<22?'Good evening':'Late one';
  const ws=weekStart(t), gap=MUSCLES.map(([k])=>[k,lastHit(k)]).sort((a,b)=>(b[1]==null?999:b[1])-(a[1]==null?999:a[1]))[0];
  const thisWk=[];for(let i=0;i<7;i++)thisWk.push(addDays(ws,i));
  const gymWk=thisWk.filter(x=>day(x).gym).length;
  const kmWk=sum(all('runs').filter(r=>r.date>=ws&&r.date<=t).map(r=>r.km));
  const studyWk=sum(all('study').filter(r=>r.date>=ws&&r.date<=t).map(r=>r.mins));
  const absWk=thisWk.filter(x=>day(x).gym&&musclesOf(day(x)).includes('abs')).length;
  const tasks=all('tasks').filter(x=>!x.done).sort((a,b)=>(a.c||0)-(b.c||0));
  const closedWk=all('tasks').filter(x=>x.done&&x.dAt&&iso(new Date(x.dAt))>=ws).length;
  const goalLeft=daysBetween(t,ME.goalDate), bl=bodyLog(), last=bl[bl.length-1], first=bl[0];
  const agendaDays=[];for(let i=0;i<10;i++){const ds=addDays(t,i);const ev=eventsOn(ds);if(ev.length)agendaDays.push([ds,ev])}
  const ed=examDates(), nextExam=Object.entries(EXAMS).map(([k,x])=>[x.name,ed[k]]).filter(x=>x[1]&&x[1]>=t).sort((a,b)=>a[1].localeCompare(b[1]))[0];
  const [pl,why]=nowPlaylist(), P=PLAYLISTS.find(p=>p[0]===pl)||[pl,'','','#333,#555'];
  const habits=[['gym','Gym',!!d.gym],['run','Run',didRun(t)],['study','Study',didStudy(t)],['read','Read',!!d.read],['noscroll','No doom-scroll',!!d.noscroll]];
  const doneN=habits.filter(x=>x[2]).length;
  const activeProj=all('projects').filter(p=>p.status==='Active');
  const tg=d.gym?`<b>${esc(musclesOf(d).map(m=>MN[m]).join(' + ')||d.split||'Session')}</b> done${d.mins?' · '+d.mins+' min':''}. Nice.`
    :gymClosed(t)?`<b>Gym closed today</b> (${gymClosed(t).toLowerCase()} Monday). A run or a home abs circuit still counts.`
    :`Not logged yet.${gap?` Longest gap: <b>${MN[gap[0]]}</b> (${gap[1]==null?'never trained':gap[1]+' days'}).`:''}`;

  return `
  <div class="between" style="margin:6px 2px 14px">
    <div><div class="hint">${esc(nice(t))}</div><h1 style="margin-top:4px">${greet}, ${ME.name}.</h1>
      <div class="sub" style="margin-top:4px">${esc(ME.role)} · ${esc(workDay(t).l)} · ${goalLeft>0?goalLeft+' days to the May goal':'goal date reached'}</div></div>
    <button class="btn sm gh" onclick="openSettings()" aria-label="Settings">⚙︎</button>
  </div>

  <div class="grid">
    <div class="card hot full">
      <div class="chead"><div class="lbl o">Today's training</div><div class="pill o">${dayName(t)}</div></div>
      <div class="sub" style="font-size:15px">${tg}</div>
      <div class="f3" style="margin-top:12px">
        <button class="btn o" onclick="logGym('${t}')">${d.gym?'Edit gym':'Log gym'}</button>
        <button class="btn" onclick="logRun('${t}')">+ Run</button>
        <button class="btn" onclick="logStudy('${t}')">+ Study</button></div>
    </div>

    <div class="card full">
      <div class="chead"><div class="lbl">Lean by end of May</div><div class="pill">${short(ME.goalDate)} 2027</div></div>
      <div class="row" style="align-items:baseline;gap:14px;flex-wrap:wrap">
        <div><div class="big">${Math.max(0,Math.ceil(goalLeft/7))}</div><div class="hint">weeks left</div></div>
        <div><div class="big sm">${last&&last.kg?last.kg:'–'}<span class="unit">kg</span></div><div class="hint">${first&&last&&first!==last&&first.kg&&last.kg?((last.kg-first.kg>0?'+':'')+(last.kg-first.kg).toFixed(1)+' since '+short(first.date)):'weight'}</div></div>
        <div><div class="big sm">${last&&last.waist?last.waist:'–'}<span class="unit">cm</span></div><div class="hint">waist</div></div>
        <div><div class="big sm" style="color:${absWk>=3?'var(--green)':'var(--ink)'}">${absWk}<span class="unit">/3</span></div><div class="hint">abs this week</div></div>
      </div>
      <div class="bar o" style="margin-top:12px"><i style="width:${Math.max(2,Math.min(100,Math.round((1-goalLeft/daysBetween('2026-12-01',ME.goalDate))*100)))}%"></i></div>
      <div class="row" style="margin-top:10px;gap:7px"><button class="btn sm" onclick="logBody()">Log weight / waist</button><button class="btn sm gh" onclick="go('gym')">Gym →</button></div>
    </div>

    <div class="card full">
      <div class="chead"><div class="lbl v">Agenda</div><div class="row" style="gap:6px"><button class="btn sm" onclick="addEvent('${t}')">+ Event</button><button class="btn sm gh" onclick="go('calendar')">Calendar →</button></div></div>
      ${agendaDays.length?agendaDays.slice(0,4).map(([ds,ev])=>`<div class="hint" style="margin:6px 0 2px">${ds===t?'Today':ds===addDays(t,1)?'Tomorrow':esc(nice(ds))}</div>`+ev.map(agRow).join('')).join('')
       :`<div class="sub">Nothing in the next 10 days. Add standups, gym slots, study blocks or gigs.</div>`}
    </div>

    <div class="card full">
      <div class="chead"><div class="lbl">Today's loop</div><div class="pill">${doneN}/${habits.length}</div></div>
      <div class="chips">${habits.map(([k,l,on])=>`<button class="pill ${on?'v':''}" onclick="habitTap('${k}')" style="min-height:38px;padding:7px 12px">${on?'✓ ':''}${l}</button>`).join('')}</div>
    </div>

    <div class="card full">
      <div class="chead"><div class="lbl">This week</div><div class="hint">tap a day</div></div>
      <div class="row" style="gap:5px">
        ${thisWk.map(ds=>{const dd=day(ds),isT=ds===t,fut=ds>t;
          return `<button class="btn" onclick="openDay('${ds}')" style="flex:1;padding:8px 2px;display:grid;gap:5px;justify-items:center;${isT?'border-color:rgba(124,124,245,.6);background:rgba(124,124,245,.1)':''}${fut?'opacity:.5':''}">
            <span class="hint">${dayName(ds)}</span><span style="font-family:var(--mono);font-size:14px">${ds.slice(8)}</span>
            <span class="row" style="gap:3px"><i class="dot" style="background:${dd.gym?'var(--orange)':'rgba(255,255,255,.12)'}"></i><i class="dot" style="background:${didRun(ds)?'var(--green)':'rgba(255,255,255,.12)'}"></i><i class="dot" style="background:${didStudy(ds)?'var(--gold)':'rgba(255,255,255,.12)'}"></i></span></button>`}).join('')}
      </div>
      <div class="row" style="gap:12px;margin-top:9px"><span class="hint" style="color:var(--orange)">● gym</span><span class="hint" style="color:var(--green)">● run</span><span class="hint" style="color:var(--gold)">● study</span></div>
      <div class="f4" style="margin-top:12px">
        ${[['Gym',gymWk,'sessions'],['Run',kmWk.toFixed(1),'km'],['Study',fmtMin(studyWk),'logged'],['Closed',closedWk,'tasks']].map(([l,v,u])=>`<div><div class="lbl m">${l}</div><div class="big sm" style="margin-top:4px">${v}</div><div class="hint">${u}</div></div>`).join('')}
      </div>
    </div>

    <a class="card full" href="${esc(amSearch(P[0]))}" target="_blank" rel="noopener" style="text-decoration:none;color:var(--ink);display:flex;gap:12px;align-items:center">
      <div style="width:58px;height:58px;border-radius:12px;flex:none;background:linear-gradient(135deg,${P[3]})"></div>
      <div style="flex:1"><div class="lbl m">${esc(why)}</div><div style="font-size:17px;font-weight:650;margin-top:3px">${esc(P[0])}</div><div class="hint">Open in Apple Music</div></div>
      <div class="lbl v" style="font-size:20px">▶</div></a>

    <div class="card ${nextExam?'glow':''}">
      <div class="lbl v">Exams 2027</div>
      ${nextExam?`<div class="row" style="align-items:baseline;margin-top:7px"><div class="big" style="color:var(--violet2)">${daysBetween(t,nextExam[1])}</div><div class="unit">days</div></div><div class="sub" style="margin-top:4px">to ${esc(nextExam[0])}</div>`
        :`<div class="big sm" style="margin-top:7px">${fmtMin(studyWk)}</div><div class="sub" style="margin-top:4px">studied this week for CAT, CET and GMAT. Set dates once announced.</div>`}
      <button class="btn sm" style="margin-top:9px;width:100%" onclick="go('exams')">Study log</button></div>

    <div class="card"><div class="lbl">Building</div>
      <div class="big" style="margin-top:7px">${activeProj.length}</div><div class="sub" style="margin-top:4px">active · ${tasks.length} open tasks</div>
      <button class="btn sm" style="margin-top:9px;width:100%" onclick="go('build')">Projects</button></div>

    <div class="card full">
      <div class="chead"><div class="lbl">Open loops</div><div class="pill ${tasks.filter(x=>daysBetween(iso(new Date(x.c||now())),t)>=3).length?'r':''}">${tasks.length} open</div></div>
      ${tasks.length?tasks.slice(0,5).map(x=>{const age=daysBetween(iso(new Date(x.c||now())),t);
        return `<div class="item"><button class="tick" onclick="togTask('${x.id}')" aria-label="Done"></button>
          <div class="t">${esc(x.title)}${x.proj?` <span class="hint">· ${esc((one('projects',x.proj)||{}).name||'')}</span>`:''}</div>
          <div class="pill ${age>=3?'r':''}">${age}d</div></div>`}).join(''):`<div class="sub">Nothing open.</div>`}
      <div class="row" style="margin-top:10px;gap:7px"><input id="qadd" placeholder="Capture a task…" onkeydown="if(event.key==='Enter')quickAdd()"><button class="btn p" onclick="quickAdd()">Add</button></div>
    </div>
  </div>`;
}
function agRow(e){
  const col=CATS[e.cat]||'#7C7CF5';
  return `<div class="ag"><div class="tm">${esc(e.time||'all day')}${e.end?'<br>'+esc(e.end):''}</div>
    <div class="sw" style="border-color:${col}"><div style="font-size:14px">${esc(e.title)}</div><div class="hint">${esc(e.cat||'')}${e.rec?' · repeats '+esc(e.repeat):''}${e.note?' · '+esc(e.note):''}</div></div>
    ${e.auto?'<span></span>':`<button class="x" onclick="editEvent('${e.id}')" aria-label="Edit">✎</button>`}</div>`;
}
function habitTap(k){
  const t=today();
  if(k==='gym'){logGym(t);return} if(k==='run'){logRun(t);return} if(k==='study'){logStudy(t);return}
  const d=day(t);put('days',t,{[k]:!d[k]});render();
}

/* ===================== CALENDAR ===================== */
let CALM=null, CALSEL=null;
function vCalendar(){
  const t=today(); if(!CALM)CALM=t.slice(0,7); if(!CALSEL)CALSEL=t;
  const [y,m]=CALM.split('-').map(Number), first=new Date(y,m-1,1), start=addDays(iso(first),-first.getDay());
  const cells=[];for(let i=0;i<42;i++)cells.push(addDays(start,i));
  const rows=cells[35].slice(0,7)===CALM?6:5;
  const title=first.toLocaleDateString('en-US',{month:'long',year:'numeric'});
  const selEv=eventsOn(CALSEL), sd=day(CALSEL), sr=runsOn(CALSEL), ss=studyOn(CALSEL);
  const upcoming=[];for(let i=0;i<14;i++){const ds=addDays(t,i);eventsOn(ds).forEach(e=>upcoming.push([ds,e]))}
  return `
  <div class="between" style="margin:6px 2px 14px"><h1>${esc(title)}</h1>
    <div class="row" style="gap:6px"><button class="btn sm" onclick="calMove(-1)" aria-label="Previous month">‹</button><button class="btn sm" onclick="CALM=null;CALSEL=null;render()">Today</button><button class="btn sm" onclick="calMove(1)" aria-label="Next month">›</button></div></div>
  <div class="grid">
    <div class="card full">
      <div class="cal">${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(x=>`<div class="dh">${x}</div>`).join('')}
      ${cells.slice(0,rows*7).map(ds=>{const ev=eventsOn(ds),d=day(ds);
        const wk=workDay(ds);
        return `<button class="${ds.slice(0,7)!==CALM?'out':''} ${ds===t?'today':''} ${ds===CALSEL?'sel':''} wd-${wk.k}" style="box-shadow:inset 0 3px 0 ${WDC[wk.k]}" title="${esc(wk.l)}" onclick="CALSEL='${ds}';render()">
          <span class="n">${+ds.slice(8)}</span>
          ${ev.slice(0,2).map(e=>`<span class="ev" style="background:${CATS[e.cat]||'#7C7CF5'}33;color:var(--ink)">${esc(e.title)}</span>`).join('')}
          ${ev.length>2?`<span class="ev hint">+${ev.length-2}</span>`:''}${ev.length?`<span class="more">${ev.length} ev</span>`:''}
          <span class="dots">${d.gym?'<i class="dot" style="background:var(--orange)"></i>':''}${didRun(ds)?'<i class="dot" style="background:var(--green)"></i>':''}${didStudy(ds)?'<i class="dot" style="background:var(--gold)"></i>':''}</span></button>`}).join('')}
      </div>
      <div class="row wrap" style="gap:10px;margin-top:10px">${Object.entries(CATS).map(([k,c])=>`<span class="hint"><i class="dot" style="background:${c}"></i> ${k}</span>`).join('')}<span class="hint">· dots: gym, run, study</span></div>
      <div class="row wrap" style="gap:10px;margin-top:6px"><span class="hint"><i class="dot" style="background:#7C7CF5"></i> top line: office</span><span class="hint"><i class="dot" style="background:#A3E635"></i> holiday</span><span class="hint"><i class="dot" style="background:#F472B6"></i> leave</span><span class="pill">${leavesIn(+CALM.slice(0,4))} leave days in ${CALM.slice(0,4)}</span></div>
    </div>

    <div class="card full glow">
      <div class="chead"><div class="lbl v">${esc(nice(CALSEL))}</div><div class="row" style="gap:6px"><button class="btn sm" onclick="addLeave('${CALSEL}')">+ Leave</button><button class="btn sm p" onclick="addEvent('${CALSEL}')">+ Event</button></div></div>
      <div class="pill" style="margin-bottom:8px;border-color:${WDC[workDay(CALSEL).k]==='transparent'?'var(--line)':WDC[workDay(CALSEL).k]}">${esc(workDay(CALSEL).l)}</div>
      ${selEv.length?selEv.map(agRow).join(''):'<div class="sub">No events.</div>'}
      <div style="margin-top:10px;border-top:1px solid var(--line);padding-top:10px">
        <div class="lbl m" style="margin-bottom:6px">Logged</div>
        ${sd.gym?`<div class="item"><span class="pill o">Gym</span><div class="t">${esc(musclesOf(sd).map(m=>MN[m]).join(' + ')||sd.split||'Session')}${sd.mins?' · '+sd.mins+' min':''}</div><button class="x" onclick="logGym('${CALSEL}')">✎</button></div>`:''}
        ${sr.map(r=>`<div class="item"><span class="pill g">Run</span><div class="t">${r.km} km · ${r.mins} min · ${esc(r.place||'')} <span class="hint">${fmtPace(runPace(r))}</span></div><button class="x" onclick="logRun('${CALSEL}','${r.id}')">✎</button></div>`).join('')}
        ${ss.map(s=>`<div class="item"><span class="pill on">${esc((EXAMS[s.exam]||{}).name||'Study')}</span><div class="t">${esc(s.section||'')}${s.topic?' · '+esc(s.topic):''} · ${fmtMin(s.mins||0)}${s.q?' · '+s.q+' q':''}</div><button class="x" onclick="logStudy('${CALSEL}','${s.id}')">✎</button></div>`).join('')}
        ${!sd.gym&&!sr.length&&!ss.length?'<div class="sub">Nothing logged for this day.</div>':''}
        <div class="f3" style="margin-top:10px"><button class="btn sm" onclick="logGym('${CALSEL}')">Gym</button><button class="btn sm" onclick="logRun('${CALSEL}')">Run</button><button class="btn sm" onclick="logStudy('${CALSEL}')">Study</button></div>
      </div>
    </div>

    <div class="card full"><div class="chead"><div class="lbl">Next 14 days</div><div class="pill">${upcoming.length}</div></div>
      ${upcoming.length?upcoming.map(([ds,e])=>`<div class="item"><div class="pill ${ds===t?'g':''}" style="min-width:64px;text-align:center">${ds===t?'Today':short(ds)}</div><div class="t">${esc(e.title)} <span class="hint">${esc(e.time||'')}</span></div><i class="dot" style="background:${CATS[e.cat]||'#7C7CF5'}"></i></div>`).join(''):'<div class="sub">Nothing scheduled.</div>'}
    </div>
  </div>`;
}
function calMove(n){const [y,m]=(CALM||today().slice(0,7)).split('-').map(Number);const d=new Date(y,m-1+n,1);CALM=iso(d).slice(0,7);render()}
function eventForm(e,ds){
  return `<div class="fl">What</div><input id="eT" value="${esc(e.title||'')}" placeholder="Standup, leg day, GMAT quant block…">
   <div class="f2"><div><div class="fl">Date</div><input id="eD" type="date" value="${esc(e.date||ds||today())}"></div>
     <div><div class="fl">Category</div><select id="eC">${Object.keys(CATS).filter(k=>k!=='Exam').map(k=>`<option ${e.cat===k?'selected':''}>${k}</option>`).join('')}</select></div></div>
   <div class="f2"><div><div class="fl">Start</div><input id="eM" type="time" value="${esc(e.time||'')}"></div><div><div class="fl">End</div><input id="eE" type="time" value="${esc(e.end||'')}"></div></div>
   <div class="f2"><div><div class="fl">Repeats</div><select id="eR">${[['none','Never'],['weekly','Every week'],['daily','Every day']].map(([v,l])=>`<option value="${v}" ${(e.repeat||'none')===v?'selected':''}>${l}</option>`).join('')}</select></div>
     <div><div class="fl">Until (optional)</div><input id="eU" type="date" value="${esc(e.until||'')}"></div></div>
   <div class="fl">Note</div><input id="eN" value="${esc(e.note||'')}" placeholder="Where, who, link">`;
}
const readEvent=()=>({title:$('#eT').value.trim()||'Event',date:$('#eD').value||today(),cat:$('#eC').value,time:$('#eM').value,end:$('#eE').value,repeat:$('#eR').value,until:$('#eU').value,note:$('#eN').value.trim()});
function addEvent(ds){
  sheet(sheetHead('New event')+eventForm({},ds)+`<button class="btn p" style="width:100%;margin-top:14px" onclick="put('events',uid(),readEvent());closeSheet();render();toast('Added')">Save</button>`);
}
function editEvent(id){
  const e=one('events',id);if(!e)return;
  sheet(sheetHead('Edit event')+eventForm(e)+`<div class="row" style="gap:8px;margin-top:14px">
     <button class="btn p" style="flex:1" onclick="put('events','${id}',readEvent());closeSheet();render();toast('Saved')">Save</button>
     ${e.repeat&&e.repeat!=='none'?`<button class="btn" onclick="skipOcc('${id}')">Skip ${short(CALSEL||today())}</button>`:''}
     <button class="btn" onclick="confirmDel('events','${id}','Delete this event${e.repeat&&e.repeat!=='none'?' and all its repeats':''}?')">Delete</button></div>`);
}
function addLeave(ds){
  sheet(sheetHead('Take leave','')+`<div class="f2"><div><div class="fl">From</div><input id="lF" type="date" value="${esc(ds)}"></div><div><div class="fl">To</div><input id="lT" type="date" value="${esc(ds)}"></div></div>
   <div class="fl">Note</div><input id="lN" placeholder="Trip, sick day, personal">
   <div class="hint" style="margin-top:8px">Weekends inside the range are skipped. Holidays stay holidays.</div>
   <button class="btn p" style="width:100%;margin-top:14px" onclick="saveLeave()">Save leave</button>`);
}
function saveLeave(){
  const f=$('#lF').value||today(), t=$('#lT').value||f, to=t<f?f:t;
  put('events',uid(),{title:'Leave',cat:'Leave',date:f,repeat:to>f?'daily':'none',until:to>f?to:'',note:$('#lN').value.trim()});
  closeSheet();render();toast('Leave added');
}
function skipOcc(id){const e=one('events',id);const ds=CALSEL||today();put('events',id,{skip:[...(e.skip||[]),ds]});closeSheet();render();toast('Skipped '+short(ds))}
function confirmDel(col,id,msg){
  sheet(sheetHead('Are you sure?','m')+`<div class="sub">${esc(msg)}</div><div class="row" style="gap:8px;margin-top:14px">
    <button class="btn" style="flex:1;background:var(--red);color:#1a0606;border:0;font-weight:700" onclick="drop('${col}','${id}');closeSheet();render();toast('Deleted')">Delete</button>
    <button class="btn" style="flex:1" onclick="closeSheet()">Cancel</button></div>`);
}
