/*
 * Reel Lab store: one state object, saved to localStorage, plus media files (clips, photos,
 * songs) saved to IndexedDB so projects reopen with their footage. Both may be missing or
 * throw (private mode, some sandboxed frames): the app then keeps everything in memory and
 * says so once.
 */
(function () {
  const KEY = 'reellab.v2';
  const uid = () => Math.random().toString(36).slice(2, 10);
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

  const EMPTY = () => ({
    v: 2,
    brain: { name: '', handle: '', niche: '', audience: '', voice: '', offer: '', cta: '', proof: [], pillars: [], avoid: '', followers: '' },
    posts: [],    // ideas and planned posts: {id,title,kind,trial,status,date,time,caption,projectId,versionId,approved,approvedSig,note,created}
    inspo: [],    // {id,url,handle,title,views,likes,comments,mine,added}
    scripts: [],  // {id,title,skeleton,beats:[],hooks:[],cta,mode,from,created}
    hooks: [],    // {id,text,style,source,used,created}
    projects: [], // {id,type:'reel'|'carousel',name,created,updated,thumb,data}
    versions: {}, // projectId -> [{id,name,look,textStyle,hook,order,speed,change,selected,score,why}]
    brands: [],   // {id,name,category,contact,status,notes,draft,approved,updated}
    stats: [],    // {id,title,date,views,likes,comments,saves,shares,kind,hook}
    sorter: {},   // mediaId -> category override
    seen: {},
    goal: 0,      // posts a week to aim for (Home > Posting rhythm); 0 = no goal
  });
  // a partial or hand-edited backup (or an old save) must not crash a page: fill missing parts, keep lists as lists
  function normalize(obj) {
    const e = EMPTY(), s = Object.assign(e, obj && typeof obj === 'object' ? obj : {});
    s.brain = Object.assign(EMPTY().brain, s.brain && typeof s.brain === 'object' ? s.brain : {});
    ['proof', 'pillars'].forEach(k => { if (!Array.isArray(s.brain[k])) s.brain[k] = s.brain[k] ? String(s.brain[k]).split(/\n|,/).map(x => x.trim()).filter(Boolean) : []; });
    ['posts', 'inspo', 'scripts', 'hooks', 'projects', 'brands', 'stats'].forEach(k => { if (!Array.isArray(s[k])) s[k] = []; });
    ['versions', 'sorter', 'seen'].forEach(k => { if (!s[k] || typeof s[k] !== 'object' || Array.isArray(s[k])) s[k] = {}; });
    s.posts = s.posts.filter(p => p && typeof p === 'object').map(p => Object.assign({ id: uid(), title: 'Untitled', kind: 'reel', status: 'idea', date: '', time: '19:00' }, p));
    s.stats = s.stats.filter(x => x && typeof x === 'object');
    return s;
  }

  let state = EMPTY(), persistent = true;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) state = normalize(JSON.parse(raw));
  } catch { persistent = false; }

  let timer = 0;
  const listeners = new Set();
  function save() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      try { localStorage.setItem(KEY, JSON.stringify(state)); }
      catch (e) {
        if (persistent) { persistent = false; window.FP && FP.toast('This browser is not keeping your work (storage is full or blocked). Use Your profile > Download backup.', 7000); }
      }
    }, 150);
    listeners.forEach(fn => { try { fn(); } catch (e) { console.error(e); } });
  }

  /* ---------- media files in IndexedDB ---------- */
  let dbp = null;
  function db() {
    if (dbp) return dbp;
    dbp = new Promise((res) => {
      try {
        const rq = indexedDB.open('reellab-media', 1);
        rq.onupgradeneeded = () => rq.result.createObjectStore('files');
        rq.onsuccess = () => res(rq.result);
        rq.onerror = () => res(null);
      } catch { res(null); }
    });
    return dbp;
  }
  const memFiles = new Map();
  const media = new Map(); // id -> {id,name,type,mime,url,blob,...analysis}
  async function putFile(id, blob, meta) {
    memFiles.set(id, { blob, meta });
    const d = await db(); if (!d) return false;
    return new Promise(res => {
      try {
        const tx = d.transaction('files', 'readwrite');
        tx.objectStore('files').put({ blob, meta }, id);
        tx.oncomplete = () => res(true); tx.onerror = () => res(false); tx.onabort = () => res(false);
      } catch { res(false); }
    });
  }
  async function getFile(id) {
    if (memFiles.has(id)) return memFiles.get(id);
    const d = await db(); if (!d) return null;
    return new Promise(res => {
      try {
        const rq = d.transaction('files').objectStore('files').get(id);
        rq.onsuccess = () => { if (rq.result) memFiles.set(id, rq.result); res(rq.result || null); };
        rq.onerror = () => res(null);
      } catch { res(null); }
    });
  }
  async function delFile(id) {
    memFiles.delete(id); const m = media.get(id); if (m && m.url) URL.revokeObjectURL(m.url); media.delete(id);
    const d = await db(); if (!d) return;
    try { d.transaction('files', 'readwrite').objectStore('files').delete(id); } catch { /* ignore */ }
  }

  /** Add a File/Blob: analyse it once, keep the analysis with the blob. Returns the media record. */
  async function addMedia(file, extra) {
    const id = uid();
    const isAudio = /^audio\//.test(file.type);
    let rec;
    if (isAudio) {
      rec = { id, name: file.name || 'audio', type: 'audio', mime: file.type, duration: 0, added: Date.now() };
    } else {
      const a = await window.ReelAnalyse.analyse(file);
      URL.revokeObjectURL(a.url);
      rec = Object.assign({}, a, { id, mime: file.type, size: file.size, lastModified: file.lastModified || Date.now(), added: Date.now(), path: file.webkitRelativePath || '' });
      delete rec.url;
    }
    Object.assign(rec, extra || {});
    await putFile(id, file, rec);
    rec.url = URL.createObjectURL(file); rec.blob = file;
    media.set(id, rec);
    return rec;
  }
  /** Get a media record with a live object URL, loading it from IndexedDB if needed. */
  async function loadMedia(id) {
    if (media.has(id)) return media.get(id);
    const f = await getFile(id); if (!f) return null;
    const rec = Object.assign({}, f.meta, { url: URL.createObjectURL(f.blob), blob: f.blob });
    media.set(id, rec); return rec;
  }
  async function loadAll(ids) { const out = []; for (const id of ids) { const m = await loadMedia(id); if (m) out.push(m); } return out; }

  window.Store = {
    get state() { return state; },
    get persistent() { return persistent; },
    uid, today, save,
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    reset() { state = EMPTY(); save(); },
    replace(obj) { state = normalize(obj); save(); },
    normalize,
    addMedia, loadMedia, loadAll, delFile, media,
    async mediaPersistent() { return !!(await db()); },
    /** Delete every stored clip, photo and song (used by "Clear everything"). */
    async clearMedia() {
      media.forEach(m => { if (m.url) URL.revokeObjectURL(m.url); }); media.clear(); memFiles.clear();
      const d = await db(); if (!d) return;
      await new Promise(res => { try { const tx = d.transaction('files', 'readwrite'); tx.objectStore('files').clear(); tx.oncomplete = tx.onerror = tx.onabort = () => res(); } catch { res(); } });
    },
  };
})();
