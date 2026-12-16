# Unified Stock Intelligence

The **Unified intelligence** tab contains four independent panels. Express loads and normalizes Yahoo historical OHLCV. It computes deterministic technical scores and prepares a shared, chronological feature series for the existing FastAPI service. FastAPI finds similar observations, classifies market regimes and evaluates strategy-return models. The strategy generator calls the existing Express backtesting engine internally. It creates no saved backtests and has no batch-backtesting UI. The existing Stock analysis, Backtesting and advanced ML tabs remain available.

## Data and technical trends

Trend scores use daily closes and exact 1, 5, 21 and 252-session offsets. A 252-session return requires 253 closes. The technical panel uses up to two years for warm-up. The longer panels use 5 or 10 calendar years of available provider history. The ongoing IST date is excluded. Known splits, identifiable missing candles, and gaps longer than seven calendar days create new segments. A feature or subsequent outcome window stays within its segment. A stale series, ambiguous duplicate, unsupported currency or unlocated invalid candle can block the longer analyses. Yahoo's provider OHLC basis is used consistently for these panels. Cash dividends are excluded from the price-return labels, and provider revisions or unreported events may still affect results. [Yahoo historical prices and adjustments](https://help.yahoo.com/kb/SLN28256.html)

For 1D, 1W, 1M and 1Y respectively, the SMA and EMA lookbacks are 5, 10, 21 and 200 sessions. RSI and simple mean true range use 7, 10, 14 and 30 sessions. MACD uses half the moving-average lookback as its fast period, with a minimum of three, and the moving-average lookback plus five as the slow period. The previous range uses 5, 10, 21 and 63 closes. Relative volume compares that span with the immediately preceding span.

Each signed contribution is clipped to [−1, 1]. The moving-average distances use twice the ATR-derived price scale. MACD divided by close uses the ATR scale. RSI measures distance from 50 divided by 25. Horizon returns and momentum use a volatility scale that grows with the square root of the horizon. Volume above its preceding average supports the realized direction. Market structure places the latest close within the preceding high-low closing range. The category weights are 30% trend, 25% momentum, 20% return, 15% volume and 10% structure. Indicators within a category share its weight. The score is `50 + 50 × weighted signed total / available weight`. At least 70% coverage and a realized horizon return are required. Missing contributions are shown and excluded. Bands are strongly bearish below 20, bearish below 40, neutral through 60, bullish through 80, and strongly bullish above 80.

## K-nearest historical patterns

Core features include 1-, 5-, 21- and 63-session returns, normalized RSI and MACD, SMA distances, realized volatility, ATR, relative volume, Bollinger width, 63-session drawdown, market structure and short-horizon trend scores. Eligible candidates have complete feature vectors and have finished all 21 subsequent sessions before the anchor date. The normalizer fits only that eligible past pool. Distance is the root mean squared standardized feature difference. Similarity is `100 / (1 + distance)`, a ranking measure. The search chooses up to eight matches at least 22 sessions apart and requires at least four from a pool of 50. A return within ±0.1% is neutral.

The interface compares match outcomes with the full eligible historical pool for 1, 5 and 21 sessions. The chronological benchmark compares the mean neighbour return with the historical pool mean on up to 12 pre-spaced late-history anchors. It reports mean absolute error on mature outcomes. These sample frequencies have no probability calibration. A return observation may count in the unconditional baseline even if it overlaps another observation, so sample sizes and independence differ between the two groups.

## Market Behaviour

The main panel starts with the market condition and four readings from the most recent completed candle. Recent volatility annualizes the standard deviation of 20 daily returns. Trend strength uses the existing monthly trend score. Momentum is the 21-session return, and market structure shows where the close falls inside the preceding 21 closing prices. The historical distribution groups classifications by direction and volatility. The colour band above the candlesticks uses those same labels, with the condition shown when inspecting a session. Sessions without classifications leave gaps in the band.

The strategy comparison uses completed, non-overlapping 21-session windows in the classified chronological tail that started with the same direction and volatility label as the latest session. It needs at least eight comparable windows and three active windows per strategy to show up to three results. Returns are net of simulated costs. Inactive windows count as zero in the average, and cash and costed buy-and-hold use the same sample. Sparse coverage produces an explicit insufficient-evidence state.

PCA and validation scores are available under **Model Methodology & Validation**. The panel flags a silhouette below 0.25 or chronological stability below 0.50 as weak for interpretation, and marks unavailable checks separately. These are display thresholds. The clustering, training and publication criteria are the ones described below. [Silhouette interpretation](https://scikit-learn.org/stable/modules/generated/sklearn.metrics.silhouette_score.html) · [Adjusted Rand score](https://scikit-learn.org/stable/modules/generated/sklearn.metrics.adjusted_rand_score.html)

### Market regime methodology

K-Means uses four reproducibly seeded clusters. Features include momentum, SMA distance, MACD, volatility, ATR, volume, Bollinger width, drawdown and market structure. A standard scaler and K-Means fit only the initial 60% of calendar-index observations after filtering incomplete feature rows. The chronological tail is classified by that frozen model. Cluster descriptions come from inverse-scaled centroids. The mean of 21- and 63-session return and SMA distance determines bullish, bearish or sideways at thresholds ±1.8%. A separate high-volatility label requires at least 1.25 times the training median volatility. PCA fits on the same training data and provides display coordinates only. [Scikit-learn K-Means](https://scikit-learn.org/stable/modules/generated/sklearn.cluster.KMeans.html)

The panel reports out-of-sample silhouette, minimum standardized centroid distance and adjusted Rand agreement when a separate chronological 60–80% model can classify the common final segment. A negative or near-zero stability score indicates weak agreement. Cluster return statistics describe completed historical horizons. Chart markers show observed cluster changes between consecutive classifiable sessions. Degenerate clusters and short samples return an explicit insufficient-data state.

## Strategy dataset, training and publication

Each sampled observation date shares one history prefix across the ten registered strategies. Daily decisions are cached by strategy and date. Labels use exactly the next 21 available sessions, with a first eligible order at the next open. The existing engine resets to INR 10 lakh for each window, uses 100% of available cash, charges 0.1% brokerage and 0.05% slippage per side, interprets potential signals, and liquidates at the final close. Strategy defaults are fixed, with a 61.8% crossing rule for Fibonacci. When a strategy lacks a valid decision throughout a window the entire date group is excluded. Inactive but eligible strategies remain distinct from losses. Buy-and-hold uses the same engine, costs and capital, and cash earns zero. No outcome crosses a known segment boundary.

Features include all four trend scores, the shared technical vector, strategy identity, fixed strategy parameters represented by the versioned catalog, a prior-only regime, past KNN statistics and prior mean strategy returns and activity from windows already closed. A new regime context model fits on past observations at 63-session boundaries. Each pattern context fits its scaler on mature historical candidates before its own anchor. The newest candle is held for the current evaluation. A fixed cohort stride adapts to series length to limit the number of simulated dates. Reductions from sampling, warm-up, corporate actions and invalid group coverage explain why eligible dates are fewer than daily candles.

All strategies from a date stay in one partition. Chronological 60/20/20 windows purge every earlier outcome that reaches a later partition. Two bounded expanding folds select hyperparameters using training only, with imputers fit separately per fold. XGBRegressor is primary. Random Forest Regressor is evaluated on validation. The held-out test is evaluated once for XGBRegressor. Scores include MAE, RMSE, per-date Spearman with average tie ranks, and expected Top-1/Top-3 hit rate under uniform ordering of tied predictions. A true return tied for best counts as a hit. Constant vectors do not contribute to mean Spearman. [XGBoost regressor documentation](https://xgboost.readthedocs.io/en/stable/python/python_api.html#xgboost.XGBRegressor)

For the economic comparison, use non-overlapping evaluation windows, compound net window returns, report endpoint drawdown and annualize window Sharpe using 252/21. The deterministic portfolio chooses cash on exact ties, then catalog order. Baselines are the historical training mean, regime-conditioned training mean, fixed SMA, cash and costed buy-and-hold. Fixed SMA provides a policy hit rate and investment returns. It does not publish a fabricated return estimate or regression score.

Predictive ranking requires validation MAE to match or improve on Random Forest. Both validation and test require eight independent outcome windows, mean Spearman at least 0.05, MAE at least 2% below both return prediction baselines, Top-1 hit rate at least as high as the strategy baselines, and net return at least 0.5 percentage points above each economic baseline. A compatible approved model must be within 90 calendar days of cutoff and forecast a subsequent observation. Otherwise the historical ranking orders observed mean returns across independent windows, with regime-matched windows used when eight are available. Its suitability score is relative rank, with equal returns tied. An all-tied list receives 50. Per-row data includes activity, trade win rate, profit factor and the greater of within-window and aggregated endpoint drawdown. Approved rows also show the largest model contributions from the current input. Every signal is for research.

## Local setup and demonstration

1. Start Express, React and the existing FastAPI service with the [ML setup](ML_ANALYSIS.md). Install the XGBoost requirements and OpenMP runtime for model training where required. Set training access in `ML_TRAINER_USER_IDS`. One FastAPI training slot is shared with the two advanced engines.
2. Open **Unified intelligence**, select `POLYCAB.NS`, and run five years. Compare trend horizons. Choose a historical match and inspect its candlesticks, realized outcomes and benchmark errors.
3. Inspect Market Behaviour, the historical condition ribbon and the strategy comparison. Open Model Methodology & Validation to compare silhouette with chronological stability and inspect the PCA view.
4. Train the strategy model. Compare validation and test benchmarks, and explain why the historical ranking remains visible if the predictive gate fails. Open a ranked strategy in the standard backtest form.
5. Switch to **Stock analysis** for fundamentals and saved rules, or **Advanced ML** for Trade Outcome Analysis. The direction experiment has a separate opt-in URL described in the [direction guide](DIRECTION_ML.md).

Express keeps a bounded five-minute in-memory cache of shared candles, features and computed strategy labels. It coalesces preparation and runs one internal label generation at a time. Model training runs in the existing background worker. Evaluation metadata, jobs and model versions are owner-scoped in private `ML_ARTIFACT_DIR/strategy-ranking/` and use the existing checksum and runtime checks. Identical datasets reuse their compatible saved model. Yahoo completion, the optional native XGBoost runtime and local artifacts are dependencies for their respective panels. Other panels report independently.

## Verified results

On 16 December 2026, the five requested NSE symbols were verified with genuine candles through 15 December. All five strategy models trained and reused the same artifact on a second request. The predictive gate stayed closed in every run. The dashboard showed historical rankings and withheld estimated returns.

| Symbol | Lookback | 1D / 1W / 1M / 1Y scores | KNN eligible / independent | 21-session KNN / baseline MAE | Current regime | Silhouette / stability |
| --- | ---: | --- | --- | --- | --- | --- |
| POLYCAB.NS | 5 y | 44.6 / 45.2 / 39.6 / 33.6 | 1150 / 8 | 9.81 / 9.16 | Sideways consolidation | 0.204 / 0.360 |
| RELIANCE.NS | 10 y | 28.8 / 22.9 / 29.3 / 33.4 | 2217 / 8 | 7.10 / 6.51 | Bearish trend | 0.236 / 0.335 |
| TCS.NS | 5 y | 47.8 / 53.6 / 64.8 / 60.3 | 1150 / 8 | 7.71 / 8.00 | Bullish trend | 0.161 / 0.260 |
| INFY.NS | 5 y | 31.5 / 38.1 / 51.0 / 41.4 | 1150 / 8 | 7.87 / 7.49 | Bullish trend | 0.179 / 0.353 |
| HDFCBANK.NS | 10 y | 59.7 / 61.8 / 74.0 / 65.5 | 2217 / 8 | 7.81 / 7.41 | Bullish trend | 0.283 / 0.334 |

| Symbol | Train / validation / test dates | Test MAE | Test Spearman | XGB test net | Historical average net | Cash | Buy-and-hold test net | Ranking |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| POLYCAB.NS | 98 / 31 / 34 | 3.445 | 0.042 | 6.49% | 7.02% | 0.00% | -3.42% | Historical only |
| RELIANCE.NS | 91 / 30 / 31 | 2.049 | -0.158 | -15.79% | -24.85% | 0.00% | -12.04% | Historical only |
| TCS.NS | 98 / 31 / 34 | 3.604 | 0.005 | -12.21% | -9.01% | 0.00% | -23.25% | Historical only |
| INFY.NS | 98 / 31 / 34 | 2.393 | 0.102 | 2.61% | -5.23% | 0.00% | -30.35% | Historical only |
| HDFCBANK.NS | 89 / 29 / 30 | 1.998 | 0.015 | 15.46% | 18.97% | 0.00% | 18.35% | Historical only |

Net figures are compounded from non-overlapping test windows under the fixed simulation policy. Positive results in one window, better results than buy-and-hold, and descriptive cluster scores do not demonstrate robust predictive advantage. Current provider revisions, few independent evaluation windows and changing market structure remain limitations.

Disposable Chrome verification exercised trend controls, both chart panels, training and version reuse, the handoff to a populated RSI backtest form, fundamentals, advanced ML navigation and a 390 px viewport. The full backend suite passed 50 tests, the Python suite passed 23, and frontend lint and the production build passed. The build retains its existing entry-bundle size warning.

### Market Behaviour presentation check

The same five Yahoo stocks were checked after the dashboard refinement. Comparable windows and highest observed strategy averages are listed below. A positive historical average still describes a simulation on the matched windows.

| Stock | Comparable 21-session windows | Highest shown strategy average | Buy-and-hold average |
| --- | ---: | --- | ---: |
| POLYCAB.NS | 11 | RSI +0.97% | +0.51% |
| TCS.NS | 4 | Insufficient evidence | — |
| INFY.NS | 13 | SMA Crossover −0.23% | −4.11% |
| RELIANCE.NS | 12 | Bollinger Bands +1.07% | −0.08% |
| HDFCBANK.NS | 22 | Fibonacci Retracement +0.72% | −0.34% |

Cash averaged 0% by construction. It exceeded every displayed strategy average for INFY. All five stability scores were below the presentation threshold, and four of the five silhouette scores were below their presentation threshold. The research ranking continued to withhold estimates in the disposable verification accounts.
