# Setup guide

This guide installs MusicSphere on a new computer, step by step: from a fresh copy of the repository to a running application with demonstration data. Then it shows how to check that the installation is sound. It was written for Linux and also applies to macOS; on Windows, use WSL 2.

The steps take about ten minutes, most of it downloads. Every command runs from the **repository root** unless a step says otherwise.

## 1. What you need

| Tool | Version | Why |
| --- | --- | --- |
| Git | any recent | To get the code |
| Node.js | **24** (the repository declares `>=24 <25`) | Runs the API, the web build and every script |
| npm | **11**, bundled with Node 24 | Installs the workspaces from `package-lock.json` |
| Docker with the Compose plugin | Docker 24+ | Runs PostgreSQL 17 in a container |
| A web browser | current Chrome, Firefox, Safari or Edge | Uses the app |

Nothing else is needed: no Python, no audio tools, no global npm packages. The tests use audio and image files committed under `apps/api/test/fixtures/media`. Python 3 is needed only to rebuild the world map or the demo audio, which is never required.

### Installing Node 24

The simplest way is [nvm](https://github.com/nvm-sh/nvm). The repository's `.nvmrc` names version 24:

```sh
source ~/.nvm/nvm.sh
nvm install      # reads .nvmrc and installs Node 24 with npm 11
nvm use
node --version   # v24.x
npm --version    # 11.x
```

Run `nvm use` again in every new terminal. Other Node versions often half-work and then fail in confusing ways. Do not mix a system Node with a different npm: Node 20 with npm 12, for example, fails.

### Docker access

Check with `docker compose version`. If Docker commands say *permission denied* on `/var/run/docker.sock`, either prefix them with `sudo` or add your account to the `docker` group (`sudo usermod -aG docker $USER`, then log out and in again).

## 2. Get the code and install packages

```sh
git clone https://github.com/Arm90210/Diploma-Project.git
cd Diploma-Project
npm ci
```

`npm ci` installs exactly what `package-lock.json` lists, for both apps (`apps/api` and `apps/web`). It also prints a warning if the Node version is outside the declared range: switch to Node 24 if you see `EBADENGINE`.

## 3. Configure the API

```sh
cp apps/api/.env.example apps/api/.env
```

The defaults work as they are for local development. The settings:

| Variable | Default | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | `postgresql://music:music_local_only@localhost:5432/music_diploma?schema=public` | Must match `compose.yaml`. The password is for local use only |
| `PORT` | `3001` | API port. If you change it, change the proxy target in `apps/web/vite.config.ts` too |
| `STORAGE_DIR` | `apps/api/storage` | Where uploaded audio and covers are kept, outside the web root. Created on start. **One folder per database:** on start and every hour the API deletes uploaded files its database does not refer to, so two databases sharing a folder delete each other's uploads |
| `TRUST_PROXY` | unset | Only behind a reverse proxy; see [DEPLOYMENT.md](DEPLOYMENT.md) |
| `APP_ORIGINS` | unset | Production only: the exact HTTPS address of the site. In development the API accepts `http://localhost:5173` and `http://127.0.0.1:5173` |

`apps/api/.env` is ignored by Git. Never commit real credentials.

## 4. Start the database

```sh
docker compose up -d --wait db
```

This starts PostgreSQL 17 (`postgres:17-alpine`) on **127.0.0.1:5432**. That address is local only, so the database is not reachable from the network. Its data is kept in the Docker volume `postgres_data`, so it survives restarts. `--wait` returns once the health check passes.

If PostgreSQL is already installed and running locally, you can skip Docker. Create a user and database, then point `DATABASE_URL` at them. If port 5432 is taken, change the left-hand port in `compose.yaml` (for example `"127.0.0.1:5433:5432"`) and the port in `DATABASE_URL`.

## 5. Create the tables and load data

```sh
npm run db:generate    # generate the typed Prisma client
npm run db:migrate     # apply the versioned SQL migrations in apps/api/prisma/migrations
npm run db:seed        # the 8 demo tracks, their genres and the 236 countries
npm run db:synthetic   # the synthetic demonstration dataset synthetic-v3
```

- `db:seed` inserts or updates. It never deletes, and it is safe to repeat.
- `db:synthetic` replaces only its own rows, which are marked `SYNTHETIC`. Real accounts and listens are never touched, and it is safe to repeat. It creates 908 synthetic listeners in 17 countries, 36 tracks, 52 126 counted listens and 8 communities, from the fixed seed 20261117. It takes from a few seconds to a minute.

Without `db:synthetic` the app still works, but Music Pulse's *Synthetic demonstration* view and the synthetic Community Pulse section are empty.

## 6. Run the application

```sh
npm run dev
```

This starts both apps together; Ctrl+C stops both.

| Address | What |
| --- | --- |
| <http://127.0.0.1:5173> | The web app (Vite). Open this one |
| <http://127.0.0.1:3001/api/health> | API liveness: `{"status":"ok",…}` |
| <http://127.0.0.1:3001/api/ready> | API readiness: `{"status":"ready","database":"connected"}` once PostgreSQL is reachable |

During development Vite forwards every `/api/…` request to the API, so the browser sees one site. Both servers listen on 127.0.0.1 only.

Register an account in the app; no account is created in advance. A guided tour of the features is in [DEMO.md](DEMO.md).

## 7. Check the installation

| Command | Needs the database | What it proves |
| --- | --- | --- |
| `npm run typecheck` | no | Both apps type-check under strict TypeScript |
| `npm test` | no | API unit and HTTP tests and web logic tests. This includes the security matrix over all API routes and the media checks |
| `npm run build` | no | The API compiles and the web app builds for production |
| `npm run test:db -w apps/api` | yes | Live PostgreSQL tests of every feature, including one end-to-end journey from registration to sign-out. It removes its own fixtures, but rewrites the demo catalog and the synthetic dataset |
| `npm run perf:check` | yes, with synthetic data | Times the busiest read endpoints and records their query plans in `docs/PERFORMANCE.md` |
| `npm run pulse:evaluate`, `npm run recommend:evaluate`, `npm run communities:evaluate` | no | Regenerate the three evaluation reports in `docs/`. Identical output on every machine: the data comes from a fixed seed |

All of them should pass or finish without errors. An evaluation report that changes after a re-run means the code or the generator changed. Check it with `git diff docs/`.

## 8. Everyday operations

| Task | Command |
| --- | --- |
| Stop the database, keeping its data | `docker compose stop` |
| Start it again | `docker compose up -d --wait db` |
| After `git pull`: new packages or migrations | `npm ci`, then `npm run db:generate` and `npm run db:migrate` |
| Change the schema | Edit `apps/api/prisma/schema.prisma`, then `npm exec -w apps/api -- prisma migrate dev --name what_changed` |
| Back up the database | `docker compose exec -T db pg_dump -U music -Fc music_diploma > musicsphere.dump` |
| Restore a backup into a running database | `docker compose exec -T db pg_restore -U music -d music_diploma --clean --if-exists < musicsphere.dump` |
| **Delete everything** and start again | `docker compose down -v` removes the container *and its volume*: every account, listen and upload record is lost. Also empty `apps/api/storage` except `.gitkeep`, then repeat steps 4–5 |

Production deployment (reverse proxy, TLS, `TRUST_PROXY`, security headers, backups and the security review) is described in [DEPLOYMENT.md](DEPLOYMENT.md).

## 9. Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `npm warn EBADENGINE`, or odd install failures | Wrong Node version. `nvm use`, check `node --version` shows v24, then `npm ci` again |
| `permission denied … docker.sock` | Your account cannot use Docker: use `sudo docker compose …`, or join the `docker` group |
| `Bind for 127.0.0.1:5432 failed: port is already allocated` | Another PostgreSQL is running. Stop it, or move the port (step 4) |
| `Cannot resolve environment variable: DATABASE_URL` (Prisma), or `DATABASE_URL is required; configure apps/api/.env` (API) | `apps/api/.env` is missing. Do step 3 |
| `P1001: Can't reach database server` (Prisma), or `/api/ready` answers `"database":"disconnected"` | The database is not running: `docker compose ps`, then step 4 |
| `Cannot find module '.prisma/client'`, or type errors about Prisma models | The client is out of date: `npm run db:generate` |
| `The table … does not exist` | Migrations have not run: `npm run db:migrate` |
| `Port 5173 is already in use` | An earlier `npm run dev` is still running. Stop it (Ctrl+C in its terminal) |
| The page says "Account server unavailable" right after `npm run dev` | The page loaded before the API finished starting. Wait for `API: http://localhost:3001` in the terminal, then press **Reconnect** |
| The terminal shows `API: http://localhost:5173` (or another port) and every page fails | A `PORT` variable is set in your shell, and `.env` never overrides one that is already set. Run `PORT=3001 npm run dev`, or `unset PORT` |
| `npm ci` warns that packages "have install scripts not yet covered by allowScripts" (`@prisma/engines`, `prisma`, `esbuild`) | Newer npm versions skip install scripts until approved. MusicSphere does not need them: on 2026-12-20 a fresh clone installed this way passed every check. Nothing to do |
| The app shows "The catalog didn't load" with Try again | The API is not running or cannot reach the database. Open <http://127.0.0.1:3001/api/ready> to see which |
| Music Pulse shows "not enough listeners" | Expected with few real users: groups under 10 listeners are hidden. Use the *Synthetic demonstration* view (needs `npm run db:synthetic`) |
| A like or upload fails with "Request origin is not allowed" | The page was opened from an address the API does not accept, such as another port. Use <http://127.0.0.1:5173> or <http://localhost:5173> |
| Sign-in fails with "A few too many attempts" | Sign-in and registration are rate limited per address and per account. Wait for the time it shows |
