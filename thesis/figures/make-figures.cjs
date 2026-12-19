// Draws the thesis diagrams as SVG (Armenian labels, the document's font) and, with
// rsvg-convert, a PNG fallback of each.  Usage: node figures/make-figures.cjs
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const FONT = "GHEA Grapalat, 'Noto Sans Armenian', 'DejaVu Sans', sans-serif";
const C = { ink: '#1F2933', line: '#52606D', box: '#F4F6F9', math: '#E8F3EA', mathLine: '#3F7D4E', group: '#9AA5B1', db: '#EEF1F6', no: '#FBEDEA' };
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function svg(w, h, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="${FONT}" font-size="14" fill="${C.ink}">
<defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${C.line}"/></marker></defs>
<rect width="${w}" height="${h}" fill="#fff"/>
${body.join('\n')}
</svg>`;
}
// Lines of text centred at (cx, cy); a line starting with '**' is bold, with '~' small.
function text(cx, cy, lines, o = {}) {
  const sizes = lines.map(l => l.startsWith('~') ? 12 : o.size ?? 14);
  const gap = 4, total = sizes.reduce((a, s) => a + s + gap, -gap);
  let y = cy - total / 2;
  return lines.map((l, i) => {
    y += sizes[i];
    const bold = l.startsWith('**'), s = l.replace(/^\*\*|^~/, '');
    const out = `<text x="${cx}" y="${y - 2}" text-anchor="${o.anchor ?? 'middle'}" font-size="${sizes[i]}"${bold ? ' font-weight="bold"' : ''}${o.italic ? ' font-style="italic"' : ''}>${esc(s)}</text>`;
    y += gap; return out;
  }).join('');
}
const box = (x, y, w, h, lines, o = {}) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${o.rx ?? 6}" fill="${o.fill ?? C.box}" stroke="${o.stroke ?? C.line}" stroke-width="1.2"/>` + text(x + w / 2, y + h / 2, lines);
const group = (x, y, w, h, title) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="none" stroke="${C.group}" stroke-width="1.2" stroke-dasharray="6 4"/><text x="${x + 12}" y="${y + 20}" font-size="13" font-weight="bold" fill="${C.line}">${esc(title)}</text>`;
const cyl = (x, y, w, h, lines) => {
  const e = 9;
  return `<path d="M${x},${y + e} A${w / 2},${e} 0 0 1 ${x + w},${y + e} V${y + h - e} A${w / 2},${e} 0 0 1 ${x},${y + h - e} Z" fill="${C.db}" stroke="${C.line}" stroke-width="1.2"/><path d="M${x},${y + e} A${w / 2},${e} 0 0 0 ${x + w},${y + e}" fill="none" stroke="${C.line}" stroke-width="1.2"/>` + text(x + w / 2, y + h / 2 + e / 2, lines);
};
const diamond = (cx, cy, w, h, lines) => `<path d="M${cx},${cy - h / 2} L${cx + w / 2},${cy} L${cx},${cy + h / 2} L${cx - w / 2},${cy} Z" fill="#FFF8E6" stroke="${C.line}" stroke-width="1.2"/>` + text(cx, cy, lines, { size: 13 });
const arrow = (pts, o = {}) => `<path d="M${pts.map(p => p.join(',')).join(' L')}" fill="none" stroke="${C.line}" stroke-width="1.3"${o.dash ? ' stroke-dasharray="5 4"' : ''} marker-end="url(#a)"/>`;
const label = (x, y, s, o = {}) => `<text x="${x}" y="${y}" font-size="12" text-anchor="${o.anchor ?? 'middle'}" fill="${C.line}"${o.italic === false ? '' : ' font-style="italic"'}>${esc(s)}</text>`;

const figures = {};

// Նկար: համակարգի կառուցվածքը
figures['architecture'] = svg(760, 520, [
  group(165, 10, 200, 360, 'apps/web · React 19'),
  group(390, 10, 360, 360, 'apps/api · Express 5, Node 24'),
  box(10, 155, 135, 60, ['**Օգտատեր', '~վեբ դիտարկիչում'], { rx: 28 }),
  box(178, 40, 174, 90, ['**Էջեր և բաղադրիչներ', '~Discover, Library,', '~Communities, Music Pulse,', '~Profile, Upload']),
  box(178, 150, 174, 70, ['**Hooks', '~նվագարկիչ, լսումներ,', '~կատալոգ, գրադարան']),
  box(178, 240, 174, 70, ['**API հաճախորդ', '~lib/api.ts (fetch)']),
  box(403, 40, 334, 70, ['**Երթուղիչներ (routers)', '~սեսիա, Origin-ի ստուգում, վավերացում']),
  box(403, 145, 334, 70, ['**Ծառայություններ (services)', '~կանոններ և տվյալների բազայի հարցումներ']),
  box(403, 250, 200, 100, ['**Մաքուր մոդելներ', '~listen-v1, Music Pulse,', '~տենդենցներ,', '~առաջարկություններ,', '~համայնքներ'], { fill: C.math, stroke: C.mathLine }),
  cyl(403, 410, 170, 80, ['**PostgreSQL 17', '~հաշիվներ, կատալոգ, լսումներ']),
  cyl(593, 410, 144, 80, ['**Ֆայլերի պահոց', '~աուդիո և շապիկներ']),
  box(178, 415, 174, 70, ['**Հրամանային սցենարներ', '~seed, synthetic, գնահատում']),
  box(10, 415, 140, 70, ['**Հաշվետվու-', '**թյուններ', '~EVALUATION-*.md']),
  arrow([[145, 185], [178, 185]]),
  arrow([[265, 130], [265, 150]]), arrow([[265, 220], [265, 240]]),
  arrow([[352, 275], [378, 275], [378, 75], [403, 75]]),
  `<text transform="translate(373 175) rotate(-90)" font-size="12" text-anchor="middle" font-style="italic" fill="${C.line}">JSON / HTTP, HttpOnly cookie</text>`,
  arrow([[570, 110], [570, 145]]), arrow([[503, 215], [503, 250]]),
  arrow([[630, 215], [630, 390], [488, 390], [488, 410]]),
  label(636, 300, 'Prisma 7', { anchor: 'start' }),
  arrow([[700, 215], [700, 410]]),
  arrow([[352, 450], [403, 450]]),
  arrow([[300, 415], [300, 395], [385, 395], [385, 330], [403, 330]], { dash: true }),
  arrow([[178, 450], [150, 450]]),
]);

// Նկար: լսման հաշվառման ընթացքը
const L = { p: 110, a: 400, d: 670 };
const msg = (from, to, y, s, o = {}) => arrow([[from + (to > from ? 6 : -6), y], [to - (to > from ? 6 : -6), y]], o) + label((from + to) / 2, y - 7, s, { italic: false });
figures['listen-flow'] = svg(760, 560, [
  ...[[L.p, ['**Նվագարկիչ', '~useListening']], [L.a, ['**API', '~երթուղիչ և ծառայություն']], [L.d, ['**PostgreSQL']]].map(([x, t]) =>
    box(x - 85, 10, 170, 52, t) + `<line x1="${x}" y1="62" x2="${x}" y2="545" stroke="${C.group}" stroke-width="1.2" stroke-dasharray="4 4"/>`),
  msg(L.p, L.a, 95, 'POST /api/listening/sessions'),
  msg(L.a, L.d, 125, 'PlaybackSession (listen-v1)'),
  msg(L.a, L.p, 158, 'սեսիայի id, ազդանշան 10 վ-ը մեկ', { dash: true }),
  `<rect x="30" y="180" width="715" height="285" rx="6" fill="none" stroke="${C.line}" stroke-width="1"/>`,
  `<rect x="30" y="180" width="360" height="22" rx="4" fill="${C.box}" stroke="${C.line}" stroke-width="1"/>`,
  `<text x="40" y="196" font-size="12" fill="${C.line}">ցիկլ՝ 10 վ-ը մեկ, դադարի, անցման և ավարտի պահին</text>`,
  msg(L.p, L.a, 230, 'heartbeat (s, p, π)'),
  msg(L.a, L.d, 260, 'սեսիայի տողի կողպում (տրանզակցիա)'),
  box(L.a - 150, 280, 300, 76, ['**applyHeartbeat', '~c = min(Δp, 60 վ), եթե π և 0 ≤ Δp ≤ Δτ + 2 վ,', '~հին հերթական համարն անտեսվում է'], { fill: C.math, stroke: C.mathLine }),
  msg(L.a, L.d, 390, 'ListeningEvent (սեսիայում միայն մեկ)'),
  label((L.a + L.d) / 2, 410, 'եթե A ≥ min(30 վ, D/2) և 30 րոպեում լսում չի եղել'),
  msg(L.a, L.p, 445, '{A, κ, հաշվառված է}', { dash: true }),
  msg(L.p, L.a, 500, 'POST …/sessions/:id/end'),
  msg(L.a, L.p, 530, 'ավարտ (կրկնելը անվնաս է)', { dash: true }),
]);

// Նկար: լսումներից մինչև արդյունքներ
const rows = [80, 225, 370];
const out = (y, yes, no) => [
  box(610, y - 58, 140, 50, yes, { fill: C.math, stroke: C.mathLine }), box(610, y + 8, 140, 50, no, { fill: C.no }),
  arrow([[575, y], [592, y], [592, y - 33], [610, y - 33]]), label(598, y - 40, 'այո'),
  arrow([[575, y], [592, y], [592, y + 33], [610, y + 33]]), label(598, y + 50, 'ոչ'),
];
figures['data-flow'] = svg(760, 450, [
  cyl(10, 180, 120, 90, ['**ListeningEvent', '~REAL կամ', '~SYNTHETIC']),
  box(150, 120, 120, 90, ['**Օրական', '**սահմանափակում', '~≤ 3 լսում մարդ,', '~երգ և օր']),
  cyl(150, 340, 120, 60, ['**Like']),
  box(290, rows[0] - 40, 170, 80, ['**Ճաշակի վեկտորներ', '~կոսինուսային նմանություն,', '~k = 20 հարևան']),
  box(290, rows[1] - 40, 170, 80, ['**Երկրների ժանրային', '**բաշխումներ pᵣ']),
  box(290, rows[2] - 40, 170, 80, ['**Երկու 7-օրյա', '**պատուհան', '~U₀, U₁, L, R']),
  diamond(522, rows[0], 104, 76, ['≥ 5', 'հարևան']),
  diamond(522, rows[1], 104, 76, ['≥ 10', 'լսող']),
  diamond(522, rows[2], 104, 76, ['U₁ ≥ 20']),
  ...out(rows[0], ['**«For you»', '~score(u, t)'], ['**Ամենահայտնի', '**երգերը']),
  ...out(rows[1], ['**Քարտեզ և', '**համեմատություն (TV)'], ['**Թաքցված', '~«բավարար լսողներ չկան»']),
  ...out(rows[2], ['**Տենդենցի', '**գնահատական'], ['**Գնահատական', '**չի հաշվվում']),
  arrow([[130, 200], [140, 200], [140, 165], [150, 165]]),
  arrow([[270, 150], [280, 150], [280, rows[0]], [290, rows[0]]]),
  arrow([[270, 180], [280, 180], [280, rows[1]], [290, rows[1]]]),
  arrow([[70, 270], [70, 425], [375, 425], [375, rows[2] + 40]]),
  arrow([[270, rows[2]], [290, rows[2]]]),
  arrow([[460, rows[0]], [470, rows[0]]]), arrow([[460, rows[1]], [470, rows[1]]]), arrow([[460, rows[2]], [470, rows[2]]]),
]);

for (const [name, content] of Object.entries(figures)) {
  const file = path.join(__dirname, `${name}.svg`);
  fs.writeFileSync(file, content);
  const r = spawnSync('rsvg-convert', ['-z', '2', '-o', file.replace(/\.svg$/, '.png'), file], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  console.log(`figures/${name}.svg + .png`);
}
