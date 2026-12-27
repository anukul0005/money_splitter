/* Our Story - an 85 s illustrated film of Anukul & Anjali, set to its own soundtrack (film.mp3).
   Wedding-card style: the couple as profile silhouettes with gold rim light, gold line-art palace and mandap,
   glowing skies, reflections, petals and fireworks - drawn live on a 2D canvas at full screen resolution.
   Scenes follow the music: palace & getting ready / first meeting / falling in love / proposal / wedding / finale.
   Opens full screen when it comes into view, plays once, then shrinks back and rests on the last frame. */
(() => {
'use strict';
const host = document.getElementById('storyAnim');
if (!host) return;
const DUR = 85, MAXPIX = 1700000;
const FROZEN = typeof window.__ANIM_T === 'number';
const BASE = window.__ANIM_BASE || '/invite/';
const PI = Math.PI, TAU = PI * 2;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const seg = (t, a, b) => clamp((t - a) / (b - a));
const ease = (p) => p < .5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
const lerp = (a, b, p) => a + (b - a) * p;
const hash = (i) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

const cv = document.createElement('canvas'); cv.className = 'fl-cv'; host.prepend(cv);
const g = cv.getContext('2d');
const ui = document.createElement('div'); ui.className = 'fl-ui';
ui.innerHTML = '<div class="fl-fade"></div><div class="fl-card"><small></small><b></b><em></em></div>'
  + '<div class="fl-title"><b>Anukul <i>&amp;</i> Anjali</b><small>27 \u00b7 02 \u00b7 2027</small><em>Aap zaroor aaiye!</em></div>'
  + '<button class="fl-x" type="button" aria-label="Close">&times;</button>';
host.insertBefore(ui, host.querySelector('.anim-bar'));
const fadeEl = ui.querySelector('.fl-fade'), card = ui.querySelector('.fl-card'), cSm = card.querySelector('small'), cB = card.querySelector('b'), cEm = card.querySelector('em');
const titleEl = ui.querySelector('.fl-title'), tParts = titleEl.children, xBtn = ui.querySelector('.fl-x');
const bar = host.querySelector('.anim-bar i'), icon = host.querySelector('.anim-st');

/* ---------------- palette ---------------- */
const GOLD = '#f2cf7e', GOLD2 = '#e0b35a', INK = '#240d25', RIM = '#f7d58e';
let VW = 600, VH = 800, K = 1;            // virtual width is always 600; height follows the screen
let cam = { x: 0, y: 0, z: 1 };            // camera: look-at point (scene units, ground y = 0) and zoom
const GROUND = () => VH * .8;

function grad(y0, y1, stops) { const gr = g.createLinearGradient(0, y0, 0, y1); stops.forEach(([o, c]) => gr.addColorStop(o, c)); return gr; }
function glow(x, y, r, col, a = 1) {
  const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, col); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.globalAlpha = a; g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); g.globalAlpha = 1;
}
function sky(stops, sun) {
  g.setTransform(K, 0, 0, K, 0, 0);
  g.fillStyle = grad(0, VH, stops); g.fillRect(0, 0, VW, VH);
  if (sun) glow(VW / 2 + sun[0], sun[1], sun[2], sun[3], sun[4] || 1);
}
function stars(t, n = 80, top = .62) {
  g.setTransform(K, 0, 0, K, 0, 0);
  for (let i = 0; i < n; i++) {
    const x = hash(i) * VW, y = hash(i + 40) * VH * top, a = .35 + .65 * Math.abs(Math.sin(t * (.8 + hash(i + 7)) + i));
    g.globalAlpha = a; g.fillStyle = '#fff6de'; const r = .6 + hash(i + 3) * 1.3; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
    if (hash(i + 9) > .9) { g.fillRect(x - r * 3, y - .3, r * 6, .6); g.fillRect(x - .3, y - r * 3, .6, r * 6); }
  }
  g.globalAlpha = 1;
}
// world transform: scene units with ground at y = 0, x = 0 at centre; layers with depth p (0 = far, 1 = near)
function world(p = 1) {
  const z = lerp(1, cam.z, p * .85 + .15);
  g.setTransform(K * z, 0, 0, K * z, K * (VW / 2 - cam.x * p * z), K * (VH * .6 - cam.y * p * z));
}

/* ---------------- figures: profile silhouettes with a gold rim ---------------- */
function limb(x, y, a, len, w0, w1) {
  const sx = Math.sin(a), cx = Math.cos(a), ex = x + sx * len, ey = y + cx * len, nx = cx, ny = -sx;
  g.moveTo(x + nx * w0 / 2, y + ny * w0 / 2); g.lineTo(ex + nx * w1 / 2, ey + ny * w1 / 2); g.lineTo(ex - nx * w1 / 2, ey - ny * w1 / 2); g.lineTo(x - nx * w0 / 2, y - ny * w0 / 2); g.closePath();
  g.moveTo(ex + w1 / 2, ey); g.arc(ex, ey, w1 / 2, 0, TAU); g.moveTo(x + w0 / 2, y); g.arc(x, y, w0 / 2, 0, TAU);
  return [ex, ey];
}
function legPair(o, hipY, len, w) {
  const ph = o.walk || 0, wa = o.wa || 0, out = [];
  for (let i = 0; i < 2; i++) {
    const p = ph + (i ? 0 : PI);
    let a1 = Math.sin(p) * .42 * wa, a2 = a1 - Math.max(0, Math.sin(p + 1.4)) * .55 * wa;
    if (o.kneel) { const k = o.kneel; a1 = lerp(a1, i ? 1.5 : .05, k); a2 = lerp(a2, i ? 0 : -1.5, k); }
    if (o.sit) { a1 = 1.45; a2 = .05 + Math.sin((o.kick || 0) + i) * .12; }
    const kn = limb(i * 2 - 1, hipY, a1, len / 2, w, w * .85), ft = limb(kn[0], kn[1], a2, len / 2, w * .85, w * .7);
    g.moveTo(ft[0] + 9, ft[1]); g.ellipse(ft[0] + 4, ft[1] - 1, 8, 3.6, a2 * .4, 0, TAU);
    out.push(ft);
  }
  return out;
}
function groomShape(o, acc) {
  const hipY = -80 + (o.kneel || 0) * 36, shY = hipY - 58, hx = 3, hy = shY - 25, safa = o.safa;
  if (acc) {
    g.strokeStyle = GOLD; g.lineWidth = 1.3; g.beginPath();
    g.moveTo(-16.5, hipY + 23); g.lineTo(16.5, hipY + 23); g.moveTo(5, shY - 2); g.lineTo(6, hipY + 18);
    if (safa) { g.moveTo(-12, hy - 6); g.quadraticCurveTo(1, hy - 2, 15, hy - 7); }
    g.stroke();
    g.fillStyle = GOLD; [0, 1, 2, 3].forEach((i) => { g.beginPath(); g.arc(5.5, shY + 8 + i * 11, 1.3, 0, TAU); g.fill(); });
    if (safa) { g.beginPath(); g.arc(12, hy - 12, 2.4, 0, TAU); g.fill(); g.strokeStyle = GOLD; g.lineWidth = 1.6; g.beginPath(); g.moveTo(11, hy - 14); g.quadraticCurveTo(16, hy - 26, 8, hy - 34); g.stroke(); }
    if (o.stole) { g.strokeStyle = '#c23a52'; g.lineWidth = 3; g.beginPath(); g.moveTo(-9, shY); g.quadraticCurveTo(2, shY + 30, 12, hipY + 4); g.stroke(); }
    return;
  }
  g.beginPath();
  legPair(o, hipY, 80, 12.5);
  // coat
  g.moveTo(-12, shY + 2); g.quadraticCurveTo(-15, shY - 4, -5, shY - 5); g.lineTo(8, shY - 5); g.quadraticCurveTo(17, shY - 3, 14, shY + 4);
  g.lineTo(17.5, hipY + 26); g.lineTo(-17.5, hipY + 26); g.closePath();
  g.rect(-3.5, shY - 14, 8.5, 11);
  // head, nose, beard, hair / safa
  g.save(); g.translate(1, shY - 8); g.rotate(o.tilt || 0); g.translate(-1, -(shY - 8));
  g.moveTo(hx + 11.5, hy); g.arc(hx, hy, 11.5, 0, TAU);
  g.moveTo(hx + 10.5, hy - 2); g.lineTo(hx + 15, hy + 3); g.lineTo(hx + 10.5, hy + 5);
  g.moveTo(hx - 6, hy + 4); g.quadraticCurveTo(hx + 1, hy + 18, hx + 12, hy + 10); g.lineTo(hx + 12, hy + 6); g.closePath();
  if (safa) {
    g.moveTo(hx + 14.5, hy - 8); g.ellipse(hx + .5, hy - 9, 14.5, 10.5, 0, 0, TAU);
    g.moveTo(hx - 11, hy - 8); g.quadraticCurveTo(hx - 22, hy + 6, hx - 15, hy + 26); g.lineTo(hx - 10, hy + 24); g.quadraticCurveTo(hx - 15, hy + 6, hx - 6, hy - 5); g.closePath();
  } else {
    g.moveTo(hx + 12.5, hy - 6); g.ellipse(hx, hy - 6, 12.5, 7.5, 0, 0, TAU);
    g.moveTo(hx + 15, hy - 11); g.ellipse(hx + 7, hy - 11, 8, 4.2, -.35, 0, TAU);
  }
  g.restore();
  // arms
  const hands = [limb(1, shY + 4, o.aB != null ? o.aB : -Math.sin(o.walk || 0) * .4 * (o.wa || 0), 58, 9, 7), limb(1, shY + 4, o.aF != null ? o.aF : Math.sin(o.walk || 0) * .4 * (o.wa || 0), 58, 9.5, 7)];
  hands.forEach(([x, y]) => { g.moveTo(x + 4.6, y + 2); g.arc(x, y + 2, 4.6, 0, TAU); });
  g.fill();
  o.hands = hands.map(([x, y]) => [x, y + 2]);
}
function brideShape(o, acc, t) {
  const wY = -100, shY = -128, hx = 3, hy = shY - 21, sw = (o.sway || 0), wave = Math.sin((t || 0) * 2.1 + (o.x || 0) * .01);
  const hem = (cb) => { // scalloped hem, left to right
    const L = -46 + sw * 1.5, R = 46 + sw * 1.5, n = 9;
    for (let i = 0; i < n; i++) { const x0 = lerp(L, R, i / n), x1 = lerp(L, R, (i + 1) / n); cb(x0, x1); }
  };
  if (acc) {
    g.strokeStyle = GOLD; g.lineWidth = 1.4; g.beginPath();
    if (!o.sit) { g.moveTo(-45 + sw * 1.5, -6); hem((x0, x1) => g.quadraticCurveTo((x0 + x1) / 2, -1, x1, -6)); g.moveTo(-34 + sw, -24); g.quadraticCurveTo(0, -30, 34 + sw, -24); }
    g.moveTo(-8, wY + 1); g.lineTo(8, wY + 1);
    g.moveTo(-1, shY + 1); g.quadraticCurveTo(6, shY + 9, 11, shY + 1);
    if (o.veil) { g.moveTo(hx + 9, hy - 9); g.quadraticCurveTo(hx - 1, hy - 20, hx - 12, hy - 8); g.quadraticCurveTo(hx - 26, hy + 30, hx - 34 + wave * 6, wY + 70); }
    g.stroke();
    g.fillStyle = GOLD;
    [[hx + 6, hy - 9, 1.9], [hx - 1, hy + 7, 2.1], [hx - 1, hy + 11, 1.4], [hx + 9.5, hy + 1, 1.0]].forEach(([x, y, r]) => { g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); });
    (o.hands || []).forEach(([x, y]) => { g.fillRect(x - 3.5, y - 9, 7, 2); g.fillRect(x - 3.5, y - 6, 7, 1.4); });
    return;
  }
  g.beginPath();
  if (o.sit) {
    g.moveTo(-8, wY); g.bezierCurveTo(-24, wY + 30, -26, -60, -22, -34); g.lineTo(52, -34); g.bezierCurveTo(50, -62, 34, -76, 8, wY);
    g.closePath();
    g.moveTo(40, -34); g.lineTo(48, -34); g.lineTo(46, -4); g.lineTo(38, -4); g.closePath();
  } else {
    g.moveTo(-8, wY); g.bezierCurveTo(-18, wY + 40, -36 + sw, -22, -46 + sw * 1.5, -4);
    hem((x0, x1) => g.quadraticCurveTo((x0 + x1) / 2, 4, x1, -4));
    g.bezierCurveTo(36 + sw, -22, 18, wY + 40, 8, wY); g.closePath();
  }
  g.moveTo(-8, wY); g.lineTo(-11, shY + 3); g.quadraticCurveTo(-10, shY - 2, -4, shY - 3); g.lineTo(6, shY - 3); g.quadraticCurveTo(12, shY - 2, 10, shY + 3); g.lineTo(7, wY); g.closePath();
  g.rect(-2.5, shY - 11, 6.5, 9);
  g.save(); g.translate(1, shY - 6); g.rotate(o.tilt || 0); g.translate(-1, -(shY - 6));
  g.moveTo(hx + 10.5, hy); g.arc(hx, hy, 10.5, 0, TAU);
  g.moveTo(hx + 9.5, hy - 1); g.lineTo(hx + 13, hy + 2.5); g.lineTo(hx + 9.5, hy + 4);
  g.moveTo(hx + 11.5, hy - 5); g.ellipse(hx, hy - 5, 11.5, 8, 0, 0, TAU);
  g.moveTo(hx - 2, hy - 2); g.arc(hx - 9, hy - 2, 7, 0, TAU);
  if (o.veil) {
    g.moveTo(hx + 10, hy - 9); g.quadraticCurveTo(hx, hy - 21, hx - 12, hy - 9); g.quadraticCurveTo(hx - 26, hy + 30, hx - 34 + wave * 6, wY + 70);
    g.lineTo(hx - 24 + wave * 4, wY + 72); g.quadraticCurveTo(hx - 16, hy + 30, hx - 6, hy + 4); g.closePath();
  } else {
    g.moveTo(hx - 10, hy + 2); g.quadraticCurveTo(hx - 16, hy + 30, hx - 13 + wave * 2, wY + 8); g.lineTo(hx - 8 + wave * 2, wY + 8); g.quadraticCurveTo(hx - 10, hy + 28, hx - 5, hy + 3); g.closePath();
  }
  g.restore();
  const hands = [limb(1, shY + 4, o.aB != null ? o.aB : -Math.sin(o.walk || 0) * .35 * (o.wa || 0), 52, 7, 5.5), limb(1, shY + 4, o.aF != null ? o.aF : Math.sin(o.walk || 0) * .35 * (o.wa || 0), 52, 7, 5.5)];
  hands.forEach(([x, y]) => { g.moveTo(x + 3.8, y + 2); g.arc(x, y + 2, 3.8, 0, TAU); });
  g.fill();
  o.hands = hands.map(([x, y]) => [x, y + 2]);
}
function guestShape(o) {
  g.beginPath();
  const woman = o.woman, b = o.bob || 0;
  if (woman) { g.moveTo(-7, -96 + b); g.bezierCurveTo(-14, -60, -30, -14, -34, 0); g.lineTo(34, 0); g.bezierCurveTo(30, -14, 14, -60, 7, -96 + b); g.closePath(); }
  else { limb(-4, -76 + b, 0, 76, 11, 10); limb(4, -76 + b, 0, 76, 11, 10); }
  g.moveTo(-13, -134 + b); g.lineTo(13, -134 + b); g.lineTo(woman ? 8 : 15, woman ? -96 + b : -64 + b); g.lineTo(woman ? -8 : -15, woman ? -96 + b : -64 + b); g.closePath();
  g.moveTo(11, -147 + b); g.arc(0, -147 + b, 11, 0, TAU);
  if (o.turban) { g.moveTo(13, -155 + b); g.ellipse(0, -155 + b, 13, 8, 0, 0, TAU); }
  if (woman) { g.moveTo(-4, -150 + b); g.arc(-10, -148 + b, 6, 0, TAU); }
  limb(-11, -130 + b, o.aL || 0, 52, 8, 6); limb(11, -130 + b, o.aR || 0, 52, 8, 6);
  g.fill();
}
function figure(kind, o, t) {
  g.save(); g.translate(o.x, (o.y || 0) + (o.bob || 0)); const s = o.s || 1; g.scale(s * (o.f || 1), s); if (o.rot) g.rotate(o.rot);
  const shape = kind === 'g' ? groomShape : kind === 'b' ? brideShape : guestShape;
  { g.save(); g.translate(-1.8, -1.4); g.fillStyle = o.rim || RIM; g.globalAlpha = o.rimA != null ? o.rimA : (kind === 'x' ? .35 : .95); shape(o, false, t); g.restore(); g.globalAlpha = 1; }
  g.fillStyle = o.col || INK; shape(o, false, t);
  if (kind !== 'x' && o.acc !== false) shape(o, true, t);
  g.restore();
  if (o.hands) o.hw = o.hands.map(([hx, hy]) => [o.x + hx * s * (o.f || 1), (o.y || 0) + (o.bob || 0) + hy * s]);
  return o;
}

/* ---------------- scenery ---------------- */
function onion(x, base, w, h) {
  g.moveTo(x - w, base); g.bezierCurveTo(x - w * 1.38, base - h * .42, x - w * .3, base - h * .72, x, base - h);
  g.bezierCurveTo(x + w * .3, base - h * .72, x + w * 1.38, base - h * .42, x + w, base); g.closePath();
}
function arches(x0, y0, n, w, h, fill) {
  for (let i = 0; i < n; i++) {
    const x = x0 + i * w * 1.6;
    g.beginPath(); g.moveTo(x, y0); g.lineTo(x, y0 - h * .62); g.quadraticCurveTo(x, y0 - h, x + w / 2, y0 - h * 1.08); g.quadraticCurveTo(x + w, y0 - h, x + w, y0 - h * .62); g.lineTo(x + w, y0); g.closePath();
    if (fill) { g.fillStyle = fill; g.fill(); } g.stroke();
  }
}
function palace(t, night, s = 1) {
  g.save(); g.scale(s, s);
  const body = night ? '#3b2550' : '#f4c3cf', body2 = night ? '#2c1c40' : '#eaa9bb', lineC = night ? 'rgba(242,207,126,.9)' : 'rgba(176,112,52,.75)', win = night ? '#ffcf7a' : '#ffe3b0';
  g.lineWidth = 1.4 / s; g.strokeStyle = lineC; g.lineJoin = 'round';
  // minarets
  for (const sx of [-1, 1]) {
    const x = sx * 232;
    g.fillStyle = body2; g.beginPath(); g.rect(x - 9, -250, 18, 250); g.fill(); g.stroke();
    [-80, -160, -230].forEach((y) => { g.beginPath(); g.rect(x - 14, y, 28, 6); g.fillStyle = body; g.fill(); g.stroke(); });
    g.beginPath(); onion(x, -252, 13, 34); g.fillStyle = body; g.fill(); g.stroke();
    g.beginPath(); g.moveTo(x, -286); g.lineTo(x, -300); g.stroke();
  }
  // wings
  g.fillStyle = body2; g.beginPath(); g.rect(-210, -120, 420, 120); g.fill(); g.stroke();
  g.fillStyle = win; arches(-196, -14, 5, 22, 70, win); arches(102, -14, 5, 22, 70, win);
  // central block + great arch
  g.fillStyle = body; g.beginPath(); g.rect(-100, -200, 200, 200); g.fill(); g.stroke();
  g.beginPath(); g.moveTo(-42, 0); g.lineTo(-42, -110); g.quadraticCurveTo(-42, -168, 0, -178); g.quadraticCurveTo(42, -168, 42, -110); g.lineTo(42, 0); g.closePath();
  g.fillStyle = night ? '#ffc66e' : '#ffd99c'; g.fill(); g.stroke();
  g.beginPath(); g.moveTo(-30, 0); g.lineTo(-30, -100); g.quadraticCurveTo(-30, -146, 0, -154); g.quadraticCurveTo(30, -146, 30, -100); g.lineTo(30, 0); g.stroke();
  g.fillStyle = win; arches(-90, -20, 2, 20, 60, win); arches(54, -20, 2, 20, 60, win);
  g.beginPath(); g.rect(-104, -210, 208, 10); g.fillStyle = body2; g.fill(); g.stroke();
  // chhatris
  for (const sx of [-1, 1]) { const x = sx * 86; g.beginPath(); g.rect(x - 12, -236, 24, 26); g.fillStyle = body2; g.fill(); g.stroke(); g.beginPath(); onion(x, -236, 15, 30); g.fillStyle = body; g.fill(); g.stroke(); }
  // great dome
  g.beginPath(); g.rect(-60, -232, 120, 22); g.fillStyle = body2; g.fill(); g.stroke();
  g.beginPath(); onion(0, -232, 62, 150); g.fillStyle = grad(-382, -232, [[0, night ? '#4a3264' : '#fff1f4'], [1, body]]); g.fill(); g.stroke();
  g.beginPath(); g.moveTo(0, -382); g.lineTo(0, -410); g.stroke(); g.beginPath(); g.arc(0, -392, 4, 0, TAU); g.fillStyle = GOLD; g.fill();
  if (night) { [[-150, -60], [150, -60], [0, -100]].forEach(([x, y]) => glow(x, y, 120, 'rgba(255,190,110,.35)')); }
  g.restore();
}
function cypress(x, y, h, col) { g.fillStyle = col; g.beginPath(); g.moveTo(x, y - h); g.quadraticCurveTo(x + h * .16, y - h * .55, x + h * .09, y); g.lineTo(x - h * .09, y); g.quadraticCurveTo(x - h * .16, y - h * .55, x, y - h); g.fill(); }
function lamp(x, y, h, t, k) { g.fillStyle = INK; g.fillRect(x - 1.5, y - h, 3, h); g.beginPath(); g.moveTo(x - 7, y - h); g.lineTo(x + 7, y - h); g.lineTo(x + 4, y - h - 14); g.lineTo(x - 4, y - h - 14); g.fill(); glow(x, y - h - 7, 26, 'rgba(255,200,120,.85)', .8 + .2 * Math.sin(t * 3 + k)); }
function petals(t, t0, n, area, a = 1, fall = 60) {
  const [x0, y0, w, h] = area;
  for (let i = 0; i < n; i++) {
    const life = h / fall, tt = ((t - t0) / life + hash(i)) % 1, x = x0 + hash(i + 9) * w + Math.sin(tt * 9 + i) * 14, y = y0 + tt * h;
    g.save(); g.translate(x, y); g.rotate(tt * 10 + i); g.scale(1, .45 + .55 * Math.abs(Math.sin(t * 3 + i)));
    g.globalAlpha = a * Math.min(1, tt * 6, (1 - tt) * 6);
    g.fillStyle = ['#ff7d9c', '#ffc1d1', '#f5b642', '#e0245e', '#ff9a52'][i % 5]; g.beginPath(); g.ellipse(0, 0, 4, 2.6, 0, 0, TAU); g.fill(); g.restore();
  }
  g.globalAlpha = 1;
}
function fireflies(t, n, area, col = 'rgba(255,228,150,1)') {
  const [x0, y0, w, h] = area; g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < n; i++) { const x = x0 + (hash(i) * w + Math.sin(t * .4 + i) * 18), y = y0 + hash(i + 5) * h + Math.cos(t * .5 + i * 2) * 10, a = Math.max(0, Math.sin(t * 1.6 + i * 1.3)); if (a > .05) glow(x, y, 7, col, a); }
  g.globalCompositeOperation = 'source-over';
}
function heartPath(x, y, s) { g.moveTo(x, y + s * .3); g.bezierCurveTo(x - s * .1, y - s * .05, x - s * .6, y - s * .1, x - s * .5, y - s * .5); g.bezierCurveTo(x - s * .4, y - s * .85, x - s * .05, y - s * .75, x, y - s * .45); g.bezierCurveTo(x + s * .05, y - s * .75, x + s * .4, y - s * .85, x + s * .5, y - s * .5); g.bezierCurveTo(x + s * .6, y - s * .1, x + s * .1, y - s * .05, x, y + s * .3); }
function firework(t, t0, x, y, col, n = 30, r = 70, heart = false) {
  const p = (t - t0) / 2.2; if (p <= 0 || p > 1) return;
  g.globalCompositeOperation = 'lighter';
  if (p < .16) { const q = p / .16; glow(x, y + 160 * (1 - q), 8, col, 1); g.globalCompositeOperation = 'source-over'; return; }
  const k = ease((p - .16) / .84), fade = Math.pow(1 - k, 1.3);
  for (let i = 0; i < n; i++) {
    const a = i / n * TAU; let dx = Math.cos(a), dy = Math.sin(a);
    if (heart) { dx = Math.pow(Math.sin(a), 3); dy = -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) / 16; }
    const px = x + dx * r * k, py = y + dy * r * k + 30 * k * k;
    g.strokeStyle = col; g.globalAlpha = fade; g.lineWidth = 1.6; g.beginPath(); g.moveTo(px - dx * 12 * k, py - dy * 12 * k - 4 * k); g.lineTo(px, py); g.stroke();
    glow(px, py, 6, col, fade);
  }
  glow(x, y, r * 1.2, col, .18 * fade);
  g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
}
function flame(x, y, s, t, k = 0) {
  g.globalCompositeOperation = 'lighter';
  glow(x, y - 20 * s, 70 * s, 'rgba(255,150,60,.55)', .8 + .2 * Math.sin(t * 9 + k));
  for (let i = 0; i < 4; i++) {
    const w = (16 - i * 3) * s, h = (46 - i * 8) * s * (1 + .12 * Math.sin(t * (11 + i) + k + i)), sway = Math.sin(t * 7 + i + k) * 4 * s;
    g.fillStyle = ['rgba(255,90,30,.75)', 'rgba(255,150,40,.8)', 'rgba(255,210,90,.85)', 'rgba(255,250,210,.9)'][i];
    g.beginPath(); g.moveTo(x - w, y); g.quadraticCurveTo(x - w * 1.1, y - h * .5, x + sway, y - h); g.quadraticCurveTo(x + w * 1.1, y - h * .5, x + w, y); g.closePath(); g.fill();
  }
  g.globalCompositeOperation = 'source-over';
}
function garland(x, y, rx, ry, s = 1) {
  for (let i = 0; i < 22; i++) { const a = i / 22 * TAU; const px = x + Math.cos(a) * rx, py = y + Math.sin(a) * ry; g.fillStyle = i % 2 ? '#ffb31f' : '#f06a12'; g.beginPath(); g.arc(px, py, 2.6 * s, 0, TAU); g.fill(); }
  g.fillStyle = '#d8233f'; g.beginPath(); g.arc(x, y + ry + 2, 3.2 * s, 0, TAU); g.fill();
}
function rose(x, y, s = 1) { g.strokeStyle = '#3f7a35'; g.lineWidth = 1.6; g.beginPath(); g.moveTo(x, y); g.lineTo(x + 2, y - 18 * s); g.stroke(); g.fillStyle = '#d61f45'; g.beginPath(); g.arc(x + 2, y - 21 * s, 5 * s, 0, TAU); g.fill(); glow(x + 2, y - 21 * s, 12 * s, 'rgba(255,80,110,.5)'); }

/* ---------------- story timing & captions ---------------- */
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

/* ---------------- the scenes ---------------- */
const camSet = (x, y, z) => { cam.x = x; cam.y = y; cam.z = z; };
const blinkT = (t) => 0;
function lawn(col0, col1, horizon = 0) { g.fillStyle = grad(horizon - 10, 900, [[0, col0], [1, col1]]); g.fillRect(-3000, horizon, 6000, 2000); }
function pool(t, night) {
  g.save(); g.beginPath(); g.moveTo(-70, -36); g.lineTo(70, -36); g.lineTo(170, 230); g.lineTo(-170, 230); g.closePath();
  g.fillStyle = night ? '#1f2450' : '#9fd3ea'; g.fill(); g.clip();
  g.save(); g.translate(0, -36); g.scale(1, -.55); g.globalAlpha = .32; palace(t, night, .8); g.restore();
  g.globalAlpha = .5; g.strokeStyle = night ? '#ffd27a' : '#ffffff'; g.lineWidth = 1;
  for (let i = 0; i < 14; i++) { const y = -30 + i * 18 + (t * 8 + i * 5) % 18, w = 20 + hash(i) * 40; g.beginPath(); g.moveTo(-w + Math.sin(t + i) * 20, y); g.lineTo(w + Math.sin(t + i) * 20, y); g.stroke(); }
  g.restore(); g.globalAlpha = 1;
  g.strokeStyle = 'rgba(224,179,90,.9)'; g.lineWidth = 2; g.beginPath(); g.moveTo(-70, -36); g.lineTo(-170, 230); g.moveTo(70, -36); g.lineTo(170, 230); g.stroke();
}
function palaceGrounds(t, night) {
  world(.35); palace(t, night, .8);
  world(.5); lawn(night ? '#1d1838' : '#c99a8a', night ? '#120e26' : '#8f6a6a', -38);
  world(.7); pool(t, night);
  world(.8); for (const sx of [-1, 1]) for (let i = 0; i < 5; i++) cypress(sx * (95 + i * 34), -30 + i * 56, 70 + i * 26, night ? '#141027' : '#2c1a34');
  world(1); for (const sx of [-1, 1]) for (let i = 0; i < 3; i++) lamp(sx * (150 + i * 60), 80 + i * 90, 50 + i * 14, t, i + sx);
}
function room(t, bride) {
  sky([[0, bride ? '#5a2440' : '#4a2a2e'], [.55, bride ? '#a4506a' : '#8a5a4a'], [1, bride ? '#e7a3a8' : '#d9a777']]);
  world(.6);
  // jharokha window with jaali and light
  const wx = bride ? 150 : -160;
  g.save(); g.beginPath(); g.moveTo(wx - 70, -60); g.lineTo(wx - 70, -300); g.quadraticCurveTo(wx - 70, -380, wx, -395); g.quadraticCurveTo(wx + 70, -380, wx + 70, -300); g.lineTo(wx + 70, -60); g.closePath();
  g.fillStyle = grad(-395, -60, [[0, '#fff3cf'], [1, '#ffc98a']]); g.fill(); g.clip();
  g.strokeStyle = 'rgba(120,60,40,.55)'; g.lineWidth = 2; for (let i = -12; i < 12; i++) { g.beginPath(); g.moveTo(wx - 80 + i * 16, -60); g.lineTo(wx + 80 + i * 16, -400); g.moveTo(wx + 80 - i * 16, -60); g.lineTo(wx - 80 - i * 16, -400); g.stroke(); }
  g.restore();
  g.strokeStyle = GOLD; g.lineWidth = 4; g.beginPath(); g.moveTo(wx - 70, -60); g.lineTo(wx - 70, -300); g.quadraticCurveTo(wx - 70, -380, wx, -395); g.quadraticCurveTo(wx + 70, -380, wx + 70, -300); g.lineTo(wx + 70, -60); g.stroke();
  g.globalCompositeOperation = 'lighter'; g.fillStyle = 'rgba(255,220,160,.12)'; g.beginPath(); g.moveTo(wx - 70, -300); g.lineTo(wx + 70, -300); g.lineTo(wx + (bride ? -260 : 260), 40); g.lineTo(wx + (bride ? -420 : 420), 40); g.closePath(); g.fill(); g.globalCompositeOperation = 'source-over';
  // curtains
  g.fillStyle = bride ? '#7a1f3d' : '#6b1a2a';
  for (const s of [-1, 1]) { g.beginPath(); g.moveTo(wx + s * 70, -410); g.quadraticCurveTo(wx + s * 110, -250, wx + s * 84, -40); g.lineTo(wx + s * 120, -40); g.lineTo(wx + s * 120, -410); g.fill(); }
  world(1);
  g.fillStyle = grad(0, 300, [[0, bride ? '#6e2a44' : '#5a2c26'], [1, '#2a1018']]); g.fillRect(-2000, 0, 4000, 600);
  g.strokeStyle = 'rgba(242,207,126,.5)'; g.lineWidth = 1.5; g.beginPath(); g.ellipse(0, 40, 260, 34, 0, 0, TAU); g.stroke(); g.beginPath(); g.ellipse(0, 40, 230, 26, 0, 0, TAU); g.stroke();
  // hanging lantern
  const lx = bride ? -190 : 200; g.strokeStyle = INK; g.lineWidth = 1.5; g.beginPath(); g.moveTo(lx, -600); g.lineTo(lx, -330); g.stroke();
  g.fillStyle = INK; g.beginPath(); g.moveTo(lx - 14, -330); g.lineTo(lx + 14, -330); g.lineTo(lx + 10, -290); g.lineTo(lx - 10, -290); g.closePath(); g.fill(); glow(lx, -310, 60, 'rgba(255,200,120,.6)', .85 + .15 * Math.sin(t * 4));
}
function mirror(x, y, rx, ry, drawRef) {
  g.save(); g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, TAU); g.fillStyle = grad(y - ry, y + ry, [[0, '#d8e6ea'], [1, '#9fb6c4']]); g.fill(); g.clip();
  g.globalAlpha = .55; drawRef(); g.globalAlpha = 1;
  g.globalCompositeOperation = 'lighter'; g.fillStyle = 'rgba(255,255,255,.15)'; g.beginPath(); g.moveTo(x - rx, y - ry * .2); g.lineTo(x - rx * .2, y - ry); g.lineTo(x + rx * .1, y - ry); g.lineTo(x - rx, y + ry * .1); g.fill(); g.globalCompositeOperation = 'source-over';
  g.restore();
  g.strokeStyle = GOLD; g.lineWidth = 7; g.beginPath(); g.ellipse(x, y, rx + 4, ry + 4, 0, 0, TAU); g.stroke();
  g.strokeStyle = GOLD2; g.lineWidth = 2; g.beginPath(); g.ellipse(x, y, rx + 10, ry + 10, 0, 0, TAU); g.stroke();
  for (let i = 0; i < 16; i++) { const a = i / 16 * TAU; g.fillStyle = GOLD; g.beginPath(); g.arc(x + Math.cos(a) * (rx + 12), y + Math.sin(a) * (ry + 12), 3, 0, TAU); g.fill(); }
}
function garlandOn(o, kind) {
  const s = (o.s || 1), f = (o.f || 1), lx = kind === 'g' ? 6 : 5, ly = kind === 'g' ? -112 + (o.kneel || 0) * 36 : -112;
  garland(o.x + lx * s * f, (o.y || 0) + (o.bob || 0) + ly * s, 10 * s, (kind === 'g' ? 26 : 20) * s, s);
}

const SC = {
  palace(t) {
    const k = ease(seg(t, 0, 6)); camSet(0, lerp(-170, -120, k), lerp(.85, 1.08, k));
    sky([[0, '#26276a'], [.4, '#6d4688'], [.66, '#ef9585'], [.8, '#ffd09a'], [1, '#ffe0b0']], [0, VH * .72, 340, 'rgba(255,200,140,.55)']);
    stars(t, 50, .35); palaceGrounds(t, false);
    world(1); fireflies(t, 18, [-300, -260, 600, 300]);
  },
  groom(t) {
    const k = ease(seg(t, 6, 9)); camSet(lerp(30, 50, k), -105, lerp(1.7, 1.9, k));
    room(t, false);
    world(1);
    const adj = t < 7.8, up = adj ? 2.75 + Math.sin(t * 5) * .08 : lerp(2.75, .2, ease(seg(t, 7.8, 8.4)));
    const o = { x: -20, s: 1, f: 1, safa: true, stole: true, aF: up, aB: -.1, tilt: adj ? -.05 : lerp(-.05, .06, seg(t, 7.8, 8.6)) };
    mirror(150, -150, 62, 96, () => figure('g', Object.assign({}, o, { x: 165, y: -40, s: .78, f: -1, col: '#4a2638', rimA: 0, acc: false }), t));
    figure('g', o, t);
    const kx = o.x + 15, ky = -160 - 18; g.globalCompositeOperation = 'lighter'; glow(kx, ky - 12, 16, 'rgba(255,230,160,1)', Math.max(0, Math.sin(t * 4))); g.globalCompositeOperation = 'source-over';
  },
  bride(t) {
    const k = ease(seg(t, 9, 12)); camSet(lerp(-30, -50, k), -100, lerp(1.7, 1.9, k));
    room(t, true);
    world(1);
    const ear = 1 - ease(seg(t, 10.5, 11.2)), shy = ease(seg(t, 10.9, 11.6));
    const o = { x: 20, s: 1, f: -1, veil: true, aF: lerp(lerp(2.95, 2.2, shy), 2.95, ear * 0) * (ear > .02 ? 1 : 1) - (1 - ear) * .7, aB: -.05, tilt: lerp(-.04, .16, shy) };
    mirror(-150, -150, 60, 94, () => figure('b', Object.assign({}, o, { x: -165, y: -40, s: .78, f: 1, col: '#4a2638', rimA: 0, acc: false }), t));
    figure('b', o, t);
  },
  meet(t) {
    if (t < 19.5) { const k = ease(seg(t, 12, 19.5)); camSet(0, lerp(-110, -95, k), lerp(1.0, 1.12, k)); }
    else { const k = ease(seg(t, 19.5, 25)); camSet(0, -120, lerp(1.75, 1.95, k)); }
    sky([[0, '#5e93c9'], [.45, '#e9b8a8'], [.7, '#ffd1a0'], [1, '#ffe6c0']], [0, VH * .76, 420, 'rgba(255,214,150,.7)']);
    world(.3); g.globalAlpha = .55; palace(t, false, .42); g.globalAlpha = 1;
    world(.45); lawn('#e9b79a', '#b98a7a', -20);
    world(.6); g.fillStyle = '#5a3148'; for (let i = -7; i <= 7; i++) { if (Math.abs(i) < 2) continue; const x = i * 70; g.beginPath(); g.moveTo(x - 26, -10); g.lineTo(x - 26, -120); g.quadraticCurveTo(x - 26, -160, x, -168); g.quadraticCurveTo(x + 26, -160, x + 26, -120); g.lineTo(x + 26, -10); g.lineTo(x + 34, -10); g.lineTo(x + 34, -190); g.lineTo(x - 34, -190); g.lineTo(x - 34, -10); g.closePath(); g.fill(); }
    world(.8);
    // fountain
    g.fillStyle = '#4a2a40'; g.beginPath(); g.ellipse(0, -20, 90, 14, 0, 0, TAU); g.fill(); g.fillRect(-90, -20, 180, 16); g.fillRect(-6, -100, 12, 80); g.beginPath(); g.ellipse(0, -100, 34, 6, 0, 0, TAU); g.fill();
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 26; i++) { const tt = ((t * .8 + hash(i)) % 1), a = (hash(i + 3) - .5) * 1.2; const x = Math.sin(a) * 60 * tt, y = -104 - Math.sin(tt * PI) * 40 + tt * 70; glow(x, y, 4, 'rgba(200,235,255,1)', 1 - tt); }
    g.globalCompositeOperation = 'source-over';
    world(1);
    const kw = seg(t, 12.4, 17.2), walking = t < 17.2, gap = lerp(36, 26, ease(seg(t, 21, 22.2)));
    const gx = lerp(-290, -gap, kw), bx = lerp(290, gap, kw), ph = (t - 12.4) * 6.5;
    const offer = ease(seg(t, 20, 20.8)), taken = t > 22;
    const go = figure('g', { x: gx, f: 1, walk: ph, wa: walking ? 1 : 0, aF: walking ? null : (taken ? lerp(1.25, .1, seg(t, 22, 22.6)) : 1.25 * offer), aB: walking ? null : -.08, tilt: .05 * seg(t, 17.2, 18) }, t);
    const bo = figure('b', { x: bx, f: -1, walk: ph + 1, wa: walking ? 1 : 0, sway: walking ? Math.sin(ph) * 3 : Math.sin(t * 1.6) * 1.5, aF: walking ? null : (taken ? lerp(.9, 2.3, seg(t, 22.3, 23)) : .9 * seg(t, 21.3, 22)), aB: walking ? null : -.05, tilt: taken ? .12 * seg(t, 22.5, 23.2) : -.04 * seg(t, 17.2, 18) }, t);
    if (offer > 0) { const h = (taken ? bo : go).hw[1]; rose(h[0], h[1] + 4); }
    const hp = seg(t, 17.8, 19.6), hf = 1 - seg(t, 21.4, 22);
    if (hp > 0 && hf > 0) {
      g.save(); g.globalAlpha = hf; g.setLineDash([700 * hp, 700]); g.strokeStyle = GOLD; g.lineWidth = 2.4; g.beginPath(); heartPath(0, -232 - hp * 8, 64); g.stroke(); g.setLineDash([]);
      g.globalCompositeOperation = 'lighter'; glow(0, -250, 90, 'rgba(255,190,140,.5)', hp * hf); g.restore();
    }
    fireflies(t, 16, [-300, -300, 600, 260], 'rgba(255,240,190,1)');
    if (t > 22.5) petals(t, 22.5, 40, [-320, -460, 640, 520], seg(t, 22.5, 23.5));
  },
  walk(t) {
    const k = seg(t, 25, 32), x = lerp(-110, 170, k); camSet(x + 10, -95, 1.5);
    sky([[0, '#35296c'], [.38, '#9a4b86'], [.6, '#f07f6c'], [.72, '#ffbf7a'], [1, '#ffbf7a']]);
    world(.1); g.fillStyle = grad(-90, 0, [[0, 'rgba(255,190,110,0)'], [1, 'rgba(255,190,110,.4)']]); g.fillRect(-2000, -90, 4000, 90);
    g.save(); g.beginPath(); g.rect(-2000, -2000, 4000, 2000 - 30); g.clip(); g.fillStyle = '#ffd690'; g.beginPath(); g.arc(60, -30, 66, 0, TAU); g.fill(); glow(60, -40, 260, 'rgba(255,170,100,.55)'); g.restore();
    world(.15); g.fillStyle = '#5a3270'; g.beginPath(); g.moveTo(-1400, -30); for (let i = 0; i <= 40; i++) g.lineTo(-1400 + i * 70, -30 - 18 - Math.abs(Math.sin(i * 1.7)) * 40); g.lineTo(1400, -30); g.fill();
    world(.3); g.fillStyle = grad(-30, 120, [[0, '#c96a7a'], [1, '#5a2e5e']]); g.fillRect(-3000, -30, 6000, 200);
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 30; i++) { const y = -24 + i * 4, w = 50 - i * 1.2 + Math.sin(t * 2 + i) * 10; g.fillStyle = `rgba(255,200,130,${(.5 - i * .014).toFixed(3)})`; g.fillRect(60 - w / 2 + Math.sin(t * 1.4 + i * 1.3) * 8, y, w, 1.6); }
    g.globalCompositeOperation = 'source-over';
    world(.9); g.fillStyle = '#2a1430'; g.fillRect(-3000, -4, 6000, 900);
    for (let i = -6; i < 12; i++) { const px = i * 150 + 40; g.fillStyle = INK; g.fillRect(px - 2, -110, 4, 106); g.beginPath(); g.arc(px, -114, 8, 0, TAU); g.fill(); glow(px, -114, 30, 'rgba(255,200,120,.7)'); }
    world(.85); for (let i = -4; i < 10; i++) if (i % 3 === 0) cypress(i * 170 - 60, -4, 210, '#24102c');
    world(1);
    const ph = (t - 25) * 6.4;
    figure('g', { x: x - 36, f: 1, walk: ph, wa: .9, aF: .55, aB: null }, t);
    figure('b', { x: x + 30, f: 1, walk: ph + PI, wa: .9, aB: -.5, sway: Math.sin(ph) * 3 }, t);
    world(.4); g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 18; i++) { const tt = ((t - 25) * .07 + hash(i)) % 1, lx = -500 + hash(i + 1) * 1200, ly = -60 - tt * 520; glow(lx, ly, 18, 'rgba(255,170,80,.9)', 1 - tt * .6); g.fillStyle = `rgba(255,210,140,${(1 - tt * .6).toFixed(2)})`; g.fillRect(lx - 4, ly - 6, 8, 11); }
    g.globalCompositeOperation = 'source-over';
  },
  swing(t) {
    const k = ease(seg(t, 32, 40)); camSet(lerp(50, 40, k), lerp(-200, -150, k), lerp(1.3, 1.6, k));
    sky([[0, '#2d2160'], [.4, '#7b3f7e'], [.64, '#e0706c'], [.76, '#ffad70'], [1, '#ffad70']]);
    world(.15); g.save(); g.beginPath(); g.rect(-2000, -2000, 4000, 1970); g.clip(); g.fillStyle = '#ffcb80'; g.beginPath(); g.arc(-180, -30, 60, 0, TAU); g.fill(); glow(-180, -40, 230, 'rgba(255,160,100,.5)'); g.restore();
    world(.3); g.fillStyle = grad(-30, 160, [[0, '#b25a76'], [1, '#4a2652']]); g.fillRect(-3000, -30, 6000, 260);
    world(1); g.fillStyle = '#22102a'; g.fillRect(-3000, 0, 6000, 900);
    // the tree
    g.fillStyle = INK; g.beginPath(); g.moveTo(-170, 0); g.bezierCurveTo(-150, -120, -170, -240, -150, -360); g.bezierCurveTo(-60, -380, 60, -380, 220, -350); g.lineTo(220, -338); g.bezierCurveTo(80, -350, -60, -340, -112, -320); g.bezierCurveTo(-120, -200, -100, -100, -100, 0); g.closePath(); g.fill();
    for (let i = 0; i < 26; i++) { const a = hash(i) * PI, r = 120 + hash(i + 3) * 120, cx = -60 + Math.cos(a) * r * 1.4, cy = -390 - Math.sin(a) * r * .6; g.fillStyle = '#2c1235'; g.beginPath(); g.arc(cx, cy, 40 + hash(i + 7) * 40, 0, TAU); g.fill(); }
    g.globalCompositeOperation = 'lighter'; for (let i = 0; i < 70; i++) { const a = hash(i + 50) * PI, r = 80 + hash(i + 51) * 210, cx = -60 + Math.cos(a) * r * 1.35, cy = -380 - Math.sin(a) * r * .62; glow(cx, cy, 6, 'rgba(255,140,190,1)', .5 + .5 * Math.sin(t * 2 + i)); } g.globalCompositeOperation = 'source-over';
    // the swing
    const sw = Math.sin((t - 32) * 1.9) * .16 * seg(t, 32, 33.2), pvx = 70, pvy = -345;
    g.save(); g.translate(pvx, pvy); g.rotate(sw); g.translate(-pvx, -pvy);
    g.strokeStyle = '#d9b98a'; g.lineWidth = 2.4; g.beginPath(); g.moveTo(pvx - 70, pvy); g.lineTo(pvx - 70, -92); g.moveTo(pvx + 70, pvy); g.lineTo(pvx + 70, -92); g.stroke();
    g.fillStyle = INK; g.fillRect(pvx - 84, -92, 168, 8); g.strokeStyle = GOLD; g.lineWidth = 1.5; g.strokeRect(pvx - 84, -92, 168, 8);
    const lean = ease(seg(t, 35.4, 36.6));
    figure('g', { x: pvx - 30, y: -12, f: 1, sit: true, kick: (t - 32) * 1.9, aF: .9, aB: .5, tilt: .1 * lean }, t);
    figure('b', { x: pvx + 26 - lean * 6, y: 8, f: 1, sit: true, aF: .8, aB: .4, tilt: -.32 * lean }, t);
    g.restore();
    for (let i = 0; i < 6; i++) { const t0 = 36.4 + i * .5, p = seg(t, t0, t0 + 2.6); if (p > 0 && p < 1) { g.save(); g.globalAlpha = Math.sin(p * PI); g.fillStyle = '#ff5d86'; g.beginPath(); heartPath(pvx - 10 + (hash(i) - .5) * 90, -250 - p * 160, 16 + hash(i + 2) * 10); g.fill(); g.restore(); } }
    petals(t, 32, 46, [-360, -560, 760, 620]);
  },
  propose(t) {
    if (t < 44) { const k = ease(seg(t, 40, 44)); camSet(0, -100, lerp(1.3, 1.4, k)); }
    else if (t < 49.5) { const k = ease(seg(t, 44, 49.5)); camSet(0, -85, lerp(1.8, 1.95, k)); }
    else { const k = ease(seg(t, 49.5, 53)); camSet(0, lerp(-100, -200, k), lerp(1.6, 1.05, k)); }
    sky([[0, '#0a0c2c'], [.55, '#2a2464'], [.82, '#5a3a7a'], [1, '#6e4680']]);
    stars(t, 110, .7);
    world(.1); g.fillStyle = '#fff4d8'; g.beginPath(); g.arc(170, -400, 36, 0, TAU); g.fill(); glow(170, -400, 160, 'rgba(255,240,200,.35)');
    world(.25); for (let i = 0; i < 30; i++) { const x = -900 + i * 62, h = 60 + hash(i) * 140; g.fillStyle = '#1b1640'; g.fillRect(x, -h, 54, h); for (let j = 0; j < 8; j++) if (hash(i * 9 + j) > .55) { g.fillStyle = 'rgba(255,214,140,.85)'; g.fillRect(x + 8 + (j % 3) * 14, -h + 12 + Math.floor(j / 3) * 22, 7, 9); } }
    world(.8); g.fillStyle = '#2a1d44'; g.fillRect(-3000, -70, 6000, 70); g.fillStyle = '#3a2a58'; g.fillRect(-3000, -76, 6000, 8);
    for (let i = -30; i < 30; i++) { g.fillStyle = '#20163a'; g.fillRect(i * 26 - 4, -68, 8, 66); }
    world(1); g.fillStyle = grad(0, 400, [[0, '#3a2a52'], [1, '#160f28']]); g.fillRect(-3000, 0, 6000, 900);
    // fairy lights
    g.globalCompositeOperation = 'lighter';
    for (let r = 0; r < 3; r++) for (let i = 0; i <= 26; i++) { const u = i / 26, x = lerp(-420, 420, u), y = -360 - r * 70 + Math.sin(u * PI) * (60 + r * 10); glow(x, y + 60, 9, ['rgba(255,210,140,1)', 'rgba(255,150,190,1)', 'rgba(170,210,255,1)'][(i + r) % 3], .6 + .4 * Math.sin(t * 3 + i + r * 2)); }
    // candle heart
    for (let i = 0; i < 22; i++) { const a = i / 22 * TAU, x = Math.pow(Math.sin(a), 3) * 120, y = 70 - (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) * 3.2; glow(x, y - 6, 16, 'rgba(255,180,90,1)', .8 + .2 * Math.sin(t * 8 + i)); }
    g.globalCompositeOperation = 'source-over';
    const kneel = ease(seg(t, 44.2, 45.4)) * (1 - ease(seg(t, 50.2, 51))), ring = ease(seg(t, 45.2, 46)) * (1 - seg(t, 50.2, 50.6));
    const hug = ease(seg(t, 50.6, 51.6)), shy = ease(seg(t, 46.6, 47.4)) * (1 - ease(seg(t, 49, 49.8)));
    const nod = t > 49.3 && t < 50.3 ? Math.sin((t - 49.3) * PI * 4) * .12 : 0, gap = lerp(52, 20, hug);
    const go = figure('g', { x: -gap, f: 1, kneel, aF: lerp(1.35 * ring, 1.6, hug), aB: lerp(-.1, 1.2, hug), tilt: lerp(-.12 * kneel, .14, hug) }, t);
    figure('b', { x: gap, f: -1, aF: lerp(2.75 * shy + .1, 1.5, hug), aB: lerp(2.6 * shy, 1.1, hug), tilt: lerp(.1 * kneel + nod, .18, hug) }, t);
    if (ring > .01) { const h = go.hw[1]; g.fillStyle = '#a3132f'; g.fillRect(h[0] - 6, h[1] - 10, 12, 9); g.globalCompositeOperation = 'lighter'; glow(h[0], h[1] - 12, 26 * ring, 'rgba(255,255,230,1)', .6 + .4 * Math.sin(t * 9)); g.globalCompositeOperation = 'source-over'; g.fillStyle = GOLD; g.beginPath(); g.arc(h[0], h[1] - 12, 3, 0, TAU); g.fill(); }
    world(.5);
    firework(t, 50.8, -110, -400, '#ff6f91', 34, 100, true); firework(t, 51.4, 170, -360, '#ffd36b', 28, 85); firework(t, 52.0, -220, -330, '#9fd3ff', 28, 75);
  },
  wed(t) {
    if (t < 57.5) { const k = ease(seg(t, 53, 57.5)); camSet(0, lerp(-200, -150, k), lerp(.95, 1.1, k)); }
    else if (t < 62) { const k = ease(seg(t, 57.5, 62)); camSet(0, -115, lerp(1.8, 1.95, k)); }
    else if (t < 68.5) { const k = ease(seg(t, 62, 68.5)); camSet(0, -95, lerp(1.35, 1.45, k)); }
    else { const k = ease(seg(t, 68.5, 70)); camSet(0, -110, lerp(1.45, 1.55, k)); }
    sky([[0, '#170b28'], [.55, '#43183a'], [1, '#6a2640']]);
    world(.3); g.globalCompositeOperation = 'lighter';
    for (let r = 0; r < 4; r++) for (let i = 0; i < 40; i++) { const u = i / 39, x = lerp(-700, 700, u), y = -430 + r * 55 + Math.sin(u * PI * 3) * 20; glow(x, y, 7, 'rgba(255,200,120,1)', .5 + .5 * Math.sin(t * 2.5 + i + r)); }
    g.globalCompositeOperation = 'source-over';
    world(.55); g.fillStyle = grad(-40, 300, [[0, '#4a1d3a'], [1, '#2a0f22']]); g.fillRect(-3000, -40, 6000, 900);
    const beat = (t - 53) / BEAT5;
    for (let row = 0; row < 2; row++) for (let i = 0; i < 12; i++) {
      const x = -560 + i * 100 + row * 50, up = Math.sin(beat * PI + i * 1.3) > 0, bob = -Math.abs(Math.sin(beat * PI + i)) * 6;
      figure('x', { x, y: -40 + row * 24, s: .82 + row * .06, woman: (i + row) % 2 === 1, turban: i % 3 === 0, bob, aL: up ? 2.7 : .25, aR: up ? -.2 : -2.7, col: row ? '#5a2a4c' : '#6a3458' }, t);
    }
    world(.85);
    // mandap
    const pil = (x, y0, h, s) => { g.strokeStyle = GOLD; g.lineWidth = 3 * s; g.beginPath(); g.moveTo(x, y0); g.lineTo(x, y0 - h); g.stroke(); for (let j = 0; j < h / 9; j++) { g.fillStyle = j % 2 ? '#ffb31f' : '#f06a12'; g.beginPath(); g.arc(x + 5 * s, y0 - j * 9, 3.2 * s, 0, TAU); g.fill(); g.beginPath(); g.arc(x - 5 * s, y0 - j * 9 - 4, 3.2 * s, 0, TAU); g.fill(); } };
    pil(-120, -20, 300, .8); pil(120, -20, 300, .8);
    g.fillStyle = 'rgba(180,25,46,.9)'; g.beginPath(); g.moveTo(-210, -350); for (let i = 0; i <= 12; i++) { const x = lerp(-210, 210, i / 12); g.quadraticCurveTo(x - 17, -310, x, -350); } g.lineTo(210, -380); g.lineTo(-210, -380); g.fill();
    g.strokeStyle = GOLD; g.lineWidth = 2; g.beginPath(); g.moveTo(-210, -350); for (let i = 1; i <= 12; i++) { const x = lerp(-210, 210, i / 12); g.quadraticCurveTo(x - 17, -310, x, -350); } g.stroke();
    g.beginPath(); g.moveTo(-230, -380); g.quadraticCurveTo(0, -470, 230, -380); g.lineTo(-230, -380); g.fillStyle = '#8e1530'; g.fill(); g.stroke();
    g.beginPath(); g.moveTo(0, -450); g.lineTo(0, -480); g.stroke(); g.beginPath(); g.arc(0, -486, 6, 0, TAU); g.fillStyle = GOLD; g.fill();
    for (const s of [-1, 1]) { g.fillStyle = 'rgba(255,240,220,.18)'; g.beginPath(); g.moveTo(s * 210, -350); g.quadraticCurveTo(s * 190, -200, s * 230, -20); g.lineTo(s * 250, -20); g.lineTo(s * 250, -350); g.fill(); }
    world(1);
    g.fillStyle = grad(-20, 300, [[0, '#5a2236'], [1, '#2a0f1e']]); g.fillRect(-3000, -20, 6000, 900);
    g.strokeStyle = 'rgba(242,207,126,.6)'; g.lineWidth = 1.5; for (let r = 0; r < 3; r++) { g.beginPath(); g.ellipse(0, 10, 150 + r * 26, 26 + r * 6, 0, 0, TAU); g.stroke(); }
    for (let i = 0; i < 40; i++) { const a = i / 40 * TAU; g.fillStyle = ['#f06a12', '#ffb31f', '#d8233f'][i % 3]; g.beginPath(); g.arc(Math.cos(a) * 176, 10 + Math.sin(a) * 32, 3, 0, TAU); g.fill(); }
    pil(-200, 30, 380, 1); pil(200, 30, 380, 1);
    const fire = () => { g.fillStyle = '#3a1a10'; g.fillRect(-34, -22, 68, 22); g.strokeStyle = GOLD; g.lineWidth = 2; g.strokeRect(-34, -22, 68, 22); flame(0, -22, 1, t); };
    let gq, bq, pheras = t >= 62 && t < 68.5, jm = t >= 57.5 && t < 62;
    if (pheras) {
      const k = seg(t, 62.3, 68.2), a = ease(k) * TAU + PI / 2, ph = (t - 62) * 6.2;
      const at = (ang) => ({ x: Math.cos(ang) * 120, y: Math.sin(ang) * 30, s: 1 + Math.sin(ang) * .12, f: -Math.sin(ang) >= 0 ? 1 : -1, back: Math.sin(ang) < 0 });
      gq = Object.assign(at(a), { walk: ph, wa: .8 }); bq = Object.assign(at(a - .62), { walk: ph + PI, wa: .8, sway: Math.sin(ph) * 2 });
    } else if (jm) { gq = { x: -46, f: 1 }; bq = { x: 46, f: -1 }; }
    else { gq = { x: -50, f: 1 }; bq = { x: 50, f: -1 }; }
    const lift1 = jm ? Math.sin(seg(t, 57.7, 59.6) * PI) : 0, lift2 = jm ? Math.sin(seg(t, 59.8, 61.7) * PI) : 0;
    Object.assign(gq, { safa: true, stole: true, aF: pheras ? .35 : 2.5 * lift2 + .1, aB: pheras ? null : 2.3 * lift2 - .05, tilt: -.1 * lift1 });
    Object.assign(bq, { veil: true, aF: pheras ? null : 2.5 * lift1 + .1, aB: pheras ? -.3 : 2.3 * lift1 - .05, tilt: -.1 * lift2 });
    const order = pheras ? [[gq.back ? 0 : 2, 'g', gq], [bq.back ? 0 : 2, 'b', bq], [1, 'f']].sort((a, b) => a[0] - b[0] || (a[2] && b[2] ? a[2].y - b[2].y : 0)) : [[1, 'f'], [2, 'g', gq], [2, 'b', bq]];
    order.forEach(([, kd, o]) => { if (kd === 'f') fire(); else figure(kd, o, t); });
    if (pheras) { const a = gq.hw ? [gq.x, gq.y - 70 * gq.s] : null, b = [bq.x, bq.y - 64 * bq.s]; if (a) { g.strokeStyle = '#d8233f'; g.lineWidth = 2.4; g.beginPath(); g.moveTo(a[0], a[1]); g.quadraticCurveTo((a[0] + b[0]) / 2, Math.max(a[1], b[1]) + 22, b[0], b[1]); g.stroke(); g.strokeStyle = GOLD; g.lineWidth = .9; g.stroke(); } }
    // garlands: hers to him, then his to her
    const held = (o) => { const h = o.hw || [[o.x, -100], [o.x, -100]]; return [(h[0][0] + h[1][0]) / 2, (h[0][1] + h[1][1]) / 2]; };
    const neck = (o, kd) => [o.x + 6 * (o.s || 1) * (o.f || 1), (o.y || 0) + (kd === 'g' ? -112 : -112) * (o.s || 1)];
    const drawG = (p, s = 1) => garland(p[0], p[1], 10 * s, 24 * s, s);
    const k1 = ease(seg(t, 58.5, 59.6)), k2 = ease(seg(t, 60.6, 61.7));
    if (t < 57.5) { /* garlands rest on the plate */ g.fillStyle = GOLD; g.beginPath(); g.ellipse(0, 30, 26, 6, 0, 0, TAU); g.fill(); garland(-8, 22, 12, 4); garland(10, 22, 12, 4); }
    else if (t < 58.5) drawG(held(bq));
    else if (t < 59.6) { const a = held(bq), b = neck(gq, 'g'); drawG([lerp(a[0], b[0], k1), lerp(a[1] - 30, b[1], k1) - Math.sin(k1 * PI) * 30]); }
    else garlandOn(gq, 'g');
    if (t >= 57.5) {
      if (t < 60.6) drawG(held(gq));
      else if (t < 61.7) { const a = held(gq), b = neck(bq, 'b'); drawG([lerp(a[0], b[0], k2), lerp(a[1] - 30, b[1], k2) - Math.sin(k2 * PI) * 30]); }
      else garlandOn(bq, 'b');
    }
    if (t > 59.4 && t < 62.6) petals(t, 59.4, 36, [-260, -480, 520, 520], 1, 110);
    petals(t, 53, t > 68.3 ? 120 : 30, [-420, -620, 840, 700], t > 68.3 ? 1 : .7, 90);
  },
  finale(t) {
    const k = ease(seg(t, 70, 80)); camSet(0, lerp(-100, -200, k), lerp(1.9, .98, k));
    sky([[0, '#070921'], [.5, '#251e64'], [.82, '#4b2f6e'], [1, '#5a3570']]);
    stars(t, 120, .75);
    world(.45);
    const FW = [[70.8, -260, -400], [71.8, 230, -440], [72.8, 0, -520, 1], [74.2, -330, -450], [75.2, 300, -390], [76.4, -120, -540], [77.6, 180, -480, 1], [78.8, -280, -420], [80, 60, -520], [81.2, 290, -450], [82.4, -170, -500, 1], [83.6, 120, -430], [84.4, -60, -470]];
    const cols = ['#ff7da0', '#ffd36b', '#9fd3ff', '#d6a2ff', '#ff9a5a'];
    FW.forEach(([t0, x, y, h], i) => firework(Math.min(t, 85.6), t0, x, y, cols[i % 5], h ? 36 : 30, h ? 110 : 130, !!h));
    if (t >= 84.95) firework(85.9, 84.6, -60, -470, cols[2], 30, 130);
    palaceGrounds(t, true);
    world(1);
    const hold = ease(seg(t, 70.4, 72));
    const go = figure('g', { x: -24, f: 1, safa: true, stole: true, aF: .7 * hold, aB: -.05, tilt: .08 * hold }, t);
    const bo = figure('b', { x: 24, f: -1, veil: true, aF: .7 * hold, aB: -.05, tilt: .12 * hold }, t);
    garlandOn(go, 'g'); garlandOn(bo, 'b');
    world(1); fireflies(t, 22, [-300, -360, 600, 340]);
    petals(t, 70, 40, [-360, -620, 720, 700], .8, 70);
  },
};

/* ---------------- frame ---------------- */
function size() {
  const r = host.getBoundingClientRect(), dpr = Math.min(2.5, window.devicePixelRatio || 1);
  const w = (r.width || 300) * dpr, h = (r.height || 400) * dpr, k = Math.min(1, Math.sqrt(MAXPIX / (w * h)));
  const W = Math.max(120, Math.round(w * k)), H = Math.max(160, Math.round(h * k));
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  K = W / 600; VW = 600; VH = H / K;
  host.style.setProperty('--fw', (r.width || 300) + 'px'); host.style.setProperty('--fh', (r.height || 400) + 'px');
}
function render(t) {
  size();
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  g.fillStyle = '#120a1c'; g.fillRect(0, 0, cv.width, cv.height);
  g.lineCap = 'round'; g.lineJoin = 'round';
  SC[scene(t)](t);
  // soft vignette for a cinematic frame
  g.setTransform(K, 0, 0, K, 0, 0);
  const vg = g.createRadialGradient(VW / 2, VH * .5, VH * .3, VW / 2, VH * .5, VH * .8); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(10,4,16,.45)');
  g.fillStyle = vg; g.fillRect(0, 0, VW, VH);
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
