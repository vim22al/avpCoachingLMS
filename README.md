# avpLMS

avpLMS is a learning management system for selling and teaching online video courses. Students
browse courses, buy them (Razorpay), and watch protected videos (Cloudflare Stream) while their
progress is tracked; admins manage courses, students, orders and settings from an admin panel. The
full product description is in [docs/PRD.md](docs/PRD.md).

**Tech stack**

- **Monorepo:** npm workspaces — `packages/shared`, `apps/api`, `apps/web`
- **Backend (`apps/api`):** Node.js, Express 5, TypeScript (strict), Prisma 7 with the MariaDB
  adapter, MySQL 8.4, Zod, pino logging
- **Frontend (`apps/web`):** Vite, React 19, React Router, TanStack Query, Tailwind CSS v4
- **Shared (`packages/shared`):** Zod schemas, constants and utilities used by both apps
- **Testing:** Vitest (+ Supertest for the API, Testing Library for the web app), Playwright for
  end-to-end tests
- **Tooling:** ESLint, Prettier, Docker Compose (local MySQL only)

## Prerequisites

- **Node.js 22.22.2+, 24.15+ or 26** (an LTS line; check with `node -v`) and **npm** (comes with Node). Older patch releases install with an "EBADENGINE" warning because the test tooling (jsdom) needs them.
- **Docker Desktop** (or Docker Engine with Compose) — used only to run MySQL locally

## First-time setup

Run every command from the project root folder unless a step says otherwise.

1. **Install dependencies**

   ```sh
   npm install
   ```

2. **Create the API environment file.** The API reads `apps/api/.env`. Copy the example file and
   keep the default values for local development:

   ```sh
   cp .env.example apps/api/.env
   # PowerShell: Copy-Item .env.example apps/api/.env
   ```

   The web app needs no `.env` file. Never commit `.env` files or real secrets.

3. **Start MySQL** (Docker container `avp-lms-mysql` on port `3306`):

   ```sh
   npm run db:up
   ```

   On first start Docker also creates the `lms_test` database used by automated tests. Wait a few
   seconds until the container is healthy (`docker ps` shows `healthy`).

4. **Generate the Prisma client and create the database tables** (the generated client is not
   committed; migrations are applied to `lms_dev`):

   ```sh
   npm run db:generate -w @avp/api
   npm run db:migrate -w @avp/api
   ```

5. **Add starter data** (default site settings and sample categories — no users):

   ```sh
   npm run db:seed -w @avp/api
   ```

6. **Create your admin account.** You will be asked to type the password (it is hidden and is
   never passed on the command line):

   ```sh
   npm run admin:create -w @avp/api -- --email you@example.com --name "Your Name"
   ```

   To add another admin later, add `--additional`. Use `--help` to see all options.

7. **Start the servers** — use two terminals:

   ```sh
   npm run dev:api   # API on http://localhost:3000
   npm run dev:web   # Website on http://localhost:5173
   ```

   Open **http://localhost:5173** in your browser. The Vite dev server forwards every `/api`
   request to the API, so the browser sees a single site (the same shape as production). Quick
   API check: http://localhost:3000/api/v1/health should return `{"status":"ok"}`.

## Everyday commands

Run from the project root.

| Command                                      | What it does                                                                    |
| -------------------------------------------- | ------------------------------------------------------------------------------- |
| `npm run dev:api`                            | Start the API with auto-reload (port 3000)                                      |
| `npm run dev:web`                            | Start the website dev server (port 5173)                                        |
| `npm run build`                              | Build shared, API (`apps/api/dist`) and web (`apps/web/dist`)                   |
| `npm run typecheck`                          | TypeScript check for every workspace                                            |
| `npm run lint`                               | ESLint over the whole repo                                                      |
| `npm run format`                             | Format all files with Prettier                                                  |
| `npm run format:check`                       | Check formatting without changing files                                         |
| `npm test`                                   | Unit + integration tests (shared, API, web) — needs MySQL running               |
| `npm run test:e2e`                           | Playwright browser tests (starts the API and web servers if needed)             |
| `npm run db:up`                              | Start the local MySQL container                                                 |
| `npm run db:down`                            | Stop the MySQL container (data is kept in a Docker volume)                      |
| `npm run db:migrate -w @avp/api`             | Create/apply migrations in development (after editing the schema)               |
| `npm run db:deploy -w @avp/api`              | Apply existing migrations only (used in production)                             |
| `npm run db:status -w @avp/api`              | Show which migrations are applied                                               |
| `npm run db:seed -w @avp/api`                | Insert development starter data (refuses to run in production)                  |
| `npm run db:generate -w @avp/api`            | Regenerate the Prisma client (after `npm install` or schema edits)              |
| `npm run db:studio -w @avp/api`              | Open Prisma Studio to browse the database in the browser                        |
| `npm run admin:create -w @avp/api`           | Create an admin account (see step 6 above)                                      |
| `npm run jobs:video-status-sync -w @avp/api` | Ask Cloudflare Stream about unfinished uploads (cron job; safe to run any time) |

**Videos in development:** with `VIDEO_PROVIDER=mock` (the default) nothing is uploaded to
Cloudflare. "Uploading" a video in the admin marks it ready at once, and players show a
placeholder. YouTube videos work normally. To try real uploads, fill in the `CLOUDFLARE_*` values
in `apps/api/.env` and set `VIDEO_PROVIDER=cloudflare`.

## Testing notes

- **API tests use a separate database, `lms_test`**, so your development data is never touched.
  Before the tests run, migrations are applied to it automatically. MySQL must be running
  (`npm run db:up`). To use a different test database, set `TEST_DATABASE_URL` (its name must be
  `lms_test`).
- `lms_test` is created by `docker/mysql-init` only when the MySQL Docker volume is **first**
  created. If it is missing, remove the volume and start again with `docker compose down -v`
  followed by `npm run db:up` (this deletes all local MySQL data), then re-run setup steps 4–6.
- **Playwright** needs its browser downloaded once:

  ```sh
  npx playwright install chromium
  ```

  E2E tests run on a desktop and a mobile (Pixel 7) Chromium profile. They start their own API
  and web servers (ports 3100 and 5180) on their own database, `lms_e2e`, so your dev servers and
  `lms_dev` data are never touched.

More detail: [docs/TESTING.md](docs/TESTING.md).

## Project structure

```text
avpLMS/
├── apps/
│   ├── api/              Express API: src/ (app, modules, middleware, cli), prisma/ (schema,
│   │                     migrations, seed), tests/
│   └── web/              React website: src/ (pages, layouts, components, routes), tests/, e2e/
├── packages/
│   └── shared/           Zod schemas, constants and utils shared by api and web
├── docker/mysql-init/    SQL run on first MySQL start (creates lms_test)
├── docs/                 Planning documents (see below)
├── docker-compose.yml    Local MySQL 8.4 (development only)
├── .env.example          Template for apps/api/.env
└── package.json          Workspace root and shared scripts
```

## Documentation

| Document                                                        | Contents                                |
| --------------------------------------------------------------- | --------------------------------------- |
| [PRD.md](docs/PRD.md)                                           | Product requirements — what we build    |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md)                         | System design and main decisions        |
| [DATABASE.md](docs/DATABASE.md)                                 | Tables, relations and constraints       |
| [API.md](docs/API.md)                                           | REST endpoints (`/api/v1/...`)          |
| [SECURITY.md](docs/SECURITY.md)                                 | Security rules and threat handling      |
| [TESTING.md](docs/TESTING.md)                                   | Testing strategy                        |
| [DEPLOYMENT.md](docs/DEPLOYMENT.md)                             | Production hosting and release steps    |
| [IMPLEMENTATION_CHECKLIST.md](docs/IMPLEMENTATION_CHECKLIST.md) | Phase-by-phase task list and open items |

## Current status

The project is built phase by phase, and each phase is reviewed before the next one starts.

- **Phase 1 — Discovery:** done
- **Phase 2 — Planning:** done
- **Phase 3 — Foundation:** monorepo, API skeleton, database schema and migrations, seed,
  `admin:create`, web app shell and UI basics, linting and test setup
- **Phase 4 — Authentication:** done
- **Phase 5 — Courses:** done
- **Phase 6 — Video:** built and tested with the mock provider; real Cloudflare Stream check
  waits for credentials
- **Phase 7 — Student learning:** done
- **Phase 8 — Payments:** built and tested with the mock gateway; real Razorpay check waits for
  test keys
- **Phases 9–11** (admin, advanced features, testing and hardening): done
- **Phase 12 — Deployment:** not started. Hosting is a Hostinger VPS (D1) and email goes
  through Hostinger Email over SMTP (D4, `EMAIL_PROVIDER=smtp`); next it needs SSH access to
  the VPS and the mailbox details

See [docs/IMPLEMENTATION_CHECKLIST.md](docs/IMPLEMENTATION_CHECKLIST.md) for the detailed progress
and the decisions still needed from the owner.
