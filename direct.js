/* Thirds: directing a person. Takes the joints the camera sees and says the one thing worth fixing next. No drawing, no camera: just decisions. */
(function (G) {
'use strict';
const clamp = (v, a, b) => v < a ? a : v > b ? b : v, SEEN = .5;
// where the eyes go, and how big: eyes to ankles / hips / shoulders, in frame heights
const KIND = {full: {eye: .26, size: .57, to: 'ankle', zmin: 0, hold: ['Hold the phone at waist height', 'It keeps legs long and the body in proportion']}, half: {eye: .25, size: .56, to: 'hip', zmin: 1.2, hold: ['Hold the phone at chest height', 'Level with them, not above']}, close: {eye: .36, size: .31, to: 'shoulder', zmin: 1.6, hold: ['Hold the phone at their eye level', 'Level eyes look the most natural']}};
const RATIO = {ankle: 2.83, hip: 1.40, shoulder: .41}; // measured on 996 real people, in torso lengths
function read(p, A) { // A = frame width / height; everything below is in frame heights
  const k = p.k, at = i => [k[i][0] * A, k[i][1]], ok = i => k[i][2] > SEEN && k[i][1] < 1.02 && k[i][0] > -.02 && k[i][0] < 1.02, mid = (i, j) => { const a = at(i), b = at(j); return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; };
  const eye = ok(1) && ok(2) ? mid(1, 2) : ok(0) ? at(0) : ok(3) || ok(4) ? at(ok(3) ? 3 : 4) : [(p.x0 + p.x1) / 2 * A, p.y0 + .07 * (p.y1 - p.y0)], sh = mid(5, 6), shOk = ok(5) && ok(6), hp = mid(11, 12), hpOk = ok(11) && ok(12), an = mid(15, 16), anOk = ok(15) || ok(16); if (ok(15) !== ok(16) && anOk) an.splice(0, 2, ...at(ok(15) ? 15 : 16));
  const face = ok(0) && (ok(1) || ok(2)), front = shOk ? at(5)[0] >= at(6)[0] : face; let t = hpOk && shOk ? Math.hypot(sh[0] - hp[0], sh[1] - hp[1]) : shOk ? (sh[1] - eye[1]) / RATIO.shoulder : (p.y1 - p.y0) / 3.2; const low = p.y1 > .965; if (low && !hpOk) t = Math.max(t, shOk ? (1 - sh[1]) * .95 : (1 - eye[1]) / RATIO.shoulder * .9); t = Math.max(t, .02); // cut off at the bottom: they are at least this big
  return {k, at, ok, eye, sh, hp, an, shOk, hpOk, anOk, face, front, t, x: shOk && hpOk ? (sh[0] + hp[0]) / 2 : shOk ? sh[0] : eye[0], turn: shOk && hpOk ? Math.abs(at(5)[0] - at(6)[0]) / t : null, box: p};
}
function size(r, to) { if (to === 'ankle' && r.anOk) return Math.max(r.an[1] - r.eye[1], r.t * 1.2); if (to === 'hip' && r.hpOk) return r.hp[1] - r.eye[1]; if (to === 'shoulder' && r.shOk) return Math.max(r.sh[1] - r.eye[1], r.t * .25); return r.t * RATIO[to]; }
const steps = (r, d) => Math.abs(d) / (r.t * 3.2) * 1.7 / .6; // someone about 1.7 m tall, 60 cm steps
const side = (r, d) => (d > 0) === r.front ? 'left' : 'right'; // their own left and right, since you're saying it to them
const them = (id, a, b, x) => ({who: 'them', id, a, b, ...x}), you = (id, a, b, x) => ({who: 'you', id, a, b, ...x});
/* c: {kind, spot (0..1), A, zoom, zmin, zmax, ref, lt, pole, skip:Set, loose} -> {tip | null, zoom, r, target} */
function next(P, c) { const pass = c.ease || 1;
  if (!P.length) return {tip: you('none', 'Get someone in the frame', 'I’ll tell them where to go'), n: 0};
  const big = P.reduce((a, b) => (b.y1 - b.y0) > (a.y1 - a.y0) ? b : a), G2 = c.ref ? [big] : P.filter(p => (p.y1 - p.y0) > (big.y1 - big.y0) * .55 && p.c > .45), q = (c.loose ? 1.7 : 1) * pass, A = c.A; if (G2.length > 1) return group(G2, c, q);
  const r = read(big, A), K = KIND[c.kind], T = c.ref || {eye: K.eye, size: K.size, to: K.to, x: c.spot * A}, cut = T.to === 'ankle' && !r.anOk, now = size(r, T.to), want = T.size / now, zoom = clamp(c.zoom * want, c.zmin, c.zmax), left = c.zoom * want / zoom, f = zoom / c.zoom, dx = (T.x - A / 2) / f + A / 2 - r.x, n = steps(r, dx), out = {r, n: 1, zoom, target: T, dx}, say = t => ({...out, tip: t});
  // where to stand
  if (left < .84 / (q > 1 ? 1.15 : 1)) return say(you('back', left < .6 ? 'Take a few steps back' : 'Take a step back', cut ? 'Their feet don’t fit yet' : 'They’re too big for this shot'));
  if (left > 1.35 * q) return say(you('near', 'Walk in closer', 'They’re too small in the frame'));
  const near = c.kind === 'close' && !c.ref ? .055 : .07; if (Math.abs(dx * f) > near * q) {
    if (T.to !== 'ankle' && n < .8 || Math.abs(dx * f) < .1 && T.to !== 'ankle') return say(you('pan', `Point the phone a little ${dx > 0 ? 'left' : 'right'}`, 'It puts them on the line'));
    const s = side(r, dx), a = n < .75 ? `Shift a little to your ${s}` : n < 1.85 ? `Take one step to your ${s}` : `Take ${Math.min(6, Math.max(2, Math.round(n - .35)))} steps to your ${s}`; return say(them('step', a, c.why || 'You’ll stand out more there', {dir: Math.sign(dx)}));
  }
  const seen = r.eye[1], dy = (seen - .5) * f + .5 - T.eye; if (Math.abs(dy) > .075 * q) return say(you('tilt', `Tilt the phone ${dy > 0 ? 'down' : 'up'} a little`, dy > 0 ? 'Less empty space above their head' : 'Give their head some room'));
  if (!c.ref && c.zoom < K.zmin * .9 && zoom < K.zmin * .9 && !c.skip.has('wide')) return say(you('wide', 'Step back, I’ll zoom in', 'Shooting this close stretches faces', {soft: 1}));
  if (c.loose) return {...out, tip: null};
  const s = c.skip, soft = (id, bad, f) => bad && !s.has(id) ? f() : null; let t;
  if (c.ref) { t = match(r, c.ref, s); return {...out, tip: t}; }
  const L = c.lt; t = soft('pole', c.pole, () => them('pole', 'Shift half a step over', `There’s a ${c.pole} right behind your head`, {soft: 1}))
    || soft('light', L && r.face && L.bg - (L.l + L.r) / 2 > .3 && (L.l + L.r) / 2 < .3, () => them('light', 'Turn until the light hits your face', 'It’s behind you right now', {soft: 1}))
    || soft('shade', L && r.face && Math.abs(L.l - L.r) > .24, () => them('shade', `Turn your face a little to your ${(L.l > L.r) === r.front ? 'right' : 'left'}`, 'One side is in shadow', {soft: 1}))
    || soft('turn', r.turn != null && r.face && r.turn > .62, () => { const w = side(r, r.x < A * .47 ? 1 : r.x > A * .53 ? -1 : L && L.l > L.r ? -1 : 1); return them('turn', `Turn your shoulders to your ${w}`, 'Keep your face toward the camera', {soft: 1}); })
    || soft('front', r.turn != null && r.face && r.turn < .22, () => them('front', 'Turn back toward the camera a bit', 'You’re almost side on', {soft: 1}))
    || soft('arms', T.to !== 'shoulder' && stiff(r), () => them('arms', 'Bend one arm', 'Hand in a pocket, on your hip, or in your hair', {soft: 1}))
    || soft('legs', T.to === 'ankle' && planted(r), () => them('legs', 'Put your weight on one leg', 'Let the other knee bend', {soft: 1}));
  return {...out, tip: t || null};
}
function stiff(r) { const g = [[7, 9, 5], [8, 10, 6]].map(([e, w, s]) => { if (!r.ok(e) || !r.ok(w) || !r.ok(s)) return false; const S = r.at(s), E = r.at(e), H = r.at(w), a = Math.atan2(E[0] - S[0], E[1] - S[1]), b = Math.atan2(H[0] - E[0], H[1] - E[1]); return Math.abs(a) < .3 && Math.abs(b - a) < .35 && H[1] > r.hp[1] - r.t * .12; }); return g[0] && g[1]; } // both arms hanging straight down
function planted(r) { if (![11, 12, 13, 14, 15, 16].every(r.ok)) return false; const bend = (h, k, a) => { const H = r.at(h), K = r.at(k), F = r.at(a), u = Math.atan2(K[0] - H[0], K[1] - H[1]), v = Math.atan2(F[0] - K[0], F[1] - K[1]); return Math.abs(u - v); }, w = Math.abs(r.at(15)[0] - r.at(16)[0]) / r.t; return bend(11, 13, 15) < .14 && bend(12, 14, 16) < .14 && w < .5 && Math.abs(r.at(15)[1] - r.at(16)[1]) / r.t < .12; }
function group(P, c, q) {
  const A = c.A, R = P.map(p => read(p, A)).sort((a, b) => a.x - b.x), n = P.length, x0 = Math.min(...P.map(p => p.x0)) * A, x1 = Math.max(...P.map(p => p.x1)) * A, eye = R.reduce((s, r) => s + r.eye[1], 0) / n, tall = Math.max(...R.map(r => size(r, KIND[c.kind].to))), K = KIND[c.kind], T = {eye: K.eye + .02, size: K.size * .94, to: K.to, x: A / 2}, want = Math.min(T.size / tall, A * .9 / (x1 - x0)), zoom = clamp(c.zoom * want, c.zmin, c.zmax), left = c.zoom * want / zoom, f = zoom / c.zoom, dx = A / 2 - (x0 + x1) / 2, t = R.reduce((s, r) => s + r.t, 0) / n, out = {n, zoom, target: T, dx, R}, say = t2 => ({...out, tip: t2});
  let gap = 0; for (let i = 1; i < n; i++) gap = Math.max(gap, (R[i].box.x0 - R[i - 1].box.x1) * A / t); if (gap > .55 * q) return say(them('squeeze', 'Everyone squeeze in', 'Shoulders touching'));
  const L = P.some(p => p.x0 < .004), Rr = P.some(p => p.x1 > .996); if (left < .86 / (q > 1 ? 1.15 : 1) || L && Rr) return say(you('back', 'Take a step back', 'Not everyone fits yet')); if (Math.abs(dx * f) > .06 * q) return say(you('pan', `Point the phone a little ${dx > 0 ? 'left' : 'right'}`, 'It centers the group'));
  const dy = (eye - .5) * (zoom / c.zoom) + .5 - T.eye; if (Math.abs(dy) > .085 * q) return say(you('tilt', `Tilt the phone ${dy > 0 ? 'down' : 'up'} a little`, dy > 0 ? 'Less empty space above them' : 'Give their heads some room')); return {...out, tip: null};
}
/* copy a photo: turn the person in it into a target */
function fromPhoto(P, W, H, A) { // P in the photo's own fractions; frame it to the viewfinder's shape around the person
  const p = P.reduce((a, b) => (b.y1 - b.y0) * b.c > (a.y1 - a.y0) * a.c ? b : a), pa = W / H; let w = 1, h = 1; if (pa > A) w = A / pa; else h = pa / A; const cx = (p.x0 + p.x1) / 2, cy = (p.y0 + p.y1) / 2, x0 = clamp(cx - w / 2, 0, 1 - w), y0 = clamp(cy - h / 2, 0, 1 - h), f = (x, y) => [(x - x0) / w, (y - y0) / h], q = {...p, k: p.k.map(k => [...f(k[0], k[1]), k[2]])}; [q.x0, q.y0] = f(p.x0, p.y0); [q.x1, q.y1] = f(p.x1, p.y1);
  const r = read(q, A), to = r.anOk && r.an[1] < 1 ? 'ankle' : r.hpOk && r.hp[1] < 1 ? 'hip' : 'shoulder'; return {eye: r.eye[1], size: size(r, to), to, x: r.x, r, crop: [x0, y0, w, h]};
}
const LIMB = [[9, 5, 'left', 'hand'], [10, 6, 'right', 'hand'], [15, 11, 'left', 'foot'], [16, 12, 'right', 'foot'], [7, 5, 'left', 'elbow'], [8, 6, 'right', 'elbow']];
function match(r, T, skip) { // the biggest difference between their pose and the photo's
  const q = T.r; if (r.front !== q.front && r.shOk && q.shOk && r.turn > .35 && q.turn > .35 && !skip.has('face')) return them('face', q.front ? 'Turn around to face the camera' : 'Turn around, back to the camera', 'Like the photo', {soft: 1});
  if (r.turn != null && q.turn != null && !skip.has('turn')) { if (r.turn - q.turn > .24) return them('turn', 'Turn your body more to the side', 'Like the photo', {soft: 1}); if (q.turn - r.turn > .24) return them('turn', 'Open your shoulders to the camera', 'Like the photo', {soft: 1}); }
  let best = null, top = .32; for (const [i, s, lr, nm] of LIMB) { if (!r.ok(i) || !q.ok(i) || !r.ok(s) || !q.ok(s) || skip.has(nm + lr)) continue; const a = r.at(i), b = r.at(s), c = q.at(i), d = q.at(s), ex = (c[0] - d[0]) / q.t - (a[0] - b[0]) / r.t, ey = (c[1] - d[1]) / q.t - (a[1] - b[1]) / r.t, e = Math.hypot(ex, ey) * (nm === 'elbow' ? .8 : 1); if (e > top) { top = e; best = {ex, ey, lr, nm, out: Math.abs(c[0] - q.x) / q.t > Math.abs(a[0] - r.x) / r.t}; } }
  if (!best) return null; const {ex, ey, lr, nm, out} = best, v = Math.abs(ey) > Math.abs(ex) * .9, a = nm === 'foot' ? (v ? (ey < 0 ? `Lift your ${lr} foot a bit` : `Put your ${lr} foot down lower`) : `Move your ${lr} foot ${out ? 'out' : 'in'}`) : v ? `${ey < 0 ? 'Raise' : 'Lower'} your ${lr} ${nm}` : `Bring your ${lr} ${nm} ${out ? 'further out' : 'in closer'}`; return them(nm + lr, a, 'Match the outline', {soft: 1});
}
/* keeps it calm: one tip at a time, no flicker, and it stops nagging about a pose after a while */
class Coach {
  constructor() { this.reset(); }
  reset() { this.cur = null; this.since = 0; this.cand = null; this.hits = 0; this.skip = new Set(); this.good = 0; this.ready = false; this.intro = 0; this.spent = {}; this.moves = 0; this.t = 0; this.odd = 0; this.last = 0; }
  step(P, c, now) {
    const dt = this.last ? Math.min(900, now - this.last) : 0; this.last = now; if (this.cur && this.cur.soft) { const k = this.cur.id; this.spent[k] = (this.spent[k] || 0) + dt; if (this.spent[k] > 5000) this.skip.add(k); }
    const o = next(P, {...c, skip: this.skip, loose: this.ready, ease: 1 + Math.min(.9, Math.max(0, this.moves - 2) * .18) + (this.cur && this.cur.soft ? .4 : 0)}), t = o.tip;
    if (o.n && !c.ref && !this.intro) this.intro = now; if (o.n && !c.ref && now - this.intro < 3000) { const h = KIND[c.kind].hold; this.cur = you('hold', h[0], h[1]); this.since = now; return {...o, tip: this.cur, ready: false}; }
    if (!t) { this.good++; if (this.good >= 2 || this.ready) { const first = !this.ready; this.ready = true; this.cur = null; return {...o, tip: null, ready: true, first}; } return {...o, tip: this.cur, ready: false}; }
    this.good = 0; if (this.ready) { this.hits++; if (this.hits < 3) return {...o, tip: null, ready: true}; this.ready = false; }
    if (this.cur && t.id === this.cur.id) { this.hits = 0; this.cand = null; if (t.a !== this.cur.a && now - this.since > 700) { this.cur = t; if (!t.soft) this.since = now; } return {...o, tip: this.cur, ready: false}; }
    if (!this.cur || (this.cand === t.id && now - this.since > 800)) { if (!t.soft && t.id !== 'none') this.moves++; this.cur = t; this.since = now; this.cand = null; } else this.cand = t.id; this.hits = 0; return {...o, tip: this.cur, ready: false};
  }
}
G.DIRECT = {KIND, read, next, fromPhoto, Coach, steps};
})(typeof self !== 'undefined' ? self : globalThis);
