import express, { Router, type ErrorRequestHandler, type RequestHandler } from 'express';
import type { SessionService } from '../auth/sessions.js';
import { readSessionCookie, requireSession } from '../auth/session-http.js';
import { parseReview } from './contract.js';
import { ReviewError, type ReviewService } from './service.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Ratings and reviews (step 3.4). Reading is public; writing needs a session, a trusted Origin
// and JSON. The author always comes from the session, never from the body.
export function reviewsRouter(sessions: SessionService, reviews: ReviewService, allowedOrigins: string[], secureCookies: boolean) {
  const router = Router();
  const fail = (code: string, message: string) => ({ error: { code, message } });
  const signedIn = requireSession(sessions, secureCookies);
  const trustedOrigin: RequestHandler = (req, res, next) => {
    if (!allowedOrigins.includes(req.get('origin') ?? '')) { res.status(403).json(fail('FORBIDDEN_ORIGIN', 'Request origin is not allowed')); return; }
    next();
  };
  const trackParam: RequestHandler = (req, res, next) => {
    if (typeof req.params.trackId !== 'string' || !UUID.test(req.params.trackId)) { res.status(400).json(fail('VALIDATION_ERROR', 'Use a valid track ID')); return; }
    next();
  };
  const json: RequestHandler[] = [
    (req, res, next) => { if (!req.is('application/json')) { res.status(415).json(fail('UNSUPPORTED_MEDIA_TYPE', 'Use application/json')); return; } next(); },
    express.json({ limit: '8kb' }),
  ];
  const track = (req: express.Request) => String(req.params.trackId);

  // Public; a valid session cookie adds your own review and hides people blocked either way.
  router.get('/tracks/:trackId', trackParam, async (req, res) => {
    if (Object.keys(req.query).length) { res.status(400).json(fail('VALIDATION_ERROR', 'No query parameters are accepted')); return; }
    const viewer = await sessions.currentUser(readSessionCookie(req.get('cookie')));
    res.set('Cache-Control', 'no-store');
    res.json(await reviews.forTrack(viewer?.id ?? null, track(req)));
  });
  router.put('/tracks/:trackId', signedIn, trustedOrigin, trackParam, ...json, async (req, res) => {
    const input = parseReview(req.body);
    if (!input) { res.status(400).json(fail('VALIDATION_ERROR', 'Send { rating: 1–5, isPublic: true or false, body: optional text up to 1000 characters }')); return; }
    res.json({ review: await reviews.save(res.locals.user.id, track(req), input) });
  });
  router.delete('/tracks/:trackId', signedIn, trustedOrigin, trackParam, async (req, res) => {
    await reviews.remove(res.locals.user.id, track(req));
    res.status(204).end();
  });

  const errors: ErrorRequestHandler = (error, _req, res, next) => {
    if (error instanceof ReviewError) { res.status(404).json(fail(error.code, error.message)); return; }
    if (error?.status === 400 || error?.status === 413) { res.status(error.status).json(fail(error.status === 413 ? 'PAYLOAD_TOO_LARGE' : 'VALIDATION_ERROR', error.status === 413 ? 'Request too large' : 'Invalid JSON')); return; }
    next(error);
  };
  router.use(errors);
  return router;
}
