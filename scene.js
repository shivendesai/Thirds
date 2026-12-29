/* Thirds: is this place worth a photo, and which part of it? A small network trained on 32,000 framings of real places. */
'use strict';
const SR = 192, SB = 4, [scC, scX] = mk(SR, SR), scBuf = new Float32Array(SB * 3 * SR * SR), NG = 13;
let scNet = null; // scNet(crops) -> how close each framing is to 13 kinds of good photo and 15 kinds of dud
const GOODS = ['tunnel', 'tracks into the distance', 'city in the distance', 'street lights', 'leading lines', 'view', 'building', 'person', 'animal', 'object', 'interior', 'sky', 'scene'];
async function worth(im, rects) {
  const A = SR * SR, out = [];
  for (let k = 0; k < rects.length; k += SB) {
    const R = rects.slice(k, k + SB), n = R.length;
    R.forEach((r, b) => { scX.imageSmoothingQuality = 'high'; scX.drawImage(im, r[0] * im.width, r[1] * im.height, (r[2] - r[0]) * im.width, (r[3] - r[1]) * im.height, 0, 0, SR, SR); const p = scX.getImageData(0, 0, SR, SR).data, o = b * 3 * A; for (let i = 0, j = 0; i < A; i++, j += 4) { scBuf[o + i] = (p[j] / 255 - .485) / .229; scBuf[o + A + i] = (p[j + 1] / 255 - .456) / .224; scBuf[o + 2 * A + i] = (p[j + 2] / 255 - .406) / .225; } });
    const inp = new ort.Tensor('float32', scBuf.subarray(0, n * 3 * A), [n, 3, SR, SR]), o = await scNet.run({x: inp}), t = o.t.data, N = t.length / n;
    for (let b = 0; b < n; b++) { const v = Array.from(t.subarray(b * N, b * N + N)), m = Math.max(...v), p = v.map(q => Math.exp(q - m)), s = p.reduce((a, c) => a + c, 0), g = p.slice(0, NG).reduce((a, c) => a + c, 0) / s; out.push({lo: Math.log((g + .01) / (1.01 - g)), p: p.map(q => q / s), lamp: o.d ? o.d.data[b] : -9}); }
    free(inp, ...Object.values(o));
  }
  return out;
}
const COARSE = (() => { const o = []; for (const [s, nx, ny] of [[.94, 1, 1], [.7, 2, 2], [.5, 3, 3], [.36, 3, 3]]) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const x = nx > 1 ? i * (1 - s) / (nx - 1) : (1 - s) / 2, y = ny > 1 ? j * (1 - s) / (ny - 1) : (1 - s) / 2; o.push([x, y, x + s, y + s]); } o.push([.15, .15, .85, .85]); return o; })();
const [dpc, dpx] = mk(240, 320);
function depthOf(im) { // edges that all run to one point
  const w = 240, h = Math.round(240 * im.height / im.width); dpc.width = w; dpc.height = h; dpx.imageSmoothingQuality = 'high'; dpx.drawImage(im, 0, 0, w, h); const p = dpx.getImageData(0, 0, w, h).data, a = new Float32Array(w * h), b = new Float32Array(w * h);
  for (let i = 0, j = 0; i < a.length; i++, j += 4) a[i] = p[j] * .299 + p[j + 1] * .587 + p[j + 2] * .114;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) s += a[Math.min(h - 1, Math.max(0, y + v)) * w + Math.min(w - 1, Math.max(0, x + u))] * (u && v ? 1 : u || v ? 2 : 4); b[y * w + x] = s / 16; }
  const d = DEPTH.find(b, w, h); delete d.S; return d;
}
// ---------- the scene itself as the subject
const AD = [13, 14, 15], FLOOR = [16, 17, 24, 26, 27], sum = (p, ix) => ix.reduce((a, i) => a + p[i], 0);
const fake = (e, h, S) => { const ad = sum(e.p, AD), fl = sum(e.p, FLOOR); if (h.kind === 'life') return ad > .45 && ad > e.p[7] + e.p[8] ? .12 : 1; if (h.blob || h.kind === 'detail') { const q = S.co[0].p, out = q[2] + q[5] + q[6] + q[11] + q[8] + q[9]; return (.25 + .75 * Math.min(1, out * 1.6)) * clamp(.75 + .2 * e.lo, .25, 1) * (1 - .85 * Math.min(1, Math.max(0, (ad + fl + e.p[18] - .25) / .4))); } if (h.sub) return (S.dp && S.dp.v > .25 && h.label === 'subject' ? .3 : 1) * (1 - .85 * Math.min(1, Math.max(0, (ad + fl + e.p[18] - .25) / .4))); return 1 - .6 * Math.min(1, Math.max(0, (ad + fl - .4) / .4)); };
function sceneHeroes(S, minS, dets) {
  const out = [], D = S.dp, pick = [], o = COARSE.map((r, i) => ({r, e: S.co[i]})).filter(q => q.r[2] - q.r[0] >= Math.max(minS - .02, .45)).sort((a, b) => b.e.lo - a.e.lo);
  if (D && D.v > .2) { const near = S.co.filter((e, i) => COARSE[i][0] < D.x && COARSE[i][2] > D.x && COARSE[i][1] < D.y && COARSE[i][3] > D.y).reduce((m, e) => Math.max(m, e.lo), -5); out.push({x0: D.x - .03, x1: D.x + .03, y0: D.y - .03, y1: D.y + .03, label: 'depth', kind: 'scene', scene: true, dp: D, w: 1, conf: 1, hero: G.deepv * (.55 + .45 * D.v) * (.6 + .4 * clamp((near + 2) / 4, 0, 1))}); }
  for (const q of o) { if (pick.length >= 5 || (pick.length && q.e.lo < -.5)) break; if (!pick.some(p => ov(p.r, q.r) > .45)) pick.push(q); }
  for (const q of pick) { const [a, b, c, d] = q.r; out.push({x0: a + .3 * (c - a), x1: c - .3 * (c - a), y0: b + .3 * (d - b), y1: d - .3 * (d - b), base: q.r, e: q.e, label: 'scene', kind: 'scene', scene: true, w: .8, conf: 1, hero: G.scene * clamp(.55 + .15 * q.e.lo, .3, 1)}); }
  return out;
}
function scenes(heroes, minS) { // framings for scenes: the best coarse views nudged, and the vanishing point placed on purpose
  const out = [], add = (h, s, x, y) => { if (s < Math.max(minS, h.dp ? .3 : .42) || s > .97) return; x = clamp(x, 0, 1 - s); y = clamp(y, 0, 1 - s); out.push({r: [x, y, x + s, y + s], s, h}); };
  for (const h of heroes) if (h.dp) { for (const s of [.94, .82, .7, .6, .5, .42, .34]) for (const tx of [1 / 3, .5, 2 / 3]) for (const ty of [1 / 3, .42, .5, .6]) add(h, s, h.dp.x - tx * s, h.dp.y - ty * s); }
    else if (h.scene) { const [a, b, c] = h.base, s0 = c - a, mx = a + s0 / 2, my = b + s0 / 2; for (const k of [1, .84, 1.18]) for (const dx of [-.12, 0, .12]) for (const dy of [-.12, 0, .12]) { const s = Math.min(.96, s0 * k); add(h, s, mx + dx * s - s / 2, my + dy * s - s / 2); } }
  return out;
}
function describeScene(c, S) {
  const h = c.h, p = (c.e || h.e || {p: []}).p, D = S.dp, g = p.slice(0, NG), top = g.indexOf(Math.max(...g)), inF = D && D.v > .25 && D.x > c.r[0] && D.x < c.r[2] && D.y > c.r[1] && D.y < c.r[3], fx = inF ? (D.x - c.r[0]) / c.s : .5, fy = inF ? (D.y - c.r[1]) / c.s : .5, why = [], tips = [];
  let label = GOODS[top] || 'scene'; if (inF && /person|animal|object|interior|scene|view|building/.test(label)) label = 'lines into the distance'; else if (/person|animal|object/.test(label)) label = 'scene'; if (!inF && label === 'leading lines') label = 'architecture';
  if (inF) why.push({k: 'depth', x: fx, y: fy, text: Math.abs(fx - .5) < .09 ? 'lines meet in the middle' : Math.min(Math.abs(fx - 1 / 3), Math.abs(fx - 2 / 3)) < .08 ? 'lines meet on the third' : 'lines pull you in'}); else why.push({k: 'hero', x: .5, y: .45, text: 'best part of the scene'});
  if (inF) tips.push(Math.abs(fx - .5) < .09 ? 'Keep the lines even on both sides.' : 'Let the lines lead into the distance.'); else tips.push('Hold it level and let the light do the work.'); if (D && D.v > .4 && (D.x < .1 || D.x > .9)) tips.unshift(`Turn a little ${D.x < .5 ? 'left' : 'right'} and find again: the lines meet just there.`); else if (S.mean < .22) tips.unshift('Low light, hold steady.');
  return {label, why, tip: tips[0]};
}
function dull(S, picks) { // nothing here is worth much: say so, and point at the way out if there is one
  const c = picks[0], real = c && !c.h.fake && (c.h.kind === 'life' || c.h.kind === 'light' || (c.h.hero > .5 && !c.h.scene)), best = real ? 9 : Math.max(...picks.map(c => c.e ? c.e.lo : 0)); return {best, top: real || !c || !c.e || c.h.dp ? 0 : c.e.lo, where: S.dp && S.dp.v > .25 ? (S.dp.x < .33 ? 'left' : S.dp.x > .67 ? 'right' : '') : ''};
}
function warm(S, p) { // warm colour only counts as golden hour when the place itself is open to the sky: not for lamps, wood, paint or a yellow bus
  const open = p[2] + p[5] + p[6] + p[11], subj = p[7] + p[8] + p[9] + p[12], built = p[0] + p[1] + p[3] + p[4] + p[10];
  if (S.golden && !(open > .3 && (S.sun || S.gsky > .1)) && !(subj > .35 && S.sun && S.gsky > .1)) { S.golden = 0; S.gold = new Float64Array(S.gold.length); }
  if (S.sun && built > .5 && open < .3) S.sun = null;
}
