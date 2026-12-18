import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import type { SessionService } from '../src/modules/auth/sessions.js';
import { parseCreate, parseListQuery, parseRole, parseUpdate } from '../src/modules/communities/contract.js';
import { CommunityError, type CommunityService } from '../src/modules/communities/service.js';

const origin = 'http://localhost:5173';
const token = 'd'.repeat(64);
const me = { id: '11111111-1111-4111-8111-111111111111', email: 'me@example.invalid', username: 'me_user', displayName: 'Me', createdAt: new Date() };
const sessions: SessionService = { login: async () => null, currentUser: async value => value === token ? me : null, logout: async () => {}, removeExpired: async () => ({ count: 0 }) };
const artistId = '6f3a2c1e-9b7d-4c5e-8a1f-2d3b4c5e6f71';
const detail = { slug: 'jazz-yerevan', name: 'Jazz Yerevan', description: '', type: 'USER' as const, target: null, memberCount: 1, createdAt: '2026-12-18T00:00:00.000Z', myRole: 'OWNER' as const, owner: { username: 'me_user', displayName: 'Me' } };

test('create input: slug, name, description and exactly the target the type needs', () => {
  assert.deepEqual(parseCreate({ slug: 'jazz-yerevan', name: '  Jazz Yerevan ', type: 'USER' }), { slug: 'jazz-yerevan', name: 'Jazz Yerevan', description: '', type: 'USER', artistId: null, genreId: null });
  assert.deepEqual(parseCreate({ slug: 'fans', name: 'Fans', description: 'Line one\r\nLine two ', type: 'ARTIST', artistId }), { slug: 'fans', name: 'Fans', description: 'Line one\nLine two', type: 'ARTIST', artistId, genreId: null });
  for (const bad of [
    null, [], 'text', {}, { slug: 'ok-slug', name: 'x', type: 'USER', extra: 1 },
    { slug: 'Bad', name: 'x', type: 'USER' }, { slug: 'a-', name: 'x', type: 'USER' }, { slug: 'a--b', name: 'x', type: 'USER' }, { slug: 'ab', name: 'x', type: 'USER' }, { slug: 'x'.repeat(61), name: 'x', type: 'USER' },
    { slug: 'ok-slug', name: '  ', type: 'USER' }, { slug: 'ok-slug', name: 'x'.repeat(81), type: 'USER' }, { slug: 'ok-slug', name: 'a\u0007b', type: 'USER' },
    { slug: 'ok-slug', name: 'x', description: 'x'.repeat(501), type: 'USER' }, { slug: 'ok-slug', name: 'x', description: 'tab\there', type: 'USER' },
    { slug: 'ok-slug', name: 'x', type: 'CLUB' }, { slug: 'ok-slug', name: 'x', type: 'USER', artistId },
    { slug: 'ok-slug', name: 'x', type: 'ARTIST' }, { slug: 'ok-slug', name: 'x', type: 'ARTIST', artistId: 'nope' }, { slug: 'ok-slug', name: 'x', type: 'GENRE', artistId },
  ]) assert.equal(parseCreate(bad), null, JSON.stringify(bad));
});
test('update, role and list query inputs', () => {
  assert.deepEqual(parseUpdate({ name: ' New ' }), { name: 'New' });
  assert.deepEqual(parseUpdate({ description: '' }), { description: '' });
  for (const bad of [{}, { slug: 'x' }, { name: '' }, null]) assert.equal(parseUpdate(bad), null);
  assert.equal(parseRole({ role: 'MODERATOR' }), 'MODERATOR');
  for (const bad of [{ role: 'OWNER' }, { role: 'MEMBER', x: 1 }, {}]) assert.equal(parseRole(bad), null);
  assert.deepEqual(parseListQuery({}), { q: null, type: null, mine: false, limit: 20 });
  assert.deepEqual(parseListQuery({ q: ' jazz ', type: 'GENRE', mine: 'true', limit: '5' }), { q: 'jazz', type: 'GENRE', mine: true, limit: 5 });
  for (const bad of [{ limit: '0' }, { limit: '51' }, { limit: '2.5' }, { type: 'CLUB' }, { mine: 'yes' }, { other: '1' }, { q: ['a', 'b'] }, { q: 'x'.repeat(81) }]) assert.equal(parseListQuery(bad), null, JSON.stringify(bad));
});

function setup(overrides: Partial<CommunityService> = {}) {
  const calls: unknown[][] = [];
  const record = (name: string) => async (...args: unknown[]) => { calls.push([name, ...args]); };
  const communities: CommunityService = {
    list: async (viewerId, query) => { calls.push(['list', viewerId, query]); return []; },
    get: async (viewerId, slug) => { calls.push(['get', viewerId, slug]); return detail; },
    members: async (viewerId, slug) => { calls.push(['members', viewerId, slug]); return []; },
    create: async (viewerId, input) => { calls.push(['create', viewerId, input]); return detail; },
    update: async (viewerId, slug, input) => { calls.push(['update', viewerId, slug, input]); return detail; },
    bans: async (viewerId, slug) => { calls.push(['bans', viewerId, slug]); return []; },
    remove: record('remove'), join: record('join'), leave: record('leave'), setRole: record('setRole'), transfer: record('transfer'), ban: record('ban'), unban: record('unban'),
    ...overrides,
  };
  const app = createApp({ checkDatabase: async () => {}, sessions, communities, allowedOrigins: [origin] });
  const as = (method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string) => request(app)[method](`/api/communities${path}`).set('Cookie', `musicsphere_session=${token}`).set('Origin', origin);
  return { app, calls, as };
}

test('every community route requires a session', async () => {
  const { app, calls } = setup();
  for (const [method, path] of [['get', ''], ['post', ''], ['get', '/jazz'], ['patch', '/jazz'], ['delete', '/jazz'], ['get', '/jazz/members'], ['put', '/jazz/membership'], ['delete', '/jazz/membership'], ['put', '/jazz/members/ani/role'], ['put', '/jazz/owner/ani'], ['get', '/jazz/bans'], ['put', '/jazz/bans/ani'], ['delete', '/jazz/bans/ani']] as const) {
    await request(app)[method](`/api/communities${path}`).set('Origin', origin).expect(401);
  }
  assert.deepEqual(calls, []);
});
test('the acting user always comes from the session', async () => {
  const { as, calls } = setup();
  await as('get', '?q=jazz&limit=5').expect(200);
  assert.equal((await as('post', '').send({ slug: 'jazz-yerevan', name: 'Jazz Yerevan', type: 'USER' }).expect(201)).body.community.slug, 'jazz-yerevan');
  await as('get', '/jazz-yerevan').expect(200);
  await as('patch', '/jazz-yerevan').send({ description: 'Hi' }).expect(200);
  await as('get', '/jazz-yerevan/members').expect(200);
  await as('put', '/jazz-yerevan/membership').expect(204);
  await as('delete', '/jazz-yerevan/membership').expect(204);
  await as('put', '/jazz-yerevan/members/ani/role').send({ role: 'MODERATOR' }).expect(204);
  await as('put', '/jazz-yerevan/owner/ani').expect(204);
  await as('get', '/jazz-yerevan/bans').expect(200);
  await as('put', '/jazz-yerevan/bans/ani').expect(204);
  await as('delete', '/jazz-yerevan/bans/ani').expect(204);
  await as('delete', '/jazz-yerevan').expect(204);
  assert.deepEqual(calls.map(call => [call[0], call[1]]), ['list', 'create', 'get', 'update', 'members', 'join', 'leave', 'setRole', 'transfer', 'bans', 'ban', 'unban', 'remove'].map(name => [name, me.id]));
  assert.deepEqual(calls[7], ['setRole', me.id, 'jazz-yerevan', 'ani', 'MODERATOR']);
  assert.deepEqual(calls[10], ['ban', me.id, 'jazz-yerevan', 'ani']);
});
test('bad origins, content types, addresses and bodies never reach the service', async () => {
  const { as, calls } = setup();
  await as('post', '').set('Origin', 'https://evil.invalid').send({ slug: 'abc', name: 'x', type: 'USER' }).expect(403);
  await as('put', '/jazz/membership').set('Origin', 'https://evil.invalid').expect(403);
  await as('put', '/jazz/bans/ani').set('Origin', 'https://evil.invalid').expect(403);
  await as('put', '/jazz/bans/Ani').expect(400);
  await as('post', '').set('Content-Type', 'text/plain').send('x').expect(415);
  await as('post', '').send({ slug: 'abc', name: 'x', type: 'ARTIST' }).expect(400);
  await as('post', '').set('Content-Type', 'application/json').send('{bad').expect(400);
  await as('post', '').send({ slug: 'abc', name: 'x', type: 'USER', description: 'x'.repeat(9000) }).expect(413);
  await as('get', '/Bad_Slug').expect(400);
  await as('put', '/jazz/members/Ani/role').send({ role: 'MEMBER' }).expect(400);
  await as('put', '/jazz/members/ani/role').send({ role: 'OWNER' }).expect(400);
  await as('get', '?limit=500').expect(400);
  assert.deepEqual(calls, []);
});
test('service errors map to safe status codes', async () => {
  const cases: [CommunityError['code'], number][] = [['NOT_FOUND', 404], ['FORBIDDEN', 403], ['SLUG_TAKEN', 409], ['TARGET_NOT_FOUND', 404], ['OWNER_MUST_TRANSFER', 409], ['NOT_MEMBER', 404], ['INVALID', 400], ['LIMIT', 409], ['BANNED', 403]];
  for (const [code, status] of cases) {
    const { as } = setup({ leave: async () => { throw new CommunityError(code, `msg ${code}`); } });
    assert.deepEqual((await as('delete', '/jazz/membership').expect(status)).body, { error: { code, message: `msg ${code}` } });
  }
  const { as } = setup({ get: async () => { throw new Error('secret detail'); } });
  assert.equal(JSON.stringify((await as('get', '/jazz').expect(500)).body).includes('secret'), false);
});
