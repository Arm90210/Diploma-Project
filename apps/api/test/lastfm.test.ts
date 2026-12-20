import { test } from 'node:test';
import assert from 'node:assert/strict';
import { capDaily, genreDistribution, type EventRow } from '../src/modules/analytics/math.js';
import { topK } from '../src/modules/recommend/model.js';
import { artistFamily, familyOf } from '../src/modules/lastfm/genres.js';
import { meanPairwiseTv, permutationTest, spearman, trendForecast, userGenreCounts, weeklyStats } from '../src/modules/lastfm/evaluate.js';

test('genre names map to broad families by ordered rules', () => {
  const cases: [string, string | null][] = [
    ['rock', 'Rock'], ['alternative rock', 'Indie & Alternative'], ['punk rock', 'Punk'], ['post-punk', 'Indie & Alternative'],
    ['alternative metal', 'Metal'], ['trip hop', 'Electronic'], ['hip hop', 'Hip-Hop'], ['synth-pop', 'Electronic'], ['dance-pop', 'Pop'],
    ['blues rock', 'Rock'], ['chicago blues', 'Jazz & Blues'], ['neo soul', 'Soul & R&B'], ['indie folk', 'Indie & Alternative'],
    ['singer-songwriter', 'Folk & Country'], ['singer/songwriter', 'Folk & Country'], ['dub', 'Reggae'], ['neo-psychedelia', 'Rock'], ['gothic rock', 'Indie & Alternative'],
    ['gothic metal', 'Metal'], ['crossover prog', 'Rock'], ['soundtrack', 'Classical'], ['chillout', 'Electronic'], ['europop', 'Pop'], ['Classical', 'Classical'], ['experimental', null], ['seen live', null], ['british', null],
  ];
  for (const [name, family] of cases) assert.equal(familyOf(name), family, name);
});

test('an artist gets the family with the most tag votes; zero votes and non-genre tags are ignored', () => {
  assert.equal(artistFamily([{ name: 'rock', count: 19 }, { name: 'alternative rock', count: 43 }, { name: 'electronic', count: 14 }, { name: 'british', count: 50 }]), 'Indie & Alternative');
  assert.equal(artistFamily([{ name: 'rock', count: 3 }, { name: 'hard rock', count: 2 }, { name: 'pop', count: 4 }]), 'Rock'); // 3 + 2 > 4
  assert.equal(artistFamily([{ name: 'metal', count: 0 }, { name: 'jazz', count: 1 }]), 'Jazz & Blues');
  assert.equal(artistFamily([{ name: 'pop', count: 2 }, { name: 'metal', count: 2 }]), 'Metal'); // tie: order of FAMILIES
  assert.equal(artistFamily([{ name: 'seen live', count: 9 }]), null);
  assert.equal(artistFamily([]), null);
});

test('topK returns exactly the first items of a full sort, ties included', () => {
  let seed = 7;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  for (let round = 0; round < 200; round++) {
    const items = Array.from({ length: Math.floor(random() * 60) }, (_, i) => ({ id: `t${i}`, score: Math.floor(random() * 5) }));
    const compare = (a: typeof items[number], b: typeof items[number]) => b.score - a.score || a.id.localeCompare(b.id);
    const length = Math.floor(random() * 15);
    assert.deepEqual(topK(items, length, compare), [...items].sort(compare).slice(0, length));
  }
  assert.deepEqual(topK([3, 1, 2], 0, (a, b) => a - b), []);
});

test('Spearman correlation is rank-based', () => {
  assert.equal(spearman([1, 2, 3, 4], [10, 20, 30, 1000]), 1);
  assert.equal(spearman([1, 2, 3, 4], [4, 3, 2, 1]), -1);
  assert.equal(spearman([1, 2], [2, 1]), 0); // too few points
});

const event = (userId: string, trackId: string, day: number, regionId: string | null = null): EventRow => ({ userId, trackId, at: Date.UTC(2008, 4, 1) + day * 86_400_000 + 3_600_000, regionId });

test('per-user genre counts add up to the app estimator, and country tests separate different groups', () => {
  const genres = new Map([['a', ['Rock']], ['b', ['Jazz & Blues']], ['c', ['Rock', 'Pop']]]);
  const events = [event('u1', 'a', 0), event('u1', 'a', 0), event('u1', 'a', 0), event('u1', 'a', 0), event('u1', 'c', 1), event('u2', 'b', 0), event('u2', 'x', 0)];
  const counts = userGenreCounts(capDaily(events), genres);
  assert.deepEqual(counts.get('u1'), { Rock: 3.5, Pop: 0.5 }); // daily cap of 3, multi-genre track split
  const pooled: Record<string, number> = {};
  for (const own of counts.values()) for (const [g, v] of Object.entries(own)) pooled[g] = (pooled[g] ?? 0) + v;
  assert.deepEqual(pooled, genreDistribution(capDaily(events), genres).counts);

  // Ten rock listeners against ten jazz listeners: the permutation test finds the difference.
  const many = new Map<string, Record<string, number>>();
  const rock = Array.from({ length: 10 }, (_, i) => `r${i}`), jazz = Array.from({ length: 10 }, (_, i) => `j${i}`);
  for (const user of rock) many.set(user, { Rock: 10 });
  for (const user of jazz) many.set(user, { 'Jazz & Blues': 10 });
  assert.equal(meanPairwiseTv([rock, jazz], many), 1);
  const separated = permutationTest([rock, jazz], many, 99, 1);
  assert.equal(separated.observed, 1);
  assert.ok(separated.pValue <= 0.02);
  const mixed = permutationTest([[...rock.slice(0, 5), ...jazz.slice(0, 5)], [...rock.slice(5), ...jazz.slice(5)]], many, 99, 1);
  assert.equal(mixed.observed, 0);
  assert.equal(mixed.pValue, 1);
});

test('the trend forecast compares this week\'s ranking with next week\'s listeners', () => {
  // 25 items; item i has 20 + i listeners in week 1. Next week, the items that grew most lose listeners
  // and the rest gain: a ranking by this week's growth must then correlate negatively with next week's growth.
  const events: EventRow[] = [];
  const add = (item: number, week: number, listeners: number, repeat = false) => {
    for (let u = 0; u < listeners; u++) for (let r = 0; r < (repeat ? 2 : 1); r++) events.push(event(`u${u}`, `t${item}`, week * 7 + r));
  };
  for (let i = 0; i < 25; i++) { add(i, 0, 20); add(i, 1, 20 + i); add(i, 2, 20 + i - (i >= 12 ? 10 : -10)); }
  const weeks = weeklyStats(capDaily(events), track => track, Date.UTC(2008, 4, 1), 3);
  assert.equal(weeks[1]!.get('t5')!.size, 25);
  const [result] = trendForecast(weeks, 20, 10);
  assert.ok(result);
  assert.equal(result.eligible, 25);
  assert.ok(result.trend.rho < -0.5);
  assert.equal(result.trend.hits, 0);      // the top 10 by score are the biggest risers, all of which fall back
  assert.equal(result.popularity.hits, 0); // and they are also the most popular here
  assert.equal(result.trend.kept, 1);      // ... yet each stays above its week-0 audience of 20
  assert.equal(trendForecast(weeks.slice(0, 2)).length, 0); // no next week, nothing to test
});
