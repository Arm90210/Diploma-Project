import { Router, type ErrorRequestHandler } from 'express';
import type { SessionService } from '../auth/sessions.js';
import { readSessionCookie } from '../auth/session-http.js';
import { isUuid } from './contract.js';
import { LibraryError, type LibraryService } from './service.js';

// Shareable playlist pages: no session needed for a public playlist. A valid session cookie
// only lets an owner open their own private playlist (and marks `mine`).
export function playlistsRouter(sessions: SessionService, library: LibraryService) {
  const router = Router();
  const fail = (code: string, message: string) => ({ error: { code, message } });
  router.get('/:playlistId', async (req, res) => {
    const id = req.params.playlistId;
    if (!isUuid(id) || Object.keys(req.query).length) { res.status(400).json(fail('VALIDATION_ERROR', 'Use a valid playlist ID')); return; }
    const viewer = await sessions.currentUser(readSessionCookie(req.get('cookie')));
    res.set('Cache-Control', 'no-store'); // visibility can change at any time
    res.json({ playlist: await library.shared(viewer?.id ?? null, id) });
  });
  const errors: ErrorRequestHandler = (error, _req, res, next) => {
    if (error instanceof LibraryError && error.code === 'NOT_FOUND') { res.status(404).json(fail('NOT_FOUND', 'Playlist not found')); return; }
    next(error);
  };
  router.use(errors);
  return router;
}
