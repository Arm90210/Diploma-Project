// Personal listening statistics (step 4.3; docs/MATHEMATICS.md section 1). Pure.
// A listener sees their own counted listens only:
// - totals use every counted listen (listens, accepted listening time, distinct tracks and artists,
//   active UTC days);
// - genre and artist shares use the same preference vector as recommendations: at most three listens
//   per track and UTC day, and a track with n genres gives 1/n to each, so shares sum to one;
// - the comparison with other listeners is the total variation distance between the two genre
//   mixes, shown only when at least 10 other people listened in the same window.
import { DAY_MS, MIN_COHORT_LISTENERS, capDaily, genreDistribution, totalVariation, utcDayStart, type EventRow } from '../analytics/math.js';

export const STATS_RANGES = ['7d', '30d', 'all'] as const;
export type StatsRange = typeof STATS_RANGES[number];
export const RANGE_DAYS: Record<Exclude<StatsRange, 'all'>, number> = { '7d': 7, '30d': 30 };
export const TOP = 5;

export type StatsEvent = { trackId: string; at: number; listenedMs: number };
export type StatsTrack = { genres: string[]; artist: { id: string; name: string } };
export type PersonalStatsInput = {
  range: StatsRange;
  now: number;
  events: StatsEvent[];                                    // the user's own counted listens (any time)
  tracks: Map<string, StatsTrack>;
  others?: { listeners: number; shares: Record<string, number> } | null; // other listeners, same window
  minimumOthers?: number;
};
export type PersonalStats = {
  range: StatsRange;
  window: { start: string | null; end: string };
  rules: { dailyCap: number; minimumOthers: number };
  totals: { listens: number; listeningMs: number; tracks: number; artists: number; activeDays: number };
  genres: { genre: string; share: number }[];
  artists: { artist: { id: string; name: string }; share: number }[];
  tracks: { trackId: string; listens: number; listeningMs: number }[];
  activity: { day: string; listens: number }[] | null;    // one entry per UTC day; null for all time
  others: { listeners: number; distance: number; similarity: number } | null;
};

/** The window of a range: the last 7 or 30 UTC days including today, up to now; all time has no start. */
export function rangeWindow(range: StatsRange, now: number): { start: number | null; end: number } {
  return range === 'all' ? { start: null, end: now } : { start: utcDayStart(now) - (RANGE_DAYS[range] - 1) * DAY_MS, end: now };
}

const byShare = <T extends { share: number }>(key: (item: T) => string) => (a: T, b: T) => b.share - a.share || key(a).localeCompare(key(b));

export function computePersonalStats(input: PersonalStatsInput): PersonalStats {
  const minimumOthers = input.minimumOthers ?? MIN_COHORT_LISTENERS;
  const window = rangeWindow(input.range, input.now);
  const events = input.events.filter(event => (window.start === null || event.at >= window.start) && event.at < window.end);
  const rows: EventRow[] = events.map(event => ({ userId: 'me', trackId: event.trackId, at: event.at, regionId: null }));
  const capped = capDaily(rows);
  const known = (trackId: string) => input.tracks.get(trackId);

  const genres = genreDistribution(capped, new Map([...input.tracks].map(([id, track]) => [id, track.genres])));
  const artistCounts = new Map<string, { artist: StatsTrack['artist']; count: number }>();
  for (const event of capped) {
    const artist = known(event.trackId)?.artist;
    if (!artist) continue;
    const entry = artistCounts.get(artist.id) ?? { artist, count: 0 };
    entry.count++; artistCounts.set(artist.id, entry);
  }
  const artistTotal = [...artistCounts.values()].reduce((sum, entry) => sum + entry.count, 0);

  const perTrack = new Map<string, { listens: number; listeningMs: number }>();
  for (const event of events) {
    const entry = perTrack.get(event.trackId) ?? { listens: 0, listeningMs: 0 };
    entry.listens++; entry.listeningMs += event.listenedMs; perTrack.set(event.trackId, entry);
  }

  const activity = window.start === null ? null : Array.from({ length: RANGE_DAYS[input.range as Exclude<StatsRange, 'all'>] }, (_, index) => {
    const start = window.start! + index * DAY_MS;
    return { day: new Date(start).toISOString().slice(0, 10), listens: events.filter(event => event.at >= start && event.at < start + DAY_MS).length };
  });

  const mine = genres.shares;
  const others = input.others && input.others.listeners >= minimumOthers && Object.keys(mine).length && Object.keys(input.others.shares).length
    ? (() => { const distance = totalVariation(mine, input.others!.shares); return { listeners: input.others!.listeners, distance, similarity: 1 - distance }; })()
    : null;

  return {
    range: input.range,
    window: { start: window.start === null ? null : new Date(window.start).toISOString(), end: new Date(window.end).toISOString() },
    rules: { dailyCap: 3, minimumOthers },
    totals: {
      listens: events.length, listeningMs: events.reduce((sum, event) => sum + event.listenedMs, 0),
      tracks: perTrack.size, artists: new Set(events.map(event => known(event.trackId)?.artist.id).filter(Boolean)).size,
      activeDays: new Set(events.map(event => utcDayStart(event.at))).size,
    },
    genres: Object.entries(mine).map(([genre, share]) => ({ genre, share })).sort(byShare(item => item.genre)),
    artists: [...artistCounts.values()].map(entry => ({ artist: entry.artist, share: entry.count / artistTotal })).sort(byShare(item => item.artist.name)).slice(0, TOP),
    tracks: [...perTrack].map(([trackId, entry]) => ({ trackId, ...entry }))
      .sort((a, b) => b.listens - a.listens || b.listeningMs - a.listeningMs || a.trackId.localeCompare(b.trackId)).slice(0, TOP),
    activity, others,
  };
}
