import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { Router, type Response } from 'express';
import { parseRange } from './contract.js';
import type { MediaFile, UploadService } from './service.js';
import type { MediaStorage } from './storage.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Streaming (step 2b.3): public, like the catalog. Only uploaded files of REAL tracks are served,
// looked up by track ID; storage keys and file names never appear in a URL. Audio supports single
// byte ranges, so the browser can seek without downloading the whole file.
export function mediaRouter(uploads: Pick<UploadService, 'audio' | 'cover'>, storage: Pick<MediaStorage, 'path'>) {
  const router = Router();
  const notFound = (res: Response) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found' } });

  async function send(req: Parameters<Parameters<typeof router.get>[1]>[0], res: Response, file: MediaFile | null, ranges: boolean) {
    if (!file) { notFound(res); return; }
    let size: number;
    try { size = (await stat(storage.path(file.key))).size; } catch { notFound(res); return; }
    // no-cache: browsers may keep a copy but must check first (a cheap 304 by ETag), so a deleted
    // upload stops playing at once instead of living on in caches.
    res.set({ 'Content-Type': file.mime, 'Cache-Control': 'no-cache', 'Content-Disposition': 'inline', 'X-Content-Type-Options': 'nosniff' });
    if (file.etag) res.set('ETag', `"${file.etag}"`);
    if (file.etag && req.get('if-none-match') === `"${file.etag}"`) { res.status(304).end(); return; }
    if (ranges) res.set('Accept-Ranges', 'bytes');
    // If-Range with a different validator means the client's copy is stale: send the whole file.
    const ifRange = req.get('if-range');
    const range = ranges && (!ifRange || ifRange === `"${file.etag}"`) ? parseRange(req.get('range'), size) : null;
    if (range === 'unsatisfiable') { res.status(416).set('Content-Range', `bytes */${size}`).end(); return; }
    const { start, end } = range ?? { start: 0, end: size - 1 };
    if (range) res.status(206).set('Content-Range', `bytes ${start}-${end}/${size}`);
    res.set('Content-Length', String(end - start + 1));
    if (req.method === 'HEAD' || size === 0) { res.end(); return; }
    // A listener seeking or leaving closes the connection mid-stream; that is not an error.
    await pipeline(createReadStream(storage.path(file.key), { start, end }), res).catch(() => {});
  }

  router.get('/audio/:trackId', async (req, res) => {
    const id = String(req.params.trackId);
    if (!UUID.test(id) || Object.keys(req.query).length) { notFound(res); return; }
    await send(req, res, await uploads.audio(id), true);
  });
  router.get('/covers/:trackId', async (req, res) => {
    const id = String(req.params.trackId);
    if (!UUID.test(id) || Object.keys(req.query).length) { notFound(res); return; }
    await send(req, res, await uploads.cover(id), false);
  });
  return router;
}
