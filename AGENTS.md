# Virtual Trading Web App — Agent Context

> Purpose: Give OpenCode and the local Qwen model a reliable, project-specific operating context.
> Repository: `pradeep-git-dev/VIrtual-Trading-Web-App`
> Local path: `~/Stock-Project/VIrtual-Trading-Web-App`
> Forked from: `Sreekar000/VIrtual-Trading-Web-App`
> Context prepared: 2026-10-30

---

## 1. Instructions for the coding agent

You are assisting with the Virtual Trading Web App. Treat the checked-out local repository as the source of truth. The GitHub repository snapshot inspected while preparing this file may be older than the user's local code.

### Working rules

1. Before changing code, inspect the relevant files and explain the intended change briefly.
2. Do not modify files, install packages, delete data, run migrations, or change configuration unless the user has explicitly approved that action.
3. Never read, print, copy, or expose secret values from `.env`, credentials, tokens, API keys, private keys, or database connection strings. You may check whether required variable names exist without showing their values.
4. Do not commit, push, deploy, or publish anything unless explicitly asked.
5. Preserve existing working Indian stock-data integrations and paper-trading behavior. Do not replace working APIs with mock data or a different provider without approval.
6. Clearly distinguish verified behavior from assumptions, mock data, stale documentation, and untested code.
7. Prefer small, reviewable changes. Avoid broad rewrites.
8. For each change, identify affected files, explain why, and provide verification steps.
9. Run only relevant checks. Report exact commands and results; never claim a test passed if it was not run.
10. Keep this context file updated when the user approves significant architectural changes, integrations, database changes, deployment decisions, or completed milestones.
11. Do not invent project requirements. Ask one concise question when an essential decision is unclear.
12. Batch related read-only inspection commands; avoid repeatedly opening files or running duplicate commands.
13. Be concise and practical. The user wants step-by-step implementation and manual verification.

### Preferred workflow

- First inspect the current Git status and project tree.
- Read the root `package.json`, frontend/backend manifests, README, environment variable names (not values), and relevant source files.
- Trace the actual data flow before changing market-data, trading, portfolio, authentication, or database code.
- For financial calculations, preserve precision and test edge cases. Do not silently change monetary semantics.
- For external market-data APIs, respect provider rate limits, market hours, symbols/exchange suffixes, time zones, and failure modes.
- When adding database-backed features, inspect the actual configured database and associations before designing migrations or models.
- After a change, run the smallest useful test/build/lint command and provide manual test steps.

---

## 2. Project overview

This is a web-based virtual/paper trading application focused on Indian stocks. The user reports that the local version has working Indian stock-data APIs and a paper-trading dashboard. The project is approximately halfway complete. Planned future work includes database improvements, ML models, and deployment.

The user wants to manually verify market data and application behavior rather than relying only on the agent's claims.

**Important:** The local repository may be ahead of the public GitHub fork. Always inspect local files before relying on this baseline.

### Repository

- GitHub: `https://github.com/pradeep-git-dev/VIrtual-Trading-Web-App`
- Fork parent: `https://github.com/Sreekar000/VIrtual-Trading-Web-App`
- Main branch observed on GitHub: `main`
- Local project directory: `~/Stock-Project/VIrtual-Trading-Web-App`
- The Git repository is inside `VIrtual-Trading-Web-App`, not its parent `Stock-Project`.

---

## 3. Observed technology baseline

The following was observed in the public GitHub fork snapshot inspected on 2026-10-30. Verify against the local checkout before making decisions.

### Frontend

- React 18
- Vite 4
- JavaScript / JSX
- React Router 6
- Axios
- Tailwind CSS 3
- Recharts
- Framer Motion
- lucide-react

### Backend

- Node.js, CommonJS
- Express 4
- Sequelize 6
- SQLite3
- bcryptjs
- jsonwebtoken
- dotenv
- cors
- Axios
- yahoo-finance2
- nodemon

The manifests also listed Mongoose and mysql2, but the inspected runtime database configuration used Sequelize with SQLite. Do not assume MongoDB or MySQL is active merely because a dependency is present.

### Application wiring observed

- Backend entry point: `backend/server.js`
- Database configuration: `backend/config/database.js`
- Frontend API configuration: `frontend/src/config.js`
- Frontend build output is served by the backend from `frontend/dist`.
- API route prefixes observed:
  - `/api/auth`
  - `/api/stocks`
  - `/api/trades`
  - `/api/leaderboard`
  - `/api/watchlists`
- Backend listens on `PORT`, defaulting to `5000`.
- Frontend API base URL uses `VITE_API_BASE_URL`, with a default of `http://localhost:5000/api`.
- Server startup calls `sequelize.sync()`.

### Data models observed

- User: name, email, password, balance.
- Portfolio: userId, stockSymbol, quantity, averagePrice, firstBuyDate; unique composite index on userId + stockSymbol.
- Trade: userId, stockSymbol, quantity, price, BUY/SELL side, executedAt.
- Watchlist and WatchlistItem are present, with associations.

### Market data observed

- Stock quote retrieval used Yahoo Finance.
- Twelve Data symbol search was conditional on `TWELVE_DATA_API_KEY`.
- A hard-coded Indian stock list and mock quote fallback were present.
- Mock quote objects were marked with `isMock`.
- Trade execution used Yahoo Finance quotes with mock-price fallback on provider failure.
- Frontend MarketDataContext polled subscribed symbols every 5 seconds.
- This polling behavior does not, by itself, establish that the underlying feed is exchange-real-time.
- README mentioned Finnhub, while inspected code used Yahoo Finance and conditional Twelve Data. The documentation and implementation may be out of sync.

**Preservation requirement:** The user says the local version has working Indian stock APIs. Verify the local implementation and preserve it. Do not replace it based on this older GitHub snapshot.

---

## 4. Preliminary issues and verification checklist

These are observations from the public repository snapshot, not confirmed defects in the current local checkout.

### Configuration and security

- The inspected auth code used a fallback JWT secret (`fallback_secret`) when `JWT_SECRET` was missing. Verify local code. Production must fail safely if a strong secret is absent; never rely on a hard-coded fallback.
- The inspected CORS setup used `cors()` without an obvious origin allowlist. Verify current deployment needs and restrict origins appropriately before production.
- The auth middleware appeared to return HTTP 500 for token verification failures. Invalid/expired tokens should normally return 401, with appropriate handling for forbidden access.
- Review signup/login validation, password handling, token expiry, and error messages.
- Check whether `.env` or secrets are tracked by Git without displaying their values. The public GitHub tree showed `backend/.env` as tracked. If it contains real credentials, revoke/rotate them and remove them from repository history. Deleting the current file alone does not erase historical copies.
- Do not print secret values in terminal output, logs, summaries, screenshots, or this context file.

### Database and financial correctness

- The inspected runtime database was SQLite using Sequelize.
- `backend/database.sqlite` appeared in the public repository tree.
- No explicit migration framework was identified in the inspected snapshot; startup used `sequelize.sync()`.
- SQLite on ephemeral deployment storage can lose data on restart. The deployment notes recommended persistent managed PostgreSQL.
- Monetary fields used Sequelize FLOAT / JavaScript Number in the inspected code. Review precision and rounding before expanding trading/accounting features. Consider a suitable decimal representation and consistent rounding rules.
- Balance defaults were inconsistent in the snapshot: User model used 1,000,000 while README described 100,000; leaderboard logic also used 1,000,000. Verify local behavior and define one authoritative initial virtual balance.
- Validate BUY/SELL invariants: available cash, holdings, quantity, price, fees if any, and atomicity of balance/portfolio/trade updates.
- Prevent race conditions and duplicate execution when a trade request is retried.

### Market data

- Confirm provider, API key configuration, symbol mapping, exchange suffixes, currency, timestamps, market status, and rate limits.
- Clearly label delayed, cached, mock, or unavailable quotes.
- Never silently use mock prices for a real-looking trade without making that state visible to the user.
- Distinguish market-data polling frequency from provider update frequency.
- Test provider failure, malformed responses, throttling, market-closed behavior, and stale quotes.
- Manually compare a sample of displayed Indian stock prices with a trusted source at the same timestamp. Record the comparison method and timestamp.

### Deployment

- Review `DEPLOYMENT.md`, Dockerfile, and docker-compose against the current local application.
- Do not deploy SQLite to ephemeral storage for a persistent trading history.
- Confirm frontend build output, API base URL, CORS, secrets, health checks, logs, and persistent database configuration before deployment.
- Do not deploy or change hosting without explicit approval.

---

## 5. Current project status

User-reported status as of 2026-10-30:

- The local project is roughly halfway complete.
- Indian stock-data APIs are working in the local version.
- Paper-trading dashboard is working.
- The user intends to add database capabilities and ML models, then deploy.
- The user wants manual validation of market data and application behavior.

No current local test/build status is asserted in this file. The public GitHub snapshot was inspected, but no full local runtime audit or test suite was completed as part of preparing this context.

### Progress log template

When the user approves a meaningful task, append a dated entry:

```md
## YYYY-MM-DD — Short milestone name
- Goal:
- Files changed:
- Implementation:
- Verification commands:
- Manual verification:
- Known limitations:
- Next step:
```

Do not record a task as complete until the relevant verification has actually been performed.

---

## 6. Decisions log

Record only decisions explicitly approved by the user. Current known constraints:

- Preserve the working local Indian stock-data integrations.
- Preserve the working paper-trading dashboard while extending the application.
- User wants manual verification of market data and project behavior.
- User plans to add database capabilities and ML models before deployment.
- Local development environment is macOS on a MacBook Air M5 with 16 GB unified memory.
- Local coding agent is OpenCode connected to Ollama running `qwen3.5:9b`.

Do not treat a suggestion or an unapproved proposal as an accepted architectural decision.

---

## 7. Known environment and local AI workflow

### Machine

- macOS
- MacBook Air M5
- 16 GB unified memory

### Local model

- Ollama installed
- Model: `qwen3.5:9b`
- Model size shown by `ollama list`: approximately 7.6 GB
- Ollama version observed: `0.40.13`

### OpenCode

- OpenCode CLI installed globally through npm.
- OpenCode is a terminal-based coding agent/TUI; Ollama provides the local model.
- From the repository root, launch with:

```bash
cd ~/Stock-Project/VIrtual-Trading-Web-App
ollama launch opencode --model qwen3.5:9b
```

The launch command connects OpenCode to the Ollama model. The user does not need to separately run `ollama run qwen3.5:9b` first.

### Resource guidance

- 16 GB unified memory is shared by macOS, applications, and the model.
- Keep unnecessary browser tabs and heavy applications closed while running the local model.
- Avoid running large ML training jobs concurrently with the local LLM unless memory and performance have been checked.
- Use focused tasks, bounded file inspection, and batched read-only commands to reduce slow agent loops.

---

## 8. Suggested project documentation structure

Use this single file as the initial agent context. As the project grows, the user may later choose to split it into separate files.

Suggested future documentation:

- `AGENTS.md` — short, durable agent rules and link to this context.
- `docs/PROJECT_CONTEXT.md` — architecture and current implementation.
- `docs/PROGRESS.md` — dated completed milestones and verification.
- `docs/DECISIONS.md` — approved technical/product decisions.
- `docs/KNOWN_ISSUES.md` — reproducible bugs, risks, and pending checks.

Do not create or split these files unless the user asks or approves.

---

## 9. First task for an agent opening this repository

Before making changes:

1. Confirm the current directory is the repository root.
2. Run `git status --short --branch`.
3. Inspect the top-level directory tree, excluding `node_modules`, `.git`, build output, and databases.
4. Read the local root, frontend, and backend package manifests.
5. Identify the actual frontend and backend entry points.
6. Inspect database configuration and model associations.
7. Identify the actual stock-data provider path and fallback behavior.
8. Check tracked-file names for secrets without printing secret contents.
9. Compare local findings with this context and report differences.
10. Do not modify files until the user approves a specific task.

Useful read-only commands:

```bash
pwd
git status --short --branch
find . -maxdepth 2 \
  -not -path './.git*' \
  -not -path '*/node_modules*' \
  -not -path './frontend/dist*' \
  -not -name '*.sqlite' \
  -type f | sort | head -200
```

For secret-file tracking checks, show filenames only, never file contents:

```bash
git ls-files | grep -E '(^|/)\.env($|\.)|\.pem$|\.key$'
```

---

## 10. How to keep this file accurate

When the user asks for a project audit or a significant implementation:

- Re-check the local source; do not blindly trust this baseline.
- Update the technology and architecture sections only with verified facts.
- Add dated progress entries with commands and test outcomes.
- Move resolved issues to the progress log rather than leaving them marked as current.
- Keep secrets, personal data, API keys, and credentials out of this file.
- Explicitly label assumptions and unverified claims.
- Ask before making irreversible changes.

---

## 2026-12-15 — Stock Intelligence

- Added daily Yahoo Finance OHLCV history, ten configurable strategies, owner-scoped saved rules, and a Stock Intelligence page with independent panel loading and error states.
- Added `backend/intelligence/`, `backend/models/IntelligenceRule.js`, `backend/tests/`, `frontend/src/pages/Intelligence.jsx`, and `frontend/src/components/intelligence/`. The Express server and React navigation mount these features.
- Existing startup sync creates the additive `IntelligenceRules` table. Verification used disposable in-memory SQLite.
- `node --test --test-timeout=10000 backend/tests/*.test.js` passed all 28 tests. The frontend production build passed with the existing main-bundle size warning.
- Browser verification covered dashboard sign-in, live history, RSI, Fibonacci levels, rule creation and evaluation, disabling a rule, and independent retries when history was unavailable. The 14 December POLYCAB.NS OHLCV row matched Chola Securities' historical prices.
- History is daily with an in-memory cache. ROI, ROCE, and previous fundamental values require caller-supplied data. Custom date ranges evaluate with caller-supplied point-in-time fundamentals.
- API contracts and manual verification steps are in [docs/STOCK_INTELLIGENCE.md](docs/STOCK_INTELLIGENCE.md).

## 2026-12-15 — Historical backtesting

- Added a separate simulation engine, performance metrics, decision-time trade features, saved-run APIs and comparison, and a Backtesting section in Stock Intelligence. Existing quote, trade, and portfolio flows remain on their existing code paths.
- The existing SQLite startup sync creates `Backtests`, `BacktestTrades`, and `BacktestEquityPoints`. Saves use one transaction and owner-scoped lookups. Verification used disposable SQLite.
- `node --test --test-timeout=10000 backend/tests/*.test.js` passed all 35 tests. The frontend production build passed with the existing main-bundle size warning.
- Verified a one-year POLYCAB.NS Fibonacci backtest with three simulated trades in the browser, reopened the saved run, and compared it with SMA Crossover on the same candles.
- [Backtesting contract, execution policy, math, and manual verification](docs/BACKTESTING.md)

## 2026-12-15 — ML strategy outcome analysis

- Added the independent FastAPI service in `ml_service/`, the owner-scoped Express adapter in `backend/ml/`, and the ML Analysis section in Stock Intelligence. The ML service uses the existing backtest decisions, outcomes, historical feed and strategy/rule calculations.
- The feature contract keeps exit data out of decision inputs, removes repeated and overlapping stock trades, purges crossing labels at chronological split boundaries, and fits preprocessing only on training observations. Model artifacts use private, versioned, Git-ignored storage.
- Verification on genuine Yahoo Finance daily candles used 13 disposable RSI backtests and produced 656 eligible trades (290 positive, 366 non-positive), with 8 further boundary purges. Logistic Regression, Random Forest and XGBoost ran. Random Forest placed first among fitted candidates by validation Brier score, then trailed the majority baseline on validation and final test. The run stayed research-only and the browser displayed the withheld estimate.
- `node --test --test-timeout=10000 backend/tests/*.test.js` passed 40 tests. `python -m unittest discover -s ml_service/tests -q` passed 13 tests with XGBoost available. The frontend production build passed with the existing main-bundle size warning.
- See [ML analysis setup, API, feature contract, and evaluation](docs/ML_ANALYSIS.md).

## 2026-12-15 — Application stabilization

- Reviewed authentication, trading, portfolio, watchlists, history, leaderboard, the three Stock Intelligence services, backtesting and ML. Findings, changed areas, verification and release blockers are in [the stabilization audit](docs/STABILIZATION_AUDIT.md).
- Express now requires configured JWT signing, uses expiring sessions and commits validated paper orders atomically using eligible provider quotes. The existing Yahoo and optional Twelve Data integrations remain in use. History caches successful coverage in SQLite and identifies stale or incomplete coverage.
- ML training status and artifact recovery persist under the configured registry directory with a single service worker. The research-only model still withholds probabilities.
- The final disposable verification passed 42 Node tests, 14 Python tests, frontend lint and production build, both npm audits and Compose configuration validation. Live Yahoo samples and Polycab rule/evaluation/backtest/ML flows were checked in the browser. The final production bundle also passed disposable sign-in and navigation.
- Existing database records were preserved. The container image still needs a Docker build and persistence check. Already tracked local environment/database history and external provider provenance limitations remain open.

## 2026-12-15 — Repository cleanup and reproducible startup

- Removed 23,001 installed dependency paths, one local environment file, one SQLite database, five temporary diagnostics and three compiled frontend files from Git tracking. Local copies were preserved. The published stabilization tip is the recovery checkpoint.
- The backend's `npm run dev` invokes nodemon through Node directly. The backend loads private local overrides before the base environment file while preserving process environment precedence. The committed templates contain variable names and safe defaults.
- From a clean archive on Apple Silicon, `npm run install:all`, `node --test --test-timeout=10000 backend/tests/*.test.js` (42 tests), `npm --prefix frontend run lint`, and `npm run build:frontend` passed on Node 22.24.0. A new Python 3.12 environment passed all 14 ML tests after installing the XGBoost requirements and HTTP test client. Compose configuration validation passed.
- A disposable full-stack check started with the nodemon shim absent, initialized SQLite, served the built frontend, and verified sign-in, live Polycab history, rules, backtests, and withheld inference with an empty registry. An edit triggered nodemon to restart. The saved backtest reopened and SQLite integrity and foreign-key checks passed.
- A new local signing override takes effect at the next backend restart unless the process supplies its own signing key. Deployed keys and third-party provider keys require separate rotation. Prior Git history still contains the removed environment and database files.

## 2026-12-16 — Expanded Yahoo fundamentals and interactive charts

- Added a current fundamentals endpoint and a shared 20-metric catalog for the stock overview and saved rules. Yahoo Finance summaries and annual statements supply reported figures and derived ratios. Results carry currency, period, provenance and availability. Current snapshots are excluded from custom-date rule evaluation and historical backtests.
- Replaced the stock price charts in Trade Stocks and Stock Intelligence with TradingView Lightweight Charts. Chrome verified candlesticks, volume, the line view, crosshair, pan, zoom, SMA 20, fullscreen and a 390 px viewport.
- Live testing covered ten NSE stocks, 191 applicable metrics and 100 strategy executions. A current POLYCAB ROCE rule passed, and the historical run reported missing data. See the [stock-wise availability matrix and methods](docs/FUNDAMENTALS.md).
- `node --test --test-timeout=10000 backend/tests/*.test.js` passed 45 tests. `python -m unittest discover -s ml_service/tests -q` passed 14. A clean frontend `npm ci`, `npm run lint` and `npm run build` passed. The build retained the existing main-chunk size warning.

## 2026-12-16 — Daily observation stock-direction research

- Added default Stock Direction Analysis alongside the advanced Trade Outcome Analysis. Express sends Yahoo daily adjusted-close series to the existing FastAPI service. Daily model artifacts and jobs have their own owner-scoped registry and share the existing single training slot. No backtest is required to train direction models.
- Added chronological purging, held-out baseline comparisons, non-overlapping evidence checks and the stock intelligence research signal. The gate stayed closed for every live cohort evaluated.
- Verified 5-, 10- and 20-session models for POLYCAB, RELIANCE, TCS, INFY and HDFCBANK on NSE and a 5-session TCS.BO model. RELIANCE.BO reported insufficient provider history. Chrome verified training, withheld inference, model reuse, reporting charts, both ML modes, and combined HOLD.
- `node --test --test-timeout=10000 backend/tests/*.test.js` passed 47 tests. `python -m unittest discover -s ml_service/tests -q` passed 18. `npm run lint` and `npm run build` passed from the frontend directory. Results and manual workflow are in [Daily stock direction](docs/DIRECTION_ML.md).

## 2026-12-16 — Unified Stock Intelligence

- Added four independent panels for deterministic technical trend scores, historical KNN matches, unsupervised market regimes and strategy-return ranking. The strategy dataset calls the existing simulator with one fixed set of 21-session execution assumptions across all ten strategies and includes cash. Prior-only pattern and regime context, purged date groups and costed baselines guard evaluation.
- Verified genuine Yahoo candles and all four panels for POLYCAB, RELIANCE, TCS, INFY and HDFCBANK on NSE. All five strategy models completed and reused the identical model on resubmission. All stayed historical-only. Results, thresholds, setup and the demonstration workflow are in [Unified Stock Intelligence](docs/UNIFIED_INTELLIGENCE.md).
- `node --test --test-timeout=10000 backend/tests/*.test.js` passed 50 tests. `python -m unittest discover -s ml_service/tests -q` passed 23. Frontend `npm run lint` and `npm run build` passed. Chrome verified charts, training, reuse, backtest prefill and 390 px layout.

## 2026-12-16 — Beginner-friendly Stock Intelligence dashboard

- Simplified summaries across the four research panels. Market Behaviour displays observed readings, a historical condition distribution, a coloured candlestick ribbon, and completed comparable strategy windows against cash and buy-and-hold. PCA and clustering diagnostics are available in a collapsed section. The existing predictive gates remain in use.
- Advanced ML opens Trade Outcome Analysis. The Stock Direction Analysis and combined direction experiments can be reached through the documented `?experiment=direction` link.
- Yahoo verification covered POLYCAB, TCS, INFY, RELIANCE and HDFCBANK on NSE. TCS had four comparable windows and displayed insufficient evidence. The other four showed computed strategy comparisons. See the [live evidence table](docs/UNIFIED_INTELLIGENCE.md).
- `node --test --test-timeout=10000 backend/tests/*.test.js` passed 50 tests. `python -m unittest discover -s ml_service/tests -q` passed 25. Frontend `npm run lint` and `npm run build` passed. Chrome verified desktop and 390 px layouts, overlays, collapsed diagnostics, evidence states, backtest handoff and normal/experimental navigation.
