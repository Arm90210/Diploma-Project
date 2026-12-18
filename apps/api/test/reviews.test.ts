import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import type { SessionService } from '../src/modules/auth/sessions.js';
import { parseReview, summarize } from '../src/modules/reviews/contract.js';
import { ReviewError, type ReviewService } from '../src/modules/reviews/service.js';

const origin = 'http://localhost:5173';
const token = 'c'.repeat(64);
const me = { id: '11111111-1111-4111-8111-111111111111', email: 'me@example.invalid', username: 'me_user', displayName: 'Me', createdAt: new Date() };
const trackId = '6f3a2c1e-9b7d-4c5e-8a1f-2d3b4c5e6f71';
const sessions: SessionService = { login: async () => null, currentUser: async value => value === token ? me : null, logout: async () => {}, removeExpired: async () => ({ count: 0 }) };
const saved = { rating: 4, body: '', isPublic: false, createdAt: '2026-12-19T10:00:00.000Z', updatedAt: '2026-12-19T10:00:00.000Z' };

function setup(overrides: Partial<ReviewService> = {}) {
  const calls: unknown[][] = [];
  const reviews: ReviewService = {
    forTrack: async (viewerId, id) => { calls.push(['forTrack', viewerId, id]); return { summary: summarize([]), mine: null, reviews: [] }; },
    save: async (userId, id, input) => { calls.push(['save', userId, id, input]); return { ...saved, ...input }; },
    remove: async (userId, id) => { calls.push(['remove', userId, id]); },
    ...overrides,
  };
  const app = createApp({ checkDatabase: async () => {}, sessions, reviews, allowedOrigins: [origin] });
  const as = (method: 'get' | 'put' | 'delete') => request(app)[method](`/api/reviews/tracks/${trackId}`).set('Cookie', `musicsphere_session=${token}`).set('Origin', origin);
  return { app, calls, as };
}

test('a review is exactly { rating 1–5, isPublic, optional text up to 1000 characters }', () => {
  assert.deepEqual(parseReview({ rating: 5, isPublic: true }), { rating: 5, body: '', isPublic: true });
  assert.deepEqual(parseReview({ rating: 1, isPublic: false, body: '  Warm\r\nand slow  ' }), { rating: 1, body: 'Warm\nand slow', isPublic: false });
  assert.deepEqual(parseReview({ rating: 3, isPublic: false, body: '   ' }), { rating: 3, body: '', isPublic: false });
  assert.equal(parseReview({ rating: 3, isPublic: false, body: '🎷'.repeat(1000) })?.body.length, 2000); // counted in characters, not UTF-16 units
  for (const body of [null, [], {}, { rating: 4 }, { isPublic: true }, { rating: 0, isPublic: true }, { rating: 6, isPublic: true }, { rating: 4.5, isPublic: true },
    { rating: '4', isPublic: true }, { rating: 4, isPublic: 'true' }, { rating: 4, isPublic: true, body: 7 }, { rating: 4, isPublic: true, body: 'x'.repeat(1001) },
    { rating: 4, isPublic: true, body: 'bell\u0007' }, { rating: 4, isPublic: true, userId: me.id }, { rating: 4, isPublic: true, trackId }]) assert.equal(parseReview(body), null, JSON.stringify(body));
});

test('the summary is the mean of public ratings to one decimal, with a 1–5 distribution', () => {
  assert.deepEqual(summarize([]), { count: 0, average: null, distribution: [0, 0, 0, 0, 0] });
  assert.deepEqual(summarize([{ rating: 5, count: 2 }, { rating: 4, count: 1 }]), { count: 3, average: 4.7, distribution: [0, 0, 0, 1, 2] });
  assert.deepEqual(summarize([{ rating: 1, count: 1 }, { rating: 2, count: 1 }]), { count: 2, average: 1.5, distribution: [1, 1, 0, 0, 0] });
});

test('reading reviews is public; a session only identifies the viewer', async () => {
  const { app, calls } = setup();
  const guest = await request(app).get(`/api/reviews/tracks/${trackId}`).expect(200);
  assert.equal(guest.headers['cache-control'], 'no-store');
  await request(app).get(`/api/reviews/tracks/${trackId}`).set('Cookie', `musicsphere_session=${token}`).expect(200);
  await request(app).get(`/api/reviews/tracks/${trackId}`).set('Cookie', 'musicsphere_session=nope').expect(200);
  await request(app).get('/api/reviews/tracks/study-0').expect(400);
  await request(app).get(`/api/reviews/tracks/${trackId}?user=x`).expect(400);
  assert.deepEqual(calls, [['forTrack', null, trackId], ['forTrack', me.id, trackId], ['forTrack', null, trackId]]);
});

test('writing needs a session, a trusted Origin and a valid JSON body; the author comes from the session', async () => {
  const { app, as, calls } = setup();
  await request(app).put(`/api/reviews/tracks/${trackId}`).set('Origin', origin).send({ rating: 4, isPublic: true }).expect(401);
  await request(app).delete(`/api/reviews/tracks/${trackId}`).set('Origin', origin).expect(401);
  await as('put').set('Origin', 'https://evil.example').send({ rating: 4, isPublic: true }).expect(403);
  await as('delete').set('Origin', 'https://evil.example').expect(403);
  await as('put').set('Content-Type', 'text/plain').send('{"rating":4,"isPublic":true}').expect(415);
  await as('put').send({ rating: 4, isPublic: true, userId: '99999999-9999-4999-8999-999999999999' }).expect(400);
  await as('put').send({ rating: 9, isPublic: true }).expect(400);
  await as('put').set('Content-Type', 'application/json').send('{"rating":').expect(400);
  await as('put').send({ rating: 4, isPublic: true, body: 'x'.repeat(9000) }).expect(413);
  assert.deepEqual(calls, []);
  assert.deepEqual((await as('put').send({ rating: 4, isPublic: true, body: 'Lovely' }).expect(200)).body.review, { ...saved, rating: 4, isPublic: true, body: 'Lovely' });
  await as('delete').expect(204);
  assert.deepEqual(calls, [['save', me.id, trackId, { rating: 4, isPublic: true, body: 'Lovely' }], ['remove', me.id, trackId]]);
});

test('an unknown or synthetic track is 404; unexpected errors stay generic', async () => {
  const missing = setup({ forTrack: async () => { throw new ReviewError('NOT_FOUND', 'Track not found'); }, save: async () => { throw new ReviewError('NOT_FOUND', 'Track not found'); } });
  await request(missing.app).get(`/api/reviews/tracks/${trackId}`).expect(404);
  await missing.as('put').send({ rating: 4, isPublic: true }).expect(404);
  const broken = setup({ forTrack: async () => { throw new Error('database password in message'); } });
  const response = await request(broken.app).get(`/api/reviews/tracks/${trackId}`).expect(500);
  assert.ok(!JSON.stringify(response.body).includes('password'));
});
