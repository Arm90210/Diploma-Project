import express, { Router, type ErrorRequestHandler, type RequestHandler, type Response } from 'express';
import type { SessionService } from '../auth/sessions.js';
import { requireSession } from '../auth/session-http.js';
import { isSlug, isUuid } from '../communities/contract.js';
import { COMMENT_MAX, POST_MAX, REACTIONS, parseCommentCreate, parseCommentUpdate, parsePostCreate, parsePostListQuery, parsePostUpdate, parseReaction } from './contract.js';
import { PostError, type PostService } from './service.js';

// Community posts, replies and reactions for signed-in users. The acting user always
// comes from the session; slugs and ids in the URL only select what to act on.
// Three routers: /api/communities/:slug/posts, /api/posts and /api/comments.
export function postRouters(sessions: SessionService, posts: PostService, allowedOrigins: string[], secureCookies: boolean) {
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
    const { slug, id } = req.params as Record<string, string | undefined>;
    if ((slug !== undefined && !isSlug(slug)) || (id !== undefined && !isUuid(id))) { res.status(400).json(fail('VALIDATION_ERROR', 'Use a valid community address or id')); return; }
    next();
  };
  const viewer = (res: Response): string => res.locals.user.id;
  const param = (req: { params: Record<string, string | string[] | undefined> }, name: string): string => String(req.params[name]);
  const body = express.json({ limit: '16kb' }); // 2000 characters of up to 4 bytes, plus JSON
  const status = { NOT_FOUND: 404, MEMBERS_ONLY: 403, FORBIDDEN: 403, TRACK_NOT_FOUND: 404, INVALID: 400, LIMIT: 409 } as const;
  const errors: ErrorRequestHandler = (error, _req, res, next) => {
    if (error instanceof PostError) { res.status(status[error.code]).json(fail(error.code, error.message)); return; }
    if (error?.status === 400 || error?.status === 413) { res.status(error.status).json(fail(error.status === 413 ? 'PAYLOAD_TOO_LARGE' : 'VALIDATION_ERROR', error.status === 413 ? 'Request too large' : 'Invalid JSON')); return; }
    next(error);
  };
  const postText = `Give body (1–${POST_MAX} characters) and optional trackSlug`;

  const byCommunity = Router({ mergeParams: true });
  byCommunity.use(requireSession(sessions, secureCookies), params);
  byCommunity.get('/', async (req, res) => {
    const query = parsePostListQuery(req.query as Record<string, unknown>);
    if (!query) { res.status(400).json(fail('VALIDATION_ERROR', 'Use limit (1–50) and before (a post id)')); return; }
    res.json({ posts: await posts.list(viewer(res), param(req, 'slug'), query) });
  });
  byCommunity.post('/', trustedOrigin, jsonOnly, body, async (req, res) => {
    const input = parsePostCreate(req.body);
    if (!input) { res.status(400).json(fail('VALIDATION_ERROR', postText)); return; }
    res.status(201).json({ post: await posts.create(viewer(res), param(req, 'slug'), input) });
  });
  byCommunity.use(errors);

  const postsRouter = Router();
  postsRouter.use(requireSession(sessions, secureCookies));
  postsRouter.get('/:id', params, async (req, res) => { res.json({ post: await posts.get(viewer(res), param(req, 'id')) }); });
  postsRouter.patch('/:id', trustedOrigin, params, jsonOnly, body, async (req, res) => {
    const input = parsePostUpdate(req.body);
    if (!input) { res.status(400).json(fail('VALIDATION_ERROR', `Give body (1–${POST_MAX} characters) and/or trackSlug (or null)`)); return; }
    res.json({ post: await posts.update(viewer(res), param(req, 'id'), input) });
  });
  postsRouter.delete('/:id', trustedOrigin, params, async (req, res) => { await posts.remove(viewer(res), param(req, 'id')); res.status(204).end(); });
  postsRouter.get('/:id/comments', params, async (req, res) => { res.json({ comments: await posts.comments(viewer(res), param(req, 'id')) }); });
  postsRouter.post('/:id/comments', trustedOrigin, params, jsonOnly, body, async (req, res) => {
    const input = parseCommentCreate(req.body);
    if (!input) { res.status(400).json(fail('VALIDATION_ERROR', `Give body (1–${COMMENT_MAX} characters) and optional parentId`)); return; }
    res.status(201).json({ comment: await posts.comment(viewer(res), param(req, 'id'), input) });
  });
  postsRouter.put('/:id/reaction', trustedOrigin, params, jsonOnly, body, async (req, res) => {
    const type = parseReaction(req.body);
    if (!type) { res.status(400).json(fail('VALIDATION_ERROR', `Reaction type must be one of ${REACTIONS.join(', ')}`)); return; }
    await posts.react(viewer(res), param(req, 'id'), type);
    res.status(204).end();
  });
  postsRouter.delete('/:id/reaction', trustedOrigin, params, async (req, res) => { await posts.unreact(viewer(res), param(req, 'id')); res.status(204).end(); });
  postsRouter.use(errors);

  const commentsRouter = Router();
  commentsRouter.use(requireSession(sessions, secureCookies));
  commentsRouter.patch('/:id', trustedOrigin, params, jsonOnly, body, async (req, res) => {
    const text = parseCommentUpdate(req.body);
    if (text === null) { res.status(400).json(fail('VALIDATION_ERROR', `Give body (1–${COMMENT_MAX} characters)`)); return; }
    res.json({ comment: await posts.editComment(viewer(res), param(req, 'id'), text) });
  });
  commentsRouter.delete('/:id', trustedOrigin, params, async (req, res) => { await posts.removeComment(viewer(res), param(req, 'id')); res.status(204).end(); });
  commentsRouter.use(errors);

  return { byCommunity, posts: postsRouter, comments: commentsRouter };
}
