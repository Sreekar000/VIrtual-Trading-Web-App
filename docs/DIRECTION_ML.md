# Stock Direction Analysis

Open `/intelligence?experiment=direction` on your app and choose **Advanced ML** to reveal the Stock Direction Analysis experiment. Enter an NSE or BSE symbol, choose 3, 5, or 10 calendar years and a 5, 10, or 20 trading-session horizon, then select **Train Model**. Express fetches available Yahoo daily history and starts a background job in the existing FastAPI service. Select **Analyse Stock** after training, or open a saved evaluation. **Retrain** starts a new evaluation for the same selection. **Trade Outcome Analysis** in Advanced ML uses saved backtests.

Run the FastAPI service using the [existing setup](ML_ANALYSIS.md). For all three candidate algorithms, install `ml_service/requirements-xgboost.txt` and a compatible OpenMP runtime if your platform requires it. Express must use the same `ML_SERVICE_TOKEN` as FastAPI and set `ML_SERVICE_URL`. Add authorized app user IDs to Express's `ML_TRAINER_USER_IDS`; other accounts can inspect their own models and run inference. Use one FastAPI worker. Both engines share one training slot, and direction training allows at most four starts per account per hour with a one-minute minimum interval. An identical compatible dataset reopens the existing version unless **Retrain** is selected.

## Data, features and labels

Express uses the existing Yahoo Finance client with a separate bounded in-memory cache for adjusted daily observations. Market and backtest routes continue to use their existing OHLCV contract. Direction history excludes the ongoing IST date and rejects stale provider series, duplicates and unlocated invalid candles. Known missing dates form warm-up and label boundaries without filling in prices. Requested years are calendar lookback windows. Availability depends on the listing date and provider history.

The stock-direction sample uses normalized SMA 20/50/200 and EMA 12/26 relationships, Wilder RSI 14 and ATR 14, MACD with its signal and histogram, Bollinger position and width, annualized 20-session volatility, 1/5/10/20-session returns and rate of change, ATR-scaled momentum, relative volume and volume changes, and causal SMA/EMA crossover, RSI zone, MACD cross and Bollinger breakout signals. Feature windows reset at provider-reported splits, known missing dates, and at gaps longer than seven calendar days. Each segment needs 200 observations. Zero or undefined volume ratios may be imputed using the fitting partition only. Technical features use the Yahoo OHLC prefix through the observation close. The dataset contains no current fundamental values.

Labels are positive when the Yahoo adjusted close after the selected number of sessions strictly exceeds the observation-date adjusted close. Down and unchanged share the other class. Labels spanning reported splits or long gaps are excluded. The newest completed candle is reserved for prospective analysis, and the preceding completed candle is the model cutoff. Yahoo adjusts prior prices for distributions and splits. The library uses the provider's current historical representation, which can incorporate subsequent data repairs. [Yahoo adjusted close methodology](https://help.yahoo.com/kb/SLN28256.html)

## Training and evidence gate

- Allocate eligible observation rows chronologically 60/20/20. Purge training and validation labels that reach into the following partition. After purging, require at least 120 training rows and 50 validation and test rows, with at least 15 examples per training class and 10 per validation and test class.
- Fit Logistic Regression, Random Forest and, when available, XGBoost. Two bounded settings per algorithm are compared using up to two expanding, purged folds inside training. Preprocessing is fit per fold, then fit on the training partition for each selected setting. Validation Brier selects one algorithm. Only that algorithm receives an untouched final test evaluation. [Chronological validation](https://scikit-learn.org/stable/modules/cross_validation.html#time-series-split)
- Compare the majority class from training and a smoothed historical frequency using at most the last 126 labels realized strictly before each observation. Both validation and test must reach balanced accuracy and ROC-AUC of at least 0.53, and beat both baselines' Brier by at least 0.005.
- Also check greedily spaced non-overlapping outcomes in each partition. Both partitions need eight such outcomes, at least two per class, and a lower Brier score than either baseline in that subset. The app reports exactly which check passed. A failed gate still saves the evaluation and shows **Insufficient predictive evidence** without publishing probabilities.
- Evaluation includes accuracy, balanced accuracy, precision, recall, F1, ROC-AUC, Brier, confusion matrix, and five test reliability bins. The probabilities are native model scores assessed for reliability. Feature importance measures the validation Brier increase under feature permutation and is associative. [Permutation importance](https://scikit-learn.org/stable/modules/permutation_importance.html)
- The interactive history chart shows realized adjusted returns by observation date. Approved models also display held-out upward scores. Historical returns use overlapping windows and omit costs, slippage, and trading constraints.

Models are versioned by owner, symbol, years, horizon, feature schema and training cutoff in the existing private artifact directory under `direction/`. Test reports and the training journal persist there. Inference verifies artifact checksum, feature schema, runtime versions and scope. It requires a usable completed candle strictly after the training cutoff and within 90 calendar days. Use the saved test explanation alongside any prediction.

## Combined research signal

With the experiment enabled, open the preset-period Stock analysis view and choose an evaluated direction period and horizon and select **Evaluate combined signal**. An approved model must assign at least 60% upward probability for BUY or at most 40% for SELL. The technical strategy must give the same explicit signal on the same daily observation. Every enabled saved rule must pass and support that direction. Failed, missing, conflicting or HOLD evidence yields HOLD. No enabled rules leaves the strategy and model checks in effect. Rules can use current fundamentals in this current analysis only. The latest saved backtests for that stock and strategy appear as historical context because their dates and settings may differ. Combined outputs are research signals and never place orders.

## Verification

Live Yahoo observations through 15 December 2026 were evaluated on 16 December 2026. The five NSE symbols ran at every horizon, with TCS.BO and RELIANCE.BO as additional coverage checks. All 16 trained runs stayed research-only and withheld direction probabilities. Yahoo returned 22 usable RELIANCE.BO candles for the requested window, below the 200-candle feature warm-up.

| Symbol | Years | Horizon | Eligible observations | Train / validation / test | Selected model | Test ROC-AUC | Test Brier | Frequency Brier | Status |
| --- | ---: | ---: | ---: | --- | --- | ---: | ---: | ---: | --- |
| POLYCAB.NS | 3 | 5 | 534 | 315 / 102 / 107 | XGBoost | 0.5553 | 0.2546 | 0.2625 | Research only |
| POLYCAB.NS | 3 | 10 | 529 | 307 / 96 / 106 | Random Forest | 0.2998 | 0.3313 | 0.3084 | Research only |
| POLYCAB.NS | 3 | 20 | 519 | 291 / 84 / 104 | Logistic Regression | 0.1944 | 0.3788 | 0.3163 | Research only |
| RELIANCE.NS | 5 | 5 | 826 | 490 / 160 / 166 | Random Forest | 0.6189 | 0.2553 | 0.2552 | Research only |
| RELIANCE.NS | 5 | 10 | 816 | 479 / 153 / 164 | Logistic Regression | 0.4994 | 0.3545 | 0.2473 | Research only |
| RELIANCE.NS | 5 | 20 | 796 | 457 / 139 / 160 | Logistic Regression | 0.5280 | 0.3127 | 0.2576 | Research only |
| TCS.NS | 3 | 5 | 534 | 315 / 102 / 107 | Random Forest | 0.6269 | 0.2426 | 0.2756 | Research only |
| TCS.NS | 3 | 10 | 529 | 307 / 96 / 106 | Random Forest | 0.7461 | 0.2058 | 0.3145 | Research only |
| TCS.NS | 3 | 20 | 519 | 291 / 84 / 104 | Logistic Regression | 0.5838 | 0.3819 | 0.3252 | Research only |
| INFY.NS | 5 | 5 | 1030 | 613 / 201 / 206 | Random Forest | 0.4602 | 0.2659 | 0.2600 | Research only |
| INFY.NS | 5 | 10 | 1025 | 605 / 195 / 205 | Random Forest | 0.4542 | 0.3131 | 0.2842 | Research only |
| INFY.NS | 5 | 20 | 1015 | 589 / 183 / 203 | Logistic Regression | 0.6211 | 0.3481 | 0.2872 | Research only |
| HDFCBANK.NS | 10 | 5 | 1857 | 1109 / 366 / 372 | Logistic Regression | 0.4797 | 0.2516 | 0.2525 | Research only |
| HDFCBANK.NS | 10 | 10 | 1842 | 1095 / 358 / 369 | Logistic Regression | 0.5427 | 0.2469 | 0.2670 | Research only |
| HDFCBANK.NS | 10 | 20 | 1812 | 1067 / 342 / 363 | Logistic Regression | 0.4037 | 0.2469 | 0.2707 | Research only |
| TCS.BO | 5 | 5 | 415 | 244 / 78 / 83 | Random Forest | 0.5962 | 0.2523 | 0.2536 | Research only |
| RELIANCE.BO | 3 | 5 | 0 | — | — | — | — | — | Insufficient data |

Chrome exercised training, evaluation and historical chart rendering, withheld inference, version reuse, training history, the advanced mode and combined HOLD on a disposable account. This also passed at 390 px. Node passed 47 tests, Python passed 18, and frontend lint and the production build passed. The existing main bundle size warning remains.
