// Evaluation of community intelligence on synthetic data (step 6b.4; docs/COMMUNITIES.md). Pure and
// in-memory, three parts:
// 1. Matching: rolling weekly cutoffs. At the start of each week every feature is rebuilt from data
//    before it (listens, memberships, follows); the relevant items are the communities a user joins
//    during that week that existed at the cutoff and that they were not a member of. Weeks 3–5 tune
//    the weights; weeks 6–8 are the test, scored once. Methods: popularity (member count), genre
//    cosine only, the default weighted score, ablations and the tuned weights.
// 2. Cohort churn: Community Pulse for every community and week; how often the "members who stayed"
//    comparison can be shown and whether it singles out the planted newcomer wave.
// 3. Community × region suppression: how many cells a community-by-country view could show at the
//    10-listener threshold, before and after secondary suppression of complements.
import type { EventRow } from '../analytics/math.js';
import { MIN_COHORT_LISTENERS } from '../analytics/math.js';
import { computeCommunityPulse } from '../analytics/community-pulse.js';
import { DAY, DEFAULT_CONFIG, generateSynthetic, prng, type SyntheticDataset } from '../analytics/synthetic.js';
import { metricsAtK, pairedBootstrap } from '../recommend/evaluate.js';
import { MATCH_WEIGHTS, rankCommunities, type Candidate, type Match, type SignalName } from './match.js';
import { discoverySignals, membersAt, type Signals } from './signals.js';

export const COMMUNITY_K = 3;                 // only 7 communities exist before the last week
export const WEEK = 7 * DAY;
export const VALIDATION_WEEKS = [2, 3, 4];    // zero-based: weeks 3–5 of the 8-week dataset
export const TEST_WEEKS = [5, 6, 7];          // weeks 6–8
export const ELIGIBLE_SHARES = [1, 0.5, 0.25, 0.1];
type Weights = Record<SignalName, number>;

type Unit = { userId: string; week: number; relevant: Set<string>; coldStart: boolean; exclude: Set<string>; signals: Map<string, Signals> };
type Context = { week: number; cutoff: number; candidates: Candidate[]; units: Unit[]; genres: ReturnType<typeof discoverySignals>['genres']; artists: ReturnType<typeof discoverySignals>['artists']; newCommunityJoins: number; rejoins: number; waveJoins: number };

const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;

function inputs(data: SyntheticDataset) {
  const events: EventRow[] = data.events.map(event => ({ userId: event.userId, trackId: event.trackId, at: event.at, regionId: event.regionCode }));
  return {
    events,
    trackGenres: new Map(data.tracks.map(track => [track.id, [track.genre]])),
    trackArtists: new Map(data.tracks.map(track => [track.id, [data.artist.id]])),
    day0: data.meta.referenceDate - data.meta.days * DAY,
  };
}

/** Features as of the start of `week`, and the joins of that week as relevance. */
export function weekContext(data: SyntheticDataset, week: number, eligible: (userId: string) => boolean = () => true): Context {
  const { events, trackGenres, trackArtists, day0 } = inputs(data);
  const cutoff = day0 + week * WEEK, until = cutoff + WEEK;
  const signals = discoverySignals({ at: cutoff, events, trackGenres, trackArtists, periods: data.social.periods, follows: data.social.follows, blocks: data.social.blocks, eligible });
  const members = membersAt(data.social.periods, cutoff);
  const candidates: Candidate[] = data.social.communities.filter(community => (members.get(community.id)?.size ?? 0) > 0)
    .map(community => ({ id: community.id, slug: community.slug, genre: community.genre, artistId: null, memberCount: members.get(community.id)!.size }));
  const open = new Set(candidates.map(candidate => candidate.id));
  const everMember = new Set(data.social.periods.filter(period => period.joinedAt < cutoff).map(period => `${period.communityId}|${period.userId}`));
  const wave = data.truth.social.newcomerWave;
  const waveCommunity = data.social.communities.find(community => community.slug === wave.communitySlug)?.id;
  const waveFrom = Date.parse(wave.from);
  const relevant = new Map<string, Set<string>>();
  let newCommunityJoins = 0, rejoins = 0, waveJoins = 0;
  for (const period of data.social.periods) {
    if (period.joinedAt < cutoff || period.joinedAt >= until) continue;
    if (!open.has(period.communityId)) { newCommunityJoins++; continue; }
    if (members.get(period.communityId)!.has(period.userId)) continue; // already a member at the cutoff
    if (everMember.has(`${period.communityId}|${period.userId}`)) rejoins++;
    if (period.communityId === waveCommunity && period.joinedAt >= waveFrom) waveJoins++;
    relevant.set(period.userId, (relevant.get(period.userId) ?? new Set()).add(period.communityId));
  }
  const memberOf = new Map<string, Set<string>>();
  for (const [communityId, users] of members) for (const user of users) memberOf.set(user, (memberOf.get(user) ?? new Set()).add(communityId));
  const units = [...relevant].sort(([a], [b]) => a.localeCompare(b)).map(([userId, joined]) => ({
    userId, week, relevant: joined, coldStart: !signals.genres.get(userId)?.size,
    exclude: memberOf.get(userId) ?? new Set<string>(),
    signals: new Map(candidates.map(candidate => [candidate.id, signals.signals(userId, candidate.id)])),
  }));
  return { week, cutoff, candidates, units, genres: signals.genres, artists: signals.artists, newCommunityJoins, rejoins, waveJoins };
}

export type Method = { name: string; weights: Weights | null }; // null: popularity only
const NONE: Signals = { similarity: null, artists: null, friends: null, eligibleMembers: 0, friendCount: 0 };

export function rank(context: Context, unit: Unit, method: Method): Match[] {
  return rankCommunities({
    candidates: context.candidates, exclude: unit.exclude, limit: context.candidates.length,
    signals: method.weights ? id => unit.signals.get(id)! : () => NONE,
    genres: method.weights ? context.genres.get(unit.userId) : undefined,
    artists: method.weights ? context.artists.get(unit.userId) : undefined,
    weights: method.weights ?? undefined,
  });
}

type Scored = { precision: number; recall: number; ndcg: number; personal: boolean; listed: boolean; top: string[]; bases: Match['basis'][] };
export function score(contexts: Context[], method: Method, keep: (unit: Unit, context: Context) => boolean = () => true): Scored[] {
  return contexts.flatMap(context => context.units.filter(unit => keep(unit, context)).map(unit => {
    const list = rank(context, unit, method);
    const top = list.slice(0, COMMUNITY_K);
    return { ...metricsAtK(list.map(item => item.communityId), unit.relevant, COMMUNITY_K), personal: top.some(item => item.basis !== 'popular'), listed: list.length > 0, top: top.map(item => item.communityId), bases: top.map(item => item.basis) };
  }));
}

export function summarize(scored: Scored[], candidates: number) {
  const bases = scored.flatMap(unit => unit.bases);
  const share = (basis: Match['basis']) => bases.length ? bases.filter(value => value === basis).length / bases.length : 0;
  return {
    units: scored.length,
    precision: mean(scored.map(unit => unit.precision)), recall: mean(scored.map(unit => unit.recall)), ndcg: mean(scored.map(unit => unit.ndcg)),
    userCoverage: mean(scored.map(unit => unit.listed ? 1 : 0)), personalised: mean(scored.map(unit => unit.personal ? 1 : 0)),
    catalogCoverage: candidates ? new Set(scored.flatMap(unit => unit.top)).size / candidates : 0,
    basis: { match: share('match'), metadata: share('metadata'), popular: share('popular') },
  };
}

/** Weights on a 0.05 grid of the simplex (S + A + F = 1). */
export function weightGrid(step = 0.05): Weights[] {
  const n = Math.round(1 / step), grid: Weights[] = [];
  for (let s = 0; s <= n; s++) for (let a = 0; a <= n - s; a++) grid.push({ similarity: s / n, artists: a / n, friends: (n - s - a) / n });
  return grid;
}
const distance = (a: Weights, b: Weights) => Math.abs(a.similarity - b.similarity) + Math.abs(a.artists - b.artists) + Math.abs(a.friends - b.friends);

export function evaluateMatching(data: SyntheticDataset, resamples = 1000) {
  const validation = VALIDATION_WEEKS.map(week => weekContext(data, week));
  const test = TEST_WEEKS.map(week => weekContext(data, week));
  const candidatesIn = (contexts: Context[]) => new Set(contexts.flatMap(context => context.candidates.map(candidate => candidate.id))).size;

  // Tuning on validation only: best mean NDCG@K; ties go to the weights nearest the defaults.
  const tuning = weightGrid().map(weights => ({ weights, ndcg: summarize(score(validation, { name: 'grid', weights }), candidatesIn(validation)).ndcg }));
  const best = Math.max(...tuning.map(entry => entry.ndcg));
  const tuned = tuning.filter(entry => entry.ndcg >= best - 1e-12).sort((a, b) => distance(a.weights, MATCH_WEIGHTS) - distance(b.weights, MATCH_WEIGHTS))[0]!;
  const defaultValidation = tuning.find(entry => distance(entry.weights, MATCH_WEIGHTS) < 1e-9)!;

  const methods: Method[] = [
    { name: 'popularity (member count)', weights: null },
    { name: 'genre cosine only', weights: { similarity: 1, artists: 0, friends: 0 } },
    { name: 'default weights 0.60 / 0.25 / 0.15', weights: { ...MATCH_WEIGHTS } },
    { name: 'without artists (0.60 / 0 / 0.15)', weights: { similarity: 0.6, artists: 0, friends: 0.15 } },
    { name: 'without friends (0.60 / 0.25 / 0)', weights: { similarity: 0.6, artists: 0.25, friends: 0 } },
    { name: `tuned ${tuned.weights.similarity.toFixed(2)} / ${tuned.weights.artists.toFixed(2)} / ${tuned.weights.friends.toFixed(2)}`, weights: tuned.weights },
  ];
  const run = (contexts: Context[], keep?: (unit: Unit, context: Context) => boolean) => methods.map(method => {
    const scored = score(contexts, method, keep);
    return { method: method.name, scored, summary: summarize(scored, candidatesIn(contexts)) };
  });
  const validationRows = run(validation).map(row => ({ method: row.method, ...row.summary }));
  const testRuns = run(test);
  const testRows = testRuns.map(row => ({ method: row.method, ...row.summary }));
  // Sensitivity: the planted newcomer wave joins at random, so leave out joins into that community in its week.
  const waveId = data.social.communities.find(community => community.slug === data.truth.social.newcomerWave.communitySlug)?.id;
  const withoutWave = run(test.map(context => ({ ...context, units: context.units.map(unit => ({ ...unit, relevant: new Set([...unit.relevant].filter(id => !(context.week === 7 && id === waveId))) })).filter(unit => unit.relevant.size) })))
    .map(row => ({ method: row.method, ...row.summary }));

  const [popular, genre, full] = testRuns;
  const ci = (a: Scored[], b: Scored[], seed: number) => ({
    ndcg: pairedBootstrap(a.map(u => u.ndcg), b.map(u => u.ndcg), seed, resamples),
    precision: pairedBootstrap(a.map(u => u.precision), b.map(u => u.precision), seed + 1, resamples),
    recall: pairedBootstrap(a.map(u => u.recall), b.map(u => u.recall), seed + 2, resamples),
  });
  const intervals = {
    fullVsPopularity: ci(full!.scored, popular!.scored, data.meta.seed + 31),
    fullVsGenre: ci(full!.scored, genre!.scored, data.meta.seed + 34),
    tunedVsFull: ci(testRuns[5]!.scored, full!.scored, data.meta.seed + 37),
  };

  // Participation: only a share of users opts in (nested random subsets, fixed seed); default weights.
  const draw = prng(data.meta.seed + 41);
  const ticket = new Map(data.users.map(user => [user.id, draw()]));
  const participation = ELIGIBLE_SHARES.map(share => {
    const contexts = TEST_WEEKS.map(week => weekContext(data, week, userId => ticket.get(userId)! < share));
    const pairs = contexts.flatMap(context => context.units.flatMap(unit => [...unit.signals.values()]));
    return { share, centroids: mean(pairs.map(signal => signal.similarity !== null ? 1 : 0)), ...summarize(score(contexts, methods[2]!), candidatesIn(contexts)) };
  });

  const weekly = [...validation, ...test].map(context => ({
    week: context.week + 1, cutoff: new Date(context.cutoff).toISOString().slice(0, 10), candidates: context.candidates.length,
    units: context.units.length, joins: context.units.reduce((sum, unit) => sum + unit.relevant.size, 0),
    coldStart: context.units.filter(unit => unit.coldStart).length, rejoins: context.rejoins, newCommunityJoins: context.newCommunityJoins, waveJoins: context.waveJoins,
  }));
  return { weekly, tuning: { grid: tuning.length, best: tuned, defaultNdcg: defaultValidation.ndcg }, validation: validationRows, test: testRows, withoutWave, intervals, participation };
}

// ---- 2. Cohort churn and the "members who stayed" comparison ---------------------------------

export function evaluateChurn(data: SyntheticDataset, minimum = MIN_COHORT_LISTENERS) {
  const { events, trackGenres } = inputs(data);
  const ends = Array.from({ length: data.meta.days / 7 - 1 }, (_, index) => data.meta.referenceDate - index * WEEK).reverse(); // need two full weeks
  const rows = data.social.communities.flatMap(community => {
    const periods = data.social.periods.filter(period => period.communityId === community.id);
    const ids = new Set(periods.map(period => period.userId));
    const own = events.filter(event => ids.has(event.userId));
    return ends.map(end => {
      const base = { origin: 'SYNTHETIC' as const, end, periods, events: own, likes: [], tracks: new Map(), trackGenres };
      const shown = computeCommunityPulse({ ...base, minimumListeners: minimum });
      // The same week without any threshold: what the comparison would have shown (evaluation only).
      const raw = computeCommunityPulse({ ...base, minimumListeners: 1 });
      const listeners = raw.listening?.current?.listeners ?? 0, stayers = raw.stayed?.current?.listeners ?? 0;
      return {
        slug: community.slug, end: new Date(end - DAY).toISOString().slice(0, 10), membership: shown.membership, suppressed: shown.suppressed,
        // Compared only once the community existed before the earlier window: before that nobody can have "stayed".
        established: community.createdAt <= end - 2 * WEEK,
        churn: shown.membership.weekAgo ? shown.membership.left / shown.membership.weekAgo : null,
        joinRate: shown.membership.weekAgo ? shown.membership.joined / shown.membership.weekAgo : null,
        growth: shown.membership.weekAgo ? shown.membership.now / shown.membership.weekAgo - 1 : null,
        newcomerShare: listeners ? 1 - stayers / listeners : null,           // listeners this week who were not members throughout
        hidden: shown.suppressed ? 'suppressed' as const : shown.stayed?.hidden ?? null,
        publicNewcomerShare: shown.listening?.current && shown.stayed?.current ? 1 - shown.stayed.current.listeners / shown.listening.current.listeners : null,
        stayedShift: shown.stayed?.shift ?? null, allShift: shown.listening?.shift ?? null,
      };
    });
  });
  const established = rows.filter(row => row.established);
  const communities = data.social.communities.map(community => {
    const own = established.filter(row => row.slug === community.slug);
    const valid = <T>(values: (T | null)[]) => values.filter((value): value is T => value !== null);
    return {
      slug: community.slug, weeks: own.length,
      churn: mean(valid(own.map(row => row.churn))), joinRate: mean(valid(own.map(row => row.joinRate))),
      suppressed: own.filter(row => row.suppressed).length,
      bothShown: own.filter(row => !row.suppressed && row.hidden === null).length,
      currentShown: own.filter(row => row.publicNewcomerShare !== null).length,
      complement: own.filter(row => row.hidden === 'complement').length,
      small: own.filter(row => row.hidden === 'small').length,
      shiftShown: own.filter(row => row.stayedShift !== null).length,
    };
  });
  const wave = data.truth.social.newcomerWave;
  const waveRow = established.find(row => row.slug === wave.communitySlug && row.end === wave.to)!;
  // Rank of the wave week among the established, unsuppressed community-weeks (1 = highest).
  const rankOf = (key: 'newcomerShare' | 'publicNewcomerShare' | 'growth') => {
    const values = established.filter(row => !row.suppressed && row[key] !== null);
    return { rank: waveRow[key] === null ? null : values.filter(row => row[key]! > waveRow[key]!).length + 1, of: values.length };
  };
  const others = established.filter(row => row !== waveRow && !row.suppressed && row.newcomerShare !== null).map(row => row.newcomerShare!);
  return {
    rows, communities, weeks: ends.length, compared: established.length,
    wave: {
      slug: wave.communitySlug, week: wave.to, row: waveRow,
      byNewcomers: rankOf('newcomerShare'), byPublicNewcomers: rankOf('publicNewcomerShare'), byGrowth: rankOf('growth'),
      otherNewcomerShare: { mean: mean(others), max: Math.max(...others) },
      // Both signals together: membership grew by half or more and most listeners were not there throughout.
      flagged: established.filter(row => !row.suppressed && (row.growth ?? 0) >= 0.5 && (row.newcomerShare ?? 0) >= 0.5).map(row => `${row.slug} ${row.end}`),
    },
  };
}

// ---- 3. Community × region cells ---------------------------------------------------------------

/** Hide cells under `minimum`; if the hidden rest is 1..minimum−1 people, also hide the smallest shown cells. */
export function suppressCells(cells: Map<string, number>, minimum = MIN_COHORT_LISTENERS) {
  const total = [...cells.values()].reduce((sum, value) => sum + value, 0);
  if (total < minimum) return { total, primary: [] as string[], shown: [] as string[], exposed: false };
  const primary = [...cells].filter(([, count]) => count >= minimum).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([region]) => region);
  const shown = [...primary];
  const rest = () => total - shown.reduce((sum, region) => sum + cells.get(region)!, 0);
  const exposed = rest() > 0 && rest() < minimum;
  while (shown.length && rest() > 0 && rest() < minimum) shown.pop();
  return { total, primary, shown, exposed };
}

export function evaluateRegions(data: SyntheticDataset, minimum = MIN_COHORT_LISTENERS) {
  const region = new Map(data.users.map(user => [user.id, user.regionCode]));
  const ends = Array.from({ length: data.meta.days / 7 - 1 }, (_, index) => data.meta.referenceDate - index * WEEK).reverse();
  const rows = data.social.communities.flatMap(community => {
    const periods = data.social.periods.filter(period => period.communityId === community.id);
    return ends.map(end => {
      const start = end - WEEK;
      const listeners = new Set(data.events.filter(event => event.at >= start && event.at < end && periods.some(period => period.userId === event.userId && period.joinedAt <= event.at && (period.leftAt === null || event.at < period.leftAt))).map(event => event.userId));
      const cells = new Map<string, number>();
      for (const user of listeners) cells.set(region.get(user)!, (cells.get(region.get(user)!) ?? 0) + 1);
      const result = suppressCells(cells, minimum);
      const covered = result.shown.reduce((sum, code) => sum + cells.get(code)!, 0);
      return { slug: community.slug, end: new Date(end - DAY).toISOString().slice(0, 10), listeners: listeners.size, regions: cells.size, primary: result.primary.length, shown: result.shown.length, exposed: result.exposed, coverage: listeners.size ? covered / listeners.size : 0 };
    });
  });
  const sum = (key: 'regions' | 'primary' | 'shown') => rows.reduce((total, row) => total + row[key], 0);
  return {
    rows, current: rows.filter(row => row.end === new Date(data.meta.referenceDate - DAY).toISOString().slice(0, 10)),
    pooled: { communityWeeks: rows.length, cells: sum('regions'), primary: sum('primary'), shown: sum('shown'), exposed: rows.filter(row => row.exposed).length, listenerCoverage: mean(rows.filter(row => row.listeners).map(row => row.coverage)) },
  };
}

export function evaluateCommunities(data: SyntheticDataset = generateSynthetic(DEFAULT_CONFIG), resamples = 1000) {
  return {
    dataset: { generatorVersion: data.meta.generatorVersion, seed: data.meta.seed, users: data.users.length, communities: data.social.communities.length, periods: data.social.periods.length, follows: data.social.follows.length, waveJoins: data.truth.social.newcomerWave.joins, referenceDate: new Date(data.meta.referenceDate).toISOString().slice(0, 10) },
    matching: evaluateMatching(data, resamples), churn: evaluateChurn(data), regions: evaluateRegions(data),
  };
}

// ---- Report ------------------------------------------------------------------------------------

// Report text is Armenian, like the rest of docs/. Method names are translated only for display.
function methodHy(name: string): string {
  return name
    .replace(/^popularity \(member count\)$/, 'հայտնիություն (անդամների թիվ)')
    .replace(/^genre cosine only$/, 'միայն ժանրային կոսինուս')
    .replace(/^default weights /, 'սահմանված կշիռներ ')
    .replace(/^without artists /, 'առանց կատարողների ')
    .replace(/^without friends /, 'առանց ընկերների ')
    .replace(/^tuned /, 'կարգավորված ');
}

export function communityReport(report: ReturnType<typeof evaluateCommunities>): string {
  const f = (value: number) => value.toFixed(3);
  const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
  const w = (weights: Weights) => `${weights.similarity.toFixed(2)} / ${weights.artists.toFixed(2)} / ${weights.friends.toFixed(2)}`;
  const { matching: m, churn: c, regions: r } = report;
  type Row = ReturnType<typeof evaluateMatching>['test'][number];
  const header = ['| Մեթոդ | Օգտատեր × շաբաթ | Precision@3 | Recall@3 | NDCG@3 | Անհատական | Համայնքների ծածկույթ |', '| --- | --- | --- | --- | --- | --- | --- |'];
  const row = (x: Row) => `| ${methodHy(x.method)} | ${x.units} | ${f(x.precision)} | ${f(x.recall)} | ${f(x.ndcg)} | ${pct(x.personalised)} | ${pct(x.catalogCoverage)} |`;
  const ci = (name: string, x: { mean: number; low: number; high: number }) => `| ${name} | ${f(x.mean)} | [${f(x.low)}, ${f(x.high)}] |`;
  const rank = (x: { rank: number | null; of: number }) => x.rank === null ? 'ցուցադրված չէ' : `${x.rank}-ը ${x.of}-ից`;
  const wave = c.wave.row;
  return [
    '# Համայնքների գնահատումը սինթետիկ տվյալներով', '',
    `Ստեղծված է \`npm run communities:evaluate -w apps/api\` հրամանով (մաքուր ֆունկցիաներ, հիշողության մեջ, առանց տվյալների բազայի)։ Տվյալներ \`${report.dataset.generatorVersion}\`, սերմ ${report.dataset.seed}, հաշվարկի ամսաթիվ ${report.dataset.referenceDate}՝ ${report.dataset.users} օգտատեր, ${report.dataset.communities} համայնք, ${report.dataset.periods} անդամակցության ժամանակահատված, ${report.dataset.follows} հետևում։ Այստեղ ամեն ինչ **սինթետիկ ցուցադրական տվյալներ** են. դրանք ստուգում են, որ մեթոդներն աշխատում են նախագծվածի պես, ոչ թե այն, թե ինչպես են իրական մարդիկ ընտրում համայնքները։`, '',
    '## 1. Համայնքների առաջարկում', '',
    '### Արձանագրություն', '',
    `Շաբաթական սահող կտրվածքներ։ Յուրաքանչյուր շաբաթվա սկզբում բոլոր հատկանիշները (ժանրային վեկտորները, կատարողների բազմությունները, համայնքների կենտրոնները, անդամակցությունները, փոխադարձ հետևումները և արգելափակումները) վերակառուցվում են միայն այդ պահից առաջ եղած տվյալներով։ Օգտատիրոջ համար համապատասխան են այն համայնքները, որոնց նա միանում է շաբաթվա ընթացքում, որոնք գոյություն ունեին կտրվածքի պահին, և որոնց անդամ նա չէր. դուրս գալուց հետո կրկին միանալը նույնպես հաշվվում է։ Կտրվածքի պահին օգտատիրոջ համայնքները թեկնածու չեն։ 1–2-րդ շաբաթները հիմնադրման ժամանակահատվածն են (սովորելու պատմություն չկա) և չեն գնահատվում։ ${VALIDATION_WEEKS.map(x => x + 1).join(', ')} շաբաթներով կարգավորվում են կշիռները, իսկ ${TEST_WEEKS.map(x => x + 1).join(', ')} շաբաթները թեստն են՝ գնահատված մեկ անգամ։ Մինչև վերջին շաբաթը կա ընդամենը 7 համայնք, ուստի K = ${COMMUNITY_K}. Precision@3-ը միշտ բաժանվում է 3-ի։ Եթե այլ բան նշված չէ, յուրաքանչյուր սինթետիկ անդամ մասնակցում է (իրավասու է)։`, '',
    '| Շաբաթ | Կտրվածք | Թեկնածուներ | Միացած օգտատերեր | Գնահատված միացումներ | Որից կրկնակի | Առանց պատմության օգտատերեր | Միացումներ կտրվածքից հետո ստեղծված համայնքների (չեն գնահատվում) | Նոր անդամների դրված ալիքի միացումներ |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...m.weekly.map(x => `| ${x.week} | ${x.cutoff} | ${x.candidates} | ${x.units} | ${x.joins} | ${x.rejoins} | ${x.coldStart} | ${x.newCommunityJoins} | ${x.waveJoins} |`), '',
    '### Վավերացում (կշիռների կարգավորում)', '',
    `0.05 քայլով ցանցի բոլոր ${m.tuning.grid} կշիռների համակցությունները, որոնց համար S + A + F = 1, գնահատվել են վավերացման շաբաթներում NDCG@3-ի միջինով. հավասարության դեպքում ընտրվում է սահմանված կշիռներին ամենամոտ համակցությունը։ Ընտրված է՝ **${w(m.tuning.best.weights)}** (NDCG@3 ${f(m.tuning.best.ndcg)}; սահմանված 0.60 / 0.25 / 0.15՝ ${f(m.tuning.defaultNdcg)})։`, '',
    ...header, ...m.validation.map(row), '',
    '### Թեստ (հաշվարկված մեկ անգամ)', '',
    ...header, ...m.test.map(row), '',
    'Զույգված բուտստրեպ ըստ օգտատեր × շաբաթ զույգերի (1 000 վերընտրում, ֆիքսված սերմ)։', '',
    '| Տարբերություն | Միջին | 95% միջակայք |', '| --- | --- | --- |',
    ci('սահմանված − հայտնիություն, NDCG@3', m.intervals.fullVsPopularity.ndcg), ci('սահմանված − հայտնիություն, Precision@3', m.intervals.fullVsPopularity.precision), ci('սահմանված − հայտնիություն, Recall@3', m.intervals.fullVsPopularity.recall),
    ci('սահմանված − միայն ժանր, NDCG@3', m.intervals.fullVsGenre.ndcg), ci('սահմանված − միայն ժանր, Recall@3', m.intervals.fullVsGenre.recall),
    ci('կարգավորված − սահմանված, NDCG@3', m.intervals.tunedVsFull.ndcg), ci('կարգավորված − սահմանված, Recall@3', m.intervals.tunedVsFull.recall), '',
    '### Թեստ առանց նոր անդամների դրված ալիքի', '',
    `Ալիքը ցանկացած ճաշակի ${report.dataset.waveJoins} լսող է, որոնք վերջին շաբաթում միանում են նոր անդամների ալիքի համայնքին (այդ շաբաթ դրան միացել է ${m.weekly.at(-1)!.waveJoins}-ը՝ սովորական միացումների հետ միասին), ուստի ճաշակի վրա հիմնված ոչ մի մեթոդ չպետք է այն կանխատեսի։ Նույն թեստը առանց 8-րդ շաբաթում այդ համայնքին միանալների՝`, '',
    ...header, ...m.withoutWave.map(row), '',
    '### Մասնակցություն', '',
    'Հավելվածում համայնքների կենտրոններում և ընկերների բաժիններում հաշվվում են միայն այն մարդիկ, ովքեր միացրել են «Take part in community suggestions and trends» կարգավորումը։ Օգտատերերի պատահական մասը (ներդրված ենթաբազմություններ, ֆիքսված սերմ) դարձվում է իրավասու. առաջարկություններ ստանում են բոլորը։ Սահմանված կշիռներ, թեստային շաբաթներ։', '',
    '| Իրավասուների բաժին | Ժանրային կենտրոն ունեցող զույգեր | NDCG@3 | Առաջարկներ ըստ համընկնման | ըստ նշված ժանրի | ըստ հայտնիության |', '| --- | --- | --- | --- | --- | --- |',
    ...m.participation.map(x => `| ${pct(x.share)} | ${pct(x.centroids)} | ${f(x.ndcg)} | ${pct(x.basis.match)} | ${pct(x.basis.metadata)} | ${pct(x.basis.popular)} |`), '',
    '## 2. Անդամների արտահոսքը և մնացած անդամները', '',
    `Community Pulse յուրաքանչյուր համայնքի և նախորդ շաբաթ ունեցող ${c.weeks} շաբաթներից յուրաքանչյուրի համար։ Համայնք-շաբաթը համեմատվում է միայն այն դեպքում, երբ համայնքը գոյություն ուներ ավելի վաղ պատուհանի սկզբից առաջ (${c.compared} համայնք-շաբաթ). դրանից առաջ ոչ ոք չէր կարող անդամ մնալ երկու շաբաթն էլ։ Արտահոսք = այս շաբաթ դուրս եկած անդամներ ÷ մեկ շաբաթ առաջվա անդամներ. միացումները՝ նույն կերպ։ «Երկու շաբաթն էլ ցուցադրված»՝ մնացածների խմբի թվերը երկու շաբաթների համար էլ անցել են 10 լսողի կանոնը՝ թե՛ իրենց, թե՛ համայնքի մնացած մասի համար. «այս շաբաթը ցուցադրված»՝ առնվազն ընթացիկ շաբաթը։ «Լրացում» սյունը հաշվում է այն շաբաթները, երբ թիվը թաքցվել է, որովհետև մնացած մասը 1–9 մարդ էր։`, '',
    '| Համայնք | Համեմատված շաբաթներ | Շաբաթական արտահոսքի միջին | Շաբաթական միացումների միջին | Թաքցված | Երկու շաբաթն էլ ցուցադրված | Այս շաբաթը ցուցադրված | Թաքցված՝ լրացում | Թաքցված՝ փոքր | Մնացածների շեղումը ցուցադրված |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...c.communities.map(x => x.weeks ? `| ${x.slug} | ${x.weeks} | ${pct(x.churn)} | ${pct(x.joinRate)} | ${x.suppressed} | ${x.bothShown} | ${x.currentShown} | ${x.complement} | ${x.small} | ${x.shiftShown} |` : `| ${x.slug} | 0 (ստեղծվել է վերջին շաբաթում) | — | — | — | — | — | — | — | — |`), '',
    `Նոր անդամների դրված ալիքը (${c.wave.slug}, ${c.wave.week}-ին ավարտվող շաբաթ)՝ անդամներ ${wave.membership.weekAgo} → ${wave.membership.now} (միացել է ${wave.membership.joined}-ը, դուրս է եկել ${wave.membership.left}-ը), այս շաբաթվա լսողների ${pct(wave.newcomerShare!)}-ը երկու շաբաթն էլ անդամ չէին, ժանրային շեղումը բոլոր անդամների համար ${f(wave.allShift!)}, մնացածների համար՝ ${f(wave.stayedShift!)}։`, '',
    `- Տեղը ըստ անդամների աճի՝ **${rank(c.wave.byGrowth)}** համեմատված համայնք-շաբաթներից։`,
    `- Տեղը ըստ լսողների մեջ նոր անդամների բաժնի՝ ${rank(c.wave.byNewcomers)} (${rank(c.wave.byPublicNewcomers)}՝ այն շաբաթների միջև, երբ հավելվածը ցույց է տալիս այն)։ Մյուս շաբաթների միջինը ${pct(c.wave.otherNewcomerShare.mean)} է, առավելագույնը՝ ${pct(c.wave.otherNewcomerShare.max)}. բաժինը բարձր է մնում նաև հիմնադրման ժամանակահատվածին հաջորդող շաբաթում, քանի որ նախորդ շաբաթվա ընթացքում միացած յուրաքանչյուր ոք երկու շաբաթն էլ անդամ չի եղել։`,
    `- Առնվազն 50 % աճ և նոր անդամների առնվազն 50 % բաժին միաժամանակ՝ ${c.wave.flagged.length ? c.wave.flagged.join(', ') : 'չկա'}։`, '',
    '## 3. Համայնք × երկիր բջիջներ', '',
    'Հավելվածը չունի համայնքներն ըստ երկրների ցույց տվող էջ։ Այստեղ չափվում է, թե ինչ կցուցադրվեր նույն կանոններով. բջիջը մեկ համայնքի մեկ երկրի տարբեր լսողներն են մեկ շաբաթում (անդամակցության ընթացքում). 10-ից փոքր բջիջները թաքցվում են, և եթե համայնքի թաքցված մնացորդը 1–9 մարդ լիներ, թաքցվում են լրացուցիչ բջիջներ, որպեսզի այն հնարավոր չլինի գտնել հանումով։', '',
    `Ընթացիկ շաբաթ (ավարտը՝ ${new Date(Date.parse(report.dataset.referenceDate) - DAY).toISOString().slice(0, 10)})՝`, '',
    '| Համայնք | Լսողներ | Լսողներ ունեցող երկրներ | Ցուցադրված բջիջներ | Ցուցադրված բջիջներում լսողների բաժինը |', '| --- | --- | --- | --- | --- |',
    ...r.current.map(x => `| ${x.slug} | ${x.listeners} | ${x.regions} | ${x.shown} | ${pct(x.coverage)} |`), '',
    `Բոլոր ${r.pooled.communityWeeks} համայնք-շաբաթները՝ ${r.pooled.cells} ոչ դատարկ բջիջ, որոնցից ${r.pooled.primary}-ը՝ 10 կամ ավելի (${pct(r.pooled.primary / r.pooled.cells)}), ${r.pooled.shown}-ը դեռ ցուցադրված են երկրորդային թաքցումից հետո. այն պահանջվել է ${r.pooled.exposed} համայնք-շաբաթում։ Միջինում համայնքի լսողների ${pct(r.pooled.listenerCoverage)}-ը գտնվում են ցուցադրված բջիջում։`, '',
    '## Մեկնաբանության սահմանները', '',
    'Բոլոր թվերը ստացված են ժանրային նախասիրություններ դնող գեներատորի մեկ սերմից, ուստի ժանրային նմանությունը կառուցվածքային առավելություն ունի. գեներատորի հետևումները կախված են երկրից և ճաշակից, ոչ թե ընդհանուր համայնքներից, ուստի ընկերների ազդանշանը քիչ բան ունի գտնելու, իսկ սինթետիկ կատալոգում կա մեկ կատարող, ուստի կատարողների ազդանշանը հաստատուն է, և դրա կշիռը հնարավոր չէ գնահատել (դասակարգման վրա ազդում է միայն ժանրի և ընկերների կշիռների հարաբերությունը)։ Հիմնադրման ժամանակահատվածից հետո միացումները քիչ են (շաբաթական մոտ 25), ուստի ճաշակի վրա հիմնված մեթոդների տարբերությունները բուտստրեպ միջակայքի սահմաններում են։ Առանձնացված միացումը մոտավոր չափ է. այն ցույց չի տալիս, թե արդյոք մարդը մնաց համայնքում կամ հավանեց այն։ Բուտստրեպը արտացոլում է օգտատերերի և շաբաթների ընտրանքը, ոչ թե գեներատորի պատահականությունը։ Սինթետիկ երկրներում կա 8–108 օգտատեր, ուստի բջիջների թվերը նկարագրում են այս տվյալները, ոչ թե իրական հարթակ։', '',
  ].join('\n');
}
