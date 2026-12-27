/* Our Story - a 45 second cartoon of Anukul & Anjali, drawn from the three photos.
   Pure SVG + one requestAnimationFrame loop. Plays once when it's on screen, then rests on the
   last frame with a replay button; tap to pause. */
(() => {
'use strict';
const host = document.getElementById('storyAnim');
if (!host) return;

// the story is laid out on a 20 s timeline and played over 45 s; L is real time for blinks, flicker, twinkles
const W = 300, H = 400, STORY = 20, DUR = 45, K = DUR / STORY;
let L = 0;
const NS = 'http://www.w3.org/2000/svg';
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const seg = (t, a, b) => clamp((t - a) / (b - a));
const ease = (p) => p < .5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
const lerp = (a, b, p) => a + (b - a) * p;
const fadeIO = (t, a, b, f = .35) => Math.min(seg(t, a, a + f), 1 - seg(t, b - f, b));
// a seeded random so every loop looks the same
let seed = 7; const R = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

/* ---------------- the characters ---------------- */
const SK_G = '#c48a62', SK_G2 = '#a97050', SK_B = '#edbf9b', SK_B2 = '#d69c78';
const HEART = 'M0 5C-7-1-9-7-5-10-2-12 0-9 0-8 0-9 2-12 5-10 9-7 7-1 0 5Z';

function eyes(x, y, r, lash) {
  // open eyes (pupils move as one group) + happy closed eyes
  const one = (ex) => `<ellipse cx="${ex}" cy="${y}" rx="${r}" ry="${r * 1.25}" fill="#1f1411"/><circle cx="${ex + r * .35}" cy="${y - r * .45}" r="${r * .38}" fill="#fff"/>`
    + (lash ? `<path d="M${ex - r * 1.3} ${y - r * .9}q${r * 1.3}-${r * 1.4} ${r * 2.6} 0" stroke="#1f1411" stroke-width="1.4" fill="none" stroke-linecap="round"/>` : '');
  const shut = (ex) => `<path d="M${ex - r * 1.2} ${y}q${r * 1.2}-${r * 1.5} ${r * 2.4} 0" stroke="#1f1411" stroke-width="1.8" fill="none" stroke-linecap="round"/>`;
  return `<g data-k="open"><g data-k="pupils">${one(-x)}${one(x)}</g></g><g data-k="shut" style="display:none">${shut(-x)}${shut(x)}</g>`;
}

const garland = (w, d) => {
  let s = '';
  for (let i = 0; i <= 14; i++) {
    const a = Math.PI * i / 14, x = -Math.cos(a) * w, y = Math.sin(a) * d;
    s += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.2" fill="${i % 2 ? '#f6b21b' : '#ef7d12'}" stroke="#c2570c" stroke-width=".6"/>`;
  }
  return s + `<circle cx="0" cy="${d + 6}" r="5" fill="#d8233f"/><path d="M-3 ${d + 10}l3 8 3-8z" fill="#f6b21b"/>`;
};

function groomSVG() {
  const arm = (k) => `<g data-k="${k}"><path d="M-8-4Q-12 30-9 60L8 60Q10 30 7-4Z" fill="url(#ivoryG)" stroke="#d6ccb9" stroke-width="1"/>
    <path d="M-9 52h17" stroke="#d7c3a4" stroke-width="3"/><circle cx="0" cy="66" r="7" fill="${SK_G}"/></g>`;
  const leg = (k, x) => `<g data-k="${k}"><path d="M${x - 8}-52h16l-1 46h-14z" fill="#efe9dd" stroke="#d6cdbd"/>
    <ellipse cx="${x}" cy="-4" rx="12" ry="5.5" fill="#fdfcf8" stroke="#d3ccbf"/></g>`;
  let btn = ''; for (let y = -128; y <= -64; y += 9) btn += `<circle cx="3.5" cy="${y}" r="1.4" fill="#bdb09a"/>`;
  return `<g data-k="root">
  ${leg('legL', -11)}${leg('legR', 11)}
  <g data-k="armL" transform="translate(-27 -132)">${arm('a')}</g>
  <path d="M-30-136Q-35-100-37-46L37-46Q35-100 30-136Q15-143 0-143Q-15-143-30-136Z" fill="url(#ivoryG)" stroke="#d6ccb9"/>
  <path d="M-30-136Q-35-100-37-46L37-46Q35-100 30-136Q15-143 0-143Q-15-143-30-136Z" fill="url(#seq)" opacity=".8"/>
  <path d="M-37-55H37" stroke="#e2d4bb" stroke-width="5" opacity=".8"/><path d="M0-140V-46" stroke="#d3c7b2"/>${btn}
  <path d="M17-122l3 3 3-3-3-3zM20-119v5" stroke="#c9a96e" fill="#e8d4a2" stroke-width="1"/>
  <rect x="-7" y="-152" width="14" height="13" fill="${SK_G2}"/>
  <path d="M-12-142Q0-135 12-142L11-150Q0-145-11-150Z" fill="#f4efe5" stroke="#d6ccb9"/>
  <g data-k="garland" opacity="0" transform="translate(0 -138)">${garland(19, 34)}</g>
  <g data-k="armR" transform="translate(27 -132)">${arm('a')}</g>
  <g data-k="head" transform="translate(0 -150)">
    <ellipse cx="-26" cy="-24" rx="5" ry="7.5" fill="${SK_G2}"/><ellipse cx="26" cy="-24" rx="5" ry="7.5" fill="${SK_G2}"/>
    <ellipse cx="0" cy="-26" rx="26" ry="30" fill="${SK_G}"/>
    <path d="M-25-30Q-27 4 0 9Q27 4 25-30Q23-14 15-10Q0-15-15-10Q-23-14-25-30Z" fill="#2a1c16" opacity=".88"/>
    <path d="M-12-13Q0-19 12-13Q6-10 0-12Q-6-10-12-13Z" fill="#20140f"/>
    <path d="M-8-9Q0-2 8-9Q0-6-8-9Z" fill="#fff"/>
    <path d="M-1-30q-3 9 1 11q3 0 4-2" stroke="${SK_G2}" stroke-width="1.6" fill="none" stroke-linecap="round"/>
    <path d="M-17-41q6-4 12-1M5-42q6-3 12 1" stroke="#1d1411" stroke-width="2.6" fill="none" stroke-linecap="round"/>
    <g transform="translate(0 -32)">${eyes(10, 0, 3, false)}</g>
    <path d="M-27-30Q-31-62-2-61Q30-62 28-30Q25-44 14-47Q2-43-8-49Q-21-45-27-30Z" fill="#1b1310"/>
    <path d="M-14-58Q0-70 18-58Q8-62 0-60Q-8-59-14-58Z" fill="#1b1310"/>
  </g>
</g>`;
}

function brideSVG() {
  const arm = () => `<path d="M-6-4Q-9 28-7 58L7 58Q8 28 6-4Z" fill="${SK_B}"/>
    <path d="M-7-5Q-10 14-9 30L8 30Q9 14 7-5Z" fill="#f0cfd0" opacity=".85"/>
    <g fill="#e76f95" stroke="#fff" stroke-width=".5"><rect x="-8" y="44" width="16" height="3" rx="1.5"/><rect x="-8" y="48" width="16" height="3" rx="1.5"/><rect x="-8" y="52" width="16" height="2.4" rx="1.2" fill="#f3f0f6"/></g>
    <circle cx="0" cy="63" r="6.5" fill="${SK_B}"/>
    <g data-k="mehendi"><circle cx="0" cy="63" r="3.2" fill="none" stroke="#9a4a26" stroke-width="1"/><circle cx="0" cy="63" r="1.2" fill="#9a4a26"/></g>`;
  let lines = ''; for (let x = -48; x <= 48; x += 8) lines += `<path d="M${x * .38}-98L${x}-4" stroke="#fff" stroke-opacity=".45" stroke-width="1" stroke-dasharray="2 3"/>`;
  let hem = ''; for (let x = -54; x < 54; x += 9) hem += `<path d="M${x}-6q4.5 7 9 0" fill="#f6dcd8" stroke="#d9a6a6" stroke-width=".8"/>`;
  return `<g data-k="root">
  <g data-k="head0" transform="translate(0 -142)">
    <path d="M-29-28Q-37 16-30 50Q-22 62-8 54L8 54Q22 62 30 50Q37 16 29-28Z" fill="#1a1110"/>
  </g>
  <path d="M24-130Q46-90 40-20L28-24Q34-80 16-126Z" fill="#f6d6d3" opacity=".6"/>
  <g data-k="armL" transform="translate(-22 -130)">${arm()}</g>
  <g data-k="skirt"><path d="M-20-100Q-40-52-58-4Q0 6 58-4Q40-52 20-100Z" fill="url(#blush)" stroke="#d8a7a4"/>${lines}${hem}</g>
  <path d="M-23-134Q-26-112-20-98L20-98Q26-112 23-134Q12-140 0-140Q-12-140-23-134Z" fill="#ecc4c0" stroke="#d8a7a4"/>
  <path d="M-23-134Q-26-112-20-98L20-98Q26-112 23-134Q12-140 0-140Q-12-140-23-134Z" fill="url(#seq)"/>
  <path d="M-21-104H21" stroke="#e2b4b0" stroke-width="3"/>
  <rect x="-6" y="-146" width="12" height="10" fill="${SK_B2}"/>
  <path d="M-13-139L0-121L13-139Q0-142-13-139Z" fill="${SK_B}"/>
  <path d="M-11-139Q0-127 11-139" stroke="#eef0f6" stroke-width="3" fill="none" stroke-dasharray="1.5 1.2"/>
  <circle cx="0" cy="-127" r="2.6" fill="#b3163a" stroke="#eef0f6" stroke-width="1"/>
  <path d="M-24-132Q-34-100-22-60Q-12-40 6-30" stroke="#f3d4d1" stroke-width="10" fill="none" opacity=".55" stroke-linecap="round"/>
  <g data-k="garland" opacity="0" transform="translate(0 -136)">${garland(17, 30)}</g>
  <g data-k="armR" transform="translate(22 -130)">${arm()}</g>
  <g data-k="head" transform="translate(0 -142)">
    <ellipse cx="0" cy="-26" rx="25" ry="27" fill="${SK_B}"/>
    <path d="M-23-24v6" stroke="#eef0f6" stroke-width="1.5"/><circle cx="-23" cy="-15" r="2.6" fill="#b3163a" stroke="#eef0f6"/>
    <path d="M23-24v6" stroke="#eef0f6" stroke-width="1.5"/><circle cx="23" cy="-15" r="2.6" fill="#b3163a" stroke="#eef0f6"/>
    <circle cx="-14" cy="-16" r="5" fill="#f29a9a" opacity=".45"/><circle cx="14" cy="-16" r="5" fill="#f29a9a" opacity=".45"/>
    <path d="M-1-28q-2 6 1 7" stroke="${SK_B2}" stroke-width="1.4" fill="none" stroke-linecap="round"/>
    <path d="M-7-13Q0-6 7-13Q0-10-7-13Z" fill="#c4475e"/>
    <path d="M-16-39q5-3 10-1M6-40q5-2 10 1" stroke="#2a1a16" stroke-width="1.8" fill="none" stroke-linecap="round"/>
    <g transform="translate(0 -30)">${eyes(10, 0, 3.1, true)}</g>
    <path d="M-27-24Q-31-58 0-56Q31-58 27-24Q25-42 3-47L0-45L-3-47Q-25-42-27-24Z" fill="#1a1110"/>
    <path d="M0-55V-47" stroke="#eef0f6" stroke-width="1.4"/><circle cx="0" cy="-45" r="2.8" fill="#eef0f6"/><circle cx="0" cy="-45" r="1.5" fill="#b3163a"/>
  </g>
</g>`;
}

/* ---------------- the scene ---------------- */
const svg = document.createElementNS(NS, 'svg');
svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
svg.setAttribute('role', 'img');
svg.setAttribute('aria-label', 'Animated cartoon of Anukul and Anjali: first look, head on shoulder, walking hand in hand, mehendi and sangeet, jaimala and pheras, and the wedding night celebration');

let bokeh = ''; for (let i = 0; i < 26; i++) bokeh += `<circle data-tw="${(R() * 6).toFixed(2)}" cx="${(R() * W).toFixed(0)}" cy="${(86 + R() * 130).toFixed(0)}" r="${(3 + R() * 9).toFixed(1)}" fill="${['#fff', '#ffe9c2', '#ffd1e0', '#d8ecff'][i % 4]}" opacity=".7"/>`;
let carpet = ''; for (let i = 0; i < 8; i++) {
  const x = i * 90;
  carpet += `<g transform="translate(${x} 0)"><path d="M0 300h90v100H0z" fill="${i % 2 ? '#2c3c7a' : '#273569'}"/><path d="M8 320q37-18 74 0v60q-37 18-74 0z" fill="#8f2236"/><path d="M20 334q25-10 50 0v34q-25 10-50 0z" fill="#d7b35e"/><circle cx="45" cy="351" r="7" fill="#8f2236"/></g>`;
}
let sofas = ''; for (let i = 0; i < 4; i++) sofas += `<g transform="translate(${i * 170 + 20} 0)"><rect x="0" y="248" width="86" height="34" rx="10" fill="#f4ece0"/><rect x="6" y="232" width="74" height="26" rx="9" fill="#efe4d4"/><rect x="118" y="196" width="10" height="96" fill="#d9bd85"/></g>`;
let marigold = ''; for (let s = 0; s < 6; s++) { for (let j = 0; j < 9; j++) marigold += `<circle cx="${30 + s * 48}" cy="${40 + j * 12}" r="4.5" fill="${j % 2 ? '#f6b21b' : '#ef7d12'}"/>`; }
let rays = ''; for (let i = 0; i < 5; i++) rays += `<path data-ray="${i}" d="M${40 + i * 55} 0L${10 + i * 55} 300L${80 + i * 55} 300Z" fill="#fff" opacity=".12"/>`;

svg.innerHTML = `<defs>
  <linearGradient id="ivoryG" x1="0" x2="1"><stop offset="0" stop-color="#f7f3ea"/><stop offset=".6" stop-color="#efe8db"/><stop offset="1" stop-color="#e2d9c8"/></linearGradient>
  <linearGradient id="blush" x1="0" x2="1"><stop offset="0" stop-color="#f1d1cd"/><stop offset=".55" stop-color="#e9c0bc"/><stop offset="1" stop-color="#d9a9a7"/></linearGradient>
  <pattern id="seq" width="7" height="7" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r=".9" fill="#c9b9c4"/><circle cx="5.5" cy="5.5" r=".7" fill="#fff"/></pattern>
  <linearGradient id="hall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5b4a52"/><stop offset=".5" stop-color="#c9a8a0"/><stop offset="1" stop-color="#f1ddd2"/></linearGradient>
  <linearGradient id="sang" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3f1d5c"/><stop offset=".6" stop-color="#8a3d8f"/><stop offset="1" stop-color="#e05d9a"/></linearGradient>
  <linearGradient id="mand" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4a1220"/><stop offset=".7" stop-color="#8e2b40"/><stop offset="1" stop-color="#b8544a"/></linearGradient>
  <linearGradient id="night" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#140c2b"/><stop offset=".7" stop-color="#4a1a3c"/><stop offset="1" stop-color="#7a2a3c"/></linearGradient>
  <radialGradient id="glow"><stop offset="0" stop-color="#ffd27a" stop-opacity=".8"/><stop offset="1" stop-color="#ffd27a" stop-opacity="0"/></radialGradient>
</defs>
<g data-scene="hall"><rect width="${W}" height="${H}" fill="url(#hall)"/>${bokeh}<path d="M0 300Q150 280 300 300V400H0Z" fill="#e8cfbf"/><ellipse cx="150" cy="352" rx="120" ry="16" fill="#cfa88f" opacity=".5"/></g>
<g data-scene="walk" opacity="0"><rect width="${W}" height="300" fill="#efe2cf"/><rect y="150" width="${W}" height="6" fill="#d9bd85"/>
  <g data-k="sofas">${sofas}</g><g data-k="carpet">${carpet}</g></g>
<g data-scene="sang" opacity="0"><rect width="${W}" height="${H}" fill="url(#sang)"/>${rays}
  <path d="M0 18Q75 50 150 18T300 18" stroke="#3f8a3a" stroke-width="7" fill="none"/><path d="M0 18Q75 50 150 18T300 18" stroke="#8fc46a" stroke-width="2" fill="none" stroke-dasharray="4 6"/>
  <path d="M0 330H300V400H0Z" fill="#5a1f4f" opacity=".5"/></g>
<g data-scene="mand" opacity="0"><rect width="${W}" height="${H}" fill="url(#mand)"/>${marigold}
  <rect x="8" y="80" width="14" height="260" fill="#d4af37"/><rect x="278" y="80" width="14" height="260" fill="#d4af37"/>
  <path d="M0 80Q150 30 300 80" stroke="#d4af37" stroke-width="10" fill="none"/><path d="M0 340H300V400H0Z" fill="#6e1f2f"/></g>
<g data-scene="night" opacity="0"><rect width="${W}" height="${H}" fill="url(#night)"/><g data-k="fw"></g>
  <path d="M0 330Q150 312 300 330V400H0Z" fill="#3a1220"/></g>
<g data-k="fx"></g>
<g data-k="stage">
  <g data-k="fire"><ellipse cx="0" cy="0" rx="40" ry="26" fill="url(#glow)"/><path d="M-22-2h44l-6 14h-32z" fill="#b8862f" stroke="#7a5418"/>
    <path data-k="flame" d="M0-34C9-20 13-12 13-6A13 13 0 0 1-13-6C-13-12-9-20 0-34Z" fill="#f28c28"/>
    <path data-k="flame2" d="M0-20C5-12 7-8 7-4A7 7 0 0 1-7-4C-7-8-5-12 0-20Z" fill="#ffd451"/></g>
  <path data-k="tie" d="" stroke="#d8233f" stroke-width="3" fill="none" stroke-linecap="round" opacity="0"/>
  <g data-k="G">${groomSVG()}</g>
  <g data-k="B">${brideSVG()}</g>
</g>
<g data-k="parts"></g>
<g data-k="cap" font-family="'Playfair Display',Georgia,serif" text-anchor="middle">
  <text data-k="cap1" x="150" y="38" font-family="Montserrat,sans-serif" font-size="9" font-weight="600" letter-spacing="2.6" fill="#f3e3bd"></text>
  <text data-k="cap2" x="150" y="62" font-size="17" font-style="italic" font-weight="600" fill="#fff" stroke="rgba(50,16,26,.55)" stroke-width="3" paint-order="stroke"></text>
</g>
<g data-k="title" opacity="0" text-anchor="middle">
  <text x="150" y="66" font-family="'Playfair Display',Georgia,serif" font-size="30" font-weight="600" fill="#f3d48f">Anukul <tspan font-style="italic" fill="#fff">&amp;</tspan> Anjali</text>
  <text x="150" y="92" font-family="Montserrat,sans-serif" font-size="11" font-weight="600" letter-spacing="3.5" fill="#fff">27 &#183; 02 &#183; 2027</text>
  <text data-k="title3" x="150" y="384" font-family="'Playfair Display',Georgia,serif" font-size="14" font-style="italic" fill="#f3e3bd">Aap zaroor aaiye!</text>
</g>
<rect data-k="veil" width="${W}" height="${H}" fill="#fdf8f0" opacity="0"/>`;
host.appendChild(svg);

const q = (k, r = svg) => r.querySelector(`[data-k="${k}"]`);
const qb = (k) => svg.querySelector(`[data-scene="${k}"]`);
const set = (el, a, v) => el.setAttribute(a, v);

function rig(el) {
  const r = { el, root: q('root', el), head: q('head', el), head0: q('head0', el), armL: q('armL', el), armR: q('armR', el),
    legL: q('legL', el), legR: q('legR', el), skirt: q('skirt', el), garland: q('garland', el),
    open: q('open', el), shut: q('shut', el), pupils: q('pupils', el), mehendi: [...el.querySelectorAll('[data-k="mehendi"]')] };
  r.arm0 = { L: r.armL.getAttribute('transform'), R: r.armR.getAttribute('transform') };
  r.headY = r.head.getAttribute('transform');
  return r;
}
const G = rig(q('G')), B = rig(q('B'));
const BG = { hall: qb('hall'), walk: qb('walk'), sang: qb('sang'), mand: qb('mand'), night: qb('night') };
const stage = q('stage'), fire = q('fire'), tie = q('tie'), parts = q('parts'), fwG = q('fw');
const cap1 = q('cap1'), cap2 = q('cap2'), title = q('title'), veil = q('veil');
const twinkles = [...svg.querySelectorAll('[data-tw]')], rayEls = [...svg.querySelectorAll('[data-ray]')];
const sofasEl = q('sofas'), carpetEl = q('carpet');

/* particles: hearts, notes, petals, fireworks - made once, shown by time */
function mk(tag, attrs, parent = parts) { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); parent.appendChild(e); return e; }
const hearts = Array.from({ length: 9 }, (_, i) => ({ el: mk('path', { d: HEART, fill: ['#e0476a', '#ff8fab', '#f6c1cf'][i % 3] }), t0: 3.9 + i * .28, x: 130 + R() * 50, dx: (R() - .5) * 40 }));
const pop = mk('path', { d: HEART, fill: '#e0476a' });
const notes = Array.from({ length: 10 }, (_, i) => { const e = mk('text', { 'font-size': 18 + R() * 8, fill: ['#ffd451', '#fff', '#8fc46a', '#ffc0dc'][i % 4], 'text-anchor': 'middle' }); e.textContent = i % 2 ? '\u266B' : '\u266A'; return { el: e, t0: 10.2 + i * .32, x: 30 + R() * 240 }; });
const petals = Array.from({ length: 34 }, () => ({ el: mk('ellipse', { rx: 3.4, ry: 2, fill: ['#e0476a', '#f6b21b', '#ef7d12', '#ffd1e0', '#b3163a'][Math.floor(R() * 5)] }), t0: R() * 3, x: R() * W, sp: 60 + R() * 60, sw: R() * 6, r0: R() * 360 }));
const BURSTS = [[80, 120, 17.5], [220, 100, 17.9], [150, 150, 18.4], [60, 170, 18.9], [240, 160, 19.2]];
const bursts = BURSTS.map(([x, y, t0], i) => {
  const g = mk('g', { transform: `translate(${x} ${y})` }, fwG), col = ['#ffd451', '#ff8fab', '#9ee7ff', '#fff', '#ffb35c'][i];
  const rays = Array.from({ length: 14 }, (_, k) => mk('line', { x1: 0, y1: 0, x2: 0, y2: 0, stroke: col, 'stroke-width': 2, 'stroke-linecap': 'round', transform: `rotate(${k * 360 / 14})` }, g));
  return { g, rays, t0 };
});

/* ---------------- where everyone is at time t ---------------- */
const CAPS = [
  [0, 3.3, 'CHAPTER 1', 'Pehli nazar, pehli muskaan'],
  [3.3, 6.6, 'CHAPTER 2', 'Kandhe pe sir, dil mein sukoon'],
  [6.6, 10, 'CHAPTER 3', 'Haathon mein haath, saath-saath'],
  [10, 13.4, 'MEHENDI & SANGEET', 'Mehendi ka rang, dhol ki thaap'],
  [13.4, 17.2, 'JAIMALA & PHERE', 'Saat phere, saat vachan'],
];
const ORB = { cx: 150, cy: 338, rx: 82, ry: 24 };
const orbit = (a) => ({ x: ORB.cx + ORB.rx * Math.cos(a), y: ORB.cy + ORB.ry * Math.sin(a), s: .55 + .1 * Math.sin(a), d: Math.sin(a) });

function pose(t) {
  // defaults: standing side by side, front, looking ahead
  const g = { x: 105, y: 362, s: .95, flip: 1, head: 0, armL: 4, armR: -4, look: 0, shut: false, lift: [0, 0], bob: 0, d: 0, garland: 0 };
  const b = { x: 200, y: 362, s: .95, flip: 1, head: 0, armL: 4, armR: -4, look: 0, shut: false, lift: [0, 0], bob: 0, d: .1, garland: 0, skirt: 0, mehendi: 0 };

  // 1 - first look: glance at each other, a heart pops
  const look = ease(seg(t, .5, 1.1));
  g.look = 2.4 * look; b.look = -2.4 * look; g.head = 4 * look; b.head = -5 * look;

  // 2 - closer, her head on his shoulder
  const c = ease(seg(t, 3.3, 4.1));
  g.x = lerp(g.x, 128, c); b.x = lerp(b.x, 168, c);
  const lean = ease(seg(t, 3.9, 4.6)) * (1 - ease(seg(t, 6.3, 6.8)));
  b.head = lerp(b.head, -17, lean); g.head = lerp(g.head, 13, lean);
  g.armR = lerp(g.armR, -58, lean); b.armL = lerp(b.armL, 10, lean);
  if (t > 4.3 && t < 6.4) { g.shut = b.shut = true; }

  // 3 - walking hand in hand (the hall slides by)
  const w = ease(seg(t, 6.4, 7));
  const wOut = ease(seg(t, 9.6, 10.1));
  const wk = w * (1 - wOut);
  g.x = lerp(g.x, 112, w); b.x = lerp(b.x, 186, w);
  g.armR = lerp(g.armR, -22, w); b.armL = lerp(b.armL, 22, w);
  if (t > 6.6 && t < 10) {
    const ph = (t - 6.6) * 9 * K;
    g.lift = [Math.max(0, Math.sin(ph)) * 6 * wk, Math.max(0, -Math.sin(ph)) * 6 * wk];
    g.bob = b.bob = -Math.abs(Math.sin(ph)) * 3 * wk;
    b.skirt = Math.sin(ph) * 4 * wk;
    const lk = Math.sin((t - 6.6) * 1.6) > .3 ? 1 : 0;
    g.look = 2.4 * lk; b.look = -2.4 * lk; g.head = 6 * lk; b.head = -6 * lk;
  }

  // 4 - mehendi hands up, then dancing + a twirl
  const m = ease(seg(t, 10, 10.6));
  const mOut = ease(seg(t, 13.1, 13.6));
  if (t >= 10 && t < 13.6) {
    g.x = lerp(112, 100, m); b.x = lerp(186, 200, m);
    g.look = b.look = 0; g.head = b.head = 0;
    b.mehendi = 1;
    const show = ease(seg(t, 10.2, 10.7)) * (1 - ease(seg(t, 11.3, 11.6)));
    b.armL = lerp(22, 150, show); b.armR = lerp(-4, -150, show);
    g.armL = lerp(4, 40, show); g.armR = lerp(-22, -40, show); // clap-ish
    if (t > 11.4) {
      const ph = (t - 11.4) * 7.5 * K, k = 1 - mOut;
      g.armL = (115 + Math.sin(ph) * 35) * k + 4 * (1 - k); g.armR = (-115 + Math.sin(ph) * 35) * k - 4 * (1 - k);
      b.armL = (100 - Math.sin(ph) * 40) * k + 4 * (1 - k); b.armR = (-100 - Math.sin(ph) * 40) * k - 4 * (1 - k);
      g.bob = -Math.abs(Math.sin(ph)) * 7 * k; b.bob = -Math.abs(Math.cos(ph)) * 7 * k;
      g.head = Math.sin(ph) * 8 * k; b.head = -Math.sin(ph) * 8 * k;
      b.skirt = Math.sin(ph) * 6 * k;
      const tw = seg(t, 12.1, 12.9);               // her twirl
      b.flip = Math.cos(tw * Math.PI * 2);
      g.shut = Math.sin(ph * .5) > .6;
    }
  }

  // 5 - jaimala, then seven rounds of the fire (one quick round here)
  if (t >= 13.4 && t < 17.6) {
    g.x = 104; b.x = 196; g.d = b.d = -.3;
    g.look = 2.4; b.look = -2.4; g.head = 5; b.head = -5;
    // he puts the garland on her, then she on him
    const up1 = ease(seg(t, 13.7, 14.1)) * (1 - ease(seg(t, 14.3, 14.6)));
    g.armR = lerp(-4, -95, up1); g.armL = lerp(4, 10, up1);
    b.garland = ease(seg(t, 14.05, 14.4));
    const up2 = ease(seg(t, 14.5, 14.9)) * (1 - ease(seg(t, 15.1, 15.4)));
    b.armL = lerp(4, 95, up2);
    g.garland = ease(seg(t, 14.85, 15.2));
    // pheras
    const o = seg(t, 15.4, 17.2), into = ease(seg(t, 15.3, 15.7)), outo = ease(seg(t, 17.1, 17.6));
    if (t > 15.3) {
      const a0 = Math.PI + .45, sp = o * Math.PI * 2;
      const og = orbit(a0 + sp), ob = orbit(a0 + .95 + sp);
      const mix = into * (1 - outo);
      g.x = lerp(g.x, og.x, mix); g.y = lerp(362, og.y, mix); g.s = lerp(.95, og.s, mix); g.d = lerp(-.3, og.d, mix);
      b.x = lerp(b.x, ob.x, mix); b.y = lerp(362, ob.y, mix); b.s = lerp(.95, ob.s, mix); b.d = lerp(-.3, ob.d, mix);
      const ph = (t - 15.3) * 10 * K;
      g.lift = [Math.max(0, Math.sin(ph)) * 5 * mix, Math.max(0, -Math.sin(ph)) * 5 * mix];
      b.skirt = Math.sin(ph) * 4 * mix; g.bob = b.bob = -Math.abs(Math.sin(ph)) * 2 * mix;
      g.armL = g.armR = 0; g.armR = -4; b.armL = 4;
      g.look = b.look = 0; g.head = b.head = 0;
    }
  }

  // 6 - finale: together, hands held, fireworks
  if (t >= 17.2) {
    const f = ease(seg(t, 17.2, 17.8));
    g.x = lerp(g.x, 116, f); b.x = lerp(b.x, 184, f);
    g.armR = lerp(g.armR, -20, f); b.armL = lerp(b.armL, 20, f);
    g.head = lerp(g.head, 7, f); b.head = lerp(b.head, -7, f);
    g.garland = b.garland = 1;
    g.look = 2.4 * f; b.look = -2.4 * f;
    if (t > 18.4 && t < 19.2) g.shut = b.shut = true;
  }

  // blinking now and then
  const bl = (L * 1.0) % 3.1;
  if (bl > 2.95) { g.shut = true; } if (((L + 1.3) % 3.4) > 3.27) { b.shut = true; }
  return { g, b };
}

function place(r, p, bride) {
  set(r.el, 'transform', `translate(${p.x.toFixed(1)} ${(p.y + p.bob).toFixed(1)}) scale(${(p.s * p.flip).toFixed(3)} ${p.s.toFixed(3)})`);
  set(r.armL, 'transform', `${r.arm0.L} rotate(${p.armL.toFixed(1)})`);
  set(r.armR, 'transform', `${r.arm0.R} rotate(${p.armR.toFixed(1)})`);
  set(r.head, 'transform', `${r.headY} rotate(${p.head.toFixed(1)} 0 0)`);
  if (r.head0) set(r.head0, 'transform', `translate(0 -142) rotate(${p.head.toFixed(1)})`);
  r.open.style.display = p.shut ? 'none' : ''; r.shut.style.display = p.shut ? '' : 'none';
  set(r.pupils, 'transform', `translate(${p.look.toFixed(2)} 0)`);
  set(r.garland, 'opacity', p.garland.toFixed(2));
  set(r.garland, 'transform', `translate(0 ${(bride ? -136 : -138) - 40 * (1 - p.garland)})`);
  if (r.legL) { set(r.legL, 'transform', `translate(0 ${-p.lift[0]})`); set(r.legR, 'transform', `translate(0 ${-p.lift[1]})`); }
  if (r.skirt) set(r.skirt, 'transform', `skewX(${p.skirt.toFixed(2)})`);
  r.mehendi.forEach((e) => set(e, 'opacity', bride ? (p.mehendi ? 1 : .55) : 0));
}

function render(t) {
  // backgrounds crossfade
  set(BG.walk, 'opacity', fadeIO(t, 6.5, 10.1, .45).toFixed(2));
  set(BG.sang, 'opacity', fadeIO(t, 9.9, 13.6, .45).toFixed(2));
  set(BG.mand, 'opacity', fadeIO(t, 13.4, 17.4, .45).toFixed(2));
  set(BG.night, 'opacity', seg(t, 17.1, 17.6).toFixed(2));
  twinkles.forEach((e) => set(e, 'opacity', (.35 + .45 * Math.abs(Math.sin(L * 1.7 + +e.dataset.tw))).toFixed(2)));
  rayEls.forEach((e, i) => set(e, 'transform', `rotate(${(Math.sin(L * 2 + i) * 9).toFixed(1)} ${40 + i * 55} 0)`));
  const slide = Math.max(0, t - 6.4) * K;
  set(carpetEl, 'transform', `translate(${(-(slide * 52) % 180).toFixed(1)} 0)`);
  set(sofasEl, 'transform', `translate(${(-(slide * 26) % 170).toFixed(1)} 0)`);

  const { g, b } = pose(t);
  place(G, g, false); place(B, b, true);

  // fire: only at the mandap, flickers; draw order by depth so they can pass behind it
  const fo = fadeIO(t, 13.5, 17.5, .4);
  set(fire, 'opacity', fo.toFixed(2));
  set(fire, 'transform', `translate(${ORB.cx} ${ORB.cy + 2}) scale(.95)`);
  set(q('flame', fire), 'transform', `scale(${(1 + Math.sin(L * 23) * .08).toFixed(3)} ${(1 + Math.sin(L * 17) * .12).toFixed(3)})`);
  set(q('flame2', fire), 'transform', `scale(1 ${(1 + Math.sin(L * 29) * .15).toFixed(3)})`);
  const order = [[fire, 0], [G.el, g.d], [B.el, b.d], [tie, (g.d + b.d) / 2 + .001]].sort((p1, p2) => p1[1] - p2[1]);
  order.forEach(([e]) => { if (stage.lastChild !== e) stage.appendChild(e); });
  stage.appendChild(order[order.length - 1][0]);
  // gathbandhan - the knot between them during the pheras
  const tieOp = seg(t, 15.2, 15.6) * (1 - seg(t, 17.1, 17.5));
  set(tie, 'opacity', tieOp.toFixed(2));
  if (tieOp > 0) {
    const x1 = g.x + 24 * g.s, y1 = g.y + g.bob - 62 * g.s, x2 = b.x - 18 * b.s, y2 = b.y + b.bob - 104 * b.s;
    set(tie, 'd', `M${x1.toFixed(1)} ${y1.toFixed(1)}Q${((x1 + x2) / 2).toFixed(1)} ${(Math.max(y1, y2) + 16).toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`);
  }

  // heart pop (first look)
  const hp = seg(t, 1.1, 1.6), hf = 1 - seg(t, 2.7, 3.2);
  set(pop, 'opacity', (hp > 0 ? hf : 0).toFixed(2));
  set(pop, 'transform', `translate(152 ${(205 - 18 * hp).toFixed(1)}) scale(${(hp < 1 ? 2.6 * Math.sin(hp * Math.PI / 2) * (1 + .2 * Math.sin(hp * 6)) : 2.4 + .2 * Math.sin(L * 8)).toFixed(2)})`);
  // hearts drifting up from the shoulder
  hearts.forEach((h) => {
    const p = seg(t, h.t0, h.t0 + 2.2);
    set(h.el, 'opacity', (p > 0 && p < 1 ? Math.sin(p * Math.PI) : 0).toFixed(2));
    set(h.el, 'transform', `translate(${(h.x + h.dx * p).toFixed(1)} ${(200 - 120 * p).toFixed(1)}) scale(${(.8 + p * .7).toFixed(2)})`);
  });
  notes.forEach((n) => {
    const p = seg(t, n.t0, n.t0 + 1.8);
    set(n.el, 'opacity', (p > 0 && p < 1 ? Math.sin(p * Math.PI) : 0).toFixed(2));
    set(n.el, 'x', (n.x + Math.sin(p * 6) * 8).toFixed(1)); set(n.el, 'y', (300 - 190 * p).toFixed(1));
  });
  // petals: jaimala + finale
  const pet = Math.max(fadeIO(t, 14, 15.6, .3), seg(t, 17.6, 18));
  petals.forEach((p) => {
    const base = t > 16 ? 17.6 : 14;
    const tt = ((t - base) * K + p.t0) % 3, y = -10 + tt * p.sp * 1.4;
    set(p.el, 'opacity', (pet * (y < H ? .9 : 0)).toFixed(2));
    set(p.el, 'transform', `translate(${(p.x + Math.sin(tt * 2 + p.sw) * 12).toFixed(1)} ${y.toFixed(1)}) rotate(${(p.r0 + tt * 160).toFixed(0)})`);
  });
  // fireworks
  bursts.forEach((f) => {
    const p = seg(t, f.t0, f.t0 + 1.1 / K);
    const on = p > 0 && p < 1;
    f.g.style.display = on ? '' : 'none';
    if (on) f.rays.forEach((l) => { set(l, 'y1', (-6 - 30 * ease(p)).toFixed(1)); set(l, 'y2', (-10 - 38 * ease(p)).toFixed(1)); set(l, 'opacity', (1 - p).toFixed(2)); });
  });

  // captions
  const cap = CAPS.find(([a, b2]) => t >= a && t < b2);
  if (cap) {
    if (cap2.textContent !== cap[3]) { cap1.textContent = cap[2]; cap2.textContent = cap[3]; }
    const o = fadeIO(t, cap[0] + .15, cap[1] - .05, .4);
    set(q('cap'), 'opacity', o.toFixed(2));
    const dark = t >= 6.6 && t < 10;
    set(cap2, 'fill', dark ? '#6e1f2f' : '#fff'); set(cap2, 'stroke-width', dark ? 0 : 3); set(cap1, 'fill', dark ? '#a8803f' : '#f3e3bd');
  } else set(q('cap'), 'opacity', 0);
  set(title, 'opacity', seg(t, 17.7, 18.3).toFixed(2));
  set(q('title3'), 'opacity', seg(t, 18.6, 19).toFixed(2));
  // soft fade in at the start
  set(veil, 'opacity', (1 - seg(t, 0, .25)).toFixed(2));
}

/* ---------------- playback: once, then rest on the last frame ---------------- */
const bar = host.querySelector('.anim-bar i');
const icon = host.querySelector('.anim-st');
const PLAY = icon ? icon.innerHTML : '';
const AGAIN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="margin:0"><path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v5h5"/></svg>';
let t = 0, last = 0, playing = false, raf = 0, seen = false, userPaused = false, ended = false;
const frozen = typeof window.__ANIM_T === 'number';
const show = () => { L = t; render(Math.min(STORY, t / K)); if (bar) bar.style.transform = `scaleX(${(t / DUR).toFixed(4)})`; };

function frame(now) {
  if (!playing) return;
  const dt = last ? Math.min(.1, (now - last) / 1000) : 0; last = now;
  t = Math.min(DUR, t + dt); show();
  if (t >= DUR) { playing = false; ended = true; rest(AGAIN); return; }
  raf = requestAnimationFrame(frame);
}
function rest(ic) { host.classList.add('paused'); if (icon) icon.innerHTML = ic; }
function play() {
  if (playing || frozen) return;
  if (ended) { ended = false; t = 0; }
  playing = true; last = 0; host.classList.remove('paused'); if (icon) icon.innerHTML = PLAY; raf = requestAnimationFrame(frame);
}
function stop() { playing = false; cancelAnimationFrame(raf); }

if (frozen) { t = window.__ANIM_T; show(); return; }
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
t = still ? DUR : 0; show();
if (still) { userPaused = true; ended = true; rest(AGAIN); }

new IntersectionObserver((es) => es.forEach((e) => {
  seen = e.isIntersecting;
  if (seen && !userPaused && !ended) play(); else if (!seen) stop();
}), { threshold: .35 }).observe(host);

host.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); host.click(); } });
host.addEventListener('click', () => {
  if (playing) { stop(); userPaused = true; rest(PLAY); }
  else { userPaused = false; play(); }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); else if (seen && !userPaused && !ended && t > 0) play(); });
})();
