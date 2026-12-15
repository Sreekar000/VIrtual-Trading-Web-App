# VirtualTrade Pro

VirtualTrade Pro is a paper-trading app for Indian stocks. New accounts start with ₹10,00,000 in virtual cash. Yahoo Finance supplies quotes and charts, and the optional Twelve Data key adds symbol search. Quotes can be delayed. The app displays their provider timestamps and requires an eligible recent INR quote to execute a paper order.

The app includes portfolios, watchlists, history and a leaderboard ranked using cash plus recorded position cost basis. Stock Intelligence includes saved rules, ten strategies, daily history, backtesting and optional local ML analysis.

## Run locally

Use Node.js 22.12 or later. Install the locked dependencies from the repository root.

```sh
npm --prefix backend ci
npm --prefix frontend ci
```

Provide a strong `JWT_SECRET` in the backend process environment or your local environment file. Optional variables include `PORT` (default 5000), `TWELVE_DATA_API_KEY`, and `SQLITE_PATH`. SQLite defaults to the existing `backend/database.sqlite` location. Sessions expire after seven days.

Start the backend and frontend in separate terminals.

```sh
npm start
npm --prefix frontend run dev
```

Open the Vite URL shown in the terminal. The default browser API is `http://localhost:5000/api` in development and `/api` in a production build. Set `VITE_API_BASE_URL` at build time and configure `CORS_ORIGINS` if the frontend is on another origin.

- [Deployment, health and persistence](DEPLOYMENT.md)
- [Stock Intelligence and historical data](docs/STOCK_INTELLIGENCE.md)
- [Backtesting](docs/BACKTESTING.md)
- [Optional ML service setup](docs/ML_ANALYSIS.md)
- [Stabilization audit and verification](docs/STABILIZATION_AUDIT.md)

## Checks

```sh
node --test --test-timeout=10000 backend/tests/*.test.js
npm --prefix frontend run lint
npm --prefix frontend run build
```

The Python ML checks are documented in the [ML service guide](docs/ML_ANALYSIS.md).
