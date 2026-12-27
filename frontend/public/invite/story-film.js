/* Our Story - an 85 s blocky-voxel film of Anukul & Anjali, set to its own soundtrack (film.mp3).
   Tiny WebGL renderer drawn at low resolution and scaled up with hard pixels.
   Scenes follow the music: palace & getting ready / first meeting / falling in love / proposal / wedding / finale.
   Opens full screen when it comes into view, plays once, then shrinks back and rests on the last frame. */
(() => {
'use strict';
const host = document.getElementById('storyAnim');
if (!host) return;
const DUR = 85, MAXPIX = 1500000;
const FROZEN = typeof window.__ANIM_T === 'number';
const BASE = window.__ANIM_BASE || '/invite/';

/* ---------------- tiny math ---------------- */
const PI = Math.PI;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const seg = (t, a, b) => clamp((t - a) / (b - a));
const ease = (p) => p < .5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
const lerp = (a, b, p) => a + (b - a) * p;
const mix3 = (a, b, p) => [lerp(a[0], b[0], p), lerp(a[1], b[1], p), lerp(a[2], b[2], p)];
const hex = (h) => [(h >> 16 & 255) / 255, (h >> 8 & 255) / 255, (h & 255) / 255];
function I() { const m = new Float32Array(16); m[0] = m[5] = m[10] = m[15] = 1; return m; }
function mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  }
  return o;
}
const T = (x, y, z) => { const m = I(); m[12] = x; m[13] = y; m[14] = z; return m; };
const S = (x, y = x, z = x) => { const m = I(); m[0] = x; m[5] = y; m[10] = z; return m; };
const RX = (a) => { const m = I(), c = Math.cos(a), s = Math.sin(a); m[5] = c; m[6] = s; m[9] = -s; m[10] = c; return m; };
const RY = (a) => { const m = I(), c = Math.cos(a), s = Math.sin(a); m[0] = c; m[2] = -s; m[8] = s; m[10] = c; return m; };
const RZ = (a) => { const m = I(), c = Math.cos(a), s = Math.sin(a); m[0] = c; m[1] = s; m[4] = -s; m[5] = c; return m; };
const chain = (...ms) => ms.reduce((a, b) => mul(a, b));
function persp(fy, asp, n, f) { const m = new Float32Array(16), q = 1 / Math.tan(fy / 2); m[0] = q / asp; m[5] = q; m[10] = (f + n) / (n - f); m[11] = -1; m[14] = 2 * f * n / (n - f); return m; }
function lookAt(e, c) {
  let z = [e[0] - c[0], e[1] - c[1], e[2] - c[2]], l = Math.hypot(...z); z = z.map((v) => v / l);
  let x = [z[2], 0, -z[0]]; l = Math.hypot(...x) || 1; x = x.map((v) => v / l);   // up = +y
  const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  const m = I();
  m[0] = x[0]; m[4] = x[1]; m[8] = x[2]; m[1] = y[0]; m[5] = y[1]; m[9] = y[2]; m[2] = z[0]; m[6] = z[1]; m[10] = z[2];
  m[12] = -(x[0] * e[0] + x[1] * e[1] + x[2] * e[2]); m[13] = -(y[0] * e[0] + y[1] * e[1] + y[2] * e[2]); m[14] = -(z[0] * e[0] + z[1] * e[1] + z[2] * e[2]);
  return m;
}
let seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const hash = (i) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

/* ---------------- canvas, GL ---------------- */
const cv = document.createElement('canvas');
cv.className = 'fl-cv';
host.prepend(cv);
const gl = cv.getContext('webgl', { antialias: true, alpha: false, preserveDrawingBuffer: FROZEN, powerPreference: 'low-power' });
const ui = document.createElement('div'); ui.className = 'fl-ui';
ui.innerHTML = '<div class="fl-fade"></div><div class="fl-card"><small></small><b></b><em></em></div>'
  + '<div class="fl-title"><b>Anukul <i>&amp;</i> Anjali</b><small>27 \u00b7 02 \u00b7 2027</small><em>Aap zaroor aaiye!</em></div>'
  + '<button class="fl-x" type="button" aria-label="Close">&times;</button>';
host.insertBefore(ui, host.querySelector('.anim-bar'));
const fadeEl = ui.querySelector('.fl-fade'), card = ui.querySelector('.fl-card'), cSm = card.querySelector('small'), cB = card.querySelector('b'), cEm = card.querySelector('em');
const titleEl = ui.querySelector('.fl-title'), tParts = titleEl.children, xBtn = ui.querySelector('.fl-x');
const bar = host.querySelector('.anim-bar i'), icon = host.querySelector('.anim-st');
if (!gl) { host.classList.add('nogl'); card.style.opacity = 1; cB.textContent = 'Anukul & Anjali'; cSm.textContent = 'Our story'; cEm.textContent = '27 \u00b7 02 \u00b7 2027'; return; }

const DERIV = !!gl && !!gl.getExtension('OES_standard_derivatives');
const VS = `attribute vec3 p,n,c;attribute float e;attribute vec2 u;varying vec2 vu;uniform mat4 VP,M;uniform vec3 L,LC,AC,E;uniform vec4 tint;varying vec3 vc;varying float vd;
void main(){vu=u;vec4 w=M*vec4(p,1.);gl_Position=VP*w;vec3 nn=normalize(mat3(M)*n);
float f=nn.y>.5?1.:(nn.y<-.5?.55:(abs(nn.x)>.5?.84:.7));vec3 col=c*tint.rgb;
vec3 lit=(AC+LC*max(dot(nn,-L),0.))*f;vc=mix(col*lit,col*1.15,clamp(e+tint.a,0.,1.));vd=distance(w.xyz,E);}`;
const FS = (DERIV ? '#extension GL_OES_standard_derivatives : enable\n' : '') + `precision mediump float;uniform vec3 FC;uniform vec2 FR;uniform float mode;varying vec3 vc;varying float vd;varying vec2 vu;
void main(){float f=clamp((vd-FR.x)/(FR.y-FR.x),0.,1.);vec3 vcc=vc;
${DERIV ? 'vec2 w=fwidth(vu);vec2 d=min(vu,1.-vu);float ed=max(1.-smoothstep(w.x*.6,w.x*1.6,d.x),1.-smoothstep(w.y*.6,w.y*1.6,d.y));float big=1.-smoothstep(.12,.3,max(w.x,w.y));if(mode<.5)vcc*=1.-ed*big*.42*(1.-f);' : ''}
if(mode>.5){gl_FragColor=vec4(vc*(1.-f*.8),1.);return;}
gl_FragColor=vec4(mix(vcc,FC,f),1.);}`;
const SVS = 'attribute vec2 p;varying float y;void main(){y=p.y*.5+.5;gl_Position=vec4(p,.9999,1.);}';
const SFS = 'precision mediump float;uniform vec3 top,bot,glow;uniform float hz;varying float y;void main(){float k=smoothstep(hz-.25,1.,y);vec3 c=mix(bot,top,k);c+=glow*exp(-abs(y-hz)*7.);gl_FragColor=vec4(c,1.);}';
function prog(vs, fs) {
  const p = gl.createProgram();
  [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].forEach(([k, src]) => { const s = gl.createShader(k); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); });
  gl.linkProgram(p); return p;
}
const P = prog(VS, FS), SP = prog(SVS, SFS);
const U = {}; ['VP', 'M', 'L', 'LC', 'AC', 'E', 'tint', 'FC', 'FR', 'mode'].forEach((k) => U[k] = gl.getUniformLocation(P, k));
const SU = {}; ['top', 'bot', 'glow', 'hz'].forEach((k) => SU[k] = gl.getUniformLocation(SP, k));
const A = { p: gl.getAttribLocation(P, 'p'), n: gl.getAttribLocation(P, 'n'), c: gl.getAttribLocation(P, 'c'), e: gl.getAttribLocation(P, 'e'), u: gl.getAttribLocation(P, 'u') };
const skyBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, skyBuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);

/* ---------------- meshes ---------------- */
const FACES = [ // normal, 4 corners in unit cube
  [[1, 0, 0], [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]]], [[-1, 0, 0], [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]]],
  [[0, 1, 0], [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]]], [[0, -1, 0], [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]]],
  [[0, 0, 1], [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]], [[0, 0, -1], [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]]]];
const UVAX = [[1, 2], [1, 2], [0, 2], [0, 2], [0, 1], [0, 1]];
class Mesh {
  constructor(o = [0, 0, 0], s = 1) { this.v = []; this.o = o; this.s = s; }
  face(fi, x, y, z, w, h, d, col, e) {
    const [n, cs] = FACES[fi], s = this.s, o = this.o;
    const pt = (c) => [o[0] + (x + c[0] * w) * s, o[1] + (y + c[1] * h) * s, o[2] + (z + c[2] * d) * s];
    const q = cs.map(pt), ax = UVAX[fi];
    for (const k of [0, 1, 2, 0, 2, 3]) this.v.push(...q[k], ...n, ...col, e, cs[k][ax[0]], cs[k][ax[1]]);
  }
  box(x, y, z, w, h, d, hx, e = 0, jit = .05) {
    const c = hex(hx), j = 1 + (rnd() - .5) * 2 * jit, col = [c[0] * j, c[1] * j, c[2] * j];
    for (let f = 0; f < 6; f++) this.face(f, x, y, z, w, h, d, col, e);
    return this;
  }
  upload() {
    this.n = this.v.length / 12; this.buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(this.v), gl.STATIC_DRAW); this.v = null; return this;
  }
}
// voxel volumes: only faces that touch air are built
class Vox {
  constructor() { this.m = new Map(); }
  set(x, y, z, hx, e = 0) { this.m.set(x + ',' + y + ',' + z, [x, y, z, hx, e]); }
  has(x, y, z) { return this.m.has(x + ',' + y + ',' + z); }
  into(mesh, jit = .07) {
    const D = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    for (const [x, y, z, hx, e] of this.m.values()) {
      const c = hex(hx), j = 1 + (rnd() - .5) * 2 * jit, col = [c[0] * j, c[1] * j, c[2] * j];
      for (let f = 0; f < 6; f++) if (!this.has(x + D[f][0], y + D[f][1], z + D[f][2])) mesh.face(f, x, y, z, 1, 1, 1, col, e);
    }
    return mesh;
  }
}
// dynamic boxes (particles, ropes, flames) rebuilt every frame
class Batch {
  constructor(max) { this.a = new Float32Array(max * 432); this.k = 0; this.buf = gl.createBuffer(); }
  box(x, y, z, w, h, d, col, e = 1) {
    if (this.k + 432 > this.a.length) return;
    const a = this.a;
    for (let f = 0; f < 6; f++) {
      const [n, cs] = FACES[f], ax = UVAX[f];
      for (const q of [0, 1, 2, 0, 2, 3]) {
        const c = cs[q]; a[this.k++] = x + (c[0] - .5) * w; a[this.k++] = y + (c[1] - .5) * h; a[this.k++] = z + (c[2] - .5) * d;
        a[this.k++] = n[0]; a[this.k++] = n[1]; a[this.k++] = n[2]; a[this.k++] = col[0]; a[this.k++] = col[1]; a[this.k++] = col[2]; a[this.k++] = e; a[this.k++] = c[ax[0]]; a[this.k++] = c[ax[1]];
      }
    }
  }
  draw(mode) {
    if (!this.k) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf); gl.bufferData(gl.ARRAY_BUFFER, this.a.subarray(0, this.k), gl.DYNAMIC_DRAW);
    attribs(); gl.uniformMatrix4fv(U.M, false, I()); gl.uniform4f(U.tint, 1, 1, 1, 0); gl.uniform1f(U.mode, mode);
    gl.drawArrays(gl.TRIANGLES, 0, this.k / 12); this.k = 0;
  }
}
function attribs() {
  gl.vertexAttribPointer(A.p, 3, gl.FLOAT, false, 48, 0); gl.vertexAttribPointer(A.n, 3, gl.FLOAT, false, 48, 12);
  gl.vertexAttribPointer(A.c, 3, gl.FLOAT, false, 48, 24); gl.vertexAttribPointer(A.e, 1, gl.FLOAT, false, 48, 36);
  if (A.u >= 0) gl.vertexAttribPointer(A.u, 2, gl.FLOAT, false, 48, 40);
}
function drawMesh(m, M, tint = [1, 1, 1], glow = 0) {
  gl.bindBuffer(gl.ARRAY_BUFFER, m.buf); attribs();
  gl.uniformMatrix4fv(U.M, false, M || I()); gl.uniform4f(U.tint, tint[0], tint[1], tint[2], glow); gl.uniform1f(U.mode, 0);
  gl.drawArrays(gl.TRIANGLES, 0, m.n);
}

/* shapes */
function sphere(v, cx, cy, cz, rx, ry, rz, col, opt = {}) {
  for (let x = -Math.ceil(rx); x <= rx; x++) for (let y = opt.half ? 0 : -Math.ceil(ry); y <= ry; y++) for (let z = -Math.ceil(rz); z <= rz; z++) {
    const q = (x * x) / (rx * rx) + (y * y) / (ry * ry) + (z * z) / (rz * rz);
    if (q <= 1) v.set(cx + x, cy + y, cz + z, typeof col === 'function' ? col(x, y, z) : col, opt.e || 0);
  }
}
function cyl(v, cx, cy, cz, r, h, col, e = 0) {
  for (let x = -Math.ceil(r); x <= r; x++) for (let z = -Math.ceil(r); z <= r; z++) if (x * x + z * z <= r * r) for (let y = 0; y < h; y++) v.set(cx + x, cy + y, cz + z, typeof col === 'function' ? col(x, y, z) : col, e);
}
function tree(v, x, z, kind) {
  if (kind === 'cypress') {
    for (let y = 0; y < 2; y++) v.set(x, y, z, 0x6b4428);
    for (let y = 2; y < 13; y++) { const r = y < 4 ? 1.2 : 1.9 - (y - 4) * .17; cyl(v, x, y, z, Math.max(.4, r), 1, y % 3 ? 0x2f6a3c : 0x3c7d47); }
  } else {
    for (let y = 0; y < 9; y++) v.set(x, y, z, 0x6b4428), v.set(x + 1, y, z, 0x5e3b22);
    sphere(v, x, 11, z, 5, 3.5, 5, (a, b, c) => hash(a * 7 + b * 13 + c * 3) > .55 ? 0xf28bb4 : (hash(a + b + c * 9) > .5 ? 0x4f8a45 : 0x5f9b50));
  }
}
const heartMesh = (() => {
  const rows = ['.##.##.', '#######', '#######', '.#####.', '..###..', '...#...'], m = new Mesh();
  rows.forEach((r, y) => [...r].forEach((ch, x) => { if (ch === '#') m.box(x - 3.5, 5 - y, -.5, 1, 1, 1, y < 1 && (x === 1 || x === 4) ? 0xffc2d6 : 0xff3d6e, 1, .02); }));
  return m.upload();
})();
const roseMesh = new Mesh().box(-.12, -1.6, -.12, .24, 1.6, .24, 0x3f8f3a).box(-.4, 0, -.4, .8, .7, .8, 0xd61f45, .2).box(-.25, .55, -.25, .5, .3, .5, 0xff5a77, .3).upload();
const ringMesh = new Mesh().box(-.6, -.4, -.5, 1.2, .8, 1, 0xa3132f).box(-.5, .35, -.4, 1, .2, .8, 0xc21b3c).box(-.15, .55, -.05, .3, .35, .1, 0xffd34d, .6).box(-.08, .9, -.08, .16, .16, .16, 0xffffff, 1).upload();
const garland = (() => {
  const m = new Mesh();
  for (let i = 0; i < 22; i++) { const a = i / 22 * 2 * PI; m.box(Math.cos(a) * 2.3 - .32, -.32, Math.sin(a) * 2.3 - .32, .64, .64, .64, i % 2 ? 0xffb01f : 0xf06a12, .15, .03); }
  m.box(-.35, -.4, 2.1, .7, .7, .7, 0xd8233f, .2); m.box(-.2, -1.1, 2.15, .4, .7, .4, 0xffb01f, .2);
  return m.upload();
})();

/* ---------------- characters ---------------- */
const SKIN_G = 0xb67d56, SKIN_B = 0xf2c7a6, HAIR = 0x1b1210;
const OUT = {
  sherwani: { coat: 0xf3e8d2, trim: 0xd6a945, legs: 0xeadfc6, shoe: 0xc9a24a, stole: 0x8e1d34, safa: 0xe8742a, safa2: 0xc8102e },
  kurta: { coat: 0x2f4f86, trim: 0xe9d9b6, legs: 0xf1ece2, shoe: 0x6b4228 },
  bandh: { coat: 0x7a1f3d, trim: 0xe2b452, legs: 0xe8dcc4, shoe: 0x4a2a1a },
  red: { top: 0xb5122e, skirt: 0xc41632, band: 0xe1b24a, dup: 0xd3203d, bangle: 0xd8233f },
  pink: { top: 0xe3698e, skirt: 0xf4a6c1, band: 0xe8c165, dup: 0xfbd0dd, bangle: 0xd8336b },
  mint: { top: 0x2f9e8f, skirt: 0x8fd3c3, band: 0xf0c86a, dup: 0xc8efe6, bangle: 0xf0c86a },
};
function eyes(m, w, h, lash) {
  for (const sx of [-1, 1]) {
    const x = sx * (lash ? .95 : .9) - w / 2;
    m.box(x, -h / 2, 0, w, h, .14, 0x1a1210, 0, 0);
    m.box(x + w * .55, h * .05, .1, w * .35, h * .3, .08, 0xffffff, 1, 0);
    if (lash) m.box(x - .12 * sx, h / 2 - .05, 0, w + .24, .2, .16, 0x1a1210, 0, 0);
  }
  return m.upload();
}
function groom(outfit, safa) {
  const o = OUT[outfit], P = {};
  P.torso = new Mesh().box(-2.1, 4, -1.2, 4.2, 4.6, 2.4, o.coat).box(-2.25, 2.3, -1.32, 4.5, 2.1, 2.64, o.coat)
    .box(-2.28, 2.2, -1.36, 4.56, .35, 2.72, o.trim, 0, .02).box(-.35, 4.4, 1.2, .7, 4.1, .1, o.trim, .1, 0)
    .box(-1.3, 8.1, 1.2, 2.6, .5, .1, o.trim, .05, 0).box(-.6, 8.6, -.6, 1.2, .5, 1.2, SKIN_G);
  if (o.stole) P.torso.box(-1.9, 3.4, 1.22, 1.1, 5.2, .14, o.stole).box(-1.95, 3.3, 1.2, 1.2, .2, .18, o.trim, .1, 0).box(-2.2, 6.5, -1.3, 1.1, 2.1, 2.6, o.stole);
  [.6, -.2, -1].forEach((y) => P.torso.box(-.18, 5.6 + y * 1.5, 1.28, .36, .36, .1, o.trim, .4, 0));
  P.torso.upload();
  P.leg = new Mesh().box(-.75, -3.6, -.8, 1.5, 3.6, 1.6, o.legs).box(-.8, -4, -.85, 1.6, .55, 2.1, o.shoe).upload();
  P.arm = new Mesh().box(-.65, -3.7, -.65, 1.3, 3.9, 1.3, o.coat).box(-.68, -3.75, -.68, 1.36, .35, 1.36, o.trim, 0, .02).box(-.55, -4.6, -.55, 1.1, .95, 1.1, SKIN_G).upload();
  const h = new Mesh().box(-2.2, 0, -2.1, 4.4, 4.4, 4.2, SKIN_G)
    .box(-2.45, 1.8, -.3, .3, 1, .8, SKIN_G).box(2.15, 1.8, -.3, .3, 1, .8, SKIN_G)
    .box(-.35, 1.7, 2.05, .7, .8, .45, 0xa86f4b)
    .box(-2.25, -.3, .3, 4.5, 1.75, 2.08, HAIR, 0, .02).box(-2.35, -.15, -1.3, .25, 2.9, 3.6, HAIR).box(2.1, -.15, -1.3, .25, 2.9, 3.6, HAIR)
    .box(-1.2, 1.45, 2.1, 2.4, .45, .3, HAIR).box(-.75, .62, 2.36, 1.5, .34, .08, 0xffffff, .3, 0).box(-.9, .5, 2.33, 1.8, .14, .06, 0x5a2a20, 0, 0)
    .box(-1.6, 3.3, 2.05, 1.15, .38, .2, HAIR).box(.45, 3.3, 2.05, 1.15, .38, .2, HAIR)
    .box(-1.6, 1.2, 2.06, .55, .3, .05, 0xc98a66, 0, 0).box(1.05, 1.2, 2.06, .55, .3, .05, 0xc98a66, 0, 0);
  if (safa) {
    h.box(-2.6, 3.3, -2.5, 5.2, 2.2, 4.85, o.safa).box(-2.65, 3.3, -2.55, 5.3, .5, 4.95, o.safa2).box(-2.3, 5.4, -2.2, 4.6, .9, 4.2, o.safa2)
      .box(-2.4, 4.3, -2.52, 4.8, .3, 4.9, 0xd6a945, .1, 0).box(-.45, 3.9, 2.32, .9, 1.1, .35, 0xd6a945, .4, 0).box(-.22, 4.3, 2.6, .44, .44, .2, 0xc8102e, .5, 0)
      .box(.2, 5.6, 1.6, .5, 1.6, .4, 0xfff4dc, .2).box(.5, 6.9, 1.6, .5, .9, .4, 0xfff4dc, .2).box(-.7, -.2, -2.85, 1.4, 4, .35, o.safa);
  } else {
    h.box(-2.35, 3.55, -2.3, 4.7, 1.3, 4.4, HAIR).box(-2.0, 4.6, .2, 3.4, .9, 2.0, HAIR).box(-1.0, 5.2, .9, 2.2, .5, 1.3, 0x2a1c18).box(-2.3, .5, -2.35, 4.6, 3.6, .3, HAIR);
  }
  P.head = h.upload();
  P.eyes = eyes(new Mesh(), .62, .82, false);
  return { P, hip: 4, sh: [2.75, 8.2], hipX: 1, headY: 9.05, eyeY: 2.55, eyeZ: 2.1, kind: 'g' };
}
function bride(outfit, veil) {
  const o = OUT[outfit], P = {};
  P.torso = new Mesh().box(-1.7, 4.6, -1.0, 3.4, 3.3, 2.0, o.top).box(-1.8, 4.5, -1.08, 3.6, .3, 2.16, o.band, .1, 0)
    .box(-1.05, 6.9, 1.0, 2.1, .4, .1, o.band, .35, 0).box(-.5, 6.35, 1.02, 1, .55, .1, o.band, .35, 0).box(-.2, 6.45, 1.1, .4, .35, .06, 0xd8233f, .6, 0)
    .box(-.5, 7.9, -.5, 1, .4, 1, SKIN_B)
    .box(-1.75, 3.2, 1.02, 1.2, 4.7, .12, o.dup).box(-1.75, 3.2, 1.0, 1.2, .2, .16, o.band, .2, 0).upload();
  const sk = new Mesh();
  [[5.8, 4.6, 0], [5.2, 4.1, 1.1], [4.6, 3.6, 2.2], [4.0, 3.0, 3.3]].forEach(([w, d, y]) => sk.box(-w / 2, -4.6 + y + .2, -d / 2, w, 1.12, d, o.skirt, 0, .03));
  sk.box(-3.0, -4.42, -2.4, 6, .42, 4.8, o.band, .1, .02).box(-2.7, -2.8, -2.15, 5.4, .2, 4.3, o.band, .1, 0);
  for (let i = 0; i < 7; i++) sk.box(-2.4 + i * .8, -3.9, 2.31, .3, .3, .05, o.band, .4, 0);
  P.skirt = sk.upload();
  P.leg = new Mesh().box(-.6, -3.6, -.6, 1.2, 3.6, 1.2, o.skirt).box(-.65, -3.9, -.65, 1.3, .35, 1.6, o.band).upload();
  P.arm = new Mesh().box(-.5, -3.3, -.5, 1, 3.5, 1, SKIN_B).box(-.5, -.1, -.52, 1, .6, 1.04, o.top).box(-.54, -3.2, -.54, 1.08, .35, 1.08, o.bangle, .3, 0)
    .box(-.54, -2.75, -.54, 1.08, .22, 1.08, 0xe1b24a, .3, 0).box(-.45, -4.0, -.45, .9, .8, .9, SKIN_B).upload();
  const h = new Mesh().box(-2.05, 0, -2.0, 4.1, 4.1, 4.0, SKIN_B)
    .box(-.28, 1.55, 1.95, .56, .55, .3, 0xe2ad8c)
    .box(-.62, .72, 2.0, 1.24, .32, .08, 0xd2475f, .1, 0).box(-.45, .62, 2.03, .9, .12, .06, 0xffffff, .2, 0)
    .box(-1.75, 1.05, 2.0, .6, .38, .06, 0xf59aa8, .2, 0).box(1.15, 1.05, 2.0, .6, .38, .06, 0xf59aa8, .2, 0)
    .box(-1.55, 3.15, 2.0, 1.0, .22, .12, 0x3a2520).box(.55, 3.15, 2.0, 1.0, .22, .12, 0x3a2520)
    .box(-2.2, 3.45, -2.2, 4.4, 1.05, 4.15, HAIR).box(-2.25, .4, -2.25, .5, 3.5, 4.0, HAIR).box(1.75, .4, -2.25, .5, 3.5, 4.0, HAIR)
    .box(-2.0, 2.9, 1.6, 1.75, .9, .5, HAIR).box(.25, 2.9, 1.6, 1.75, .9, .5, HAIR)
    .box(-2.2, -4.2, -2.35, 4.4, 8.2, .55, HAIR, 0, .02)
    .box(-.18, 2.55, 1.98, .36, .5, .14, 0xe1b24a, .5, 0).box(-.12, 2.3, 2.05, .24, .26, .1, 0xd8233f, .7, 0).box(-.06, 3.0, 1.98, .12, 1.4, .14, 0xe1b24a, .4, 0);
  for (const sx of [-1, 1]) h.box(sx > 0 ? 2.05 : -2.35, .35, .1, .3, .9, .45, 0xe1b24a, .4, 0).box(sx > 0 ? 1.98 : -2.43, -.15, -.02, .45, .5, .7, 0xe1b24a, .45, 0);
  if (veil) {
    h.box(-.08, 3.9, -2.3, .16, .65, 4.4, 0xd8233f, .2, 0) // sindoor in the parting
      .box(-2.5, 1.3, -2.55, 5.0, 3.9, .3, o.dup).box(-2.55, 1.3, -2.55, .3, 3.9, 3.4, o.dup).box(2.25, 1.3, -2.55, .3, 3.9, 3.4, o.dup)
      .box(-2.55, 4.55, -2.55, 5.1, .65, 3.6, o.dup).box(-2.6, 4.45, .9, 5.2, .25, .2, o.band, .3, 0)
      .box(-2.6, -4.6, -2.75, 5.2, 6, .3, o.dup);
  }
  P.head = h.upload();
  P.eyes = eyes(new Mesh(), .72, 1.0, true);
  return { P, hip: 4.6, sh: [2.2, 7.5], hipX: .75, headY: 8.25, eyeY: 2.3, eyeZ: 2.0, kind: 'b' };
}
function guest(i) {
  const cols = [0xf0b429, 0x2b9e8e, 0x9c3fb0, 0xe85d75, 0x3f7ad9, 0x52a447, 0xf07b3f, 0xc23b6a];
  const skin = [0xc68c62, 0xe8b894, 0xa8704a, 0xf0c4a0][i % 4], c = cols[i % cols.length], c2 = cols[(i + 3) % cols.length], P = {};
  const woman = i % 2 === 1;
  P.torso = new Mesh().box(-1.9, 4, -1.1, 3.8, 4.2, 2.2, c).box(-1.95, woman ? 0 : 2.6, -1.15, 3.9, woman ? 4.1 : 1.5, 2.3, woman ? c2 : c).box(-.55, 8.2, -.55, 1.1, .5, 1.1, skin);
  if (woman) P.torso.box(-1.95, 4, 1.12, 1.1, 4.2, .1, c2);
  P.torso.upload();
  P.leg = new Mesh().box(-.7, -3.6, -.75, 1.4, 3.6, 1.5, woman ? c2 : 0xefe7d8).box(-.75, -4, -.8, 1.5, .5, 1.9, 0x4a3326).upload();
  P.arm = new Mesh().box(-.6, -3.6, -.6, 1.2, 3.8, 1.2, woman ? skin : c).box(-.5, -4.4, -.5, 1, .9, 1, skin).upload();
  const h = new Mesh().box(-2, 0, -1.9, 4, 4, 3.8, skin).box(-.6, .7, 1.9, 1.2, .3, .08, 0x7a2a2a, 0, 0).box(-.3, 1.5, 1.88, .6, .6, .3, skin);
  if (woman) h.box(-2.1, 3.3, -2.05, 4.2, 1, 4, HAIR).box(-2.1, .2, -2.1, .4, 3.2, 3, HAIR).box(1.7, .2, -2.1, .4, 3.2, 3, HAIR).box(-1.2, 1.5, -2.9, 2.4, 2.4, 1, HAIR).box(-.15, 2.6, 1.88, .3, .3, .1, 0xd8233f, .6, 0);
  else if (i % 4 === 0) h.box(-2.3, 3.2, -2.2, 4.6, 1.9, 4.3, 0xe8742a).box(-2.35, 3.2, -2.25, 4.7, .45, 4.4, 0xc8102e);
  else h.box(-2.15, 3.3, -2.1, 4.3, 1.2, 4.1, HAIR).box(-2.15, 1.2, -2.1, 4.3, 2.1, .4, HAIR).box(-1.9, -.1, 1.8, 3.8, 1, .3, i % 3 ? HAIR : skin);
  P.head = h.upload();
  P.eyes = eyes(new Mesh(), .6, .75, woman);
  return { P, hip: 4, sh: [2.5, 7.9], hipX: .9, headY: 8.7, eyeY: 2.3, eyeZ: 1.9, kind: 'x', woman };
}
const dholMesh = new Mesh().box(-1.6, -1.4, -1.4, 3.2, 2.8, 2.8, 0xb5341f).box(-1.75, -1.5, -1.5, .3, 3, 3, 0xf3e6c8).box(1.45, -1.5, -1.5, .3, 3, 3, 0xf3e6c8)
  .box(-1.6, -.15, -1.45, 3.2, .3, 2.9, 0xe1b24a, .3, 0).upload();

function drawChar(C, q, parent) {
  // q: x,y,z, ry, walk (phase), wa (amount), aL/aR [rx, rz], hd [ry, rx, rz], blink, sit, kneel, bob, sway
  const ph = q.walk || 0, wa = q.wa || 0, sw = Math.sin(ph) * wa;
  const bob = (q.bob || 0) + Math.abs(Math.cos(ph)) * wa * .35 - (q.kneel || 0) * 2.3 - (q.sit ? 0 : 0);
  let M = chain(T(q.x, (q.y || 0) + bob, q.z), RY(q.ry || 0));
  if (parent) M = mul(parent, M);
  const tz = q.lean || 0;
  const Mt = mul(M, RZ(tz));
  drawMesh(C.P.torso, Mt);
  if (C.P.skirt) drawMesh(C.P.skirt, chain(Mt, T(0, C.hip, 0), RZ((q.sway || 0) * .06 + sw * .03), RX(q.sit ? -.15 : 0)));
  const legA = q.sit ? [-1.45, -1.45] : [sw * .55 - (q.kneel || 0) * 1.45, -sw * .55 + (q.kneel || 0) * .25];
  [-1, 1].forEach((s, i) => drawMesh(C.P.leg, chain(M, T(s * C.hipX, C.hip, 0), RX(legA[i]))));
  const aL = q.aL || [0, 0], aR = q.aR || [0, 0];
  drawMesh(C.P.arm, chain(Mt, T(C.sh[0], C.sh[1], 0), RX(aL[0] - sw * .5), RZ(aL[1] + .06)));
  drawMesh(C.P.arm, chain(Mt, T(-C.sh[0], C.sh[1], 0), RX(aR[0] + sw * .5), RZ(aR[1] - .06)));
  const hd = q.hd || [0, 0, 0];
  const Mh = chain(Mt, T(0, C.headY, 0), RY(hd[0]), RX(hd[1]), RZ(hd[2]));
  drawMesh(C.P.head, Mh);
  drawMesh(C.P.eyes, chain(Mh, T(0, C.eyeY, C.eyeZ), S(1, q.blink ? .15 : 1, 1)));
  return { M, Mt, Mh, hand: (side) => chain(Mt, T(side * C.sh[0], C.sh[1], 0), side > 0 ? RX(aL[0] - sw * .5) : RX(aR[0] + sw * .5), RZ(side > 0 ? aL[1] + .06 : aR[1] - .06), T(0, -4.6, 0)) };
}
const pos = (M) => [M[12], M[13], M[14]];
const blinkAt = (t, k) => ((t + k * 1.7) % 3.3) > 3.15;

/* ---------------- the sets ---------------- */
const PS = 2.2, PZ = -86;
function buildPalace(night) {
  const m = new Mesh([0, 0, PZ], PS), v = new Vox();
  const pink = 0xf3b6c8, deep = 0xeea0b6, gold = 0xe2b452, sand = 0xe9cfa6, glowC = night ? 0xffc46b : 0xffd590, ge = night ? 1 : .85;
  m.box(-27, 0, -20, 54, 2, 23, sand).box(-6, 0, 3, 12, 1.4, 2, sand).box(-6, 0, 5, 12, .7, 2, sand);
  m.box(-15, 2, -17, 30, 13, 15, pink).box(-15.6, 14.6, -17.6, 31.2, 1, 16.2, gold, .1);
  for (let x = -15; x < 15; x += 2.5) m.box(x, 15.6, -2.4, 1.3, 1.1, .8, pink);
  m.box(-4.3, 2, -2, 8.6, 11.6, .3, gold, .15).box(-3.4, 2, -1.75, 6.8, 9.6, .1, 0x5a2232).box(-2.8, 2, -1.68, 5.6, 8.2, .1, glowC, ge);
  m.box(-2.2, 10.2, -1.68, 4.4, .9, .1, glowC, ge).box(-3, 11.6, -1.7, 6, .8, .1, 0x5a2232);
  for (const x of [-12, -8, 8, 12]) for (const y of [4, 9.5]) m.box(x - 1.2, y, -1.95, 2.4, 3.8, .2, gold, .1).box(x - .8, y + .3, -1.78, 1.6, 2.9, .1, glowC, ge).box(x - .8, y + 3.2, -1.78, 1.6, .5, .1, 0x5a2232);
  for (const sx of [-1, 1]) {
    const tx = sx * 21;
    m.box(tx - 3, 2, -12, 6, 20, 6, deep).box(tx - 3.3, 9, -12.3, 6.6, .6, 6.6, gold, .1).box(tx - 3.3, 15, -12.3, 6.6, .6, 6.6, gold, .1).box(tx - 3.4, 21.6, -12.4, 6.8, .7, 6.8, gold, .1);
    for (const y of [4, 11, 17]) m.box(tx - 1, y, -6.15, 2, 3, .2, glowC, ge);
    sphere(v, Math.round(tx / 1), 22, -9, 3.2, 3.6, 3.2, (a, b) => b > 2 ? 0xfbe3ea : 0xf8d2de, { half: true });
    m.box(tx - .4, 25.6, -9.4, .8, 2.2, .8, gold, .35);
    m.box(sx * 13 - 2.2, 15.6, -5.2, .5, 2.5, .5, sand).box(sx * 13 + 1.7, 15.6, -5.2, .5, 2.5, .5, sand).box(sx * 13 - 2.2, 15.6, -1.3, .5, 2.5, .5, sand).box(sx * 13 + 1.7, 15.6, -1.3, .5, 2.5, .5, sand);
    sphere(v, sx * 13, 18, -3, 2.3, 2.2, 2.3, 0xfbe3ea, { half: true });
    m.box(sx * 13 - .3, 20.2, -3.3, .6, 1.4, .6, gold, .35);
  }
  cyl(v, 0, 16, -10, 6.2, 2, (x, y) => y === 1 ? 0xe2b452 : pink);
  sphere(v, 0, 18, -10, 7.6, 9, 7.6, (a, b) => b > 6 ? 0xfdf0f3 : (b > 3 ? 0xfbe0e8 : 0xf7cfdb), { half: true });
  m.box(-.7, 27, -10.7, 1.4, 1, 1.4, gold, .4).box(-.35, 28, -10.35, .7, 2.6, .7, gold, .45).box(-.6, 30.4, -10.6, 1.2, 1.2, 1.2, gold, .5);
  v.into(m);
  // pool + path + cypresses + diyas
  m.box(-7.5, -.02, 7, 15, .1, 28, 0xe3cfa8).box(-4.2, -.01, 7, 8.4, .2, 26, sand).box(-3.4, .02, 7.6, 6.8, .2, 24.8, night ? 0x3f6fb0 : 0x7cc6e6, night ? .35 : .3, .02);
  const tv = new Vox(); for (let z = 9; z <= 31; z += 5.5) { tree(tv, -10, Math.round(z), 'cypress'); tree(tv, 10, Math.round(z), 'cypress'); }
  tv.into(m);
  for (let z = 8; z < 33; z += 2.5) for (const x of [-4.6, 4.2]) m.box(x, .2, z, .4, .4, .4, 0xffa640, 1, 0);
  return m.upload();
}
const lawn = new Mesh().box(-500, -1, -300, 1400, 1, 700, 0x78ad55, 0, .02).upload();
function buildGarden() {
  const m = new Mesh(), v = new Vox();
  cyl(v, 0, 0, -6, 4.5, 1, 0xe7d0a8); cyl(v, 0, 1, -6, 4.5, 1, (x, y, z) => x * x + z * z > 12 ? 0xe7d0a8 : 0x6fc3e8, 0);
  for (let y = 1; y < 5; y++) v.set(0, y, -6, 0xe7d0a8);
  cyl(v, 0, 5, -6, 1.6, 1, 0xe7d0a8);
  v.into(m);
  m.box(-3.6, 1.6, -9.6, 7.2, .1, 7.2, 0x6fc3e8, .45, 0);
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 6; i++) m.box(sx * 12 - 2 + (i % 3) * 1.4, 0, -2 + Math.floor(i / 3) * 1.6 - 1, 1.2, 1, 1.2, 0x2f6a3c).box(sx * 12 - 1.8 + (i % 3) * 1.4, 1, -2.8 + Math.floor(i / 3) * 1.6, .8, .7, .8, i % 2 ? 0xffb01f : 0xf06a12, .2);
    m.box(sx * 9 - .2, 0, 6, .4, 8, .4, 0x3a2d28).box(sx * 9 - .7, 8, 5.5, 1.4, 1.4, 1.4, 0xffcf75, 1).box(sx * 9 - .9, 9.4, 5.3, 1.8, .4, 1.8, 0x3a2d28);
  }
  for (let i = 0; i < 40; i++) { const a = rnd() * 2 * PI, r = 16 + rnd() * 30; m.box(Math.cos(a) * r, 0, Math.sin(a) * r * .5 + 8, .6, .5, .6, [0xff6f91, 0xffd166, 0xffffff, 0xf06a12][i % 4], .1); }
  return m.upload();
}
function room(o, bride) {
  const m = new Mesh(o), wall = bride ? 0xf6d4dc : 0xf1e1c6, v = new Vox();
  m.box(-12, -.5, -9, 24, .5, 22, bride ? 0xa0674a : 0x8a5a3c).box(-6, 0, -5, 12, .06, 9, bride ? 0xc23b6a : 0x9b2335).box(-6.3, 0, -5.3, 12.6, .04, 9.6, 0xe1b24a, .1, 0);
  m.box(-12, 0, -9.5, 24, 18, .5, wall).box(-12.5, 0, -9, .5, 18, 22, wall).box(12, 0, -9, .5, 18, 22, wall);
  for (let x = -10; x < 11; x += 5) m.box(x, 1, -9.05, 3.6, 5, .1, bride ? 0xf2bfcb : 0xe6d2ae);
  m.box(-12, 17, -9.4, 24, .8, .6, 0xe1b24a, .1);
  // window with daylight + curtains
  m.box(-9, 6, -9.1, 5, 7, .2, 0xfff3d1, 1).box(-9.3, 12.9, -9.2, 5.6, .5, .4, 0xe1b24a).box(-10.2, 5.5, -9.2, 1.4, 8, .4, bride ? 0xe85d8a : 0x9b2335).box(-4.2, 5.5, -9.2, 1.4, 8, .4, bride ? 0xe85d8a : 0x9b2335);
  // mirror
  m.box(1.5, 4, -9.1, 6.4, 10, .4, 0xd4a843, .2).box(2.1, 4.6, -8.75, 5.2, 8.8, .1, 0xc7e6ef, .45, 0).box(2.5, 9.5, -8.7, 1, 3, .05, 0xffffff, .5, 0);
  if (bride) m.box(1, 0, -8.9, 7.4, 3.2, 3, 0xf3e3d0).box(.8, 3.2, -9.1, 7.8, .4, 3.4, 0xe1b24a, .1).box(3, 3.6, -8, 1.4, .9, 1, 0xa3132f).box(5.4, 3.6, -8, .7, 1.3, .7, 0xe1b24a, .3);
  // lamp + flowers
  m.box(9, 0, -6, .6, 6, .6, 0xc9a24a).box(8.3, 6, -6.7, 2, 1.6, 2, 0xffe2a8, .9);
  m.box(-8, 0, -6.5, 1.4, 2, 1.4, 0x3b7bb5).box(-8.6, 2, -7.1, 2.6, 1.8, 2.6, bride ? 0xff7aa2 : 0xffb01f, .2);
  return m.upload();
}
function buildLake() {
  const m = new Mesh([-400, 0, 0]), v = new Vox();
  m.box(-200, -.9, -200, 400, .2, 186, 0x2f6fa8, .35, .02);
  m.box(-200, -1, -14, 400, 1, 40, 0x8fbf63, 0, .02).box(-200, -.02, -14, 400, .1, 2.5, 0xcfa56a);
  m.box(-200, -.02, -4, 400, .12, 7, 0xd9b98a, 0, .02);
  for (let i = 0; i < 26; i++) { const x = -90 + i * 7 + rnd() * 3, h = 6 + rnd() * 14; m.box(x, -1, -190, 14 + rnd() * 10, h, 8, 0x5b4a86, .25 + (h / 40), .04); }
  sphere(v, 0, 8, -180, 9, 9, 1, 0xffd28a, { e: 1 }); v.into(m);
  const tv = new Vox(); tree(tv, 40, -8, 'blossom'); for (const x of [-30, -12, 8, 22, 60, 74]) tree(tv, x, -10, 'cypress'); tv.into(m);
  for (let x = -40; x < 90; x += 9) m.box(x, 0, 3.6, .4, 4.5, .4, 0x3a2d28).box(x - .4, 4.5, 3.2, 1.2, 1.2, 1.2, 0xffc46b, 1);
  return m.upload();
}
function buildTerrace() {
  const m = new Mesh([700, 0, 0]);
  m.box(-30, -1, -30, 60, 1, 60, 0xc9b8a8);
  for (let x = -14; x < 14; x += 2) for (let z = -14; z < 14; z += 2) if ((x + z) % 4 === 0) m.box(x, -.98, z, 2, 1, 2, 0xe9dccd, 0, .02);
  m.box(-16, 0, -16, 32, 2.6, 1.2, 0xe6d6c4).box(-16, 0, -16, 1.2, 2.6, 32, 0xe6d6c4).box(14.8, 0, -16, 1.2, 2.6, 32, 0xe6d6c4);
  for (const [x, z] of [[-15, -15], [15, -15], [-15, 10], [15, 10]]) m.box(x - .3, 0, z - .3, .6, 11, .6, 0x5a4a44);
  for (let i = 0; i < 18; i++) { const a = i / 18 * 2 * PI; m.box(Math.sin(a) ** 3 * 9 * .62 - .35, 0, -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) * .34 - 1.5, .7, .9, .7, 0xfff0d6, .6); }
  const v = new Vox(); sphere(v, -30, 46, -120, 5, 5, 1, 0xfff6dc, { e: 1 }); v.into(m);
  for (let i = 0; i < 16; i++) m.box(-60 + i * 8 + rnd() * 4, -1, -100, 6, 6 + rnd() * 14, 6, 0x2a2450, .1);
  return m.upload();
}
function buildMandap() {
  const m = new Mesh([1000, 0, 0]), v = new Vox();
  m.box(-40, -1, -40, 80, 1, 80, 0x6d2a3a, 0, .02);
  m.box(-13, 0, -13, 26, 1, 26, 0xf6ead2).box(-13.3, .7, -13.3, 26.6, .35, 26.6, 0xe1b24a, .15);
  for (let r = 0; r < 3; r++) for (let i = 0; i < 24; i++) { const a = i / 24 * 2 * PI, rr = 6 + r * 1.3; m.box(Math.cos(a) * rr - .5, 1, Math.sin(a) * rr - .5, 1, .1, 1, [0xf06a12, 0xffb01f, 0xd8233f][(i + r) % 3], .25, 0); }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * 10, z = sz * 10;
    for (let y = 1; y < 15; y++) v.set(x, y, z, y % 2 ? 0xf06a12 : 0xffb01f, .15);
    v.set(x, 1, z, 0xe1b24a);
  }
  v.into(m);
  m.box(-11.5, 15, -11.5, 23, 1.4, 23, 0xb3192e).box(-11.8, 14.6, -11.8, 23.6, .5, 23.6, 0xe1b24a, .2);
  for (let i = 0; i < 12; i++) for (const s of [-1, 1]) { const x = -10 + i * 1.8, h = 1 + Math.abs(Math.sin(i * .9)) * 1.6; m.box(x, 14.6 - h, s * 11.4 - .15, 1.6, h, .3, i % 2 ? 0xb3192e : 0xe1b24a, .1); m.box(s * 11.4 - .15, 14.6 - h, x, .3, h, 1.6, i % 2 ? 0xb3192e : 0xe1b24a, .1); }
  m.box(-.3, 16.4, -.3, .6, 2.5, .6, 0xe1b24a, .4).box(-.9, 18.5, -.9, 1.8, 1.8, 1.8, 0xe1b24a, .5);
  m.box(-1.8, 1, -1.8, 3.6, 1.5, 3.6, 0xa0522d).box(-2, 2.3, -2, 4, .3, 4, 0xe1b24a, .2).box(-1.3, 2.2, -1.3, 2.6, .3, 2.6, 0x3a1a0e);
  for (const [x, z] of [[-3, 3.2], [3, 3.2]]) m.box(x - .3, 1, z - .3, .6, 1, .6, 0xe1b24a).box(x - .2, 2, z - .2, .4, .4, .4, 0xffb347, 1);
  for (let i = 0; i < 30; i++) { const x = -36 + i * 2.5; m.box(x, 0, -30, .5, 12 + Math.sin(i) * 2, .5, 0x3a2532); }
  return m.upload();
}

let SETS = null, CH = null;
function build() {
  SETS = { palace: buildPalace(false), palaceN: buildPalace(true), garden: buildGarden(), groomRoom: room([300, 0, 0], false), brideRoom: room([400, 0, 0], true), lake: buildLake(), terrace: buildTerrace(), mandap: buildMandap() };
  // swing
  SETS.swing = new Mesh().box(-4, -.45, -1.2, 8, .45, 2.4, 0x8a5a3c).box(-4.2, -.1, -1.3, 8.4, .2, 2.6, 0xe1b24a, .1)
    .box(-3.7, 0, -.15, .3, 11, .3, 0xd9c49a).box(3.4, 0, -.15, .3, 11, .3, 0xd9c49a).upload();
  CH = { gW: groom('sherwani', true), gK: groom('kurta', false), gB: groom('bandh', false), bR: bride('red', true), bP: bride('pink', false), bM: bride('mint', false), guests: [0, 1, 2, 3, 4, 5, 6, 7].map(guest) };
}

/* ---------------- story: lights, camera, action ---------------- */
const LIGHT = {
  dusk: { top: 0x3b3f8f, bot: 0xffb38a, glow: 0x5a2a10, hz: .45, fog: 0xe9a38f, fr: [140, 420], L: [.35, -.45, -.82], LC: [1.0, .86, .7], AC: [.52, .46, .62] },
  room: { top: 0, bot: 0, glow: 0, hz: .5, fog: 0xf1e1c6, fr: [60, 200], L: [.5, -.6, -.6], LC: [.9, .82, .7], AC: [.62, .54, .48] },
  gold: { top: 0x78b4e6, bot: 0xffdcae, glow: 0x4a2a10, hz: .42, fog: 0xf3d6b5, fr: [130, 440], L: [.45, -.55, -.7], LC: [1.0, .9, .74], AC: [.55, .58, .64] },
  sunset: { top: 0x5b3f8f, bot: 0xff9a6b, glow: 0x7a3010, hz: .46, fog: 0xf59a7a, fr: [90, 330], L: [.5, -.4, -.75], LC: [1.0, .74, .55], AC: [.6, .47, .62] },
  night: { top: 0x0f1440, bot: 0x3a3170, glow: 0x24143a, hz: .45, fog: 0x1d1a40, fr: [90, 300], L: [.35, -.6, -.7], LC: [.85, .78, .9], AC: [.7, .6, .68] },
  wed: { top: 0x1a0f2e, bot: 0x5a2340, glow: 0x3a1010, hz: .45, fog: 0x3a1830, fr: [110, 340], L: [.3, -.75, -.55], LC: [1.0, .86, .7], AC: [.74, .58, .58] },
  palN: { top: 0x090c2a, bot: 0x3a2a6a, glow: 0x2a1840, hz: .42, fog: 0x261d4a, fr: [190, 560], L: [.25, -.6, -.75], LC: [.8, .76, .95], AC: [.66, .6, .74] },
};
const CARDS = [ // [from, to, small, big, under]
  [.8, 5.6, 'June 2026', 'Ek kahaani shuru hui\u2026', ''],
  [6.3, 8.9, 'Dulha', 'Anukul', ''],
  [9.3, 11.9, 'Dulhan', 'Anjali', ''],
  [12.6, 18.2, 'Chapter 1', 'June mein mile', 'pehli nazar, pehli muskaan'],
  [19.0, 24.6, '', 'Ek gulaab\u2026', 'aur dil ne keh diya'],
  [25.6, 31.6, 'Chapter 2', '8 mahine', 'baatein, chai aur lambi raatein'],
  [32.4, 39.6, '', 'Har din, thoda aur pyaar', ''],
  [40.6, 46.2, 'Chapter 3', 'Phir ek sawaal\u2026', ''],
  [48.6, 52.6, '', 'Haan!', ''],
  [53.6, 61.0, 'Chapter 4', 'Shubh Vivah', '27 February 2027'],
  [61.8, 69.4, '', 'Saat phere', 'saat vachan, saat janam'],
  [70.6, 76.0, '8 mahine ki kahaani', 'compiled for forever', ''],
];
const BEAT5 = 17 / 24; // a beat in the wedding section
const W0 = 1000, TZ = 700, LX = -400;

function scene(t) {
  if (t < 6) return 'palace'; if (t < 9) return 'groom'; if (t < 12) return 'bride'; if (t < 25) return 'meet';
  if (t < 32) return 'walk'; if (t < 40) return 'swing'; if (t < 53) return 'propose'; if (t < 70) return 'wed'; return 'finale';
}
const CUTS = [6, 9, 12, 25, 32, 40, 53, 70];

const bP = new Batch(900), bA = new Batch(1400);
function sparkle(x, y, z, t, k, col = [1, .9, .6], sz = .5) { const a = Math.max(0, Math.sin(t * 5 + k * 2.3)); if (a > .05) bA.box(x, y, z, sz * a, sz * a, sz * a, col.map((c) => c * a)); }
function stars(t, cx, cz, n = 70, y0 = 60) {
  for (let i = 0; i < n; i++) { const a = hash(i) * PI * 1.2 - PI * 1.1, r = 220, y = y0 + hash(i + 50) * 120; const tw = .5 + .5 * Math.sin(t * 2 + i); bA.box(cx + Math.cos(a) * r, y, cz + Math.sin(a) * r, 1.3, 1.3, 1.3, [tw, tw, tw * .9]); }
}
function petals(t, t0, cx, cy, cz, n, spread, alpha = 1, fall = 3.5) {
  for (let i = 0; i < n; i++) {
    const life = 6, tt = ((t - t0) + hash(i) * life) % life, x = cx + (hash(i + 9) - .5) * spread + Math.sin(tt * 1.3 + i) * 2, z = cz + (hash(i + 19) - .5) * spread * .6;
    const y = cy - tt * fall + hash(i + 29) * 4, fl = .25 + .5 * Math.abs(Math.sin(tt * 4 + i));
    const c = [[1, .44, .57], [1, .76, .82], [1, .82, .4], [.94, .14, .37], [1, .55, .2]][i % 5];
    if (y > 0) bP.box(x, y, z, .55 * alpha, .55 * fl * alpha, .55 * alpha, c, .3);
  }
}
function firework(t, t0, x, y, z, col, n = 26, r = 14, heart = false) {
  const p = (t - t0) / 1.8; if (p <= 0 || p > 1) return;
  if (p < .18) { const q = p / .18; bA.box(x, y - 30 * (1 - q), z, .6, 1.5, .6, col); return; }
  const k = ease((p - .18) / .82), fade = 1 - k;
  for (let i = 0; i < n; i++) {
    let dx, dy;
    if (heart) { const a = i / n * 2 * PI; dx = 16 * Math.sin(a) ** 3 / 16; dy = (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) / 16; }
    else { const a = i / n * 2 * PI; dx = Math.cos(a); dy = Math.sin(a); }
    const px = x + dx * r * k, py = y + dy * r * k - 4 * k * k;
    bA.box(px, py, z, .9, .9, .9, col.map((c) => c * fade * 1.3));
    bA.box(px - dx * 1.2 * k, py - dy * 1.2 * k + .6, z, .5, .5, .5, col.map((c) => c * fade * .6));
  }
}
function flames(t, x, y, z, s = 1) {
  for (let i = 0; i < 16; i++) {
    const life = .7 + hash(i) * .4, tt = ((t + hash(i + 3) * 3) % life) / life;
    const px = x + (hash(i + 7) - .5) * 2 * s * (1 - tt), pz = z + (hash(i + 11) - .5) * 2 * s * (1 - tt), py = y + tt * 3.2 * s;
    const c = tt < .35 ? [1, .85, .4] : tt < .7 ? [1, .5, .1] : [.7, .15, .05], f = (1 - tt);
    bA.box(px, py, pz, .7 * s * f + .2, .9 * s * f + .2, .7 * s * f + .2, c.map((v) => v * (.6 + .5 * f)));
  }
}

function camAt(t) {
  const sc = scene(t);
  if (sc === 'palace') { const k = ease(seg(t, 0, 6)); return [[lerp(-10, 0, k), lerp(34, 13, k), lerp(70, 26, k)], [0, lerp(30, 22, k), -70]]; }
  if (sc === 'groom') { const k = ease(seg(t, 6, 9)); return [[300 + lerp(-5, -1.5, k), 9.5, lerp(24, 19, k)], [300 + 3.5, 8, -3]]; }
  if (sc === 'bride') { const k = ease(seg(t, 9, 12)); return [[400 + lerp(5, 2.5, k), 9, lerp(24, 19, k)], [400 - 1, 8, -2]]; }
  if (sc === 'meet') {
    if (t < 19.5) { const k = ease(seg(t, 12, 19.5)); return [[lerp(-6, 0, k), lerp(11, 9, k), lerp(36, 30, k)], [0, 7, 0]]; }
    const k = ease(seg(t, 19.5, 25)), a = lerp(.3, -.15, k); return [[Math.sin(a) * 25, 9, 2 + Math.cos(a) * 25], [0, 7.5, 2]];
  }
  if (sc === 'walk') { const k = seg(t, 25, 32), x = LX + lerp(-6, 16, k); return [[x + .4, 8.5, 31], [x + .4, 6.5, 0]]; }
  if (sc === 'swing') { const k = ease(seg(t, 32, 40)); return [[LX + 40 + lerp(9, 3, k), lerp(8, 9, k), lerp(26, 19, k)], [LX + 40, lerp(7, 9, k), -3]]; }
  if (sc === 'propose') {
    if (t < 44) { const k = ease(seg(t, 40, 44)); return [[TZ + lerp(-4, 0, k), 9, lerp(30, 24, k)], [TZ, 7, 0]]; }
    if (t < 49.5) { const k = ease(seg(t, 44, 49.5)); return [[TZ + lerp(1.5, 3, k), 7.5, lerp(25, 21, k)], [TZ, 5.5, 0]]; }
    const k = ease(seg(t, 49.5, 53)); return [[TZ + lerp(2, 0, k), lerp(8, 12, k), lerp(22, 32, k)], [TZ, lerp(8, 18, k), lerp(0, -20, k)]];
  }
  if (sc === 'wed') {
    if (t < 57.5) { const k = ease(seg(t, 53, 57.5)), a = lerp(.7, .25, k); return [[W0 + Math.sin(a) * 40, lerp(22, 15, k), Math.cos(a) * 40], [W0, 6, 0]]; }
    if (t < 62) { const k = ease(seg(t, 57.5, 62)); return [[W0 + lerp(-5, 5, k), 10, 27], [W0, 8, 3]]; }
    if (t < 68.5) { const k = seg(t, 62, 68.5), a = lerp(.5, -.8, k); return [[W0 + Math.sin(a) * 30, 17, Math.cos(a) * 30], [W0, 4.5, 0]]; }
    const k = ease(seg(t, 68.5, 70)); return [[W0, lerp(10, 14, k), lerp(20, 26, k)], [W0, 8, 3]];
  }
  const k = ease(seg(t, 70, 80)); return [[lerp(0, 0, k), lerp(8.5, 24, k), lerp(20, 70, k)], [0, lerp(8, 24, k), lerp(4, -50, k)]];
}

function act(t) {
  const sc = scene(t), q = (o) => Object.assign({ blink: false }, o);
  if (sc === 'palace') {
    drawMesh(lawn); drawMesh(SETS.palace); drawMesh(SETS.garden);
    for (let i = 0; i < 24; i++) sparkle((hash(i) - .5) * 80, 4 + hash(i + 3) * 18, -20 + hash(i + 5) * 50, t, i, [1, .9, .5], .5);
    return 'dusk';
  }
  if (sc === 'groom') {
    drawMesh(SETS.groomRoom); const C = CH.gW, k = seg(t, 7.1, 8.0);
    const r = drawChar(C, q({ x: 304, z: -3.5, ry: lerp(PI * .92, .35, ease(k)), aR: t < 7.6 ? [-.5, -2.55 + Math.sin(t * 6) * .1] : [lerp(-.5, -1.2, seg(t, 7.6, 8.2)), lerp(-2.55, -.6, seg(t, 7.6, 8.2))], aL: [0, 0], hd: [0, t > 8 ? -.08 : .05, t > 8 ? .08 : 0], blink: blinkAt(t, 1) }));
    return 'room';
  }
  if (sc === 'bride') {
    drawMesh(SETS.brideRoom); const C = CH.bR, k = seg(t, 10.3, 11.2);
    drawChar(C, q({ x: 398.5, z: -2, ry: .25, aR: [lerp(-.5, -.25, k), lerp(-2.65, -.4, ease(k))], aL: [lerp(0, -2.2, ease(seg(t, 10.6, 11.4))), lerp(0, -.5, ease(seg(t, 10.6, 11.4)))], hd: [lerp(.15, -.1, k), lerp(0, .18, k), lerp(.05, -.2, k)], blink: blinkAt(t, 2) || (t > 11.2 && t < 11.5) }));
    return 'room';
  }
  if (sc === 'meet') {
    drawMesh(lawn); drawMesh(SETS.palace); drawMesh(SETS.garden);
    const kw = seg(t, 12.4, 17.2), walking = t < 17.2;
    const gx = lerp(-15, -2.6, kw), bx = lerp(15, 2.6, kw), close = ease(seg(t, 21, 22.2)) * .8;
    const ph = (t - 12.4) * 7;
    const look = seg(t, 17.2, 18);
    const offer = ease(seg(t, 20, 20.8)), taken = t > 22;
    const turn = ease(seg(t, 17.4, 18.6)) * .5;
    const g = drawChar(CH.gK, q({ x: gx, z: 2, ry: PI / 2 - turn, walk: ph, wa: walking ? 1 : 0, aR: [-1.35 * offer * (taken ? 1 - seg(t, 22, 22.6) : 1), 0], aL: [0, 0], hd: [0, 0, .06 * look], blink: blinkAt(t, 3) }));
    const b = drawChar(CH.bP, q({ x: bx - close, z: 2, ry: -PI / 2 + turn, walk: ph + 1, wa: walking ? 1 : 0, aR: taken ? [-1.3, 0] : [-.9 * seg(t, 21.3, 22), 0], aL: taken ? [lerp(0, -2.3, seg(t, 22.4, 23)), -.3] : [0, 0], hd: [0, .12 * seg(t, 22, 23), -.12 * look], sway: Math.sin(t * 2), blink: blinkAt(t, 4) }));
    const hand = pos((taken ? b : g).hand(taken ? -1 : -1));
    if (offer > 0) drawMesh(roseMesh, chain(T(hand[0], hand[1] + 1, hand[2]), RZ(taken ? .2 : -.2)));
    const hp = seg(t, 18, 18.5), hf = 1 - seg(t, 20, 20.6);
    if (hp > 0 && hf > 0) drawMesh(heartMesh, chain(T(0, 15 + hp * 2 + Math.sin(t * 3) * .4, 2), RY(Math.sin(t * 1.5) * .4), S(.55 * Math.min(1, hp * 1.3) * hf + .01)), [1, 1, 1], 1);
    for (let i = 0; i < 14; i++) { const tt = ((t - 12) * .5 + hash(i)) % 1; bA.box((hash(i + 2) - .5) * 4, 1.8 + tt * 4, -6 + (hash(i + 4) - .5) * 4, .4, .4, .4, [.55 * (1 - tt), .8 * (1 - tt), 1 * (1 - tt)]); }
    if (t > 22.5) petals(t, 22.5, 0, 22, 2, 30, 26, seg(t, 22.5, 23.5));
    return 'gold';
  }
  if (sc === 'walk') {
    drawMesh(SETS.lake);
    const x = LX + lerp(-10, 12, seg(t, 25, 32)), ph = (t - 25) * 6.5;
    drawChar(CH.bP, q({ x: x + 2.4, z: 2.6, ry: PI / 2 - .25, walk: ph + PI, wa: .8, aR: [0, -.3], hd: [-.4, 0, 0], blink: blinkAt(t, 1) }));
    drawChar(CH.gK, q({ x: x - 3.4, z: 1.2, ry: PI / 2 - .25, walk: ph, wa: .8, aL: [0, .3], hd: [-.5, 0, 0], blink: blinkAt(t, 2) }));
    for (let i = 0; i < 20; i++) { const tt = ((t - 25) * .08 + hash(i)) % 1; const c = .9 * (1 - tt * .5); bA.box(LX - 30 + hash(i + 1) * 90, 2 + tt * 40, -30 - hash(i + 2) * 60, 1.1, 1.4, 1.1, [c, c * .55, c * .2]); }
    return 'sunset';
  }
  if (sc === 'swing') {
    drawMesh(SETS.lake);
    const sw = Math.sin((t - 32) * 1.9) * .28 * seg(t, 32, 33.2), pv = [LX + 40, 15, -3];
    const Ms = chain(T(...pv), RX(sw), T(0, -11, 0));
    drawMesh(SETS.swing, Ms);
    const lean = ease(seg(t, 35.5, 36.6));
    drawChar(CH.gK, q({ x: -1.9, y: -3.4, z: .3, ry: 0, sit: true, aL: [-.3, .3 * lean], aR: [-.3, 0], hd: [lerp(0, .25, lean), 0, 0], blink: blinkAt(t, 3) }), Ms);
    drawChar(CH.bP, q({ x: 1.9 - lean * .4, y: -4.0, z: .3, ry: 0, sit: true, aR: [-.3, -.2], aL: [-.3, 0], hd: [lerp(0, -.25, lean), .1 * lean, .28 * lean], blink: blinkAt(t, 1) || lean > .9 }), Ms);
    petals(t, 32, LX + 40, 20, -3, 34, 22);
    for (let i = 0; i < 6; i++) { const t0 = 36.5 + i * .45, p = seg(t, t0, t0 + 2.4); if (p > 0 && p < 1) drawMesh(heartMesh, chain(T(LX + 40 + (hash(i) - .5) * 10, 10 + p * 9, -2), S(.22 * Math.sin(p * PI) + .01)), [1, 1, 1], 1); }
    return 'sunset';
  }
  if (sc === 'propose') {
    drawMesh(SETS.terrace);
    const kneel = ease(seg(t, 44.2, 45.4)) * (1 - ease(seg(t, 50.2, 51)));
    const ring = ease(seg(t, 45.2, 46)) * (1 - seg(t, 50.2, 50.6));
    const hug = ease(seg(t, 50.6, 51.6));
    const shy = ease(seg(t, 46.6, 47.4)) * (1 - ease(seg(t, 49, 49.8)));
    const nod = t > 49.3 && t < 50.3 ? Math.sin((t - 49.3) * PI * 4) * .22 : 0;
    const gx = TZ - lerp(2.6, 1.3, hug), bx = TZ + lerp(2.6, 1.3, hug);
    const g = drawChar(CH.gB, q({ x: gx, z: 0, ry: PI / 2 - .45 * (1 - hug), kneel, aR: [lerp(-1.45 * ring, -1.5, hug), lerp(0, .35, hug)], aL: [lerp(0, -1.5, hug), lerp(0, -.35, hug)], hd: [0, -.15 * kneel, 0], blink: blinkAt(t, 1) }));
    drawChar(CH.bM, q({ x: bx, z: 0, ry: -PI / 2 + .45 * (1 - hug), aR: [lerp(-2.5 * shy, -1.5, hug), lerp(-.5 * shy, .35, hug)], aL: [lerp(-2.5 * shy, -1.5, hug), lerp(.5 * shy, -.35, hug)], hd: [0, .25 * kneel + nod, .1 * hug], blink: blinkAt(t, 2) || hug > .8 }));
    if (ring > .01) { const h = pos(g.hand(-1)); drawMesh(ringMesh, chain(T(h[0] + .2, h[1] + .3, h[2]), RY(PI / 2), S(ring))); sparkle(h[0] + .3, h[1] + 1.4, h[2], t * 2, 1, [1, 1, .85], .7); }
    for (let i = 0; i < 4; i++) for (let j = 0; j < 14; j++) {
      const [ax, az, bx2, bz2] = [[-15, -15, 15, -15], [-15, -15, -15, 10], [15, -15, 15, 10], [-15, 10, 15, 10]][i], u = j / 13;
      const c = [[1, .8, .45], [1, .5, .6], [.6, .8, 1]][(i + j) % 3], tw = .6 + .4 * Math.sin(t * 3 + i * 5 + j);
      bA.box(TZ + lerp(ax, bx2, u), 10.6 - Math.sin(u * PI) * 2.4, lerp(az, bz2, u), .45, .45, .45, c.map((v) => v * tw));
    }
    for (let i = 0; i < 18; i++) { const a = i / 18 * 2 * PI; flames(t + i * .37, TZ + Math.sin(a) ** 3 * 9 * .62, .9, -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) * .34 - 1.5 + .35, .14); }
    stars(t, TZ, 0, 70, 30);
    firework(t, 51.0, TZ - 6, 34, -24, [1, .35, .55], 30, 9, true);
    firework(t, 51.5, TZ + 10, 30, -30, [1, .8, .35], 24, 10);
    firework(t, 52.0, TZ - 14, 28, -34, [.5, .8, 1], 24, 9);
    return 'night';
  }
  if (sc === 'wed') {
    drawMesh(SETS.mandap);
    const beat = (t - 53) / BEAT5, bounce = Math.abs(Math.sin(beat * PI)) * .5;
    CH.guests.forEach((C, i) => {
      const a = PI - 1.25 + i * .36, r = 18 + (i % 2) * 3, x = W0 + Math.sin(a) * r, z = Math.cos(a) * r;
      const up = Math.sin(beat * PI + i) > 0, arms = i % 3 === 0 ? [[-2.8, .5], [-2.8, -.5]] : (up ? [[-2.6, .9], [-.3, -.2]] : [[-.3, .2], [-2.6, -.9]]);
      drawChar(C, q({ x, z, ry: a + PI + Math.sin(beat * PI * .5 + i) * .3, bob: bounce * (i % 2 ? 1 : .7), aL: arms[0], aR: arms[1], hd: [0, 0, Math.sin(beat * PI + i) * .12], blink: blinkAt(t, i) }));
    });
    const dx = W0 + 17, dz = -7;
    const D = drawChar(CH.guests[0], q({ x: dx, z: dz, ry: -1.9, bob: bounce * .6, aL: [-1.1 - Math.max(0, Math.sin(beat * PI * 2)) * .6, .5], aR: [-1.1 - Math.max(0, -Math.sin(beat * PI * 2)) * .6, -.5] }));
    drawMesh(dholMesh, chain(D.Mt, T(0, 5.4, 2.4)));
    flames(t, W0, 2.6, 0, 1);
    // the couple
    let gq, bq;
    const jm = t >= 57.5 && t < 62, ph = t >= 62 && t < 68.5;
    if (ph) {
      const k = seg(t, 62.3, 68.2), ang = ease(k) * 2 * PI * 1.0 + PI / 2, R = 6.2;
      const walkP = (t - 62) * 6.5;
      gq = { x: W0 + Math.cos(ang) * R, z: Math.sin(ang) * R, ry: -ang, walk: walkP, wa: .7 };
      const ang2 = ang - .62; bq = { x: W0 + Math.cos(ang2) * R, z: Math.sin(ang2) * R, ry: -ang2, walk: walkP + PI, wa: .7 };
    } else if (jm) {
      gq = { x: W0 - 2.4, z: 4, ry: PI / 2 - .65 }; bq = { x: W0 + 2.4, z: 4, ry: -PI / 2 + .65 };
    } else {
      gq = { x: W0 - 2.6, z: 5, ry: t < 57.5 ? .1 : 0 }; bq = { x: W0 + 2.6, z: 5, ry: t < 57.5 ? -.1 : 0 };
    }
    const lift1 = jm ? Math.sin(seg(t, 57.7, 59.5) * PI) : 0, lift2 = jm ? Math.sin(seg(t, 59.8, 61.6) * PI) : 0;
    const g = drawChar(CH.gW, q(Object.assign(gq, { aL: [-2.4 * lift2, 0], aR: [-2.4 * lift2, 0], hd: [0, -.1 * lift1, 0], blink: blinkAt(t, 1) })));
    const b = drawChar(CH.bR, q(Object.assign(bq, { aL: [-2.4 * lift1, 0], aR: [-2.4 * lift1, 0], hd: [0, -.1 * lift2, 0], blink: blinkAt(t, 2) })));
    // garlands: bride's to groom, then groom's to bride
    const onG = chain(g.Mt, T(0, 8.3, .3), RX(.45)), onB = chain(b.Mt, T(0, 7.6, .3), RX(.45));
    const gHeld = (M, k) => { const h1 = pos(M.hand(1)), h2 = pos(M.hand(-1)); return T((h1[0] + h2[0]) / 2, (h1[1] + h2[1]) / 2 + k, (h1[2] + h2[2]) / 2); };
    const k1 = seg(t, 58.4, 59.5), k2 = seg(t, 60.5, 61.6);
    if (t < 58.4) drawMesh(garland, chain(gHeld(b, 0), RX(PI / 2.3)));
    else if (t < 59.5) { const h = gHeld(b, 1.2), o = onG; const M = I(); for (let i = 0; i < 16; i++) M[i] = lerp(h[i] * (i < 12 ? 0 : 1) + (i < 12 ? RX(PI / 2.3)[i] : 0), o[i], ease(k1)); drawMesh(garland, M); }
    else drawMesh(garland, onG);
    if (t < 60.5) { if (t >= 57.5) drawMesh(garland, chain(gHeld(g, 0), RX(PI / 2.3))); }
    else if (t < 61.6) { const h = gHeld(g, 1.2), o = onB; const M = I(); for (let i = 0; i < 16; i++) M[i] = lerp(h[i] * (i < 12 ? 0 : 1) + (i < 12 ? RX(PI / 2.3)[i] : 0), o[i], ease(k2)); drawMesh(garland, M); }
    else drawMesh(garland, onB);
    // gathbandhan knot during the pheras
    if (ph) { const a = pos(chain(g.Mt, T(-1.4, 4, 1.3))), c = pos(chain(b.Mt, T(-1.2, 4, 1.1))); for (let i = 0; i <= 12; i++) { const u = i / 12; bP.box(lerp(a[0], c[0], u), lerp(a[1], c[1], u) - Math.sin(u * PI) * 1.6, lerp(a[2], c[2], u), .32, .32, .32, i % 3 ? [.85, .1, .2] : [1, .75, .3], .3); } }
    for (let i = 0; i < 30; i++) { const x = W0 - 36 + i * 2.5; for (let j = 0; j < 3; j++) sparkle(x + j * .8, 12 + Math.sin(i) * 2 - j * 1.5, -30, t, i * 3 + j, [1, .78, .4], .6); }
    if (t > 59.3 && t < 62.5) petals(t, 59.3, W0, 22, 4, 24, 10, 1, 4.5);
    if (t > 68.3) petals(t, 68.3, W0, 26, 4, 90, 30, 1, 5);
    else petals(t, 53, W0, 30, 0, 26, 50, .8, 4);
    return 'wed';
  }
  // finale
  drawMesh(lawn); drawMesh(SETS.palaceN); drawMesh(SETS.garden);
  const hold = ease(seg(t, 70.5, 72));
  drawChar(CH.gW, q({ x: -2.3, z: 4, ry: lerp(.5, .12, hold), aL: [0, .34 * hold], hd: [lerp(.3, -.1, hold), -.05, .06 * hold], blink: blinkAt(t, 1) }));
  drawChar(CH.bR, q({ x: 2.3, z: 4, ry: lerp(-.5, -.12, hold), aR: [0, -.34 * hold], hd: [lerp(-.3, .1, hold), -.05, -.12 * hold], blink: blinkAt(t, 2) }));
  drawMesh(garland, chain(T(-2.3, 8.3, 4.3), RY(.12), RX(.45))); drawMesh(garland, chain(T(2.3, 7.6, 4.3), RY(-.12), RX(.45)));
  stars(t, 0, -60, 90, 70);
  const FW = [[71.2, -30, 70], [72.4, 25, 78], [73.4, 0, 92, 1], [74.8, -40, 84], [75.6, 38, 66], [77, -12, 98], [78.2, 20, 88, 1], [79.4, -32, 74], [80.6, 6, 96], [81.8, 34, 82], [83, -20, 90, 1], [84.2, 10, 76]];
  const cols = [[1, .4, .6], [1, .82, .35], [.5, .85, 1], [.8, .5, 1], [1, .55, .25]];
  FW.forEach(([t0, x, y, h], i) => firework(t, t0, x, y, -110 - (i % 3) * 12, cols[i % 5], h ? 34 : 28, h ? 14 : 16, !!h));
  if (t > 84.4) FW.slice(-3).forEach(([, x, y, h], i) => firework(84.4 + (t - 84.4) * 0 + .9, 84.4 - .1, x, y, -110 - (i % 3) * 12, cols[i % 5], 28, 16, !!h)); // rest frame: keep a burst
  petals(t, 70, 0, 26, 4, 40, 30, .9, 4);
  return 'palN';
}

/* ---------------- frame ---------------- */
let W = 300, Hh = 400;
function size() {
  const r = host.getBoundingClientRect(), dpr = Math.min(2.5, window.devicePixelRatio || 1);
  let w = (r.width || 300) * dpr, h = (r.height || 400) * dpr; const k = Math.min(1, Math.sqrt(MAXPIX / (w * h)));
  W = Math.max(120, Math.round(w * k)); Hh = Math.max(160, Math.round(h * k));
  if (cv.width !== W || cv.height !== Hh) { cv.width = W; cv.height = Hh; }
  host.style.setProperty('--fw', (r.width || 300) + 'px');
  host.style.setProperty('--fh', (r.height || 400) + 'px');
}
function render(t) {
  if (!SETS) build();
  size();
  const sc = scene(t), [eye, tgt] = camAt(t);
  gl.viewport(0, 0, W, Hh);
  gl.disable(gl.CULL_FACE); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND);
  gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  const asp = W / Hh, fov = asp < .8 ? .9 : .75;
  const VP = mul(persp(fov, asp, .5, 900), lookAt(eye, tgt));
  // pre-pick the light from the scene
  const lk = { palace: 'dusk', groom: 'room', bride: 'room', meet: 'gold', walk: 'sunset', swing: 'sunset', propose: 'night', wed: 'wed', finale: 'palN' }[sc];
  const Lt = LIGHT[lk];
  if (lk !== 'room') {
    gl.useProgram(SP); gl.depthMask(false);
    gl.uniform3fv(SU.top, hex(Lt.top)); gl.uniform3fv(SU.bot, hex(Lt.bot)); gl.uniform3fv(SU.glow, hex(Lt.glow)); gl.uniform1f(SU.hz, Lt.hz);
    gl.bindBuffer(gl.ARRAY_BUFFER, skyBuf); const sl = gl.getAttribLocation(SP, 'p');
    gl.enableVertexAttribArray(sl); gl.vertexAttribPointer(sl, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.disableVertexAttribArray(sl);
    gl.depthMask(true);
  }
  gl.useProgram(P);
  [A.p, A.n, A.c, A.e, A.u].forEach((a) => { if (a >= 0) gl.enableVertexAttribArray(a); });
  gl.uniformMatrix4fv(U.VP, false, VP); gl.uniform3fv(U.E, eye);
  const l = Lt.L, ln = Math.hypot(...l); gl.uniform3f(U.L, l[0] / ln, l[1] / ln, l[2] / ln);
  gl.uniform3fv(U.LC, Lt.LC); gl.uniform3fv(U.AC, Lt.AC); gl.uniform3fv(U.FC, hex(Lt.fog)); gl.uniform2fv(U.FR, Lt.fr);
  act(t);
  bP.draw(0);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false);
  bA.draw(1);
  gl.disable(gl.BLEND); gl.depthMask(true);
  [A.p, A.n, A.c, A.e, A.u].forEach((a) => { if (a >= 0) gl.disableVertexAttribArray(a); });
  overlay(t);
}
function overlay(t) {
  // dips between shots
  let dip = Math.max(1 - seg(t, 0, .6), 0);
  for (const c of CUTS) dip = Math.max(dip, (1 - Math.abs(t - c) / .22) * .85);
  fadeEl.style.opacity = clamp(dip).toFixed(2);
  const cd = CARDS.find(([a, b]) => t >= a && t < b);
  if (cd) {
    if (cB.textContent !== cd[3]) { cSm.textContent = cd[2]; cB.textContent = cd[3]; cEm.textContent = cd[4]; card.classList.toggle('big', cd[3].length < 12); }
    const o = Math.min(seg(t, cd[0], cd[0] + .7), 1 - seg(t, cd[1] - .6, cd[1]));
    card.style.opacity = o.toFixed(2); card.style.transform = `translateY(${((1 - o) * 8).toFixed(1)}px)`;
    card.style.letterSpacing = (.02 + (t - cd[0]) * .004).toFixed(3) + 'em';
  } else card.style.opacity = 0;
  [76.4, 78.2, 79.8].forEach((a, i) => { const o = seg(t, a, a + 1.1); tParts[i].style.opacity = o.toFixed(2); tParts[i].style.transform = `translateY(${((1 - o) * 10).toFixed(1)}px)`; });
  if (bar) bar.style.transform = `scaleX(${(t / DUR).toFixed(4)})`;
}

/* ---------------- sound: decoded once, played through Web Audio so it stays in sync ---------------- */
let ac = null, buf = null, src = null, sGain = null, startedAt = 0, offset = 0, loading = null;
function unlock() {
  if (ac) { if (ac.state === 'suspended') ac.resume(); return; }
  try { const AC = window.AudioContext || window.webkitAudioContext; ac = new AC(); sGain = ac.createGain(); sGain.connect(ac.destination); const b = ac.createBuffer(1, 1, 22050), s = ac.createBufferSource(); s.buffer = b; s.connect(ac.destination); s.start(0); } catch (e) { ac = null; }
}
['pointerdown', 'touchend', 'click', 'keydown'].forEach((ev) => document.addEventListener(ev, unlock, { capture: true, passive: true }));
function loadSound() {
  if (loading) return loading;
  loading = fetch(BASE + 'film.mp3').then((r) => r.arrayBuffer()).then((ab) => new Promise((res, rej) => {
    const a = ac || (() => { unlock(); return ac; })();
    if (!a) return rej(new Error('no audio'));
    const p = a.decodeAudioData(ab, res, rej); if (p && p.then) p.then(res, rej);
  })).then((b) => (buf = b)).catch(() => null);
  return loading;
}
const muted = () => { const mb = document.getElementById('mbtn'); return mb && mb.classList.contains('off') && !filmSound; };
let filmSound = false;
function soundStart(at) {
  if (!ac || !buf) return false;
  if (ac.state === 'suspended') ac.resume();
  soundStop();
  src = ac.createBufferSource(); src.buffer = buf; src.connect(sGain);
  const now = ac.currentTime; sGain.gain.cancelScheduledValues(now); sGain.gain.setValueAtTime(0, now); sGain.gain.linearRampToValueAtTime(muted() ? 0 : .9, now + .25);
  src.start(0, Math.min(at, buf.duration - .05)); startedAt = now - at; return true;
}
function soundStop() { if (src) { try { src.stop(); } catch (e) {} src.disconnect(); src = null; } }
const soundTime = () => (src && ac ? ac.currentTime - startedAt : null);

/* ---------------- playback, full screen ---------------- */
const PLAY = icon ? icon.innerHTML : '';
const AGAIN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="margin:0"><path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v5h5"/></svg>';
let t = 0, last = 0, playing = false, raf = 0, ended = false, started = false, userPaused = false, endTimer = 0;
const ph = document.createElement('div'); ph.className = 'anim-ph';
function enterFS() {
  if (host.classList.contains('fs')) return;
  const r = host.getBoundingClientRect(); ph.style.height = r.height + 'px'; ph.style.width = r.width + 'px';
  host.parentNode.insertBefore(ph, host); document.body.appendChild(host);
  host.classList.add('fs'); document.documentElement.classList.add('fl-lock');
  requestAnimationFrame(() => render(t));
}
function exitFS() {
  if (!host.classList.contains('fs')) return;
  try { if (document.fullscreenElement) document.exitFullscreen(); } catch (e) {}
  host.classList.remove('fs'); document.documentElement.classList.remove('fl-lock');
  if (ph.parentNode) { ph.parentNode.insertBefore(host, ph); ph.remove(); }
  requestAnimationFrame(() => render(t));
}
function announce(on) { try { window.dispatchEvent(new CustomEvent('storyfilm', { detail: on })); } catch (e) {} }
function frame(now) {
  if (!playing) return;
  const st = soundTime();
  if (st !== null) t = Math.min(DUR, st);
  else { const dt = last ? Math.min(.1, (now - last) / 1000) : 0; t = Math.min(DUR, t + dt); }
  last = now; render(t);
  if (t >= DUR) { finish(); return; }
  raf = requestAnimationFrame(frame);
}
function finish() {
  playing = false; ended = true; soundStop(); announce(false);
  host.classList.add('paused'); if (icon) icon.innerHTML = AGAIN; t = DUR; render(t);
  clearTimeout(endTimer); endTimer = setTimeout(exitFS, 2600);
}
async function play() {
  if (playing) return;
  if (ended) { ended = false; t = 0; }
  started = true; userPaused = false; clearTimeout(endTimer);
  host.classList.remove('paused'); if (icon) icon.innerHTML = PLAY;
  enterFS(); playing = true; last = 0; announce(true);
  unlock(); await Promise.race([loadSound(), new Promise((r) => setTimeout(r, 2500))]);
  if (!playing) return;
  soundStart(t);
  raf = requestAnimationFrame(frame);
}
function pause() { playing = false; cancelAnimationFrame(raf); soundStop(); announce(false); host.classList.add('paused'); if (icon) icon.innerHTML = PLAY; }

if (FROZEN) { t = window.__ANIM_T; if (window.__ANIM_FS) host.classList.add('fs'); render(t); window.__ANIM_DONE = 1; return; }
render(0);
host.classList.add('paused');
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
if (still) { t = DUR; ended = true; render(t); if (icon) icon.innerHTML = AGAIN; }
// preload the sound once the film is near, open full screen and play when it is properly on screen
new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) loadSound(); }), { rootMargin: '600px 0px' }).observe(host);
new IntersectionObserver((es) => es.forEach((e) => {
  if (e.isIntersecting && !started && !still && document.body.classList.contains('opened')) play();
}), { threshold: .6 }).observe(host);
host.addEventListener('click', (e) => {
  if (e.target === xBtn) return;
  if (playing) { pause(); userPaused = true; }
  else { if (host.requestFullscreen && !document.fullscreenElement) { try { const p = host.requestFullscreen(); if (p && p.catch) p.catch(() => {}); } catch (er) {} } play(); }
});
xBtn.addEventListener('click', (e) => { e.stopPropagation(); if (playing) pause(); userPaused = true; clearTimeout(endTimer); exitFS(); });
host.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); host.click(); } });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && host.classList.contains('fs')) xBtn.click(); });
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && host.classList.contains('fs') && playing) { /* left browser full screen: keep the overlay */ } requestAnimationFrame(() => render(t)); });
document.addEventListener('visibilitychange', () => { if (document.hidden && playing) { pause(); userPaused = true; } });
window.addEventListener('resize', () => { if (!playing) requestAnimationFrame(() => render(t)); });
})();
