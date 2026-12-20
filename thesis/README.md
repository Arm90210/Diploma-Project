# Bachelor's thesis

`Ավարտական աշխատանք.docx` is generated from the sources in this folder. Edit the sources, not the Word file: a rebuild overwrites it.

```sh
cd thesis
npm install        # once: installs docx
npm run build      # writes Ավարտական աշխատանք.docx
```

| File | Contents |
| --- | --- |
| `build.cjs` | Page setup (A4, GHEA Grapalat 12 pt, 1.5 spacing, margins 3/2 cm), styles, title page, contents |
| `lib.cjs` | Turns content blocks into Word paragraphs, equations and tables; numbers equations, tables, definitions, theorems and examples per chapter and resolves references to them |
| `content/NN-*.cjs` | The text, one file per chapter, in order. A section not written yet can hold a grey `[Կգրվի]` placeholder (`todo` block); none are left |
| `bibliography.cjs` | The sources, by key. Only cited ones are printed, numbered in order of first citation; the build names any that are not cited |
| `figures/` | Figures. `make-figures.cjs` draws the diagrams (`architecture`, `listen-flow`, `data-flow`) as SVG with a PNG copy; `pulse-*.png` and `app-*.png` are screenshots of the running app (signed out, Music Pulse in synthetic mode) |
| `postprocess.py` | Sets function names in equations upright and, when LibreOffice and Poppler are installed, writes the page numbers into the contents |

Text markup: `**bold**`, `*italic*`, `$inline math$`, and `{eq:key}`, `{tab:key}`, `{fig:key}`, `{thm:key}` for references, and `{cite:key}` or `{cite:a,b}` (no spaces) for citations. `{{text}}` sets code in a monospace font. An appendix is an `h2` with its own `chapter` letter and `newPage: true`; its figures and tables are numbered Ա.1, Գ.1 and so on. Math markup: `a_b`, `a^{b}`, `\frac{a}{b}`, `\sum{lower}{upper}{body}`, `\sqrt{x}`, `\fn{min}{args}` (also `\fn{log₂}{x}`), `\fnlim{max}{S⊆Γ}{args}`.

Word asks to update fields when the file is opened; accepting refreshes the contents. Install the GHEA Grapalat font to see the intended typeface.

Every worked example in Chapter 2 was recomputed with the application's own functions (`listening/policy.ts`, `analytics/math.ts`, `recommend/model.ts`).

Chapter 3 quotes its numbers from `docs/EVALUATION-PULSE.md`, `docs/EVALUATION-RECOMMENDATIONS.md`, `docs/PERFORMANCE.md` and, in section 3.4, `docs/EVALUATION-LASTFM.md`. If the generator or the models change, rerun the evaluations and update the chapter. To redraw the diagrams: `node figures/make-figures.cjs` (needs `rsvg-convert`).

`Պաշտպանության ներկայացում.pdf` is a copy of the 18-slide defense deck (the private claude.ai Slides deck "MusicSphere defense"), one 1920×1080 page per slide, without speaker notes. The build does not make it: it was printed from the deck's slides with headless Chrome on 20.12.2026. The four screenshots in it are the files in `figures/` (byte-identical to the deck's copies). The deck's check and lock icons and its arrows are drawn with simple stand-ins, so they can differ slightly from the deck's own PDF export. When the deck changes, export it again.

The sources were checked when cited: every web page and the figures quoted from it (IFPI, Spotify, Last.fm, the Armenian law) on 20.12.2026. The reference format is a common GOST-like style; change it in `bibliography.cjs` if the department asks for another.
