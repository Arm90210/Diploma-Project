import { Router } from 'express';
import type { SessionService } from '../auth/sessions.js';
import { requireSession } from '../auth/session-http.js';
import type { DiscoveryService } from './service.js';

export function discoveryRouter(sessions: SessionService, discovery: DiscoveryService, secureCookies: boolean) {
  const router = Router();
  router.get('/communities', requireSession(sessions, secureCookies), async (req, res) => {
    const raw = req.query.limit;
    const limit = raw === undefined ? 6 : typeof raw === 'string' && /^\d{1,2}$/.test(raw) ? Number(raw) : NaN;
    if (Object.keys(req.query).some(key => key !== 'limit') || !(limit >= 1 && limit <= 20)) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Limit must be an integer from 1 to 20' } }); return;
    }
    res.json(await discovery.communities(res.locals.user.id, limit));
  });
  return router;
}
