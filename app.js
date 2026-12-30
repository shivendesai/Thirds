/* Thirds: camera, guidance, editor, library */
{
'use strict';
const $ = s => document.querySelector(s), el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
const vid = $('#vid'), view = $('#view'), g = view.getContext('2d'), RED = '#ff5a36', INK = '#f3f0ea', DEBUG = /debug/.test(location.search);
const store = {get(k, d) { try { const v = localStorage.getItem('thirds.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem('thirds.' + k, JSON.stringify(v)); } catch (e) {} }};
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), sleep = ms => new Promise(r => setTimeout(r, ms)), ease = t => 1 - Math.pow(1 - t, 3);
const RATIOS = {'3:4': 3 / 4, '4:5': 4 / 5, '1:1': 1, '9:16': 9 / 16};
const set = {ar: store.get('ar', '3:4'), timer: 0, grid: store.get('grid', true), level: store.get('lvl', false), auto: store.get('auto', false), edit: store.get('edit', true), straight: store.get('straight', true), hires: store.get('hires', true), faces: store.get('faces', true)}; try { localStorage.removeItem('thirds.key'); } catch (e) {};

// ---------- staying alive: keep the screen on, notice when iOS kills the page, come straight back
let awake = null; async function keepAwake() { try { if (navigator.wakeLock && running && !document.hidden && (!awake || awake.released)) awake = await navigator.wakeLock.request('screen'); } catch (e) {} }
const life = store.get('life', null), bornAt = Date.now(), resume = !!(life && life.on && Date.now() - life.t < 15 * 60e3), VER = 9, fresh = store.get('ver', 0) !== VER, crashed = resume && !life.bg && !fresh; if (fresh) { store.set('ver', VER); store.set('lite', 0); store.set('log', []); } let lite = store.get('lite', 0);
if (resume && !fresh) { const log = store.get('log', []); log.push({at: life.t, s: Math.round((life.t - life.t0) / 1000), m: life.m, ep: life.ep, bg: life.bg, lite, v: VER}); store.set('log', log.slice(-6)); if (crashed) store.set('lite', lite = Math.min(2, lite + 1)); }
const beat = () => { if (running) store.set('life', {on: 1, t: Date.now(), t0: bornAt, m: mode, ep: winfo.ep, bg: document.hidden ? 1 : 0}); }; setInterval(beat, 2000); setTimeout(() => { if (running && lite) store.set('lite', lite - 1); }, 6 * 60e3);
const kill = (...c) => { for (const x of c) if (x && x.getContext) { x.width = x.height = 0; } else if (x && x.close) x.close(); }; // give canvas memory back now, not whenever
// ---------- worker
let W = null, ready = false, wid = 0, winfo = {}; const wait = new Map();
function bootWorker() {
  try { W = new Worker('worker.js'); } catch (e) { return $('#stat').textContent = 'This browser can’t run the shot finder.'; }
  W.onerror = e => { $('#stat').textContent = 'The shot finder didn’t load. Check your connection and reopen.'; };
  W.onmessage = e => { const m = e.data; if (m.t === 'progress') $('#stat').textContent = `Loading the shot finder, ${Math.round(m.v * 100)}%`; else if (m.t === 'ready') { ready = true; winfo = m; $('#stat').textContent = 'Shot finder ready'; words(); if (!lite) setTimeout(() => people().catch(() => {}), 1800); } else if (m.t === 'fail') { $('#stat').textContent = 'The shot finder didn’t load: ' + m.err; } else if (m.t === 'res') { const p = wait.get(m.id); wait.delete(m.id); if (p) m.err ? p[1](new Error(m.err)) : p[0](m.r); } };
  W.postMessage({t: 'load', small: lite > 0});
}
// if iOS has closed the page before, the finder only stays in memory while it is working
const loopy = store.get('log', []).filter(q => !q.bg && Date.now() - q.at < 5 * 60e3).length > 1; let asleep = false;
function rest() { if (!lite || !W || wait.size || dir.on || grp) return; W.terminate(); W = null; ready = false; asleep = true; pplP = null; pplOk = false; words(); }
let pplP = null, pplOk = false; async function people() { if (!ready && !(await wake())) throw new Error('not loaded'); if (!pplP) pplP = ask({t: 'people'}).then(() => { pplOk = true; }, e => { pplP = null; throw e; }); return pplP; }
async function wake() { if (asleep) { asleep = false; bootWorker(); } const t = performance.now(); while (!ready && performance.now() - t < 45e3) await sleep(60); return ready; }
const ask = (m, tr) => new Promise((a, b) => { m.id = ++wid; wait.set(m.id, [a, b]); W.postMessage(m, tr || []); });

// ---------- camera and lenses
let stream = null, track = null, facing = 'environment', caps = {}, lens = {base: 1, min: 1, max: 1, hw: 1, can: false}, zoom = 1, torch = false, running = false;
let hwWant = 1, hwBusy = false, hwJump = null, hwT = 0;
async function openCam() {
  if (stream) stream.getTracks().forEach(t => t.stop());
  const size = lite ? {width: {ideal: 1280}, height: {ideal: 960}, frameRate: {ideal: 30, max: 30}} : {width: {ideal: 1920}, height: {ideal: 1440}, frameRate: {ideal: 30, max: 30}}; stream = await navigator.mediaDevices.getUserMedia({audio: false, video: {facingMode: {ideal: facing}, ...size}});
  if (facing === 'environment') { // prefer the combined lens on phones that have one: it reaches from ultra-wide to tele
    try { const d = (await navigator.mediaDevices.enumerateDevices()).filter(x => x.kind === 'videoinput'), cur = stream.getVideoTracks()[0].label, best = d.find(x => /triple/i.test(x.label)) || d.find(x => /dual wide/i.test(x.label)); if (best && best.label !== cur) { stream.getTracks().forEach(t => t.stop()); try { stream = await navigator.mediaDevices.getUserMedia({audio: false, video: {deviceId: {exact: best.deviceId}, ...size}}); } catch (e) { stream = await navigator.mediaDevices.getUserMedia({audio: false, video: {facingMode: {ideal: facing}, ...size}}); } } } catch (e) {}
  }
  track = stream.getVideoTracks()[0]; vid.srcObject = stream; await vid.play().catch(() => {}); caps = track.getCapabilities ? track.getCapabilities() : {}; torch = false;
  const z = caps.zoom, wideNoZoom = !z && facing === 'environment' && /triple|dual wide|ultra wide/i.test(track.label); lens = {base: wideNoZoom ? .5 : 1, can: !!(z && z.max > z.min), min: z ? z.min : wideNoZoom ? .5 : 1, max: z ? z.max : wideNoZoom ? .5 : 1, hw: 1};
  if (!lens.can) lens.hw = lens.min; else { lens.min = Math.max(.4, z.min); const s = track.getSettings ? track.getSettings().zoom : 0; lens.hw = s || 1; }
  track.onended = () => { if (running) toast('Camera stopped. Tap Flip to restart it.'); };
  if (lens.can) await setHw(lens.min, true); zoom = zTo = lens.min; stop(); tools(); drawDial();
}
const zMax = () => Math.max(lens.min * 2, Math.min(8, lens.max * 4, lens.min * 16));
async function setHw(z, now) { // real lens zoom; the preview crop covers the difference
  z = clamp(z, lens.min, lens.max); hwWant = z; if (hwBusy || !lens.can || Math.abs(z - lens.hw) < .01) return; hwBusy = true; const from = lens.hw;
  try { hwJump = now ? null : {k: z / from, to: z, t: performance.now() + 700}; await track.applyConstraints({advanced: [{zoom: z}]}); if (now || !tk.on) { hwJump = null; lens.hw = z; } }
  catch (e) { hwJump = null; lens.can = false; } hwBusy = false; if (Math.abs(hwWant - (hwJump ? hwJump.to : lens.hw)) > .01) setHw(hwWant);
}
let zTo = 1, zAnim = null;
function zoomTo(z, ms = 0) { z = clamp(z, lens.min, zMax()); zTo = z; if (ms) zAnim = {a: zoom, b: z, t0: performance.now(), ms}; else { zAnim = null; zoom = z; } hwT = performance.now() + ms + 160; drawDial(); }

// ---------- layout
let VW = 0, VH = 0, dpr = 1;
function layout() { const st = $('#stage').getBoundingClientRect(), r = RATIOS[set.ar]; VW = Math.min(st.width, st.height * r); VH = VW / r; dpr = Math.min(devicePixelRatio || 1, lite ? 1.5 : 2); view.style.width = VW + 'px'; view.style.height = VH + 'px'; view.width = Math.round(VW * dpr); view.height = Math.round(VH * dpr); drawDial(); }
addEventListener('resize', () => { layout(); if (cur) paint(); });
function raw() { const w = vid.videoWidth, h = vid.videoHeight; if (!w || !h) return null; const r = RATIOS[set.ar]; const s = w / h > r ? {w: h * r, h} : {w, h: w / r}; return {x: (w - s.w) / 2, y: (h - s.h) / 2, ...s}; } // biggest crop of the sensor picture in the chosen shape
const dig = () => Math.max(1, zoom / lens.hw), mir = () => facing === 'user';

// ---------- words
let toastT; function toast(t, ms = 1900) { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove('on'), ms); }
function put(a, b) { if ($('#h1').textContent !== a) $('#h1').textContent = a; if ($('#h2').textContent !== b) $('#h2').textContent = b; }
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;

// ---------- the flow: idle -> scan -> guide -> zoom -> ready
const tk = new Tracker(); let mode = 'idle', plan = null, pick = 0, tgt = null, seen = [], ruled = [], scanT0 = 0, dirTxt = '', alignT = 0, whyOn = false, drag = null, readyT = 0, follow = {x: 0, y: 0, t: 0, busy: false}, scanNo = 0;
function stop() { mode = 'idle'; tgt = null; plan = null; tk.on = false; seen = []; ruled = []; whyOn = false; hwJump = null; scanNo++; words(); }
function words() {
  { const c = $('#cam').classList, k = (dir.on ? 1 : 0) + (grp ? 2 : 0); if (words.k !== k) { words.k = k; c.toggle('dir', dir.on); c.toggle('grp', !!grp); if (running) layout(); } } $('#who').hidden = !(dir.on && dir.tip && facing !== 'user'); if (dir.on || grp) { sayDirect(); return; }
  const f = $('#find'); f.hidden = false; big(''); const many = plan && plan.shots.length > 1; $('#next').hidden = !(many && (mode === 'guide' || mode === 'ready')); $('#why').hidden = !(plan && (mode === 'guide' || mode === 'ready')); $('#why').setAttribute('aria-pressed', whyOn); $('#shutter').classList.toggle('ready', mode === 'ready');
  f.firstChild.nodeValue = mode === 'idle' ? 'Find' : mode === 'ready' ? 'Again' : 'Cancel'; f.classList.toggle('alt', mode !== 'idle'); f.disabled = mode === 'idle' && !(ready || asleep);
  if (mode === 'idle') put('Point at anything', ready || asleep ? 'Tap Find, or draw a frame on the picture' : 'Shot finder is loading. You can still shoot.');
  else if (mode === 'scan') put('Looking around', seen.length ? seen.length + (seen.length === 1 ? ' thing' : ' things') + ' spotted' : 'Hold steady for a second');
  else if (mode === 'draw') put('Drag to size it', 'Let go and the frame sticks to the scene');
  else if (mode === 'guide') put(tk.lost > 12 ? 'Lost the scene' : dirTxt || 'Almost there', tk.lost > 12 ? 'Swing back, or cancel and scan again' : tgt.sub);
  else if (mode === 'zoom') put('Zooming in', tgt.sub);
  else if (mode === 'ready') put(dirTxt || 'Lined up. Take it.', tgt.sub);
}
function aim(r, label, tip, hero) { tgt = {cx: (r[0] + r[2]) / 2, cy: (r[1] + r[3]) / 2, s: r[2] - r[0], label, sub: tip || '', hero, born: performance.now()}; follow = {x: 0, y: 0, t: 0, busy: false}; mode = 'guide'; dirTxt = ''; alignT = 0; words(); }
const scratch = {}; function grabFrame(max) { const R = raw(), k = Math.min(1, max / Math.max(R.w, R.h)), c = scratch[max] || (scratch[max] = FX.canvas(8, 8)), w = Math.round(R.w * k), h = Math.round(R.h * k); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } c.getContext('2d').drawImage(vid, R.x, R.y, R.w, R.h, 0, 0, c.width, c.height); return c; }

async function find() {
  if (!(ready || asleep) || !raw()) return; const no = ++scanNo; if (zoom > lens.min * 1.05 || lens.hw > lens.min * 1.02) { zoomTo(lens.min, 260); mode = 'scan'; seen = []; scanT0 = performance.now(); words(); await sleep(300); if (lens.can) { await setHw(lens.min, true); await sleep(180); } if (no !== scanNo) return; }
  mode = 'scan'; plan = null; tgt = null; seen = []; ruled = []; whyOn = false; scanT0 = performance.now(); words();
  if (!ready) { await wake(); if (no !== scanNo) return; if (!ready) { stop(); toast('The finder didn’t load. Check your connection and try again.', 3000); return; } }
  const c = grabFrame(1920), R = raw(); tk.start(tk.grab(vid, R.x, R.y, R.w, R.h)); let res;
  try {
    const im = await createImageBitmap(c); res = await ask({t: 'scan', im, opt: {minS: Math.max(.125, lens.min / zMax()), soft: clamp(lens.min / (lens.max * 1.4), .12, .45), ...(lite > 1 ? {tiles: 0} : {})}}, [im]); if (no !== scanNo) return;
  } catch (e) { if (no !== scanNo) return; stop(); toast('Couldn’t scan that. Try again.'); console.warn(e); return; }
  if (!res.shots.length) { stop(); toast('Nothing stands out here. Try another angle.', 2600); return; }
  setTimeout(rest, 0); seen = res.seen; words(); await sleep(clamp(750 - (performance.now() - scanT0) + 450, 300, 900)); if (no !== scanNo) return; ruled = res.out; plan = res; pick = 0; const s = res.shots[0]; aim(s.r, s.label, s.tip, s.hero); if (DEBUG) console.log(JSON.stringify(res.ms), s.label); if (res.dull && res.dull.top < -2.2) toast(res.dull.where ? `Not much here. Point further ${res.dull.where}.` : 'Not much here. Turn to where you can see far.', 4200);
}
function choose(i) { pick = i; const s = plan.shots[i]; ruled = i ? [] : plan.out; whyOn = false; zoomTo(lens.min, 240); aim(s.r, s.label, s.tip, s.hero); }

// where the target sits right now, in viewfinder fractions
function where() { const [u, v] = tk.map(tgt.cx + follow.x, tgt.cy + follow.y), d = dig(); return {x: (u - .5) * d + .5, y: (v - .5) * d + .5, s: tgt.s * tk.scale * d}; }
function onView(x, y) { const [u, v] = tk.map(x, y), d = dig(); return [((u - .5) * d + .5), ((v - .5) * d + .5)]; }
function guide(now) {
  if (!tgt || !tk.on || tk.lost) { if (tk.lost > 12) { dirTxt = ''; if (mode === 'ready' && tk.lost > 40) { mode = 'guide'; } words(); } return; }
  const p = where(), ex = (p.x - .5) / p.s, ey = (p.y - .5) / p.s, ax = Math.abs(ex), ay = Math.abs(ey) * 1.0, far = Math.max(ax, ay), m = mir() ? -1 : 1, H = ex * m > 0 ? 'right' : 'left', Vv = ey > 0 ? 'down' : 'up';
  const th = mode === 'ready' ? .13 : .09; let t = ''; if (ax > th && ay > th && Math.min(ax, ay) > Math.max(ax, ay) * .38) t = `Move ${H} and ${Vv}`; else if (far > th) t = `Move ${ax > ay ? H : Vv}`; if (t && far < .3) t = t.replace('Move', 'Nudge'); const lvl = roll != null && Math.abs(rollS) > 2.5 && Math.abs(rollS) < 25;
  if (!t && lvl) t = `Turn the phone ${rollS > 0 ? 'left' : 'right'} a touch`; if (t !== dirTxt) { dirTxt = t; words(); }
  if (mode === 'guide' && now - tgt.born > 700) { // lean in as the frame comes to the middle, always keeping all of it in view
    const d = dig(), off = Math.max(Math.abs(p.x - .5), Math.abs(p.y - .5)) / d, s0 = tgt.s * tk.scale, want = clamp(lens.hw * Math.min(1 / s0, .45 / (off + s0 / 2)), lens.min, zMax()), go = zoom * Math.pow(want / zoom, want > zoom ? .07 : .2); if (Math.abs(go / zoom - 1) > .002) { zoom = zTo = go; drawDial(); }
  }
  if (mode === 'guide') { if (far < .17) { alignT = alignT || now; if (now - alignT > 130 && now - tgt.born > 950) { mode = 'zoom'; tgt.z = clamp(lens.hw / (tgt.s * tk.scale), lens.min, zMax()); zoomTo(tgt.z, 420); hwT = performance.now() + 440; buzz(12); words(); } } else alignT = 0; }
  else if (mode === 'zoom') { if (!zAnim) { mode = 'ready'; readyT = now; dirTxt = ''; buzz([10, 40, 16]); pulse(); words(); } }
  else if (mode === 'ready') { if (far > .95) { mode = 'guide'; alignT = 0; zoomTo(lens.min, 300); words(); } else if (set.auto && far < .1 && !shooting && now - readyT > 700 && Math.hypot(tk.V.x, tk.V.y) < .7) { readyT = 1e15; shoot(); } }
}
const buzz = p => { try { if (navigator.vibrate) navigator.vibrate(p); else $('#hxl').click(); } catch (e) {} };
let pulseT = 0; const pulse = () => { pulseT = performance.now(); }; // silent, and hard to miss: the frame flashes when you're lined up
async function followSubject(now) { // people, animals and cars move on their own: nudge the frame along with them
  if (!tgt || !tgt.hero || !(tgt.hero.kind === 'life' || tgt.hero.kind === 'vehicle') || follow.busy || !(mode === 'guide' || mode === 'ready') || now - follow.t < Math.max(1100, winfo.tDet * 6) || winfo.tDet > 500 || lite || tk.lost) return;
  follow.busy = true; const me = tgt, h = me.hero, hw = lens.hw;
  try { const c = grabFrame(640), snap = tk.T, im = await createImageBitmap(c), d = await ask({t: 'detect', im, conf: .2}, [im]); if (tgt === me && lens.hw === hw) { const save = tk.T; tk.T = snap; const [ex, ey] = tk.map((h.x0 + h.x1) / 2 + follow.x, (h.y0 + h.y1) / 2 + follow.y), k = tk.scale; tk.T = save; const w = (h.x1 - h.x0) * k, hh = (h.y1 - h.y0) * k; let b = null, bd = 1; for (const q of d) { if (q.label !== h.label) continue; const qw = q.x1 - q.x0, qx = ((q.x0 + q.x1) / 2 - ex) / Math.max(w, .05), qy = ((q.y0 + q.y1) / 2 - ey) / Math.max(hh, .05), e = Math.hypot(qx, qy) + Math.abs(Math.log(qw / w)) * .6; if (e < bd) { bd = e; b = q; } } if (b) { follow.x = clamp(follow.x + ((b.x0 + b.x1) / 2 - ex) / k * .6, -.4, .4); follow.y = clamp(follow.y + ((b.y0 + b.y1) / 2 - ey) / k * .6, -.4, .4); } } } catch (e) {} follow.busy = false; follow.t = performance.now();
}

// ---------- Direct: tells the person in the frame where to stand and what to do, one thing at a time
const dir = {on: false, kind: store.get('kind', 'full'), co: new DIRECT.Coach(), spots: [], si: 0, tip: null, P: [], ref: null, busy: false, t: 0, ready: false, last: null, pole: ''}; let grp = null;
const small2 = FX.canvas(8, 8); async function eyesOn(type) { // exactly what the viewfinder shows, unmirrored
  const R = raw(); if (!R) return null; const d = dig(), w = R.w / d, h = R.h / d, k = 480 / Math.max(w, h), W2 = Math.round(w * k), H2 = Math.round(h * k); if (small2.width !== W2 || small2.height !== H2) { small2.width = W2; small2.height = H2; } small2.getContext('2d').drawImage(vid, R.x + (R.w - w) / 2, R.y + (R.h - h) / 2, w, h, 0, 0, W2, H2); const im = await createImageBitmap(small2); return ask({t: type, im}, [im]);
}
async function startDirect() { if (grp) endGroup(); stop(); dir.on = true; dir.co.reset(); dir.tip = null; dir.ready = false; dir.P = []; dir.spots = []; dir.si = 0; dir.last = null; if (set.timer === 'g') { set.timer = 0; tools(); } words(); kinds(); try { if (!pplOk) dir.load = true, words(); await people(); dir.load = false; words(); } catch (e) { dir.load = false; if (dir.on) { endDirect(); toast('That part didn’t load. Check your connection and try again.', 3000); } } }
function endDirect() { dir.on = false; dir.ref = null; dir.tip = null; words(); zoomTo(lens.min, 200); setTimeout(rest, 0); }
function kinds() { document.querySelectorAll('#kinds [data-k]').forEach(b => { const on = dir.ref ? b.dataset.k === 'copy' : b.dataset.k === dir.kind; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }); }
$('#kinds').onclick = e => { const b = e.target.closest('button'); if (!b) return; const k = b.dataset.k; if (k === 'done') return endDirect(); if (k === 'copy') return $('#ref').click(); dir.kind = k; store.set('kind', k); dir.ref = null; dir.co.reset(); dir.tip = null; dir.ready = false; kinds(); words(); };
$('#ref').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; try { toast('Reading the photo', 4000); await people(); const c = await toCanvas(f), k = Math.min(1, 900 / Math.max(c.width, c.height)), q = FX.canvas(c.width * k, c.height * k); q.getContext('2d').drawImage(c, 0, 0, q.width, q.height); const im = await createImageBitmap(q), P = (await ask({t: 'bodies', im}, [im])).filter(p => p.c > .45); if (!P.length) { kill(c, q); toast('I can’t see a person in that one. Try another photo.', 3000); return; }
  const T = DIRECT.fromPhoto(P, q.width, q.height, VW / VH), [x, y, w, h] = T.crop, th = FX.canvas(150, 150 * VH / VW); th.getContext('2d').drawImage(q, x * q.width, y * q.height, w * q.width, h * q.height, 0, 0, th.width, th.height); kill(c, q); if (dir.ref) kill(dir.ref.th); dir.ref = {...T, th}; dir.co.reset(); dir.tip = null; dir.ready = false; kinds(); words(); toast('Got it. Point at your friend.', 2000); } catch (x) { console.warn(x); toast('That photo didn’t open. Try another.', 2600); } };
async function newSpot() { dir.co.reset(); dir.co.intro = 1; dir.tip = null; dir.ready = false; if (dir.spots.length > 1) dir.si = (dir.si + 1) % dir.spots.length; words(); }
function watch(now) { // look a few times a second
  if (dir.busy || shooting || !pplOk || !elEdit.hidden || now - dir.t < 200) return; dir.busy = true; const need = dir.on && !dir.ref && (!dir.spots.length || dir.wantPole);
  eyesOn(need ? 'spot' : 'coach').then(r => { if (r && need && dir.on) { if (!dir.spots.length) dir.spots = r.spots; dir.pole = r.pole; dir.wantPole = false; } else if (r) { dir.P = r.P; if (grp) groupStep(r.P); else if (dir.on) directStep(r); } }).catch(e => console.warn(e)).finally(() => { dir.busy = false; dir.t = performance.now(); });
}
function directStep(r) {
  const now = performance.now(), sp = dir.spots[dir.si] || {x: 1 / 3}, solo = !dir.ref, o = dir.co.step(r.P, {kind: dir.kind, spot: sp.x, A: VW / VH, zoom, zmin: Math.max(lens.min, dir.kind === 'full' || r.P.length > 1 ? Math.min(.5, lens.min * 2) : 1), zmax: zMax(), ref: dir.ref, lt: r.lt, pole: solo ? dir.pole : '', why: dir.ref ? 'That’s where they are in the photo' : sp.view ? `Leaves the ${sp.view} in view` : ''}, now), was = dir.ready; dir.last = o; dir.tip = o.tip; if (o.n) dir.seenT = now; else if (now - (dir.seenT || 0) > 1500 && zoom > lens.min * 1.05 && !zAnim) zoomTo(lens.min, 350); dir.ready = !!o.ready;
  if (o.ready && !was) { buzz([10, 40, 16]); pulse(); readyT = now; dir.wantPole = false; } if (o.tip && o.tip.id === 'turn') dir.wantPole = !dir.pole && !dir.poled, dir.poled = true;
  if (o.zoom && o.n && !zAnim) { let lim = 9; for (const p of r.P) lim = Math.min(lim, .455 / Math.max(.05, Math.abs(p.x0 - .5), Math.abs(p.x1 - .5), Math.abs(p.y0 - .5))); const z = clamp(Math.min(o.zoom, zoom * Math.max(.75, lim)), lens.min, zMax()); if (Math.abs(z / zoom - 1) > (o.ready ? .12 : .05)) zoomTo(zoom * Math.pow(z / zoom, .6), 240); }
  if (o.ready && set.auto && now - readyT > 900) { readyT = 1e15; shoot(); } words();
}
function sayDirect() {
  const f = $('#find'), t = dir.tip, own = facing === 'user'; $('#why').hidden = $('#next').hidden = true; $('#shutter').classList.toggle('ready', dir.on ? dir.ready : !!(grp && grp.phase)); f.disabled = false; f.classList.add('alt');
  if (grp) { f.firstChild.nodeValue = 'Cancel'; const w = grp.need - grp.seen; if (grp.phase) put('Hold it there', grp.phase); else put(grp.cut || (w > 0 ? `Waiting for ${w} more` : 'Everyone hold still'), `${grp.seen} of ${grp.need} in the frame`); $('#gN').textContent = grp.need; big(grp.phase ? '' : grp.cut || (w > 0 ? `${w} more` : 'Hold still')); return; }
  f.firstChild.nodeValue = 'New spot'; f.hidden = !!dir.ref; const st = $('#who'); st.textContent = t && t.who === 'them' ? 'Tell them' : 'You'; st.classList.toggle('them', !!t && t.who === 'them');
  if (dir.load) put('Getting ready', 'First time only, it needs about 8 MB'); else if (dir.ready) put('Looks good. Take it.', 'Tell them to hold still'); else if (t) put(t.a, t.b); else put('Looking', 'Keep them in the frame'); big(own ? dir.ready ? 'Hold that' : t ? t.a : '' : '');
}
function big(t) { const b = $('#big'); b.hidden = !t; if (b.textContent !== t) b.textContent = t; }
function stage2(now) { // where to stand, drawn on the picture
  if (!dir.on) return; const o = dir.last, X = x => mir() ? VW - x : x; if (dir.ref) { const k = 62, h = k * VH / VW; g.drawImage(dir.ref.th, VW - k - 12, 12, k, h); g.strokeStyle = INK; g.lineWidth = 1.5; g.strokeRect(VW - k - 12, 12, k, h); }
  if (!o || !o.target || !o.r || dir.ready) return; const T = o.target, f = o.zoom / zoom, cx = VW / 2, cy = VH / 2, at = (x, y) => [X(cx + (x * VH - cx) / f), cy + (y * VH - cy) / f];
  let P, u; if (dir.ref) { const q = T.r; P = q.k.map((p, i) => p[2] > .45 ? at(p[0] * VW / VH, p[1]) : null); u = q.t * VH / f; } else { const s = Figure.stand(T.x, T.eye, T.size, T.to); P = s.P.map(p => at(...p)); u = s.u * VH / f; }
  const soft = o.tip && o.tip.soft; if (!soft || dir.ref) Figure.draw(g, P, u, VW, VH, dpr, 2, INK, dir.ref ? .9 : .8); if (soft) return;
  if (o.tip && o.tip.id === 'step') { const a = [X(o.r.x * VH), Math.min(VH - 24, (o.r.anOk ? o.r.an[1] : .93) * VH)], b = [P[11] && P[12] ? (P[11][0] + P[12][0]) / 2 : at(T.x, 0)[0], a[1]], L = Math.abs(b[0] - a[0]); if (L > 24) { const s = Math.sign(b[0] - a[0]), q = (now % 1100) / 1100; g.strokeStyle = RED; g.lineWidth = 4; g.lineCap = g.lineJoin = 'round'; g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.moveTo(b[0] - s * 13, b[1] - 10); g.lineTo(...b); g.lineTo(b[0] - s * 13, b[1] + 10); g.stroke(); g.fillStyle = INK; g.beginPath(); g.arc(a[0] + (b[0] - a[0]) * q, a[1], 4, 0, 7); g.fill(); } }
}
// ---------- Group: prop the phone up; it waits for everyone, counts down on screen, and takes three
async function startGroup() { stop(); if (dir.on) endDirect(); grp = {need: 0, seen: 0, cut: '', still: 0, phase: ''}; const me = grp; words(); try { await people(); } catch (e) { endGroup(); toast('That part didn’t load. Check your connection and try again.', 3000); return; } if (grp !== me) return; let n = 0; try { const r = await eyesOn('coach'); n = r ? r.P.filter(p => p.c > .45).length : 0; } catch (e) {} if (grp !== me) return; if (!grp.need) grp.need = Math.max(2, n + (facing === 'user' ? 0 : 1)); words(); }
function endGroup() { grp = null; big(''); $('#count').hidden = true; lamp(false); words(); setTimeout(rest, 0); }
$('#gLess').onclick = () => { if (grp) { grp.need = Math.max(1, grp.need - 1); grp.still = 0; words(); } }; $('#gMore').onclick = () => { if (grp) { grp.need = Math.min(12, grp.need + 1); grp.still = 0; words(); } };
const lamp = async on => { if (!caps.torch || facing === 'user') return; try { await track.applyConstraints({advanced: [{torch: on}]}); } catch (e) {} }; // from the front of the phone nobody sees the screen, so the light blinks the count
function groupStep(P) {
  const G2 = grp; if (!G2 || !G2.need || G2.phase) return; const Q = P.filter(p => p.c > .45), sum = Q.reduce((s, p) => s + p.x0 + p.y0 + p.x1, 0), now = performance.now(); G2.seen = Q.length; const l = Q.some(p => p.x0 < .006), rr = Q.some(p => p.x1 > .994), own = facing === 'user'; G2.cut = l || rr ? l && rr ? 'Squeeze in, both sides are cut off' : `Move in from the ${(l) !== own ? 'left' : 'right'}` : '';
  if (Q.length >= G2.need && !G2.cut && Math.abs(sum - (G2.sum || 0)) < .06 * Q.length) { if (!G2.still) G2.still = now; else if (now - G2.still > 1100) { countdown(G2); return; } } else G2.still = 0; G2.sum = sum; words();
}
async function countdown(G2) {
  const c = $('#count'); G2.phase = 'Three photos coming up'; words(); for (let i = 3; i > 0; i--) { c.textContent = i; c.hidden = false; buzz(10); lamp(true); await sleep(280); lamp(false); await sleep(720); if (grp !== G2) return; } c.hidden = true; const made = [], later = []; for (let i = 0; i < 3; i++) { G2.phase = `Photo ${i + 1} of 3`; words(); big(i ? 'One more' : ''); const m = await shoot({quiet: later}); if (m) made.push(m); if (grp !== G2) break; await sleep(250); }
  if (grp === G2) { G2.phase = 'Finishing your photos'; put('Got it', G2.phase); big('Got it'); } for (const f of later) await f().catch(() => {}); if (grp === G2) endGroup(); if (!made.length) return; const f = made.sort((a, b) => (b.meta.face || 0) - (a.meta.face || 0) || b.meta.shake - a.meta.shake)[0]; if (made.length > 1) toast(`${made.length} photos saved in your library`, 2600); if (set.edit) { const r = await one(f.id); openEdit(r, await toCanvas(new Blob([r.buf], {type: 'image/jpeg'}))); toast2(`Took ${made.length}. The others are in your library.`); }
}

// ---------- level
let roll = null, rollS = 0;
function onMotion(e) { const a = e.accelerationIncludingGravity; if (!a || a.x == null) return; const n = Math.hypot(a.x, a.y, a.z); if (!n || Math.abs(a.z) / n > .82) { roll = null; return; } const ios = /iP(hone|ad|od)/.test(navigator.userAgent), s = ios ? 1 : -1; roll = Math.atan2(s * a.x, -s * a.y) * 180 / Math.PI; if (Math.abs(roll) > 60) { roll = null; return; } rollS += (roll - rollS) * .22; }

// ---------- drawing the viewfinder
let shooting = false, last = 0, fps = 0, tms = 0;
function chip(x, y, t, col = 'rgba(13,13,14,.82)', ink = INK) { g.font = '500 13px -apple-system,"SF Pro Text",system-ui,sans-serif'; const w = g.measureText(t).width + 16; x = clamp(x - w / 2, 8, VW - w - 8); y = clamp(y, 8, VH - 34); g.fillStyle = col; g.beginPath(); g.roundRect ? g.roundRect(x, y, w, 25, 6) : g.rect(x, y, w, 25); g.fill(); g.fillStyle = ink; g.textBaseline = 'middle'; g.textAlign = 'left'; g.fillText(t, x + 8, y + 13); }
function brackets(x, y, w, h, col, lw, k = .22) { const L = Math.max(9, Math.min(w, h) * k), p = () => { g.beginPath(); for (const [a, b, c, d] of [[x, y, 1, 1], [x + w, y, -1, 1], [x + w, y + h, -1, -1], [x, y + h, 1, -1]]) { g.moveTo(a + c * L, b); g.lineTo(a, b); g.lineTo(a, b + d * L); } g.stroke(); }; g.lineCap = 'square'; g.lineJoin = 'miter'; g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = lw + 2; p(); g.strokeStyle = col; g.lineWidth = lw; p(); }
let lastV = -1, lastD = 0, elEdit = $('#edit'), elLib = $('#lib');
function loop(now) {
  requestAnimationFrame(loop); if (!running || !elEdit.hidden || !elLib.hidden || document.hidden) return; const R = raw(); if (!R || vid.readyState < 2) return;
  if (now - lastD < 30 || (vid.currentTime === lastV && !zAnim && now - lastD < 90)) return; const fresh = vid.currentTime !== lastV; lastV = vid.currentTime; lastD = now; fps = fps * .92 + 80 / Math.max(1, now - last); last = now;
  if (zAnim) { const t = clamp((now - zAnim.t0) / zAnim.ms, 0, 1); zoom = Math.exp(Math.log(zAnim.a) + (Math.log(zAnim.b) - Math.log(zAnim.a)) * ease(t)); if (t >= 1) { zoom = zAnim.b; zAnim = null; } drawDial(); }
  if (hwT && now > hwT && lens.can && mode !== 'scan' && mode !== 'guide') { hwT = 0; setHw(zoom); } else if (hwT && now > hwT && mode === 'guide') { hwT = 0; if (lens.hw > lens.min * 1.01) setHw(lens.min); }
  if (tk.on && fresh) { const t0 = performance.now(), P = tk.grab(vid, R.x, R.y, R.w, R.h), r = tk.step(P, hwJump ? hwJump.k : 0); if (hwJump && r && (r.jumped || now > hwJump.t)) { if (!r.jumped) tk.rebase(P, {a: hwJump.k, b: 0, x: 0, y: 0}); lens.hw = hwJump.to; hwJump = null; } tms = tms * .9 + (performance.now() - t0) * .1; }
  const d = dig(), w = R.w / d, h = R.h / d; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.save(); if (mir()) { g.translate(VW, 0); g.scale(-1, 1); } g.drawImage(vid, R.x + (R.w - w) / 2, R.y + (R.h - h) / 2, w, h, 0, 0, VW, VH); g.restore();
  guide(now); followSubject(now); if (dir.on || grp) watch(now); overlay(now);
  if (DEBUG) { const D = $('#dbg'); D.hidden = false; D.textContent = `${winfo.ep || 'loading'} det ${Math.round(winfo.tDet || 0)}ms\nfps ${fps.toFixed(0)} track ${tms.toFixed(1)}ms q ${tk.on ? tk.q.toFixed(2) : '-'}\n${mode} z ${zoom.toFixed(2)} lens ${lens.hw.toFixed(2)} [${lens.min}-${lens.max}] ${vid.videoWidth}x${vid.videoHeight}\n${track ? track.label : ''}\nroll ${roll == null ? '-' : rollS.toFixed(1)}`; }
}
function overlay(now) {
  const X = x => (mir() ? 1 - x : x) * VW, Y = y => y * VH, guiding = mode === 'guide' || mode === 'ready' || mode === 'zoom', whyNow = whyOn && plan && mode === 'ready';
  if (mode === 'scan' || whyNow) { g.fillStyle = 'rgba(10,10,11,.38)'; g.fillRect(0, 0, VW, VH); }
  if (set.grid || whyNow) { g.strokeStyle = whyNow ? 'rgba(243,240,234,.85)' : 'rgba(243,240,234,.2)'; g.lineWidth = 1; g.beginPath(); for (const f of [1 / 3, 2 / 3]) { g.moveTo(VW * f, 0); g.lineTo(VW * f, VH); g.moveTo(0, VH * f); g.lineTo(VW, VH * f); } g.stroke(); }
  if (dir.on || grp) stage2(now);
  if (set.level && roll != null && !whyNow) { const ok = Math.abs(rollS) < 1, L = 30, a = -rollS * Math.PI / 180; for (const s of [-1, 1]) { const ex = VW / 2 + s * (VW / 2 - 14); g.lineWidth = 2; g.strokeStyle = 'rgba(243,240,234,.35)'; g.beginPath(); g.moveTo(ex, VH / 2); g.lineTo(ex - s * 9, VH / 2); g.stroke(); const dy = s * Math.tan(a) * (VW / 2 - 24); g.strokeStyle = ok ? RED : INK; g.beginPath(); g.moveTo(ex - s * 12, VH / 2 + clamp(dy, -VH / 2, VH / 2)); g.lineTo(ex - s * (12 + L), VH / 2 + clamp(dy, -VH / 2, VH / 2)); g.stroke(); } }
  { const t = now - pulseT; if (t < 900) { g.globalAlpha = Math.abs(Math.cos(t / 900 * Math.PI * 1.5)); g.strokeStyle = RED; g.lineWidth = 14; g.strokeRect(0, 0, VW, VH); g.globalAlpha = 1; } }
  if (mode === 'scan') {
    const t = (now - scanT0) / 1000; g.fillStyle = INK; const nx = 7, ny = Math.round(nx * VH / VW); if (!seen.length) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const q = .5 + .5 * Math.sin(t * 5 - (i + j) * .55); g.globalAlpha = .12 + .55 * q * q; g.beginPath(); g.arc((i + .5) / nx * VW, (j + .5) / ny * VH, 1.7, 0, 7); g.fill(); } g.globalAlpha = 1;
    seen.forEach(s => { const [x, y] = onView((s.x0 + s.x1) / 2, (s.y0 + s.y1) / 2), px = X(x), py = Y(y); g.fillStyle = INK; g.beginPath(); g.arc(px, py, 4, 0, 7); g.fill(); chip(px, py + 10, s.label); });
  }
  if (mode === 'draw' && drag) { const s = drag.s, x = drag.x - (drag.fx ? s * VW : 0), y = drag.y - (drag.fy ? s * VH : 0); brackets(x, y, s * VW, s * VH, INK, 3); g.fillStyle = INK; g.beginPath(); g.arc(drag.fx ? x : x + s * VW, drag.fy ? y : y + s * VH, 8, 0, 7); g.fill(); }
  if (!guiding || !tgt) return; if (tk.lost > 12) return;
  const p = where(), px = X(p.x), py = Y(p.y), W2 = p.s * VW, H2 = p.s * VH, age = clamp((now - tgt.born) / 280, 0, 1), cx = VW / 2, cy = VH / 2;
  if (mode === 'guide' && now - tgt.born < 1700) { g.globalAlpha = clamp((1700 - (now - tgt.born)) / 350, 0, 1); for (const o of ruled) { const [x, y] = onView((o.x0 + o.x1) / 2, (o.y0 + o.y1) / 2), qx = X(x), qy = Y(y); if (qx < 0 || qx > VW || qy < 0 || qy > VH) continue; g.strokeStyle = INK; g.lineWidth = 2; g.lineCap = 'round'; g.beginPath(); g.moveTo(qx - 7, qy - 7); g.lineTo(qx + 7, qy + 7); g.moveTo(qx + 7, qy - 7); g.lineTo(qx - 7, qy + 7); g.stroke(); chip(qx, qy + 13, 'skip: ' + (o.why || o.label)); } g.globalAlpha = 1; }
  if (mode !== 'ready') { const gr = 1 + (1 - ease(age)) * .25; brackets(px - W2 * gr / 2, py - H2 * gr / 2, W2 * gr, H2 * gr, RED, 3.5); const L = Math.hypot(px - cx, py - cy); if (mode === 'guide' && L > 26) { const ux = (px - cx) / L, uy = (py - cy) / L; g.strokeStyle = INK; g.lineWidth = 2; g.lineCap = 'round'; g.beginPath(); g.moveTo(cx + ux * 12, cy + uy * 12); g.lineTo(px - ux * 9, py - uy * 9); g.stroke(); const q = (now % 1100) / 1100; g.fillStyle = INK; g.beginPath(); g.arc(cx + (px - cx) * q, cy + (py - cy) * q, 3.5, 0, 7); g.fill(); } }
  else if (!whyNow) brackets(14, 14, VW - 28, VH - 28, RED, 4, .09);
  if (!whyNow) { g.strokeStyle = mode === 'guide' ? INK : RED; g.lineWidth = 2.5; g.beginPath(); g.arc(cx, cy, 8, 0, 7); g.stroke(); if (mode === 'ready' || mode === 'guide') { g.fillStyle = RED; g.beginPath(); g.arc(px, py, 4, 0, 7); g.fill(); } }
  if (tgt.label && plan) { if (mode === 'guide') chip(px, py + H2 / 2 + 9, tgt.label, RED, '#1b0500'); else if (mode === 'ready' && !whyNow) chip(cx, 26, tgt.label, RED, '#1b0500'); }
  if (whyNow) for (const y of plan.shots[pick].why) { const w = y.k === 'horizon'; const v = where(), at = (a, b) => [X(v.x + (a - .5) * v.s), Y(v.y + (b - .5) * v.s)]; if (w) { const yy = at(.5, y.y)[1]; g.strokeStyle = RED; g.lineWidth = 2; g.beginPath(); g.moveTo(0, yy); g.lineTo(VW, yy); g.stroke(); chip(64, yy - 32, y.text); } else { const [a, b] = at(y.x, y.y); g.strokeStyle = RED; g.lineWidth = 2.5; g.beginPath(); g.arc(a, b, y.k === 'sun' ? 22 : 30, 0, 7); g.stroke(); chip(a, b + (y.k === 'sun' ? -54 : 38), y.text); } }
}

// ---------- draw your own frame, pinch to zoom
const pts = new Map(); let pinch = null;
view.addEventListener('pointerdown', e => {
  if (!running) return; view.setPointerCapture(e.pointerId); const b = view.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top; pts.set(e.pointerId, [x, y]);
  if (pts.size === 2) { drag = null; if (mode === 'draw') stop(); const [p, q] = [...pts.values()]; pinch = {d: Math.hypot(p[0] - q[0], p[1] - q[1]), z: zoom}; return; }
  drag = {x, y, s: 0, moved: false};
});
view.addEventListener('pointermove', e => {
  if (!pts.has(e.pointerId)) return; const b = view.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top; pts.set(e.pointerId, [x, y]);
  if (pinch && pts.size === 2) { const [p, q] = [...pts.values()], k = Math.hypot(p[0] - q[0], p[1] - q[1]) / pinch.d; if (mode !== 'idle') stop(); zoomTo(pinch.z * k); return; }
  if (!drag) return; if (dir.on || grp) return;
  const dx = x - drag.x, dy = y - drag.y; if (!drag.moved && Math.hypot(dx, dy) < 12) return; if (!drag.moved) { if (zoom / lens.hw > 1.02 && mode !== 'idle') stop(); scanNo++; plan = null; tgt = null; ruled = []; drag.moved = true; mode = 'draw'; words(); const R = raw(); tk.start(tk.grab(vid, R.x, R.y, R.w, R.h)); drag.z0 = dig(); }
  drag.fx = dx < 0; drag.fy = dy < 0; let s = Math.max(Math.abs(dx) / VW, Math.abs(dy) / VH); s = Math.min(s, drag.fx ? drag.x / VW : 1 - drag.x / VW, drag.fy ? drag.y / VH : 1 - drag.y / VH); drag.s = Math.max(.12, s);
});
function up(e) {
  pts.delete(e.pointerId); if (pts.size < 2) pinch = null; if (!drag || pts.size) return; const d = drag; drag = null; if (!d.moved || !('fx' in d)) return; if (d.s < .125) { stop(); return; }
  let cx = (d.x + (d.fx ? -1 : 1) * d.s * VW / 2) / VW, cy = (d.y + (d.fy ? -1 : 1) * d.s * VH / 2) / VH; if (mir()) cx = 1 - cx; const z = dig(), inv = (u, v) => { const T = tk.T, k = T.a * T.a + T.b * T.b, X = (u - .5) * tk.w - T.x, Y = (v - .5) * tk.h - T.y; return [(T.a * X + T.b * Y) / k / tk.w + .5, (-T.b * X + T.a * Y) / k / tk.h + .5]; }, c = inv((cx - .5) / z + .5, (cy - .5) / z + .5), s = d.s / z / tk.scale; aim([c[0] - s / 2, c[1] - s / 2, c[0] + s / 2, c[1] + s / 2], 'your frame', 'Bring the ring to the dot.', null);
}
view.addEventListener('pointerup', up); view.addEventListener('pointercancel', e => { pts.delete(e.pointerId); drag = null; pinch = null; if (mode === 'draw') stop(); });

// ---------- zoom dial
const dial = $('#dial'), dc = dial.querySelector('canvas');
function drawDial() {
  const w = dial.clientWidth, h = dial.clientHeight, D = Math.min(devicePixelRatio || 1, 3); if (!w) return; if (dc.width !== Math.round(w * D)) { dc.width = w * D; dc.height = h * D; } const c = dc.getContext('2d'); c.setTransform(D, 0, 0, D, 0, 0); c.clearRect(0, 0, w, h); const u = 74, at = z => w / 2 + Math.log2(z / zoom) * u; c.textAlign = 'center'; c.textBaseline = 'alphabetic';
  for (let e = -12; e <= 40; e++) { const z = Math.pow(2, e / 8); if (z < lens.min * .99 || z > zMax() * 1.01) continue; const x = at(z), big = e % 8 === 0; if (x < -20 || x > w + 20) continue; const f = 1 - Math.min(1, Math.abs(x - w / 2) / (w / 2)) * .85; c.strokeStyle = `rgba(243,240,234,${(big ? .8 : .32) * f})`; c.lineWidth = big ? 1.6 : 1; c.beginPath(); c.moveTo(x, h - (big ? 12 : 7)); c.lineTo(x, h); c.stroke(); if (big && Math.abs(x - w / 2) > 32) { c.fillStyle = `rgba(150,146,138,${f + .1})`; c.font = '500 13px -apple-system,system-ui,sans-serif'; c.fillText(z < 1 ? String(z).slice(1) : z, x, 18); } }
  c.fillStyle = RED; c.fillRect(w / 2 - 1.25, h - 16, 2.5, 16); c.fillStyle = INK; c.font = '600 15px -apple-system,system-ui,sans-serif'; const z = Math.round(zoom * 10) / 10; c.fillText((z < 1 ? String(z).slice(1) : z) + '×', w / 2, 18); dial.setAttribute('aria-valuenow', z); dial.setAttribute('aria-valuetext', z + ' times');
}
let dd = null; dial.addEventListener('pointerdown', e => { dial.setPointerCapture(e.pointerId); dd = {x: e.clientX, z: zoom, m: false}; }); dial.addEventListener('pointermove', e => { if (!dd) return; const dx = e.clientX - dd.x; if (Math.abs(dx) > 4) { if (!dd.m && mode !== 'idle') stop(); dd.m = true; } if (dd.m) zoomTo(dd.z * Math.pow(2, -dx / 74)); });
dial.addEventListener('pointerup', e => { if (!dd) return; const m = dd.m; dd = null; if (m) return; const r = dial.getBoundingClientRect(), z = zoom * Math.pow(2, (e.clientX - r.left - r.width / 2) / 74), stops = [.5, 1, 2, 4, 8].filter(s => s >= lens.min * .99 && s <= zMax()); if (!stops.length) return; if (mode !== 'idle') stop(); zoomTo(stops.reduce((a, b) => Math.abs(Math.log(b / z)) < Math.abs(Math.log(a / z)) ? b : a), 260); });
dial.addEventListener('keydown', e => { if (e.key === 'ArrowRight' || e.key === 'ArrowUp') zoomTo(zoom * 1.1); if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') zoomTo(zoom / 1.1); });

// ---------- taking the picture
const probe = FX.canvas(8, 8); function edges(src, x, y, w, h, out = 384) { const s = Math.min(w, h, out === 384 ? 384 : 1e9), k = Math.round(Math.min(s, out)); if (probe.width !== k) probe.width = probe.height = k; const c = probe.getContext('2d'); c.drawImage(src, x + (w - s) / 2, y + (h - s) / 2, s, s, 0, 0, k, k); return GRADE.crisp(c.getImageData(0, 0, k, k).data, k, k); }
const nextFrame = () => new Promise(a => { let t = setTimeout(a, 90); if (vid.requestVideoFrameCallback) vid.requestVideoFrameCallback(() => { clearTimeout(t); a(); }); else { clearTimeout(t); setTimeout(a, 34); } });
async function burst(x, y, w, h) { // the first frame is the moment you pressed. With people in it, it runs about a second and keeps the best expressions
  const W = vid.videoWidth, H = vid.videoHeight, grab = c => { c.getContext('2d').drawImage(vid, 0, 0); return c; }, slots = [{c: grab(FX.canvas(W, H)), t: 0}]; slots[0].e = edges(slots[0].c, x, y, w, h); let cand = FX.canvas(W, H), first = slots[0].e, low = first, top = first, n = 1, who = null, rising = false; const t0 = performance.now(), key = look24(slots[0].c), small = (c, m) => { const k = Math.min(1, m / Math.max(w, h)), s = FX.canvas(w * k, h * k); s.getContext('2d').drawImage(c, x, y, w, h, 0, 0, s.width, s.height); return s; };
  if (set.faces && pplOk && !lite) { const s = small(slots[0].c, 480), im = await createImageBitmap(s); kill(s); ask({t: 'bodies', im}, [im]).then(P => { who = P.filter(p => Math.min(p.k[0][2], p.k[1][2], p.k[2][2]) > .5 && Math.hypot((p.k[1][0] - p.k[2][0]) * w, (p.k[1][1] - p.k[2][1]) * h) > 11); if (who.length) toast('Hold still', 900); }, () => {}); }
  for (;;) { const t = performance.now() - t0, folk = who && who.length; if (t > (folk ? 1150 : rising ? 700 : who === null && set.faces && pplOk && !lite ? 560 : 420) || n > 40) break; await nextFrame(); if (vid.videoWidth !== W || vid.videoHeight !== H) break; grab(cand); n++; const e = edges(cand, x, y, w, h); low = Math.min(low, e); if (same24(key, look24(cand)) < (folk ? .88 : .97)) continue; const i = Math.min(4, Math.floor((performance.now() - t0) / 230)); rising = e > top; top = Math.max(top, e); let s = slots.find(q => q.t === i); if (!s) { if (slots.length < 5) { slots.push({c: cand, e, t: i}); cand = FX.canvas(W, H); } } else if (e > s.e * (i ? 1 : 1.06)) { const old = s.c; s.c = cand; s.e = e; cand = old; } }
  kill(cand); let best = slots[0], face = 0; for (const s of slots) if (s.e > best.e * (best === slots[0] ? 1.06 : 1)) best = s;
  if (who && who.length && slots.length > 1) try { const F = []; for (const s of slots) { const c = small(s.c, 1280), im = await createImageBitmap(c); kill(c); F.push(await ask({t: 'faces', im}, [im])); } const g2 = judge(F, slots.map(s => s.e)); if (g2) { best = slots[g2.i]; face = g2.fix ? 2 : 1; } } catch (e) { console.warn(e); }
  for (const s of slots) if (s !== best) kill(s.c); return {full: best.c, n, face, shake: low / (top + 1e-6)};
}
/* which frame has everyone at their best? Each person is only ever compared with themselves, so eye shape doesn't matter */
function judge(F, E) {
  const base = F.reduce((a, b) => b.length > a.length ? b : a, []); if (!base.length) return null; const M = base.map(p => F.map(f => { let b = null, d0 = Math.max(.05, p.d * 1.6); for (const q of f) { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d < d0) { d0 = d; b = q; } } return b; })), st = GRADE.step, eMax = Math.max(...E), R = F.map((_, i) => { let sum = 0, low = 1, shut = false; for (const m of M) { const q = m[i], all = m.filter(Boolean); if (!q) { low = Math.min(low, .4); sum += .35; continue; } const o = q.open / Math.max(.05, ...all.map(z => z.open)), eye = st(.5, .82, o), s = all.map(z => z.smile), sr = Math.max(...s) - Math.min(...s), sm = sr > .06 ? (q.smile - Math.min(...s)) / sr : 1, y = 1 - Math.min(1, Math.abs(q.yaw - all.reduce((a, z) => Math.abs(z.yaw) < Math.abs(a) ? z.yaw : a, 9)) * 2.5); low = Math.min(low, eye); if (o < .6 && q.open < .14 && q.px > 13 && Math.max(...all.map(z => z.open)) > .165) shut = true; sum += eye * .6 + sm * .22 + y * .18; } return {s: sum / M.length + low * .5 + .3 * Math.min(1, E[i] / eMax / .85) + (i ? 0 : .04), low, shut}; }); let i = 0; R.forEach((q, j) => { if (q.s > R[i].s) i = j; }); return {i, fix: i > 0 && R[0].shut && !R[i].shut, R};
}
async function shoot(o2) {
  if (set.timer === 'g' && !grp) return startGroup(); if (shooting || !raw()) return; shooting = true; const sb = $('#shutter'), quiet = o2 && o2.quiet; let made = null;
  if (set.timer && set.timer !== 'g') { const c = $('#count'); c.hidden = false; for (let i = set.timer; i > 0; i--) { c.textContent = i; await sleep(1000); } c.hidden = true; }
  sb.classList.add('busy'); const fl = $('#flash'); fl.style.transition = 'none'; fl.style.opacity = .85; requestAnimationFrame(() => { fl.style.transition = 'opacity .22s'; fl.style.opacity = 0; }); 
  try {
    const R = raw(), d = dig(), snapR = roll != null && set.straight && Math.abs(rollS) < 9 ? rollS : 0, meta = {t: Date.now(), lv: roll != null ? 1 : 0, zoom: Math.round(zoom * 10) / 10, label: tgt && plan ? tgt.label : ''};
    let w = R.w / d, h = R.h / d, x = R.x + (R.w - w) / 2, y = R.y + (R.h - h) / 2; const shotOf = await burst(x, y, w, h), full = shotOf.full, eb = edges(full, x, y, w, h); let src = full; meta.n = shotOf.n; meta.face = shotOf.face; meta.shake = Math.round(shotOf.shake * 100) / 100;
    if (set.hires && !shotOf.face && window.ImageCapture && track && track.readyState === 'live') try { // full-sensor still, when the browser can take one, it matches what was framed and it isn't the blurrier one
      const b = await Promise.race([new ImageCapture(track).takePhoto(), sleep(1800).then(() => { throw 0; })]), p = await createImageBitmap(b, {imageOrientation: 'from-image'}), k = p.width / full.width; if (Math.abs(p.width / p.height / (full.width / full.height) - 1) < .02 && k > 1.1 && alike(p, full) && edges(p, x * k, y * k, Math.min(w, h, 384) * k, Math.min(w, h, 384) * k, Math.min(w, h, 383)) > eb * .55) { src = p; x *= k; y *= k; w *= k; h *= k; } else kill(p);
    } catch (e) {}
    const out = FX.canvas(w, h), o = out.getContext('2d'); if (mir()) { o.translate(out.width, 0); o.scale(-1, 1); } o.drawImage(src, x, y, w, h, 0, 0, out.width, out.height); kill(full); if (src !== full) kill(src); const det = look1(out); let final = out; const up = Math.min(2, 1440 / out.width); if (up > 1.15) { final = FX.canvas(out.width * up, out.height * up); const f = final.getContext('2d'); f.imageSmoothingQuality = 'high'; f.drawImage(out, 0, 0, final.width, final.height); kill(out); det.up = up; } det.W = final.width;
    const ed = {look: 'Clean', amt: 1, adj: {}, rot: Math.abs(snapR) > .6 ? snapR : 0, crop: null, frame: 'None', stamp: false}; const rec = await save(final, ed, meta), fin = quiet ? null : finish(rec, final, det); made = rec; guard(); if (quiet) quiet.push(() => finish(rec, final, det).finally(() => { kill(final); FX.rest(); })); else if (set.edit) openEdit(rec, final, fin); else { toast('Saved'); fin.finally(() => { kill(final); FX.rest(); }); } if (mode === 'ready') { stop(); zoomTo(lens.min); }
  } catch (e) { console.warn(e); toast('That shot didn’t save. Try again.'); } sb.classList.remove('busy'); shooting = false; return made;
}
let guarded = false; function guard() { if (guarded) return; guarded = true; try { navigator.storage && navigator.storage.persist && navigator.storage.persist().catch(() => {}); } catch (e) {} } // ask iOS not to clear saved photos
// ---------- the finish: the app reads the photo and does the edit itself
function look1(c) { // noise and softness, measured on real pixels in the middle of the picture
  const s = Math.min(512, c.width, c.height) & ~1, k = FX.canvas(s, s), x = k.getContext('2d'); x.drawImage(c, (c.width - s) / 2, (c.height - s) / 2, s, s, 0, 0, s, s); const d = GRADE.detail(x.getImageData(0, 0, s, s).data, s, s); kill(k); const n = d.noise, dn = clamp((n - .8) / 2.4, 0, 1) * .9; return {n: Math.round(n * 100) / 100, bl: Math.round(d.blur * 1000) / 1000, dn: Math.round(dn * 100) / 100, sh: Math.round((.45 + 1.0 * GRADE.step(.2, .42, d.blur) * (1 - .6 * GRADE.step(.44, .62, d.blur))) * (1 - .75 * clamp((n - .8) / 1.6, 0, 1)) * 100) / 100, up: 1, W: c.width};
}
async function finish(rec, src, det) {
  const k = Math.min(1, 640 / Math.max(src.width, src.height)), half = FX.canvas(src.width * Math.max(k, .5), src.height * Math.max(k, .5)), c = FX.canvas(src.width * k, src.height * k); for (const [a, b] of [[src, half], [half, c]]) { const x = b.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(a, 0, 0, b.width, b.height); } kill(half);
  let r = null; try { const im = await createImageBitmap(c); kill(c); if (!ready) { if (!W && !asleep) throw 0; await Promise.race([wake(), sleep(15000)]); if (!ready) throw 0; } r = await Promise.race([ask({t: 'grade', im}, [im]), sleep(12000).then(() => { throw 0; })]); setTimeout(rest, 0); } catch (e) { if (e) console.warn(e); return null; }
  if (DEBUG) window.__g = r; const ai = {o: r.o, li: r.li, st: r.st, m: r.m, w: r.w, h: r.h, det, why: r.why, kind: r.kind}, here = cur && cur.rec === rec, ed = here ? cur.ed : rec.ed; ed.ai = ai; if (ed.look === 'Clean') ed.look = 'Auto'; if (r.lean && set.straight && !rec.meta.lv && !ed.rot && !ed.crop) { ed.rot = -r.lean; ai.why.unshift('Straightened it'); }
  if (here) { cur.hist = []; hist(); geo(); paint(); tray(); note(); await keep(true); } else { rec.ed = ed; let s = src, own = false; if (!s.width) { s = await toCanvas(new Blob([rec.buf], {type: 'image/jpeg'})); own = true; } rec.th = thumbOf(s, ed, rec.meta); if (own) kill(s); lastThumb(rec.th); try { if (await one(rec.id)) await tx('readwrite', q => q.put(rec)); } catch (e) {} }
  return ai;
}
function note(busy) { // one line on what was done, so nothing happens behind your back
  const n = $('#note'), ai = cur && cur.ed.ai; if (busy) { n.textContent = 'Finishing your photo'; n.classList.add('busy'); return; } n.classList.remove('busy'); if (!ai) { n.textContent = ''; return; }
  const a = ai.why.slice(0, 3), m = cur.rec.meta; if (ai.det.dn > .2) a.push('Cleaned up noise'); if (m.face === 2) a.unshift('Swapped out a blink'); else if (m.face === 1) a.push(`Best expression from ${m.n} frames`); else if (m.n > 1) a.push(`Kept the sharpest of ${m.n} frames`); else if (ai.det.sh > .6) a.push('Sharpened'); n.textContent = (m.shake < .55 && ai.det.bl > .5 ? 'You were moving, so this may be a little soft. ' : '') + a.join('. ') + '.';
}
const look24 = s => { const c = FX.canvas(24, 24), x = c.getContext('2d'); x.drawImage(s, 0, 0, 24, 24); const p = x.getImageData(0, 0, 24, 24).data; kill(c); return Array.from({length: 576}, (_, i) => p[i * 4 + 1]); };
function same24(p, q) { const m = v => v.reduce((s, x) => s + x, 0) / 576, mp = m(p), mq = m(q); let n = 0, u = 0, v = 0; for (let i = 0; i < 576; i++) { n += (p[i] - mp) * (q[i] - mq); u += (p[i] - mp) ** 2; v += (q[i] - mq) ** 2; } return (n + 1) / Math.sqrt(u * v + 1); }
const alike = (a, b) => same24(look24(a), look24(b)) > .85;

// ---------- library
let db = null; const open = () => new Promise((a, b) => { if (db) return a(db); const r = indexedDB.open('thirds', 1); r.onupgradeneeded = () => r.result.createObjectStore('shots', {keyPath: 'id'}); r.onsuccess = () => a(db = r.result); r.onerror = () => b(r.error); });
const tx = async (m, f) => { const d = await open(); return new Promise((a, b) => { const t = d.transaction('shots', m), r = f(t.objectStore('shots')); t.oncomplete = () => a(r && r.result); t.onerror = () => b(t.error); }); };
const jpeg = (c, q = .94) => new Promise((a, b) => c.toBlob(x => x ? a(x) : b(new Error('encode')), 'image/jpeg', q));
function render(src, ed, meta, max) { const e = ed.look === 'Original' ? {...ed, ai: null} : ed, c = FX.geom(src, e, max), b = FX.base(c, e); if (b.spare) kill(c); const o = FX.dress(FX.shade(b, FX.params(e)), ed, meta); kill(b.src, b.b); return o; }
const thumbOf = (s, ed, m) => { const c = render(s, ed, m, 320), k = FX.canvas(240, 320), x = k.getContext('2d'), r = Math.max(240 / c.width, 320 / c.height); x.drawImage(c, (240 - c.width * r) / 2, (320 - c.height * r) / 2, c.width * r, c.height * r); const u = k.toDataURL('image/jpeg', .8); kill(c, k); return u; };
async function save(c, ed, meta) { const rec = {id: meta.t, buf: await (await jpeg(c)).arrayBuffer(), ed, meta, th: thumbOf(c, ed, meta)}; lastThumb(rec.th); try { await tx('readwrite', s => s.put(rec)); } catch (e) { toast('Phone storage is full. Save this one to Photos.', 3500); } return rec; }
const list = () => open().then(d => new Promise((a, b) => { const o = [], q = d.transaction('shots', 'readonly').objectStore('shots').openCursor(null, 'prev'); q.onsuccess = () => { const c = q.result; if (!c) return a(o); o.push({id: c.value.id, th: c.value.th}); c.continue(); }; q.onerror = () => b(q.error); })), one = id => tx('readonly', s => s.get(id));
function lastThumb(t) { store.set('th', t || ''); const b = $('#thumb'); b.style.backgroundImage = t ? `url(${t})` : ''; b.firstElementChild.style.display = t ? 'none' : ''; }
let sel = null, share = null; // sel: chosen photo ids while selecting
async function openLib() { const G = $('#grid'); G.textContent = ''; $('#lib').hidden = false; let a = []; try { a = await list(); } catch (e) {} $('#lSel').hidden = !a.length; if (!a.length) { picking(false); G.append(Object.assign(el('div', '', 'Photos you take show up here. You can also import one and let Thirds find the crop.'), {id: 'none'})); return; }
  for (const r of a) { const b = el('button'); b.style.backgroundImage = `url(${r.th})`; b.dataset.id = r.id; b.setAttribute('aria-label', 'Photo from ' + new Date(r.id).toLocaleString()); if (sel && sel.has(r.id)) b.classList.add('on'); b.onclick = async () => { if (sel) { sel.has(r.id) ? sel.delete(r.id) : sel.add(r.id); b.classList.toggle('on', sel.has(r.id)); share = null; bulk(); return; } const f = await one(r.id), c = await toCanvas(new Blob([f.buf], {type: 'image/jpeg'})), raw = !f.ed.ai && f.ed.look === 'Clean' && !Object.keys(f.ed.adj || {}).length; openEdit(f, c, raw ? finish(f, c, look1(c)) : null); }; G.append(b); } bulk(); }
function picking(on) { sel = on ? new Set() : null; share = null; $('#lib').classList.toggle('sel', on); $('#lSel').textContent = on ? 'Cancel' : 'Select'; document.querySelectorAll('#grid .on').forEach(b => b.classList.remove('on')); bulk(); }
function bulk() { const n = sel ? sel.size : 0; $('#bulk').hidden = !sel; $('#bSave').disabled = !n; $('#bDel').disabled = !n; $('#bDel').textContent = 'Delete'; $('#bSave').textContent = share ? `Save ${share.length} to Photos` : n ? `Get ${n} ready` : 'Tap the photos you want'; $('#bAll').textContent = n && n === $('#grid').childElementCount ? 'None' : 'All'; }
$('#lSel').onclick = () => picking(!sel); $('#bAll').onclick = () => { const B = [...document.querySelectorAll('#grid button')], all = sel.size !== B.length; sel = new Set(all ? B.map(b => +b.dataset.id) : []); B.forEach(b => b.classList.toggle('on', all)); share = null; bulk(); };
$('#bSave').onclick = async () => { const b = $('#bSave'); // iOS only opens its save sheet straight from a tap, so: get them ready, then tap once more
  if (share) { try { await navigator.share({files: share}); picking(false); toast3('Saved'); } catch (e) { if (e.name !== 'AbortError') toast3('Tap Save once more'); } return; }
  const ids = [...sel].sort((p, q) => p - q), F = [], me = sel; b.disabled = true; try { for (let i = 0; i < ids.length; i++) { b.textContent = `Getting ${i + 1} of ${ids.length} ready`; const r = await one(ids[i]); if (!r) continue; const c = await toCanvas(new Blob([r.buf], {type: 'image/jpeg'})), o = render(c, r.ed, r.meta, 4096), bl = await jpeg(o, .95); kill(c, o); FX.rest(); F.push(new File([bl], `thirds-${r.id}.jpg`, {type: 'image/jpeg'})); if (sel !== me) return; await sleep(0); } if (navigator.canShare && navigator.canShare({files: F})) share = F; else { for (const f of F) { const a = el('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 8000); await sleep(150); } picking(false); toast3('Downloaded'); } } catch (e) { console.warn(e); toast3('Couldn’t get those ready. Try fewer at once.'); } bulk(); };
let bArm = 0; $('#bDel').onclick = async () => { if (Date.now() - bArm > 2600) { bArm = Date.now(); $('#bDel').textContent = `Delete ${sel.size}?`; return; } bArm = 0; for (const id of sel) await tx('readwrite', q => q.delete(id)); picking(false); await openLib(); const f = document.querySelector('#grid button'); lastThumb(f ? f.style.backgroundImage.slice(5, -2) : ''); };
function toast3(t) { const e = $('#toast'); $('#lib').append(e); toast(t, 2200); setTimeout(() => $('#stage').append(e), 2500); }
async function toCanvas(blob) { const im = await createImageBitmap(blob, {imageOrientation: 'from-image'}).catch(() => createImageBitmap(blob)), k = Math.min(1, 4096 / Math.max(im.width, im.height)), c = FX.canvas(im.width * k, im.height * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); im.close(); return c; }

// ---------- editor
let cur = null, tab = 'look', knob = {light: 'exp', film: 'grain'};
const LIGHT = [['exp', 'Exposure'], ['con', 'Contrast'], ['hi', 'Highlights'], ['sh', 'Shadows'], ['wh', 'Whites'], ['bl', 'Blacks'], ['temp', 'Warmth'], ['tint', 'Tint'], ['sat', 'Color'], ['vib', 'Vibrance'], ['fade', 'Fade'], ['rot', 'Straighten']], FILM = [['grain', 'Grain'], ['glow', 'Glow'], ['hal', 'Halation'], ['leak', 'Light leak'], ['vig', 'Vignette'], ['dust', 'Dust']];
function openEdit(rec, src, fin) { cur = {rec, src, ed: JSON.parse(JSON.stringify(rec.ed)), hist: [], fut: [], found: null}; cur.small = src.width > 1500 ? (() => { const k = 1300 / Math.max(src.width, src.height), c = FX.canvas(src.width * k, src.height * k), x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, c.width, c.height); return c; })() : src; tab = 'look'; $('#edit').hidden = false; simple(true); geo(); paint(); tray(); hist(); note(!!fin); if (fin) { const me = cur; fin.then(a => { if (!a && cur === me) note(); }); } }
function simple(on) { $('#edit').classList.toggle('simple', on); $('#adj').textContent = on ? 'Adjust' : 'Hide tools'; if (cur && cur.b) requestAnimationFrame(() => paint()); }
function geo() { const o = cur.b; if (o) kill(o.src, o.raw, o.b); cur.b = FX.base(FX.geom(cur.small, cur.ed, 1200), cur.ed, true); }
let pq = 0; function paint(orig) { cancelAnimationFrame(pq); pq = requestAnimationFrame(() => { if (!cur) return; const c = orig ? (cur.b.raw || cur.b.src) : FX.dress(FX.shade(cur.b, FX.params(cur.ed)), cur.ed, cur.rec.meta), o = $('#pc'), box = $('#pw').getBoundingClientRect(), k = Math.min((box.width - 32) / c.width, (box.height - 8) / c.height); o.width = c.width; o.height = c.height; o.style.width = c.width * k + 'px'; o.style.height = c.height * k + 'px'; o.getContext('2d').drawImage(c, 0, 0); if (!orig) kill(c); }); }
function mark() { cur.hist.push(JSON.stringify(cur.ed)); if (cur.hist.length > 60) cur.hist.shift(); cur.fut = []; hist(); }
function hist() { $('#eUndo').disabled = !cur.hist.length; $('#eRedo').disabled = !cur.fut.length; }
function jump(a, b) { if (!a.length) return; b.push(JSON.stringify(cur.ed)); cur.ed = JSON.parse(a.pop()); geo(); paint(); tray(); hist(); }
const edit = (f, g2) => { mark(); f(cur.ed); if (g2) geo(); paint(); tray(); };
function slider(name, min, max, val, fmt, on) { const d = el('div', 'slide'), l = el('label', '', name), o = el('output', '', fmt(val)), i = el('input'); Object.assign(i, {type: 'range', min, max, step: (max - min) / 200, value: val}); i.setAttribute('aria-label', name); l.append(o); let armed = true; i.addEventListener('pointerdown', () => { armed = true; }); i.oninput = () => { if (armed) { mark(); armed = false; } let v = +i.value; if (Math.abs(v) < (max - min) * .012) v = 0; o.textContent = fmt(v); on(v); }; i.onchange = () => { armed = true; }; d.append(l, i); return d; }
function tray() {
  const T = $('#tray'), keep = T.querySelector('.strip,.names'), same = T.dataset.t === tab, sl = keep && same ? keep.scrollLeft : 0; T.textContent = ''; T.dataset.t = tab; document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === tab)); const ed = cur.ed, pc = v => Math.round(v * 100);
  if (tab === 'look') { const s = el('div', 'strip'), tb = FX.base(FX.geom(cur.small, ed, 172), ed); for (const [n] of FX.LOOKS) { const b = el('button', 'look' + (ed.look === n ? ' on' : '')), c = el('canvas'); const o = FX.shade(tb, FX.params({look: n, ai: ed.ai})); c.width = 136; c.height = 172; const k = Math.max(136 / o.width, 172 / o.height); c.getContext('2d').drawImage(o, (136 - o.width * k) / 2, (172 - o.height * k) / 2, o.width * k, o.height * k); b.append(c, n); b.onclick = () => { if (ed.look !== n) edit(e => { e.look = n; }); }; s.append(b); } T.append(s); s.scrollLeft = same ? sl : Math.max(0, FX.LOOKS.findIndex(l => l[0] === ed.look) * 78 - 120); }
  else if (tab === 'light' || tab === 'film') { const L = tab === 'light' ? LIGHT : FILM, n = el('div', 'names'), k = knob[tab], v = q => q === 'rot' ? ed.rot : (ed.adj[q] || 0); for (const [q, name] of L) { const b = el('button', (q === k ? 'on' : '') + (v(q) ? ' set' : ''), name); b.onclick = () => { knob[tab] = q; tray(); }; n.append(b); } T.append(n); n.scrollLeft = sl; const name = L.find(q => q[0] === k)[1]; T.append(k === 'rot' ? slider(name, -12, 12, ed.rot || 0, x => x.toFixed(1) + '°', x => { cur.ed.rot = x; geo(); paint(); }) : slider(name, tab === 'film' ? 0 : -1, 1, v(k), pc, x => { cur.ed.adj[k] = x; paint(); })); }
  else if (tab === 'crop') { const s = el('div', 'strip'), A = cur.src.width / cur.src.height, add = (n, c, on) => { const b = el('button', 'pick' + (on ? ' on' : ''), n); b.onclick = c; s.append(b); return b; }; const full = !ed.crop; add('Whole photo', () => edit(e => { e.crop = null; e.cr = null; }, 1), full); const f = add('Find the shot', async () => { if (!ready) return toast2('Shot finder is still loading'); f.textContent = 'Looking'; f.disabled = true; try { if (!cur.found) { const im = await createImageBitmap(cur.small); const me = cur, r = await ask({t: 'scan', im, opt: {minS: .3}}, [im]); if (cur !== me) return; me.found = r.shots; me.fi = -1; } if (!cur.found.length) return toast2('Nothing stands out in this one'); cur.fi = (cur.fi + 1) % cur.found.length; const q = cur.found[cur.fi]; edit(e => { e.crop = q.r; e.cr = 'found'; }, 1); toast2(cap(q.label) + '. ' + (q.why[0] ? cap(q.why[0].text) + '.' : '')); } finally { if (cur) tray(); } }, ed.cr === 'found'); if (cur.found && cur.found.length > 1 && ed.cr === 'found') f.textContent = 'Try another'; for (const [n, r] of Object.entries(RATIOS)) add(n, () => edit(e => { const w = r < A ? r / A : 1, h = r < A ? 1 : A / r; e.crop = [(1 - w) / 2, (1 - h) / 2, (1 + w) / 2, (1 + h) / 2]; e.cr = n; }, 1), ed.cr === n); T.append(s); s.scrollLeft = sl; }
  else { const s = el('div', 'strip'); for (const n of FX.FRAMES) { const b = el('button', 'pick' + (ed.frame === n ? ' on' : ''), n); b.onclick = () => edit(e => { e.frame = n; }); s.append(b); } const b = el('button', 'pick' + (ed.stamp ? ' on' : ''), 'Date stamp'); b.setAttribute('aria-pressed', !!ed.stamp); b.onclick = () => edit(e => { e.stamp = !e.stamp; }); s.append(b); T.append(s); s.scrollLeft = sl; }
}
function toast2(t) { const e = $('#toast'); $('#pw').append(e); toast(t, 2400); setTimeout(() => $('#stage').append(e), 2700); }
async function keep(force) { const r = cur.rec; if (force || JSON.stringify(r.ed) !== JSON.stringify(cur.ed)) { r.ed = cur.ed; r.th = thumbOf(cur.small, r.ed, r.meta); lastThumb(r.th); try { await tx('readwrite', s => s.put(r)); } catch (e) {} } }
function drop() { kill(cur.src, cur.small, cur.b && cur.b.src, cur.b && cur.b.raw, cur.b && cur.b.b); $('#pc').width = 0; cur = null; FX.rest(); $('#edit').hidden = true; }
async function closeEdit() { await keep(); drop(); if (!$('#lib').hidden) openLib(); }
async function exportShot() { const b = $('#save'); b.disabled = true; b.textContent = 'Preparing'; try { init: { const max = Math.min(4096, 4096), c = render(cur.src, cur.ed, cur.rec.meta, max), blob = await jpeg(c, .95), f = (kill(c), new File([blob], `thirds-${cur.rec.id}.jpg`, {type: 'image/jpeg'})); if (navigator.canShare && navigator.canShare({files: [f]})) { try { await navigator.share({files: [f]}); toast2('Done'); } catch (e) { if (e.name === 'NotAllowedError') toast2('Tap Save to Photos once more'); } } else { const a = el('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); toast2('Downloaded'); } } keep(); } catch (e) { console.warn(e); toast2('Couldn’t export that. Try again.'); } b.disabled = false; b.textContent = 'Save to Photos'; }
$('#adj').onclick = () => simple(!$('#edit').classList.contains('simple')); $('#tabs').onclick = e => { const t = e.target.dataset.t; if (t) { tab = t; tray(); } }; $('#eUndo').onclick = () => jump(cur.hist, cur.fut); $('#eRedo').onclick = () => jump(cur.fut, cur.hist); $('#eBack').onclick = closeEdit; $('#save').onclick = exportShot;
let delArm = 0; $('#eDel').onclick = async () => { if (Date.now() - delArm > 2600) { delArm = Date.now(); return toast2('Tap again to delete this photo'); } delArm = 0; const id = cur.rec.id; await tx('readwrite', s => s.delete(id)); drop(); const a = await list(); lastThumb(a.length ? a[0].th : ''); if (!$('#lib').hidden) openLib(); else toast('Deleted'); };
const pcv = $('#pc'); pcv.addEventListener('pointerdown', () => paint(true)); for (const v of ['pointerup', 'pointercancel', 'pointerleave']) pcv.addEventListener(v, () => paint());

// ---------- tools and sheets
const IC = {timer: '<svg viewBox="0 0 24 24"><circle cx="12" cy="13" r="7.500"/><path d="M12 13V9M9.500 3h5"/></svg>', light: '<svg viewBox="0 0 24 24"><path d="M9 4h6l-1 6h-4zM10 10v9h4v-9"/></svg>', ar: r => { const h = 17, w = Math.min(17, h * r); return `<svg viewBox="0 0 24 24"><rect x="${12 - w / 2}" y="${12 - (w === 17 ? 17 / r : h) / 2}" width="${w}" height="${w === 17 ? 17 / r : h}" rx="1.500"/></svg>`; }};
function tools() { $('#tAr').innerHTML = IC.ar(RATIOS[set.ar]) + set.ar; $('#tAr').setAttribute('aria-label', 'Shape ' + set.ar); $('#tTm').innerHTML = IC.timer + (set.timer === 'g' ? 'Group' : set.timer ? set.timer + 's' : 'Off'); $('#tTm').classList.toggle('on', !!set.timer); $('#tTm').setAttribute('aria-label', 'Timer'); $('#tFl').hidden = !caps.torch; $('#tFl').innerHTML = IC.light + (torch ? 'On' : 'Off'); $('#tFl').classList.toggle('on', torch); $('#tFl').setAttribute('aria-label', 'Light');  }
$('#tAr').onclick = () => { const k = Object.keys(RATIOS); set.ar = k[(k.indexOf(set.ar) + 1) % k.length]; store.set('ar', set.ar); stop(); tools(); layout(); };
$('#tTm').onclick = () => { set.timer = {0: 3, 3: 10, 10: 'g', g: 0}[set.timer]; tools(); if (set.timer === 'g') toast('Prop the phone up, then press the shutter', 2600); };
$('#tFl').onclick = async () => { try { await track.applyConstraints({advanced: [{torch: !torch}]}); torch = !torch; } catch (e) { toast('The light isn’t available here'); } tools(); };
$('#tFp').onclick = async () => { facing = facing === 'user' ? 'environment' : 'user'; stop(); dir.co.reset(); dir.tip = null; try { await openCam(); layout(); } catch (e) { toast('Couldn’t switch cameras'); } };
const sheet = id => { $('#shade').classList.toggle('on', !!id); document.querySelectorAll('.sheet').forEach(s => s.classList.toggle('on', s.id === id)); }; $('#shade').onclick = () => sheet(); $('#tMo').onclick = () => sheet('sMore');
for (const [k, n, d] of [['auto', 'Shoot for me', 'Takes the photo by itself once you’re lined up and steady'], ['edit', 'Show the finished photo after each shot', ''], ['straight', 'Straighten photos', 'Levels small tilts when you shoot'], ['level', 'Live level', 'Uses the motion sensor. iPhone asks permission for it every time you open the app'], ['faces', 'Best faces', 'With people in the shot, it takes a second of frames and keeps the one with eyes open'], ['grid', 'Thirds grid', ''], ['hires', 'Full-size stills', 'Uses the whole sensor on browsers that allow it']]) { const b = el('button', 'opt'); b.setAttribute('role', 'switch'); b.setAttribute('aria-checked', set[k]); const t = el('span', '', n); if (d) t.append(el('small', '', d)); b.append(t, el('span', 'sw')); b.onclick = () => { set[k] = !set[k]; store.set(k === 'level' ? 'lvl' : k, set[k]); if (k === 'level') { if (set.level) motion(); else roll = null; } b.setAttribute('aria-checked', set[k]); }; $('#opts').append(b); }
for (const q of ['#shutter', '#find', '#tDi']) { const l = el('label', 'tick'); l.htmlFor = 'hx'; $(q).style.position = 'relative'; $(q).append(l); } // a real finger tap here also flips a hidden switch, which is the one way iPhone lets a web app buzz
$('#find').onclick = () => grp ? endGroup() : dir.on ? newSpot() : mode === 'idle' || mode === 'ready' ? find() : (stop(), zoomTo(lens.min, 200)); $('#next').onclick = () => choose((pick + 1) % plan.shots.length); $('#shutter').onclick = () => shoot();
$('#tDi').onclick = startDirect; $('#why').onclick = () => { if (mode !== 'ready') { toast('Line up first, then I’ll show you why it works', 2300); return; } whyOn = !whyOn; words(); };
$('#thumb').onclick = openLib; $('#lBack').onclick = () => { picking(false); $('#lib').hidden = true; }; $('#lImp').onclick = () => $('#file').click();
$('#file').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; try { const c = await toCanvas(f), rec = await save(c, {look: 'Clean', amt: 1, adj: {}, rot: 0, crop: null, frame: 'None', stamp: false}, {t: Date.now(), zoom: 0, label: ''}); openEdit(rec, c, finish(rec, c, look1(c))); } catch (x) { alert('That file couldn’t be opened as a photo.'); } };

const motion = async () => { try { if (window.DeviceMotionEvent && DeviceMotionEvent.requestPermission) await DeviceMotionEvent.requestPermission(); } catch (e) {} };
addEventListener('devicemotion', onMotion);
async function begin(auto) {
  const go = $('#go'), err = $('#err'); err.textContent = ''; if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { err.textContent = 'The camera only opens on a secure link. Use your https GitHub Pages address.'; return; }
  if (!auto && set.level) await motion(); go.disabled = true; go.textContent = auto && resume ? 'Picking up where you left off' : 'Opening';
  try { await openCam(); } catch (e) { go.disabled = false; go.textContent = auto ? 'Open camera' : 'Try again'; if (!auto) err.textContent = e && e.name === 'NotAllowedError' ? 'Camera access is blocked. Allow it for this site in Settings, then try again.' : 'The camera didn’t open. Close other apps using it and try again.'; return; }
  $('#start').hidden = true; running = true; store.set('ok', 1); layout(); words(); keepAwake(); beat(); requestAnimationFrame(loop); lastThumb(store.get('th', '')); if (auto) { if (set.level) addEventListener('click', motion, {once: true}); if (resume) toast('Back where you left off'); }
}
$('#go').onclick = () => begin(false);
document.addEventListener('visibilitychange', async () => { beat(); if (document.hidden || !running) return; keepAwake(); vid.play().catch(() => {}); for (let i = 0; i < 12; i++) { await sleep(300); if (document.hidden) return; if (track && track.readyState === 'live' && !track.muted) return; if (track && track.readyState !== 'live') break; } { try { await openCam(); layout(); } catch (e) { toast('Tap Flip twice to wake the camera', 3000); } } });
addEventListener('pagehide', beat);
if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
if (DEBUG) window.__fx = {toCanvas, look1, finish, render, judge, ask, isReady: () => ready, ppl: () => pplOk};
if (DEBUG) window.__t = {get s() { return {lite,mode, zoom, tgt: tgt && where(), lost: tk.lost, dirTxt, plan, lens, dir, grp, shooting}; }};
if (loopy) { asleep = true; $('#stat').textContent = 'Shot finder ready'; } else bootWorker(); tools(); words(); if (resume || store.get('ok', 0)) begin(true);
$('#diag').textContent = 'Version ' + VER + '. No interruptions.';
{ const L = store.get('log', []); if (L.length) { const q = L[L.length - 1]; $('#diag').textContent = `Version ${VER}. Last interruption: ${new Date(q.at).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'})}, after ${q.s}s, ${q.bg ? 'screen locked or app switched' : 'closed by iOS while ' + ({idle: 'idle', scan: 'scanning', guide: 'aiming', ready: 'lined up', zoom: 'zooming'}[q.m] || q.m)}. ${q.ep || 'no AI'}, power level ${3 - lite} of 3.`; } }
}
