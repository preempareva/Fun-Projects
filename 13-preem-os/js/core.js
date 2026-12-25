/* ---------- helpers ---------- */
const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>[...r.querySelectorAll(s)];
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad=n=>String(n).padStart(2,'0');
const iso=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
const today=()=>iso(new Date());
const addDays=(ds,n)=>{const d=new Date(ds+'T12:00:00');d.setDate(d.getDate()+n);return iso(d)};
const dObj=ds=>new Date(ds+'T12:00:00');
const dayName=ds=>dObj(ds).toLocaleDateString('en-US',{weekday:'short'});
const nice=ds=>dObj(ds).toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'});
const short=ds=>dObj(ds).toLocaleDateString('en-US',{day:'numeric',month:'short'});
const daysBetween=(a,b)=>Math.round((dObj(b)-dObj(a))/864e5);
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,6);
const now=()=>Date.now();
const sum=a=>a.reduce((s,x)=>s+(+x||0),0);
const fmtMin=m=>m>=60?Math.floor(m/60)+'h'+(m%60?' '+(m%60)+'m':''):(m||0)+'m';
const weekStart=ds=>addDays(ds,-dObj(ds).getDay()); // weeks run Sunday to Saturday
function toast(m){const t=$('#toast');if(!t)return;t.setAttribute('role','status');t.setAttribute('aria-live','polite');t.textContent=m;t.classList.add('on');clearTimeout(t._t);t._t=setTimeout(()=>t.classList.remove('on'),Math.max(1800,Math.min(5000,m.length*55)))}

/* ---------- store: localStorage first, db mirror when available ---------- */
const COLS=['days','tasks','projects','cet','events','concerts','tunes','meta','runs','study','body','bucket'];
const S={db:null,data:{}};
const LK=c=>'preemos:'+c;
function loadLocal(){COLS.forEach(c=>{try{S.data[c]=JSON.parse(localStorage.getItem(LK(c))||'{}')||{}}catch(e){S.data[c]={}}})}
// a full or blocked localStorage used to fail silently, so a log looked saved and was gone on reload: say so once
let saveWarned=false;
function saveLocal(c){try{localStorage.setItem(LK(c),JSON.stringify(S.data[c]||{}))}catch(e){if(!saveWarned){saveWarned=true;setTimeout(()=>toast(S.db?'This browser could not save locally; your Claude sync still has it.':'Could not save in this browser (storage full or blocked). Export your data in Settings.'),0)}}}
function put(col,id,patch){
  const cur=S.data[col][id]||{};
  const next={...cur,...patch,u:now()};
  S.data[col][id]=next; saveLocal(col);
  if(S.db){try{S.db.doc(col+'/'+id).set(next)}catch(e){}}
  return next;
}
function drop(col,id){
  delete S.data[col][id]; saveLocal(col);
  if(S.db){try{S.db.doc(col+'/'+id).delete()}catch(e){}}
}
const all=col=>Object.entries(S.data[col]||{}).map(([id,v])=>({id,...v}));
const one=(col,id)=>S.data[col]&&S.data[col][id]?{id,...S.data[col][id]}:null;
const meta=(id,def)=>({...(def||{}),...(one('meta',id)||{})});

async function connectDB(){
  try{
    const db=await Promise.race([claude.use('db'),new Promise(r=>setTimeout(()=>r(null),10000))]);
    if(!db){seed();render();return}
    S.db=db;
    for(const c of COLS){
      try{
        const snap=await db.collection(c).get();
        let changed=false;
        snap.docs.forEach(d=>{const r=d.data()||{},l=S.data[c][d.id];if(!l||(r.u||0)>(l.u||0)){S.data[c][d.id]=r;changed=true}});
        Object.entries(S.data[c]).forEach(([id,v])=>{const r=snap.docs.find(d=>d.id===id);if(!r||((v.u||0)>((r.data()||{}).u||0))){try{db.doc(c+'/'+id).set(v)}catch(e){}}});
        if(changed)saveLocal(c);
      }catch(e){}
    }
    seed(); render();
  }catch(e){seed();render()}
}

/* ---------- personal data: js/data.js (yours, not in git) or js/data.example.js ---------- */
const {ME,NOTION,REPLAY,PLAYLISTS,SEED}=window.PREEM_DATA, BUCKET=window.PREEM_DATA.BUCKET||[], HOLIDAYS=window.PREEM_DATA.HOLIDAYS||[];
const NOTION_MN=(NOTION.pages.find(p=>/media/i.test(p[0]))||[])[2]||'';
const amSearch=q=>'https://music.apple.com/in/search?term='+encodeURIComponent(q);
function seed(){
  // records logged in the artifact ship in data.js (LOG); add each once, keeping anything newer this browser has
  Object.entries(window.PREEM_DATA.LOG||{}).forEach(([c,recs])=>{if(!S.data[c])return;let ch=false;Object.entries(recs).forEach(([id,r])=>{const l=S.data[c][id];if(!l||(r.u||0)>(l.u||0)){S.data[c][id]=r;ch=true;if(S.db){try{S.db.doc(c+'/'+id).set(r)}catch(e){}}}});if(ch)saveLocal(c)});
  // concert ticklist: fixed ids, added once per artist, so ticks made in the app are never overwritten
  if(!(meta('bucketSeed').v>=1)){
    BUCKET.forEach(([artist,seen,times,notes],i)=>{const id='bk_'+artist.toLowerCase().replace(/[^a-z0-9]+/g,'_');if(!S.data.bucket[id])put('bucket',id,{artist,seen:!!seen,times:times||(seen?1:0),notes:notes||[],o:i+1})});
    put('meta','bucketSeed',{v:1});
  }
  const m=meta('seed');
  if(m.v>=2)return;
  SEED.forEach(([id,name,kind,status,note],i)=>{if(!S.data.projects[id])put('projects',id,{name,kind,status,note,o:i+1})});
  all('projects').forEach(p=>{if(!p.kind)put('projects',p.id,{kind:'Side'})});
  put('meta','seed',{v:2});
}

/* ---------- training model ---------- */
const MUSCLES=[['chest','Chest','#F87171'],['back','Back','#5CD7E0'],['triceps','Triceps','#C4B5FD'],['biceps','Biceps','#E3B341'],['legs','Legs','#4ADE80'],['shoulders','Shoulders','#93C5FD'],['abs','Abs','#F472B6']];
const MN=Object.fromEntries(MUSCLES.map(m=>[m[0],m[1]])), MC=Object.fromEntries(MUSCLES.map(m=>[m[0],m[2]]));
const LEGACY={'Push':['chest','shoulders','triceps'],'Pull':['back','biceps'],'Legs':['legs'],'Upper':['chest','back','shoulders','biceps','triceps'],'Lower':['legs'],'Full body':['chest','back','legs','shoulders']};
const day=ds=>one('days',ds)||{};
const musclesOf=d=>d.muscles&&d.muscles.length?d.muscles:(LEGACY[d.split]||[]);
const runsOn=ds=>all('runs').filter(r=>r.date===ds);
const studyOn=ds=>all('study').filter(r=>r.date===ds);
const didRun=ds=>runsOn(ds).length>0||!!day(ds).run;
const didStudy=ds=>studyOn(ds).length>0||!!day(ds).study;
function streakOf(fn){let n=0,d=today();if(!fn(d))d=addDays(d,-1);while(fn(d)){n++;d=addDays(d,-1)}return n}
function lastN(n){const out=[];let d=today();for(let i=0;i<n;i++){out.unshift(d);d=addDays(d,-1)}return out}
function lastHit(m){const t=today();for(let i=0;i<120;i++){const ds=addDays(t,-i);const d=day(ds);if(d.gym&&musclesOf(d).includes(m))return i}return null}
function bodyLog(){return all('body').filter(b=>b.date).sort((a,b)=>a.date.localeCompare(b.date))}
const runPace=r=>r.km>0&&r.mins>0?r.mins/r.km:null;
const fmtPace=p=>p?Math.floor(p)+':'+pad(Math.round((p%1)*60))+'/km':'–';

/* ---------- exams ---------- */
const EXAMS={cat:{name:'CAT',c:'var(--gold)',max:204},cet:{name:'MBA CET',c:'var(--violet2)',max:200},gmat:{name:'GMAT',c:'var(--cyan)',max:805}};
const examDates=()=>meta('exams',{cat:'',cet:'',gmat:''});
// Syllabus exactly as the Notion page "CAT and GMAT" lays it out (synced 21 Dec 2026), in its order.
// [section heading, note, colour, [[group heading or '', exams, [topics]]]]. Exams: which of cat/cet/gmat test the group.
// Notion tags CAT vs GMAT; CET is mapped by its own sections (LR, AR, Quant, Verbal/RC), so "Mainly CAT" groups count for CET too.
const A3=['cat','cet','gmat'], CC=['cat','cet'];
const SYLL=[
 ['1. Quantitative Aptitude (Math)','','var(--gold)',[
   ['Arithmetic (Highest Priority ⭐⭐⭐⭐⭐)',A3,['Percentages','Profit & Loss','Simple Interest','Compound Interest','Ratio & Proportion','Partnership','Average','Mixtures & Allegations','Time & Work','Pipes & Cisterns','Time, Speed & Distance','Boats & Streams','Relative Speed','Clocks & Calendars']],
   ['Algebra ⭐⭐⭐⭐⭐',A3,['Linear Equations','Quadratic Equations','Inequalities','Functions','Logarithms','Progressions (AP, GP)','Polynomials','Modulus','Exponents']],
   ['Number System ⭐⭐⭐⭐',A3,['Factors & Multiples','Prime Numbers','Divisibility Rules','LCM & HCF','Remainders','Cyclicity','Base Systems']],
   ['Geometry ⭐⭐⭐ (Mainly CAT)',CC,['Lines & Angles','Triangles','Circles','Quadrilaterals','Polygons','Coordinate Geometry','Mensuration','3D Geometry (Basic)']],
   ['Modern Math ⭐⭐ (Mainly CAT)',A3,['Permutation & Combination','Probability','Set Theory','Venn Diagrams']]]],
 ['2. Verbal Ability','','var(--green)',[
   ['Reading Comprehension ⭐⭐⭐⭐⭐',A3,['Main Idea','Tone','Inference','Assumption','Fact vs Opinion','Vocabulary in Context']],
   ['Critical Reasoning ⭐⭐⭐⭐⭐ (Mainly GMAT)',['cet','gmat'],['Strengthen','Weaken','Assumption','Inference','Evaluate','Resolve the Paradox','Boldface Arguments']],
   ['Verbal Ability ⭐⭐⭐⭐ (Mainly CAT)',CC,['Para Jumbles','Para Summary','Odd Sentence Out','Sentence Placement']]]],
 ['3. Logical Reasoning (Mainly CAT)','','var(--violet2)',[
   ['',CC,['Seating Arrangement','Circular Arrangement','Linear Arrangement','Blood Relations','Family Tree','Games & Tournaments','Scheduling','Distribution','Routes & Networks','Binary Logic','Venn Logic','Coding-Decoding','Syllogisms','Number & Letter Series','Statements & Assumptions / Conclusions']]]],
 ['4. Data Interpretation (Common to Both)','','var(--cyan)',[
   ['',A3,['Tables','Pie Charts','Line Graphs','Bar Charts','Mixed Graphs','Caselets','Missing Data','Data Comparison']]]],
 ['5. Data Insights (GMAT)','','var(--cyan)',[
   ['',['gmat'],['Data Sufficiency','Table Analysis','Multi-Source Reasoning','Graphics Interpretation (official GMAT name)','Two-Part Analysis']]]],
 ['6. Supplementary Decision Making & Analytical Thinking','mainly XAT/OMET; not a dedicated CAT or GMAT section','var(--dim)',[
   ['',[],['Business Logic','Eliminating Options','Logical Inference','Pattern Recognition','Large LR Puzzle Sets','High-Speed Quant Solving','Adaptive Test Strategy','Comparison']]]],
 ['7. B-School Selection Funnel & Prep Strategy','from CAT Masterclass notes','var(--dim)',[
   ['',[],['The Four-Stage Selection Funnel','IIM Comparison — Ahmedabad vs Bangalore vs Calcutta','Beyond the IIMs — FMS Delhi & XLRI Jamshedpur','120-Day Master Prep Timeline','Backlog & Approximation Strategy (DI/QA speed tactics)','Career Outlook & Reality Check','Interview & WAT Prep — Beyond the Score','Recommended YouTube Resources & Strategy Notes (Ananta Chhajer, MBA Wallah)','XAT & Other OMET-Specific Notes']]]]
];
// Exam patterns. CAT and GMAT are from the Notion page's "Exam Pattern & Important Facts"; CET is not on that page.
const PATTERN={
 cat:{src:'Notion',rows:[['Sections','VARC ~24 · DILR ~22 · QA ~22'],['Questions','68 in 120 min; 40 min per section, locked'],['Marks','~204: +3 correct, −1 wrong MCQ, 0 for wrong TITA'],['TITA','No negative marking: always type a best guess'],['Focus','Arithmetic and RC give the best return; no fixed chapter weightage']],link:['iimcat.ac.in','https://iimcat.ac.in/']},
 cet:{src:'not in Notion',rows:[['Sections','Logical reasoning 75 · Abstract reasoning 25 · Quant 50 · Verbal & RC 50'],['Questions','200 in 150 min, one paper, move freely'],['Marks','200: +1 each, no negative marking, so attempt all'],['Focus','Speed: under 45 s a question. LR is 75 marks; abstract reasoning is not on the Notion page']],link:['cetcell.mahacet.org','https://cetcell.mahacet.org/']},
 gmat:{src:'Notion',rows:[['Sections','Quant 21 · Verbal 23 · Data Insights 20'],['Questions','64; 45 min per section, 2h15m; pick the section order'],['Scores','205–805 overall; each section 60–90'],['Not tested','Geometry, sentence correction, AWA essay'],['Review','Bookmark, then change up to 3 answers per section if time remains']],link:['mba.com exam structure','https://www.mba.com/exams/gmat-exam/about/exam-structure']}
};
const tid=(sec,grp,t)=>'n_'+(sec+'_'+grp+'_'+t).replace(/[^a-z0-9]+/gi,'_').toLowerCase().slice(0,120);
const topicDone=id=>{const r=one('cet',id)||{};return r.done!=null?!!r.done:r.s===3};
const EXSEC={cat:['VARC','DILR','QA','Mixed'],cet:['Logical reasoning','Abstract reasoning','Quant','Verbal & RC','Mixed'],gmat:['Quant','Verbal','Data insights','Mixed']};

/* ---------- calendar model ---------- */
const CATS={Work:'#8FD3FF',Gym:'#FF5C8A',Study:'#E3B341',Personal:'#4ADE80',Gig:'#5CD7E0',Exam:'#F87171',Leave:'#C4B5FD',Holiday:'#A3E635'};
// Office: Mon-Fri, except holidays (js/data.js or a Holiday event) and leave (a Leave event).
const HOL=Object.fromEntries(HOLIDAYS);
// The gym is shut on the first and third Monday of every month. Returns 'First' / 'Third' or ''.
const gymClosed=ds=>{if(dObj(ds).getDay()!==1)return '';const n=+ds.slice(8);return n<=7?'First':n>=15&&n<=21?'Third':''};
function workDay(ds){
  const wd=dObj(ds).getDay(), ev=eventsOn(ds);
  const hol=HOL[ds]||(ev.find(e=>e.cat==='Holiday')||{}).title;
  if(wd===0||wd===6)return {k:'weekend',l:'Weekend'};
  if(hol)return {k:'holiday',l:'Holiday · '+hol};
  if(ev.some(e=>e.cat==='Leave'))return {k:'leave',l:'On leave'};
  return {k:'office',l:'Office day'};
}
const WDC={office:'#8FD3FF',holiday:'#A3E635',leave:'#C4B5FD',weekend:'transparent'};
function leavesIn(y){let n=0,d=y+'-01-01';while(d.slice(0,4)===String(y)){if(workDay(d).k==='leave')n++;d=addDays(d,1)}return n}
const wkLbl=ds=>+ds.slice(8)+'/'+ +ds.slice(5,7);
function eventsOn(ds){
  const out=[];
  all('events').forEach(e=>{
    if(!e.date)return;
    if(e.cat==='Leave'&&e.date!==ds&&[0,6].includes(dObj(ds).getDay()))return; // leave spans skip weekends
    if((e.skip||[]).includes(ds))return; // a skipped day, the first one included (skipping the first day did nothing)
    if(e.date===ds)out.push(e);
    else if(e.repeat==='weekly'&&e.date<ds&&(!e.until||ds<=e.until)&&dObj(e.date).getDay()===dObj(ds).getDay()&&!(e.skip||[]).includes(ds))out.push({...e,rec:true});
    else if(e.repeat==='daily'&&e.date<ds&&(!e.until||ds<=e.until)&&!(e.skip||[]).includes(ds))out.push({...e,rec:true});
  });
  if(gymClosed(ds))out.push({id:'gymshut_'+ds,title:'Gym closed',cat:'Gym',auto:true,note:gymClosed(ds)+' Monday'});
  if(HOL[ds])out.push({id:'hol_'+ds,title:HOL[ds],cat:'Holiday',auto:true});
  all('concerts').forEach(c=>{if(c.date===ds)out.push({id:'gig_'+c.id,title:c.artist+(c.venue?' · '+c.venue:''),cat:'Gig',auto:true})});
  const ed=examDates();Object.entries(EXAMS).forEach(([k,x])=>{if(ed[k]===ds)out.push({id:'ex_'+k,title:x.name+' exam',cat:'Exam',auto:true})});
  if(ds===ME.goalDate)out.push({id:'goal',title:'Goal date · '+(ME.goalText||'body goal'),cat:'Gym',auto:true});
  return out.sort((a,b)=>(a.time||'99').localeCompare(b.time||'99'));
}

/* ---------- nav ---------- */
const TABS=[
 ['home','Home','<path d="M3 10l9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/>'],
 ['calendar','Calendar','<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'],
 ['gym','Gym','<path d="M4 9v6M20 9v6M7 6v12M17 6v12M7 12h10"/>'],
 ['exams','Exams','<path d="M3 7l9-4 9 4-9 4-9-4z"/><path d="M7 10v5c0 1.5 2.5 3 5 3s5-1.5 5-3v-5"/>'],
 ['build','Build','<path d="M4 20h16M6 20V9l6-5 6 5v11"/><path d="M10 20v-5h4v5"/>'],
 ['music','Music','<path d="M9 18V5l10-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>']
];
const OLD={focus:'home',cet:'exams',vibes:'music'};
let TAB=(()=>{const h=location.hash.slice(1);if(TABS.some(t=>t[0]===h))return h;let s='home';try{s=localStorage.getItem('preemos:tab')||'home'}catch(e){}s=OLD[s]||s;return TABS.some(t=>t[0]===s)?s:'home'})();
function go(t){TAB=t;try{localStorage.setItem('preemos:tab',t)}catch(e){}if(location.hash.slice(1)!==t)history.replaceState(null,'','#'+t);render();window.scrollTo({top:0})}
addEventListener('hashchange',()=>{const h=location.hash.slice(1);if(TABS.some(t=>t[0]===h)&&h!==TAB){TAB=h;render()}});
function drawNav(){
  $('#nav').innerHTML=TABS.map(([k,l,p])=>`<button data-t="${k}" class="${k===TAB?'on':''}" aria-label="${l}"${k===TAB?' aria-current="page"':''}><svg viewBox="0 0 24 24">${p}</svg><span>${l}</span></button>`).join('');
  $$('#nav button').forEach(b=>b.onclick=()=>go(b.dataset.t));
}

/* ---------- sheet ---------- */
// forms open in a bottom sheet: announce it as a dialog, move focus into it, and give focus back on close
let sheetFrom=null;
function sheet(html,after){
  const s=$('#sheet');if(!s.classList.contains('on'))sheetFrom=document.activeElement;
  $('#sheetIn').innerHTML=html;s.classList.add('on');s.setAttribute('role','dialog');s.setAttribute('aria-modal','true');
  const lbl=$('#sheetIn .chead .lbl');if(lbl)s.setAttribute('aria-label',lbl.textContent.trim());
  s.onclick=e=>{if(e.target.id==='sheet')closeSheet()};after&&after();
  // focus the sheet itself, not its first field: on a phone a focused text field pops the keyboard over the form
  const box=$('#sheetIn');box.tabIndex=-1;try{box.focus({preventScroll:true})}catch(e){}
}
function closeSheet(){const s=$('#sheet');if(!s.classList.contains('on'))return;s.classList.remove('on');if(sheetFrom&&document.contains(sheetFrom))try{sheetFrom.focus({preventScroll:true})}catch(e){}sheetFrom=null}
addEventListener('keydown',e=>{if(e.key==='Escape')closeSheet()});
const sheetHead=(t,cls='v')=>`<div class="chead"><div class="lbl ${cls}" style="font-size:14px">${t}</div><button class="btn sm" onclick="closeSheet()">Close</button></div>`;

/* ---------- charts ---------- */
function bars(vals,labels,color='var(--violet)',floor=0,fmt){
  const mx=Math.max(1,...vals), lo=floor&&vals.length?Math.min(...vals)*0.82:0;
  return `<div class="row" style="align-items:flex-end;gap:5px;height:66px">`+vals.map(v=>{
    const h=Math.max(3,Math.round((v-lo)/Math.max(1,mx-lo)*60));
    return `<div style="flex:1;max-width:46px" title="${esc(fmt?fmt(v):v)}"><div style="width:100%;height:${h}px;border-radius:4px;background:${v?color:'var(--track)'}"></div></div>`}).join('')+`</div>
   <div class="row" style="gap:5px;margin-top:5px">`+labels.map(l=>`<div style="flex:1;max-width:46px;text-align:center;font-size:10.5px" class="hint">${esc(l)}</div>`).join('')+`</div>`;
}
function spark(vals,color='var(--violet2)',h=48){
  const v=vals.filter(x=>x!=null);if(v.length<2)return '<div class="hint">Log at least two entries to see the trend.</div>';
  const mx=Math.max(...v),mn=Math.min(...v),W=300;
  const pts=v.map((x,i)=>[(i/(v.length-1))*W,h-4-((x-mn)/Math.max(.001,mx-mn))*(h-8)]);
  return `<svg viewBox="0 0 ${W} ${h}" preserveAspectRatio="none" style="width:100%;height:${h}px;display:block"><polyline fill="none" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke" points="${pts.map(p=>p.map(n=>n.toFixed(1)).join(',')).join(' ')}"/><circle cx="${pts[pts.length-1][0]}" cy="${pts[pts.length-1][1]}" r="3.5" fill="${color}"/></svg>`;
}
function ring(pct,size=46,color='var(--violet)'){
  const r=(size-5)/2,c=2*Math.PI*r;
  return `<svg class="ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${size/2}" cy="${size/2}" r="${r}" stroke="var(--track)"/><circle cx="${size/2}" cy="${size/2}" r="${r}" stroke="${color}" stroke-dasharray="${c}" stroke-dashoffset="${c*(1-pct)}"/></svg>`;
}
// bright category colours as text: full strength at night, darkened by the light theme's --tx so they stay readable on white
const tx=c=>`color-mix(in srgb,${c} var(--tx,100%),#0b1830)`;
const mchip=m=>`<span class="pill" style="color:${tx(MC[m])};border-color:${MC[m]}55">${MN[m]}</span>`;
