/* Our Story - a 20 second cartoon of Anukul & Anjali, drawn from the three photos.
   Pure SVG + one requestAnimationFrame loop. Plays while it's on screen, tap to pause. */
(() => {
'use strict';
const host = document.getElementById('storyAnim');
if (!host) return;

const W = 300, H = 400, DUR = 20;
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

const OL = '#3b2420';   // one ink line for everyone - keeps the drawings crisp

function eyes(id, x, y, r, lash) {
  // white of the eye, a brown iris that can look left/right (clipped to the eye), a lid line; plus happy closed eyes
  const rx = r * 1.4, ry = r * 1.12;
  const white = (ex) => `<ellipse cx="${ex}" cy="${y}" rx="${rx}" ry="${ry}"/>`;
  const iris = (ex) => `<circle cx="${ex}" cy="${y + .3}" r="${r}" fill="#5a3320"/><circle cx="${ex}" cy="${y + .3}" r="${r * .55}" fill="#120a08"/><circle cx="${ex + r * .4}" cy="${y - r * .35}" r="${r * .34}" fill="#fff"/>`;
  const lid = (ex, s) => `<path d="M${ex - rx - .6} ${y + .4}Q${ex} ${y - ry * 2.05} ${ex + rx + .6} ${y + .4}" stroke="${OL}" stroke-width="${lash ? 2.1 : 1.7}" fill="none" stroke-linecap="round"/>`
    + (lash ? `<path d="M${ex + s * (rx + .2)} ${y - .4}l${s * 2.4}-1.6" stroke="${OL}" stroke-width="1.5" stroke-linecap="round"/>` : '');
  const shut = (ex) => `<path d="M${ex - rx} ${y}Q${ex} ${y - ry * 1.7} ${ex + rx} ${y}" stroke="${OL}" stroke-width="1.9" fill="none" stroke-linecap="round"/>`;
  return `<clipPath id="${id}">${white(-x)}${white(x)}</clipPath>
  <g data-k="open"><g fill="#fff" stroke="${OL}" stroke-width=".8">${white(-x)}${white(x)}</g>
    <g clip-path="url(#${id})"><g data-k="pupils">${iris(-x)}${iris(x)}</g></g>${lid(-x, -1)}${lid(x, 1)}</g>
  <g data-k="shut" style="display:none">${shut(-x)}${shut(x)}</g>`;
}

const garland = (w, d) => {
  let s = '';
  for (let i = 0; i <= 16; i++) {
    const a = Math.PI * i / 16, x = -Math.cos(a) * w, y = Math.sin(a) * d;
    s += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.3" fill="${i % 3 === 1 ? '#f6b21b' : i % 3 ? '#ef7d12' : '#fbe3e8'}" stroke="#a3480b" stroke-width=".7"/><circle cx="${(x - 1).toFixed(1)}" cy="${(y - 1.2).toFixed(1)}" r="1.4" fill="#fff" opacity=".45"/>`;
  }
  return s + `<circle cx="0" cy="${d + 6}" r="5.4" fill="#d8233f" stroke="#7a0f22" stroke-width=".8"/><path d="M-3 ${d + 10}l3 9 3-9z" fill="#f6b21b" stroke="#a3480b" stroke-width=".6"/>`;
};

// a hand: palm + thumb, drawn hanging down from the end of the sleeve
const hand = (sk, mehendi) => `<path d="M-5.5 57Q-7 66-4 71Q0 74 4 71Q7 66 5.5 57Z" fill="${sk}" stroke="${OL}" stroke-width="1.1"/>
  <path d="M5 59Q9.5 61 8.5 66.5" fill="none" stroke="${OL}" stroke-width="1.1" stroke-linecap="round"/>`
  + (mehendi ? `<g data-k="mehendi" fill="none" stroke="#8a3a1a" stroke-width=".7"><circle cx="0" cy="64.5" r="2.4"/><circle cx="0" cy="64.5" r=".8" fill="#8a3a1a"/><path d="M-3.6 59.5h7.2M-3.6 69.5q3.6 2 7.2 0"/></g>` : '');

function groomSVG() {
  const arm = (k) => `<g data-k="${k}"><path d="M-9-4Q-13 28-10 57L9 57Q11 28 8-4Z" fill="url(#ivoryG)" stroke="${OL}" stroke-width="1.3"/>
    <path d="M-9-4Q-13 28-10 57L9 57Q11 28 8-4Z" fill="url(#emb)" opacity=".9"/>
    <path d="M2 4Q3 30 2 52" stroke="#cfc2aa" stroke-width="1.2" fill="none"/>
    <path d="M-10 51.5h19.5" stroke="#c9a96e" stroke-width="3.4"/><path d="M-10 51.5h19.5" stroke="#fff3cf" stroke-width="1" stroke-dasharray="1.4 1.8"/>${hand(SK_G, false)}</g>`;
  const leg = (k, x) => `<g data-k="${k}"><path d="M${x - 8.5}-50h17l-1.5 42h-14z" fill="#f1ece2" stroke="${OL}" stroke-width="1.2"/>
    <path d="M${x - 7}-20q7 2 14 0M${x - 7}-15q7 2 14 0M${x - 7}-10q7 2 14 0" stroke="#d3c8b6" stroke-width="1" fill="none"/>
    <path d="M${x - 12}-9Q${x - 13}-2 ${x - 8} 0H${x + 9}Q${x + 17} 0 ${x + 16}-4Q${x + 9}-5 ${x + 6}-9Z" fill="#fbf9f4" stroke="${OL}" stroke-width="1.2"/>
    <path d="M${x - 5}-5h9" stroke="#c9a96e" stroke-width="1.6" stroke-dasharray="1.6 1.4"/></g>`;
  let btn = ''; for (let y = -127; y <= -62; y += 9) btn += `<circle cx="3.8" cy="${y}" r="1.6" fill="#e9e4dc" stroke="#9c8f7a" stroke-width=".7"/>`;
  const coat = 'M-30-136Q-36-100-38-46L38-46Q36-100 30-136Q15-143 0-143Q-15-143-30-136Z';
  return `<g data-k="root">
  <ellipse cx="0" cy="-1" rx="40" ry="6.5" fill="#000" opacity=".22"/>
  ${leg('legL', -11)}${leg('legR', 11)}
  <g data-k="armL" transform="translate(-27 -132)">${arm('a')}</g>
  <path d="${coat}" fill="url(#ivoryG)"/>
  <path d="${coat}" fill="url(#emb)"/>
  <path d="M18-140Q32-100 34-46H38Q36-100 30-136Z" fill="#cfc4b0" opacity=".55"/>
  <path d="M-30-136Q-36-100-38-46" stroke="#fff" stroke-width="2" opacity=".6" fill="none"/>
  <path d="M-38-56H38V-46H-38Z" fill="#e8dcc6"/><path d="M-37-51H37" stroke="#c9a96e" stroke-width="1.4" stroke-dasharray="3 2"/>
  <path d="M-14-46Q-12-80-10-118M14-46Q12-80 12-110" stroke="#d6cab5" stroke-width="1" fill="none"/>
  <path d="${coat}" fill="none" stroke="${OL}" stroke-width="1.5" stroke-linejoin="round"/>
  <path d="M0-139V-46" stroke="#b9ad97" stroke-width="1.2"/>${btn}
  <path d="M13-118h12l-1.5 5h-9z" fill="#f7f3ec" stroke="${OL}" stroke-width=".8"/>
  <g transform="translate(20 -121)"><circle r="3.6" fill="#e3c47a" stroke="#8a6526" stroke-width=".8"/><circle r="1.4" fill="#b3163a"/><path d="M0 3.6v6M-2 8l2 3 2-3" stroke="#c9a96e" stroke-width="1" fill="none"/></g>
  <path d="M-6.5-153h13v14h-13z" fill="${SK_G2}" stroke="${OL}" stroke-width="1.1"/>
  <path d="M-12-142Q0-135 12-142L11.5-151Q0-146-11.5-151Z" fill="#f6f2ea" stroke="${OL}" stroke-width="1.2"/>
  <path d="M-11.5-148Q0-143 11.5-148" stroke="#c9a96e" stroke-width="1.4" fill="none"/>
  <g data-k="garland" opacity="0" transform="translate(0 -138)">${garland(19, 34)}</g>
  <g data-k="armR" transform="translate(27 -132)">${arm('a')}</g>
  <g data-k="head" transform="translate(0 -150)">
    <path d="M-25-31q-8-3-8 5t8 9z" fill="${SK_G2}" stroke="${OL}" stroke-width="1.2"/><path d="M25-31q8-3 8 5t-8 9z" fill="${SK_G2}" stroke="${OL}" stroke-width="1.2"/>
    <path d="M-25-36Q-26-60 0-60Q26-60 25-36Q26-12 16 0Q8 6 0 6Q-8 6-16 0Q-26-12-25-36Z" fill="url(#skinG)" stroke="${OL}" stroke-width="1.5"/>
    <path d="M-25-33Q-26-4-14 3Q-6 9 0 9Q6 9 14 3Q26-4 25-33Q23-19 16-15Q10-12 6-15Q0-18-6-15Q-10-12-16-15Q-23-19-25-33Z" fill="#2a1c16"/>
    <path d="M-25-33Q-26-4-14 3Q-6 9 0 9Q6 9 14 3Q26-4 25-33Q23-19 16-15Q10-12 6-15Q0-18-6-15Q-10-12-16-15Q-23-19-25-33Z" fill="url(#stub)" opacity=".6"/>
    <path d="M-12-14Q-6-19 0-16Q6-19 12-14Q7-11 0-13Q-7-11-12-14Z" fill="#1a110d"/>
    <path d="M-8.5-9.5Q0-1 8.5-9.5Q0-6-8.5-9.5Z" fill="#fff" stroke="#6a2a22" stroke-width="1"/>
    <path d="M-1-34q-4 11-1 14q3 2 6-1" stroke="${SK_G2}" stroke-width="1.8" fill="none" stroke-linecap="round"/>
    <path d="M-1-34q-4 11-1 14q3 2 6-1" stroke="${OL}" stroke-width=".8" fill="none" stroke-linecap="round" opacity=".6"/>
    <path d="M-18-45q7-5 13-1.5M5-46.5q6-3.5 13 1.5" stroke="#1a110d" stroke-width="3" fill="none" stroke-linecap="round"/>
    <g transform="translate(0 -36)">${eyes('eyG', 10, 0, 3, false)}</g>
    <path d="M-25-30Q-30-48-24-56Q-14-70 2-67Q24-68 28-50Q29-40 25-30Q24-44 16-48Q6-45-4-51Q-12-46-20-46Q-24-40-25-30Z" fill="#1b1310" stroke="${OL}" stroke-width="1.2"/>
    <path d="M-16-60Q-2-72 18-61Q8-62 0-60Q-10-58-16-60Z" fill="#1b1310"/>
    <path d="M-14-60q8-6 18-5M-6-56q10-6 20-2M10-62q8 2 12 8" stroke="#5a4a44" stroke-width="1.4" fill="none" stroke-linecap="round" opacity=".8"/>
    <path d="M-24.5-36v8M24.5-36v8" stroke="#1b1310" stroke-width="3"/>
  </g>
</g>`;
}

function brideSVG() {
  const arm = () => `<path d="M-6-4Q-9 28-7 57L7 57Q8 28 6-4Z" fill="${SK_B}" stroke="${OL}" stroke-width="1.2"/>
    <path d="M-7.5-5Q-10.5 14-9.5 30L8.5 30Q9.5 14 7.5-5Z" fill="#f2d3d2" opacity=".82" stroke="${OL}" stroke-width=".9"/>
    <path d="M-7.5-5Q-10.5 14-9.5 30L8.5 30Q9.5 14 7.5-5Z" fill="url(#sparkle)"/>
    <g stroke="${OL}" stroke-width=".5"><rect x="-8" y="42" width="16" height="3" rx="1.5" fill="#f3f0f6"/><rect x="-8" y="45.5" width="16" height="3" rx="1.5" fill="#e76f95"/><rect x="-8" y="49" width="16" height="3" rx="1.5" fill="#e76f95"/><rect x="-8" y="52.5" width="16" height="2.6" rx="1.3" fill="#f3f0f6"/></g>
    ${hand(SK_B, true)}`;
  let lines = ''; for (let x = -48; x <= 48; x += 8) lines += `<path d="M${(x * .38).toFixed(1)}-98L${x}-6" stroke="#fff" stroke-opacity=".5" stroke-width=".9" stroke-dasharray="1.6 2.6"/>`;
  let hem = ''; for (let x = -55; x < 55; x += 10) hem += `<path d="M${x}-7q5 8 10 0" fill="#f6dcd8" stroke="${OL}" stroke-width=".8"/>`;
  const skirt = 'M-20-100Q-40-52-59-6Q0 5 59-6Q40-52 20-100Z';
  const blouse = 'M-23-134Q-26-112-20-98L20-98Q26-112 23-134Q12-140 0-140Q-12-140-23-134Z';
  return `<g data-k="root">
  <ellipse cx="0" cy="-1" rx="54" ry="7" fill="#000" opacity=".22"/>
  <g data-k="head0" transform="translate(0 -142)">
    <path d="M-28-30Q-38 0-33 30Q-30 52-16 58Q-8 50-6 30L6 30Q10 50 18 60Q34 52 33 26Q38 0 28-30Z" fill="#1a1110" stroke="${OL}" stroke-width="1.2"/>
    <path d="M24-16q8 18 2 34M28 10q6 16-2 34M-26-10q-6 18-2 34" stroke="#4a3632" stroke-width="1.5" fill="none" stroke-linecap="round"/>
  </g>
  <path d="M22-132Q48-92 41-20L28-24Q35-80 14-128Z" fill="#f6d6d3" opacity=".55" stroke="#d8a7a4" stroke-width=".8"/>
  <path d="M41-20L28-24" stroke="#e0b9b6" stroke-width="2.4" stroke-dasharray="1.4 1.4"/>
  <g data-k="armL" transform="translate(-22 -130)">${arm()}</g>
  <g data-k="skirt"><path d="${skirt}" fill="url(#blush)"/>
    <path d="${skirt}" fill="url(#sparkle)"/>${lines}
    <path d="M-37-46Q0-38 37-46M-48-24Q0-14 48-24" stroke="#fff" stroke-opacity=".55" stroke-width="1.6" stroke-dasharray="2 2" fill="none"/>
    <path d="M-12-98Q-24-50-30-6" stroke="#fff" stroke-width="3" opacity=".35" fill="none"/>
    <path d="M14-98Q34-50 44-6L59-6Q40-52 20-100Z" fill="#c99796" opacity=".35"/>
    ${hem}<path d="${skirt}" fill="none" stroke="${OL}" stroke-width="1.4" stroke-linejoin="round"/></g>
  <path d="${blouse}" fill="#ecc4c0"/><path d="${blouse}" fill="url(#sparkle)"/>
  <path d="M-21-104H21" stroke="#e7d7e0" stroke-width="2.4" stroke-dasharray="1.4 1.2"/>
  <path d="${blouse}" fill="none" stroke="${OL}" stroke-width="1.3"/>
  <path d="M-5.5-147h11v11h-11z" fill="${SK_B2}" stroke="${OL}" stroke-width="1"/>
  <path d="M-13-139L0-120L13-139Q0-142-13-139Z" fill="${SK_B}" stroke="${OL}" stroke-width="1"/>
  <path d="M-11-139Q0-127 11-139" stroke="#f3f4fa" stroke-width="3.2" fill="none" stroke-dasharray="1.6 1"/>
  <path d="M-11-139Q0-127 11-139" stroke="#9aa0b8" stroke-width=".6" fill="none" transform="translate(0 1.8)"/>
  <path d="M-4-131l4 5 4-5" fill="none" stroke="#f3f4fa" stroke-width="1.4"/><path d="M0-126l-2.6 3 2.6 3.4 2.6-3.4z" fill="#b3163a" stroke="#f3f4fa" stroke-width=".8"/>
  <path d="M-24-133Q-35-100-22-60Q-12-40 6-30" stroke="#f3d4d1" stroke-width="10" fill="none" opacity=".5" stroke-linecap="round"/>
  <path d="M-24-133Q-35-100-22-60Q-12-40 6-30" stroke="#fff" stroke-width="1.2" fill="none" opacity=".7" stroke-dasharray="1.4 2" transform="translate(4 0)"/>
  <g data-k="garland" opacity="0" transform="translate(0 -136)">${garland(17, 30)}</g>
  <g data-k="armR" transform="translate(22 -130)">${arm()}</g>
  <g data-k="head" transform="translate(0 -142)">
    <path d="M-25-30Q-25-56 0-56Q25-56 25-30Q25-10 13-2Q6 3 0 3Q-6 3-13-2Q-25-10-25-30Z" fill="url(#skinB)" stroke="${OL}" stroke-width="1.4"/>
    <g stroke="#f3f4fa" stroke-width="1.2" fill="none"><path d="M-23.5-26v5M23.5-26v5"/></g>
    <g stroke="${OL}" stroke-width=".7"><path d="M-27-21h7l-1.5 5h-4z" fill="#f3f4fa"/><path d="M20-21h7l-1.5 5h-4z" fill="#f3f4fa"/></g>
    <circle cx="-23.5" cy="-14" r="2.2" fill="#b3163a" stroke="#f3f4fa" stroke-width=".8"/><circle cx="23.5" cy="-14" r="2.2" fill="#b3163a" stroke="#f3f4fa" stroke-width=".8"/>
    <circle cx="-14" cy="-17" r="5" fill="#f2899a" opacity=".38"/><circle cx="14" cy="-17" r="5" fill="#f2899a" opacity=".38"/>
    <path d="M-1-30q-3 7 0 8.5q2 .8 4-.6" stroke="${SK_B2}" stroke-width="1.6" fill="none" stroke-linecap="round"/>
    <path d="M-7.5-12.5Q0-5 7.5-12.5Q4-14 0-13Q-4-14-7.5-12.5Z" fill="#c4475e" stroke="#8a2236" stroke-width=".8"/>
    <path d="M-3-10.4q3 1.2 6 0" stroke="#fff" stroke-width=".8" opacity=".6" fill="none"/>
    <path d="M-17-41q5.5-3.5 11-1M6-42q5.5-2.5 11 1" stroke="#2a1a16" stroke-width="1.9" fill="none" stroke-linecap="round"/>
    <g transform="translate(0 -32)">${eyes('eyB', 10, 0, 3.1, true)}</g>
    <path d="M-27-24Q-33-52-12-58Q0-62 12-58Q33-52 27-24Q25-40 12-46Q4-48 0-47Q-4-48-12-46Q-25-40-27-24Z" fill="#1a1110" stroke="${OL}" stroke-width="1.2"/>
    <path d="M-12-52q-10 6-12 18M12-52q10 6 12 18M-6-55q-6 2-10 7" stroke="#4a3632" stroke-width="1.4" fill="none" stroke-linecap="round"/>
    <path d="M0-58V-49" stroke="#f3f4fa" stroke-width="1.5"/><path d="M0-49.5l-3.2 3.6 3.2 4 3.2-4z" fill="#b3163a" stroke="#f3f4fa" stroke-width="1"/>
    <path d="M-12-57Q0-61 12-57" stroke="#f3f4fa" stroke-width="1" stroke-dasharray="1.2 1.6" fill="none"/>
  </g>
</g>`;
}

/* ---------------- the scene ---------------- */
const svg = document.createElementNS(NS, 'svg');
svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
svg.setAttribute('role', 'img');
svg.setAttribute('aria-label', 'Animated cartoon of Anukul and Anjali: first look, head on shoulder, walking hand in hand, mehendi and sangeet, jaimala and pheras, and the wedding night celebration');

const IMG = window.__ANIM_IMG || '/invite/anim/';
let sparks = ''; for (let i = 0; i < 16; i++) sparks += `<path data-tw="${(R() * 6).toFixed(2)}" transform="translate(${(R() * W).toFixed(0)} ${(R() * 140).toFixed(0)})" d="M0-5L1.2-1.2 5 0 1.2 1.2 0 5-1.2 1.2-5 0-1.2-1.2Z" fill="#fff"/>`;
let rays = ''; for (let i = 0; i < 5; i++) rays += `<path data-ray="${i}" d="M${40 + i * 55} 0L${10 + i * 55} 300L${80 + i * 55} 300Z" fill="#fff" opacity=".1"/>`;
const img = (n, w = W) => `<image href="${IMG}${n}.jpg" width="${w}" height="${H}" preserveAspectRatio="none"/>`;

svg.innerHTML = `<defs>
  <linearGradient id="ivoryG" x1="0" x2="1"><stop offset="0" stop-color="#f7f3ea"/><stop offset=".6" stop-color="#efe8db"/><stop offset="1" stop-color="#e2d9c8"/></linearGradient>
  <linearGradient id="blush" x1="0" x2="1"><stop offset="0" stop-color="#f1d1cd"/><stop offset=".55" stop-color="#e9c0bc"/><stop offset="1" stop-color="#d9a9a7"/></linearGradient>
  <radialGradient id="skinG" cx=".45" cy=".38" r=".7"><stop offset="0" stop-color="#d6a077"/><stop offset=".72" stop-color="${SK_G}"/><stop offset="1" stop-color="#a26a49"/></radialGradient>
  <radialGradient id="skinB" cx=".45" cy=".38" r=".7"><stop offset="0" stop-color="#f8d4b5"/><stop offset=".72" stop-color="${SK_B}"/><stop offset="1" stop-color="#d9a27f"/></radialGradient>
  <pattern id="emb" width="9" height="9" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1" fill="#cbb9c4"/><circle cx="2" cy="2" r=".45" fill="#fff"/><path d="M6.5 5v3M5 6.5h3" stroke="#bba9b5" stroke-width=".6"/></pattern>
  <pattern id="stub" width="3" height="3" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".55" fill="#5a463e"/></pattern>
  <pattern id="sparkle" width="6" height="6" patternUnits="userSpaceOnUse"><circle cx="1.5" cy="1.5" r=".75" fill="#fff" opacity=".75"/><circle cx="4.5" cy="4.5" r=".55" fill="#d4bfd2"/></pattern>
  <linearGradient id="topfade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1a0a10" stop-opacity=".6"/><stop offset="1" stop-color="#1a0a10" stop-opacity="0"/></linearGradient>
  <radialGradient id="glow"><stop offset="0" stop-color="#ffd27a" stop-opacity=".8"/><stop offset="1" stop-color="#ffd27a" stop-opacity="0"/></radialGradient>
</defs>
<g data-scene="hall">${img('hall')}${sparks}</g>
<g data-scene="walk" opacity="0"><g data-k="lounge">${img('lounge', 520)}</g></g>
<g data-scene="sang" opacity="0">${img('sangeet')}${rays}</g>
<g data-scene="mand" opacity="0">${img('mandap')}</g>
<g data-scene="night" opacity="0">${img('night')}<g data-k="fw"></g></g>
<rect width="${W}" height="110" fill="url(#topfade)"/>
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
const loungeEl = q('lounge');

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
    const ph = (t - 6.6) * 9;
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
      const ph = (t - 11.4) * 7.5, k = 1 - mOut;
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
      const ph = (t - 15.3) * 10;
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
  const bl = (t * 1.0) % 3.1;
  if (bl > 2.95) { g.shut = true; } if (((t + 1.3) % 3.4) > 3.27) { b.shut = true; }
  return { g, b };
}

function place(r, p, bride) {
  set(r.el, 'transform', `translate(${p.x.toFixed(1)} ${(p.y + p.bob).toFixed(1)}) scale(${(p.s * p.flip).toFixed(3)} ${p.s.toFixed(3)})`);
  set(r.armL, 'transform', `${r.arm0.L} rotate(${p.armL.toFixed(1)})`);
  set(r.armR, 'transform', `${r.arm0.R} rotate(${p.armR.toFixed(1)})`);
  set(r.head, 'transform', `${r.headY} rotate(${p.head.toFixed(1)} 0 0)`);
  if (r.head0) set(r.head0, 'transform', `translate(0 -142) rotate(${p.head.toFixed(1)})`);
  r.open.style.display = p.shut ? 'none' : ''; r.shut.style.display = p.shut ? '' : 'none';
  set(r.pupils, 'transform', `translate(${(p.look * .6).toFixed(2)} 0)`);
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
  twinkles.forEach((e) => { const k = Math.max(0, Math.sin(t * 2.2 + +e.dataset.tw)); e.style.opacity = k.toFixed(2); });
  rayEls.forEach((e, i) => set(e, 'transform', `rotate(${(Math.sin(t * 2 + i) * 9).toFixed(1)} ${40 + i * 55} 0)`));
  const slide = Math.max(0, t - 6.4);
  set(loungeEl, 'transform', `translate(${(-Math.min(220, slide * 60)).toFixed(1)} 0)`);

  const { g, b } = pose(t);
  place(G, g, false); place(B, b, true);

  // fire: only at the mandap, flickers; draw order by depth so they can pass behind it
  const fo = fadeIO(t, 13.5, 17.5, .4);
  set(fire, 'opacity', fo.toFixed(2));
  set(fire, 'transform', `translate(${ORB.cx} ${ORB.cy + 2}) scale(.95)`);
  set(q('flame', fire), 'transform', `scale(${(1 + Math.sin(t * 23) * .08).toFixed(3)} ${(1 + Math.sin(t * 17) * .12).toFixed(3)})`);
  set(q('flame2', fire), 'transform', `scale(1 ${(1 + Math.sin(t * 29) * .15).toFixed(3)})`);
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
  set(pop, 'transform', `translate(152 ${(205 - 18 * hp).toFixed(1)}) scale(${(hp < 1 ? 2.6 * Math.sin(hp * Math.PI / 2) * (1 + .2 * Math.sin(hp * 6)) : 2.4 + .2 * Math.sin(t * 8)).toFixed(2)})`);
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
    const tt = (t - base + p.t0) % 3, y = -10 + tt * p.sp * 1.4;
    set(p.el, 'opacity', (pet * (y < H ? .9 : 0)).toFixed(2));
    set(p.el, 'transform', `translate(${(p.x + Math.sin(tt * 2 + p.sw) * 12).toFixed(1)} ${y.toFixed(1)}) rotate(${(p.r0 + tt * 160).toFixed(0)})`);
  });
  // fireworks
  bursts.forEach((f) => {
    const p = seg(t, f.t0, f.t0 + 1.1);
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
  } else set(q('cap'), 'opacity', 0);
  set(title, 'opacity', seg(t, 17.7, 18.3).toFixed(2));
  set(q('title3'), 'opacity', seg(t, 18.6, 19).toFixed(2));
  // loop: soft fade out and in
  set(veil, 'opacity', Math.max(1 - seg(t, 0, .45), seg(t, DUR - .45, DUR)).toFixed(2));
}

/* ---------------- playback ---------------- */
const bar = host.querySelector('.anim-bar i');
const hint = host.querySelector('.anim-st');
let t = 0, last = 0, playing = false, raf = 0, seen = false, userPaused = false;
const frozen = typeof window.__ANIM_T === 'number';

function frame(now) {
  if (!playing) return;
  const dt = last ? Math.min(.1, (now - last) / 1000) : 0; last = now;
  t = (t + dt) % DUR;
  render(t); if (bar) bar.style.transform = `scaleX(${(t / DUR).toFixed(4)})`;
  raf = requestAnimationFrame(frame);
}
function play() { if (playing || frozen) return; playing = true; last = 0; host.classList.remove('paused'); raf = requestAnimationFrame(frame); }
function stop() { playing = false; cancelAnimationFrame(raf); }

if (frozen) { render(window.__ANIM_T); return; }
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
render(still ? 18.6 : 0.5);
if (still) { userPaused = true; host.classList.add('paused'); }

new IntersectionObserver((es) => es.forEach((e) => {
  seen = e.isIntersecting;
  if (seen && !userPaused) play(); else stop();
}), { threshold: .35 }).observe(host);

host.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); host.click(); } });
host.addEventListener('click', () => {
  if (playing) { stop(); userPaused = true; host.classList.add('paused'); }
  else { userPaused = false; play(); }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); else if (seen && !userPaused) play(); });
})();
