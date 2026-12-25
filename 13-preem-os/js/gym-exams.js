/* ===================== GYM ===================== */
function vGym(){
  const t=today(), dt=day(t), l56=lastN(56), ws=weekStart(t);
  const sessions=l56.filter(x=>day(x).gym);
  const perWeek=(sessions.length/8).toFixed(1);
  const thisWk=[];for(let i=0;i<7;i++)thisWk.push(addDays(ws,i));
  const wkCount=k=>thisWk.filter(ds=>day(ds).gym&&musclesOf(day(ds)).includes(k)).length;
  const fourWk=k=>lastN(28).filter(ds=>day(ds).gym&&musclesOf(day(ds)).includes(k)).length;
  const rows=MUSCLES.map(([k])=>[k,lastHit(k),wkCount(k),fourWk(k)]).sort((a,b)=>(b[1]==null?999:b[1])-(a[1]==null?999:a[1]));
  const weeks=[];for(let w=0;w<8;w++)weeks.push(l56.slice(w*7,w*7+7));
  const runs=all('runs').sort((a,b)=>(b.date||'').localeCompare(a.date||''));
  const rw=[];for(let w=7;w>=0;w--){const s=addDays(ws,-7*w),e=addDays(s,6);rw.push([s,sum(runs.filter(r=>r.date>=s&&r.date<=e).map(r=>r.km))])}
  const best=runs.filter(r=>r.km>=3&&runPace(r)).sort((a,b)=>runPace(a)-runPace(b))[0];
  const bl=bodyLog(), gm=meta('goal',{kg:'',waist:''});
  const absWk=wkCount('abs'), kmWk=rw[rw.length-1][1];
  const ins=[];
  if(sessions.length<3)ins.push('Log a few sessions and this fills with real patterns.');
  else{
    ins.push(`<b>${perWeek} sessions a week</b> over the last 8 weeks.`);
    const st=rows[0];if(st&&(st[1]==null||st[1]>=7))ins.push(`<b>${MN[st[0]]}</b> ${st[1]==null?'has not been trained yet':'last trained '+st[1]+' days ago'}: that is the gap.`);
  }
  ins.push(absWk>=3?`Abs <b>${absWk} times</b> this week. Keep it.`:`Abs <b>${absWk} of 3</b> this week. Visible abs need regular ab work plus a calorie deficit; the waist trend is the honest check.`);
  ins.push(kmWk>=10?`<b>${kmWk.toFixed(1)} km</b> run this week. Good cardio base for cutting.`:`<b>${kmWk.toFixed(1)} km</b> run this week. 2–3 easy runs (10–15 km) help the cut without eating into lifting.`);
  return `
  <div class="between" style="margin:6px 2px 14px"><h1>Gym</h1><button class="btn o sm" onclick="logGym('${t}')">${dt.gym?'Edit today':'Log today'}</button></div>
  ${gymClosed(t)?`<div class="card full" style="margin-bottom:10px;border-color:rgba(255,92,138,.5)"><div class="sub"><b>Gym closed today</b> · ${gymClosed(t).toLowerCase()} Monday of the month. Run or do abs at home.</div></div>`:''}
  <div class="hint" style="margin:-6px 2px 10px">Gym is shut on the 1st and 3rd Monday. Next: ${(()=>{let d=addDays(t,1);while(!gymClosed(d))d=addDays(d,1);return esc(nice(d))})()}</div>
  <div class="grid">
    <div class="card hot full">
      <div class="chead"><div class="lbl o">Goal · ${esc(ME.goalText)}</div><div class="pill o">${Math.max(0,daysBetween(t,ME.goalDate))} days</div></div>
      <div class="f3">
        <div><div class="hint">Weight</div><div class="big sm">${bl.length&&bl[bl.length-1].kg?bl[bl.length-1].kg:'–'}<span class="unit">kg</span></div><div class="hint">${gm.kg?'target '+esc(gm.kg):'set a target'}</div></div>
        <div><div class="hint">Waist</div><div class="big sm">${bl.length&&bl[bl.length-1].waist?bl[bl.length-1].waist:'–'}<span class="unit">cm</span></div><div class="hint">${gm.waist?'target '+esc(gm.waist):'set a target'}</div></div>
        <div><div class="hint">Body fat</div><div class="big sm">${bl.length&&bl[bl.length-1].bf?bl[bl.length-1].bf:'–'}<span class="unit">%</span></div><div class="hint">optional</div></div>
      </div>
      <div style="margin-top:12px">${spark(bl.map(b=>+b.waist||null),'var(--orange)')}</div>
      <div class="hint" style="margin-top:4px">Waist trend. It moves before the mirror does.</div>
      <div class="row" style="gap:7px;margin-top:10px"><button class="btn sm o" onclick="logBody()">Log measurements</button><button class="btn sm" onclick="setGoal()">Targets</button></div>
    </div>

    <div class="card"><div class="lbl">Streak</div><div class="row" style="align-items:baseline;margin-top:7px"><div class="big">${streakOf(ds=>!!day(ds).gym)}</div><div class="unit">days</div></div><div class="sub" style="margin-top:4px">${sessions.length} session${sessions.length===1?'':'s'} / 8 wks</div></div>
    <div class="card"><div class="lbl">This week</div><div class="row" style="align-items:baseline;margin-top:7px"><div class="big" style="color:var(--gold)">${thisWk.filter(ds=>day(ds).gym).length}</div><div class="unit">sessions</div></div><div class="sub" style="margin-top:4px">${perWeek} a week on average</div></div>

    <div class="card full"><div class="chead"><div class="lbl">Muscles</div><div class="hint">this week · last 4 weeks · days since</div></div>
      ${rows.map(([k,n,w,f])=>`<div class="item"><div class="t" style="color:${tx(MC[k])};flex:none;width:84px">${MN[k]}</div>
        <div style="flex:1" class="row">${[0,1,2].map(i=>`<i class="dot" style="width:10px;height:10px;background:${i<w?MC[k]:'var(--track)'}"></i>`).join('')}${w>3?`<span class="hint">+${w-3}</span>`:''}</div>
        <div class="hint" style="width:44px;text-align:right">${f}× </div>
        <div class="pill ${n==null||n>=7?'r':n<=3?'g':''}" style="min-width:64px;text-align:center">${n==null?'never':n===0?'today':n+'d'}</div></div>`).join('')}
    </div>

    <div class="card full">
      <div class="chead"><div class="lbl g">Running</div><button class="btn sm" onclick="logRun('${t}')">+ Run</button></div>
      <div class="f3" style="margin-bottom:12px">
        <div><div class="hint">This week</div><div class="big sm">${kmWk.toFixed(1)}<span class="unit">km</span></div></div>
        <div><div class="hint">All time</div><div class="big sm">${sum(runs.map(r=>r.km)).toFixed(1)}<span class="unit">km</span></div></div>
        <div><div class="hint">Best pace (3k+)</div><div class="big sm" style="font-size:19px">${best?fmtPace(runPace(best)):'–'}</div></div></div>
      ${bars(rw.map(x=>+x[1].toFixed(1)),rw.map(x=>wkLbl(x[0])),'var(--green)',0,v=>v+' km')}
      <div style="margin-top:10px">${runs.slice(0,5).map(r=>`<div class="item"><div class="pill">${short(r.date)}</div><div class="t">${r.km} km · ${fmtMin(r.mins)} <span class="hint">· ${esc(r.place||'')}${runInfo(r)?' · '+esc(runInfo(r)):''}</span></div><div class="hint">${fmtPace(runPace(r))}</div><button class="x" onclick="logRun('${r.date}','${r.id}')">✎</button></div>`).join('')||'<div class="sub">No runs yet. Log treadmill runs at the gym and runs from home.</div>'}</div>
    </div>

    <div class="card full"><div class="chead"><div class="lbl">8 weeks</div><div class="hint">older → newer</div></div>
      <div style="display:grid;gap:4px">${weeks.map(w=>`<div class="hm">${w.map(ds=>{const g=day(ds).gym,r=didRun(ds);return `<i title="${ds}" style="background:${g?'var(--orange)':r?'var(--green)':'var(--wash2)'}"></i>`}).join('')}</div>`).join('')}</div>
      <div class="row" style="gap:12px;margin-top:8px"><span class="hint" style="color:var(--orange)">■ gym</span><span class="hint" style="color:var(--green)">■ run only</span></div></div>

    <div class="card full"><div class="chead"><div class="lbl">Read on this</div></div>${ins.map(i=>`<div class="sub" style="margin-bottom:7px">— ${i}</div>`).join('')}</div>
  </div>`;
}
// Logging is muscles only: pick what you trained and save.
let G={ms:[]};
function logGym(ds){
  const d=day(ds); G={ms:d.gym?musclesOf(d).slice():[]};
  sheet(sheetHead('Gym · '+esc(nice(ds)),'o')+`
   <div class="fl">What did you train?</div><div class="chips" id="gMs" style="gap:8px"></div>
   <div class="row" style="gap:8px;margin-top:16px"><button class="btn o" style="flex:1" onclick="saveGym('${ds}',true)">Save</button>
   ${d.gym?`<button class="btn" onclick="saveGym('${ds}',false)">Remove</button>`:''}</div>`,drawGymForm);
}
function drawGymForm(){
  $('#gMs').innerHTML=MUSCLES.map(([k,l,c])=>`<button class="pill ${G.ms.includes(k)?'on':''}" onclick="togM('${k}')" style="min-height:44px;padding:8px 16px;font-size:14px;${G.ms.includes(k)?'background:'+c:''}">${l}</button>`).join('');
}
function togM(k){const i=G.ms.indexOf(k);i<0?G.ms.push(k):G.ms.splice(i,1);drawGymForm()}
function saveGym(ds,didIt){
  if(didIt&&!G.ms.length){toast('Pick at least one muscle');return}
  const ms=didIt?G.ms:[];
  put('days',ds,{gym:didIt,muscles:ms,split:didIt?ms.map(m=>MN[m]).join(' + '):''});
  closeSheet();render();toast(didIt?'Gym logged':'Removed');
}
// Treadmill: km, minutes, incline, level, pace worked out. Outdoor: km, time, steps.
let RMODE='tread';
function logRun(ds,id){
  const r=id?one('runs',id):{date:ds};
  if(id)RMODE=/tread/i.test(r.place||'')?'tread':'out';
  const tr=RMODE==='tread';
  sheet(sheetHead(id?'Edit run':'Log a run','g')+`
   <div class="seg" style="margin-bottom:4px">${[['tread','Treadmill'],['out','Outdoor']].map(([k,l])=>`<button class="pill ${RMODE===k?'on':''}" style="min-height:40px;padding:8px 16px;font-size:13px" onclick="RMODE='${k}';logRun('${esc(ds)}','${id||''}')">${l}</button>`).join('')}</div>
   <div class="fl">Date</div><input id="rD" type="date" value="${esc(r.date||ds)}">
   <div class="f2"><div><div class="fl">Km</div><input id="rK" type="number" inputmode="decimal" step="0.01" value="${esc(r.km||'')}" placeholder="5"></div>
     <div><div class="fl">${tr?'Minutes':'Time (minutes)'}</div><input id="rM" type="number" inputmode="decimal" value="${esc(r.mins||'')}" placeholder="30"></div></div>
   ${tr?`<div class="f2"><div><div class="fl">Incline %</div><input id="rI" type="number" inputmode="decimal" step="0.5" value="${esc(r.incline||'')}" placeholder="2"></div>
     <div><div class="fl">Level</div><input id="rL" type="number" inputmode="decimal" step="0.1" value="${esc(r.level||'')}" placeholder="8"></div></div>`
     :`<div class="fl">Steps</div><input id="rS" type="number" inputmode="numeric" value="${esc(r.steps||'')}" placeholder="6500">`}
   <div class="big sm" id="rPace" style="margin-top:14px;color:var(--green)"></div>
   <div class="row" style="gap:8px;margin-top:14px"><button class="btn" style="flex:1;background:var(--green-fill);color:#03130a;border:0;font-weight:700" onclick="saveRun('${id||''}')">Save run</button>
   ${id?`<button class="btn" onclick="confirmDel('runs','${id}','Delete this run?')">Delete</button>`:''}</div>`,()=>{
     const up=()=>{$('#rPace').textContent='Pace '+fmtPace(runPace({km:+$('#rK').value,mins:+$('#rM').value}))};$('#rK').oninput=up;$('#rM').oninput=up;up()});
}
function saveRun(id){
  const km=+$('#rK').value||0, mins=+$('#rM').value||0, date=$('#rD').value||today(), tr=RMODE==='tread';
  if(!km){toast('Add the distance');return}
  const rec={date,km,mins,place:tr?'Treadmill':'Outdoor'};
  if(tr){rec.incline=+$('#rI').value||0;rec.level=+$('#rL').value||0;rec.steps=null}else{rec.steps=+$('#rS').value||0;rec.incline=null;rec.level=null}
  put('runs',id||uid(),rec);
  closeSheet();render();toast('Run logged');
}
const runInfo=r=>[r.incline?r.incline+'% incline':'',r.level?'level '+r.level:'',r.steps?(+r.steps).toLocaleString('en-IN')+' steps':''].filter(Boolean).join(' · ');
function logBody(){
  const bl=bodyLog(),l=bl[bl.length-1]||{};
  sheet(sheetHead('Measurements','o')+`
   <div class="fl">Date</div><input id="bD" type="date" value="${today()}">
   <div class="f3"><div><div class="fl">Weight kg</div><input id="bK" type="number" inputmode="decimal" step="0.1" placeholder="${esc(l.kg||'')}"></div>
     <div><div class="fl">Waist cm</div><input id="bW" type="number" inputmode="decimal" step="0.5" placeholder="${esc(l.waist||'')}"></div>
     <div><div class="fl">Body fat %</div><input id="bF" type="number" inputmode="decimal" step="0.1" placeholder="${esc(l.bf||'')}"></div></div>
   <div class="hint" style="margin-top:8px">Measure the waist at the navel, morning, before food. Same time each week.</div>
   <button class="btn o" style="width:100%;margin-top:14px" onclick="saveBody()">Save</button>
   ${bl.length?`<div style="margin-top:14px">${bl.slice(-6).reverse().map(b=>`<div class="item"><div class="pill">${short(b.date)}</div><div class="t">${b.kg?b.kg+' kg':''}${b.waist?' · '+b.waist+' cm':''}${b.bf?' · '+b.bf+'%':''}</div><button class="x" onclick="confirmDel('body','${b.id}','Delete this entry?')">✕</button></div>`).join('')}</div>`:''}`);
}
function saveBody(){
  const kg=+$('#bK').value||null,waist=+$('#bW').value||null,bf=+$('#bF').value||null,date=$('#bD').value||today();
  if(!kg&&!waist&&!bf){toast('Enter at least one number');return}
  put('body','b_'+date,{date,...(kg?{kg}:{}),...(waist?{waist}:{}),...(bf?{bf}:{})});closeSheet();render();toast('Saved');
}
function setGoal(){
  const g=meta('goal',{kg:'',waist:''});
  sheet(sheetHead('Targets for '+short(ME.goalDate)+' '+ME.goalDate.slice(0,4),'o')+`
   <div class="f2"><div><div class="fl">Target weight kg</div><input id="tK" type="number" inputmode="decimal" value="${esc(g.kg)}"></div>
     <div><div class="fl">Target waist cm</div><input id="tW" type="number" inputmode="decimal" value="${esc(g.waist)}"></div></div>
   <button class="btn o" style="width:100%;margin-top:14px" onclick="put('meta','goal',{kg:$('#tK').value,waist:$('#tW').value});closeSheet();render();toast('Saved')">Save</button>`);
}

/* ===================== EXAMS ===================== */
let EXF='all'; const SYOPEN=new Set();
const inExam=g=>EXF==='all'||g[1].includes(EXF);
function vExams(){
  const t=today(), ed=examDates(), ws=weekStart(t);
  const st=all('study').sort((a,b)=>(b.date||'').localeCompare(a.date||''));
  const l8=[];for(let w=7;w>=0;w--){const s=addDays(ws,-7*w),e=addDays(s,6);l8.push([s,sum(st.filter(r=>r.date>=s&&r.date<=e).map(r=>r.mins))/60])}
  const byEx=k=>st.filter(r=>r.exam===k);
  const mocks=all('cet').filter(x=>x.type==='mock').sort((a,b)=>(a.date||'').localeCompare(b.date||''));
  const days30=lastN(30).filter(didStudy).length;
  // syllabus in Notion order, filtered to the chosen exam
  const secs=SYLL.map(([name,note,col,groups])=>{const gs=groups.filter(inExam).map(([g,ex,tops])=>({g,ex,tops:tops.map(x=>({x,id:tid(name,g,x)}))}));
    const ids=gs.flatMap(g=>g.tops.map(x=>x.id));return {name,note,col,gs,n:ids.length,done:ids.filter(topicDone).length}}).filter(s=>s.n);
  const tot=sum(secs.map(s=>s.n)), dn=sum(secs.map(s=>s.done));
  const P=PATTERN[EXF], np=NOTION.pages.find(x=>/gmat|cat/i.test(x[0]));
  const exLbl=ex=>ex.length===3?'CAT · CET · GMAT':ex.length?ex.map(k=>EXAMS[k].name.replace('MBA ','')).join(' · '):'Not a CAT / CET / GMAT section';
  return `
  <div class="between" style="margin:6px 2px 14px"><h1>Exams 2027</h1><div class="row" style="gap:6px"><button class="btn sm gold" onclick="logStudy('${t}')">+ Log study</button><button class="btn sm" onclick="addMock()">+ Mock</button></div></div>
  <div class="grid">
    <div class="full ex3">${Object.entries(EXAMS).map(([k,x])=>{const d=ed[k],left=d?daysBetween(t,d):null;
      return `<div class="card ${d&&left>=0?'glow':''}" style="cursor:pointer" onclick="EXF='${k}';render()"><div class="chead"><div class="lbl" style="color:${x.c}">${x.name}</div><button class="btn sm gh" onclick="event.stopPropagation();setExamDates()">${d?short(d)+' '+d.slice(0,4):'Set date'}</button></div>
      ${d&&left>=0?`<div class="row" style="align-items:baseline"><div class="big" style="color:${x.c}">${left}</div><div class="unit">days left</div></div>`:`<div class="sub">Date not set yet.</div>`}
      <div class="row" style="gap:14px;margin-top:10px"><div><div class="hint">Logged</div><div style="font-family:var(--mono)">${fmtMin(sum(byEx(k).map(r=>r.mins)))}</div></div><div><div class="hint">Sessions</div><div style="font-family:var(--mono)">${byEx(k).length}</div></div><div><div class="hint">This week</div><div style="font-family:var(--mono)">${fmtMin(sum(byEx(k).filter(r=>r.date>=ws).map(r=>r.mins)))}</div></div></div></div>`}).join('')}</div>

    <div class="card full" id="syl"><div class="chead"><div class="lbl">Syllabus</div><div class="pill g">${dn} of ${tot} done</div></div>
      <div class="seg" style="margin-bottom:10px">${[['all','All'],...Object.entries(EXAMS).map(([k,x])=>[k,x.name.replace('MBA ','')])].map(([k,l])=>`<button class="pill ${EXF===k?'on':''}" onclick="EXF='${k}';render()">${l}</button>`).join('')}</div>
      <div class="bar" style="margin-bottom:12px"><i style="width:${tot?Math.round(dn/tot*100):0}%;background:var(--green)"></i></div>
      ${P?`<div class="card" style="background:var(--wash);margin-bottom:12px"><div class="chead"><div class="lbl" style="color:${EXAMS[EXF].c}">${EXAMS[EXF].name} pattern</div><div class="hint">${esc(P.src)}</div></div>
        ${P.rows.map(([k,v])=>`<div class="item"><div class="hint" style="width:84px;flex:none">${esc(k)}</div><div class="t" style="font-size:13px">${esc(v)}</div></div>`).join('')}
        <div class="hint" style="margin-top:6px">Check <a href="${esc(P.link[1])}" target="_blank" rel="noopener">${esc(P.link[0])}</a> before the exam.</div></div>`
        :`<div class="hint" style="margin-bottom:10px">Every topic from your Notion page, in its order. Tap CAT, CET or GMAT to see only that exam's topics and its pattern.</div>`}
      ${secs.map(s=>`<details class="syl" ${SYOPEN.has(s.name)?'open':''} ontoggle="this.open?SYOPEN.add(${esc(JSON.stringify(s.name))}):SYOPEN.delete(${esc(JSON.stringify(s.name))})">
        <summary><span style="color:${tx(s.col)};font-weight:650">${esc(s.name)}</span>${s.note?` <span class="hint">· ${esc(s.note)}</span>`:''}<span class="pill ${s.done===s.n?'g':''}" style="margin-left:auto">${s.done}/${s.n}</span></summary>
        ${s.gs.map(g=>`${g.g?`<div class="lbl m" style="margin:12px 0 4px">${esc(g.g)}</div>`:''}<div class="hint" style="margin:${g.g?'0':'8px'} 0 4px">${exLbl(g.ex)}</div>
          ${g.tops.map(({x,id})=>{const r=one('cet',id)||{},d=topicDone(id);return `<div class="item ${d?'done':''}"><button class="tick ${d?'on':''}" onclick="togTopic('${id}')" aria-label="Done: ${esc(x)}" aria-pressed="${d}"></button>
            <div class="t">${esc(x)}${r.note?`<div class="hint" style="margin-top:3px">${esc(r.note)}</div>`:''}</div>
            <button class="x" onclick="noteTopic('${id}')" aria-label="Note for ${esc(x)}">✎</button></div>`}).join('')}`).join('')}
      </details>`).join('')}
      <div class="hint" style="margin-top:9px">Tap a heading to open it, tick a topic when it is done.${np?` From your Notion page <a href="${esc(np[2])}" target="_blank" rel="noopener">${esc(np[0])}</a>.`:''}</div>
    </div>

    <div class="card full"><div class="chead"><div class="lbl">Study hours · 8 weeks</div><div class="pill">${days30} of 30 days studied</div></div>
      ${bars(l8.map(x=>+x[1].toFixed(1)),l8.map(x=>wkLbl(x[0])),'var(--gold)',0,v=>v+' h')}
      <div class="hint" style="margin-top:8px">Log any day: pick the date in the form, so a session from last Tuesday still counts.</div>
      <div style="margin-top:10px">${st.slice(0,6).map(s=>`<div class="item"><div class="pill">${short(s.date)}</div><div class="t">${esc((EXAMS[s.exam]||{}).name||'')} · ${esc(s.section||'')}${s.topic?' <span class="hint">· '+esc(s.topic)+'</span>':''}</div><div class="hint">${fmtMin(s.mins||0)}</div><button class="x" onclick="logStudy('${s.date}','${s.id}')">✎</button></div>`).join('')||'<div class="sub">No sessions yet.</div>'}</div>
    </div>

    <div class="card full"><div class="chead"><div class="lbl">Mocks</div><div class="pill">${mocks.length} logged</div></div>
      ${mocks.length?`${bars(mocks.map(m=>m.pct||0),mocks.map(m=>(m.date||'').slice(5)),'var(--gold)',1,v=>Math.round(v)+'%')}
        <div style="margin-top:10px">${mocks.slice(-5).reverse().map(m=>`<div class="item"><div class="pill">${esc((m.date||'').slice(5))}</div>
          <div class="t">${esc(m.name||'Mock')} <span class="hint">${mockParts(m)}</span></div>
          <div class="pill">${(m.score||0)+'/'+((EXAMS[m.exam]||EXAMS.cet).max)}</div><button class="x" onclick="confirmDel('cet','${m.id}','Delete this mock?')">✕</button></div>`).join('')}</div>`
        :`<div class="sub">No mocks yet. CAT mocks are out of ~204, CET out of 200, GMAT out of 805.</div>`}</div>
  </div>`;
}
const mockParts=m=>m.exam==='gmat'?`Q ${m.qr||0} · V ${m.vr||0} · DI ${m.di||0}`:m.exam==='cat'?`VARC ${m.varc||0} · DILR ${m.dilr||0} · QA ${m.qa||0}`:`LR ${m.lr||0} · AR ${m.ar||0} · QA ${m.qa||0} · VA ${m.va||0}`;
function togTopic(id){const d=topicDone(id);put('cet',id,{done:!d});render()}
function noteTopic(id){
  const r=one('cet',id)||{};
  sheet(sheetHead('Topic note')+`<div class="fl">Note or Notion link</div><textarea id="tn" placeholder="Formula, trap to avoid, or a Notion link">${esc(r.note||'')}</textarea>
   <button class="btn p" style="width:100%;margin-top:12px" onclick="put('cet','${id}',{note:$('#tn').value.trim()});closeSheet();render();toast('Saved')">Save</button>`);
}
function logStudy(ds,id){
  const r=id?one('study',id):{date:ds,exam:EXF!=='all'?EXF:'cat'};
  const tops=[...new Set(SYLL.flatMap(([,,,gs])=>gs.flatMap(g=>g[2])))];
  sheet(sheetHead(id?'Edit study session':'Log study','')+`
   <div class="f2"><div><div class="fl">Date</div><input id="sD" type="date" value="${esc(r.date||ds)}"></div>
     <div><div class="fl">Exam</div><select id="sE" onchange="fillSec()">${Object.entries(EXAMS).map(([k,x])=>`<option value="${k}" ${r.exam===k?'selected':''}>${x.name}</option>`).join('')}</select></div></div>
   <div class="f2"><div><div class="fl">Section</div><select id="sS"></select></div>
     <div><div class="fl">Topic</div><input id="sT" list="topList" value="${esc(r.topic||'')}" placeholder="Percentages"><datalist id="topList">${tops.map(x=>`<option value="${esc(x)}">`).join('')}</datalist></div></div>
   <div class="fl">Minutes</div><input id="sM" type="number" inputmode="numeric" value="${esc(r.mins||'')}" placeholder="60">
   <div class="row" style="gap:8px;margin-top:14px"><button class="btn gold" style="flex:1" onclick="saveStudy('${id||''}')">Save</button>
   ${id?`<button class="btn" onclick="confirmDel('study','${id}','Delete this session?')">Delete</button>`:''}</div>`,()=>{fillSec(r.section)});
}
function fillSec(v){const k=$('#sE').value;$('#sS').innerHTML=EXSEC[k].map(s=>`<option ${s===v?'selected':''}>${s}</option>`).join('')}
function saveStudy(id){
  const mins=+$('#sM').value||0;
  if(!mins){toast('Add the minutes');return}
  put('study',id||uid(),{date:$('#sD').value||today(),exam:$('#sE').value,section:$('#sS').value,topic:$('#sT').value.trim(),mins});
  closeSheet();render();toast('Study logged');
}
function setExamDates(){
  const ed=examDates();
  sheet(sheetHead('Exam dates 2027')+`<div class="f3">${Object.entries(EXAMS).map(([k,x])=>`<div><div class="fl">${x.name}</div><input id="xd_${k}" type="date" value="${esc(ed[k]||'')}"></div>`).join('')}</div>
   <div class="hint" style="margin-top:8px">Dates show on the calendar and as countdowns. Leave blank until booked or announced.</div>
   <button class="btn p" style="width:100%;margin-top:14px" onclick="put('meta','exams',Object.fromEntries(Object.keys(EXAMS).map(k=>[k,$('#xd_'+k).value])));closeSheet();render();toast('Saved')">Save</button>`);
}
let MEX='cat';
function addMock(){
  const f=MEX==='gmat'?[['mQ','Quant 60–90'],['mV','Verbal 60–90'],['mI','Data insights 60–90'],['mT','Total 205–805']]:MEX==='cat'?[['mVARC','VARC /72'],['mDILR','DILR /66'],['mQA','QA /66']]:[['mLR','LR /75'],['mAR','AR /25'],['mQA','QA /50'],['mVA','VA /50']];
  sheet(sheetHead('Log a mock')+`<div class="seg">${Object.entries(EXAMS).map(([k,x])=>`<button class="pill ${MEX===k?'on':''}" onclick="MEX='${k}';addMock()">${x.name}</button>`).join('')}</div>
   <div class="fl">Name</div><input id="mN" placeholder="${MEX==='gmat'?'Official practice exam 1':MEX==='cat'?'SimCAT 4':'CET full mock 3'}">
   <div class="fl">Date</div><input id="mD" type="date" value="${today()}">
   <div class="f4">${f.map(([i,l])=>`<div><div class="fl">${l}</div><input id="${i}" type="number" inputmode="numeric"></div>`).join('')}</div>
   <button class="btn p" style="width:100%;margin-top:14px" onclick="saveMock()">Save mock</button>`);
}
function saveMock(){
  const g=i=>+($('#'+i)&&$('#'+i).value||0), base={type:'mock',exam:MEX,name:$('#mN').value.trim()||'Mock',date:$('#mD').value||today()};
  if(MEX==='gmat'){const tot=g('mT');put('cet','mock_'+uid(),{...base,qr:g('mQ'),vr:g('mV'),di:g('mI'),score:tot,pct:tot?(tot-205)/600*100:0})}
  else if(MEX==='cat'){const varc=g('mVARC'),dilr=g('mDILR'),qa=g('mQA'),score=varc+dilr+qa;put('cet','mock_'+uid(),{...base,varc,dilr,qa,score,pct:score/204*100})}
  else{const lr=g('mLR'),ar=g('mAR'),qa=g('mQA'),va=g('mVA'),score=lr+ar+qa+va;put('cet','mock_'+uid(),{...base,lr,ar,qa,va,score,pct:score/200*100})}
  closeSheet();render();toast('Mock logged');
}
