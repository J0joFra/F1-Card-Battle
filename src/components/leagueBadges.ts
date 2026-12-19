// Stemmi dei campionati (disegni senza scritte): Karting = cerchio con fascia a scacchi e 1-3 chevron,
// F4/Regional = esagono con monoposto, F3/F2 = scudo alato (volante / monoposto di fronte), F1 = scudo con corona e alloro.
// Ogni stemma è markup SVG (viewBox -6 -10 212 216); "$" nei riferimenti va sostituito con un id unico per istanza.
type Id = 'okj' | 'ok' | 'kz' | 'f4' | 'fr' | 'f3' | 'f2' | 'f1';
interface K { c1: string; c2: string; trim: string; dark: string }
const C: Record<Id, K> = {
  okj: { c1: '#8be04e', c2: '#2f7a12', trim: '#f2ffe6', dark: '#1d4d0b' },
  ok:  { c1: '#3cc46f', c2: '#0f5a32', trim: '#e6fff0', dark: '#08391f' },
  kz:  { c1: '#22c8b3', c2: '#0a4f47', trim: '#dcfffa', dark: '#05332e' },
  f4:  { c1: '#4aa3ff', c2: '#123f8f', trim: '#eaf4ff', dark: '#0a2759' },
  fr:  { c1: '#b49bff', c2: '#4a1fbf', trim: '#f3eeff', dark: '#2c0f7a' },
  f3:  { c1: '#ffb04f', c2: '#a4460a', trim: '#fff4e4', dark: '#6b2b03' },
  f2:  { c1: '#ffffff', c2: '#7d8da2', trim: '#ffffff', dark: '#2a3647' },
  f1:  { c1: '#ff4a3a', c2: '#8a0300', trim: '#ffd54a', dark: '#4a0100' },
};
const HEX = 'M100 10 L178 55 L178 145 L100 190 L22 145 L22 55 Z';
const SHIELD = 'M100 16 L168 36 L168 100 C168 144 136 172 100 188 C64 172 32 144 32 100 L32 36 Z';
const CIRCLE = 'M100 12 A88 88 0 1 1 99.99 12 Z';

// --- icone ---
const wheel = (x: number, y: number, r: number, k: K) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${k.dark}" stroke="${k.trim}" stroke-width="4"/><circle cx="${x}" cy="${y}" r="${r * 0.38}" fill="${k.trim}"/>`;
// kart visto di lato, verso destra
const kart = (k: K, dx = 0, dy = 0) => `<g transform="translate(${dx} ${dy})">
  <path d="M44 128 L52 116 L150 116 L166 122 L166 130 L44 132 Z" fill="${k.trim}" stroke="${k.dark}" stroke-width="3" stroke-linejoin="round"/>
  <path d="M118 116 L132 100 L142 102 L132 116 Z" fill="${k.trim}" stroke="${k.dark}" stroke-width="3" stroke-linejoin="round"/>
  <path d="M74 116 C74 100 84 96 96 96 L112 104 L108 116 Z" fill="${k.dark}"/>
  <circle cx="92" cy="84" r="16" fill="${k.trim}" stroke="${k.dark}" stroke-width="3"/>
  <path d="M96 78 L108 80 C109 86 106 90 100 90 L94 88 Z" fill="${k.dark}"/>
  <path d="M104 100 L126 98" stroke="${k.dark}" stroke-width="5" stroke-linecap="round"/>
  ${wheel(62, 134, 15, k)}${wheel(146, 136, 12, k)}
</g>`;
// casco visto di lato (OK-Junior)
const helmet = (k: K) => `<g>
  <path d="M52 118 C48 76 76 52 108 52 C140 52 156 74 156 98 L156 120 C156 128 150 132 142 132 L66 132 C58 132 53 127 52 118 Z" fill="${k.trim}" stroke="${k.dark}" stroke-width="4"/>
  <path d="M96 84 L154 84 L156 108 L104 108 C98 108 94 104 94 98 Z" fill="${k.dark}"/>
  <path d="M104 90 L148 90" stroke="${k.c1}" stroke-width="4" stroke-linecap="round" opacity=".8"/>
  <path d="M60 96 C70 70 88 62 106 60" fill="none" stroke="${k.c1}" stroke-width="8" stroke-linecap="round"/>
  <path d="M58 116 L92 116" stroke="${k.c1}" stroke-width="6" stroke-linecap="round"/>
</g>`;
// monoposto di lato, verso destra (F4 / Regional)
const formula = (k: K) => `<g>
  <path d="M30 86 L44 86 L44 124 L30 124 Z" fill="${k.trim}" stroke="${k.dark}" stroke-width="3" stroke-linejoin="round"/>
  <path d="M40 124 L44 108 L76 104 L84 88 L100 88 L110 102 L128 104 L172 118 L176 128 L40 130 Z" fill="${k.trim}" stroke="${k.dark}" stroke-width="3" stroke-linejoin="round"/>
  <path d="M104 102 C104 92 112 88 120 92 L126 104 Z" fill="${k.dark}"/>
  <circle cx="114" cy="92" r="9" fill="${k.c1}" stroke="${k.dark}" stroke-width="3"/>
  <path d="M60 112 L100 112" stroke="${k.c1}" stroke-width="5" stroke-linecap="round"/>
  <path d="M150 130 L180 130 L180 124" fill="none" stroke="${k.dark}" stroke-width="3" stroke-linejoin="round"/>
  ${wheel(62, 128, 18, k)}${wheel(152, 130, 15, k)}
</g>`;
// monoposto vista frontale (F2 / F1), con halo se f1
const front = (k: K, halo: boolean) => `<g>
  <rect x="38" y="80" width="124" height="12" rx="3" fill="${k.trim}" stroke="${k.dark}" stroke-width="3"/>
  <path d="M86 92 L114 92 L118 128 L82 128 Z" fill="${k.trim}" stroke="${k.dark}" stroke-width="3" stroke-linejoin="round"/>
  <rect x="34" y="98" width="30" height="44" rx="8" fill="${k.dark}" stroke="${k.trim}" stroke-width="4"/>
  <rect x="136" y="98" width="30" height="44" rx="8" fill="${k.dark}" stroke="${k.trim}" stroke-width="4"/>
  <path d="M62 118 L86 112 M138 118 L114 112" stroke="${k.trim}" stroke-width="4" stroke-linecap="round"/>
  <circle cx="100" cy="98" r="10" fill="${k.c1}" stroke="${k.dark}" stroke-width="3"/>
  ${halo ? `<path d="M80 104 C80 80 120 80 120 104 M100 84 L100 104" fill="none" stroke="${k.dark}" stroke-width="5" stroke-linecap="round"/>` : ''}
  <path d="M70 140 L130 140 L136 152 L64 152 Z" fill="${k.trim}" stroke="${k.dark}" stroke-width="3" stroke-linejoin="round"/>
</g>`;
// volante (F3)
const steering = (k: K) => `<g>
  <path d="M46 92 C46 76 62 68 76 68 L124 68 C138 68 154 76 154 92 L154 120 C154 134 142 142 130 138 L116 128 L84 128 L70 138 C58 142 46 134 46 120 Z" fill="${k.trim}" stroke="${k.dark}" stroke-width="4" stroke-linejoin="round"/>
  <rect x="74" y="80" width="52" height="32" rx="6" fill="${k.dark}"/>
  <path d="M80 104 L90 96 L98 100 L110 88 L120 92" fill="none" stroke="${k.c1}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  ${[0,1,2,3,4].map(i=>`<circle cx="${82+i*9}" cy="74" r="3" fill="${['#3cd46a','#3cd46a','#ffd54a','#ff4a3a','#ff4a3a'][i]}"/>`).join('')}
  <circle cx="60" cy="100" r="6" fill="${k.c2}"/><circle cx="140" cy="100" r="6" fill="${k.c2}"/>
  <circle cx="62" cy="120" r="5" fill="${k.dark}"/><circle cx="138" cy="120" r="5" fill="${k.dark}"/>
</g>`;
const cog = (k: K, cx: number, cy: number, r: number) => {
  const t = 10, pts: string[] = [];
  for (let i = 0; i < t * 2; i++) { const a = (i / (t * 2)) * Math.PI * 2; const rr = i % 2 ? r : r * 1.2; pts.push(`${(cx + Math.cos(a) * rr).toFixed(1)} ${(cy + Math.sin(a) * rr).toFixed(1)}`); }
  return `<path d="M${pts.join(' L')} Z" fill="${k.c2}" opacity=".55"/><circle cx="${cx}" cy="${cy}" r="${r*0.45}" fill="${k.c1}" opacity=".6"/>`;
};
const chevrons = (k: K, n: number, y = 40) => Array.from({ length: n }, (_, i) => `<path d="M${100 - (n - 1) * 12 + i * 24 - 9} ${y + 8} l9 -9 l9 9" fill="none" stroke="${k.trim}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`).join('');
const speed = (k: K, y0: number) => [0, 1, 2].map(i => `<path d="M${30 - i * 2} ${y0 + i * 12} L${58 - i * 8} ${y0 + i * 12}" stroke="${k.trim}" stroke-width="4" stroke-linecap="round" opacity="${0.9 - i * 0.25}"/>`).join('');
const star = (k: K, cx: number, cy: number, r: number, fill: string) => { const p: string[] = []; for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5; const rr = i % 2 ? r * 0.45 : r; p.push(`${(cx + Math.cos(a) * rr).toFixed(1)} ${(cy + Math.sin(a) * rr).toFixed(1)}`); } return `<path d="M${p.join(' L')} Z" fill="${fill}" stroke="${k.dark}" stroke-width="2.5" stroke-linejoin="round"/>`; };
const globe = (k: K) => `<g opacity=".5" fill="none" stroke="${k.trim}" stroke-width="3"><circle cx="100" cy="100" r="62"/><ellipse cx="100" cy="100" rx="28" ry="62"/><path d="M38 100 L162 100 M48 68 L152 68 M48 132 L152 132"/></g>`;
const wings = (k: K) => `<g fill="${k.trim}" stroke="${k.c2}" stroke-width="3" stroke-linejoin="round">
  <path d="M34 56 C14 56 2 74 4 104 C12 94 20 90 32 90 Z"/><path d="M34 74 C20 78 12 92 14 116 C20 108 26 106 32 106 Z" opacity=".85"/>
  <path d="M166 56 C186 56 198 74 196 104 C188 94 180 90 168 90 Z"/><path d="M166 74 C180 78 188 92 186 116 C180 108 174 106 168 106 Z" opacity=".85"/></g>`;
const laurel = (k: K) => { let s = `<g fill="${k.trim}" stroke="#a87b00" stroke-width="1.5">`; for (let i = 0; i < 6; i++) { const y = 62 + i * 21, x = 12 + i * 3 + (i > 3 ? (i - 3) * 9 : 0); s += `<ellipse cx="${x}" cy="${y}" rx="11" ry="5.5" transform="rotate(${-60 + i * 14} ${x} ${y})"/><ellipse cx="${200 - x}" cy="${y}" rx="11" ry="5.5" transform="rotate(${60 - i * 14} ${200 - x} ${y})"/>`; } return s + `</g><path d="M18 56 C0 104 14 160 64 190 M182 56 C200 104 186 160 136 190" fill="none" stroke="${k.trim}" stroke-width="5" stroke-linecap="round"/>`; };
const crown = (k: K) => `<path d="M62 30 L72 4 L86 22 L100 0 L114 22 L128 4 L138 30 Z" fill="${k.trim}" stroke="#a87b00" stroke-width="3" stroke-linejoin="round" transform="translate(0 4)"/><circle cx="100" cy="6" r="4" fill="#fff"/>`;

interface Opts { shape: string; under?: string; over?: string; icon: string; extra?: string; top?: string }
function logo(id: Id, { shape, under = '', over = '', icon, extra = '', top = '' }: Opts) {
  const k = C[id];
  return `<defs>
  <linearGradient id="g$" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${k.c1}"/><stop offset="1" stop-color="${k.c2}"/></linearGradient>
  <linearGradient id="s$" x1="0" y1="0" x2="1" y2="1"><stop offset=".3" stop-color="#fff" stop-opacity="0"/><stop offset=".45" stop-color="#fff" stop-opacity=".4"/><stop offset=".6" stop-color="#fff" stop-opacity="0"/></linearGradient>
  <pattern id="chk$" width="14" height="14" patternUnits="userSpaceOnUse"><rect width="14" height="14" fill="#fff"/><rect width="7" height="7" fill="#111"/><rect x="7" y="7" width="7" height="7" fill="#111"/></pattern>
  <clipPath id="cl$"><path d="${shape}"/></clipPath>
</defs>
${under}
<path d="${shape}" fill="url(#g$)" stroke="${k.trim}" stroke-width="9" stroke-linejoin="round"/>
<path d="${shape}" fill="none" stroke="${k.dark}" stroke-width="2" stroke-linejoin="round" opacity=".5" transform="translate(100 100) scale(.9) translate(-100 -100)"/>
<g clip-path="url(#cl$)">${extra}<rect class="lb-shine" x="-212" y="-10" width="212" height="216" fill="url(#s$)"/></g>
${icon}
${top}${over}`.replace(/url\(#chk\)/g, 'url(#chk$)');
}
const MARKUP: Record<Id, string> = {
  okj: logo('okj', { shape: CIRCLE, extra: `<rect x="0" y="150" width="200" height="60" fill="url(#chk$)" opacity=".8"/>`, icon: `<g transform="translate(100 98) scale(.8) translate(-104 -92)">${helmet(C.okj)}</g>` + chevrons(C.okj, 1, 34) }),
  ok: logo('ok', { shape: CIRCLE, extra: `<rect x="0" y="156" width="200" height="60" fill="url(#chk$)" opacity=".8"/>`, icon: kart(C.ok, -4, -8) + speed(C.ok, 84) + chevrons(C.ok, 2, 34) }),
  kz: logo('kz', { shape: CIRCLE, extra: cog(C.kz, 128, 82, 40) + `<rect x="0" y="156" width="200" height="60" fill="url(#chk$)" opacity=".8"/>`, icon: kart(C.kz, -4, -8) + `<path d="M150 44 L136 72 L148 72 L138 96 L164 64 L151 64 L160 44 Z" fill="#ffd54a" stroke="${C.kz.dark}" stroke-width="3" stroke-linejoin="round"/>` + chevrons(C.kz, 3, 34).replace(/M(\d+) 42/g,'M$1 42') }),
  f4: logo('f4', { shape: HEX, extra: `<path d="M0 158 L200 128 L200 140 L0 170 Z" fill="${C.f4.trim}" opacity=".35"/>`, icon: `<g transform="translate(100 102) scale(.8) translate(-104 -110)">${formula(C.f4)}</g><circle cx="100" cy="44" r="7" fill="${C.f4.trim}"/>` }),
  fr: logo('fr', { shape: HEX, extra: globe(C.fr), icon: `<g transform="translate(100 106) scale(.8) translate(-104 -110)">${formula(C.fr)}</g>` + [76, 100, 124].map(x => `<circle cx="${x}" cy="44" r="6" fill="${C.fr.trim}"/>`).join('') }),
  f3: logo('f3', { shape: SHIELD, under: wings(C.f3), extra: `<path d="M100 16 L100 190" stroke="${C.f3.trim}" stroke-width="6" opacity=".2"/>`, icon: `<g transform="translate(100 108) scale(.82) translate(-100 -104)">${steering(C.f3)}</g>` }),
  f2: logo('f2', { shape: SHIELD, under: wings(C.f2), extra: `<path d="M100 16 L100 190" stroke="#fff" stroke-width="6" opacity=".35"/>`, icon: `<g transform="translate(100 118) scale(.8) translate(-100 -112)">${front(C.f2, false)}</g>` + star(C.f2, 100, 52, 16, '#ffd54a') }),
  f1: logo('f1', { shape: SHIELD, under: laurel(C.f1), extra: `<path d="M100 16 L100 190" stroke="${C.f1.trim}" stroke-width="6" opacity=".2"/>`, icon: `<g transform="translate(100 114) scale(.82) translate(-100 -112)">${front(C.f1, true)}</g>` + star(C.f1, 100, 54, 12, C.f1.trim), top: crown(C.f1) }),
};

export const BADGE_VIEWBOX = '-6 -10 212 216';
export const badgeMarkup = (id: Id, uid: string) => MARKUP[id].replace(/\$/g, uid);
