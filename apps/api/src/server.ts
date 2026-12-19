import 'dotenv/config';
import { createApp, parseTrustProxy } from './app.js';
import { db } from './db.js';
import { sessionService } from './modules/auth/sessions.js';
import { accountFields, registrationService } from './modules/auth/registration.js';
import { catalogService } from './modules/catalog/service.js';
import { libraryService } from './modules/library/service.js';
import { listeningService } from './modules/listening/service.js';
import { pulseService } from './modules/analytics/service.js';
import { locationService } from './modules/location/service.js';
import { recommendationService } from './modules/recommend/service.js';
import { discoveryService } from './modules/discovery/service.js';
import { communityPulseService } from './modules/analytics/community-service.js';
import { socialService } from './modules/social/service.js';
import { postService } from './modules/posts/service.js';
import { feedService } from './modules/feed/service.js';
import { fileURLToPath } from 'node:url';
import { reviewService } from './modules/reviews/service.js';
import { uploadService } from './modules/media/service.js';
import { mediaStorage } from './modules/media/storage.js';
import { communityService } from './modules/communities/service.js';

const port = Number(process.env.PORT ?? 3001);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be an integer from 1 to 65535');
const allowedOrigins = process.env.NODE_ENV === 'production'
  ? (process.env.APP_ORIGINS ?? '').split(',').map(value => value.trim()).filter(Boolean)
  : ['http://localhost:5173', 'http://127.0.0.1:5173'];
if (process.env.NODE_ENV === 'production' && (!allowedOrigins.length || allowedOrigins.some(value => { try { const url = new URL(value); return url.protocol !== 'https:' || url.origin !== value; } catch { return true; } }))) throw new Error('APP_ORIGINS must list exact HTTPS origins in production');
const trustProxy = parseTrustProxy(process.env.TRUST_PROXY);
const sessions = sessionService(db);
// Uploaded files live outside the web root: apps/api/storage unless STORAGE_DIR says otherwise.
const storage = mediaStorage(process.env.STORAGE_DIR ?? fileURLToPath(new URL('../storage', import.meta.url)));
await storage.ready();
const uploads = uploadService(db, storage);
const posts = postService(db);
const app = createApp({ trustProxy, catalog: catalogService(db), library: libraryService(db), listening: listeningService(db), pulse: pulseService(db), location: locationService(db), recommendations: recommendationService(db), social: socialService(db), communities: communityService(db), posts, feed: feedService(db, posts), discovery: discoveryService(db), communityPulse: communityPulseService(db), reviews: reviewService(db), uploads, storage, updateProfile: (id, displayName) => db.user.update({ where: { id }, data: { displayName }, select: accountFields }), sessions, register: registrationService(db), allowedOrigins, checkDatabase: async () => { await db.$queryRaw`SELECT 1`; } });
const server = app.listen(port, '127.0.0.1', () => console.log(`API: http://localhost:${port}`));
// Expiration is enforced on every request; cleanup only reclaims old rows.
// Uploads: temporary and unreferenced files older than an hour (left by failed uploads) are removed.
const cleanup = () => {
  void sessions.removeExpired().catch(() => console.error('Expired-session cleanup failed'));
  void uploads.sweep().catch(() => console.error('Upload storage cleanup failed'));
};
cleanup();
const cleanupTimer = setInterval(cleanup, 60 * 60 * 1000);
cleanupTimer.unref();
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    clearInterval(cleanupTimer);
    const deadline = setTimeout(() => process.exit(1), 5000);
    deadline.unref();
    server.close(() => { void db.$disconnect().finally(() => process.exit(0)); });
  });
}
