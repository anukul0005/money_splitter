/* Our Story - a 40 second cartoon of Anukul & Anjali, drawn from their photos.
   Pure SVG + one requestAnimationFrame loop. Plays once when it comes on screen, then rests
   on the last frame with a replay button; tap to pause / replay. */
(() => {
'use strict';
const host = document.getElementById('storyAnim');
if (!host) return;

const W = 300, H = 400, DUR = 40;
const NS = 'http://www.w3.org/2000/svg';
const IMG = window.__ANIM_IMG || '/invite/anim/';
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const seg = (t, a, b) => clamp((t - a) / (b - a));
const ease = (p) => p < .5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
const lerp = (a, b, p) => a + (b - a) * p;
const fadeIO = (t, a, b, f = .35) => Math.min(seg(t, a, a + f), 1 - seg(t, b - f, b));
const bump = (t, a, b, f = .4) => ease(seg(t, a, a + f)) * (1 - ease(seg(t, b - f, b)));
let seed = 7; const R = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

/* ---------------- the characters ---------------- */
const OL = '#3b2420';
const SK_G = '#c48a62', SK_G2 = '#a46d4d', SK_B = '#efc4a2', SK_B2 = '#d79f7c';
const HEART = 'M0 5C-7-1-9-7-5-10-2-12 0-9 0-8 0-9 2-12 5-10 9-7 7-1 0 5Z';

function eyes(id, x, y, rx, ry, iris, bride) {
  // almond eyes: white, a brown iris that looks left/right (clipped to the eye), lid line; plus closed smiling eyes
  const shape = (ex) => `M${ex - rx} ${y}Q${ex - rx * .2} ${y - ry * 2.1} ${ex + rx} ${y - ry * .25}Q${ex + rx * .1} ${y + ry * 1.25} ${ex - rx} ${y}Z`;
  const mirror = (ex, s) => s < 0 ? `transform="translate(${2 * ex} 0) scale(-1 1)"` : '';
  const one = (ex, s, inner) => `<g ${mirror(ex, s)}>${inner(ex)}</g>`;
  const white = (ex) => `<path d="${shape(ex)}"/>`;
  const irisG = (ex) => `<circle cx="${ex}" cy="${y - ry * .25}" r="${iris}" fill="#4a2716"/><circle cx="${ex}" cy="${y - ry * .25}" r="${iris * .5}" fill="#0e0705"/><circle cx="${ex + iris * .38}" cy="${y - ry * .25 - iris * .4}" r="${iris * .32}" fill="#fff"/>`;
  const lid = (ex) => `<path d="M${ex - rx - .5} ${y + .2}Q${ex - rx * .2} ${y - ry * 2.15} ${ex + rx + .4} ${y - ry * .3}" stroke="${OL}" stroke-width="${bride ? 2.2 : 1.8}" fill="none" stroke-linecap="round"/>`
    + `<path d="M${ex - rx * .7} ${y + ry * .5}Q${ex} ${y + ry * 1.3} ${ex + rx * .8} ${y + ry * .2}" stroke="${OL}" stroke-width=".7" opacity=".55" fill="none"/>`
    + (bride ? `<path d="M${ex + rx + .3} ${y - ry * .3}l3.2-2.2M${ex + rx * .45} ${y - ry * 1.35}l1.6-2M${ex} ${y - ry * 1.6}l.6-2.2" stroke="${OL}" stroke-width="1.2" stroke-linecap="round"/>`
      + `<path d="M${ex - rx * .9} ${y - ry * 1.2}Q${ex} ${y - ry * 3} ${ex + rx * 1.1} ${y - ry * 1.1}" stroke="#d9849a" stroke-width="2.4" opacity=".45" fill="none"/>` : '');
  const shut = (ex) => `<path d="M${ex - rx} ${y - ry * .2}Q${ex} ${y - ry * 1.7} ${ex + rx} ${y - ry * .2}" stroke="${OL}" stroke-width="2" fill="none" stroke-linecap="round"/>`
    + (bride ? `<path d="M${ex + rx} ${y - ry * .2}l2.6-1.2" stroke="${OL}" stroke-width="1.2" stroke-linecap="round"/>` : '');
  // the iris sits in the un-mirrored layer so "look" moves both the same way
  const irisPlain = (ex) => irisG(ex);
  return `<clipPath id="${id}"><path d="${shape(-x)}" ${mirror(-x, -1)}/><path d="${shape(x)}"/></clipPath>
  <g data-k="open"><g fill="#fbf7f2" stroke="${OL}" stroke-width=".6">${one(-x, -1, white)}${one(x, 1, white)}</g>
    <g clip-path="url(#${id})"><g data-k="pupils">${irisPlain(-x)}${irisPlain(x)}</g></g>${one(-x, -1, lid)}${one(x, 1, lid)}</g>
  <g data-k="shut" style="display:none">${one(-x, -1, shut)}${one(x, 1, shut)}</g>`;
}

const garland = (w, d) => {
  let s = '';
  for (let i = 0; i <= 16; i++) {
    const a = Math.PI * i / 16, x = -Math.cos(a) * w, y = Math.sin(a) * d;
    s += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.3" fill="${i % 3 === 1 ? '#f6b21b' : i % 3 ? '#ef7d12' : '#fbe3e8'}" stroke="#a3480b" stroke-width=".7"/><circle cx="${(x - 1).toFixed(1)}" cy="${(y - 1.2).toFixed(1)}" r="1.4" fill="#fff" opacity=".45"/>`;
  }
  return s + `<circle cx="0" cy="${d + 6}" r="5.4" fill="#d8233f" stroke="#7a0f22" stroke-width=".8"/><path d="M-3 ${d + 10}l3 9 3-9z" fill="#f6b21b" stroke="#a3480b" stroke-width=".6"/>`;
};

const hand = (sk, mehendi) => `<path d="M-5.5 57Q-7 66-4 71Q0 74 4 71Q7 66 5.5 57Z" fill="${sk}" stroke="${OL}" stroke-width="1.1"/>
  <path d="M5 59Q9.5 61 8.5 66.5" fill="none" stroke="${OL}" stroke-width="1.1" stroke-linecap="round"/>
  <path d="M-2.5 70.5v2M0 71v2.4M2.5 70.5v2" stroke="${OL}" stroke-width=".5" opacity=".6"/>`
  + (mehendi ? `<g data-k="mehendi" fill="none" stroke="#8a3a1a" stroke-width=".7"><circle cx="0" cy="64.5" r="2.4"/><circle cx="0" cy="64.5" r=".8" fill="#8a3a1a"/><path d="M-3.6 59.5h7.2M-3.6 69.5q3.6 2 7.2 0M-4 61.5q4-1.4 8 0"/></g>` : '');

// haldi smudges on the cheeks and forehead
const haldi = (x, y) => `<g data-k="haldi" opacity="0" fill="#f6c21b"><ellipse cx="${-x}" cy="${y}" rx="5.5" ry="3.6" opacity=".85"/><ellipse cx="${x}" cy="${y}" rx="5.5" ry="3.6" opacity=".85"/><circle cx="${-x + 4}" cy="${y - 6}" r="1.6"/><circle cx="${x - 3}" cy="${y + 5}" r="1.4"/><ellipse cx="0" cy="${y - 26}" rx="4" ry="2.4" opacity=".8"/></g>`;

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
  const coat = 'M-31-136Q-37-100-38-46L38-46Q37-100 31-136Q16-143 0-143Q-16-143-31-136Z';
  const face = 'M-22-40Q-23-63 0-64Q23-63 22-40Q23-22 19-10Q12 3 0 5Q-12 3-19-10Q-23-22-22-40Z';
  const beard = 'M-22.5-34Q-23-14-18-6Q-10 6 0 7.5Q10 6 18-6Q23-14 22.5-34Q21-24 16-20Q12-17 8-18Q4-20 0-19Q-4-20-8-18Q-12-17-16-20Q-21-24-22.5-34Z';
  return `<g data-k="root">
  <ellipse cx="0" cy="-1" rx="40" ry="6.5" fill="#000" opacity=".22"/>
  ${leg('legL', -11)}${leg('legR', 11)}
  <g data-k="armL" transform="translate(-28 -132)">${arm('a')}</g>
  <path d="${coat}" fill="url(#ivoryG)"/>
  <path d="${coat}" fill="url(#emb)"/>
  <path d="M18-140Q32-100 34-46H38Q37-100 31-136Z" fill="#cfc4b0" opacity=".55"/>
  <path d="M-31-136Q-37-100-38-46" stroke="#fff" stroke-width="2" opacity=".6" fill="none"/>
  <path d="M-38-56H38V-46H-38Z" fill="#e8dcc6"/><path d="M-37-51H37" stroke="#c9a96e" stroke-width="1.4" stroke-dasharray="3 2"/>
  <path d="M-14-46Q-12-80-10-118M14-46Q12-80 12-110" stroke="#d6cab5" stroke-width="1" fill="none"/>
  <path d="${coat}" fill="none" stroke="${OL}" stroke-width="1.5" stroke-linejoin="round"/>
  <path d="M0-139V-46" stroke="#b9ad97" stroke-width="1.2"/>${btn}
  <path d="M13-118h12l-1.5 5h-9z" fill="#f7f3ec" stroke="${OL}" stroke-width=".8"/>
  <g transform="translate(20 -121)"><circle r="3.6" fill="#e3c47a" stroke="#8a6526" stroke-width=".8"/><circle r="1.4" fill="#b3163a"/><path d="M0 3.6v6M-2 8l2 3 2-3" stroke="#c9a96e" stroke-width="1" fill="none"/></g>
  <path d="M-7-154h14v15h-14z" fill="${SK_G2}" stroke="${OL}" stroke-width="1.1"/>
  <path d="M-12-142Q0-135 12-142L11.5-151Q0-146-11.5-151Z" fill="#f6f2ea" stroke="${OL}" stroke-width="1.2"/>
  <path d="M-11.5-148Q0-143 11.5-148" stroke="#c9a96e" stroke-width="1.4" fill="none"/>
  <g data-k="garland" opacity="0" transform="translate(0 -138)">${garland(19, 34)}</g>
  <g data-k="armR" transform="translate(28 -132)">${arm('a')}</g>
  <g data-k="head" transform="translate(0 -150)">
    <path d="M-21-38q-7-4-8 4q0 9 8 10z" fill="${SK_G2}" stroke="${OL}" stroke-width="1.2"/><path d="M21-38q7-4 8 4q0 9-8 10z" fill="${SK_G2}" stroke="${OL}" stroke-width="1.2"/>
    <path d="M-24-35q3-2 4 3M24-35q-3-2-4 3" stroke="${OL}" stroke-width=".7" fill="none" opacity=".6"/>
    <path d="${face}" fill="url(#skinG)" stroke="${OL}" stroke-width="1.5"/>
    <path d="M10-60Q22-56 22-40Q23-24 19-12Q20-30 16-44Q14-54 10-60Z" fill="${SK_G2}" opacity=".4"/>
    <path d="${beard}" fill="#241712"/>
    <path d="${beard}" fill="url(#stub)" opacity=".65"/>
    <path d="M-22.5-34Q-23-14-18-6Q-10 6 0 7.5Q10 6 18-6Q23-14 22.5-34" fill="none" stroke="${OL}" stroke-width="1.3"/>
    <path d="M-11-16.5Q-5-21 0-18.5Q5-21 11-16.5Q8-13.5 4-14.5Q0-15.5-4-14.5Q-8-13.5-11-16.5Z" fill="#170e0b"/>
    <path d="M-8.5-12.4Q0-4.6 8.5-12.4Q4-11.2 0-11.6Q-4-11.2-8.5-12.4Z" fill="#fff" stroke="#5a2a22" stroke-width=".9"/>
    <path d="M-5-7.6Q0-6 5-7.6" stroke="#8a4a3a" stroke-width="1.1" fill="none" stroke-linecap="round"/>
    <path d="M-2.2-44Q-3.4-34-5.2-27.5Q-6.8-24-4-23Q-1-22 1-22.6Q4-22 6.4-23.6Q7.6-25.4 5.6-27.4" stroke="${SK_G2}" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M-4.5-24.4q1.4 1 2.6.2M2.6-24.2q1.4.8 2.4-.4" stroke="${OL}" stroke-width="1" fill="none" stroke-linecap="round"/>
    <path d="M-19-49.5Q-13-53.6-4.5-51L-4.6-48.6Q-12-50.4-18.6-47.6Z" fill="#1a110d"/>
    <path d="M19-49.5Q13-53.6 4.5-51L4.6-48.6Q12-50.4 18.6-47.6Z" fill="#1a110d"/>
    <g transform="translate(0 -40)">${eyes('eyG', 10.5, 0, 4.6, 2.2, 2.5, false)}</g>
    <path d="M-15-35.6q4 2 8 .6M7-35q4 1.4 8-.6" stroke="${SK_G2}" stroke-width=".9" fill="none" opacity=".8"/>
    ${haldi(14, -28)}
    <path d="M-22.6-38Q-27-58-18-68Q-8-80 6-79Q22-79 26-65Q28-52 22.6-38Q22-50 17-56Q8-58 0-61Q-8-57-15-58Q-20-52-22.6-38Z" fill="#191110" stroke="${OL}" stroke-width="1.2"/>
    <path d="M-15-66Q-6-86 10-84Q25-80 26-66Q18-75 6-75Q-6-74-15-66Z" fill="#191110" stroke="${OL}" stroke-width="1"/>
    <path d="M-10-70q9-9 22-8M-4-64q11-7 22-2M-16-60q4-7 11-9M12-77q8 2 11 8M-2-76q6-4 14-4" stroke="#5a4842" stroke-width="1.3" fill="none" stroke-linecap="round" opacity=".85"/>
    <path d="M-22.6-40v8M22.6-40v8" stroke="#191110" stroke-width="2.6"/>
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
  const blouse = 'M-22-134Q-25-112-20-98L20-98Q25-112 22-134Q12-140 0-140Q-12-140-22-134Z';
  const face = 'M-22-34Q-23-58 0-59Q23-58 22-34Q22-14 13-4Q7 1 0 1.5Q-7 1-13-4Q-22-14-22-34Z';
  return `<g data-k="root">
  <ellipse cx="0" cy="-1" rx="54" ry="7" fill="#000" opacity=".22"/>
  <g data-k="head0" transform="translate(0 -142)">
    <path d="M-27-32Q-36-4-31 22Q-28 40-18 44Q-10 36-8 22L8 22Q12 34 16 40Q30 36 30 18Q35-6 27-32Z" fill="#170f0e" stroke="${OL}" stroke-width="1.2"/>
    <path d="M-25-12q-6 16-2 30M24-14q7 16 3 30" stroke="#4a3632" stroke-width="1.4" fill="none" stroke-linecap="round"/>
  </g>
  <path d="M22-132Q48-92 41-20L28-24Q35-80 14-128Z" fill="#f6d6d3" opacity=".55" stroke="#d8a7a4" stroke-width=".8"/>
  <path d="M41-20L28-24" stroke="#e0b9b6" stroke-width="2.4" stroke-dasharray="1.4 1.4"/>
  <g data-k="armL" transform="translate(-21 -130)">${arm()}</g>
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
  <g data-k="armR" transform="translate(21 -130)">${arm()}</g>
  <g data-k="head" transform="translate(0 -142)">
    <path d="${face}" fill="url(#skinB)" stroke="${OL}" stroke-width="1.4"/>
    <path d="M10-56Q22-50 22-34Q22-18 15-7Q18-22 16-36Q14-48 10-56Z" fill="${SK_B2}" opacity=".35"/>
    <g stroke="#f3f4fa" stroke-width="1.2" fill="none"><path d="M-21.5-28v5M21.5-28v5"/></g>
    <g stroke="#8a8fa6" stroke-width=".6"><path d="M-25-19.5q3.5-4.6 7 0z" fill="#f3f4fa"/><path d="M18-19.5q3.5-4.6 7 0z" fill="#f3f4fa"/></g>
    <g fill="#f3f4fa"><circle cx="-23.6" cy="-18.6" r=".7"/><circle cx="-21.5" cy="-18.4" r=".7"/><circle cx="-19.4" cy="-18.6" r=".7"/><circle cx="19.4" cy="-18.6" r=".7"/><circle cx="21.5" cy="-18.4" r=".7"/><circle cx="23.6" cy="-18.6" r=".7"/></g>
    <path d="M-21.5-18v1.4M21.5-18v1.4" stroke="#f3f4fa" stroke-width=".9"/>
    <path d="M-21.5-16.2l-1.8 2.2 1.8 2.6 1.8-2.6z" fill="#b3163a" stroke="#f3f4fa" stroke-width=".7"/><path d="M21.5-16.2l-1.8 2.2 1.8 2.6 1.8-2.6z" fill="#b3163a" stroke="#f3f4fa" stroke-width=".7"/>
    <ellipse cx="-13" cy="-19" rx="5.5" ry="3.6" fill="#ef8b9a" opacity=".4"/><ellipse cx="13" cy="-19" rx="5.5" ry="3.6" fill="#ef8b9a" opacity=".4"/>
    <path d="M-15-24q3-1.6 6-.6M9-24.6q3-1 6 .6" stroke="#fff" stroke-width="1.4" opacity=".5" fill="none" stroke-linecap="round"/>
    <path d="M-1.4-37Q-2.4-30-3.6-26Q-4.6-23.4-2-22.8Q0-22.2 2-22.8Q4.4-23.4 3.4-25.8" stroke="${SK_B2}" stroke-width="1.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx=".6" cy="-25" r="1" fill="#fff" opacity=".6"/>
    <path d="M-8-15Q-4-16.6-1.4-15.8Q0-15.2 1.4-15.8Q4-16.6 8-15Q4-13.4 0-13.4Q-4-13.4-8-15Z" fill="#c4475e" stroke="#8a2236" stroke-width=".7"/>
    <path d="M-6.4-13.9Q0-11.4 6.4-13.9Q0-12.8-6.4-13.9Z" fill="#fff"/>
    <path d="M-8-15Q-3.6-8.4 0-8.6Q3.6-8.4 8-15Q4-12.2 0-12.2Q-4-12.2-8-15Z" fill="#d45a70" stroke="#8a2236" stroke-width=".7"/>
    <path d="M-2.6-10.2q2.6 1 5.2 0" stroke="#fff" stroke-width=".9" opacity=".55" fill="none"/>
    <path d="M-8.2-15.2q-1.2-.4-1.6-1.6M8.2-15.2q1.2-.4 1.6-1.6" stroke="#8a2236" stroke-width=".8" fill="none" stroke-linecap="round"/>
    <path d="M-17.5-43.5Q-12-47.5-4.5-45.2" stroke="#2a1a16" stroke-width="1.9" fill="none" stroke-linecap="round"/>
    <path d="M17.5-43.5Q12-47.5 4.5-45.2" stroke="#2a1a16" stroke-width="1.9" fill="none" stroke-linecap="round"/>
    <g transform="translate(0 -33.5)">${eyes('eyB', 10, 0, 5, 2.4, 2.7, true)}</g>
    ${haldi(13, -20)}
    <path d="M-25-26Q-31-54-12-61Q0-64 12-61Q31-54 25-26Q24-42 13-50Q5-53 0-52Q-5-53-13-50Q-24-42-25-26Z" fill="#170f0e" stroke="${OL}" stroke-width="1.2"/>
    <path d="M-12-57q-10 6-12 18M12-57q10 6 12 18M-5-59q-7 3-11 9M5-59q7 3 11 9" stroke="#4a3632" stroke-width="1.3" fill="none" stroke-linecap="round"/>
    <path d="M19-40Q29-22 25 0Q22 18 29 34Q24 40 18 32Q14 14 19-4Q22-22 16-36Z" fill="#170f0e" stroke="${OL}" stroke-width="1.1"/>
    <path d="M22-24q4 12 0 24M23 10q2 10 4 18" stroke="#4a3632" stroke-width="1.2" fill="none" stroke-linecap="round"/>
    <path d="M0-61V-52" stroke="#f3f4fa" stroke-width="1.5"/><path d="M0-52.5l-3.2 3.6 3.2 4 3.2-4z" fill="#b3163a" stroke="#f3f4fa" stroke-width="1"/>
    <path d="M-12-60Q0-64 12-60" stroke="#f3f4fa" stroke-width="1" stroke-dasharray="1.2 1.6" fill="none"/>
  </g>
</g>`;
}

/* ---------------- the scene ---------------- */
const svg = document.createElementNS(NS, 'svg');
svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
svg.setAttribute('role', 'img');
svg.setAttribute('aria-label', 'Animated cartoon of Anukul and Anjali: first look, head on shoulder, walking hand in hand, mehendi, haldi, sangeet, jaimala and pheras, and the wedding night celebration');

let sparks = ''; for (let i = 0; i < 16; i++) sparks += `<path data-tw="${(R() * 6).toFixed(2)}" transform="translate(${(R() * W).toFixed(0)} ${(R() * 140).toFixed(0)})" d="M0-5L1.2-1.2 5 0 1.2 1.2 0 5-1.2 1.2-5 0-1.2-1.2Z" fill="#fff"/>`;
let rays = ''; for (let i = 0; i < 5; i++) rays += `<path data-ray="${i}" d="M${40 + i * 55} 0L${10 + i * 55} 300L${80 + i * 55} 300Z" fill="#fff" opacity=".1"/>`;
const img = (n, w = W) => `<image href="${IMG}${n}.jpg" width="${w}" height="${H}" preserveAspectRatio="none"/>`;

svg.innerHTML = `<defs>
  <linearGradient id="ivoryG" x1="0" x2="1"><stop offset="0" stop-color="#f7f3ea"/><stop offset=".6" stop-color="#efe8db"/><stop offset="1" stop-color="#e2d9c8"/></linearGradient>
  <linearGradient id="blush" x1="0" x2="1"><stop offset="0" stop-color="#f1d1cd"/><stop offset=".55" stop-color="#e9c0bc"/><stop offset="1" stop-color="#d9a9a7"/></linearGradient>
  <radialGradient id="skinG" cx=".42" cy=".4" r=".72"><stop offset="0" stop-color="#d8a27a"/><stop offset=".7" stop-color="${SK_G}"/><stop offset="1" stop-color="#9f6847"/></radialGradient>
  <radialGradient id="skinB" cx=".42" cy=".4" r=".72"><stop offset="0" stop-color="#f9d9bd"/><stop offset=".7" stop-color="${SK_B}"/><stop offset="1" stop-color="#d9a27f"/></radialGradient>
  <pattern id="emb" width="9" height="9" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1" fill="#cbb9c4"/><circle cx="2" cy="2" r=".45" fill="#fff"/><path d="M6.5 5v3M5 6.5h3" stroke="#bba9b5" stroke-width=".6"/></pattern>
  <pattern id="stub" width="3" height="3" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".55" fill="#5a463e"/></pattern>
  <pattern id="sparkle" width="6" height="6" patternUnits="userSpaceOnUse"><circle cx="1.5" cy="1.5" r=".75" fill="#fff" opacity=".75"/><circle cx="4.5" cy="4.5" r=".55" fill="#d4bfd2"/></pattern>
  <linearGradient id="topfade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1a0a10" stop-opacity=".6"/><stop offset="1" stop-color="#1a0a10" stop-opacity="0"/></linearGradient>
  <radialGradient id="glow"><stop offset="0" stop-color="#ffd27a" stop-opacity=".8"/><stop offset="1" stop-color="#ffd27a" stop-opacity="0"/></radialGradient>
</defs>
<g data-scene="hall">${img('hall')}${sparks}</g>
<g data-scene="walk" opacity="0"><g data-k="lounge">${img('lounge', 520)}</g></g>
<g data-scene="meh" opacity="0">${img('mehendi')}</g>
<g data-scene="hal" opacity="0">${img('haldi')}</g>
<g data-scene="sang" opacity="0">${img('sangeet')}${rays}</g>
<g data-scene="mand" opacity="0">${img('mandap')}</g>
<g data-scene="night" opacity="0">${img('night')}<g data-k="fw"></g></g>
<rect width="${W}" height="110" fill="url(#topfade)"/>
<g data-k="stage">
  <g data-k="fire"><ellipse cx="0" cy="0" rx="40" ry="26" fill="url(#glow)"/><path d="M-22-2h44l-6 14h-32z" fill="#b8862f" stroke="#7a5418"/>
    <path data-k="flame" d="M0-34C9-20 13-12 13-6A13 13 0 0 1-13-6C-13-12-9-20 0-34Z" fill="#f28c28"/>
    <path data-k="flame2" d="M0-20C5-12 7-8 7-4A7 7 0 0 1-7-4C-7-8-5-12 0-20Z" fill="#ffd451"/></g>
  <path data-k="tie" d="" stroke="#d8233f" stroke-width="3" fill="none" stroke-linecap="round" opacity="0"/>
  <g data-k="G">${groomSVG()}</g>
  <g data-k="B">${brideSVG()}</g>
</g>
<g data-k="parts"></g>
<g data-k="initial" opacity="0"><circle r="13" fill="url(#glow)"/><text y="5" text-anchor="middle" font-family="'Playfair Display',Georgia,serif" font-size="15" font-style="italic" font-weight="700" fill="#8a3a1a" stroke="#fff6d6" stroke-width="2.4" paint-order="stroke">A</text></g>
<g data-k="cap" text-anchor="middle">
  <text data-k="cap1" x="150" y="38" font-family="Montserrat,sans-serif" font-size="9" font-weight="600" letter-spacing="2.6" fill="#f3e3bd"></text>
  <text data-k="cap2" x="150" y="62" font-family="'Playfair Display',Georgia,serif" font-size="17" font-style="italic" font-weight="600" fill="#fff" stroke="rgba(50,16,26,.55)" stroke-width="3" paint-order="stroke"></text>
</g>
<g data-k="title" opacity="0" text-anchor="middle">
  <text x="150" y="66" font-family="'Playfair Display',Georgia,serif" font-size="30" font-weight="600" fill="#f3d48f">Anukul <tspan font-style="italic" fill="#fff">&amp;</tspan> Anjali</text>
  <text x="150" y="92" font-family="Montserrat,sans-serif" font-size="11" font-weight="600" letter-spacing="3.5" fill="#fff">27 &#183; 02 &#183; 2027</text>
  <text data-k="title3" x="150" y="384" font-family="'Playfair Display',Georgia,serif" font-size="14" font-style="italic" fill="#f3e3bd">Aap zaroor aaiye!</text>
</g>
<rect data-k="veil" width="${W}" height="${H}" fill="#fdf8f0" opacity="0"/>`;
host.appendChild(svg);

const q = (k, r = svg) => r.querySelector(`[data-k="${k}"]`);
const qs = (k) => svg.querySelector(`[data-scene="${k}"]`);
const set = (el, a, v) => el.setAttribute(a, v);

function rig(el) {
  const r = { el, root: q('root', el), head: q('head', el), head0: q('head0', el), armL: q('armL', el), armR: q('armR', el),
    legL: q('legL', el), legR: q('legR', el), skirt: q('skirt', el), garland: q('garland', el), haldi: q('haldi', el),
    open: q('open', el), shut: q('shut', el), pupils: q('pupils', el), mehendi: [...el.querySelectorAll('[data-k="mehendi"]')] };
  r.arm0 = { L: r.armL.getAttribute('transform'), R: r.armR.getAttribute('transform') };
  r.headY = r.head.getAttribute('transform');
  return r;
}
const G = rig(q('G')), B = rig(q('B'));
const BG = { hall: qs('hall'), walk: qs('walk'), meh: qs('meh'), hal: qs('hal'), sang: qs('sang'), mand: qs('mand'), night: qs('night') };
const stage = q('stage'), fire = q('fire'), tie = q('tie'), parts = q('parts'), fwG = q('fw'), initial = q('initial');
const cap1 = q('cap1'), cap2 = q('cap2'), capG = q('cap'), title = q('title'), veil = q('veil');
const twinkles = [...svg.querySelectorAll('[data-tw]')], rayEls = [...svg.querySelectorAll('[data-ray]')];
const loungeEl = q('lounge');

/* particles - made once, shown by time */
function mk(tag, attrs, parent = parts) { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); parent.appendChild(e); return e; }
const hearts = Array.from({ length: 12 }, (_, i) => ({ el: mk('path', { d: HEART, fill: ['#e0476a', '#ff8fab', '#f6c1cf'][i % 3] }), t0: 6.4 + i * .26, x: 130 + R() * 50, dx: (R() - .5) * 40 }));
const pop = mk('path', { d: HEART, fill: '#e0476a' });
const pop2 = mk('path', { d: HEART, fill: '#e0476a' });
const notes = Array.from({ length: 14 }, (_, i) => { const e = mk('text', { 'font-size': 18 + R() * 8, fill: ['#ffd451', '#fff', '#8fc46a', '#ffc0dc'][i % 4], 'text-anchor': 'middle' }); e.textContent = i % 2 ? '\u266B' : '\u266A'; return { el: e, t0: 25.6 + i * .34, x: 30 + R() * 240 }; });
const PETAL_COLS = ['#e0476a', '#f6b21b', '#ef7d12', '#ffd1e0', '#b3163a'];
const petals = Array.from({ length: 34 }, () => ({ el: mk('ellipse', { rx: 3.4, ry: 2, fill: PETAL_COLS[Math.floor(R() * 5)] }), t0: R() * 3, x: R() * W, sp: 60 + R() * 60, sw: R() * 6, r0: R() * 360 }));
const splash = Array.from({ length: 16 }, (_, i) => ({ el: mk('circle', { r: 1.8 + R() * 2.2, fill: i % 3 ? '#f6c21b' : '#ffdf5e', opacity: 0 }), j: (R() - .5) * 18, k: (R() - .5) * 14, d: R() * .15 }));
const BURSTS = [[80, 120, 36.7], [220, 100, 37.1], [150, 150, 37.6], [60, 170, 38.1], [240, 160, 38.5], [120, 110, 39], [200, 140, 39.4]];
const bursts = BURSTS.map(([x, y, t0], i) => {
  const g = mk('g', { transform: `translate(${x} ${y})` }, fwG), col = ['#ffd451', '#ff8fab', '#9ee7ff', '#fff', '#ffb35c', '#c8a6ff', '#ffd451'][i];
  const rays2 = Array.from({ length: 14 }, (_, k) => mk('line', { x1: 0, y1: 0, x2: 0, y2: 0, stroke: col, 'stroke-width': 2, 'stroke-linecap': 'round', transform: `rotate(${k * 360 / 14})` }, g));
  return { g, rays: rays2, t0 };
});

/* ---------------- the story, second by second ---------------- */
const CAPS = [
  [0, 5, 'CHAPTER 1', 'Pehli nazar, pehli muskaan'],
  [5, 10, 'CHAPTER 2', 'Kandhe pe sir, dil mein sukoon'],
  [10, 15, 'CHAPTER 3', 'Haathon mein haath, saath-saath'],
  [15, 20.5, 'MEHENDI', 'Mehendi mein chhupa ek naam'],
  [20.5, 25.5, 'HALDI', 'Peeli haldi, sunehri hansi'],
  [25.5, 30.5, 'SANGEET', 'Naach, gaana, dher saari masti'],
  [30.5, 36.3, 'JAIMALA & PHERE', 'Saat phere, saat vachan'],
];
const ORB = { cx: 150, cy: 338, rx: 82, ry: 24 };
const orbit = (a) => ({ x: ORB.cx + ORB.rx * Math.cos(a), y: ORB.cy + ORB.ry * Math.sin(a), s: .55 + .1 * Math.sin(a), d: Math.sin(a) });
// where hands and faces are, for the haldi and the mehendi initial
const HAND_B = { x: 147, y: 181 }, FACE_B = { x: 190, y: 197 }, FACE_G = { x: 104, y: 185 }, HAND_G = { x: 152, y: 206 };

function pose(t) {
  const g = { x: 105, y: 362, s: .95, flip: 1, head: 0, armL: 4, armR: -4, look: 0, shut: false, lift: [0, 0], bob: 0, d: 0, garland: 0, haldi: 0 };
  const b = { x: 200, y: 362, s: .95, flip: 1, head: 0, armL: 4, armR: -4, look: 0, shut: false, lift: [0, 0], bob: 0, d: .1, garland: 0, skirt: 0, mehendi: 0, haldi: 0 };
  const walk = (k, ph, amp = 6) => {
    g.lift = [Math.max(0, Math.sin(ph)) * amp * k, Math.max(0, -Math.sin(ph)) * amp * k];
    g.bob = b.bob = -Math.abs(Math.sin(ph)) * 3 * k; b.skirt = Math.sin(ph) * 4 * k;
  };

  // 1 - first look (0-5): a glance, she looks away shyly, looks back - a heart
  const look = ease(seg(t, .6, 1.3));
  g.look = 2.4 * look; b.look = -2.4 * look; g.head = 4 * look; b.head = -6 * look;
  if (t > 3 && t < 3.8) { b.look = 0; b.head = -2; }

  // 2 - closer, her head on his shoulder (5-10)
  const c = ease(seg(t, 5, 6));
  g.x = lerp(g.x, 128, c); b.x = lerp(b.x, 168, c);
  const lean = bump(t, 5.8, 10, .7);
  b.head = lerp(b.head, -17, lean); g.head = lerp(g.head, 13, lean);
  g.armR = lerp(g.armR, -58, lean); b.armL = lerp(b.armL, 10, lean);
  if (t > 6.5 && t < 9.4) g.shut = b.shut = true;

  // 3 - walking hand in hand through the lounge (10-15)
  const w = ease(seg(t, 9.8, 10.5)), wOut = ease(seg(t, 14.6, 15.2)), wk = w * (1 - wOut);
  g.x = lerp(g.x, 112, w); b.x = lerp(b.x, 186, w);
  g.armR = lerp(g.armR, -22, w); b.armL = lerp(b.armL, 22, w);
  if (t > 10 && t < 15.2) {
    walk(wk, (t - 10) * 9);
    const lk = Math.sin((t - 10) * 1.5) > .2 ? 1 : 0;
    g.look = 2.4 * lk; b.look = -2.4 * lk; g.head = 6 * lk; b.head = -6 * lk;
  }

  // 4 - mehendi (15-20.5): she shows her hands, he hunts for his initial in the design
  if (t >= 15 && t < 20.6) {
    b.mehendi = 1;
    g.x = lerp(112, 94, ease(seg(t, 15, 15.6))); b.x = 188;
    g.armR = lerp(-22, -4, ease(seg(t, 15, 15.5)));
    const show = bump(t, 15.5, 20.4, .5);
    b.armL = lerp(4, 160, show); b.armR = lerp(-4, -160, show);
    b.look = -2.4; b.head = -4;
    const peer = bump(t, 16.2, 19.6, .5);
    g.head = lerp(0, 16, peer); g.look = 2.4;
    g.armL = lerp(4, 30, peer);
    if (t > 18.3 && t < 19.4) g.shut = true;
    if (t > 18.6 && t < 19.6) b.shut = true;
  }

  // 5 - haldi (20.5-25.5): he smears her cheeks, she gets him back, both laugh
  if (t >= 20.5 && t < 25.6) {
    g.x = 108; b.x = 188;
    const a1 = bump(t, 21.1, 22.2, .35);
    g.armR = lerp(-4, -100, a1); g.look = 2.4; b.look = -2.4;
    const a2 = bump(t, 22.3, 23.4, .35);
    b.armL = lerp(4, 100, a2);
    if (t > 23.5) {
      const ph = (t - 23.5) * 11, k = 1 - ease(seg(t, 25.2, 25.6));
      g.shut = b.shut = true; g.look = b.look = 0;
      g.bob = -Math.abs(Math.sin(ph)) * 4 * k; b.bob = -Math.abs(Math.sin(ph + 1)) * 4 * k;
      g.head = Math.sin(ph * .5) * 6 * k; b.head = -Math.sin(ph * .5) * 6 * k;
      g.armL = 4 + 20 * k; b.armR = -4 - 20 * k;
    }
  }
  b.haldi = ease(seg(t, 21.7, 22)) * (1 - seg(t, 25, 25.6));
  g.haldi = ease(seg(t, 22.9, 23.2)) * (1 - seg(t, 25, 25.6));

  // 6 - sangeet (25.5-30.5): dancing, two twirls
  if (t >= 25.5 && t < 30.7) {
    const m = ease(seg(t, 25.5, 26.1)), k = 1 - ease(seg(t, 30.2, 30.7));
    g.x = lerp(108, 100, m); b.x = lerp(188, 200, m);
    const ph = (t - 25.8) * 7.5, km = k * m;
    g.armL = (115 + Math.sin(ph) * 35) * km + 4; g.armR = (-115 + Math.sin(ph) * 35) * km - 4;
    b.armL = (100 - Math.sin(ph) * 40) * km + 4; b.armR = (-100 - Math.sin(ph) * 40) * km - 4;
    g.bob = -Math.abs(Math.sin(ph)) * 7 * km; b.bob = -Math.abs(Math.cos(ph)) * 7 * km;
    g.look = b.look = 0;
    g.head = Math.sin(ph) * 8 * k; b.head = -Math.sin(ph) * 8 * k;
    b.skirt = Math.sin(ph) * 6 * k;
    const tw1 = seg(t, 27.3, 28.1), tw2 = seg(t, 29.1, 29.9);
    b.flip = Math.cos((tw1 < 1 ? tw1 : tw2) * Math.PI * 2);
    g.shut = Math.sin(ph * .5) > .6;
  }

  // 7 - jaimala, then the pheras around the fire (30.5-36.3)
  if (t >= 30.5 && t < 36.8) {
    g.x = 104; b.x = 196; g.d = b.d = -.3;
    g.look = 2.4; b.look = -2.4; g.head = 5; b.head = -5;
    const up1 = bump(t, 30.9, 32, .4);
    g.armR = lerp(-4, -95, up1); g.armL = lerp(4, 10, up1);
    b.garland = ease(seg(t, 31.3, 31.7));
    const up2 = bump(t, 32, 33.1, .4);
    b.armL = lerp(4, 95, up2);
    g.garland = ease(seg(t, 32.4, 32.8));
    const o = seg(t, 33.3, 36.1), into = ease(seg(t, 33.1, 33.6)), outo = ease(seg(t, 36, 36.6));
    if (t > 33.1) {
      const a0 = Math.PI + .45, sp = o * Math.PI * 2;
      const og = orbit(a0 + sp), ob = orbit(a0 + .95 + sp), mix = into * (1 - outo);
      g.x = lerp(g.x, og.x, mix); g.y = lerp(362, og.y, mix); g.s = lerp(.95, og.s, mix); g.d = lerp(-.3, og.d, mix);
      b.x = lerp(b.x, ob.x, mix); b.y = lerp(362, ob.y, mix); b.s = lerp(.95, ob.s, mix); b.d = lerp(-.3, ob.d, mix);
      walk(mix, (t - 33.1) * 9, 5);
      g.armR = -4; b.armL = 4; g.armL = 4; b.armR = -4;
      g.look = b.look = 0; g.head = b.head = 0;
    }
  }

  // 8 - finale (36.3-40): together, hands held, fireworks
  if (t >= 36.3) {
    const f = ease(seg(t, 36.3, 36.9));
    g.x = lerp(g.x, 116, f); b.x = lerp(b.x, 184, f);
    g.armR = lerp(g.armR, -20, f); b.armL = lerp(b.armL, 20, f);
    g.head = lerp(g.head, 7, f); b.head = lerp(b.head, -7, f);
    g.garland = b.garland = 1;
    g.look = 2.4 * f; b.look = -2.4 * f;
    if (t > 37.6 && t < 38.6) g.shut = b.shut = true;
  }

  // blinking now and then (eyes open on the last frame)
  if (t < DUR - .3) {
    if ((t % 3.1) > 2.96) g.shut = true;
    if (((t + 1.3) % 3.4) > 3.27) b.shut = true;
  }
  return { g, b };
}

function place(r, p, bride) {
  set(r.el, 'transform', `translate(${p.x.toFixed(1)} ${(p.y + p.bob).toFixed(1)}) scale(${(p.s * p.flip).toFixed(3)} ${p.s.toFixed(3)})`);
  set(r.armL, 'transform', `${r.arm0.L} rotate(${p.armL.toFixed(1)})`);
  set(r.armR, 'transform', `${r.arm0.R} rotate(${p.armR.toFixed(1)})`);
  set(r.head, 'transform', `${r.headY} rotate(${p.head.toFixed(1)} 0 0)`);
  if (r.head0) set(r.head0, 'transform', `translate(0 -142) rotate(${p.head.toFixed(1)})`);
  r.open.style.display = p.shut ? 'none' : ''; r.shut.style.display = p.shut ? '' : 'none';
  set(r.pupils, 'transform', `translate(${(p.look * .55).toFixed(2)} 0)`);
  set(r.garland, 'opacity', p.garland.toFixed(2));
  set(r.garland, 'transform', `translate(0 ${(bride ? -136 : -138) - 40 * (1 - p.garland)})`);
  set(r.haldi, 'opacity', p.haldi.toFixed(2));
  if (r.legL) { set(r.legL, 'transform', `translate(0 ${-p.lift[0]})`); set(r.legR, 'transform', `translate(0 ${-p.lift[1]})`); }
  if (r.skirt) set(r.skirt, 'transform', `skewX(${p.skirt.toFixed(2)})`);
  r.mehendi.forEach((e) => set(e, 'opacity', p.mehendi ? 1 : .55));
}

function render(t) {
  set(BG.walk, 'opacity', fadeIO(t, 9.9, 15.2, .45).toFixed(2));
  set(BG.meh, 'opacity', fadeIO(t, 14.9, 20.7, .45).toFixed(2));
  set(BG.hal, 'opacity', fadeIO(t, 20.4, 25.7, .45).toFixed(2));
  set(BG.sang, 'opacity', fadeIO(t, 25.4, 30.7, .45).toFixed(2));
  set(BG.mand, 'opacity', fadeIO(t, 30.4, 36.6, .45).toFixed(2));
  set(BG.night, 'opacity', seg(t, 36.2, 36.7).toFixed(2));
  twinkles.forEach((e) => { e.style.opacity = Math.max(0, Math.sin(t * 2.2 + +e.dataset.tw)).toFixed(2); });
  rayEls.forEach((e, i) => set(e, 'transform', `rotate(${(Math.sin(t * 2 + i) * 9).toFixed(1)} ${40 + i * 55} 0)`));
  set(loungeEl, 'transform', `translate(${(-Math.min(220, Math.max(0, t - 9.8) * 46)).toFixed(1)} 0)`);

  const { g, b } = pose(t);
  place(G, g, false); place(B, b, true);

  // fire at the mandap; draw order by depth so they can pass behind it
  set(fire, 'opacity', fadeIO(t, 30.6, 36.7, .4).toFixed(2));
  set(fire, 'transform', `translate(${ORB.cx} ${ORB.cy + 2}) scale(.95)`);
  set(q('flame', fire), 'transform', `scale(${(1 + Math.sin(t * 23) * .08).toFixed(3)} ${(1 + Math.sin(t * 17) * .12).toFixed(3)})`);
  set(q('flame2', fire), 'transform', `scale(1 ${(1 + Math.sin(t * 29) * .15).toFixed(3)})`);
  const order = [[fire, 0], [G.el, g.d], [B.el, b.d], [tie, (g.d + b.d) / 2 + .001]].sort((p1, p2) => p1[1] - p2[1]);
  order.forEach(([e]) => stage.appendChild(e));
  const tieOp = seg(t, 33, 33.4) * (1 - seg(t, 36, 36.4));
  set(tie, 'opacity', tieOp.toFixed(2));
  if (tieOp > 0) {
    const x1 = g.x + 24 * g.s, y1 = g.y + g.bob - 62 * g.s, x2 = b.x - 18 * b.s, y2 = b.y + b.bob - 104 * b.s;
    set(tie, 'd', `M${x1.toFixed(1)} ${y1.toFixed(1)}Q${((x1 + x2) / 2).toFixed(1)} ${(Math.max(y1, y2) + 16).toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`);
  }

  // hearts: first look, and when he finds his initial
  const heartPop = (el, a, b2, x, y) => {
    const hp = seg(t, a, a + .5), hf = 1 - seg(t, b2 - .5, b2);
    set(el, 'opacity', (hp > 0 ? hf : 0).toFixed(2));
    set(el, 'transform', `translate(${x} ${(y - 18 * hp).toFixed(1)}) scale(${(hp < 1 ? 2.6 * Math.sin(hp * Math.PI / 2) : 2.4 + .2 * Math.sin(t * 8)).toFixed(2)})`);
  };
  heartPop(pop, 1.5, 4.6, 152, 205);
  heartPop(pop2, 18.5, 20.2, 150, 150);
  hearts.forEach((h) => {
    const p = seg(t, h.t0, h.t0 + 2.2);
    set(h.el, 'opacity', (p > 0 && p < 1 ? Math.sin(p * Math.PI) : 0).toFixed(2));
    set(h.el, 'transform', `translate(${(h.x + h.dx * p).toFixed(1)} ${(200 - 120 * p).toFixed(1)}) scale(${(.8 + p * .7).toFixed(2)})`);
  });
  // the hidden initial in her mehendi
  const ini = bump(t, 17.2, 20, .4);
  set(initial, 'opacity', ini.toFixed(2));
  set(initial, 'transform', `translate(${HAND_B.x} ${HAND_B.y - 4}) scale(${(.8 + .3 * ini + .06 * Math.sin(t * 6)).toFixed(2)})`);
  // haldi flying from hand to cheek
  splash.forEach((s) => {
    const fly = (a, from, to) => { const p = seg(t, a + s.d, a + s.d + .45); return p > 0 && p < 1 ? [lerp(from.x, to.x, p) + s.j * Math.sin(p * Math.PI), lerp(from.y, to.y, p) - 20 * Math.sin(p * Math.PI) + s.k * p] : null; };
    const v = fly(21.35, HAND_G, FACE_B) || fly(22.55, { x: 148, y: 214 }, FACE_G);
    if (v) { set(s.el, 'cx', v[0].toFixed(1)); set(s.el, 'cy', v[1].toFixed(1)); set(s.el, 'opacity', 1); } else set(s.el, 'opacity', 0);
  });
  notes.forEach((n) => {
    const p = seg(t, n.t0, n.t0 + 1.8);
    set(n.el, 'opacity', (p > 0 && p < 1 ? Math.sin(p * Math.PI) : 0).toFixed(2));
    set(n.el, 'x', (n.x + Math.sin(p * 6) * 8).toFixed(1)); set(n.el, 'y', (300 - 190 * p).toFixed(1));
  });
  // petals: marigolds at the haldi, roses at the jaimala and the finale
  const pet = Math.max(fadeIO(t, 23.4, 25.5, .3), fadeIO(t, 31.2, 33.2, .3), seg(t, 36.8, 37.2));
  const base = t > 34 ? 36.8 : t > 27 ? 31.2 : 23.4;
  petals.forEach((p) => {
    const tt = (((t - base + p.t0) % 3) + 3) % 3, y = -10 + tt * p.sp * 1.4;
    set(p.el, 'opacity', (pet * (y < H ? .9 : 0)).toFixed(2));
    set(p.el, 'transform', `translate(${(p.x + Math.sin(tt * 2 + p.sw) * 12).toFixed(1)} ${y.toFixed(1)}) rotate(${(p.r0 + tt * 160).toFixed(0)})`);
  });
  bursts.forEach((f) => {
    const p = seg(t, f.t0, f.t0 + 1.1), on = p > 0 && p < 1;
    f.g.style.display = on ? '' : 'none';
    if (on) f.rays.forEach((l) => { set(l, 'y1', (-6 - 30 * ease(p)).toFixed(1)); set(l, 'y2', (-10 - 38 * ease(p)).toFixed(1)); set(l, 'opacity', (1 - p).toFixed(2)); });
  });

  const cap = CAPS.find(([a, b2]) => t >= a && t < b2);
  if (cap) {
    if (cap2.textContent !== cap[3]) { cap1.textContent = cap[2]; cap2.textContent = cap[3]; }
    set(capG, 'opacity', fadeIO(t, cap[0] + .15, cap[1] - .05, .4).toFixed(2));
  } else set(capG, 'opacity', 0);
  set(title, 'opacity', seg(t, 36.8, 37.4).toFixed(2));
  set(q('title3'), 'opacity', seg(t, 37.8, 38.3).toFixed(2));
  set(veil, 'opacity', (1 - seg(t, 0, .45)).toFixed(2));
}

/* ---------------- playback: once, then rest on the last frame ---------------- */
const bar = host.querySelector('.anim-bar i');
const icon = host.querySelector('.anim-st');
const PLAY = '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>';
const AGAIN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="margin:0"><path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v5h5"/></svg>';
let t = 0, last = 0, playing = false, raf = 0, seen = false, userPaused = false, ended = false;

function frame(now) {
  if (!playing) return;
  const dt = last ? Math.min(.1, (now - last) / 1000) : 0; last = now;
  t = Math.min(DUR, t + dt);
  render(t); if (bar) bar.style.transform = `scaleX(${(t / DUR).toFixed(4)})`;
  if (t >= DUR) { finish(); return; }
  raf = requestAnimationFrame(frame);
}
function rest(kind) { host.classList.add('paused'); if (icon) icon.innerHTML = kind === 'again' ? AGAIN : PLAY; }
function finish() { playing = false; ended = true; rest('again'); }
function play() {
  if (playing) return;
  if (ended) { ended = false; t = 0; }
  playing = true; last = 0; host.classList.remove('paused'); raf = requestAnimationFrame(frame);
}
function stop() { playing = false; cancelAnimationFrame(raf); }

if (typeof window.__ANIM_T === 'number') { render(window.__ANIM_T); return; }
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
render(still ? DUR : .5);
if (still) { userPaused = true; ended = true; rest('again'); }

new IntersectionObserver((es) => es.forEach((e) => {
  seen = e.isIntersecting;
  if (seen && !userPaused && !ended) play(); else if (!seen) stop();
}), { threshold: .35 }).observe(host);

host.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); host.click(); } });
host.addEventListener('click', () => {
  if (playing) { stop(); userPaused = true; rest('play'); }
  else { userPaused = false; play(); }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); else if (seen && !userPaused && !ended && t > 0) play(); });
})();
