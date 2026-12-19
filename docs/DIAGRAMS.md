# Architecture diagrams

Nine figures describe MusicSphere at increasing levels of detail: the system, its deployment, one HTTP request, the code modules, the path of a listen, the analytics, the evaluation, and the data model. They are written in [Mermaid](https://mermaid.js.org/), which GitHub renders directly. To get an image for the thesis, paste a block into the [Mermaid Live Editor](https://mermaid.live) and export it as SVG or PNG.

Each figure was drawn from the code as of step 7.3 (2026-12-20). The text under it names the files it summarizes. Contracts and rules in words are in [ARCHITECTURE.md](ARCHITECTURE.md); formulas are in [MATHEMATICS.md](MATHEMATICS.md).

## Figure 1. System context

```mermaid
flowchart LR
  person([Listener in a web browser])
  subgraph web["apps/web: React 19 single-page app"]
    pages["Pages and components<br/>Discover, Library, Communities,<br/>Music Pulse, Profile, Upload"]
    hooks["Hooks<br/>useCatalog, useLibrary,<br/>useListening, usePlayer"]
    client["lib/api.ts<br/>fetch client"]
  end
  subgraph api["apps/api: Express 5 on Node 24"]
    routers["Routers<br/>sessions, origin checks, validation"]
    services["Services<br/>business rules and queries"]
    models["Pure models<br/>listen-v1, Music Pulse, recommendations,<br/>community matching, Community Pulse"]
  end
  db[("PostgreSQL 17<br/>accounts, catalog, listens,<br/>communities, synthetic data")]
  files[("Upload storage<br/>audio and covers")]
  cli[["Command-line scripts<br/>seed, synthetic, evaluations, perf:check"]]
  reports[/"docs/EVALUATION-*.md<br/>docs/PERFORMANCE.md"/]

  person --> pages --> hooks --> client
  client -- "JSON over HTTP, /api/…<br/>HttpOnly session cookie" --> routers
  routers --> services --> models
  services -- "Prisma 7 with the pg adapter" --> db
  services --> files
  cli -- "seed, synthetic, perf:check" --> db
  cli -- "evaluations run in memory" --> models
  cli --> reports
```

One repository, two applications and one database: a modular monolith. The browser never talks to the database. All mathematics lives in *pure* modules: functions with no database, clock or HTTP. The API services and the evaluation scripts call the same functions, so the numbers in the evaluation reports come from the code that serves the app.

Files: `apps/web/src`, `apps/api/src/app.ts`, `apps/api/src/server.ts`, `apps/api/src/modules/*`, `apps/api/src/{seed,synthetic,evaluate-*,check-queries}.ts`.

## Figure 2. Development and production deployment

```mermaid
flowchart TB
  subgraph dev["Development: npm run dev"]
    b1([Browser]) -- "http://127.0.0.1:5173" --> vite["Vite dev server :5173<br/>serves the React app,<br/>forwards /api"]
    vite -- "/api/…" --> api1["API :3001<br/>(tsx watch)"]
    api1 --> pg1[("PostgreSQL :5432<br/>Docker, 127.0.0.1 only")]
    api1 --> st1[("apps/api/storage")]
  end
  subgraph prod["Production: DEPLOYMENT.md"]
    b2([Browser]) -- "HTTPS" --> proxy["Reverse proxy (nginx)<br/>TLS, security headers,<br/>static files from apps/web/dist"]
    proxy -- "/api/… to 127.0.0.1:3001" --> api2["API: node dist/server.js<br/>NODE_ENV=production, APP_ORIGINS,<br/>TRUST_PROXY=loopback, systemd"]
    api2 --> pg2[("PostgreSQL 17<br/>loopback or private network")]
    api2 --> st2[("STORAGE_DIR<br/>outside the web root")]
    pg2 -. "pg_dump daily" .-> bak[("Off-machine backups")]
  end
```

Both servers bind to the loopback address. In development the browser sees one site because Vite forwards `/api`; in production the proxy does. Exactly one API process runs, because rate limits, upload slots and cleanup are kept in its memory. The production half follows [DEPLOYMENT.md](DEPLOYMENT.md). Its proxy configuration has not been tested on a real server.

## Figure 3. The path of one HTTP request

The example is a signed-in person creating a playlist (`POST /api/library/playlists`).

```mermaid
flowchart TB
  req([Request]) --> helmet["helmet()<br/>security headers"]
  helmet --> mount["Path prefix<br/>/api/library"]
  mount --> session["requireSession<br/>cookie token, SHA-256 hash<br/>matched to an unexpired Session"]
  session -- "missing or expired" --> e401["401 UNAUTHENTICATED<br/>cookie cleared"]
  session -- "valid: res.locals.user" --> origin["trustedOrigin<br/>Origin header in the allowed list?<br/>(all writes)"]
  origin -- "no" --> e403["403 FORBIDDEN_ORIGIN"]
  origin -- "yes" --> media["jsonOnly<br/>Content-Type is JSON?"]
  media -- "no" --> e415["415 UNSUPPORTED_MEDIA_TYPE"]
  media -- "yes" --> body["express.json<br/>limit per route (8 KiB here)"]
  body -- "too large or malformed" --> e4xx["413 or 400"]
  body --> parse["parsePlaylistCreate<br/>runtime validation"]
  parse -- "invalid" --> e400["400 VALIDATION_ERROR"]
  parse -- "valid" --> service["libraryService.createPlaylist<br/>owner = signed-in user,<br/>never a client-supplied ID"]
  service --> prisma[("Prisma, in a transaction<br/>where needed")]
  prisma --> ok(["201 with JSON"])
  service -- "LibraryError" --> mapped["Router error handler<br/>404 or 409 with a code"]
  service -- "anything else" --> e500["App error handler<br/>500 'Internal server error',<br/>details only in the server log"]
```

Every write route has the same checks in the same order: session, then Origin (the CSRF defence), then content type, then a bounded body, then validation. Only after that does the database see the request. A test matrix (`apps/api/test/security-matrix.test.ts`) checks the session, Origin and JSON rules on every API route. Sign-in and registration add rate limits; posting and uploads have their own limits.

Files: `apps/api/src/app.ts`, `apps/api/src/modules/auth/session-http.ts`, `apps/api/src/modules/library/router.ts`.

## Figure 4. API modules and their dependencies

```mermaid
flowchart TB
  subgraph shared["Shared"]
    auth["auth<br/>sessions, passwords,<br/>rate limits"]
    catalog["catalog<br/>tracks, search, seed"]
  end
  subgraph content["Content and people"]
    users[users]
    library["library<br/>likes, playlists"]
    media["media<br/>uploads, streaming"]
    reviews[reviews]
    social["social<br/>follows, blocks"]
    communities[communities]
    posts["posts<br/>replies, reactions,<br/>moderation"]
    feed[feed]
    location["location<br/>country consent"]
  end
  subgraph maths["Listening and mathematics"]
    listening["listening<br/>policy.ts (listen-v1),<br/>stats.ts"]
    analytics["analytics<br/>math.ts, pulse.ts,<br/>community-pulse.ts, synthetic.ts"]
    recommend["recommend<br/>model.ts"]
    discovery["discovery<br/>signals.ts, match.ts"]
  end

  library --> catalog
  media --> catalog
  listening --> catalog
  recommend --> catalog
  listening --> analytics
  recommend --> analytics
  discovery --> recommend
  discovery --> analytics
  discovery --> communities
  analytics --> communities
  posts --> communities
  communities --> social
  feed --> posts
  feed --> social
  reviews --> social
```

Every module with routes also depends on `auth` for `requireSession`. Those 13 arrows are left out, and so are the evaluation scripts' imports to keep the figure readable. The dependencies point one way, and there are no cycles. The four modules of the mathematics group hold the pure, unit-tested formulas:
- `listening/policy.ts` and `listening/stats.ts`;
- `analytics/math.ts` and `analytics/community-pulse.ts`;
- `recommend/model.ts`;
- `discovery/signals.ts` and `discovery/match.ts`.

The services next to them only load rows and call them.

Files: imports between `apps/api/src/modules/*`.

## Figure 5. From pressing Play to a counted listen

```mermaid
sequenceDiagram
  autonumber
  actor L as Listener
  participant P as Player (useListening)
  participant R as Listening router
  participant S as Listening service
  participant DB as PostgreSQL
  L->>P: Play a track
  P->>R: POST /api/listening/sessions {trackId, source}
  R->>S: start (signed in, trusted Origin, JSON)
  S->>DB: insert PlaybackSession (server-issued id, policy listen-v1)
  S-->>P: {session: id, heartbeatIntervalMs 10 000, qualifyAfterMs}
  loop Every 10 s while playing, and on pause, seek or end
    P->>R: POST …/sessions/:id/heartbeats {sequence, positionMs, playing}
    R->>S: heartbeat
    S->>DB: lock the session row (one transaction)
    Note over S: applyHeartbeat: credit min(Δp, 60 s) only if it was playing<br/>and 0 ≤ Δp ≤ Δτ + 2 s, then merge covered intervals.<br/>An old or repeated sequence is ignored
    alt Accepted time ≥ min(30 s, D/2) and no counted listen of this track in 30 min
      S->>DB: insert ListeningEvent (unique per session, server time, consented region snapshot)
    end
    S-->>P: {accumulatedMs, completion, qualified, counted}
  end
  P->>R: POST …/sessions/:id/end (idempotent)
  Note over DB: ListeningEvent rows feed history, personal statistics,<br/>Music Pulse, recommendations, discovery and Community Pulse
```

The client says only *where the media is* and *whether it is playing*. Identity, time, origin and region are always set by the server. Partial progress stays in `PlaybackSession`; only a qualified session becomes a `ListeningEvent`. Repeated requests (retries) cannot count twice: the sequence number must increase, and the event table has a unique key on the session.

Files: `apps/web/src/lib/useListening.ts`, `apps/api/src/modules/listening/{router,service,policy}.ts`.

## Figure 6. From counted listens to the results people see

```mermaid
flowchart LR
  ev[("ListeningEvent<br/>REAL or SYNTHETIC,<br/>never mixed")]
  likes[(Like)]
  members[("MembershipPeriod<br/>follows, blocks")]
  ev --> cap["capDaily<br/>at most 3 per person,<br/>track and UTC day"]

  cap --> vec["Genre vectors v[u,g]<br/>1/k to each of a track's k genres"]
  vec --> cos["Cosine similarity<br/>20 nearest listeners"]
  cos --> gate1{"≥ 5 similar<br/>listeners?"}
  gate1 -- yes --> recs["For you:<br/>neighbour score"]
  gate1 -- no --> pop["For you:<br/>popularity fallback"]

  cap --> dist["Genre distributions p[r,g]<br/>per country"]
  dist --> gate2{"≥ 10 consented<br/>listeners?"}
  gate2 -- yes --> tv["Music Pulse map and comparisons<br/>total variation distance"]
  gate2 -- no --> hid["Hidden:<br/>'not enough listeners'"]

  ev --> windows["Two adjacent 7-day UTC windows<br/>U0, U1, likers, repeaters"]
  likes --> windows
  windows --> gate3{"U1 ≥ 20?"}
  gate3 -- yes --> trend["Trend score<br/>percentile ranks, shrinkage"]

  vec --> centroid["Community centroids<br/>leave-one-out, ≥ 10 members"]
  members --> centroid
  centroid --> match["Community match C(u,c)<br/>0.60 S + 0.25 A + 0.15 F"]
  members --> cp["Community Pulse<br/>listens made while a member"]
  ev --> cp
  cp --> gate4{"≥ 10 eligible<br/>listeners?"}
  gate4 -- yes --> cpview["Trends tab:<br/>shares, TV shift, members who stayed"]

  vec --> stats["Personal statistics<br/>1 − TV against everyone else,<br/>only with ≥ 10 others"]
```

The diamonds are the privacy and reliability gates. Each one replaces the result with an honest "not enough data" state or a labelled fallback, never with zeros. The formulas are in [MATHEMATICS.md](MATHEMATICS.md), sections 2–7.

Files: `apps/api/src/modules/analytics/{math,pulse,community-pulse}.ts`, `recommend/model.ts`, `discovery/{signals,match}.ts`, `listening/stats.ts`.

## Figure 7. Reproducible evaluation

```mermaid
flowchart LR
  seed(["Fixed seed 20261117<br/>reference date 2026-11-16"]) --> gen["Generator synthetic-v3<br/>908 listeners, 17 countries,<br/>36 tracks, 8 communities"]
  gen --> truth["Planted truth<br/>breakouts, a one-day spike,<br/>a tiny-audience track,<br/>country tastes, a newcomer wave"]
  gen --> data["52 126 counted listens,<br/>3 298 likes, membership periods,<br/>4 778 follows"]
  data --> split["Chronological split<br/>training, then validation, then test"]
  split --> models["The same pure functions<br/>the API uses"]
  split --> base["Baselines<br/>popularity, raw growth,<br/>member count"]
  models --> metrics["Precision@K, Recall@K, NDCG@K,<br/>TV to truth, paired bootstrap"]
  base --> metrics
  truth --> metrics
  metrics --> report[/"EVALUATION-PULSE.md<br/>EVALUATION-RECOMMENDATIONS.md<br/>EVALUATION-COMMUNITIES.md"/]
```

The evaluations run in memory (`npm run pulse:evaluate`, `recommend:evaluate`, `communities:evaluate`) and need no database. The same seed gives the same report on any machine. Settings are chosen on validation data only, and the test period is scored once. `npm run db:synthetic` writes the same dataset to PostgreSQL, tagged `SYNTHETIC`, for the demonstration views.

## Figure 8. Data model: music, library and listening

```mermaid
erDiagram
  User ||--o{ Session : "signs in with"
  User ||--o{ Track : uploads
  Artist ||--o{ Track : performs
  Track ||--o{ TrackGenre : has
  Genre ||--o{ TrackGenre : labels
  User ||--o{ Playlist : owns
  Playlist ||--o{ PlaylistTrack : contains
  Track ||--o{ PlaylistTrack : "appears in"
  User ||--o{ Like : gives
  Track ||--o{ Like : receives
  User ||--o{ Review : writes
  Track ||--o{ Review : "is rated in"
  User ||--o{ PlaybackSession : starts
  Track ||--o{ PlaybackSession : "is played in"
  User ||--o{ ListeningEvent : "is credited with"
  Track ||--o{ ListeningEvent : "is counted in"
  Region |o--o{ ListeningEvent : "consented snapshot"
  Region |o--o{ User : "optionally shares"
  Region |o--o{ Region : contains

  User {
    uuid id PK
    string email UK
    string username UK
    string passwordHash "scrypt"
    uuid regionId FK "only with consent"
    bool shareLikes
    bool discoverable
    enum dataOrigin "REAL or SYNTHETIC"
  }
  Track {
    uuid id PK
    string slug UK
    uuid artistId FK
    uuid uploaderId FK "null for demo tracks"
    int durationMs
    string audioKey UK
    string audioSha256 "unique per uploader"
    enum dataOrigin
  }
  PlaybackSession {
    uuid id PK
    int lastSequence
    int accumulatedMs
    json coveredIntervals
    timestamp qualifiedAt
  }
  ListeningEvent {
    uuid id PK
    uuid playbackSessionId UK
    timestamp occurredAt
    int listenedMs
    float completionRatio
    enum source
    enum dataOrigin
    string policyVersion "listen-v1"
  }
  Review {
    uuid userId PK
    uuid trackId PK
    smallint rating "1 to 5"
    bool isPublic
  }
  Session {
    uuid id PK
    string tokenHash UK "SHA-256"
    timestamp expiresAt
  }
```

`SyntheticDataset` stands alone. It records each generator run: version, seed, reference date, parameters, the planted truth and the counts.

## Figure 9. Data model: people and communities

```mermaid
erDiagram
  User ||--o{ UserFollow : follows
  User ||--o{ UserBlock : blocks
  User ||--o{ Community : owns
  Artist |o--o{ Community : "artist community"
  Genre |o--o{ Community : "genre community"
  Community ||--o{ CommunityMember : "current members"
  User ||--o{ CommunityMember : "belongs to"
  Community ||--o{ MembershipPeriod : "membership history"
  User ||--o{ MembershipPeriod : "joined and left"
  Community ||--o{ CommunityPost : contains
  User ||--o{ CommunityPost : writes
  Track |o--o{ CommunityPost : "linked in"
  CommunityPost ||--o{ PostComment : has
  PostComment |o--o{ PostComment : "one level of replies"
  CommunityPost ||--o{ PostReaction : receives
  User ||--o{ PostReaction : reacts
  Community ||--o{ CommunityBan : bans
  Community ||--o{ ContentReport : receives
  CommunityPost |o--o{ ContentReport : "reported post"
  PostComment |o--o{ ContentReport : "reported comment"

  UserFollow {
    uuid followerId PK
    uuid followedId PK "no self-follow"
  }
  Community {
    uuid id PK
    string slug UK
    enum type "USER, ARTIST or GENRE"
    enum dataOrigin
  }
  CommunityMember {
    uuid communityId PK
    uuid userId PK
    enum role "OWNER, MODERATOR or MEMBER"
  }
  MembershipPeriod {
    uuid id PK
    timestamp joinedAt
    timestamp leftAt "null while a member"
  }
  CommunityPost {
    uuid id PK
    string body "at most 2000 characters"
    timestamp deletedAt "soft removal"
  }
  PostReaction {
    uuid postId PK
    uuid userId PK
    enum type "LIKE, LOVE, FIRE or WOW"
  }
```

Mutual follows are what the app calls friends; there is no separate friends table. `CommunityMember` is the present, and `MembershipPeriod` is the history: half-open intervals `[joinedAt, leftAt)`, and a partial unique index allows only one open period per person and community. Discovery and Community Pulse use the history, so a feature can be computed as of any past date. The schema has 24 models. Every relation, cascade rule and SQL CHECK constraint is in `apps/api/prisma/schema.prisma` and its migrations.
