# Running the CodeX Backend

The whole stack (backend + MongoDB + Redis + the per-project language images)
runs locally via Docker Compose. One command brings it all up.

## Prerequisites

- **Docker Engine 20.10+** and the **Docker Compose plugin** (`docker compose version`)
- ~4 GB free RAM, ~10 GB free disk (the language base images are large)
- The Docker daemon socket at `/var/run/docker.sock` (the backend spawns
  per-project containers through it)

> The compose stack is fully self-contained: the `backend` container talks to
> the **local** MongoDB and Redis defined in `docker-compose.yml`. The cloud
> values in `.env` (Atlas URI, etc.) are **not** used by the compose stack — they
> only matter if you run the backend natively (see the last section).

---

## First time — full local build

```bash
cd /home/adi/Documents/code/CodeX/backend

# Builds the backend image AND all 15 language base images (codex-python,
# codex-nodejs, codex-nextjs, ...). This first run is SLOW (10–30 min, several GB)
# because every base image is built from scratch. Later runs reuse cached layers.
docker compose up --build -d

# Watch the backend come up
docker compose logs -f backend
```

Verify it's healthy:

```bash
curl http://localhost:2000/health          # -> {"status":"ok"}
docker compose ps                           # backend should be "healthy"
docker images | grep codex-                 # the 15 codex-* base images exist
```

The API/WebSocket server is now on **http://localhost:2000**.

**Note:** the compose file hardcodes the projects path to
`/home/adi/Documents/code/CodeX/backend/projects`. On a different machine, set it
before `up`:

```bash
export HOST_PROJECTS_PATH="$(pwd)/projects"
docker compose up --build -d
```

---

## Second time (and every time after)

Images are already built and cached, so this is fast:

```bash
cd /home/adi/Documents/code/CodeX/backend
docker compose up -d
```

- The `image-builder` one-shot re-runs but exits in seconds (all layers cached).
- The `backend` starts on **http://localhost:2000**.
- MongoDB and Redis data persist in Docker volumes (`mongodb_data`, `redis_data`).

Check / follow logs:

```bash
docker compose ps
docker compose logs -f backend
```

---

## Everyday commands

```bash
# Rebuild ONLY the backend after changing backend source
docker compose up -d --build backend

# Stop everything (keeps containers + data)
docker compose stop

# Stop and remove containers (keeps DB/Redis data volumes)
docker compose down

# Full reset — also deletes MongoDB + Redis data
docker compose down -v
```

---

## Optional: run the backend natively (no Docker for the app itself)

Only for quick iteration on backend code. You must supply your own MongoDB and
Redis (Upstash-compatible) — configured in `.env`. The per-project container
feature still needs a local Docker daemon and the `codex-*` images built above.

```bash
cd /home/adi/Documents/code/CodeX/backend
npm install
npm run dev        # tsx watch (TypeScript, auto-reload)

# or run the compiled build:
npm run build      # tsc -> dist/
npm start          # node dist/server.js
```

Requires Node.js 20+. Reads config from `.env` (see `.env.example` for every
variable). Server port comes from `PORT` (currently `2000`). Outside production
the Swagger UI is served at `http://localhost:<PORT>/docs`.

## Running the tests

The integration tests only ever talk to a throwaway MongoDB on port 27018 (pinned in `tests/setup.ts`, never the database from `.env`). Start one, then run the suite:

```bash
docker run -d --name codex-test-mongo -p 127.0.0.1:27018:27017 mongo:7
npm test
```

Without that container the Mongo-backed suites skip and only the unit tests run. `RUN_DOCKER_TESTS=1 npm test` also runs the real-Docker container test (needs the `codex-*` images).
