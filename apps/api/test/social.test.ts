import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import type { SessionService } from '../src/modules/auth/sessions.js';
import { SocialError, type SocialService } from '../src/modules/social/service.js';

const origin = 'http://localhost:5173';
const token = 'c'.repeat(64);
const me = { id: '11111111-1111-4111-8111-111111111111', email: 'me@example.invalid', username: 'me_user', displayName: 'Me', createdAt: new Date() };
const sessions: SessionService = { login: async () => null, currentUser: async value => value === token ? me : null, logout: async () => {}, removeExpired: async () => ({ count: 0 }) };
const profile = { username: 'ani', displayName: 'Ani', joinedAt: '2026-12-01T00:00:00.000Z', followerCount: 1, followingCount: 0, relationship: { self: false, following: true, followedBy: false, friends: false, blocking: false }, playlists: [] };

function setup(overrides: Partial<SocialService> = {}) {
  const calls: unknown[][] = [];
  const record = (name: string) => async (...args: unknown[]) => { calls.push([name, ...args]); };
  const social: SocialService = {
    overview: async viewerId => { calls.push(['overview', viewerId]); return { following: [], followers: [], friends: [], blocked: [] }; },
    profile: async (viewerId, username) => { calls.push(['profile', viewerId, username]); return profile; },
    follow: record('follow'), unfollow: record('unfollow'), block: record('block'), unblock: record('unblock'),
    settings: async viewerId => { calls.push(['settings', viewerId]); return { shareLikes: false, discoverable: false }; },
    updateSettings: async (viewerId, input) => { calls.push(['updateSettings', viewerId, input]); return { shareLikes: false, discoverable: false, ...input }; },
    ...overrides,
  };
  const app = createApp({ checkDatabase: async () => {}, sessions, social, allowedOrigins: [origin] });
  const as = (method: 'get' | 'put' | 'delete', path: string) => request(app)[method](`/api/social${path}`).set('Cookie', `musicsphere_session=${token}`).set('Origin', origin);
  return { app, calls, as };
}

test('every social route requires a session', async () => {
  const { app, calls } = setup();
  for (const [method, path] of [['get', '/me'], ['get', '/users/ani'], ['put', '/follows/ani'], ['delete', '/follows/ani'], ['put', '/blocks/ani'], ['delete', '/blocks/ani']] as const) {
    await request(app)[method](`/api/social${path}`).set('Origin', origin).expect(401);
  }
  assert.deepEqual(calls, []);
});
test('the acting user always comes from the session', async () => {
  const { as, calls } = setup();
  assert.deepEqual((await as('get', '/me').expect(200)).body, { social: { following: [], followers: [], friends: [], blocked: [] } });
  assert.deepEqual((await as('get', '/users/ani').expect(200)).body, { profile });
  await as('put', '/follows/ani').expect(204);
  await as('delete', '/follows/ani').expect(204);
  await as('put', '/blocks/ani').expect(204);
  await as('delete', '/blocks/ani').expect(204);
  assert.deepEqual(calls, [['overview', me.id], ['profile', me.id, 'ani'], ['follow', me.id, 'ani'], ['unfollow', me.id, 'ani'], ['block', me.id, 'ani'], ['unblock', me.id, 'ani']]);
});
test('mutations reject untrusted origins and malformed usernames before the service', async () => {
  const { as, calls } = setup();
  await as('put', '/follows/ani').set('Origin', 'https://evil.invalid').expect(403);
  await as('put', '/blocks/ani').set('Origin', 'https://evil.invalid').expect(403);
  await as('put', '/follows/Ani').expect(400);
  await as('put', '/follows/a').expect(400);
  await as('get', `/users/${'x'.repeat(41)}`).expect(400);
  await as('delete', '/blocks/bad-name').expect(400);
  assert.deepEqual(calls, []);
});
test('service errors map to safe status codes', async () => {
  const cases: [SocialError, number][] = [
    [new SocialError('NOT_FOUND', 'User not found'), 404], [new SocialError('SELF', 'You cannot follow yourself'), 400],
    [new SocialError('BLOCKED', 'Unblock first'), 409], [new SocialError('LIMIT', 'Too many'), 409],
  ];
  for (const [error, status] of cases) {
    const { as } = setup({ follow: async () => { throw error; } });
    const body = (await as('put', '/follows/ani').expect(status)).body;
    assert.deepEqual(body, { error: { code: error.code, message: error.message } });
  }
  const { as } = setup({ profile: async () => { throw new Error('database detail'); } });
  const body = (await as('get', '/users/ani').expect(500)).body;
  assert.equal(JSON.stringify(body).includes('database detail'), false);
});
