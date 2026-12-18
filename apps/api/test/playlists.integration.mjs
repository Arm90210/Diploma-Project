import 'dotenv/config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { db } from '../dist/db.js';
import { createApp } from '../dist/app.js';
import { sessionService, tokenDigest } from '../dist/modules/auth/sessions.js';
import { libraryService } from '../dist/modules/library/service.js';
import { socialService } from '../dist/modules/social/service.js';
import { seedDemoCatalog } from '../dist/modules/catalog/seed.js';

// Fixture accounts are created here and removed (with their playlists, follows and blocks) in finally.
test('live public playlists: private by default, shareable when public, hidden from blocked people, real data only', async () => {
  const ids = [];
  try {
    await seedDemoCatalog(db);
    const track = Object.fromEntries((await db.track.findMany({ where: { slug: { startsWith: 'study-' } }, select: { id: true, slug: true } })).map(t => [t.slug, t.id]));
    const origin = 'http://localhost:5173';
    const app = createApp({ checkDatabase: async () => {}, sessions: sessionService(db), library: libraryService(db), social: socialService(db), allowedOrigins: [origin] });
    const account = async (label, dataOrigin = 'REAL') => {
      const user = await db.user.create({ data: { email: `${randomUUID()}@example.invalid`, username: `pl_${randomUUID().slice(0, 8)}`, displayName: `Playlist ${label}`, passwordHash: 'not-a-login-hash', dataOrigin } });
      ids.push(user.id);
      const token = randomBytes(32).toString('hex');
      await db.session.create({ data: { userId: user.id, tokenHash: tokenDigest(token), expiresAt: new Date(Date.now() + 3600_000) } });
      const as = (method, path) => request(app)[method](path).set('Cookie', `musicsphere_session=${token}`).set('Origin', origin);
      return { user, as };
    };
    const ana = await account('owner'), ben = await account('viewer');
    const guest = path => request(app).get(path);

    const created = (await ana.as('post', '/api/library/playlists').send({ title: 'Late night jazz' }).expect(201)).body.playlist;
    assert.equal(created.isPublic, false, 'private by default');
    await ana.as('put', `/api/library/playlists/${created.id}/tracks/${track['study-3']}`).expect(204);
    await ana.as('put', `/api/library/playlists/${created.id}/tracks/${track['study-5']}`).expect(204);
    const secret = (await ana.as('post', '/api/library/playlists').send({ title: 'Just for me' }).expect(201)).body.playlist;
    const page = `/api/playlists/${created.id}`;

    // Private: only the owner opens it; others get the same 404 as for a playlist that does not exist.
    const missing = (await guest(`/api/playlists/${randomUUID()}`).expect(404)).body;
    assert.deepEqual((await guest(page).expect(404)).body, missing);
    await ben.as('get', page).expect(404);
    const own = (await ana.as('get', page).expect(200)).body.playlist;
    assert.deepEqual([own.mine, own.isPublic], [true, false]);
    // Someone else cannot change its visibility (and learns nothing).
    await ben.as('patch', `/api/library/playlists/${created.id}`).send({ isPublic: true }).expect(404);
    await guest(page).expect(404);

    // Public: anyone with the link, signed in or not, sees the tracks in order and the owner by name only.
    assert.equal((await ana.as('patch', `/api/library/playlists/${created.id}`).send({ isPublic: true }).expect(200)).body.playlist.isPublic, true);
    const shared = (await guest(page).expect(200)).body.playlist;
    assert.deepEqual(Object.keys(shared).sort(), ['id', 'isPublic', 'mine', 'owner', 'title', 'tracks']);
    assert.deepEqual(shared.owner, { username: ana.user.username, displayName: 'Playlist owner' });
    assert.deepEqual(shared.tracks.map(item => item.slug), ['study-3', 'study-5']);
    assert.equal(shared.mine, false);
    assert.equal((await ben.as('get', page).expect(200)).body.playlist.mine, false);
    assert.equal((await ana.as('get', '/api/library').expect(200)).body.library.playlists.find(list => list.id === created.id).isPublic, true);

    // A synthetic evaluation track never appears, even if one were stored in the playlist.
    const synthetic = await db.track.findFirst({ where: { dataOrigin: 'SYNTHETIC' }, select: { id: true } });
    if (synthetic) {
      await db.playlistTrack.create({ data: { playlistId: created.id, trackId: synthetic.id, position: 99 } });
      assert.equal((await guest(page).expect(200)).body.playlist.tracks.length, 2);
    }

    // The owner's profile lists public playlists only, with real track counts.
    const profile = (await ben.as('get', `/api/social/users/${ana.user.username}`).expect(200)).body.profile;
    assert.deepEqual(profile.playlists, [{ id: created.id, title: 'Late night jazz', trackCount: 2 }]);
    assert.ok(!JSON.stringify(profile).includes(secret.id));

    // Blocking: the blocked person cannot open it while signed in; the link still works for guests.
    await ana.as('put', `/api/social/blocks/${ben.user.username}`).expect(204);
    await ben.as('get', page).expect(404);
    await guest(page).expect(200);
    await ben.as('get', `/api/social/users/${ana.user.username}`).expect(404);

    // Private again: the same link stops working at once.
    await ana.as('patch', `/api/library/playlists/${created.id}`).send({ isPublic: false }).expect(200);
    await guest(page).expect(404);
    await ana.as('get', page).expect(200);

    // A synthetic account's playlist is never served, even if marked public.
    const syn = await account('synthetic', 'SYNTHETIC');
    const synList = await db.playlist.create({ data: { ownerId: syn.user.id, title: 'Generated', isPublic: true } });
    await guest(`/api/playlists/${synList.id}`).expect(404);
  } finally {
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  }
});
