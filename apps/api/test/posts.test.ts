import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import type { SessionService } from '../src/modules/auth/sessions.js';
import { parseCommentCreate, parseCommentUpdate, parsePostCreate, parsePostListQuery, parsePostUpdate, parseReaction, parseReport, parseReportQuery, parseResolve } from '../src/modules/posts/contract.js';
import { PostError, type PostService } from '../src/modules/posts/service.js';

const origin = 'http://localhost:5173';
const token = 'e'.repeat(64);
const me = { id: '11111111-1111-4111-8111-111111111111', email: 'me@example.invalid', username: 'me_user', displayName: 'Me', createdAt: new Date() };
const sessions: SessionService = { login: async () => null, currentUser: async value => value === token ? me : null, logout: async () => {}, removeExpired: async () => ({ count: 0 }) };
const postId = '6f3a2c1e-9b7d-4c5e-8a1f-2d3b4c5e6f71';
const commentId = '7a3a2c1e-9b7d-4c5e-8a1f-2d3b4c5e6f72';
const post = { id: postId, community: { slug: 'jazz', name: 'Jazz' }, author: { username: 'me_user', displayName: 'Me' }, body: 'Hi', track: null, createdAt: '2026-12-18T00:00:00.000Z', editedAt: null, commentCount: 0, reactions: { LIKE: 0, LOVE: 0, FIRE: 0, WOW: 0 }, myReaction: null, mine: true };
const reportId = '8b3a2c1e-9b7d-4c5e-8a1f-2d3b4c5e6f73';
const comment = { id: commentId, author: { username: 'me_user', displayName: 'Me' }, body: 'Yes', deleted: false, removed: false, createdAt: '2026-12-18T00:00:00.000Z', editedAt: null, mine: true };

test('post input: trimmed text with line breaks, optional track slug, nothing else', () => {
  assert.deepEqual(parsePostCreate({ body: '  Listen\r\nto this ' }), { body: 'Listen\nto this', trackSlug: null });
  assert.deepEqual(parsePostCreate({ body: 'x', trackSlug: 'study-0' }), { body: 'x', trackSlug: 'study-0' });
  assert.deepEqual(parsePostCreate({ body: 'é'.repeat(2000) })?.body.length, 2000);
  for (const bad of [null, [], 'x', {}, { body: '   ' }, { body: 'x'.repeat(2001) }, { body: 'tab\there' }, { body: 'x', extra: 1 }, { body: 'x', trackSlug: 'Bad Slug' }, { body: 'x', trackSlug: 5 }, { body: 7 }]) assert.equal(parsePostCreate(bad), null, JSON.stringify(bad));
  assert.deepEqual(parsePostUpdate({ trackSlug: null }), { trackSlug: null });
  assert.deepEqual(parsePostUpdate({ body: ' New ' }), { body: 'New' });
  for (const bad of [{}, { body: '' }, { slug: 'x' }, { trackSlug: 'A' }]) assert.equal(parsePostUpdate(bad), null, JSON.stringify(bad));
});
test('report, report query and resolve inputs', () => {
  assert.deepEqual(parseReport({ reason: 'HATE' }), { reason: 'HATE', note: '' });
  assert.deepEqual(parseReport({ reason: 'OTHER', note: '' }), { reason: 'OTHER', note: '' });
  assert.deepEqual(parseReport({ reason: 'SPAM', note: ' Ads\r\nagain ' }), { reason: 'SPAM', note: 'Ads\nagain' });
  for (const bad of [{}, { reason: 'spam' }, { reason: 'SPAM', note: 'x'.repeat(301) }, { reason: 'SPAM', note: 5 }, { reason: 'SPAM', extra: 1 }]) assert.equal(parseReport(bad), null, JSON.stringify(bad));
  assert.deepEqual(parseReportQuery({}), { status: 'OPEN', limit: 50 });
  for (const bad of [{ status: 'open' }, { limit: '101' }, { limit: '0' }, { other: 'x' }]) assert.equal(parseReportQuery(bad), null, JSON.stringify(bad));
  assert.equal(parseResolve({ action: 'REMOVE' }), 'REMOVE');
  for (const bad of [{}, { action: 'remove' }, { action: 'DISMISS', x: 1 }]) assert.equal(parseResolve(bad), null);
});
test('comment, reaction and list inputs', () => {
  assert.deepEqual(parseCommentCreate({ body: 'Nice' }), { body: 'Nice', parentId: null });
  assert.deepEqual(parseCommentCreate({ body: 'Nice', parentId: commentId }), { body: 'Nice', parentId: commentId });
  for (const bad of [{ body: '' }, { body: 'x'.repeat(1001) }, { body: 'x', parentId: 'nope' }, { body: 'x', other: 1 }]) assert.equal(parseCommentCreate(bad), null, JSON.stringify(bad));
  assert.equal(parseCommentUpdate({ body: ' ok ' }), 'ok');
  for (const bad of [{}, { body: 'x', parentId: commentId }, { body: ' ' }]) assert.equal(parseCommentUpdate(bad), null);
  assert.equal(parseReaction({ type: 'FIRE' }), 'FIRE');
  for (const bad of [{ type: 'fire' }, { type: 'ANGRY' }, { type: 'LIKE', x: 1 }, {}]) assert.equal(parseReaction(bad), null);
  assert.deepEqual(parsePostListQuery({}), { limit: 20, before: null });
  assert.deepEqual(parsePostListQuery({ limit: '5', before: postId }), { limit: 5, before: postId });
  for (const bad of [{ limit: '0' }, { limit: '51' }, { limit: '2.5' }, { before: 'x' }, { other: '1' }, { limit: ['1', '2'] }]) assert.equal(parsePostListQuery(bad), null, JSON.stringify(bad));
});

function setup(overrides: Partial<PostService> = {}) {
  const calls: unknown[][] = [];
  const record = (name: string) => async (...args: unknown[]) => { calls.push([name, ...args]); };
  const posts: PostService = {
    list: async (...args) => { calls.push(['list', ...args]); return []; },
    get: async (...args) => { calls.push(['get', ...args]); return post; },
    create: async (...args) => { calls.push(['create', ...args]); return post; },
    update: async (...args) => { calls.push(['update', ...args]); return post; },
    comments: async (...args) => { calls.push(['comments', ...args]); return []; },
    comment: async (...args) => { calls.push(['comment', ...args]); return comment; },
    editComment: async (...args) => { calls.push(['editComment', ...args]); return comment; },
    reports: async (...args) => { calls.push(['reports', ...args]); return []; },
    remove: record('remove'), removeComment: record('removeComment'), react: record('react'), unreact: record('unreact'), report: record('report'), resolve: record('resolve'),
    ...overrides,
  };
  const app = createApp({ checkDatabase: async () => {}, sessions, posts, allowedOrigins: [origin] });
  const as = (method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string) => request(app)[method](`/api${path}`).set('Cookie', `musicsphere_session=${token}`).set('Origin', origin);
  return { app, calls, as };
}
const routes = [['get', '/communities/jazz/posts'], ['post', '/communities/jazz/posts'], ['get', `/posts/${postId}`], ['patch', `/posts/${postId}`], ['delete', `/posts/${postId}`], ['get', `/posts/${postId}/comments`], ['post', `/posts/${postId}/comments`], ['put', `/posts/${postId}/reaction`], ['delete', `/posts/${postId}/reaction`], ['patch', `/comments/${commentId}`], ['delete', `/comments/${commentId}`], ['post', `/posts/${postId}/report`], ['post', `/comments/${commentId}/report`], ['get', '/communities/jazz/reports'], ['put', `/reports/${reportId}`]] as const;

test('every post route requires a session', async () => {
  const { app, calls } = setup();
  for (const [method, path] of routes) await request(app)[method](`/api${path}`).set('Origin', origin).expect(401);
  assert.deepEqual(calls, []);
});
test('the acting user always comes from the session', async () => {
  const { as, calls } = setup();
  await as('get', `/communities/jazz/posts?limit=5&before=${postId}`).expect(200);
  assert.equal((await as('post', '/communities/jazz/posts').send({ body: 'Hi', trackSlug: 'study-0' }).expect(201)).body.post.id, postId);
  await as('get', `/posts/${postId}`).expect(200);
  await as('patch', `/posts/${postId}`).send({ body: 'Edited' }).expect(200);
  await as('get', `/posts/${postId}/comments`).expect(200);
  assert.equal((await as('post', `/posts/${postId}/comments`).send({ body: 'Yes', parentId: commentId }).expect(201)).body.comment.id, commentId);
  await as('put', `/posts/${postId}/reaction`).send({ type: 'LOVE' }).expect(204);
  await as('delete', `/posts/${postId}/reaction`).expect(204);
  await as('patch', `/comments/${commentId}`).send({ body: 'Edited' }).expect(200);
  await as('delete', `/comments/${commentId}`).expect(204);
  await as('delete', `/posts/${postId}`).expect(204);
  await as('post', `/posts/${postId}/report`).send({ reason: 'SPAM' }).expect(204);
  await as('post', `/comments/${commentId}/report`).send({ reason: 'OTHER', note: ' Rude ' }).expect(204);
  await as('get', '/communities/jazz/reports?status=RESOLVED&limit=10').expect(200);
  await as('put', `/reports/${reportId}`).send({ action: 'DISMISS' }).expect(204);
  assert.deepEqual(calls.map(call => [call[0], call[1]]), ['list', 'create', 'get', 'update', 'comments', 'comment', 'react', 'unreact', 'editComment', 'removeComment', 'remove', 'report', 'report', 'reports', 'resolve'].map(name => [name, me.id]));
  assert.deepEqual(calls[0], ['list', me.id, 'jazz', { limit: 5, before: postId }]);
  assert.deepEqual(calls[1], ['create', me.id, 'jazz', { body: 'Hi', trackSlug: 'study-0' }]);
  assert.deepEqual(calls[5], ['comment', me.id, postId, { body: 'Yes', parentId: commentId }]);
  assert.deepEqual(calls[6], ['react', me.id, postId, 'LOVE']);
  assert.deepEqual(calls[11], ['report', me.id, { kind: 'POST', id: postId }, { reason: 'SPAM', note: '' }]);
  assert.deepEqual(calls[12], ['report', me.id, { kind: 'COMMENT', id: commentId }, { reason: 'OTHER', note: 'Rude' }]);
  assert.deepEqual(calls[13], ['reports', me.id, 'jazz', { status: 'RESOLVED', limit: 10 }]);
  assert.deepEqual(calls[14], ['resolve', me.id, reportId, 'DISMISS']);
});
test('bad origins, content types, ids and bodies never reach the service', async () => {
  const { as, calls } = setup();
  for (const [method, path] of routes.filter(([method]) => method !== 'get')) await as(method, path).set('Origin', 'https://evil.invalid').send({ body: 'x' }).expect(403);
  await as('post', '/communities/jazz/posts').set('Content-Type', 'text/plain').send('x').expect(415);
  await as('post', '/communities/jazz/posts').set('Content-Type', 'application/json').send('{bad').expect(400);
  await as('post', '/communities/jazz/posts').send({ body: 'x'.repeat(17000) }).expect(413);
  await as('post', '/communities/jazz/posts').send({ body: '' }).expect(400);
  await as('get', '/communities/Bad_Slug/posts').expect(400);
  await as('get', '/communities/jazz/posts?limit=500').expect(400);
  await as('get', '/posts/not-a-uuid').expect(400);
  await as('delete', '/comments/not-a-uuid').expect(400);
  await as('post', `/posts/${postId}/comments`).send({ body: 'x', parentId: 'nope' }).expect(400);
  await as('put', `/posts/${postId}/reaction`).send({ type: 'ANGRY' }).expect(400);
  await as('post', `/posts/${postId}/report`).send({ reason: 'RUDE' }).expect(400);
  await as('get', '/communities/jazz/reports?status=ALL').expect(400);
  await as('put', `/reports/${reportId}`).send({ action: 'BAN' }).expect(400);
  await as('put', '/reports/nope').send({ action: 'DISMISS' }).expect(400);
  assert.deepEqual(calls, []);
});
test('service errors map to safe status codes', async () => {
  const cases: [PostError['code'], number][] = [['NOT_FOUND', 404], ['MEMBERS_ONLY', 403], ['FORBIDDEN', 403], ['TRACK_NOT_FOUND', 404], ['INVALID', 400], ['LIMIT', 409], ['RATE_LIMITED', 429], ['RESOLVED', 409]];
  for (const [code, status] of cases) {
    const { as } = setup({ react: async () => { throw new PostError(code, `msg ${code}`); } });
    assert.deepEqual((await as('put', `/posts/${postId}/reaction`).send({ type: 'LIKE' }).expect(status)).body, { error: { code, message: `msg ${code}` } });
  }
  const { as } = setup({ get: async () => { throw new Error('secret detail'); } });
  assert.equal(JSON.stringify((await as('get', `/posts/${postId}`).expect(500)).body).includes('secret'), false);
});
