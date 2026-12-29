/* Thirds: reading people. Bodies (17 joints), faces and eyes, plus where in the scene a person would look best. Runs inside the worker. */
'use strict';
let bodyM = null, faceM = null, eyeM = null, pplOk = false; const PW = 320, PH = 416;
const [bc, bx] = mk(PW, PH), bbuf = new Float32Array(3 * PW * PH), [fc, fx] = mk(192, 192), fbuf = new Float32Array(192 * 192 * 3), [ec, ex] = mk(64, 64), ebuf = new Float32Array(64 * 64 * 3);
async function loadPeople() {
  if (pplOk) return true; const O = {executionProviders: ['wasm'], graphOptimizationLevel: 'all', enableCpuMemArena: false}, open = async u => ort.InferenceSession.create(await fetchBuf(u, () => {}), O);
  bodyM = bodyM || await open('people.onnx'); faceM = faceM || await open('face.onnx'); eyeM = eyeM || await open('eyes.onnx'); await bodies(mk(64, 64)[0]); pplOk = true; return true;
}
async function bodies(im, conf = .35) { // joints: 0 nose, 1/2 eyes, 3/4 ears, 5/6 shoulders, 7/8 elbows, 9/10 wrists, 11/12 hips, 13/14 knees, 15/16 ankles; odd = their left
  const k = Math.min(PW / im.width, PH / im.height), w = Math.round(im.width * k), h = Math.round(im.height * k), A = PW * PH; bx.fillStyle = '#727272'; bx.fillRect(0, 0, PW, PH); bx.imageSmoothingQuality = 'high'; bx.drawImage(im, 0, 0, w, h); const p = bx.getImageData(0, 0, PW, PH).data; for (let i = 0, j = 0; i < A; i++, j += 4) { bbuf[i] = p[j] / 255; bbuf[i + A] = p[j + 1] / 255; bbuf[i + 2 * A] = p[j + 2] / 255; }
  const inp = new ort.Tensor('float32', bbuf, [1, 3, PH, PW]), o = await bodyM.run({images: inp}), D = o.output0.data, N = o.output0.dims[2], c = [];
  for (let a = 0; a < N; a++) { const s = D[4 * N + a]; if (s < conf) continue; const cx = D[a], cy = D[N + a], bw = D[2 * N + a], bh = D[3 * N + a], kp = []; for (let q = 0; q < 17; q++) kp.push([D[(5 + q * 3) * N + a] / w, D[(6 + q * 3) * N + a] / h, D[(7 + q * 3) * N + a]]); c.push({x0: (cx - bw / 2) / w, y0: (cy - bh / 2) / h, x1: (cx + bw / 2) / w, y1: (cy + bh / 2) / h, c: s, k: kp}); }
  free(inp, ...Object.values(o)); c.sort((a, b) => b.c - a.c); const keep = []; for (const d of c) if (!keep.some(e => iou(e, d) > .6)) keep.push(d); return keep.slice(0, 12);
}
function square(cx2, im, x, y, s, a, n) { const X = cx2; X.setTransform(1, 0, 0, 1, 0, 0); X.fillStyle = '#727272'; X.fillRect(0, 0, n, n); X.translate(n / 2, n / 2); X.rotate(-a); X.scale(n / s, n / s); X.translate(-x, -y); X.imageSmoothingQuality = 'high'; X.drawImage(im, 0, 0); X.setTransform(1, 0, 0, 1, 0, 0); return X.getImageData(0, 0, n, n).data; }
async function oneFace(im, k) { // eyes open, smile and which way they're looking, for one person
  const P = i => [k[i][0] * im.width, k[i][1] * im.height], e0 = P(1), e1 = P(2), n = P(0), d = Math.hypot(e0[0] - e1[0], e0[1] - e1[1]); if (Math.min(k[0][2], k[1][2], k[2][2]) < .5 || d < 9) return null;
  const mx = (e0[0] + e1[0]) / 2, my = (e0[1] + e1[1]) / 2, a = Math.atan2(e0[1] - e1[1], e0[0] - e1[0]); let head = d * 2.4; if (k[3][2] > .5 && k[4][2] > .5) head = Math.max(head, Math.hypot(P(3)[0] - P(4)[0], P(3)[1] - P(4)[1]) * 1.25);
  const cx = mx - (mx - n[0]) * .55, cy = my - (my - n[1]) * .55, s = head * 1.55, p = square(fx, im, cx, cy, s, a, 192); for (let i = 0, j = 0; j < p.length; j += 4) { fbuf[i++] = p[j] / 255; fbuf[i++] = p[j + 1] / 255; fbuf[i++] = p[j + 2] / 255; }
  const t = new ort.Tensor('float32', fbuf, [1, 192, 192, 3]), o = await faceM.run({input_1: t}), L = Float32Array.from(o.conv2d_21.data), ok = o.conv2d_31.data[0]; free(t, ...Object.values(o)); if (ok < 0) return null;
  const at = i => [L[i * 3], L[i * 3 + 1]], ca = Math.cos(a), sa = Math.sin(a), back = q => { const u = (q[0] - 96) * s / 192, v = (q[1] - 96) * s / 192; return [cx + ca * u - sa * v, cy + sa * u + ca * v]; }, dist = (p1, p2) => Math.hypot(p1[0] - p2[0], p1[1] - p2[1]), open = [];
  for (const [i, j, right] of [[33, 133, true], [362, 263, false]]) { const q0 = back(at(i)), q1 = back(at(j)), w = dist(q0, q1), b = Math.atan2(q1[1] - q0[1], q1[0] - q0[0]), r = square(ex, im, (q0[0] + q1[0]) / 2, (q0[1] + q1[1]) / 2, Math.max(4, w * 2.3), b, 64); for (let y = 0, m = 0; y < 64; y++) for (let x = 0; x < 64; x++) { const g = (y * 64 + (right ? 63 - x : x)) * 4; ebuf[m++] = r[g] / 255; ebuf[m++] = r[g + 1] / 255; ebuf[m++] = r[g + 2] / 255; }
    const t2 = new ort.Tensor('float32', ebuf, [1, 64, 64, 3]), z = await eyeM.run({input_1: t2}), C = z.output_eyes_contours_and_brows.data; let v = 0; for (let g = 1; g < 8; g++) v += C[g * 3 + 1] - C[(8 + g) * 3 + 1]; open.push(v / 7 / Math.hypot(C[0] - C[24], C[1] - C[25])); free(t2, ...Object.values(z)); }
  const eo = dist(at(33), at(263)), smile = dist(at(61), at(291)) / eo + ((at(13)[1] + at(14)[1]) / 2 - (at(61)[1] + at(291)[1]) / 2) / eo * 1.5, nx = at(1)[0], l = Math.abs(nx - at(234)[0]), r2 = Math.abs(at(454)[0] - nx); return {x: mx / im.width, y: my / im.height, d: d / im.width, px: d, open: (open[0] + open[1]) / 2, smile, yaw: (l - r2) / (l + r2 + 1e-6)};
}
async function faces(im) { const B = (await bodies(im, .4)).map(b => ({b, d: Math.abs(b.k[1][0] - b.k[2][0])})).sort((p, q) => q.d - p.d).slice(0, 6), o = []; for (const {b} of B) { const f = await oneFace(im, b.k); if (f) o.push(f); } return o; }
const [sc2, sx2] = mk(96, 128);
function luma(im) { sx2.drawImage(im, 0, 0, 96, 128); const p = sx2.getImageData(0, 0, 96, 128).data, L = new Float32Array(96 * 128); for (let i = 0, j = 0; i < L.length; i++, j += 4) L[i] = (p[j] * .2126 + p[j + 1] * .7152 + p[j + 2] * .0722) / 255; return L; }
async function coach(im) { // people plus how the light falls on the main one
  const P = await bodies(im); if (!P.length) return {P}; const m = P.reduce((a, b) => (b.y1 - b.y0) * b.c > (a.y1 - a.y0) * a.c ? b : a), k = m.k; let lt = null;
  if (Math.min(k[0][2], k[1][2], k[2][2]) > .6) { const w = im.width, h = im.height, d = Math.abs(k[1][0] - k[2][0]) * w; if (d > 7) { const s = Math.round(d * 2.2), p = square(fx, im, k[0][0] * w, k[0][1] * h, s, 0, 192), side = (u, v) => { let t = 0, n = 0; for (let y = 62; y < 122; y += 3) for (let x = u; x < v; x += 3) { const j = (y * 192 + x) * 4; t += p[j] * .2126 + p[j + 1] * .7152 + p[j + 2] * .0722; n++; } return t / n / 255; }; const L = luma(im).slice().sort(); lt = {l: side(52, 88), r: side(104, 140), bg: L[Math.floor(L.length * .7)]}; } }
  return {P, lt};
}
const POLE = /tree|street light|traffic|flag|tower|sign|lamp|pole|billboard|umbrella|plant/i;
async function spot(im) { // which third of the frame suits a person, judged by what would be behind them
  const P = await bodies(im), D = await detect(im, .2), L = luma(im), E = new Float32Array(96), w = 96, h = 128, hit = (x, y) => P.some(p => x > p.x0 - .02 && x < p.x1 + .02 && y > p.y0 - .02 && y < p.y1 + .02); let tot = 0, n = 0; const N = new Float32Array(96);
  for (let y = 14; y < 118; y++) for (let x = 1; x < w - 1; x++) { if (hit(x / w, y / h)) continue; const i = y * w + x, g = Math.min(.25, Math.abs(L[i + 1] - L[i - 1]) + Math.abs(L[i + w] - L[i - w])); E[x] += g; N[x]++; tot += g; n++; }
  const mean = tot / Math.max(1, n), H = D.filter(d => d.label !== 'person' && d.kind !== 'part' && area(d) > .02 && area(d) < .5), now = P.length ? P.reduce((a, b) => (b.y1 - b.y0) > (a.y1 - a.y0) ? b : a) : null, out = [];
  for (const x of [1 / 3, 2 / 3, .5]) { let e = 0, m = 0; for (let i = Math.round((x - .13) * w); i < (x + .13) * w; i++) if (N[i] > 20) { e += E[i] / N[i]; m++; } let c = m ? e / m / (mean + 1e-4) * .5 : .5, view = null; for (const d of H) { const o = Math.max(0, Math.min(d.x1, x + .13) - Math.max(d.x0, x - .13)) / .26; c += o * Math.min(.5, area(d) * 3); if (o < .25 && (!view || area(d) > area(view)) && d.conf > .35) view = d; } if (x === .5) c += .12; if (now) c += Math.abs((now.x0 + now.x1) / 2 - x) * .25; out.push({x, c, view: view ? view.label : ''}); }
  out.sort((a, b) => a.c - b.c); let pole = ''; if (now) { const hx = now.k[0][0], hy = now.y0; for (const d of D) if (POLE.test(d.label) && d.x0 < hx + .02 && d.x1 > hx - .02 && d.x1 - d.x0 < .22 && d.y0 < hy - .08 && d.y1 > hy - .04) { pole = d.label; break; } } return {spots: out, pole};
}
