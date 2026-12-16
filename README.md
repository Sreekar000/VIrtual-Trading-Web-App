# VirtualTrade Pro

VirtualTrade Pro is a paper-trading app for Indian stocks. New accounts start with ₹10,00,000 in virtual cash. Yahoo Finance supplies quotes and charts, and the optional Twelve Data key adds symbol search. Quotes can be delayed. The app displays their provider timestamps and requires an eligible recent INR quote to execute a paper order.

The app includes portfolios, watchlists, history and a leaderboard ranked using cash plus recorded position cost basis. Stock Intelligence includes saved rules, ten strategies, daily history, backtesting and optional local ML analysis.

## Run locally

Use Node.js 22.12 or later and its bundled npm. The optional ML service uses Python 3.12. From the repository root, install the frontend and backend from their lockfiles.

```sh
npm run install:all
```

On a new checkout, copy the backend template to set local options and generate a signing key directly into a private file.

```sh
cp -n backend/.env.example backend/.env
node -e 'const fs = require("node:fs"); const {randomBytes} = require("node:crypto"); fs.writeFileSync("backend/.env.local", "JWT_SECRET=" + randomBytes(48).toString("hex") + "\n", {flag:"wx", mode:0o600})'
```

The generation command preserves an existing override. Express uses process environment values first, then `backend/.env.local`, then `backend/.env` when started with the npm scripts. Use the template for `PORT`, `SQLITE_PATH`, `CORS_ORIGINS`, the optional Yahoo search supplement `TWELVE_DATA_API_KEY`, and the optional ML connection settings. The default port is 5000. Sessions expire after seven days. Changing the signing key requires users to sign in again after the backend restarts.

Start the backend and frontend in separate terminals.

```sh
npm --prefix backend run dev
npm --prefix frontend run dev
```

The backend development script runs `node ./node_modules/nodemon/bin/nodemon.js server.js`. It restarts on source changes and works without making the dependency launcher executable. Use `npm start` from the root for startup without file watching.

Open the Vite URL shown in the terminal. The default browser API is `http://localhost:5000/api` in development and `/api` in a production build. Copy `frontend/.env.example` to `frontend/.env.local` if you need to set `VITE_API_BASE_URL`. Add the frontend origin to `CORS_ORIGINS` on Express when using a different origin.

Express creates and synchronizes `backend/database.sqlite` on startup if it is absent. An existing local database continues to use the same path. For a separate development instance, set `SQLITE_PATH` to an isolated writable file. The app requires no seed data. Sign up to create a disposable paper-trading account.

- [Deployment, health and persistence](DEPLOYMENT.md)
- [Stock Intelligence and historical data](docs/STOCK_INTELLIGENCE.md)
- [Backtesting](docs/BACKTESTING.md)
- [Unified stock intelligence methodology and demonstration](docs/UNIFIED_INTELLIGENCE.md)
- [Daily stock direction training and workflow](docs/DIRECTION_ML.md)
- [ML service setup and advanced trade-outcome analysis](docs/ML_ANALYSIS.md)
- [Stabilization audit and verification](docs/STABILIZATION_AUDIT.md)

## Checks

```sh
node --test --test-timeout=10000 backend/tests/*.test.js
npm --prefix frontend run lint
npm --prefix frontend run build
```

For a production bundle, run `npm run build:frontend`. See the [ML service guide](docs/ML_ANALYSIS.md) for Python virtual environment setup, the optional XGBoost/OpenMP requirement on Apple Silicon, and the Python test command.
