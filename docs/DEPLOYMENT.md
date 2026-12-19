# Deployment and security review (step 7.1)

MusicSphere runs as one Node process (the API), one PostgreSQL database and a folder of uploaded files, behind a reverse proxy that terminates TLS and serves the built web app. This page is the checklist for putting it on a server, and the record of the security review done before doing so.

What was verified, and how, is stated per item. The example proxy configuration below is for nginx; nginx was not available on the development machine, so the configuration itself is **untested**. Its headers and behaviour were checked with a local stand-in (see [Verification](#verification)).

## Shape

```text
Internet ──HTTPS──▶ nginx ──┬── /            static files from apps/web/dist
                            └── /api/...     http://127.0.0.1:3001 (the API; binds loopback only)
API ──▶ PostgreSQL (loopback or a private network)
API ──▶ STORAGE_DIR (uploaded audio and covers; outside the web root)
```

Run one API process. The rate limits, the upload slots (4 at a time, 1 per person) and the hourly cleanup are kept in that process's memory; two processes would each keep their own.

## Checklist

### Before the first start

1. **Node 24** (the repository declares `>=24 <25`) and **PostgreSQL 17**.
2. Create a database user that owns only the MusicSphere database, with a long random password. The `music_local_only` password in `compose.yaml` is for local development only.
3. Copy `apps/api/.env.example` to `apps/api/.env`, readable only by the service user (`chmod 600`), and set:

   | Variable | Production value |
   | --- | --- |
   | `DATABASE_URL` | The database user above; add `?sslmode=require` if the database is on another machine |
   | `NODE_ENV` | `production`: session cookies get `Secure`, and `APP_ORIGINS` is required |
   | `APP_ORIGINS` | The exact public origin, e.g. `https://music.example.com`. The API refuses to start unless every entry is an exact `https://` origin |
   | `TRUST_PROXY` | `loopback` when nginx runs on the same machine. Without it every visitor shares nginx's address, so 5 failed sign-ups from anyone block sign-up for everyone for 15 minutes |
   | `STORAGE_DIR` | e.g. `/var/lib/musicsphere/storage`, owned by the service user, mode `700`, **not** inside any folder nginx serves. Never shared with another database (a staging copy, say): the API deletes uploaded files its own database does not refer to |
   | `PORT` | `3001` unless taken (the API always binds `127.0.0.1`) |

4. `npm ci`, then `npm run build`, then `npm run db:migrate -w apps/api` (applies migrations; never `migrate dev` on a server).
5. Optional: `npm run db:seed -w apps/api` adds the demo catalog and the country list. Pulse needs the country list; the demo tracks are clearly labelled. Do **not** run `db:synthetic` on a public server unless you want the synthetic dataset there; it is always tagged and never mixed with real data.

### Process

A systemd unit, so the API restarts on failure and stops cleanly (it closes the server and the database pool on SIGTERM):

```ini
# /etc/systemd/system/musicsphere.service
[Unit]
Description=MusicSphere API
After=network.target postgresql.service

[Service]
User=musicsphere
WorkingDirectory=/srv/musicsphere/apps/api
ExecStart=/usr/bin/node dist/server.js
Restart=on-failure
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=/var/lib/musicsphere/storage

[Install]
WantedBy=multi-user.target
```

The API reads `.env` from its working directory (`dotenv`). Logs go to the journal (`journalctl -u musicsphere`).

### Reverse proxy (nginx example, untested)

```nginx
server {
  listen 443 ssl;
  http2 on;
  server_name music.example.com;
  ssl_certificate     /etc/letsencrypt/live/music.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/music.example.com/privkey.pem;

  root /srv/musicsphere/apps/web/dist;

  # Uploads: 60 MB audio + 5 MB cover + form fields. nginx's default (1 MB) would reject every upload.
  client_max_body_size 66m;

  location /api/ {
    proxy_pass http://127.0.0.1:3001;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    # Overwrite, never append: the API (TRUST_PROXY=loopback) takes the address nginx saw.
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    # Stream uploads straight through, so the API's own limits (size, slots, idle time) apply as the bytes arrive.
    proxy_request_buffering off;
    # Audio uses byte ranges; nginx passes Range and 206 responses through unchanged.
  }

  # The API sets its own security headers (helmet); these are for the static app.
  location /assets/ {
    add_header Cache-Control "public, max-age=31536000, immutable" always;
    include /etc/nginx/snippets/musicsphere-headers.conf;
  }
  location / {
    try_files $uri /index.html;
    add_header Cache-Control "no-cache" always;
    include /etc/nginx/snippets/musicsphere-headers.conf;
  }
}

server {
  listen 80;
  server_name music.example.com;
  return 301 https://$host$request_uri;
}
```

`/etc/nginx/snippets/musicsphere-headers.conf` (nginx drops inherited `add_header` lines inside a location that has its own, hence the include):

```nginx
add_header Strict-Transport-Security "max-age=31536000" always;
add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'" always;
add_header X-Content-Type-Options "nosniff" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=()" always;
add_header Cross-Origin-Opener-Policy "same-origin" always;
```

Why each CSP source is there: the build has no inline scripts or styles (React's `style` props are set through the DOM, which CSP allows); `blob:` is for playing a local file before uploading it and for the cover preview on the upload form; `data:` covers small images that build tools inline. MusicSphere never asks for GPS, so `geolocation=()` costs nothing.

### Backups and retention

- **Database:** `pg_dump --format=custom` daily, kept off the machine; test a restore with `pg_restore` into an empty database at least once.
- **Files:** back up `STORAGE_DIR` at the same time as the database (a dump refers to files by key; a file without its row is deleted by the hourly cleanup, a row without its file streams 404).
- **What is kept and for how long:** sessions expire after 7 days and are deleted hourly; withdrawn uploads are deleted immediately (row and files); temporary upload files older than an hour are swept; listening events, likes, reviews and posts are kept until their author deletes them or the account is deleted. Location consent can be withdrawn at any time and clears the stored country from past listens too.

### Before opening to the public (outside this project's scope)

Terms of use, a privacy notice, a contact for copyright complaints (uploads require a rights declaration, but there is no takedown workflow yet), email verification and password reset, and an operator role for site-wide moderation (community moderation exists; site-wide does not).

## Security review

| Area | Status | Evidence |
| --- | --- | --- |
| Authentication | scrypt (N=2^17), random 32-byte session tokens stored only as SHA-256, 7-day absolute expiry, server-side logout | `docs/AUTHENTICATION.md`; `test/sessions.integration.mjs`, journey test step 11 |
| Cookies | HttpOnly, SameSite=Lax, Path=/; Secure when `NODE_ENV=production` | journey test step 1 checks the flags |
| CSRF | Every unsafe route requires a trusted `Origin` and (where it has a body) `application/json` or `multipart/form-data` | security matrix, all 78 routes (`test/security-matrix.test.ts`) |
| Access control | Signed-in routes refuse without a session; owners only for edits; private playlists 404 for others; blocks hide content both ways | security matrix; per-module integration tests; journey test steps 4 and 9 |
| Rate limits behind a proxy | **Fixed in this step.** `TRUST_PROXY` makes the limits key on the visitor's address; a forged `X-Forwarded-For` value is ignored; bad values stop the API at start-up | `test/registration.test.ts` (trusted proxy test); verified through a proxy stand-in below |
| Uploads | Size limits while streaming; audio and image are checked by their bytes, not their names; embedded image metadata (EXIF/GPS, XMP) removed from covers; 4 concurrent uploads, 1 per person; dropped connections leave no files | `test/media-playback.integration.mjs`, `test/uploads.test.ts`, `test/media-inspect.test.ts` |
| File serving | Keys pattern-checked, files outside the web root, `nosniff`, demo and synthetic tracks never streamed | `test/media-playback.integration.mjs` |
| Input and output | Strict validation per route; Prisma parameterises every query (the few raw queries use tagged templates); React escapes all text; no `dangerouslySetInnerHTML` or `eval` in the web app | code search; security matrix |
| Headers | API: helmet defaults. Static app: the CSP and headers above | checked in the browser below |
| Privacy | Country only by explicit choice; no GPS, raw IPs or city; regional figures hidden below 10 listeners; real and synthetic data never mixed | `docs/ARCHITECTURE.md`; Pulse and Community Pulse tests |
| Database exposure | Bound to `127.0.0.1` in `compose.yaml`; API pool limited to 10 connections | `compose.yaml`, `src/db.ts` |
| Secrets | `.env` is git-ignored; `.env.example` holds no secrets | `.gitignore` |
| Error output | Clients see a generic message; 500s log the error to the service log. A database error there can include the values of the failing query, so treat the log as sensitive | `src/app.ts` |
| Dependencies | **Patched in this step:** `cross-spawn` 7.0.6 → 7.1.2 (Windows-only issue, came in through Prisma's tooling). **Accepted:** `effect` ≤ 3.22 (ReDoS in a schema regex), used only by the Prisma CLI's configuration loader, which reads our own `prisma.config.ts` and never handles request data; the fix needs a downgrade to Prisma 6. Re-check when Prisma updates `@prisma/config` | `npm audit --omit=dev` |

## Query performance

`npm run perf:check -w apps/api` times every read endpoint over the large tables and explains the SQL they run; the results are in [PERFORMANCE.md](PERFORMANCE.md). With the synthetic dataset (about 52,000 listens) every endpoint answers in under 100 ms in-process. All 69 SELECT statements were explained; only one reads 1000 rows or more by sequential scan: Music Pulse over all synthetic listens in its 34-day window (28 days plus the week before, for trends), which is 61% of the table, where a sequential scan (8 ms) is cheaper than the index. Most of Pulse's ~80 ms is spent in the scoring itself, which grows linearly with the listens in the window. The step past that would be a daily aggregate table; at this data size it is not needed, so no index or migration was added.

## Verification

Step 7.1 checked the following, on the development machine:

- The API unit, HTTP and database suites, including a new end-to-end journey (`test/journey.integration.mjs`): two new people register, one uploads a track, the other finds it, streams it with byte ranges, and a listen is counted. Then: likes, a shared playlist, a public review, a community post, comments and reactions, follows, both feeds with like-sharing off and on, recommendations and suggestions, a block, withdrawing the track, and signing out.
- A Node stand-in for the nginx configuration above served `apps/web/dist` with the same headers and Content-Security-Policy. It proxied `/api` to an API started with `TRUST_PROXY=loopback`, overwriting `X-Forwarded-For`. In the browser the app loaded and played music under the CSP with no violations reported. Sign-up attempts through it were limited after 5 even when each request forged a different `X-Forwarded-For`.
- Not checked: nginx itself, TLS, HSTS behaviour, and systemd. Those need the real server.
