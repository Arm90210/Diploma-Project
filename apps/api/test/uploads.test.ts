import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { createApp } from '../src/app.js';
import type { SessionService } from '../src/modules/auth/sessions.js';
import { parseRange, parseUploadFields, rightsStatement, RIGHTS_DECLARATION, uploadSlug } from '../src/modules/media/contract.js';
import { UploadError, type UploadService } from '../src/modules/media/service.js';
import { mediaStorage } from '../src/modules/media/storage.js';

const origin = 'http://localhost:5173';
const token = 'd'.repeat(64);
const me = { id: '11111111-1111-4111-8111-111111111111', email: 'me@example.invalid', username: 'me_user', displayName: 'Me', createdAt: new Date() };
const trackId = '6f3a2c1e-9b7d-4c5e-8a1f-2d3b4c5e6f71';
const sessions: SessionService = { login: async () => null, currentUser: async value => value === token ? me : null, logout: async () => {}, removeExpired: async () => ({ count: 0 }) };
const fields = { title: 'Night Walk', artist: 'Lia Moon', genres: ['Jazz', 'Ambient'], rights: RIGHTS_DECLARATION.version };

function setup(overrides: Partial<UploadService> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'musicsphere-media-'));
  const storage = mediaStorage(root);
  const calls: unknown[][] = [];
  const uploads: UploadService = {
    mine: async userId => { calls.push(['mine', userId]); return { genres: ['Jazz'], uploads: [] }; },
    recentCount: async () => 0,
    // Records what reached the service, including the received audio file's bytes.
    create: async (userId, upload) => { calls.push(['create', userId, upload.input, readFileSync(upload.audioTemp).toString(), upload.cover?.toString() ?? null]); return { track: { id: trackId } } as never; },
    remove: async (userId, id) => { calls.push(['remove', userId, id]); },
    audio: async () => null, cover: async () => null, sweep: async () => 0,
    ...overrides,
  };
  const app = createApp({ checkDatabase: async () => {}, sessions, uploads, storage, allowedOrigins: [origin] });
  const post = () => request(app).post('/api/uploads/tracks').set('Cookie', `musicsphere_session=${token}`).set('Origin', origin);
  const form = (req: request.Test, values: Record<string, string | string[]> = fields) => {
    for (const [name, value] of Object.entries(values)) for (const item of [value].flat()) req = req.field(name, item);
    return req;
  };
  const tmpFiles = () => readdirSync(join(root, 'tmp'));
  return { app, root, storage, calls, post, form, tmpFiles, ready: storage.ready(), done: () => rmSync(root, { recursive: true, force: true }) };
}

test('upload fields: title, artist, 1–3 genres, the current declaration version, an optional note', () => {
  assert.deepEqual(parseUploadFields({ title: ['  Night   Walk '], artist: ['Lia Moon'], genres: ['Jazz'], rights: ['1'], rightsNote: ['CC BY 4.0'] }),
    { ok: true, value: { title: 'Night Walk', artist: 'Lia Moon', genres: ['Jazz'], rightsNote: 'CC BY 4.0' } });
  const reason = (input: Record<string, string[]>) => { const result = parseUploadFields(input); return result.ok ? 'ok' : result.reason; };
  const base = { title: ['A'], artist: ['B'], genres: ['Jazz'], rights: ['1'] };
  assert.match(reason({ ...base, rights: [] }), /rights declaration/);
  assert.match(reason({ ...base, rights: ['0'] }), /rights declaration/);    // an older declaration text
  assert.match(reason({ ...base, title: [''] }), /title/);
  assert.match(reason({ ...base, title: ['x'.repeat(201)] }), /title/);
  assert.match(reason({ ...base, title: ['A', 'B'] }), /once/);
  assert.match(reason({ ...base, title: ['bell\u0007'] }), /title/);
  assert.match(reason({ ...base, artist: ['MusicSphere Studio'] }), /reserved/);
  assert.match(reason({ ...base, artist: ['music sphere'] }), /reserved/);
  assert.match(reason({ ...base, genres: [] }), /genres/);
  assert.match(reason({ ...base, genres: ['Jazz', 'Jazz'] }), /genres/);
  assert.match(reason({ ...base, genres: ['A', 'B', 'C', 'D'] }), /genres/);
  assert.match(reason({ ...base, rightsNote: ['x'.repeat(301)] }), /300/);
  assert.match(reason({ ...base, uploaderId: [me.id] }), /Unknown/);
});

test('slugs, rights statements and byte ranges', () => {
  assert.equal(uploadSlug('Café — Night Walk!', 'ab12cd34'), 'cafe-night-walk-ab12cd34');
  assert.equal(uploadSlug('Գիշեր', 'ab12cd34'), 'track-ab12cd34');   // non-Latin titles keep their title; the slug falls back
  assert.match(rightsStatement(new Date('2026-12-19T10:00:00Z'), 'CC BY'), /^Uploader declaration v1, accepted 2026-12-19T10:00:00.000Z: I made this recording.* Source or licence: CC BY$/);
  assert.deepEqual(parseRange('bytes=0-99', 1000), { start: 0, end: 99 });
  assert.deepEqual(parseRange('bytes=900-', 1000), { start: 900, end: 999 });
  assert.deepEqual(parseRange('bytes=-100', 1000), { start: 900, end: 999 });
  assert.deepEqual(parseRange('bytes=-5000', 1000), { start: 0, end: 999 });
  assert.deepEqual(parseRange('bytes=990-5000', 1000), { start: 990, end: 999 });
  assert.equal(parseRange('bytes=1000-', 1000), 'unsatisfiable');
  assert.equal(parseRange('bytes=-0', 1000), 'unsatisfiable');
  for (const header of [undefined, 'bytes=0-1,5-6', 'items=0-1', 'bytes=5-1', 'bytes=-', 'bytes=a-b']) assert.equal(parseRange(header, 1000), null, String(header));
});

test('upload requests need a session, a trusted Origin, multipart and a bounded size', async () => {
  const { app, post, calls, ready, done } = setup();
  await ready;
  try {
    await request(app).post('/api/uploads/tracks').set('Origin', origin).attach('audio', Buffer.from('x'), 'a.wav').expect(401);
    await request(app).get('/api/uploads/tracks').expect(401);
    await request(app).delete(`/api/uploads/tracks/${trackId}`).set('Origin', origin).expect(401);
    await post().set('Origin', 'https://evil.example').attach('audio', Buffer.from('x'), 'a.wav').expect(403);
    await post().send({ title: 'json' }).expect(415);
    await post().set('Content-Type', 'application/x-www-form-urlencoded').send('title=x').expect(415);
    await post().set('Content-Type', 'multipart/form-data; boundary=x').set('Content-Length', String(70 * 1024 * 1024)).send('--x--').expect(413);
    assert.deepEqual(calls, []);
  } finally { done(); }
});

test('a valid upload streams the audio to a temporary file, hands it to the service, then removes it', async () => {
  const { post, form, calls, tmpFiles, ready, done } = setup();
  await ready;
  try {
    const response = await form(post()).field('rightsNote', 'Mine').attach('audio', Buffer.from('RIFF-audio-bytes'), { filename: '../../etc/passwd.wav', contentType: 'audio/wav' }).attach('cover', Buffer.from('cover-bytes'), 'c.png').expect(201);
    assert.equal(response.body.upload.track.id, trackId);
    assert.deepEqual(calls, [['create', me.id, { title: 'Night Walk', artist: 'Lia Moon', genres: ['Jazz', 'Ambient'], rightsNote: 'Mine' }, 'RIFF-audio-bytes', 'cover-bytes']]);
    assert.deepEqual(tmpFiles(), [], 'the temporary file is gone, whatever the client called it');
  } finally { done(); }
});

test('malformed forms are refused and leave no temporary files', async () => {
  const { post, form, calls, tmpFiles, ready, done } = setup();
  await ready;
  try {
    const audio = Buffer.from('audio');
    await form(post()).expect(400);                                                          // no audio
    await form(post(), { ...fields, rights: [] }).attach('audio', audio, 'a.wav').expect(400); // declaration missing
    await form(post(), { ...fields, uploaderId: me.id }).attach('audio', audio, 'a.wav').expect(400);
    await form(post()).attach('audio', audio, 'a.wav').attach('audio', audio, 'b.wav').expect(400);
    await form(post()).attach('audio', audio, 'a.wav').attach('script', audio, 'x.js').expect(400);
    await form(post(), { ...fields, title: 'x'.repeat(2000) }).attach('audio', audio, 'a.wav').expect(400);
    await form(post()).attach('audio', audio, 'a.wav').attach('cover', Buffer.alloc(5 * 1024 * 1024 + 1), 'c.png').expect(413);
    await post().set('Content-Type', 'multipart/form-data; boundary=x').send('not a multipart body').expect(400);
    await post().set('Content-Type', 'multipart/form-data').send('--x\r\n').expect(400); // no boundary
    assert.deepEqual(calls, []);
    assert.deepEqual(tmpFiles(), []);
  } finally { done(); }
});

test('service outcomes map to 422, 409 and 429; one upload at a time per person; daily limit before reading', async () => {
  const invalid = setup({ create: async () => { throw new UploadError('INVALID_FILE', 'Upload a WAV, MP3 or FLAC file.'); } });
  await invalid.ready;
  try {
    const response = await invalid.form(invalid.post()).attach('audio', Buffer.from('x'), 'a.wav').expect(422);
    assert.deepEqual(response.body, { error: { code: 'INVALID_FILE', message: 'Upload a WAV, MP3 or FLAC file.' } });
    assert.deepEqual(invalid.tmpFiles(), []);
  } finally { invalid.done(); }

  const duplicate = setup({ create: async () => { throw new UploadError('DUPLICATE', 'You have already uploaded this audio file.'); } });
  await duplicate.ready;
  try { await duplicate.form(duplicate.post()).attach('audio', Buffer.from('x'), 'a.wav').expect(409); } finally { duplicate.done(); }

  let created = false;
  const limited = setup({ recentCount: async () => 10, create: async () => { created = true; return {} as never; } });
  await limited.ready;
  try {
    assert.match((await limited.form(limited.post()).attach('audio', Buffer.from('x'), 'a.wav').expect(429)).body.error.message, /10 tracks a day/);
    assert.equal(created, false);
  } finally { limited.done(); }

  let release!: () => void;
  const slow = setup({ create: () => new Promise(resolve => { release = () => resolve({ track: { id: trackId } } as never); }) });
  await slow.ready;
  try {
    const first = slow.form(slow.post()).attach('audio', Buffer.from('x'), 'a.wav').then(result => result);
    await new Promise(resolve => setTimeout(resolve, 150));
    const second = await slow.form(slow.post()).attach('audio', Buffer.from('y'), 'b.wav');
    assert.equal(second.status, 429);
    assert.match(second.body.error.message, /still in progress/);
    release();
    assert.equal((await first).status, 201);
  } finally { slow.done(); }
});

test('your uploads and deleting one: the owner comes from the session; a bad ID is 400, someone else’s is 404', async () => {
  const { app, calls, ready, done } = setup();
  await ready;
  try {
    const as = (method: 'get' | 'delete', path: string) => request(app)[method](`/api/uploads${path}`).set('Cookie', `musicsphere_session=${token}`).set('Origin', origin);
    assert.deepEqual((await as('get', '/tracks').expect(200)).body, { genres: ['Jazz'], uploads: [] });
    await as('delete', '/tracks/not-a-uuid').expect(400);
    await as('delete', `/tracks/${trackId}`).expect(204);
    assert.deepEqual(calls, [['mine', me.id], ['remove', me.id, trackId]]);
  } finally { done(); }
  const other = setup({ remove: async () => { throw new UploadError('NOT_FOUND', 'Upload not found'); } });
  await other.ready;
  try { await request(other.app).delete(`/api/uploads/tracks/${trackId}`).set('Cookie', `musicsphere_session=${token}`).set('Origin', origin).expect(404); } finally { other.done(); }
});

test('streaming: whole file, single ranges, 416, If-Range, ETag and HEAD; covers have no ranges; unknown is 404', async () => {
  const bytes = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256));
  const audioKey = 'uploads/audio/11111111-2222-4333-8444-555555555555.mp3';
  const coverKey = 'uploads/covers/11111111-2222-4333-8444-666666666666.png';
  const { app, root, ready, done } = setup({
    audio: async id => id === trackId ? { key: audioKey, mime: 'audio/mpeg', bytes: 1000, etag: 'abc' } : null,
    cover: async id => id === trackId ? { key: coverKey, mime: 'image/png', bytes: 0, etag: null } : null,
  });
  await ready;
  try {
    writeFileSync(join(root, audioKey), bytes);
    writeFileSync(join(root, coverKey), Buffer.from('png-bytes'));
    const get = (path: string) => request(app).get(`/api/media${path}`).buffer(true).parse((res, callback) => { const chunks: Buffer[] = []; res.on('data', (c: Buffer) => chunks.push(c)); res.on('end', () => callback(null, Buffer.concat(chunks))); });
    const whole = await get(`/audio/${trackId}`).expect(200);
    assert.deepEqual([whole.headers['content-type'], whole.headers['accept-ranges'], whole.headers['content-length'], whole.headers['etag'], whole.headers['cache-control']], ['audio/mpeg', 'bytes', '1000', '"abc"', 'no-cache']);
    assert.ok((whole.body as Buffer).equals(bytes));
    const part = await get(`/audio/${trackId}`).set('Range', 'bytes=100-199').expect(206);
    assert.equal(part.headers['content-range'], 'bytes 100-199/1000');
    assert.ok((part.body as Buffer).equals(bytes.subarray(100, 200)));
    const tail = await get(`/audio/${trackId}`).set('Range', 'bytes=-10').expect(206);
    assert.ok((tail.body as Buffer).equals(bytes.subarray(990)));
    const open = await get(`/audio/${trackId}`).set('Range', 'bytes=995-').expect(206);
    assert.equal(open.headers['content-range'], 'bytes 995-999/1000');
    assert.equal((await get(`/audio/${trackId}`).set('Range', 'bytes=1000-').expect(416)).headers['content-range'], 'bytes */1000');
    assert.equal((await get(`/audio/${trackId}`).set('Range', 'bytes=0-1,5-6').expect(200)).headers['content-length'], '1000');
    await get(`/audio/${trackId}`).set('Range', 'bytes=0-9').set('If-Range', '"stale"').expect(200);
    await get(`/audio/${trackId}`).set('Range', 'bytes=0-9').set('If-Range', '"abc"').expect(206);
    await get(`/audio/${trackId}`).set('If-None-Match', '"abc"').expect(304);
    const head = await request(app).head(`/api/media/audio/${trackId}`).expect(200);
    assert.equal(head.headers['content-length'], '1000');
    const cover = await get(`/covers/${trackId}`).set('Range', 'bytes=0-1').expect(200);
    assert.deepEqual([cover.headers['content-type'], cover.headers['accept-ranges'], (cover.body as Buffer).toString()], ['image/png', undefined, 'png-bytes']);
    await get('/audio/6f3a2c1e-9b7d-4c5e-8a1f-2d3b4c5e6f72').expect(404);
    await get('/audio/../../etc/passwd').expect(404);
    await get('/audio/study-0').expect(404);
    await get(`/audio/${trackId}?download=1`).expect(404);
    rmSync(join(root, audioKey));
    await get(`/audio/${trackId}`).expect(404);   // a row whose file is gone is not served
  } finally { done(); }
});

test('storage sweep removes old temporary and unreferenced files only', async () => {
  const { storage, root, ready, done } = setup();
  await ready;
  try {
    const keep = 'uploads/audio/11111111-2222-4333-8444-555555555555.wav', orphan = 'uploads/covers/11111111-2222-4333-8444-666666666666.png';
    writeFileSync(join(root, keep), 'a'); writeFileSync(join(root, orphan), 'b'); writeFileSync(storage.tempPath(), 'c');
    writeFileSync(join(root, 'uploads/audio/notes.txt'), 'not a storage key');
    assert.equal(await storage.sweep(async () => new Set([keep]), 60 * 60 * 1000), 0, 'new files are left alone');
    // An explicit later "now": a file's mtime has sub-millisecond precision and can be a fraction of a
    // millisecond ahead of Date.now() right after writing, which made this check flaky.
    assert.equal(await storage.sweep(async keys => new Set(keys.filter(key => key === keep)), 0, Date.now() + 1000), 2);
    assert.deepEqual([readdirSync(join(root, 'uploads/audio')).sort(), readdirSync(join(root, 'uploads/covers')), readdirSync(join(root, 'tmp'))], [[keep.split('/')[2]!, 'notes.txt'].sort(), [], []]);
    assert.throws(() => storage.path('uploads/audio/../../secret.wav'), /Invalid storage key/);
  } finally { done(); }
});
