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

Docker Compose uses the existing `./backend/database.sqlite` bind mount. On a fresh checkout, initialize the mount source once with the command below. It preserves an existing file and fails if the path is a directory. Supply the signing key to the Compose process through the deployment secret manager, or use the local example files for a private development instance.

```sh
test -f backend/database.sqlite || (umask 077; set -C; : > backend/database.sqlite)
docker compose --env-file backend/.env --env-file backend/.env.local config --quiet
docker compose --env-file backend/.env --env-file backend/.env.local up --build
```

For a fresh deployment, point `SQLITE_PATH` at a file under a persistent mounted directory. Keep the database and SQLite journal sidecars on persistent storage. For an existing deployment, back up and move the database deliberately before switching mount paths. Run one application instance against the writable SQLite database unless the hosting environment and storage locking have been verified. Render or another hosted service needs durable storage across redeployments.

When deploying the standalone frontend image, pass the reachable Express API URL as the `VITE_API_BASE_URL` build argument and add the frontend origin to `CORS_ORIGINS` on Express. The default `/api` works with the root image or an ingress that proxies that path to Express.

## Optional ML and failure handling

Run FastAPI separately as described in the [ML guide](docs/ML_ANALYSIS.md). Mount the private `ML_ARTIFACT_DIR` persistently for both model versions and training job status. Configure the same `ML_SERVICE_TOKEN` on both processes and an internal `ML_SERVICE_URL` visible from Express. A container's `127.0.0.1` refers to that container. An unreachable ML service leaves the trading, rule, and strategy APIs available.

A bind failure or database initialization error stops Express with a nonzero exit status. Invalid or stale provider quotes prevent paper fills. History cache entries expire automatically; a verified data outage is surfaced through each panel rather than served as current data.

## Repository data

The current tree excludes private environment files, SQLite databases, installed dependencies and local diagnostics. Older commits still contain `backend/.env` and `backend/database.sqlite`. Assume credentials that were committed there are compromised. Revoke or regenerate the Twelve Data, Finnhub and Alpha Vantage keys in their provider accounts, and replace the JWT signing key in each deployed environment that used the exposed key. Plan for existing sessions to end after the deployed process restarts with the new key. The current runtime uses Twelve Data only when configured, and the Finnhub and Alpha Vantage keys are legacy variables.

Coordinate historical cleanup separately if old database snapshots contain personal data. A normal push leaves prior commits accessible. Review repositories, forks and clones when planning the cleanup. [GitHub guidance for removing sensitive data](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository)

The legacy randomized trade repair command is disabled. Historical corrections need verified execution records and an explicit reconciliation process.
