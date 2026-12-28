/* Thirds: scene tracker. Pins a target frame to the world by following small patches of the picture (pyramidal Lucas-Kanade + robust similarity fit). */
(function (G) {
'use strict';
const TW = 144, LV = 3, R = 4;
const mul = (A, B) => ({a: A.a * B.a - A.b * B.b, b: A.b * B.a + A.a * B.b, x: A.a * B.x - A.b * B.y + A.x, y: A.b * B.x + A.a * B.y + A.y});
const inv = T => { const d = T.a * T.a + T.b * T.b, a = T.a / d, b = -T.b / d; return {a, b, x: -(a * T.x - b * T.y), y: -(b * T.x + a * T.y)}; };
const app = (T, x, y) => [T.a * x - T.b * y + T.x, T.b * x + T.a * y + T.y], ID = () => ({a: 1, b: 0, x: 0, y: 0});
function pyr(rgba, w, h) {
  const g = new Float32Array(w * h); for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = rgba[j] * .3 + rgba[j + 1] * .59 + rgba[j + 2] * .11;
  const P = [{g, w, h}];
  for (let l = 1; l < LV; l++) { const p = P[l - 1], W = p.w >> 1, H = p.h >> 1, q = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * 2 * p.w + x * 2; q[y * W + x] = (p.g[i] + p.g[i + 1] + p.g[i + p.w] + p.g[i + p.w + 1]) / 4; } P.push({g: q, w: W, h: H}); }
  return P;
}
function samp(I, x, y) { const xi = x | 0, yi = y | 0; if (x < 0 || y < 0 || xi >= I.w - 1 || yi >= I.h - 1) return NaN; const u = x - xi, v = y - yi, i = yi * I.w + xi, g = I.g; return (g[i] * (1 - u) + g[i + 1] * u) * (1 - v) + (g[i + I.w] * (1 - u) + g[i + I.w + 1] * u) * v; }
function corners(I) {
  const {g, w, h} = I, out = [], cx = 8, cy = Math.round(8 * h / w), m = 7;
  for (let j = 0; j < cy; j++) for (let i = 0; i < cx; i++) {
    let b1 = 0, bx = 0, by = 0; const x0 = Math.max(m, i * w / cx | 0), x1 = Math.min(w - m, (i + 1) * w / cx | 0), y0 = Math.max(m, j * h / cy | 0), y1 = Math.min(h - m, (j + 1) * h / cy | 0);
    for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
      let a = 0, b = 0, c = 0; for (let v = -2; v <= 2; v++) for (let u = -2; u <= 2; u++) { const k = (y + v) * w + x + u, dx = g[k + 1] - g[k - 1], dy = g[k + w] - g[k - w]; a += dx * dx; b += dx * dy; c += dy * dy; }
      const e = (a + c) / 2 - Math.sqrt(((a - c) / 2) ** 2 + b * b); if (e > b1) { b1 = e; bx = x; by = y; }
    }
    if (b1 > 420) out.push([bx, by, b1]);
  }
  return out;
}
const N = (2 * R + 1) ** 2, rp = new Float32Array(N), rx = new Float32Array(N), ry = new Float32Array(N), cp = new Float32Array(N);
function lk(P, Q, px, py, T, cx, cy) { // follow the patch at (px,py) of P into Q, starting from where T predicts it
  let [qx, qy] = app(T, px - cx, py - cy); qx += cx; qy += cy; let err = 1e9;
  for (let l = LV - 1; l >= 0; l--) {
    const s = 1 / (1 << l), A = P[l], B = Q[l], X = (px + .5) * s - .5, Y = (py + .5) * s - .5; let ux = (qx + .5) * s - .5, uy = (qy + .5) * s - .5, k = 0, mr = 0, a = 0, b = 0, c = 0, ok = true;
    for (let v = -R; v <= R; v++) for (let u = -R; u <= R; u++, k++) { const z = samp(A, X + u, Y + v); rp[k] = z; mr += z; rx[k] = (samp(A, X + u + 1, Y + v) - samp(A, X + u - 1, Y + v)) / 2; ry[k] = (samp(A, X + u, Y + v + 1) - samp(A, X + u, Y + v - 1)) / 2; if (rx[k] !== rx[k] || ry[k] !== ry[k]) ok = false; else { a += rx[k] * rx[k]; b += rx[k] * ry[k]; c += ry[k] * ry[k]; } }
    if (!ok) { if (l) continue; return null; } mr /= N; const D = a * c - b * b; if (D < 1) { if (l) continue; return null; }
    for (let it = 0; it < 9; it++) {
      let mc = 0; k = 0; for (let v = -R; v <= R; v++) for (let u = -R; u <= R; u++, k++) { const z = samp(B, ux + T.a * u - T.b * v, uy + T.b * u + T.a * v); if (z !== z) return null; cp[k] = z; mc += z; } mc /= N;
      let e = 0, f = 0; err = 0; for (k = 0; k < N; k++) { const d = (cp[k] - mc) - (rp[k] - mr); e += d * rx[k]; f += d * ry[k]; err += Math.abs(d); } err /= N;
      const dx = -(c * e - b * f) / D, dy = -(a * f - b * e) / D; ux += T.a * dx - T.b * dy; uy += T.b * dx + T.a * dy; if (dx * dx + dy * dy < 4e-4) break;
    }
    qx = (ux + .5) / s - .5; qy = (uy + .5) / s - .5;
  }
  return err < 16 ? [qx, qy] : null;
}
function fit(M) { // least-squares similarity
  let sx = 0, sy = 0, tx = 0, ty = 0; const n = M.length; for (const m of M) { sx += m[0]; sy += m[1]; tx += m[2]; ty += m[3]; } sx /= n; sy /= n; tx /= n; ty /= n;
  let a = 0, b = 0, d = 0; for (const m of M) { const x = m[0] - sx, y = m[1] - sy, u = m[2] - tx, v = m[3] - ty; a += x * u + y * v; b += x * v - y * u; d += x * x + y * y; } a /= d + 1e-9; b /= d + 1e-9; return {a, b, x: tx - (a * sx - b * sy), y: ty - (b * sx + a * sy)};
}
function robust(M) {
  let best = [], th = 1.6; for (let it = 0; it < 50; it++) { const p = M[Math.random() * M.length | 0], q = M[Math.random() * M.length | 0]; if (p === q || Math.hypot(p[0] - q[0], p[1] - q[1]) < 12) continue; const T = fit([p, q]), s = Math.hypot(T.a, T.b); if (s < .4 || s > 2.5) continue; const I = M.filter(m => { const [x, y] = app(T, m[0], m[1]); return Math.hypot(x - m[2], y - m[3]) < th; }); if (I.length > best.length) best = I; }
  return best.length >= 5 ? {T: fit(best), n: best.length} : null;
}
class Tracker {
  constructor() { this.c = document.createElement('canvas'); this.x = this.c.getContext('2d', {willReadFrequently: true}); this.m = document.createElement('canvas'); this.mx = this.m.getContext('2d', {alpha: false}); this.on = false; }
  grab(src, sx, sy, sw, sh) { const w = TW, h = Math.round(TW * sh / sw / 4) * 4; if (this.c.width !== w || this.c.height !== h) { this.c.width = w; this.c.height = h; } const m = this.m; if (m.width !== w * 2 || m.height !== h * 2) { m.width = w * 2; m.height = h * 2; } this.mx.drawImage(src, sx, sy, sw, sh, 0, 0, w * 2, h * 2); this.x.drawImage(m, 0, 0, w, h); return pyr(this.x.getImageData(0, 0, w, h).data, w, h); }
  start(P) { this.prev = null; this.w = P[0].w; this.h = P[0].h; this.key = this.home = {P, pts: corners(P[0]), base: ID()}; this.T = ID(); this.V = ID(); this.lost = 0; this.on = true; this.q = 1; }
  try(P, T) { const K = this.key, cx = this.w / 2, cy = this.h / 2, M = []; let vis = 0; for (const p of K.pts) { const [x, y] = app(T, p[0] - cx, p[1] - cy); if (Math.abs(x) > cx - 6 || Math.abs(y) > cy - 6) continue; vis++; const r = lk(K.P, P, p[0], p[1], T, cx, cy); if (r) M.push([p[0] - cx, p[1] - cy, r[0] - cx, r[1] - cy]); } if (M.length < 6) return {n: 0, vis}; const f = robust(M); return f ? {...f, vis} : {n: 0, vis}; }
  /* jump: known lens change (scale about the centre) that may or may not have landed in this frame yet */
  step(P, jump) {
    if (!this.on) return null; const prev = this.prev; this.prev = P; this.before = prev || P; const rel = mul(this.T, inv(this.key.base)), pred = mul(this.V, rel); let jumped = false; if (jump) { const j = this.lens(P, jump); if (j) { this.rebase(P, j); return {ok: true, jumped: true}; } } let r = this.try(P, pred);
    if (r.n < 8 || r.n < r.vis * .5) { const r2 = this.try(P, rel); if (r2.n > r.n) r = r2; }
    if (r.n < 7) { const s = this.find(P); if (s) { const r4 = this.try(P, s); if (r4.n > r.n) r = r4; } }
    if (r.n < 7 && this.lost > 3 && this.key !== this.home) { const k = this.key; this.key = this.home; const s = this.find(P); if (s) r = this.try(P, s); if (r.n < 7) this.key = k; }
    if (r.n < 7) { this.lost++; this.q = 0; this.V = ID(); return {ok: false, jumped}; }
    this.lost = 0; this.q = r.n / Math.max(1, r.vis); const v = mul(r.T, inv(rel)); this.V = jumped ? ID() : {a: 1, b: 0, x: v.x * .7, y: v.y * .7}; this.T = mul(r.T, this.key.base);
    const sc = Math.hypot(r.T.a, r.T.b); if ((r.vis < this.key.pts.length * .55 || sc > 1.3 || sc < .77 || jumped) && this.q > .5) this.key = {P, pts: corners(P[0]), base: this.T};
    return {ok: true, jumped};
  }
  /* did the lens just change? Compare this frame with the last one, both as it was and magnified by the known factor */
  lens(P, k) {
    const A = this.before[1], B = P[1], w = B.w, h = B.h, cx = (w - 1) / 2, cy = (h - 1) / 2, zoomIn = k >= 1;
    const cc = (q, dx, dy) => { let n = 0, a = 0, b = 0, aa = 0, bb = 0, ab = 0; for (let y = 3; y < h - 3; y += 3) for (let x = 3; x < w - 3; x += 3) { const u = samp(A, (x - dx - cx) / q + cx, (y - dy - cy) / q + cy); if (u !== u) continue; const v = B.g[y * w + x]; n++; a += u; b += v; aa += u * u; bb += v * v; ab += u * v; } return n < 80 ? -1 : (ab - a * b / n) / Math.sqrt((aa - a * a / n) * (bb - b * b / n) + 1e-6); };
    const stay = cc(1, 0, 0); let best = -1, bx = 0, by = 0, R0 = Math.min(12, Math.ceil(3 * (zoomIn ? k : 1))); for (let dy = -R0; dy <= R0; dy += 2) for (let dx = -R0; dx <= R0; dx += 2) { const c = cc(k, dx, dy); if (c > best) { best = c; bx = dx; by = dy; } } for (let dy = by - 1; dy <= by + 1; dy++) for (let dx = bx - 1; dx <= bx + 1; dx++) { const c = cc(k, dx, dy); if (c > best) { best = c; bx = dx; by = dy; } }
    return best > .55 && best > stay + .03 ? {a: k, b: 0, x: bx * 2, y: by * 2} : null;
  }
  rebase(P, J) { this.T = mul(J, this.T); this.V = ID(); this.lost = 0; this.q = 1; this.key = this.home = {P, pts: corners(P[0]), base: this.T}; }
  find(P) { // re-find the scene after a fast swing: slide the coarse picture over the current key
    const A = this.key.P[LV - 1], B = P[LV - 1], w = A.w, h = A.h; let bs = .62, bt = null;
    for (let dy = -(h * .6 | 0); dy <= h * .6; dy += 2) for (let dx = -(w * .6 | 0); dx <= w * .6; dx += 2) { let n = 0, a = 0, b = 0, aa = 0, bb = 0, ab = 0; for (let y = Math.max(0, -dy); y < Math.min(h, h - dy); y += 2) for (let x = Math.max(0, -dx); x < Math.min(w, w - dx); x += 2) { const p = A.g[y * w + x], q = B.g[(y + dy) * w + x + dx]; n++; a += p; b += q; aa += p * p; bb += q * q; ab += p * q; } if (n < 60) continue; const c = (ab - a * b / n) / Math.sqrt((aa - a * a / n) * (bb - b * b / n) + 1e-6); if (c > bs) { bs = c; bt = {a: 1, b: 0, x: dx * 4, y: dy * 4}; } }
    return bt;
  }
  map(u, v) { const [x, y] = app(this.T, (u - .5) * this.w, (v - .5) * this.h); return [x / this.w + .5, y / this.h + .5]; } // key-frame position -> where it is now (0..1)
  get scale() { return Math.hypot(this.T.a, this.T.b); }
}
G.Tracker = Tracker;
})(window);
