// Evaluation of the app's models on real listening data: Last.fm 1K (docs/EVALUATION-LASTFM.md).
// Pure and in-memory once the data is loaded; every model is the app's own function:
// capDaily, genreDistribution, totalVariation and trendScores (analytics/math.ts), fitModel,
// recommend and popular (recommend/model.ts) and the recommendation protocol (recommend/evaluate.ts).
import { capDaily, genreDistribution, percentileRanks, totalVariation, trendScores, TREND_WEIGHTS, MIN_COHORT_LISTENERS, MIN_TREND_LISTENERS, GROWTH_SMOOTHING, DAY_MS, type EventRow, type TrendInput } from '../analytics/math.js';
import { pearson } from '../analytics/evaluate.js';
import { prng } from '../analytics/synthetic.js';
import { chronologicalSplit, pairedBootstrap, scoreMethod, summarize, K } from '../recommend/evaluate.js';
import { fitModel, popular, recommend } from '../recommend/model.js';
import type { LastfmData } from './load.js';

/** The last 12 complete months before the collection ended (5 May 2009). */
export const WINDOW = { start: Date.UTC(2008, 4, 1), end: Date.UTC(2009, 4, 1) } as const;
export const SEED = 20090501;
/** Recommendation catalogue: tracks with at least this many distinct listeners in training. */
export const MIN_CATALOG_LISTENERS = 5;
/** Last.fm 1K has no likes, so the like signal is dropped and the rest renormalized (as for playlist adds). */
export const LASTFM_TREND_WEIGHTS = { ...TREND_WEIGHTS, likeRate: 0 };
const WEEK = 7 * DAY_MS;
const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;

export function trackGenresFrom(data: Pick<LastfmData, 'trackArtist'>, families: Record<string, string | null>): Map<string, string[]> {
  const genres = new Map<string, string[]>();
  for (const [track, artist] of data.trackArtist) { const family = families[artist]; if (family) genres.set(track, [family]); }
  return genres;
}

/** Spearman's rank correlation: Pearson correlation of the percentile ranks (ties share their average rank). */
export function spearman(x: number[], y: number[]): number {
  return x.length < 3 ? 0 : pearson(percentileRanks(x), percentileRanks(y));
}

// ---------------------------------------------------------------- 1. Countries (MATHEMATICS §4)
type Counts = Record<string, number>;
const add = (into: Counts, from: Counts) => { for (const [key, value] of Object.entries(from)) into[key] = (into[key] ?? 0) + value; return into; };
const shares = (counts: Counts) => { const total = Object.values(counts).reduce((s, v) => s + v, 0); return Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, total ? v / total : 0])); };

/** Per-user genre counts after the daily cap; identical to genreDistribution over the users' capped events. */
export function userGenreCounts(capped: EventRow[], genres: Map<string, string[]>): Map<string, Counts> {
  const counts = new Map<string, Counts>();
  for (const event of capped) {
    const list = genres.get(event.trackId);
    if (!list?.length) continue;
    const own = counts.get(event.userId) ?? {};
    for (const genre of list) own[genre] = (own[genre] ?? 0) + 1 / list.length;
    counts.set(event.userId, own);
  }
  return counts;
}

/** Mean pairwise TV between groups of users (listen-weighted distributions). */
export function meanPairwiseTv(groups: string[][], counts: Map<string, Counts>): number {
  const dists = groups.map(group => shares(group.reduce((acc, user) => add(acc, counts.get(user) ?? {}), {} as Counts)));
  const values = dists.flatMap((a, i) => dists.slice(i + 1).map(b => totalVariation(a, b)));
  return mean(values);
}

/** Permutation test: shuffle country labels among the same users (group sizes kept). */
export function permutationTest(groups: string[][], counts: Map<string, Counts>, permutations: number, seed: number) {
  const observed = meanPairwiseTv(groups, counts);
  const pool = groups.flat(), sizes = groups.map(group => group.length), random = prng(seed);
  const nulls: number[] = [];
  for (let p = 0; p < permutations; p++) {
    const shuffled = [...pool];
    for (let i = shuffled.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!]; }
    let offset = 0;
    nulls.push(meanPairwiseTv(sizes.map(size => shuffled.slice(offset, offset += size)), counts));
  }
  nulls.sort((a, b) => a - b);
  return { observed, nullMean: mean(nulls), null95: nulls[Math.floor(permutations * 0.95)]!, pValue: (1 + nulls.filter(value => value >= observed).length) / (1 + permutations) };
}

function countries(events: EventRow[], genres: Map<string, string[]>, resamples: number, permutations: number) {
  const capped = capDaily(events);
  const counts = userGenreCounts(capped, genres);
  const byCountry = new Map<string, string[]>();
  const country = new Map(events.map(event => [event.userId, event.regionId]));
  for (const user of [...counts.keys()].sort()) { const code = country.get(user); if (code) byCountry.set(code, [...(byCountry.get(code) ?? []), user]); }
  const shown = [...byCountry].filter(([, users]) => users.length >= MIN_COHORT_LISTENERS).sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  const hidden = [...byCountry].filter(([, users]) => users.length < MIN_COHORT_LISTENERS);
  const random = prng(SEED + 1);
  const everyone = [...counts.keys()];
  const total = everyone.reduce((acc, user) => add(acc, counts.get(user)!), {} as Counts);
  const minus = (a: Counts, b: Counts) => Object.fromEntries(Object.entries(a).map(([k, v]) => [k, v - (b[k] ?? 0)]));
  const nullRandom = prng(SEED + 12);
  /** TV between a random group of n listeners and everyone else, `permutations` times. */
  const randomGroups = (n: number) => Array.from({ length: permutations }, () => {
    const pool = [...everyone];
    const group: Counts = {};
    for (let i = 0; i < n; i++) { const j = i + Math.floor(nullRandom() * (pool.length - i)); [pool[i], pool[j]] = [pool[j]!, pool[i]!]; add(group, counts.get(pool[i]!)!); }
    return totalVariation(shares(group), shares(minus(total, group)));
  });
  const rows = shown.map(([name, users]) => {
    const members = new Set(users);
    // The app's own estimator on this country's capped events (equal to summing the user counts).
    const estimate = genreDistribution(capped.filter(event => members.has(event.userId)), genres).shares;
    const rest = shares(everyone.filter(user => !members.has(user)).reduce((acc, user) => add(acc, counts.get(user)!), {} as Counts));
    const distances = Array.from({ length: resamples }, () => {
      const sample: Counts = {};
      for (let i = 0; i < users.length; i++) add(sample, counts.get(users[Math.floor(random() * users.length)]!)!);
      return totalVariation(shares(sample), estimate);
    }).sort((a, b) => a - b);
    const top = Object.entries(estimate).sort((a, b) => b[1] - a[1]).slice(0, 3);
    const tvToRest = totalVariation(estimate, rest);
    // Is this country further from everyone else than a random group of the same size?
    const nulls = randomGroups(users.length);
    return {
      country: name, listeners: users.length, tvToRest, top, shares: estimate,
      randomGroupTv: mean(nulls), pValue: (1 + nulls.filter(value => value >= tvToRest).length) / (1 + permutations),
      bootstrapTvMedian: distances[Math.floor(resamples * 0.5)]!, bootstrapTv95: distances[Math.floor(resamples * 0.95)]!,
    };
  });
  const pairs = rows.flatMap((a, i) => rows.slice(i + 1).map(b => ({ pair: `${a.country} – ${b.country}`, tv: totalVariation(a.shares, b.shares) }))).sort((a, b) => a.tv - b.tv);
  return {
    rows, hiddenCountries: hidden.length, hiddenListeners: hidden.reduce((s, [, users]) => s + users.length, 0),
    listeners: everyone.length, noCountryListeners: everyone.filter(user => !country.get(user)).length,
    pairs: { count: pairs.length, mean: mean(pairs.map(p => p.tv)), closest: pairs.slice(0, 3), farthest: pairs.slice(-3).reverse() },
    permutation: permutationTest(shown.map(([, users]) => users), counts, permutations, SEED + 2),
  };
}

// ---------------------------------------------------------------- 2. Trend score, tested forward (MATHEMATICS §5)
type WeekStats = Map<string, Map<string, number>>; // item → user → capped plays in the week

/**
 * For every week w with a previous and a next week: rank the eligible items (U1 ≥ 20) by the trend
 * score, raw growth and popularity, and compare each ranking with what happened next week.
 * The test stated in MATHEMATICS.md §5: Spearman correlation with next week's smoothed growth
 * g' = (U2 − U1)/(U1 + 20), and the share of the top 10 that gained listeners (U2 > U1).
 * A second measure, added after seeing the first: does the rise last, i.e. the share of the top 10
 * whose audience next week is still above the week before (U2 > U0).
 */
export function trendForecast(weeks: WeekStats[], minListeners = MIN_TREND_LISTENERS, top = 10) {
  type Score = { rho: number; hits: number; kept: number };
  const results: { week: number; eligible: number; baseRate: number; keptRate: number; trend: Score; rawGrowth: Score; popularity: Score }[] = [];
  for (let w = 1; w + 1 < weeks.length; w++) {
    const previous = weeks[w - 1]!, current = weeks[w]!, next = weeks[w + 1]!;
    const rows: TrendInput[] = [...current].map(([item, users]) => ({
      trackId: item, U0: previous.get(item)?.size ?? 0, U1: users.size, likers: 0,
      repeaters: [...users.values()].filter(plays => plays >= 2).length,
    }));
    const scored = trendScores(rows, LASTFM_TREND_WEIGHTS, minListeners);
    if (scored.length < top * 2) continue;
    const U2 = (item: string) => next.get(item)?.size ?? 0;
    const outcome = scored.map(row => (U2(row.trackId) - row.U1) / (row.U1 + GROWTH_SMOOTHING));
    const gained = (row: TrendInput) => U2(row.trackId) > row.U1, kept = (row: TrendInput) => U2(row.trackId) > row.U0;
    const evaluate = (score: number[]): Score => {
      const best = scored.map((row, i) => ({ row, s: score[i]! })).sort((a, b) => b.s - a.s || a.row.trackId.localeCompare(b.row.trackId)).slice(0, top).map(({ row }) => row);
      return { rho: spearman(score, outcome), hits: best.filter(gained).length / top, kept: best.filter(kept).length / top };
    };
    results.push({
      week: w, eligible: scored.length, baseRate: scored.filter(gained).length / scored.length, keptRate: scored.filter(kept).length / scored.length,
      trend: evaluate(scored.map(row => row.score)),
      rawGrowth: evaluate(scored.map(row => row.U0 > 0 ? (row.U1 - row.U0) / row.U0 : Number.MAX_VALUE)),
      popularity: evaluate(scored.map(row => row.U1)),
    });
  }
  return results;
}

export function weeklyStats(events: EventRow[], itemOf: (trackId: string) => string, start: number, count: number): WeekStats[] {
  const weeks: WeekStats[] = Array.from({ length: count }, () => new Map());
  for (const event of events) {
    const w = Math.floor((event.at - start) / WEEK);
    if (w < 0 || w >= count) continue;
    const item = itemOf(event.trackId);
    const users = weeks[w]!.get(item) ?? new Map<string, number>();
    users.set(event.userId, (users.get(event.userId) ?? 0) + 1);
    weeks[w]!.set(item, users);
  }
  return weeks;
}

function trends(events: EventRow[], data: Pick<LastfmData, 'trackArtist' | 'artistName'>, resamples: number) {
  const count = Math.floor((WINDOW.end - WINDOW.start) / WEEK);
  const capped = capDaily(events);
  const level = (name: 'artists' | 'tracks', itemOf: (trackId: string) => string) => {
    const weeks = weeklyStats(capped, itemOf, WINDOW.start, count);
    const results = trendForecast(weeks);
    const pick = (method: 'trend' | 'rawGrowth' | 'popularity', metric: 'rho' | 'hits' | 'kept') => results.map(r => r[method][metric]);
    const eligiblePerWeek = weeks.map(week => [...week.values()].filter(users => users.size >= MIN_TREND_LISTENERS).length);
    return {
      level: name, weeks: results.length, eligibleMedian: [...eligiblePerWeek].sort((a, b) => a - b)[Math.floor(eligiblePerWeek.length / 2)]!,
      baseRate: mean(results.map(r => r.baseRate)), keptRate: mean(results.map(r => r.keptRate)),
      methods: Object.fromEntries((['trend', 'rawGrowth', 'popularity'] as const).map(m => [m, { rho: mean(pick(m, 'rho')), hits: mean(pick(m, 'hits')), kept: mean(pick(m, 'kept')) }])) as Record<'trend' | 'rawGrowth' | 'popularity', { rho: number; hits: number; kept: number }>,
      differences: results.length ? {
        rhoVsPopularity: pairedBootstrap(pick('trend', 'rho'), pick('popularity', 'rho'), SEED + 3, resamples),
        rhoVsRawGrowth: pairedBootstrap(pick('trend', 'rho'), pick('rawGrowth', 'rho'), SEED + 4, resamples),
        hitsVsPopularity: pairedBootstrap(pick('trend', 'hits'), pick('popularity', 'hits'), SEED + 5, resamples),
        hitsVsRawGrowth: pairedBootstrap(pick('trend', 'hits'), pick('rawGrowth', 'hits'), SEED + 6, resamples),
        keptVsPopularity: pairedBootstrap(pick('trend', 'kept'), pick('popularity', 'kept'), SEED + 10, resamples),
        keptVsRawGrowth: pairedBootstrap(pick('trend', 'kept'), pick('rawGrowth', 'kept'), SEED + 11, resamples),
      } : null,
      weeksData: weeks,
    };
  };
  const artists = level('artists', track => data.trackArtist.get(track)!);
  const tracks = level('tracks', track => track);
  // An example: the top 10 artists by trend score in the last week that has a following week.
  const w = count - 2, prev = artists.weeksData[w - 1]!, cur = artists.weeksData[w]!, next = artists.weeksData[w + 1]!;
  const example = trendScores([...cur].map(([item, users]) => ({ trackId: item, U0: prev.get(item)?.size ?? 0, U1: users.size, likers: 0, repeaters: [...users.values()].filter(n => n >= 2).length })), LASTFM_TREND_WEIGHTS)
    .slice(0, 10).map(row => ({ artist: data.artistName.get(row.trackId) ?? row.trackId, U0: row.U0, U1: row.U1, U2: next.get(row.trackId)?.size ?? 0, growth: row.growth, repeatRate: row.repeatRate, score: row.score }));
  const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
  const strip = ({ weeksData: _, ...rest }: typeof artists) => rest;
  return { weeks: count, weights: trendScores([{ trackId: 'x', U0: 0, U1: 100, likers: 0, repeaters: 0 }], LASTFM_TREND_WEIGHTS)[0]!.weights, artists: strip(artists), tracks: strip(tracks), example: { weekStart: iso(WINDOW.start + w * WEEK), weekEnd: iso(WINDOW.start + (w + 1) * WEEK - DAY_MS), rows: example } };
}

// ---------------------------------------------------------------- 3. Recommendations (MATHEMATICS §2)
function recommendations(events: EventRow[], genres: Map<string, string[]>, resamples: number) {
  const split = chronologicalSplit(events);
  const audience = new Map<string, Set<string>>();
  for (const event of split.train) audience.set(event.trackId, (audience.get(event.trackId) ?? new Set()).add(event.userId));
  const catalog = [...audience].filter(([, users]) => users.size >= MIN_CATALOG_LISTENERS).map(([track]) => track);
  const model = fitModel(split.train, genres, catalog);
  const popularity = (m: typeof model, user: string) => popular(m, m.heard.get(user) ?? new Set());
  const grid = [5, 10, 20, 40].flatMap(k => [false, true].map(fill => ({ k, fill })));
  const validation = grid.map(config => ({ ...config, ...summarize(scoreMethod(model, split.validation, (m, user) => recommend(m, user, config)).users, model.catalog.size) }));
  const baselineValidation = summarize(scoreMethod(model, split.validation, popularity).users, model.catalog.size);
  const chosen = [...validation].sort((a, b) => b.ndcg - a.ndcg || a.k - b.k || Number(a.fill) - Number(b.fill))[0]!;
  const cosineTest = scoreMethod(model, split.test, (m, user) => recommend(m, user, { k: chosen.k, fill: chosen.fill }));
  const popularTest = scoreMethod(model, split.test, popularity);
  const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
  return {
    split: { trainEnd: iso(split.boundaries.trainEnd), validationEnd: iso(split.boundaries.validationEnd), train: split.train.length, validation: split.validation.length, test: split.test.length },
    trainingTracks: audience.size, catalog: model.catalog.size, usersWithVector: model.vectors.size,
    validation, baselineValidation, chosen: { k: chosen.k, fill: chosen.fill },
    test: { cosine: summarize(cosineTest.users, model.catalog.size), popularity: summarize(popularTest.users, model.catalog.size) },
    intervals: {
      ndcg: pairedBootstrap(cosineTest.users.map(u => u.ndcg), popularTest.users.map(u => u.ndcg), SEED + 7, resamples),
      precision: pairedBootstrap(cosineTest.users.map(u => u.precision), popularTest.users.map(u => u.precision), SEED + 8, resamples),
      recall: pairedBootstrap(cosineTest.users.map(u => u.recall), popularTest.users.map(u => u.recall), SEED + 9, resamples),
    },
    excludedUsers: cosineTest.excludedUsers,
  };
}

export function evaluateLastfm(data: LastfmData, families: Record<string, string | null>, options = { resamples: 200, permutations: 200, bootstrap: 1000 }) {
  const genres = trackGenresFrom(data, families);
  const events = data.events;
  const categorized = events.filter(event => genres.has(event.trackId)).length;
  const overall = genreDistribution(capDaily(events), genres);
  const artists = new Set(data.trackArtist.values());
  return {
    dataset: {
      window: { start: new Date(WINDOW.start).toISOString().slice(0, 10), end: new Date(WINDOW.end - DAY_MS).toISOString().slice(0, 10) },
      lines: data.read.lines, plays: events.length, users: new Set(events.map(e => e.userId)).size, tracks: data.trackArtist.size, artists: artists.size,
      artistMbidShare: data.read.withArtistMbid / events.length, lookedUp: Object.keys(families).length,
      mappedArtists: Object.values(families).filter(Boolean).length, genreCoverage: categorized / events.length,
      families: Object.entries(overall.shares).sort((a, b) => b[1] - a[1]),
    },
    countries: countries(events, genres, options.resamples, options.permutations),
    trends: trends(events, data, options.bootstrap),
    recommendations: recommendations(events, genres, options.bootstrap),
    K,
  };
}
export type LastfmReport = ReturnType<typeof evaluateLastfm>;
