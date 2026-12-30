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
    for (let b = 0; b < n; b++) { const v = Array.from(t.subarray(b * N, b * N + N)), m = Math.max(...v), p = v.map(q => Math.exp(q - m)), s = p.reduce((a, c) => a + c, 0), g = p.slice(0, NG).reduce((a, c) => a + c, 0) / s; out.push({lo: Math.log((g + .01) / (1.01 - g)), p: p.map(q => q / s), lamp: o.d ? o.d.data[b] : -9, ...gemRead(o.g, b, n)}); }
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
function scenes(heroes, minS, S) { // framings for scenes: the best coarse views nudged, and the vanishing point placed on purpose
  const floorS = S && S.gems ? .42 + .2 * plainness(S) : .42, out = [], add = (h, s, x, y) => { if (s < Math.max(minS, h.dp ? .3 : floorS) || s > .97) return; x = clamp(x, 0, 1 - s); y = clamp(y, 0, 1 - s); out.push({r: [x, y, x + s, y + s], s, h}); };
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
// ---------- hidden gems: small things worth a close-up that nobody noticed
let gemOut = false;
const GEMS = ['statue', 'ornament', 'ornament', 'figurine', 'plant', 'lamp', 'decoration', 'neon', 'vintage piece', 'animal', 'person', 'food', 'instrument', 'cozy corner', 'chandelier', 'table setting', 'plant', 'carving'], NGEM = GEMS.length;
function gemRead(g, b, n) { if (!g) return {gem: 0, gn: 0}; gemOut = true; const N = g.data.length / n, v = Array.from(g.data.subarray(b * N, b * N + N)), l = a => { const m = Math.max(...a); return m + Math.log(a.reduce((t, x) => t + Math.exp(x - m), 0)); }, A = v.slice(0, NGEM), B = v.slice(NGEM); return {gem: l(A) - l(B), gn: A.indexOf(Math.max(...A)), gb: B.indexOf(Math.max(...B))}; }
const around = (h, k, lo = .125) => { const w = h.x1 - h.x0, q = h.y1 - h.y0, s = clamp(Math.max(w, q) * k, lo, .96); return [clamp((h.x0 + h.x1) / 2 - s / 2, 0, 1 - s), clamp((h.y0 + h.y1) / 2 - s * .52, 0, 1 - s)].flatMap((v, i, a) => i ? [a[0], a[1], a[0] + s, a[1] + s] : []); };
const plainness = S => { const q = S.co[0].p; return (1 - clamp((q[2] + q[5] + q[6] + q[11] - .35) / .4, 0, 1)) * (1 - (S.dp && S.dp.v > .25 ? clamp(S.dp.v * 1.5, 0, 1) : 0)); }; // 1 = an ordinary place, 0 = a view, a building or a tunnel that is the photo itself
async function gemHunt(im, S, dets, heroes, minS) {
  const gmin = G.gmin + 3 * (1 - plainness(S));
  const P = [], put = b => { const w = b.x1 - b.x0, h = b.y1 - b.y0, m = Math.max(w, h); if (m < .05 || m > .5 || w < .02 || h < .02) return; const q = P.find(p => iou(p, b) > .55); if (q) { q.n++; if (b.sub) q.sub = true; return; } P.push({...b, n: 1}); };
  const raw = hints.map(b => { const [zx, zy, s] = b.z, cut = (b.x0 < .012 && zx > 0) || (b.y0 < .012 && zy > 0) || (b.x1 > .988 && zx + s < .999) || (b.y1 > .988 && zy + s < .999); return cut ? null : {...b, x0: zx + b.x0 * s, x1: zx + b.x1 * s, y0: zy + b.y0 * s, y1: zy + b.y1 * s}; }).filter(Boolean).sort((a, b) => b.c - a.c);
  for (const t of [[0, 0, .55], [.45, 0, .55], [0, .45, .55], [.45, .45, .55]].slice(0, G.gsod)) for (const c of (await subjects(im, t)).list) { if ((c.x0 < .015 && t[0]) || (c.y0 < .015 && t[1]) || (c.x1 > .985 && !t[0]) || (c.y1 > .985 && !t[1])) continue; put({x0: t[0] + c.x0 * t[2], x1: t[0] + c.x1 * t[2], y0: t[1] + c.y0 * t[2], y1: t[1] + c.y1 * t[2], c: c.v * .5, sub: true, label: '', lk: ''}); }
  for (const b of raw) { if (P.length >= G.gmax) break; put(b); }
  for (const c of S.sub.list) if (c.v > .6 && Math.max(c.x1 - c.x0, c.y1 - c.y0) < .85 && !P.some(p => iou(p, c) > .6)) P.push({x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1, c: c.v, sub: true, main: true, label: '', n: 1});
  const own = P.length; for (let i = 0; i < own; i++) { // pieces of one thing, or a row of small ones: a chandelier, figures on a shelf
    const a = P[i]; if (a.m) continue; const g = [a]; let b = {x0: a.x0, y0: a.y0, x1: a.x1, y1: a.y1}; for (let grew = true; grew;) { grew = false; for (const c of P.slice(0, own)) { if (g.includes(c) || (c.label && a.label && c.label !== a.label)) continue; const z = Math.max(c.x1 - c.x0, c.y1 - c.y0), y = Math.max(a.x1 - a.x0, a.y1 - a.y0), gx = Math.max(b.x0, c.x0) - Math.min(b.x1, c.x1), gy = Math.max(b.y0, c.y0) - Math.min(b.y1, c.y1); if (z > y * 1.8 || y > z * 1.8 || gx > .45 * y || gy > .45 * y) continue; const u = {x0: Math.min(b.x0, c.x0), y0: Math.min(b.y0, c.y0), x1: Math.max(b.x1, c.x1), y1: Math.max(b.y1, c.y1)}; if (Math.max(u.x1 - u.x0, u.y1 - u.y0) > .42) continue; g.push(c); b = u; grew = true; } }
    if (g.length > 1) { g.forEach(c => c.m = true); if (!P.some(p => iou(p, b) > .7)) P.push({...b, c: a.c, label: a.label && g.every(c => c.label === a.label) ? a.label : '', n: g.length, set: g}); } }
  if (!P.length) return; const R = P.map(p => around(p, 1.45, Math.max(.125, minS))), E = await worth(im, R);
  P.forEach((p, i) => { p.e = E[i]; p.g = Math.min(9, E[i].gem) + 1.3 * clamp(Math.log2(Math.max(p.x1 - p.x0, p.y1 - p.y0) / .16), -1, 1) - (sum(E[i].p, AD) > .45 ? 6 : 0) - (atEdge(p) ? 1.1 : 0) - (p.main ? 9 * Math.max(0, Math.max(p.x1 - p.x0, p.y1 - p.y0) - .62) : 0) - (!p.main && dets.some(d => /life|vehicle/.test(d.kind) && !d.fake && d.conf > .4 && area(d) > area(p) * 1.8 && inside(p, [d.x0, d.y0, d.x1, d.y1]) > .8) ? 4 : 0) - (/window|door|chair|table|cupboard|screen|TV|laptop|book$/.test(p.label) && !p.main ? 3 : 0) - (p.label === 'picture' ? 1 : 0) - 2.4 * clamp((.1 - Math.max(p.x1 - p.x0, p.y1 - p.y0)) / .05, 0, 1); }); for (const p of P) if (p.set) p.g = Math.max(p.g, p.set.reduce((m, c) => Math.max(m, c.g), -9) - (p.set.length > 2 ? 1 : 2)); P.sort((a, b) => b.g - a.g); const keep = [];
  for (const p of P) { if (keep.length >= 5 || p.g < gmin) break; if (!keep.some(k => iou(k, p) > .3 || inside(p, [k.x0, k.y0, k.x1, k.y1]) > .75)) keep.push(p); }
  for (const p of P) { const big = P.find(b => b !== p && !atEdge(b) && inside(p, [b.x0, b.y0, b.x1, b.y1]) > .85 && area(b) > area(p) * 1.5 && area(b) < area(p) * 9 && Math.max(b.x1 - b.x0, b.y1 - b.y0) < (b.main ? .85 : .62) && b.g > p.g - G.gpar && b.g > G.gmin - 1); if (big) p.of = big; }
  for (const p of P) for (let b = p.of, k = 0; b && k < 4; b = b.of, k++) b.g2 = Math.max(b.g2 == null ? b.g : b.g2, p.g - .6); for (const p of P) if (p.g2 != null) p.g = p.g2;
  if (S.dbg) console.log('gems', P.slice(0, 14).map(p => `${p.label}${p.set ? '*' : ''} ${p.g.toFixed(1)} [${[p.x0, p.y0, p.x1, p.y1].map(v => v.toFixed(2))}]${p.of ? ' of' : ''}`).join(' | '));
  S.gems = P; const all = keep.map(p => { while (p.of && p.of.g > p.g - G.gpar) p = p.of; return p; }).filter((p, i, a) => a.indexOf(p) === i); for (const p of all) { const v = clamp((p.g - gmin) / 8, 0, 1), old = heroes.find(h => !h.scene && !h.group && h.kind !== 'light' && iou(h, p) > .5), hero = G.ghero * (.55 + .45 * v); if (old) { old.gem = p.g; if (old.kind === 'object' && old.conf < .5 || old.kind === 'subject') { old.label = 'hidden gem'; old.kind = 'object'; old.found = true; } old.hero = Math.max(old.hero, hero); old.e = p.e; } else { const d = dets.find(d => iou(d, p) > .5 && d.kind !== 'clutter'); heroes.push({x0: p.x0, y0: p.y0, x1: p.x1, y1: p.y1, label: d && d.conf > .5 ? d.label : 'hidden gem', kind: 'object', w: .9, conf: 1, hero, gem: p.g, e: p.e, found: true}); } }
}
function gemBonus(c, e, S, dets) { // reward a close-up that is good in itself, and stop settling for "everything" when there is something to zoom into
  if (!S.gems) return 0; const top = Math.max(-9, ...S.gems.map(p => p.g)), plain = plainness(S), wide = c.h.scene ? 1 : clamp((c.s - .45) / .3, 0, 1), real = c.h.gem != null || c.h.kind === 'life' || c.h.kind === 'vehicle';
  let cut = 0; if (!c.h.scene && c.s < .6) for (const p of S.gems) { if (p.g < 0 || p.g < top - 5 || p === c.h) continue; const k = inside(p, c.r); if (k > .12 && k < .92) cut = Math.max(cut, Math.min(1, (1 - k) * 2.5) * Math.min(1, Math.sqrt(area(p)) / c.s * 1.6)); }
  if (!c.h.scene) for (const p of S.gems) if (p.main && p !== c.h && area(p) < area(c.h) * 3.2 && inside(c.h, [p.x0, p.y0, p.x1, p.y1]) > .7) { const k = inside(p, c.r); if (k < .94) cut = Math.max(cut, Math.min(1.6, (1 - k) * 6)); }
  if (!c.h.scene) for (const d of dets) { if (!/life|vehicle/.test(d.kind) || d.conf < (d.kind === 'life' ? .3 : .45) || d.fake || d === c.h) continue; const k = inside(d, c.r); if (k > .15 && k < .96) cut = Math.max(cut, Math.min(1.3, (1 - k) * 4) * Math.min(1, Math.sqrt(area(d)) / c.s * 2.5)); }
  const ad = c.h.scene ? 0 : clamp((sum(e.p, AD) - .3) / .3, 0, 1); const weak = c.h.gem != null && c.h.kind === 'object' ? clamp(1 - (e.gem + c.h.gem) / 2, 0, 4) * 1.1 : 0; // the framed shot has to hold up, not just the thing in it
  return -weak - 4 * ad - G.gcut * cut - (c.h.gem != null ? G.gtight * clamp((.2 - c.s) / .06, 0, 1) : 0) + G.gemw * clamp(c.h.gem != null ? .4 * Math.max(-4, e.gem) + .6 * c.h.gem : e.gem, -6, 8) * (c.h.scene ? 0 : 1) * (.35 + .65 * plain) - G.gwide * plain * wide * clamp((top + 1) / 2.5, 0, 1) * (real && c.h.kind !== 'object' ? .4 : 1);
}
