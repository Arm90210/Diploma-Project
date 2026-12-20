import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_CONFIG, generateSynthetic, type SyntheticDataset } from '../src/modules/analytics/synthetic.js';
import { MATCH_WEIGHTS } from '../src/modules/discovery/match.js';
import { communityReport, evaluateCommunities, suppressCells, weekContext, weightGrid, WEEK } from '../src/modules/discovery/evaluate.js';

const data = generateSynthetic(DEFAULT_CONFIG);
const day0 = DEFAULT_CONFIG.referenceDate - DEFAULT_CONFIG.days * 86_400_000;

test('secondary suppression hides cells until the hidden rest is empty or at least 10', () => {
  const cells = (entries: Record<string, number>) => new Map(Object.entries(entries));
  // 28 listeners: A and B pass, but C + D = 5 could be found by subtraction, so B goes too (rest 16).
  assert.deepEqual(suppressCells(cells({ A: 12, B: 11, C: 3, D: 2 })), { total: 28, primary: ['A', 'B'], shown: ['A'], exposed: true });
  // Only one cell passes and the rest is 3: nothing can be shown.
  assert.deepEqual(suppressCells(cells({ A: 12, C: 3 })), { total: 15, primary: ['A'], shown: [], exposed: true });
  // Hidden rest already at 10 or more, or empty: no secondary suppression.
  assert.deepEqual(suppressCells(cells({ A: 15, B: 4, C: 6 })).shown, ['A']);
  assert.deepEqual(suppressCells(cells({ A: 15, B: 10 })), { total: 25, primary: ['A', 'B'], shown: ['A', 'B'], exposed: false });
  // A community under the threshold shows nothing at all.
  assert.deepEqual(suppressCells(cells({ A: 9 })), { total: 9, primary: [], shown: [], exposed: false });
});

test('weight grid covers the simplex in 0.05 steps and contains the defaults', () => {
  const grid = weightGrid();
  assert.equal(grid.length, 231);
  for (const weights of grid) assert.ok(Math.abs(weights.similarity + weights.artists + weights.friends - 1) < 1e-9);
  assert.ok(grid.some(weights => Math.abs(weights.similarity - MATCH_WEIGHTS.similarity) + Math.abs(weights.artists - MATCH_WEIGHTS.artists) + Math.abs(weights.friends - MATCH_WEIGHTS.friends) < 1e-9));
});

test('weekly features use nothing after the cutoff; relevance follows the join rules', () => {
  const week = 5, cutoff = day0 + week * WEEK, until = cutoff + WEEK;
  // Remove every listen, follow and block after the cutoff, every join after the scored week, and
  // every departure after the cutoff: the features and the relevant joins must not change.
  const before: SyntheticDataset = {
    ...data,
    events: data.events.filter(event => event.at < cutoff),
    social: {
      ...data.social,
      periods: data.social.periods.filter(period => period.joinedAt < until)
        .map(period => ({ ...period, leftAt: period.joinedAt < cutoff && period.leftAt !== null && period.leftAt > cutoff ? null : period.leftAt })),
      follows: data.social.follows.filter(follow => follow.at <= cutoff), blocks: data.social.blocks.filter(block => block.at <= cutoff),
    },
  };
  const full = weekContext(data, week), past = weekContext(before, week);
  assert.ok(full.units.length > 20);
  assert.deepEqual(past.candidates, full.candidates);
  assert.deepEqual(past.units, full.units);
  for (const unit of full.units) {
    // Joined communities are never relevant, and every relevant community was a candidate.
    for (const id of unit.relevant) { assert.ok(!unit.exclude.has(id)); assert.ok(full.candidates.some(candidate => candidate.id === id)); }
  }

  // The last week: joins into the community created that week are counted apart, never scored.
  const last = weekContext(data, 7);
  const late = data.social.communities.find(community => community.slug === data.truth.social.lateCommunitySlug)!;
  assert.ok(!last.candidates.some(candidate => candidate.id === late.id));
  assert.equal(last.newCommunityJoins, data.social.periods.filter(period => period.communityId === late.id).length);
  assert.ok(last.waveJoins >= data.truth.social.newcomerWave.joins);
});

test('synthetic evaluation: matching beats popularity, the wave is found, region cells are mostly hidden', () => {
  const report = evaluateCommunities(data, 100);
  const [popularity, genre, defaults, noArtists] = report.matching.test;
  assert.ok(defaults!.ndcg > popularity!.ndcg + 0.2, `${defaults!.ndcg} vs ${popularity!.ndcg}`);
  assert.ok(report.matching.intervals.fullVsPopularity.ndcg.low > 0);
  assert.ok(genre!.ndcg > popularity!.ndcg);
  // One synthetic artist: the artist signal is constant, so removing it changes no ranking.
  assert.equal(noArtists!.ndcg, defaults!.ndcg);
  // Removing the unpredictable wave makes every taste-based method better.
  assert.ok(report.matching.withoutWave[2]!.ndcg > defaults!.ndcg);
  // Fewer people taking part: fewer centroids, more declared-genre fallbacks.
  const [all, , , tenth] = report.matching.participation;
  assert.ok(tenth!.centroids < all!.centroids && tenth!.basis.metadata > all!.basis.metadata);

  assert.equal(report.churn.wave.byGrowth.rank, 1);
  assert.deepEqual(report.churn.wave.flagged, [`${data.truth.social.newcomerWave.communitySlug} ${data.truth.social.newcomerWave.to}`]);
  const tiny = report.churn.communities.find(community => community.slug === data.truth.social.tinyCommunitySlug)!;
  assert.equal(tiny.suppressed, tiny.weeks);

  const { pooled } = report.regions;
  assert.ok(pooled.shown <= pooled.primary && pooled.primary < pooled.cells / 4);
  for (const row of report.regions.rows) assert.ok(!row.exposed || row.shown < row.primary);

  const text = communityReport(report);
  assert.match(text, /## 1\. Համայնքների առաջարկում/);
  assert.match(text, /## 3\. Համայնք × երկիր բջիջներ/);
  assert.match(text, /սինթետիկ ցուցադրական տվյալներ/);
});
