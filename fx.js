/* Thirds: darkroom. One shader does auto tone, looks, light, colour and film effects; frames are drawn around it. */
(function (G) {
'use strict';
const ZERO = {auto: 1, exp: 0, con: 0, hi: 0, sh: 0, wh: 0, bl: 0, temp: 0, tint: 0, sat: 0, vib: 0, fade: 0, grain: 0, glow: 0, hal: 0, vig: 0, leak: 0, dust: 0, mono: 0, split: 0, sc: [0, 0, 0], hc: [0, 0, 0]};
const LOOKS = [
  ['Original', {auto: 0}], ['Clean', {vib: .16, con: .06}],
  ['Ember', {temp: .16, con: .1, vib: .2, hi: -.12, split: .5, sc: [-.02, 0, .05], hc: [.07, .03, -.05], glow: .1}],
  ['Coast', {temp: -.08, vib: .22, sh: .14, hi: -.1, split: .45, sc: [-.03, .02, .05], hc: [.03, .02, 0]}],
  ['Portra Ave', {temp: .06, con: -.05, sh: .12, fade: .1, sat: -.05, split: .4, sc: [.01, .02, .01], hc: [.05, .025, -.02], grain: .18}],
  ['Night Bus', {con: .12, bl: -.08, split: .6, sc: [-.04, .02, .07], hc: [.06, .02, -.03], hal: .4, grain: .22}],
  ['Slate', {sat: -.35, con: .08, temp: -.06, fade: .06}],
  ['Kodiak', {con: .16, sat: .06, split: .55, sc: [.03, .01, -.03], hc: [.06, .04, -.04], grain: .28, vig: .2}],
  ['Mono', {mono: 1, con: .14}], ['Ink', {mono: 1, con: .38, bl: -.12, grain: .42, vig: .18}]
];
LOOKS[4][0] = 'Sunday'; LOOKS[7][0] = 'Canyon'; const PLAIN = LOOKS[1][1]; LOOKS.splice(1, 0, ['Auto', {}]);
const VS = 'attribute vec2 p;varying vec2 v;void main(){v=p*.5+.5;gl_Position=vec4(p,0.,1.);}';
const FS = `precision highp float;varying vec2 v;uniform sampler2D T,B,C,E;uniform float ai;uniform vec2 R;uniform vec3 gn,sc,hc;uniform vec4 tone;uniform float U[18];uniform float seed;
float lum(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
float h(vec2 p){p=fract(p*vec2(123.34,456.21)+seed);p+=dot(p,p+45.32);return fract(p.x*p.y);}
vec3 lut(vec3 c){c=clamp(c,0.,1.)*32.;float z=min(floor(c.b),31.),f=c.b-z;vec2 p=vec2((c.r+.5)/1089.,(c.g+.5)/33.);return mix(texture2D(C,p+vec2(z*33./1089.,0.)).rgb,texture2D(C,p+vec2((z+1.)*33./1089.,0.)).rgb,f);}
float n2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
void main(){vec3 c=texture2D(T,v).rgb;vec3 b=texture2D(B,v).rgb;
vec3 a;if(ai>.5){a=lut(c);vec2 e=texture2D(E,v).rg;float ev=clamp((e.r-.50196)*6.*lum(a)+(e.g-.50196)*3.,-1.2,1.3)*smoothstep(0.,.05,lum(a)+.02),kk=pow(2.,ev/2.2),mm=max(a.r,max(a.g,a.b));a=kk>1.?a*kk/(1.+(kk-1.)*mm):a*mix(kk,1.,smoothstep(.9,.985,mm));a+=(h(v*917.)-.5)/255.;}else{a=clamp((c*gn-tone.x)/(tone.y-tone.x),0.,1.);a=pow(a,vec3(tone.z));}c=mix(c,a,U[0]);
c*=pow(2.,U[1]*1.6);c.r*=1.+U[7]*.3;c.b*=1.-U[7]*.3;c.g*=1.-U[8]*.18;
float L=lum(clamp(c,0.,1.)),Bl=mix(lum(b),L,.35);
c*=1.+U[4]*1.1*pow(1.-Bl,2.2)*smoothstep(0.,.12,L);c=mix(c,c*(1.+U[3]*.55),smoothstep(.45,1.,Bl));
c+=U[5]*.18*smoothstep(.55,1.,L);c+=U[6]*.16*(1.-smoothstep(0.,.45,L));
c=clamp(c,0.,1.);vec3 s=c*c*(3.-2.*c);c=U[2]>=0.?mix(c,s,U[2]*1.2):mix(c,vec3(.5)+(c-.5)*.55,-U[2]*.8);
L=lum(c);float mx=max(c.r,max(c.g,c.b)),mn=min(c.r,min(c.g,c.b)),st=(mx-mn)/(mx+1e-4);float skin=step(c.g,c.r)*step(c.b,c.g)*smoothstep(.5,.2,mx-mn);
c=mix(vec3(L),c,max(0.,1.+U[9]+U[10]*(1.-st)*(1.-.55*skin)));c=mix(c,vec3(L),U[17]);
L=lum(c);c+=U[16]*(sc*(1.-L)*(1.-L)*1.6+hc*L*(1.-ai*smoothstep(.82,.98,L)));
vec3 hb=max(b-.62,0.)/.38;c=1.-(1.-c)*(1.-b*U[12]*.45*smoothstep(.25,.9,lum(b)));c=1.-(1.-clamp(c,0.,1.))*(1.-vec3(1.,.28,.08)*lum(hb)*U[13]*.8);
float lk=smoothstep(.62,0.,distance(v,vec2(1.02,.78)))*(.75+.25*n2(v*3.));c=1.-(1.-clamp(c,0.,1.))*(1.-vec3(1.,.38,.12)*lk*U[15]*.75);
vec2 q=(v-.5)*vec2(1.,R.y/R.x>1.?1.:1.);c*=1.-U[14]*.9*smoothstep(.32,.78,length(q));
c=c*(1.-U[11]*.35)+U[11]*.13;
vec2 g=v*R/max(R.x,R.y)*900.;float gr=(n2(g)+n2(g*1.9+7.)-1.);c+=gr*U[10+1-1]*0.;c+=gr*GRAIN*.34*(1.-.55*abs(2.*lum(clamp(c,0.,1.))-1.));
gl_FragColor=vec4(clamp(c,0.,1.),1.);}`.replace('c+=gr*U[10+1-1]*0.;', '').replace('GRAIN', 'grain').replace('uniform float seed;', 'uniform float seed,grain,dust;')
  .replace('gl_FragColor=', 'vec2 dg=v*vec2(R.x/R.y,1.)*26.;float dd=h(floor(dg));vec2 dp=fract(dg)-vec2(h(floor(dg)+3.1),h(floor(dg)+9.7));c+=dust*step(.93,dd)*smoothstep(.05+.05*fract(dd*77.),0.,length(dp*vec2(1.,.35+fract(dd*31.))))*.8;gl_FragColor=');
// U: 0 auto 1 exp 2 con 3 hi 4 sh 5 wh 6 bl 7 temp 8 tint 9 sat 10 vib 11 fade 12 glow 13 hal 14 vig 15 leak 16 split 17 mono
// detail: edge-aware noise clean-up, then sharpening that ignores noise and can't draw halos
const DS = `precision highp float;varying vec2 v;uniform sampler2D T;uniform vec2 px;uniform vec4 d;
const vec3 W=vec3(.2126,.7152,.0722);
void main(){vec3 c=texture2D(T,v).rgb;float L=dot(c,W),s=d.x,ls=0.,lw=0.,g=0.,gw=0.,lo=L,hi=L;vec3 cs=vec3(0.);float cw=0.;
for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){vec2 o=vec2(float(x),float(y));float r2=dot(o,o);vec3 q=texture2D(T,v+o*px*d.w).rgb;float l=dot(q,W),e=l-L,w=exp(-r2/3.2-e*e/(2.*s*s*9.+1e-6));ls+=l*w;lw+=w;float k=exp(-r2/2.);g+=l*k;gw+=k;if(r2<2.5){lo=min(lo,l);hi=max(hi,l);}
vec3 q2=texture2D(T,v+o*px*d.w*2.).rgb;float l2=dot(q2,W),e2=l2-L,w2=exp(-r2/5.-e2*e2/(2.*s*s*25.+1e-5));cs+=(q2-l2)*w2;cw+=w2;}
float D=mix(L,ls/lw,d.y);vec3 C=mix(c-L,cs/cw,min(1.,d.y*1.3));float t=L-g/gw,n=s*1.8+.003;t*=smoothstep(n*.6,n*3.,abs(t));float o=D+t*d.z;o=clamp(o,lo-.035,hi+.035);gl_FragColor=vec4(clamp(vec3(o)+C,0.,1.),1.);}`;
let cv, gl, pr, dp, loc = {}, lod = {}, texT, texB, texC, texE, lutKey = '';
function init() {
  if (gl) return; cv = document.createElement('canvas'); gl = cv.getContext('webgl', {preserveDrawingBuffer: true, premultipliedAlpha: false}); if (!gl) throw new Error('WebGL unavailable');
  cv.addEventListener('webglcontextlost', () => { gl = null; lutKey = ''; });
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
  pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.bindAttribLocation(pr, 0, 'p'); gl.linkProgram(pr); dp = gl.createProgram(); gl.attachShader(dp, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(dp, sh(gl.FRAGMENT_SHADER, DS)); gl.bindAttribLocation(dp, 0, 'p'); gl.linkProgram(dp); for (const k of ['T', 'px', 'd']) lod[k] = gl.getUniformLocation(dp, k); gl.useProgram(pr);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW); const a = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
  for (const k of ['T', 'B', 'R', 'gn', 'sc', 'hc', 'tone', 'U', 'seed', 'grain', 'dust', 'C', 'E', 'ai']) loc[k] = gl.getUniformLocation(pr, k);
  const mk = () => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t; }; texT = mk(); texB = mk(); texC = mk(); texE = mk(); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
}
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
// auto tone, from the tuned v2 grade
const GP = {wbk: .845, cl: .276, warmk: .21, target: .462, gmin: .9, gmax: 1.1, bpq: .456, bpk: .511, wpk: .972, wbs: .248};
function measure(src) {
  const c = canvas(128, 128 * src.height / src.width), x = c.getContext('2d', {willReadFrequently: true}); x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, c.width, c.height); const p = x.getImageData(0, 0, c.width, c.height).data, n = p.length / 4; let s = [0, 0, 0], k = 0, f = [0, 0, 0], fk = 0;
  for (let j = 0; j < p.length; j += 4) { const r = p[j] / 255, g = p[j + 1] / 255, b = p[j + 2] / 255, L = r * .2126 + g * .7152 + b * .0722, m = Math.max(r, g, b), st = (m - Math.min(r, g, b)) / (m + 1e-4); if (L > .12 && L < .92 && st < GP.wbs) { s[0] += r; s[1] += g; s[2] += b; k++; } if (L > .05 && L < .97) { f[0] += r; f[1] += g; f[2] += b; fk++; } }
  if (k < 30) { s = f; k = Math.max(1, fk); } const av = s.map(v => v / k + 1e-3), am = (av[0] + av[1] + av[2]) / 3, wm = (av[0] - av[2]) / am, q = GP.wbk * (wm > .3 ? GP.warmk : wm > .12 ? .5 : 1); let gn = av.map(v => Math.min(1 + GP.cl, Math.max(1 - GP.cl, 1 + (am / v - 1) * q))); const nl = gn[0] * .2126 + gn[1] * .7152 + gn[2] * .0722; gn = gn.map(v => v / nl);
  const L2 = new Float32Array(n); for (let i = 0, j = 0; i < n; i++, j += 4) L2[i] = Math.min(1, p[j] / 255 * gn[0]) * .2126 + Math.min(1, p[j + 1] / 255 * gn[1]) * .7152 + Math.min(1, p[j + 2] / 255 * gn[2]) * .0722; L2.sort(); const pc = v => L2[Math.min(n - 1, Math.round(v * (n - 1)))];
  const bp = pc(GP.bpq / 100) * GP.bpk; let wp = pc(.998); wp = Math.max(wp + (1 - wp) * (1 - GP.wpk), bp + .45); const mid = Math.min(.97, Math.max(.03, (pc(.5) - bp) / (wp - bp)));
  return {gn, bp, wp, gam: Math.min(GP.gmax, Math.max(GP.gmin, Math.log(GP.target) / Math.log(mid)))};
}
function soft(src) { let c = canvas(48, 48 * src.height / src.width), x = c.getContext('2d', {willReadFrequently: true}); x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, c.width, c.height); const id = x.getImageData(0, 0, c.width, c.height), w = c.width, h = c.height, d = id.data, t = new Float32Array(d.length); for (let k = 0; k < 3; k++) { for (let y = 0; y < h; y++) for (let X = 0; X < w; X++) for (let q = 0; q < 3; q++) t[(y * w + X) * 4 + q] = (d[(y * w + Math.max(0, X - 1)) * 4 + q] + 2 * d[(y * w + X) * 4 + q] + d[(y * w + Math.min(w - 1, X + 1)) * 4 + q]) / 4; for (let y = 0; y < h; y++) for (let X = 0; X < w; X++) for (let q = 0; q < 3; q++) d[(y * w + X) * 4 + q] = (t[(Math.max(0, y - 1) * w + X) * 4 + q] + 2 * t[(y * w + X) * 4 + q] + t[(Math.min(h - 1, y + 1) * w + X) * 4 + q]) / 4; } x.putImageData(id, 0, 0); return c; }
function detail(src, ed) { // returns a new canvas, or null when there is nothing worth doing
  const d = ed && ed.ai && ed.ai.det; if (!d) return null; const x = ed.crop || [0, 0, 1, 1], k = src.width / ((x[2] - x[0]) * d.W), u = d.up * k, small = u < .6; if (src.width < 400 || (d.dn < .05 && d.sh < .05)) return null;
  init(); if (cv.width !== src.width || cv.height !== src.height) { cv.width = src.width; cv.height = src.height; } gl.viewport(0, 0, cv.width, cv.height); gl.useProgram(dp); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texT); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, src);
  gl.uniform1i(lod.T, 0); gl.uniform2f(lod.px, 1 / src.width, 1 / src.height); gl.uniform4f(lod.d, d.n / 255 * (small ? .5 : 1), small ? d.dn * .4 : d.dn, small ? d.sh * .5 : d.sh, Math.max(1, Math.min(2.5, u))); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); const c = canvas(src.width, src.height); c.getContext('2d').drawImage(cv, 0, 0); return c;
}
const unb = m => { const s = atob(m), a = new Uint8Array(s.length); for (let i = 0; i < a.length; i++) a[i] = s.charCodeAt(i); return a; };
function lights(src, ed) { // the light map for exactly this crop
  const A = ed.ai, w = 96, h = Math.max(24, Math.min(200, Math.round(96 * src.height / src.width))), c = canvas(w, h), x = c.getContext('2d', {willReadFrequently: true}); x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, w, h); const px = x.getImageData(0, 0, w, h).data; let mask = null;
  if (A.m) { const m = unb(A.m), k = canvas(A.w, A.h), y = k.getContext('2d'), id = y.createImageData(A.w, A.h); for (let i = 0; i < m.length; i++) { id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = m[i]; id.data[i * 4 + 3] = 255; } y.putImageData(id, 0, 0); const g = geom(k, ed, 400); x.drawImage(g, 0, 0, w, h); const p = x.getImageData(0, 0, w, h).data; mask = new Float32Array(w * h); for (let i = 0; i < mask.length; i++) mask[i] = p[i * 4] / 255; }
  return {w, h, px: GRADE.light(px, w, h, A.o, A.li, mask)};
}
function base(src, ed, keep) { const ai = ed && ed.ai, d = ai ? detail(src, ed) : null, s = d || src; return {src: s, raw: d && keep ? src : null, spare: d && !keep ? src : null, m: ai ? null : measure(src), b: soft(src), ai, E: ai ? lights(src, ed) : null}; }
/* geometry first: crop (0..1), then rotate about the centre and zoom just enough to hide the corners */
function geom(src, ed, max) {
  const [x0, y0, x1, y1] = ed.crop || [0, 0, 1, 1], cw = (x1 - x0) * src.width, ch = (y1 - y0) * src.height, k = Math.min(1, max / Math.max(cw, ch)), c = canvas(cw * k, ch * k), x = c.getContext('2d'), a = (ed.rot || 0) * Math.PI / 180, w = c.width, h = c.height; x.imageSmoothingQuality = 'high';
  const s = Math.max(1, Math.cos(Math.abs(a)) + Math.sin(Math.abs(a)) * Math.max(w / h, h / w)); x.translate(w / 2, h / 2); x.rotate(a); x.scale(s, s); x.drawImage(src, x0 * src.width, y0 * src.height, cw, ch, -w / 2, -h / 2, w, h); return c;
}
function params(ed) { const L = {...ZERO, ...(ed.look === 'Auto' ? (ed.ai ? ed.ai.st : PLAIN) : (LOOKS.find(l => l[0] === ed.look) || [0, PLAIN])[1])}, k = ed.amt == null ? 1 : ed.amt, o = {...L}; for (const q in L) if (typeof L[q] === 'number' && q !== 'auto' && q !== 'mono') o[q] = L[q] * k; for (const q in ed.adj || {}) o[q] = (o[q] || 0) + ed.adj[q]; return o; }
function shade(b, P, seed = .37) {
  init(); const src = P.auto === 0 && b.raw ? b.raw : b.src, w = src.width, h = src.height; gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; } gl.viewport(0, 0, w, h); gl.useProgram(pr);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texT); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, src); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, texB); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, b.b);
  gl.uniform1i(loc.T, 0); gl.uniform1i(loc.B, 1); gl.uniform2f(loc.R, w, h); const m = b.m || {gn: [1, 1, 1], bp: 0, wp: 1, gam: 1}; gl.uniform3fv(loc.gn, m.gn); gl.uniform4f(loc.tone, m.bp, m.wp, m.gam, 0); gl.uniform1f(loc.ai, b.ai ? 1 : 0); gl.uniform1i(loc.C, 2); gl.uniform1i(loc.E, 3);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, texC); if (b.ai) { const k = b.ai.o.join(); if (k !== lutKey) { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1089, 33, 0, gl.RGBA, gl.UNSIGNED_BYTE, GRADE.bake(b.ai.o)); lutKey = k; } } else if (!lutKey) { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); lutKey = '-'; }
  gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, texE); if (b.E) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, b.E.w, b.E.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, flip(b.E)); else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 128, 0, 255])); gl.uniform3fv(loc.sc, P.sc); gl.uniform3fv(loc.hc, P.hc); gl.uniform1f(loc.seed, seed); gl.uniform1f(loc.grain, P.grain); gl.uniform1f(loc.dust, P.dust);
  gl.uniform1fv(loc.U, [P.auto, P.exp, P.con, P.hi, P.sh, P.wh, P.bl, P.temp, P.tint, P.sat, P.vib, P.fade, P.glow, P.hal, P.vig, P.leak, P.split, P.mono]); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); return cv;
}
function flip(e) { const o = new Uint8Array(e.px.length), r = e.w * 4; for (let y = 0; y < e.h; y++) o.set(e.px.subarray(y * r, y * r + r), (e.h - 1 - y) * r); return o; }
const FRAMES = ['None', 'Hairline', 'White', 'Print', 'Black', 'Caption'];
function dress(img, ed, meta) {
  const w = img.width, h = img.height, u = Math.min(w, h), f = ed.frame || 'None'; let pad = [0, 0, 0, 0], bg = '#fff'; if (f === 'White') pad = [.05, .05, .05, .05]; if (f === 'Hairline') pad = [.012, .012, .012, .012]; if (f === 'Print') { pad = [.055, .055, .2, .055]; bg = '#f6f2e9'; } if (f === 'Black') { pad = [.05, .05, .05, .05]; bg = '#0b0b0b'; } if (f === 'Caption') pad = [.03, .03, .16, .03];
  const [t, r, b, l] = pad.map(v => Math.round(v * u)), c = canvas(w + l + r, h + t + b), x = c.getContext('2d'); x.fillStyle = bg; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, l, t);
  const D = new Date(meta.t || Date.now()), day = D.toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric'}), F = '-apple-system, "SF Pro Text", "Helvetica Neue", Arial, sans-serif';
  if (f === 'Caption') { x.fillStyle = '#161616'; x.textBaseline = 'middle'; x.font = `600 ${u * .034}px ${F}`; x.textAlign = 'left'; const cap = (meta.label || 'Untitled'); x.fillText(cap[0].toUpperCase() + cap.slice(1), l, t + h + b * .42); x.font = `400 ${u * .026}px ${F}`; x.fillStyle = '#77736b'; x.fillText(day, l, t + h + b * .72); x.textAlign = 'right'; x.fillText([meta.zoom ? meta.zoom + '×' : '', (ed.look || '')].filter(Boolean).join('   '), l + w, t + h + b * .42); }
  if (ed.stamp) { const p = v => String(v).padStart(2, '0'), s = `${D.getFullYear() % 100} ${p(D.getMonth() + 1)} ${p(D.getDate())}`; x.textAlign = 'right'; x.textBaseline = 'alphabetic'; x.font = `600 ${u * .042}px "Courier New", ui-monospace, monospace`; x.shadowColor = 'rgba(255,90,20,.9)'; x.shadowBlur = u * .014; x.fillStyle = '#ffb35c'; x.fillText(s, l + w - u * .05, t + h - u * .05); x.shadowBlur = 0; }
  return c;
}
function rest() { if (!gl) return; const o = new Uint8Array(4); cv.width = cv.height = 1; for (const t of [texT, texB, texC, texE]) { gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, o); } lutKey = ''; } // hand the memory back between photos
G.FX = {rest, LOOKS, FRAMES, ZERO, base, geom, params, shade, dress, canvas};
})(window);
