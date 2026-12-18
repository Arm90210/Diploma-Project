import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import type { SessionService } from '../src/modules/auth/sessions.js';
import { parseFeedQuery } from '../src/modules/feed/router.js';
import { FeedError, type FeedService } from '../src/modules/feed/service.js';
import type { SocialService } from '../src/modules/social/service.js';

const origin = 'http://localhost:5173';
const token = 'f'.repeat(64);
const me = { id: '11111111-1111-4111-8111-111111111111', email: 'me@example.invalid', username: 'me_user', displayName: 'Me', createdAt: new Date() };
const sessions: SessionService = { login: async () => null, currentUser: async value => value === token ? me : null, logout: async () => {}, removeExpired: async () => ({ count: 0 }) };
const postId = '6f3a2c1e-9b7d-4c5e-8a1f-2d3b4c5e6f71';
const cursor = `2026-12-18T10:00:00.000Z~p:${postId}`;

test('feed query: limit, cursor and username', () => {
  assert.deepEqual(parseFeedQuery({}), { limit: 20, before: null, username: null });
  assert.deepEqual(parseFeedQuery({ limit: '5', before: cursor, user: 'ani_1' }), { limit: 5, before: { at: new Date('2026-12-18T10:00:00.000Z'), key: `p:${postId}` }, username: 'ani_1' });
  assert.equal(parseFeedQuery({ before: `2026-12-18T10:00:00.000Z~l:${postId}:${postId}` })?.before?.key, `l:${postId}:${postId}`);
  assert.equal(parseFeedQuery({ before: `2026-12-18T10:00:00.000Z~r:${postId}:${postId}` })?.before?.key, `r:${postId}:${postId}`);
  assert.equal(parseFeedQuery({ before: `2026-12-18T10:00:00.000Z~x:${postId}:${postId}` }), null);
  for (const bad of [{ limit: '0' }, { limit: '51' }, { limit: '1.5' }, { before: 'yesterday' }, { before: `2026-13-45T10:00:00.000Z~p:${postId}` }, { before: `2026-12-18T10:00:00.000Z~x:${postId}` }, { user: 'Ani' }, { user: ['a', 'b'] }, { other: '1' }]) assert.equal(parseFeedQuery(bad as Record<string, unknown>), null, JSON.stringify(bad));
});

test('feed route: session required, viewer from the session, errors mapped', async () => {
  const calls: unknown[][] = [];
  const feed: FeedService = { feed: async (viewerId, query) => { calls.push([viewerId, query]); if (query.username === 'gone_user') throw new FeedError('NOT_FOUND', 'User not found'); return { entries: [], next: null }; } };
  const app = createApp({ checkDatabase: async () => {}, sessions, feed, allowedOrigins: [origin] });
  const as = (path: string) => request(app).get(`/api/feed${path}`).set('Cookie', `musicsphere_session=${token}`);
  await request(app).get('/api/feed').expect(401);
  assert.deepEqual((await as(`?limit=3&before=${encodeURIComponent(cursor)}`).expect(200)).body, { entries: [], next: null });
  await as('?limit=99').expect(400);
  assert.equal((await as('?user=gone_user').expect(404)).body.error.code, 'NOT_FOUND');
  assert.deepEqual(calls.map(call => call[0]), [me.id, me.id]);
});

test('sharing settings: read, update one or both booleans, trusted origin', async () => {
  const calls: unknown[][] = [];
  const social = { settings: async (viewerId: string) => { calls.push(['settings', viewerId]); return { shareLikes: false, discoverable: false }; }, updateSettings: async (viewerId: string, input: object) => { calls.push(['update', viewerId, input]); return { shareLikes: false, discoverable: false, ...input }; } } as unknown as SocialService;
  const app = createApp({ checkDatabase: async () => {}, sessions, social, allowedOrigins: [origin] });
  const as = (method: 'get' | 'put') => request(app)[method]('/api/social/settings').set('Cookie', `musicsphere_session=${token}`).set('Origin', origin);
  assert.deepEqual((await as('get').expect(200)).body, { settings: { shareLikes: false, discoverable: false } });
  assert.deepEqual((await as('put').send({ shareLikes: true }).expect(200)).body, { settings: { shareLikes: true, discoverable: false } });
  assert.deepEqual((await as('put').send({ discoverable: true }).expect(200)).body, { settings: { shareLikes: false, discoverable: true } });
  await as('put').send({ shareLikes: false, discoverable: false }).expect(200);
  for (const bad of [{}, { shareLikes: 'true' }, { discoverable: 1 }, { shareLikes: true, extra: 1 }, { discoverable: null }, [true]]) await as('put').send(bad).expect(400);
  await as('put').set('Content-Type', 'text/plain').send('shareLikes=true').expect(400);
  await as('put').set('Origin', 'https://evil.invalid').send({ shareLikes: true }).expect(403);
  await request(app).put('/api/social/settings').set('Origin', origin).send({ shareLikes: true }).expect(401);
  assert.deepEqual(calls, [['settings', me.id], ['update', me.id, { shareLikes: true }], ['update', me.id, { discoverable: true }], ['update', me.id, { shareLikes: false, discoverable: false }]]);
});
