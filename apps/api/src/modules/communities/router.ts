import express, { Router, type ErrorRequestHandler, type RequestHandler, type Response } from 'express';
import type { SessionService } from '../auth/sessions.js';
import { requireSession } from '../auth/session-http.js';
import { isUsername } from '../social/contract.js';
import { isSlug, parseCreate, parseListQuery, parseRole, parseUpdate } from './contract.js';
import { CommunityError, type CommunityService } from './service.js';

// Public communities for signed-in users. The acting user always comes from the
// session; the slug and username in the URL only select what to act on.
export function communitiesRouter(sessions: SessionService, communities: CommunityService, allowedOrigins: string[], secureCookies: boolean) {
  const router = Router();
  const fail = (code: string, message: string) => ({ error: { code, message } });
  const trustedOrigin: RequestHandler = (req, res, next) => {
    if (!allowedOrigins.includes(req.get('origin') ?? '')) { res.status(403).json(fail('FORBIDDEN_ORIGIN', 'Request origin is not allowed')); return; }
    next();
  };
  const jsonOnly: RequestHandler = (req, res, next) => {
    if (!req.is('application/json')) { res.status(415).json(fail('UNSUPPORTED_MEDIA_TYPE', 'Use application/json')); return; }
    next();
  };
  const params: RequestHandler = (req, res, next) => {
    if (!isSlug(req.params.slug) || (req.params.username !== undefined && !isUsername(req.params.username))) { res.status(400).json(fail('VALIDATION_ERROR', 'Use a valid community address and username')); return; }
    next();
  };
  const viewer = (res: Response): string => res.locals.user.id;
  const param = (req: { params: Record<string, string | string[] | undefined> }, name: string): string => String(req.params[name]);
  const body = express.json({ limit: '8kb' });
  router.use(requireSession(sessions, secureCookies));

  router.get('/', async (req, res) => {
    const query = parseListQuery(req.query as Record<string, unknown>);
    if (!query) { res.status(400).json(fail('VALIDATION_ERROR', 'Use q (≤80 characters), type (USER, ARTIST or GENRE), mine (true/false) and limit (1–50)')); return; }
    res.json({ communities: await communities.list(viewer(res), query) });
  });
  router.post('/', trustedOrigin, jsonOnly, body, async (req, res) => {
    const input = parseCreate(req.body);
    if (!input) { res.status(400).json(fail('VALIDATION_ERROR', 'Give slug (3–60 of a–z, 0–9 and single hyphens), name (1–80 characters), optional description (≤500) and type with its artistId or genreId')); return; }
    res.status(201).json({ community: await communities.create(viewer(res), input) });
  });
  router.get('/:slug', params, async (req, res) => { res.json({ community: await communities.get(viewer(res), param(req, 'slug')) }); });
  router.patch('/:slug', trustedOrigin, params, jsonOnly, body, async (req, res) => {
    const input = parseUpdate(req.body);
    if (!input) { res.status(400).json(fail('VALIDATION_ERROR', 'Give name (1–80 characters) and/or description (≤500)')); return; }
    res.json({ community: await communities.update(viewer(res), param(req, 'slug'), input) });
  });
  router.delete('/:slug', trustedOrigin, params, async (req, res) => { await communities.remove(viewer(res), param(req, 'slug')); res.status(204).end(); });
  router.get('/:slug/members', params, async (req, res) => { res.json({ members: await communities.members(viewer(res), param(req, 'slug')) }); });
  router.put('/:slug/membership', trustedOrigin, params, async (req, res) => { await communities.join(viewer(res), param(req, 'slug')); res.status(204).end(); });
  router.delete('/:slug/membership', trustedOrigin, params, async (req, res) => { await communities.leave(viewer(res), param(req, 'slug')); res.status(204).end(); });
  router.put('/:slug/members/:username/role', trustedOrigin, params, jsonOnly, body, async (req, res) => {
    const role = parseRole(req.body);
    if (!role) { res.status(400).json(fail('VALIDATION_ERROR', 'Role must be MODERATOR or MEMBER')); return; }
    await communities.setRole(viewer(res), param(req, 'slug'), param(req, 'username'), role);
    res.status(204).end();
  });
  router.put('/:slug/owner/:username', trustedOrigin, params, async (req, res) => { await communities.transfer(viewer(res), param(req, 'slug'), param(req, 'username')); res.status(204).end(); });

  router.get('/:slug/bans', params, async (req, res) => { res.json({ bans: await communities.bans(viewer(res), param(req, 'slug')) }); });
  router.put('/:slug/bans/:username', trustedOrigin, params, async (req, res) => { await communities.ban(viewer(res), param(req, 'slug'), param(req, 'username')); res.status(204).end(); });
  router.delete('/:slug/bans/:username', trustedOrigin, params, async (req, res) => { await communities.unban(viewer(res), param(req, 'slug'), param(req, 'username')); res.status(204).end(); });

  const status = { NOT_FOUND: 404, FORBIDDEN: 403, SLUG_TAKEN: 409, TARGET_NOT_FOUND: 404, OWNER_MUST_TRANSFER: 409, NOT_MEMBER: 404, INVALID: 400, LIMIT: 409, BANNED: 403 } as const;
  const errors: ErrorRequestHandler = (error, _req, res, next) => {
    if (error instanceof CommunityError) { res.status(status[error.code]).json(fail(error.code, error.message)); return; }
    if (error?.status === 400 || error?.status === 413) { res.status(error.status).json(fail(error.status === 413 ? 'PAYLOAD_TOO_LARGE' : 'VALIDATION_ERROR', error.status === 413 ? 'Request too large' : 'Invalid JSON')); return; }
    next(error);
  };
  router.use(errors);
  return router;
}
