import { writeFileSync } from 'node:fs';
import { communityReport, evaluateCommunities } from './modules/discovery/evaluate.js';

// Usage: npm run communities:evaluate -w apps/api — pure and in-memory (no database).
// Writes docs/EVALUATION-COMMUNITIES.md; identical output for the same generator version and seed.
const report = evaluateCommunities();
const target = new URL('../../../docs/EVALUATION-COMMUNITIES.md', import.meta.url);
writeFileSync(target, communityReport(report));
const [popularity, , defaults] = report.matching.test;
console.log(`Test NDCG@3: default weights ${defaults!.ndcg.toFixed(3)} vs popularity ${popularity!.ndcg.toFixed(3)}; wave growth rank ${report.churn.wave.byGrowth.rank}`);
console.log(`Wrote ${target.pathname}`);
