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
  const t=today(), d=day(t), h=new Date().getHours(), mins=new Date().getHours()*60+new Date().getMinutes();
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
  const tm=e=>e.time?(+e.time.slice(0,2))*60+ +e.time.slice(3,5):null;
  const nextUp=(eventsOn(t).filter(e=>e.time&&tm(e)>=mins)[0])||null;
  const ed=examDates(), nextExam=Object.entries(EXAMS).map(([k,x])=>[x.name,ed[k]]).filter(x=>x[1]&&x[1]>=t).sort((a,b)=>a[1].localeCompare(b[1]))[0];
  const [pl,why]=nowPlaylist(), P=PLAYLISTS.find(p=>p[0]===pl)||[pl,'','','#123,#456'];
  const habits=[['gym','Gym',!!d.gym,'var(--orange)'],['run','Run',didRun(t),'var(--green)'],['study','Study',didStudy(t),'var(--gold)']];
  const doneN=habits.filter(x=>x[2]).length;
  // month and year rings: share of habit checks done (gym, run, study) over the days so far
  const runD=new Set(all('runs').map(r=>r.date)), stD=new Set(all('study').map(r=>r.date));
  // counting starts at the first day anything was logged, so days before tracking are not misses
  const firstLog=[...runD,...stD,...all('days').filter(x=>x.gym).map(x=>x.id)].filter(x=>/^\d{4}-\d\d-\d\d$/.test(x||'')).sort()[0]||t;
  const loopPct=from=>{let n=0,k=0;if(from<firstLog)from=firstLog;for(let x=from;x<=t;x=addDays(x,1)){const dd=day(x);k+=3;n+=(dd.gym?1:0)+(runD.has(x)||dd.run?1:0)+(stD.has(x)||dd.study?1:0)}return k?n/k:0};
  const loops=[[loopPct(t.slice(0,8)+'01'),dObj(t).toLocaleDateString('en-US',{month:'long'}),'var(--green)'],[loopPct(t.slice(0,5)+'01-01'),t.slice(0,4),'var(--violet)']];
  const activeProj=all('projects').filter(p=>p.status==='Active');
  const wd=workDay(t), shut=gymClosed(t);
  const tg=d.gym?`<b>${esc(musclesOf(d).map(m=>MN[m]).join(' + ')||d.split||'Session')}</b> done today.`
    :shut?`<b>Gym closed</b> · ${shut.toLowerCase()} Monday. A run or home abs still counts.`
    :gap&&gap[1]==null&&MUSCLES.every(([m])=>lastHit(m)==null)?'No gym sessions logged yet. Tap <b>Log gym</b> and pick the muscles you trained.'
    :`Not trained yet.${gap?` Longest gap: <b>${MN[gap[0]]}</b>, ${gap[1]==null?'not trained in 4 months':gap[1]+' days'}.`:''}`;
  // the day ring: one arc per habit, each one a button
  const C=100,R=80,pt=a=>[C+R*Math.cos(a*Math.PI/180),C+R*Math.sin(a*Math.PI/180)].map(v=>v.toFixed(1)).join(' ');
  const arcs=habits.map(([k,l,on,col],i)=>{const st=360/habits.length,a0=-90+i*st+5,a1=a0+st-10;
    return `<path d="M ${pt(a0)} A ${R} ${R} 0 0 1 ${pt(a1)}" class="arc ${on?'on':''}" style="--c:${col}" onclick="habitTap('${k}')"><title>${l}</title></path>`}).join('');
  const goalPct=Math.max(2,Math.min(100,Math.round((1-goalLeft/Math.max(1,daysBetween(ME.goalStart||'2026-12-01',ME.goalDate)))*100)));
  // a missing measurement shows a dash and the cell opens the measurement form (it used to read "Log" as if it were a value)
  const stats=[[Math.max(0,Math.ceil(goalLeft/7)),'weeks to goal',''],[last&&last.kg?last.kg:'–','kg',first&&last&&first!==last&&first.kg&&last.kg?((last.kg-first.kg>0?'+':'')+(last.kg-first.kg).toFixed(1)+' since '+short(first.date)):(last&&last.kg?'weight':'tap to log'),last&&last.kg?'':'logBody()'],
    [last&&last.waist?last.waist:'–','cm waist',last&&last.waist?'':'tap to log',last&&last.waist?'':'logBody()'],[absWk+'/3','abs this week',absWk>=3?'on track':''],[kmWk.toFixed(1),'km run',''],[fmtMin(studyWk),'studied','']];

  return `
  <section class="hero">
    <div class="hero-top">
      <div><div class="hint">${esc(nice(t))}</div><h1 class="hi">${greet}, ${esc(ME.name)}.</h1>
        <div class="chips" style="margin-top:10px"><span class="pill st st-${wd.k}">${esc(wd.l)}</span>${shut?'<span class="pill st st-shut">Gym closed</span>':''}${nextExam?`<span class="pill">${daysBetween(t,nextExam[1])} days to ${esc(nextExam[0])}</span>`:''}</div></div>
      <div class="hero-btns"><span class="tt-slot" data-theme-toggle></span><button class="btn sm gh" onclick="openSettings()" aria-label="Settings"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg></button></div>
    </div>
    <div class="hero-main">
      <div class="ringcol"><div class="dayring">
        <svg viewBox="0 0 200 200" role="img" aria-label="${doneN} of ${habits.length} done today">
          <circle cx="100" cy="100" r="96" class="halo"/>${arcs}
          <circle cx="100" cy="100" r="58" class="core"/>
        </svg>
        <div class="ring-mid"><div class="ring-n">${doneN}<span>/${habits.length}</span></div><div class="hint">${doneN===habits.length?'Full loop':'today'}</div></div>
      </div>
      <div class="loops">${loops.map(([p,l,c])=>`<div class="loop" title="${esc(l)}: ${Math.round(p*100)}% of gym, run and study checks done"><div class="loop-r">${ring(p,60,c)}<b>${Math.round(p*100)}%</b></div><div class="hint">${esc(l)}</div></div>`).join('')}</div></div>
      <div class="hero-side">
        <div class="chips">${habits.map(([k,l,on,col])=>`<button class="hb ${on?'on':''}" style="--c:${col}" onclick="habitTap('${k}')" aria-pressed="${on}"><i></i>${l}</button>`).join('')}</div>
        <div class="train"><div class="lbl m">Training</div><div class="sub" style="font-size:15px;margin-top:4px">${tg}</div></div>
        <div class="acts">
          <button class="act a-gym" onclick="logGym('${t}')"><svg viewBox="0 0 24 24"><path d="M4 9v6M20 9v6M7 6v12M17 6v12M7 12h10"/></svg><span>${d.gym?'Edit gym':'Log gym'}</span></button>
          <button class="act a-run" onclick="logRun('${t}')"><svg viewBox="0 0 24 24"><circle cx="15" cy="4.5" r="1.8"/><path d="M9 20l3-6 3 3v4M7 11l3-3 4 1 2 3 3 1"/></svg><span>Run</span></button>
          <button class="act a-study" onclick="logStudy('${t}')"><svg viewBox="0 0 24 24"><path d="M3 7l9-4 9 4-9 4-9-4z"/><path d="M7 10v5c0 1.5 2.5 3 5 3s5-1.5 5-3v-5"/></svg><span>Study</span></button>
        </div>
        ${nextUp?`<button class="nextup" onclick="go('calendar')"><span class="hint">Next up · ${esc(nextUp.time)}</span><b>${esc(nextUp.title)}</b><span class="hint">in ${fmtMin(tm(nextUp)-mins)}</span></button>`:''}
      </div>
    </div>
  </section>

  <div class="stats">${stats.map(([v,l,s,a])=>`<div${a?` role="button" tabindex="0" style="cursor:pointer" onclick="${a}" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();${a}}" aria-label="${esc(l)}: not logged yet, open the measurement form"`:''}><div class="sv">${esc(v)}</div><div class="hint">${esc(l)}</div>${s?`<div class="hint" style="color:var(--violet2)">${esc(s)}</div>`:''}</div>`).join('')}</div>

  <div class="grid">
    <div class="card full">
      <div class="chead"><div class="lbl v">${esc(ME.goalText||'Goal')} · ${short(ME.goalDate)} ${ME.goalDate.slice(0,4)}</div><div class="pill">${goalPct}% of the way</div></div>
      <div class="bar o" style="height:10px"><i style="width:${goalPct}%"></i></div>
      <div class="row" style="margin-top:12px;gap:7px"><button class="btn sm" onclick="logBody()">Log weight / waist</button><button class="btn sm gh" onclick="go('gym')">Gym →</button></div>
    </div>

    <div class="card full">
      <div class="chead"><div class="lbl">This week</div><div class="hint">tap a day</div></div>
      <div class="wk">
        ${thisWk.map(ds=>{const dd=day(ds),isT=ds===t,fut=ds>t,w=workDay(ds);
          return `<button class="wkd ${isT?'is-t':''} ${fut?'fut':''}" onclick="openDay('${ds}')">
            <span class="hint">${dayName(ds)}</span><span class="wn">${+ds.slice(8)}</span>
            <span class="row" style="gap:3px"><i class="dot" style="background:${dd.gym?'var(--orange)':'var(--line2)'}"></i><i class="dot" style="background:${didRun(ds)?'var(--green)':'var(--line2)'}"></i><i class="dot" style="background:${didStudy(ds)?'var(--gold)':'var(--line2)'}"></i></span>
            <span class="wtag">${w.k==='office'?'Office':w.k==='weekend'?'Off':w.k==='leave'?'Leave':'Holiday'}${gymClosed(ds)?' · shut':''}</span></button>`}).join('')}
      </div>
      <div class="f4" style="margin-top:14px">
        ${[['Gym',gymWk,'sessions'],['Run',kmWk.toFixed(1),'km'],['Study',fmtMin(studyWk),'logged'],['Closed',closedWk,'tasks']].map(([l,v,u])=>`<div><div class="lbl m">${l}</div><div class="big sm" style="margin-top:4px">${v}</div><div class="hint">${u}</div></div>`).join('')}
      </div>
    </div>

    <div class="card half">
      <div class="chead"><div class="lbl v">Agenda</div><div class="row" style="gap:6px"><button class="btn sm" onclick="addEvent('${t}')">+ Event</button><button class="btn sm gh" onclick="go('calendar')">Calendar →</button></div></div>
      ${agendaDays.length?agendaDays.slice(0,4).map(([ds,ev])=>`<div class="hint" style="margin:6px 0 2px">${ds===t?'Today':ds===addDays(t,1)?'Tomorrow':esc(nice(ds))}</div>`+ev.map(e=>agRow(e,ds)).join('')).join('')
       :`<div class="sub">Nothing in the next 10 days. Add standups, gym slots, study blocks or gigs.</div>`}
    </div>

    <a class="card half np" href="${esc(amSearch(P[0]))}" target="_blank" rel="noopener" style="--g:${esc(P[3])}">
      <div class="np-art"></div>
      <div style="position:relative"><div class="lbl m">${esc(why)} · Apple Music</div><div class="np-t">${esc(P[0])}</div><div class="hint">${esc(P[2]||'')}</div>
      <div class="np-play"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg> Play</div></div></a>

    <div class="card">
      <div class="lbl v">Exams 2027</div>
      ${nextExam?`<div class="row" style="align-items:baseline;margin-top:7px"><div class="big">${daysBetween(t,nextExam[1])}</div><div class="unit">days</div></div><div class="sub" style="margin-top:4px">to ${esc(nextExam[0])}</div>`
        :`<div class="big sm" style="margin-top:7px">${fmtMin(studyWk)}</div><div class="sub" style="margin-top:4px">this week for CAT, CET and GMAT.</div>`}
      <button class="btn sm" style="margin-top:10px;width:100%" onclick="go('exams')">Syllabus</button></div>

    <div class="card"><div class="lbl">Building</div>
      <div class="big" style="margin-top:7px">${activeProj.length}</div><div class="sub" style="margin-top:4px">active · ${tasks.length} open tasks</div>
      <button class="btn sm" style="margin-top:10px;width:100%" onclick="go('build')">Projects</button></div>

    <div class="card half">
      <div class="chead"><div class="lbl">Open loops</div><div class="pill ${tasks.filter(x=>daysBetween(iso(new Date(x.c||now())),t)>=3).length?'r':''}">${tasks.length} open</div></div>
      ${tasks.length?tasks.slice(0,4).map(x=>{const age=daysBetween(iso(new Date(x.c||now())),t);
        return `<div class="item"><button class="tick" onclick="togTask('${x.id}')" aria-label="Mark done: ${esc(x.title)}"></button>
          <div class="t">${esc(x.title)}${x.proj?` <span class="hint">· ${esc((one('projects',x.proj)||{}).name||'')}</span>`:''}</div>
          <div class="pill ${age>=3?'r':''}">${age}d</div></div>`}).join(''):`<div class="sub">Nothing open.</div>`}
      <div class="row" style="margin-top:10px;gap:7px"><input id="qadd" placeholder="Capture a task…" onkeydown="if(event.key==='Enter')quickAdd()"><button class="btn p" onclick="quickAdd()">Add</button></div>
    </div>
  </div>`;
}
// ds: the day this row is shown on, so "Skip" in the edit form skips that occurrence (it used the calendar's selected day)
function agRow(e,ds){
  const col=CATS[e.cat]||'#8FD3FF';
  return `<div class="ag"><div class="tm">${esc(e.time||'all day')}${e.end?'<br>'+esc(e.end):''}</div>
    <div class="sw" style="border-color:${col}"><div style="font-size:14px">${esc(e.title)}</div><div class="hint">${esc(e.cat||'')}${e.rec?' · repeats '+esc(e.repeat):''}${e.note?' · '+esc(e.note):''}</div></div>
    ${e.auto?'<span></span>':`<button class="x" onclick="editEvent('${e.id}','${esc(ds||'')}')" aria-label="Edit ${esc(e.title)}">✎</button>`}</div>`;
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
          ${ev.slice(0,2).map(e=>`<span class="ev" style="background:${CATS[e.cat]||'#8FD3FF'}33;color:var(--ink)">${esc(e.title)}</span>`).join('')}
          ${ev.length>2?`<span class="ev hint">+${ev.length-2}</span>`:''}${ev.length?`<span class="more">${ev.length} ev</span>`:''}
          <span class="dots">${d.gym?'<i class="dot" style="background:var(--orange)"></i>':''}${didRun(ds)?'<i class="dot" style="background:var(--green)"></i>':''}${didStudy(ds)?'<i class="dot" style="background:var(--gold)"></i>':''}</span></button>`}).join('')}
      </div>
      <div class="row wrap" style="gap:10px;margin-top:10px">${Object.entries(CATS).map(([k,c])=>`<span class="hint"><i class="dot" style="background:${c}"></i> ${k}</span>`).join('')}<span class="hint">· dots: gym, run, study</span></div>
      <div class="row wrap" style="gap:10px;margin-top:6px"><span class="hint"><i class="dot" style="background:#8FD3FF"></i> top line: office</span><span class="hint"><i class="dot" style="background:#A3E635"></i> holiday</span><span class="hint"><i class="dot" style="background:#C4B5FD"></i> leave</span><span class="pill">${leavesIn(+CALM.slice(0,4))} leave days in ${CALM.slice(0,4)}</span></div>
    </div>

    <div class="card full glow">
      <div class="chead"><div class="lbl v">${esc(nice(CALSEL))}</div><div class="row" style="gap:6px"><button class="btn sm" onclick="addLeave('${CALSEL}')">+ Leave</button><button class="btn sm p" onclick="addEvent('${CALSEL}')">+ Event</button></div></div>
      <div class="pill" style="margin-bottom:8px;border-color:${WDC[workDay(CALSEL).k]==='transparent'?'var(--line)':WDC[workDay(CALSEL).k]}">${esc(workDay(CALSEL).l)}</div>
      ${selEv.length?selEv.map(e=>agRow(e,CALSEL)).join(''):'<div class="sub">No events.</div>'}
      <div style="margin-top:10px;border-top:1px solid var(--line);padding-top:10px">
        <div class="lbl m" style="margin-bottom:6px">Logged</div>
        ${sd.gym?`<div class="item"><span class="pill o">Gym</span><div class="t">${esc(musclesOf(sd).map(m=>MN[m]).join(' + ')||sd.split||'Session')}${sd.mins?' · '+sd.mins+' min':''}</div><button class="x" onclick="logGym('${CALSEL}')">✎</button></div>`:''}
        ${sr.map(r=>`<div class="item"><span class="pill g">Run</span><div class="t">${r.km} km · ${r.mins} min · ${esc(r.place||'')}${runInfo(r)?' · '+esc(runInfo(r)):''} <span class="hint">${fmtPace(runPace(r))}</span></div><button class="x" onclick="logRun('${CALSEL}','${r.id}')">✎</button></div>`).join('')}
        ${ss.map(s=>`<div class="item"><span class="pill on">${esc((EXAMS[s.exam]||{}).name||'Study')}</span><div class="t">${esc(s.section||'')}${s.topic?' · '+esc(s.topic):''} · ${fmtMin(s.mins||0)}</div><button class="x" onclick="logStudy('${CALSEL}','${s.id}')">✎</button></div>`).join('')}
        ${!sd.gym&&!sr.length&&!ss.length?'<div class="sub">Nothing logged for this day.</div>':''}
        <div class="f3" style="margin-top:10px"><button class="btn sm" onclick="logGym('${CALSEL}')">Gym</button><button class="btn sm" onclick="logRun('${CALSEL}')">Run</button><button class="btn sm" onclick="logStudy('${CALSEL}')">Study</button></div>
      </div>
    </div>

    <div class="card full"><div class="chead"><div class="lbl">Next 14 days</div><div class="pill">${upcoming.length}</div></div>
      ${upcoming.length?upcoming.map(([ds,e])=>`<div class="item"><div class="pill ${ds===t?'g':''}" style="min-width:64px;text-align:center">${ds===t?'Today':short(ds)}</div><div class="t">${esc(e.title)} <span class="hint">${esc(e.time||'')}</span></div><i class="dot" style="background:${CATS[e.cat]||'#8FD3FF'}"></i></div>`).join(''):'<div class="sub">Nothing scheduled.</div>'}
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
function editEvent(id,ds){
  const e=one('events',id);if(!e)return;const on=ds||CALSEL||today();
  sheet(sheetHead('Edit event')+eventForm(e)+`<div class="row" style="gap:8px;margin-top:14px">
     <button class="btn p" style="flex:1" onclick="put('events','${id}',readEvent());closeSheet();render();toast('Saved')">Save</button>
     ${e.repeat&&e.repeat!=='none'?`<button class="btn" onclick="skipOcc('${id}','${on}')">Skip ${short(on)}</button>`:''}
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
function skipOcc(id,on){const e=one('events',id);const ds=on||CALSEL||today();put('events',id,{skip:[...(e.skip||[]),ds]});closeSheet();render();toast('Skipped '+short(ds))}
function confirmDel(col,id,msg){
  sheet(sheetHead('Are you sure?','m')+`<div class="sub">${esc(msg)}</div><div class="row" style="gap:8px;margin-top:14px">
    <button class="btn" style="flex:1;background:var(--red-fill);color:#1a0606;border:0;font-weight:700" onclick="drop('${col}','${id}');closeSheet();render();toast('Deleted')">Delete</button>
    <button class="btn" style="flex:1" onclick="closeSheet()">Cancel</button></div>`);
}
