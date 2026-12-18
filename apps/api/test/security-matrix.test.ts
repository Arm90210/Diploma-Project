// Step 2a.5: one table of every API route with its access rule, checked against the source so a
// new route cannot be added without being classified. For each route the test proves:
// - session routes answer 401 without a valid session cookie (missing, malformed, unknown);
// - every state-changing route answers 403 unless the Origin header is exactly a trusted origin
//   (CSRF: the session cookie is SameSite=Lax, and cross-site requests are refused by Origin);
// - routes that take a body accept only application/json, so an HTML form cannot submit one;
//   the one upload route takes multipart only and relies on the Origin check and SameSite cookie;
// - nothing rejected reaches a service, and no response grants cross-origin access (no CORS).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import request from 'supertest';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { mediaStorage } from '../src/modules/media/storage.js';
import type { SessionService } from '../src/modules/auth/sessions.js';

type Access = 'public' | 'session';
type Route = { file: string; method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; path: string; mount: string; access: Access; body?: 'json' | 'multipart' };
const r = (file: string, mount: string, access: Access, entries: [Route['method'], string, ('body' | 'multipart')?][]): Route[] =>
  entries.map(([method, path, body]) => ({ file, method, path, mount, access, body: body === 'body' ? 'json' : body }));

export const ROUTES: Route[] = [
  // Login and registration are reached without a session but still need a trusted origin.
  ...r('auth/router.ts', '/api/auth', 'public', [['POST', '/register', 'body'], ['POST', '/login', 'body'], ['POST', '/logout', 'body']]),
  ...r('auth/router.ts', '/api/auth', 'session', [['GET', '/me']]),
  ...r('users/router.ts', '/api/users', 'session', [['PATCH', '/me', 'body']]),
  ...r('catalog/router.ts', '/api/catalog', 'public', [['GET', '/tracks'], ['GET', '/tracks/:ref'], ['GET', '/genres']]),
  ...r('library/router.ts', '/api/library', 'session', [
    ['GET', '/'], ['PUT', '/likes/:trackId'], ['DELETE', '/likes/:trackId'], ['POST', '/playlists', 'body'], ['DELETE', '/playlists/:playlistId'], ['PATCH', '/playlists/:playlistId', 'body'],
    ['PUT', '/playlists/:playlistId/tracks/:trackId'], ['DELETE', '/playlists/:playlistId/tracks/:trackId'], ['POST', '/import', 'body']]),
  // Shared playlist pages: public; a session only lets an owner open their own private playlist.
  ...r('library/public-router.ts', '/api/playlists', 'public', [['GET', '/:playlistId']]),
  ...r('media/upload-router.ts', '/api/uploads', 'session', [['GET', '/tracks'], ['POST', '/tracks', 'multipart'], ['DELETE', '/tracks/:trackId']]),
  ...r('media/router.ts', '/api/media', 'public', [['GET', '/audio/:trackId'], ['GET', '/covers/:trackId']]), // uploaded files of catalog tracks
  ...r('reviews/router.ts', '/api/reviews', 'public', [['GET', '/tracks/:trackId']]), // a session only adds your own review
  ...r('reviews/router.ts', '/api/reviews', 'session', [['PUT', '/tracks/:trackId', 'body'], ['DELETE', '/tracks/:trackId']]),
  ...r('listening/router.ts', '/api/listening', 'session', [
    ['POST', '/sessions', 'body'], ['POST', '/sessions/:sessionId/heartbeats', 'body'], ['POST', '/sessions/:sessionId/end', 'body'], ['GET', '/history'], ['GET', '/stats']]),
  ...r('listening/router.ts', '/api/listening', 'public', [['GET', '/tracks/:trackId/stats']]), // a session only adds your own count
  ...r('analytics/router.ts', '/api/pulse', 'public', [['GET', '/'], ['GET', '/regions']]),
  // Synthetic community pulse is public; origin=REAL needs a session (tested in community-pulse.test.ts).
  ...r('analytics/community-router.ts', '/api/pulse/communities', 'public', [['GET', '/'], ['GET', '/:slug']]),
  ...r('location/router.ts', '/api/location', 'session', [['GET', '/'], ['PUT', '/', 'body'], ['DELETE', '/']]),
  ...r('recommend/router.ts', '/api/recommendations', 'session', [['GET', '/']]),
  ...r('discovery/router.ts', '/api/discovery', 'session', [['GET', '/communities']]),
  ...r('feed/router.ts', '/api/feed', 'session', [['GET', '/']]),
  ...r('social/router.ts', '/api/social', 'session', [
    ['GET', '/settings'], ['PUT', '/settings', 'body'], ['GET', '/me'], ['GET', '/users/:username'],
    ['PUT', '/follows/:username'], ['DELETE', '/follows/:username'], ['PUT', '/blocks/:username'], ['DELETE', '/blocks/:username']]),
  ...r('communities/router.ts', '/api/communities', 'session', [
    ['GET', '/'], ['POST', '/', 'body'], ['GET', '/:slug'], ['PATCH', '/:slug', 'body'], ['DELETE', '/:slug'], ['GET', '/:slug/members'],
    ['PUT', '/:slug/membership'], ['DELETE', '/:slug/membership'], ['PUT', '/:slug/members/:username/role', 'body'], ['PUT', '/:slug/owner/:username'],
    ['GET', '/:slug/bans'], ['PUT', '/:slug/bans/:username'], ['DELETE', '/:slug/bans/:username']]),
  ...r('posts/router.ts#byCommunity', '/api/communities/:slug/posts', 'session', [['GET', '/'], ['POST', '/', 'body']]),
  ...r('posts/router.ts#reportsByCommunity', '/api/communities/:slug/reports', 'session', [['GET', '/']]),
  ...r('posts/router.ts#postsRouter', '/api/posts', 'session', [
    ['GET', '/:id'], ['PATCH', '/:id', 'body'], ['DELETE', '/:id'], ['GET', '/:id/comments'], ['POST', '/:id/comments', 'body'],
    ['PUT', '/:id/reaction', 'body'], ['DELETE', '/:id/reaction'], ['POST', '/:id/report', 'body']]),
  ...r('posts/router.ts#commentsRouter', '/api/comments', 'session', [['PATCH', '/:id', 'body'], ['DELETE', '/:id'], ['POST', '/:id/report', 'body']]),
  ...r('posts/router.ts#reportsRouter', '/api/reports', 'session', [['PUT', '/:id', 'body']]),
];

const origin = 'http://localhost:5173';
const token = 'a'.repeat(64);
const user = { id: '11111111-1111-4111-8111-111111111111', email: 'u@example.invalid', username: 'u', displayName: 'U', createdAt: new Date() };
const SAMPLE: Record<string, string> = {
  slug: 'some-circle', username: 'someone', ref: 'study-0',
  trackId: '6f3a2c1e-9b7d-4c5e-8a1f-2d3b4c5e6f71', playlistId: '22222222-2222-4222-8222-222222222222',
  sessionId: '33333333-3333-4333-8333-333333333333', id: '44444444-4444-4444-8444-444444444444',
};
const url = (route: Route) => `${route.mount}${route.path === '/' ? '' : route.path}`.replace(/:(\w+)/g, (_, name: string) => SAMPLE[name]!);

/** Every service is a recorder: any call is logged and returns nothing useful. */
function setup() {
  const calls: string[] = [];
  const recorder = (name: string) => new Proxy({}, { get: (_target, key) => async () => { calls.push(`${name}.${String(key)}`); return {}; } });
  const sessions: SessionService = {
    login: async () => { calls.push('sessions.login'); return null; },
    logout: async () => { calls.push('sessions.logout'); },
    currentUser: async value => value === token ? user : null,   // reading the session is the check itself
    removeExpired: async () => ({ count: 0 }),
  };
  const services = Object.fromEntries(['catalog', 'library', 'listening', 'pulse', 'location', 'recommendations', 'social', 'communities', 'posts', 'feed', 'discovery', 'communityPulse', 'reviews', 'uploads'].map(name => [name, recorder(name)]));
  const app = createApp({
    checkDatabase: async () => {}, allowedOrigins: [origin], sessions,
    register: (async () => { calls.push('register'); return user; }) as never,
    updateProfile: async () => { calls.push('updateProfile'); return user; },
    ...(services as object),
    storage: mediaStorage(join(tmpdir(), 'musicsphere-matrix-not-created')), // never written: every request here is refused first
  });
  const send = (route: Route, headers: Record<string, string>, body?: string) => {
    let req = request(app)[route.method.toLowerCase() as 'get'](url(route));
    for (const [name, value] of Object.entries(headers)) req = req.set(name, value);
    return body === undefined ? req : req.send(body);
  };
  return { calls, send };
}
const cookie = { Cookie: `musicsphere_session=${token}` };
const json = { 'Content-Type': 'application/json' };

test('every route in the source is classified exactly once', () => {
  const root = new URL('../src/modules/', import.meta.url);
  const declared: string[] = [];
  for (const folder of readdirSync(root)) {
    for (const file of readdirSync(new URL(`${folder}/`, root)).filter(name => /router\.ts$/.test(name))) {
      const source = readFileSync(new URL(`${folder}/${file}`, root), 'utf8');
      for (const match of source.matchAll(/\b(\w+)\.(get|post|put|patch|delete)\('([^']*)'/g)) {
        if (match[1] === 'req') continue; // req.get('origin') reads a header
        // Files with several routers name the variable: posts/router.ts#commentsRouter.
        declared.push(`${folder}/${file}${match[1] === 'router' ? '' : `#${match[1]}`} ${match[2]!.toUpperCase()} ${match[3]}`);
      }
    }
  }
  const listed = ROUTES.map(route => `${route.file} ${route.method} ${route.path}`);
  assert.equal(new Set(listed).size, listed.length, 'a route is listed twice');
  assert.deepEqual([...declared].sort(), [...listed].sort());
  assert.equal(ROUTES.length, 78);
});

test('session routes refuse missing, malformed, unknown and duplicated session cookies', async () => {
  const { calls, send } = setup();
  const bad = [{}, { Cookie: 'musicsphere_session=not-hex' }, { Cookie: `musicsphere_session=${'b'.repeat(64)}` }, { Cookie: `musicsphere_session=${token}; musicsphere_session=${token}` }];
  for (const route of ROUTES.filter(route => route.access === 'session')) {
    for (const headers of bad) {
      const result = await send(route, { Origin: origin, ...json, ...headers }, route.method === 'GET' ? undefined : '{}');
      assert.equal(result.status, 401, `${route.method} ${url(route)} with ${JSON.stringify(headers)}`);
      assert.match(String(result.headers['set-cookie'] ?? ''), /musicsphere_session=;/, 'a rejected cookie is cleared');
    }
  }
  assert.deepEqual(calls, []);
});

test('state-changing routes refuse requests whose Origin is missing or not exactly trusted', async () => {
  const { calls, send } = setup();
  const origins = [undefined, 'null', 'https://evil.example', 'http://localhost:5173.evil.example', 'http://localhost:5174', `${origin}/`, 'http://127.0.0.1:5173'];
  const changing = ROUTES.filter(route => route.method !== 'GET');
  assert.ok(changing.length >= 40);
  for (const route of changing) {
    for (const value of origins) {
      const headers: Record<string, string> = { ...cookie, ...json, ...(value === undefined ? {} : { Origin: value }) };
      const result = await send(route, headers, '{}');
      assert.equal(result.status, 403, `${route.method} ${url(route)} from ${value}`);
      assert.equal(result.headers['access-control-allow-origin'], undefined);
    }
  }
  assert.deepEqual(calls, []);
});

test('routes that take a body accept only JSON, so a cross-site form cannot post one', async () => {
  const { calls, send } = setup();
  for (const route of ROUTES.filter(route => route.body === 'json')) {
    for (const type of ['application/x-www-form-urlencoded', 'text/plain', 'multipart/form-data; boundary=x']) {
      const result = await send(route, { ...cookie, Origin: origin, 'Content-Type': type }, 'displayName=x&title=x&body=x&email=a%40b.c&password=x');
      assert.ok([400, 415].includes(result.status), `${route.method} ${url(route)} as ${type}: ${result.status}`);
    }
  }
  assert.deepEqual(calls, []);
});

test('the upload route accepts only multipart: JSON, form-encoded and text bodies are refused', async () => {
  const { calls, send } = setup();
  const uploads = ROUTES.filter(route => route.body === 'multipart');
  assert.equal(uploads.length, 1);
  for (const route of uploads) {
    for (const type of ['application/json', 'application/x-www-form-urlencoded', 'text/plain']) {
      const result = await send(route, { ...cookie, Origin: origin, 'Content-Type': type }, '{"title":"x"}');
      assert.equal(result.status, 415, `${route.method} ${url(route)} as ${type}`);
    }
    // A malformed multipart body fails in the parser; only the read-only daily-limit check (made
    // before any body is read) touches the service.
    const malformed = await send(route, { ...cookie, Origin: origin, 'Content-Type': 'multipart/form-data; boundary=x' }, 'title=x');
    assert.equal(malformed.status, 400);
  }
  assert.deepEqual(calls.filter(call => call !== 'uploads.recentCount'), []);
});

test('no route grants cross-origin access: preflights are not approved', async () => {
  const { calls, send } = setup();
  for (const route of ROUTES.filter(route => route.method !== 'GET')) {
    const result = await send({ ...route, method: 'OPTIONS' as Route['method'] }, { Origin: 'https://evil.example', 'Access-Control-Request-Method': route.method, 'Access-Control-Request-Headers': 'content-type' });
    assert.equal(result.headers['access-control-allow-origin'], undefined, `OPTIONS ${url(route)}`);
    assert.equal(result.headers['access-control-allow-credentials'], undefined);
    assert.equal(result.headers['access-control-allow-methods'], undefined);
  }
  assert.deepEqual(calls, []);
});
