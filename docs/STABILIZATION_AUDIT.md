# Stabilization audit

The work started on `codex/stabilization` at `cc0d6e98`. The starting tree already contained uncommitted application changes, a local database and environment files. Baseline checks found 40 passing Node tests and 13 passing Python tests. The npm lint entry did not run because its vendored executable lacked permission, and invoking ESLint directly found no project configuration. The frontend is JavaScript/JSX and has no project TypeScript configuration.

## Initial issue register

| ID | Component and classification | Severity | Confirmed cause and effect | Proposed fix and verification |
| --- | --- | --- | --- | --- |
| ST-01 | Virtual orders, data integrity | Critical | Unchecked quantity conversion and symbol input can invalidate balance and holdings invariants. A deferred transaction includes the quote request and starts outside the error handler. | Validate before market access, use paise for cash, and commit with a short managed SQLite transaction. Verify order rejection, balance, holdings and concurrent orders. |
| ST-02 | Quotes, search, charts and execution, data quality | Critical | Provider errors can produce random quotes, synthetic candles and successful paper fills. Twelve Data BSE rows are labeled with NSE symbols. Quote timestamps use fetch time. | Keep Yahoo and Twelve Data. Show unavailable data, preserve provider timestamps, and require a fresh eligible quote for execution. Verify provider failures and BSE matching. |
| ST-03 | Authentication, security | Critical | A predictable JWT fallback exists, sessions have no explicit expiry, failed verification returns HTTP 500, and auth errors can include internals. | Require a configured signing secret, expire tokens, validate inputs and add bounded request throttling. Verify normal auth, expiry and failure statuses. |
| ST-04 | Release artifacts, security and persistence | Critical | Git tracks a local environment file and SQLite database. Docker copy operations can package both and overwrite installed dependencies. Production frontend defaults to a client-local API address. | Exclude runtime files from future discovery/build contexts, use same-origin in production, and document safe rotation/cleanup of already tracked data separately. Check path handling and startup failure. |
| ST-05 | Historical candles, data quality and performance | High | Refreshes across restarts repeat upstream fetches. Trailing weekday gaps and corporate-action provenance are indistinct from valid daily data. | Add versioned SQLite cache with TTL and invalidation. Preserve basis, event dates and coverage warnings. Verify rebuild, corrupt cache, expiry, and live symbols against reference data. |
| ST-06 | Backtesting and strategy analysis, data quality | High | Strategy execution can accept extreme input magnitudes and integrated analysis can calculate from incomplete or stale history. Backtests warn rather than reject unconfirmed weekdays; trades across a verified split are already rejected. | Constrain numerical range, surface freshness, and withhold results on confirmed bad input. Keep ambiguous holiday coverage distinct. Verify all ten formula suites and backtest invariants. |
| ST-07 | ML service, reliability | High | Trained artifacts persist only on a durable filesystem. Background job state and cooldowns disappear after restart. Current inference can consume history with material trailing gaps. | Persist job state with owner checks and interrupted status. Verify restart, corruption and withholding. Document durable registry configuration. |
| ST-08 | React market UI, integration | High | Search, quote selection, charts and polling let an older request update a newer selection. User restoration logs out on transient errors. Cost-basis valuation can look like a market mark. | Cancel obsolete requests, isolate auth/user changes, and show unavailable or estimated values explicitly. Verify live navigation and service failures. |
| ST-09 | Watchlists/leaderboard, reliability | Medium | Default list creation and item duplicate checks can race. Leaderboard and trade replay obscure valuation assumptions, while history ordered only by timestamps can tie. | Serialize SQLite writes, apply scoped validation, order histories deterministically and label cost-basis data. Verify concurrent list operations and existing views. |
| ST-10 | Documentation, startup and checks | Medium | The README advertises Finnhub and inconsistent capital. Startup can log a database error and exit successfully. Build and lint paths depend on local executable bits. | Correct instructions, use fail-fast startup and restore lint. Verify restart, build, dependency and tool availability. |
| ST-11 | External data limitations | High | Yahoo daily OHLC vintage, exchange holidays, historic fundamentals and corporate-action completeness are unverified. Market marks and the ML report have limited point-in-time provenance. | Label the limits, verify public samples, and preserve the research-only gate. An authoritative vintage/calendars/fundamental archive remains external. |

The existing backtest suites cover next-candle fills, costs, stop and target priority, drawdown, rollback, reopening, owner isolation and comparison. The ML baseline suite covers strict feature contracts, outcome reconciliation, purged partitions, train-only preprocessing, artifact validation and withheld inference. These are regression gates for the fixes.

## Resolution and evidence

| ID | Status | Evidence |
| --- | --- | --- |
| ST-01 | Fixed | API integration exercised invalid input, stale/ineligible prices, unaffordable buys, insufficient holdings and concurrent orders. Balance and position mutations use a shared SQLite write transaction. The unsafe ledger price-rewrite script now exits without accessing the database. |
| ST-02 | Fixed within provider capabilities | Validation accepts genuine exchange-qualified quotes and candles and returns explicit unavailable states. The fixture suite covers provider failure and stale order rejection. Public Yahoo search for Polycab returned both NSE and BSE and selecting the NSE result loaded the genuine chart. |
| ST-03 | Fixed in application | Configured signing key required at startup. Sessions use expiring HS256 tokens. Invalid sessions return HTTP 401. Login and signup have bounded throttling, normalized input and safe responses. The route integration covers owner isolation and rejected credentials. |
| ST-04 | Partially fixed | Docker contexts exclude environment files, SQLite and local dependency trees. The production frontend uses same-origin API paths. Compose validates. Git already tracks a local environment file, a SQLite database and dependency trees. Their history and sensitive values require a separately authorized cleanup. |
| ST-05 | Fixed within provider capabilities | SQLite-backed daily cache preserves original retrieval time, validates its version and payload, and supports invalidation. Automated tests cover persistent reconnect, expiry, corrupt entries and trailing gaps. Public spot checks are below. |
| ST-06 | Fixed within provider capabilities | Stale or incomplete history withholds integrated strategy signals. Backtests refuse material trailing gaps, preserve event provenance, and retain decision-prefix and next-open execution rules. The suite covers all ten strategy formulas, stop/target ordering, costs, rollback, reload and comparison. |
| ST-07 | Fixed for the supported single-worker service | Job state and cooldowns survive restarts. Published artifacts can reconcile interrupted journal writes, and uncompleted jobs restore as interrupted. Checksums and feature schema checks guard artifact loading. A restarted FastAPI service reloaded a research-only model and withheld inference. |
| ST-08 | Fixed in checked workflows | Obsolete market requests are canceled and user data is reinitialized on session change. Missing data is visible and portfolio estimates identify recorded cost basis. Live browser journeys verified draft retention, independent service failures, refresh and a 390 px viewport. |
| ST-09 | Fixed in checked workflows | Transactional watchlist writes protect default creation and duplicate checks. Trade history has stable ordering and the leaderboard identifies its cost-basis method. The integration suite exercises paper trading, positions, watchlists and leaderboard. |
| ST-10 | Improved | Backend and frontend dependencies installed from refreshed lockfiles in a disposable checkout. Lint and production build ran, the missing-signing-key startup failed as designed, and local startup plus Compose configuration were exercised. Container image build is pending because Docker's daemon was unavailable. |
| ST-11 | External limitation | Daily provider OHLC has no verified historical price vintage. Holiday and special-session coverage, completeness of historical corporate actions, and point-in-time fundamentals require authoritative archives. No inference probabilities are exposed by the research-only model. |

### Files and storage

- Express wiring and existing API routes updated in `backend/server.js`, `backend/config/database.js`, `backend/middleware/auth.js` and `backend/routes/`. New modules in `backend/config/` and `backend/market/yahoo.js` centralize signing validation, SQLite writes and provider access.
- `backend/intelligence/`, `backend/backtesting/` and `backend/ml/` now surface coverage and ML job recovery consistently. `backend/intelligence/historicalCache.js` and `backend/models/HistoricalCache.js` add the cache table through the existing startup sync. No destructive migration was run. The existing database passed a read-only SQLite integrity check and reported zero foreign-key violations. The new schema was exercised on disposable databases.
- `ml_service/` adds a persistent job journal alongside the existing private versioned artifacts. Training and model loading keep using the existing feature contract and research-only gate.
- `frontend/src/` updates auth, trading, history, portfolio and watchlist state, stock search/charts and ML status. Root Docker and Compose configuration, the two package manifests and lockfiles, `README.md`, `DEPLOYMENT.md` and service documentation were updated. Tests for the affected boundaries live in `backend/tests/` and `ml_service/tests/`.

### Live data and browser verification

Express used live Yahoo Finance daily candles and a disposable SQLite database. Values are INR exchange-session data, rounded to paise for comparison. NSE closes and volumes for 11 and 14 December 2026 matched these public references. Independent publication checks establish spot agreement with the selected feeds. The service still records provider provenance.

| Symbol | 11 December close / volume | 14 December close / volume | Public reference |
| --- | ---: | ---: | --- |
| POLYCAB.NS | 7428.00 / 226629 | 7425.00 / 248533 | [Chola Securities](https://www.cholasecurities.com/stock-market/polycab-india-ltd/26603) |
| RELIANCE.NS | 1284.70 / 13572546 | 1283.70 / 8438357 | [Chola Securities](https://www.cholasecurities.com/stock-market/reliance-industries-ltd/476) |
| TCS.NS | 2646.60 / 2690706 | 2614.50 / 2379418 | [EquityPandit](https://www.equitypandit.com/historical-data/TCS) |
| RELIANCE.BO | 1282.20 / 612997 | 1284.00 / 282709 | [Goodreturns](https://www.goodreturns.in/company/reliance-industries/) corroborated 11 December |

Some publishers differ on volume, and the BSE 14 December row is a provider observation. Yahoo's split and dividend adjustment conventions constrain interpretation of historical prices. [Yahoo Finance adjustments](https://help.yahoo.com/kb/SLN28256.html)

- Signed into the disposable app, selected Polycab, loaded 246 candles, saved an RSI rule and saw actual RSI 43.4758 evaluate as PASS. Switching to Backtesting and back preserved an unsaved rule draft.
- Ran, saved and reopened the Fibonacci backtest, and compared it with SMA Crossover on the same stock and candle range. The disposable runs showed 1.2976% and 0.918% cumulative returns respectively. Reopening loaded the saved trades and equity.
- Reloaded a previously trained version from a restarted FastAPI process. Its report remained research-only and inference returned `MODEL_NOT_VALIDATED` with the probability withheld. The existing chronological validation and leakage tests still pass.
- An invalid symbol produced independent historical/strategy errors with retry actions, while the rule remained present and returned missing data. With the ML service unreachable, Express health returned HTTP 200, ML returned `ML_SERVICE_UNAVAILABLE`, and the live stock and strategy views remained available.

### Open release items

- Review the tracked environment file and SQLite history before any publication. Coordinate credential rotation and removal of tracked private artifacts with the repository owner. The stabilization run did not inspect secret values or change the live database.
- Start Docker and build the image against current base layers. Then verify mounted SQLite persistence across a container restart. Local Compose syntax and native dependency installs passed.
- For exchange-grade research, source authoritative trading sessions, corporate-action history, timestamped fundamentals and archival OHLC vintages. Current rule evaluation and model reports retain their data-quality gates.
- The frontend has no configured type checker or component test runner. Lint, production build and browser workflows are the current frontend checks. The production build reports an oversized main chunk.

## Regression and release checks

| Check | Before | After |
| --- | --- | --- |
| `node --test --test-timeout=10000 backend/tests/*.test.js` | 40 passed | 42 passed with the refreshed backend lockfile on macOS Node 22.24.0 and 26.11.1 |
| `python -m unittest discover -s ml_service/tests -v` | 13 passed | 14 passed in the isolated Python 3.12 environment with XGBoost and OpenMP |
| `npm --prefix frontend run lint` | Vendored shell entry failed, then ESLint reported missing configuration | Passed with the refreshed lockfile and flat config on macOS Node 22.24.0 and 26.11.1 |
| Vite production build | Previous build had a main-chunk warning | Passed with an empty environment directory on macOS Node 22.24.0 and 26.11.1. Both produced the same asset hashes. The main chunk is 861 kB minified and 247 kB gzip. |
| `npm ci` and `npm audit --json` | Backend audit identified 26 findings, including four critical. Frontend runtime audit identified two findings, and the full frontend audit after the runtime update still identified seven development-tool findings. | Clean installs succeeded and both full audits returned zero known advisories. Verification used Node 26 on macOS. |
| `docker compose config --quiet` | Runtime secrets and app/database paths required review | Passed with disposable configuration. |
| Express CLI with missing signing key or invalid SQLite path | Startup could fall back or complete without a listener | Both cases reported the configuration failure and returned exit status 1. |
| Final production-bundle browser smoke | — | Disposable signup, logout, sign-in and navigation to Stock Intelligence passed on the same-origin Express build. |

Dependency findings were tracked as ST-12, critical for backend runtime packages and high for the frontend toolchain. The refresh removed unused MongoDB and MySQL drivers, updated the SQLite native package and React Router, and patched vulnerable transitive versions. Frontend development tooling moved to Vite 8 and ESLint's flat configuration. The selected ESLint 9 release has a retirement warning, so plan the next lint-major upgrade with plugin compatibility checks. The npm result is a snapshot of published advisories for these lockfiles.

For manual verification, start with the [local startup guide](../README.md), sign in, search for Polycab, select its NSE row, save an RSI rule, run and reopen backtests and compare strategies on the same range. Inspect the model report and verify inference remains withheld for a research-only model. Stop the optional FastAPI service and refresh the same page to confirm stock chart and strategy access continue. Use a dedicated test database for these checks.
