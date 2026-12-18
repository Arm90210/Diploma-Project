import 'dotenv/config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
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

/** A 6-second 8 kHz mono PCM WAV; `seed` changes the samples so each file is distinct. */
function wav(seed = 1, seconds = 6) {
  const data = Buffer.alloc(seconds * 8000 * 2);
  for (let i = 0; i < data.length; i += 2) data.writeInt16LE(Math.round(Math.sin((i / 2) * seed / 40) * 9000), i);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'latin1'); header.writeUInt32LE(36 + data.length, 4); header.write('WAVEfmt ', 8, 'latin1');
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22); header.writeUInt32LE(8000, 24);
  header.writeUInt32LE(16000, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write('data', 36, 'latin1'); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}
const cover = readFileSync(new URL('./fixtures/media/cover.png', import.meta.url));
const files = (root, kind) => readdirSync(join(root, 'uploads', kind));

// Fixture accounts and a temporary storage folder; both are removed in finally. Uploaded tracks
// and their artists are deleted with the accounts' uploads.
test('live uploads: validated, stored, listed, streamed with ranges, owned, deleted and cleaned up', async () => {
  const root = mkdtempSync(join(tmpdir(), 'musicsphere-uploads-'));
  const ids = [];
  try {
    await seedDemoCatalog(db);
    const storage = mediaStorage(root);
    await storage.ready();
    const uploads = uploadService(db, storage);
    const origin = 'http://localhost:5173';
    const app = createApp({ checkDatabase: async () => {}, sessions: sessionService(db), catalog: catalogService(db), uploads, storage, allowedOrigins: [origin] });
    const account = async () => {
      const user = await db.user.create({ data: { email: `${randomUUID()}@example.invalid`, username: `up_${randomUUID().slice(0, 8)}`, displayName: 'Uploader', passwordHash: 'not-a-login-hash' } });
      ids.push(user.id);
      const token = randomBytes(32).toString('hex');
      await db.session.create({ data: { userId: user.id, tokenHash: tokenDigest(token), expiresAt: new Date(Date.now() + 3600_000) } });
      return { user, as: (method, path) => request(app)[method](path).set('Cookie', `musicsphere_session=${token}`).set('Origin', origin) };
    };
    const [ana, ben] = [await account(), await account()];
    const artist = `Fixture Artist ${randomUUID().slice(0, 6)}`;
    const upload = (who, audio, extra = {}) => {
      let req = who.as('post', '/api/uploads/tracks').field('title', extra.title ?? 'Night Walk').field('artist', extra.artist ?? artist).field('genres', 'Jazz').field('genres', 'Ambient').field('rights', '1');
      if (extra.note) req = req.field('rightsNote', extra.note);
      req = req.attach('audio', audio, { filename: 'my song (final).wav', contentType: 'audio/wav' });
      return extra.cover === false ? req : req.attach('cover', extra.cover ?? cover, 'cover.png');
    };

    // A valid upload: stored under a generated name, visible in the public catalog by track ID URLs.
    const audio = wav(1);
    const created = (await upload(ana, audio, { note: 'Recorded at home' }).expect(201)).body.upload;
    assert.deepEqual([created.track.durationMs, created.track.genres, created.audio, created.cover], [6000, ['Ambient', 'Jazz'], { format: 'wav', bytes: audio.length }, { format: 'png' }]);
    assert.match(created.rightsStatement, /^Uploader declaration v1, accepted .*Source or licence: Recorded at home$/);
    assert.equal(created.track.audioUrl, `/api/media/audio/${created.track.id}`);
    assert.equal(created.track.coverUrl, `/api/media/covers/${created.track.id}`);
    assert.match(created.track.slug, /^night-walk-[0-9a-f]{8}$/);
    const [stored] = files(root, 'audio');
    assert.match(stored, /^[0-9a-f-]{36}\.wav$/, 'the client’s file name is never used');
    assert.ok(readFileSync(join(root, 'uploads/audio', stored)).equals(audio));
    assert.deepEqual(readdirSync(join(root, 'tmp')), []);
    const listed = (await request(app).get(`/api/catalog/tracks/${created.track.slug}`).expect(200)).body.track;
    assert.deepEqual(listed, created.track);
    assert.ok(!JSON.stringify(listed).match(/uploads\/|rights|uploader|sha/i), 'storage keys and rights stay server-side');

    // Streaming: anyone may play it, and seeking asks for byte ranges.
    const full = await request(app).get(created.track.audioUrl).buffer(true).parse(binary).expect(200);
    assert.ok(full.body.equals(audio));
    const part = await request(app).get(created.track.audioUrl).set('Range', 'bytes=44-1043').buffer(true).parse(binary).expect(206);
    assert.equal(part.headers['content-range'], `bytes 44-1043/${audio.length}`);
    assert.ok(part.body.equals(audio.subarray(44, 1044)));
    const coverBytes = (await request(app).get(created.track.coverUrl).buffer(true).parse(binary).expect(200)).body;
    assert.equal(coverBytes.subarray(1, 4).toString(), 'PNG');

    // Your uploads list the file details and declaration; another person's list does not include them.
    const mine = (await ana.as('get', '/api/uploads/tracks').expect(200)).body;
    assert.deepEqual(mine.uploads.map(item => item.track.id), [created.track.id]);
    assert.ok(mine.genres.includes('Jazz'));
    assert.deepEqual((await ben.as('get', '/api/uploads/tracks').expect(200)).body.uploads, []);

    // Refused uploads store nothing: the same file twice, a renamed image, a short file, an unknown genre.
    const before = [files(root, 'audio').length, files(root, 'covers').length];
    assert.equal((await upload(ana, audio).expect(409)).body.error.code, 'DUPLICATE');
    assert.match((await upload(ana, cover, { cover: false }).expect(422)).body.error.message, /WAV, MP3 or FLAC/);
    assert.match((await upload(ana, wav(2, 3)).expect(422)).body.error.message, /at least 5 seconds/);
    assert.match((await upload(ana, wav(3), { cover: Buffer.from('not an image'.padEnd(100)) }).expect(422)).body.error.message, /PNG, JPEG or WebP/);
    assert.equal((await ana.as('post', '/api/uploads/tracks').field('title', 'x').field('artist', 'y').field('genres', 'Polka').field('rights', '1').attach('audio', wav(4), 'a.wav').expect(400)).body.error.message, 'Choose genres from the list.');
    assert.deepEqual([files(root, 'audio').length, files(root, 'covers').length], before);
    assert.deepEqual(readdirSync(join(root, 'tmp')), []);

    // Artists: your own name is reused for your next upload; someone else using it gets a separate artist.
    const second = (await upload(ana, wav(5), { title: 'Second', cover: false }).expect(201)).body.upload;
    assert.equal(second.track.artist.id, created.track.artist.id);
    assert.equal(second.cover, null);
    assert.equal(second.track.coverUrl, null);
    const bens = (await upload(ben, wav(6), { title: 'Not yours' }).expect(201)).body.upload;
    assert.notEqual(bens.track.artist.id, created.track.artist.id);

    // The database enforces upload details, whatever the API does.
    await assert.rejects(db.track.create({ data: { slug: `check-${randomUUID().slice(0, 8)}`, title: 'x', artistId: created.track.artist.id, uploaderId: ana.user.id, durationMs: 1000, audioKey: `uploads/audio/${randomUUID()}.wav`, rightsStatement: 'x' } }), /Track_upload_details|check constraint/i);

    // Only the owner deletes; deleting removes the rows, the files and an artist left without tracks.
    await ben.as('delete', `/api/uploads/tracks/${created.track.id}`).expect(404);
    await ana.as('delete', `/api/uploads/tracks/${created.track.id}`).expect(204);
    await ana.as('delete', `/api/uploads/tracks/${second.track.id}`).expect(204);
    await request(app).get(`/api/catalog/tracks/${created.track.slug}`).expect(404);
    await request(app).get(created.track.audioUrl).expect(404);
    assert.equal(await db.artist.count({ where: { id: created.track.artist.id } }), 0);
    assert.deepEqual(files(root, 'covers').length, 1, 'only Ben’s cover is left');

    // If the database write fails after the files are in place, the files are removed again.
    const failing = new Proxy(db, { get: (target, key) => key === '$transaction' ? async () => { throw new Error('database unavailable') } : Reflect.get(target, key) });
    const temp = storage.tempPath();
    writeFileSync(temp, wav(7));
    const counts = [files(root, 'audio').length, files(root, 'covers').length];
    await assert.rejects(uploadService(failing, storage).create(ana.user.id, { input: { title: 'Lost', artist, genres: ['Jazz'], rightsNote: '' }, audioTemp: temp, cover }), /database unavailable/);
    assert.deepEqual([files(root, 'audio').length, files(root, 'covers').length], counts);

    // The sweep removes what a crash could leave behind (old temp files and files no track uses), and nothing else.
    const orphan = join(root, 'uploads/audio', `${randomUUID()}.wav`), leftover = storage.tempPath();
    writeFileSync(orphan, 'x'); writeFileSync(leftover, 'y');
    const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
    utimesSync(orphan, old, old); utimesSync(leftover, old, old);
    for (const name of files(root, 'audio')) utimesSync(join(root, 'uploads/audio', name), old, old);
    assert.equal(await uploads.sweep(), 2);
    assert.deepEqual(files(root, 'audio').length, 1, 'Ben’s track file stays');
    await request(app).get(bens.track.audioUrl).expect(200);
  } finally {
    const tracks = await db.track.findMany({ where: { uploaderId: { in: ids } }, select: { id: true, artistId: true } });
    await db.track.deleteMany({ where: { id: { in: tracks.map(track => track.id) } } });
    await db.artist.deleteMany({ where: { id: { in: tracks.map(track => track.artistId) }, tracks: { none: {} } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
    rmSync(root, { recursive: true, force: true });
  }
});

function binary(res, callback) {
  const chunks = [];
  res.on('data', chunk => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
}
