# Development progress

## 2026-11-13 — Phase 1 foundation

### Implemented

- Empty workspace initialized as an npm workspace with React/TypeScript/Vite/Tailwind frontend and Express/TypeScript backend.
- Responsive foundation screen with real API/database connection checks, retry action, and honest feature-status labels.
- API liveness, database connectivity readiness, safe JSON errors, body-size limit, Helmet headers, and shutdown handling.
- PostgreSQL Compose configuration and local environment example; development services bind to loopback.
- Prisma schema, generated initial SQL migration, analytical indexes, unique keys, and SQL CHECK constraints.
- MVP/final scope, architecture and entity explanations, phase acceptance criteria, data validity/privacy rules, and mathematical evaluation plan.

### Verified

| Check | Result |
| --- | --- |
| Dependency installation | Completed; lockfile created. See advisory status below. |
| TypeScript checks for both apps | Passed with `npm run typecheck` |
| Production builds for both apps | Passed with `npm run build` |
| API HTTP tests | All 6 passed, using the tsx test runner outside the socket-restricted sandbox |
| Prisma schema validation | Passed using Prisma 6.19 CLI |
| Prisma client and migration SQL generation | Passed; engine cache access required execution outside sandbox |
| Development startup | Vite on 5173 and Express on 3001 started successfully |
| Integrated `/api/health` through Vite proxy | HTTP 200 with `status: ok` |
| Integrated `/api/ready` without PostgreSQL | HTTP 503 with safe `database: disconnected` response, as expected |

### Unverified and limitations

- Migration application, SQL CHECK execution, relational behavior, and the real-database readiness success path have **not** been integration-tested. Docker and PostgreSQL are not installed here. Readiness success is tested with an injected dependency, not a live database.
- Automated browser inspection failed because the in-app browser returned a session-access error. Responsive styles are implemented but visual rendering and browser interactions are not verified.
- The environment uses Node 20.20.2 with npm 12.2.2, an unsupported pairing according to npm's own warning. Build/tests passed, but Node 24 with its bundled npm is recommended.
- npm 12 blocked dependency lifecycle scripts. Prisma client generation was run explicitly; Vite build and tsx execution succeeded. On a clean machine, follow the documented `db:generate` step and do not assume automatic postinstall generation.
- Installation reported 4 high-severity dependency advisories. Detailed audit status is recorded below. Do not consider this foundation cleared for deployment.
- Authentication, upload safety, audio playback, social features, event validation/consent enforcement, synthetic generator, mathematical models, and analytics are planned rather than implemented.

### Next session

Finish Phase 1's database verification on local PostgreSQL: start Compose, run `npm run db:migrate`, then confirm `/api/ready` returns 200. Inspect migration constraints and indexes. Resolve dependency advisories before deployment. Begin Phase 2a with authentication/session design and its focused tests, then add the catalog and playback. Keep each step runnable and update this log.

### Dependency advisory status

The install summary reported **4 high-severity advisories**. Two subsequent online `npm audit --json` attempts failed at the registry's bulk advisory endpoint, so package identities and fixes could not be reliably retrieved. An offline audit reported zero, but that is not a current registry check and does not supersede the install warning. No forced major-version update was applied. Re-run `npm audit` with a compatible Node/npm installation and working registry access, review the dependency paths, apply appropriate upgrades, and repeat affected checks before deployment.

## 2026-11-14 — MusicSphere concept update

Adopted MusicSphere branding and added the Communities + Friends design. Updated scope and delivery gates, planned social entities, matching/evaluation model and Community Pulse rules. Friends initially means mutual follows; public communities come first. The initial migration remains unchanged. This update implements branding and planning only; social features and algorithms are not yet implemented.

## 2026-11-14 — Step-by-step execution plan

Added STEPS.md with numbered implementation tasks and demonstration gates, preserving the established phase numbering. Rechecked environment: Node 20.20.2/npm 12.2.2 remain mismatched; Docker, psql and initdb are absent from PATH. Next task is 1.2, followed by local database setup. No new application functionality is claimed by this planning update.

## 2026-11-14 — Step 1.2 completed

Installed Node 24.22.3 with npm 11.19.1 through existing nvm. Activate with `source ~/.nvm/nvm.sh && nvm use` in the project directory. System runtime/default shell configuration was not replaced. Root package engines now specify Node 24 and npm 11.

Online audit identified four high advisories through Prisma tooling dependencies (`deepmerge-ts`, `effect`, `@prisma/config`, `prisma`). Upgraded Prisma/client/adapter together to 7.10.1 rather than forcing transitive major-version overrides. The updated online installation audit reported zero vulnerabilities. Added prisma.config.ts for CLI database configuration and PrismaPg for the runtime pool. Existing SQL migrations are unchanged.

Verified with Node 24: schema validation, client generation, both TypeScript checks, both production builds and all six HTTP tests passed. Compiled database client/adapter initialization also passed. These checks supersede the earlier runtime mismatch and unresolved advisory notes. Live database connectivity and migration application still await step 1.3–1.4; no PostgreSQL server is installed yet.

## 2026-11-14 — Steps 1.3 and 1.4 completed

Docker initially failed because running kernel 7.2.15 had no matching modules after an upgrade. After the user rebooted into 7.3.4 and started PostgreSQL with Compose, the initial migration applied successfully. Running migrate deploy again reported no pending migrations.

Added `npm run test:db -w apps/api`: a real PostgreSQL integration check that verifies the ten application tables and six CHECK constraints, exercises all six CHECK constraints plus a foreign key and duplicate-like uniqueness, and verifies HTTP 200 readiness through the actual Prisma database dependency. It creates fixtures inside a transaction that is intentionally rolled back. The test initially used the old error metadata layout; corrected it to inspect Prisma 7 adapter SQLSTATE and reran successfully. Compiled API build also passed. Step 1.5 browser verification remains pending.

## 2026-11-14 — Step 1.5 completed; Phase 1 foundation verified

Started the frontend/API with Node 24 and inspected the live homepage at http://127.0.0.1:5173 in the in-app browser. Frontend, API and PostgreSQL indicators all showed Connected after using Check connections. Visually inspected the desktop layout; roadmap and overview links navigated to the correct sections. Old browser tabs retained connection-error pages after the reboot; a fresh tab loaded successfully. Mobile viewport and broader accessibility testing remain later work.

The README startup sequence has now been exercised across dependency installation, generation, database startup, migration and dev startup. Phase 1 is complete for the current local environment. Next: step 2a.1, account/session contracts and migration.

## 2026-11-14 — Step 2a.1 completed

Added Session model and applied a new additive migration with token-hash uniqueness/format, expiration ordering, user foreign key and cascade deletion, plus lookup/cleanup indexes. Documented planned endpoint contracts, input rules, cookie policy, origin checks and throttling in AUTHENTICATION.md. No auth routes are implemented yet.

Schema validation, client generation, migration application, both builds, six HTTP tests and real-database integration passed. Database tests now cover session CHECK constraints, unknown users, duplicate token hashes, cascade deletion and indexes; fixtures roll back. Expiry rejection in authentication middleware remains future work. Next: 2a.2 registration, password hashing and input validation.

## 2026-11-14 — Step 2a.2 completed

Implemented POST /api/auth/register with canonicalized profile input, password validation, scrypt hashing, safe response fields and generic duplicate handling. Added Origin/content-type/body-size protection, bounded per-IP throttling and concurrent-hash limits. Production startup requires explicit HTTPS APP_ORIGINS.

Both builds, all 12 unit/HTTP tests and the PostgreSQL integration test passed. Live database checks now verify stored hashes, password verification, and separate email/username duplicate conflicts with rolled-back fixtures. Local hash timing was about 195 ms. Registration API is available; no registration screen or login behavior yet. Next: 2a.3 login, session middleware, current-user and logout.

## 2026-11-14 — Step 2a.3 completed

Added login, current-user and logout endpoints; reusable cookie/session middleware; transactional token rotation; seven-day absolute expiration; startup/hourly expired-session cleanup; and bounded per-IP/account login limits. Raw tokens appear only in HttpOnly cookies; PostgreSQL stores their hashes. Registration and login share a two-operation concurrency bound.

Both builds, all 22 unit/HTTP tests and both PostgreSQL integration tests passed. Live lifecycle verification covered stored token hashes, safe response fields, persistence across new API instances, generic failed credentials, preservation of the old session on failed login, successful rotation, independent devices, idempotent logout, exact expiration boundary and account-deletion revocation. Fixture accounts/sessions were cleaned up. Secure cookie flags were verified at HTTP-header level; actual browser login/HTTPS testing remains for the UI/deployment steps. No additional migration or dependency was required. Next: 2a.4 account screens and profile editing.

## 2026-11-16 — Interface presentation milestone

Built a responsive MusicSphere interface: discovery dashboard, genre/search filtering, original artwork, eight generated audio studies, persistent audio player (seek/volume/queue/shuffle/repeat), local likes and playlists, community previews, synthetic regional charts, local audio opening, account dialogs, and profile editing. Profile display-name updates use an authenticated, origin-checked API and persist in PostgreSQL; ownership comes from the session.

Preview collections are browser-local and partitioned by account. Community member counts and charts are illustrative; joining is local and draft posts last for the current visit. No live social network, recommendations, cloud music uploads, or real analytics are claimed. Audio and artwork are original generated assets; reproduce with `python3 scripts/generate-demo-assets.py`.

Verified production build and 23 API tests; live database tests cover sessions and profile persistence. Browser checked desktop and 390px mobile layouts, audio playback with advancing time, likes, playlist creation and adding tracks, community/chart navigation and account dialog. This milestone improves presentation coverage; it is not a claim that 40% of the full research/backend scope is complete.

## 2026-11-17 — Database-backed catalog

Handoff check: local `main` and `origin/main` were the same commit (`ab4fd0e`) and every tracked source/doc file on the development machine matched it byte for byte, so there was no uncommitted work. README and STEPS were behind the code (account screens/profile editing already existed); both are corrected.

### Implemented

- Migration `202611170001_catalog`: adds a unique `Track.slug` with a format CHECK (`Track_slug_format`) and makes `Track.uploaderId` optional so platform-curated tracks need no fake uploader account. Existing rows would be back-filled with their UUID as slug. Uploader deletion is still restricted.
- Repeatable seed (`npm run db:seed`): the eight original studies, one artist with a fixed ID, four genres. One transaction; rows matched by ID/name/slug, so re-seeding keeps track UUIDs stable and never deletes other data. Demo tracks are REAL catalog entries (see ARCHITECTURE.md for why synthesized audio is not SYNTHETIC data).
- Public read-only endpoints `GET /api/catalog/tracks`, `/tracks/:ref`, `/genres` with strict, bounded query validation, REAL-only filtering and an explicit public projection (no uploader, rights text or origin). Contract in ARCHITECTURE.md.
- Frontend loads tracks from the API (`useCatalog`), with honest loading, error-with-retry and empty-catalog states; the player starts empty and is primed when the catalog arrives. Editorial mixes reference slugs. Genre tabs derive from catalog genres (now alphabetical). Visual design unchanged.
- Browser-stored preview likes/playlists that used the old IDs (`study-0` …) are converted to database UUIDs when the catalog loads; unknown IDs are kept, duplicates removed. Library storage itself is still browser-local.

### Checked first in a cloud workspace (before local verification)

| Check | Result |
| --- | --- |
| All three migrations applied in order to a fresh PostgreSQL 16 server | Passed |
| Slug uniqueness, format CHECK (rejects `Bad Slug`, `-a`, `a--b`), NOT NULL; null uploader accepted; UUID-text slug accepted | Passed |
| Catalog migration on a database that already contains a track | Back-fill passed; uploader deletion still restricted |
| Catalog contract tests (query validation, track references, URL mapping, projection, demo assets incl. WAV-header durations = 24 000 ms) | 6/6 passed |
| Frontend catalog-logic tests (legacy-ID migration, API mapping) | 3/3 passed with Node 24 |
| Strict TypeScript check of the dependency-free catalog modules | Passed |

### Verified on the development machine (Node 24, PostgreSQL 17 via Docker)

| Check | Result |
| --- | --- |
| `npm run db:generate` | Passed |
| `npm run typecheck` (both apps) | Passed |
| `npm test` | 33 API tests and 3 frontend tests passed |
| `npm run build` (both apps) | Passed |
| `npm run db:migrate` | All 3 migrations applied; none pending |
| `npm run db:seed`, repeated | Passed: 8 tracks, 0 created, 8 updated (idempotent) |
| `npm run test:db -w apps/api` | 3/3 passed: catalog (repeatable seed, REAL-only API, search, detail, genres), schema/constraints, login lifecycle |
| Browser checklist before commit | Track list loads from the API, Play the mix plays with advancing time, search "night" finds Night Drive, earlier library items remain |

Not covered: the loading/error/empty states were implemented but not exercised in a browser with the API stopped; mobile layout was not re-inspected for this step (no layout changes were made).

### Next

Account-backed likes and playlists (step 2 of the agreed order), including server-side import of these browser-local collections after sign-in.

## 2026-11-17 — Account-backed likes and playlists

### Implemented

- `/api/library` (contract in ARCHITECTURE.md): read library; like/unlike; create/delete playlists; add/remove playlist tracks; one-time import of a browser collection. Session required on every route; ownership from the session only; other users' playlists return 404; exact-origin checks and JSON-only bodies on mutations; strict UUID/title/size validation; limits of 200 playlists and 500 tracks per playlist; row locks for safe concurrent additions.
- Migration `202611170002_library`: `Playlist_title_not_blank` CHECK. Likes/playlists tables were already in the initial schema.
- Frontend `useLibrary`: guests keep the browser-only library; signed-in users load from the API with loading and error-with-retry states, optimistic updates that re-sync from the server on failure, wording that says where music is saved, and a new "Delete this playlist" action (with confirmation).
- Existing preview collections are not silently lost: the collection stored in this browser for the signed-in account is imported once and cleared only after the server confirms. The guest collection stays in guest mode (see ARCHITECTURE.md for why). Joined communities remain browser-local.

### Checked in the cloud workspace

| Check | Result |
| --- | --- |
| All four migrations on a fresh PostgreSQL 16; blank title rejected; `FOR NO KEY UPDATE` lock followed by playlist insert in the same transaction | Passed |
| Library contract tests (titles, creation body, UUIDs, import bounds) | 4/4 passed (plus 6 catalog contract tests) |
| Frontend logic tests (legacy IDs, API mapping, import titles and bounds) | 5/5 passed |

### Verified on the development machine

The first local run found one TypeScript error (Express 5 types route parameters as `string | string[]`); fixed with a typed parameter helper in the library router. Then:

| Check | Result |
| --- | --- |
| `npm run db:migrate` | `202611170002_library` applied |
| `npm run typecheck`, `npm run build` | Passed |
| `npm test` | 41 API tests and 5 frontend tests passed |
| `npm run test:db -w apps/api` | 4/4 passed, including `library.integration.mjs` (two accounts, isolation, persistence across a new API instance, idempotency, import, concurrent additions, deletion) |
| Browser journey before commit | Sign in → like → create playlist → add track → reload → content remains; sign out shows the separate guest library |

Not covered: the library loading/error states and a failed import were not exercised in a browser; the 200-playlist and 500-track limits are tested only at the API layer.

## 2026-11-17 — Track pages and qualified listening history

### Implemented

- Listening policy `listen-v1` as pure, unit-tested functions (formal definition in MATHEMATICS.md section 0): credit only for real-time-bounded media progress while playing; pauses, seeks and faster-than-real-time claims earn nothing; unique timeline coverage for completion; qualification at min(30 s, 50%); 30-minute per-user/track cooldown; sequence-based retry safety.
- Migration `202611170003_listening`: `PlaybackSession` table (partial progress, CHECKs, cascades), `ListeningEvent.policyVersion`, index for cooldown/history lookups.
- `/api/listening`: start session, heartbeats, end, personal history, public per-track stats with the 10-listener threshold (contract in ARCHITECTURE.md). Row locks make retries and parallel heartbeats safe; user-level lock prevents two sessions from both passing the cooldown.
- Frontend: `useListening` reports playback for signed-in users (never guests or local files); track detail page at `#track/<slug>` (play, like, add, your counted listens, audience numbers or "< 10", plain-language counting rules); Your library → Recently played; playlists now display in their saved order (previously catalog order).

### Checked in the cloud workspace

| Check | Result |
| --- | --- |
| All five migrations on a fresh PostgreSQL 16; new table, CHECKs, FKs and indexes present | Passed |
| Listening policy tests (threshold, continuous play, pause, seek forward/back, seek to end, faster-than-real-time, jitter tolerance, delayed-heartbeat cap, retries, clamping, interval merging, cooldown boundary, request validation) | 14/14 passed |
| All other pure tests (catalog, library contracts) | 10/10 passed |

### Verified on the development machine (first run, no fixes needed)

| Check | Result |
| --- | --- |
| `npm run db:generate`, `npm run db:migrate` | `202611170003_listening` applied |
| `npm run typecheck`, `npm run build` | Passed |
| `npm test` | 59 API tests and 5 frontend tests passed |
| `npm run test:db -w apps/api` | 5/5 passed, including `listening.integration.mjs` (qualification at 12 s, retry, event fields and policy version, end idempotency, isolation, cooldown not-counted then counted after 31 min, pause, seek to end, five parallel identical heartbeats credited once, synthetic-account refusal, history, stats threshold) |
| Browser journey before commit | Signed-in play ≥ 15 s appears in Recently played; track page shows 1 counted listen; immediate replay stays at 1 |

Not covered: heartbeat behaviour in a background tab and the "< 10 listeners" display with 10 or more real listeners were not exercised in a browser; the browser tracker (`useListening`) has no automated test.

## 2026-11-17 — Music Pulse: regional distributions, trends and evaluation

### Implemented

- Pure formulas (`analytics/math.ts`): complete adjacent UTC weeks, per-user/track/day cap of 3, fractional genre distribution with uncategorized count, total variation distance, tie-averaged percentile ranks, trend score with eligibility (U1 ≥ 20), smoothing, shrinkage, new-entry handling and renormalized weights (playlist signal omitted), 7-day moving average.
- `computePulse`: one origin per call; suppression before ranking (whole cohort < 10 → no numbers; per-day, previous-week, popularity and region rows < 10 hidden individually); region comparison by TV distance.
- Deterministic generator `synthetic-v1` (seed 20261117, reference 2026-11-16, 600 users in 5 regions, 36 tracks, 8 weeks; planted breakouts, steady hits, one-day spike, tiny-denominator track, weekend seasonality, known regional preferences) and in-memory evaluation → docs/EVALUATION-PULSE.md.
- Migration `202611170004_pulse` (`SyntheticDataset` provenance). `npm run db:synthetic` writes the dataset in one transaction, replacing only its own rows. Regions (AM, DE, US, FR, JP) seeded by `npm run db:seed`.
- `/api/pulse` (public aggregates) and `/api/location` (choose with explicit consent, withdraw → past event regions cleared). Contract in ARCHITECTURE.md.
- Music Pulse page rewired to the API (same design): Synthetic demonstration / Our platform switch, region filter, honest suppression message, daily chart, genre shares, trending table with components and formula, popularity list, region distances. Profile: country sharing with consent and withdrawal; outdated "stays in this browser" text corrected.
- Live tests now run one file at a time (`--test-concurrency=1`) because the Pulse test regenerates the synthetic dataset.

### Evaluation results (synthetic, in memory; full tables in EVALUATION-PULSE.md)

Trend score precision@3 = 1.00 against the planted breakouts, versus 0.67 for raw growth (which ranks the one-day spike first) and 0.33 for current popularity; the spike reaches rank 4 and is never in the top 3 on any of the last 15 days; the tiny-denominator track is never eligible; precision@3 stays 1.00 across growth weights 0.40–0.70 and thresholds 10–40; detection by the window ending 2026-11-08 (2 of 3 breakouts in the top 3). Regional estimates are within TV 0.03–0.08 of the planted preferences. Estimated between-region distances (mean 0.244) are smaller than planted (0.300); regenerating without replays and excluding the spike gives 0.299, showing the estimator is sound and the gap comes from simulated behaviour (demand ≠ preference).

### Checked in the cloud workspace

| Check | Result |
| --- | --- |
| All six migrations on a fresh PostgreSQL 16; reference-date midnight CHECK | Passed |
| Pulse formula tests (windows, cap, distribution, TV, percentiles, hand-worked trend score, playlist renormalization, moving average) | 8/8 passed |
| Generator determinism, planted structure, suppression, region filtering, evaluation assertions | 5/5 passed |
| All other pure tests (listening policy, catalog/library contracts) | 24/24 passed |
| `npm run pulse:evaluate` equivalent (writes EVALUATION-PULSE.md) | Ran in 1.6 s |

### Verified on the development machine

The first local run found one error in the new live test itself (it called `login` with positional arguments instead of `{ email, password }`); fixed. Then:

| Check | Result |
| --- | --- |
| `npm run db:generate`, `npm run db:migrate` | `202611170004_pulse` applied |
| `npm run db:seed` | Demo catalog and regions ready |
| `npm run db:synthetic` | synthetic-v1, seed 20261117: 600 users, 36 tracks, 34 712 events, 2 208 likes |
| `npm run typecheck`, `npm run build` | Passed |
| `npm test` | 75 API tests and 5 frontend tests passed |
| `npm run test:db -w apps/api` | 6/6 passed, including `pulse.integration.mjs`: API numbers from PostgreSQL equal the in-memory computation for the same seed (all regions and Germany), real data untouched, synthetic accounts cannot sign in, consent choose/move/withdraw clears past event regions, region-without-consent rejected by the database |
| Browser check before commit | Music Pulse synthetic view (breakouts lead trending, regions change the genre mix), Our platform shows the suppression message, Profile country sharing and withdrawal |

Not covered: mobile layout of the new Pulse table was not inspected; Pulse performance was not measured beyond the demonstration volume.

## 2026-11-17 — Song recommendations and chronological evaluation

### Implemented

- `recommend/model.ts` (pure): taste vectors with fractional genre allocation and the daily cap, cosine similarity, up to k positive neighbours, `score(u,t) = Σ sim·I / Σ sim`, deterministic ties (score, training listeners, track ID), known-track exclusion, popularity baseline and fallback, optional popularity fill.
- `recommend/evaluate.ts` (pure): one global chronological 70/10/20 split; everything fitted on training only; neighbour count (5/10/20/40) and fill chosen on validation by NDCG@10; test reported once; Precision@10 (denominator 10), Recall@10, NDCG@10, user/catalog coverage, personalised share, cold-start count, paired user bootstrap. `npm run recommend:evaluate` writes docs/EVALUATION-RECOMMENDATIONS.md.
- `GET /api/recommendations` (REAL data only, 180-day history, liked and heard tracks excluded, at least 5 similar listeners for personal picks, qualitative explanations). Discover → For you section; plays from it are recorded with source `RECOMMENDATION`.

### Evaluation results (synthetic; full tables in EVALUATION-RECOMMENDATIONS.md)

Validation chose k = 40 without fill (k = 20 is within 0.003 NDCG). On the test period (563 users): cosine neighbours NDCG@10 0.419, Precision@10 0.171, Recall@10 0.590 versus popularity 0.320, 0.139, 0.473. Paired bootstrap 95% intervals for the differences are all above zero (NDCG +0.099 [0.080, 0.120]). No cold-start users exist in this dataset (all synthetic users are active from week one); the fallback is covered by unit tests. Caveats recorded in the report: genre-planted data favours genre-based neighbours; the 36-track catalogue makes recall high for both methods.

### Checked in the cloud workspace

| Check | Result |
| --- | --- |
| Recommendation tests (MATHEMATICS.md cosine example, zero vectors, fractional allocation and cap, neighbour selection, hand-worked scores, tie-breaks, fallbacks, privacy minimum, fill, hand-worked P/R/NDCG, split ordering, bootstrap determinism, evaluation outcome) | 11/11 passed |
| All other pure tests | 37/37 passed |

### Verified on the development machine

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm run build` | Passed |
| `npm test` | 87 API tests and 5 frontend tests passed |
| `npm run test:db -w apps/api` | 7/7 passed, including `recommend.integration.mjs` (six similar real fixture listeners → personal picks led by their shared tracks; heard and liked tracks excluded; synthetic tracks never recommended; a new account gets non-personal picks) |

Browser finding and fix: the developer account had already heard all 8 demo tracks, so the recommendation list was empty and the first version hid the For you section silently. The section now always appears for signed-in users with explicit loading, error-with-retry and "you've heard everything we could suggest" states (explaining the 180-day/liked exclusion and the catalog size). Checked in the browser after the fix; the typecheck is re-run as part of the commit command.

Not covered: personal ("similar listeners") picks were only exercised by the live test, because the development database has a single real listener; real-data recommendation quality cannot be measured until there are real users.

## 2026-11-17 — World map and 236 countries for geographical analytics

### Implemented

- Country data: `scripts/build-world-map.py` converts Natural Earth 1:50m Admin 0 (public domain) with an Equal Earth projection into `apps/web/public/geo/countries.json` (239 shapes, 236 selectable, ≈160 KiB) and `analytics/countries.ts`. The first build drew nothing: closed rings gave Douglas–Peucker a zero-length baseline; fixed by splitting each ring at its farthest vertex, then checked by rendering previews. Common short names are used (e.g. Russia, South Korea, Laos).
- Regions: `npm run db:seed` / `seedRegions` now creates all 236 countries (idempotent; existing codes keep their IDs).
- Generator `synthetic-v2`: 900 listeners in 16 countries on every continent plus Iceland with 8 listeners (below the threshold, so the map shows suppression); genre tastes are seeded Dirichlet(2) draws, explicitly not claims about real countries. Regenerating also removes the v1 generator artist once it has no tracks.
- `WorldMap` component (no new packages): pan by dragging, zoom buttons, auto-zoom to small selected countries, clickable dots for small countries, hover details, lime outline for the selection, accessible description; the country list stays as the accessible alternative.
- Music Pulse: map panel at the top with three single-hue sequential modes (listeners, share of a chosen genre, similarity = 1 − TV to the selected country or to all countries); legend with the grey "hidden" class; clicking a country filters the page. "Regions compared" lists only countries with data plus a hidden count. Genre bars now use a fixed colour per genre (identity, not rank).
- Colour checks with the dataviz validator: the previous pastel genre colours failed on the dark surface (lightness, chroma, colour-blind separation); the new fixed genre palette passes for labelled bars; a six-colour categorical map was rejected because all-pairs colour-blind separation fails (ΔE 1.4).
- Profile: choose your country on the map or from the list.
- `computePulse` groups this week's events by country in one pass (236 regions).

### Evaluation on synthetic-v2 (EVALUATION-PULSE.md, EVALUATION-RECOMMENDATIONS.md regenerated)

Trend precision@3 = 1.00 (raw growth 0.33 — it ranks the tiny-denominator track first; popularity 0.33 — it ranks the one-day spike first); spike never in the top 3; detection by the window ending 2026-11-11. Country recovery TV 0.026–0.123 for countries with ≥ 44 listeners, 0.154 for Armenia (35 listeners) and 0.192 for Iceland (8, hidden in the product); estimated vs. planted between-country distances correlate 0.905 over 136 pairs. Recommendations (850 test users): NDCG@10 0.409 vs. 0.294 for popularity, difference 95% interval [0.095, 0.133].

### Checked in the cloud workspace

| Check | Result |
| --- | --- |
| Map build and rendered previews (whole world, Caucasus close-up, listeners and similarity choropleths from real `computePulse` output) | Correct after the ring fix |
| Pure tests (Pulse math, generator incl. Iceland and map-country names, suppression, evaluation, recommendations, listening policy, contracts) | All passed |

### Verified on the development machine (first run, no fixes needed)

| Check | Result |
| --- | --- |
| `npm run db:seed` | Demo catalog and 236 countries ready |
| `npm run db:synthetic` | synthetic-v2: 908 users (900 + 8 in Iceland), 36 tracks, 52 126 events, 3 298 likes |
| `npm run typecheck`, `npm run build` | Passed |
| `npm test` | 87 API tests and 5 web tests passed |
| `npm run test:db -w apps/api` | 7/7 passed (Pulse: all map countries are regions, database results equal the in-memory computation over 236 countries, one generator artist, Iceland at 8 listeners, consent flow) |
| Browser check before commit | Music Pulse map (three modes, country selection, Armenia via its dot, Iceland grey) and Profile map picker |

Not covered: no automated test for the map component's pan/zoom; touch dragging and the phone layout depend on a manual check.

## 2026-12-18 — Step 3b.1: follows, friends and blocks

### Implemented

- Migration `202612180001_social`: `UserFollow` and `UserBlock` with composite keys, reverse indexes, cascade on account deletion and CHECK constraints against following or blocking yourself. Written in the same form Prisma generates, so `npm run db:migrate` applies it and the schema stays in sync.
- `/api/social`: overview of your following/followers/friends/blocked, public profiles by username (counts and your relationship, never email), follow/unfollow and block/unblock. Contract and rules in ARCHITECTURE.md.
- Rules: friends = mutual follows; only REAL accounts take part; a block removes follows both ways, prevents new ones and hides the blocker (404); unblocking does not restore follows; at most 1000 follows and 1000 blocks. Follow and block lock both accounts in a fixed order so they cannot interleave.
- No screens yet: profile pages, follow buttons and lists arrive with the activity feed (3b.5).

### Verified (cloud workspace: Node 24.24, npm 11, PostgreSQL 16 with UTC time zone, all migrations applied with psql)

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm run build` | Passed |
| `npm test` | 91 API tests (4 new social HTTP tests) and 5 web tests passed |
| `npm run test:db -w apps/api` | 8/8 passed, including the new live social test: idempotency, friends, profile fields, self/unknown/synthetic refusals, block effects and hiding, unblock without restoring follows, database CHECKs, cascade on deletion, and 15 rounds of a concurrent follow/block race with no surviving follow |

Not checked here: `prisma migrate deploy` itself (the Prisma engine download is blocked in the cloud workspace; the migration SQL was applied with psql). Run `npm run db:migrate` on the development machine.

## 2026-12-18 — Step 3b.2: communities, membership and roles

### Implemented

- Migration `202612180002_communities`: `Community`, `CommunityMember`, `MembershipPeriod` and the enums `CommunityType` and `CommunityRole`, with CHECKs for slug format, non-blank names and type targets, a partial unique index for the single owner, another for one open membership period, and period ordering.
- `/api/communities`: list/search, create, details, edit, delete, member list, join/leave, moderator assignment and ownership transfer. Contract and rules in ARCHITECTURE.md.
- Every join opens a membership period and every leave closes it, so Community Pulse can later count listens only inside membership periods.
- The community is re-read after its transaction commits: Prisma runs nested selects in parallel, which a transaction's single connection should not do (it showed up as a `pg` deprecation warning).
- No screens yet: the community pages in the app still show the illustrative preview until step 3b.5.

### Verified (cloud workspace, as for 3b.1)

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm run build` | Passed |
| `npm test` | 97 API tests (6 new: input validation, session/origin/body checks, error mapping) and 5 web tests passed |
| `npm run test:db -w apps/api` | 9/9 passed, including the new live test: owner on create, duplicate slug, genre target and unknown artist, idempotent join/leave with two periods, owner-only actions, roles, transfer before leaving, block-aware member lists, list/search/mine, database refusals (second owner, second open period, bad slug, missing target, period ending before it starts), 10 rounds of parallel join/leave keeping exactly one open period per member, and cascade on delete |

## 2026-12-18 — Step 3b.3: track-linked posts, replies and reactions

### Implemented

- Migration `202612180003_posts`: `CommunityPost`, `PostComment`, `PostReaction` and the enum `ReactionType`. CHECKs for text state (live rows non-blank, deleted rows empty) and time order, and a trigger that keeps replies on their parent's post and one level deep. Generated with `prisma migrate diff` from the live database, so the schema and database match (no drift after applying).
- `/api/communities/:slug/posts`, `/api/posts` and `/api/comments`: list with a cursor, create, read, edit and delete posts; threaded comments with one reply level; one reaction per person and post. Contract and rules in ARCHITECTURE.md.
- Rules: anyone signed in reads, only members write; posts link only REAL catalog tracks; authors edit and delete their own content, also after leaving; blocks hide content both ways and return 404; at most 500 comments per post. Writes take a shared lock on the community row so nothing is written after a leave commits.
- Moderator removal, reporting and posting limits are step 3b.4. No screens yet: they arrive with 3b.5.

### Verified (development machine: PostgreSQL 17 in Docker, `npm run db:migrate`)

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm run build` | Passed |
| `npm test` | 103 API tests (6 new: input validation, session/origin/body/id checks, the acting user from the session, error mapping) and 5 web tests passed |
| `npm run test:db -w apps/api` | 10/10 passed, including the new live test: members-only writes, REAL tracks only, cursor paging, author-only edits, reaction set/change/remove, one reply level and same-post parents, deleted-comment placeholders, blocks both ways, writing stops after leaving, post deletion, database refusals (two levels, cross-post parent, comment with replies becoming a reply, moving posts, blank text, deleted with text, edit before creation, second reaction), 10 rounds of parallel reactions and comments racing a leave, and cascade on community deletion |
| Dev API | New routes answer 401 without a session; `/api/ready` 200 |

Not covered: no screens to check in the browser yet; the activity feed (3b.5) is where posts will first appear in the app.

## 2026-12-18 — Step 3b.4: moderation, bans, reports and posting limits

### Implemented

- Migration `202612180004_moderation`: `CommunityBan`, `ContentReport`, the enums `ReportReason` and `ReportResolution`, and `deletedById` on posts and comments. CHECKs for who-deleted state, no self-bans, exactly one report target and consistent resolution; partial unique indexes for one open report per person and target. Generated with `prisma migrate diff`; no drift after applying.
- Removal by rank through the existing delete routes: moderators remove members' content (also former members'), the owner also moderators'. Blocks do not shield content from moderation.
- Bans: `/api/communities/:slug/bans` to list, ban and lift. A ban ends membership, closes its period and refuses rejoining; non-members can be banned in advance.
- Reports: report posts and comments you can see; owners and moderators list them and resolve with REMOVE or DISMISS, which closes every open report on that content. Any deletion closes the content's reports as REMOVED.
- Posting limits: 10 posts and 60 comments an hour, 20 reports a day, counted under a lock on the person's row.
- No screens yet: they arrive with 3b.5.

### Verified (development machine: PostgreSQL 17 in Docker, `npm run db:migrate`)

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm run build` | Passed |
| `npm test` | 104 API tests (new: report/query/resolve inputs; ban and report routes added to the session, origin, validation and error-mapping tests) and 5 web tests passed |
| `npm run test:db -w apps/api` | 11/11 passed, including the new live moderation test: removal only downward (member, moderator, owner, former member), removed vs self-deleted placeholders, removal through a block, bans (rank, self, unknown user, idempotent, membership and period closed, rejoin refused, ban before joining, lifting), reports (own content, one open per person, moderators only, dismiss closes all, resolving twice, report again after dismissal, remove deletes and closes all, author deletion closes reports, hidden content not reportable), post limit with deletion counted, 15 parallel posts leaving exactly 10, 6 parallel identical reports leaving one, database refusals, and cascade on community deletion |

Not covered: the 60-comment and 20-report limits share the post limit's code path and are not exercised up to their thresholds; no screens to check in the browser yet.

## 2026-12-18 — Step 3b.5: activity feed, sharing setting and social screens

### Implemented

- Migration `202612180005_feed`: `User.shareLikes` (default false) and an index on `Like(userId, createdAt)`. No drift after applying.
- `GET /api/feed`: posts from your communities and people you follow, plus likes from people you follow who share them; `?user=` for one person's activity. Blocks hide everything both ways; only REAL accounts and tracks. `GET`/`PUT /api/social/settings` for the share-likes switch.
- Screens replacing the illustrative community preview: Communities (your feed; explore, search, create), community pages (composer with a track picker, reactions, one-level replies, edit/delete, report; members with moderator, ownership and ban actions; Moderation tab with the report queue and bans; owner delete), person pages (follow, block, recent activity) and, on your profile, your people and the share-likes switch. Discover's rail now links to communities and your feed instead of illustrative ones.
- Removed the illustrative community data and browser-only joining (`joined` is still read from old browser stores so they load).

### Verified (development machine)

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm run build` (includes `vite build`) | Passed |
| `npm test` | 107 API tests (new: feed query and route, sharing settings) and 5 web tests passed |
| `npm run test:db -w apps/api` | 12/12 passed, including the new live feed test: sources (my communities, people I follow, not strangers elsewhere), likes only when shared and only REAL tracks, profile activity, deleted posts and unfollowing dropping out, blocks both ways (feed and profiles 404), a stable cursor over 9 entries in pages of 3, input checks, sessions, synthetic users |
| Browser check (dev server, 1280 px, three fixture accounts removed afterwards) | Signed out: sign-in prompt. As an owner: feed with a shared like and posts, opening a thread and replying (count 2 → 3), posting with a linked track, report queue and Remove (queue empties, post gone from the feed), a friend's profile with their shared like, turning on share-likes. As a plain member: no Moderation tab, Report but no Remove on others' posts, reacting (Fire 0 → 1). Explore lists the community. No server errors |

Not covered: phone layout and keyboard-only use were not checked in the browser; feed posts always show reaction buttons, and someone who is not a member gets the API's "join to take part" message when using them.

## 2026-11-30 — Discover "On the rise" uses real Pulse data

### Implemented

- The right-rail "On the rise" panel on Discover no longer shows hard-coded percentages (Indie 42 %, Electronic 28 %, Ambient 18 %). The new `RailPulse` component loads `/api/pulse?origin=SYNTHETIC` and shows the top 3 tracks of the real trend ranking with their trend score (0–100), so Discover and Music Pulse show the same numbers.
- Labelled "Synthetic demonstration · trend score"; loading, error-with-retry, "no demonstration dataset" (404) and "not enough listeners" states. Single lime bar colour (one series, no rank colours). No API, math or dependency changes.

### Checked

| Check | Result |
| --- | --- |
| Web typecheck (`tsc --noEmit`) | Passed |
| Web tests | 5/5 passed |
| `npm run build` (includes `vite build`) | Passed (2026-12-18) |
| `npm test` | 97 API tests and 5 web tests passed (2026-12-18) |
| `npm run test:db -w apps/api` | 9/9 passed (2026-12-18) |
| Browser check (1600 px wide, signed out) | The panel shows the top 3 of `/api/pulse?origin=SYNTHETIC` with the same scores as Music Pulse (Electronic sample 2 78, Hip-Hop sample 3 77, Indie sample 1 71); with the API down it shows "Couldn’t load trends" and Try again |

Not covered: the panel sits in the right rail, which is hidden on narrow screens, so there is no phone layout to check.

## 2026-12-18 — Step 4.4: social and membership histories in the synthetic data

### Implemented

- `src/modules/analytics/social.ts`: a pure, seeded generator for the synthetic listeners' social life, on its own random stream (mulberry32 seeded with `seed XOR 0x5eed50c1`), run after the listening data. Generator version `synthetic-v3`.
- Planted patterns (parameters in `SOCIAL_PARAMETERS`, ground truth in `truth.social`):
  - Six genre communities (`syn-<genre>-circle`), joined with probability 0.4 for a listener's favourite genre and 0.3 × taste weight for each other genre. 60% of first joins fall in the first 14 days.
  - People leave (15% chance per period) and some rejoin (30%), giving several periods per person. The founder (owner) never leaves; the next two current members are moderators.
  - A newcomer wave: 60 listeners of any taste join the Jazz community in the current week, so membership growth can be told apart from a change in listening.
  - `syn-small-hours`: 8 Icelandic listeners, never 10 members (suppression). `syn-new-releases`: created in the current week (cold start).
  - Follows: about 4 per listener (Poisson), weighted 4× toward the same country and by 1 + 3 × taste cosine; 35% returned (friends). 6 blocks between people with no follow either way. 30% of listeners share likes.
- `replaceSyntheticDataset` deletes the generator's communities before its accounts (owners are protected by a foreign key) and writes communities, members, periods, follows, blocks and the share-likes setting in the same transaction.

### Results (default dataset, seed 20261117)

| | |
| --- | --- |
| Communities | 8 (6 genre, tiny, late); 625 membership periods, 543 current members, 23 rejoins |
| Newcomer wave | Jazz Circle: 65 joins in the current week vs 5 the week before |
| Follows | 4 778, of which 1 208 mutual pairs; 26.5% within one country vs ≈7% expected for random targets |
| Listening data | Identical to `synthetic-v2` (same SHA-256 of users, tracks, events and likes); both evaluation reports regenerated with only the version name changed |

### Verified

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm run build` | Passed |
| `npm test` | 113 API tests (6 new: listening data pinned, determinism, consistent membership histories, planted patterns, follow graph, empty inputs) and 5 web tests passed. The empty-input test found a crash in the block step with no listeners, now fixed |
| `npm run test:db -w apps/api` | 12/12 passed. The dataset round trip now also checks communities, periods, owners, follows and share-likes in the database (whose one-owner and one-open-period rules accepted every row), that real counts are untouched, and that synthetic communities are not listed |
| `npm run db:synthetic` (run again over the stored dataset) | 908 users, 36 tracks, 52 126 events, 3 298 likes; 8 communities, 625 membership periods, 4 778 follows, 6 blocks |

## 2026-12-18 — Step 6b.1: community vectors and discovery signals

### Implemented

- `src/modules/discovery/signals.ts`, pure and computed as of a cutoff time (details in COMMUNITIES.md):
  - genre and artist centroids from each eligible member's normalized vector, so every member weighs the same;
  - leave-one-out, so a member is never compared with themself, and at least 10 other eligible members;
  - S (genre cosine), A (top-10 artist Jaccard) and F (share of eligible, unblocked mutual friends who are members), each in [0, 1] or unavailable.
- It reuses the recommender's capped, fractional vectors and cosine (`recommend/model.ts`). No database code, route or screen yet: matching, fallbacks and explanations are 6b.2.

### Results on synthetic-v3 (cutoff 2026-11-09, one week before the reference date)

| Community | Members at cutoff | Centroid's top genre | Mean S members / others | AUC of S | AUC of F |
| --- | --- | --- | --- | --- | --- |
| Electronic Circle | 74 | Electronic 0.385 | 0.815 / 0.622 | 0.813 | 0.568 |
| Ambient Circle | 60 | Ambient 0.295 | 0.772 / 0.658 | 0.736 | 0.505 |
| Jazz Circle (newcomer wave comes after the cutoff) | 50 | Jazz 0.324 | 0.800 / 0.647 | 0.770 | 0.503 |
| Indie Circle | 72 | Indie 0.388 | 0.832 / 0.610 | 0.830 | 0.497 |
| Hip-Hop Circle | 83 | Hip-Hop 0.396 | 0.819 / 0.619 | 0.789 | 0.551 |
| Classical Circle | 82 | Classical 0.378 | 0.841 / 0.619 | 0.831 | 0.557 |
| Small Hours | 8 | none (below 10) | — | — | — |
| New Releases | not created yet | — | — | — | — |

AUC here is the chance that a random member has a higher signal than a random non-member (0.5 is no separation). These are in-sample descriptions of current members, not the held-out evaluation planned for 6b.4. F is weak because the generator's follows depend on country and taste, not on shared communities; the one-artist synthetic catalog makes A constant. All 6 356 user–community pairs take about 60 ms.

### Verified

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm run build` | Passed |
| `npm test` | 121 API tests (8 new: hand-worked equal-member centroid (.375, .625) and S = 0.5145, daily cap and split genres, leave-one-out, cutoff and membership boundaries, eligibility, unavailable signals, Jaccard and friends with blocks and late follows, synthetic recovery and no leakage) and 5 web tests passed |
| `npm run test:db -w apps/api` | 12/12 passed (no database changes in this step) |

## 2026-12-18 — Step 6b.2: community suggestions

### Implemented

- Migration `202612180006_discovery`: `User.discoverable` (default false). Only people who opt in contribute their taste and memberships to community aggregates and friend shares; everyone receives suggestions. The settings route accepts either setting alone.
- `src/modules/discovery/match.ts` (pure):
  - `C = Σ w·x / Σ w` over available S, A, F with weights 0.60 / 0.25 / 0.15;
  - labelled fallbacks: a declared genre or artist (`v[g]/‖v‖`), then popularity;
  - joined and banned communities are excluded, and the order is deterministic.
- `GET /api/discovery/communities` (REAL data only), plus Explore → "Suggested for you":
  - each suggestion shows its match score and plain-language reasons; friends appear only as "some of your friends are members";
  - the rules are stated, including that the score is not a probability;
  - the profile has a "Take part in community suggestions" switch.

### Verified

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm run build`; migration applied, no drift | Passed |
| `npm test` | 125 API tests (4 new: hand-worked combination 0.755 / 0.84, one-hot cosine 0.8, ranking with every fallback and exclusion, the route's session and limit checks; settings tests extended) and 5 web tests passed |
| `npm run test:db -w apps/api` | 13/13 passed. The new live test covers: an opted-in Jazz community matches a Jazz listener (S > 0.99, friends counted); a community whose members did not opt in is only "popular" until they do; a 3-member genre community falls back to its genre; joined and banned communities are left out; no member is named; turning the setting on through the API; a block removes the friend signal. The 3b.5 feed test was updated for the two-field settings object (and now checks that changing one leaves the other) |
| Browser check (dev server; 23 fixture accounts and 3 communities, removed afterwards) | Suggestions with scores checked by hand: 94 = 0.6·0.894 + 0.25 + 0.15, and 89 from the declared genre. Joining from a suggestion moves the community to Joined; the profile switch saves `discoverable` without touching `shareLikes`; phone layout (375 px) stacks the cards. No server errors |

Not covered: the weights are untuned defaults (tuning and baselines are 6b.4); with today's few real users, most communities will show the declared-genre or popular fallback, as designed.


## 2026-12-18 — Step 6b.3: Community Pulse

### Implemented

- `src/modules/analytics/community-pulse.ts` (pure): `computeCommunityPulse` over two equal 7-day windows.
  - Membership at the end of each week, plus how many joined and left this week. Periods are `[joinedAt, leftAt)`.
  - Only listens made while the listener was a member count, and only from eligible members: on real data, people who opted in with `discoverable`, which the profile now labels "Take part in community suggestions and trends".
  - Listeners and genre shares per week; their change is the total variation distance.
  - Members who stayed through both weeks are compared separately. A week's figures for them are hidden when they or the rest of that week's listeners number 1–9 (`small` / `complement`). The scalar shift stays visible when both weeks have at least 10 of them.
  - Trending (Music Pulse trend score, at least 20 current listeners) and most-listened tracks (at least 10), top 5 each.
  - Under 10 eligible listeners this week, nothing about listening is returned.
- `GET /api/pulse/communities?origin=SYNTHETIC` and `GET /api/pulse/communities/:slug?origin=REAL|SYNTHETIC`. Real needs a session, synthetic is public, and the two never mix.
- Web: a **Trends** tab on every community page and a **Community Pulse** section with a community selector in Music Pulse's synthetic view. Both show stat cards, genre bars for all members against those who stayed, a "New members or new taste?" panel, track lists and the privacy rules. The shared formatters moved to `lib/pulseFormat.ts`.

### Synthetic results (reference date 2026-11-16)

| Community | Members (week ago → now) | Listeners | Genre shift: all / stayed | Notes |
| --- | --- | --- | --- | --- |
| Jazz Circle | 50 → 112 (65 joined, 3 left) | 50 → 108 | 0.036 / 0.050 | 45 members stayed. Jazz is 28 % of everyone's listening and 33 % among those who stayed: the growth is newcomers, not changed taste |
| Electronic, Indie and Hip-Hop circles | steady | ≥ 10 | — | The seeded breakouts syn-track-02, -19 and -27 lead their own community's trending list |
| Small Hours | 8 | — | — | Suppressed; only membership is shown |
| New Releases | created this week | — | — | No previous week to compare |

Caveat: in the Jazz Circle the steady track syn-track-13 trends (19 → 43 listeners) only because membership doubled. The trend score cannot tell newcomers from changed taste; the comparison with members who stayed is what shows it.

### Verified

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm run build` | Passed (no migration in this step) |
| `npm test` | 130 API tests (5 new: a hand-worked fixture with membership 4/3/1/0, Jazz 2/3 and shift 1/3; the complement rule, including an empty rest and a small cohort; suppression; recovery of the synthetic newcomer wave and of each breakout; the routes' session, origin and slug checks) and 5 web tests passed |
| `npm run test:db -w apps/api` | 14/14 passed. The new live test checks that the database result equals the in-memory computation for the Jazz Circle. A real fixture community of 13 members gives membership 13/12/1/0 and 12 listeners; a listen from before joining is not counted. Three members opting out drops it to 9 listeners, which is suppressed. It also covers 404s across origins, 400 for a bad slug, and the session rules |
| Browser check (dev server; fixture accounts and communities removed afterwards) | The synthetic section renders for every community. Small Hours shows only membership. A real community's Trends tab shows "Not enough members listening yet", as expected, because its fixture listens were from the current, incomplete day |

Not covered: no community-by-region view, because membership says nothing about location. Whether these comparisons hold up beyond the planted data is part of 6b.4.

## 2026-12-19 — Step 6b.4: community evaluation

### Implemented

- `src/modules/discovery/evaluate.ts` (pure, in-memory) and `npm run communities:evaluate`, which writes `docs/EVALUATION-COMMUNITIES.md`. Three parts:
  - **Matching.** Rolling weekly cutoffs, with every feature rebuilt from data before each one. The relevant items are the communities a user joins that week that existed at the cutoff. Weeks 3–5 tune the weights on a 0.05 grid of all 231 combinations; weeks 6–8 are the test, scored once. The test compares member-count popularity, genre cosine only, the default weights, two ablations and the tuned weights, with a paired bootstrap. A participation analysis varies the share of people who opt in.
  - **Churn.** Community Pulse for every community and week: churn, how often the stayed cohort can be shown, and whether the planted newcomer wave stands out.
  - **Community × country.** How many cells a community-by-country view could show at the 10-listener threshold, with secondary suppression of complements (`suppressCells`).

### Results (synthetic-v3)

| Question | Result |
| --- | --- |
| Matching against popularity (test, 140 users × weeks) | NDCG@3 0.598 against 0.226; difference [0.295, 0.449] |
| Genre only, ablations, tuning | Genre only 0.611 (difference from the default within noise). Without artists: identical, since there is one synthetic artist. Without friends: 0.611. Tuned 0.60 / 0.35 / 0.05: 0.610. The app keeps the defaults; see COMMUNITIES.md |
| Fewer people taking part | 50 %: 0.618; 25 %: 0.498; 10 %: 0.453, with 21 % of suggestions from the declared-genre fallback |
| Without the planted newcomer wave | 0.754 |
| Membership churn | 1.6–4.5 % a week in genre communities. The stayed figures are hidden for at least one week in 26 of 36 community-weeks; the stayed shift is shown in all 36 |
| Newcomer wave | First of 36 by membership growth, third by newcomer share; the only community-week with both at least 50 % |
| Community × country cells | 45 of 649 cells (6.9 %) shown, about 16 % of listeners. No secondary suppression was needed. Decision: no community-by-region view |

### Verified

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm run build` | Passed (no migration, no API or UI change in this step) |
| `npm test` | 134 API tests (4 new: hand-worked secondary suppression, the weight grid, no leakage of later data into weekly features plus the join rules, and the synthetic results above) and 5 web tests passed |
| `npm run test:db -w apps/api` | 14/14 passed (unchanged) |
| `npm run communities:evaluate` | Writes the same report on every run (fixed seed) |

Not covered: real data. With today's few real users and communities, the evaluation runs on synthetic data only. Its limits are listed in the report.

## 2026-12-19 — Step 4.3: personal listening statistics

### Implemented

- `src/modules/listening/stats.ts` (pure): `computePersonalStats` over the last 7 or 30 UTC days including today, or all time.
  - **Totals** come from every counted listen: listens, accepted listening time, distinct tracks and artists, active days.
  - **Genre and artist shares** use the recommendation vector: at most 3 listens per track and day, and a track with n genres gives 1/n to each.
  - **Lists:** the five most-played tracks and listens per day.
  - **Comparison with others:** 1 − total variation distance to the genre mix of all other listeners in the same window, shown only when there are at least 10 of them.
- `GET /api/listening/stats?range=7d|30d|all`: needs a session, uses REAL data only, and returns nothing about any other person except that one aggregate.
- Profile → **Your listening**:
  - a 7 days / 30 days / All time switch;
  - stat cards, listens-per-day bars, genre bars, the similarity with its formula, top artists, and most-played tracks that link to their track pages;
  - empty and error states.

### Verified

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm run build` | Passed (no migration) |
| `npm test` | 139 API tests (5 new: windows; a hand-worked week where 5 plays of one track count 3 times in the shares, a two-genre track splits, a genreless track counts in totals only, and later listens are ignored; others shown from 10 people with TV 0.5; no listens; the route's session and range checks) and 5 web tests passed |
| `npm run test:db -w apps/api` | 15/15 passed. The new live test has its clock set in December 2031, so no other data falls in its windows. It checks totals and the 3/4 Jazz share, that the comparison stays hidden with 9 other listeners and appears with the 10th (TV 0.25), the 30-day and all-time ranges, that synthetic tracks are never included, and that a second account sees only its own listens (TV 1/22) |
| Browser check (dev server; 12 fixture accounts, removed afterwards) | 30 days: 16 listens on 9 days, 7 tracks. Jazz 63 % (10 of 16 capped listens), 37 % similar to 11 others; Blue Room first with 7 listens. 7 days: 10 listens on 5 days. All time hides the per-day chart. A track link opens its page. The phone layout (375 px) stacks the cards without overflow. No server errors |

Not covered: statistics load the window's events into memory, which is fine at demonstration scale; SQL aggregation belongs to Phase 7.

## 2026-12-19 — Step 2a.5: authorization, CSRF, session and limit tests

### Implemented

- `test/security-matrix.test.ts`: a table of all 68 API routes, each with its access rule (public or session) and whether it takes a body. A completeness test reads every `router.ts` and fails if a route is added without being classified. With every service replaced by a recorder, the matrix proves:
  - session routes refuse missing, malformed, unknown and duplicated cookies with 401, and clear them;
  - all 41 state-changing routes refuse a missing, `null`, foreign, lookalike, other-port or trailing-slash Origin with 403;
  - routes that take a body refuse form-encoded, multipart and text/plain requests;
  - preflights are not approved, and no CORS headers are sent;
  - no rejected request reaches a service.
- Limiter: when the 10 000-key table is full, new keys are refused for the window while known keys keep counting.
- Live session cleanup: expired sessions (a minute ago, and exactly now) are refused before cleanup, then removed; a valid one stays.
- No code change was needed. AUTHENTICATION.md now states that the JSON-only rule applies to routes with a body; body-less actions rely on the Origin check.

### Verified

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm run build` | Passed |
| `npm test` | 145 API tests (6 new: 5 matrix tests and the limiter test) and 5 web tests passed |
| `npm run test:db -w apps/api` | 16/16 passed (1 new: session cleanup) |
| Mutation check | Removing the Origin check from `DELETE /api/location` makes the matrix fail (200 instead of 403); the file was restored |

Not covered: limits are per process and reset on restart, so a multi-instance deployment needs shared storage. Production HTTPS cookies have header-level tests only.

## 2026-12-19 — Step 3.3: public and private playlists

### Implemented

- No migration: `Playlist.isPublic` already existed (default `false`), so every playlist stays private until its owner changes it.
- `PATCH /api/library/playlists/:playlistId` `{ isPublic }`: owner only, with the same session, Origin and JSON checks as the other library changes.
- `GET /api/playlists/:playlistId` (no session needed): public playlists for anyone, private ones for their owner only. Missing, private, synthetic-owner and blocked-viewer cases all return the same 404, so a link reveals nothing. Only real tracks are listed, in playlist order, and the owner is shown by username and display name only.
- Public profiles list the person's public playlists with track counts.
- Web: a `#playlist/<id>` page with Play, Copy link, the owner's name and an owner-only note on private playlists; a public switch, copy-link button and page link in the library; library tiles say Public or Private; a "Public playlists" section on profiles.
- Security matrix: 70 routes (2 new).

### Verified

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm run build` | Passed |
| `npm test` | 148 API tests (3 new: the visibility body parser, the visibility route's session, Origin, content-type and body checks, and the shared page with and without a session) and 5 web tests passed |
| `npm run test:db -w apps/api` | 17/17 passed. The new live test checks: private by default; a guest and another account get the same 404 as for a missing playlist; the owner can preview; someone else cannot change visibility; public pages show tracks in order without synthetic tracks; the profile lists only public playlists; a blocked account gets 404 while guests still see it; making it private again closes the link at once; a synthetic account's public playlist is never served |
| Browser check (dev server; 1 fixture account, removed afterwards) | A guest opening the private link sees "This playlist isn't available". The owner switches it to public in the library; the tile changes to "Public playlist" and the change is saved. The page shows title, owner, 3 tracks, Play (starts the first track) and Copy link; signed out, the page still opens without the edit link. The profile lists the playlist with 3 tracks. The phone layout (375 px) has no overflow. No server errors |

Not covered: the browser pane blocks clipboard access, so Copy link fell back to showing the link in a message; the clipboard path itself is untested. A playlist's link is its ID, so making a playlist private and public again reuses the same link.

## 2026-12-19 — Step 3.4: track ratings and reviews

### Implemented

- Migration `202612190001_reviews`: `Review` with one row per person and track, `rating` 1–5 enforced by the CHECK `Review_rating_range`, optional text (up to 1000 characters), and `isPublic` (default false). Reviews cascade with their author and track.
- `GET /api/reviews/tracks/:trackId` (public): the summary of public ratings (count, mean, 1–5 distribution), your own review when signed in, and the 50 newest public reviews. People blocked either way are left out of the list.
- `PUT` / `DELETE /api/reviews/tracks/:trackId`: save or delete your own review, with the session, Origin and JSON checks. Visibility must be stated in every save.
- Private reviews never appear to others, in any count or in the feed. Only real tracks can be reviewed, and synthetic accounts' reviews are never shown or counted.
- Feed: public reviews by people you follow, and on profiles the person's public reviews.
- Web: a "Ratings and reviews" section on track pages (average, bars per star, star picker with keyboard-accessible radio buttons, optional text with a counter, a public switch, edit and delete), and review entries in the feed.
- Security matrix: 73 routes (3 new).

### Verified

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm run build` | Passed |
| `npm test` | 153 API tests (5 new: the review body parser, the summary, the public read, the write checks and error mapping; the feed cursor test now also covers review entries) and 5 web tests passed |
| `npm run test:db -w apps/api` | 18/18 passed. The new live test uses its own fixture track. It checks: a private review is visible only to its author and counts nowhere; saving again replaces the single review; public reviews give 4.5 from 4 and 5 stars, newest first, author by name only; DELETE never touches someone else's review; blocks hide reviews from the list both ways while the numbers stay the same; a follower sees a public review in the feed and loses it when it turns private; a blocked person cannot open the reviewer's activity; the database refuses a rating of 6; synthetic tracks are 404 and a synthetic account's review is not counted; deleting updates the numbers at once |
| Browser check (dev server; 3 fixture accounts, removed afterwards) | As a guest: 4.0 from 2 public ratings, the bars, both reviews (line breaks kept) and a sign-in prompt. Signed in: a 2-star private review is saved, shown as "only you can see it", and the average stays 4.0 (a signed-out request does not contain its text). Made public: 3.3 from 3, listed first with a "You" tag. The feed shows the followed person's 5-star review with its text and working links. The phone layout (375 px) has no overflow. No server errors |

Not covered: only the 50 newest public reviews are listed (no paging yet). Reviews cannot be reported, because reports belong to communities. An author can delete their own review, but there is no moderation of reviews yet. Ratings are not used by recommendations.

## 2026-12-19 — Steps 2b.1 and 2b.3: uploads and streaming

Done together, so that an uploaded track can be found, played and seeked in the same step instead of sitting unplayable in the catalog.

### Implemented

- Migration `202612190002_uploads`: a track's audio format, size and SHA-256, its cover format and the time the rights declaration was accepted. The CHECK `Track_upload_details` requires all of them for any uploaded track (a NULL counts as a failure), and one uploader cannot store the same audio twice.
- `POST /api/uploads/tracks` (multipart, signed in, trusted Origin): title, artist, one to three genres, the rights declaration (version 1) and an optional source/licence note, with a WAV, MP3 or FLAC file and an optional PNG, JPEG or WebP cover. The audio is streamed to a temporary file, never held in memory; a body over 65 MB is cut off. Uploads are limited to one at a time per person, four at a time overall, and ten per person per day.
- File checks read the bytes, not the name or the browser's type. Audio: WAV chunk structure, FLAC STREAMINFO plus CRC-checked frame headers (so a cut file is refused), or an MP3 frame walk covering ≥ 95 % of the file. The duration comes from these structures; 5 s to 20 min. Covers: 200–6000 px, not animated, with EXIF/XMP/text metadata (including GPS location) removed before storing.
- `GET` / `DELETE /api/uploads/tracks`: your uploads with their stored rights statement, and deletion of your own uploads (the track, its files and an artist left with no tracks).
- `GET /api/media/audio/:trackId`: byte ranges (206, 416, `If-Range`), an ETag from the SHA-256 (304), `Cache-Control: no-cache` so a deleted upload stops playing at once; `GET /api/media/covers/:trackId`. Both are public and serve REAL uploaded tracks only.
- Storage in `apps/api/storage` (`STORAGE_DIR`), ignored by git. Files are removed again if the database write fails, and an hourly sweep deletes temporary or unreferenced files older than an hour.
- Web: "Share your music" page with audio and cover pickers (cover preview), title and artist pre-filled, a genre picker, the declaration checkbox, upload progress, and "Your uploads" with Delete. Guests see a sign-in prompt; local playback stays below as "Just listen, without uploading".
- Security matrix: 78 routes (5 new). The upload route takes multipart only and refuses JSON, form-encoded and text bodies with 415.

### Verified

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm run build` | Passed |
| `npm test` | 168 API tests (15 new: audio and image inspection against ffmpeg-made fixtures, field parsing, ranges, the upload and media routes, temporary-file cleanup and the storage sweep; one new matrix test) and 5 web tests passed |
| `npm run test:db -w apps/api` | 19/19 passed. The new live test uploads a WAV and PNG into a temporary storage folder, checks the catalog, ranged streaming, refused uploads storing nothing, artist reuse, owner-only delete, file cleanup after a simulated database failure, and the sweep. The schema test now covers `Track_upload_details`, which found that a NULL detail passed the first version of the CHECK |
| Cross-check with real encoders | ffmpeg, lame and flac output: CBR, VBR and Xing-less MP3, 16/24/32-bit and float WAV, FLAC including 4096-sample blocks, all with correct durations; GIF, M4A, Ogg, truncated WAV and FLAC refused |
| Browser check (dev server; one fixture account, removed afterwards) | A JPEG renamed to `.mp3` was refused with "Upload a WAV, MP3 or FLAC file." and nothing was stored. A 48 s MP3 with a JPEG cover carrying GPS EXIF uploaded with two genres and a note; the served cover no longer contained the location. The track appeared in search, played from `/api/media/audio/…`, and seeking to 30 s fetched a 206 range. Mobile layout had no horizontal overflow. Delete removed it; the first check showed the audio URL still answering 200 from the browser cache, so media responses were switched to `no-cache`, after which a deleted upload answers 404 at once. Storage was empty afterwards |

Not covered: uploads are published at once, with no review queue or takedown process for rights complaints; the declaration is the only rights control. Covers are not re-encoded, so a JPEG's EXIF rotation is dropped with the rest of its metadata. Files are on the API server's disk, so several API servers would need shared storage.

## 2026-12-19 — Step 2b.4: player controls

### Implemented

- `lib/queue.ts`: the queue as plain data. Each entry has its own key, so a track queued twice no longer confuses Next and Previous (before, the player looked the current track up by ID and found the first copy). Shuffle reorders only what is up next and the drawer shows that order, so Previous goes back along it instead of to a random track; turning shuffle off restores the earlier order.
- Previous restarts the track after 3 seconds; Next is disabled at the end of the queue; repeat cycles off → whole queue → this track (before: this track only).
- Queue drawer (`QueuePanel`): now playing, up next with play, move up/down, remove and clear, and earlier entries. On phones it also holds Shuffle and Repeat, which the player bar hides there.
- Seeking: dragging moves only the shown time and the audio seeks once on release; the slider announces "0:12 of 0:24".
- Keyboard shortcuts (`lib/shortcuts.ts`): Space or K, ← / →, Shift + N / Shift + P, M; ignored in fields, on focused buttons, links and sliders, in dialogs and with Ctrl, Alt or Cmd.
- System media controls through the Media Session API: title, artist and cover, play/pause, previous/next and seek from the lock screen or media keys.
- A track that fails to load stops playback with a message naming it; an interrupted `play()` from switching tracks quickly is no longer reported as "Couldn't play". Volume is remembered; unmuting returns to the earlier level.
- Web only: no API or database changes.

### Verified

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm run build` | Passed |
| `npm test` | 168 API tests and 14 web tests passed (9 new: playFrom, next/previous with each repeat mode, duplicates, play next/append/remove/move/clear, empty queues, shuffle and its undo including removals, the repeat cycle, and the shortcut rules) |
| `npm run test:db -w apps/api` | 19/19 passed (unchanged; run because the step touches playback of uploaded files) |
| Browser check (dev server; demo tracks as a guest, then one fixture account with two uploads, removed afterwards) | Play the mix put the four tracks in order in the drawer. Space paused, → and ← moved exactly 5 s, K resumed, M muted and unmuted back to 65 %, Shift + N skipped, Shift + P went back within 3 s and restarted the track after 4 s. Shuffle reordered only up next, Previous went back along it, and turning it off restored the order. Move up/down (with the end buttons disabled), remove, a duplicate from the queue button, clear, stopping at the end with Next disabled, repeat queue wrapping to the first entry and repeat track looping all behaved as designed. Typing "k m" and arrows in search left playback alone; Space on the focused Pause button paused once. Dragging the seek bar over an uploaded track sent 3 input events but seeked once (one 206 range). Lock-screen metadata showed the uploaded title, artist and "playing". An upload deleted while queued stopped with "“Gone Again” couldn’t be loaded…" and no second message. Phone layout: drawer and player fit with no overflow |

Found and fixed during the check: on phones Shuffle and Repeat could not be reached at all (the player bar hides them), so the drawer now carries them; "Nothing after this track" no longer shows when nothing is playing.

Not covered: the queue is not kept across reloads; the media keys were checked through the page's Media Session state, not with physical keys or a phone lock screen.

## 2026-12-19 — Step 2b.5: upload and playback tests (Phase 2b complete)

### Implemented

- `test/media-playback.integration.mjs` (live API on a real port, temporary storage folder, fixtures removed afterwards):
  - **Permitted audio:** the ffmpeg-made MP3 and FLAC fixtures upload through the API with a JPEG cover carrying a GPS EXIF block and a WebP cover. Stored lengths are 6084 ms and 6000 ms; the audio is served byte for byte as `audio/mpeg` and `audio/flac` with its SHA-256 as ETag; the served JPEG no longer contains the location and is still a complete JPEG.
  - **Seeking:** the ranges a player asks for (a 2-byte probe, a jump to the middle, the last 128 bytes, the last byte, an end past the file), 416 past the end, the whole file put back together from 4 KB ranges requested in reverse, 304 on revalidation, If-Range with the current and an older ETag, and HEAD. The bundled demo studies and a SYNTHETIC row with a real file behind it are not served.
  - **Failed uploads**, sent piece by piece over a raw connection without a Content-Length: a connection dropped during the audio; one dropped during the cover; a 6 MB cover sent slowly (413 while it still arrives); 61 MB of audio (413); a second upload while the first is still arriving (429, then the slot frees); and a cover write that fails after the audio is in place. After each: no temporary file, no stored file, no track, and the person can upload again. A complete upload over the same kind of connection still works afterwards.
- Fix found by these tests: when the connection dropped during the cover, the upload never finished. Once the request stopped feeding the form parser, the unfinished cover part never ended, so the request hung, kept its temporary file and held the person's upload slot until the server restarted. Every unfinished file part is now destroyed when an upload fails.
- Fixed a flaky unit test: the storage sweep check could miss files written in the same millisecond, because file times have sub-millisecond precision; it now passes an explicit later "now".

### Verified

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm run build` | Passed |
| `npm test` | 168 API and 14 web tests passed; the upload unit tests passed 8 runs out of 8 after the sweep fix |
| `npm run test:db -w apps/api` | 21/21 passed (2 new). Before the fix, the new failure test timed out at "dropped during the cover: temporary file removed" |

Phase 2b's "done when" (upload a real permitted track, find it and play/seek it in the browser) was shown in the browser checks of steps 2b.1 and 2b.4.

Not covered: a client that keeps an upload open without sending holds its slot until Node's default request timeout (5 minutes) closes it, and that path is not tested; several API processes sharing one storage folder.

## 2026-12-19 — Step 7.1: journeys, query performance, deployment security review

### Implemented

- **Deployment checklist and security review:** [DEPLOYMENT.md](DEPLOYMENT.md). It covers environment variables, a systemd unit, an nginx example (66 MB body limit for uploads, unbuffered upload streaming, overwritten `X-Forwarded-For`), a Content-Security-Policy and other headers for the static app, and backups and retention. A table records each security area with its status and evidence.
- **Fix found by the review:** behind a reverse proxy, every visitor arrives from the proxy's address, so the per-address limits (5 sign-ups per 15 minutes, 30 sign-ins) would have been shared by everyone. The new `TRUST_PROXY` setting (`loopback`, addresses or subnets, or 1–10 hops) makes Express take the visitor's address from the proxy. Values a client adds to `X-Forwarded-For` are ignored. `true` and unparseable values stop the API at start-up.
- **Dependencies:** `cross-spawn` patched (7.0.6 → 7.1.2). The remaining `npm audit` finding (`effect`, inside the Prisma CLI's config loader, never reached by request data) is recorded as an accepted risk; fixing it would mean going back to Prisma 6.
- **Query performance:** `npm run perf:check -w apps/api` times 14 read endpoints against the loaded data (5 runs after a warm-up, as the busiest synthetic listener). It then runs `EXPLAIN (ANALYZE, BUFFERS)` on every distinct SELECT they issue and writes [PERFORMANCE.md](PERFORMANCE.md). It adds one temporary session and removes it.
- **User journey:** `test/journey.integration.mjs` takes two new accounts through the whole API, wired as the server wires it:
  - registration, sign-in and the cookie flags;
  - upload, search, ranged streaming and a counted listen;
  - a like, a shared playlist and a public review;
  - a community post, a comment and a reaction;
  - follows, and both feeds with like-sharing off and on;
  - recommendations, suggestions and a profile;
  - a block in both directions;
  - withdrawing the track (gone from the catalog, the playlist, likes and streaming);
  - signing out.

### Verified

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm run build` | Passed |
| `npm test` | 169 API tests (1 new: trusted proxy, forged addresses, setting validation) and 14 web tests passed |
| `npm run test:db -w apps/api` | 22/22 passed (1 new: the journey) |
| `npm run perf:check -w apps/api` (52,131 listens) | Every endpoint answers in under 100 ms in-process; Music Pulse over all synthetic listens is the slowest at ~80 ms median, most of it in the scoring rather than the database. 69 statements explained. Only Pulse's window read (32,000 rows, 61% of the table) uses a sequential scan, which is the cheaper plan there (8 ms). No index or migration was needed |
| Proxy stand-in (a Node server serving `apps/web/dist` with the headers from DEPLOYMENT.md, proxying `/api` to an API started with `TRUST_PROXY=loopback`) | All headers present. Sign-ups were limited at the 6th attempt although each forged a different `X-Forwarded-For`. In the browser, a fixture account loaded Discover, Library, Communities, Upload and the Pulse map, and played a demo track. `blob:` images and audio loaded. No CSP violation was reported. Listening POSTs got 403 because the stand-in's address is not an allowed origin in development, which is the origin check working |

Not covered: nginx itself, TLS and HSTS, and systemd (they need the real server; the configuration is marked untested); signed-in actions under the CSP (blocked by the origin allowlist in the stand-in; covered over HTTP by the journey test); performance with more data than the synthetic set or with concurrent visitors.

## 2026-12-19 — Step 7.2: layouts and error, empty and loading states

### How it was checked

- **Fixtures:** two scratch accounts made through the API, both removed afterwards:
  - a brand-new one with nothing in it;
  - one with deliberately long content: a 62-character display name and long playlist, track and community titles, an unbroken 90-character word and a 140-character link in a post, a long review, an upload with a cover, a counted listen, follows, a comment and a reaction.
- **Layout script, run in the page:** visited every screen at 1440, 1024, 768, 375 and 320 px. For each it reported sideways overflow, elements past the screen edge, controls without an accessible name, images without `alt`, a missing `h1`, and (below 768 px) tap targets under 24 px. Screenshots covered what a script cannot judge.
- **Fault server:** served the web build with `/api` proxied to the dev API, switchable per path between API down (502), connection dropped, server error (500) and a 4-second delay. Failures were tested from the first page load and per page; each retry was checked to recover once the API was back.

### Found and fixed

| Problem | Fix |
| --- | --- |
| At 320 px the community page scrolled sideways by 33 px (the Posts/Members/Trends/Moderation tabs did not fit) | The tab row scrolls within itself |
| Playlists in the sidebar (and the player's empty cover) showed as 150 px blank squares without titles: the playlist page's cover rule from step 3.3 reused the class name of the small covers | Separate `playlist-page-cover` class |
| Text buttons (Edit, Delete, Block, "1 comment", Pulse country links, "Find your people", "Share your music") were 14–18 px tall on phones | On touch screens and narrow windows an invisible tap area makes them at least 24 px (WCAG 2.2 target size) without moving anything; checked with `elementFromPoint` 4 px outside each |
| The community page had no `h1` | The community name is the page's `h1` |
| An uploaded track's page said "TRACK · ORIGINAL DEMO", and "Fresh finds" was labelled demo audio when it listed uploads | One `sourceLabel` rule for the player and the track page (tested); the label says "demo and uploaded audio" when uploads are listed |
| When the account service could not be reached, a signed-in person was shown the signed-out pages ("Sign in to join communities", a library "saved in this browser") | Unreachable is now told apart from signed out: pages that need an account say "We can't reach your account right now" with Try again, the header offers Reconnect, and a retry signs the person back in without a reload. Likes and playlist changes are refused with a message instead of going to the browser's guest store |
| While the account check was still running (slow connection), the same signed-out pages flashed, and a like made then would have been saved to the browser | Those pages show "Checking your account…" and the header "Checking…" until it answers |
| Server errors were shown as the API's raw text, e.g. "We couldn't load this community. Internal server error" | Every 5xx response shows one plain message ("Something went wrong on our side. Please try again in a moment."); 4xx messages written for people are unchanged |
| The profile's people and sharing section stayed on "Loading…" forever if it failed | It says it didn't load, with Try again |
| A community page, a person page, community suggestions and a track's listening numbers had no way to retry after an error | Try again on each (not for "doesn't exist") |
| A track page said "We couldn't find that track. It may have been removed" when the catalog had failed to load | It says the catalog didn't load, with Try again |
| The toast always showed a check mark, also on error messages | Neutral toast without an icon |

### Verified

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm run build` | Passed |
| `npm test` | 169 API tests and 15 web tests passed (1 new: source labels) |
| `npm run test:db -w apps/api` | 22/22 passed (unchanged; the step changed only the web app) |
| Layout script after the fixes | Every page clean at 320 px as a guest and as the long-content account; clean at 375, 768, 1024 and 1440 px apart from tap targets the touch rule covers, and inputs whose surrounding label is the tap target |
| Empty states (new account) | Library, uploads, listening statistics, a person page, the feed ("Your feed is quiet" with a way to Explore), recommendations (popular-while-we-learn, labelled), community suggestions and Our-platform Pulse (privacy threshold explained) each say what is missing and what to do |
| Errors | 13 endpoints failed one at a time, as a 500 and as a dropped connection, plus the API down from the first load: every page shows what failed and offers a retry, and every retry recovered once the API was back. A failed like reverts and says why |
| Loading | With every API call delayed 4 s, each page shows a loading message (checking the account, opening the library, reading the pulse, loading the community or profile), never an empty or signed-out state, and then its content |

Not covered: real phones and tablets (emulated viewports only; the touch rule follows `pointer: coarse`); screen readers beyond the roles and names the script checks; keyboard focus order; a person whose session expires while the page is open (the next request returns 401 and shows the API's message).

## 2026-12-20 — Step 7.3: setup guide, architecture diagrams, mathematical results and limitations

### What was written

| Document | Contents |
| --- | --- |
| `docs/SETUP.md` (new) | Installing from a fresh clone: prerequisites (Node 24 with npm 11, Docker; nothing else), every setting in `.env`, the database, migrations and data, running, checking the installation, everyday operations (stop, update, schema change, backup, restore, full reset) and a troubleshooting table |
| `docs/DIAGRAMS.md` (new) | Nine Mermaid figures: system context; development and production deployment; one HTTP request through every check; API module dependencies; from Play to a counted listen (sequence diagram); from counted listens to results, with each privacy gate; the reproducible evaluation; the data model in two parts (all 24 models) |
| `docs/MATHEMATICS.md` (rewritten) | Was a plan in the future tense. Now, for each of the seven models: the definition, a worked example, its properties, the results and the limitations. Also a table of every privacy threshold, a results summary with threats to validity, and how to reproduce every number |
| README, ARCHITECTURE, COMMUNITIES, DEPLOYMENT | The README's start section is short and points to SETUP.md; documents list updated. ARCHITECTURE's Phase 1 ER diagram (7 of today's 24 models) is replaced by links to Figures 8–9, and its future-tense sentences now describe what exists. COMMUNITIES no longer says only the foundation exists. DEPLOYMENT named `docker-compose.yml`; the file is `compose.yaml` |

### Found and fixed

- `npm run communities:evaluate`, listed in the README, failed from the repository root ("Missing script"): the root `package.json` did not forward it. Added it, plus `perf:check` and `test:db`, so every documented command runs from the root.
- The old MATHEMATICS.md said playlist additions "will be added". The real reason the signal is omitted: `PlaylistTrack.addedAt` exists, but removing a track deletes its row, so additions in a past window cannot be reconstructed. That is now stated in MATHEMATICS §5 and ARCHITECTURE.

### How it was checked

| Check | Result |
| --- | --- |
| Worked examples (listen-v1, recommendation scores, TV, trend score, match score, Jaccard) | Recomputed by a script that imports the project's own functions. Every number in the document matches (e.g. trend scores 44.9 / 28.5 / 10.8, neighbour scores 1 / 0.505 / 0.495) |
| Results quoted in MATHEMATICS.md | Each traced to the evaluation reports or to code constants. One draft claim was wrong and was corrected before writing: the members who stayed have a *larger* genre shift than all members (0.050 against 0.036); the evidence that they kept their taste is their higher Jazz share (33 % against 28 %) |
| Diagrams | All nine rendered with Mermaid 11 in a browser. Figure 5 failed first (a semicolon ends a statement in sequence diagrams) and was fixed. Figure 3's decision diamonds were changed to boxes and Figure 4 laid out top to bottom, for readability. Module arrows, response fields, constraints and counts were checked against the code |
| Troubleshooting messages | The Prisma messages for a missing `DATABASE_URL` and an unreachable database, and the app's catalog-error and rate-limit texts, were produced or read from the code, not guessed |
| Links | Every relative link and section anchor in the README and `docs/` resolves |
| Reproducibility | `npm run pulse:evaluate`, `recommend:evaluate` and `communities:evaluate` from the root reproduce the committed reports byte for byte. `npm run db:synthetic` took 9 s |
| `npm run typecheck`, `npm test`, `npm run build`, `npm run test:db`, `npm run perf:check` (all from the root) | Exit 0; 169 API and 15 web unit tests, 22/22 database tests. The regenerated `PERFORMANCE.md` was discarded, since this step changed no code that it measures |

Not verified: the backup and restore commands in SETUP.md (Docker needs sudo here and the machine has no PostgreSQL client tools; they follow DEPLOYMENT.md's method); a complete installation from a fresh clone on another machine, which is step 7.4; how the diagrams look on GitHub itself (they were rendered with Mermaid 11 in a browser, not on GitHub). `docs/DEMO.md` is still partly out of date (it describes communities as a local preview) and is rewritten in step 7.4.

## 2026-12-20 — Step 7.4: a reproducible demonstration on a clean installation

### How it was rehearsed

- **Clean environment:** the repository was cloned fresh from GitHub into a scratch folder, at commit 1023b51. It was installed with Node 24.22.3 and npm 11.19.1 into a new, empty PostgreSQL database on the same server, following `docs/SETUP.md` step by step. The one deviation: the database name in `.env`, and no `docker compose up`, since the container was already running.
- **Timings:** `npm ci` 6 s; generate, migrate and seed about 2 s together; `db:synthetic` 8 s; typecheck 4 s; unit tests 4 s; build 6 s; `test:db` 46 s.
- **Results in the clean clone:** all 169 + 15 unit tests and 22/22 database tests passed, and `perf:check` ran. The three evaluations reproduced the committed reports byte for byte under Node 24, while the reports were generated under another Node version.
- **Walkthrough:** the whole demonstration was then run in the clean installation's app as a newcomer would. The steps:
  - play as a guest, register, sign in, see "For you" on an empty database;
  - upload a track (the repository's test tone and cover) and find it in search;
  - count listens and check them in the library and on the track page;
  - like, create a playlist from "Add to playlist", make it public, write a public review;
  - create a community, post with a linked track, react, open its Trends tab;
  - in Music Pulse: the map, trending, Armenia with Similarity, Community Pulse, and "Our platform";
  - on the profile: statistics, then sharing and withdrawing a country.

  Every screen's numbers were compared with the evaluation reports: the breakouts lead with 78.3 / 76.5 / 71.4 and the spike is 7th.

### Found and fixed

| Problem | Fix |
| --- | --- |
| Dialogs with a form opened with focus on the close button, so typing a playlist name went nowhere and Enter *closed* the dialog. React's `autoFocus` runs before `showModal()`, which moves focus to the first focusable element. Affected: Create playlist, New community, Sign in / Create an account | `Modal` focuses a field marked `data-autofocus` after opening. The account dialog focuses its first empty field on opening and on switching mode, which is the password after registering, since the email is kept |
| "New playlist" inside "Add *track* to playlist" created an empty playlist and dropped the track | The track is carried through, and the toast says "Created *name* and added *track*" |
| Counts such as "1 tracks", "1 counted listens", "1 liked tracks" and "1 playlists" (sidebar, library, search, profile, Community Pulse picker) | A small `count` / `noun` helper (`apps/web/src/lib/text.ts`, unit-tested) used in all ten places |
| A 12 KB upload showed as "0.0 MB" | `fileSize`: KB below a megabyte |
| At about 830 px wide the track page's three statistic cards were squeezed to about 110 px each, with "< 10" broken over two lines. The stacking rule went by the viewport, but the column beside the cover is what is narrow | The cards wrap by their own minimum width (150 px). Checked at 1440 (3 across), 1024 (2 + 1), 830, 768 and 375 px (stacked), with no sideways overflow |

### Found and documented

- **Shared uploads folder:** at start and every hour the API deletes uploaded files that its *current* database does not refer to. A second database (a demo or a staging copy) with the same `STORAGE_DIR` would therefore delete the first one's uploads. The rehearsal was safe, because the clone had its own folder. SETUP.md, DEPLOYMENT.md and DEMO.md now say so, and DEMO's "clean database" recipe sets its own folder.
- **SETUP.md troubleshooting, three new rows:**
  - a page opened before the API is ready says "Account server unavailable" (press Reconnect);
  - a `PORT` variable already set in the shell overrides `.env`; the preview tool sets one, so the API started on 5173 until `PORT=3001` was given;
  - newer npm skips install scripts for `@prisma/engines`, `prisma` and `esbuild`, which is harmless, as the clean install showed.
- **DEMO.md rewritten as the defense script:** preparation, nine timed parts (about 15 minutes) with what to click and what to say, linked to MATHEMATICS sections and diagrams; likely questions; and how to rehearse again on a separate database. It replaces the old walkthrough, which still described communities as a local preview.

### Checks

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm run build` | Exit 0 |
| `npm test` | 169 API and 17 web tests passed (2 new: counted nouns, file sizes) |
| `npm run test:db` (main database) | 22/22 |
| Fixes in the browser | Each was seen working in the clean installation, whose web code was identical to this branch; focus was re-checked on the main dev server |

Clean-up: the scratch database was dropped, the clone and its uploads deleted, the temporary launch entry removed, and the usual dev preview restarted.

Not verified:
- the `docker compose exec db createdb` / `dropdb` commands in DEMO.md (Docker needs sudo here; the same thing was done with SQL);
- the demonstration on another physical machine, or with a projector and its resolution;
- real phones.

## 2026-12-20 — Thesis: skeleton and Chapter 2

- **Source:** the first midterm report (`Առաջին միջանկյալ քննության հաշվետվություն.docx`) holds the title, the supervisor and the thesis outline; no thesis text existed yet.
- **Decisions:**
  - the outline stays as submitted, with communities as a paragraph in 3.1 and Appendix Ա;
  - common formatting defaults are used until the department's rules are known;
  - a full skeleton comes first.
- **The `thesis/` folder:** `thesis/Ավարտական աշխատանք.docx` is generated by a small build (`thesis/README.md`) from one source file per chapter. Equations are native Word equations. Equations, tables, definitions, theorems and examples are numbered per chapter, and references to them resolve automatically.
- **Chapter 2 (Mathematical models) is written in Armenian.** The draft is 22 pages in all, 13 of them Chapter 2. It covers:
  - the `listen-v1` rule with a bound on credited time (proved);
  - country genre distributions;
  - total variation, with a theorem proving the overlap identity, the range, the metric property and the maximal-set characterization;
  - the choice of TV over KL, Jensen–Shannon and Euclidean distances;
  - percentile ranks, the trend score with its range (proved), and cosine neighbour recommendations.

  Every worked example was recomputed with the application's own functions and matches: Examples 2.1–2.3, TV = 0.3, and percentile ties at ½.
- **Checks:** the Word file passes OOXML validation, and every page was rendered and inspected in LibreOffice. That rendering used a stand-in font, since GHEA Grapalat is not installed here.
- **Not done yet:** the Introduction, Chapters 1 and 3, the Conclusion, the references and the appendices.

## 2026-12-20 — Thesis: Chapter 3

- **Chapter 3 (Implementation and evaluation) is written in Armenian.** The draft is now 38 pages; Chapter 3 is pages 20–35. It covers:
  - **3.1:** the architecture (modular monolith; models as pure functions), the technology stack, the 15 server modules, the core entities of the data model, listen recording, the flow from listens to results, security, a communities paragraph that points to Appendix Ա, and the tests and timings;
  - **3.2:** the Music Pulse page: data modes, the Equal Earth map with its three views, the trend table and privacy suppression;
  - **3.3:** the synthetic generator, the trend score against two baselines (with sensitivity and detection lag), the accuracy of the country distributions, the recommendation protocol with Precision@K, Recall@K and NDCG@K formulas plus test results and bootstrap intervals, and the threats to validity.
- **Figures:** three diagrams drawn as SVG with PNG copies (`thesis/figures/make-figures.cjs`), plus three Music Pulse screenshots taken in synthetic mode (the listeners map, similarity to Armenia, the trend table).
- **Numbers:** every number is taken from the evaluation and performance reports and was checked against them. The breakout tracks are described by their selection weights (0.25 → 0.9 → 3.2), as in the generator.
- **Build fix:** a table's header row now stays with its first row, and tables of up to 8 rows are kept on one page.
- **Checks:** the Word file passes OOXML validation, and the Chapter 3 pages were rendered and inspected (with a stand-in font).
- **Not done yet:** the Introduction, Chapter 1, the Conclusion, the references and the appendices.

## 2026-12-20 — Thesis: Chapter 1 and the references

- **Chapter 1 (Problem statement) is written in Armenian.** It is pages 4–14; the draft is now 49 pages.
  - **1.1, the literature review:**
    - streaming and listening data (IFPI 2026: 69.6 % of 2025 recorded-music revenue came from streaming);
    - listening as implicit feedback (Hu, Koren and Volinsky), and what counts as a listen: Spotify's 2024 royalty rules, and Last.fm's rule of 30 s plus half the track or 4 minutes, compared with `listen-v1`;
    - charts versus growth: the small-denominator problem and one-day spikes;
    - comparing countries as probability distributions;
    - recommender systems and their evaluation;
    - privacy: GDPR, the Armenian personal data law, k-anonymity and differential privacy.
  - **1.2:** the formal problem statement (four tasks, each pointing to where Chapter 2 solves it), the functional and non-functional requirements, and the scope.
- **References:** `thesis/bibliography.cjs` holds 19 sources, cited through `{cite:key}` and numbered by first citation. Chapters 2 and 3 now cite them as well: Pinsker and the bootstrap in Chapter 2; Natural Earth, Equal Earth and NDCG in Chapter 3. Web sources and the figures quoted from them were checked online.
- **Build:** a malformed reference now stops the build. The script letters 𝒰, 𝒯 and ℛ were dropped, because no installed font can show them.
- **Checks:** the Word file passes OOXML validation, and the Chapter 1 and reference pages were rendered and inspected.
- **Not done yet:** the Introduction, the Conclusion and the appendices.

## 2026-12-20 — Thesis: Introduction and Conclusion

- **Introduction (pages 3–5):** why the topic matters (with the IFPI figure), the aim, six tasks, the object and subject of the study, the methods, what is new, the practical value, and the structure of the work.
- **What is new** is stated modestly, as what Chapter 2 actually proves:
  - credited listening time is bounded by the time that really passed, up to the tolerance;
  - the properties of TV distance used in the work;
  - the range of the trend score;
  - and the reproducible synthetic evaluation.
- **Conclusion (pages 48–50):** six results matching the tasks, with the headline numbers (trend Precision@3 1.00, correlation 0.905, recommendation NDCG@10 0.409 against 0.294, community NDCG@3 0.598 against 0.226), the limits of the evaluation, and five directions for future work.
- **Checks:** the draft is 53 pages and passes OOXML validation; the Introduction and Conclusion pages were rendered and inspected.
- **Not done yet:** the appendices.

## 2026-12-20 — Thesis: appendices; the full draft is complete

- **Appendix Ա, Communities (pages 53–56):**
  - the community suggestion score: genre cosine against a centroid that leaves the person out, artist overlap (Jaccard) and the friends share, with weights 0.60/0.25/0.15 and both worked examples;
  - the evaluation: NDCG@3 0.598, against 0.611 for genre alone and 0.226 for member count, with intervals; 0.453 when only 10 % of people opt in;
  - Community Pulse: membership periods, the members who stayed, suppression and the complement rule, and the results of the planted newcomer wave (1st of 36; Jazz 33 % among those who stayed against 28 %; the complement rule hides figures in 26 of 36 community-weeks; the community × country view was not built, since only 45 of 649 cells could be shown).
- **Appendix Բ, Reproducing the results:** an installation table, the checks, and which command reproduces which section's numbers, with the fixed seed and reference date.
- **Appendix Գ, Screenshots:** five new screenshots, taken signed out in a tab of my own: Discover, a track page showing "< 10" listeners, Music Pulse, the daily chart with genre shares, and Community Pulse for Jazz Circle. The claim that the daily chart peaks at weekends was checked against the API: Saturdays and Sundays have 579–616 listeners, against 470–542 on weekdays, and 13 November (627) is the planted spike. Signed-in pages were not captured, because that would need an account in the development database.
- **Build:**
  - appendices number their figures and tables separately (Ա.1, Գ.1) and start on new pages;
  - `{{code}}` sets commands in a monospace font;
  - the appendices moved to `content/05-appendices.cjs`.
- **Checks:** the full draft is 63 pages with no placeholders left. It passes OOXML validation, and the appendix pages were rendered and inspected.
- **Still for the user:**
  - confirm the year on the title page (2027 is a guess) and which title is current (the midterm report's «…տենդենցների…» or the README's «…պահանջարկի դինամիկայի…»);
  - apply the department's formatting rules once they are known;
  - read the whole text with the supervisor.

## 2026-12-20 — Thesis title confirmed

- The user confirmed that the official title is «Երաժշտական նախասիրությունների և տենդենցների վերլուծության համակարգի մշակում», as in the midterm report and on the thesis title page. The README's heading and title now match it ("Music Preference and Trend Analysis System").

## 2026-12-20 — Defense slides

- Made a 17-slide defense deck in Armenian (a claude.ai Slides artifact, "MusicSphere defense", private to the owner): cover, relevance, aim and tasks, system, the four models (listen-v1, TV distance, trend score, recommendations), privacy, interface, live-demo plan, synthetic data, results (trend, countries, recommendations, communities), limitations, conclusion, thanks.
- Every number is taken from the thesis text (Chapters 2–3, Appendix Ա); screenshots are the thesis figures `pulse-map`, `pulse-similarity`, `pulse-trending` and `app-community-pulse`. Each slide has Armenian speaker notes.
- Checked with a local render of all slides; fixed overflowing cards on the relevance and interface slides.
- Still to do: rehearse with the deck (about 12–15 minutes).
- Year confirmed by the student: "Երևան 2027" (title page and cover already match).

## 2026-12-20 — Documentation translated into Armenian

- `README.md` and every document in `docs/` except this log are now in Armenian, replacing the English text (the English versions remain in git history). The terms follow the thesis (հաշվառված լսում, տենդենցի գնահատական, ընդհանուր վարիացիայի հեռավորություն, բազային մեթոդ, …). Commands, paths, identifiers, API routes, code and the app's own English labels are unchanged.
- The three evaluation reports are generated, so their templates were translated:
  - `analytics/evaluate.ts`, `recommend/evaluate.ts` and `discovery/evaluate.ts` now write Armenian headings, tables and notes. Role and method names are translated only for display; the data and the computed values are unchanged.
  - `test/community-evaluation.test.ts` now checks the Armenian headings.
  - All three reports were regenerated; running the scripts again leaves them unchanged.
- `check-queries.ts` writes `PERFORMANCE.md` in Armenian. The current file was converted in place, keeping its measured timings, because regenerating it changes them on every run.
- Links:
  - `ARCHITECTURE.md` now points to the Armenian slugs of Figures 8 and 9 in `DIAGRAMS.md`;
  - `DEPLOYMENT.md` points to `#ստուգում`.
- Code comments that quoted English headings now quote the Armenian ones. Stale section numbers were corrected:
  - recommendations are MATHEMATICS §2, personal statistics §3, and the Pulse formulas §4–5;
  - the Pulse report's reference to the country distributions now names §4, as does ARCHITECTURE's reference to the listening rules (§1).
- Checks:
  - typecheck, build, and `npm test` (169 API tests + 17 web tests) all pass;
  - all 9 Mermaid diagrams parse with Mermaid 11;
  - compared with the English originals, every link target, code command and number is kept. The only intended differences: translated comments inside code blocks, thousands written as "10 000", and "top 3" written as «առաջին եռյակ».
- Fixed afterwards: `PERFORMANCE.md` reported "PostgreSQL undefined", because `check-queries.ts` read the column `v` while `SHOW server_version` returns `server_version`. The script now reads the right column.
  - The current report now says "PostgreSQL 17 (`postgres:17-alpine`)", the image in `compose.yaml`. The exact minor version of that run was not recorded, and the database was not running to check it.
  - The next `npm run perf:check` will write the full version.

## 2026-12-20 — Real-data check with Last.fm 1K

- The models are now also checked on real listening: the public **Last.fm 1K** dataset (Ò. Celma, 2010; 992 users, Zenodo record 6090214, non-commercial license). It is an offline check only:
  - the 673 MB archive is downloaded into `data/lastfm-1k/` (MD5 verified), which `.gitignore` now excludes;
  - nothing is loaded into the app database, and the API and web app never read it.
- New code in `apps/api/src/modules/lastfm/`:
  - `load.ts` streams the 19.2 million plays and keeps the last 12 full months (2008-05-01 to 2009-05-01): 6,438,319 plays by 911 users;
  - `genres.ts` maps MusicBrainz artist tags (CC BY-NC-SA 3.0) to 14 genre families with ordered rules; `artist-families.json` (committed) holds the result for the 6,000 most-played artists, covering 75.9 % of plays;
  - `evaluate.ts` runs the app's own functions (`genreDistribution`, `totalVariation`, `trendScores`, `fitModel`/`recommend`, `chronologicalSplit`, `pairedBootstrap`), adding a permutation test and a forward trend test;
  - `report.ts` writes `docs/EVALUATION-LASTFM.md`;
  - scripts `npm run lastfm:genres` (MusicBrainz lookups, cached, generic User-Agent, at most 1 request per 1.5 s) and `npm run lastfm:evaluate` (about 100 s, needs about 8 GB of heap).
- Results (all in `docs/EVALUATION-LASTFM.md`):
  - **Countries:** mean pairwise TV 0.248 against 0.192 for random groups, permutation p = 0.010. Only 7 of the 17 shown countries differ from the rest more than a random group of the same size. The privacy threshold of 10 protects people but does not make small countries reliable.
  - **Trend score:** it does **not** predict next week's growth (Spearman −0.383, regression to the mean), but 74.6 % of its top 10 stay above the previous week's level, against 48.4 % for all eligible artists. The "stays above" measure was added after seeing the first two; the report and thesis say so. The song level cannot be tested (median 4 songs a week with 20 listeners).
  - **Recommendations:** NDCG@10 0.071 against 0.055 for popularity on 763 test users, paired-bootstrap difference [0.007, 0.024]. Validation chose k = 40, the edge of the grid.
- `recommend/model.ts`: `popular()` and `recommend()` now take their top items with a bounded `topK` instead of sorting every candidate. Same order as sort+slice (tested over 200 random rounds); the three synthetic reports regenerate byte-identical; the Last.fm run fell from 326 s to about 100 s.
- Documentation:
  - new MATHEMATICS §11, with pointers from §2, §4, §5, the §9 threats and the §10 reproduce table;
  - README section and commands;
  - SETUP, STEPS (new step 7.5), DIAGRAMS, DEMO and ARCHITECTURE updated.
- Thesis: new section 3.4 «Մեթոդների ստուգում իրական տվյալներով» (four tables, the permutation-test equation), with matching changes to the introduction, chapter summary, conclusion, limitations, future work and Appendix Բ. Four sources added (Celma's dataset, MusicBrainz, Good on permutation tests, Spearman). The API test count is now 175. The document is 69 pages (was 63); pages 47–53 were rendered and inspected.
- Defense deck: a new slide "res-real" (18 slides now) in its own section; the limits and conclusion slides mention the real-data check; the test count is 214. Checked with a local render.
- Checks:
  - typecheck and build pass; `npm test` passes (175 API tests, 6 of them new, and 17 web tests);
  - running `npm run lastfm:evaluate` twice gives a byte-identical report;
  - the database tests were not rerun (no database code changed).
- Limits, also stated in the report and thesis: 2008–2009 data from early Last.fm users, mostly US and UK; scrobbles rather than `listen-v1`; no likes or communities, so the like and community models are not tested here; genres are approximate artist-level families, and 24 % of plays have none.

## 2026-12-20 — Defense slides as PDF

- Saved the 18-slide defense deck as `thesis/Պաշտպանության ներկայացում.pdf` (1.35 MB, 1920×1080 pages, no speaker notes). It was printed from the deck's slide files with headless Chrome. The four screenshots are the matching `thesis/figures/` files (SHA-256 identical to the deck's copies); the deck's check and lock icons and its arrows are drawn with stand-ins. `thesis/README.md` says how it was made.
- Fixed in the deck while checking the pages:
  - the system slide still said "API 169" tests; it now says 175, matching the conclusion slide's 214;
  - on the trend results slide, the "%" of "10,9 %" wrapped onto its own line; the percent signs now stay with their numbers.
- Checked: all 18 pages rendered and inspected; page numbers 2–17 are right. Glyphs the deck's web fonts lack (≤, ≥, ‖) fall back to system fonts, as they do in the deck itself.

## 2026-12-20 — Thesis as PDF, with the real font

- Installed the thesis font, GHEA Grapalat (Regular, Bold, Italic, Bold Italic), for the user only in `~/.local/share/fonts/ghea-grapalat/`, with the user's approval. The four OTF files come from github.com/lecramyajiv/fonts-armenian-extra, tag 1.0, the source of a Slackware font package; each file's size and git hash were checked against the repository. Its license note: official font of Armenia, free for personal and commercial use. The fonts are not committed.
- With the real font the thesis is **78 pages**, not 69: GHEA Grapalat sets wider than the substitute fonts used before, so earlier page counts (and the contents page numbers) came from the wrong layout. Rebuilt the `.docx` so the contents page numbers match.
- Title page: the student and supervisor lines now wrap with the real font, and as justified text they showed wide gaps. They are now left-aligned (`build.cjs`).
- Saved `thesis/Ավարտական աշխատանք.pdf` (1.4 MB, 78 A4 pages, GHEA Grapalat embedded) and added `npm run pdf` in `thesis/` to recreate it with LibreOffice; `thesis/README.md` explains the font requirement.
- Checked: contact sheets of all 78 pages, plus the title page, contents, an equation page (2.1) and the Last.fm trend table (3.10) at full size. Code falls back from Courier New to Liberation Mono, and LibreOffice draws equations with its own math fonts, so both look slightly different from Word.

## 2026-12-20 — Slide PDF on GitHub

- Reported: GitHub showed only 5 of the 18 slide pages, and nothing for the thesis `.docx`.
  - Checked on GitHub: the pushed PDF has all 18 pages. GitHub's PDF viewer shows five pages at a time, with a "More Pages" button for the next five. GitHub has no preview for Word files, only "View raw" (a download). `thesis/README.md` now says both.
- Found while checking: the small green labels in the deck (`.tag`) named only Latin fonts, so their Armenian capitals fell back to whatever system font had them (Adwaita Mono here, a different one on other machines). The deck's stylesheet now puts Noto Sans Armenian first for them.
- Rebuilt the slide PDF with static font files instead of the variable web fonts. Chrome had embedded those as 30 Type 3 fonts, which are slow in browser PDF viewers; now all 15 fonts are ordinary TrueType and the file is 0.9 MB instead of 1.35 MB. Checked with PDF.js (the engine GitHub uses): all 18 pages draw without errors.

## 2026-12-21 — Database tests rerun

- Reran `npm run test:db` against PostgreSQL 17 in Docker after the recommender's `topK` change (2026-12-20): **22 of 22 pass** in 43 s, including "live recommendations" (personal picks from similar listeners, known tracks excluded, real catalog only) and the full user journey. As usual, the run removed what it created and reloaded the demo catalog and synthetic data. No files changed.

## 2026-12-22 — Diagrams checked on GitHub, Figure 1 redrawn

- Opened `docs/DIAGRAMS.md` on GitHub (signed out, 1400 px wide): all 9 Mermaid diagrams render, with no errors.
- Readable at GitHub's column width: Figures 2, 3, 4, 6 and 7.
- Wide, so GitHub shrinks them and their text needs the diagram's zoom or full-width button: Figure 1 (system context), Figure 5 (sequence diagram with long messages), and Figures 8 and 9 (entity diagrams).
- **Figure 1 redrawn top to bottom.** It was shown at 0.41 of its natural size; it is now shown at 0.95 (966 px column), and the "Prisma 7" label no longer touches the database. Same boxes and text. Two arrows are drawn to the group instead of to a box inside it: listener → `apps/web`, and `apps/web` → `apps/api`.
- Checked locally with GitHub's own setup: Mermaid 12.3.0, `theme: dark`, `flowchart.diagramPadding: 48`. The old figure came out at the same size as on GitHub (911 × 218), so the local render can be trusted. Confirmed on GitHub after the push (`0674c53`): 966 × 1254, the same as the local render.
- Figures 5, 8 and 9 are unchanged. The thesis uses its own drawn figures (`thesis/figures/`), not these.
