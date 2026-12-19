// Step 2b.5: permitted audio from real encoders through the live API, the byte ranges a player
// asks for while seeking, and uploads that fail part-way (dropped connections, oversized parts,
// storage errors), which must leave no files behind and free the person's upload slot.
import 'dotenv/config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { db } from '../dist/db.js';
import { createApp } from '../dist/app.js';
import { sessionService, tokenDigest } from '../dist/modules/auth/sessions.js';
import { catalogService } from '../dist/modules/catalog/service.js';
import { seedDemoCatalog } from '../dist/modules/catalog/seed.js';
import { uploadService } from '../dist/modules/media/service.js';
import { mediaStorage } from '../dist/modules/media/storage.js';

const fixture = name => readFileSync(new URL(`./fixtures/media/${name}`, import.meta.url));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const origin = 'http://localhost:5173';

/** A mono 8 kHz PCM WAV; `seed` changes the samples so each file is distinct. */
function wav(seed = 1, seconds = 6) {
  const data = Buffer.alloc(seconds * 8000 * 2);
  for (let i = 0; i < data.length; i += 2) data.writeInt16LE(Math.round(Math.sin((i / 2) * seed / 40) * 9000), i);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'latin1'); header.writeUInt32LE(36 + data.length, 4); header.write('WAVEfmt ', 8, 'latin1');
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22); header.writeUInt32LE(8000, 24);
  header.writeUInt32LE(16000, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write('data', 36, 'latin1'); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/** A live API on a real port with its own storage folder; `close` removes everything it made. */
async function liveApi() {
  const root = mkdtempSync(join(tmpdir(), 'musicsphere-media-'));
  const ids = [];
  await seedDemoCatalog(db);
  const storage = mediaStorage(root);
  await storage.ready();
  const uploads = uploadService(db, storage);
  const app = createApp({ checkDatabase: async () => {}, sessions: sessionService(db), catalog: catalogService(db), uploads, storage, allowedOrigins: [origin] });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  const account = async () => {
    const user = await db.user.create({ data: { email: `${randomUUID()}@example.invalid`, username: `media_${randomUUID().slice(0, 8)}`, displayName: 'Media test', passwordHash: 'not-a-login-hash' } });
    ids.push(user.id);
    const token = randomBytes(32).toString('hex');
    await db.session.create({ data: { userId: user.id, tokenHash: tokenDigest(token), expiresAt: new Date(Date.now() + 3600_000) } });
    return { user, token, as: (method, path) => request(app)[method](path).set('Cookie', `musicsphere_session=${token}`).set('Origin', origin) };
  };
  const files = kind => readdirSync(join(root, kind === 'tmp' ? 'tmp' : `uploads/${kind}`));
  const close = async () => {
    server.closeAllConnections();
    server.close();
    const tracks = await db.track.findMany({ where: { uploaderId: { in: ids } }, select: { id: true, artistId: true } });
    await db.track.deleteMany({ where: { id: { in: tracks.map(track => track.id) } } });
    await db.artist.deleteMany({ where: { id: { in: tracks.map(track => track.artistId) }, tracks: { none: {} } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    rmSync(root, { recursive: true, force: true });
  };
  return { app, port, root, storage, uploads, account, files, close };
}

const binary = (res, callback) => { const chunks = []; res.on('data', chunk => chunks.push(chunk)); res.on('end', () => callback(null, Buffer.concat(chunks))); };

test('permitted MP3 and FLAC uploads are stored as sent, cleaned covers are served, and seeking gets exact byte ranges', async () => {
  const api = await liveApi();
  try {
    const ana = await api.account();
    const upload = (audio, filename, cover, coverName) => {
      const req = ana.as('post', '/api/uploads/tracks').field('title', `Tone ${filename}`).field('artist', 'Fixture Tones').field('genres', 'Ambient').field('rights', '1').attach('audio', audio, filename);
      return cover ? req.attach('cover', cover, coverName) : req;
    };
    // The JPEG cover carries an EXIF block with a location, as phone photos do.
    const jpeg = fixture('cover.jpg');
    const exif = Buffer.from('Exif\0\0GPSLatitude 40.1792N GPSLongitude 44.4991E');
    const located = Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xe1, (exif.length + 2) >> 8, (exif.length + 2) & 0xff]), exif, jpeg.subarray(2)]);
    const mp3 = fixture('tone.mp3'), flac = fixture('tone.flac');
    const fromMp3 = (await upload(mp3, 'tone.mp3', located, 'holiday.jpg').expect(201)).body.upload;
    const fromFlac = (await upload(flac, 'tone.flac', fixture('cover.webp'), 'c.webp').expect(201)).body.upload;
    assert.deepEqual([fromMp3.track.durationMs, fromMp3.audio, fromMp3.cover], [6084, { format: 'mp3', bytes: mp3.length }, { format: 'jpeg' }], 'length decoded from the MP3 frames');
    assert.deepEqual([fromFlac.track.durationMs, fromFlac.audio, fromFlac.cover], [6000, { format: 'flac', bytes: flac.length }, { format: 'webp' }]);

    // The audio is served byte for byte, with its own type and an ETag from its SHA-256.
    for (const [item, bytes, type] of [[fromMp3, mp3, 'audio/mpeg'], [fromFlac, flac, 'audio/flac']]) {
      const whole = await request(api.app).get(item.track.audioUrl).buffer(true).parse(binary).expect(200);
      assert.equal(whole.headers['content-type'], type);
      assert.equal(whole.headers.etag, `"${createHash('sha256').update(bytes).digest('hex')}"`);
      assert.ok(whole.body.equals(bytes));
    }
    const cover = await request(api.app).get(fromMp3.track.coverUrl).buffer(true).parse(binary).expect(200);
    assert.equal(cover.headers['content-type'], 'image/jpeg');
    assert.ok(!cover.body.includes('GPSLatitude'), 'the location is not stored or served');
    assert.deepEqual([cover.body.subarray(0, 2), cover.body.subarray(-2)].map(part => part.toString('hex')), ['ffd8', 'ffd9'], 'still a complete JPEG');

    // Seeking, as an <audio> element asks for it.
    const size = mp3.length, url = fromMp3.track.audioUrl, etag = `"${createHash('sha256').update(mp3).digest('hex')}"`;
    const range = header => request(api.app).get(url).set('Range', header).buffer(true).parse(binary);
    const expectRange = async (header, start, end) => {
      const response = await range(header).expect(206);
      assert.equal(response.headers['content-range'], `bytes ${start}-${end}/${size}`, header);
      assert.ok(response.body.equals(mp3.subarray(start, end + 1)), header);
    };
    await expectRange('bytes=0-1', 0, 1);                                   // probe on load
    await expectRange(`bytes=${Math.floor(size / 2)}-`, Math.floor(size / 2), size - 1); // jump to the middle
    await expectRange('bytes=-128', size - 128, size - 1);                  // a reader checking the end of the file
    await expectRange(`bytes=${size - 1}-${size - 1}`, size - 1, size - 1); // the last byte
    await expectRange('bytes=100-999999999', 100, size - 1);                // an end past the file is cut to the file
    const past = await range(`bytes=${size}-`).expect(416);
    assert.equal(past.headers['content-range'], `bytes */${size}`);
    // Seeking around the whole track in 4 KB steps, out of order, puts the file back together.
    const pieces = [];
    for (let start = 0; start < size; start += 4096) pieces.push(start);
    pieces.reverse();
    const parts = await Promise.all(pieces.map(async start => [start, (await range(`bytes=${start}-${Math.min(start + 4095, size - 1)}`).expect(206)).body]));
    assert.ok(Buffer.concat(parts.sort((a, b) => a[0] - b[0]).map(([, body]) => body)).equals(mp3));
    // Revalidation: a cached copy is confirmed with 304, and a range for a changed file gets the whole file.
    await request(api.app).get(url).set('If-None-Match', etag).expect(304);
    await range('bytes=0-9').set('If-Range', etag).expect(206);
    assert.equal((await range('bytes=0-9').set('If-Range', '"an-older-file"').expect(200)).body.length, size);
    const head = await request(api.app).head(url).expect(200);
    assert.deepEqual([head.headers['content-length'], head.headers['accept-ranges']], [String(size), 'bytes']);

    // Only uploaded REAL tracks are served: not the bundled demo studies, and not synthetic rows,
    // even with a real file behind them.
    const demo = await db.track.findFirst({ where: { slug: 'study-0' }, select: { id: true } });
    await request(api.app).get(`/api/media/audio/${demo.id}`).expect(404);
    const key = `uploads/audio/${randomUUID()}.mp3`;
    writeFileSync(join(api.root, key), mp3);
    const synthetic = await db.track.create({ data: { slug: `synthetic-media-${randomUUID().slice(0, 8)}`, title: 'Synthetic', artistId: fromMp3.track.artist.id, uploaderId: ana.user.id, durationMs: 6084, audioKey: key, rightsStatement: 'Test fixture', audioFormat: 'mp3', audioBytes: mp3.length, audioSha256: 'b'.repeat(64), rightsDeclaredAt: new Date(), dataOrigin: 'SYNTHETIC' }, select: { id: true } });
    await request(api.app).get(`/api/media/audio/${synthetic.id}`).expect(404);
  } finally {
    await api.close();
  }
});

/**
 * Sends a multipart upload over a raw socket, piece by piece, without a Content-Length (chunked),
 * so the server sees it arrive the way a slow or failing browser sends it. PAUSE waits, ABORT
 * drops the connection. Resolves with the response, or with { aborted: true }.
 */
const PAUSE = Symbol('pause'), ABORT = Symbol('abort');
function rawUpload(port, token, pieces, { boundary = 'msBoundary7x' } = {}) {
  return new Promise(resolve => {
    const req = http.request({ host: '127.0.0.1', port, path: '/api/uploads/tracks', method: 'POST', headers: { Cookie: `musicsphere_session=${token}`, Origin: origin, 'Content-Type': `multipart/form-data; boundary=${boundary}` } });
    let settled = false;
    const finish = value => { if (!settled) { settled = true; resolve(value); } };
    req.on('response', res => { const chunks = []; res.on('data', chunk => chunks.push(chunk)); res.on('end', () => finish({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString() || 'null') })); });
    // A server that answers early and closes may make our next write fail; give its answer a moment to arrive.
    req.on('error', () => setTimeout(() => finish({ aborted: true }), 300));
    (async () => {
      for (const piece of pieces) {
        if (settled || req.destroyed) return;
        if (piece === PAUSE) { await sleep(150); continue; }
        if (piece === ABORT) { req.destroy(); finish({ aborted: true }); return; }
        if (!req.write(piece)) await Promise.race([once(req, 'drain'), once(req, 'close')]);
      }
      req.end();
    })().catch(() => {});
  });
}
const part = {
  field: (name, value, b = 'msBoundary7x') => Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`),
  file: (name, filename, type, b = 'msBoundary7x') => Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${name}"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`),
  close: (b = 'msBoundary7x') => Buffer.from(`--${b}--\r\n`),
  crlf: Buffer.from('\r\n'),
};
const fields = [part.field('title', 'Half sent'), part.field('artist', 'Fixture Drops'), part.field('genres', 'Ambient'), part.field('rights', '1')];
/** Waits until `check` returns true, or fails the test after `ms`. */
async function eventually(check, what, ms = 5000) {
  const until = Date.now() + ms;
  while (Date.now() < until) { if (await check()) return; await sleep(50); }
  assert.fail(`Timed out waiting: ${what}`);
}
/** Fails the test if a request never answers, instead of hanging the whole run. */
const within = (promise, what, ms = 15000) => Promise.race([promise, sleep(ms).then(() => assert.fail(`No answer within ${ms / 1000} s: ${what}`))]);

test('interrupted, oversized and failing uploads leave no files and free the upload slot', async () => {
  const api = await liveApi();
  try {
    const ana = await api.account();
    const audio = wav(11), png = fixture('cover.png');
    // A form without audio is answered at once with 400 when the slot is free, and 429 while it is taken.
    const slotFree = async () => (await ana.as('post', '/api/uploads/tracks').field('title', 'probe').expect(res => assert.ok([400, 429].includes(res.status)))).status === 400;
    const nothingKept = async what => {
      await eventually(() => api.files('tmp').length === 0, `${what}: temporary file removed`);
      await eventually(slotFree, `${what}: upload slot released`);
      assert.deepEqual([api.files('audio'), api.files('covers')], [[], []], `${what}: nothing stored`);
      assert.equal(await db.track.count({ where: { uploaderId: ana.user.id } }), 0, `${what}: no track`);
    };

    // 1. The connection drops while the audio is arriving.
    let result = await within(rawUpload(api.port, ana.token, [...fields, part.file('audio', 'a.wav', 'audio/wav'), audio.subarray(0, 40_000), PAUSE, PAUSE, ABORT]), 'drop during audio');
    assert.ok(result.aborted);
    await nothingKept('dropped during the audio');

    // 2. The connection drops while the cover is arriving, after the whole audio part.
    result = await within(rawUpload(api.port, ana.token, [...fields, part.file('audio', 'a.wav', 'audio/wav'), audio, part.crlf, part.file('cover', 'c.png', 'image/png'), png.subarray(0, 500), PAUSE, PAUSE, ABORT]), 'drop during cover');
    assert.ok(result.aborted);
    await nothingKept('dropped during the cover');

    // 3. A cover over 5 MB sent slowly, without a declared length: refused with 413 while it is still arriving.
    const slowCover = [...fields, part.file('audio', 'a.wav', 'audio/wav'), audio, part.crlf, part.file('cover', 'c.png', 'image/png')];
    for (let sent = 0; sent < 6 * 1024 * 1024; sent += 256 * 1024) slowCover.push(Buffer.alloc(256 * 1024, 7), PAUSE);
    slowCover.push(part.crlf, part.close());
    result = await within(rawUpload(api.port, ana.token, slowCover), 'slow oversized cover');
    assert.deepEqual([result.status, result.body?.error?.message], [413, 'Cover images can be up to 5 MB.']);
    await nothingKept('oversized cover');

    // 4. Audio over 60 MB without a declared length: refused with 413 once the limit is passed.
    const big = [...fields, part.file('audio', 'big.wav', 'audio/wav')];
    for (let sent = 0; sent < 61 * 1024 * 1024; sent += 1024 * 1024) big.push(Buffer.alloc(1024 * 1024, 1));
    big.push(part.crlf, part.close());
    result = await within(rawUpload(api.port, ana.token, big), 'audio over 60 MB');
    assert.deepEqual([result.status, result.body?.error?.message], [413, 'Audio files can be up to 60 MB.']);
    await nothingKept('audio over 60 MB');

    // 5. A second upload while the first is still arriving waits its turn (429), and the slot frees
    //    when the first one ends.
    const first = rawUpload(api.port, ana.token, [...fields, part.file('audio', 'a.wav', 'audio/wav'), audio.subarray(0, 10_000), PAUSE, PAUSE, PAUSE, PAUSE, ABORT]);
    await eventually(() => api.files('tmp').length === 1, 'first upload under way');
    const busy = await ana.as('post', '/api/uploads/tracks').field('title', 'second').expect(429);
    assert.equal(busy.body.error.message, 'Your previous upload is still in progress.');
    await within(first, 'first upload ends');
    await nothingKept('second upload during the first');

    // 6. Storage fails after the audio is in place (the cover cannot be written): the audio is removed again.
    const failingStorage = { ...api.storage, write: async () => { throw new Error('disk full'); } };
    const temp = api.storage.tempPath();
    writeFileSync(temp, audio);
    await assert.rejects(uploadService(db, failingStorage).create(ana.user.id, { input: { title: 'No room', artist: 'Fixture Drops', genres: ['Ambient'], rightsNote: '' }, audioTemp: temp, cover: png }), /disk full/);
    rmSync(temp, { force: true }); // the router removes its temporary file; here the test stands in for it
    await nothingKept('cover write failed');

    // After all of that, a complete upload over the same raw connection type still works.
    result = await within(rawUpload(api.port, ana.token, [...fields, part.file('audio', 'a.wav', 'audio/wav'), audio, part.crlf, part.file('cover', 'c.png', 'image/png'), png, part.crlf, part.close()]), 'complete upload');
    assert.equal(result.status, 201);
    assert.deepEqual([api.files('audio').length, api.files('covers').length, api.files('tmp').length], [1, 1, 0]);
  } finally {
    await api.close();
  }
});

test.after(() => db.$disconnect());
