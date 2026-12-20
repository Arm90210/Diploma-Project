import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { evaluateLastfm, WINDOW } from './modules/lastfm/evaluate.js';
import { datasetPresent, readPlays, readProfiles } from './modules/lastfm/load.js';
import { lastfmReport } from './modules/lastfm/report.js';

// Usage: npm run lastfm:evaluate — needs data/lastfm-1k (see docs/EVALUATION-LASTFM.md)
// and src/modules/lastfm/artist-families.json (npm run lastfm:genres). In-memory, no database.
// Writes docs/EVALUATION-LASTFM.md; identical output for the same data and genre file.
const familiesFile = new URL('./modules/lastfm/artist-families.json', import.meta.url);
if (!datasetPresent()) { console.error('Last.fm 1K not found in data/lastfm-1k/ — see docs/EVALUATION-LASTFM.md.'); process.exit(1); }
if (!existsSync(familiesFile)) { console.error('Artist genres missing — run npm run lastfm:genres first.'); process.exit(1); }
const families = (JSON.parse(readFileSync(familiesFile, 'utf8')) as { artists: Record<string, string | null> }).artists;

const started = Date.now();
const data = await readPlays(WINDOW, await readProfiles());
console.log(`Read ${data.events.length} plays in ${((Date.now() - started) / 1000).toFixed(0)} s`);
const report = evaluateLastfm(data, families);
const target = new URL('../../../docs/EVALUATION-LASTFM.md', import.meta.url);
writeFileSync(target, lastfmReport(report));
const { countries: c, trends: t, recommendations: r } = report;
console.log(`Genre coverage ${(report.dataset.genreCoverage * 100).toFixed(1)}%; countries shown ${c.rows.length}; mean pairwise TV ${c.permutation.observed.toFixed(3)} vs permuted ${c.permutation.nullMean.toFixed(3)} (p = ${c.permutation.pValue.toFixed(3)})`);
console.log(`Trend (artists, ${t.artists.weeks} weeks): rho trend ${t.artists.methods.trend.rho.toFixed(3)}, raw ${t.artists.methods.rawGrowth.rho.toFixed(3)}, popularity ${t.artists.methods.popularity.rho.toFixed(3)}`);
console.log(`Recommendations NDCG@10: cosine ${r.test.cosine.ndcg.toFixed(3)} vs popularity ${r.test.popularity.ndcg.toFixed(3)} (k=${r.chosen.k}${r.chosen.fill ? ' + fill' : ''}); ${((Date.now() - started) / 1000).toFixed(0)} s in all`);
console.log(`Wrote ${target.pathname}`);
