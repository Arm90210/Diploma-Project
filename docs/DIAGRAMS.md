# Ճարտարապետության դիագրամներ

Ինը նկար նկարագրում է MusicSphere-ը աճող մանրամասնությամբ՝ համակարգը, դրա տեղակայումը, մեկ HTTP հարցումը, կոդի մոդուլները, լսման ճանապարհը, վերլուծությունը, գնահատումը և տվյալների մոդելը։ Դրանք գրված են [Mermaid](https://mermaid.js.org/)-ով, որը GitHub-ը ցուցադրում է անմիջապես։ Ավարտական աշխատանքի համար պատկեր ստանալու համար բլոկը տեղադրեք [Mermaid Live Editor](https://mermaid.live)-ում և արտահանեք որպես SVG կամ PNG։

Յուրաքանչյուր նկար կազմված է կոդից՝ 7.3 քայլի դրությամբ (2026-12-20)։ Դրա տակ բերված տեքստը նշում է այն ամփոփող ֆայլերը։ Պայմանագրերը և կանոնները բառերով ներկայացված են [ARCHITECTURE.md](ARCHITECTURE.md)-ում, բանաձևերը՝ [MATHEMATICS.md](MATHEMATICS.md)-ում։

## Նկար 1. Համակարգի համատեքստը

```mermaid
---
config:
  flowchart:
    wrappingWidth: 320
    diagramPadding: 16
    nodeSpacing: 30
---
flowchart TB
  person(["Լսողը վեբ դիտարկչում"])
  subgraph web["apps/web: React 19 միաէջ հավելված"]
    direction LR
    pages["Էջեր և կոմպոնենտներ<br/>Discover, Library,<br/>Communities,<br/>Music Pulse,<br/>Profile, Upload"]
    hooks["Hook-եր<br/>useCatalog,<br/>useLibrary,<br/>useListening,<br/>usePlayer"]
    client["lib/api.ts<br/>fetch կլիենտ"]
    pages --> hooks --> client
  end
  subgraph api["apps/api: Express 5, Node 24"]
    routers["Երթուղիչներ<br/>սեսիաներ, Origin-ի ստուգում,<br/>վավերացում"]
    services["Ծառայություններ<br/>բիզնես կանոններ և հարցումներ"]
    models["Մաքուր մոդելներ<br/>listen-v1, Music Pulse,<br/>առաջարկություններ,<br/>համայնքների համընկնում,<br/>Community Pulse"]
    routers --> services --> models
  end
  cli[["Հրամանային տողի սցենարներ<br/>seed, synthetic,<br/>գնահատումներ, perf:check"]]
  files[("Վերբեռնումների պահեստ<br/>աուդիո և շապիկներ")]
  db[("PostgreSQL 17<br/>հաշիվներ, կատալոգ, լսումներ,<br/>համայնքներ, սինթետիկ տվյալներ")]
  reports[/"docs/EVALUATION-*.md<br/>docs/PERFORMANCE.md"/]

  person --> web
  web -- "JSON HTTP-ով, /api/…<br/>HttpOnly սեսիայի cookie" --> api
  services --> files
  services -- "Prisma 7՝<br/>pg ադապտերով" --> db
  cli -- "seed, synthetic,<br/>perf:check" --> db
  cli -- "գնահատումները՝<br/>հիշողության մեջ" --> models
  cli --> reports
```

Մեկ ռեպոզիտորիա, երկու հավելված և մեկ տվյալների բազա՝ մոդուլային մոնոլիտ։ Դիտարկիչը երբեք անմիջապես չի դիմում տվյալների բազային։ Ամբողջ մաթեմատիկան գտնվում է *մաքուր* մոդուլներում՝ ֆունկցիաներ առանց տվյալների բազայի, ժամացույցի կամ HTTP-ի։ API-ի ծառայությունները և գնահատման սցենարները կանչում են նույն ֆունկցիաները, ուստի գնահատման հաշվետվությունների թվերը ստացվում են այն կոդից, որը սպասարկում է հավելվածը։

Ֆայլեր՝ `apps/web/src`, `apps/api/src/app.ts`, `apps/api/src/server.ts`, `apps/api/src/modules/*`, `apps/api/src/{seed,synthetic,evaluate-*,check-queries}.ts`։

## Նկար 2. Մշակման և արտադրական տեղակայումը

```mermaid
flowchart TB
  subgraph dev["Մշակում. npm run dev"]
    b1(["Դիտարկիչ"]) -- "http://127.0.0.1:5173" --> vite["Vite մշակման սերվեր :5173<br/>սպասարկում է React հավելվածը,<br/>փոխանցում է /api-ն"]
    vite -- "/api/…" --> api1["API :3001<br/>(tsx watch)"]
    api1 --> pg1[("PostgreSQL :5432<br/>Docker, միայն 127.0.0.1")]
    api1 --> st1[("apps/api/storage")]
  end
  subgraph prod["Արտադրական միջավայր. DEPLOYMENT.md"]
    b2(["Դիտարկիչ"]) -- "HTTPS" --> proxy["Հակադարձ պրոքսի (nginx)<br/>TLS, անվտանգության գլխագրեր,<br/>ստատիկ ֆայլեր apps/web/dist-ից"]
    proxy -- "/api/… դեպի 127.0.0.1:3001" --> api2["API: node dist/server.js<br/>NODE_ENV=production, APP_ORIGINS,<br/>TRUST_PROXY=loopback, systemd"]
    api2 --> pg2[("PostgreSQL 17<br/>loopback կամ փակ ցանց")]
    api2 --> st2[("STORAGE_DIR<br/>վեբ արմատից դուրս")]
    pg2 -. "pg_dump ամեն օր" .-> bak[("Համակարգչից դուրս պահուստային պատճեններ")]
  end
```

Երկու սերվերներն էլ կապված են loopback հասցեին։ Մշակման ընթացքում դիտարկիչը տեսնում է մեկ կայք, քանի որ Vite-ը փոխանցում է `/api`-ն. արտադրական միջավայրում դա անում է պրոքսին։ Աշխատում է ճիշտ մեկ API պրոցես, քանի որ սահմանափակումները, վերբեռնման տեղերը և մաքրումը պահվում են դրա հիշողության մեջ։ Արտադրական մասը հետևում է [DEPLOYMENT.md](DEPLOYMENT.md)-ին։ Դրա պրոքսիի կարգավորումը իրական սերվերի վրա չի ստուգվել։

## Նկար 3. Մեկ HTTP հարցման ճանապարհը

Օրինակում մուտք գործած մարդը ստեղծում է երգացանկ (`POST /api/library/playlists`)։

```mermaid
flowchart TB
  req(["Հարցում"]) --> helmet["helmet()<br/>անվտանգության գլխագրեր"]
  helmet --> mount["Ճանապարհի նախածանց<br/>/api/library"]
  mount --> session["requireSession<br/>cookie-ի թոքեն, SHA-256 հեշ,<br/>համապատասխանեցված չժամկետանցված Session-ի"]
  session -- "բացակայող կամ ժամկետանց" --> e401["401 UNAUTHENTICATED<br/>cookie-ն մաքրված է"]
  session -- "վավեր. res.locals.user" --> origin["trustedOrigin<br/>Origin գլխագիրը թույլատրված ցանկում է՞<br/>(բոլոր գրառումները)"]
  origin -- "ոչ" --> e403["403 FORBIDDEN_ORIGIN"]
  origin -- "այո" --> media["jsonOnly<br/>Content-Type-ը JSON է՞"]
  media -- "ոչ" --> e415["415 UNSUPPORTED_MEDIA_TYPE"]
  media -- "այո" --> body["express.json<br/>սահման ըստ երթուղու (այստեղ 8 ԿԲ)"]
  body -- "չափազանց մեծ կամ սխալ ձևաչափ" --> e4xx["413 կամ 400"]
  body --> parse["parsePlaylistCreate<br/>վավերացում կատարման ժամանակ"]
  parse -- "անվավեր" --> e400["400 VALIDATION_ERROR"]
  parse -- "վավեր" --> service["libraryService.createPlaylist<br/>սեփականատեր = մուտք գործած օգտատեր,<br/>երբեք կլիենտի տված ID"]
  service --> prisma[("Prisma՝ տրանզակցիայում,<br/>որտեղ անհրաժեշտ է")]
  prisma --> ok(["201՝ JSON-ով"])
  service -- "LibraryError" --> mapped["Երթուղիչի սխալների մշակիչ<br/>404 կամ 409՝ կոդով"]
  service -- "ցանկացած այլ սխալ" --> e500["Հավելվածի սխալների մշակիչ<br/>500 'Internal server error',<br/>մանրամասները՝ միայն սերվերի գրանցամատյանում"]
```

Գրառում կատարող յուրաքանչյուր երթուղի ունի նույն ստուգումները նույն հերթականությամբ՝ սեսիա, ապա Origin (CSRF-ից պաշտպանությունը), ապա բովանդակության տեսակ, ապա սահմանափակ մարմին, ապա վավերացում։ Միայն դրանից հետո է հարցումը հասնում տվյալների բազային։ Թեստային մատրիցը (`apps/api/test/security-matrix.test.ts`) ստուգում է սեսիայի, Origin-ի և JSON-ի կանոնները API-ի յուրաքանչյուր երթուղու համար։ Մուտքը և գրանցումը ավելացնում են փորձերի սահմանափակում. գրառումները և վերբեռնումները ունեն իրենց սեփական սահմանափակումները։

Ֆայլեր՝ `apps/api/src/app.ts`, `apps/api/src/modules/auth/session-http.ts`, `apps/api/src/modules/library/router.ts`։

## Նկար 4. API-ի մոդուլները և դրանց կախվածությունները

```mermaid
flowchart TB
  subgraph shared["Ընդհանուր"]
    auth["auth<br/>սեսիաներ, գաղտնաբառեր,<br/>սահմանափակումներ"]
    catalog["catalog<br/>երգեր, որոնում, seed"]
  end
  subgraph content["Բովանդակություն և մարդիկ"]
    users[users]
    library["library<br/>հավանումներ, երգացանկեր"]
    media["media<br/>վերբեռնումներ, սթրիմինգ"]
    reviews[reviews]
    social["social<br/>հետևումներ, արգելափակումներ"]
    communities[communities]
    posts["posts<br/>պատասխաններ, արձագանքներ,<br/>մոդերացիա"]
    feed[feed]
    location["location<br/>երկրի համաձայնություն"]
  end
  subgraph maths["Լսումներ և մաթեմատիկա"]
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

Երթուղիներ ունեցող յուրաքանչյուր մոդուլ կախված է նաև `auth`-ից՝ `requireSession`-ի համար։ Այդ 13 սլաքները, ինչպես նաև գնահատման սցենարների ներմուծումները բաց են թողնված՝ նկարը ընթեռնելի պահելու համար։ Կախվածություններն ուղղված են մեկ կողմ, և ցիկլեր չկան։ Մաթեմատիկական խմբի չորս մոդուլները պարունակում են մաքուր, միավորային թեստերով ստուգված բանաձևերը.
- `listening/policy.ts` և `listening/stats.ts`.
- `analytics/math.ts` և `analytics/community-pulse.ts`.
- `recommend/model.ts`.
- `discovery/signals.ts` և `discovery/match.ts`։

Դրանց կողքի ծառայությունները միայն բեռնում են տողերը և կանչում դրանք։

Ֆայլեր՝ ներմուծումները `apps/api/src/modules/*`-ի միջև։

## Նկար 5. Play սեղմելուց մինչև հաշվառված լսում

```mermaid
sequenceDiagram
  autonumber
  actor L as Լսող
  participant P as Նվագարկիչ (useListening)
  participant R as Լսումների երթուղիչ
  participant S as Լսումների ծառայություն
  participant DB as PostgreSQL
  L->>P: Նվագարկել երգը
  P->>R: POST /api/listening/sessions {trackId, source}
  R->>S: start (մուտք գործած, վստահելի Origin, JSON)
  S->>DB: insert PlaybackSession (սերվերի թողարկած id, listen-v1 կանոն)
  S-->>P: {session: id, heartbeatIntervalMs 10 000, qualifyAfterMs}
  loop Յուրաքանչյուր 10 վ-ը նվագարկման ընթացքում, ինչպես նաև դադարի, դիրքի փոփոխության կամ ավարտի ժամանակ
    P->>R: POST …/sessions/:id/heartbeats {sequence, positionMs, playing}
    R->>S: heartbeat
    S->>DB: կողպել սեսիայի տողը (մեկ տրանզակցիա)
    Note over S: applyHeartbeat. հաշվել min(Δp, 60 վ) միայն եթե նվագում էր<br/>և 0 ≤ Δp ≤ Δτ + 2 վ, ապա միավորել ծածկված միջակայքերը։<br/>Հին կամ կրկնվող հերթական համարն անտեսվում է
    alt Ընդունված ժամանակը ≥ min(30 վ, D/2), և այս երգի հաշվառված լսում 30 րոպեում չկա
      S->>DB: insert ListeningEvent (եզակի ըստ սեսիայի, սերվերի ժամանակ, համաձայնությամբ տարածաշրջանի պատկեր)
    end
    S-->>P: {accumulatedMs, completion, qualified, counted}
  end
  P->>R: POST …/sessions/:id/end (իդեմպոտենտ)
  Note over DB: ListeningEvent տողերը սնում են պատմությունը, անձնական վիճակագրությունը,<br/>Music Pulse-ը, առաջարկությունները, բացահայտումը և Community Pulse-ը
```

Կլիենտը հաղորդում է միայն, *թե որտեղ է մեդիան* և *արդյոք այն նվագում է*։ Ինքնությունը, ժամանակը, աղբյուրը և տարածաշրջանը միշտ սահմանում է սերվերը։ Մասնակի առաջընթացը մնում է `PlaybackSession`-ում. միայն որակավորված սեսիան է դառնում `ListeningEvent`։ Կրկնվող հարցումները (կրկնակի փորձերը) չեն կարող հաշվվել երկու անգամ. հերթական համարը պետք է աճի, իսկ լսումների աղյուսակը սեսիայի վրա ունի եզակի բանալի։

Ֆայլեր՝ `apps/web/src/lib/useListening.ts`, `apps/api/src/modules/listening/{router,service,policy}.ts`։

## Նկար 6. Հաշվառված լսումներից մինչև մարդկանց տեսած արդյունքները

```mermaid
flowchart LR
  ev[("ListeningEvent<br/>REAL կամ SYNTHETIC,<br/>երբեք խառը")]
  likes[(Like)]
  members[("MembershipPeriod<br/>հետևումներ, արգելափակումներ")]
  ev --> cap["capDaily<br/>առավելագույնը 3՝ յուրաքանչյուր մարդու,<br/>երգի և UTC օրվա համար"]

  cap --> vec["Ժանրային վեկտորներ v[u,g]<br/>1/k երգի k ժանրերից յուրաքանչյուրին"]
  vec --> cos["Կոսինուսային նմանություն<br/>20 մոտակա լսող"]
  cos --> gate1{"≥ 5 նման<br/>լսող՞"}
  gate1 -- "այո" --> recs["For you.<br/>հարևանների գնահատական"]
  gate1 -- "ոչ" --> pop["For you.<br/>հայտնիության պահուստային տարբերակ"]

  cap --> dist["Ժանրային բաշխումներ p[r,g]<br/>ըստ երկրների"]
  dist --> gate2{"≥ 10 համաձայնություն<br/>տված լսող՞"}
  gate2 -- "այո" --> tv["Music Pulse-ի քարտեզ և համեմատություններ<br/>ընդհանուր վարիացիայի հեռավորություն"]
  gate2 -- "ոչ" --> hid["Թաքցված է.<br/>'not enough listeners'"]

  ev --> windows["Երկու հարակից 7-օրյա UTC պատուհան<br/>U0, U1, հավանողներ, կրկնողներ"]
  likes --> windows
  windows --> gate3{"U1 ≥ 20՞"}
  gate3 -- "այո" --> trend["Տենդենցի գնահատական<br/>պերցենտիլային ռանգեր, սեղմում"]

  vec --> centroid["Համայնքների կենտրոններ<br/>մեկը դուրս թողնելով, ≥ 10 անդամ"]
  members --> centroid
  centroid --> match["Համայնքի համընկնում C(u,c)<br/>0.60 S + 0.25 A + 0.15 F"]
  members --> cp["Community Pulse<br/>անդամ լինելու ընթացքում կատարված լսումներ"]
  ev --> cp
  cp --> gate4{"≥ 10 իրավասու<br/>լսող՞"}
  gate4 -- "այո" --> cpview["Trends ներդիր.<br/>բաժիններ, TV շեղում, մնացած անդամներ"]

  vec --> stats["Անձնական վիճակագրություն<br/>1 − TV մնացած բոլորի նկատմամբ,<br/>միայն ≥ 10 այլ լսողի դեպքում"]
```

Շեղանկյունները գաղտնիության և հուսալիության դարպասներն են։ Յուրաքանչյուրը արդյունքը փոխարինում է «բավարար տվյալներ չկան» ազնիվ վիճակով կամ նշված պահուստային տարբերակով, երբեք զրոներով։ Բանաձևերը ներկայացված են [MATHEMATICS.md](MATHEMATICS.md)-ում, բաժիններ 2–7։

Ֆայլեր՝ `apps/api/src/modules/analytics/{math,pulse,community-pulse}.ts`, `recommend/model.ts`, `discovery/{signals,match}.ts`, `listening/stats.ts`։

## Նկար 7. Վերարտադրելի գնահատում

```mermaid
flowchart LR
  seed(["Ֆիքսված սերմ 20261117<br/>հաշվարկի ամսաթիվ 2026-11-16"]) --> gen["synthetic-v3 գեներատոր<br/>908 լսող, 17 երկիր,<br/>36 երգ, 8 համայնք"]
  gen --> truth["Դրված ճշմարտություն<br/>«բեկումներ», միօրյա պոռթկում,<br/>փոքր լսարանով երգ,<br/>երկրների ճաշակներ, նոր անդամների ալիք"]
  gen --> data["52 126 հաշվառված լսում,<br/>3 298 հավանում, անդամակցության ժամանակահատվածներ,<br/>4 778 հետևում"]
  data --> split["Ժամանակագրական բաժանում<br/>ուսուցում, ապա վավերացում, ապա թեստ"]
  split --> models["Նույն մաքուր ֆունկցիաները,<br/>որոնք օգտագործում է API-ն"]
  split --> base["Բազային մեթոդներ<br/>հայտնիություն, հարաբերական աճ,<br/>անդամների թիվ"]
  models --> metrics["Precision@K, Recall@K, NDCG@K,<br/>TV ճշմարտության նկատմամբ, զույգված բուտստրեպ"]
  base --> metrics
  truth --> metrics
  metrics --> report[/"EVALUATION-PULSE.md<br/>EVALUATION-RECOMMENDATIONS.md<br/>EVALUATION-COMMUNITIES.md"/]
```

Գնահատումները կատարվում են հիշողության մեջ (`npm run pulse:evaluate`, `recommend:evaluate`, `communities:evaluate`) և տվյալների բազա չեն պահանջում։ Նույն սերմը ցանկացած համակարգչում տալիս է նույն հաշվետվությունը։ Կարգավորումներն ընտրվում են միայն վավերացման տվյալներով, իսկ թեստային ժամանակահատվածը գնահատվում է մեկ անգամ։ `npm run db:synthetic`-ը նույն տվյալները գրում է PostgreSQL՝ `SYNTHETIC` նշումով, ցուցադրական դիտումների համար։ Իրական տվյալներով ստուգումը (`npm run lastfm:evaluate`) նույն ֆունկցիաները կանչում է Last.fm 1K-ի վրա. այնտեղ «ճշմարտություն» չկա, ուստի համեմատությունը կատարվում է հետագա լսումների և պատահական խմբերի հետ ([EVALUATION-LASTFM.md](EVALUATION-LASTFM.md))։

## Նկար 8. Տվյալների մոդել. երաժշտություն, գրադարան և լսումներ

```mermaid
erDiagram
  User ||--o{ Session : "մուտք է գործում"
  User ||--o{ Track : "վերբեռնում է"
  Artist ||--o{ Track : "կատարում է"
  Track ||--o{ TrackGenre : "ունի"
  Genre ||--o{ TrackGenre : "նշում է"
  User ||--o{ Playlist : "տիրապետում է"
  Playlist ||--o{ PlaylistTrack : "պարունակում է"
  Track ||--o{ PlaylistTrack : "ներառված է"
  User ||--o{ Like : "հավանում է"
  Track ||--o{ Like : "ստանում է"
  User ||--o{ Review : "գրում է"
  Track ||--o{ Review : "գնահատվում է"
  User ||--o{ PlaybackSession : "սկսում է"
  Track ||--o{ PlaybackSession : "նվագարկվում է"
  User ||--o{ ListeningEvent : "վերագրվում է"
  Track ||--o{ ListeningEvent : "հաշվառվում է"
  Region |o--o{ ListeningEvent : "համաձայնությամբ պատկեր"
  Region |o--o{ User : "ըստ ցանկության կիսում է"
  Region |o--o{ Region : "պարունակում է"

  User {
    uuid id PK
    string email UK
    string username UK
    string passwordHash "scrypt"
    uuid regionId FK "միայն համաձայնությամբ"
    bool shareLikes
    bool discoverable
    enum dataOrigin "REAL կամ SYNTHETIC"
  }
  Track {
    uuid id PK
    string slug UK
    uuid artistId FK
    uuid uploaderId FK "null ցուցադրական երգերի համար"
    int durationMs
    string audioKey UK
    string audioSha256 "եզակի ըստ վերբեռնողի"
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
    smallint rating "1-ից 5"
    bool isPublic
  }
  Session {
    uuid id PK
    string tokenHash UK "SHA-256"
    timestamp expiresAt
  }
```

`SyntheticDataset`-ը կապեր չունի։ Այն գրանցում է գեներատորի յուրաքանչյուր գործարկում՝ տարբերակը, սերմը, հաշվարկի ամսաթիվը, պարամետրերը, դրված ճշմարտությունը և թվերը։

## Նկար 9. Տվյալների մոդել. մարդիկ և համայնքներ

```mermaid
erDiagram
  User ||--o{ UserFollow : "հետևում է"
  User ||--o{ UserBlock : "արգելափակում է"
  User ||--o{ Community : "տիրապետում է"
  Artist |o--o{ Community : "կատարողի համայնք"
  Genre |o--o{ Community : "ժանրային համայնք"
  Community ||--o{ CommunityMember : "ընթացիկ անդամներ"
  User ||--o{ CommunityMember : "անդամ է"
  Community ||--o{ MembershipPeriod : "անդամակցության պատմություն"
  User ||--o{ MembershipPeriod : "միացել և դուրս է եկել"
  Community ||--o{ CommunityPost : "պարունակում է"
  User ||--o{ CommunityPost : "գրում է"
  Track |o--o{ CommunityPost : "կապված է"
  CommunityPost ||--o{ PostComment : "ունի"
  PostComment |o--o{ PostComment : "պատասխանների մեկ մակարդակ"
  CommunityPost ||--o{ PostReaction : "ստանում է"
  User ||--o{ PostReaction : "արձագանքում է"
  Community ||--o{ CommunityBan : "արգելում է"
  Community ||--o{ ContentReport : "ստանում է"
  CommunityPost |o--o{ ContentReport : "բողոքարկված գրառում"
  PostComment |o--o{ ContentReport : "բողոքարկված մեկնաբանություն"

  UserFollow {
    uuid followerId PK
    uuid followedId PK "ինքն իրեն հետևել չի կարելի"
  }
  Community {
    uuid id PK
    string slug UK
    enum type "USER, ARTIST կամ GENRE"
    enum dataOrigin
  }
  CommunityMember {
    uuid communityId PK
    uuid userId PK
    enum role "OWNER, MODERATOR կամ MEMBER"
  }
  MembershipPeriod {
    uuid id PK
    timestamp joinedAt
    timestamp leftAt "null, քանի դեռ անդամ է"
  }
  CommunityPost {
    uuid id PK
    string body "առավելագույնը 2000 նիշ"
    timestamp deletedAt "փափուկ հեռացում"
  }
  PostReaction {
    uuid postId PK
    uuid userId PK
    enum type "LIKE, LOVE, FIRE կամ WOW"
  }
```

Փոխադարձ հետևումներն այն են, ինչ հավելվածն անվանում է ընկերներ. առանձին ընկերների աղյուսակ չկա։ `CommunityMember`-ը ներկան է, իսկ `MembershipPeriod`-ը՝ պատմությունը՝ կիսաբաց միջակայքեր `[joinedAt, leftAt)`, և մասնակի եզակի ինդեքսը թույլ է տալիս միայն մեկ բաց ժամանակահատված յուրաքանչյուր մարդու և համայնքի համար։ Բացահայտումը և Community Pulse-ն օգտագործում են պատմությունը, ուստի հատկանիշը կարելի է հաշվել անցյալի ցանկացած ամսաթվի դրությամբ։ Սխեման ունի 24 մոդել։ Յուրաքանչյուր կապ, կասկադի կանոն և SQL CHECK սահմանափակում ներկայացված է `apps/api/prisma/schema.prisma`-ում և դրա միգրացիաներում։
