// Headless check of every tab and form, in Edge or Chrome.
//   node tests/qa.mjs            uses js/data.js if present
//   node tests/qa.mjs --sample   hides js/data.js, so the app runs on js/data.example.js (what a fresh clone sees)
//   node tests/qa.mjs --mobile   390 px wide phone viewport
//   node tests/qa.mjs --shots=dir  also saves a screenshot of each tab
// Exits 1 on any script error, a tab that fails to draw, a form that fails to open, or a page wider than the screen.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = n => process.argv.find(a => a === n || a.startsWith(n + '='));
const sample = !!arg('--sample'), mobile = !!arg('--mobile');
const shots = arg('--shots') ? path.resolve(arg('--shots').split('=')[1] || 'shots') : null;
if (shots) fs.mkdirSync(shots, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(root, p);
  if ((sample && p === '/js/data.js') || !f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.on('listening', r));
const port = server.address().port;
const exe = [process.env.BROWSER, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']
  .filter(Boolean).find(p => fs.existsSync(p));
if (!exe) { console.error('No Edge or Chrome found. Set BROWSER to its path.'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'preemos-qa-'));
const dbg = 9600 + Math.floor(Math.random() * 300);
const browser = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-sandbox', '--hide-scrollbars', `--user-data-dir=${profile}`, `--remote-debugging-port=${dbg}`, 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fails = [];
let code = 1;
try {
  let targets;
  for (let i = 0; i < 60 && !targets; i++) { try { targets = await (await fetch(`http://127.0.0.1:${dbg}/json`)).json(); } catch { await sleep(500); } }
  const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  let id = 0; const pend = new Map(); const errs = [];
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.method === 'Runtime.exceptionThrown') errs.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
  });
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }); if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'eval failed'); return r.result.result.value; };
  await send('Runtime.enable');
  const W = mobile ? 390 : 1100;
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: mobile ? 844 : 1300, deviceScaleFactor: 1, mobile });
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/index.html` });
  // outside Claude there is no claude.use, so the app falls back to localStorage straight away
  for (let i = 0; i < 40 && !(await ev('!!document.querySelector("#nav button")').catch(() => false)); i++) await sleep(250);
  await sleep(500);
  const who = await ev('window.PREEM_DATA.ME.name');
  console.log(`data: ${sample ? 'sample (data.example.js)' : 'js/data.js if present'} · name "${who}" · ${mobile ? 'mobile' : 'desktop'}`);

  // some data, so every card draws its full state
  await ev(`(()=>{const t=today();
    put('events','qa1',{title:'Standup',date:addDays(t,-7),time:'13:00',cat:'Work',repeat:'weekly'});
    put('runs','qa1',{date:t,km:5,mins:28,place:'Treadmill (gym)'});
    put('study','qa1',{date:addDays(t,-1),exam:'gmat',section:'Quant',mins:60});
    put('body','b_qa',{date:t,kg:72,waist:84});
    logGym(t);togM('abs');togM('chest');saveGym(t,true);render()})()`);

  for (const tab of ['home', 'calendar', 'gym', 'exams', 'build', 'music']) {
    const r = await ev(`(()=>{go('${tab}');return {broke:document.body.innerText.includes('Something broke'),w:document.documentElement.scrollWidth,len:document.querySelector('#app').innerText.length}})()`);
    const ok = !r.broke && r.w <= W && r.len > 200;
    console.log(`${ok ? 'PASS' : 'FAIL'} tab ${tab}: ${r.len} chars, width ${r.w}`);
    if (!ok) fails.push('tab ' + tab);
    if (shots) { const s = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }); fs.writeFileSync(path.join(shots, tab + (mobile ? '-m' : '') + '.png'), Buffer.from(s.result.data, 'base64')); }
  }
  const forms = ['logGym(today())', 'logRun(today())', 'logStudy(today())', 'addEvent(today())', "editEvent('qa1')", 'addMock()', 'logBody()', 'setGoal()', 'setExamDates()', 'openDay(today())', 'openSettings()', 'projForm()', 'addConcert()', 'addTune()', 'addLeave(today())', "editBucket(all('bucket')[0].id)"];
  for (const f of forms) {
    const txt = await ev(`(()=>{${f};const s=document.querySelector('#sheet.on #sheetIn');const r=s?s.innerText.slice(0,40).replace(/\\s+/g,' '):'';closeSheet();return r})()`).catch(e => 'ERR ' + e.message);
    const ok = txt && !txt.startsWith('ERR');
    console.log(`${ok ? 'PASS' : 'FAIL'} form ${f}: ${txt}`);
    if (!ok) fails.push('form ' + f);
  }
  // gym log is muscles only, saves what was picked; calendar weeks start on Sunday
  const g = await ev(`(()=>{logGym(today());const inputs=document.querySelectorAll('#sheetIn input,#sheetIn textarea').length;closeSheet();const d=day(today());return {inputs,ms:d.muscles.join(',')}})()`);
  const gOk = g.inputs === 0 && g.ms === 'abs,chest';
  console.log(`${gOk ? 'PASS' : 'FAIL'} gym log muscles only: ${g.inputs} inputs, saved ${g.ms}`);
  if (!gOk) fails.push('gym log');
  const cal = await ev(`(()=>{go('calendar');const h=[...document.querySelectorAll('.cal *')].map(e=>e.textContent.trim()).find(x=>/^(Sun|Mon)$/.test(x));return {h,ws:dObj(weekStart(today())).getDay()}})()`);
  const cOk = cal.h === 'Sun' && cal.ws === 0;
  console.log(`${cOk ? 'PASS' : 'FAIL'} weeks start Sunday: header ${cal.h}, weekStart day ${cal.ws}`);
  if (!cOk) fails.push('sunday weeks');
  // syllabus: Notion order, exam filter, ticking a topic
  const sy = await ev(`(()=>{const cnt=()=>{go('exams');return document.querySelector('#syl .pill.g').textContent};EXF='all';const a=cnt();EXF='gmat';const g=cnt();
    const hasGeo=document.querySelector('#syl').innerText.includes('Triangles');const pat=document.querySelector('#syl').innerText.includes('GMAT pattern');
    const first=document.querySelector('#syl details summary').textContent.trim().slice(0,30);
    document.querySelector('#syl details').open=true;document.querySelector('#syl .tick').click();const after=document.querySelector('#syl .pill.g').textContent;
    document.querySelector('#syl .tick').click();EXF='all';render();return {a,g,hasGeo,pat,first,after}})()`);
  const syOk = /^0 of 1\d\d done$/.test(sy.a) && /^0 of \d\d done$/.test(sy.g) && !sy.hasGeo && sy.pat && sy.first.startsWith('1. Quantitative') && sy.after.startsWith('1 of');
  console.log(`${syOk ? 'PASS' : 'FAIL'} syllabus: all "${sy.a}", GMAT "${sy.g}", GMAT shows geometry ${sy.hasGeo}, pattern ${sy.pat}, first "${sy.first}", after tick "${sy.after}"`);
  if (!syOk) fails.push('syllabus');
  // concert ticklist seeded once from data; office / holiday / leave on the calendar
  const mu = await ev(`(()=>{const L=all('bucket');go('music');return {n:L.length,seen:L.filter(x=>x.seen).length,card:document.body.innerText.includes('Concert ticklist')}})()`);
  console.log(`${mu.card && mu.n >= 2 ? 'PASS' : 'FAIL'} concert ticklist: ${mu.seen} of ${mu.n} seen`);
  if (!(mu.card && mu.n >= 2)) fails.push('ticklist');
  const wd = await ev(`(()=>{let d=today();while([0,6].includes(dObj(d).getDay()))d=addDays(d,1);const before=workDay(d).k;
    put('events','qa_leave',{title:'Leave',cat:'Leave',date:d});const after=workDay(d).k;drop('events','qa_leave');
    let s=today();while(dObj(s).getDay()!==6)s=addDays(s,1);return {before,after,sat:workDay(s).k}})()`);
  const wdOk = wd.before === 'office' && wd.after === 'leave' && wd.sat === 'weekend';
  console.log(`${wdOk ? 'PASS' : 'FAIL'} office days: weekday ${wd.before}, with leave ${wd.after}, Saturday ${wd.sat}`);
  if (!wdOk) fails.push('office days');
  // gym shut on the 1st and 3rd Monday: Jan 2027 Mondays are 4, 11, 18, 25
  const gc = await ev(`['2027-01-04','2027-01-11','2027-01-18','2027-01-25','2027-02-01','2027-02-15'].map(d=>eventsOn(d).some(e=>e.title==='Gym closed')?1:0).join('')`);
  console.log(`${gc === '101011' ? 'PASS' : 'FAIL'} gym closed on 1st and 3rd Mondays: ${gc}`);
  if (gc !== '101011') fails.push('gym closed');
  // run form: treadmill asks km, minutes, incline, level; outdoor asks km, time, steps. Study asks minutes only.
  const rf = await ev(`(()=>{const ids=()=>[...document.querySelectorAll('#sheetIn input')].map(i=>i.id).join(',');
    RMODE='tread';logRun(today());const tr=ids();$('#rK').value=3;$('#rM').value=20;$('#rI').value=4;$('#rL').value=7;saveRun('');
    RMODE='out';logRun(today());const out=ids();$('#rK').value=2;$('#rM').value=25;$('#rS').value=3100;saveRun('');
    const rs=all('runs').filter(r=>r.date===today());const t=rs.find(r=>r.incline===4),o=rs.find(r=>r.steps===3100);
    [t,o].forEach(r=>r&&drop('runs',r.id));logStudy(today());const st=ids();closeSheet();render();
    return {tr,out,st,ok:!!(t&&t.level===7&&o&&o.place==='Outdoor')}})()`);
  const rfOk = rf.tr === 'rD,rK,rM,rI,rL' && rf.out === 'rD,rK,rM,rS' && rf.st === 'sD,sT,sM' && rf.ok;
  console.log(`${rfOk ? 'PASS' : 'FAIL'} run and study forms: treadmill [${rf.tr}], outdoor [${rf.out}], study [${rf.st}], saved ${rf.ok}`);
  if (!rfOk) fails.push('run/study forms');
  // Import data merges a backup back in
  const im = await ev(`(async()=>{await importJSON(new File([JSON.stringify({bucket:{bk_qa:{artist:'QA band',seen:false,u:Date.now()+1}}})],'all.json'));const r=one('bucket','bk_qa');drop('bucket','bk_qa');return r?r.artist:''})()`);
  console.log(`${im === 'QA band' ? 'PASS' : 'FAIL'} import data: ${im || 'nothing'}`);
  if (im !== 'QA band') fails.push('import');
  // Export saves a .json file in a normal browser (it used to only copy to the clipboard outside Claude)
  const ex = await ev(`(async()=>{let name='',size=0;const oc=HTMLAnchorElement.prototype.click,ou=URL.createObjectURL;
    URL.createObjectURL=b=>{size=b.size;return 'blob:qa'};HTMLAnchorElement.prototype.click=function(){name=this.download};
    try{await exportJSON()}finally{HTMLAnchorElement.prototype.click=oc;URL.createObjectURL=ou}return {name,size}})()`);
  const exOk = /^preemos-\d{4}-\d\d-\d\d\.json$/.test(ex.name) && ex.size > 100;
  console.log(`${exOk ? 'PASS' : 'FAIL'} export file: ${ex.name || 'none'} (${ex.size} bytes)`);
  if (!exOk) fails.push('export');
  // a missing measurement shows a dash and opens the form; forms are dialogs that give focus back; a new day redraws
  const ux = await ev(`(()=>{const b=one('body','b_qa');drop('body','b_qa');go('home');const cells=[...document.querySelectorAll('.stats [role=button]')];
    const dash=cells.map(c=>c.querySelector('.sv').textContent).join('');cells[0]&&cells[0].click();const s=document.querySelector('#sheet');
    const opened=s.classList.contains('on')&&/Measurements/.test(s.innerText),role=s.getAttribute('role');closeSheet();put('body','b_qa',b);render();
    const btn=document.querySelector('#nav button');btn.focus();openSettings();closeSheet();const back=document.activeElement===btn;
    drawnDay='2000-01-01';dayCheck();return {n:cells.length,dash,opened,role,back,day:drawnDay===today()}})()`);
  const uxOk = ux.n === 2 && ux.dash === '––' && ux.opened && ux.role === 'dialog' && ux.back && ux.day;
  console.log(`${uxOk ? 'PASS' : 'FAIL'} home and sheets: ${ux.n} empty measurement cells "${ux.dash}", opens form ${ux.opened}, sheet role ${ux.role}, focus back ${ux.back}, new day redraws ${ux.day}`);
  if (!uxOk) fails.push('home/sheet ux');
  // Dec 2026 audit: "Skip" skips the day the event was opened from (and the first day can be skipped); a name with an
  // apostrophe can be removed; deleting a project deletes its tasks; saved tracks can be removed; a stray JSON is refused
  const au = await ev(`(async()=>{const t=today(),d2=addDays(t,2);put('events','qa_rep',{title:'Daily',date:t,cat:'Work',repeat:'daily'});
    CALSEL=t;go('home');const btn=[...document.querySelectorAll('#app .ag button.x')].find(b=>b.getAttribute('onclick')==="editEvent('qa_rep','"+d2+"')");
    btn&&btn.click();const sk=[...document.querySelectorAll('#sheetIn button')].find(b=>/^Skip/.test(b.textContent));sk&&sk.click();
    const skipD2=!eventsOn(d2).some(e=>e.id==='qa_rep')&&eventsOn(addDays(t,1)).some(e=>e.id==='qa_rep');
    skipOcc('qa_rep',t);const skipFirst=!eventsOn(t).some(e=>e.id==='qa_rep');drop('events','qa_rep');
    put('bucket','bk_qa2',{artist:"Guns N' Roses",seen:false,times:0,notes:[],o:9999});editBucket('bk_qa2');
    [...document.querySelectorAll('#sheetIn button')].find(b=>b.textContent==='Remove').click();
    const del=[...document.querySelectorAll('#sheetIn button')].find(b=>b.textContent==='Delete');del&&del.click();const apos=!one('bucket','bk_qa2');
    put('projects','qa_p',{name:'QA proj',kind:'Side',status:'Active'});put('tasks','qa_t',{title:'qa task',proj:'qa_p',done:false,c:now()});
    delProject('qa_p');[...document.querySelectorAll('#sheetIn button')].find(b=>b.textContent==='Delete').click();const proj=!one('projects','qa_p')&&!one('tasks','qa_t');
    put('tunes','qa_tu',{title:'QA track',artist:'x',url:'',tag:'Gym'});go('music');const rm=document.querySelector('[aria-label="Remove QA track"]');rm&&rm.click();
    [...document.querySelectorAll('#sheetIn button')].find(b=>b.textContent==='Delete').click();const tune=!one('tunes','qa_tu');
    let msg='';const ot=toast;toast=m=>{msg=m};await importJSON(new File(['{"hello":1}'],'x.json'));toast=ot;
    go('home');return {skipD2,skipFirst,apos,proj,tune,msg}})()`);
  const auOk = au.skipD2 && au.skipFirst && au.apos && au.proj && au.tune && /not a Preem OS export/.test(au.msg);
  console.log(`${auOk ? 'PASS' : 'FAIL'} audit fixes: skip from agenda ${au.skipD2}, skip first day ${au.skipFirst}, remove name with apostrophe ${au.apos}, project delete takes its tasks ${au.proj}, track removed ${au.tune}, stray JSON "${au.msg}"`);
  if (!auOk) fails.push('audit fixes');
  if (errs.length) { fails.push('script errors'); console.log('script errors:\n' + errs.join('\n')); }
  console.log(fails.length ? `\n${fails.length} failed: ${fails.join(', ')}` : '\nall passed');
  code = fails.length ? 1 : 0;
  ws.close();
} finally {
  browser.kill(); server.close();
  setTimeout(() => { try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* browser may hold files */ } process.exit(code); }, 800);
}
