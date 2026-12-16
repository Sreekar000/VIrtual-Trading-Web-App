# Stock Intelligence

Open **Stock Intelligence** in the signed-in app. Choose an NSE or BSE symbol and a period, then select **Analyse stock**. The page displays saved-rule evaluations, a configurable strategy, a current fundamentals overview, and an interactive daily chart with an OHLCV table. Each panel can report an error and retry independently. Rule and strategy actions are analysis outputs only. The [Backtesting section](BACKTESTING.md) runs historical simulations from the same data and indicator contracts. [ML Analysis](ML_ANALYSIS.md) evaluates historical outcomes for saved execution profiles.

## Architecture and storage

Express hosts three modules in [backend/intelligence](../backend/intelligence). Each has its own validation and can be called directly through its API.

- `historical.js` retrieves daily candles through the existing `yahoo-finance2` dependency. It normalizes the provider response and keeps successful responses in a bounded in-memory cache backed by SQLite. Entries expire after five minutes and the provider response retains its original retrieval time. Concurrent requests for the same range share a fetch. Transient errors receive one bounded retry.
- `strategies.js` executes a strategy using supplied candles. Shared calculations live in `indicators.js`.
- `rules.js` manages and evaluates owner-scoped rules against supplied current and previous feature maps.
- `analysis.js` coordinates the modules through their public functions and the versioned candle and feature contracts. It uses `fundamentals.js` for optional current Yahoo Finance fundamentals. Provider and component errors are represented in the response per component. The React page requests each component independently through this same endpoint.
- `IntelligenceRules` is a new SQLite table with an indexed `userId` foreign key to `Users`, a name, an enable flag, a logical operator, an action, JSON conditions, and timestamps. The existing startup `sequelize.sync()` creates the table. Existing rows require no data migration.

## HTTP contract v1

Requests use JSON and the app's `Authorization: Bearer <token>` header. Successful service envelopes use `contractVersion: "1"`. Application errors have an `error` object with `code` and `message`. Missing or foreign rule IDs return 404. The existing Express middleware handles authentication and JSON parsing.

| Method and path | Input and response |
| --- | --- |
| `GET /api/historical/:symbol` | Query `period=1m\|3m\|6m\|1y\|2y\|5y` (default `1y`), or inclusive `from=YYYY-MM-DD&to=YYYY-MM-DD` up to five years. `interval=1d` is optional. Returns symbol, interval, dates, source, currency, retrieval time, candles, status, quality, trailing coverage, price basis and provider-reported corporate-action dates. |
| `GET /api/fundamentals/:symbol` | Returns current Yahoo Finance metrics with units, currency, source, reporting period, and availability. See [the fundamentals audit](FUNDAMENTALS.md). |
| `GET /api/strategies` | Returns the ten strategy definitions, formulas, interpretations, parameter schemas and defaults. |
| `POST /api/strategies/execute` | Supply `symbol`, `strategy` (ID), optional numeric `parameters`, and `candles`. Optional `asOf` excludes dates after the evaluation date. Returns the strategy, resolved parameters, values, signal, interpretation, candle counts and evaluation date. |
| `GET /api/rules/metadata` | Returns allowed indicators, operators and actions. |
| `GET /api/rules` | Returns the signed-in user's saved rules. |
| `POST /api/rules` | Creates a rule and returns it with HTTP 201. |
| `GET /api/rules/:id` | Returns an owned rule. |
| `PUT /api/rules/:id` | Replaces the saved definition for an owned rule. |
| `PATCH /api/rules/:id` | Supply `{ "enabled": false }` or `true` to toggle an owned rule. |
| `DELETE /api/rules/:id` | Deletes an owned rule and returns HTTP 204. |
| `POST /api/rules/evaluate` | Supply `symbol`, optional `ruleId`, and optional `current` and `previous` indicator maps. Without a rule ID, evaluates all owned rules. Returns individual condition results, missing values, counts, overall result and action per rule. |
| `POST /api/intelligence/analyze` | Supply `symbol`, the historical date options above, optional `ruleId`, `strategy: { id, parameters }`, and optional `fundamentals` and `previousFundamentals` maps. Optional `include` selects `historical`, `rules`, and/or `strategy`. Returns a component envelope for each requested service. |

A canonical symbol ends in `.NS` or `.BO`. Bare symbols default to NSE. Daily candles use `date` for the IST trading date and `timestamp` for the provider timestamp in UTC. The remaining fields are numeric `open`, `high`, `low`, `close`, and `volume`. Symbol, source, and `retrievedAt` apply to the entire series.

Historical statuses are `VALID`, `PARTIAL` (some provider rows were unusable), and `NO_DATA` (no usable candles). The quality report contains discarded and duplicate row counts, observed missing dates, and possible missing weekdays. Possible missing weekdays include holidays and other non-trading dates. The current IST date is excluded, including after market close. Unavailable symbols and provider failures return explicit errors. Prices use Yahoo’s provider OHLC fields and omit the dividend-adjusted close column. Historical splits can affect the provider price basis. The response includes split and dividend dates that the provider reports. A material trailing weekday gap receives a stale coverage status. [Yahoo Finance chart module](https://github.com/gadicc/yahoo-finance2/blob/dev/src/modules/chart.ts)

A combined request can return HTTP 200 with any mix of `{ "status": "OK", "data": … }` and `{ "status": "ERROR", "error": { "code": …, "message": … } }` entries in `components`. A strategy that depends on unavailable history receives `HISTORY_REQUIRED`. Rules can still use available fundamental inputs. If the provider responds with an empty candle series, the strategy returns `INSUFFICIENT_DATA`.

### Rule payload

```json
{
  "name": "Polycab growth",
  "logic": "AND",
  "action": "BUY",
  "enabled": true,
  "conditions": [
    { "indicator": "ROI", "operator": "GT", "threshold": 30 },
    { "indicator": "PE", "operator": "LT", "threshold": 25 },
    { "indicator": "ROE", "operator": "GT", "threshold": 15 }
  ]
}
```

Supported comparison operators are `GT`, `LT`, `EQ`, `GTE`, `LTE`, `CROSSES_ABOVE`, and `CROSSES_BELOW`. A cross requires a previous numeric value on or across the threshold and a current value strictly past it. Equality compares exact numeric values. Each rule uses AND or OR across up to 20 conditions. AND fails if any condition fails. OR passes if any condition passes. In other cases where a missing value could change the outcome, the rule returns `MISSING_DATA`. Conditions with missing values never pass. Results include `configuredAction` and use `HOLD` whenever the rule does not pass.

| Feature keys | Units and source |
| --- | --- |
| `ROI` | Percent supplied by the caller. Enter 30 for 30%. |
| Valuation, profitability, growth and balance-sheet metrics | Review the indicator list from `GET /api/rules/metadata` and the [fundamentals contract](FUNDAMENTALS.md). Money thresholds use absolute reported currency units. |
| `DEBT_TO_EQUITY` | Yahoo debt-to-equity percentage converted to a ratio. Enter 0.75 for 75%. |
| `RSI`, `SMA`, `EMA`, `MACD` | RSI(14), SMA(20), EMA(12), and the MACD(12,26) line, calculated from daily closes. |
| `VOLUME`, `DAILY_CHANGE` | Candle volume and the percentage change from the previous close. |

Current snapshot values are only eligible for preset-period analysis. For a custom historical range, supply point-in-time fundamentals if you have them. Supplied current fundamentals take precedence. Previous fundamentals require supplied values. The evaluation reports missing provider fields and labels the source of available fundamentals. [Yahoo Finance quote summary module](https://github.com/gadicc/yahoo-finance2/blob/dev/src/modules/quoteSummary.ts)

### Strategy defaults and formulas

| Strategy ID | Defaults and calculation |
| --- | --- |
| `sma-crossover` | `fast=20`, `slow=50`. Arithmetic mean over each close window. Compare both averages over the latest and preceding candles. |
| `ema-crossover` | `fast=12`, `slow=26`. Seed each EMA with an N-close SMA, then use smoothing weight 2/(N+1). Compare the latest and preceding averages. |
| `rsi` | `period=14`, `oversold=30`, `overbought=70`. Seed mean gains and losses and apply Wilder smoothing with weight 1/N. RSI is 100 − 100/(1 + gain/loss). A flat series yields 50. Oversold and overbought readings are potential signals. |
| `macd` | `fast=12`, `slow=26`, `signal=9`. MACD is fast EMA minus slow EMA. The signal line is an EMA of MACD. Detect crossings on consecutive candles. |
| `bollinger-bands` | `period=20`, `deviations=2`. Center at the SMA, plus and minus K times the population standard deviation. Closes outside the envelope are potential mean-reversion signals. |
| `fibonacci-retracement` | `lookback=60`. Measure 23.6%, 38.2%, 50%, 61.8%, and 78.6% of the range from the later extreme toward the earlier extreme. When the same candle contains both extremes, return both orientations for a nonzero range. |
| `momentum` | `period=10`, `threshold=0`. Compute 100 × (close / close N candles prior − 1) and compare with ± threshold. |
| `volume-breakout` | `lookback=20`, `multiplier=1.5`. Compare the latest close with the prior range. Confirmation requires the latest volume to reach K times average prior volume, with a positive baseline. |
| `price-vs-moving-average` | `fast=50`, `slow=200`. Compare the latest close to both SMAs. |
| `support-resistance` | `lookback=60`, `neighbors=2`. Find the most recent strict swing high and swing low, each confirmed with N candles per side, using history prior to the latest candle. A fresh close through an available swing is a potential signal. |

Signals are `BUY`, `SELL`, `HOLD`, `POTENTIAL_BUY`, `POTENTIAL_SELL`, or `INSUFFICIENT_DATA`. Execution sorts the supplied daily candles and requires valid OHLCV data and unique dates. Indicators use available candles as their warm-up and lookback series. EMA and MACD can vary with the amount of warm-up history supplied. A partial candle series can affect all lookbacks.

## Verification

Run the backend suites from the project root.

```sh
node --test --test-timeout=10000 backend/tests/*.test.js
```

For a manual check in the app:

1. Sign in, open **Stock Intelligence**, and select **POLYCAB** with a one-year history. Confirm Yahoo Finance provenance, daily chart, OHLCV rows, and a strategy result.
2. Select **Fibonacci Retracement** and apply it. Compare the levels with the displayed range high and low and the direction of the move.
3. Create a rule with ROI greater than 30 and action BUY. Apply it with the ROI field blank, then with a user-supplied ROI of 35. Verify the condition moves from missing to pass. Disable the rule, apply again, and check for `DISABLED`.
4. Try a syntactically valid but unavailable stock symbol. Verify the history and dependent strategy display their own errors. A rule supplied with sufficient fundamentals can still evaluate.

### Live verification recorded on 2026-12-15

At 15:11:59 IST, a one-month Yahoo Finance request for `POLYCAB.NS` returned 20 daily candles. For the 14 December session, open ₹7,427.00, high ₹7,467.50, low ₹7,361.00, close ₹7,425.00, and volume 248,533 matched the row for the same NSE session in Chola Securities' historical prices. [Chola Securities historical prices](https://www.cholasecurities.com/stock-market/polycab-india-ltd/26603)

The browser check used a disposable SQLite database and one year of live data. It rendered 246 daily candles, calculated RSI and all five Fibonacci levels, and evaluated a newly saved rule before and after disabling it. An unavailable symbol displayed separate history and strategy retry controls while preserving the rule result.
