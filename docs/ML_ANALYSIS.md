# ML strategy outcome analysis

The default ML Analysis mode trains stock direction models from daily Yahoo observations. Use **Trade Outcome Analysis** for the saved-backtest workflow described here. [Daily stock direction method and results](DIRECTION_ML.md)

Open **Stock Intelligence → ML Analysis** and choose a saved execution profile. The analysis describes historical completed trades and, when a model clears validation and the current profile qualifies, estimates the probability that an eligible entry would have a positive net outcome under the recorded historical simulation policy.

## Architecture and local setup

- [Express integration](../backend/ml) authenticates the app user, scopes all saved backtest lookups to that user, exports the existing recorded decisions and outcomes, and rebuilds the latest eligible decision through the existing historical feed, strategy engine, rule evaluator, and technical indicators.
- [FastAPI service](../ml_service) validates its versioned input, builds features and labels, runs chronological evaluation in a background worker, persists model reports and artifacts, and performs inference. It receives JSON from Express and has no access to the app database.
- [React ML Analysis](../frontend/src/components/ml) shows job status, model versions, model comparison, historical summaries, feature importance, and evaluated filter hypotheses. Accepting an available hypothesis creates a separate rule using the existing owner-scoped rules API logic.

Python 3.12 was used for verification. From the repository root:

```sh
python3.12 -m venv ml_service/.venv
ml_service/.venv/bin/python -m pip install -r ml_service/requirements.txt
```

To include XGBoost, install from `ml_service/requirements-xgboost.txt` instead. macOS needs a compatible OpenMP runtime for the wheel. [XGBoost installation guide](https://xgboost.readthedocs.io/en/stable/install.html)

Supply these variables through your local process environment or secret manager. Use the same private `ML_SERVICE_TOKEN` in both processes. Restrict the service port to loopback or a trusted private network.

| Variable | Process | Purpose |
| --- | --- | --- |
| `ML_SERVICE_TOKEN` | Express and FastAPI | Shared service authentication secret. |
| `ML_SERVICE_URL` | Express | Internal origin such as `http://127.0.0.1:8000`. |
| `ML_TRAINER_USER_IDS` | Express | Comma-separated app user IDs allowed to validate training data and start jobs. An empty allow-list grants no training access. |
| `ML_ARTIFACT_DIR` | FastAPI | Optional private storage directory. Defaults to Git-ignored `ml_service/artifacts/`. |

Start FastAPI with:

```sh
ml_service/.venv/bin/python -m uvicorn ml_service.app:app --host 127.0.0.1 --port 8000
```

Start Express and Vite through their existing commands with the above configuration. Sign in and create the desired backtests. In ML Analysis, choose up to 16 runs under **Training**, validate the dataset, then start training. The service reports insufficient data when the usable cohort is too small. One job runs per Python process, with at most four starts per hour per trainer and at least one minute between starts. Run one worker for the local service. Completed models and recent job statuses survive restart. An interrupted job is marked as such and can be submitted again. Registry and job storage use the same private directory.

## Contract and feature schema

`decision-v1` keeps the raw training inputs in three groups.

| Group | Fields |
| --- | --- |
| Run provenance | Owner-scoped backtest ID, canonical symbol, strategy type and parameters, original rule snapshot, execution policy, engine version, source, price vintage, and candle hash. |
| Decision | Stable trade ID, decision date, feature date, close phase, OHLCV, current and prior technical snapshots, strategy and entry signals, rule condition counts, and optional MACD histogram and Fibonacci trigger reference. |
| Outcome | Entry and exit dates and prices, quantity, gross/net P&L, brokerage, slippage, holding duration, return, exit reason, and exit drawdown. |

The label `positive_strategy_outcome` is 1 if net P&L after brokerage and slippage is greater than zero, and 0 for negative or zero P&L. Completed outcomes must reconcile to fill prices, quantity, gross P&L and costs at paisa precision. Open/incomplete trades and forced end-of-run exits are excluded. Exact replay duplicates collapse to one record. Conflicting repeats are excluded. Overlapping trades on the same stock, including across strategy variants, contribute only the first eligible trade. Provider OHLC vintage is unverified, so the results remain research evidence.

The shared training and inference projection uses daily change, intraday range and body ratios, close relative to SMA 20 and EMA 12, RSI 14, MACD divided by close, MACD histogram divided by close when the strategy exposes it, log volume, volume relative to the prior session, close relative to a selected Fibonacci reference, rule pass fraction, the potential-entry flag, strategy one-hot fields, and supported numeric strategy parameters. Rolling positive rate and maximum observed exit drawdown use up to 20 outcomes for the exact same execution profile within 365 days, **strictly before the decision date**. The count of those outcomes is a separate input. Historical fundamentals stay outside the model schema. Missing fields follow the same training-fitted imputation pipeline.

The validation contract rejects unknown decision fields, including look-ahead fields, and checks that the feature, market, and decision dates agree. Trades must enter after the decision close. Features use the persisted decision snapshots at training time and the same Node calculation paths at inference. Raw datasets are held in memory for this phase. The trusted model artifact retains compact dated outcomes for rolling inputs rather than a separate candle or raw feature export.

## Validation methodology

- Group by decision date and partition earliest 60%, next 20%, and latest 20% into training, validation, and final test. Purge any training or validation label whose exit is on or beyond the next split's first date. Require 120 eligible trades across at least 30 dates, at least 60/20/20 samples after purging, and at least five observations of each outcome in each split.
- Fit imputation and model parameters on the training split only. Logistic Regression uses a standard scaler, the default L2 strength equivalent to `C=1`, a 500-iteration limit and seed 23. Random Forest uses 120 trees, depth 5, at least 10 observations per leaf, one worker and seed 23. Optional XGBoost uses 100 trees, depth 3, rate 0.05, child weight 5, 0.8 row and column sampling, L2 4, L1 0.5, one worker, histogram trees, log-loss and seed 23. The fixed regularized boosting configuration keeps the final test outside early stopping and tuning.
- Select the candidate with the lowest validation Brier score, breaking ties on F1. Evaluate only the selected candidate and training-prevalence baseline on the untouched final period. The selected model must improve Brier score over the prevalence baseline and exceed 0.5 ROC-AUC on both validation and final test. The reports also show accuracy, precision, recall, F1, average precision, confusion matrices and five reliability bins. AUC and average precision are omitted for one-class evaluations.
- Refit the chosen algorithm in expanding, purged pre-test folds where both outcomes have enough support. Permutation importance measures the rise in validation Brier score after shuffling one column; native forest impurity or boosted gain is supplementary where available. Feature importance remains associational. [scikit-learn time-series splitting](https://scikit-learn.org/stable/modules/generated/sklearn.model_selection.TimeSeriesSplit.html), [permutation importance](https://scikit-learn.org/stable/modules/permutation_importance)
- An inference requires a holdout-approved compatible artifact, at least 15 exact-profile observations, a decision date after the latest known outcome, an eligible BUY entry, and required RSI, SMA and daily-change inputs. The registry versions reports and checksums artifacts, checks schema and dependency compatibility, and caches up to four loaded trusted pipelines. Keep its storage directory private because joblib is a trusted-file format.
- Candidate RSI filters are discovered on training trades only. The chosen threshold must improve both mean net return and the positive-outcome rate against the same profile's original trades in later validation and final test slices, with minimum retained and excluded counts. The filtered-ledger evaluation does not replay changes to capital or subsequent signals. Save a supported hypothesis as a separate rule explicitly, then run a fresh comparison backtest before drawing conclusions about the modified policy.

## Endpoints

| Express endpoint | Private FastAPI endpoint | Purpose |
| --- | --- | --- |
| `GET /api/ml/status` | `GET /health` | Service availability and the signed-in user's training permission. |
| `GET /api/ml/models` | `GET /models` | Owner's evaluated model versions and registry status. |
| `GET /api/ml/models/:version` | `GET /models/:version` | Dataset counts, validation, final test, walk-forward report, features and hypotheses. |
| `POST /api/ml/dataset/validate` | `POST /dataset/validate` | Validate selected saved runs using `{ "runIds": [...] }`. Trainer access required. |
| `POST /api/ml/train` | `POST /training/run` | Queue a background run using `{ "runIds": [...] }`. Returns HTTP 202. Trainer access required. |
| `GET /api/ml/training/latest` | `GET /training/latest` | Recover the owner’s latest job after a reload or restart. Trainer access required. |
| `GET /api/ml/training/:jobId` | `GET /training/status/:jobId` | Poll the owner's job status and resulting model version. |
| `POST /api/ml/analyze` | `POST /analysis/evaluate` | Analyse the latest completed session using `{ "runId": ... }` and the saved execution policy. |
| `POST /api/ml/recommendations/save` | Model report read through Express | Explicitly save a persisted hypothesis as a separate rule using `version`, `profileId` and `suggestionId`. |

Analysis can return `MODEL_NOT_TRAINED`, `MODEL_NOT_VALIDATED`, `MODEL_UNAVAILABLE`, `INSUFFICIENT_DATA`, `NO_ENTRY_SIGNAL`, or `AVAILABLE`. Only `AVAILABLE` carries a probability. The public API exposes model version, feature schema, data date, profile support and validation status. Artifact paths, tokens and Python exceptions stay within the service.

## Reproducing verification

```sh
node --test --test-timeout=10000 backend/tests/*.test.js
ml_service/.venv/bin/python -m pip install 'httpx>=0.28,<1'
ml_service/.venv/bin/python -m unittest discover -s ml_service/tests -v
```

Tests cover label reconciliation, duplicates and overlaps, future-feature rejection, matching train/inference vectors, outcome embargoes, final-test isolation, preprocessing isolation, numerical metrics, model and artifact loading, corrupt files, owner authorization, timeouts, job states, and rule-copy approval. The real-data test uses a separate SQLite database and artifact directory. No test market fixtures flow into the live UI.

### Real-data evaluation on 2026-12-15

A disposable verification run used Yahoo Finance daily candles from 3 January 2022 through 30 September 2026. Backtests used RSI(14) with oversold 45 and overbought 55, potential signals enabled, a 3% stop, a 4% target, 10% cash sizing, 0.1% brokerage and 0.05% slippage per order. The successful NSE cohorts were POLYCAB, TCS, INFY, ICICIBANK, SBIN, LT, HINDUNILVR, SUNPHARMA, TITAN, MARUTI, ASIANPAINT, HCLTECH and ITC. Three other requested symbols were excluded because the provider reported splits in the range.

From 1,070 simulated trades, validation retained 656 unique eligible examples, 290 positive and 366 non-positive. Eight outcomes were purged at split boundaries. The final split sizes were 396 training (186 positive), 108 validation (49 positive), and 144 final test (55 positive).

| Model | Validation Brier ↓ | Validation ROC-AUC | Validation accuracy | Validation F1 |
| --- | ---: | ---: | ---: | ---: |
| Majority baseline | 0.2481 | 0.5000 | 0.5463 | 0.0000 |
| Logistic Regression | 0.2722 | 0.4476 | 0.4722 | 0.4571 |
| Random Forest | 0.2531 | 0.5126 | 0.5000 | 0.5000 |
| XGBoost | 0.2701 | 0.4708 | 0.4352 | 0.4404 |

Random Forest had the lowest validation Brier score among the fitted models. On the 144-trade final test it scored 0.2489 Brier, 0.5416 ROC-AUC, 0.4861 accuracy, and 0.4559 F1. The majority baseline scored 0.2438 Brier and 0.6181 accuracy. Expanding pre-test folds scored Brier 0.2625, 0.2266, 0.2479, and 0.2617, on 55, 44, 44, and 84 examples. The final verification model version was `v1-beb58b86d4174641aa3b81b71dd8429f`, classified `RESEARCH_ONLY`. The POLYCAB profile displayed 55 historical trades and a withheld estimate in the browser. It offered no evaluated filter hypothesis. No verification artifacts were copied to the application's model directory.
