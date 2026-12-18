import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { combine, MATCH_WEIGHTS, oneHotCosine, rankCommunities, type Candidate } from '../src/modules/discovery/match.js';
import type { Signals } from '../src/modules/discovery/signals.js';
import { createApp } from '../src/app.js';
import type { SessionService } from '../src/modules/auth/sessions.js';
import type { DiscoveryService } from '../src/modules/discovery/service.js';

const close = (actual: number | null | undefined, expected: number) => assert.ok(actual != null && Math.abs(actual - expected) < 1e-9, `expected ${expected}, got ${actual}`);
const none = { similarity: null, artists: null, friends: null };

test('combine: weighted mean renormalised over available signals, hand-worked', () => {
  assert.deepEqual(MATCH_WEIGHTS, { similarity: 0.6, artists: 0.25, friends: 0.15 });
  close(combine({ similarity: 0.8, artists: 0.5, friends: 1 })!.score, 0.6 * 0.8 + 0.25 * 0.5 + 0.15 * 1); // 0.755
  const noArtists = combine({ similarity: 0.8, artists: null, friends: 1 })!;
  close(noArtists.score, (0.6 * 0.8 + 0.15 * 1) / 0.75); // 0.84: a missing signal is neither 0 nor 1
  assert.deepEqual(noArtists.used, ['similarity', 'friends']);
  close(combine({ similarity: 0.8, artists: null, friends: null })!.score, 0.8);
  close(combine({ similarity: 0, artists: 0, friends: 0 })!.score, 0);
  assert.equal(combine(none), null);
  close(combine({ similarity: 0.8, artists: 0.5, friends: 1 }, { similarity: 1, artists: 0, friends: 0 })!.score, 0.8); // ablation: genre only
});

test('oneHotCosine: v[key] / ‖v‖', () => {
  close(oneHotCosine(new Map([['a', 3], ['b', 4]]), 'b'), 0.8);
  assert.equal(oneHotCosine(new Map([['a', 3]]), 'z'), 0);
  assert.equal(oneHotCosine(new Map(), 'a'), 0);
  assert.equal(oneHotCosine(undefined, 'a'), 0);
});

test('rankCommunities: full matches and labelled fallbacks, exclusions, deterministic order', () => {
  const candidate = (id: string, memberCount: number, extra: Partial<Candidate> = {}): Candidate => ({ id, slug: id, genre: null, artistId: null, memberCount, ...extra });
  const signals: Record<string, Partial<Signals>> = {
    strong: { similarity: 0.9, artists: 1, friends: 0.5 },
    weak: { similarity: 0.2, artists: 0, friends: 0 },
    tieA: { similarity: 0.5 }, tieB: { similarity: 0.5 }, tieC: { similarity: 0.5 },
    friendsOnly: { friends: 1 },                     // friends say nothing about music: not a full match
    genreTarget: {}, artistTarget: {},               // too few members: declared genre / artist
    joined: { similarity: 1 }, banned: { similarity: 1 },
  };
  const result = rankCommunities({
    candidates: [candidate('weak', 50), candidate('tieB', 30), candidate('tieA', 30), candidate('tieC', 40), candidate('strong', 12), candidate('friendsOnly', 3),
      candidate('genreTarget', 2, { genre: 'Jazz' }), candidate('artistTarget', 2, { artistId: 'X' }), candidate('quiet', 0), candidate('big', 99), candidate('joined', 20), candidate('banned', 20)],
    exclude: new Set(['joined', 'banned']),
    signals: id => ({ ...none, eligibleMembers: 0, friendCount: 0, ...signals[id] }),
    genres: new Map([['Jazz', 3], ['Indie', 4]]), artists: new Map([['X', 1]]), limit: 20,
  });
  assert.deepEqual(result.map(item => `${item.communityId}:${item.basis}`), [
    'artistTarget:metadata',                         // 1.0 (only artist X)
    'strong:match',                                  // 0.6·0.9 + 0.25·1 + 0.15·0.5 = 0.865
    'genreTarget:metadata',                          // 3/5 = 0.6
    'tieC:match', 'tieA:match', 'tieB:match',        // 0.5: more members first, then slug
    'weak:match',                                    // 0.12
    'big:popular', 'friendsOnly:popular',            // by member count; no members: left out
  ]);
  close(result.find(item => item.communityId === 'strong')!.score, 0.865);
  close(result.find(item => item.communityId === 'genreTarget')!.score, 0.6);
  assert.deepEqual(result.find(item => item.communityId === 'strong')!.used, ['similarity', 'artists', 'friends']);
  assert.equal(result.find(item => item.communityId === 'friendsOnly')!.friendsHere, true);
  assert.equal(result.find(item => item.communityId === 'weak')!.friendsHere, false);
  assert.ok(result.every(item => !('friends' in item)), 'the friend share itself is never returned');
  assert.equal(rankCommunities({ candidates: [candidate('a', 1), candidate('b', 2)], exclude: new Set(), signals: () => ({ ...none, eligibleMembers: 0, friendCount: 0 }), genres: undefined, artists: undefined, limit: 1 }).length, 1);
  // No listening of one's own: declared genres cannot be compared either, so everything is popular.
  const cold = rankCommunities({ candidates: [candidate('g', 2, { genre: 'Jazz' })], exclude: new Set(), signals: () => ({ ...none, eligibleMembers: 0, friendCount: 0 }), genres: undefined, artists: undefined, limit: 5 });
  assert.deepEqual(cold.map(item => item.basis), ['popular']);
});

test('discovery route: session required, limit checked, viewer from the session', async () => {
  const token = 'd'.repeat(64);
  const me = { id: '11111111-1111-4111-8111-111111111111', email: 'me@example.invalid', username: 'me_user', displayName: 'Me', createdAt: new Date() };
  const sessions: SessionService = { login: async () => null, currentUser: async value => value === token ? me : null, logout: async () => {}, removeExpired: async () => ({ count: 0 }) };
  const calls: unknown[][] = [];
  const discovery: DiscoveryService = { communities: async (viewerId, limit) => { calls.push([viewerId, limit]); return { suggestions: [], rules: { historyDays: 180, minimumMembers: 10, weights: MATCH_WEIGHTS }, discoverable: false }; } };
  const app = createApp({ checkDatabase: async () => {}, sessions, discovery });
  const get = (path: string) => request(app).get(`/api/discovery${path}`).set('Cookie', `musicsphere_session=${token}`);
  await request(app).get('/api/discovery/communities').expect(401);
  assert.equal((await get('/communities').expect(200)).body.rules.minimumMembers, 10);
  await get('/communities?limit=20').expect(200);
  for (const bad of ['?limit=0', '?limit=21', '?limit=abc', '?limit=5&x=1', '?limit=1.5']) await get(`/communities${bad}`).expect(400);
  assert.deepEqual(calls, [[me.id, 6], [me.id, 20]]);
});
