import { Router, type ErrorRequestHandler } from 'express';
import type { SessionService } from '../auth/sessions.js';
import { requireSession } from '../auth/session-http.js';
import { isUsername } from '../social/contract.js';
import { FeedError, type FeedQuery, type FeedService } from './service.js';

const cursorPattern = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)~(p:[0-9a-f-]{36}|[lr]:[0-9a-f-]{36}:[0-9a-f-]{36})$/;
export function parseFeedQuery(query: Record<string, unknown>): FeedQuery | null {
  if (Object.keys(query).some(key => !['limit', 'before', 'user'].includes(key))) return null;
  const { limit, before, user } = query;
  if ([limit, before, user].some(value => value !== undefined && typeof value !== 'string')) return null;
  if (limit !== undefined && !/^\d+$/.test(limit as string)) return null;
  const count = limit === undefined ? 20 : Number(limit);
  if (count < 1 || count > 50) return null;
  let cursor: FeedQuery['before'] = null;
  if (before !== undefined) {
    const match = cursorPattern.exec(before as string);
    const at = match ? new Date(match[1]!) : null;
    if (!match || !at || Number.isNaN(at.getTime())) return null;
    cursor = { at, key: match[2]! };
  }
  if (user !== undefined && !isUsername(user)) return null;
  return { limit: count, before: cursor, username: (user as string | undefined) ?? null };
}

// GET /api/feed: your feed, or ?user=<username> for one person's activity.
export function feedRouter(sessions: SessionService, feed: FeedService, secureCookies: boolean) {
  const router = Router();
  router.get('/', requireSession(sessions, secureCookies), async (req, res) => {
    const query = parseFeedQuery(req.query as Record<string, unknown>);
    if (!query) { res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Use limit (1–50), before (the next cursor) and user (a username)' } }); return; }
    res.json(await feed.feed(res.locals.user.id, query));
  });
  const errors: ErrorRequestHandler = (error, _req, res, next) => {
    if (error instanceof FeedError) { res.status(404).json({ error: { code: error.code, message: error.message } }); return; }
    next(error);
  };
  router.use(errors);
  return router;
}
