// Turns the block lists in content/ into docx paragraphs and tables.
//
// Block kinds: h1 (with chapter), h2 (an appendix: with chapter and newPage), h3, p, eq, table, figure, list, thm, proof, todo, references.
// Text markup inside p, list items, table cells and theorems:
//   **bold**, *italic*, $inline math$, {eq:key} → (2.3), {tab:key} → 2.1, {fig:key} → 3.1, {thm:key} → 2.1,
//   {{code}} → monospace, {cite:key} or {cite:a,b} → [1] or [1, 2], numbered by first appearance; { references: bib } prints
//   the cited entries of bibliography.cjs in that order.
// Figures: { figure: { key, file: 'figures/x.svg' | '.png', caption, width: cm } }; an SVG needs a
// PNG of the same name next to it, which older Word versions show instead.
// Math markup inside $…$ and eq.tex:
//   a_b, a_{bc}, a^b, a^{bc}, \frac{num}{den}, \sum{lower}{upper}{body}, \sqrt{x},
//   \fn{min}{args} → upright name with brackets, \fnlim{max}{S⊆Γ}{args} → name with a limit below.
const fs = require('fs');
const path = require('path');
const d = require('docx');
const {
  Paragraph, TextRun, HeadingLevel, AlignmentType, Tab, Table, TableRow, TableCell, WidthType,
  ShadingType, TabStopType, VerticalAlign, ImageRun,
  Math: OMath, MathRun, MathFraction, MathSum, MathSubScript, MathSuperScript, MathSubSuperScript,
  MathRadical, MathRoundBrackets, MathFunction, MathLimitLower,
} = d;

const FONT = 'GHEA Grapalat';
const font = { ascii: FONT, hAnsi: FONT, cs: FONT, eastAsia: FONT };
const cm = n => Math.round(n * 567);
const TEXT_WIDTH = 11906 - cm(3) - cm(2); // A4 minus the left and right margins
const INDENT = cm(1.25);

// ---------- math ----------

function parseMath(src) {
  let i = 0;
  const group = () => {
    if (src[i] !== '{') throw new Error(`Expected { at ${i} in: ${src}`);
    let depth = 0, start = ++i;
    for (; i < src.length; i++) {
      if (src[i] === '\\') { i++; continue; } // escaped character, e.g. \{
      if (src[i] === '{') depth++;
      else if (src[i] === '}') { if (depth-- === 0) break; }
    }
    if (i >= src.length) throw new Error(`Unclosed { in: ${src}`);
    return parseMath(src.slice(start, i++));
  };
  const atoms = []; // each: { text } or { node } or { nodes }
  const attach = (kind) => {
    let base = atoms.pop();
    if (!base) throw new Error(`Nothing before ${kind} in: ${src}`);
    if (base.text && base.text.length > 1) { atoms.push({ text: base.text.slice(0, -1) }); base = { text: base.text.slice(-1) }; }
    const script = src[i] === '{' ? group() : parseMath(src[i++]);
    const baseNodes = base.text ? [new MathRun(base.text)] : base.nodes ?? [base.node];
    if (kind === '_' && src[i] === '^') { i++; const sup = src[i] === '{' ? group() : parseMath(src[i++]); atoms.push({ node: new MathSubSuperScript({ children: baseNodes, subScript: script, superScript: sup }) }); return; }
    atoms.push({ node: kind === '_' ? new MathSubScript({ children: baseNodes, subScript: script }) : new MathSuperScript({ children: baseNodes, superScript: script }) });
  };
  const command = name => {
    if (name === 'frac') { const n = group(), m = group(); return new MathFraction({ numerator: n, denominator: m }); }
    if (name === 'sum') { const lo = group(), hi = group(), body = group(); return new MathSum({ children: body, subScript: lo.length ? lo : undefined, superScript: hi.length ? hi : undefined }); }
    if (name === 'sqrt') return new MathRadical({ children: group() });
    if (name === 'fn') { const fn = src.slice(i + 1, src.indexOf('}', i)); i = src.indexOf('}', i) + 1; return new MathFunction({ name: [new MathRun(fn)], children: [new MathRoundBrackets({ children: group() })] }); }
    if (name === 'fnlim') { const fn = src.slice(i + 1, src.indexOf('}', i)); i = src.indexOf('}', i) + 1; const lim = group(); return new MathFunction({ name: [new MathLimitLower({ children: [new MathRun(fn)], limit: lim })], children: [new MathRoundBrackets({ children: group() })] }); }
    throw new Error(`Unknown command \\${name} in: ${src}`);
  };
  while (i < src.length) {
    const c = src[i];
    if (c === '\\' && (src[i + 1] === '{' || src[i + 1] === '}')) { const last = atoms[atoms.length - 1]; if (last && last.text !== undefined) last.text += src[i + 1]; else atoms.push({ text: src[i + 1] }); i += 2; }
    else if (c === '\\') { const m = /^\\([a-z]+)/.exec(src.slice(i)); i += m[0].length; atoms.push({ node: command(m[1]) }); }
    else if (c === '{') atoms.push({ nodes: group() });
    else if (c === '_' || c === '^') { i++; attach(c); }
    else { const last = atoms[atoms.length - 1]; if (last && last.text !== undefined) last.text += c; else atoms.push({ text: c }); i++; }
  }
  return atoms.flatMap(a => a.text !== undefined ? [new MathRun(a.text)] : a.nodes ?? [a.node]);
}
const math = src => new OMath({ children: parseMath(src) });

// ---------- numbering and references ----------

function numberBlocks(blocks) {
  const refs = {};
  let chapter = 0, counters = {};
  for (const b of blocks) {
    // A chapter (h1) or an appendix (h2 with its own `chapter` letter) restarts the numbering.
    if (b.h1 !== undefined || (b.h2 !== undefined && b.chapter !== undefined)) { chapter = b.chapter ?? chapter; counters = {}; }
    const kind = b.eq !== undefined ? 'eq' : b.table ? 'tab' : b.figure ? 'fig' : b.thm !== undefined ? `thm:${b.kind}` : null;
    if (!kind) continue;
    counters[kind] = (counters[kind] ?? 0) + 1;
    b.number = `${chapter}.${counters[kind]}`;
    const key = b.eq ?? b.table?.key ?? b.figure?.key ?? b.thm;
    if (key) {
      const ref = kind.startsWith('thm') ? 'thm' : kind;
      if (refs[`${ref}:${key}`]) throw new Error(`Duplicate key ${ref}:${key}`);
      refs[`${ref}:${key}`] = kind === 'eq' ? `(${b.number})` : b.number;
    }
  }
  // Citations {cite:a,b} are numbered in order of first appearance across the whole text.
  const cites = {};
  for (const m of JSON.stringify(blocks).matchAll(/\{cite:([a-z0-9,-]+)\}/g))
    for (const key of m[1].split(',')) cites[key] ??= Object.keys(cites).length + 1;
  refs.cites = cites;
  return refs;
}

// ---------- inline text ----------

function runs(text, refs, base = {}) {
  const out = [];
  for (const part of text.split(/(\{\{[^}]+\}\}|\$[^$]+\$|\*\*[^*]+\*\*|\*[^*]+\*|\{(?:eq|tab|fig|thm):[a-z0-9-]+\}|\{cite:[a-z0-9,-]+\})/)) {
    if (!part) continue;
    if (part.startsWith('{{')) out.push(new TextRun({ ...base, text: part.slice(2, -2), font: 'Courier New', size: base.size ? base.size - 2 : 22 }));
    else if (part.startsWith('$')) out.push(math(part.slice(1, -1)));
    else if (part.startsWith('**')) out.push(...runs(part.slice(2, -2), refs, { ...base, bold: true }));
    else if (part.startsWith('*')) out.push(...runs(part.slice(1, -1), refs, { ...base, italics: !base.italics }));
    else if (part.startsWith('{cite:')) {
      const nums = part.slice(6, -1).split(',').map(key => refs.cites[key]).sort((a, b) => a - b);
      out.push(new TextRun({ ...base, text: `[${nums.join(', ')}]` }));
    } else if (part.startsWith('{')) {
      const ref = refs[part.slice(1, -1)];
      if (!ref) throw new Error(`Unknown reference ${part}`);
      out.push(new TextRun({ ...base, text: ref }));
    } else {
      if (/\{(?:eq|tab|fig|thm|cite):/.test(part)) throw new Error(`Malformed reference in: ${part.slice(0, 80)}`);
      out.push(new TextRun({ ...base, text: part }));
    }
  }
  return out;
}

// ---------- blocks ----------

const body = (children, opts = {}) => new Paragraph({ children, ...opts });

function table(t, number, refs) {
  const widths = t.widths.map(w => Math.round(w / t.widths.reduce((a, b) => a + b, 0) * TEXT_WIDTH));
  widths[widths.length - 1] += TEXT_WIDTH - widths.reduce((a, b) => a + b, 0);
  // keepNext inside cells keeps rows together: the header always stays with the first row, and a
  // short table (at most 8 rows) is kept on one page.
  const keepAll = t.rows.length <= 8;
  const cell = (text, col, header, keep) => new TableCell({
    width: { size: widths[col], type: WidthType.DXA },
    verticalAlign: VerticalAlign.CENTER,
    margins: { top: 40, bottom: 40, left: 80, right: 80 },
    shading: header ? { type: ShadingType.CLEAR, color: 'auto', fill: 'EDEDED' } : undefined,
    children: [new Paragraph({
      alignment: header || t.align?.[col] === 'c' ? AlignmentType.CENTER : AlignmentType.LEFT,
      indent: { firstLine: 0 }, spacing: { line: 240, before: 0, after: 0 }, keepNext: keep,
      children: runs(String(text), refs, { size: 22, bold: header || undefined }),
    })],
  });
  return [
    new Paragraph({
      alignment: AlignmentType.CENTER, keepNext: true, indent: { firstLine: 0 }, spacing: { before: 240, after: 120, line: 276 },
      children: [new TextRun({ text: `Աղյուսակ ${number}. `, bold: true }), ...runs(t.caption, refs)],
    }),
    new Table({
      width: { size: TEXT_WIDTH, type: WidthType.DXA }, columnWidths: widths,
      rows: [
        new TableRow({ tableHeader: true, cantSplit: true, children: t.header.map((h, c) => cell(h, c, true, true)) }),
        ...t.rows.map((r, i) => new TableRow({ cantSplit: true, children: r.map((v, c) => cell(v, c, false, keepAll && i < t.rows.length - 1)) })),
      ],
    }),
    new Paragraph({ spacing: { before: 0, after: 120 }, children: [] }),
  ];
}

// Pixel size of a PNG (IHDR) or an SVG (viewBox).
function imageSize(file, data) {
  if (file.endsWith('.png')) return { w: data.readUInt32BE(16), h: data.readUInt32BE(20) };
  const box = /viewBox="([\d.\s-]+)"/.exec(data.toString())[1].trim().split(/\s+/).map(Number);
  return { w: box[2], h: box[3] };
}

function figure(f, number, refs) {
  const file = path.join(__dirname, f.file);
  const data = fs.readFileSync(file);
  const { w, h } = imageSize(file, data);
  const width = Math.round(f.width / 2.54 * 96), height = Math.round(width * h / w);
  const image = file.endsWith('.svg')
    ? new ImageRun({ type: 'svg', data, fallback: { type: 'png', data: fs.readFileSync(file.replace(/\.svg$/, '.png')) }, transformation: { width, height } })
    : new ImageRun({ type: 'png', data, transformation: { width, height } });
  return [
    new Paragraph({ alignment: AlignmentType.CENTER, indent: { firstLine: 0 }, keepNext: true, spacing: { before: 240, after: 120, line: 240 }, children: [image] }),
    new Paragraph({
      alignment: AlignmentType.CENTER, indent: { firstLine: 0 }, spacing: { before: 0, after: 240, line: 276 },
      children: [new TextRun({ text: `Նկար ${number}. `, bold: true }), ...runs(f.caption, refs)],
    }),
  ];
}

function render(blocks) {
  const refs = numberBlocks(blocks);
  const out = [];
  for (const b of blocks) {
    if (b.h1 !== undefined) out.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(b.h1)] }));
    else if (b.h2 !== undefined) out.push(new Paragraph({ heading: HeadingLevel.HEADING_2, pageBreakBefore: !!b.newPage, children: [new TextRun(b.h2)] }));
    else if (b.h3 !== undefined) out.push(new Paragraph({ heading: HeadingLevel.HEADING_3, children: [new TextRun(b.h3)] }));
    else if (b.p !== undefined) out.push(body(runs(b.p, refs), b.cont ? { indent: { firstLine: 0 } } : {}));
    else if (b.eq !== undefined) out.push(new Paragraph({
      alignment: AlignmentType.LEFT, indent: { firstLine: 0 }, keepLines: true,
      spacing: { before: 120, after: 120 },
      tabStops: [{ type: TabStopType.CENTER, position: Math.round(TEXT_WIDTH / 2) }, { type: TabStopType.RIGHT, position: TEXT_WIDTH }],
      children: [new TextRun({ children: [new Tab()] }), math(b.tex), new TextRun({ children: [new Tab(), `(${b.number})`] })],
    }));
    else if (b.table) out.push(...table(b.table, b.number, refs));
    else if (b.figure) out.push(...figure(b.figure, b.number, refs));
    else if (b.list) out.push(...b.list.map(item => new Paragraph({ numbering: { reference: 'dash', level: 0 }, children: runs(item, refs) })));
    else if (b.thm !== undefined) {
      out.push(body([new TextRun({ text: `${b.kind} ${b.number}${b.title ? ` (${b.title})` : ''}։ `, bold: true }), ...runs(b.text ?? '', refs)], { keepNext: !!b.items }));
      for (const item of b.items ?? []) out.push(body(runs(item, refs), { indent: { left: cm(1.75), hanging: cm(0.6) } }));
    } else if (b.proof !== undefined) {
      const parts = [].concat(b.proof);
      parts.forEach((text, k) => out.push(body([
        ...(k === 0 ? [new TextRun({ text: 'Ապացույց։ ', italics: true, bold: true })] : []),
        ...runs(text, refs),
        ...(k === parts.length - 1 ? [new TextRun(' ∎')] : []),
      ])));
    } else if (b.todo) {
      const [covers, material, pages] = b.todo;
      for (const [label, text] of [['[Կգրվի] ', covers], ['Նյութը՝ ', material], ['Ծավալը՝ ', `մոտ ${pages} էջ։`]])
        out.push(new Paragraph({ style: 'Placeholder', children: [new TextRun({ text: label, bold: true }), new TextRun(text)] }));
    } else if (b.references) {
      // The cited entries of the bibliography, in citation order; uncited entries are left out.
      const keys = Object.keys(refs.cites);
      for (const key of keys) if (!b.references[key]) throw new Error(`Unknown citation {cite:${key}}`);
      const unused = Object.keys(b.references).filter(key => !refs.cites[key]);
      if (unused.length) console.log(`Not cited, left out of the references: ${unused.join(', ')}`);
      keys.forEach((key, k) => out.push(new Paragraph({
        alignment: AlignmentType.LEFT, indent: { left: cm(1), hanging: cm(1) }, tabStops: [{ type: TabStopType.LEFT, position: cm(1) }],
        children: [new TextRun({ text: `${k + 1}.` }), new TextRun({ children: [new Tab()] }), ...runs(b.references[key], refs)],
      })));
    } else if (b.raw) out.push(...b.raw);
    else throw new Error(`Unknown block: ${JSON.stringify(b).slice(0, 80)}`);
  }
  return out;
}

module.exports = { FONT, font, cm, TEXT_WIDTH, INDENT, render, runs, math };
