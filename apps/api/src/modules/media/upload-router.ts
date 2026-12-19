import { createWriteStream, type WriteStream } from 'node:fs';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import Busboy from 'busboy';
import { Router, type ErrorRequestHandler, type Request, type RequestHandler } from 'express';
import type { SessionService } from '../auth/sessions.js';
import { requireSession } from '../auth/session-http.js';
import { parseUploadFields, UPLOAD_LIMITS } from './contract.js';
import { AUDIO_LIMITS, IMAGE_LIMITS } from './inspect.js';
import { UploadError, type UploadService } from './service.js';
import type { MediaStorage } from './storage.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Both files at their limits plus room for the text fields and multipart framing. */
export const MAX_UPLOAD_BODY = AUDIO_LIMITS.maxBytes + IMAGE_LIMITS.maxBytes + 64 * 1024;
const MAX_CONCURRENT = 4;

class ReceiveError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
type Received = { fields: Record<string, string[]>; audioTemp: string | null; cover: Buffer | null };

/**
 * Streams a multipart body: the audio part to a temporary file (never held whole in memory while
 * receiving), the cover into memory (5 MB at most), text fields into lists. Any limit stops the
 * parse at once; the rest of the body is drained (up to the overall cap) so the client still gets
 * the error response.
 */
function receive(req: Request, tempPath: string): Promise<Received> {
  return new Promise((resolve, reject) => {
    let parser: Busboy.Busboy;
    try {
      parser = Busboy({ headers: req.headers, limits: { files: 2, fields: 8, parts: 10, fieldSize: 1024, fieldNameSize: 40, headerPairs: 20, fileSize: AUDIO_LIMITS.maxBytes } });
    } catch { reject(new ReceiveError(400, 'VALIDATION_ERROR', 'The upload was not a valid form.')); return; }
    const fields: Record<string, string[]> = {};
    const pending: Promise<unknown>[] = [];
    let audioTemp: string | null = null, cover: Buffer | null = null, out: WriteStream | null = null;
    // Every file part still being read. On failure each is destroyed: once the request stops
    // feeding the parser, an unfinished part would otherwise never end, and this upload (with
    // its temporary file and the person's upload slot) would wait forever (found in step 2b.5).
    const parts = new Set<Readable>();
    let failure: ReceiveError | null = null, done = false, seen = 0;
    const finish = async () => {
      if (done) return;
      done = true;
      if (failure) { req.unpipe(parser); for (const stream of parts) stream.destroy(); out?.destroy(); req.resume(); }
      await Promise.allSettled(pending);
      if (failure) reject(failure); else resolve({ fields, audioTemp, cover });
    };
    const stop = (status: number, code: string, message: string) => { failure ??= new ReceiveError(status, code, message); void finish(); };
    req.on('data', (chunk: Buffer) => { seen += chunk.length; if (seen > MAX_UPLOAD_BODY) { stop(413, 'PAYLOAD_TOO_LARGE', 'The upload is too large.'); req.destroy(); } });
    req.on('close', () => { if (!req.complete) stop(400, 'ABORTED', 'The upload was interrupted.'); });

    parser.on('field', (name, value, info) => {
      if (info.nameTruncated || info.valueTruncated) { stop(400, 'VALIDATION_ERROR', 'A form field is too long.'); return; }
      (fields[name] ??= []).push(value);
    });
    parser.on('file', (name, stream) => {
      if (failure) { stream.resume(); return; }
      parts.add(stream);
      stream.on('close', () => parts.delete(stream));
      if (name === 'audio' && !audioTemp) {
        audioTemp = tempPath;
        out = createWriteStream(tempPath, { flags: 'wx' });
        stream.on('limit', () => stop(413, 'PAYLOAD_TOO_LARGE', 'Audio files can be up to 60 MB.'));
        pending.push(pipeline(stream, out));
      } else if (name === 'cover' && !cover) {
        const chunks: Buffer[] = [];
        let size = 0;
        stream.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > IMAGE_LIMITS.maxBytes) stop(413, 'PAYLOAD_TOO_LARGE', 'Cover images can be up to 5 MB.');
          else chunks.push(chunk);
        });
        pending.push(new Promise(done => stream.on('close', done)).then(() => { if (size <= IMAGE_LIMITS.maxBytes && size > 0) cover = Buffer.concat(chunks); }));
      } else {
        stream.resume();
        stop(400, 'VALIDATION_ERROR', 'Send one audio file and at most one cover image.');
      }
    });
    for (const event of ['partsLimit', 'filesLimit', 'fieldsLimit'] as const) parser.on(event, () => stop(400, 'VALIDATION_ERROR', 'The form has too many parts.'));
    parser.on('error', () => stop(400, 'VALIDATION_ERROR', 'The upload was not a valid form.'));
    parser.on('close', () => void finish());
    req.pipe(parser);
  });
}

// Uploads (step 2b.1): signed in, trusted Origin, multipart only. One upload at a time per person,
// a few at a time overall, and 10 a day. The uploader always comes from the session.
export function uploadsRouter(sessions: SessionService, uploads: UploadService, storage: Pick<MediaStorage, 'tempPath' | 'removeTemp'>, allowedOrigins: string[], secureCookies: boolean) {
  const router = Router();
  const fail = (code: string, message: string) => ({ error: { code, message } });
  const signedIn = requireSession(sessions, secureCookies);
  const trustedOrigin: RequestHandler = (req, res, next) => {
    if (!allowedOrigins.includes(req.get('origin') ?? '')) { res.status(403).json(fail('FORBIDDEN_ORIGIN', 'Request origin is not allowed')); return; }
    next();
  };
  const active = new Set<string>();

  router.get('/tracks', signedIn, async (_req, res) => {
    res.json(await uploads.mine(res.locals.user.id));
  });
  router.post('/tracks', signedIn, trustedOrigin, async (req, res) => {
    const userId: string = res.locals.user.id;
    if (!req.is('multipart/form-data')) { res.status(415).json(fail('UNSUPPORTED_MEDIA_TYPE', 'Use multipart/form-data')); return; }
    const declared = Number(req.get('content-length'));
    if (declared > MAX_UPLOAD_BODY) { res.set('Connection', 'close').status(413).json(fail('PAYLOAD_TOO_LARGE', 'The upload is too large.')); return; }
    if (active.has(userId) || active.size >= MAX_CONCURRENT) { res.set('Retry-After', '30').status(429).json(fail('BUSY', active.has(userId) ? 'Your previous upload is still in progress.' : 'Uploads are busy. Try again in a moment.')); return; }
    active.add(userId);
    // Named here so it is removed in every outcome, including a parse that fails part-way.
    const temp = storage.tempPath();
    try {
      if (await uploads.recentCount(userId) >= UPLOAD_LIMITS.perDay) throw new UploadError('LIMIT', 'You can upload up to 10 tracks a day.');
      const received = await receive(req, temp);
      if (!received.audioTemp) { res.status(400).json(fail('VALIDATION_ERROR', 'Choose an audio file.')); return; }
      const input = parseUploadFields(received.fields);
      if (!input.ok) { res.status(400).json(fail('VALIDATION_ERROR', input.reason)); return; }
      res.status(201).json({ upload: await uploads.create(userId, { input: input.value, audioTemp: received.audioTemp, cover: received.cover }) });
    } catch (error) {
      if (error instanceof ReceiveError) {
        if (!res.headersSent) res.set('Connection', 'close').status(error.status).json(fail(error.code, error.message));
        return;
      }
      throw error;
    } finally {
      active.delete(userId);
      await storage.removeTemp(temp);
    }
  });
  router.delete('/tracks/:trackId', signedIn, trustedOrigin, async (req, res) => {
    const id = String(req.params.trackId);
    if (!UUID.test(id)) { res.status(400).json(fail('VALIDATION_ERROR', 'Use a valid track ID')); return; }
    await uploads.remove(res.locals.user.id, id);
    res.status(204).end();
  });

  const errors: ErrorRequestHandler = (error, _req, res, next) => {
    if (error instanceof UploadError) {
      const status = { INVALID_FILE: 422, INVALID_INPUT: 400, DUPLICATE: 409, LIMIT: 429, NOT_FOUND: 404 }[error.code];
      res.status(status).json(fail(error.code, error.message));
      return;
    }
    next(error);
  };
  router.use(errors);
  return router;
}
