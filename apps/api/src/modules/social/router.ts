import { Router, type ErrorRequestHandler, type RequestHandler, type Response } from 'express';
import type { SessionService } from '../auth/sessions.js';
import { requireSession } from '../auth/session-http.js';
import { isUsername } from './contract.js';
import { SETTING_KEYS, SocialError, type Settings, type SocialService } from './service.js';

// Follows, friends and blocks for the signed-in user. The acting user is always
// res.locals.user.id from the session; the username in the URL only names the other person.
/** A JSON object with one or both settings, each a boolean, and nothing else. */
export function parseSettings(body: unknown): Partial<Settings> | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const entries = Object.entries(body);
  if (!entries.length || entries.some(([key, value]) => !(SETTING_KEYS as readonly string[]).includes(key) || typeof value !== 'boolean')) return null;
  return Object.fromEntries(entries) as Partial<Settings>;
}

export function socialRouter(sessions: SessionService, social: SocialService, allowedOrigins: string[], secureCookies: boolean) {
  const router = Router();
  const fail = (code: string, message: string) => ({ error: { code, message } });
  const trustedOrigin: RequestHandler = (req, res, next) => {
    if (!allowedOrigins.includes(req.get('origin') ?? '')) { res.status(403).json(fail('FORBIDDEN_ORIGIN', 'Request origin is not allowed')); return; }
    next();
  };
  const usernameParam: RequestHandler = (req, res, next) => {
    if (!isUsername(req.params.username)) { res.status(400).json(fail('VALIDATION_ERROR', 'Use a valid username')); return; }
    next();
  };
  const viewer = (res: Response): string => res.locals.user.id;
  const name = (req: { params: Record<string, string | string[] | undefined> }): string => String(req.params.username);
  router.use(requireSession(sessions, secureCookies));

  router.get('/settings', async (_req, res) => { res.json({ settings: await social.settings(viewer(res)) }); });
  router.put('/settings', trustedOrigin, async (req, res) => {
    const body = req.body as unknown;
    const settings = parseSettings(req.is('application/json') ? req.body : undefined);
    if (!settings) { res.status(400).json(fail('VALIDATION_ERROR', 'Give shareLikes and/or discoverable, each true or false')); return; }
    res.json({ settings: await social.updateSettings(viewer(res), settings) });
  });
  router.get('/me', async (_req, res) => { res.json({ social: await social.overview(viewer(res)) }); });
  router.get('/users/:username', usernameParam, async (req, res) => { res.json({ profile: await social.profile(viewer(res), name(req)) }); });
  router.put('/follows/:username', trustedOrigin, usernameParam, async (req, res) => { await social.follow(viewer(res), name(req)); res.status(204).end(); });
  router.delete('/follows/:username', trustedOrigin, usernameParam, async (req, res) => { await social.unfollow(viewer(res), name(req)); res.status(204).end(); });
  router.put('/blocks/:username', trustedOrigin, usernameParam, async (req, res) => { await social.block(viewer(res), name(req)); res.status(204).end(); });
  router.delete('/blocks/:username', trustedOrigin, usernameParam, async (req, res) => { await social.unblock(viewer(res), name(req)); res.status(204).end(); });

  const status = { NOT_FOUND: 404, SELF: 400, BLOCKED: 409, LIMIT: 409 } as const;
  const errors: ErrorRequestHandler = (error, _req, res, next) => {
    if (error instanceof SocialError) { res.status(status[error.code]).json(fail(error.code, error.message)); return; }
    next(error);
  };
  router.use(errors);
  return router;
}
