/* Thirds: the shot finder. Runs off the main thread so the viewfinder never stutters.
   scan(frame) = list subjects -> find light and horizon -> rule out clutter -> try hundreds of framings -> pick one and say why */
'use strict';
const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
importScripts('grade.js', 'depth.js', ORT + 'ort.wasm.min.js'); // the plain build on purpose: the WebGPU one sends Safari's compiler into a memory runaway (WebKit bug 304810)
const DW = 480, DH = 640, NR = 224; let UR = 320, SM = 160;
let LAB, RK, det, nima, sod, pro = null, EP = '', tDet = 0, tNima = 0;

async function fetchBuf(url, onp) {
  const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status);
  const rd = r.body.getReader(), parts = []; let got = 0;
  for (;;) { const {done, value} = await rd.read(); if (done) break; parts.push(value); got += value.length; onp(got); }
  const out = new Uint8Array(got); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}
async function load(small) {
  if (small) { UR = 256; SM = 128; } ux = mk(UR, UR)[1]; ubuf = new Float32Array(3 * UR * UR);
  ort.env.wasm.wasmPaths = ORT; ort.env.wasm.numThreads = 1; ort.env.logLevel = 'error'; EP = 'wasm';
  const got = [0, 0, 0, 0, 0], prog = () => postMessage({t: 'progress', v: Math.min(1, got.reduce((a, b) => a + b) / 38.8e6)}), js = u => fetch(u).then(r => r.json());
  // one model at a time, and the download is dropped as soon as its session exists
  const open = async (url, k, feed, twice) => {
    let b = await fetchBuf(url, g => { got[k] = g; prog(); }); const s = await ort.InferenceSession.create(b, {executionProviders: ['wasm'], graphOptimizationLevel: 'all', enableCpuMemArena: false}); b = null;
    const f = feed(), t0 = performance.now(); free(...Object.values(await s.run(f))); let t = performance.now() - t0; if (twice) { const t1 = performance.now(); free(...Object.values(await s.run(f))); t = Math.min(t, performance.now() - t1); } free(...Object.values(f)); return [s, t];
  };
  const J = Promise.all([js('ranker.json'), js('labels.json')]), T = (n, d) => ({[n]: new ort.Tensor('float32', new Float32Array(d.reduce((a, b) => a * b)), d)});
  [det, tDet] = await open('detect.onnx', 0, () => T('images', [1, 3, DH, DW]), true);
  [nima, tNima] = await open('nima.onnx', 1, () => T('x', [4, 3, NR, NR]));
  [sod] = await open('subject.onnx', 2, () => T('x', [1, 3, UR, UR]));
  try { [scNet] = await open('scene.onnx?v=8', 4, () => T('x', [SB, 3, SR, SR])); } catch (e) { scNet = null; } // without it the finder falls back to subjects only
  try { [pro] = await open('grade.onnx', 3, () => ({...T('x', [1, 3, 256, 256]), ...T('s', [1, 18])})); } catch (e) { pro = null; } // the camera still works without it
  const [rk, lb] = await J; RK = rk.both; LAB = lb;
  postMessage({t: 'ready', ep: EP, tDet, tNima});
}

// ---------- subjects
const mk = (w, h) => { const c = new OffscreenCanvas(w, h); return [c, c.getContext('2d', {willReadFrequently: true})]; };
const [dc, dx] = mk(DW, DH), dbuf = new Float32Array(3 * DW * DH);
const iou = (a, b) => { const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0); if (w <= 0 || h <= 0) return 0; const i = w * h; return i / ((a.x1 - a.x0) * (a.y1 - a.y0) + (b.x1 - b.x0) * (b.y1 - b.y0) - i + 1e-9); };
let HINT = null;
async function detect(im, conf = .16, z = null) {
  const [zx, zy, zs2] = z || [0, 0, 1], sw = im.width * zs2, sh = im.height * zs2, k = Math.min(DW / sw, DH / sh), w = Math.round(sw * k), h = Math.round(sh * k);
  dx.fillStyle = '#727272'; dx.fillRect(0, 0, DW, DH); dx.imageSmoothingQuality = 'high'; dx.drawImage(im, zx * im.width, zy * im.height, sw, sh, 0, 0, w, h);
  const p = dx.getImageData(0, 0, DW, DH).data, A = DW * DH;
  for (let i = 0, j = 0; i < A; i++, j += 4) { dbuf[i] = p[j] / 255; dbuf[i + A] = p[j + 1] / 255; dbuf[i + 2 * A] = p[j + 2] / 255; }
  const inp = new ort.Tensor('float32', dbuf, [1, 3, DH, DW]), o = await det.run({images: inp}), B = o.boxes.data, S = o.score.data, C = o.cls.data, N = S.length, c = [];
  for (let a = 0; a < N; a++) {
    if (HINT && S[a] >= .035 && S[a] < .9) { const bw = B[2 * N + a] / w, bh = B[3 * N + a] / h, x = B[a] / w, y = B[N + a] / h, m = Math.max(bw, bh) * zs2; if (m > .045 && m < .6) HINT.push({x0: Math.max(0, x - bw / 2), y0: Math.max(0, y - bh / 2), x1: Math.min(1, x + bw / 2), y1: Math.min(1, y + bh / 2), c: S[a], z: [zx, zy, zs2], label: LAB[C[a]][0], lk: LAB[C[a]][3]}); }
    if (S[a] < conf) continue; const L = LAB[C[a]]; if (S[a] < conf || (S[a] < .27 && (L[3] === 'place' || L[3] === 'nature' || L[3] === 'clutter'))) continue; const cx = B[a], cy = B[N + a], bw = B[2 * N + a], bh = B[3 * N + a];
    const d = {x0: Math.max(0, (cx - bw / 2) / w), y0: Math.max(0, (cy - bh / 2) / h), x1: Math.min(1, (cx + bw / 2) / w), y1: Math.min(1, (cy + bh / 2) / h), conf: S[a], label: L[0], plural: L[1], w: L[2], kind: L[3]};
    if (d.x1 - d.x0 > .012 && d.y1 - d.y0 > .012) c.push(d);
  }
  free(inp, ...Object.values(o)); return nms(c).slice(0, 28);
}
const free = (...t) => { for (const x of t) try { x.dispose && x.dispose(); } catch (e) {} };
function nms(c) { c.sort((a, b) => b.conf - a.conf); const keep = []; for (const d of c) if (!keep.some(e => iou(e, d) > (e.label === d.label ? .45 : .7) || (e.label === d.label && inside(d, [e.x0, e.y0, e.x1, e.y1]) > .85 && area(d) > area(e) * .3))) keep.push(d); return keep; }
const TILES = [[.225, .1], [.225, .35], [0, .225], [.45, .225], [0, 0], [.45, 0], [0, .45], [.45, .45]];
async function look(im, n) {
  const all = await detect(im); if (!n) return all; const Z = .55, near = [];
  for (const [x, y] of TILES.slice(0, n)) for (const d of await detect(im, .24, [x, y, Z])) {
    const cut = (d.x0 < .012 && x > 0) || (d.y0 < .012 && y > 0) || (d.x1 > .988 && x + Z < .999) || (d.y1 > .988 && y + Z < .999); if (cut) continue;
    const q = {...d, x0: x + d.x0 * Z, x1: x + d.x1 * Z, y0: y + d.y0 * Z, y1: y + d.y1 * Z}; if (Math.max(q.x1 - q.x0, q.y1 - q.y0) < .4) near.push({...q, conf: q.conf * .94});
  }
  return nms([...all, ...near]).slice(0, 36);
}

// ---------- the subject itself, named or not (U2-Net)
let ux, ubuf;
async function subjects(im, z = [0, 0, 1]) {
  ux.imageSmoothingQuality = 'high'; ux.drawImage(im, z[0] * im.width, z[1] * im.height, z[2] * im.width, z[2] * im.height, 0, 0, UR, UR); const p = ux.getImageData(0, 0, UR, UR).data, A = UR * UR; let mx = 1; for (let j = 0; j < p.length; j++) if ((j & 3) !== 3 && p[j] > mx) mx = p[j];
  for (let i = 0, j = 0; i < A; i++, j += 4) { ubuf[i] = (p[j] / mx - .485) / .229; ubuf[A + i] = (p[j + 1] / mx - .456) / .224; ubuf[2 * A + i] = (p[j + 2] / mx - .406) / .225; }
  const inp = new ort.Tensor('float32', ubuf, [1, 3, UR, UR]), o = await sod.run({x: inp}), m = Float32Array.from(o.map.data); free(inp, o.map);
  const seen = new Uint8Array(SM * SM), cs = [];
  for (let s = 0; s < m.length; s++) { if (seen[s] || m[s] < .4) continue; const st = [s]; seen[s] = 1; let n = 0, v = 0, x0 = SM, y0 = SM, x1 = 0, y1 = 0, sx2 = 0, sy2 = 0; while (st.length) { const i = st.pop(), x = i % SM, y = i / SM | 0; n++; v += m[i]; sx2 += x; sy2 += y; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (x && !seen[i - 1] && m[i - 1] >= .4) { seen[i - 1] = 1; st.push(i - 1); } if (x < SM - 1 && !seen[i + 1] && m[i + 1] >= .4) { seen[i + 1] = 1; st.push(i + 1); } if (y && !seen[i - SM] && m[i - SM] >= .4) { seen[i - SM] = 1; st.push(i - SM); } if (y < SM - 1 && !seen[i + SM] && m[i + SM] >= .4) { seen[i + SM] = 1; st.push(i + SM); } } if (n > SM * SM / 1800) cs.push({x0: x0 / SM, y0: y0 / SM, x1: (x1 + 1) / SM, y1: (y1 + 1) / SM, n: n / SM / SM, v: v / n}); }
  cs.sort((a, b) => b.n - a.n); const out = []; // pieces that touch or nest belong together
  for (const c of cs) { const h = out.find(o => { const gx = Math.max(o.x0, c.x0) - Math.min(o.x1, c.x1), gy = Math.max(o.y0, c.y0) - Math.min(o.y1, c.y1); return gx < .025 && gy < .025; }); if (h) { h.v = (h.v * h.n + c.v * c.n) / (h.n + c.n); h.n += c.n; h.x0 = Math.min(h.x0, c.x0); h.y0 = Math.min(h.y0, c.y0); h.x1 = Math.max(h.x1, c.x1); h.y1 = Math.max(h.y1, c.y1); } else out.push({...c}); }
  return {m, list: out.slice(0, 5)};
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
  const hot2 = (x, y) => L[Math.round(y) * W + Math.round(x)] || 0; let sun = null; const seen = new Uint8Array(n);
  const face = dets.some(d => (d.kind === 'life' || d.kind === 'object') && (d.x1 - d.x0) * (d.y1 - d.y0) > .12);
  if (self.DBG) console.log('sky', sky, skyOk, face, g0);
  if (skyOk && !face && sky > (g0 > .2 ? .08 : .17)) for (let s = 0; s < n; s++) {
    if (seen[s] || !hot[s]) continue; const st = [s]; seen[s] = 1; let c = 0, ax = 0, ay = 0, x0 = W, x1 = 0, y0 = H, y1 = 0;
    while (st.length) { const i = st.pop(), x = i % W, y = (i / W) | 0; c++; ax += x; ay += y; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + a, Y = y + b; if (X < 0 || Y < 0 || X >= W || Y >= H) continue; const q = Y * W + X; if (!seen[q] && hot[q]) { seen[q] = 1; st.push(q); } } }
    const w = x1 - x0 + 1, h = y1 - y0 + 1; if (c / n > (g0 > .25 ? .1 : S0gold ? .05 : .025) || c / (w * h) < .45 || w / h > 3 || h / w > 3) continue;
    const cx = ax / c, cy = ay / c, R = Math.max(w, h) / 2; let r1 = 0, n1 = 0, r2 = 0, n2 = 0, warm = 0;
    for (let y = Math.max(0, cy - R * 5 | 0); y < Math.min(H, cy + R * 5 + 1); y++) for (let x = Math.max(0, cx - R * 5 | 0); x < Math.min(W, cx + R * 5 + 1); x++) { const d = Math.hypot(x - cx, y - cy) / R, i = y * W + x; if (d > 1.3 && d < 2.6) { r1 += L[i]; n1++; warm += gold[i]; } else if (d >= 3.2 && d < 5) { r2 += L[i]; n2++; } }
    if (!n1 || !n2) continue; r1 /= n1; r2 /= n2; const lim = Math.max(bot[Math.max(0, Math.round(cx - R * 1.6))] || 0, bot[Math.min(W - 1, Math.round(cx + R * 1.6))] || 0, bot[Math.min(W - 1, Math.round(cx))]), inSky = cy <= lim + R + 5; if (self.DBG) console.log('sun?', JSON.stringify({c: c / n, cx, cy, R, r1, r2, lim, sky, g0, wm: warm / n1})); if (!inSky || r1 - r2 < .035 || (r1 > .95 && r2 > .9)) continue;
    const wm = warm / n1; if (wm < .12 && (c / n > .004 || r1 - r2 < .1 || skyL / skyN > .62 || hot2(cx, cy) < .985)) continue; const score = (r1 - r2) + wm * .5; if (!sun || score > sun.score) sun = {warm: wm >= .12, x: (cx + .5) / W, y: (cy + .5) / H, r: Math.max(R / W * 1.7, .022), score};
  }
  let g = 0, gt = 0, gs = 0, dusk = 0; for (let i = 0, j = 0; i < n; i++, j += 4) { g += gold[i] / n; if (gold[i]) { if (i < n / 2) gt++; if ((i / W | 0) < bot[i % W]) gs++; } if (p[j + 2] > 40 && p[j + 2] > p[j] * 1.35 && p[j + 2] > p[j + 1] * 1.1 && L[i] < .42) dusk += 1 / n; }
  if (!sun && !(skyN > n * .04 && gs / skyN > .12) && (dusk > .02 || gt / n < .05)) { g = 0; gold.fill(0); } // a yellow line on the floor or a warm lamp is not golden hour
  const I = {l: null, a: null, b: null, e: integral(edge, W, H)}; ['l', 'a', 'b'].forEach((k, c) => { const v = new Float32Array(n); for (let i = 0; i < n; i++) v[i] = lab[i * 3 + c]; I[k] = integral(v, W, H); });
  return {I, bot, skyOk, W, H, L: integral(L, W, H), sal: integral(sal, W, H), pop: integral(pop, W, H), edge: integral(edge, W, H), gold: integral(gold, W, H), s: sal, sky, hz, sun, golden: g, dusk, gsky: skyN > n * .04 ? gs / skyN : 0, mean: L.reduce((a, b) => a + b, 0) / n};
}

const sodIn = (S, d) => { const [v, n] = boxSum(S.sod, SM, SM, d.x0, d.y0, d.x1, d.y1); return v / n; };
function skyline(S) { // anything that rises out of the skyline is one whole subject: a windmill, a statue, a butte
  if (!S.skyOk) return []; const {W, H, bot} = S, b = bot.map((v, x) => { const k = [bot[Math.max(0, x - 1)], v, bot[Math.min(W - 1, x + 1)]].sort((p, q) => p - q); return k[1]; }), srt = [...b].sort((p, q) => q - p), base = srt[Math.round(W * .22)], out = [];
  for (const cut of [.1, .2, .34]) { const th = base - H * cut * .8; let x = 0; while (x < W) { if (b[x] >= th) { x++; continue; } let a = x, top = H, gap = 0, end = x; while (x < W && gap < 3) { if (b[x] < th) { end = x; gap = 0; top = Math.min(top, b[x]); } else gap++; x++; }
      let l = a, e = end; while (l > 0 && b[l - 1] < base - H * .03 && b[l - 1] >= b[l]) l--; while (e < W - 1 && b[e + 1] < base - H * .03 && b[e + 1] >= b[e]) e++; const w = (e - l + 1) / W, h = (base - top) / H; if (w < .03 || w > .72 || h < .07) continue;
      const q = {x0: l / W, x1: (e + 1) / W, y0: Math.max(0, top / H - .005), y1: Math.min(1, base / H + .02)}, ed = (l === 0) + (e === W - 1) + (top < 2); out.push({...q, v: Math.min(1, h / .28) * (1 - .45 * ed) * (w < .5 ? 1 : .7)}); } }
  out.sort((p, q) => q.v - p.v); const keep = []; for (const o of out) if (keep.length < 3 && !keep.some(k => iou(k, o) > .45)) keep.push(o); return keep;
}
function blobs(S) { // things without a name: a rock, a paraglider, the moon
  const {W, H, I} = S, out = [], q = (k, b) => boxSum(I[k], W, H, b[0], b[1], b[2], b[3]);
  for (const sz of [.055, .08, .115, .165, .235, .33]) for (const as of [1, .55, 1.8]) {
    const w = sz * Math.sqrt(as), h = sz / Math.sqrt(as) * W / H * 1.0; if (w > .6 || h > .6) continue; const sx = Math.max(1 / W, w / 3), sy = Math.max(1 / H, h / 3);
    for (let y = h * .5; y + h * 1.5 <= 1; y += sy) for (let x = w * .5; x + w * 1.5 <= 1; x += sx) {
      const b = [x, y, x + w, y + h], o = [x - w * .5, y - h * .5, x + w * 1.5, y + h * 1.5]; let col = 0;
      for (const k of ['l', 'a', 'b']) { const [vi, ni] = q(k, b), [vo, no] = q(k, o), d = vi / ni - (vo - vi) / Math.max(1, no - ni); col += d * d * (k === 'l' ? .7 : 1.6); }
      const [ei, ni] = q('e', b), [eo, no] = q('e', o), er = (eo - ei) / Math.max(1, no - ni), e = ei / ni; const v = Math.min(1, Math.sqrt(col) / 42) * .62 + Math.min(1, e * 4) * .5 - Math.min(1, er * 4.5) * .75; if (v <= .2) continue;
      const sd = [[o[0], o[1], o[2], b[1]], [o[0], b[3], o[2], o[3]], [o[0], b[1], b[0], b[3]], [b[2], b[1], o[2], b[3]]].map(t => { const m = ['l', 'a', 'b'].map(k => { const [a, n] = q(k, t); return a / n; }), [ea, en] = q('e', t); return {m, e: ea / en}; }); let calm = 0, open = 0;
      for (let i = 0; i < 4; i++) { let near = 9; for (let j = 0; j < 4; j++) if (j !== i) near = Math.min(near, Math.hypot(...sd[i].m.map((x, c) => x - sd[j].m[c])) / 9); if (sd[i].e < .07) calm++; if (near < 1.3) open++; }
      const f = (calm >= 3 ? 1 : calm === 2 ? .78 : .5) * (open >= 3 ? 1 : .82); const sharp = Math.min(1, e / .05); if (v * f * sharp > .18) out.push({x0: b[0], y0: b[1], x1: b[2], y1: b[3], v: v * f * sharp});
    }
  }
  out.sort((a, b) => b.v - a.v); const keep = []; for (const b of out) if (keep.length < 5 && !keep.some(k => iou(k, b) > .12 || inside(b, [k.x0, k.y0, k.x1, k.y1]) > .5)) keep.push(b); return keep;
}

// ---------- which subjects deserve the photo, which are clutter
const mean = (S, key, d) => { const [v, c] = boxSum(S[key], S.W, S.H, d.x0, d.y0, d.x1, d.y1); return v / c; };
const area = d => (d.x1 - d.x0) * (d.y1 - d.y0);
const atEdge = d => (d.x0 < .008) + (d.x1 > .992) + (d.y0 < .008) + (d.y1 > .992);
function rate(dets, S) {
  for (const d of dets) {
    const a = area(d), e = d.kind === 'nature' || d.kind === 'place' ? .16 : .42, size = Math.min(1, Math.sqrt(a) / .09);
    d.pop = mean(S, 'pop', d); d.sal = mean(S, 'sal', d);
    d.hero = d.w * (.35 + .65 * Math.sqrt(d.conf)) * (1 - G.small + G.small * size) * (.62 + .55 * d.pop + .35 * d.sal) * Math.max(.2, 1 - e * atEdge(d)) * (a > .75 ? .5 : 1);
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
    for (let grew = true; grew;) { grew = false; dets.forEach((e, j) => { if (used.has(j) || e.label !== d.label) return; const gx = Math.max(0, Math.max(b.x0, e.x0) - Math.min(b.x1, e.x1)), gy = Math.max(0, Math.max(b.y0, e.y0) - Math.min(b.y1, e.y1)); if (gx < Math.max(.06, 1.6 * Math.min(.09, e.y1 - e.y0)) && gy < Math.max(.06, 1.1 * Math.min(.09, e.y1 - e.y0)) && Math.max(b.x1, e.x1) - Math.min(b.x0, e.x0) < .6) { used.add(j); g.push(e); b.x0 = Math.min(b.x0, e.x0); b.y0 = Math.min(b.y0, e.y0); b.x1 = Math.max(b.x1, e.x1); b.y1 = Math.max(b.y1, e.y1); grew = true; } }); }
    if (g.length > 1) out.push({...b, n: g.length, name: d.plural, hero: Math.min(1.1, d.hero * (1 + .06 * g.length)), group: true, parts: g});
  });
  return out;
}

// ---------- framings
let C0 = {hero: 2.336, place: 1.136, size: 1.7, sig: 0.85, life: 0.34, veh: 0.4, obj: 0.48, big: 0.335, det: 0.155, hz: 0.684, light: 0.753, clutter: 1.169, border: 1.729, wide: 1.6, deep: 0.203, rank: 0.452, nima: 0.66, blob: 0.372, small: 0.534, air: 0.5, cut: 1.525, sky: 0.335, need: 0.615, sod: 0.95, miss: 0.35, whole: 0.5, rim: 1.8, scn: .55, star: 6, scene: .62, deepv: .95, gmax: 28, gsod: 0, gpar: 3, gcut: 2.2, gtight: 1.2, gmin: -1, ghero: 1, gemw: .32, gwide: 5.5}, G = {...C0};
const PT = [[1 / 3, 1 / 3], [2 / 3, 1 / 3], [1 / 3, 2 / 3], [2 / 3, 2 / 3]], clamp = (v, a, b) => Math.min(b, Math.max(a, v)), bell = (d, s) => Math.exp(-(d * d) / (s * s));
const focus = d => d.kind === 'life' && !d.group ? {x: (d.x0 + d.x1) / 2, y: d.y0 + (d.y1 - d.y0) * ((d.y1 - d.y0) > (d.x1 - d.x0) * 1.2 ? .2 : .42)} : {x: (d.x0 + d.x1) / 2, y: (d.y0 + d.y1) / 2};
const inside = (d, r) => { const w = Math.min(d.x1, r[2]) - Math.max(d.x0, r[0]), h = Math.min(d.y1, r[3]) - Math.max(d.y0, r[1]); return w <= 0 || h <= 0 ? 0 : w * h / (area(d) + 1e-9); };
const SCALES = [.94, .86, .74, .64, .55, .47, .4, .34, .285, .24, .2, .165, .135];
const bigish = h => h.kind === 'nature' || (h.kind === 'place' && (h.w < .9 || h.y1 - h.y0 > .85)); // trees and buildings may run out of frame, a statue may not
function candidates(heroes, S, minS) {
  const out = [], push = (h, s, tx, ty, f) => { if (s < minS) return; const x = clamp(f.x - tx * s, 0, 1 - s), y = clamp(f.y - ty * s, 0, 1 - s); out.push({r: [x, y, x + s, y + s], s, h}); };
  for (const h of heroes) {
    const f = focus(h), hw = h.x1 - h.x0, hh = h.y1 - h.y0;
    for (const s of SCALES) {
      if (h.scene && !h.dp && s < .5) continue; // a small patch of scenery is just a patch
      const fit = Math.max(hw, hh) / s; if (fit > (bigish(h) ? 1.7 : 1.02) || fit < .16) continue;
      for (const [tx, ty] of PT) push(h, s, tx, ty, f);
      for (const [tx, ty] of [[.5, .5], [.5, .42], [.5, .6], [1 / 3, .5], [2 / 3, .5], [.5, 1 / 3], [.5, 2 / 3]]) push(h, s, tx, ty, f);
      if (S.sun) for (const tx of [1 / 3, 2 / 3, .5]) for (const ty of [2 / 3, .8, 1 / 3]) push(h, s, tx, ty, S.sun);
      if (S.hz) for (const tx of [1 / 3, 2 / 3, .5]) for (const ty of [2 / 3, .82, 1 / 3]) push(h, s, tx, ty, {x: f.x, y: S.hz});
    }
  }
  return out;
}
function judge(c, dets, S) {
  const [x0, y0, x1, y1] = c.r, s = c.s, h = c.h, w = {}, f = focus(h), fx = (f.x - x0) / s, fy = (f.y - y0) / s, keep = inside(h, c.r), big = bigish(h);
  const cx = Math.max(h.x0, x0), cy = Math.max(h.y0, y0), fw = (Math.min(h.x1, x1) - cx) / s, fh = (Math.min(h.y1, y1) - cy) / s, fa = Math.max(0, fw * fh);
  w.hero = G.hero * h.hero * Math.min(1, keep / (big ? .55 : .97)) * (keep < (big ? .4 : .93) ? .35 : 1);
  const dT = Math.min(...PT.map(p => Math.hypot(fx - p[0], fy - p[1]))), dV = Math.min(Math.abs(fx - 1 / 3), Math.abs(fx - 2 / 3)), dC = Math.hypot(fx - .5, (fy - .5) * .8);
  w.place = G.place * Math.max(bell(dT, .16), .82 * bell(dV, .1), (fa > .3 ? .95 : .7) * bell(dC, .14));
  const thin = clamp(Math.min(h.x1 - h.x0, (h.y1 - h.y0) * S.H / S.W) / Math.max(h.x1 - h.x0, (h.y1 - h.y0) * S.H / S.W), .3, 1), ideal = (h.kind === 'life' ? G.life : h.kind === 'vehicle' ? G.veh : h.kind === 'object' || h.kind === 'subject' ? G.obj : big ? G.big : G.det) * Math.sqrt(thin); w.size = G.size * bell(Math.log(Math.max(fa, .002) / ideal), G.sig); if (h.scene) { const D = S.dp; if (D && D.v > .25) { const vx = (D.x - x0) / s, vy = (D.y - y0) / s; if (vx > -.08 && vx < 1.08 && vy > -.08 && vy < 1.08) w.lead = D.v * (.9 * Math.max(bell(Math.min(Math.abs(vx - 1 / 3), Math.abs(vx - 2 / 3)), .11), .9 * bell(vx - .5, .09)) - 1.1 * clamp((.16 - Math.min(vx, 1 - vx)) / .16, 0, 1) - .8 * clamp((.16 - Math.min(vy, 1 - vy)) / .16, 0, 1)); else w.lead = -.5 * D.v; } w.size = G.size * (h.dp ? bell(Math.log(s / .55), .65) : .78 * bell(Math.log(Math.min(s, .8) / .8), .6)); w.place = G.place * (h.dp ? Math.max(w.place / G.place, .55) : .58); }
  w.horizon = 0; if (S.hz && S.hz > y0 && S.hz < y1) { const q = (S.hz - y0) / s; w.horizon = G.hz * Math.max(bell(q - 1 / 3, .07), bell(q - 2 / 3, .09), bell(q - .83, .08)) - .45 * bell(q - .5, .06); c.hq = q; }
  w.light = 0; if (S.sun) { const ux = (S.sun.x - x0) / s, uy = (S.sun.y - y0) / s; const dr = S.sun.r / 1.7, mg = Math.min(.2, dr / s) + .02, mv = Math.min(.16, dr * S.W / S.H / s) + .02; if (ux > mg && ux < 1 - mg && uy > mv && uy < 1 - mv) { const v = Math.max(bell(Math.abs(ux - .5) - 1 / 6, .07), .55 * bell(ux - .5, .06)); w.light = S.sun.warm ? G.light * (.75 + .75 * v) : .2; c.sq = [ux, uy]; } else if (ux > -mg && ux < 1 + mg && uy > -mv && uy < 1 + mv) w.light = S.sun.warm ? -3.5 : 0; }
  w.light += .8 * Math.min(1, mean(S, 'gold', {x0, y0, x1, y1}) * 1.6);
  let cl = 0; for (const d of dets) { // things sliced by the edge, or junk inside the frame
    if (d === h || (h.parts && h.parts.includes(d)) || (d.label === h.label && big)) continue; const k = inside(d, c.r); if (k < .04) continue; const a = Math.min(1, area(d) * k / (s * s)), soft = d.kind === 'nature' || (d.kind === 'place' && d.w < .9) ? .25 : 1;
    if (k < .9) cl += Math.sqrt(a) * soft * (d.kind === 'life' ? G.cut : 1) * d.conf ** .5; else if (d.kind === 'clutter') cl += Math.sqrt(a) * .9; else if (d.w < h.w) cl += Math.sqrt(a) * .12;
  }
  if (S.sl) for (const q of S.sl) { if (q === h || h.kind === 'life') continue; const k = inside(q, c.r); if (k > .12 && k < .85) cl += .35 * q.v; }
  w.clutter = -G.clutter * Math.min(1.2, cl);
  const b = .055 * s, E = ['edge'].map(k => [[x0, y0, x1, y0 + b], [x0, y1 - b, x1, y1], [x0, y0, x0 + b, y1], [x1 - b, y0, x1, y1]].reduce((t, q) => t + mean(S, k, {x0: q[0], y0: q[1], x1: q[2], y1: q[3]}), 0) / 4)[0]; w.border = -G.border * Math.min(1, E * 2.2);
  { const T = S.sod[S.sod.length - 1] / SM / SM; if (T > .002) { const b = .03 * s, rim = [[x0, y0, x1, y0 + b], [x0, y1 - b, x1, y1], [x0, y0, x0 + b, y1], [x1 - b, y0, x1, y1]].reduce((t, q) => t + sodIn(S, {x0: q[0], y0: q[1], x1: q[2], y1: q[3]}), 0) / 4, all = sodIn(S, {x0, y0, x1, y1}) * s * s / T; w.sod = G.whole * Math.min(1, all) - G.rim * Math.min(1, rim * 2.5); } }
  if (h.scene && !(S.dp && S.dp.v > .25)) { let cut = 0; for (const q of S.sub.list) { if (q.n < .008 || q.v < .55) continue; const k = inside(q, c.r); if (k > .06 && k < .95) cut = Math.max(cut, q.v * Math.min(1, (1 - k) * 4)); } w.cut = -1.5 * cut; }
  const dark = mean(S, 'L', {x0, y0, x1, y1}); w.dark = dark < .13 ? -(.13 - dark) * 7 : 0;
  if (h.kind === 'life' || h.kind === 'vehicle') { const room = fy > .5 && fh > .6 ? -.2 : 0; w.room = room - (cy - y0 < .03 * s && !big ? .35 : 0); }
  const fill = Math.max((h.x1 - h.x0), (h.y1 - h.y0)); w.zoom = -G.wide * Math.max(0, s - (h.scene ? .7 : .4)) * 1.7 * (h.scene ? .5 : fill > .55 ? .35 : fill > .4 ? .7 : 1) - G.deep * Math.max(0, Math.log2((S.soft || .16) / s));
  { const m = Math.min((h.x0 - x0) / s, (x1 - h.x1) / s, (h.y0 - y0) / s, (y1 - h.y1) / s); const need = h.blob || h.sub ? .07 : .045; w.air = big || h.scene ? 0 : -(G.air + (h.blob || h.sub ? .6 : 0)) * clamp((need - m) / need, 0, 1); }
  const hs = 1 - G.need + G.need * Math.min(1, h.hero / .7); w.place *= hs; w.size *= hs; c.w = w; c.j = Object.values(w).reduce((a, b) => a + b, 0); return c;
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
const tbuf = new Float32Array(4 * 3 * NR * NR);
async function taste(im, rects, S, dets) {
  const A = NR * NR, res = [];
  for (let k = 0; k < rects.length; k += 4) {
    const R4 = rects.slice(k, k + 4), n = R4.length, x = tbuf;
    R4.forEach((r, b) => { nx.drawImage(im, r[0] * im.width, r[1] * im.height, (r[2] - r[0]) * im.width, (r[3] - r[1]) * im.height, 0, 0, NR, NR); const p = nx.getImageData(0, 0, NR, NR).data, o = b * 3 * A; for (let i = 0, j = 0; i < A; i++, j += 4) { x[o + i] = p[j] / 127.5 - 1; x[o + A + i] = p[j + 1] / 127.5 - 1; x[o + 2 * A + i] = p[j + 2] / 127.5 - 1; } });
    const inp = new ort.Tensor('float32', x, [4, 3, NR, NR]), o = await nima.run({x: inp}), F = o.feat.data, G = o.grid.data, Q = o.score.data;
    for (let b = 0; b < n; b++) {
      const v = []; for (let c = 0; c < 64; c++) { let s = 0; const cp = RK.pf_comp[c]; for (let i = 0; i < 1024; i++) s += (F[b * 1024 + i] - RK.pf_mean[i]) * cp[i]; v.push(s); }
      for (let z = 0; z < 9; z++) for (let c = 0; c < 24; c++) { let s = 0; const cp = RK.pg_comp[c]; for (let i = 0; i < 1024; i++) s += (G[b * 9216 + i * 9 + z] - RK.pg_mean[i]) * cp[i]; v.push(s); }
      let nm = 0; for (let q = 0; q < 10; q++) nm += Q[b * 10 + q] * (q + 1); v.push(nm - 5, ...geo(S, dets, R4[b])); let s = 0; for (let i = 0; i < v.length; i++) s += (v[i] - RK.mu[i]) / RK.sd[i] * RK.w[i]; res.push({rank: s, nima: nm});
    }
    free(inp, ...Object.values(o));
  }
  return res;
}
const zs = a => { const m = a.reduce((x, y) => x + y, 0) / a.length, s = Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length) + 1e-6; return a.map(v => clamp((v - m) / s, -2.2, 2.2)); };

// ---------- words
function describe(c, dets, S, heroes) {
  if (c.h.scene) return describeScene(c, S);
  const h = c.h, near = h.kind === 'detail' && dets.filter(d => d.kind !== 'clutter' && d.conf > .3 && inside(d, c.r) > .45 && area(d) / (c.s * c.s) > .08).sort((a, b) => b.hero - a.hero)[0], one = h.group ? h.name : h.label === 'skyline shape' ? 'landmark' : near ? near.label : h.kind === 'detail' ? 'subject' : h.label, gold = S.golden > .06 || (S.sun && S.golden > .025), why = [], tips = [];
  const inF = heroes.filter(o => o !== h && !o.scene && !o.fake && !(h.parts && h.parts.includes(o)) && o.kind !== 'clutter' && !o.blob && o.label !== 'subject' && o.kind !== 'light' && (o.group ? o.name : o.label) !== one && o.label !== h.label && o.conf > .32 && inside(o, c.r) > .8 && area(o) / (c.s * c.s) > .02).slice(0, 1);
  const f0 = focus(h); let label = h.kind === 'light' ? (gold ? 'golden light' : 'bright sky') : h.kind === 'detail' ? (h.blob && f0.y < (S.hz || 0) ? 'shape against the sky' : S.hz && c.hq ? 'open horizon' : 'this detail') : one; if (c.sq && h.kind !== 'light') label += gold ? ' at golden hour' : ' in the light'; else if (inF.length) label += ' and ' + (inF[0].group ? inF[0].name : inF[0].label);
  if (near && !c.sq) label = near.label; if (label.startsWith('subject and ')) label = label.slice(12); else if (label === 'subject' && inF.length) label = inF[0].group ? inF[0].name : inF[0].label;
  const f = focus(h), fx = (f.x - c.r[0]) / c.s, fy = (f.y - c.r[1]) / c.s;
  if (c.sq) why.push({k: 'sun', x: c.sq[0], y: c.sq[1], text: Math.abs(Math.abs(c.sq[0] - .5) - 1 / 6) < .07 ? 'sun on the third' : 'sun in frame'});
  if (h.kind !== 'light') why.push({k: 'hero', x: clamp(fx, .06, .94), y: clamp(fy, .06, .94), text: Math.min(...PT.map(p => Math.hypot(fx - p[0], fy - p[1]))) < .13 ? one + ' where lines cross' : Math.min(Math.abs(fx - 1 / 3), Math.abs(fx - 2 / 3)) < .07 ? one + ' on the third' : Math.abs(fx - .5) < .09 ? one + ' centered' : one + ' given room'});
  if (c.hq) why.push({k: 'horizon', y: c.hq, text: c.hq > .6 ? 'horizon kept low' : c.hq < .42 ? 'horizon kept high' : 'level horizon'});
  if (c.sq && c.sq[1] > .5) tips.push('Let the sky take up most of it.'); else if (S.sun && !c.sq && h.kind !== 'light') tips.push("Let the sun light the scene from outside the frame.");
  if (h.found) tips.push(c.s < .3 ? 'Easy to miss. Hold steady while it zooms.' : 'Easy to miss. Let it fill the frame.'); else if (c.s < .42) tips.push(`Isolate the ${one}, go tighter.`); else if (h.kind === 'life') tips.push('Leave space where they’re looking.'); else if (c.hq > .6) tips.push('Keep the horizon low and level.'); else tips.push(`Give the ${one === 'light' ? 'scene' : one} some room.`);
  if (S.mean < .22 && !gold) tips.unshift('Low light, hold steady.');
  return {label, why, tip: tips[0]};
}

const MEMO = new Map(); // only used by the test bench
async function tasteMemo(im, rs, S, dets, m) { if (!m) return taste(im, rs, S, dets); const k = r => r.map(v => v.toFixed(3)).join(), need = rs.filter(r => !m.t.has(k(r))); if (need.length) (await taste(im, need, S, dets)).forEach((v, i) => m.t.set(k(need[i]), v)); return rs.map(r => m.t.get(k(r))); }
let hints = null;
async function scan(im, opt) {
  G = opt.cfg ? {...C0, ...opt.cfg} : C0; const t0 = performance.now(), kc = opt.ck && MEMO.get(opt.ck), tiles = opt.tiles == null ? (tDet < 110 ? 4 : tDet < 600 ? 2 : 0) : opt.tiles;
  const dets0 = kc ? kc.d.map(d => ({...d})) : await (async () => { HINT = opt.ck ? null : []; try { return await look(im, tiles); } finally { hints = HINT; HINT = null; } })(), t1 = performance.now(), S = kc ? kc.S : analyse(im, dets0); if (!S.sub) { S.sub = await subjects(im); S.sod = integral(S.sub.m, SM, SM); }
  const subs = S.sub.list, dets = rate(dets0, S), minS = Math.max(.125, opt.minS || .24); S.soft = opt.soft || .16; S.dbg = opt.dbg; if (opt.ck && !kc) MEMO.set(opt.ck, {d: dets0.map(d => ({...d})), S, t: new Map()});
  let singles = dets.filter(d => d.kind !== 'clutter' && d.hero > .12).slice(0, 7); const heroes = [...singles, ...groups(dets).slice(0, 3)];
  if (scNet) { if (!S.co) { S.dp = depthOf(im); S.co = await worth(im, COARSE); } warm(S, S.co[0].p); }
  if (S.sun) heroes.push({x0: S.sun.x - S.sun.r, y0: S.sun.y - S.sun.r, x1: S.sun.x + S.sun.r, y1: S.sun.y + S.sun.r, label: 'light', kind: 'light', w: .85, hero: S.sun.warm ? .55 + Math.min(.3, S.golden * 1.5) : .3, conf: 1});
  if (scNet) { heroes.push(...sceneHeroes(S, minS, dets)); }
  const bestH = heroes.reduce((m, h) => Math.max(m, h.hero), 0), large = dets.some(d => d.kind === 'life' && area(d) > .12);
  const main = subs.length ? subs[0].n : 0, taken = [];
  for (const d of dets) if (d.kind !== 'clutter') { const c = subs.find(c => iou(c, d) > .45); d.hero *= c ? 1 + .45 * c.v : 1 - G.miss * (1 - Math.min(1, sodIn(S, d) * 2)); if (c && iou(c, d) > .6) taken.push(c); }
  for (const c of subs) { if (taken.includes(c) || c.x1 - c.x0 > .96) continue; const q = {...c}, e = atEdge(q), nm = dets.filter(d => d.kind !== 'clutter' && inside(d, [q.x0 - .02, q.y0 - .02, q.x1 + .02, q.y1 + .02]) > .8 && area(d) > area(q) * .3).sort((a, b) => b.conf - a.conf)[0];
    heroes.push({...q, label: nm ? nm.label : 'subject', kind: nm && nm.kind !== 'nature' ? nm.kind : 'subject', w: .85, conf: c.v, sub: true, hero: G.sod * c.v * (.45 + .55 * Math.min(1, Math.sqrt(area(q)) / .09)) * (.6 + .4 * Math.min(1, c.n / main)) * Math.max(.35, 1 - .28 * e)}); }
  const found = subs.some(c => c.v > .7 && atEdge(c) < 2), sl = S.sl = large || found ? [] : skyline(S), named = singles.some(d => d.kind !== 'nature' && d.hero > .33 && !/window|door/.test(d.label));
  for (const b of sl) { const m = dets.filter(d => inside(d, [b.x0 - .03, b.y0 - .03, b.x1 + .03, 1]) > .75 && d.kind !== 'clutter').sort((p, q) => area(q) - area(p))[0]; if (heroes.some(h => h.kind !== 'light' && iou(h, b) > .5)) continue; heroes.push({...b, label: m && area(m) > area(b) * .35 ? m.label : 'skyline shape', plural: '', kind: 'place', w: .9, hero: G.sky * b.v * (named ? .7 : 1), conf: 1, blob: true}); }
  if (!large && !found) for (const b of blobs(S)) { if (sl.some(q => { const k = inside(b, [q.x0, q.y0, q.x1, q.y1]); return k > .3; })) continue; if (named) b.v *= .6; if (heroes.some(h => h.kind !== 'light' && (iou(h, b) > .25 || inside(b, [h.x0, h.y0, h.x1, h.y1]) > .7 || inside(h, [b.x0, b.y0, b.x1, b.y1]) > .7)) || (S.sun && Math.hypot((b.x0 + b.x1) / 2 - S.sun.x, (b.y0 + b.y1) / 2 - S.sun.y) < S.sun.r * 1.5)) continue; heroes.push({...b, label: 'detail', kind: 'detail', w: .5, hero: G.blob * Math.min(1, b.v * 1.15), conf: 1, blob: true}); }
  if (!large && !heroes.length) { // nothing nameable: use the strongest patches of the attention map
    const pk = []; for (let gy = 0; gy < 7; gy++) for (let gx = 0; gx < 5; gx++) { const b = {x0: gx * .16 + .02, y0: gy * .12 + .02, x1: gx * .16 + .34, y1: gy * .12 + .26}; pk.push({...b, v: mean(S, 'sal', b) + .4 * mean(S, 'pop', b) + .3 * mean(S, 'edge', b)}); }
    pk.sort((a, b) => b.v - a.v); const top = pk[0].v + 1e-6; const pick = []; for (const p of pk) if (pick.length < 3 && !pick.some(q => iou(p, q) > .1) && !dets.some(d => d.kind === 'life' && inside(d, [p.x0, p.y0, p.x1, p.y1]) > .3)) pick.push(p);
    for (const p of pick) heroes.push({...p, label: 'detail', kind: 'detail', w: .4, hero: .32 * p.v / top, conf: 1, sal: p.v});
  }
  if (scNet && gemOut && hints && !large) { await gemHunt(im, S, dets, heroes, minS); }
  if (scNet) { // a flat poster with a face on it is not a person, and a bare floor is not a subject
    const chk = heroes.filter(h => !h.scene && !h.gem && h.kind !== 'light').sort((a, b) => b.hero - a.hero).slice(0, 8), around = h => { const w = h.x1 - h.x0, q = h.y1 - h.y0, s = clamp(Math.max(w, q) * 1.35, .1, 1), x = clamp((h.x0 + h.x1) / 2 - s / 2, 0, 1 - s), y = clamp((h.y0 + h.y1) / 2 - s / 2, 0, 1 - s); return [x, y, x + s, y + s]; };
    (await worth(im, chk.map(around))).forEach((e, i) => { const h = chk[i], f = fake(e, h, S); h.e = e; h.hero *= f; h.fake = f < .3; if (h.parts) for (const p of h.parts) p.hero *= f; }); for (const h of heroes) if (h.gem != null && h.kind === 'life') { const f = fake(h.e, h, S); h.hero *= f; h.fake = f < .3; }
    { const q = S.co[0].p, out = q[2] + q[5] + q[6] + q[11] + q[8] + q[9]; if (out < .25 && heroes.some(h => h.scene)) for (let i = heroes.length - 1; i >= 0; i--) { const h = heroes[i]; if (h.kind === 'detail' && !h.sub) heroes.splice(i, 1); } } // indoors, an unnamed patch is just a patch
  }
  const star = f => heroes.reduce((m, h) => h.scene || h.fake || !f(h) || h.kind === 'light' || h.kind === 'nature' || h.kind === 'place' || h.blob || h.kind === 'detail' || atEdge(h) ? m : Math.max(m, h.hero), 0); S.star = star(() => 1); S.named = star(h => h.label !== 'subject'); // a clear subject beats a nice view of everything
  if (opt.dbg) console.log('star', S.star, heroes.map(h => h.label + ' ' + h.kind + ' ' + h.hero.toFixed(2)).join(', '));
  const all = candidates(heroes, S, minS).concat(scenes(heroes, minS, S)).map(c => judge(c, dets, S)).sort((a, b) => b.j - a.j), short = []; const perH = new Map();
  for (const c of all) { if (short.length >= (opt.n || 16)) break; if ((perH.get(c.h) || 0) >= (c.h.dp ? 5 : c.h.scene ? 2 : c.h.gem != null ? 4 : 6) || short.some(q => ov(q.r, c.r) > .8)) continue; perH.set(c.h, (perH.get(c.h) || 0) + 1); short.push(c); }
  const t2 = performance.now(), tv = await tasteMemo(im, short.map(c => c.r), S, dets, opt.ck && MEMO.get(opt.ck)), za = zs(tv.map(t => t.rank)), zb = zs(tv.map(t => t.nima));
  const ev = scNet ? await worth(im, short.map(c => c.r)) : null; short.forEach((c, i) => { c.nima = tv[i].nima; c.total = c.j + G.rank * za[i] + G.nima * zb[i]; if (ev) { c.e = ev[i]; c.total += (c.h.gem != null && c.h.kind === 'object' ? .3 : 1) * G.scn * clamp(ev[i].lo, -3.5, 3.5); c.total += gemBonus(c, ev[i], S, dets); if (c.h.fake) c.total -= 4; if (S.dp.v < .25 && c.h.kind !== 'life' && c.h.kind !== 'vehicle') c.total -= 3 * clamp((sum(ev[i].p, FLOOR) - .3) / .35, 0, 1); if (c.h.scene) c.total -= c.h.dp ? 3 * clamp((S.named - .4) / .4, 0, 1) : G.star * clamp((S.star - .3) / .5, 0, 1); if ((c.h.kind === 'detail' || c.h.blob) && c.h.label !== 'skyline shape') c.total -= 2.4 * clamp((1.2 - ev[i].lo) / 1.5, 0, 1); } }); short.sort((a, b) => b.total - a.total);
  if (!short.length) { const h = heroes[0] || dets.filter(d => d.kind !== 'clutter')[0] || {x0: .2, y0: .2, x1: .8, y1: .8, label: 'scene', kind: 'detail', hero: .1, conf: 1, w: .3}, q = [.02, .02, .98, .98]; short.push({r: q, s: .96, h, total: 0, nima: 0, w: {}, near: true}); }
  const picks = []; for (const c of short) if (picks.length < (S.gems ? 4 : 3) && !(picks.length > 1 && c.total < picks[0].total - 7) && !picks.some(q => ov(q.r, c.r) > .5 || (q.h === c.h && c.h.gem != null))) picks.push(c);
  const box = d => ({x0: d.x0, y0: d.y0, x1: d.x1, y1: d.y1, label: d.label, kind: d.kind, conf: d.conf});
  const shots = picks.map(c => ({r: c.r, score: c.total, nima: c.nima, w: c.w, hero: box(c.h), ...describe(c, dets, S, heroes), ...(c.near ? {tip: 'Fills the frame. Step back a little for breathing room.'} : {})})), b = picks[0];
  const seen = dets.filter(d => area(d) > .002).slice(0, 7).map(box); if (S.sun) seen.push({x0: S.sun.x - S.sun.r, y0: S.sun.y - S.sun.r, x1: S.sun.x + S.sun.r, y1: S.sun.y + S.sun.r, label: 'sun', kind: 'light', conf: 1});
  const out = b ? dets.filter(d => d !== b.h && !(b.h.parts || []).includes(d) && inside(d, b.r) < .5 && ((x, y) => x < b.r[0] || x > b.r[2] || y < b.r[1] || y > b.r[3])((d.x0 + d.x1) / 2, (d.y0 + d.y1) / 2) && area(d) > .004 && d.label !== b.h.label).sort((p, q) => area(q) - area(p)).slice(0, 4).map(d => ({...box(d), why: d.fake ? 'ad' : atEdge(d) ? d.label + ' cut by the edge' : d.label})) : [];
  return {shots, seen, out, dull: scNet ? dull(S, picks) : null, vp: S.dp && S.dp.v > .25 ? [S.dp.x, S.dp.y, S.dp.v] : null, hz: S.hz, sun: S.sun && {x: S.sun.x, y: S.sun.y, r: S.sun.r}, golden: S.golden, mean: S.mean, ms: {det: t1 - t0, search: t2 - t1, taste: performance.now() - t2, n: all.length}};
}

// ---------- the finish: read the photo, decide the grade
const GW = 96, [gc, gx] = mk(256, 256), qt = (a, f) => { const p = f * (a.length - 1), i = Math.floor(p); return a[i] + (a[Math.min(a.length - 1, i + 1)] - a[i]) * (p - i); };
async function grade(im) {
  const t0 = performance.now(), {clamp, step} = GRADE, A = 65536, x = new Float32Array(3 * A); gx.imageSmoothingQuality = 'high'; gx.drawImage(im, 0, 0, 256, 256); const p = gx.getImageData(0, 0, 256, 256).data; for (let i = 0, j = 0; i < A; i++, j += 4) { x[i] = p[j] / 255; x[A + i] = p[j + 1] / 255; x[2 * A + i] = p[j + 2] / 255; }
  let o = new Array(15).fill(0); const sm = new Float32Array(3 * 4096); for (let c = 0; c < 3; c++) for (let y = 0; y < 256; y++) for (let q = 0; q < 256; q++) sm[c * 4096 + (y >> 2) * 64 + (q >> 2)] += x[c * A + y * 256 + q] / 16;
  if (pro) { const L = new Float32Array(4096), me = [0, 0, 0], sd = [0, 0, 0]; let ch = 0; for (let i = 0; i < 4096; i++) { const r = sm[i], g = sm[4096 + i], b = sm[8192 + i]; L[i] = r * .2126 + g * .7152 + b * .0722; ch += (Math.max(r, g, b) - Math.min(r, g, b)) / 4096; me[0] += r / 4096; me[1] += g / 4096; me[2] += b / 4096; } for (let c = 0; c < 3; c++) { let v = 0; for (let i = 0; i < 4096; i++) v += (sm[c * 4096 + i] - me[c]) ** 2; sd[c] = Math.sqrt(v / 4095); } L.sort(); const s = new Float32Array([...[.01, .05, .2, .35, .5, .65, .8, .95, .99].map(f => qt(L, f)), ...me, ...sd, ch, 0, 0]), f = {x: new ort.Tensor('float32', x, [1, 3, 256, 256]), s: new ort.Tensor('float32', s, [1, 18])}, r = await pro.run(f); o = Array.from(r.o.data, v => Math.round(v * 1000) / 1000); free(f.x, f.s, r.o); }
  const dets = await detect(im, .25), S = analyse(im, dets), all = scNet ? (await worth(im, [[0, 0, 1, 1]]))[0] : null, place = all && all.p, sub = (place && warm(S, place), await subjects(im)), GH = Math.round(GW * im.height / im.width), f = GRADE.maker(o), q = [0, 0, 0], m = new Uint8Array(GW * GH), [c2, x2] = mk(GW, GH); x2.imageSmoothingQuality = 'high'; x2.drawImage(im, 0, 0, GW, GH); const d = x2.getImageData(0, 0, GW, GH).data, L = [], In = [], Out = []; let sat = 0, green = 0, blue = 0;
  for (let y = 0; y < GH; y++) for (let X = 0; X < GW; X++) { const i = y * GW + X, v = sub.m[Math.min(SM - 1, Math.floor((y + .5) / GH * SM)) * SM + Math.min(SM - 1, Math.floor((X + .5) / GW * SM))]; m[i] = Math.round(v * 255); f(d[i * 4] / 255, d[i * 4 + 1] / 255, d[i * 4 + 2] / 255, q); const l = q[0] * .2126 + q[1] * .7152 + q[2] * .0722, mx = Math.max(...q), mn = Math.min(...q); L.push(l); if (v > .6) In.push(l); else if (v < .15) Out.push(l); sat += (mx - mn) / (mx + .05); if (q[1] > q[0] * 1.06 && q[1] > q[2] * 1.15) green++; if (q[2] > q[0] * 1.12 && l > .25) blue++; }
  const n = L.length, asc = (a, b) => a - b; L.sort(asc); In.sort(asc); Out.sort(asc); sat /= n; green /= n; blue /= n; const med = qt(L, .5), p10 = qt(L, .1), p25 = qt(L, .25), p95 = qt(L, .95), hot = L.filter(v => v > .94).length / n, spread = p95 - qt(L, .05), cover = In.length / n, clear = cover > .02 && cover < .7 && Out.length > n * .15;
  const ppl = dets.filter(e => e.label === 'person' && e.conf > .3), pa = ppl.reduce((a, e) => Math.max(a, area(e)), 0), life = dets.filter(e => e.kind === 'life' && e.label !== 'person' && e.conf > .35 && area(e) > .04)[0], food = dets.filter(e => /pastry|cake|pizza|burger|sandwich|salad|sushi|taco|fruit|drink|coffee|food|pasta|donut|croissant|dessert|ice cream|strawberry|wine|cocktail/.test(e.label) && area(e) > .05)[0], night = med < .17, indoor = dets.some(e => INDOOR.test(e.label) && area(e) > .03), gold = !indoor && !night && (S.golden > .12 || !!(S.sun && S.sun.warm)) && !!(S.sky || S.hz || S.sun);
  const li = {sub: 0, sh: 0, hi: 0, bg: 0}, why = []; let Ls = 0, Lb = 0;
  if (clear) { Ls = qt(In, .5); Lb = qt(Out, .5); // only a subject that is dark against its own background gets lifted: the light is fixed, not the subject
    const gap = Lb - Ls; if (gap > .07 && Ls < .42) { const sil = Ls < .12 && (S.sun || gold) ? .25 : 1; li.sub = clamp(2.2 * Math.log2(Math.min(.42, Lb * .85) / Math.max(.05, Ls)) * .95, 0, pa > .02 ? 1.25 : 1.4) * step(.07, .2, gap) * sil; } if (li.sub < .1 && !night && Lb > .3 && cover > .04) li.bg = .12; }
  li.sh = clamp((.2 - p25) * 2.6, 0, .5) * (night ? .35 : 1) * (gold ? .7 : 1); li.hi = clamp((hot - .02) * 5, 0, .5);
  const busy = clamp((spread - .7) / .2, 0, 1) * .8 + .2 * (p10 < .03), vivid = clamp((sat - .42) / .2, 0, 1), st = {con: .16 * (1 - .8 * busy), vib: .24 * (1 - .8 * vivid)}; let kind = ''; const lamps = !night && !gold && !(S.sun) && pa < .06 && !food && !life && !!all && (all.lamp > (place[2] + place[5] + place[6] + place[11] > .5 ? .4 : -.9) || (all.lamp > -3.1 && S.dusk > .02 && place[2] + place[5] + place[6] + place[11] < .3));
  if (night) { kind = 'night'; Object.assign(st, {con: .16 * (1 - busy * .7) * clamp(p10 / .05, .15, 1), split: .4, sc: [-.02, .005, .04], hc: [.04, .015, -.02], hal: .14, vib: .14 * (1 - vivid)}); }
  else if (gold) { kind = 'golden'; Object.assign(st, {temp: .07, split: .55, sc: [-.015, 0, .035], hc: [.06, .025, -.045], glow: .1, vib: .22 * (1 - vivid * .8)}); }
  else if (lamps) { kind = 'lights'; li.mid = clamp((med - .24) * 2.6, 0, .95); li.hi = Math.max(li.hi, .1); li.sh = Math.min(li.sh, .15); li.sub = Math.min(li.sub, .6); Object.assign(st, {con: .34 * (1 - busy * .45), temp: -.1, split: .8, sc: [-.03, .004, .055], hc: [.035, .012, -.015], hal: .16, vib: .3 * (1 - vivid * .7), vig: .26}); }
  else if (pa > .06) { kind = 'portrait'; Object.assign(st, {con: .1 * (1 - busy), split: .4, sc: [.005, .005, .01], hc: [.035, .016, -.015], vib: .15 * (1 - vivid)}); }
  else if (food) { kind = 'food'; Object.assign(st, {temp: .04, vib: .2 * (1 - vivid * .8)}); }
  else if (green + blue > .3 && !indoor) { kind = 'landscape'; Object.assign(st, {con: .2 * (1 - busy * .7), vib: .32 * (1 - vivid * .8), split: .35, sc: [-.02, .008, .03], hc: [.03, .015, -.01]}); }
  if (clear && cover < .4 && !st.vig) st.vig = .09;
  for (const k in li) li[k] = Math.round(li[k] * 1000) / 1000; for (const k in st) if (typeof st[k] === 'number') st[k] = Math.round(st[k] * 1000) / 1000;
  // what actually changed, in plain words
  const L0 = []; for (let i = 0; i < 4096; i++) L0.push(sm[i] * .2126 + sm[4096 + i] * .7152 + sm[8192 + i] * .0722); L0.sort(asc); const dm = med - qt(L0, .5), g3 = f(.5, .5, .5, [0, 0, 0]), cast = g3[0] - g3[2], who = pa > .02 ? (ppl.length > 1 ? 'the people' : 'the person') : life ? 'the ' + life.label : 'the subject';
  if (li.sub > .15) why.push('Lit up ' + who); else if (dm > .05) why.push('Brightened'); else if (dm < -.05) why.push('Brought exposure down'); if (li.sh > .15 && why.length < 2) why.push('Opened the shadows'); if (li.hi > .12) why.push('Held the highlights'); if (Math.abs(cast) > .025) why.push(cast > 0 ? 'Warmed it' : 'Took out a warm cast'); if (kind) why.push({night: 'Night grade', lights: 'City light grade', golden: 'Golden grade', portrait: 'Portrait grade', food: 'Food grade', landscape: 'Landscape grade'}[kind]);
  const lk = 280 / Math.max(im.width, im.height), lw = Math.round(im.width * lk), lh = Math.round(im.height * lk), [, lx] = mk(lw, lh); lx.imageSmoothingQuality = 'high'; lx.drawImage(im, 0, 0, lw, lh); const lean = GRADE.lean(lx.getImageData(0, 0, lw, lh).data, lw, lh);
  let s = ''; for (const v of m) s += String.fromCharCode(v); return {lean, o, li, st, kind, why, w: GW, h: GH, m: btoa(s), dbg: {lamp: all ? all.lamp : 0, Ls, Lb, cover, med, p10, p25, hot, sat, spread, gold: S.golden, pa, ms: performance.now() - t0}};
}

importScripts('people.js', 'scene.js');
let queue = Promise.resolve();
onmessage = e => {
  const m = e.data;
  queue = queue.then(async () => {
    try {
      if (m.t === 'load') await load(m.small);
      else if (m.t === 'scan') { const r = await scan(m.im, m.opt || {}); m.im.close && m.im.close(); postMessage({t: 'res', id: m.id, r}); }
      else if (m.t === 'detect') { const r = await detect(m.im, m.conf); m.im.close && m.im.close(); postMessage({t: 'res', id: m.id, r}); }
      else if (m.t === 'grade') { const r = await grade(m.im); m.im.close && m.im.close(); postMessage({t: 'res', id: m.id, r}); }
      else if (m.t === 'people') postMessage({t: 'res', id: m.id, r: await loadPeople()});
      else if (m.t === 'coach' || m.t === 'spot' || m.t === 'faces' || m.t === 'bodies') { await loadPeople(); const r = await {coach, spot, faces, bodies}[m.t](m.im); m.im.close && m.im.close(); postMessage({t: 'res', id: m.id, r}); }
      else if (m.t === 'taste') { const S = analyse(m.im), d = await detect(m.im); postMessage({t: 'res', id: m.id, r: await taste(m.im, m.rects, S, d)}); }
    } catch (err) { postMessage({t: m.t === 'load' ? 'fail' : 'res', id: m.id, err: String(err && err.message || err)}); }
  });
};
