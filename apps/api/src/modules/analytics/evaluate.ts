// Evaluation of the Pulse models against the planted synthetic ground truth
// (MATHEMATICS.md section 5, trend score, and section 4, country distributions). Pure and in-memory.
import { DAY_MS, capDaily, genreDistribution, inWindow, totalVariation, trendScores, weeklyWindows, TREND_WEIGHTS, type EventRow, type Signal } from './math.js';
import { computePulse, type RegionRef, type TrackRef } from './pulse.js';
import { DEFAULT_CONFIG, generateSynthetic, prng, type Role, type SyntheticDataset } from './synthetic.js';

export function pulseInputFrom(data: SyntheticDataset, end: number, regionCode: string | null) {
  const regions: RegionRef[] = data.regions.map(region => ({ id: region.code, code: region.code, name: region.name }));
  return {
    origin: 'SYNTHETIC' as const, end, regions, regionCode,
    events: data.events.map(event => ({ userId: event.userId, trackId: event.trackId, at: event.at, regionId: event.regionCode })),
    likes: data.likes,
    tracks: new Map<string, TrackRef>(data.tracks.map(track => [track.id, { id: track.id, title: track.title, artist: data.artist.name, slug: track.slug }])),
    trackGenres: new Map(data.tracks.map(track => [track.id, [track.genre]])),
  };
}

// Raw per-track audiences for a window ending at `end` (all regions).
function audiences(data: SyntheticDataset, end: number) {
  const { current, previous } = weeklyWindows(end);
  const usersIn = (window: { start: number; end: number }) => {
    const map = new Map<string, Map<string, number>>();
    for (const event of data.events) if (inWindow(event.at, window)) {
      const users = map.get(event.trackId) ?? new Map<string, number>();
      users.set(event.userId, (users.get(event.userId) ?? 0) + 1); map.set(event.trackId, users);
    }
    return map;
  };
  const now = usersIn(current), before = usersIn(previous);
  const liked = new Set(data.likes.filter(like => inWindow(like.at, current)).map(like => `${like.userId}|${like.trackId}`));
  return data.tracks.map(track => {
    const users = now.get(track.id) ?? new Map<string, number>();
    return { trackId: track.id, U0: before.get(track.id)?.size ?? 0, U1: users.size, likers: [...users.keys()].filter(user => liked.has(`${user}|${track.id}`)).length, repeaters: [...users.values()].filter(count => count >= 2).length };
  });
}

export type EvaluationReport = ReturnType<typeof evaluatePulse>;
export function evaluatePulse(data: SyntheticDataset = generateSynthetic(DEFAULT_CONFIG), resamples = 200) {
  const end = data.meta.referenceDate;
  const role = new Map(data.tracks.map(track => [track.id, track.role]));
  const title = new Map(data.tracks.map(track => [track.id, track.title]));
  const breakouts = new Set(data.truth.roles.breakout);
  const K = breakouts.size;
  const precisionAtK = (ranked: string[]) => ranked.slice(0, K).filter(id => breakouts.has(id)).length / K;
  const rows = audiences(data, end);

  // 1. Trend score vs. two baselines (MATHEMATICS.md: compare to raw growth and current popularity).
  const trend = trendScores(rows);
  const rawGrowth = [...rows].filter(row => row.U0 > 0).sort((a, b) => (b.U1 - b.U0) / b.U0 - (a.U1 - a.U0) / a.U0);
  const popularity = [...rows].sort((a, b) => b.U1 - a.U1);
  const position = (ranked: string[], id: string) => { const index = ranked.indexOf(id); return index < 0 ? null : index + 1; };
  const spikeId = data.truth.roles.spike[0]!, tinyId = data.truth.roles.tiny[0]!;
  const rankings = {
    trend: trend.map(row => row.trackId), rawGrowth: rawGrowth.map(row => row.trackId), popularity: popularity.map(row => row.trackId),
  };
  const comparison = Object.fromEntries(Object.entries(rankings).map(([name, ranked]) => [name, {
    precisionAtK: precisionAtK(ranked), spikeRank: position(ranked, spikeId), tinyRank: position(ranked, tinyId),
    top5: ranked.slice(0, 5).map(id => `${title.get(id)} (${role.get(id)})`),
  }]));

  // 2. Sensitivity to the declared weights and the eligibility threshold.
  const sensitivity = [0.40, 0.55, 0.70].flatMap(growth => [10, 20, 40].map(threshold => {
    const rest = 1 - growth;
    const weights: Record<Signal, number> = { growth, likeRate: rest * (0.20 / 0.45), playlistAddRate: rest * (0.15 / 0.45), repeatRate: rest * (0.10 / 0.45) };
    const ranked = trendScores(rows, weights, threshold).map(row => row.trackId);
    return { growthWeight: growth, minimumListeners: threshold, precisionAtK: precisionAtK(ranked), spikeRank: position(ranked, spikeId) };
  }));

  // 3. Detection lag: windows ending on each of the last 14 days; first day ≥ 2 of 3 breakouts are in the top 3.
  const lag = Array.from({ length: 15 }, (_, back) => end - (14 - back) * DAY_MS).map(dayEnd => {
    const ranked = trendScores(audiences(data, dayEnd)).map(row => row.trackId);
    return { windowEnd: new Date(dayEnd).toISOString().slice(0, 10), breakoutsInTop3: ranked.slice(0, 3).filter(id => breakouts.has(id)).length, spikeInTop3: ranked.slice(0, 3).includes(spikeId) };
  });
  const firstDetection = lag.find(day => day.breakoutsInTop3 >= 2)?.windowEnd ?? null;
  const falseAlertDays = lag.filter(day => day.spikeInTop3).map(day => day.windowEnd);

  // 4. Regional recovery: estimated (capped, current window) vs. the planted preferences, and user-level bootstrap.
  const { current } = weeklyWindows(end);
  const genres = new Map(data.tracks.map(track => [track.id, [track.genre]]));
  const eventsOf = (code: string): EventRow[] => data.events.filter(event => event.regionCode === code && inWindow(event.at, current)).map(event => ({ userId: event.userId, trackId: event.trackId, at: event.at, regionId: code }));
  const random = prng(data.meta.seed + 1);
  const truthOf = (code: string) => data.truth.regionGenreShares[code]!;
  const regional = data.regions.map(region => {
    const events = eventsOf(region.code);
    const estimate = genreDistribution(capDaily(events), genres).shares;
    const byUser = new Map<string, EventRow[]>();
    for (const event of events) byUser.set(event.userId, [...(byUser.get(event.userId) ?? []), event]);
    const people = [...byUser.keys()];
    // Resample *users* with replacement (their listens are dependent), re-estimate, measure TV to the full estimate.
    const distances = Array.from({ length: resamples }, () => {
      const sample: EventRow[] = [];
      people.forEach((_, i) => { const chosen = people[Math.floor(random() * people.length)]!; sample.push(...byUser.get(chosen)!.map(event => ({ ...event, userId: `${chosen}#${i}` }))); });
      return totalVariation(genreDistribution(capDaily(sample), genres).shares, estimate);
    }).sort((a, b) => a - b);
    return {
      region: region.name, listeners: people.length, events: events.length,
      tvToTruth: totalVariation(estimate, truthOf(region.code)), hiddenInProduct: people.length < 10,
      bootstrapTvMedian: distances[Math.floor(resamples * 0.5)]!, bootstrapTv95: distances[Math.floor(resamples * 0.95)]!,
    };
  });
  const pairs = data.regions.flatMap((a, i) => data.regions.slice(i + 1).map(b => {
    const pa = genreDistribution(capDaily(eventsOf(a.code)), genres).shares, pb = genreDistribution(capDaily(eventsOf(b.code)), genres).shares;
    return { pair: `${a.code}–${b.code}`, estimatedTv: totalVariation(pa, pb), trueTv: totalVariation(truthOf(a.code), truthOf(b.code)) };
  }));

  // 4b. Why estimated distances are lower than planted ones: regenerate without replays and drop the
  // region-independent spike. If the estimator is sound, the gap should then (almost) disappear.
  const meanPairTv = (dataset: SyntheticDataset, dropSpike: boolean) => {
    const spikes = new Set(dataset.truth.roles.spike);
    const window = weeklyWindows(dataset.meta.referenceDate).current;
    const shares = (code: string) => genreDistribution(capDaily(dataset.events.filter(event => event.regionCode === code && inWindow(event.at, window) && !(dropSpike && spikes.has(event.trackId))).map(event => ({ userId: event.userId, trackId: event.trackId, at: event.at, regionId: code }))), genres).shares;
    const values = dataset.regions.flatMap((a, i) => dataset.regions.slice(i + 1).map(b => totalVariation(shares(a.code), shares(b.code))));
    return values.reduce((sum, value) => sum + value, 0) / values.length;
  };
  const trueMean = pairs.reduce((sum, row) => sum + row.trueTv, 0) / pairs.length;
  const withoutReplays = generateSynthetic({ ...data.meta, repeatProbability: 0 });
  const mechanism = { trueMean, estimated: meanPairTv(data, false), withoutSpike: meanPairTv(data, true), withoutReplaysOrSpike: meanPairTv(withoutReplays, true) };

  // 5. Privacy check on the real pipeline: a region forced below the threshold returns no numbers.
  const smallRegion = computePulse({ ...pulseInputFrom(data, end, 'AM'), minimumListeners: 10_000 });

  return {
    dataset: { ...data.meta, referenceDate: new Date(end).toISOString().slice(0, 10), users: data.users.length, tracks: data.tracks.length, events: data.events.length, likes: data.likes.length, spikeDay: data.truth.spikeDay },
    planted: Object.fromEntries((['breakout', 'steady', 'spike', 'tiny'] as Role[]).map(r => [r, data.truth.roles[r].map(id => title.get(id))])),
    weights: TREND_WEIGHTS, K, comparison, sensitivity, lag, firstDetection, falseAlertDays, regional, pairs, mechanism,
    suppressionCheck: { suppressed: smallRegion.suppressed, summaryHidden: smallRegion.summary === null, trendingHidden: smallRegion.trending.length === 0 },
    trendTop10: trend.slice(0, 10).map(row => ({ track: title.get(row.trackId), role: role.get(row.trackId), U0: row.U0, U1: row.U1, growth: row.growth, likeRate: row.likeRate, repeatRate: row.repeatRate, score: row.score })),
  };
}

export function pearson(x: number[], y: number[]): number {
  const n = x.length, mx = x.reduce((a, b) => a + b, 0) / n, my = y.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (x[i]! - mx) * (y[i]! - my); sxx += (x[i]! - mx) ** 2; syy += (y[i]! - my) ** 2; }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
}

// Report text is Armenian, like the rest of docs/. Data labels (track titles, countries) stay as stored.
const ROLE_HY: Record<string, string> = { breakout: 'բեկումնային', steady: 'կայուն', spike: 'պոռթկում', tiny: 'փոքր լսարան', normal: 'սովորական' };
const RANKING_HY: Record<string, string> = { trend: 'տենդենցի գնահատական', rawGrowth: 'հարաբերական աճ', popularity: 'հայտնիություն' };
const roleHy = (role: string | undefined) => (role && ROLE_HY[role]) ?? role ?? '';

export function reportMarkdown(report: EvaluationReport): string {
  const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
  const f = (value: number, digits = 3) => value.toFixed(digits);
  const top = (entry: string) => entry.replace(/\((\w+)\)$/, (_, role: string) => `(${roleHy(role)})`);
  const lines = [
    '# Music Pulse-ի գնահատումը սինթետիկ տվյալներով', '',
    `Ստեղծված է \`npm run pulse:evaluate -w apps/api\` հրամանով (մաքուր ֆունկցիաներ, հիշողության մեջ, առանց տվյալների բազայի)։ Գեներատոր \`${report.dataset.generatorVersion}\`, սերմ ${report.dataset.seed}, հաշվարկի ամսաթիվ ${report.dataset.referenceDate} (չներառյալ), ${report.dataset.days} օր, ${report.dataset.users} օգտատեր ${report.regional.length} երկրում, ${report.dataset.tracks} երգ, ${report.dataset.events} հաշվառված լսում, ${report.dataset.likes} հավանում։ Այստեղ ամեն ինչ **սինթետիկ ցուցադրական տվյալներ** են, ոչ թե հարթակի չափումներ։`, '',
    `Դրված օրինաչափություններ՝ բեկումնային = ${report.planted.breakout!.join(', ')}; կայուն = ${report.planted.steady!.join(', ')}; միօրյա պոռթկում = ${report.planted.spike!.join(', ')}՝ ${report.dataset.spikeDay}-ին; փոքր լսարանով = ${report.planted.tiny!.join(', ')}։ Հանգստյան օրերի ակտիվությունը ×1.35։`, '',
    '## 1. Տենդենցի գնահատականը և բազային դասակարգումները (ընթացիկ 7-օրյա պատուհան)', '',
    `Precision@${report.K} = առաջին ${report.K} տեղերում դրված բեկումնային երգերի բաժինը։`, '',
    '| Դասակարգում | Precision@K | Պոռթկման տեղը | Փոքր լսարանով երգի տեղը | Առաջին 5-ը |', '| --- | --- | --- | --- | --- |',
    ...Object.entries(report.comparison).map(([name, row]) => `| ${RANKING_HY[name] ?? name} | ${f(row.precisionAtK, 2)} | ${row.spikeRank ?? 'դասակարգված չէ'} | ${row.tinyRank ?? 'որակավորված չէ'} | ${row.top5.map(top).join('; ')} |`), '',
    '## 2. Զգայունությունը կշիռների և որակավորման շեմի նկատմամբ', '',
    '| Աճի կշիռ | Նվազ. լսողներ | Precision@K | Պոռթկման տեղը |', '| --- | --- | --- | --- |',
    ...report.sensitivity.map(row => `| ${row.growthWeight} | ${row.minimumListeners} | ${f(row.precisionAtK, 2)} | ${row.spikeRank ?? '—'} |`), '',
    '## 3. Հայտնաբերման ուշացում և կեղծ ահազանգեր', '',
    `Առաջին պատուհանի ավարտը, որում 3 բեկումնային երգից առնվազն 2-ը առաջին եռյակում են՝ **${report.firstDetection ?? 'երբեք'}**։ Օրեր, երբ միօրյա պոռթկումը առաջին եռյակում էր՝ ${report.falseAlertDays.length ? report.falseAlertDays.join(', ') : 'չկան'}։`, '',
    '| Պատուհանի ավարտ | Բեկումնային երգեր առաջին եռյակում | Պոռթկումը առաջին եռյակում |', '| --- | --- | --- |',
    ...report.lag.map(row => `| ${row.windowEnd} | ${row.breakoutsInTop3} | ${row.spikeInTop3 ? 'այո' : 'ոչ'} |`), '',
    '## 4. Երկրների ժանրային բաշխումները', '',
    'TV դրված բաշխումից = ընդհանուր վարիացիայի հեռավորությունը գնահատված բաշխման (սահմանափակված, ընթացիկ շաբաթ) և դրված նախասիրությունների միջև։ Բուտստրեպ = օգտատերերի վերընտրում վերադարձով (200 անգամ), TV վերընտրված և ամբողջական գնահատականների միջև։', '',
    'Դրված ժանրային ճաշակները յուրաքանչյուր երկրի համար պատահական ընտրություններ են (Dirichlet(2), սերմից), ոչ թե պնդումներ իրական երկրների մասին։ 10-ից քիչ լսող ունեցող երկրները հավելվածում թաքցված են. այստեղ դրանք նշված են միայն ցույց տալու համար, որ փոքր ընտրանքները աղմկոտ են։', '',
    '| Երկիր | Լսողներ | Լսումներ | TV դրված բաշխումից | Բուտստրեպ TV, միջնարժեք | Բուտստրեպ TV, 95-րդ պերց. |', '| --- | --- | --- | --- | --- | --- |',
    ...report.regional.map(row => `| ${row.region}${row.hiddenInProduct ? ' (հավելվածում թաքցված է՝ < 10)' : ''} | ${row.listeners} | ${row.events} | ${f(row.tvToTruth)} | ${f(row.bootstrapTvMedian)} | ${f(row.bootstrapTv95)} |`), '',
    `Երկրների միջև հեռավորությունները բոլոր ${report.pairs.length} զույգերի համար՝ գնահատված և դրված TV-ների Պիրսոնի կոռելյացիան = ${f(pearson(report.pairs.map(p => p.estimatedTv), report.pairs.map(p => p.trueTv)))}։ Ամենամեծ դրված տարբերությունը՝ ${(() => { const top = [...report.pairs].sort((x, y) => y.trueTv - x.trueTv)[0]!; return `${top.pair} (դրված ${f(top.trueTv)}, գնահատված ${f(top.estimatedTv)})`; })()}։`, '',
    `Զույգային հեռավորությունների միջինը՝ դրված ${f(report.mechanism.trueMean)}, գնահատված ${f(report.mechanism.estimated)}; առանց միօրյա պոռթկման՝ ${f(report.mechanism.withoutSpike)}; առանց կրկնակի լսումների (կրկնման հավանականությունը 0) և առանց պոռթկման վերագեներացված տվյալներում՝ ${f(report.mechanism.withoutReplaysOrSpike)}։ Առանց մոդելավորված վարքագծի միջին հեռավորությունը վերադառնում է դրված մակարդակին մոտ արժեքի. մնացած փոքր տարբերությունը ընտրանքային աղմուկ է (երկու աղմկոտ գնահատականների միջև հեռավորությունը սովորաբար մեծ է իրական բաշխումների միջև հեռավորությունից, հատկապես քիչ լսողներով երկրներում)։ Հետևաբար ամբողջական տվյալներում նկատվող նվազումը պայմանավորված է մոդելավորված վարքագծով. կրկնակի լսումները հավասարաչափ ընտրում են օգտատիրոջ արդեն լսած երգերից՝ յուրաքանչյուր երկիր մոտեցնելով ընդհանուր խառնուրդին, իսկ պոռթկումը ամենուր ավելացնում է նույն Ambient լսումները։ Սա ցույց է տալիս, որ p[r,g]-ն չափում է լսումներով կշռված պահանջարկը, այլ ոչ թե թաքնված նախասիրությունը (MATHEMATICS.md, բաժին 4)։`, '',
    '## 5. Տենդենցների առաջին 10-ը՝ բաղադրիչներով', '',
    '| Երգ | Դրված դեր | U0 | U1 | g | Հավանումներ | Կրկնակի լսումներ | Գնահատական |', '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...report.trendTop10.map(row => `| ${row.track} | ${roleHy(row.role)} | ${row.U0} | ${row.U1} | ${f(row.growth, 2)} | ${pct(row.likeRate)} | ${pct(row.repeatRate)} | ${f(row.score, 1)} |`), '',
    `Գաղտնիության ստուգում. Հայաստանի խումբը շեմից ցածր իջեցնելիս բոլոր թվերը թաքցվում են (թաքցված է՝ ${report.suppressionCheck.suppressed}, ամփոփումը թաքցված է՝ ${report.suppressionCheck.summaryHidden}, տենդենցները թաքցված են՝ ${report.suppressionCheck.trendingHidden})։`, '',
    '## Մեկնաբանության սահմանները', '',
    'Այս արդյունքները ցույց են տալիս, որ իրականացումը գտնում է հայտնի պարամետրերով պարզ գեներատորի միտումնավոր դրած օրինաչափությունները. դրանք ցույց չեն տալիս, թե ինչպես են վարվում իրական լսողները։ Երգացանկերում ավելացումների ազդանշանը բաց է թողնված (ավելացման իրադարձությունները դեռ ժամանակի նշումով չեն պահվում), և դրա կշիռը վերանորմավորված է մյուս ազդանշանների միջև։ K = 3-ով Precision@K-ն կոպիտ չափանիշ է։ Սինթետիկ օգտատերերը երգերն ընտրում են իրենց ճաշակով՝ միմյանցից անկախ, ինչը ավելի պարզ է, քան իրական սոցիալական ազդեցությունը։',
  ];
  return lines.join('\n') + '\n';
}
