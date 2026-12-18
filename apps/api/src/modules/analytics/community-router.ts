import { Router } from 'express';
import type { SessionService } from '../auth/sessions.js';
import { requireSession } from '../auth/session-http.js';
import { isSlug } from '../communities/contract.js';
import { CommunityPulseError, type CommunityPulseService } from './community-service.js';

// Community Pulse. Synthetic demonstration communities are public, like Music Pulse. Real
// communities are visible only to signed-in people, so their pulse needs a session too.
export function communityPulseRouter(pulse: CommunityPulseService, sessions: SessionService | undefined, secureCookies: boolean) {
  const router = Router();
  const fail = (code: string, message: string) => ({ error: { code, message } });
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  router.get('/', async (req, res) => {
    if (Object.keys(req.query).some(key => key !== 'origin') || req.query.origin !== 'SYNTHETIC') { res.status(400).json(fail('VALIDATION_ERROR', 'Only origin=SYNTHETIC communities are listed here')); return; }
    res.json({ communities: await pulse.communities() });
  });
  const session = sessions ? requireSession(sessions, secureCookies) : null;
  router.get('/:slug', (req, res, next) => {
    const { origin = 'REAL' } = req.query;
    if (Object.keys(req.query).some(key => key !== 'origin') || (origin !== 'REAL' && origin !== 'SYNTHETIC') || !isSlug(req.params.slug)) { res.status(400).json(fail('VALIDATION_ERROR', 'Use a community slug and origin=REAL|SYNTHETIC')); return; }
    if (origin === 'REAL') { if (!session) { res.status(401).json(fail('UNAUTHENTICATED', 'Sign in to see this community')); return; } session(req, res, next); return; }
    next();
  }, async (req, res) => {
    try { res.json({ pulse: await pulse.pulse(((req.query.origin as string | undefined) ?? 'REAL') as 'REAL' | 'SYNTHETIC', req.params.slug as string) }); }
    catch (error) {
      if (error instanceof CommunityPulseError) { res.status(404).json(fail(error.code, error.message)); return; }
      throw error;
    }
  });
  return router;
}
