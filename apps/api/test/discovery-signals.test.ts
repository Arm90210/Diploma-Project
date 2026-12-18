import { test } from 'node:test';
import assert from 'node:assert/strict';
import { discoverySignals, friendsAt, jaccard, membersAt, normalise, topKeys, type Period, type SignalInput } from '../src/modules/discovery/signals.js';
import { DEFAULT_CONFIG, generateSynthetic } from '../src/modules/analytics/synthetic.js';

const DAY = 86_400_000;
const T = Date.UTC(2026, 10, 1); // cutoff
const close = (actual: number | null, expected: number, message?: string) => { assert.ok(actual !== null && Math.abs(actual - expected) < 1e-9, `${message ?? ''} expected ${expected}, got ${actual}`); };
// Tracks: tj = Jazz by X, ti = Indie by Y, tm = Jazz + Indie by X.
const trackGenres = new Map([['tj', ['Jazz']], ['ti', ['Indie']], ['tm', ['Jazz', 'Indie']]]);
const trackArtists = new Map([['tj', ['X']], ['ti', ['Y']], ['tm', ['X']]]);
const listens = (userId: string, trackId: string, times: number, sameDay = false) => Array.from({ length: times }, (_, i) => ({ userId, trackId, at: T - (sameDay ? 1 : i + 1) * DAY + i, regionId: null }));
const open = (communityId: string, userId: string, joinedAt = T - 30 * DAY): Period => ({ communityId, userId, joinedAt, leftAt: null });
const base = (extra: Partial<SignalInput> = {}): SignalInput => ({
  at: T, trackGenres, trackArtists, minMembers: 2,
  // A: Jazz 3, Indie 1. B: Indie 10 (a heavy listener). U: Jazz 1 (candidate, not a member).
  events: [...listens('A', 'tj', 3), ...listens('A', 'ti', 1), ...listens('B', 'ti', 10), ...listens('U', 'tj', 1)],
  periods: [open('c', 'A'), open('c', 'B')],
  ...extra,
});

test('helpers: normalise, topKeys, jaccard', () => {
  assert.deepEqual([...normalise(new Map([['a', 3], ['b', 1], ['c', 0]]))], [['a', 0.75], ['b', 0.25]]);
  assert.equal(normalise(new Map([['a', 0]])).size, 0, 'a zero vector stays empty');
  assert.equal(normalise(undefined).size, 0);
  assert.deepEqual(topKeys(new Map([['b', 2], ['a', 2], ['c', 5], ['d', 0]]), 2), ['c', 'a'], 'ties by key; zeros never count');
  close(jaccard(['X', 'Y'], ['Y', 'Z']), 1 / 3);
  close(jaccard(['X'], []), 0);
  assert.equal(jaccard([], []), null, 'an empty union is unavailable');
});

test('membership as of the cutoff: [joinedAt, leftAt)', () => {
  const members = membersAt([
    { communityId: 'c', userId: 'joined-at-cutoff', joinedAt: T, leftAt: null },
    { communityId: 'c', userId: 'left-at-cutoff', joinedAt: T - DAY, leftAt: T },
    { communityId: 'c', userId: 'left-after', joinedAt: T - DAY, leftAt: T + 1 },
    { communityId: 'c', userId: 'joins-later', joinedAt: T + 1, leftAt: null },
    { communityId: 'c', userId: 'rejoined', joinedAt: T - 9 * DAY, leftAt: T - 8 * DAY }, { communityId: 'c', userId: 'rejoined', joinedAt: T - 2 * DAY, leftAt: null },
  ], T);
  assert.deepEqual([...members.get('c')!].sort(), ['joined-at-cutoff', 'left-after', 'rejoined']);
});

test('equal-member centroid and cosine S, hand-worked', () => {
  const model = discoverySignals(base());
  // A = (Jazz .75, Indie .25), B = (Indie 1): centroid (.375, .625). Raw sums would give Jazz 3/14 ≈ .214:
  // B's 10 listens would outweigh A's 4.
  const { vector, members } = model.centroid('c', 'genre');
  assert.equal(members, 2);
  close(vector!.get('Jazz')!, 0.375); close(vector!.get('Indie')!, 0.625);
  // U = (Jazz 1): S = .375 / √(.375² + .625²) = 0.5145.
  close(model.signals('U', 'c').similarity, 0.375 / Math.sqrt(0.375 ** 2 + 0.625 ** 2));
  // Multi-genre tracks split their weight; listens over the daily cap of 3 do not count.
  const mixed = discoverySignals(base({ events: [...base().events, ...listens('M', 'tm', 7, true)] }));
  assert.deepEqual([...mixed.genres.get('M')!], [['Jazz', 1.5], ['Indie', 1.5]]);
});

test('leave-one-out: a member is never compared with themself', () => {
  // A is a member: without A only B remains, below minMembers = 2, so S is unavailable.
  const model = discoverySignals(base());
  assert.deepEqual(model.signals('A', 'c'), { similarity: null, artists: null, friends: null, eligibleMembers: 1, friendCount: 0 });
  // With minMembers = 1 the centroid is B alone: S(A) = cos((3,1),(0,1)) = 1/√10.
  close(discoverySignals(base({ minMembers: 1 })).signals('A', 'c').similarity, 1 / Math.sqrt(10));
});

test('only listens before the cutoff, eligible members and current members count', () => {
  const later = discoverySignals(base({ events: [...base().events, { userId: 'B', trackId: 'tj', at: T, regionId: null }, { userId: 'U', trackId: 'ti', at: T + DAY, regionId: null }] }));
  close(later.signals('U', 'c').similarity, discoverySignals(base()).signals('U', 'c').similarity!, 'listens at or after the cutoff are ignored');
  // An ineligible member (no discovery participation) is left out of the centroid.
  const optedOut = discoverySignals(base({ minMembers: 1, eligible: user => user !== 'B' }));
  close(optedOut.centroid('c', 'genre').vector!.get('Jazz')!, 0.75);
  // A member who left before the cutoff does not count; one who joins after does not either.
  const moved = discoverySignals(base({ minMembers: 1, periods: [open('c', 'A'), { communityId: 'c', userId: 'B', joinedAt: T - 9 * DAY, leftAt: T - DAY }, open('c', 'U', T + DAY)] }));
  assert.equal(moved.centroid('c', 'genre').members, 1);
  // Someone with no listening has no S and no A (unavailable rather than zero).
  const fresh = discoverySignals(base()).signals('nobody', 'c');
  assert.equal(fresh.similarity, null); assert.equal(fresh.artists, null);
  // An unknown community has no centroid.
  assert.deepEqual(discoverySignals(base()).centroid('none', 'genre'), { vector: null, members: 0 });
});

test('artist overlap A, hand-worked', () => {
  // Artist shares: A (X .75, Y .25), B (Y 1) → centroid (X .375, Y .625), top = [Y, X]. U's top = [X].
  close(discoverySignals(base()).signals('U', 'c').artists, 1 / 2);
});

test('friend signal F: mutual, unblocked, eligible friends at the cutoff', () => {
  const at = (days: number) => T - days * DAY;
  const follows = [
    ['U', 'A', 5], ['A', 'U', 4],            // friends; A is a member
    ['U', 'G', 5], ['G', 'U', 5],            // friends; G is not a member
    ['U', 'B', 5],                           // one-way: not a friend
    ['U', 'D', 5], ['D', 'U', 5],            // friends, but D blocked U
    ['U', 'E', 5], ['E', 'U', -1],           // E follows back only after the cutoff
    ['U', 'H', 5], ['H', 'U', 5],            // friends, but H does not take part in discovery
  ].map(([followerId, followedId, days]) => ({ followerId: followerId as string, followedId: followedId as string, at: at(days as number) }));
  const blocks = [{ blockerId: 'D', blockedId: 'U', at: at(1) }];
  assert.deepEqual([...friendsAt(follows, blocks, T).get('U')!].sort(), ['A', 'G', 'H']);
  const model = discoverySignals(base({ follows, blocks, eligible: user => user !== 'H' }));
  const signals = model.signals('U', 'c');
  close(signals.friends, 1 / 2); // A of {A, G}
  assert.equal(signals.friendCount, 2);
  assert.equal(model.signals('B', 'c').friends, null, 'no eligible friends: unavailable');
  // A block made after the cutoff does not change the cutoff view.
  assert.equal(friendsAt(follows, [{ blockerId: 'G', blockedId: 'U', at: T + 1 }], T).get('U')!.has('G'), true);
});

test('synthetic data: members match their own genre community, newcomers stay out of the past', () => {
  const data = generateSynthetic(DEFAULT_CONFIG);
  const cutoff = DEFAULT_CONFIG.referenceDate - 7 * DAY; // before the newcomer wave and the late community
  const input: SignalInput = {
    at: cutoff,
    events: data.events.map(event => ({ userId: event.userId, trackId: event.trackId, at: event.at, regionId: null })),
    trackGenres: new Map(data.tracks.map(track => [track.id, [track.genre]])),
    trackArtists: new Map(data.tracks.map(track => [track.id, [data.artist.id]])),
    periods: data.social.periods, follows: data.social.follows, blocks: data.social.blocks,
  };
  const model = discoverySignals(input);
  const bySlug = new Map(data.social.communities.map(community => [community.slug, community.id]));
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  for (const [slug, id] of bySlug) {
    if (!data.truth.social.genreOfCommunity[slug]) continue;
    const members = model.members.get(id)!;
    const scores = data.users.map(user => ({ member: members.has(user.id), s: model.signals(user.id, id).similarity })).filter(row => row.s !== null);
    const inside = mean(scores.filter(row => row.member).map(row => row.s!)), outside = mean(scores.filter(row => !row.member).map(row => row.s!));
    assert.ok(inside > outside, `${slug}: members ${inside.toFixed(3)} vs others ${outside.toFixed(3)}`);
  }
  // Tiny community: never a centroid. Late community: does not exist yet at the cutoff.
  assert.equal(model.centroid(bySlug.get(data.truth.social.tinyCommunitySlug)!, 'genre').vector, null);
  assert.equal(model.members.has(bySlug.get(data.truth.social.lateCommunitySlug)!), false);
  // No leakage: dropping everything after the cutoff (later joins, listens, follows) changes nothing.
  const past = discoverySignals({ ...input, events: input.events.filter(event => event.at < cutoff), periods: data.social.periods.filter(period => period.joinedAt <= cutoff).map(period => ({ ...period, leftAt: period.leftAt !== null && period.leftAt > cutoff ? null : period.leftAt })), follows: data.social.follows.filter(follow => follow.at <= cutoff) });
  const wave = bySlug.get(data.truth.social.newcomerWave.communitySlug)!;
  for (const user of data.users.slice(0, 100)) assert.deepEqual(model.signals(user.id, wave), past.signals(user.id, wave));
});
