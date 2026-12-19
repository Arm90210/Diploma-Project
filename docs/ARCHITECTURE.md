# Architecture, data model and HTTP contracts

This document states the rules in words: entities, constraints, privacy and each HTTP contract. The diagrams are in [DIAGRAMS.md](DIAGRAMS.md); the formulas are in [MATHEMATICS.md](MATHEMATICS.md).

## Simple modular monolith

React handles presentation, local player state, and HTTP requests. Express owns authentication, validation, business rules, uploads, and analytics queries. PostgreSQL stores identities, music metadata, interactions, and qualified events; local storage holds the audio bytes and covers. Prisma provides typed queries and versioned migrations. The frontend never imports the database client.

API code is grouped by domain under `apps/api/src/modules/` (15 modules, from `auth` to `discovery`; their dependencies are Figure 4 in [DIAGRAMS.md](DIAGRAMS.md)). A module typically has a router, a service, a `contract.ts` with runtime validation, and tests; the mathematics is in pure files with no database access. Client inputs always need runtime validation; TypeScript alone does not validate HTTP traffic.

## Core entities (implemented in Prisma)

The schema has 24 models; the social and community ones are described in their own sections below and in [COMMUNITIES.md](COMMUNITIES.md).

| Entity | Meaning and key constraints |
| --- | --- |
| User | Unique canonical email and username, password hash, optional consented coarse region, data origin |
| Artist | Catalog identity, nonunique display name (different artists may share names) |
| Track | Unique slug (lowercase words joined by hyphens, CHECK-enforced), primary artist, optional uploader (null for platform-curated tracks such as the seeded demo studies), positive duration, unique storage key, rights statement, cover key, origin; for uploads also the audio format, size and SHA-256, the cover format and the declaration time (CHECK `Track_upload_details`; one uploader cannot store the same audio twice) |
| Genre / TrackGenre | Unique genre name and many-to-many track membership |
| Playlist / PlaylistTrack | Owner and visibility; unique membership and position within each playlist |
| Like | One like per user/track with timestamp |
| Region | Stable unique code, ISO country code, optional parent for country/region/city hierarchy |
| ListeningEvent | One qualified event per server-issued playback session; timestamp, duration, completion, region snapshot, discovery source, origin |

All IDs are UUIDs, times are PostgreSQL timestamps with time zone, and analytics use UTC half-open intervals `[start, end)`. Store durations in milliseconds and completion as a fraction in `[0,1]`. The server derives completion from the track's duration and the unique timeline coverage it measured; total repeat playback can exceed the track duration (rules: policy `listen-v1`, below).

Initial indexes cover track/artist/uploader lookups, user history, regional/time windows, and track/time windows with an explicit origin filter. Compound keys prevent duplicate likes, memberships, and session counting. B-tree title indexes support exact/prefix strategies as query plans allow; they do not make arbitrary case-insensitive substring search efficient. Add trigram/full-text indexes after measuring real catalog queries.

SQL CHECK constraints enforce positive durations, nonnegative playlist positions, completion bounds, and requiring consent when a user's selected region is present. SQL constraints cannot enforce cross-table event qualification, consent provenance, or equal data origin; those require transactional service logic and tests. User region is current preference; event region is a consented snapshot, never silently rewritten when a user moves.

## Deletion and ownership

Deleting a user cascades playlists, likes, and events. Tracks restrict uploader deletion to avoid silently destroying a public catalog; an account deletion service must first remove or explicitly transfer the user's uploads, within a documented workflow. Artists/genres in use cannot be removed accidentally. Track deletion cascades related interactions. Region deletion clears event/user references but a region with children must be reassigned first. Deleting an account is not offered in the app.

Sessions, follows, blocks, communities, posts, comments, reactions, bans, reports and reviews arrived through later migrations (sections below). Not built: albums, and a history of playlist additions. `PlaylistTrack.addedAt` records when a track still in a playlist was added, but removing it deletes the row, so additions in a past window cannot be reconstructed; the trend score therefore omits that signal (MATHEMATICS.md §5).

## Event validity and duplicates (implemented as policy `listen-v1`, 2026-11-17)

1. Authenticated server starts a playback session tied to one user and track; it issues the UUID. Client-supplied random UUIDs are not trusted sessions.
2. Periodic sequenced heartbeats report playback progress. Server bounds elapsed listening by wall-clock time and playback state; paused time and seeking do not create listening time. Track unique media timeline intervals for completion; a seek to the end is not completion.
3. Qualify after at least `min(30 seconds, 50% of track duration)` of accumulated accepted playback. Keep partial progress in the session service, not the qualified-event table.
4. Insert at most one qualified event per session. A database unique key plus transactional upsert handles retries and concurrent reports. Add session persistence before enabling ingestion.
5. A genuine replay starts another session; enforce an initial per-user/track cooldown of 30 minutes for counted streams. Retain a policy version when implementing collection so later rule changes are documented.
6. Unique listeners count distinct users per track/window regardless of replays; cap repeat contribution per user/day in scoring. This reduces simple inflation but is not a claim of fraud-proof measurement.
7. Derive timestamp, identity, origin and consented coarse region on the server. Never trust them from a request body. Null region remains valid for non-geographic analytics.

## Privacy and reproducibility

Location selection is optional and explicit. Do not use GPS, stored raw IPs, or inferred city. At withdrawal, clear the profile region and historical per-user event region links; recompute any derived tables. Suppress all regional charts/comparisons below 10 distinct consented users per requested cohort, including comparisons and complementary slices that could reveal a hidden small group. Restrict available filters and use consistent windows to reduce differencing attacks. Suppression is a university-project safeguard, not a claim of formal differential privacy or guaranteed anonymity.

Tag synthetic users, tracks and events with `SYNTHETIC`. Every future query must explicitly select REAL or SYNTHETIC, never blend them by default. Generate from a fixed seed and a fixed reference date with known trends, regional preferences, cold-start cases, retries, and invalid playback examples. The generator is `src/modules/analytics/synthetic.ts` (`npm run db:synthetic`, currently `synthetic-v3`); its social layer (`social.ts`: communities, membership periods, follows, blocks, share-likes) uses a separate random stream, so the listening data stays identical to `synthetic-v2` and a test pins its hash. Synthetic communities and accounts never appear in the community, social or feed APIs. For personal preferences, include only accepted events and avoid exposing user-level records through public aggregate endpoints.

Backups, retention, production TLS, proxy trust, security headers and the security review are in [DEPLOYMENT.md](DEPLOYMENT.md) (step 7.1). Legal terms, a copyright takedown process and site-wide moderation are listed there as outside this project's scope. Development binds to localhost.

## Relationship overview

The full data model, all 24 models, is drawn in two diagrams: [Figure 8](DIAGRAMS.md#figure-8-data-model-music-library-and-listening) (music, library and listening) and [Figure 9](DIAGRAMS.md#figure-9-data-model-people-and-communities) (people and communities). The schema itself is `apps/api/prisma/schema.prisma`.

## Phase 1 HTTP contract

| Request | Success | Failure |
| --- | --- | --- |
| `GET /api/health` | 200: `status: ok`, service and phase | Process unreachable if stopped |
| `GET /api/ready` | 200: `status: ready`, `database: connected` after `SELECT 1` | 503: `status: unavailable`, `database: disconnected` |
| Unknown route | — | 404 JSON error |

Readiness does not inspect migration state. Requests use JSON; bodies larger than 32 KiB are rejected. The one exception is the bounded multipart upload route (step 2b.1, below). Database errors never return connection strings to clients.

## Catalog HTTP contract (implemented 2026-11-17)

Public and read-only; no session required and no user data exposed. Every query is restricted to `dataOrigin = REAL`, so synthetic evaluation tracks never appear in the product catalog.

| Request | Success | Failure |
| --- | --- | --- |
| `GET /api/catalog/tracks?q=&genre=&limit=&offset=` | 200: `{ tracks, total, limit, offset }`; `q` matches title, artist or genre (case-insensitive, ≤100 chars), `genre` is an exact case-insensitive name, `limit` 1–100 (default 50), `offset` 0–10000; ordered by creation time, then slug | 400 for unknown, repeated or out-of-range parameters |
| `GET /api/catalog/tracks/:ref` | 200: `{ track }`, `ref` is a UUID or slug | 400 malformed reference; 404 unknown or non-REAL track |
| `GET /api/catalog/genres` | 200: `{ genres: [{ name, trackCount }] }`, REAL tracks only, empty genres omitted | — |

A track is returned as `{ id, slug, title, artist: { id, name }, genres, durationMs, audioUrl, coverUrl }`. Storage keys, uploader, rights text and origin stay server-side. Keys beginning `static/` are bundled demo assets served by the frontend (`static/audio/study-0.wav` → `/audio/study-0.wav`). Uploaded files (`uploads/…`) are streamed by the API by track ID (`/api/media/audio/<id>`, `/api/media/covers/<id>`); any other key has a `null` URL.

The demo catalog is inserted by `npm run db:seed` (`src/modules/catalog/seed.ts`): one transaction, rows matched by a fixed artist ID, unique genre name and unique track slug, so re-running it updates the same rows and keeps track UUIDs stable. It never deletes other catalog data. The demo studies are marked REAL: they are actual playable catalog entries; "synthesized audio" is unrelated to the SYNTHETIC label, which is reserved for generated evaluation users and events.

## Library HTTP contract (implemented 2026-11-17)

All routes require a valid session. The owner is always the session user; IDs in the URL only choose the item, and a playlist owned by someone else returns 404 (its existence is not revealed). Mutations also require an exact allowed `Origin`; bodies must be JSON. Path IDs must be UUIDs (400 otherwise). Only REAL catalog tracks can be liked or added (404 otherwise).

| Request | Success |
| --- | --- |
| `GET /api/library` | 200 `{ library: { likedTrackIds, playlists: [{ id, title, isPublic, trackIds }] } }`, likes in like order, tracks in playlist order |
| `PUT` / `DELETE /api/library/likes/:trackId` | 204, idempotent |
| `POST /api/library/playlists` `{ title }` | 201 `{ playlist }`; title trimmed, 1–80 characters, no control characters; at most 200 playlists (409) |
| `PATCH /api/library/playlists/:playlistId` `{ isPublic }` | 200 `{ playlist }`; owner only (404 otherwise); the body must be exactly `{ isPublic: boolean }` (step 3.3) |
| `DELETE /api/library/playlists/:playlistId` | 204; memberships cascade |
| `PUT` / `DELETE /api/library/playlists/:playlistId/tracks/:trackId` | 204, idempotent; appended at the end; at most 500 tracks (409) |
| `POST /api/library/import` `{ liked, playlists: [{ title, trackIds }] }` | 200 `{ library, imported: { likesAdded, playlistsCreated, playlistsMerged, tracksAdded, skipped } }` |

Shared playlist pages (step 3.3): `GET /api/playlists/:playlistId` needs no session and returns `{ playlist: { id, title, isPublic, mine, owner: { username, displayName }, tracks: [catalog tracks in playlist order] } }` with `Cache-Control: no-store`. Playlists are private by default. A private playlist opens only for its owner (who sees `mine: true` and a preview note); a missing playlist, someone else's private playlist, a playlist by a synthetic account, or one whose owner has blocked the signed-in viewer all return the same 404. Blocking hides a playlist from the blocked account only; anyone holding the link while signed out can still open it, as with any public link. Only real tracks are listed. Public profiles (`GET /api/social/users/:username`) list the person's public playlists (`playlists: [{ id, title, trackCount }]`, up to 50, oldest first). The web app opens shared pages at `#playlist/<id>`; the library has a public switch, a copy-link button and a link to the page.

Concurrency: adding a track locks the playlist row (`FOR NO KEY UPDATE`) before computing the next position, so parallel additions never collide on the unique `(playlistId, position)` key. Positions only define order; removal leaves gaps rather than renumbering (renumbering under a non-deferrable unique key can conflict mid-update). Creating a playlist locks the owner row so the 200-playlist limit cannot be exceeded by parallel requests. The database also rejects blank titles (`Playlist_title_not_blank`).

Guests and import: guests keep likes and playlists in `localStorage` (per account ID or `guest`). After sign-in, the browser collection stored for *that account* is sent once to `/import` in one transaction (all or nothing). Legacy IDs and removed tracks are skipped and counted; likes are de-duplicated; a playlist whose title already exists is merged rather than duplicated, so a retry after a lost response is harmless. The browser copy is cleared only after the server confirms. The guest collection is not imported automatically into whichever account signs in next, because on a shared computer it may belong to someone else; it remains available when signed out. Joined communities remain browser-local until the communities step.

## Uploads and streaming (implemented 2026-12-19, steps 2b.1 and 2b.3)

Signed-in people publish tracks they made or may share. Uploaded tracks are REAL catalog tracks: everyone can find, play and seek them, and they count in statistics like any other.

| Route | Result |
| --- | --- |
| `POST /api/uploads/tracks` (multipart) | Fields `title` (1–200), `artist` (1–150; names containing "MusicSphere" are reserved), `genres` (1–3 existing genres), `rights` (the declaration version shown, currently `1`), optional `rightsNote` (≤ 300); files `audio` (required) and `cover` (optional). 201 `{ upload }`; 400 bad form; 409 same audio file already uploaded by you; 413 too large; 422 file content refused; 429 daily limit or an upload already in progress |
| `GET /api/uploads/tracks` | `{ genres, uploads: [{ track, audio: { format, bytes }, cover, rightsStatement, declaredAt }] }`, your uploads newest first |
| `DELETE /api/uploads/tracks/:trackId` | 204; your own uploads only (404 otherwise). Removes the track with its likes, playlist entries, listens, reviews and files, and an artist left without tracks |
| `GET /api/media/audio/:trackId` (public) | The uploaded audio of a REAL track: `Accept-Ranges: bytes`, single ranges answered 206 (`bytes=a-b`, `a-`, `-n`), 416 past the end, several ranges answered with the whole file, `If-Range` and `If-None-Match` by the file's SHA-256 ETag, `Cache-Control: no-cache` so a deleted upload stops playing at once |
| `GET /api/media/covers/:trackId` (public) | The cleaned cover image, no ranges |

Checks, all from the file's bytes (never its name or the browser's type):
- Audio: WAV (PCM 8/16/24/32-bit or float, consistent format block, data chunk within the file), FLAC (STREAMINFO first, a CRC-checked frame header after the metadata, and the last frame reaching the stated length, so a cut file is refused) or MP3 (MPEG Layer III; every frame walked from the first, ≥ 10 frames covering ≥ 95 % of the file, one sample rate; a Xing/Info/VBRI header frame is not counted). The duration stored is the one these structures give; 5 s to 20 min; at most 60 MB.
- Covers: PNG, JPEG or WebP; size read from the header; 200–6000 px a side; at most 5 MB; animated images refused. Embedded metadata is removed before storing: PNG text, time and EXIF chunks; JPEG EXIF/XMP/IPTC application segments and comments (JFIF, ICC profile and Adobe colour segments are kept); WebP EXIF and XMP chunks. Images are not re-encoded, so a JPEG's EXIF rotation is lost with the rest of the EXIF data.

Storage and cleanup:
- Files live in `apps/api/storage` (or `STORAGE_DIR`), outside the web root and ignored by git, as `uploads/audio/<uuid>.<ext>` and `uploads/covers/<uuid>.<ext>`. Keys are pattern-checked before any path is built; client file names are never used.
- The request body streams to `tmp/<uuid>.part` (busboy; at most 2 files, 8 fields, 1 KB per field, 65 MB in all). Only after both files pass and the database checks succeed is the audio moved into place. If the database write fails, the stored files are removed again; the temporary file is removed in every outcome. A dropped connection or a part over its limit stops reading at once: every unfinished file part is discarded, so the request ends, its temporary file is removed and the person's upload slot is freed, even when the browser stops sending part-way through the cover.
- An hourly sweep (also at startup) deletes temporary files and stored files that no track refers to, once they are over an hour old, so a crash between steps leaves nothing behind for long.

Limits and abuse: one upload at a time per person and four at a time overall (429), ten uploads per person per 24 hours (checked before the body is read), and the same Origin check and SameSite session cookie as every other change. The rights statement stored with the track names the declaration version, the time it was accepted and the uploader's note; it stays server-side (shown only in your uploads).

## Player and queue (implemented 2026-12-19, step 2b.4)

The player is one `<audio>` element in the web app (`usePlayer`), driven by a queue kept as plain data (`lib/queue.ts`, unit-tested without a browser):

- **Entries, not track IDs.** Each queued item has its own key, so the same track can be queued twice and Next, Previous and Remove act on the right copy.
- **Shuffle you can see.** Turning shuffle on reorders only what is up next; the drawer shows that order and Previous walks back along it. Turning it off restores the earlier order, with tracks added meanwhile at the end.
- **Previous** restarts the track after 3 seconds of playback, otherwise goes to the previous entry. **Next** is disabled at the end of the queue unless repeat covers the whole queue. Repeat cycles off → whole queue → this track.
- **Queue drawer:** now playing, up next (play, move up/down, remove, clear) and earlier entries. On phones, where the player bar has no room for them, the drawer also holds the Shuffle and Repeat buttons.
- **Seeking** while dragging moves only the shown time; the audio seeks once on release, so a streamed upload fetches one byte range instead of one per step. Keyboard use of the slider seeks at once.
- **Keyboard shortcuts** (`lib/shortcuts.ts`): Space or K, ← / → (5 s), Shift + N / Shift + P, M. They are ignored while typing, on focused buttons, links and sliders (which keep their own keys), in dialogs, and with Ctrl, Alt or Cmd held.
- **System media controls** (Media Session API, where the browser supports it): title, artist and cover on the lock screen or in the browser's media hub; play, pause, previous, next and seek from there or from media keys.
- **Errors:** a track that cannot be loaded (for example an upload deleted while queued) stops playback with a message naming it; an interrupted `play()` caused by switching tracks is not reported as an error. Volume is remembered in the browser; mute keeps the level to return to.

The listening rules (step 4.x) are unchanged: seeks, restarts and skips reach the server as heartbeats, which decide what counts.

## Listening HTTP contract (implemented 2026-11-17)

Formal definition of crediting and qualification: MATHEMATICS.md section 0. Partial progress is stored in `PlaybackSession` (sequence, last position/state/time, accepted milliseconds, merged coverage intervals as JSON); only counted listens become `ListeningEvent` rows (unique `playbackSessionId`, `policyVersion`).

| Request | Notes |
| --- | --- |
| `POST /api/listening/sessions` `{ trackId, source }` | Session + origin + JSON. Track must be REAL and the user's origin must equal the track's (409 otherwise). At most 30 sessions per user per minute (429). Returns `{ session }` with `heartbeatIntervalMs` and `qualifyAfterMs`. |
| `POST /api/listening/sessions/:id/heartbeats` `{ sequence, positionMs, playing }` | Exactly these keys. Locks the session row, applies the policy, qualifies/counts in the same transaction. Older or repeated sequences are ignored. Someone else's session: 404. Ended or older than 6 h: 409. |
| `POST /api/listening/sessions/:id/end` `{}` or a final heartbeat | Idempotent. |
| `GET /api/listening/history?limit=1..50` | Signed in; the caller's counted listens, most recent first, with `total`. |
| `GET /api/listening/stats?range=7d\|30d\|all` (default 30d) | Signed in; the caller's own statistics over the last 7 or 30 UTC days including today, or all time. The response is `{ stats: { range, window, rules, totals, genres, artists, tracks, activity, others } }`:<br>• totals: listens, accepted listening time, tracks, artists and active days, from every counted listen;<br>• genre and artist shares: the recommendation vector, at most 3 listens per track and UTC day, multi-genre tracks split;<br>• the 5 most-played tracks and listens per day (none for all time);<br>• `others`: 1 − total variation distance between the caller's genre mix and that of all other REAL listeners in the same window, only when there are at least 10 of them. Nothing about another person is returned.<br>REAL data only. |
| `GET /api/listening/tracks/:trackId/stats` | Public. REAL counted listens and distinct listeners, all time, shown only when there are at least 10 distinct listeners (otherwise `null`); `yourListens` only for a valid session cookie. |

Identity, time, origin and region are always server-derived. The region snapshot is the user's region, which by the existing CHECK can only be set with location consent; there is no region-selection UI yet (Music Pulse step), so it is currently null. The browser reports only for signed-in users and catalog tracks; guests and local files are never recorded. A session starts on actual playback, not on selection. Source is `SEARCH` while searching, `PLAYLIST` from Your library, otherwise `CATALOG`.

## Music Pulse and location (implemented 2026-11-17)

| Request | Notes |
| --- | --- |
| `GET /api/pulse?origin=REAL\|SYNTHETIC&region=XX` | Public aggregates for one origin (never blended). REAL closes at today's UTC midnight (complete days); SYNTHETIC closes at the stored dataset's fixed reference date. Returns windows, rules, summary, capped genre shares, daily unique listeners with 7-day moving average, trend rows with every component, popularity list, and per-region comparison by total variation distance. A cohort under 10 distinct listeners returns no numbers at all (`suppressed`); per-day values, previous-week counts, popularity entries and region rows under 10 are hidden individually. 404 when no synthetic dataset exists. |
| `GET /api/pulse/regions` | Country-level regions (reference data from `npm run db:seed`). |
| `GET /api/pulse/communities?origin=SYNTHETIC` | The synthetic demonstration communities with member counts, for the Music Pulse selector. Other origins are 400. |
| `GET /api/pulse/communities/:slug?origin=REAL\|SYNTHETIC` (default REAL) | Community Pulse (step 6b.3): `{ pulse: { community, dataset, windows, membership: { now, weekAgo, joined, left }, suppressed, listening, stayed, trending, popular } }`. REAL needs a session (communities are visible only when signed in) and counts only members with `discoverable`; SYNTHETIC is public. Origins never mix: a synthetic slug with origin REAL is 404, and so is the reverse. Under 10 eligible listeners this week, `listening`, `stayed`, `trending` and `popular` are empty. Rules in COMMUNITIES.md. |
| `GET` / `PUT` / `DELETE /api/location` | Session required; PUT/DELETE need a trusted origin. PUT `{ code, consent: true }` sets the region and consent time; moving keeps earlier events' snapshots. DELETE clears region and consent and removes the region from all of the user's past events in one transaction. |

Computation loads 34 days of one origin's events and runs the pure `computePulse`. Community Pulse loads only the membership periods overlapping the last 14 days, those members' events and this week's likes, then runs the pure `computeCommunityPulse`. This is adequate for the demonstration volumes (≈35 000 synthetic events); larger data would need SQL aggregation or materialized daily tables (Phase 7). The synthetic dataset (`npm run db:synthetic`) is deterministic (generator `synthetic-v2`, seed 20261117, reference date 2026-11-16, 900 users in 16 countries plus Iceland with 8 listeners — deliberately below the privacy threshold — 36 tracks, 8 weeks; each country's genre taste is a seeded Dirichlet(2) draw, not a claim about the real country); its parameters and planted truth are stored in `SyntheticDataset`. (`synthetic-v1`, used before 2026-11-17 evening, had 600 users in 5 hand-specified regions.)

**Countries and map.** Regions are the 236 countries and territories with an ISO 3166-1 alpha-2 code in Natural Earth 1:50m Admin 0 (public domain), seeded by `npm run db:seed`. `scripts/build-world-map.py` projects them with Equal Earth (an equal-area projection suited to thematic maps), simplifies outlines (Douglas–Peucker, 0.35 px; closed rings split at their farthest vertex) and writes `apps/web/public/geo/countries.json` (≈160 KiB, served statically) and `apps/api/src/modules/analytics/countries.ts`. Three features without a code (Somaliland, N. Cyprus, Siachen Glacier) are drawn but not selectable; Antarctica is omitted. The Pulse map colours countries with a single-hue sequential ramp (listeners, share of one chosen genre, or similarity = 1 − TV to the selected country); a categorical "leading genre" map was rejected because six genre colours cannot all stay distinguishable for colour-blind readers when any two can be neighbours (validated with the dataviz palette checker). Countries under 10 listeners are grey. Small countries get clickable dots; the country list remains the accessible alternative. Regenerating replaces only the generator's own rows (accounts ending `@synthetic.invalid`, tracks `syn-track-*`); synthetic accounts cannot sign in and synthetic tracks never appear in the catalog.

Known privacy limitation: with "All regions" selected, global numbers minus visible regions can narrow down hidden regions plus people without a region. Filters are restricted (origin and one region) and windows are fixed to reduce differencing, but this is not formal anonymity.

## Recommendations (implemented 2026-11-17)

`GET /api/recommendations?limit=1..20` (session required, `no-store`) returns `{ recommendations: [{ track, reason }], basis, rules }`. It uses REAL data only: counted listens of real accounts in the last 180 days on REAL catalog tracks. Tracks the user heard in that window or liked are excluded. Personal picks (`reason: neighbours`) use the cosine-neighbour method of MATHEMATICS.md section 1 with 20 neighbours and require at least 5 similar listeners; otherwise platform popularity (`popular`) is used, and a short list is completed with unheard catalog tracks (`catalog`). Explanations are qualitative ("similar listeners play this") and never name or count other people. Plays started from Discover → For you are recorded with source `RECOMMENDATION`. The model is refitted per request, which is adequate for the demonstration's data volume.

## Follows, friends and blocks (implemented 2026-12-18, step 3b.1)

Tables `UserFollow` (follower → followed) and `UserBlock` (blocker → blocked), both with composite primary keys, a reverse index, cascade deletion with the account and a SQL CHECK against self-edges (`UserFollow_not_self`, `UserBlock_not_self`). Friends are mutual follows, computed, not stored.

All routes require a session; mutations also require a trusted `Origin`. The acting user always comes from the session; the URL only names the other person by username (`^[a-z0-9_]{3,40}$`, otherwise 400).

| Route | Result |
| --- | --- |
| `GET /api/social/me` | `{ social: { following, followers, friends, blocked } }`, each a list of `{ username, displayName }` sorted by username |
| `GET /api/social/users/:username` | `{ profile: { username, displayName, joinedAt, followerCount, followingCount, relationship: { self, following, followedBy, friends, blocking }, playlists: [{ id, title, trackCount }] } }` — never email; public playlists only (step 3.3) |
| `PUT` / `DELETE /api/social/follows/:username` | 204, idempotent. 400 `SELF`; 404 unknown, synthetic, or a user who blocked you; 409 `BLOCKED` if you block them; 409 `LIMIT` above 1000 follows |
| `PUT` / `DELETE /api/social/blocks/:username` | 204, idempotent. Blocking deletes follows in both directions; unblocking does not restore them. 400 `SELF`; 409 `LIMIT` above 1000 blocks |

Visibility rules: only REAL accounts take part (synthetic analytics users never appear). Someone who blocked you does not exist for you (404), so the block is not revealed; other people's follower lists are not exposed, only counts. A follow and a block between the same two people lock both account rows in a fixed order, so no follow can survive a concurrent block.

## Communities and membership (implemented 2026-12-18, step 3b.2)

Tables: `Community` (unique slug, name, description, type `USER`/`ARTIST`/`GENRE` with its artist or genre target, owner, data origin), `CommunityMember` (current membership, role `OWNER`/`MODERATOR`/`MEMBER`) and `MembershipPeriod` (history: `joinedAt`, `leftAt`). Database rules: slug format, non-blank name, exactly the target the type needs, at most one OWNER member per community (partial unique index), at most one open period per user and community, and `leftAt ≥ joinedAt`. Deleting a community removes its members and history; an account that owns a community cannot be deleted until ownership moves.

All routes require a session; changes also require a trusted `Origin`. The acting user comes from the session; the URL slug (`^[a-z0-9]+(-[a-z0-9]+)*$`, 3–60) and username only select what to act on.

| Route | Who | Result |
| --- | --- | --- |
| `GET /api/communities?q=&type=&mine=&limit=` | anyone | Up to 50 REAL communities by member count: `{ slug, name, description, type, target, memberCount, createdAt, myRole }` |
| `POST /api/communities` | anyone (≤ 10 owned, ≤ 200 joined) | 201; creator becomes OWNER with an open period. 409 `SLUG_TAKEN`, 404 `TARGET_NOT_FOUND` |
| `GET /api/communities/:slug` | anyone | Details plus `owner` (null if the owner blocked you) |
| `PATCH` / `DELETE /api/communities/:slug` | owner | Edit name/description; delete. Others get 403 |
| `GET /api/communities/:slug/members` | anyone | Owner, moderators, then members by join time; people who blocked you are left out |
| `PUT` / `DELETE /api/communities/:slug/membership` | anyone | Join (opens a period) / leave (closes it); idempotent. The owner gets 409 `OWNER_MUST_TRANSFER` |
| `PUT /api/communities/:slug/members/:username/role` | owner | `{ role: MODERATOR \| MEMBER }`; 404 `NOT_MEMBER` |
| `PUT /api/communities/:slug/owner/:username` | owner | Transfer to a member; the old owner becomes a moderator |

Membership changes lock the community row, so joins, leaves and transfers on one community happen one at a time. Posts arrive with step 3b.3; bans and removing members with 3b.4.

## Community posts, replies and reactions (implemented 2026-12-18, step 3b.3)

Tables: `CommunityPost` (community, author, text ≤ 2000, optional REAL track, `createdAt`, `editedAt`, `deletedAt`), `PostComment` (post, author, optional parent, text ≤ 1000, same timestamps) and `PostReaction` (one row per post and person, type `LIKE`/`LOVE`/`FIRE`/`WOW`). Database rules: live rows have non-blank text and deleted rows none (a deleted post also loses its track); edits and deletions never precede creation; a trigger keeps each reply on its parent's post, only one level deep, and stops a comment from moving to another post. Posts are indexed by community and time, comments by post and time. Deleting a community removes its posts, comments and reactions; deleting an account removes that person's posts, comments (with the replies under them) and reactions.

All routes require a session; changes also require a trusted `Origin`. The acting user comes from the session; slugs and UUIDs in the URL only select what to act on.

| Route | Who | Result |
| --- | --- | --- |
| `GET /api/communities/:slug/posts?limit=&before=` | anyone | Up to 50 posts, newest first; `before` is the last post id of the previous page. Each post: `{ id, community, author, body, track, createdAt, editedAt, commentCount, reactions, myReaction, mine }` |
| `POST /api/communities/:slug/posts` | members | `{ body, trackSlug? }` → 201. 403 `MEMBERS_ONLY`, 404 `TRACK_NOT_FOUND` |
| `GET` / `PATCH` / `DELETE /api/posts/:id` | anyone / author / author | Read; edit `body` and/or `trackSlug` (null removes it); delete. Others get 403 `FORBIDDEN` |
| `GET /api/posts/:id/comments` | anyone | Top-level comments in time order, each with `replies` |
| `POST /api/posts/:id/comments` | members | `{ body, parentId? }` → 201. A reply to a reply is 400 `INVALID`; at most 500 comments per post (409 `LIMIT`) |
| `PATCH` / `DELETE /api/comments/:id` | author | Edit `{ body }`; delete |
| `PUT` / `DELETE /api/posts/:id/reaction` | members / anyone | Set or change `{ type }`; remove (idempotent, also after leaving) |

Visibility rules: blocks hide content both ways. You see no post or comment by someone you blocked or who blocked you, nor the replies under such a comment, and replying or reacting to it is 404, so the block is not revealed. A deleted post disappears together with its thread. A deleted comment stays as a placeholder (`deleted: true`, no author or text) only while it has visible replies. Leaving a community stops new posts, comments and reactions, but authors can still edit and delete what they wrote.

Concurrency: writes take a shared lock on the community row, which a leave must wait for, so nothing is written by someone whose leave has already committed. Comments and reactions also lock their post, so the comment limit cannot be raced and nothing is added to a post being deleted. Moderator removal, reporting and posting limits are in the next section.

## Moderation: removal, bans, reports and posting limits (implemented 2026-12-18, step 3b.4)

Tables: `CommunityBan` (community, person, who banned, when) and `ContentReport` (community, reporter, exactly one post or comment, reason `SPAM`/`HARASSMENT`/`HATE`/`OFF_TOPIC`/`OTHER`, note ≤ 300, and once resolved: when, by whom and `REMOVED`/`DISMISSED`). Posts and comments gain `deletedById`. Database rules: only deleted content names who deleted it; nobody bans themselves; a report has exactly one target and is either open or fully resolved; one open report per person and target (partial unique indexes). Deleting a community removes its bans and reports.

Authority follows role rank, OWNER > MODERATOR > MEMBER, where a former member counts as MEMBER. You act only on people below you: moderators on members, the owner on moderators too.

| Route | Who | Result |
| --- | --- | --- |
| `DELETE /api/posts/:id`, `DELETE /api/comments/:id` | author, or a moderator/owner above the author | Deletes and records who; a removed comment's placeholder says `removed: true`. Blocks do not shield content from removal |
| `GET /api/communities/:slug/bans` | owner, moderators | Up to 500 bans, newest first, with who banned |
| `PUT` / `DELETE /api/communities/:slug/bans/:username` | owner, moderators (downward) | Ban ends membership (closing its period) and makes joining 403 `BANNED`; works on non-members too. Lift. Both idempotent |
| `POST /api/posts/:id/report`, `POST /api/comments/:id/report` | anyone who can see it, not the author | `{ reason, note? }` → 204; reporting again while open does nothing |
| `GET /api/communities/:slug/reports?status=OPEN\|RESOLVED&limit=` | owner, moderators | Open reports oldest first, or resolved newest first (≤ 100), each with reporter and target (text null once deleted) |
| `PUT /api/reports/:id` | owner, moderators | `{ action: REMOVE \| DISMISS }`: closes every open report on that content; REMOVE also deletes it (rank rule applies). 409 `RESOLVED` if already closed |

Deleting content by any route closes its open reports as `REMOVED`. Posting limits per person over a sliding window, deleted content included: 10 posts an hour, 60 comments an hour and 20 reports a day (429 `RATE_LIMITED`). The person's user row is locked while counting, so parallel requests cannot pass a limit together; a ban locks the community row like a leave, so no post, comment or reaction lands after a ban commits.

## Ratings and reviews (implemented 2026-12-19, step 3.4)

`Review(userId, trackId)` is the primary key, so each person has at most one review per track; saving again replaces it. `rating` is a SMALLINT with the database CHECK `Review_rating_range` (1–5); `body` is optional text up to 1000 characters (line breaks allowed, no other control characters); `isPublic` defaults to false. Reviews cascade with their author and their track.

| Route | Result |
| --- | --- |
| `GET /api/reviews/tracks/:trackId` (no session needed) | `{ summary: { count, average, distribution }, mine, reviews: [{ author: { username, displayName }, rating, body, createdAt, mine }] }`, the 50 newest public reviews; `Cache-Control: no-store` |
| `PUT /api/reviews/tracks/:trackId` `{ rating, isPublic, body? }` | 200 `{ review }`: creates or replaces your review; visibility is always stated explicitly |
| `DELETE /api/reviews/tracks/:trackId` | 204, idempotent; removes only your own review |

Visibility rules:
- A private review is returned only to its author (`mine`) and is left out of every count, list and feed. The summary (count, mean to one decimal, 1–5 distribution) covers public ratings only, so no private rating can be inferred from it.
- The summary is the same for everyone. The list leaves out people you blocked or who blocked you (when signed in); as with public playlists, a signed-out reader sees every public review.
- Only REAL tracks can be reviewed (synthetic or unknown tracks are 404), and reviews by synthetic accounts are never shown or counted.
- The author is always the session user; a body naming another user or track is rejected.

The track page shows the summary, your own review (with Edit and Delete, and a note when it is private) and the public reviews. Public reviews also appear in the feed (below).

## Activity feed and sharing settings (implemented 2026-12-18, step 3b.5)

`User.shareLikes` (default false) is the only sharing setting so far; listening activity is never shared. `GET` / `PUT /api/social/settings` read and change it (`{ shareLikes: boolean }`, trusted `Origin`).

| Route | Result |
| --- | --- |
| `GET /api/feed?limit=&before=` | Your feed, newest first: live posts in REAL communities you belong to or written by people you follow (anywhere), and likes of REAL tracks by people you follow who share likes. Entries `{ kind: POST, post }` or `{ kind: LIKE, person, track }` with `at` and `key`; `next` is the cursor for the following page Public reviews of REAL tracks by people you follow are included too (step 3.4), placed at the time the review was first written. |
| `GET /api/feed?user=<username>` | One person's activity for their profile page: their posts, their likes only while they share them (yourself: always), and their public reviews (step 3.4; private ones never). 404 for unknown, synthetic or blocked-either-way people |

Blocks hide everything both ways. The cursor is `<ISO time>~<key>`; each source is read up to `limit + 20` rows at or before that time and merged by `(at, key)`, so only more than 20 entries in the same millisecond could be skipped.

Web screens (step 3b.5): `#communities` (your feed, explore/search/create), `#community/<slug>` (posts with track links, replies, reactions, reports; members with role, ownership and ban actions; a Moderation tab for owners and moderators with the report queue and bans; owner delete), `#user/<username>` (follow, block, recent activity) and, on your own profile, friends/following/followers/blocked and the share-likes switch. The illustrative communities and browser-only joining are gone.

## Community suggestions (implemented 2026-12-18, step 6b.2)

`User.discoverable` (default false) is the opt-in for discovery: only those users' listening and memberships count in community centroids and friend shares. Anyone signed in receives suggestions, computed from their own listening. Settings now accept `{ shareLikes?, discoverable? }` (at least one, booleans only).

| Route | Result |
| --- | --- |
| `GET /api/discovery/communities?limit=1..20` (default 6) | `{ suggestions, rules, discoverable }`. Each suggestion is `{ community, basis: match \| metadata \| popular, score, used, similarity, artists, friendsHere }` |

The service loads REAL data only: 180 days of counted listens, current memberships, follows, blocks, and opted-in users. It runs the pure `discoverySignals` and `rankCommunities` (`src/modules/discovery`).
- Communities the viewer belongs to or is banned from are left out.
- The friend signal is reduced to a yes/no "some of your friends are members": never who, never how many.
- Explore shows "Suggested for you" with the score, plain-language reasons and the rules. The profile has the opt-in switch.

## Community extension

See [Communities and social discovery](COMMUNITIES.md) for the social entities, membership history, community preference vectors, matching score, Community Pulse privacy rules and the evaluation (`npm run communities:evaluate`, results in [EVALUATION-COMMUNITIES.md](EVALUATION-COMMUNITIES.md)).
