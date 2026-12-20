// Builds «Ավարտական աշխատանք.docx» from content/*.cjs.  Usage: npm run build
// If LibreOffice and Poppler are installed, the contents page also gets its page numbers
// (Word fills them itself on opening; LibreOffice shows what the file holds). Needs python3.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const {
  Document, Packer, Paragraph, TextRun, AlignmentType, Footer, PageNumber, TableOfContents,
  PageBreak, LineRuleType, TabStopType, LeaderType, LevelFormat,
} = require('docx');
const { font, cm, TEXT_WIDTH, INDENT, render } = require('./lib.cjs');

const OUT = path.join(__dirname, 'Ավարտական աշխատանք.docx');
const TITLE = 'Երաժշտական նախասիրությունների և տենդենցների վերլուծության համակարգի մշակում';

const center = (text, o = {}) => new Paragraph({
  alignment: AlignmentType.CENTER, indent: { firstLine: 0 },
  spacing: { before: o.before ?? 0, after: o.after ?? 0, line: 276 },
  children: [new TextRun({ text, bold: o.bold, size: o.size })],
});

const titlePage = [
  center('Հայաստանի ազգային պոլիտեխնիկական համալսարան', { bold: true, size: 28 }),
  center('Կիրառական մաթեմատիկա և ֆիզիկա', { size: 26, before: 120 }),
  center('ԲԱԿԱԼԱՎՐԻ ԱՎԱՐՏԱԿԱՆ ԱՇԽԱՏԱՆՔ', { bold: true, size: 32, before: cm(4.5) }),
  center('Թեմա՝', { size: 26, before: 480 }),
  center('«Երաժշտական նախասիրությունների և տենդենցների', { bold: true, size: 30, before: 120 }),
  center('վերլուծության համակարգի մշակում»', { bold: true, size: 30 }),
  ...[['Ուսանող՝ ', 'Արմեն Խաչատրյան, Մթ340 խումբ'], ['Ղեկավար՝ ', 'Ա. Ա. Սարգսյան, ԱԳԱ դասախոս']].map(([label, value], i) => new Paragraph({
    alignment: AlignmentType.LEFT, indent: { left: cm(7.5), firstLine: 0 }, spacing: { before: i === 0 ? cm(4) : 200, after: 0, line: 276 },
    children: [new TextRun({ text: label, bold: true }), new TextRun(value)],
  })),
  center('Երևան 2027', { size: 26, before: cm(5) }),
  new Paragraph({ children: [new PageBreak()] }),
];

const contents = [
  center('Բովանդակություն', { bold: true, size: 28, after: 240 }),
  new TableOfContents('Բովանդակություն', { hyperlink: true, headingStyleRange: '1-2' }),
];

const blocks = fs.readdirSync(path.join(__dirname, 'content')).filter(f => f.endsWith('.cjs')).sort()
  .flatMap(f => require(path.join(__dirname, 'content', f)));

const heading = (size, paragraph) => ({ run: { font, size, bold: true, color: '000000' }, paragraph: { keepNext: true, keepLines: true, ...paragraph } });

const doc = new Document({
  creator: 'Արմեն Խաչատրյան',
  title: TITLE,
  features: { updateFields: true },
  numbering: { config: [{ reference: 'dash', levels: [{ level: 0, format: LevelFormat.BULLET, text: '–', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: cm(1.75), hanging: cm(0.5) } } } }] }] },
  styles: {
    default: {
      document: {
        run: { font, size: 24 },
        paragraph: { alignment: AlignmentType.JUSTIFIED, spacing: { line: 360, lineRule: LineRuleType.AUTO, before: 0, after: 0 }, indent: { firstLine: INDENT } },
      },
      heading1: heading(28, { alignment: AlignmentType.CENTER, spacing: { before: 0, after: 360, line: 360 }, indent: { firstLine: 0 }, pageBreakBefore: true }),
      heading2: heading(24, { alignment: AlignmentType.LEFT, spacing: { before: 360, after: 180, line: 360 }, indent: { firstLine: INDENT } }),
      heading3: heading(24, { alignment: AlignmentType.LEFT, spacing: { before: 240, after: 120, line: 360 }, indent: { firstLine: INDENT } }),
    },
    paragraphStyles: [
      // Contents entries: left-aligned, the page number at the right margin after a dotted leader.
      ...[1, 2].map(level => ({
        id: `TOC${level}`, name: `toc ${level}`, basedOn: 'Normal', next: 'Normal',
        run: { font, size: 24, bold: level === 1 },
        paragraph: {
          alignment: AlignmentType.LEFT, spacing: { before: level === 1 ? 120 : 0, after: 0, line: 300 },
          indent: level === 1 ? { left: 0, firstLine: 0 } : { left: cm(1.75), hanging: cm(1) },
          tabStops: [{ type: TabStopType.RIGHT, position: TEXT_WIDTH, leader: LeaderType.DOT }],
        },
      })),
      { id: 'Placeholder', name: 'Placeholder', basedOn: 'Normal', quickFormat: true, run: { font, size: 24, italics: true, color: '6B6B6B' }, paragraph: { spacing: { after: 60, line: 360 } } },
    ],
  },
  sections: [{
    properties: {
      titlePage: true,
      page: { size: { width: 11906, height: 16838 }, margin: { top: cm(2), bottom: cm(2), left: cm(3), right: cm(2), header: cm(1.25), footer: cm(1.25) } },
    },
    footers: {
      first: new Footer({ children: [new Paragraph('')] }),
      default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, indent: { firstLine: 0 }, children: [new TextRun({ children: [PageNumber.CURRENT] })] })] }),
    },
    children: [...titlePage, ...contents, ...render(blocks)],
  }],
});

(async () => {
  fs.writeFileSync(OUT, await Packer.toBuffer(doc));
  const post = (...args) => { const r = spawnSync('python3', ['-I', path.join(__dirname, 'postprocess.py'), OUT, ...args], { encoding: 'utf8' }); if (r.status !== 0) throw new Error(r.stderr); };
  post();
  console.log(`Written ${path.relative(process.cwd(), OUT) || OUT}`);
  const has = cmd => spawnSync('which', [cmd]).status === 0;
  if (!has('soffice') || !has('pdftotext')) { console.log('LibreOffice or Poppler missing: contents page numbers left for Word to fill.'); return; }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'thesis-'));
  const pdf = () => {
    const r = spawnSync('soffice', [`-env:UserInstallation=file://${tmp}/profile`, '--headless', '--convert-to', 'pdf', '--outdir', tmp, OUT], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(r.stderr);
    return path.join(tmp, path.basename(OUT).replace(/\.docx$/, '.pdf'));
  };
  post(pdf());
  const final = pdf();
  const pages = spawnSync('pdfinfo', [final], { encoding: 'utf8' }).stdout.match(/Pages:\s+(\d+)/)?.[1];
  if (process.argv.includes('--pdf')) fs.copyFileSync(final, OUT.replace(/\.docx$/, '.pdf'));
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`Contents page numbers filled; ${pages} pages.`);
})().catch(e => { console.error(e); process.exit(1); });
