import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeCommunityPulse, type CommunityPulseInput, type MembershipPeriod } from '../src/modules/analytics/community-pulse.js';
import { DEFAULT_CONFIG, generateSynthetic } from '../src/modules/analytics/synthetic.js';

const DAY = 86_400_000;
const END = Date.UTC(2026, 10, 16);                    // windows: previous [END−14d, END−7d), current [END−7d, END)
const day = (n: number) => END - n * DAY;              // day(3) = three days before the end
const close = (actual: number | null | undefined, expected: number) => assert.ok(actual != null && Math.abs(actual - expected) < 1e-9, `expected ${expected}, got ${actual}`);
const trackGenres = new Map([['jazz', ['Jazz']], ['indie', ['Indie']]]);
const tracks = new Map([['jazz', { id: 'jazz', title: 'J', artist: 'X', slug: 'j' }], ['indie', { id: 'indie', title: 'I', artist: 'X', slug: 'i' }]]);
const listen = (userId: string, trackId: string, at: number) => ({ userId, trackId, at, regionId: null });

// a, b: members throughout. c: joins on day 3. d: leaves on day 10. e: member, not taking part. f: never a member.
const periods: MembershipPeriod[] = [
  { userId: 'a', joinedAt: day(40), leftAt: null }, { userId: 'b', joinedAt: day(30), leftAt: null },
  { userId: 'c', joinedAt: day(3), leftAt: null }, { userId: 'd', joinedAt: day(40), leftAt: day(10) },
  { userId: 'e', joinedAt: day(40), leftAt: null },
];
const events = [
  listen('a', 'jazz', day(2)), listen('a', 'jazz', day(9)),
  listen('b', 'jazz', day(2)), listen('b', 'indie', day(9)),
  listen('c', 'indie', day(5)),                        // before joining: does not count
  listen('c', 'indie', day(3)),                        // exactly at joining: counts
  listen('d', 'indie', day(11)),                       // before leaving: counts (previous week)
  listen('d', 'jazz', day(10)),                        // exactly at leaving: does not count
  listen('e', 'jazz', day(2)), listen('f', 'jazz', day(2)),
];
const input = (extra: Partial<CommunityPulseInput> = {}): CommunityPulseInput => ({ origin: 'SYNTHETIC', end: END, periods, events, likes: [], tracks, trackGenres, eligible: user => user !== 'e', minimumListeners: 2, ...extra });

test('community pulse: membership, qualifying listens and weekly shares, hand-worked', () => {
  const result = computeCommunityPulse(input());
  assert.equal(result.label, 'Synthetic demonstration');
  assert.equal(result.windows.current.start, new Date(day(7)).toISOString());
  // Members: now a, b, c, e = 4; a week ago a, b, e = 3 (d had left); this week c joined, nobody left.
  assert.deepEqual(result.membership, { now: 4, weekAgo: 3, joined: 1, left: 0 });
  assert.equal(result.suppressed, false);
  // This week: a (jazz), b (jazz), c (indie) → 3 listeners, Jazz 2/3. Last week: a (jazz), b (indie), d (indie) → Jazz 1/3.
  assert.equal(result.listening!.current!.listeners, 3);
  assert.deepEqual(result.listening!.current!.shares.map(item => item.genre), ['Jazz', 'Indie']);
  close(result.listening!.current!.shares[0]!.share, 2 / 3);
  close(result.listening!.previous!.shares.find(item => item.genre === 'Jazz')!.share, 1 / 3);
  close(result.listening!.shift, 1 / 3);               // TV((2/3, 1/3), (1/3, 2/3))
});

test('stayed cohort: shown per week only when the rest is 0 or at least the threshold', () => {
  // Stayers a, b. This week the rest is c alone, last week d alone: both weeks' details hidden,
  // the stayers' shift (Jazz 1 → 1/2, TV 1/2) is still shown.
  const result = computeCommunityPulse(input());
  assert.deepEqual({ ...result.stayed, shift: null }, { members: 2, current: null, previous: null, shift: null, hidden: 'complement' });
  close(result.stayed!.shift, 0.5);
  // Without c and d the rest is empty: both weeks are shown, and they equal the whole community.
  const only = computeCommunityPulse(input({ periods: periods.filter(period => !['c', 'd'].includes(period.userId)) }));
  assert.equal(only.stayed!.hidden, null);
  assert.equal(only.stayed!.current!.listeners, 2);
  assert.deepEqual(only.stayed!.current, only.listening!.current);
  // Too few stayers: everything about them is hidden, including their number.
  const few = computeCommunityPulse(input({ minimumListeners: 3 }));
  assert.deepEqual(few.stayed, { members: null, current: null, previous: null, shift: null, hidden: 'small' });
});

test('suppression: below the threshold this week, no listening numbers at all', () => {
  const result = computeCommunityPulse(input({ minimumListeners: 4 }));
  assert.equal(result.suppressed, true);
  assert.deepEqual([result.listening, result.stayed, result.trending, result.popular], [null, null, [], []]);
  assert.deepEqual(result.membership, { now: 4, weekAgo: 3, joined: 1, left: 0 }, 'member counts are public and still shown');
  // Last week below the threshold: this week shown, last week and the shift hidden.
  const thin = computeCommunityPulse(input({ events: events.filter(event => event.at >= day(7)), minimumListeners: 2 }));
  assert.equal(thin.listening!.previous, null);
  assert.equal(thin.listening!.shift, null);
  // Nobody takes part: suppressed although people listened.
  assert.equal(computeCommunityPulse(input({ eligible: () => false })).suppressed, true);
});

test('synthetic data: the newcomer wave is membership growth, breakouts trend in their genre community', () => {
  const data = generateSynthetic(DEFAULT_CONFIG);
  const known = new Map(data.tracks.map(track => [track.id, { id: track.id, title: track.title, artist: 'Synthetic', slug: track.slug }]));
  const genres = new Map(data.tracks.map(track => [track.id, [track.genre]]));
  const pulseOf = (slug: string) => {
    const community = data.social.communities.find(item => item.slug === slug)!;
    const own = data.social.periods.filter(period => period.communityId === community.id);
    const ids = new Set(own.map(period => period.userId));
    return computeCommunityPulse({ origin: 'SYNTHETIC', end: DEFAULT_CONFIG.referenceDate, periods: own, events: data.events.filter(event => ids.has(event.userId)), likes: data.likes.filter(like => ids.has(like.userId)), tracks: known, trackGenres: genres });
  };
  // Wave: members and listeners roughly double, but the members who stayed both weeks are no more
  // numerous than last week's listeners, and they keep more Jazz than the community as a whole.
  const wave = pulseOf(data.truth.social.newcomerWave.communitySlug);
  assert.ok(wave.membership.now > 2 * wave.membership.weekAgo && wave.membership.joined >= 60);
  assert.ok(wave.listening!.current!.listeners > 2 * wave.listening!.previous!.listeners);
  assert.ok(wave.stayed!.current!.listeners <= wave.listening!.previous!.listeners, 'growth came from newcomers');
  const jazz = (shares: { genre: string; share: number }[]) => shares.find(item => item.genre === 'Jazz')!.share;
  assert.ok(jazz(wave.stayed!.current!.shares) > jazz(wave.listening!.current!.shares), 'newcomers dilute Jazz; stayers do not');
  // Each planted breakout leads the trending list of its own genre's community.
  const breakouts = data.tracks.filter(track => track.role === 'breakout');
  for (const track of breakouts) {
    const slug = `syn-${track.genre.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-circle`;
    assert.equal(pulseOf(slug).trending[0]?.track.slug, track.slug, `${track.slug} leads ${slug}`);
  }
  // The tiny community never shows listening numbers; the late one has no previous week.
  assert.equal(pulseOf(data.truth.social.tinyCommunitySlug).suppressed, true);
  const late = pulseOf(data.truth.social.lateCommunitySlug);
  assert.deepEqual([late.membership.weekAgo, late.listening!.previous, late.stayed!.hidden], [0, null, 'small']);
});

test('community pulse routes: synthetic public, real needs a session, errors mapped', async () => {
  const { default: request } = await import('supertest');
  const { createApp } = await import('../src/app.js');
  const { CommunityPulseError } = await import('../src/modules/analytics/community-service.js');
  const token = 'e'.repeat(64); // session tokens are hex
  const me = { id: '11111111-1111-4111-8111-111111111111', email: 'me@example.invalid', username: 'me_user', displayName: 'Me', createdAt: new Date() };
  const calls: unknown[][] = [];
  const app = createApp({
    checkDatabase: async () => {},
    sessions: { login: async () => null, currentUser: async value => value === token ? me : null, logout: async () => {}, removeExpired: async () => ({ count: 0 }) },
    communityPulse: {
      communities: async () => [{ slug: 'syn-a', name: 'A', memberCount: 3 }],
      pulse: async (origin, slug) => { calls.push([origin, slug]); if (slug === 'syn-none') throw new CommunityPulseError('NO_DATASET', 'none'); return { community: { slug, name: slug } } as never; },
    },
  });
  assert.equal((await request(app).get('/api/pulse/communities?origin=SYNTHETIC').expect(200)).body.communities.length, 1);
  await request(app).get('/api/pulse/communities').expect(400);
  await request(app).get('/api/pulse/communities/syn-a?origin=SYNTHETIC').expect(200);
  await request(app).get('/api/pulse/communities/real-one').expect(401);
  await request(app).get('/api/pulse/communities/real-one').set('Cookie', `musicsphere_session=${token}`).expect(200);
  assert.equal((await request(app).get('/api/pulse/communities/syn-none?origin=SYNTHETIC').expect(404)).body.error.code, 'NO_DATASET');
  for (const bad of ['/syn-a?origin=OTHER', '/syn-a?origin=SYNTHETIC&x=1', '/No_Slug?origin=SYNTHETIC']) await request(app).get(`/api/pulse/communities${bad}`).expect(400);
  assert.deepEqual(calls, [['SYNTHETIC', 'syn-a'], ['REAL', 'real-one'], ['SYNTHETIC', 'syn-none']]);
});
