/* Thirds engine: detection, tracking, saliency, composition search, color grade.
   Mirrors the Python research code (geo.py, grade2.py, train2.py). */
(function (G) {
'use strict';
const CLS = 'person,bicycle,car,motorcycle,airplane,bus,train,truck,boat,traffic light,fire hydrant,stop sign,parking meter,bench,bird,cat,dog,horse,sheep,cow,elephant,bear,zebra,giraffe,backpack,umbrella,handbag,tie,suitcase,frisbee,skis,snowboard,sports ball,kite,baseball bat,baseball glove,skateboard,surfboard,tennis racket,bottle,wine glass,cup,fork,knife,spoon,bowl,banana,apple,sandwich,orange,broccoli,carrot,hot dog,pizza,donut,cake,chair,couch,potted plant,bed,dining table,toilet,tv,laptop,mouse,remote,keyboard,cell phone,microwave,oven,toaster,sink,refrigerator,book,clock,vase,scissors,teddy bear,hair drier,toothbrush'.split(',');
const YS = 320, NR = 224;
const E = {CLS, ep: '?', ready: false};

// ---------------- model loading
async function fetchBuf(url, onp) {
  const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status);
  const total = +r.headers.get('content-length') || 0, rd = r.body.getReader(), parts = []; let got = 0;
  for (;;) { const {done, value} = await rd.read(); if (done) break; parts.push(value); got += value.length; onp && onp(got, total); }
  const out = new Uint8Array(got); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}
async function timeRun(sess, feeds, n) {
  await sess.run(feeds); const t = performance.now();
  for (let i = 0; i < n; i++) await sess.run(feeds);
  return (performance.now() - t) / n;
}
E.load = async function (base, onstatus) {
  ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
  let got = [0, 0], tot = [13e6, 13e6];
  const prog = () => onstatus && onstatus(`Downloading models… ${Math.round((got[0] + got[1]) / 1e6)} / ${Math.round((tot[0] + tot[1]) / 1e6)} MB`);
  const [yb, nb, rk] = await Promise.all([
    fetchBuf(base + 'yolo.onnx', (g, t) => { got[0] = g; if (t) tot[0] = t; prog(); }),
    fetchBuf(base + 'nima.onnx', (g, t) => { got[1] = g; if (t) tot[1] = t; prog(); }),
    fetch(base + 'ranker.json').then(r => r.json())]);
  E.rk = rk;
  onstatus && onstatus('Warming up…');
  const yin = {images: new ort.Tensor('float32', new Float32Array(3 * YS * YS), [1, 3, YS, YS])};
  const nin = {x: new ort.Tensor('float32', new Float32Array(6 * 3 * NR * NR), [6, 3, NR, NR])};
  let best = null;
  const eps = navigator.gpu ? ['webgpu', 'wasm'] : ['wasm'];
  for (const ep of eps) {
    try {
      const y = await ort.InferenceSession.create(yb, {executionProviders: [ep], graphOptimizationLevel: 'all'});
      const n = await ort.InferenceSession.create(nb, {executionProviders: [ep], graphOptimizationLevel: 'all'});
      const ty = await timeRun(y, yin, 3), tn = await timeRun(n, nin, 2);
      const cost = ty * 3 + tn; // detection runs ~3x as often as scoring
      if (!best || cost < best.cost) { if (best) { best.y.release && best.y.release(); best.n.release && best.n.release(); } best = {ep, y, n, cost, ty, tn}; }
      else { y.release && y.release(); n.release && n.release(); }
    } catch (e) { console.warn('EP failed', ep, e); }
  }
  if (!best) throw new Error('No ML backend available');
  E.yolo = best.y; E.nima = best.n; E.ep = best.ep; E.tYolo = best.ty; E.tNima = best.tn; E.ready = true;
  return E;
};

// ---------------- detection (YOLOv8n @320)
const ycv = document.createElement('canvas'); ycv.width = ycv.height = YS;
const yctx = ycv.getContext('2d', {willReadFrequently: true});
const yin = new Float32Array(3 * YS * YS);
// src: drawable; sx,sy,sw,sh: region of it that is the "frame". returns dets in frame-normalized coords
E.detect = async function (src, sx, sy, sw, sh, conf = 0.3) {
  const k = YS / Math.max(sw, sh), dw = Math.round(sw * k), dh = Math.round(sh * k);
  yctx.fillStyle = '#727272'; yctx.fillRect(0, 0, YS, YS);
  yctx.drawImage(src, sx, sy, sw, sh, 0, 0, dw, dh);
  const px = yctx.getImageData(0, 0, YS, YS).data, A = YS * YS;
  for (let i = 0, j = 0; i < A; i++, j += 4) { yin[i] = px[j] / 255; yin[i + A] = px[j + 1] / 255; yin[i + 2 * A] = px[j + 2] / 255; }
  const out = await E.yolo.run({images: new ort.Tensor('float32', yin, [1, 3, YS, YS])});
  const o = out.output0.data, N = o.length / 84, c = [];
  for (let a = 0; a < N; a++) {
    let bc = 0, bs = 0;
    for (let q = 0; q < 80; q++) { const s = o[(4 + q) * N + a]; if (s > bs) { bs = s; bc = q; } }
    if (bs < conf) continue;
    const cx = o[a] / k, cy = o[N + a] / k, w = o[2 * N + a] / k, h = o[3 * N + a] / k;
    c.push({x0: Math.max(0, (cx - w / 2) / sw), y0: Math.max(0, (cy - h / 2) / sh), x1: Math.min(1, (cx + w / 2) / sw), y1: Math.min(1, (cy + h / 2) / sh), conf: bs, cls: bc});
  }
  c.sort((p, q) => q.conf - p.conf);
  const keep = [];
  for (const d of c) if (!keep.some(e => e.cls === d.cls && iou(e, d) > 0.45)) keep.push(d);
  return keep.slice(0, 20);
};
function iou(a, b) {
  const x0 = Math.max(a.x0, b.x0), y0 = Math.max(a.y0, b.y0), x1 = Math.min(a.x1, b.x1), y1 = Math.min(a.y1, b.y1);
  const i = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  return i / ((a.x1 - a.x0) * (a.y1 - a.y0) + (b.x1 - b.x0) * (b.y1 - b.y0) - i + 1e-9);
}
E.iou = iou;

// ---------------- tracker: keeps boxes steady and IDs stable across frames
E.Tracker = class {
  constructor() { this.t = []; this.id = 1; }
  update(dets) {
    const T = this.t, used = new Set(), pairs = [];
    T.forEach((t, i) => dets.forEach((d, j) => { if (t.cls === d.cls) { const v = iou(t, d); if (v > 0.2) pairs.push([v, i, j]); } }));
    pairs.sort((a, b) => b[0] - a[0]);
    const mt = new Set();
    for (const [, i, j] of pairs) {
      if (mt.has(i) || used.has(j)) continue; mt.add(i); used.add(j);
      const t = T[i], d = dets[j], k = 0.65;
      for (const p of ['x0', 'y0', 'x1', 'y1']) t[p] += (d[p] - t[p]) * k;
      t.conf = t.conf * 0.4 + d.conf * 0.6; t.hits++; t.miss = 0;
    }
    T.forEach((t, i) => { if (!mt.has(i)) t.miss++; });
    dets.forEach((d, j) => { if (!used.has(j)) T.push({...d, id: this.id++, hits: 1, miss: 0}); });
    this.t = T.filter(t => t.miss <= 4);
    return this.live();
  }
  live() { return this.t.filter(t => (t.hits >= 2 || t.conf > 0.6) && t.miss <= 2); }
};

// ---------------- saliency (frequency-tuned, Lab, 64px wide) — same math as geo.py
const scv = document.createElement('canvas'); const sctx = scv.getContext('2d', {willReadFrequently: true});
const lin = new Float32Array(256); for (let i = 0; i < 256; i++) { const c = i / 255; lin[i] = c > 0.04045 ? Math.pow((c + 0.055) / 1.055, 2.4) : c / 12.92; }
const fl = t => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
function blur3(a, w, h, ch) {
  const t = new Float32Array(a.length);
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const ym = Math.max(0, y - 1), yp = Math.min(h - 1, y + 1);
      for (let c = 0; c < ch; c++) t[(y * w + x) * ch + c] = (a[(ym * w + x) * ch + c] + 2 * a[(y * w + x) * ch + c] + a[(yp * w + x) * ch + c]) / 4;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const xm = Math.max(0, x - 1), xp = Math.min(w - 1, x + 1);
      for (let c = 0; c < ch; c++) a[(y * w + x) * ch + c] = (t[(y * w + xm) * ch + c] + 2 * t[(y * w + x) * ch + c] + t[(y * w + xp) * ch + c]) / 4;
    }
  }
  return a;
}
E.saliency = function (src, sx, sy, sw, sh) {
  const W = 64, H = Math.max(8, Math.round(W * sh / sw));
  scv.width = W; scv.height = H; sctx.imageSmoothingQuality = 'high';
  sctx.drawImage(src, sx, sy, sw, sh, 0, 0, W, H);
  const p = sctx.getImageData(0, 0, W, H).data, lab = new Float32Array(W * H * 3); let m0 = 0, m1 = 0, m2 = 0;
  for (let i = 0, j = 0; i < W * H; i++, j += 4) {
    const r = lin[p[j]], g = lin[p[j + 1]], b = lin[p[j + 2]];
    const X = (r * .4124 + g * .3576 + b * .1805) / .95047, Y = r * .2126 + g * .7152 + b * .0722, Z = (r * .0193 + g * .1192 + b * .9505) / 1.08883;
    const fx = fl(X), fy = fl(Y), fz = fl(Z);
    lab[i * 3] = 116 * fy - 16; lab[i * 3 + 1] = 500 * (fx - fy); lab[i * 3 + 2] = 200 * (fy - fz);
    m0 += lab[i * 3]; m1 += lab[i * 3 + 1]; m2 += lab[i * 3 + 2];
  }
  m0 /= W * H; m1 /= W * H; m2 /= W * H;
  blur3(lab, W, H, 3);
  const s = new Float32Array(W * H); let mx = 0;
  for (let i = 0; i < W * H; i++) { const a = lab[i * 3] - m0, b = lab[i * 3 + 1] - m1, c = lab[i * 3 + 2] - m2; s[i] = a * a + b * b + c * c; if (s[i] > mx) mx = s[i]; }
  for (let i = 0; i < W * H; i++) s[i] /= mx + 1e-6;
  // integral image for fast region sums
  const I = new Float64Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) { let row = 0; for (let x = 0; x < W; x++) { row += s[y * W + x]; I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + row; } }
  return {s, W, H, I};
};
function rs(S, x0, y0, x1, y1) { const W1 = S.W + 1, I = S.I; return I[y1 * W1 + x1] - I[y0 * W1 + x1] - I[y1 * W1 + x0] + I[y0 * W1 + x0]; }

// ---------------- composition features (geo.py, crop-area feature removed)
const TH = [[1 / 3, 1 / 3], [2 / 3, 1 / 3], [1 / 3, 2 / 3], [2 / 3, 2 / 3]];
function boxInside(b, r) {
  const x0 = Math.max(b.x0, r[0]), y0 = Math.max(b.y0, r[1]), x1 = Math.min(b.x1, r[2]), y1 = Math.min(b.y1, r[3]);
  if (x1 <= x0 || y1 <= y0) return 0; return (x1 - x0) * (y1 - y0) / ((b.x1 - b.x0) * (b.y1 - b.y0) + 1e-9);
}
E.geo = function (S, dets, r) {
  const {W, H} = S;
  const cx0 = Math.floor(r[0] * W), cy0 = Math.floor(r[1] * H);
  const cx1 = Math.min(W, Math.max(cx0 + 2, Math.ceil(r[2] * W))), cy1 = Math.min(H, Math.max(cy0 + 2, Math.ceil(r[3] * H)));
  const w = cx1 - cx0, h = cy1 - cy0, tot = rs(S, 0, 0, W, H) + 1e-6, m = rs(S, cx0, cy0, cx1, cy1) + 1e-6;
  const kept = (m - 1e-6) / tot;
  let mx = 0, my = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = S.s[(cy0 + y) * W + cx0 + x]; mx += (x + .5) * v; my += (y + .5) * v; }
  mx = mx / m / w; my = my / m / h;
  const dTh = Math.min(...TH.map(([a, b]) => Math.hypot(mx - a, my - b))), dC = Math.hypot(mx - .5, my - .5);
  const g = []; let gs = 0;
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
    const ya = cy0 + Math.floor(i * h / 4), yb = cy0 + Math.floor((i + 1) * h / 4), xa = cx0 + Math.floor(j * w / 4), xb = cx0 + Math.floor((j + 1) * w / 4);
    const n = Math.max(1, (yb - ya) * (xb - xa)), v = (yb > ya && xb > xa) ? rs(S, xa, ya, xb, yb) / n : 0; g.push(v); gs += v;
  }
  for (let i = 0; i < 16; i++) g[i] /= gs + 1e-6;
  const bw = Math.max(1, Math.floor(w / 12)), bh = Math.max(1, Math.floor(h / 12));
  const bsum = rs(S, cx0, cy0, cx1, cy0 + bh) + rs(S, cx0, cy1 - bh, cx1, cy1) + rs(S, cx0, cy0, cx0 + bw, cy1) + rs(S, cx1 - bw, cy0, cx1, cy1);
  const bn = 2 * bh * w + 2 * bw * h, border = (bsum / bn) / ((m - 1e-6) / (w * h) + 1e-6);
  const half = cx0 + Math.floor(w / 2), lr = Math.abs(rs(S, cx0, cy0, half, cy1) - rs(S, half, cy0, cx1, cy1)) / m;
  let cut = 0, inN = 0, subj = null, sb = 0; const rw = r[2] - r[0], rh = r[3] - r[1];
  for (const d of dets) {
    const f = boxInside(d, r), area = (d.x1 - d.x0) * (d.y1 - d.y0) / (rw * rh);
    if (f > 0 && f < .85) cut += d.conf * Math.min(area, 1) * (1 - f);
    if (f >= .85) { inN++; const sc = d.conf * Math.min(area, .35); if (sc > sb) { sb = sc; subj = d; } }
  }
  let sTh = 0, sC = 0, sSz = 0, head = 0, has = 0;
  if (subj) {
    const sx = ((subj.x0 + subj.x1) / 2 - r[0]) / rw, sy = ((subj.y0 + subj.y1) / 2 - r[1]) / rh;
    sTh = Math.min(...TH.map(([a, b]) => Math.hypot(sx - a, sy - b))); sC = Math.hypot(sx - .5, sy - .5);
    sSz = (subj.x1 - subj.x0) * (subj.y1 - subj.y0) / (rw * rh); head = (subj.y0 - r[1]) / rh; has = 1;
  }
  return [kept, dTh, dC, border, lr, cut, Math.min(inN, 4) / 4, has, sTh, sC, sSz, head, ...g];
};
function lin1(f, M) { let s = 0; for (let i = 0; i < f.length; i++) s += (f[i] - M.mu[i]) / M.sd[i] * M.w[i]; return s; }

// ---------------- candidate framings (all keep the frame's aspect ratio)
E.candidates = function (dets, fine) {
  const out = [[0, 0, 1, 1]];
  const scales = fine ? [.95, .9, .85, .8, .75, .7, .65, .6, .55, .5] : [.9, .8, .7, .6, .5];
  const n = fine ? 7 : 5;
  for (const s of scales) {
    const sl = 1 - s;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const x = sl * j / (n - 1), y = sl * i / (n - 1); out.push([x, y, x + s, y + s]); }
    for (const d of dets.slice(0, 3)) {
      const cx = (d.x0 + d.x1) / 2, cy = (d.y0 + d.y1) / 2;
      for (const [tx, ty] of [...TH, [.5, .5]]) {
        const x = Math.min(sl, Math.max(0, cx - tx * s)), y = Math.min(sl, Math.max(0, cy - ty * s)); out.push([x, y, x + s, y + s]);
      }
    }
  }
  return out;
};
// zoom prior: a crop has to clearly beat the full frame to be suggested
E.prior = s => -E.zoomCost * Math.pow(1 - s, 1.5);
E.zoomCost = 8;

// ---------------- deep composition score (NIMA backbone + trained ranker)
const ncv = document.createElement('canvas'); ncv.width = ncv.height = NR;
const nctx = ncv.getContext('2d', {willReadFrequently: true});
E.deepScore = async function (src, sx, sy, sw, sh, rects, geos) {
  const B = rects.length, A = NR * NR, x = new Float32Array(B * 3 * A);
  nctx.imageSmoothingEnabled = true; nctx.imageSmoothingQuality = 'low';
  rects.forEach((r, b) => {
    nctx.drawImage(src, sx + r[0] * sw, sy + r[1] * sh, (r[2] - r[0]) * sw, (r[3] - r[1]) * sh, 0, 0, NR, NR);
    const p = nctx.getImageData(0, 0, NR, NR).data, o = b * 3 * A;
    for (let i = 0, j = 0; i < A; i++, j += 4) { x[o + i] = p[j] / 127.5 - 1; x[o + A + i] = p[j + 1] / 127.5 - 1; x[o + 2 * A + i] = p[j + 2] / 127.5 - 1; }
  });
  const out = await E.nima.run({x: new ort.Tensor('float32', x, [B, 3, NR, NR])});
  const F = out.feat.data, Gd = out.grid.data, Sc = out.score.data, R = E.rk.both, res = [];
  for (let b = 0; b < B; b++) {
    const v = [];
    for (let c = 0; c < 64; c++) { let s = 0; const comp = R.pf_comp[c]; for (let i = 0; i < 1024; i++) s += (F[b * 1024 + i] - R.pf_mean[i]) * comp[i]; v.push(s); }
    for (let cell = 0; cell < 9; cell++) for (let c = 0; c < 24; c++) {
      let s = 0; const comp = R.pg_comp[c]; for (let i = 0; i < 1024; i++) s += (Gd[b * 9216 + i * 9 + cell] - R.pg_mean[i]) * comp[i]; v.push(s);
    }
    let nm = 0; for (let q = 0; q < 10; q++) nm += Sc[b * 10 + q] * (q + 1);
    v.push(nm - 5); v.push(...geos[b]);
    res.push({score: lin1(v, R), nima: nm});
  }
  return res;
};

// full search: geo-rank everything, deep-rank the top few
E.search = async function (src, sx, sy, sw, sh, dets, S, opts = {}) {
  const C = E.candidates(dets, opts.fine);
  const scored = C.map(r => { const g = E.geo(S, dets, r); return {r, g, s1: lin1(g, E.rk.geo)}; });
  // stage 1: best few per zoom level (cheap geometry model) so every zoom gets a fair shot
  const by = {};
  for (const c of scored) { const k = (c.r[2] - c.r[0]).toFixed(2); (by[k] = by[k] || []).push(c); }
  const per = opts.fine ? 2 : 2, top = [];
  for (const k in by) top.push(...by[k].sort((a, b) => b.s1 - a.s1).slice(0, per));
  // stage 2: trained deep ranker on the shortlist
  const ds = await E.deepScore(src, sx, sy, sw, sh, top.map(t => t.r), top.map(t => t.g));
  top.forEach((t, i) => { t.deep = ds[i].score; t.nima = ds[i].nima; t.total = ds[i].score + E.prior(t.r[2] - t.r[0]); });
  top.sort((a, b) => b.total - a.total);
  return top;
};
function iouR(a, b) { return iou({x0: a[0], y0: a[1], x1: a[2], y1: a[3]}, {x0: b[0], y0: b[1], x1: b[2], y1: b[3]}); }
E.iouR = iouR;

// ---------------- color grade (grade2.py, params tuned by random search)
const GP = {wbk: .845, wbclamp: .276, warmk: .21, target: .462, gmin: .9, gmax: 1.1, bpq: .456, wpq: 100, bpk: .511, wpk: .972, wbsat: .248};
function pct(arr, q) { const a = Float32Array.from(arr).sort(); const i = (a.length - 1) * q / 100, lo = Math.floor(i), hi = Math.ceil(i); return a[lo] + (a[hi] - a[lo]) * (i - lo); }
E.gradeParams = function (cv) {
  const w = 256, h = Math.max(1, Math.round(256 * cv.height / cv.width)), t = document.createElement('canvas'); t.width = w; t.height = h;
  const c = t.getContext('2d'); c.imageSmoothingQuality = 'high'; c.drawImage(cv, 0, 0, w, h);
  const p = c.getImageData(0, 0, w, h).data, n = w * h;
  let sr = 0, sg = 0, sb = 0, cnt = 0, fr = 0, fg = 0, fb = 0, fc = 0;
  for (let j = 0; j < p.length; j += 4) {
    const r = p[j] / 255, g = p[j + 1] / 255, b = p[j + 2] / 255, L = r * .2126 + g * .7152 + b * .0722, mx = Math.max(r, g, b), sat = (mx - Math.min(r, g, b)) / (mx + 1e-4);
    if (L > .12 && L < .92 && sat < GP.wbsat) { sr += r; sg += g; sb += b; cnt++; }
    if (L > .05 && L < .97) { fr += r; fg += g; fb += b; fc++; }
  }
  if (cnt < 100) { sr = fr; sg = fg; sb = fb; cnt = Math.max(1, fc); }
  const avg = [sr / cnt, sg / cnt, sb / cnt], am = (avg[0] + avg[1] + avg[2]) / 3;
  const warm = (avg[0] - avg[2]) / (am + 1e-3), k = GP.wbk * (warm > .3 ? GP.warmk : 1);
  let gn = avg.map(a => Math.min(1 + GP.wbclamp, Math.max(1 - GP.wbclamp, 1 + (am / Math.max(a, 1e-3) - 1) * k)));
  const nl = gn[0] * .2126 + gn[1] * .7152 + gn[2] * .0722; gn = gn.map(v => v / nl);
  const L2 = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) L2[i] = Math.min(1, p[j] / 255 * gn[0]) * .2126 + Math.min(1, p[j + 1] / 255 * gn[1]) * .7152 + Math.min(1, p[j + 2] / 255 * gn[2]) * .0722;
  let bp = pct(L2, GP.bpq), wp = pct(L2, GP.wpq), med = pct(L2, 50);
  bp *= GP.bpk; wp = wp + (1 - wp) * (1 - GP.wpk); wp = Math.max(wp, bp + .3);
  const mid = Math.min(.97, Math.max(.03, (med - bp) / (wp - bp)));
  const gam = Math.min(GP.gmax, Math.max(GP.gmin, Math.log(GP.target) / Math.log(mid)));
  return {gn, bp, wp, gam};
};
E.LOOKS = {
  natural: {vib: .15, s: .06}, vivid: {vib: .38, s: .13}, warm: {vib: .1, s: .05, warm: .045, fade: .035},
  mono: {vib: 0, s: .12, bw: 1}, none: null};
E.grade = function (src, look) {
  const out = document.createElement('canvas'); out.width = src.width; out.height = src.height;
  const c = out.getContext('2d'); c.drawImage(src, 0, 0);
  const L = E.LOOKS[look]; if (!L) return out;
  const P = E.gradeParams(src), id = c.getImageData(0, 0, out.width, out.height), d = id.data;
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    let x = Math.min(1, Math.max(0, (i / 255 - P.bp) / (P.wp - P.bp))); x = Math.pow(x, P.gam);
    if (L.s) x = x + L.s * (x - .5) * (1 - Math.abs(2 * x - 1));
    lut[i] = Math.min(1, Math.max(0, x));
  }
  const tone = (v) => lut[Math.min(255, Math.max(0, Math.round(v * 255)))];
  const [gr, gg, gb] = P.gn, vib = L.vib || 0, wm = L.warm || 0, fd = L.fade || 0;
  for (let j = 0; j < d.length; j += 4) {
    let r = tone(d[j] / 255 * gr), g = tone(d[j + 1] / 255 * gg), b = tone(d[j + 2] / 255 * gb);
    const Y = r * .2126 + g * .7152 + b * .0722;
    if (L.bw) { r = g = b = Y; }
    else if (vib) {
      const mx = Math.max(r, g, b), sat = (mx - Math.min(r, g, b)) / (mx + 1e-4);
      let v = vib * (1 - sat); if (r > g && g > b && r - b < .45 && r > .3) v *= .4;
      r = Y + (r - Y) * (1 + v); g = Y + (g - Y) * (1 + v); b = Y + (b - Y) * (1 + v);
    }
    if (wm) { r *= 1 + wm; b *= 1 - wm; }
    if (fd) { r = fd + r * (1 - fd); g = fd + g * (1 - fd); b = fd + b * (1 - fd); }
    d[j] = r * 255; d[j + 1] = g * 255; d[j + 2] = b * 255;
  }
  c.putImageData(id, 0, 0); return out;
};

G.Thirds = E;
})(window);
