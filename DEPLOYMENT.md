# Startup and deployment

## Production startup

Use a supported Node.js release, Node 22.12 or later, and install from the lockfiles. Build the frontend and start Express from the repository root.

```sh
npm --prefix frontend ci
npm --prefix backend ci --omit=dev
VITE_API_BASE_URL=/api npm --prefix frontend run build
npm start
```

Express serves the production build and API on the same origin. Configure `NODE_ENV=production`, a randomly generated `JWT_SECRET` of at least 32 bytes, the platform's `PORT`, and a writable `SQLITE_PATH` on persistent storage. Set `CORS_ORIGINS` to a comma-separated list of trusted frontend origins only when using separate origins. Keep the optional Twelve Data key and ML service token in the runtime secret manager. Platform startup configuration should check `GET /api/health`. SQLite sync runs before the HTTP listener starts and uses the existing schema plus new cache tables.

Docker Compose uses the existing `./backend/database.sqlite` bind mount for backwards compatibility. Supply the secret to the Compose process and check the resolved configuration without printing it.

```sh
docker compose config --quiet
docker compose up --build
```

For a fresh deployment, point `SQLITE_PATH` at a file under a persistent mounted directory. Keep the database and SQLite journal sidecars on persistent storage. For an existing deployment, back up and move the database deliberately before switching mount paths. Run one application instance against the writable SQLite database unless the hosting environment and storage locking have been verified. Render or another hosted service needs durable storage across redeployments.

When deploying the standalone frontend image, pass the reachable Express API URL as the `VITE_API_BASE_URL` build argument and add the frontend origin to `CORS_ORIGINS` on Express. The default `/api` works with the root image or an ingress that proxies that path to Express.

## Optional ML and failure handling

Run FastAPI separately as described in the [ML guide](docs/ML_ANALYSIS.md). Mount the private `ML_ARTIFACT_DIR` persistently for both model versions and training job status. Configure the same `ML_SERVICE_TOKEN` on both processes and an internal `ML_SERVICE_URL` visible from Express. A container's `127.0.0.1` refers to that container. An unreachable ML service leaves the trading, rule, and strategy APIs available.

A bind failure or database initialization error stops Express with a nonzero exit status. Invalid or stale provider quotes prevent paper fills. History cache entries expire automatically; a verified data outage is surfaced through each panel rather than served as current data.

## Repository data

The repository already tracks a backend environment file and a SQLite database. The Docker contexts exclude local secrets and live databases. Ignore rules prevent new untracked runtime files from being picked up accidentally. Existing tracked files and commit history still require a separate remediation. Review and rotate any credentials that were exposed, then plan Git cleanup with repository collaborators. The legacy randomized trade repair command is disabled. Historical corrections need verified execution records and an explicit reconciliation process.
