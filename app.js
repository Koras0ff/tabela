'use strict';
// Tabela (linguistic landscape annotator) · runs entirely in the browser; photos are read from the folder you open and never uploaded.
const P = window.LL_PRESETS;
P.projectFile = 'll_project.json';
// libraries that are only needed sometimes are loaded on first use (the offline build has them inline already)
const loadScript = (src, global) => (window[global] ? Promise.resolve() : new Promise((res, rej) => {
  const s = document.createElement('script'); s.src = src; s.onload = () => res(); s.onerror = () => rej(new Error('could not load ' + src)); document.head.append(s);
}));
const needXLSX = () => loadScript('vendor/xlsx.full.min.js', 'XLSX');
const needHEIC = () => loadScript('vendor/heic2any.min.js', 'heic2any');
const urlStarter = (() => { let k = window.LL_STARTER || null; try { k = new URLSearchParams(location.search).get('config') || k; } catch (e) { } return k && P.starters[k] ? k : null; })();

// ───────────────────────── utils ─────────────────────────
// optional parts of the interface are written as `cond ? el(...) : null`: never show those as the text "null"
for (const proto of [Element.prototype, DocumentFragment.prototype]) for (const m of ['append', 'prepend', 'replaceChildren']) {
  const orig = proto[m]; proto[m] = function (...a) { return orig.apply(this, a.filter(x => x != null && x !== false)); };
}
const $ = (s, r = document) => r.querySelector(s);
const clone = o => JSON.parse(JSON.stringify(o));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const slug = s => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';
const uniqueKey = (base, used) => { let k = base, n = 2; while (used.includes(k)) k = base + '-' + n++; return k; };
const baseName = p => p.split('/').pop();
const IMG = /\.(jpe?g|png|webp|hei[cf])$/i, HEIC = /\.hei[cf]$/i;
const stemOf = p => p.replace(/\.[^.]+$/, '').toLowerCase();
const SKIP = new Set(['node_modules', '__pycache__', '$RECYCLE.BIN', 'System Volume Information']);
const MAX_DEPTH = 20;
function el(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(k));
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v; else if (k === 'html') e.innerHTML = v;
    else if (k === 'value') e.value = v; else if (k === 'checked') e.checked = !!v;
    else if (k.startsWith('on')) e[k] = v; else e.setAttribute(k, v === true ? '' : v);
  }
  return e;
}
const svgEl = (tag, a) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in a) e.setAttribute(k, a[k]); return e; };
const cyrb53 = (str, seed = 0) => {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0, ch; i < str.length; i++) { ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507); h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507); h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
};
function download(name, data, type) {
  const a = el('a', { href: URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type })), download: name });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const b64 = u8 => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

// ───────────────────────── config & id ─────────────────────────
const starterOf = k => P.starters[k] || P.starters[P.defaultStarter];
let curStarter = null;          // the starter config of the open project (for "reset to defaults")
// How linguality is counted (Settings → Languages · scripts). The same rule is used by ll_project.py.
const LING_DEFAULT = { und: false, intl: true, blend: 'split' };       // Und not counted, International counted, "Russian-Kyrgyz" = two languages
const lingRule = () => ({ ...LING_DEFAULT, ...((S && S.config && S.config.linguality) || {}) });
function defaultConfig(starter) {
  const st = starterOf(starter || curStarter);
  const taxonomies = P.defaultTaxonomies.map(k => clone(P.library.find(t => t.key === k))).filter(Boolean);
  const used = [];
  const pairs = st.pairs.map(([language, script]) => { const key = uniqueKey(slug(language + '-' + script), used); used.push(key); return { key, language, script }; });
  return { actorsEnabled: false, taxonomies, pairs, languages: [...st.languages], scripts: [...st.scripts], linguality: { ...LING_DEFAULT } };      // actors: switch on in Settings → Actors
}
// The Config ID says "same taxonomy": the taxonomies used, their labels and sub-labels, single / multiple choice,
// sign or actor level, and actors on / off. It ignores everything that does not change what can be recorded:
// descriptions, "required", the quick-language buttons, the language / script suggestion lists and the display order.
// tools/ll_project.py computes exactly the same number (keep the two in step).
function configId(c) {
  const byKey = (a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const canon = {
    a: !!c.actorsEnabled,
    t: [...(c.taxonomies || [])].sort(byKey).map(t => [t.key, t.name, t.level || 'sign', t.select || 'single', !!t.hier,
      [...(t.values || [])].sort(byKey).map(v => [v.key, v.label, v.parent || ''])]),
  };
  return String(cyrb53(JSON.stringify(canon)) % 1e10).padStart(10, '0');
}
const fmtId = id => String(id).replace(/^(\d{4})(\d{4})(\d{2})$/, '$1-$2-$3');
// A team setup: the taxonomy everybody shares (kept in the project, so it always knows what it should match).
const teamSnapshot = c => ({ id: configId(c), actorsEnabled: !!c.actorsEnabled, taxonomies: clone(c.taxonomies) });
const taxLocked = () => !!(S.team && S.team.locked);
const tax = key => S.config.taxonomies.find(t => t.key === key);
const effLevel = t => (S.config.actorsEnabled ? t.level : 'sign');
const valLabel = (t, k) => (t.values.find(v => v.key === k) || {}).label;

// ───────────────────────── state ─────────────────────────
const newProjectId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
function newProject(config) {
  return { schemaVersion: 1, projectId: newProjectId(), config: config || defaultConfig(), photos: {}, appearances: [], blurs: [], signs: {}, actors: {},
    counters: { s: 0, a: 0, p: 0, k: 0 }, savedAt: null, annotator: '' };
}
let S = newProject();
let META = {};            // path -> {width,height,exif}
let FILES = [];           // [{path}]
let cur = -1, curPath = null, natW = 0, natH = 0;
let SEL = [];             // [{id}] ids start with p (sign box) or k (blur box)
let tool = 'select', filter = 'all';
let view = { k: 1, k0: 1, tx: 0, ty: 0 };

const newId = c => { S.counters[c] = (S.counters[c] || 0) + 1; return c + S.counters[c]; };
// index of boxes by photo and by sign; rebuilt lazily whenever the list of boxes changes (thousands of photos stay fast)
let IDX = null;
const invalidate = () => { IDX = null; };
function index() {
  if (IDX && IDX.src === S.appearances && IDX.len === S.appearances.length) return IDX;
  const byPhoto = new Map(), bySign = new Map();
  for (const a of S.appearances) {
    let p = byPhoto.get(a.photo); if (!p) byPhoto.set(a.photo, p = []); p.push(a);
    let s = bySign.get(a.signId); if (!s) bySign.set(a.signId, s = []); s.push(a);
  }
  return (IDX = { src: S.appearances, len: S.appearances.length, byPhoto, bySign });
}
const appsIn = path => index().byPhoto.get(path) || [];
const appsOfSign = sid => index().bySign.get(sid) || [];
const blursIn = path => S.blurs.filter(b => b.photo === path);
const objById = id => (id[0] === 'k' ? S.blurs : S.appearances).find(o => o.id === id);
const num = id => parseInt(id.slice(1), 10);
function status(path) {
  const p = S.photos[path];
  if (p && p.excluded) return 'excluded';
  const n = appsIn(path).length;
  return n ? (p && p.done ? 'done' : 'progress') : 'todo';
}

// ───────────────────────── interface state ─────────────────────────
let loading = false, loadErr = false, peek = false, stickyNow = false, fileMtime = null;
const flashIds = new Set(), taxOpen = {};

// ───────────────────────── undo / redo ─────────────────────────
// A snapshot keeps one JSON string per box / sign / actor / photo and re-uses the strings of unchanged items,
// so 200 undo steps stay small even with thousands of signs.
let undoSt = [], redoSt = [], snapCur = null;
function takeSnap(prev) {
  const mk = (pairs, old) => { const o = {}; for (const [k, v] of pairs) { const s = JSON.stringify(v); o[k] = old && old[k] === s ? old[k] : s; } return o; };
  return { a: mk(S.appearances.map(x => [x.id, x]), prev && prev.a), b: mk(S.blurs.map(x => [x.id, x]), prev && prev.b), s: mk(Object.entries(S.signs), prev && prev.s),
    c: mk(Object.entries(S.actors), prev && prev.c), p: mk(Object.entries(S.photos), prev && prev.p), n: JSON.stringify(S.counters) };
}
const sameSnap = (x, y) => x.n === y.n && 'abscp'.split('').every(k => { const ax = Object.keys(x[k]), ay = Object.keys(y[k]); return ax.length === ay.length && ax.every(i => x[k][i] === y[k][i]); });
function resetUndo() { undoSt = []; redoSt = []; snapCur = takeSnap(null); updUndo(); }
function commit(noPanel) {
  if (!snapCur) snapCur = takeSnap(null);
  if (readOnly) {               // view-only tab: undo whatever was just changed
    applySnap(snapCur); invalidate(); SEL = SEL.filter(x => objById(x.id)); refresh();
    toast('Changes are not kept here: the project is open in another tab or window.'); return;
  }
  const s = takeSnap(snapCur);
  if (!sameSnap(s, snapCur)) { undoSt.push(snapCur); if (undoSt.length > 200) undoSt.shift(); snapCur = s; redoSt = []; markDirty(); }
  refresh(noPanel);
}
function applySnap(sn) {
  const arr = m => Object.values(m).map(x => JSON.parse(x)), obj = m => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, JSON.parse(v)]));
  S.appearances = arr(sn.a); S.blurs = arr(sn.b); S.signs = obj(sn.s); S.actors = obj(sn.c); S.photos = obj(sn.p); S.counters = JSON.parse(sn.n);
  for (const [p, v] of Object.entries(S.photos)) if (!v.excluded && !(META[p] && META[p].exif)) ensureMeta(p);
}
// which photo / boxes did an undo or redo touch?
function whereChanged(x, y) {
  const ids = new Set(), photos = new Set(), signs = new Set();
  const diff = k => { const out = []; for (const id of new Set([...Object.keys(x[k]), ...Object.keys(y[k])])) if (x[k][id] !== y[k][id]) out.push(id); return out; };
  const photoOf = id => { const s = y.a[id] || x.a[id] || y.b[id] || x.b[id]; return s ? JSON.parse(s).photo : null; };
  for (const id of [...diff('a'), ...diff('b')]) { ids.add(id); const ph = photoOf(id); if (ph) photos.add(ph); }
  for (const id of diff('s')) signs.add(id);
  for (const id of diff('c')) for (const [sid, s] of Object.entries(S.signs)) if (s.actorId === id) signs.add(sid);
  for (const p of diff('p')) photos.add(p);
  if (signs.size) for (const a of S.appearances) if (signs.has(a.signId)) { ids.add(a.id); photos.add(a.photo); }
  return { ids: [...ids], photos: [...photos] };
}
async function stepHistory(dir) {
  const st = dir === 'undo' ? undoSt : redoSt, other = dir === 'undo' ? redoSt : undoSt;
  if (!st.length || loading) return;
  const from = snapCur; other.push(from); snapCur = st.pop(); applySnap(snapCur);
  const w = whereChanged(from, snapCur);
  markDirty();
  const target = w.photos.includes(curPath) ? curPath : w.photos.find(p => FILES.some(f => f.path === p));
  if (target && target !== curPath) await showPhoto(FILES.findIndex(f => f.path === target));     // jump to the photo that changed
  SEL = w.ids.filter(id => objById(id)).slice(0, 1).map(id => ({ id }));
  flash(w.ids); refresh();
  toast((dir === 'undo' ? 'Undid' : 'Redid') + ' a change' + (target ? ' on ' + baseName(target).trim() : ''));
}
const undo = () => stepHistory('undo'), redo = () => stepHistory('redo');
function updUndo() { $('#b-undo').disabled = !undoSt.length; $('#b-redo').disabled = !redoSt.length; }
function flash(ids) { flashIds.clear(); ids.forEach(i => flashIds.add(i)); renderOverlay(); setTimeout(() => { flashIds.clear(); renderOverlay(); }, 1200); }
let toastT = 0;
function toast(msg, ms) { const t = $('#toast'); t.textContent = msg; t.style.display = 'block'; clearTimeout(toastT); toastT = setTimeout(() => { t.style.display = 'none'; }, ms || 2800); }

// ───────────────────────── data operations ─────────────────────────
function ensureActor(sid) {
  if (!S.config.actorsEnabled) return;
  const s = S.signs[sid];
  if (s.actorId && S.actors[s.actorId]) return;
  const aid = newId('a'); S.actors[aid] = { labels: {} }; s.actorId = aid;
}
function ensureActors() { for (const sid in S.signs) ensureActor(sid); }
function gcActor(aid) { if (aid && !Object.values(S.signs).some(s => s.actorId === aid)) delete S.actors[aid]; }
function addSign(path, box) {
  const sid = newId('s'), pid = newId('p');
  S.signs[sid] = { actorId: null, primaryAppearanceId: pid, pairs: [], labels: {}, annotator: S.annotator || null };
  S.appearances.push({ id: pid, photo: path, signId: sid, box });
  ensureActor(sid);
  return pid;
}
function dropFromSign(a) {      // after an appearance left its sign
  const s = S.signs[a.signId]; if (!s) return;
  const rest = S.appearances.filter(x => x.signId === a.signId && x.id !== a.id);      // (direct scan: called while boxes are changing)
  if (!rest.length) { delete S.signs[a.signId]; gcActor(s.actorId); }
  else if (s.primaryAppearanceId === a.id) s.primaryAppearanceId = rest[0].id;
}
function removeObj(id) {
  if (id[0] === 'k') { S.blurs = S.blurs.filter(b => b.id !== id); return; }
  const a = S.appearances.find(x => x.id === id); if (!a) return;
  S.appearances = S.appearances.filter(x => x.id !== id);
  dropFromSign({ ...a, id });
}
function linkTo(pid, sid) {
  const a = objById(pid); if (!a || a.signId === sid) return;
  const old = a.signId;
  a.signId = sid; invalidate();
  dropFromSign({ id: pid, signId: old });
}
function detach(pid) {
  const a = objById(pid), old = a.signId;
  if (S.appearances.filter(x => x.signId === old).length < 2) return;
  const sid = newId('s');
  S.signs[sid] = { actorId: null, primaryAppearanceId: pid, pairs: [], labels: {}, annotator: (S.signs[old] || {}).annotator || S.annotator || null };
  dropFromSign({ id: pid, signId: old });
  a.signId = sid; invalidate(); ensureActor(sid);
}
function assignActor(sids, aid) {
  if (aid === 'new') { aid = newId('a'); S.actors[aid] = { labels: {} }; }
  for (const sid of sids) { const old = S.signs[sid].actorId; S.signs[sid].actorId = aid; if (old !== aid) gcActor(old); }
}
function holder(sid, t) {
  const s = S.signs[sid];
  return effLevel(t) === 'actor' && s.actorId && S.actors[s.actorId] ? S.actors[s.actorId].labels : s.labels;
}
function toggleVal(t, h, key) {
  let cur = h[t.key] || [], next;
  const v = t.values.find(x => x.key === key);
  if (t.hier) {
    if (cur.includes(key)) { const kids = t.values.filter(x => x.parent === key).map(x => x.key); next = cur.filter(x => x !== key && !kids.includes(x)); }
    else { next = [...cur, key]; if (v && v.parent && !next.includes(v.parent)) next.push(v.parent); }
  } else if (t.select === 'single') next = cur[0] === key ? [] : [key];
  else next = cur.includes(key) ? cur.filter(x => x !== key) : [...cur, key];
  if (next.length) h[t.key] = next; else delete h[t.key];
}
function pruneLabels() {
  const clean = h => { for (const k of Object.keys(h)) { const t = tax(k); if (!t) { delete h[k]; continue; }
    h[k] = h[k].filter(x => t.values.some(v => v.key === x)); if (!h[k].length) delete h[k]; } };
  for (const s of Object.values(S.signs)) { clean(s.labels); }
  for (const a of Object.values(S.actors)) clean(a.labels);
}
function excludePhoto(path) {
  for (const a of appsIn(path)) removeObj(a.id);
  S.blurs = S.blurs.filter(b => b.photo !== path);
  S.photos[path] = { excluded: true };
}

// ───────────────────────── geometry ─────────────────────────
const rad = d => d * Math.PI / 180;
const normAng = a => { a = ((a + 180) % 360 + 360) % 360 - 180; return Math.round(a * 100) / 100; };
function corners(b) {
  const c = Math.cos(rad(b.angle)), s = Math.sin(rad(b.angle));
  return [[-b.w / 2, -b.h / 2], [b.w / 2, -b.h / 2], [b.w / 2, b.h / 2], [-b.w / 2, b.h / 2]]
    .map(([x, y]) => [b.cx + x * c - y * s, b.cy + x * s + y * c]);
}
function resizeBox(b0, hx, hy, p) {
  const c = Math.cos(rad(b0.angle)), s = Math.sin(rad(b0.angle)), MIN = 8;
  const dx = p.x - b0.cx, dy = p.y - b0.cy;
  const lx = dx * c + dy * s, ly = -dx * s + dy * c;
  let x1 = -b0.w / 2, x2 = b0.w / 2, y1 = -b0.h / 2, y2 = b0.h / 2;
  if (hx === 1) x2 = Math.max(lx, x1 + MIN); else if (hx === -1) x1 = Math.min(lx, x2 - MIN);
  if (hy === 1) y2 = Math.max(ly, y1 + MIN); else if (hy === -1) y1 = Math.min(ly, y2 - MIN);
  const sx = (x1 + x2) / 2, sy = (y1 + y2) / 2;
  return { cx: b0.cx + sx * c - sy * s, cy: b0.cy + sx * s + sy * c, w: x2 - x1, h: y2 - y1, angle: b0.angle };
}

// ───────────────────────── preferences (this browser only) ─────────────────────────
const prefs = { wheel: /Mac/i.test(navigator.platform || '') ? 'pan' : 'zoom', sticky: false, hideLeft: false, hideRight: false, order: 'location' };
try { Object.assign(prefs, JSON.parse(localStorage.getItem('ll_prefs') || '{}')); } catch (e) { }
const savePrefs = () => { try { localStorage.setItem('ll_prefs', JSON.stringify(prefs)); } catch (e) { } };
const applyPanels = () => { $('#main').classList.toggle('hide-left', !!prefs.hideLeft); $('#main').classList.toggle('hide-right', !!prefs.hideRight); };

// ───────────────────────── folder access ─────────────────────────
// Two ways to read a folder:
//  'fs'    Chrome / Edge / Opera / Brave: the folder is opened for reading AND writing, ll_project.json is saved into it.
//  'files' Firefox / Safari: the folder is read through a file input (read-only). Progress is kept in this browser and
//          "Save project file" downloads ll_project.json, which you put into the folder yourself.
const FSX = { mode: null, root: null, name: '', all: new Map(), files: new Map(), twins: [], deep: 0, projFile: null };
const canWriteFolders = !!window.showDirectoryPicker;
const idb = {
  db: null,
  open() { return this.db ? Promise.resolve(this.db) : new Promise((res, rej) => {
    const r = indexedDB.open('ll_annotator', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(this.db = r.result); r.onerror = () => rej(r.error); }); },
  async get(k) { const d = await this.open(); return new Promise(res => { const q = d.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(undefined); }); },
  async set(k, v) { const d = await this.open(); return new Promise(res => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = () => res(); t.onerror = () => res(); }); },
  async del(k) { const d = await this.open(); return new Promise(res => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').delete(k); t.oncomplete = () => res(); t.onerror = () => res(); }); },
  async keys() { const d = await this.open(); return new Promise(res => { const q = d.transaction('kv').objectStore('kv').getAllKeys(); q.onsuccess = () => res(q.result || []); q.onerror = () => res([]); }); },
};
const dirOf = p => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true });
function hideTwins() {          // IMG_1.heic next to IMG_1.jpg: use the JPG only
  FSX.twins = [];
  const plain = new Set([...FSX.all.keys()].filter(p => !HEIC.test(p)).map(stemOf));
  for (const p of [...FSX.all.keys()]) if (HEIC.test(p) && plain.has(stemOf(p))) { FSX.twins.push(p); FSX.all.delete(p); }
}
function closeCurrent() {        // before another folder is opened: nothing may be saved into the wrong place
  clearTimeout(saveT); clearTimeout(retryT); dirty = false; saving = false; exifTok++;
  dropLock(); readOnly = false; saveFailed = false; hideBar(); FSX.mode = null;
}
async function adoptDir(h) {             // Chrome & co: a folder handle with write access
  closeCurrent();
  const all = new Map(), subs = []; let deep = 0;
  $('#l-note').textContent = 'Looking for photos…';
  async function walk(dir, prefix, depth) {
    for await (const [name, ent] of dir.entries()) {
      if (name.startsWith('.')) continue;
      if (ent.kind === 'file') {
        if (IMG.test(name)) all.set(prefix + name, ent);
        else if (name === P.projectFile && depth > 0) subs.push({ path: prefix.slice(0, -1), handle: dir, read: async () => (await ent.getFile()).text() });
      }
      else if (SKIP.has(name) || name === BK_DIR) continue;
      else if (depth < MAX_DEPTH) await walk(ent, prefix + name + '/', depth + 1);
      else deep++;
    }
  }
  await walk(h, '', 0);
  let txt = null, mtime = null;
  try { const f = await (await h.getFileHandle(P.projectFile)).getFile(); txt = await f.text(); mtime = f.lastModified; } catch (e) { }
  Object.assign(FSX, { mode: 'fs', root: h, name: h.name, all, deep, projFile: null, subs });
  hideTwins();
  idb.set('lastHandle', h).catch(() => { });
  await startSession(txt, mtime);
}
async function adoptFileList(list, sub) {     // Firefox / Safari: files picked with <input webkitdirectory>, read-only
  const files = [...list]; if (!files.length) return;
  closeCurrent();
  const all = new Map(), subs = []; let projFile = null;
  const top = (files[0].webkitRelativePath || files[0].name).split('/')[0] || 'photos';
  for (const f of files) {
    let parts = (f.webkitRelativePath || f.name).split('/').slice(1);       // drop the top folder's own name
    if (sub) { const sp = sub.split('/'); if (parts.slice(0, sp.length).join('/') !== sub) continue; parts = parts.slice(sp.length); }
    const rel = parts.join('/');
    if (!rel || parts.some(x => x.startsWith('.')) || parts.slice(0, -1).some(x => SKIP.has(x) || x === BK_DIR)) continue;
    if (rel === P.projectFile) { projFile = f; continue; }
    if (parts[parts.length - 1] === P.projectFile) { subs.push({ path: parts.slice(0, -1).join('/'), files, read: () => f.text() }); continue; }
    if (IMG.test(rel)) all.set(rel, { getFile: async () => f });
  }
  Object.assign(FSX, { mode: 'files', root: null, name: sub ? sub.split('/').pop() : top, all, deep: 0, projFile, subs });
  hideTwins();
  const txt = projFile ? await projFile.text() : null;
  await startSession(txt, null);
}
// If photos sit in several folders (Tbilisi/K Cluster 1, Kutaisi/K Cluster 9 ...), ask once which ones to annotate; the answer is kept in the project file.
function chooseImageDirs(saved, force) {
  const counts = new Map(); for (const p of FSX.all.keys()) counts.set(dirOf(p), (counts.get(dirOf(p)) || 0) + 1);
  const all = [...counts.keys()].sort(natural);
  if (!force) {
    if (all.length <= 1) return Promise.resolve(undefined);
    if (saved) { const ok = saved.includes('*') ? ['*'] : saved.filter(d => counts.has(d)); if (ok.length) return Promise.resolve(ok); }
  }
  return new Promise(res => {
    const d = $('#dlg-dirs'), sel = new Set(saved && !saved.includes('*') ? saved.filter(x => counts.has(x)) : all);          // first time: everything ticked
    let choice = null;
    const groups = new Map(); for (const dir of all) { const g = dir.split('/')[0]; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(dir); }
    const filt = el('input', { placeholder: 'Filter folders…', style: 'flex:1;min-width:120px', oninput: () => draw() }), list = el('div', { style: 'max-height:52vh;overflow:auto;margin-top:6px' });
    const ok = el('button', { class: 'btn ok', id: 'dirs-ok', onclick: () => { choice = sel.size === all.length ? ['*'] : [...sel].sort(natural); d.close(); } }, 'Use these folders');
    const n = dirs => dirs.reduce((a, x) => a + counts.get(x), 0);
    function draw() {
      const q = filt.value.trim().toLowerCase(); list.replaceChildren();
      for (const [g, dirs] of groups) {
        const shown = dirs.filter(x => !q || x.toLowerCase().includes(q)); if (!shown.length) continue;
        const on = dirs.filter(x => sel.has(x)).length;
        const head = el('input', { type: 'checkbox', 'data-group': g, checked: on === dirs.length, onchange: ev => { for (const x of dirs) ev.target.checked ? sel.add(x) : sel.delete(x); draw(); } });
        head.indeterminate = on > 0 && on < dirs.length;
        list.append(el('label', { class: 'row', style: 'margin-top:8px;font-weight:600' }, head, `${g || '(photos in the top folder)'} · ${n(dirs)} photos`));
        if (dirs.length === 1 && dirs[0] === g) continue;                                                  // a folder with photos directly in it
        for (const x of shown) list.append(el('label', { class: 'row', style: 'margin-left:22px' }, el('input', { type: 'checkbox', 'data-dir': x, checked: sel.has(x),
          onchange: ev => { ev.target.checked ? sel.add(x) : sel.delete(x); draw(); } }), `${x === g ? '(photos directly in this folder)' : x.slice(g.length + 1)} · ${counts.get(x)}`));
      }
      ok.disabled = !sel.size; ok.textContent = `Use these folders (${n([...sel])} photos)`;
    }
    d.replaceChildren(el('div', { class: 'dhead' }, el('b', {}, 'Which photo folders do you want to annotate?')),
      el('div', { class: 'dbody', style: 'width:560px' }, el('p', { class: 'muted small' }, 'Tick the folders you want to annotate. You can change this later in Settings → Project.'),
        el('div', { class: 'row' }, filt, el('button', { class: 'btn', id: 'dirs-all', onclick: () => { all.forEach(x => sel.add(x)); draw(); } }, 'All'), el('button', { class: 'btn', id: 'dirs-none', onclick: () => { sel.clear(); draw(); } }, 'None')),
        list, el('div', { class: 'row', style: 'margin-top:10px' }, ok)));
    d.addEventListener('close', () => res(choice || (saved && !saved.includes('*') ? saved.filter(x => counts.has(x)) : ['*'])), { once: true }); draw(); d.showModal();
  });
}
const applyImageDirs = dirs => { FSX.files = new Map([...FSX.all].filter(([p]) => !dirs || dirs.includes('*') || dirs.includes(dirOf(p)))); };

// ── which saved copy in this browser belongs to the opened folder? ──
// Every project has a projectId (stored in ll_project.json). The browser copy is kept under that id, so two
// different folders that happen to have the same name (for example "photos") never mix.
const cacheKey = id => 'proj:' + id;
function overlap(cp) {          // share of the folder's photos that the cached project knows
  if (!FSX.all.size) return 0;
  const known = cp.photos || {}; let n = 0;
  for (const p of FSX.all.keys()) if (p in known) n++;
  return n / FSX.all.size;
}
async function findCache(fp) {
  try {
    if (fp && fp.projectId) return (await idb.get(cacheKey(fp.projectId))) || null;
    const keys = (await idb.keys()).filter(k => typeof k === 'string' && k.startsWith('proj:'));
    for (const k of keys) {                     // same folder (Chrome remembers folder handles)
      if (FSX.mode !== 'fs') break;
      const h = await idb.get('handle:' + k.slice(5));
      try { if (h && await h.isSameEntry(FSX.root)) { const c = await idb.get(k); if (c && (overlap(c) >= 0.3 || !FSX.all.size)) return c; } } catch (e) { }
    }
    let best = null, bo = 0;                    // otherwise: same folder name and mostly the same photos
    for (const k of keys) {
      const c = await idb.get(k); if (!c || c.folderName !== FSX.name && k !== 'proj:' + FSX.name) continue;
      if (fp && c.projectId) continue;          // the file has no id but this copy belongs to another project
      const o = overlap(c); if (o > bo) { bo = o; best = c; }
    }
    return bo >= 0.5 ? best : null;
  } catch (e) { return null; }
}
const strip = o => JSON.stringify({ ...o, savedAt: null, folderName: null });
function chooseStarter() {
  return new Promise(res => {
    const d = $('#dlg-starter'); let pick = urlStarter || (() => { try { return localStorage.getItem('ll_starter'); } catch (e) { return null; } })() || P.defaultStarter;
    if (!P.starters[pick]) pick = P.defaultStarter;
    const rows = Object.entries(P.starters).map(([k, st]) => el('label', { class: 'starter' },
      el('input', { type: 'radio', name: 'starter', value: k, checked: k === pick, onchange: () => { pick = k; } }),
      el('div', {}, el('b', {}, st.title), el('div', { class: 'small muted' }, st.note || ''))));
    let done = false;
    const go = () => { done = true; try { localStorage.setItem('ll_starter', pick); } catch (e) { } d.close(); };
    d.replaceChildren(el('div', { class: 'dhead' }, el('b', {}, 'New project')),
      el('div', { class: 'dbody', style: 'width:520px' },
        el('p', {}, `“${FSX.name}” has no project yet. Choose which language buttons and labels to start with. You can change everything later in Settings, or load a colleague’s setup there.`),
        rows, el('div', { class: 'row', style: 'margin-top:12px' }, el('button', { class: 'btn primary', id: 'starter-ok', onclick: go }, 'Start annotating'))));
    d.addEventListener('close', () => res(done ? pick : (pick || P.defaultStarter)), { once: true }); d.showModal();
  });
}
async function startSession(fileText, mtime) {
  let fp = null, fromBackup = false;
  if (fileText) {
    try { fp = JSON.parse(fileText); }
    catch (e) {           // a damaged project file: offer the newest backup instead of starting from nothing
      const bks = await listBackups();
      if (bks.length) {
        const v = await ask('The project file is damaged', el('p', {}, `The file ${P.projectFile} in “${FSX.name}” is damaged and cannot be opened. The newest backup is from ${fmtWhen(bks[0].when)} (${bks[0].signs} signs, ${bks[0].done} photos finished).`),
          [{ label: 'Continue from the newest backup', cls: 'primary', value: 'bk', id: 'damaged-bk' }, { label: 'Cancel', value: null }]);
        if (v !== 'bk') return abortOpen();
        try { fp = await readBackup(bks[0]); fromBackup = true; } catch (e2) { }
      } else alert('The file ' + P.projectFile + ' is damaged and there is no backup. The tool starts without it.');
    }
  }
  if (!fp && FSX.subs && FSX.subs.length) {                       // opened the folder ABOVE the project folder
    const r = await askSubProject(FSX.subs);
    if (r === 'cancel') return abortOpen();
    if (r !== 'new') { if (FSX.mode === 'fs') return adoptDir(r.handle); return adoptFileList(r.files, r.path); }
  }
  const cp = await findCache(fp);
  let use = fp, other = null;
  if (fp && cp && (cp.savedAt || '') > (fp.savedAt || '') && strip(cp) !== strip(fp)) {
    const v = await chooseVersion('Two versions of this project', `This browser has a newer version of the project than the file ${P.projectFile} in “${FSX.name}”. Maybe the file could not be saved last time, or it was replaced by an older copy. Which one do you want to continue with?`,
      { label: 'Version in this browser', o: cp }, { label: 'File in the folder', o: fp });
    use = v === 'a' ? cp : fp; other = v === 'a' ? fp : cp;
  } else if (!fp && cp) use = cp;
  if (!use) {                                                   // opened a SUB-folder of a known project?
    const par = await findParentProject();
    if (par) { const r = await askParent(par); if (r === 'done') return; if (r !== 'new') { abortOpen(); if (r === 'pick') openFolder(); return; } }
  }
  META = {};
  if (use) { S = adoptProject(use); curStarter = S.starter || null; }
  else { const st = await chooseStarter(); curStarter = st; S = newProject(defaultConfig(st)); S.starter = st; }
  if (!S.projectId) S.projectId = newProjectId();
  invalidate(); fileMtime = mtime; resetUndo();
  wroteFile = fileText != null; saveFailed = false; readOnly = false; hideBar();
  if (!(await claimProject(S.projectId))) setReadOnly(S.projectId);
  if (FSX.mode === 'fs') idb.set('handle:' + S.projectId, FSX.root).catch(() => { });
  if (other) await writeBackup('other-version', other);
  const dirs = await chooseImageDirs(S.imageDirs, false);
  const asked = dirs !== undefined && JSON.stringify(dirs) !== JSON.stringify(S.imageDirs);
  if (dirs !== undefined) S.imageDirs = dirs;
  applyImageDirs(S.imageDirs);
  fileSavedAt = fp ? fp.savedAt : null; downloadedAt = null; changedSinceDownload = FSX.mode === 'files' && !fp && hasWork(); updSaveFileBtn();
  await loadFiles();
  if (asked || !fp || use === cp || fromBackup) markDirty();
  else if (fp && !fp.projectId && FSX.mode === 'fs' && !readOnly) markDirty();      // a file from an older version: save it once in the current format (contents unchanged)
  if (S.upgraded) { delete S.upgraded; markDirty(); toast('The Concept list now has sub-concepts.'); }
  $('#proj').textContent = FSX.name; $('#proj').title = FSX.mode === 'fs' ? 'Saving into this folder' : 'This browser cannot save into the folder; your work is kept in the browser';
  document.title = FSX.name + ' · Tabela';
  showSaveStatus(); window.LL.ready = true;
  const notes = [];
  if (FSX.twins.length) notes.push(`${FSX.twins.length} iPhone photo${FSX.twins.length > 1 ? 's are' : ' is'} not shown because a JPG copy with the same name is there.`);
  if (FSX.deep) notes.push(`${FSX.deep} folder${FSX.deep > 1 ? 's' : ''} deeper than ${MAX_DEPTH} levels ${FSX.deep > 1 ? 'were' : 'was'} skipped.`);
  if (!FSX.all.size) notes.push('There are no photos in this folder (JPG, PNG, WebP or iPhone photos).');
  if (FSX.mode === 'files') notes.push('This browser cannot save into your folder. Click “Save project file” from time to time and put the downloaded ll_project.json into the photo folder.');
  if (notes.length) toast(notes.join(' '), 7000);
  if (!readOnly) await initBackups();
  await checkMissing();
  await askAnnotator();
}
let exifTok = 0;
async function loadFiles() {
  const byName = [...FSX.files.keys()].sort(natural);
  const known = p => (S.photos[p] || {}).excluded || (META[p] && META[p].exif);
  const allKnown = byName.every(known);
  FILES = (prefs.order === 'location' && allKnown ? orderByCloseness(byName) : byName).map(path => ({ path }));
  $('#landing').style.display = 'none'; $('#l-note').textContent = '';
  cur = -1; curPath = null; SEL = []; natW = natH = 0;
  buildList(); buildMap(); refresh();
  const first = FILES.findIndex(f => ['todo', 'progress'].includes(status(f.path)));
  if (FILES.length) await showPhoto(first >= 0 ? first : 0);
  if (!allKnown) {          // read GPS / dates in the background; you can start annotating at once
    const tok = ++exifTok, bg = $('#bgtask');
    await readAllExif((d, n) => { if (tok === exifTok) bg.textContent = `Reading photo locations ${d}/${n}`; }, () => tok !== exifTok);
    if (tok !== exifTok) return;
    bg.textContent = '';
    if (prefs.order === 'location') { reorderFiles(); toast('Photos are now sorted by location. You can change this in Settings → Interface.'); }
    else buildMap();
  }
}
function reorderFiles() {
  const paths = FILES.map(f => f.path);
  FILES = (prefs.order === 'location' ? orderByCloseness(paths) : paths.slice().sort(natural)).map(path => ({ path }));
  const keep = curPath; buildList(); buildMap(); cur = keep ? FILES.findIndex(f => f.path === keep) : -1; refresh();
  const row = ROWS.get(curPath); if (row) row.row.scrollIntoView({ block: 'nearest' });
}
const getFile = async path => { const e = FSX.files.get(path) || FSX.all.get(path); return e.getFile(); };
function adoptProject(o) {
  const p = newProject(o && o.config);
  if (!o) return p;
  p.config.actorsEnabled = o.config ? o.config.actorsEnabled !== false : true;
  p.appearances = o.appearances || []; p.blurs = o.blurs || []; p.signs = o.signs || {}; p.actors = o.actors || {};
  p.counters = { s: 0, a: 0, p: 0, k: 0, ...(o.counters || {}) }; p.savedAt = o.savedAt || null; p.annotator = o.annotator || '';
  p.projectId = o.projectId || p.projectId; if (o.starter) p.starter = o.starter;
  p.team = o.team && Array.isArray(o.team.taxonomies) ? o.team : null;
  p.imageDirs = o.imageDirs || (o.imageDir === undefined ? undefined : o.imageDir === '*' ? ['*'] : [o.imageDir]);      // (older files stored a single folder)
  p.config.taxonomies = p.config.taxonomies.filter(t => t.key !== 'linguality');      // now automatic
  {   // projects saved by an older version keep the flat Concept list: replace it by the one with sub-concepts (only if nobody changed it)
    const OLD = ['retail', 'advertisement', 'eatery', 'automotive', 'services', 'finance', 'healthcare', 'entertainment', 'beauty', 'education', 'civic', 'hotel', 'monument', 'construction', 'wall-inscription', 'real-estate', 'postal', 'unknown', 'religious', 'store', 'pharmacy', 'political'];
    const ci = p.config.taxonomies.findIndex(t => t.key === 'concept'), lib = P.library.find(x => x.key === 'concept');
    if (ci >= 0 && lib) { const t = p.config.taxonomies[ci];
      if (!t.values.some(v => v.parent) && t.values.every(v => OLD.includes(v.key))) { p.config.taxonomies[ci] = { ...clone(lib), required: t.required, level: t.level }; p.upgraded = true; } }
  }
  if (!Array.isArray(p.config.languages)) p.config.languages = [...starterOf(o.starter).languages];
  if (!Array.isArray(p.config.scripts)) p.config.scripts = [...starterOf(o.starter).scripts];
  p.config.linguality = { ...LING_DEFAULT, ...(p.config.linguality || {}) };
  for (const t of p.config.taxonomies) if (t.key === 'concept') for (const v of t.values) if (/^used \d+× in /.test(v.description || '')) v.description = '';     // older versions wrote usage counts here
  for (const b of p.blurs) if (!b.annotator && p.annotator) b.annotator = p.annotator;
  for (const sg of Object.values(p.signs)) {
    if (!sg.annotator && p.annotator) sg.annotator = p.annotator;
    delete (sg.labels || {}).linguality;
    sg.pairs = (sg.pairs || []).map(x => (typeof x === 'string' ? p.config.pairs.find(q => q.key === x) : x)).filter(Boolean).map(x => ({ language: x.language, script: x.script || '', proper_name: !!x.proper_name }));
  }
  for (const [path, v] of Object.entries(o.photos || {})) {
    if (v.excluded) p.photos[path] = { excluded: true };
    else { p.photos[path] = v.done ? { done: true } : {}; if (v.exif) { delete v.exif.alt; delete v.exif.heading; }      // altitude and heading are no longer kept
      META[path] = { width: v.width, height: v.height, exif: v.exif || null }; }
  }
  return p;
}
function serialize(forExport) {
  const photos = {};
  const paths = [...new Set([...Object.keys(S.photos), ...Object.keys(META)])].sort();      // sorted: the saved file stays stable between saves
  for (const p of paths) {
    const f = S.photos[p] || {};
    if (f.excluded) { photos[p] = { excluded: true }; continue; }        // exports keep exclusions too, so a re-import restores them
    const m = META[p] || {};
    photos[p] = { done: !!f.done, width: m.width, height: m.height, exif: m.exif || null };
  }
  const signs = {};
  for (const [id, sg] of Object.entries(S.signs)) signs[id] = { ...sg, annotator: sg.annotator || null, pairs: sg.pairs.filter(q => q.language || q.script) };
  return { schemaVersion: 1, savedAt: new Date().toISOString(), projectId: S.projectId, starter: S.starter || null, configId: configId(S.config), team: S.team || null, imageDirs: S.imageDirs, annotator: S.annotator || null, config: S.config, photos,
    appearances: S.appearances, blurs: S.blurs.map(b => ({ ...b, annotator: b.annotator || null })), signs, actors: S.actors, counters: S.counters };
}

// ───────────────────────── saving (folder file + browser copy) ─────────────────────────
// Chrome & co ('fs'): every change is written to ll_project.json in the folder ~1 s later (and copied into this browser).
// The file is only created once there is real work (a box, a done or excluded photo), so a wrong click leaves nothing behind.
// Firefox / Safari ('files'): the browser copy is the save; "Save project file" downloads ll_project.json.
let saveT = null, dirty = false, saving = false, fileSavedAt = null, downloadedAt = null, changedSinceDownload = false;
let saveFailed = false, wroteFile = false, readOnly = false, retryT = null;
const hasWorkIn = o => (o.appearances || []).length > 0 || (o.blurs || []).length > 0 || Object.values(o.photos || {}).some(v => v && (v.done || v.excluded));
const hasWork = () => S.appearances.length > 0 || S.blurs.length > 0 || Object.values(S.photos).some(v => v.done || v.excluded);
function setSaved(t, state) { const s = $('#saved'); s.textContent = t; s.title = t; s.className = 'st-' + (state || 'idle'); }
function showBar(kind, msg, buttons) {
  const b = $('#savebar'); b.className = 'bar-' + kind; b.hidden = false;
  b.replaceChildren(el('span', { class: 'msg' }, msg), ...(buttons || []).map(x => el('button', { class: 'btn ' + (x.cls || ''), id: x.id || null, onclick: x.fn }, x.label)));
}
const hideBar = () => { $('#savebar').hidden = true; };
const hm = d => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
function fmtWhen(iso) {
  if (!iso) return 'unknown time';
  const d = new Date(iso), now = new Date(), y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return 'today ' + hm(d);
  if (d.toDateString() === y.toDateString()) return 'yesterday ' + hm(d);
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined }) + ' ' + hm(d);
}
const facts = o => ({ signs: Object.keys(o.signs || {}).length, boxes: (o.appearances || []).length, done: Object.values(o.photos || {}).filter(v => v && v.done).length, when: o.savedAt });
function showSaveStatus() {
  if (readOnly) return setSaved('View only', 'warn');
  if (FSX.mode === 'files') return changedSinceDownload && hasWork() ? setSaved('Kept in this browser only · click “Save project file”', 'warn') : setSaved(downloadedAt ? 'Project file downloaded ' + hm(downloadedAt) : 'Saved in this browser', downloadedAt ? 'ok' : 'idle');
  if (saveFailed) return setSaved('NOT saved in the folder', 'bad');
  if (!wroteFile && !hasWork()) return setSaved('Nothing to save yet', 'idle');
  setSaved('All changes saved in the folder · ' + hm(new Date()), 'ok');
}
function markDirty() {
  if (readOnly) return;
  dirty = true; changedSinceDownload = true; bk.changed = true;
  if (!saveFailed) setSaved('Saving…', 'busy');
  clearTimeout(saveT); saveT = setTimeout(saveNow, 1200);
}
function updSaveFileBtn() {
  const b = $('#b-savefile'); b.hidden = FSX.mode !== 'files';
  b.classList.toggle('attention', FSX.mode === 'files' && changedSinceDownload && hasWork());
}
function downloadProjectFile() {
  const o = serialize(false); S.savedAt = o.savedAt;
  download(P.projectFile, JSON.stringify(o, null, 1), 'application/json');
  idb.set(cacheKey(S.projectId), { ...o, folderName: FSX.name }).catch(() => { });
  downloadedAt = new Date(); changedSinceDownload = false; updSaveFileBtn(); showSaveStatus();
  toast(`${P.projectFile} was downloaded. Move it into the folder “${FSX.name}” and replace the old one. Then you can continue there next time.`, 7000);
}
function downloadCopy() {
  download(`ll_project_copy_${stampOf(new Date())}.json`, JSON.stringify(serialize(false), null, 1), 'application/json');
  toast('A copy of your work was downloaded. Keep it until saving works again.', 5000);
}
async function allowSaving() {
  try {
    const p = await FSX.root.requestPermission({ mode: 'readwrite' });
    if (p === 'granted') { dirty = true; clearTimeout(saveT); await saveNow(); if (!saveFailed) toast('Saving works again.'); }
    else toast('The browser did not allow saving. Click “Download a copy” to keep your work.', 5000);
  } catch (e) { toast('The browser could not ask for access to the folder: ' + e.message, 5000); }
}
function saveFailedBar() {
  showBar('bad', `Your work is not being saved in the folder “${FSX.name}”. For now it is kept in this browser.`,
    [{ label: 'Allow saving', cls: 'primary', id: 'bar-allow', fn: allowSaving }, { label: 'Download a copy', id: 'bar-copy', fn: downloadCopy }]);
}
async function saveNow() {
  if (!dirty || !FSX.mode || saving || readOnly) return;
  clearTimeout(saveT); dirty = false; saving = true;
  const o = serialize(false); S.savedAt = o.savedAt;
  try { await idb.set(cacheKey(S.projectId), { ...o, folderName: FSX.name }); } catch (e) { }
  if (FSX.mode === 'files') { saving = false; updSaveFileBtn(); showSaveStatus(); maybeAutoBackup(); return; }
  if (!wroteFile && !hasWork()) { saving = false; showSaveStatus(); return; }
  try {
    if (FSX.root.queryPermission && (await FSX.root.queryPermission({ mode: 'readwrite' })) !== 'granted') throw new Error('no permission');
    const fh = await FSX.root.getFileHandle(P.projectFile, { create: true });
    const onDisk = await fh.getFile();
    if (fileMtime != null && onDisk.lastModified !== fileMtime && onDisk.size) {     // another tab, computer or sync service wrote the file meanwhile
      let disk = null; try { disk = JSON.parse(await onDisk.text()); } catch (e) { }
      if (disk && strip(disk) !== strip(o)) {
        const v = await chooseVersion('The project file was changed',
          `While you were working, ${P.projectFile} in “${FSX.name}” was changed somewhere else, for example on another computer or by Dropbox, iCloud or OneDrive. Which version do you want to continue with?`,
          { label: 'This window', o }, { label: 'The file in the folder', o: disk });
        if (v === 'b') { await writeBackup('other-version', o); fileMtime = onDisk.lastModified; await useProject(disk, 'The version from the folder is open now. Yours is kept as a backup.'); return; }
        await writeBackup('other-version', disk);
      }
    }
    const w = await fh.createWritable(); await w.write(JSON.stringify(o, null, 1)); await w.close();
    fileMtime = (await fh.getFile()).lastModified; wroteFile = true;
    if (saveFailed) { saveFailed = false; hideBar(); }
    showSaveStatus(); maybeAutoBackup();
  } catch (e) {
    dirty = true; if (!saveFailed) { saveFailed = true; saveFailedBar(); } showSaveStatus();
  } finally {
    saving = false;
    if (dirty) { clearTimeout(saveT); saveT = setTimeout(saveNow, saveFailed ? 10000 : 1500); }
  }
}
// replace the open project by another version of it (from the file, a backup, an import or a combination)
async function useProject(o, msg, keepIdentity) {
  const keep = { id: S.projectId, dirs: S.imageDirs, starter: S.starter, team: S.team };
  META = {}; S = adoptProject(o);
  if (keepIdentity) { S.projectId = keep.id; if (!o.imageDirs) S.imageDirs = keep.dirs; if (!S.starter) S.starter = keep.starter; if (!o.team) S.team = keep.team; }
  curStarter = S.starter || null; invalidate(); resetUndo(); SEL = [];
  applyImageDirs(S.imageDirs);
  if (keepIdentity) markDirty();
  await loadFiles();
  if (msg) toast(msg, 5000);
  await checkMissing();
}
window.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });
window.addEventListener('pagehide', () => { saveNow(); });
// closing the tab: warn whenever work could be lost (the browser shows its own wording)
window.addEventListener('beforeunload', e => {
  if (readOnly || !FSX.mode) return;
  const risky = FSX.mode === 'fs' ? (dirty || saving || saveFailed) : (changedSinceDownload && hasWork());
  if (risky) { e.preventDefault(); e.returnValue = 'Your latest changes are not saved yet.'; return e.returnValue; }
});
// buttons must not keep keyboard focus, otherwise Space/Enter would re-trigger them
document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('button'); if (b && !b.closest('dialog')) b.blur(); });

// ───────────────────────── small question dialog ─────────────────────────
function ask(title, body, buttons, width) {
  return new Promise(res => {
    const d = $('#dlg-ask'); let val = null;
    d.replaceChildren(el('div', { class: 'dhead' }, el('b', {}, title)),
      el('div', { class: 'dbody', style: `width:${width || 540}px` }, body,
        el('div', { class: 'row', style: 'margin-top:14px' }, buttons.map(b => el('button', { class: 'btn ' + (b.cls || ''), id: b.id || null, onclick: () => { val = b.value; d.close(); } }, b.label)))));
    d.addEventListener('close', () => res(val), { once: true }); d.showModal();
  });
}
// two versions of the same project: show the facts, recommend the one with more work, keep the other as a backup
async function chooseVersion(title, intro, A, B) {
  const fa = facts(A.o), fb = facts(B.o);
  const rec = fa.signs !== fb.signs ? (fa.signs > fb.signs ? 'a' : 'b') : fa.done !== fb.done ? (fa.done > fb.done ? 'a' : 'b') : ((A.o.savedAt || '') >= (B.o.savedAt || '') ? 'a' : 'b');
  const card = (k, X, f) => el('div', { class: 'vcard' + (rec === k ? ' rec' : '') }, el('div', { class: 'cap' }, X.label + (rec === k ? ' · more work' : '')),
    el('div', { class: 'vbig' }, `${f.signs} sign${f.signs === 1 ? '' : 's'}`), el('div', { class: 'small muted' }, `${f.done} photo${f.done === 1 ? '' : 's'} finished · saved ${fmtWhen(f.when)}`));
  const v = await ask(title, el('div', {}, el('p', {}, intro), el('div', { class: 'vcards' }, card('a', A, fa), card('b', B, fb)),
    el('p', { class: 'small muted' }, 'The other version is kept as a backup (Settings → Backups).')),
    [{ label: `Use: ${A.label}`, cls: rec === 'a' ? 'primary' : '', value: 'a', id: 'ver-a' }, { label: `Use: ${B.label}`, cls: rec === 'b' ? 'primary' : '', value: 'b', id: 'ver-b' }], 580);
  return v || rec;
}

// ───────────────────────── automatic backups ─────────────────────────
// Chrome & co: files in the sub-folder ll_backups/ of the project folder. Firefox / Safari: inside this browser.
// A backup is made every 50 new signs, every 30 minutes of work and at the first save of each day; the newest 10 of each kind are kept.
// Backups made before risky steps (import, restore, combine, relink, the version not chosen) are kept the same way.
const BK_DIR = 'll_backups', BK_KEEP = 10, BK_EVERY_SIGNS = 50, BK_EVERY_MS = 30 * 60 * 1000;
const BK_WORDS = { auto: 'automatic', daily: 'start of the day', manual: 'made by you', 'before-import': 'before an import', 'before-restore': 'before restoring a backup',
  'other-version': 'the version that was not chosen', 'before-combine': 'before combining projects', 'before-relink': 'before relinking photos',
  'before-setup': 'before loading a setup', 'before-team-taxonomy': 'before bringing back the team taxonomy' };
let bk = { at: 0, signs: 0, day: '', changed: false };
const stampOf = d => d.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '_');
const bkGroup = r => (r === 'auto' || r === 'daily' ? r : 'other');
function parseBk(name) {
  const m = name.match(/^ll_project_(\d{8})_(\d{6})_([a-z-]+)_(\d+)s_(\d+)d\.json$/); if (!m) return null;
  return { name, reason: m[3], signs: +m[4], done: +m[5], when: `${m[1].slice(0, 4)}-${m[1].slice(4, 6)}-${m[1].slice(6)}T${m[2].slice(0, 2)}:${m[2].slice(2, 4)}:${m[2].slice(4)}Z` };
}
const bkPid = () => S.projectId;
async function listBackups() {
  const out = [];
  try {
    if (FSX.mode === 'fs') {
      let d; try { d = await FSX.root.getDirectoryHandle(BK_DIR); } catch (e) { return []; }
      for await (const [name, ent] of d.entries()) if (ent.kind === 'file') { const b = parseBk(name); if (b) out.push(b); }
    } else for (const name of (await idb.get('bkidx:' + bkPid())) || []) { const b = parseBk(name); if (b) out.push(b); }
  } catch (e) { }
  return out.sort((a, b) => (a.name < b.name ? 1 : -1));
}
async function readBackup(b) {
  if (FSX.mode === 'fs') { const d = await FSX.root.getDirectoryHandle(BK_DIR); return JSON.parse(await (await (await d.getFileHandle(b.name)).getFile()).text()); }
  return JSON.parse(await idb.get('bk:' + bkPid() + ':' + b.name));
}
async function writeBackup(reason, obj) {
  if (readOnly || !FSX.mode) return null;
  try {
    const o = obj || serialize(false), f = facts(o);
    let name = `ll_project_${stampOf(new Date())}_${reason}_${f.signs}s_${f.done}d.json`;
    if (FSX.mode === 'fs') {
      const d = await FSX.root.getDirectoryHandle(BK_DIR, { create: true });
      const w = await (await d.getFileHandle(name, { create: true })).createWritable(); await w.write(JSON.stringify(o)); await w.close();
    } else {
      const idx = (await idb.get('bkidx:' + bkPid())) || [];
      while (idx.includes(name)) name = name.replace(/_(\d{6})_/, (m, t) => `_${String(+t + 1).padStart(6, '0')}_`);
      await idb.set('bk:' + bkPid() + ':' + name, JSON.stringify(o)); idx.push(name); await idb.set('bkidx:' + bkPid(), idx);
    }
    if (reason === 'auto' || reason === 'daily') bk = { at: Date.now(), signs: f.signs, day: new Date().toDateString(), changed: false };
    await pruneBackups();
    return name;
  } catch (e) { return null; }
}
async function pruneBackups() {
  const all = await listBackups(), groups = {};
  for (const b of all) (groups[bkGroup(b.reason)] = groups[bkGroup(b.reason)] || []).push(b);
  for (const list of Object.values(groups)) for (const b of list.slice(BK_KEEP)) {
    try {
      if (FSX.mode === 'fs') await (await FSX.root.getDirectoryHandle(BK_DIR)).removeEntry(b.name);
      else { await idb.del('bk:' + bkPid() + ':' + b.name); await idb.set('bkidx:' + bkPid(), ((await idb.get('bkidx:' + bkPid())) || []).filter(n => n !== b.name)); }
    } catch (e) { }
  }
}
let bkBusy = false;
async function maybeAutoBackup() {
  if (readOnly || bkBusy || !hasWork()) return;
  const n = Object.keys(S.signs).length, today = new Date().toDateString();
  let reason = null;
  if (bk.day !== today) reason = 'daily';
  else if (n - bk.signs >= BK_EVERY_SIGNS) reason = 'auto';
  else if (bk.changed && Date.now() - bk.at >= BK_EVERY_MS) reason = 'auto';
  if (!reason) return;
  bkBusy = true; try { await writeBackup(reason); } finally { bkBusy = false; }
}
async function initBackups() {
  const list = (await listBackups()).filter(b => b.reason === 'auto' || b.reason === 'daily');
  bk = list.length ? { at: Date.parse(list[0].when), signs: list[0].signs, day: new Date(list[0].when).toDateString(), changed: false } : { at: 0, signs: 0, day: '', changed: false };
  if ((wroteFile || FSX.mode === 'files') && hasWork() && bk.day !== new Date().toDateString()) await writeBackup('daily');      // the project as it was when you opened it today
}
async function restoreBackup(b) {
  let o; try { o = await readBackup(b); } catch (e) { alert('This backup could not be read: ' + e.message); return; }
  const now = facts(serialize(false));
  const v = await ask('Restore this backup?', el('div', {}, el('p', {}, el('b', {}, `${fmtWhen(b.when)} · ${b.signs} signs · ${b.done} photos finished`), ` (${BK_WORDS[b.reason] || b.reason})`),
    el('p', {}, `Your current work (${now.signs} signs, ${now.done} photos finished) is saved as a backup first.`)),
    [{ label: 'Restore', cls: 'primary', value: true, id: 'restore-ok' }, { label: 'Cancel', value: false }]);
  if (!v) return;
  await writeBackup('before-restore');
  if ($('#dlg-settings').open) $('#dlg-settings').close();
  await useProject(o, 'The backup is restored. Your work from before is in Settings → Backups.', true);
}
async function settingsBackups(body) {
  const where = FSX.mode === 'fs' ? `in the folder “${FSX.name}/${BK_DIR}”` : 'in this browser';
  body.append(el('p', { class: 'muted small' }, `A backup is made automatically after every ${BK_EVERY_SIGNS} new signs, every 30 minutes of work, once a day, and before bigger steps such as an import. Backups are kept ${where}. The newest ${BK_KEEP} of each kind are kept.`),
    el('div', { class: 'row' }, el('button', { class: 'btn', id: 'bk-now', onclick: async () => { await writeBackup('manual'); renderSettings(); toast('Backup made.'); } }, 'Make a backup now')));
  const list = el('div', { id: 'bk-list' }, el('p', { class: 'muted' }, 'Loading…')); body.append(list);
  const items = FSX.mode ? await listBackups() : [];
  list.replaceChildren(...(items.length ? [el('table', { class: 'vals' }, el('tr', {}, el('th', {}, 'When'), el('th', {}, 'Kind'), el('th', {}, 'Signs'), el('th', {}, 'Photos finished'), el('th', {})),
    items.map(b => el('tr', {}, el('td', {}, fmtWhen(b.when)), el('td', { class: 'muted' }, BK_WORDS[b.reason] || b.reason), el('td', {}, String(b.signs)), el('td', {}, String(b.done)),
      el('td', {}, el('button', { class: 'btn', 'data-restore': b.name, onclick: () => restoreBackup(b) }, 'Restore'), ' ',
        el('button', { class: 'btn', onclick: async () => download(b.name, JSON.stringify(await readBackup(b), null, 1), 'application/json') }, 'Download')))))]
    : [el('p', { class: 'muted' }, 'No backups yet. The first one is made as soon as you start annotating.')]));
}

// ───────────────────────── opened the wrong folder? ─────────────────────────
// a) a sub-folder of a project this browser knows ("Tbilisi" inside "Georgia LL 2026")
async function findParentProject() {
  const here = [...FSX.all.keys()]; if (!here.length) return null;
  const sample = here.slice(0, 60);
  let best = null;
  try {
    for (const k of (await idb.keys()).filter(k => typeof k === 'string' && k.startsWith('proj:'))) {
      const c = await idb.get(k); if (!c || !hasWorkIn(c)) continue;
      const known = Object.keys(c.photos || {}).concat((c.appearances || []).map(a => a.photo)), counts = new Map();
      for (const p of sample) { const hit = known.find(q => q.length > p.length && q.endsWith('/' + p)); if (hit) { const pre = hit.slice(0, hit.length - p.length - 1); counts.set(pre, (counts.get(pre) || 0) + 1); } }
      for (const [pre, n] of counts) if (n >= Math.max(1, sample.length / 2) && (!best || n > best.n)) best = { n, prefix: pre, c };
    }
  } catch (e) { }
  return best;
}
async function askParent(par) {
  const name = par.c.folderName || 'the project folder', f = facts(par.c);
  let h = null; try { h = FSX.mode === 'fs' && par.c.projectId ? await idb.get('handle:' + par.c.projectId) : null; } catch (e) { }
  const v = await ask('Is this the right folder?', el('div', {},
    el('p', {}, `This seems to be the folder “${par.prefix}” inside “${name}”. The project for “${name}” already has ${f.signs} signs and ${f.done} finished photos (saved ${fmtWhen(f.when)}).`),
    el('p', {}, `To continue that work, open “${name}” instead.`)),
    [h ? { label: `Open “${name}”`, cls: 'primary', value: 'open', id: 'parent-open' } : { label: 'Choose another folder', cls: 'primary', value: 'pick', id: 'parent-pick' },
      ...(h ? [{ label: 'Choose another folder', value: 'pick', id: 'parent-pick' }] : []),
      { label: 'Start a new project here anyway', value: 'new', id: 'parent-new' }], 580);
  if (v === 'open') {
    try { if ((await h.requestPermission({ mode: 'readwrite' })) === 'granted') { await adoptDir(h); return 'done'; } } catch (e) { }
    return 'pick';
  }
  return v || 'cancel';
}
// b) the folder ABOVE the project folder: ll_project.json sits deeper down
async function askSubProject(subs) {
  const rows = [];
  for (const s of subs.slice(0, 4)) {
    let f = null; try { f = facts(JSON.parse(await s.read())); } catch (e) { }
    rows.push({ s, f });
  }
  const v = await ask('There is a project in a folder inside this one', el('div', {},
    el('p', {}, `“${FSX.name}” has no project of its own, but ${subs.length === 1 ? 'one of its folders has one' : 'some of its folders have one'}:`),
    el('ul', {}, rows.map(({ s, f }) => el('li', {}, el('b', {}, s.path), f ? ` · ${f.signs} signs, ${f.done} photos finished, saved ${fmtWhen(f.when)}` : ''))),
    el('p', {}, 'To continue that work, open that folder.')),
    [...rows.map(({ s }, i) => ({ label: `Open “${s.path.split('/').pop()}”`, cls: i ? '' : 'primary', value: i, id: 'sub-open-' + i })), { label: 'Start a new project here anyway', value: 'new', id: 'sub-new' }], 580);
  return v === null ? 'cancel' : v === 'new' ? 'new' : rows[v].s;
}
function abortOpen() {
  exifTok++; FSX.mode = null; FILES = []; S = newProject(); invalidate(); cur = -1; curPath = null;
  $('#landing').style.display = ''; $('#l-note').textContent = '';
}

// ───────────────────────── annotated photos that are not in the folder (moved or renamed) ─────────────────────────
function missingPhotos() {
  const ann = new Set([...S.appearances.map(a => a.photo), ...S.blurs.map(b => b.photo)]);
  const all = new Set([...ann, ...Object.keys(S.photos).filter(p => S.photos[p].done || S.photos[p].excluded)]);
  const missing = [...all].filter(p => !FSX.all.has(p));
  return { missing, annotated: missing.filter(p => ann.has(p)) };
}
function relinkPlan(missing) {
  const byName = new Map();
  for (const p of FSX.all.keys()) { const b = baseName(p).toLowerCase(); byName.set(b, byName.has(b) ? null : p); }        // null = the name is not unique
  const used = new Set([...S.appearances.map(a => a.photo), ...S.blurs.map(b => b.photo), ...Object.keys(S.photos)]), plan = [], taken = new Set();
  for (const p of missing) { const t = byName.get(baseName(p).toLowerCase()); if (t && !used.has(t) && !taken.has(t)) { plan.push([p, t]); taken.add(t); } }
  return plan;
}
function applyRelink(plan) {
  const m = new Map(plan);
  for (const a of S.appearances) if (m.has(a.photo)) a.photo = m.get(a.photo);
  for (const b of S.blurs) if (m.has(b.photo)) b.photo = m.get(b.photo);
  for (const [from, to] of plan) { if (S.photos[from]) { S.photos[to] = S.photos[from]; delete S.photos[from]; } if (META[from]) { META[to] = META[from]; delete META[from]; } }
  if (S.imageDirs && !S.imageDirs.includes('*')) S.imageDirs = [...new Set([...S.imageDirs, ...plan.map(([, t]) => dirOf(t))])].sort(natural);
  invalidate();
}
async function checkMissing(fromSettings) {
  if (!FSX.all.size) return;
  const { missing, annotated } = missingPhotos();
  if (!annotated.length) { if (fromSettings) toast('All annotated photos are in the folder.'); return; }
  const plan = relinkPlan(missing), n = annotated.length;
  const list = el('details', {}, el('summary', { class: 'small' }, 'Show the missing photos'), el('div', { class: 'folder', style: 'max-height:180px' }, missing.slice(0, 200).join('\n') + (missing.length > 200 ? '\n…' : '')));
  const v = await ask(`${n} annotated photo${n > 1 ? 's were' : ' was'} not found`, el('div', {},
    el('p', {}, `${n} photo${n > 1 ? 's' : ''} with boxes ${n > 1 ? 'are' : 'is'} not where the project expects ${n > 1 ? 'them' : 'it'}. Maybe ${n > 1 ? 'they were' : 'it was'} moved or renamed. Your annotations are not lost. They stay in the project and come back when the photos are found.`),
    plan.length ? el('p', {}, el('b', {}, `${plan.length} of them`), ` are somewhere else in “${FSX.name}” under the same file name.`) : el('p', { class: 'muted' }, 'None of them is in this folder under the same file name. Did you open the right folder?'),
    list),
    [...(plan.length ? [{ label: `Connect ${plan.length} photo${plan.length > 1 ? 's' : ''} again`, cls: 'primary', value: 'relink', id: 'relink-ok' }] : []), { label: 'Not now', value: 'no', id: 'relink-no' }], 600);
  if (v !== 'relink') return;
  await writeBackup('before-relink');
  applyRelink(plan); applyImageDirs(S.imageDirs); resetUndo(); markDirty();
  await loadFiles();
  toast(`${plan.length} photo${plan.length > 1 ? 's are' : ' is'} connected again.`, 4000);
}

// ───────────────────────── one tab per project ─────────────────────────
// Two tabs on the same project would overwrite each other's work; the second one becomes view-only.
let releaseLock = null;
function dropLock() { if (releaseLock) { releaseLock(); releaseLock = null; } }
function claimProject(pid) {
  dropLock();
  if (!navigator.locks) return Promise.resolve(true);
  return new Promise(res => {
    navigator.locks.request('ll-project:' + pid, { ifAvailable: true }, lock => {
      if (!lock) { res(false); return; }
      res(true); return new Promise(r => { releaseLock = r; });
    }).catch(() => res(true));
  });
}
function setReadOnly(pid) {
  readOnly = true; clearTimeout(saveT); dirty = false;
  showBar('info', 'This project is already open in another tab or window. In this tab you can look, but changes are not kept.', []);
  showSaveStatus();
  navigator.locks.request('ll-project:' + pid, () => {           // waits until the other tab is closed
    if (!readOnly || S.projectId !== pid) return;
    showBar('info', 'The other tab was closed. You can work here now.', [{ label: 'Edit here', cls: 'primary', id: 'bar-edit', fn: takeOver }]);
    return new Promise(r => { releaseLock = r; });
  }).catch(() => { });
}
async function takeOver() {
  let o = null;
  try {
    if (FSX.mode === 'fs') { const f = await (await FSX.root.getFileHandle(P.projectFile)).getFile(); o = JSON.parse(await f.text()); fileMtime = f.lastModified; wroteFile = true; }
  } catch (e) { }
  if (!o) { try { o = await idb.get(cacheKey(S.projectId)); } catch (e) { } }
  readOnly = false; hideBar();
  if (o) await useProject(o, 'The latest saved version is open. You can work here now.');
  showSaveStatus();
}

// ───────────────────────── combine several annotators' projects (same rules as tools/merge_projects.py) ─────────────────────────
const LLMerge = (() => {
  const numOf = i => parseInt(String(i).replace(/\D/g, '') || '0', 10);
  const shift = (i, off) => (i ? i[0] + (numOf(i) + off[i[0]]) : i);
  function normalise(o, label) {
    o = clone(o);
    for (const k of ['appearances', 'blurs']) o[k] = o[k] || [];
    for (const k of ['signs', 'actors', 'photos', 'counters']) o[k] = o[k] || {};
    const name = (o.annotator || '').trim() || null;
    for (const sg of Object.values(o.signs)) sg.annotator = (sg.annotator || '').trim() || name;
    for (const b of o.blurs) b.annotator = (b.annotator || '').trim() || name;
    for (const v of Object.values(o.photos)) if (v && v.exif) { delete v.exif.alt; delete v.exif.heading; }
    o._name = name || label; return o;
  }
  function counters(o) {
    const c = { s: 0, a: 0, p: 0, k: 0 };
    for (const [k, v] of Object.entries(o.counters || {})) if (k in c) c[k] = Math.max(c[k], +v || 0);
    for (const sid of Object.keys(o.signs)) c.s = Math.max(c.s, numOf(sid));
    for (const aid of Object.keys(o.actors)) c.a = Math.max(c.a, numOf(aid));
    for (const x of o.appearances) { c.p = Math.max(c.p, numOf(x.id)); c.s = Math.max(c.s, numOf(x.signId)); }
    for (const b of o.blurs) c.k = Math.max(c.k, numOf(b.id));
    return c;
  }
  function remap(o, off) {
    const r = clone(o);
    r.appearances = o.appearances.map(x => ({ ...x, id: shift(x.id, off), signId: shift(x.signId, off) }));
    r.blurs = o.blurs.map(b => ({ ...b, id: shift(b.id, off) }));
    r.signs = Object.fromEntries(Object.entries(o.signs).map(([k, sg]) => [shift(k, off), { ...sg, actorId: sg.actorId ? shift(sg.actorId, off) : null, primaryAppearanceId: sg.primaryAppearanceId ? shift(sg.primaryAppearanceId, off) : null }]));
    r.actors = Object.fromEntries(Object.entries(o.actors).map(([k, v]) => [shift(k, off), v]));
    return r;
  }
  const cfgKey = o => (o.config ? configId(o.config) : o.configId || '');
  // Add the labels of `cfg` that `base` lacks. Returns what was added; real contradictions (a label renamed or moved,
  // single/multiple choice, level or sub-labels changed, actors on/off) are collected in `conflicts`.
  function unionInto(base, cfg, who, conflicts) {
    const added = [];
    if (!!base.actorsEnabled !== !!cfg.actorsEnabled) conflicts.push(`${who}: actors are switched ${cfg.actorsEnabled ? 'on' : 'off'}`);
    for (const t of cfg.taxonomies || []) {
      let bt = base.taxonomies.find(x => x.key === t.key);
      if (!bt) { base.taxonomies.push(clone(t)); added.push(`taxonomy ${t.name}`); continue; }
      if (bt.name !== t.name) conflicts.push(`${who}: taxonomy “${bt.name}” is called “${t.name}”`);
      if ((bt.select || 'single') !== (t.select || 'single')) conflicts.push(`${who}: ${t.name} allows ${t.select === 'multi' ? 'several labels' : 'one label only'}`);
      if ((bt.level || 'sign') !== (t.level || 'sign')) conflicts.push(`${who}: ${t.name} is on ${t.level || 'sign'} level`);
      if (!!bt.hier !== !!t.hier) conflicts.push(`${who}: ${t.name} ${t.hier ? 'has' : 'has no'} sub-labels`);
      const vals = [...(t.values || [])].sort((a, b) => (a.parent ? 1 : 0) - (b.parent ? 1 : 0));        // parents before children
      for (const v of vals) {
        const bv = bt.values.find(x => x.key === v.key);
        if (!bv) { bt.values.push(clone(v)); const p = v.parent && bt.values.find(x => x.key === v.parent); added.push(`${t.name} › ${p ? p.label + ' › ' : ''}${v.label}`); }
        else if (bv.label !== v.label) conflicts.push(`${who}: label “${bv.label}” is called “${v.label}” (${t.name})`);
        else if ((bv.parent || '') !== (v.parent || '')) conflicts.push(`${who}: “${v.label}” sits under another label (${t.name})`);
      }
    }
    for (const k of ['languages', 'scripts']) base[k] = [...new Set([...(base[k] || []), ...(cfg[k] || [])])];
    return added;
  }
  function dropUnknown(o, config) {
    const known = Object.fromEntries(config.taxonomies.map(t => [t.key, new Set(t.values.map(v => v.key))])); let n = 0;
    const clean = h => { for (const k of Object.keys(h || {})) { if (!known[k]) { n += h[k].length; delete h[k]; continue; } const keep = h[k].filter(x => known[k].has(x)); n += h[k].length - keep.length; if (keep.length) h[k] = keep; else delete h[k]; } };
    for (const sg of Object.values(o.signs)) clean(sg.labels); for (const a of Object.values(o.actors)) clean(a.labels);
    return n;
  }
  const annotated = o => new Set([...o.appearances.map(x => x.photo), ...o.blurs.map(b => b.photo)]);
  const excludedOf = o => new Set(Object.entries(o.photos).filter(([, v]) => v && v.excluded).map(([p]) => p));
  function who(m, path) {
    const names = new Set([...m.appearances.filter(x => x.photo === path).map(x => (m.signs[x.signId] || {}).annotator), ...m.blurs.filter(b => b.photo === path).map(b => b.annotator)].filter(Boolean));
    return [...names].sort().join(', ') || 'an earlier file';
  }
  function validate(m) {
    const errs = [], ids = m.appearances.map(x => x.id), bids = m.blurs.map(b => b.id);
    if (new Set(ids).size !== ids.length) errs.push('duplicate box ids');
    if (new Set(bids).size !== bids.length) errs.push('duplicate blur ids');
    const ex = excludedOf(m), bySign = {};
    for (const x of m.appearances) { (bySign[x.signId] = bySign[x.signId] || []).push(x.id); if (!m.signs[x.signId]) errs.push(`box ${x.id} points at missing sign ${x.signId}`); if (ex.has(x.photo)) errs.push(`box ${x.id} is on excluded photo ${x.photo}`); }
    for (const [sid, sg] of Object.entries(m.signs)) { if (!bySign[sid]) errs.push(`sign ${sid} has no box`); else if (!bySign[sid].includes(sg.primaryAppearanceId)) errs.push(`sign ${sid} has a wrong primary box`); if (sg.actorId && !m.actors[sg.actorId]) errs.push(`sign ${sid} points at missing actor ${sg.actorId}`); }
    return errs;
  }
  function merge(projects, force) {
    if (!projects.length) throw new Error('nothing to combine');
    const items = projects.map(([label, o]) => normalise(o, label)), keys = items.map(cfgKey), differ = new Set(keys).size > 1;
    // different taxonomies: merge them if the others only ADD labels; stop for real contradictions
    let config = clone(items[0].config), additions = [], contradictions = [];
    if (differ) {
      for (const it of items.slice(1)) for (const a of unionInto(config, it.config || { taxonomies: [] }, it._name, contradictions)) additions.push([it._name, a]);
      if (contradictions.length && !force) { const e = new Error('config'); e.kind = 'config'; e.lines = items.map((o, i) => [o._name, keys[i]]); e.conflicts = contradictions; throw e; }
      if (contradictions.length) { config = clone(items[0].config); additions = []; }                     // forced: the first project's taxonomy, unknown labels dropped
    }
    const forced = differ && contradictions.length > 0;
    const report = { inputs: [], conflicts: [], dropped: 0, forced, additions };
    let merged = items[0];
    report.inputs.push([merged._name, Object.keys(merged.photos).length, Object.keys(merged.signs).length, merged.appearances.length, merged.blurs.length]);
    for (const it of items.slice(1)) {
      if (forced) report.dropped += dropUnknown(it, config);
      const stat = [it._name, Object.keys(it.photos).length, Object.keys(it.signs).length, it.appearances.length, it.blurs.length];
      const inc = remap(it, counters(merged)), mAnn = annotated(merged), iAnn = annotated(inc), mEx = excludedOf(merged), iEx = excludedOf(inc), skip = new Set();
      for (const path of [...iAnn].sort()) {
        if (mAnn.has(path)) { report.conflicts.push([path, `annotated by ${who(merged, path)} and by ${it._name} (kept ${who(merged, path)}'s, skipped ${it._name}'s)`]); skip.add(path); }
        else if (mEx.has(path)) { report.conflicts.push([path, `excluded in an earlier file but annotated by ${it._name} (kept it excluded)`]); skip.add(path); }
      }
      for (const path of [...iEx].filter(p => mAnn.has(p)).sort()) report.conflicts.push([path, `annotated in an earlier file but excluded by ${it._name} (kept the annotations)`]);
      const apps = inc.appearances.filter(x => !skip.has(x.photo)), blurs = inc.blurs.filter(b => !skip.has(b.photo)), live = new Set(apps.map(x => x.signId)), kept = new Set(apps.map(x => x.id));
      const signs = Object.fromEntries(Object.entries(inc.signs).filter(([k]) => live.has(k)));
      for (const [k, sg] of Object.entries(signs)) if (!kept.has(sg.primaryAppearanceId)) sg.primaryAppearanceId = apps.find(x => x.signId === k).id;
      const actors = Object.fromEntries(Object.entries(inc.actors).filter(([k]) => Object.values(signs).some(sg => sg.actorId === k)));
      merged.appearances.push(...apps); merged.blurs.push(...blurs); Object.assign(merged.signs, signs); Object.assign(merged.actors, actors);
      for (const [path, v] of Object.entries(inc.photos)) {
        if (skip.has(path)) continue;
        const cur = merged.photos[path];
        if (v.excluded) { if (mAnn.has(path)) continue; merged.photos[path] = { excluded: true }; }
        else if (!cur) merged.photos[path] = v;
        else if (!cur.excluded) { for (const k2 of ['width', 'height', 'exif']) if (!cur[k2] && v[k2]) cur[k2] = v[k2]; cur.done = !!(cur.done || v.done); }
      }
      report.inputs.push(stat);
    }
    const used = new Set(Object.values(merged.signs).map(sg => sg.actorId));
    merged.actors = Object.fromEntries(Object.entries(merged.actors).filter(([k]) => used.has(k)));
    const out = { schemaVersion: 1, savedAt: new Date().toISOString(), configId: configId(config), annotator: null, config, photos: merged.photos, appearances: merged.appearances,
      blurs: merged.blurs, signs: merged.signs, actors: merged.actors, counters: counters(merged) };
    const problems = validate(out); if (problems.length) throw new Error('The combined project is inconsistent:\n' + problems.slice(0, 10).join('\n'));
    return { out, report };
  }
  return { merge, validate };
})();
// photos recorded under another folder layout are matched to this folder by their (unique) file name
function mapPathsToFolder(o) {
  if (!FSX.all.size) return 0;
  const byName = new Map(); for (const p of FSX.all.keys()) { const b = baseName(p).toLowerCase(); byName.set(b, byName.has(b) ? null : p); }
  const map = new Map(), f = p => { if (FSX.all.has(p)) return p; if (!map.has(p)) map.set(p, byName.get(baseName(p).toLowerCase()) || p); return map.get(p); };
  for (const a of o.appearances || []) a.photo = f(a.photo);
  for (const b of o.blurs || []) b.photo = f(b.photo);
  const photos = {}; for (const [p, v] of Object.entries(o.photos || {})) { const q = f(p); if (!(q in photos) || !photos[q]) photos[q] = v; } o.photos = photos;
  return [...map].filter(([a, b]) => a !== b).length;
}
let combineFiles = [], combineResult = null;
function settingsCombine(body) {
  const inc = el('input', { type: 'checkbox', id: 'cmb-cur', checked: combineFiles.includeCur !== false, onchange: ev => { combineFiles.includeCur = ev.target.checked; runCombine(); renderSettings(); } });
  body.append(
    el('p', {}, 'Add the work of other annotators to this project. Choose their project files (ll_project.json, or renamed copies such as ll_project_ana.json). Labels that someone added are added to the combined taxonomy.'),
    el('div', { class: 'row' }, el('label', {}, inc, ` include this project (${Object.keys(S.signs).length} signs)`)),
    el('div', { class: 'row' }, el('button', { class: 'btn primary', id: 'cmb-pick', onclick: () => $('#f-combine').click() }, 'Choose project files…'),
      el('span', { class: 'muted small' }, combineFiles.length ? combineFiles.map(x => x[0]).join(', ') : 'no files chosen yet')),
    el('div', { id: 'cmb-out' }));
  renderCombine();
}
$('#f-combine').onchange = async ev => {
  const list = [...ev.target.files]; ev.target.value = '';
  const keep = combineFiles.includeCur; combineFiles = []; combineFiles.includeCur = keep; combineFiles.force = false;
  for (const f of list) { try { combineFiles.push([f.name.replace(/\.json$/i, ''), JSON.parse(await f.text())]); } catch (e) { alert(`${f.name} could not be read: ${e.message}`); } }
  runCombine(); renderSettings();
};
function runCombine() {
  combineResult = null;
  if (!combineFiles.length) return;
  const inputs = [];
  if (combineFiles.includeCur !== false) inputs.push(['this project', serialize(false)]);
  let moved = 0;
  for (const [n, o] of combineFiles) { const c = clone(o); moved += mapPathsToFolder(c); inputs.push([n, c]); }
  try { const r = LLMerge.merge(inputs, !!combineFiles.force); r.moved = moved; combineResult = r; }
  catch (e) { combineResult = { error: e }; }
}
function renderCombine() {
  const out = $('#cmb-out'); if (!out) return; out.replaceChildren();
  const r = combineResult; if (!r) return;
  if (r.error && r.error.kind === 'config') {
    out.append(el('div', { class: 'warnbox' }, el('p', {}, el('b', {}, 'These taxonomies do not fit together:')),
      el('ul', {}, (r.error.conflicts || []).slice(0, 30).map(c => el('li', {}, c))),
      el('p', { class: 'small' }, 'Config IDs: ', r.error.lines.map(([n, k]) => `${n} ${fmtId(k)}`).join(' · ')),
      el('p', { class: 'small' }, 'The best way is to agree on one team setup (Settings → Config ID & sharing) and then combine again. You can also combine anyway with the taxonomy of the first project. Labels that it does not have are then left out.'),
      el('button', { class: 'btn', id: 'cmb-force', onclick: () => { combineFiles.force = true; runCombine(); renderSettings(); } }, 'Combine anyway with the first project’s labels')));
    return;
  }
  if (r.error) { out.append(el('p', { class: 'warnbox' }, 'The projects could not be combined: ' + r.error.message)); return; }
  const { out: m, report: rep } = r;
  out.append(el('h4', {}, 'Result'),
    el('table', { class: 'vals' }, el('tr', {}, ['Project', 'Photos', 'Signs', 'Boxes', 'Blur boxes'].map(h => el('th', {}, h))),
      rep.inputs.map(x => el('tr', {}, x.map(v => el('td', {}, String(v))))),
      el('tr', { style: 'font-weight:600' }, el('td', {}, 'Combined'), el('td', {}, String(Object.keys(m.photos).length)), el('td', {}, String(Object.keys(m.signs).length)), el('td', {}, String(m.appearances.length)), el('td', {}, String(m.blurs.length)))),
    rep.forced ? el('p', { class: 'warnbox' }, `The taxonomies did not fit together. The first project’s taxonomy was used, and ${rep.dropped} label(s) were left out.`) : null,
    rep.additions && rep.additions.length ? el('div', { class: 'warnbox', id: 'cmb-additions' }, el('p', {}, el('b', {}, `${rep.additions.length} label(s) added to the combined taxonomy:`)),
      el('ul', {}, rep.additions.slice(0, 40).map(([who, a]) => el('li', {}, `${a} (from ${who})`))),
      el('p', { class: 'small' }, 'The combined project has a new Config ID. Share it as the new team setup, so that everyone has these labels.')) : null,
    r.moved ? el('p', { class: 'small muted' }, `${r.moved} photo path(s) were matched to this folder by file name.`) : null,
    rep.conflicts.length ? el('div', { class: 'warnbox' }, el('p', {}, el('b', {}, `${rep.conflicts.length} photo(s) were annotated by more than one person. Please check these by hand:`)),
      el('div', { class: 'folder', style: 'max-height:200px' }, rep.conflicts.map(([p, w]) => `${p}: ${w}`).join('\n')))
      : el('p', { class: 'small', style: 'color:var(--ok)' }, 'No photo was annotated by two people.'),
    el('div', { class: 'row', style: 'margin-top:10px' },
      el('button', { class: 'btn primary', id: 'cmb-use', onclick: async () => {
        await writeBackup('before-combine'); $('#dlg-settings').close();
        const keepAnn = S.annotator; combineFiles = []; await useProject({ ...m, annotator: keepAnn, starter: S.starter }, 'Projects combined. The project before combining is in Settings → Backups.', true); combineResult = null;
      } }, 'Use the combined project'),
      el('button', { class: 'btn', id: 'cmb-dl', onclick: () => download('ll_project_combined.json', JSON.stringify(m, null, 1), 'application/json') }, 'Download combined file')));
}

// ───────────────────────── EXIF & image display ─────────────────────────
async function readExif(path) {
  try {
    const r = await exifr.parse(await getFile(path), { gps: true, exif: true, tiff: true });
    if (r) return { lat: r.latitude ?? null, lon: r.longitude ?? null,
      takenAt: r.DateTimeOriginal ? new Date(r.DateTimeOriginal).toISOString() : null };
  } catch (e) { }
  return { lat: null, lon: null, takenAt: null };
}
async function ensureMeta(path) {
  if ((META[path] || {}).exif) return;                       // already known (read once, then stored in the project file)
  META[path] = { ...(META[path] || {}), exif: await readExif(path) };
  markDirty(); renderBar();
}
// GPS of every (not excluded) photo is read once at start-up so the list can be ordered geographically
async function readAllExif(onProgress, cancelled) {
  const todo = FILES.map(f => f.path).filter(p => !(S.photos[p] || {}).excluded && !(META[p] && META[p].exif));
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < todo.length && !(cancelled && cancelled())) {
      const p = todo[next++]; if (META[p] && META[p].exif) { onProgress(++done, todo.length); continue; }
      const ex = await readExif(p); META[p] = { ...(META[p] || {}), exif: ex }; onProgress(++done, todo.length);
    }
  }));
  if (todo.length) markDirty();
}
// Nearest-neighbour chain: start at the earliest photo, then always go to the closest photo not shown yet.
// Photos without GPS (and excluded ones) follow at the end, by name.
function orderByCloseness(paths) {
  const byName = (a, b) => a.localeCompare(b, undefined, { numeric: true });
  const has = p => { const e = (META[p] || {}).exif; return e && e.lat != null && e.lon != null; };
  const pts = paths.filter(has), rest = paths.filter(p => !has(p)).sort(byName);
  if (!pts.length) return rest;
  const k = Math.cos(pts.reduce((a, p) => a + META[p].exif.lat, 0) / pts.length * Math.PI / 180);
  const d = (a, b) => Math.hypot((META[a].exif.lon - META[b].exif.lon) * k, META[a].exif.lat - META[b].exif.lat);
  const when = p => META[p].exif.takenAt || '';
  const tie = (a, b) => (when(a) < when(b) ? -1 : when(a) > when(b) ? 1 : byName(a, b));
  const left = new Set(pts), out = [];
  let at = [...pts].sort((a, b) => (when(a) && when(b) ? tie(a, b) : when(a) ? -1 : when(b) ? 1 : byName(a, b)))[0];
  for (;;) {
    out.push(at); left.delete(at); if (!left.size) break;
    let best = null, bd = Infinity;
    for (const q of left) { const dq = d(at, q); if (dq < bd || (dq === bd && tie(q, best) < 0)) { bd = dq; best = q; } }
    at = best;
  }
  return [...out, ...rest];
}
// ───────────────────────── photo display ─────────────────────────
const vp = $('#viewport');
let lastVp = null;
// iPhone HEIC photos cannot be shown by Chrome: they are converted to JPEG in memory (never written into your folder).
// The result is remembered in this browser (up to about 400 MB), so a photo is converted only once.
const heicMem = new Map(), HEIC_CACHE_MB = 400; let heicQ = Promise.resolve();
async function convertHeic(file) {
  const run = heicQ.catch(() => { }).then(async () => { await needHEIC(); const r = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.92 }); return Array.isArray(r) ? r[0] : r; });     // one at a time
  heicQ = run.catch(() => { }); return run;
}
async function heicCachePut(key, blob) {
  await idb.set(key, blob);
  let idx = ((await idb.get('heic-index')) || []).filter(e => e.key !== key); idx.push({ key, size: blob.size });
  let total = idx.reduce((a, e) => a + e.size, 0);
  while (total > HEIC_CACHE_MB * 1048576 && idx.length > 1) { const old = idx.shift(); total -= old.size; await idb.del(old.key); }
  await idb.set('heic-index', idx);
}
function getImageBlob(path) {          // what the interface can display: the file itself, or the JPEG made from a HEIC
  if (!HEIC.test(path)) return getFile(path);
  if (heicMem.has(path)) { const v = heicMem.get(path); heicMem.delete(path); heicMem.set(path, v); return v; }
  const pr = (async () => {
    const f = await getFile(path), key = `heic|${FSX.name}|${path}|${f.size}|${f.lastModified}`;
    let jpg = null; try { jpg = await idb.get(key); } catch (e) { }
    if (!(jpg instanceof Blob)) { jpg = await convertHeic(f); heicCachePut(key, jpg).catch(() => { }); }
    thumbFromBlob(path, jpg);
    return jpg;
  })();
  heicMem.set(path, pr); if (heicMem.size > 6) heicMem.delete(heicMem.keys().next().value);
  pr.catch(() => heicMem.delete(path));
  return pr;
}
const urls = new Map();
async function urlFor(path) {
  if (!urls.has(path)) urls.set(path, URL.createObjectURL(await getImageBlob(path)));
  return urls.get(path);
}
function setLoading(on, err, msg) {
  loading = !!on; loadErr = !!err;
  const v = $('#vploading'); v.style.display = on || err ? 'flex' : 'none';
  v.textContent = msg || (err ? 'This photo could not be opened (unsupported or damaged file). Use ← → to continue.' : 'Loading photo…');
  $('#img').style.visibility = on || err ? 'hidden' : 'visible';
}
let showTok = 0;
async function showPhoto(i) {
  if (i < 0 || i >= FILES.length) return;
  const tok = ++showTok;
  cur = i; curPath = FILES[i].path; SEL = []; drag = null; natW = natH = 0;
  const heic = HEIC.test(curPath);
  setLoading(true, false, heic ? 'Converting this HEIC photo… (a few seconds the first time; it is remembered afterwards)' : null); refresh();      // old boxes disappear and drawing is blocked until the new photo is on screen
  let ok = false;
  try {
    const url = await urlFor(curPath);
    if (tok !== showTok) return;
    const img = $('#img');
    ok = await new Promise(res => { img.onload = () => res(img.naturalWidth > 0); img.onerror = () => res(false); img.src = url; if (img.complete && img.naturalWidth) res(true); });
  } catch (e) { ok = false; }
  if (tok !== showTok) return;
  if (!ok) { setLoading(false, true, heic ? 'This HEIC photo could not be converted. Use ← → to continue, or convert it to JPG first.' : null); refresh(); return; }
  const img = $('#img');
  natW = img.naturalWidth; natH = img.naturalHeight;
  $('#stage').style.width = natW + 'px'; $('#stage').style.height = natH + 'px';
  const m = META[curPath] || {};
  if (m.width !== natW || m.height !== natH) { META[curPath] = { ...m, width: natW, height: natH }; markDirty(); }
  ensureMeta(curPath);
  setLoading(false);
  fitView();
  for (const [p, u] of urls) if (Math.abs(idxOf(p) - i) > 2) { URL.revokeObjectURL(u); urls.delete(p); }
  for (const d of (heic ? [1, 2] : [1, -1])) if (FILES[i + d]) urlFor(FILES[i + d].path).catch(() => { });          // HEIC: prepare the next two photos while you work
  refresh();
  const row = ROWS.get(curPath); if (row) row.row.scrollIntoView({ block: 'nearest' });
}
const applyView = () => { $('#stage').style.transform = `translate(${view.tx}px,${view.ty}px) scale(${view.k})`; };
function fitView() {
  if (!natW) return;
  const r = vp.getBoundingClientRect();
  const k = Math.min(r.width / natW, r.height / natH) * 0.98;
  view = { k, k0: k, tx: (r.width - natW * k) / 2, ty: (r.height - natH * k) / 2, fit: true };
  lastVp = { w: r.width, h: r.height }; applyView(); renderOverlay(); updHint();
}
// keep the framing when the window (or a side panel) changes size
new ResizeObserver(() => {
  const r = vp.getBoundingClientRect();
  if (!natW || !lastVp) { lastVp = { w: r.width, h: r.height }; return; }
  if (view.fit) { fitView(); return; }
  const cx = (lastVp.w / 2 - view.tx) / view.k, cy = (lastVp.h / 2 - view.ty) / view.k;
  view.k0 = Math.min(r.width / natW, r.height / natH) * 0.98; view.tx = r.width / 2 - cx * view.k; view.ty = r.height / 2 - cy * view.k;
  lastVp = { w: r.width, h: r.height }; applyView(); renderOverlay();
}).observe(vp);
function zoomAt(mx, my, f) {
  const k2 = clamp(view.k * f, view.k0 * 0.3, 12);
  view.tx = mx - (mx - view.tx) * k2 / view.k; view.ty = my - (my - view.ty) * k2 / view.k; view.k = k2; view.fit = false; view.zoomId = null;
  applyView(); renderOverlay();
}
function zoomToBox(id) {
  const o = objById(id); if (!o || !natW) return;
  const cs = corners(o.box), xs = cs.map(c => c[0]), ys = cs.map(c => c[1]);
  const bx = Math.min(...xs), by = Math.min(...ys), bw = Math.max(...xs) - bx, bh = Math.max(...ys) - by;
  const r = vp.getBoundingClientRect(), k = clamp(Math.min(r.width / (bw * 1.8), r.height / (bh * 1.8)), view.k0, 8);
  view.k = k; view.tx = r.width / 2 - (bx + bw / 2) * k; view.ty = r.height / 2 - (by + bh / 2) * k; view.fit = false; view.zoomId = id;
  applyView(); renderOverlay();
}
const toggleZoomBox = id => (view.zoomId === id ? fitView() : zoomToBox(id));
// Is photo i in the list as it is shown now (status filter and search)?
function inList(i) {
  const F = FILES[i]; if (!F) return false;
  const q = (($('#psearch') || {}).value || '').trim().toLowerCase();
  return inFilter(filter, statusPC(F.path)) && (!q || F.path.toLowerCase().includes(q));
}
// ← → move to the previous / next photo of the list as it is shown (e.g. only "Not finished")
const go = d => { for (let n = cur + d; n >= 0 && n < FILES.length; n += d) if (inList(n)) { showPhoto(n); return; } };

// ───────────────────────── overlay rendering ─────────────────────────
const PALETTE = ['#f2b134', '#46b3e6', '#ef6f5e', '#8fd17f', '#c99ae8', '#f5e050', '#5fd3c4', '#f59ac0', '#d9a066', '#b8c2cc'];      // bright enough to read on any photo
const BLUR = '#ff5a4f';
// an actor is "Actor 2", "Actor 3" … unless you give it a name
const actorLabel = aid => ((S.actors[aid] || {}).name || '').trim() || 'Actor ' + num(aid);
const signColor = a => (S.config.actorsEnabled && S.signs[a.signId] && S.signs[a.signId].actorId ? PALETTE[num(S.signs[a.signId].actorId) % PALETTE.length] : PALETTE[0]);
function signIssues(sid) {      // what still has to be filled in for this sign
  const s = S.signs[sid], out = [];
  if (!s) return out;
  if (!s.pairs.some(p => (p.language || '').trim())) out.push('language');
  for (const t of S.config.taxonomies) if (t.required && !(holder(sid, t)[t.key] || []).length) out.push(t.name);
  return out;
}
let drag = null;
function renderOverlay() {
  const ov = $('#ov'); ov.replaceChildren();
  if (!curPath || loading || !natW) return;
  const k = view.k;
  ov.setAttribute('width', natW); ov.setAttribute('height', natH); ov.setAttribute('viewBox', `0 0 ${natW} ${natH}`);
  const excluded = status(curPath) === 'excluded';
  $('#exmsg').style.display = excluded ? 'block' : 'none';
  $('#img').style.opacity = excluded ? .35 : 1;
  if (excluded || peek) return;                                   // hold H to see the photo without boxes
  const all = [...blursIn(curPath).map(o => ({ o, blur: true })), ...appsIn(curPath).map(o => ({ o }))]
    .sort((x, y) => y.o.box.w * y.o.box.h - x.o.box.w * x.o.box.h);
  const sels = SEL.map(s => s.id);
  for (const { o, blur } of all) {
    const b = o.box, sel = sels.includes(o.id), col = blur ? BLUR : signColor(o);
    const g = svgEl('g', { transform: `translate(${b.cx} ${b.cy}) rotate(${b.angle})` });
    g.append(svgEl('rect', { x: -b.w / 2, y: -b.h / 2, width: b.w, height: b.h, fill: 'none', stroke: '#000', 'stroke-opacity': .65,
      'stroke-width': sel ? 6.5 : 5, 'vector-effect': 'non-scaling-stroke', 'pointer-events': 'none' }));   // dark halo keeps outlines visible on bright photos
    g.append(svgEl('rect', { x: -b.w / 2, y: -b.h / 2, width: b.w, height: b.h, fill: col, 'fill-opacity': blur ? .28 : .08, stroke: col,
      'stroke-width': sel ? 3.5 : 2, 'vector-effect': 'non-scaling-stroke', 'stroke-dasharray': blur ? '7 4' : '', 'data-role': 'box', 'data-id': o.id, style: 'cursor:move' }));
    if (flashIds.has(o.id)) g.append(svgEl('rect', { x: -b.w / 2, y: -b.h / 2, width: b.w, height: b.h, fill: 'none', stroke: '#fff', 'stroke-width': 7, 'vector-effect': 'non-scaling-stroke', 'pointer-events': 'none' }));
    const s = blur ? null : S.signs[o.signId];
    const n = s ? appsOfSign(o.signId).length : 0;
    const t = svgEl('text', { x: -b.w / 2, y: -b.h / 2 - 5 / k, 'font-size': 13 / k, fill: col, 'paint-order': 'stroke', stroke: '#000', 'stroke-width': 3 / k, 'pointer-events': 'none', 'font-weight': 600 });
    t.textContent = blur ? 'blur ' + num(o.id) : `s${num(o.signId)}${S.config.actorsEnabled && s.actorId ? ' · ' + actorLabel(s.actorId).slice(0, 22) : ''}${n > 1 ? ' ×' + n : ''}${s.primaryAppearanceId === o.id && n > 1 ? ' ★' : ''}${signIssues(o.signId).length ? ' !' : ''}`;
    g.append(t);
    if (sel && sels.length === 1) {
      // whole edges are grab zones (invisible, 12 px wide); the corners and the round handle are drawn
      for (const [x1, y1, x2, y2, hx, hy, cu] of [[-b.w / 2, -b.h / 2, b.w / 2, -b.h / 2, 0, -1, 'ns'], [-b.w / 2, b.h / 2, b.w / 2, b.h / 2, 0, 1, 'ns'], [-b.w / 2, -b.h / 2, -b.w / 2, b.h / 2, -1, 0, 'ew'], [b.w / 2, -b.h / 2, b.w / 2, b.h / 2, 1, 0, 'ew']])
        g.append(svgEl('line', { x1, y1, x2, y2, stroke: 'transparent', 'stroke-width': 12 / k, 'pointer-events': 'stroke', 'data-role': 'handle', 'data-id': o.id, 'data-hx': hx, 'data-hy': hy, style: `cursor:${cu}-resize` }));
      const hs = 11 / k;
      g.append(svgEl('line', { x1: 0, y1: -b.h / 2, x2: 0, y2: -b.h / 2 - 26 / k, stroke: col, 'stroke-width': 1.5, 'vector-effect': 'non-scaling-stroke', 'pointer-events': 'none' }));
      g.append(svgEl('circle', { cx: 0, cy: -b.h / 2 - 26 / k, r: 7 / k, fill: '#fff', stroke: col, 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke', 'data-role': 'rot', 'data-id': o.id, style: 'cursor:grab' }));
      for (const hx of [-1, 1]) for (const hy of [-1, 1])
        g.append(svgEl('rect', { x: hx * b.w / 2 - hs / 2, y: hy * b.h / 2 - hs / 2, width: hs, height: hs, fill: '#fff', stroke: col, 'stroke-width': 1.5,
          'vector-effect': 'non-scaling-stroke', 'data-role': 'handle', 'data-id': o.id, 'data-hx': hx, 'data-hy': hy, style: `cursor:${hx * hy > 0 ? 'nwse' : 'nesw'}-resize` }));
    }
    ov.append(g);
  }
  if (drag && drag.t === 'draw') {
    const x = Math.min(drag.x0, drag.x1), y = Math.min(drag.y0, drag.y1);
    ov.append(svgEl('rect', { x, y, width: Math.abs(drag.x1 - drag.x0), height: Math.abs(drag.y1 - drag.y0), fill: 'none',
      stroke: drag.kind === 'blur' ? BLUR : '#fff', 'stroke-width': 2, 'stroke-dasharray': '6 4', 'vector-effect': 'non-scaling-stroke', 'pointer-events': 'none' }));
  }
}

// ───────────────────────── pointer interaction ─────────────────────────
let spaceDown = false, rDown = false, lastBoxDown = { id: null, t: 0 };
function toImg(e) { const r = $('#stage').getBoundingClientRect(); return { x: (e.clientX - r.left) / view.k, y: (e.clientY - r.top) / view.k }; }
const cl = p => ({ x: clamp(p.x, 0, natW), y: clamp(p.y, 0, natH) });
vp.addEventListener('wheel', e => {
  if (!curPath || !natW || loading) return; e.preventDefault();
  const r = vp.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top, u = e.deltaMode === 1 ? 16 : 1;
  if (e.ctrlKey || e.metaKey || prefs.wheel === 'zoom') zoomAt(mx, my, Math.exp(-clamp(e.deltaY * u, e.ctrlKey ? -30 : -100, e.ctrlKey ? 30 : 100) * (e.ctrlKey ? 0.01 : 0.0015)));   // pinch / Ctrl+scroll (or the mouse wheel, if chosen) zooms
  else { view.tx -= e.deltaX * u; view.ty -= e.deltaY * u; view.fit = false; applyView(); renderOverlay(); }                                                           // two-finger scroll pans
}, { passive: false });
vp.addEventListener('pointerdown', e => {
  if (!curPath || !natW || loading) return;
  vp.setPointerCapture(e.pointerId);
  if (e.button === 1 || spaceDown) { drag = { t: 'pan', sx: e.clientX, sy: e.clientY, tx: view.tx, ty: view.ty }; return; }
  if (e.button !== 0 || status(curPath) === 'excluded') return;
  const p = toImg(e);
  if (tool !== 'select') { const c = cl(p); drag = { t: 'draw', kind: tool, x0: c.x, y0: c.y, x1: c.x, y1: c.y }; return; }
  const tg = e.target.closest ? e.target.closest('[data-role]') : null, role = tg && tg.dataset.role;
  if (rDown && SEL.length === 1) { const o = objById(SEL[0].id); drag = { t: 'rotkey', id: o.id, a0: Math.atan2(p.y - o.box.cy, p.x - o.box.cx), ang0: o.box.angle }; return; }
  if (role === 'rot') { drag = { t: 'rot', id: tg.dataset.id }; return; }
  if (role === 'handle') { const o = objById(tg.dataset.id); drag = { t: 'resize', id: o.id, hx: +tg.dataset.hx, hy: +tg.dataset.hy, box0: { ...o.box } }; return; }
  if (role === 'box') {
    const id = tg.dataset.id, now = performance.now();
    if (lastBoxDown.id === id && now - lastBoxDown.t < 400 && !e.shiftKey) { lastBoxDown = { id: null, t: 0 }; SEL = [{ id }]; toggleZoomBox(id); renderPanel(); updHint(); return; }   // double-click zooms to the box
    lastBoxDown = { id, t: now };
    if (e.shiftKey && id[0] === 'p' && SEL.every(s => s.id[0] === 'p')) SEL = SEL.some(s => s.id === id) ? SEL.filter(s => s.id !== id) : [...SEL, { id }];
    else if (!SEL.some(s => s.id === id)) SEL = [{ id }];
    drag = { t: 'move', px: p.x, py: p.y, orig: SEL.map(s => { const b = objById(s.id).box; return { id: s.id, cx: b.cx, cy: b.cy }; }) };
    renderPanel(); renderOverlay(); updHint(); return;
  }
  if (!e.shiftKey) SEL = [];
  drag = { t: 'pan', sx: e.clientX, sy: e.clientY, tx: view.tx, ty: view.ty };
  renderPanel(); renderOverlay(); updHint();
});
vp.addEventListener('pointermove', e => {
  if (!drag) return;
  const p = toImg(e);
  if (drag.t === 'pan') { view.tx = drag.tx + e.clientX - drag.sx; view.ty = drag.ty + e.clientY - drag.sy; view.fit = false; applyView(); return; }
  if (drag.t === 'draw') { const c = cl(p); drag.x1 = c.x; drag.y1 = c.y; }
  else if (drag.t === 'move') { for (const o of drag.orig) { const b = objById(o.id).box; b.cx = o.cx + p.x - drag.px; b.cy = o.cy + p.y - drag.py; } drag.moved = true; }
  else if (drag.t === 'rot') { const o = objById(drag.id); let a = Math.atan2(p.x - o.box.cx, -(p.y - o.box.cy)) * 180 / Math.PI; if (e.shiftKey) a = Math.round(a / 15) * 15; o.box.angle = normAng(a); drag.moved = true; }
  else if (drag.t === 'rotkey') { const o = objById(drag.id); o.box.angle = normAng(drag.ang0 + (Math.atan2(p.y - o.box.cy, p.x - o.box.cx) - drag.a0) * 180 / Math.PI); drag.moved = true; }
  else if (drag.t === 'resize') { const o = objById(drag.id); o.box = resizeBox(drag.box0, drag.hx, drag.hy, p); drag.moved = true; }
  renderOverlay();
});
vp.addEventListener('pointerup', () => {
  const d = drag; drag = null; if (!d) return;
  if (d.t === 'draw') {
    const w = Math.abs(d.x1 - d.x0), h = Math.abs(d.y1 - d.y0), min = 6 / view.k;
    if (w >= min && h >= min) {
      const box = { cx: (d.x0 + d.x1) / 2, cy: (d.y0 + d.y1) / 2, w, h, angle: 0 };
      if (d.kind === 'blur') { const id = newId('k'); S.blurs.push({ id, photo: curPath, box, annotator: S.annotator || null }); SEL = [{ id }]; }
      else { const id = addSign(curPath, box); SEL = [{ id }]; }
      if (!(prefs.sticky || stickyNow)) setTool('select');
      commit(); return;
    }
    renderOverlay(); return;
  }
  if (d.moved) commit(); else renderOverlay();
});
function setTool(t) {
  tool = t; if (t === 'select') stickyNow = false;
  for (const k of ['select', 'sign', 'blur']) $('#t-' + k).classList.toggle('on', k === t);
  vp.classList.toggle('draw', t !== 'select'); updHint();
}
$('#t-select').onclick = () => setTool('select'); $('#t-sign').onclick = () => { stickyNow = false; setTool('sign'); }; $('#t-blur').onclick = () => { stickyNow = false; setTool('blur'); };
$('#b-undo').onclick = undo; $('#b-redo').onclick = redo;
$('#b-left').onclick = () => { prefs.hideLeft = !prefs.hideLeft; savePrefs(); applyPanels(); };
$('#b-right').onclick = () => { prefs.hideRight = !prefs.hideRight; savePrefs(); applyPanels(); };
function cycleBox(dir) {
  const ids = [...appsIn(curPath), ...blursIn(curPath)].map(o => o.id); if (!ids.length) return;
  const i = SEL.length ? ids.indexOf(SEL[0].id) : -1, n = ids.length;
  SEL = [{ id: ids[i < 0 ? (dir > 0 ? 0 : n - 1) : (i + dir + n) % n] }]; refresh();
}

// ───────────────────────── keyboard ─────────────────────────
// A clicked button keeps the keyboard focus, so Enter would press it again (e.g. Undo, a filter).
// Outside dialogs, give the keyboard back to the photo after every click on a button.
window.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('button, summary');
  if (b && !b.closest('dialog') && document.activeElement === b) b.blur();
});
window.addEventListener('keydown', e => {
  const tg = e.target.tagName;
  if (tg === 'INPUT' || tg === 'TEXTAREA' || tg === 'SELECT' || document.querySelector('dialog[open]')) return;
  const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
  if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && k === 'y') { e.preventDefault(); redo(); return; }
  if (mod) return;
  if (k === 'enter' && (tg === 'BUTTON' || tg === 'A' || tg === 'SUMMARY')) return;       // Enter on a focused button should only press that button
  if (k === ' ') { spaceDown = true; vp.classList.add('pan'); e.preventDefault(); return; }
  if (k === 'r') { rDown = true; return; }
  if (k === 'h') { if (!peek) { peek = true; renderOverlay(); } return; }                   // hold H: peek at the photo without boxes
  if (k === '[') { prefs.hideLeft = !prefs.hideLeft; savePrefs(); applyPanels(); return; }
  if (k === ']') { prefs.hideRight = !prefs.hideRight; savePrefs(); applyPanels(); return; }
  if (k === '?') { $('#b-help').click(); return; }
  if (!curPath) return;
  if (k === 'x') { toggleExclude(); return; }
  if (k === 'n') { nextOpen(); return; }
  if (k === 'e') { nextProblem(); return; }
  if (k === 'l') { if (selSigns().length === 1) { e.preventDefault(); focusLanguage(); } return; }
  if (k === 'tab') { if (tg === 'BODY') { e.preventDefault(); cycleBox(e.shiftKey ? -1 : 1); } return; }
  if (k === 's') { stickyNow = e.shiftKey; setTool('sign'); } else if (k === 'b') { stickyNow = e.shiftKey; setTool('blur'); } else if (k === 'v') setTool('select');
  else if (k === 'f') fitView();
  else if (k === 'z') { if (SEL.length === 1) toggleZoomBox(SEL[0].id); }
  else if (k === 'escape') { drag = null; SEL = []; setTool('select'); renderOverlay(); renderPanel(); }
  else if (k === 'arrowright' && !e.altKey) go(1); else if (k === 'arrowleft' && !e.altKey) go(-1);
  else if (e.altKey && k.startsWith('arrow') && SEL.length) {
    e.preventDefault();
    const st = e.shiftKey ? 10 : 1, dx = k === 'arrowright' ? st : k === 'arrowleft' ? -st : 0, dy = k === 'arrowdown' ? st : k === 'arrowup' ? -st : 0;
    for (const s of SEL) { const b = objById(s.id).box; b.cx += dx; b.cy += dy; } commit();
  }
  else if ((k === 'delete' || k === 'backspace') && SEL.length) { e.preventDefault(); for (const s of SEL) removeObj(s.id); SEL = []; commit(); }
  else if (k === 'enter') toggleDone();
  else if (/^[1-9]$/.test(k) && selSigns().length) {
    const pr = S.config.pairs[+k - 1]; if (pr) { for (const sid of selSigns()) addPair(sid, pr); commit(); }
  }
});
window.addEventListener('keyup', e => {
  if (e.key === ' ') { spaceDown = false; vp.classList.remove('pan'); }
  if (e.key.toLowerCase() === 'r') rDown = false;
  if (e.key.toLowerCase() === 'h' && peek) { peek = false; renderOverlay(); }
});
// ── spelling of language names ──
// Known spellings: the tool's language list, the project's suggested languages and the language buttons.
const knownLangs = () => [...new Set([...P.languages, ...S.config.languages, ...S.config.pairs.map(p => p.language)].map(x => (x || '').trim()).filter(Boolean))];
function editDist(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);   // swapped letters
  }
  return d[a.length][b.length];
}
// "georgian" -> "Georgian" (the known spelling); "Gerogian" -> unknown, with the suggestion "Georgian".
// A tag like "Russian-Kyrgyz" is checked part by part.
function checkLang(v) {
  const known = knownLangs(), lower = new Map(known.map(k => [k.toLowerCase(), k])), unknown = [];
  const parts = (v || '').split('-').map(x => x.trim()).filter(Boolean).map(part => {
    const hit = lower.get(part.toLowerCase()); if (hit) return hit;
    const lim = part.length <= 5 ? 1 : 2; let best = null, bd = 99;
    for (const k of known) { const dd = editDist(part.toLowerCase(), k.toLowerCase()); if (dd < bd) { bd = dd; best = k; } }
    unknown.push({ part, suggest: bd <= lim ? best : null }); return part;
  });
  return { fixed: parts.join('-'), unknown };
}
const samePair = (a, b) => a.language.toLowerCase() === b.language.toLowerCase() && a.script === b.script;
const isIntl = l => (l || '').trim().toLowerCase() === 'international';       // like make_review: International is always a proper name
function addPair(sid, pr) { S.signs[sid].pairs.push({ language: pr.language, script: pr.script, proper_name: isIntl(pr.language) }); }   // duplicates are allowed on purpose
// linguality is never chosen by hand: it is the number of distinct languages on the sign
function lingOf(sid) {     // the project's rule (lingRule): count Und? count International? "Russian-Kyrgyz" as one or two languages?
  const r = lingRule(), names = new Set();
  for (const p of S.signs[sid].pairs) {
    const tag = (p.language || '').trim();
    for (const part of (r.blend === 'one' ? [tag] : tag.split('-'))) {
      const n = part.trim().toLowerCase();
      if (!n || (n === 'und' && !r.und) || (n === 'international' && !r.intl)) continue;
      names.add(n);
    }
  }
  const n = names.size; return n === 0 ? '' : (['', 'monolingual', 'bilingual', 'trilingual', 'quadrilingual'][n] || 'multilingual');
}

// ───────────────────────── per-photo counts (computed once per refresh) ─────────────────────────
let PC = new Map();
const GLYPH = { todo: '○', progress: '◐', done: '✓', excluded: '⊘' }, STATUS_TXT = { todo: 'to do', progress: 'in progress', done: 'finished', excluded: 'left out' };
function computeCounts() {
  const pc = new Map(), memo = new Map();
  for (const a of S.appearances) {
    let c = pc.get(a.photo); if (!c) pc.set(a.photo, c = { n: 0, bad: 0 }); c.n++;
    let bad = memo.get(a.signId); if (bad === undefined) { bad = signIssues(a.signId).length > 0; memo.set(a.signId, bad); }
    if (bad) c.bad++;
  }
  return pc;
}
const statusPC = path => { const p = S.photos[path]; if (p && p.excluded) return 'excluded'; return PC.get(path) ? (p && p.done ? 'done' : 'progress') : 'todo'; };

// ───────────────────────── photo actions ─────────────────────────
function missingRequired(path) {
  const out = [];
  for (const a of appsIn(path)) for (const t of S.config.taxonomies) if (t.required && !(holder(a.signId, t)[t.key] || []).length) out.push(`s${num(a.signId)}: ${t.name}`);
  return out;
}
let pendingDone = null;
function toggleDone() {
  if (!curPath || loading || status(curPath) === 'excluded') return;
  if ((S.photos[curPath] || {}).done) { toast('This photo is finished. To change it again, click “Reopen” above the photo. N goes to the next unfinished photo.', 4500); return; }
  const apps = appsIn(curPath);
  if (!apps.length) { toast('There are no sign boxes on this photo yet. Draw one (S), or press X to leave the photo out.', 4000); return; }
  const miss = missingRequired(curPath);
  if (miss.length) { toast('Still missing: ' + miss.slice(0, 4).join(', ') + (miss.length > 4 ? ' …' : '') + ' · E goes there', 5000); return; }
  const noLang = apps.filter(a => signIssues(a.signId).includes('language')).length;
  if (noLang && !(pendingDone && pendingDone.path === curPath && Date.now() - pendingDone.t < 6000)) {
    pendingDone = { path: curPath, t: Date.now() };
    toast(`${noLang} sign${noLang > 1 ? 's have' : ' has'} no language yet. Press Enter again to finish the photo anyway.`, 5000); return;
  }
  pendingDone = null;
  (S.photos[curPath] = S.photos[curPath] || {}).done = true; commit();
  const open = i => ['todo', 'progress'].includes(statusPC(FILES[i].path));
  let nx = FILES.findIndex((F, i) => i > cur && open(i) && inList(i));
  if (nx < 0) nx = FILES.findIndex((F, i) => i > cur && open(i));
  if (nx >= 0) showPhoto(nx); else toast('Photo finished. There are no unfinished photos after this one. N starts again from the beginning.');
}
function reopenPhoto() { if (curPath && (S.photos[curPath] || {}).done) { delete S.photos[curPath].done; commit(); toast('Photo reopened'); } }
function toggleExclude() {
  if (!curPath || loading) return;
  if (status(curPath) === 'excluded') { doRestore(); toast('Photo brought back'); return; }
  const n = appsIn(curPath).length + blursIn(curPath).length;
  excludePhoto(curPath); SEL = []; commit();
  toast(`Photo left out${n ? ` (${n} box${n > 1 ? 'es' : ''} removed)` : ''} · Ctrl+Z brings it back`, 4000);
  let nx = FILES.findIndex((F, i) => i > cur && statusPC(F.path) !== 'excluded' && inList(i));
  if (nx < 0) nx = FILES.findIndex((F, i) => i > cur && statusPC(F.path) !== 'excluded');
  if (nx >= 0) showPhoto(nx);
}
const doExclude = toggleExclude;
function nextOpen() {            // next photo that is "to do" or "in progress", wrapping around
  for (let d = 1; d <= FILES.length; d++) { const i = (cur + d) % FILES.length; if (['todo', 'progress'].includes(statusPC(FILES[i].path)) && (filter === 'all' || inList(i))) { showPhoto(i); return; } }
  if (filter !== 'all') for (let d = 1; d <= FILES.length; d++) { const i = (cur + d) % FILES.length; if (['todo', 'progress'].includes(statusPC(FILES[i].path))) { showPhoto(i); return; } }
  toast('All photos are finished or left out.');
}
async function nextProblem() {   // next sign that still needs a language or a required label, starting after the selected box
  const n = FILES.length; if (!n) return;
  const here = appsIn(curPath), si = SEL.length ? here.findIndex(a => a.id === SEL[0].id) : -1;
  for (let d = 0; d <= n; d++) {
    const i = (cur + d) % n, path = FILES[i].path; if (statusPC(path) === 'excluded') continue;
    const list = appsIn(path), start = d === 0 ? si + 1 : 0;
    for (let k = start; k < list.length; k++) if (signIssues(list[k].signId).length) {
      if (i !== cur) await showPhoto(i);
      SEL = [{ id: list[k].id }]; refresh(); flash([list[k].id]); return;
    }
  }
  toast('All signs have their languages and required labels.');
}
const selSigns = () => [...new Set(SEL.filter(x => x.id[0] === 'p').map(x => objById(x.id)).filter(Boolean).map(a => a.signId))];
function focusLanguage() {
  const sid = selSigns()[0]; if (!sid) return;
  const s = S.signs[sid], empty = s.pairs.findIndex(p => !p.language);
  if (empty < 0) { s.pairs.push({ language: '', script: '', proper_name: false }); focusPair = true; commit(); return; }
  const ins = document.querySelectorAll('#right .pair-lang'); if (ins[empty]) ins[empty].focus();
}
function doRestore() { delete S.photos[curPath]; if (META[curPath]) META[curPath].exif = null; ensureMeta(curPath); commit(); }

// ───────────────────────── refresh ─────────────────────────
function refresh(noPanel) {
  updUndo(); PC = computeCounts(); updateList(); renderBar(); renderOverlay(); if (!noPanel) renderPanel(); updHint(); drawMapSoon();
}

// ───────────────────────── photo list (built once, updated in place) ─────────────────────────
const ROWS = new Map(); let thumbIO = null, FIDX = new Map();
const idxOf = p => (FIDX.has(p) ? FIDX.get(p) : -1);
const FILTERS = [['all', 'All'], ['open', 'Not finished'], ['progress', 'In progress'], ['done', 'Finished'], ['excluded', 'Left out']];
// does a photo with status st belong to filter f? ("Not finished" = to do + in progress)
const inFilter = (f, st) => f === 'all' || f === st || (f === 'open' && (st === 'todo' || st === 'progress'));
function buildList() {
  const box = $('#plist'); box.replaceChildren(); ROWS.clear(); FIDX = new Map(FILES.map((f, i) => [f.path, i]));
  if (thumbIO) thumbIO.disconnect();
  thumbIO = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) { thumbIO.unobserve(e.target); const row = e.target; thumbOf(row.dataset.path).then(u => { if (u) row.querySelector('.th').src = u; }); } }, { root: box, rootMargin: '300px' });
  FILES.forEach((F, i) => {
    const glyph = el('span', { class: 'gl' }), cnt = el('span', { class: 'cnt' });
    const row = el('div', { class: 'prow', title: F.path, 'data-path': F.path, onclick: () => showPhoto(i) }, glyph, el('img', { class: 'th', alt: '' }), el('span', { class: 'pname' }, dirOf(F.path) ? el('span', { class: 'pf' }, dirOf(F.path).split('/').slice(-1)[0]) : null, baseName(F.path).trim()), cnt);
    box.append(row); ROWS.set(F.path, { row, glyph, cnt }); thumbIO.observe(row);
  });
  const fb = $('#filters'); fb.replaceChildren();
  for (const [k, l] of FILTERS) fb.append(el('button', { class: 'btn', 'data-f': k, onclick: () => { filter = k; updateList(); } }, l));
}
$('#psearch').oninput = () => updateList();
$('#psearch').onkeydown = ev => { if (ev.key === 'Escape' || ev.key === 'Enter') { ev.preventDefault(); ev.target.blur(); } };
function updateList() {
  const counts = { all: FILES.length, open: 0, todo: 0, progress: 0, done: 0, excluded: 0 }, q = ($('#psearch').value || '').trim().toLowerCase();
  for (const F of FILES) {
    const R = ROWS.get(F.path); if (!R) continue;
    const st = statusPC(F.path); counts[st]++; if (st === 'todo' || st === 'progress') counts.open++;
    const cls = 'prow ' + st + (F.path === curPath ? ' cur' : ''); if (R.row.className !== cls) R.row.className = cls;
    const gl = GLYPH[st]; if (R.glyph.textContent !== gl) R.glyph.textContent = gl;
    const c = PC.get(F.path), txt = c ? (c.bad ? `${c.n} · ${c.bad}!` : String(c.n)) : ''; if (R.cnt.textContent !== txt) R.cnt.textContent = txt;
    R.cnt.classList.toggle('bad', !!(c && c.bad));
    const hide = !(inFilter(filter, st) && (!q || F.path.toLowerCase().includes(q))); if (R.row.hidden !== hide) R.row.hidden = hide;
  }
  const fb = $('#filters');
  FILTERS.forEach(([k, l], i) => { const b = fb.children[i]; if (b) { b.textContent = `${l} ${counts[k]}`; b.classList.toggle('on', filter === k); } });
  const act = counts.all - counts.excluded;
  $('#progtxt').textContent = `${counts.done}/${act} finished`;
  $('#progfill').style.width = act ? (100 * counts.done / act) + '%' : '0';
}

// ───────────────────────── thumbnails (list) and sign crops (panel, pickers) ─────────────────────────
const thumbMem = new Map(); let thumbQ = Promise.resolve();
async function makeThumb(blob) {           // 96 px wide JPEG; the canvas does the scaling, so it also works where resize options are ignored
  let bmp; try { bmp = await createImageBitmap(blob, { resizeWidth: 96, resizeQuality: 'low' }); } catch (e) { bmp = await createImageBitmap(blob); }
  const w = 96, h = Math.max(1, Math.round(bmp.height * 96 / bmp.width));
  const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(bmp, 0, 0, w, h); if (bmp.close) bmp.close();
  return c.toDataURL('image/jpeg', 0.6);
}
const thumbKey = (path, f) => `th|${FSX.name}|${path}|${f.size}|${f.lastModified}`;
function thumbOf(path) {
  if (thumbMem.has(path)) return thumbMem.get(path);
  const pr = new Promise(res => {
    thumbQ = thumbQ.then(async () => {                      // one at a time keeps the interface smooth
      try {
        const f = await getFile(path), key = thumbKey(path, f);
        let u = await idb.get(key);
        if (!u && !HEIC.test(path)) {                       // (a HEIC gets its thumbnail when it has been converted, see thumbFromBlob)
          u = await makeThumb(f); if (u) idb.set(key, u).catch(() => { });
        }
        res(u || null);
      } catch (e) { res(null); }
    });
  });
  thumbMem.set(path, pr); return pr;
}
async function thumbFromBlob(path, blob) {
  try {
    const f = await getFile(path), key = thumbKey(path, f); let u = await idb.get(key);
    if (!u) {
      u = await makeThumb(blob); if (u) idb.set(key, u).catch(() => { });
    }
    thumbMem.set(path, Promise.resolve(u));
    const R = ROWS.get(path); if (R) R.row.querySelector('.th').src = u;
  } catch (e) { }
}
const cropMem = new Map(); let bmpCache = null, decodeQ = Promise.resolve();
function withBitmap(path, fn) {                             // decode a full photo once, draw all the crops that need it, then free it
  return (decodeQ = decodeQ.then(async () => {
    if (!bmpCache || bmpCache.path !== path) { if (bmpCache) bmpCache.bmp.close(); bmpCache = null; bmpCache = { path, bmp: await createImageBitmap(await getImageBlob(path)) }; }
    return fn(bmpCache.bmp);
  }));
}
function drawCrop(src, b) {
  const s = Math.min(160 / b.w, 90 / b.h, 2), W = Math.max(8, Math.round(b.w * s)), H = Math.max(8, Math.round(b.h * s));
  const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
  x.translate(W / 2, H / 2); x.scale(s, s); x.rotate(-rad(b.angle)); x.translate(-b.cx, -b.cy); x.drawImage(src, 0, 0);
  return c.toDataURL('image/jpeg', 0.7);
}
function cropOf(app) {
  const key = app.photo + '|' + JSON.stringify(app.box);
  if (cropMem.has(key)) return cropMem.get(key);
  let pr;
  if (app.photo === curPath && natW && !loading) { try { pr = Promise.resolve(drawCrop($('#img'), app.box)); } catch (e) { pr = Promise.resolve(null); } }
  else pr = withBitmap(app.photo, bmp => drawCrop(bmp, app.box)).catch(() => null);
  cropMem.set(key, pr); if (cropMem.size > 500) cropMem.delete(cropMem.keys().next().value);
  return pr;
}

// ───────────────────────── mini-map of photo positions ─────────────────────────
let MAPXY = [], mapRaf = 0;
const drawMapSoon = () => { if (!mapRaf) mapRaf = requestAnimationFrame(drawMap); };
function buildMap() { const n = FILES.filter(F => { const e = (META[F.path] || {}).exif; return e && e.lat != null && e.lon != null; }).length; $('#minimap').style.display = n > 1 ? 'block' : 'none'; drawMapSoon(); }
function drawMap() {
  mapRaf = 0; const c = $('#minimap'); if (c.style.display === 'none' || !c.clientWidth) return;
  const dpr = window.devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  const x = c.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, w, h);
  const pts = []; FILES.forEach((F, i) => { const e = (META[F.path] || {}).exif; if (e && e.lat != null && e.lon != null) pts.push({ i, lat: e.lat, lon: e.lon, st: statusPC(F.path) }); });
  if (pts.length < 2) return;
  const k = Math.cos(pts.reduce((a, p) => a + p.lat, 0) / pts.length * Math.PI / 180), X = p => p.lon * k, Y = p => -p.lat;
  const xs = pts.map(X), ys = pts.map(Y), x0 = Math.min(...xs), y0 = Math.min(...ys), sx = (Math.max(...xs) - x0) || 1e-9, sy = (Math.max(...ys) - y0) || 1e-9;
  const sc = Math.min((w - 20) / sx, (h - 20) / sy), ox = (w - sx * sc) / 2, oy = (h - sy * sc) / 2;
  MAPXY = pts.map(p => ({ i: p.i, st: p.st, x: ox + (X(p) - x0) * sc, y: oy + (Y(p) - y0) * sc }));
  const col = { todo: '#a39b8b', progress: '#c98a1f', done: '#3c6a4c', excluded: '#a83a2e' };
  for (const st of ['todo', 'progress', 'done']) for (const p of MAPXY) if (p.st === st) { x.fillStyle = col[st]; x.beginPath(); x.arc(p.x, p.y, 3, 0, 7); x.fill(); }
  const c0 = MAPXY.find(p => p.i === cur); if (c0) { x.strokeStyle = '#9b4a24'; x.lineWidth = 2; x.beginPath(); x.arc(c0.x, c0.y, 6, 0, 7); x.stroke(); }
}
$('#minimap').onclick = ev => {
  const r = ev.target.getBoundingClientRect(), mx = ev.clientX - r.left, my = ev.clientY - r.top; let best = null, bd = 100;
  for (const p of MAPXY) { const d = (p.x - mx) ** 2 + (p.y - my) ** 2; if (d < bd) { bd = d; best = p; } }
  if (best) showPhoto(best.i);
};

// ───────────────────────── photo bar and hint line ─────────────────────────
function renderBar() {
  const b = $('#photobar'); b.replaceChildren();
  if (!curPath) return;
  const st = statusPC(curPath), ex = (META[curPath] || {}).exif, c = PC.get(curPath);
  b.append(el('button', { class: 'btn ic', onclick: () => go(-1), title: 'Previous photo (←)' }, '‹'), el('span', { class: 'nm', title: curPath }, (dirOf(curPath) ? dirOf(curPath).split('/').slice(-1)[0] + ' / ' : '') + baseName(curPath).trim()),
    el('button', { class: 'btn ic', onclick: () => go(1), title: 'Next photo (→)' }, '›'),
    el('span', { class: 'meta' }, `${cur + 1}/${FILES.length} · ${STATUS_TXT[st]}`),
    c && c.bad ? el('span', { class: 'meta bad', title: `${c.bad} sign(s) still need something · E goes to the next one` }, `${c.bad} to label`) : null,
    el('span', { class: 'meta gps', title: ex && ex.lat != null ? `GPS from the photo: ${ex.lat}, ${ex.lon}` : 'GPS from the photo (EXIF)' }, ex && ex.lat != null ? `${ex.lat.toFixed(5)}, ${ex.lon.toFixed(5)}` : (ex ? 'no GPS' : '')),
    el('span', { style: 'flex:1' }));
  if (st === 'excluded') b.append(el('button', { class: 'btn', onclick: toggleExclude, title: 'X' }, 'Restore photo', el('kbd', {}, 'X')));
  else b.append((st === 'done' ? el('button', { class: 'btn', id: 'b-reopen', onclick: reopenPhoto, title: 'Make this photo unfinished again, so you can change it' }, 'Reopen')
      : el('button', { class: 'btn ok', onclick: toggleDone, title: 'Finish the photo and go to the next unfinished one (Enter)' }, 'Finish photo', el('kbd', {}, '↵'))),
    el('button', { class: 'btn danger', onclick: doExclude, title: 'Leave this photo out (X, undo with Ctrl+Z)' }, 'Leave out', el('kbd', {}, 'X')), el('button', { class: 'btn', onclick: fitView, title: 'Fit to window (F)' }, 'Fit'));
}
function updHint() {
  const h = $('#hint'); let t = '';
  if (!curPath || loading || loadErr) t = '';
  else if (statusPC(curPath) === 'excluded') t = 'This photo is left out. Press X or click Restore photo to bring it back.';
  else if (tool === 'sign' || tool === 'blur') t = `Drag on the photo to draw a ${tool} box · Esc cancels` + (prefs.sticky || stickyNow ? ' · tool stays on (V to stop)' : ` · Shift+${tool[0].toUpperCase()} keeps it on`);
  else if (SEL.length === 1) t = SEL[0].id[0] === 'k' ? 'Drag an edge or corner to resize · round handle rotates · Del delete · Tab next box' : '1–9 add a language · L type a language · Tab next box · Z zoom · Del delete';
  else if (SEL.length > 1) t = 'Shift-click adds / removes boxes · labels in the panel apply to all selected signs';
  else t = 'S sign box · B blur box · Enter finish photo · X leave out · N next unfinished photo · E next sign to fix · ← → photos · ? all keys';
  h.textContent = t; h.style.display = t ? 'block' : 'none';
}

// ───────────────────────── label panel ─────────────────────────
function pick(t, sid, key) { toggleVal(t, holder(sid, t), key); commit(); }
// one click for several selected signs: if all of them have the label it is removed from all, otherwise added to all
function pickMany(t, sids, key) {
  const hs = [...new Set(sids.map(sid => holder(sid, t)))], has = h => (h[t.key] || []).includes(key), allOn = hs.every(has);
  for (const h of hs) if (allOn ? has(h) : !has(h)) toggleVal(t, h, key);
  commit();
}
// A label list. Lists with more than BIG_LIST options (Concept, Placement …) get their own filter bar and a scrolling box,
// and fold up to one line that shows what is chosen.
const BIG_LIST = 10, taxQ = {}; let taxFocus = null;
function taxSection(t, stateOf, onPick, onAddSub, nHolders) {
  const big = t.values.length > BIG_LIST, q = (taxQ[t.key] || '').trim().toLowerCase();
  const label = v => v.label, parentOf = v => (v.parent ? t.values.find(x => x.key === v.parent) : null);
  const chosen = t.values.filter(v => stateOf(v) === 'on');
  const mk = v => { const st = stateOf(v), par = q && parentOf(v);
    return el('button', { class: 'chip' + (st === 'on' ? ' on' : st === 'part' ? ' part' : ''), title: v.description || '', 'data-val': v.key,
      onclick: () => { if (big) taxFocus = t.key; onPick(v); } }, par ? el('small', { style: 'margin:0 3px 0 0' }, par.label + ' ›') : null, label(v)); };
  const body = el('div');
  if (big) {
    const inp = el('input', { class: 'tax-filter', 'data-tax': t.key, placeholder: `Filter ${t.name.toLowerCase()}… (${t.values.length} options)`, value: taxQ[t.key] || '',
      oninput: ev => { taxQ[t.key] = ev.target.value; const pos = ev.target.selectionStart; taxFocus = t.key; renderPanel(); const n = document.querySelector(`#right .tax-filter[data-tax="${t.key}"]`); if (n) n.setSelectionRange(pos, pos); },
      onkeydown: ev => {
        if (ev.key === 'Escape') { if (taxQ[t.key]) { taxQ[t.key] = ''; taxFocus = t.key; renderPanel(); } else ev.target.blur(); }
        else if (ev.key === 'Enter') { const b = ev.target.parentNode.querySelector('.taxlist .chip'); if (b) { taxQ[t.key] = ''; b.click(); } }
      } });
    body.append(inp);
  }
  const list = el('div', { class: big ? 'taxlist' : '' });
  if (q) {
    const hits = t.values.filter(v => v.label.toLowerCase().includes(q) || (parentOf(v) && parentOf(v).label.toLowerCase().includes(q)));
    list.append(hits.length ? el('div', { class: 'chips' }, hits.map(mk)) : el('span', { class: 'muted small' }, 'No label matches.'));
  } else {
    const tops = t.values.filter(v => !v.parent);
    list.append(el('div', { class: 'chips' }, tops.map(mk)));
    if (t.hier) for (const p of tops.filter(v => stateOf(v) !== 'off')) {
      const subs = t.values.filter(v => v.parent === p.key);
      const add = onAddSub ? el('input', { placeholder: `+ sub-${p.label}`, size: 14, onkeydown: ev => { if (ev.key === 'Enter' && ev.target.value.trim()) { if (big) taxFocus = null; onAddSub(p, ev.target.value.trim()); } } }) : null;
      if (subs.length || add) list.append(el('div', { class: 'sub' }, el('div', { class: 'small muted' }, p.label + ' →'), el('div', { class: 'chips' }, subs.map(mk), add)));
    }
  }
  body.append(list);
  const open = taxOpen[t.key] !== undefined ? taxOpen[t.key] : (!big || chosen.length > 0 || !!q);       // your own fold / unfold is remembered
  const shown = chosen.map(label).join(', ');
  const sum = el('summary', { onclick: () => { taxOpen[t.key] = !d.open; } }, t.name, t.required ? el('span', { class: 'req' }, ' *') : null, effLevel(t) === 'actor' ? ' (actor)' : '',
    big && shown ? el('span', { class: 'chosen', title: shown }, ' · ' + (nHolders > 1 ? `${chosen.length} on all selected` : shown)) : null);
  const d = el('details', { class: 'tax', open: open ? true : null }, sum, body);
  return d;
}
function signTax(t, sid) {
  const has = v => (holder(sid, t)[t.key] || []).includes(v.key);
  return taxSection(t, v => (has(v) ? 'on' : 'off'), v => pick(t, sid, v.key), taxLocked() ? null : (p, lab) => {
    let v = t.values.find(x => x.parent === p.key && x.label.toLowerCase() === lab.toLowerCase());
    if (!v) { v = { key: uniqueKey(p.key + '/' + slug(lab), t.values.map(x => x.key)), label: lab, description: '', parent: p.key }; t.values.push(v); configChanged(true); }
    const hh = holder(sid, t); if (!(hh[t.key] || []).includes(v.key)) toggleVal(t, hh, v.key); commit();
  }, 1);
}
function manyTax(t, sids) {
  const hs = [...new Set(sids.map(sid => holder(sid, t)))], cnt = v => hs.filter(h => (h[t.key] || []).includes(v.key)).length;
  return taxSection(t, v => { const n = cnt(v); return n === hs.length ? 'on' : n ? 'part' : 'off'; }, v => pickMany(t, sids, v.key), null, hs.length);
}
function focusTaxFilter() {           // keep typing in a filter bar after the panel was redrawn
  if (!taxFocus) return; const n = document.querySelector(`#right .tax-filter[data-tax="${taxFocus}"]`); taxFocus = null;
  if (n) { n.focus(); const e = n.value.length; if (document.activeElement === n && n.selectionStart === 0) n.setSelectionRange(e, e); }
}
let focusPair = false;
function updLangList() {
  const used = Object.values(S.signs).flatMap(x => x.pairs), q = S.config.pairs;
  const fill = (id, arr) => $(id).replaceChildren(...[...new Set(arr.filter(Boolean))].sort().map(v => el('option', { value: v })));
  fill('#dl-lang', [...S.config.languages, ...q.map(p => p.language)]);
  fill('#dl-script', [...S.config.scripts, ...q.map(p => p.script), ...used.map(p => p.script)]);
}
// Enter in a language field jumps to its script field; Enter in a script field (or Esc) hands the keyboard back to the photo
function fieldKey(ev, kind) {
  if (ev.key === 'Escape') { ev.target.blur(); return; }
  if (ev.key !== 'Enter') return;
  ev.preventDefault();
  const i = [...document.querySelectorAll('#right .pair-lang')].indexOf(ev.target);
  ev.target.dispatchEvent(new Event('change'));
  if (kind === 'lang') setTimeout(() => { const sc = document.querySelectorAll('#right .pair-script')[i]; if (sc) sc.focus(); }, 0);
  else setTimeout(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); }, 0);
}
function renderPanel() {
  updLangList();
  const r = $('#right'); r.replaceChildren();
  if (!curPath) { r.append(el('p', { class: 'muted' }, 'Open a folder to start.')); return; }
  if (statusPC(curPath) === 'excluded') { r.append(el('p', { class: 'muted' }, 'This photo is left out. Nothing from it is saved or exported.')); return; }
  if (!SEL.length) {
    const apps = appsIn(curPath), bl = blursIn(curPath);
    r.append(el('h3', {}, 'This photo'), el('div', { class: 'sec alist' },
      !apps.length && !bl.length ? el('p', { class: 'muted' }, 'No boxes yet. Press S and drag to draw a sign box, B for a blur box.') : null,
      apps.map(a => { const bad = signIssues(a.signId); return el('div', { class: 'it' }, el('a', { onclick: () => { SEL = [{ id: a.id }]; refresh(); } }, `Sign s${num(a.signId)}`),
        el('span', { class: 'muted small' }, S.config.actorsEnabled && S.signs[a.signId].actorId ? actorLabel(S.signs[a.signId].actorId) : ''),
        bad.length ? el('span', { class: 'badge bad' }, 'needs ' + bad.join(', ')) : null); }),
      bl.map(b => el('div', { class: 'it' }, el('a', { onclick: () => { SEL = [{ id: b.id }]; refresh(); } }, `Blur ${num(b.id)}`)))));
    return;
  }
  if (SEL[0].id[0] === 'k') {
    r.append(el('h3', {}, 'Blur box ' + num(SEL[0].id)), el('div', { class: 'sec' }, el('p', { class: 'small muted' }, 'A blur box only marks the area to blur, for example a face. Drag an edge or corner to change its size. The round handle turns it.'),
      el('button', { class: 'btn danger', onclick: () => { removeObj(SEL[0].id); SEL = []; commit(); } }, 'Delete box')));
    return;
  }
  const a = objById(SEL[0].id), sid = a.signId, s = S.signs[sid];
  if (SEL.length > 1) {
    const sids = selSigns();
    r.append(el('h3', {}, `${sids.length} signs selected`), el('div', { class: 'sec' },
      el('div', { class: 'cap' }, 'Actor'),
      S.config.actorsEnabled ? el('button', { class: 'btn ok', onclick: () => { assignActor(sids, S.signs[sids[0]].actorId); commit(); } }, `Group all under ${actorLabel(S.signs[sids[0]].actorId)}`) : el('p', { class: 'muted' }, 'Actors are switched off in Settings.'),
      el('p', { class: 'small muted' }, 'Shift-click boxes to add or remove them. Labels and languages you choose below go to all selected signs.')));
    const quick = S.config.pairs;
    if (quick.length) r.append(el('div', { class: 'sec' }, el('div', { class: 'cap' }, 'Add a language to all'), el('div', { class: 'chips' }, quick.map((pr, i) =>
      el('button', { class: 'chip pair', onclick: () => { for (const sid of sids) addPair(sid, pr); commit(); } }, el('span', { class: 'n' }, String(i + 1)), `${pr.language}${pr.script ? ' · ' + pr.script : ''}`)))));
    for (const t of S.config.taxonomies) r.append(el('div', { class: 'sec' }, manyTax(t, sids)));
    focusTaxFilter();
    return;
  }
  const apps = appsOfSign(sid), bad = signIssues(sid);
  r.append(el('h3', {}, `Sign s${num(sid)}`, bad.length ? el('span', { class: 'badge bad' }, 'needs ' + bad.join(', ')) : el('span', { class: 'badge good' }, 'complete')));
  const crop = el('img', { id: 'signcrop', alt: '', style: 'display:none' }); r.append(crop);
  cropOf(a).then(u => { if (u && crop.isConnected) { crop.src = u; crop.style.display = 'block'; } });
  const top = el('div', { class: 'sec' });
  top.append(el('div', { class: 'row' },
    el('button', { class: 'btn', onclick: () => openLink(a.id) }, 'Link to existing sign…'),
    apps.length > 1 ? el('button', { class: 'btn', onclick: () => { detach(a.id); commit(); } }, 'Make it a separate sign') : null,
    el('button', { class: 'btn danger', onclick: () => { removeObj(a.id); SEL = []; commit(); } }, 'Delete box')));
  if (apps.length > 1) top.append(el('div', { class: 'alist' }, el('div', { class: 'small muted' }, 'On these photos:'), apps.map(x => el('div', { class: 'it' },
    el('a', { onclick: () => { showPhoto(idxOf(x.photo)).then(() => { SEL = [{ id: x.id }]; refresh(); }); } }, baseName(x.photo).trim()),
    s.primaryAppearanceId === x.id ? el('span', { class: 'small', style: 'color:var(--warn)' }, '★ main photo (its location is used)') : el('button', { class: 'btn', style: 'padding:0 6px', onclick: () => { s.primaryAppearanceId = x.id; commit(); } }, 'make main photo')))));
  r.append(top);
  {
    const quick = S.config.pairs;
    const rowOf = (p, i) => {
      const edited = () => { commit(true); const t = $('#ling-auto'); if (t) t.textContent = lingOf(sid) || '—'; };
      const pn = el('input', { type: 'checkbox', class: 'pair-pn', checked: !!p.proper_name, onchange: ev => { p.proper_name = ev.target.checked; edited(); } });
      const unk = p.language ? checkLang(p.language).unknown : [];
      const warn = unk.length ? el('div', { class: 'langwarn' }, unk.flatMap(u => [
        el('span', {}, `“${u.part}” is not in your language list.`),
        u.suggest ? el('button', { class: 'btn ok', onclick: () => { p.language = p.language.split('-').map(x => (x.trim() === u.part ? u.suggest : x.trim())).join('-'); commit(); } }, `Use “${u.suggest}”`) : null,
        el('button', { class: 'btn', title: 'Add it to the suggested languages (Settings → Languages · scripts)', onclick: () => { if (!S.config.languages.includes(u.part)) S.config.languages.push(u.part); configChanged(true); } }, `Keep “${u.part}” as a new language`)])) : null;
      return [el('div', { class: 'pairrow' },
        el('input', { class: 'pair-lang', list: 'dl-lang', value: p.language, placeholder: 'language', onkeydown: ev => fieldKey(ev, 'lang'), onchange: ev => {
          const raw = ev.target.value.trim(), c = checkLang(raw);
          p.language = c.fixed; if (c.fixed !== raw) { ev.target.value = c.fixed; toast(`Written as “${c.fixed}”, the spelling in your language list`); }
          if (isIntl(p.language) && !p.proper_name) { p.proper_name = true; pn.checked = true; }
          if (c.unknown.length) commit(); else edited(); } }),
        el('input', { class: 'pair-script', list: 'dl-script', value: p.script, placeholder: 'script', onkeydown: ev => fieldKey(ev, 'script'), onchange: ev => { p.script = ev.target.value.trim(); edited(); } }),
        el('button', { class: 'btn danger pair-rm', title: 'remove this language', onclick: () => { s.pairs.splice(i, 1); commit(); } }, '×'),
        el('label', { class: 'pn', title: 'Tick if this is a name or a brand' }, pn, 'proper name')), warn];
    };
    r.append(el('div', { class: 'sec' }, el('div', { class: 'cap' }, 'Languages · scripts ', el('kbd', {}, 'L')),
      el('div', {}, s.pairs.flatMap(rowOf)),
      el('button', { class: 'btn', id: 'pair-add', onclick: () => { s.pairs.push({ language: '', script: '', proper_name: false }); focusPair = true; commit(); } }, '+ language'),
      quick.length ? el('div', { class: 'chips', style: 'margin-top:6px' }, quick.map((p, i) => { const n = s.pairs.filter(x => samePair(x, p)).length;
        return el('button', { class: 'chip pair' + (n ? ' on' : ''), title: 'key ' + (i + 1) + ' adds another row with this pair',
          onclick: () => { addPair(sid, p); commit(); } }, el('span', { class: 'n' }, String(i + 1)), `${p.language}${p.script ? ' · ' + p.script : ''}${n ? ' ×' + n : ''}`); })) : null,
      el('div', { class: 'small', style: 'margin-top:4px' }, el('span', { class: 'muted' }, 'Linguality (counted for you): '), el('b', { id: 'ling-auto' }, lingOf(sid) || '—'))));
    if (focusPair) { focusPair = false; const ins = r.querySelectorAll('.pair-lang'); if (ins.length) ins[ins.length - 1].focus(); }
  }
  if (S.config.actorsEnabled) {
    const n = Object.values(S.signs).filter(z => z.actorId === s.actorId).length;
    const nm = el('input', { id: 'actor-name', placeholder: 'name (optional)', value: (S.actors[s.actorId] || {}).name || '', style: 'flex:1;min-width:0', onchange: ev => {
      const ac = S.actors[s.actorId]; if (!ac) return; const v = ev.target.value.trim(); if (v) ac.name = v; else delete ac.name; commit(); } });
    r.append(el('div', { class: 'sec' }, el('div', { class: 'row' }, el('b', {}, 'Actor'), el('button', { class: 'btn', id: 'actor-pick', title: 'Choose another actor or start a new one', onclick: () => openActorPicker(sid) }, `${actorLabel(s.actorId)} · ${n} sign${n > 1 ? 's' : ''} ▾`)),
      el('div', { class: 'row' }, nm), el('div', { class: 'small muted' }, 'Leave the name empty to keep "Actor ' + num(s.actorId) + '".')));
  }
  for (const t of S.config.taxonomies) r.append(el('div', { class: 'sec' }, signTax(t, sid)));
  focusTaxFilter();
}

// ───────────────────────── pickers: link a box to a sign, choose an actor (with crops) ─────────────────────────
function openPicker(title, items, onPick, button) {
  const d = $('#dlg-link'), list = el('div'), body = el('div', { class: 'dbody', style: 'width:600px' });
  const filt = el('input', { placeholder: 'filter…', style: 'width:100%;margin-bottom:6px', oninput: () => draw() });
  const io = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) { io.unobserve(e.target); const it = e.target._it; if (it.app) cropOf(it.app).then(u => { if (u) e.target.querySelector('img').src = u; }); } }, { root: body });
  function draw() {
    list.replaceChildren(); io.disconnect();
    const q = filt.value.trim().toLowerCase(); let n = 0;
    for (const it of items) {
      if (q && !it.text.toLowerCase().includes(q)) continue; if (n++ >= 200) break;
      const row = el('div', { class: 'pk' }, el('img', { alt: '' }), el('div', { style: 'flex:1;min-width:0' }, el('div', {}, el('b', {}, it.title)), el('div', { class: 'small muted' }, it.sub || '')),
        el('button', { class: 'btn', 'data-pick': it.id, onclick: () => { d.close(); onPick(it.id); } }, button || 'Choose'));
      row._it = it; list.append(row); io.observe(row);
    }
    if (!n) list.append(el('p', { class: 'muted' }, 'There is nothing to choose from yet.'));
  }
  body.append(filt, list);
  d.replaceChildren(el('div', { class: 'dhead' }, el('b', { style: 'flex:1' }, title), el('button', { class: 'btn', onclick: () => d.close() }, '✕')), body);
  draw(); d.showModal(); filt.focus();
}
function openLink(pid) {
  const a = objById(pid), here = idxOf(a.photo), appsBy = {};
  for (const x of S.appearances) (appsBy[x.signId] = appsBy[x.signId] || []).push(x);
  const items = Object.keys(S.signs).filter(id => id !== a.signId && appsBy[id]).map(id => {
    const aps = appsBy[id], sg = S.signs[id], prim = aps.find(x => x.id === sg.primaryAppearanceId) || aps[0], an = S.config.actorsEnabled && sg.actorId ? actorLabel(sg.actorId) : '';
    return { id, app: prim, d: Math.min(...aps.map(x => Math.abs(idxOf(x.photo) - here))), title: `s${num(id)}${an ? ' · ' + an : ''}`,
      sub: aps.map(x => baseName(x.photo).trim()).join(', ') + (sg.pairs.length ? ' · ' + sg.pairs.map(p => p.language).filter(Boolean).join('/') : ''), text: `s${num(id)} ${an} ${aps.map(x => x.photo).join(' ')}` };
  }).sort((x, y) => x.d - y.d);
  openPicker('Link this box to a sign you already have (nearest photos first)', items, id => { linkTo(pid, id); SEL = [{ id: pid }]; commit(); }, 'Link');
}
function openActorPicker(sid) {
  const s = S.signs[sid], a0 = appsOfSign(sid)[0], here = a0 ? idxOf(a0.photo) : 0, bySign = {}, byActor = {};
  for (const x of S.appearances) (bySign[x.signId] = bySign[x.signId] || []).push(x);
  for (const [id, sg] of Object.entries(S.signs)) if (sg.actorId) (byActor[sg.actorId] = byActor[sg.actorId] || []).push(id);
  const items = Object.keys(S.actors).filter(aid => byActor[aid]).map(aid => {
    const ss = byActor[aid], aps = ss.flatMap(id => bySign[id] || []), photos = [...new Set(aps.map(x => baseName(x.photo).trim()))];
    return { id: aid, app: aps[0], d: aps.length ? Math.min(...aps.map(x => Math.abs(idxOf(x.photo) - here))) : 1e9, title: actorLabel(aid) + (aid === s.actorId ? '  (current)' : ''),
      sub: `${ss.length} sign${ss.length > 1 ? 's' : ''} · ${photos.slice(0, 3).join(', ')}${photos.length > 3 ? '…' : ''}`, text: `${actorLabel(aid)} ${photos.join(' ')}` };
  }).sort((x, y) => x.d - y.d);
  items.unshift({ id: 'new', title: '+ New actor', sub: 'Give this sign its own actor', text: 'new actor' });
  openPicker('Choose the actor (owner) of this sign. Nearest photos first.', items, id => { assignActor([sid], id); commit(); }, 'Choose');
}

// ───────────────────────── settings ─────────────────────────
let selTax = null;
function configChanged(keepUndo) {
  pruneLabels(); ensureActors();
  if (!keepUndo) { undoSt = []; redoSt = []; }
  snapCur = takeSnap(snapCur); markDirty(); refresh();
  if ($('#dlg-settings').open) renderSettings();
}
function usedCount(t, vkey) {
  let n = 0; const chk = h => { const v = h[t.key]; if (v && (!vkey || v.includes(vkey))) n++; };
  Object.values(S.signs).forEach(s => chk(s.labels)); Object.values(S.actors).forEach(a => chk(a.labels)); return n;
}
function openSettings() { $('#dlg-settings').showModal(); renderSettings(); }
let stab = 'tax';
function renderSettings() {
  const d = $('#dlg-settings'), tabs = [['tax', 'Taxonomies'], ['pairs', 'Languages · scripts'], ['gen', 'Actors'], ['proj', 'Project'], ['bk', 'Backups'], ['combine', 'Combine projects'], ['ui', 'Interface'], ['share', 'Config ID & sharing']];
  const body = el('div', { class: 'dbody' });
  d.replaceChildren(el('div', { class: 'dhead' }, el('div', { class: 'tabs' }, tabs.map(([k, l]) => el('button', { class: 'btn' + (stab === k ? ' on' : ''), onclick: () => { stab = k; renderSettings(); } }, l))),
    teamBadge(), el('span', { class: 'cfgid', title: 'Config ID: the same number means the same taxonomy' }, fmtId(configId(S.config))), el('button', { class: 'btn', onclick: () => d.close() }, 'Close')), body);
  if (stab === 'tax') { settingsTax(body); lockView(body); } else if (stab === 'pairs') settingsPairs(body); else if (stab === 'gen') { settingsGen(body); lockView(body); } else if (stab === 'proj') settingsProject(body); else if (stab === 'bk') settingsBackups(body); else if (stab === 'combine') settingsCombine(body); else if (stab === 'ui') settingsUI(body); else settingsShare(body);
}
function settingsTax(body) {
  const cfg = S.config, lib = P.library;
  const list = el('div', { class: 'tlist' }, el('div', { class: 'small muted' }, 'Tick the taxonomies you want to use'));
  for (const lt of lib) {
    const on = cfg.taxonomies.find(t => t.key === lt.key);
    list.append(el('div', { class: 'tl' + (selTax === lt.key ? ' sel' : '') },
      el('input', { type: 'checkbox', checked: !!on, onchange: ev => {
        if (ev.target.checked) { cfg.taxonomies.push(clone(lt)); selTax = lt.key; }
        else { if (usedCount(on) && !confirm(`${usedCount(on)} annotation(s) use "${on.name}". Remove the taxonomy and those labels?`)) { ev.target.checked = true; return; }
          cfg.taxonomies = cfg.taxonomies.filter(t => t.key !== lt.key); }
        configChanged(); } }),
      el('span', { onclick: () => { selTax = lt.key; renderSettings(); }, style: 'flex:1;cursor:pointer' }, lt.name)));
  }
  const custom = cfg.taxonomies.filter(t => !lib.some(l => l.key === t.key));
  if (custom.length) list.append(el('div', { class: 'small muted', style: 'margin-top:8px' }, 'Custom'));
  for (const t of custom) list.append(el('div', { class: 'tl' + (selTax === t.key ? ' sel' : '') }, el('span', { style: 'flex:1', onclick: () => { selTax = t.key; renderSettings(); } }, t.name),
    el('button', { class: 'btn danger', style: 'padding:0 6px', onclick: () => { if (usedCount(t) && !confirm(`${usedCount(t)} annotation(s) use "${t.name}". Delete?`)) return;
      cfg.taxonomies = cfg.taxonomies.filter(x => x !== t); selTax = null; configChanged(); } }, '×')));
  list.append(el('button', { class: 'btn', style: 'margin-top:8px', onclick: () => {
    const name = prompt('Name of the new taxonomy?'); if (!name) return;
    const key = uniqueKey(slug(name), cfg.taxonomies.map(t => t.key));
    cfg.taxonomies.push({ key, name, level: 'sign', select: 'single', required: false, hier: false, values: [] }); selTax = key; configChanged(); } }, '+ New taxonomy'));
  const ed = el('div');
  const t = cfg.taxonomies.find(x => x.key === selTax), pv = !t && lib.find(x => x.key === selTax);
  if (pv) {      // a library taxonomy that is not ticked: read-only preview
    ed.append(el('p', {}, el('b', {}, pv.name), ` · level: ${pv.level} · ${pv.select === 'multi' ? 'several labels allowed' : 'one label'}${pv.required ? ' · required' : ''}`),
      el('p', { class: 'muted small' }, 'Not used in this project. Tick it on the left to use it.'),
      el('table', { class: 'vals' }, el('tr', {}, el('th', {}, 'Label'), el('th', {}, 'Description')),
        pv.values.map(v => el('tr', {}, el('td', { style: v.parent ? 'padding-left:18px' : '' }, v.label), el('td', { class: 'muted' }, v.description || '')))));
  } else if (!t) ed.append(el('p', { class: 'muted' }, 'Click a ticked taxonomy to change its labels and settings.'));
  else {
    const isLib = lib.find(l => l.key === t.key);
    ed.append(el('div', { class: 'row' }, el('b', {}, 'Name'), el('input', { value: t.name, onchange: ev => { t.name = ev.target.value; configChanged(true); } }),
      el('b', {}, 'Level'), el('select', { value: t.level, onchange: ev => { if (usedCount(t) && !confirm('Changing the level removes the labels of this taxonomy from your annotations. Continue?')) { renderSettings(); return; }
          Object.values(S.signs).forEach(s => delete s.labels[t.key]); Object.values(S.actors).forEach(a => delete a.labels[t.key]); t.level = ev.target.value; configChanged(); } },
        el('option', { value: 'sign' }, 'sign'), el('option', { value: 'actor' }, 'actor')),
      el('b', {}, 'Select'), el('select', { value: t.select, onchange: ev => { t.select = ev.target.value; configChanged(true); } }, el('option', { value: 'single' }, 'single'), el('option', { value: 'multi' }, 'multi')),
      el('label', {}, el('input', { type: 'checkbox', checked: t.required, onchange: ev => { t.required = ev.target.checked; configChanged(true); } }), ' required'),
      t.key === 'concept' ? el('label', {}, el('input', { type: 'checkbox', checked: t.hier, onchange: ev => { t.hier = ev.target.checked; if (t.hier) t.select = 'multi'; configChanged(true); } }), ' has sub-labels') : null));      // only Concept has two levels
    const tb = el('table', { class: 'vals' }, el('tr', {}, el('th', {}, 'Label'), el('th', {}, 'Description (shown when you point at the label)'), t.hier ? el('th', {}, 'Parent') : null, el('th', {})));
    for (const v of t.values) tb.append(el('tr', {}, el('td', {}, el('input', { value: v.label, onchange: ev => { v.label = ev.target.value; configChanged(true); } })),
      el('td', {}, el('input', { value: v.description || '', onchange: ev => { v.description = ev.target.value; markDirty(); } })),
      t.hier ? el('td', {}, el('select', { value: v.parent || '', onchange: ev => { v.parent = ev.target.value || undefined; configChanged(true); } }, el('option', { value: '' }, '—'), t.values.filter(x => !x.parent && x !== v).map(x => el('option', { value: x.key }, x.label)))) : null,
      el('td', {}, el('button', { class: 'btn danger', style: 'padding:0 6px', onclick: () => {
        const n = usedCount(t, v.key); if (n && !confirm(`${n} annotation(s) use "${v.label}". Remove the label?`)) return;
        t.values = t.values.filter(x => x !== v && x.parent !== v.key); configChanged(); } }, '×'))));
    ed.append(tb, el('div', { class: 'row' }, el('button', { class: 'btn', onclick: () => {
      const l = prompt('New label?'); if (!l) return; t.values.push({ key: uniqueKey(slug(l), t.values.map(x => x.key)), label: l, description: '' }); configChanged(); } }, '+ label'),
      isLib ? el('button', { class: 'btn', onclick: () => { if (!confirm('Reset all labels of this taxonomy to the standard list?')) return; Object.assign(t, clone(isLib), { required: t.required, level: t.level }); configChanged(); } }, 'Reset to the standard list') : null));
  }
  body.append(el('div', { class: 'cols' }, list, ed));
}
function settingsPairs(body) {
  const cfg = S.config;
  const col = (title, key, lib, one) => {
    const all = [...new Set([...lib, ...cfg[key]])], inp = el('input', { placeholder: `add ${one}…`, size: 14 });
    const add = () => { const v = inp.value.trim(); if (v && !cfg[key].includes(v)) { cfg[key].push(v); configChanged(true); } };
    inp.onkeydown = ev => { if (ev.key === 'Enter') add(); };
    return el('div', {}, el('div', { class: 'row' }, el('b', {}, title), el('button', { class: 'btn', onclick: () => { cfg[key] = all.slice(); configChanged(true); } }, 'all'),
        el('button', { class: 'btn', onclick: () => { cfg[key] = []; configChanged(true); } }, 'none')),
      el('div', { class: 'tlist', style: 'max-height:230px;overflow:auto;border:1px solid var(--line);border-radius:7px;padding:4px' }, all.map(v => el('label', { class: 'tl' },
        el('input', { type: 'checkbox', checked: cfg[key].includes(v), onchange: ev => { cfg[key] = ev.target.checked ? [...cfg[key], v] : cfg[key].filter(x => x !== v); configChanged(true); } }),
        el('span', {}, v), lib.includes(v) ? null : el('span', { class: 'muted small' }, ' (custom)')))),
      el('div', { class: 'row' }, inp, el('button', { class: 'btn', onclick: add }, '+ add')));
  };
  body.append(el('p', { class: 'muted small' }, 'The ticked languages and scripts are suggested when you type on a sign. You can always type something else. Linguality is counted from the languages.'),
    el('div', { class: 'cols', style: 'grid-template-columns:1fr 1fr' }, col('Suggested languages', 'languages', P.languages, 'language'), col('Suggested scripts', 'scripts', P.scripts, 'script')),
    el('hr', { style: 'border-color:var(--line);margin:14px 0' }),
    el('b', {}, 'Language buttons'), el('p', { class: 'muted small' }, 'One click, or keys 1–9, adds that language and script to a sign.'));
  cfg.pairs.forEach((p, i) => body.append(el('div', { class: 'row' }, el('b', {}, String(i + 1)),
    el('input', { value: p.language, list: 'dl-lang', placeholder: 'language', onchange: ev => { p.language = ev.target.value.trim(); configChanged(true); } }),
    el('input', { value: p.script, list: 'dl-script', placeholder: 'script (optional)', onchange: ev => { p.script = ev.target.value.trim(); configChanged(true); } }),
    el('button', { class: 'btn', disabled: i ? null : true, onclick: () => { [cfg.pairs[i - 1], cfg.pairs[i]] = [cfg.pairs[i], cfg.pairs[i - 1]]; configChanged(true); } }, '↑'),
    el('button', { class: 'btn danger', onclick: () => { cfg.pairs.splice(i, 1); configChanged(); } }, '×'))));
  const nl = el('input', { placeholder: 'language', list: 'dl-lang' }), ns = el('input', { placeholder: 'script (optional)', list: 'dl-script' });
  body.append(el('div', { class: 'row' }, nl, ns, el('button', { class: 'btn ok', onclick: () => {
    if (!nl.value.trim()) return; cfg.pairs.push({ key: uniqueKey(slug(nl.value + '-' + ns.value), cfg.pairs.map(p => p.key)), language: nl.value.trim(), script: ns.value.trim() }); configChanged(); } }, '+ add button')));
  // how linguality is counted
  const lr = lingRule(), setLR = (k, v) => { cfg.linguality = { ...lr, [k]: v }; configChanged(true); };
  body.append(el('hr', { style: 'border-color:var(--line);margin:14px 0' }),
    el('b', {}, 'Counting linguality'),
    el('p', { class: 'muted small' }, 'Linguality (monolingual, bilingual …) is counted from the languages of each sign. Here you decide what counts as a language. This changes the linguality of all signs, also the ones you already annotated, and the analysis (ll_project.py) counts the same way.'),
    el('label', { class: 'tl' }, el('input', { type: 'checkbox', id: 'ling-und', checked: lr.und, onchange: ev => setLR('und', ev.target.checked) }), ' Count “Und” (undetermined) as a language'),
    el('label', { class: 'tl' }, el('input', { type: 'checkbox', id: 'ling-intl', checked: lr.intl, onchange: ev => setLR('intl', ev.target.checked) }), ' Count “International” as a language'),
    el('div', { class: 'small', style: 'margin-top:6px' }, 'A tag with two languages, such as “Kyrgyz-Russian”, counts as:'),
    el('label', { class: 'tl' }, el('input', { type: 'radio', name: 'ling-blend', id: 'ling-split', checked: lr.blend !== 'one', onchange: () => setLR('blend', 'split') }), ' two languages (Kyrgyz and Russian)'),
    el('label', { class: 'tl' }, el('input', { type: 'radio', name: 'ling-blend', id: 'ling-one', checked: lr.blend === 'one', onchange: () => setLR('blend', 'one') }), ' one language'));
}
function settingsGen(body) {
  body.append(el('label', {}, el('input', { type: 'checkbox', checked: S.config.actorsEnabled, onchange: ev => {
    if (!ev.target.checked && Object.keys(S.actors).length && !confirm('Switch actors off? Your actors are kept but not used, and all labels are given per sign.')) { ev.target.checked = true; return; }
    S.config.actorsEnabled = ev.target.checked; configChanged(); } }), ' Use actors (group several signs under one owner, such as a shop)'),
  el('p', { class: 'muted small' }, 'When actors are on, every new sign gets its own actor (Actor 1, Actor 2 …). To group signs, Shift-click their boxes, or use the Actor button on a sign. Taxonomies set to the actor level are filled in once per actor.'));
}
async function packCfg(team) {           // a share code: the whole setup, marked as a team setup
  const cs = new Blob([JSON.stringify({ v: 2, team: !!team, config: S.config })]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return 'LLC1.' + b64(new Uint8Array(await new Response(cs).arrayBuffer()));
}
async function unpackCfg(code) {
  const ds = new Blob([unb64(code.trim().replace(/^LLC1\./, ''))]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return JSON.parse(await new Response(ds).text());
}
// labels used in the annotations that a taxonomy would not have (they would be removed from the annotations)
function labelsLost(taxonomies) {
  const known = Object.fromEntries(taxonomies.map(t => [t.key, new Set(t.values.map(v => v.key))])); let n = 0;
  const count = h => { for (const [k, vs] of Object.entries(h || {})) for (const v of vs) if (!known[k] || !known[k].has(v)) n++; };
  Object.values(S.signs).forEach(s => count(s.labels)); Object.values(S.actors).forEach(a => count(a.labels));
  return n;
}
// what differs between two taxonomies (for people: "added: Concept › bakery")
function taxDiff(from, to) {
  const out = { added: [], removed: [], changed: [] }, name = (t, v, all) => { const p = v.parent && all.find(x => x.key === v.parent); return `${t.name} › ${p ? p.label + ' › ' : ''}${v.label}`; };
  if (!!from.actorsEnabled !== !!to.actorsEnabled) out.changed.push(`actors switched ${to.actorsEnabled ? 'on' : 'off'}`);
  for (const t of to.taxonomies) {
    const f = from.taxonomies.find(x => x.key === t.key);
    if (!f) { out.added.push(`taxonomy ${t.name}`); continue; }
    if (f.name !== t.name) out.changed.push(`taxonomy ${f.name} renamed to ${t.name}`);
    if ((f.select || 'single') !== (t.select || 'single')) out.changed.push(`${t.name}: ${t.select === 'multi' ? 'several labels allowed' : 'one label only'}`);
    if ((f.level || 'sign') !== (t.level || 'sign')) out.changed.push(`${t.name}: now on ${t.level} level`);
    if (!!f.hier !== !!t.hier) out.changed.push(`${t.name}: sub-labels ${t.hier ? 'on' : 'off'}`);
    for (const v of t.values) { const fv = f.values.find(x => x.key === v.key);
      if (!fv) out.added.push(name(t, v, t.values));
      else if (fv.label !== v.label || (fv.parent || '') !== (v.parent || '')) out.changed.push(`${name(f, fv, f.values)} → ${name(t, v, t.values)}`); }
    for (const fv of f.values) if (!t.values.some(x => x.key === fv.key)) out.removed.push(name(f, fv, f.values));
  }
  for (const f of from.taxonomies) if (!to.taxonomies.some(x => x.key === f.key)) out.removed.push(`taxonomy ${f.name}`);
  return out;
}
function teamBadge() {
  if (!S.team) return null;
  const same = S.team.id === configId(S.config);
  return el('span', { class: 'teambadge ' + (same ? 'ok' : 'off'), title: same ? 'The taxonomy is the same as the team’s' : 'The taxonomy is different from the team’s (Settings → Config ID & sharing)' },
    same ? (S.team.locked ? 'team setup · locked' : 'team setup · unlocked') : 'differs from the team setup');
}
// a locked taxonomy: Settings shows it, but nothing can be edited until it is unlocked
function lockView(body) {
  if (!taxLocked()) return;
  body.querySelectorAll('input, select, textarea, button').forEach(x => { x.disabled = true; });
  body.prepend(el('div', { class: 'warnbox', id: 'lock-note' }, el('b', {}, 'The taxonomy is locked'), '. It comes from a team setup, so everyone with Config ID ', el('span', { class: 'cfgid', style: 'font-size:13px' }, fmtId(S.team.id)), ' uses the same labels. ',
    el('button', { class: 'btn', id: 'tax-unlock', onclick: unlockTaxonomy }, 'Unlock taxonomy…')));
}
async function unlockTaxonomy() {
  const v = await ask('Unlock the taxonomy?', el('div', {}, el('p', {}, `If you change labels, your taxonomy will no longer be the same as the team’s (Config ID ${fmtId(S.team.id)}).`),
    el('p', {}, 'You can still try things out or suggest a change. Settings → Config ID & sharing shows what is different. From there you can share your version as a new team setup, or go back to the team’s taxonomy. When work is combined, new labels are added automatically.')),
    [{ label: 'Unlock', cls: 'primary', value: true, id: 'unlock-ok' }, { label: 'Keep locked', value: false }]);
  if (!v) return;
  S.team.locked = false; markDirty(); renderSettings(); renderPanel(); toast('Taxonomy unlocked.');
}
async function restoreTeamTaxonomy() {
  const lost = labelsLost(S.team.taxonomies), d = taxDiff(S.team, S.config);
  const v = await ask('Bring back the team taxonomy?', el('div', {},
    el('p', {}, `Your taxonomy goes back to the team setup (Config ID ${fmtId(S.team.id)}) and is locked again. Your language buttons and language lists stay as they are.`),
    d.added.length ? el('p', {}, 'The labels you added are removed: ', d.added.join(', ') + '.') : null,
    el('p', {}, lost ? `${lost} label${lost > 1 ? 's' : ''} in your annotations ${lost > 1 ? 'are' : 'is'} not in the team taxonomy and will be removed. A backup is made first (Settings → Backups).` : 'None of your annotations loses a label.')),
    [{ label: 'Bring back the team taxonomy', cls: 'primary', value: true, id: 'team-restore-ok' }, { label: 'Cancel', value: false }]);
  if (!v) return;
  if (lost) await writeBackup('before-team-taxonomy');
  S.config.taxonomies = clone(S.team.taxonomies); S.config.actorsEnabled = S.team.actorsEnabled; S.team.locked = true;
  configChanged(); toast('The team taxonomy is back.');
}
async function shareTeam(asFile) {
  S.team = { ...teamSnapshot(S.config), locked: true }; markDirty();
  renderPanel();
  if (asFile) download(`ll_team_setup_${fmtId(S.team.id)}.json`, JSON.stringify({ id: S.team.id, team: true, config: S.config }, null, 1), 'application/json');
  else { const c = await packCfg(true); try { await navigator.clipboard.writeText(c); } catch (e) { } prompt(`Team setup code for Config ID ${fmtId(S.team.id)}. It has been copied, if the browser allowed it. Send it to the others. They paste it in Settings → Config ID & sharing.`, c); }
  renderSettings();
}
async function applyConfig(obj) {
  const c = obj && obj.config && Array.isArray(obj.config.taxonomies) ? obj.config : obj, team = !!(obj && obj.config && obj.team);
  if (!c || !Array.isArray(c.taxonomies)) throw new Error('this is not a setup made by this tool');
  const id = configId(c), lost = labelsLost(c.taxonomies);
  const v = await ask(team ? 'Load this team setup?' : 'Load this setup?', el('div', {},
    el('p', {}, 'Config ID ', el('span', { class: 'cfgid', style: 'font-size:15px' }, fmtId(id)), id === configId(S.config) ? ' (the same taxonomy as yours)' : ''),
    el('p', {}, 'It replaces your taxonomies, language buttons and lists of languages and scripts.' + (team ? ' The taxonomy is then locked, so that it stays the same as everyone else’s.' : '')),
    el('p', {}, lost ? `${lost} label${lost > 1 ? 's' : ''} in your annotations ${lost > 1 ? 'are' : 'is'} not in it and will be removed. A backup is made first (Settings → Backups).` : 'Your annotations keep all their labels.')),
    [{ label: 'Load', cls: 'primary', value: true, id: 'cfg-load-ok' }, { label: 'Cancel', value: false }]);
  if (!v) return;
  if (lost) await writeBackup('before-setup');
  S.config = { actorsEnabled: !!c.actorsEnabled, taxonomies: clone(c.taxonomies), pairs: clone(c.pairs || []), languages: c.languages || [...starterOf(curStarter).languages], scripts: c.scripts || [...starterOf(curStarter).scripts], linguality: { ...LING_DEFAULT, ...(c.linguality || S.config.linguality || {}) } };
  S.team = team ? { ...teamSnapshot(S.config), locked: true } : null;
  configChanged(); toast(team ? `Team setup loaded: Config ID ${fmtId(id)}.` : `Setup loaded: Config ID ${fmtId(id)}.`);
}
function settingsShare(body) {
  const inp = el('input', { id: 'cfg-code', placeholder: 'paste a setup code (LLC1.…) here', style: 'width:70%' }), id = configId(S.config);
  const load = async () => { try { await applyConfig(await unpackCfg(inp.value)); } catch (e) { alert('Could not read the code: ' + e.message); } };
  let team;
  if (!S.team) team = el('p', {}, 'This project has no team setup yet. Share it as a team setup to give the others the same taxonomy. Everyone will then have the same Config ID.');
  else if (S.team.id === id) team = el('div', { class: 'row' }, el('span', {}, `The same as the team setup. The taxonomy is ${S.team.locked ? 'locked' : 'unlocked'}.`),
    S.team.locked ? el('button', { class: 'btn', id: 'tax-unlock2', onclick: unlockTaxonomy }, 'Unlock taxonomy…') : el('button', { class: 'btn', id: 'tax-lock', onclick: () => { S.team.locked = true; markDirty(); renderSettings(); renderPanel(); } }, 'Lock again'));
  else {
    const d = taxDiff(S.team, S.config);
    team = el('div', { class: 'warnbox', id: 'team-diff' }, el('p', {}, el('b', {}, 'Your taxonomy is different from the team setup'), ' (team Config ID ', el('span', { class: 'cfgid', style: 'font-size:13px' }, fmtId(S.team.id)), '):'),
      el('ul', {}, d.added.length ? el('li', {}, 'added: ' + d.added.join(', ')) : null, d.removed.length ? el('li', {}, 'removed: ' + d.removed.join(', ')) : null, d.changed.length ? el('li', {}, 'changed: ' + d.changed.join(', ')) : null),
      el('div', { class: 'row' }, el('button', { class: 'btn primary', id: 'team-share-new', onclick: () => shareTeam(false) }, 'Share my version as the new team setup'),
        el('button', { class: 'btn', id: 'team-restore', onclick: restoreTeamTaxonomy }, 'Bring back the team taxonomy…')));
  }
  body.append(el('p', {}, 'Config ID ', el('span', { class: 'cfgid' }, fmtId(id))),
    el('p', { class: 'muted small' }, 'The same Config ID means the same taxonomy: the same label lists and sub-labels, and the same choice between one or several labels. Language buttons, language lists, descriptions and “required” do not count, so everyone can set these up as they like.'),
    team, el('h4', {}, 'Share'),
    el('div', { class: 'row' }, el('button', { class: 'btn primary', id: 'team-share', onclick: () => shareTeam(false) }, 'Copy team setup code'),
      el('button', { class: 'btn', id: 'team-file', onclick: () => shareTeam(true) }, 'Download team setup file')),
    el('p', { class: 'muted small' }, 'Whoever loads it gets this taxonomy, your language buttons and your language lists. The taxonomy is locked, so that nobody changes it by mistake. Anyone can unlock it. Someone who adds labels can then share their version as the new team setup.'),
    el('h4', {}, 'Load'),
    el('div', { class: 'row' }, inp, el('button', { class: 'btn', id: 'cfg-load', onclick: load }, 'Load code'), el('button', { class: 'btn', onclick: () => $('#f-cfg').click() }, 'Load setup file')),
    el('hr', { style: 'border-color:var(--line);margin:14px 0' }),
    el('p', { class: 'muted small' }, 'A project keeps the label lists it started with. To get the standard lists of this version of the tool, reset the setup. Your annotations stay, but labels that no longer exist are removed from them.'),
    el('button', { class: 'btn', id: 'cfg-reset', disabled: taxLocked() ? true : null, title: taxLocked() ? 'Unlock the taxonomy first' : '', onclick: async () => {
      const lost = labelsLost(defaultConfig().taxonomies);
      if (!confirm('Reset taxonomies, languages, scripts and language buttons to the standard setup of this version of the tool?' + (lost ? `\n${lost} label(s) in your annotations will be removed (a backup is made first).` : ''))) return;
      if (lost) await writeBackup('before-setup');
      const keep = S.config.actorsEnabled; S.config = defaultConfig(); S.config.actorsEnabled = keep; configChanged(); } }, 'Reset to the standard setup…'));
}
$('#f-cfg').onchange = async ev => { const f = ev.target.files[0]; ev.target.value = ''; if (!f) return; try { await applyConfig(JSON.parse(await f.text())); } catch (e) { alert('Could not read the setup file: ' + e.message); } };
$('#b-settings').onclick = openSettings;

// ───────────────────────── export / import ─────────────────────────
const r2 = v => (v == null ? '' : Math.round(v * 1000) / 1000);
const pairTxt = p => (p.language || '') + (p.script ? ` (${p.script})` : '');      // "Russian-Kyrgyz (Cyrillic)": a language may contain "-", so the script goes in brackets
function buildBook() {
  const cfg = S.config, live = p => !(S.photos[p] || {}).excluded;
  const exif = p => (META[p] && META[p].exif) || {};
  const sheets = [];
  const photoPaths = [...new Set([...Object.keys(S.photos), ...Object.keys(META), ...S.appearances.map(a => a.photo), ...S.blurs.map(b => b.photo)])].sort();
  sheets.push(['Photos', [['photo', 'status', 'width', 'height', 'lat', 'lon', 'taken_at', 'n_signs', 'n_blurs'],
    ...photoPaths.map(p => { if (!live(p)) return [p, 'excluded']; const m = META[p] || {}, e = exif(p); return [p, status(p), m.width, m.height, e.lat, e.lon, e.takenAt, appsIn(p).length, blursIn(p).length]; })]]);
  const taxCols = list => list.flatMap(t => t.hier ? [t.name, t.name + ' (sub)'] : [t.name + (effLevel(t) === 'actor' ? ' (actor)' : '')]);
  const taxVals = (sid, list) => list.flatMap(t => {
    const keys = holder(sid, t)[t.key] || [], vs = keys.map(k => t.values.find(v => v.key === k)).filter(Boolean);
    return t.hier ? [vs.filter(v => !v.parent).map(v => v.label).join('; '), vs.filter(v => v.parent).map(v => v.label).join('; ')] : [vs.map(v => v.label).join('; ')];
  });
  const sg = Object.keys(S.signs).sort((a, b) => num(a) - num(b)).filter(id => { const ap = appsOfSign(id); return ap.length && ap.every(x => live(x.photo)); });
  const prim = id => { const s = S.signs[id], aps = appsOfSign(id); return aps.find(x => x.id === s.primaryAppearanceId) || aps[0]; };
  sheets.push(['Signs', [['sign_id', 'annotator', 'actor_id', 'actor_name', 'primary_photo', 'lat', 'lon', 'n_photos', 'photos', 'pairs', 'languages', 'scripts', 'proper_names', 'linguality', ...taxCols(cfg.taxonomies)],
    ...sg.map(id => { const s = S.signs[id], pp = prim(id), e = exif(pp.photo), prs = s.pairs.filter(p => p.language || p.script), aps = appsOfSign(id);
      return ['s' + num(id), s.annotator || null, cfg.actorsEnabled && s.actorId ? 'a' + num(s.actorId) : '', cfg.actorsEnabled && s.actorId ? actorLabel(s.actorId) : '', pp.photo, e.lat, e.lon, aps.length, aps.map(x => x.photo).join('; '),
        prs.map(pairTxt).join('; '), [...new Set(prs.map(p => p.language).filter(Boolean))].join('; '), [...new Set(prs.map(p => p.script).filter(Boolean))].join('; '), prs.filter(p => p.proper_name).map(pairTxt).join('; '), lingOf(id), ...taxVals(id, cfg.taxonomies)]; })]]);
  const boxRow = (id, sid, an, p, b) => { const m = META[p] || {}, c = corners(b);
    return [id, sid, an || null, p, r2(b.cx), r2(b.cy), r2(b.w), r2(b.h), r2(b.angle), ...c.flat().map(r2), m.width ? r2(b.cx / m.width) : '', m.height ? r2(b.cy / m.height) : '']; };
  const bh = ['photo', 'cx_px', 'cy_px', 'w_px', 'h_px', 'angle_deg', 'x1', 'y1', 'x2', 'y2', 'x3', 'y3', 'x4', 'y4', 'cx_norm', 'cy_norm'];
  sheets.push(['Appearances', [['appearance_id', 'sign_id', 'annotator', ...bh], ...S.appearances.filter(a => live(a.photo)).map(a => boxRow('p' + num(a.id), 's' + num(a.signId), (S.signs[a.signId] || {}).annotator, a.photo, a.box))]]);
  if (cfg.actorsEnabled) {
    const at = cfg.taxonomies.filter(t => effLevel(t) === 'actor'), byActor = new Map();
    for (const id of sg) { const k = S.signs[id].actorId; if (k) { if (!byActor.has(k)) byActor.set(k, []); byActor.get(k).push(id); } }
    sheets.push(['Actors', [['actor_id', 'actor_name', 'annotator', 'n_signs', 'sign_ids', 'lat', 'lon', ...taxCols(at)],
      ...Object.keys(S.actors).sort((a, b) => num(a) - num(b)).map(aid => { const ss = byActor.get(aid) || []; if (!ss.length) return null; const e = exif(prim(ss[0]).photo);
        return ['a' + num(aid), actorLabel(aid), [...new Set(ss.map(i => S.signs[i].annotator).filter(Boolean))].join('; ') || null, ss.length, ss.map(i => 's' + num(i)).join('; '), e.lat, e.lon, ...taxVals(ss[0], at)]; }).filter(Boolean)]]);
  }
  sheets.push(['Blurs', [['blur_id', '', 'annotator', ...bh], ...S.blurs.filter(b => live(b.photo)).map(b => boxRow('k' + num(b.id), '', b.annotator, b.photo, b.box))]]);
  sheets.push(['Config', [['config_id', fmtId(configId(cfg))], ['team_config_id', S.team ? fmtId(S.team.id) : ''], ['actors_enabled', cfg.actorsEnabled], ['annotator', S.annotator || null], [], ['taxonomy', 'level', 'select', 'required', 'labels'],
    ...cfg.taxonomies.map(t => [t.name, t.level, t.select, t.required, t.values.map(v => v.label).join('; ')]), [], ['language', 'script'], ...cfg.pairs.map(p => [p.language, p.script])]]);
  const wb = XLSX.utils.book_new();
  for (const [n, rows] of sheets) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), n);
  const js = JSON.stringify(serialize(true)), chunks = [];          // lossless copy for re-import (cells are limited to 32,767 chars)
  for (let i = 0; i < js.length; i += 30000) chunks.push([js.slice(i, i + 30000)]);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(chunks), '_data');
  wb.Workbook = { Sheets: wb.SheetNames.map(n => ({ Hidden: n === '_data' ? 2 : 0 })) };
  return wb;
}
$('#b-json').onclick = () => download('ll_annotations.json', JSON.stringify(serialize(true), null, 1), 'application/json');
$('#b-xlsx').onclick = async () => {
  try { await needXLSX(); } catch (e) { alert('The Excel export could not start: ' + e.message); return; }
  download('ll_annotations.xlsx', new Blob([XLSX.write(buildBook(), { bookType: 'xlsx', type: 'array' })], { type: 'application/octet-stream' }));
};
$('#b-savefile').onclick = downloadProjectFile;
$('#b-import').onclick = () => $('#f-import').click();
$('#f-import').onchange = async ev => {
  const f = ev.target.files[0]; ev.target.value = ''; if (!f) return;
  try {
    let o;
    if (/\.xlsx$/i.test(f.name)) {
      await needXLSX();
      const wb = XLSX.read(await f.arrayBuffer()), ws = wb.Sheets['_data'];
      if (!ws) throw new Error('this xlsx was not created by this tool (no _data sheet)');
      o = JSON.parse(XLSX.utils.sheet_to_json(ws, { header: 1 }).map(r => r[0]).join(''));
    } else o = JSON.parse(await f.text());
    if (!o.config || !o.appearances) throw new Error('missing config / appearances');
    if (hasWork()) {
      const f0 = facts(serialize(false)), f1 = facts(o);
      const v = await ask('Replace the current project?', el('div', {}, el('p', {}, `The imported file has ${f1.signs} signs and ${f1.done} photos finished. It replaces the project that is open now (${f0.signs} signs, ${f0.done} photos finished).`),
        el('p', { class: 'small muted' }, 'The current project is saved as a backup first (Settings → Backups). To add someone else’s work instead of replacing yours, use Settings → Combine projects.')),
        [{ label: 'Replace', cls: 'primary', value: true, id: 'import-ok' }, { label: 'Cancel', value: false }]);
      if (!v) return;
      await writeBackup('before-import');
    }
    mapPathsToFolder(o);                                    // a file from another computer may use other folder names
    await useProject({ ...o, imageDirs: S.imageDirs, starter: o.starter || S.starter }, 'Imported. The previous project is in Settings → Backups.', true);
  } catch (e) { alert('Import failed: ' + e.message); }
};

// ───────────────────────── interface settings (this browser only) ─────────────────────────
function settingsProject(body) {
  const dirs = new Set([...FSX.all.keys()].map(dirOf));
  const name = el('input', { id: 'proj-annotator', value: S.annotator || '', placeholder: 'your name or initials', onchange: ev => {
    const v = ev.target.value.trim(); if (!v) { ev.target.value = S.annotator || ''; return; } setAnnotator(v); } });
  body.append(
    el('p', { class: 'muted small' }, 'Saved in the project (ll_project.json).'),
    el('div', { class: 'row' }, el('b', {}, 'Annotator'), name, el('span', { class: 'muted small' }, 'New signs and blur boxes get this name. Existing ones keep theirs.')),
    el('div', { class: 'row' }, el('b', {}, 'Photo folders'), el('span', { id: 'dirs-summary' }, !S.imageDirs || S.imageDirs.includes('*') ? `all photos in “${FSX.name}” (${FSX.all.size})` : `${S.imageDirs.length} folder${S.imageDirs.length > 1 ? 's' : ''}: ${S.imageDirs.slice(0, 4).join(', ')}${S.imageDirs.length > 4 ? ' …' : ''}`),
      dirs.size > 1 ? el('button', { class: 'btn', id: 'pref-dir', onclick: async () => {
        const chosen = await chooseImageDirs(S.imageDirs, true); S.imageDirs = chosen; applyImageDirs(chosen); markDirty(); await loadFiles(); renderSettings(); } }, 'Change…') : null),
    (() => { const m = missingPhotos().annotated.length; return el('div', { class: 'row' }, el('b', {}, 'Missing photos'), el('span', {}, m ? `${m} annotated photo${m > 1 ? 's are' : ' is'} not in the folder` : 'none: every annotated photo is in the folder'),
      m ? el('button', { class: 'btn', id: 'missing-check', onclick: async () => { $('#dlg-settings').close(); await checkMissing(true); } }, 'Find them…') : null); })());
}
function settingsUI(body) {
  body.append(
    el('p', { class: 'muted small' }, 'These settings are only kept in this browser. They are not part of the project.'),
    el('div', { class: 'row' }, el('b', {}, 'Scrolling'), el('select', { id: 'pref-wheel', value: prefs.wheel, onchange: ev => { prefs.wheel = ev.target.value; savePrefs(); } },
      el('option', { value: 'pan' }, 'Scrolling moves the photo; pinch or Ctrl+scroll zooms (touchpad)'), el('option', { value: 'zoom' }, 'Scroll zooms (mouse wheel)'))),
    el('div', { class: 'row' }, el('b', {}, 'Photo order'), el('select', { id: 'pref-order', value: prefs.order, onchange: ev => { prefs.order = ev.target.value; savePrefs(); if (FILES.length) reorderFiles(); } },
      el('option', { value: 'location' }, 'By location: nearby photos next to each other (GPS)'), el('option', { value: 'name' }, 'By folder and file name'))),
    el('div', { class: 'row' }, el('label', {}, el('input', { type: 'checkbox', id: 'pref-sticky', checked: prefs.sticky, onchange: ev => { prefs.sticky = ev.target.checked; savePrefs(); updHint(); } }),
      ' Keep the drawing tool on after each box (Esc or V turns it off; Shift+S or Shift+B does this for one time)')));
}

// ───────────────────────── annotator name ─────────────────────────
function setAnnotator(v) {
  v = (v || '').trim(); if (!v) return;
  S.annotator = v; for (const sg of Object.values(S.signs)) if (!sg.annotator) sg.annotator = v; for (const b of S.blurs) if (!b.annotator) b.annotator = v;
  commit();
}
function askAnnotator() {
  if (S.annotator) return Promise.resolve();
  return new Promise(res => {
    const d = $('#dlg-name'), ok = el('button', { class: 'btn ok', id: 'annotator-save', disabled: true, onclick: () => { setAnnotator(inp.value); d.close(); } }, 'Save');
    const inp = el('input', { id: 'annotator-input', style: 'width:100%', oninput: () => { ok.disabled = !inp.value.trim(); }, onkeydown: ev => { if (ev.key === 'Enter' && inp.value.trim()) ok.click(); } });
    d.replaceChildren(el('div', { class: 'dhead' }, el('b', {}, 'Who is annotating?')),
      el('div', { class: 'dbody', style: 'width:430px' }, el('p', {}, 'Please type your name or initials. They are saved with every sign you annotate, so that the work of several people can be combined later.'), inp,
        el('div', { class: 'row', style: 'margin-top:10px' }, ok, el('button', { class: 'btn', id: 'annotator-skip', onclick: () => d.close() }, 'Skip for now'))));
    d.addEventListener('close', () => res(), { once: true }); d.showModal(); inp.focus();
  });
}
// ───────────────────────── help and guide ─────────────────────────
$('#b-help').onclick = () => {
  const d = $('#dlg-help'), r = (k, t) => el('tr', {}, el('td', { style: 'white-space:nowrap' }, ...k.split(' / ').flatMap((x, i) => [i ? ' / ' : null, el('kbd', {}, x)])), el('td', {}, t));
  const h = t => el('tr', {}, el('td', { colspan: 2, class: 'cap', style: 'padding-top:10px' }, t));
  d.replaceChildren(el('div', { class: 'dhead' }, el('b', { style: 'flex:1' }, 'Keyboard shortcuts'), el('button', { class: 'btn', onclick: () => d.close() }, 'Close')), el('div', { class: 'dbody', style: 'width:640px' }, el('table', { class: 'keys' },
    h('Photos'),
    r('← / →', 'previous / next photo in the list as it is shown (for example only “Not finished”)'), r('Enter', 'finish the photo and go to the next one (press again if a sign has no language yet)'),
    r('X', 'leave the photo out / bring it back (Ctrl+Z also works)'), r('N', 'next photo that is not finished'),
    r('E', 'next sign that still needs a language or a label'),
    h('Boxes'),
    r('S / B', 'draw a sign box / blur box (Shift+S / Shift+B keeps the tool on)'), r('V / Esc', 'select boxes / stop drawing'),
    r('Tab / Shift+Tab', 'next / previous box on this photo'), r('Shift+click', 'select several boxes'),
    r('Alt+arrows', 'move the selected box a little (with Shift: more)'), r('R + drag', 'turn the box (or use the round handle; with Shift: in 15° steps)'),
    r('Delete', 'delete the selected boxes'), r('Z', 'zoom to the selected box (again = fit)'), r('H', 'hold to hide the boxes'),
    h('Labels'),
    r('1 – 9', 'add a language button to the selected sign(s)'), r('L', 'type a language (Enter: script, Enter again: back to the photo)'),
    h('View'),
    r('scroll / pinch', 'move the photo / zoom (Ctrl+scroll also zooms; with a mouse you can change this in Settings → Interface)'), r('Space+drag', 'move the photo'),
    r('F', 'fit the photo'), r('[ / ]', 'hide or show the photo list and the labels'), r('Ctrl+Z / Ctrl+Shift+Z', 'undo / redo'), r('?', 'this list'))));
  d.showModal();
};
function openAbout() {
  const d = $('#dlg-about'), fs = canWriteFolders, k = x => el('kbd', {}, x), b = x => el('b', {}, x), li = (...x) => el('li', {}, ...x);
  d.replaceChildren(el('div', { class: 'dhead' }, el('b', { style: 'flex:1;font-size:15px' }, 'How to use Tabela'), el('button', { class: 'btn', onclick: () => d.close() }, 'Close')),
    el('div', { class: 'dbody' },
      el('p', { class: 'muted' }, 'Tabela works in your web browser. Your photos stay on your computer. Nothing is uploaded.'),
      el('h4', { style: 'margin-top:4px' }, '1 · Which browser?'),
      el('ul', {},
        li(b('Chrome, Edge, Opera or Brave'), ' on a computer work best. They save your work in the photo folder by themselves.'),
        li('In ', b('Firefox or Safari'), ' the tool can show your photos, but it cannot save into the folder. You save your work with the button ', b('Save project file'), ' (see part 5).'),
        li('Phones and tablets do not work.')),
      el('h4', {}, '2 · Your photo folder'),
      el('p', {}, 'Put your photos in one folder. They can also be in sub-folders, for example one for each city or route. JPG, PNG, WebP and iPhone photos (HEIC) all work.'),
      el('div', { class: 'folder' }, 'Georgia LL 2026/      ← always open this top folder\n├─ ll_project.json    ← your annotations (made with your first box)\n├─ ll_backups/        ← backups, made by the tool\n├─ Tbilisi/\n│  ├─ IMG_0001.jpg\n│  └─ IMG_0002.heic\n└─ Kutaisi/\n   └─ IMG_0107.jpg'),
      el('h4', {}, '3 · Start'),
      el('ol', {},
        li('Click ', b('Open photo folder'), ' and choose the top folder. ', fs ? 'If the browser asks, allow it to see and change the files in the folder.' : ''),
        li('For a new folder, you choose a ', b('starting setup'), '. It decides which language buttons you get. A new project has the languages and scripts and the ', b('Directedness'), ' labels. More label lists (Concept, Discourse, Form …) can be added in ', b('Settings → Taxonomies'), '. Actors (one owner for several signs, such as a shop) can be switched on in ', b('Settings → Actors'), '.'),
        li('Working in a team? One person shares the labels as a ', b('team setup'), ' (Settings → Config ID & sharing). The others load it. Everyone then has the same ', b('Config ID'), ', which means everyone uses the same labels.'),
        li('If there are several photo folders, tick the ones you annotate. When asked, type your name or initials. They are saved with every sign.')),
      el('h4', {}, '4 · Annotate'),
      el('ol', {},
        li('Press ', k('S'), ' and drag a box around a sign. Press ', k('B'), ' for a blur box over a face or a number plate. Click a box to select it. Drag an edge or a corner to change its size; the round handle turns it.'),
        li('Languages: the number keys ', k('1'), '–', k('9'), ' add the language buttons. ', k('L'), ' lets you type a language (Enter goes to the script, Enter again goes back to the photo). Tick “proper name” for names and brands. Linguality is counted for you.'),
        li('Labels: click them on the right. Long lists, such as Concept, have a search field. Type a few letters and press Enter to choose the first match. A closed list shows its chosen labels next to its name.'),
        li('To give several signs the same languages or labels, Shift-click their boxes and choose once.'),
        li('The same sign on another photo? Use ', b('Link to existing sign…'), '.'),
        li('When a photo is finished, press ', k('Enter'), '. If a sign has no language yet, you get a warning; press Enter again to finish anyway. To change a finished photo, click ', b('Reopen'), ' above it. A photo with nothing to annotate: press ', k('X'), ' to leave it out (Ctrl+Z brings it back).'),
        li(k('N'), ' goes to the next photo that is not finished. ', k('E'), ' goes to the next sign that still needs a language or a label. All keys: the ', b('Keys'), ' button or ', k('?'), '.')),
      el('h4', {}, '5 · Saving and continuing'),
      el('ul', {},
        li('The box at the top right shows if your work is saved: ', el('span', { class: 'st-ok', style: 'padding:0 5px' }, 'green'), ' saved in the folder, ', el('span', { class: 'st-warn', style: 'padding:0 5px' }, 'orange'), ' kept in this browser only, ', el('span', { class: 'st-bad', style: 'padding:0 5px' }, 'red'), ' not saved.'),
        fs ? li('Saving happens by itself. If it stops working, a red bar appears. ', b('Allow saving'), ' asks the browser again. ', b('Download a copy'), ' keeps your work in a file.')
          : li('In this browser, click ', b('Save project file'), ' often (the button turns orange when there is unsaved work). Then put the downloaded ll_project.json into the top photo folder and replace the old one. If you delete this browser’s data, work that was not saved this way is lost.'),
        li('To continue later, open the same top folder again.', fs ? ' Your work is in the folder, so it does not matter if the browser’s data is deleted.' : ''),
        li('If you close the tab before your work is saved, you get a warning.'),
        li('If you open a sub-folder or the folder above by mistake, the tool tells you and offers to open the right one. If it asks to start a “New project” for a folder that already has work, you chose the wrong folder. Reload the page and open the right one.'),
        li('If the same project is open in two tabs, only the first tab saves. In the second one you can look, but changes are not kept.')),
      el('h4', {}, '6 · Backups'),
      el('ul', {},
        li('The tool makes backups by itself: after every 50 new signs, every 30 minutes of work, once a day, and before bigger steps such as an import. They are ', fs ? 'in the folder ll_backups' : 'in this browser', '. ', b('Settings → Backups'), ' shows them with their date and number of signs. You can bring back any of them.'),
        li('If the browser and the project file have different versions, you see both with their numbers. The one with more work is suggested. The other one is kept as a backup.'),
        li('If photos were moved or renamed, the tool tells you and can find them again by their file name. If the project file is damaged, the tool offers the newest backup.')),
      el('h4', {}, '7 · Working in a team'),
      el('ul', {},
        li(b('Config ID'), ': the same number means the same labels (the same label lists and sub-labels, and the same choice between one or several labels). Language buttons, language lists, descriptions and “required” do not count, so everyone can set these up as they like.'),
        li('A team setup is ', b('locked'), ', so that nobody changes the labels by mistake. Anyone can unlock it in Settings → Taxonomies. If you add labels, Settings → Config ID & sharing shows what is different. There you can share your version as the new team setup (it gets a new Config ID), or go back to the team’s labels.'),
        li(b('Settings → Combine projects'), ' adds your colleagues’ work to your project. Choose their ll_project.json files. Labels that someone added are added for everyone. If two people changed the same label in different ways, the tool stops and shows it. Photos that two people annotated are listed, and the first file’s work is kept.'),
        li(b('Export JSON'), ' and ', b('Export XLSX'), ' (Excel) give you all the data: photos with their location, signs, languages, boxes, actors and labels. ', b('Import'), ' opens such a file again; your current project is saved as a backup first.')),
      el('h4', {}, 'Credits'),
      el('p', {}, 'Tabela © 2026 Enes Yılandiloğlu, University of Helsinki. Contact: ', el('a', { href: 'mailto:enes.yilandiloglu@helsinki.fi' }, 'enes.yilandiloglu@helsinki.fi'), '.'),
      el('p', { class: 'muted' }, 'Free to use, share and change under the ', el('a', { href: 'https://opensource.org/license/mit', target: '_blank', rel: 'noopener' }, 'MIT licence'), '. Copies must keep the copyright line and the licence text. The parts made by others keep their own licences; see THIRD_PARTY_NOTICES.md.')));
  d.showModal();
}
$('#b-about').onclick = $('#l-about').onclick = openAbout;

// ───────────────────────── start ─────────────────────────
async function openFolder() {
  if (canWriteFolders) {
    try { await adoptDir(await window.showDirectoryPicker({ mode: 'readwrite', id: 'll-photos' })); }
    catch (e) { if (e.name !== 'AbortError') alert('Could not open the folder: ' + e.message); }
  } else $('#f-dir').click();
}
$('#b-open').onclick = async () => { await saveNow(); if (FSX.mode === 'files' && changedSinceDownload && !confirm('Some of your work is only kept in this browser. Click Cancel and then “Save project file” to keep it in a file.\n\nOK = open another folder anyway')) return; openFolder(); };
$('#l-open').onclick = openFolder;
$('#f-dir').onchange = async ev => { const files = ev.target.files; try { await adoptFileList(files); } catch (e) { alert('Could not read the folder: ' + e.message); } ev.target.value = ''; };
(async () => {
  window.LL = { get S() { return S; }, get META() { return META; }, get FILES() { return FILES; }, get view() { return view; }, get cur() { return cur; }, get prefs() { return prefs; },
    get undoDepth() { return undoSt.length; }, configId, serialize, status, buildBook, lingOf, orderByCloseness, saveNow, commit, needXLSX, adoptFileList, get FSX() { return FSX; },
    get natW() { return natW; }, get natH() { return natH; }, get SEL() { return SEL; }, get curPath() { return curPath; },
    listBackups, writeBackup, missingPhotos, LLMerge, get readOnly() { return readOnly; }, get wroteFile() { return wroteFile; }, get saveFailed() { return saveFailed; } };
  applyPanels();
  if (!canWriteFolders) $('#l-note').textContent = 'This browser cannot save into your folder. Your work is kept in the browser, and you save it with “Save project file”. In Chrome, Edge, Opera or Brave, saving happens by itself.';
  if (urlStarter) $('#l-note').textContent = (($('#l-note').textContent || '') + ` New projects will start with the “${P.starters[urlStarter].title}” setup.`).trim();
  try {
    const h = canWriteFolders ? await idb.get('lastHandle') : null;
    if (h) {
      const b = $('#l-reopen'); b.style.display = ''; b.textContent = `Reopen “${h.name}”`;
      b.onclick = async () => { try { if ((await h.requestPermission({ mode: 'readwrite' })) === 'granted') await adoptDir(h); } catch (e) { alert('Could not reopen: ' + e.message); } };
    }
  } catch (e) { }
  renderPanel(); updUndo(); updHint();
})();
