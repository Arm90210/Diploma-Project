// Community Pulse (docs/COMMUNITIES.md, «Community Pulse և աշխարհագրություն», step 6b.3). Pure.
// The Music Pulse trend model applied to one community's members, with membership history:
// - a listen counts only if it happened during one of the listener's membership periods
//   [joinedAt, leftAt) and the listener takes part (discovery/analytics opt-in);
// - weekly active listeners (people) are kept apart from members (a list), and listener growth
//   apart from membership growth, over the same two equal, complete seven-day UTC windows;
// - a "stayed" cohort (members throughout both windows) shows whether taste changed or only who
//   is in the community;
// - every displayed group needs MIN_COHORT_LISTENERS distinct listeners, and so does its
//   complement (the rest of the community), so no small slice can be found by subtraction;
//   a trending track needs MIN_TREND_LISTENERS current listeners, as in Music Pulse. The stayed
//   cohort's shift between its two weeks is a single number from 10+ people in each and is shown
//   even when one week's detail is hidden.
import {
  MIN_COHORT_LISTENERS, MIN_TREND_LISTENERS, capDaily, genreDistribution, inWindow, totalVariation, trendScores, weeklyWindows,
  type EventRow, type TrendRow, type Window,
} from './math.js';
import type { Origin, TrackRef } from './pulse.js';

export type MembershipPeriod = { userId: string; joinedAt: number; leftAt: number | null };
export type CommunityPulseInput = {
  origin: Origin;
  end: number;
  periods: MembershipPeriod[];               // this community's periods (any time)
  events: EventRow[];                        // counted listens of the members, at least [end − 14 days, end)
  likes: { userId: string; trackId: string; at: number }[];
  tracks: Map<string, TrackRef>;
  trackGenres: Map<string, string[]>;
  eligible?: (userId: string) => boolean;    // default: everyone
  minimumListeners?: number;
};
type Share = { genre: string; share: number };
type Week = { listeners: number; shares: Share[] } | null;   // null = below the threshold
export type CommunityPulse = {
  origin: Origin;
  label: 'Our platform' | 'Synthetic demonstration';
  windows: { current: { start: string; end: string }; previous: { start: string; end: string } };
  rules: { minimumListeners: number; minimumTrendListeners: number; dailyCap: number };
  membership: { now: number; weekAgo: number; joined: number; left: number };
  suppressed: boolean;                       // fewer than the threshold listened this week: no listening numbers
  listening: { current: Week; previous: Week; shift: number | null } | null;
  stayed: { members: number | null; current: Week; previous: Week; shift: number | null; hidden: 'small' | 'complement' | null } | null;
  trending: (Omit<TrendRow, 'trackId'> & { track: TrackRef })[];
  popular: { track: TrackRef; listeners: number }[];
};

const iso = (window: Window) => ({ start: new Date(window.start).toISOString(), end: new Date(window.end).toISOString() });
const isMemberAt = (periods: MembershipPeriod[], at: number) => periods.some(period => period.joinedAt <= at && (period.leftAt === null || at < period.leftAt));
const users = (events: EventRow[]) => new Set(events.map(event => event.userId));
const shares = (events: EventRow[], trackGenres: Map<string, string[]>) => {
  const distribution = genreDistribution(capDaily(events), trackGenres);
  return { list: Object.entries(distribution.shares).map(([genre, share]) => ({ genre, share })).sort((a, b) => b.share - a.share || a.genre.localeCompare(b.genre)), map: distribution.shares };
};

export function computeCommunityPulse(input: CommunityPulseInput): CommunityPulse {
  const minimum = input.minimumListeners ?? MIN_COHORT_LISTENERS;
  const eligible = input.eligible ?? (() => true);
  const { current, previous } = weeklyWindows(input.end);
  const byUser = new Map<string, MembershipPeriod[]>();
  for (const period of input.periods) byUser.set(period.userId, [...(byUser.get(period.userId) ?? []), period]);

  // Membership (public: member lists are visible), measured at the window boundaries.
  const membersAt = (at: number) => [...byUser.values()].filter(periods => isMemberAt(periods, at)).length;
  const membership = {
    now: membersAt(current.end - 1), weekAgo: membersAt(current.start - 1),
    joined: input.periods.filter(period => inWindow(period.joinedAt, current)).length,
    left: input.periods.filter(period => period.leftAt !== null && inWindow(period.leftAt, current)).length,
  };
  const base = {
    origin: input.origin, label: input.origin === 'REAL' ? 'Our platform' as const : 'Synthetic demonstration' as const,
    windows: { current: iso(current), previous: iso(previous) },
    rules: { minimumListeners: minimum, minimumTrendListeners: MIN_TREND_LISTENERS, dailyCap: 3 }, membership,
  };

  // Qualifying listens: during a membership period, by someone who takes part.
  const qualifying = input.events.filter(event => eligible(event.userId) && isMemberAt(byUser.get(event.userId) ?? [], event.at));
  const now = qualifying.filter(event => inWindow(event.at, current));
  const before = qualifying.filter(event => inWindow(event.at, previous));
  const nowUsers = users(now), beforeUsers = users(before);
  if (nowUsers.size < minimum) return { ...base, suppressed: true, listening: null, stayed: null, trending: [], popular: [] };

  const week = (events: EventRow[], count: number): Week => count >= minimum ? { listeners: count, shares: shares(events, input.trackGenres).list } : null;
  const shift = (a: EventRow[], b: EventRow[]) => totalVariation(shares(a, input.trackGenres).map, shares(b, input.trackGenres).map);
  const listening = {
    current: week(now, nowUsers.size), previous: week(before, beforeUsers.size),
    shift: beforeUsers.size >= minimum ? shift(now, before) : null,
  };

  // Stayed: members throughout both windows (one period covering [previous.start, current.end)).
  const stayers = new Set([...byUser].filter(([userId, periods]) => eligible(userId) && periods.some(period => period.joinedAt <= previous.start && (period.leftAt === null || period.leftAt >= current.end))).map(([userId]) => userId));
  const stayedNow = now.filter(event => stayers.has(event.userId)), stayedBefore = before.filter(event => stayers.has(event.userId));
  const s1 = users(stayedNow).size, s0 = users(stayedBefore).size;
  // Each week's stayed figures are shown only if the rest of that week's listeners is 0 or at least
  // the threshold: otherwise "all minus stayed" would describe a few identifiable newcomers or leavers.
  // The shift between the stayers' two weeks is one number from at least `minimum` people in each
  // week; it cannot be subtracted into a small group's genre mix, so it is shown whenever both weeks qualify.
  const fits = (stayedCount: number, total: number) => stayedCount >= minimum && (total - stayedCount === 0 || total - stayedCount >= minimum);
  const stayed = stayers.size < minimum || (s1 < minimum && s0 < minimum)
    ? { members: stayers.size >= minimum ? stayers.size : null, current: null, previous: null, shift: null, hidden: 'small' as const }
    : {
      members: stayers.size,
      current: fits(s1, nowUsers.size) ? week(stayedNow, s1) : null,
      previous: fits(s0, beforeUsers.size) ? week(stayedBefore, s0) : null,
      shift: s1 >= minimum && s0 >= minimum ? shift(stayedNow, stayedBefore) : null,
      hidden: fits(s1, nowUsers.size) && fits(s0, beforeUsers.size) ? null : s1 < minimum || s0 < minimum ? 'small' as const : 'complement' as const,
    };

  // Tracks among the community's listeners this week (Music Pulse trend score; likes this week).
  const audience = (events: EventRow[]) => {
    const map = new Map<string, Map<string, number>>();
    for (const event of events) { const heard = map.get(event.trackId) ?? new Map<string, number>(); heard.set(event.userId, (heard.get(event.userId) ?? 0) + 1); map.set(event.trackId, heard); }
    return map;
  };
  const a1 = audience(now), a0 = audience(before);
  const liked = new Map<string, Set<string>>();
  for (const like of input.likes) if (inWindow(like.at, current)) liked.set(like.trackId, (liked.get(like.trackId) ?? new Set()).add(like.userId));
  const rows = [...a1].map(([trackId, heard]) => ({
    trackId, U0: a0.get(trackId)?.size ?? 0, U1: heard.size,
    likers: [...heard.keys()].filter(user => liked.get(trackId)?.has(user)).length,
    repeaters: [...heard.values()].filter(count => count >= 2).length, playlistAdders: null,
  }));
  const known = (id: string): TrackRef => input.tracks.get(id) ?? { id, title: 'Unknown track', artist: '', slug: '' };
  const trending = trendScores(rows).slice(0, 5).map(({ trackId, ...rest }) => ({ ...rest, track: known(trackId) }));
  const popular = rows.filter(row => row.U1 >= minimum).sort((a, b) => b.U1 - a.U1 || a.trackId.localeCompare(b.trackId)).slice(0, 5).map(row => ({ track: known(row.trackId), listeners: row.U1 }));
  return { ...base, suppressed: false, listening, stayed, trending, popular };
}
