/* Thirds: draws a person as one clean outline from joints. Used to show where to stand and to copy a pose. */
(function (G) {
'use strict';
let off = null;
const STAND = [[.01, -.41], [.025, -.425], [-.005, -.425], [0, 0], [0, 0], [.085, -.28], [-.085, -.28], [.15, -.15], [-.12, -.14], [.07, -.02], [-.11, 0], [.055, 0], [-.055, 0], [.1, .22], [-.04, .23], [.13, .45], [-.05, .46]]; // body heights, hips at 0,0
function body(x, P, u, extra) { // P: 17 points in px (null = not there), u: torso length in px
  const L = (a, b, w) => { if (!P[a] || !P[b]) return; x.lineWidth = w * u + extra; x.beginPath(); x.moveTo(...P[a]); x.lineTo(...P[b]); x.stroke(); }; x.lineCap = x.lineJoin = 'round';
  L(11, 13, .3); L(12, 14, .3); L(13, 15, .21); L(14, 16, .21); for (const f of [15, 16]) if (P[f]) { x.lineWidth = .17 * u + extra; x.beginPath(); x.moveTo(...P[f]); x.lineTo(P[f][0] + (f === 15 ? .1 : -.1) * u, P[f][1] + .07 * u); x.stroke(); }
  const S = [P[5], P[6]], H = [P[11], P[12]]; if (S[0] && S[1]) { const h = H[0] && H[1] ? H : S.map(p => [p[0], p[1] + u]); x.lineWidth = .24 * u + extra; x.beginPath(); x.moveTo(...S[0]); x.lineTo(...S[1]); x.lineTo(...h[1]); x.lineTo(...h[0]); x.closePath(); x.fill(); x.stroke(); }
  L(5, 7, .18); L(6, 8, .18); L(7, 9, .14); L(8, 10, .14);
  if (P[0] && S[0] && S[1]) { const n = [(S[0][0] + S[1][0]) / 2, (S[0][1] + S[1][1]) / 2]; x.lineWidth = .17 * u + extra; x.beginPath(); x.moveTo(...n); x.lineTo(...P[0]); x.stroke(); }
  if (P[0]) { x.beginPath(); x.ellipse(P[0][0], P[0][1] - .06 * u, .165 * u + extra / 2, .21 * u + extra / 2, 0, 0, 7); x.fill(); }
}
function draw(g, P, u, W, H, dpr, line, color, alpha = 1) { off = off || document.createElement('canvas'); const w = Math.round(W * dpr), h = Math.round(H * dpr); if (off.width !== w || off.height !== h) { off.width = w; off.height = h; } const o = off.getContext('2d'); o.setTransform(1, 0, 0, 1, 0, 0); o.clearRect(0, 0, w, h); o.setTransform(dpr, 0, 0, dpr, 0, 0); o.globalCompositeOperation = 'source-over'; o.strokeStyle = o.fillStyle = color; body(o, P, u, line * 2); o.globalCompositeOperation = 'destination-out'; o.strokeStyle = o.fillStyle = '#000'; body(o, P, u, 0); g.save(); g.globalAlpha = alpha; g.drawImage(off, 0, 0, W, H); g.restore(); }
const stand = (x, eyeY, size, to) => { const s = size / {ankle: .875, hip: .425, shoulder: .145}[to]; return {P: STAND.map(p => [x + p[0] * s, eyeY + (p[1] + .425) * s]), u: .29 * s}; };
G.Figure = {draw, stand};
})(window);
