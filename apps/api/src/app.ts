import { usersRouter, type UpdateProfile } from './modules/users/router.js';
import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import { authRouter } from './modules/auth/router.js';
import type { registrationService } from './modules/auth/registration.js';
import type { SessionService } from './modules/auth/sessions.js';
import { catalogRouter } from './modules/catalog/router.js';
import type { CatalogService } from './modules/catalog/service.js';
import { libraryRouter } from './modules/library/router.js';
import { playlistsRouter } from './modules/library/public-router.js';
import type { LibraryService } from './modules/library/service.js';
import { listeningRouter } from './modules/listening/router.js';
import type { ListeningService } from './modules/listening/service.js';
import { pulseRouter } from './modules/analytics/router.js';
import { communityPulseRouter } from './modules/analytics/community-router.js';
import type { CommunityPulseService } from './modules/analytics/community-service.js';
import type { PulseService } from './modules/analytics/service.js';
import { locationRouter } from './modules/location/router.js';
import type { LocationService } from './modules/location/service.js';
import { recommendationRouter } from './modules/recommend/router.js';
import { discoveryRouter } from './modules/discovery/router.js';
import type { DiscoveryService } from './modules/discovery/service.js';
import type { RecommendationService } from './modules/recommend/service.js';
import { socialRouter } from './modules/social/router.js';
import type { SocialService } from './modules/social/service.js';
import { communitiesRouter } from './modules/communities/router.js';
import type { CommunityService } from './modules/communities/service.js';
import { postRouters } from './modules/posts/router.js';
import type { PostService } from './modules/posts/service.js';
import { feedRouter } from './modules/feed/router.js';
import type { FeedService } from './modules/feed/service.js';
import { reviewsRouter } from './modules/reviews/router.js';
import { mediaRouter } from './modules/media/router.js';
import type { UploadService } from './modules/media/service.js';
import type { MediaStorage } from './modules/media/storage.js';
import { uploadsRouter } from './modules/media/upload-router.js';
import type { ReviewService } from './modules/reviews/service.js';

type Dependencies = { updateProfile?: UpdateProfile; checkDatabase: () => Promise<void>; register?: ReturnType<typeof registrationService>; allowedOrigins?: string[]; sessions?: SessionService; secureCookies?: boolean; catalog?: CatalogService; library?: LibraryService; listening?: ListeningService; pulse?: PulseService; location?: LocationService; recommendations?: RecommendationService; social?: SocialService; communities?: CommunityService; posts?: PostService; feed?: FeedService ; discovery?: DiscoveryService ; communityPulse?: CommunityPulseService; reviews?: ReviewService; uploads?: UploadService; storage?: MediaStorage };

// Inject the database check so HTTP behavior can be tested without PostgreSQL.
export function createApp({ checkDatabase, register, sessions, updateProfile, catalog, library, listening, pulse, location, recommendations, social, communities, posts, feed, discovery, communityPulse, reviews, uploads, storage, secureCookies = process.env.NODE_ENV === 'production', allowedOrigins = [] }: Dependencies) {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  if (register || sessions) app.use('/api/auth', authRouter({ register, sessions, allowedOrigins, secureCookies }));
  // Before the global 32 KiB JSON parser: the library router sets its own per-route body limits.
  if (sessions && library) app.use('/api/library', libraryRouter(sessions, library, allowedOrigins, secureCookies));
  if (sessions && library) app.use('/api/playlists', playlistsRouter(sessions, library));
  if (sessions && uploads && storage) app.use('/api/uploads', uploadsRouter(sessions, uploads, storage, allowedOrigins, secureCookies));
  if (uploads && storage) app.use('/api/media', mediaRouter(uploads, storage));
  if (sessions && reviews) app.use('/api/reviews', reviewsRouter(sessions, reviews, allowedOrigins, secureCookies));
  if (sessions && listening) app.use('/api/listening', listeningRouter(sessions, listening, allowedOrigins, secureCookies));
  if (sessions && posts) {
    const routers = postRouters(sessions, posts, allowedOrigins, secureCookies);
    app.use('/api/communities/:slug/posts', routers.byCommunity);
    app.use('/api/posts', routers.posts);
    app.use('/api/comments', routers.comments);
    app.use('/api/communities/:slug/reports', routers.reportsByCommunity);
    app.use('/api/reports', routers.reports);
  }
  if (sessions && communities) app.use('/api/communities', communitiesRouter(sessions, communities, allowedOrigins, secureCookies));
  app.use(express.json({ limit: '32kb' }));
  if (sessions && updateProfile) app.use('/api/users', usersRouter(sessions, updateProfile, allowedOrigins, secureCookies));
  if (catalog) app.use('/api/catalog', catalogRouter(catalog));
  if (communityPulse) app.use('/api/pulse/communities', communityPulseRouter(communityPulse, sessions, secureCookies));
  if (pulse) app.use('/api/pulse', pulseRouter(pulse));
  if (sessions && location) app.use('/api/location', locationRouter(sessions, location, allowedOrigins, secureCookies));
  if (sessions && recommendations) app.use('/api/recommendations', recommendationRouter(sessions, recommendations, secureCookies));
  if (sessions && discovery) app.use('/api/discovery', discoveryRouter(sessions, discovery, secureCookies));
  if (sessions && feed) app.use('/api/feed', feedRouter(sessions, feed, secureCookies));
  if (sessions && social) app.use('/api/social', socialRouter(sessions, social, allowedOrigins, secureCookies));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'music-api', phase: 1 });
  });
  app.get('/api/ready', async (_req, res) => {
    try {
      await checkDatabase();
      res.json({ status: 'ready', database: 'connected' });
    } catch {
      res.status(503).json({ status: 'unavailable', database: 'disconnected' });
    }
  });
  app.use((_req, res) => {
    res.status(404).json({ error: 'Route not found' });
  });
  const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
    const status = error.status === 400 ? 400 : error.status === 413 ? 413 : 500;
    if (status === 500) console.error(error);
    res.status(status).json({ error: status === 400 ? 'Invalid JSON' : status === 413 ? 'Request too large' : 'Internal server error' });
  };
  app.use(errorHandler);
  return app;
}
