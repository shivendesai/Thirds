/* Thirds: the shot finder. Runs off the main thread so the viewfinder never stutters.
   scan(frame) = list subjects -> find light and horizon -> rule out clutter -> try hundreds of framings -> pick one and say why */
'use strict';
const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
importScripts(ORT + 'ort.webgpu.min.js');
const DW = 480, DH = 640, NR = 224;
let LAB, RK, det, nima, EP = '', tDet = 0, tNima = 0;

async function fetchBuf(url, onp) {
  const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status);
  const rd = r.body.getReader(), parts = []; let got = 0;
  for (;;) { const {done, value} = await rd.read(); if (done) break; parts.push(value); got += value.length; onp(got); }
  const out = new Uint8Array(got); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}
async function load() {
  ort.env.wasm.wasmPaths = ORT; ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1; ort.env.logLevel = 'error';
  const got = [0, 0], prog = () => postMessage({t: 'progress', v: Math.min(1, (got[0] + got[1]) / 26.9e6)});
  const [db, nb, rk, lb] = await Promise.all([fetchBuf('detect.onnx', g => { got[0] = g; prog(); }), fetchBuf('nima.onnx', g => { got[1] = g; prog(); }),
    fetch('ranker.json').then(r => r.json()), fetch('labels.json').then(r => r.json())]);
  RK = rk.both; LAB = lb;
  const dz = {images: new ort.Tensor('float32', new Float32Array(3 * DW * DH), [1, 3, DH, DW])}, nz = {x: new ort.Tensor('float32', new Float32Array(4 * 3 * NR * NR), [4, 3, NR, NR])};
  const tm = async (s, f) => { await s.run(f); const t = performance.now(); await s.run(f); return performance.now() - t; };
  let best = null;
  for (const ep of (navigator.gpu ? ['webgpu', 'wasm'] : ['wasm'])) {
    if (best && best.a < 180) break;                       // GPU is already fast: don't spend time warming the fallback
    try {
      const o = {executionProviders: [ep], graphOptimizationLevel: 'all'}, d = await ort.InferenceSession.create(db, o), n = await ort.InferenceSession.create(nb, o);
      const a = await tm(d, dz), b = await tm(n, nz); if (!best || a + b < best.a + best.b) best = {ep, d, n, a, b};
    } catch (e) { console.warn('backend', ep, e && e.message); }
  }
  if (!best) throw new Error('no AI backend on this browser');
  det = best.d; nima = best.n; EP = best.ep; tDet = best.a; tNima = best.b;
  postMessage({t: 'ready', ep: EP, tDet, tNima});
}

// ---------- subjects
const mk = (w, h) => { const c = new OffscreenCanvas(w, h); return [c, c.getContext('2d', {willReadFrequently: true})]; };
const [dc, dx] = mk(DW, DH), dbuf = new Float32Array(3 * DW * DH);
const iou = (a, b) => { const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0); if (w <= 0 || h <= 0) return 0; const i = w * h; return i / ((a.x1 - a.x0) * (a.y1 - a.y0) + (b.x1 - b.x0) * (b.y1 - b.y0) - i + 1e-9); };
async function detect(im, conf = .16) {
  const k = Math.min(DW / im.width, DH / im.height), w = Math.round(im.width * k), h = Math.round(im.height * k);
  dx.fillStyle = '#727272'; dx.fillRect(0, 0, DW, DH); dx.drawImage(im, 0, 0, w, h);
  const p = dx.getImageData(0, 0, DW, DH).data, A = DW * DH;
  for (let i = 0, j = 0; i < A; i++, j += 4) { dbuf[i] = p[j] / 255; dbuf[i + A] = p[j + 1] / 255; dbuf[i + 2 * A] = p[j + 2] / 255; }
  const o = await det.run({images: new ort.Tensor('float32', dbuf, [1, 3, DH, DW])}), B = o.boxes.data, S = o.score.data, C = o.cls.data, N = S.length, c = [];
  for (let a = 0; a < N; a++) {
    const L = LAB[C[a]]; if (S[a] < conf || (S[a] < .27 && (L[3] === 'place' || L[3] === 'nature' || L[3] === 'clutter'))) continue; const cx = B[a], cy = B[N + a], bw = B[2 * N + a], bh = B[3 * N + a];
    const d = {x0: Math.max(0, (cx - bw / 2) / w), y0: Math.max(0, (cy - bh / 2) / h), x1: Math.min(1, (cx + bw / 2) / w), y1: Math.min(1, (cy + bh / 2) / h), conf: S[a], label: L[0], plural: L[1], w: L[2], kind: L[3]};
    if (d.x1 - d.x0 > .012 && d.y1 - d.y0 > .012) c.push(d);
  }
  c.sort((a, b) => b.conf - a.conf); const keep = [];
  for (const d of c) if (!keep.some(e => iou(e, d) > (e.label === d.label ? .45 : .7))) keep.push(d);
  return keep.slice(0, 28);
}

// ---------- light, sky, horizon, attention map (all on a 96-px-wide copy)
const [sc, sx] = mk(96, 128);
const LIN = new Float32Array(256); for (let i = 0; i < 256; i++) { const c = i / 255; LIN[i] = c > .04045 ? Math.pow((c + .055) / 1.055, 2.4) : c / 12.92; }
const fl = t => t > .008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
function integral(s, W, H) { const I = new Float64Array((W + 1) * (H + 1)); for (let y = 0; y < H; y++) { let r = 0; for (let x = 0; x < W; x++) { r += s[y * W + x]; I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + r; } } return I; }
function boxSum(I, W, H, x0, y0, x1, y1) {
  const a = Math.max(0, Math.round(x0 * W)), b = Math.max(0, Math.round(y0 * H)), c = Math.min(W, Math.max(a + 1, Math.round(x1 * W))), d = Math.min(H, Math.max(b + 1, Math.round(y1 * H))), q = W + 1;
  return [I[d * q + c] - I[b * q + c] - I[d * q + a] + I[b * q + a], Math.max(1, (c - a) * (d - b))];
}
const INDOOR = /^(chair|couch|table|desk|bed|lamp|picture|laptop|TV|screen|mirror|fridge|sink|toilet|shelf|outlet|clock|piano|plate|bowl|mug)$/;
function analyse(im, dets = []) {
  const indoor = dets.filter(d => INDOOR.test(d.label)).length > 1;
  const W = 96, H = Math.max(24, Math.round(96 * im.height / im.width)), n = W * H; sc.width = W; sc.height = H; sx.imageSmoothingQuality = 'high'; sx.drawImage(im, 0, 0, W, H);
  const p = sx.getImageData(0, 0, W, H).data, L = new Float32Array(n), lab = new Float32Array(n * 3), gold = new Float32Array(n), hot = new Uint8Array(n), m = [0, 0, 0];
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const r = p[j], g = p[j + 1], b = p[j + 2]; L[i] = (r * .2126 + g * .7152 + b * .0722) / 255; hot[i] = L[i] >= .955 || (r > 246 && g > 188 && r > b * 1.25) ? 1 : 0;
    const R = LIN[r], G = LIN[g], B = LIN[b], fx = fl((R * .4124 + G * .3576 + B * .1805) / .95047), fy = fl(R * .2126 + G * .7152 + B * .0722), fz = fl((R * .0193 + G * .1192 + B * .9505) / 1.08883);
    lab[i * 3] = 116 * fy - 16; lab[i * 3 + 1] = 500 * (fx - fy); lab[i * 3 + 2] = 200 * (fy - fz); for (let c = 0; c < 3; c++) m[c] += lab[i * 3 + c] / n;
    gold[i] = r > 130 && r > b * 1.45 && r >= g && g > b ? 1 : 0;
  }
  const sal = new Float32Array(n), pop = new Float32Array(n), edge = new Float32Array(n); let mx = 1e-6;
  for (let i = 0; i < n; i++) { const a = lab[i * 3] - m[0], b = lab[i * 3 + 1] - m[1], c = lab[i * 3 + 2] - m[2]; pop[i] = Math.min(1, Math.hypot(b, c) / 60); sal[i] = a * a * .6 + b * b + c * c; if (sal[i] > mx) mx = sal[i]; }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x, r = x < W - 1 ? i + 1 : i, d = y < H - 1 ? i + W : i; edge[i] = Math.min(1, (Math.abs(L[i] - L[r]) + Math.abs(L[i] - L[d])) * 2.5); sal[i] = Math.min(1, sal[i] / mx + edge[i] * .15); }
  // sky: walk down each column until the picture stops being smooth
  const bot = [];
  for (let x = 0; x < W; x++) {
    let y = 0; const i0 = x; if (L[i0] < .1) { bot.push(0); continue; }
    for (y = 1; y < H; y++) { const i = y * W + x, u = i - W, dl = Math.abs(lab[i * 3] - lab[u * 3]), dc = Math.hypot(lab[i * 3 + 1] - lab[u * 3 + 1], lab[i * 3 + 2] - lab[u * 3 + 2]); if (dl > 9 || dc > 13 || L[i] < .1) break; }
    bot.push(y);
  }
  let skyL = 0, skyN = 0; for (let x = 0; x < W; x++) for (let y = 0; y < bot[x]; y++) { skyL += L[y * W + x]; skyN++; }
  const sky = skyN / n, skyOk = !indoor && sky > .1 && skyL / skyN > .16, so = [...bot].sort((a, b) => b - a).filter(v => v < H * .97), dq = so.slice(0, Math.max(4, Math.round(so.length * .35)));
  let hz = null; if (skyOk && dq.length > 8) { const mu = dq.reduce((a, b) => a + b, 0) / dq.length, sd = Math.sqrt(dq.reduce((a, b) => a + (b - mu) ** 2, 0) / dq.length); if (sd / H < .032 && mu / H > .12 && mu / H < .92) hz = mu / H; }
  let g0 = 0; for (let i = 0; i < n; i++) g0 += gold[i] / n; const S0gold = g0 > .12;
  // sun: a small blown-out blob sitting in (or on the edge of) the sky with a glow that fades outwards
  let sun = null; const seen = new Uint8Array(n);
  const face = dets.some(d => (d.kind === 'life' || d.kind === 'object') && (d.x1 - d.x0) * (d.y1 - d.y0) > .12);
  if (self.DBG) console.log('sky', sky, skyOk, face, g0);
  if (skyOk && !face && sky > (g0 > .2 ? .08 : .17)) for (let s = 0; s < n; s++) {
    if (seen[s] || !hot[s]) continue; const st = [s]; seen[s] = 1; let c = 0, ax = 0, ay = 0, x0 = W, x1 = 0, y0 = H, y1 = 0;
    while (st.length) { const i = st.pop(), x = i % W, y = (i / W) | 0; c++; ax += x; ay += y; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + a, Y = y + b; if (X < 0 || Y < 0 || X >= W || Y >= H) continue; const q = Y * W + X; if (!seen[q] && hot[q]) { seen[q] = 1; st.push(q); } } }
    const w = x1 - x0 + 1, h = y1 - y0 + 1; if (c / n > (g0 > .25 ? .1 : S0gold ? .05 : .025) || c / (w * h) < .45 || w / h > 3 || h / w > 3) continue;
    const cx = ax / c, cy = ay / c, R = Math.max(w, h) / 2; let r1 = 0, n1 = 0, r2 = 0, n2 = 0, warm = 0;
    for (let y = Math.max(0, cy - R * 5 | 0); y < Math.min(H, cy + R * 5 + 1); y++) for (let x = Math.max(0, cx - R * 5 | 0); x < Math.min(W, cx + R * 5 + 1); x++) { const d = Math.hypot(x - cx, y - cy) / R, i = y * W + x; if (d > 1.3 && d < 2.6) { r1 += L[i]; n1++; warm += gold[i]; } else if (d >= 3.2 && d < 5) { r2 += L[i]; n2++; } }
    if (!n1 || !n2) continue; r1 /= n1; r2 /= n2; const lim = Math.max(bot[Math.max(0, Math.round(cx - R * 1.6))] || 0, bot[Math.min(W - 1, Math.round(cx + R * 1.6))] || 0, bot[Math.min(W - 1, Math.round(cx))]), inSky = cy <= lim + R + 5; if (self.DBG) console.log('sun?', JSON.stringify({c: c / n, cx, cy, R, r1, r2, lim, sky, g0, wm: warm / n1})); if (!inSky || r1 - r2 < .035 || (r1 > .95 && r2 > .9)) continue;
    const wm = warm / n1; if (wm < .12 && (c / n > .006 || r1 - r2 < .1 || skyL / skyN > .72)) continue; const score = (r1 - r2) + wm * .5; if (!sun || score > sun.score) sun = {x: (cx + .5) / W, y: (cy + .5) / H, r: Math.max(R / W * 1.7, .022), score};
  }
  let g = 0; for (let i = 0; i < n; i++) g += gold[i] / n;
  return {W, H, L: integral(L, W, H), sal: integral(sal, W, H), pop: integral(pop, W, H), edge: integral(edge, W, H), gold: integral(gold, W, H), s: sal, sky, hz, sun, golden: g, mean: L.reduce((a, b) => a + b, 0) / n};
}

// ---------- which subjects deserve the photo, which are clutter
const mean = (S, key, d) => { const [v, c] = boxSum(S[key], S.W, S.H, d.x0, d.y0, d.x1, d.y1); return v / c; };
const area = d => (d.x1 - d.x0) * (d.y1 - d.y0);
const atEdge = d => (d.x0 < .008) + (d.x1 > .992) + (d.y0 < .008) + (d.y1 > .992);
function rate(dets, S) {
  for (const d of dets) {
    const a = area(d), e = d.kind === 'nature' || d.kind === 'place' ? .16 : .42, size = Math.min(1, Math.sqrt(a) / .16);
    d.pop = mean(S, 'pop', d); d.sal = mean(S, 'sal', d);
    d.hero = d.w * (.35 + .65 * Math.sqrt(d.conf)) * (.45 + .55 * size) * (.62 + .55 * d.pop + .35 * d.sal) * Math.max(.2, 1 - e * atEdge(d)) * (a > .75 ? .5 : 1);
  }
  for (const d of dets) if (d.kind === 'object' && dets.some(e => e.kind === 'life' && inside(d, [e.x0, e.y0, e.x1, e.y1]) > .6)) d.hero *= .4;
  // repeated things of the same kind matter less one by one (a row of parked cars is background)
  const cnt = {}; for (const d of dets) (cnt[d.label] = cnt[d.label] || []).push(d);
  for (const k in cnt) { const g = cnt[k].sort((a, b) => b.hero - a.hero); if (g.length > 2 && g[0].kind !== 'life' && g[0].kind !== 'nature') g.forEach((d, i) => { d.hero *= i ? .55 : .85; }); }
  return dets.sort((a, b) => b.hero - a.hero);
}
function groups(dets) { // neighbours of the same kind read as one subject: "palm trees", "people"
  const out = []; const used = new Set();
  dets.forEach((d, i) => {
    if (used.has(i) || d.kind === 'clutter') return; const g = [d]; used.add(i); let b = {...d};
    for (let grew = true; grew;) { grew = false; dets.forEach((e, j) => { if (used.has(j) || e.label !== d.label) return; const gx = Math.max(0, Math.max(b.x0, e.x0) - Math.min(b.x1, e.x1)), gy = Math.max(0, Math.max(b.y0, e.y0) - Math.min(b.y1, e.y1)); if (gx < .06 && gy < .06 && Math.max(b.x1, e.x1) - Math.min(b.x0, e.x0) < .6) { used.add(j); g.push(e); b.x0 = Math.min(b.x0, e.x0); b.y0 = Math.min(b.y0, e.y0); b.x1 = Math.max(b.x1, e.x1); b.y1 = Math.max(b.y1, e.y1); grew = true; } }); }
    if (g.length > 1) out.push({...b, n: g.length, name: d.plural, hero: Math.min(1.1, d.hero * (1 + .06 * g.length)), group: true, parts: g});
  });
  return out;
}

// ---------- framings
const PT = [[1 / 3, 1 / 3], [2 / 3, 1 / 3], [1 / 3, 2 / 3], [2 / 3, 2 / 3]], clamp = (v, a, b) => Math.min(b, Math.max(a, v)), bell = (d, s) => Math.exp(-(d * d) / (s * s));
const focus = d => d.kind === 'life' && !d.group ? {x: (d.x0 + d.x1) / 2, y: d.y0 + (d.y1 - d.y0) * ((d.y1 - d.y0) > (d.x1 - d.x0) * 1.2 ? .2 : .42)} : {x: (d.x0 + d.x1) / 2, y: (d.y0 + d.y1) / 2};
const inside = (d, r) => { const w = Math.min(d.x1, r[2]) - Math.max(d.x0, r[0]), h = Math.min(d.y1, r[3]) - Math.max(d.y0, r[1]); return w <= 0 || h <= 0 ? 0 : w * h / (area(d) + 1e-9); };
const SCALES = [.94, .86, .74, .64, .55, .47, .4, .34, .28, .24];
function candidates(heroes, S, minS) {
  const out = [], push = (h, s, tx, ty, f) => { if (s < minS) return; const x = clamp(f.x - tx * s, 0, 1 - s), y = clamp(f.y - ty * s, 0, 1 - s); out.push({r: [x, y, x + s, y + s], s, h}); };
  for (const h of heroes) {
    const f = focus(h), hw = h.x1 - h.x0, hh = h.y1 - h.y0;
    for (const s of SCALES) {
      const fit = Math.max(hw, hh) / s; if (fit > (h.kind === 'nature' || h.kind === 'place' ? 1.7 : 1.02) || fit < .16) continue;
      for (const [tx, ty] of PT) push(h, s, tx, ty, f);
      for (const [tx, ty] of [[.5, .5], [.5, .42], [.5, .6], [1 / 3, .5], [2 / 3, .5], [.5, 1 / 3], [.5, 2 / 3]]) push(h, s, tx, ty, f);
      if (S.sun) for (const tx of [1 / 3, 2 / 3, .5]) for (const ty of [2 / 3, .8, 1 / 3]) push(h, s, tx, ty, S.sun);
      if (S.hz) for (const tx of [1 / 3, 2 / 3, .5]) for (const ty of [2 / 3, .82, 1 / 3]) push(h, s, tx, ty, {x: f.x, y: S.hz});
    }
  }
  return out;
}
function judge(c, dets, S) {
  const [x0, y0, x1, y1] = c.r, s = c.s, h = c.h, w = {}, f = focus(h), fx = (f.x - x0) / s, fy = (f.y - y0) / s, keep = inside(h, c.r), big = h.kind === 'nature' || h.kind === 'place';
  const cx = Math.max(h.x0, x0), cy = Math.max(h.y0, y0), fw = (Math.min(h.x1, x1) - cx) / s, fh = (Math.min(h.y1, y1) - cy) / s, fa = Math.max(0, fw * fh);
  w.hero = 2.3 * h.hero * Math.min(1, keep / (big ? .55 : .97)) * (keep < (big ? .4 : .93) ? .35 : 1);
  const dT = Math.min(...PT.map(p => Math.hypot(fx - p[0], fy - p[1]))), dV = Math.min(Math.abs(fx - 1 / 3), Math.abs(fx - 2 / 3)), dC = Math.hypot(fx - .5, (fy - .5) * .8);
  w.place = 1.25 * Math.max(bell(dT, .16), .82 * bell(dV, .1), (fa > .3 ? .95 : .7) * bell(dC, .14));
  const ideal = h.kind === 'life' ? .2 : h.kind === 'vehicle' ? .26 : h.kind === 'object' ? .3 : big ? .34 : .2; w.size = 1.35 * bell(Math.log(Math.max(fa, .002) / ideal), 1.15);
  w.horizon = 0; if (S.hz && S.hz > y0 && S.hz < y1) { const q = (S.hz - y0) / s; w.horizon = .8 * Math.max(bell(q - 1 / 3, .07), bell(q - 2 / 3, .09), bell(q - .83, .08)) - .45 * bell(q - .5, .06); c.hq = q; }
  w.light = 0; if (S.sun) { const ux = (S.sun.x - x0) / s, uy = (S.sun.y - y0) / s; const dr = S.sun.r / 1.7, mg = Math.min(.2, dr / s) + .02, mv = Math.min(.16, dr * S.W / S.H / s) + .02; if (ux > mg && ux < 1 - mg && uy > mv && uy < 1 - mv) { const v = Math.max(bell(Math.abs(ux - .5) - 1 / 6, .07), .55 * bell(ux - .5, .06)); w.light = .75 + .75 * v; c.sq = [ux, uy]; } else if (ux > -mg && ux < 1 + mg && uy > -mv && uy < 1 + mv) w.light = -3.5; }
  w.light += .8 * Math.min(1, mean(S, 'gold', {x0, y0, x1, y1}) * 1.6);
  let cl = 0; for (const d of dets) { // things sliced by the edge, or junk inside the frame
    if (d === h || (h.parts && h.parts.includes(d)) || (d.label === h.label && big)) continue; const k = inside(d, c.r); if (k < .04) continue; const a = Math.min(1, area(d) * k / (s * s)), soft = d.kind === 'nature' || (d.kind === 'place' && d.w < .9) ? .25 : 1;
    if (k < .9) cl += Math.sqrt(a) * soft * (d.kind === 'life' ? 1.6 : 1) * d.conf ** .5; else if (d.kind === 'clutter') cl += Math.sqrt(a) * .9; else if (d.w < h.w) cl += Math.sqrt(a) * .12;
  }
  w.clutter = -1.7 * Math.min(1.2, cl);
  const b = .055 * s, E = ['edge'].map(k => [[x0, y0, x1, y0 + b], [x0, y1 - b, x1, y1], [x0, y0, x0 + b, y1], [x1 - b, y0, x1, y1]].reduce((t, q) => t + mean(S, k, {x0: q[0], y0: q[1], x1: q[2], y1: q[3]}), 0) / 4)[0]; w.border = -1.1 * Math.min(1, E * 2.2);
  const dark = mean(S, 'L', {x0, y0, x1, y1}); w.dark = dark < .13 ? -(.13 - dark) * 7 : 0;
  if (h.kind === 'life' || h.kind === 'vehicle') { const room = fy > .5 && fh > .6 ? -.2 : 0; w.room = room - (cy - y0 < .03 * s && !big ? .35 : 0); }
  w.zoom = -(s > .9 ? .75 : s > .8 ? .5 : s > .7 ? .2 : 0) - (s < .3 ? .4 : s < .36 ? .15 : 0);
  c.w = w; c.j = Object.values(w).reduce((a, b) => a + b, 0); return c;
}
const ov = (a, b) => iou({x0: a[0], y0: a[1], x1: a[2], y1: a[3]}, {x0: b[0], y0: b[1], x1: b[2], y1: b[3]});

// ---------- learned taste: the aesthetic network + the ranker trained on real photographs
const [nc, nx] = mk(NR, NR), TH = PT;
function geo(S, dets, r) { // must match the features the ranker was trained on
  const W = S.W, H = S.H, I = S.sal, q = W + 1, rs = (a, b, c, d) => I[d * q + c] - I[b * q + c] - I[d * q + a] + I[b * q + a];
  const a0 = Math.floor(r[0] * W), b0 = Math.floor(r[1] * H), a1 = Math.min(W, Math.max(a0 + 2, Math.ceil(r[2] * W))), b1 = Math.min(H, Math.max(b0 + 2, Math.ceil(r[3] * H))), w = a1 - a0, h = b1 - b0, tot = rs(0, 0, W, H) + 1e-6, m = rs(a0, b0, a1, b1) + 1e-6; let mx = 0, my = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = S.s[(b0 + y) * W + a0 + x]; mx += (x + .5) * v; my += (y + .5) * v; } mx = mx / m / w; my = my / m / h;
  const g = []; let gs = 0; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { const ya = b0 + (i * h / 4 | 0), yb = b0 + ((i + 1) * h / 4 | 0), xa = a0 + (j * w / 4 | 0), xb = a0 + ((j + 1) * w / 4 | 0), v = yb > ya && xb > xa ? rs(xa, ya, xb, yb) / ((yb - ya) * (xb - xa)) : 0; g.push(v); gs += v; }
  const bw = Math.max(1, w / 12 | 0), bh = Math.max(1, h / 12 | 0), bs = rs(a0, b0, a1, b0 + bh) + rs(a0, b1 - bh, a1, b1) + rs(a0, b0, a0 + bw, b1) + rs(a1 - bw, b0, a1, b1), hf = a0 + (w / 2 | 0); let cut = 0, inN = 0, sj = null, sb = 0; const rw = r[2] - r[0], rh = r[3] - r[1];
  for (const d of dets) { const f = inside(d, r), a = area(d) / (rw * rh); if (f > 0 && f < .85) cut += d.conf * Math.min(a, 1) * (1 - f); if (f >= .85) { inN++; const v = d.conf * Math.min(a, .35); if (v > sb) { sb = v; sj = d; } } }
  let e = [0, 0, 0, 0, 0]; if (sj) { const x = ((sj.x0 + sj.x1) / 2 - r[0]) / rw, y = ((sj.y0 + sj.y1) / 2 - r[1]) / rh; e = [1, Math.min(...TH.map(t => Math.hypot(x - t[0], y - t[1]))), Math.hypot(x - .5, y - .5), area(sj) / (rw * rh), (sj.y0 - r[1]) / rh]; }
  return [m / tot, Math.min(...TH.map(t => Math.hypot(mx - t[0], my - t[1]))), Math.hypot(mx - .5, my - .5), bs / (2 * bh * w + 2 * bw * h) / (m / (w * h) + 1e-6), Math.abs(rs(a0, b0, hf, b1) - rs(hf, b0, a1, b1)) / m, cut, Math.min(inN, 4) / 4, ...e, ...g.map(v => v / (gs + 1e-6))];
}
async function taste(im, rects, S, dets) {
  const A = NR * NR, res = [];
  for (let k = 0; k < rects.length; k += 4) {
    const R4 = rects.slice(k, k + 4), n = R4.length, x = new Float32Array(4 * 3 * A);
    R4.forEach((r, b) => { nx.drawImage(im, r[0] * im.width, r[1] * im.height, (r[2] - r[0]) * im.width, (r[3] - r[1]) * im.height, 0, 0, NR, NR); const p = nx.getImageData(0, 0, NR, NR).data, o = b * 3 * A; for (let i = 0, j = 0; i < A; i++, j += 4) { x[o + i] = p[j] / 127.5 - 1; x[o + A + i] = p[j + 1] / 127.5 - 1; x[o + 2 * A + i] = p[j + 2] / 127.5 - 1; } });
    const o = await nima.run({x: new ort.Tensor('float32', x, [4, 3, NR, NR])}), F = o.feat.data, G = o.grid.data, Q = o.score.data;
    for (let b = 0; b < n; b++) {
      const v = []; for (let c = 0; c < 64; c++) { let s = 0; const cp = RK.pf_comp[c]; for (let i = 0; i < 1024; i++) s += (F[b * 1024 + i] - RK.pf_mean[i]) * cp[i]; v.push(s); }
      for (let z = 0; z < 9; z++) for (let c = 0; c < 24; c++) { let s = 0; const cp = RK.pg_comp[c]; for (let i = 0; i < 1024; i++) s += (G[b * 9216 + i * 9 + z] - RK.pg_mean[i]) * cp[i]; v.push(s); }
      let nm = 0; for (let q = 0; q < 10; q++) nm += Q[b * 10 + q] * (q + 1); v.push(nm - 5, ...geo(S, dets, R4[b])); let s = 0; for (let i = 0; i < v.length; i++) s += (v[i] - RK.mu[i]) / RK.sd[i] * RK.w[i]; res.push({rank: s, nima: nm});
    }
  }
  return res;
}
const zs = a => { const m = a.reduce((x, y) => x + y, 0) / a.length, s = Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length) + 1e-6; return a.map(v => clamp((v - m) / s, -2.2, 2.2)); };

// ---------- words
function describe(c, dets, S, heroes) {
  const h = c.h, near = h.kind === 'detail' && dets.filter(d => d.kind !== 'clutter' && d.conf > .3 && inside(d, c.r) > .45 && area(d) / (c.s * c.s) > .08).sort((a, b) => b.hero - a.hero)[0], one = h.group ? h.name : near ? near.label : h.kind === 'detail' ? 'subject' : h.label, gold = S.golden > .06 || (S.sun && S.golden > .025), why = [], tips = [];
  const inF = heroes.filter(o => o !== h && !(h.parts && h.parts.includes(o)) && o.kind !== 'clutter' && o.kind !== 'detail' && o.kind !== 'light' && (o.group ? o.name : o.label) !== one && o.label !== h.label && o.conf > .32 && inside(o, c.r) > .8 && area(o) / (c.s * c.s) > .02).slice(0, 1);
  let label = h.kind === 'light' ? (gold ? 'golden light' : 'bright sky') : h.kind === 'detail' ? (S.hz && c.hq ? 'open horizon' : 'this view') : one; if (c.sq && h.kind !== 'light') label += gold ? ' at golden hour' : ' in the light'; else if (inF.length) label += ' and ' + (inF[0].group ? inF[0].name : inF[0].label);
  if (near && !c.sq) label = near.label;
  const f = focus(h), fx = (f.x - c.r[0]) / c.s, fy = (f.y - c.r[1]) / c.s;
  if (c.sq) why.push({k: 'sun', x: c.sq[0], y: c.sq[1], text: Math.abs(Math.abs(c.sq[0] - .5) - 1 / 6) < .07 ? 'sun on the third' : 'sun in frame'});
  if (h.kind !== 'light') why.push({k: 'hero', x: clamp(fx, .06, .94), y: clamp(fy, .06, .94), text: Math.min(...PT.map(p => Math.hypot(fx - p[0], fy - p[1]))) < .13 ? one + ' where lines cross' : Math.min(Math.abs(fx - 1 / 3), Math.abs(fx - 2 / 3)) < .07 ? one + ' on the third' : Math.abs(fx - .5) < .09 ? one + ' centered' : one + ' given room'});
  if (c.hq) why.push({k: 'horizon', y: c.hq, text: c.hq > .6 ? 'horizon kept low' : c.hq < .42 ? 'horizon kept high' : 'level horizon'});
  if (c.sq && c.sq[1] > .5) tips.push('Let the sky take up most of it.'); else if (S.sun && !c.sq && h.kind !== 'light') tips.push("Let the sun light the scene from outside the frame.");
  if (c.s < .42) tips.push(`Isolate the ${one}, go tighter.`); else if (h.kind === 'life') tips.push('Leave space where they’re looking.'); else if (c.hq > .6) tips.push('Keep the horizon low and level.'); else tips.push(`Give the ${one === 'light' ? 'scene' : one} some room.`);
  if (S.mean < .22 && !gold) tips.unshift('Low light, hold steady.');
  return {label, why, tip: tips[0]};
}

async function scan(im, opt) {
  const t0 = performance.now(), dets0 = await detect(im), t1 = performance.now(), S = analyse(im, dets0), dets = rate(dets0, S);
  const singles = dets.filter(d => d.kind !== 'clutter' && d.hero > .12).slice(0, 7), heroes = [...singles, ...groups(dets).slice(0, 3)];
  if (S.sun) heroes.push({x0: S.sun.x - S.sun.r, y0: S.sun.y - S.sun.r, x1: S.sun.x + S.sun.r, y1: S.sun.y + S.sun.r, label: 'light', kind: 'light', w: .85, hero: .55 + Math.min(.3, S.golden * 1.5), conf: 1});
  const bestH = heroes.reduce((m, h) => Math.max(m, h.hero), 0), large = dets.some(d => d.kind === 'life' && area(d) > .12);
  if (!large && (bestH < .34 || !heroes.length)) { // nothing nameable: use the strongest patches of the attention map
    const pk = []; for (let gy = 0; gy < 7; gy++) for (let gx = 0; gx < 5; gx++) { const b = {x0: gx * .16 + .02, y0: gy * .12 + .02, x1: gx * .16 + .34, y1: gy * .12 + .26}; pk.push({...b, v: mean(S, 'sal', b) + .4 * mean(S, 'pop', b) + .3 * mean(S, 'edge', b)}); }
    pk.sort((a, b) => b.v - a.v); const top = pk[0].v + 1e-6; const pick = []; for (const p of pk) if (pick.length < 3 && !pick.some(q => iou(p, q) > .1) && !dets.some(d => d.kind === 'life' && inside(d, [p.x0, p.y0, p.x1, p.y1]) > .3)) pick.push(p);
    for (const p of pick) heroes.push({...p, label: 'detail', kind: 'detail', w: .4, hero: .32 * p.v / top, conf: 1, sal: p.v});
  }
  const all = candidates(heroes, S, opt.minS || .24).map(c => judge(c, dets, S)).sort((a, b) => b.j - a.j), short = []; const perH = new Map();
  for (const c of all) { if (short.length >= (opt.n || 16)) break; if ((perH.get(c.h) || 0) >= 6 || short.some(q => ov(q.r, c.r) > .8)) continue; perH.set(c.h, (perH.get(c.h) || 0) + 1); short.push(c); }
  const t2 = performance.now(), tv = await taste(im, short.map(c => c.r), S, dets), za = zs(tv.map(t => t.rank)), zb = zs(tv.map(t => t.nima));
  short.forEach((c, i) => { c.nima = tv[i].nima; c.total = c.j + .16 * za[i] + .34 * zb[i]; }); short.sort((a, b) => b.total - a.total);
  if (!short.length) { const h = heroes[0] || dets.filter(d => d.kind !== 'clutter')[0] || {x0: .2, y0: .2, x1: .8, y1: .8, label: 'scene', kind: 'detail', hero: .1, conf: 1, w: .3}, q = [.02, .02, .98, .98]; short.push({r: q, s: .96, h, total: 0, nima: 0, w: {}, near: true}); }
  const picks = []; for (const c of short) if (picks.length < 3 && !picks.some(q => ov(q.r, c.r) > .5)) picks.push(c);
  const box = d => ({x0: d.x0, y0: d.y0, x1: d.x1, y1: d.y1, label: d.label, kind: d.kind, conf: d.conf});
  const shots = picks.map(c => ({r: c.r, score: c.total, nima: c.nima, w: c.w, hero: box(c.h), ...describe(c, dets, S, heroes), ...(c.near ? {tip: 'Fills the frame. Step back a little for breathing room.'} : {})})), b = picks[0];
  const seen = dets.filter(d => area(d) > .002).slice(0, 7).map(box); if (S.sun) seen.push({x0: S.sun.x - S.sun.r, y0: S.sun.y - S.sun.r, x1: S.sun.x + S.sun.r, y1: S.sun.y + S.sun.r, label: 'sun', kind: 'light', conf: 1});
  const out = b ? dets.filter(d => d !== b.h && !(b.h.parts || []).includes(d) && inside(d, b.r) < .5 && ((x, y) => x < b.r[0] || x > b.r[2] || y < b.r[1] || y > b.r[3])((d.x0 + d.x1) / 2, (d.y0 + d.y1) / 2) && area(d) > .004 && d.label !== b.h.label).sort((p, q) => area(q) - area(p)).slice(0, 4).map(d => ({...box(d), why: atEdge(d) ? d.label + ' cut by the edge' : d.label})) : [];
  return {shots, seen, out, hz: S.hz, sun: S.sun && {x: S.sun.x, y: S.sun.y, r: S.sun.r}, golden: S.golden, mean: S.mean, ms: {det: t1 - t0, search: t2 - t1, taste: performance.now() - t2, n: all.length}};
}

let queue = Promise.resolve();
onmessage = e => {
  const m = e.data;
  queue = queue.then(async () => {
    try {
      if (m.t === 'load') await load();
      else if (m.t === 'scan') { const r = await scan(m.im, m.opt || {}); m.im.close && m.im.close(); postMessage({t: 'res', id: m.id, r}); }
      else if (m.t === 'detect') { const r = await detect(m.im, m.conf); m.im.close && m.im.close(); postMessage({t: 'res', id: m.id, r}); }
      else if (m.t === 'taste') { const S = analyse(m.im), d = await detect(m.im); postMessage({t: 'res', id: m.id, r: await taste(m.im, m.rects, S, d)}); }
    } catch (err) { postMessage({t: m.t === 'load' ? 'fail' : 'res', id: m.id, err: String(err && err.message || err)}); }
  });
};
