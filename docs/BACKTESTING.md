# Historical backtesting

In **Stock Intelligence → Backtesting**, choose a symbol, dates, and a strategy or an enabled saved rule. A completed run is saved automatically. Use **View run** to reopen it. Select two or three comparable runs and choose **Compare selected** to review return, win rate, profit factor, drawdown, trade count, and final capital together.

## Architecture

The Express integration layer wires [backtesting](../backend/backtesting) to the existing Historical Data, Strategy, and User Rules services. The backtest engine consumes their daily candle, strategy execution, and rule evaluation contracts. The adapter supplies the shared technical feature calculator. Execution, cash, and holdings are simulated in the backtest module and have no dependency on paper-trading balances, positions, or orders.

SQLite creates three tables through the existing startup sync. `Backtests` stores an indexed owner ID, immutable strategy and rule configuration, provenance, metrics, diagnostics, and engine version. `BacktestTrades` stores indexed entry/exit dates and each trade's audit data. `BacktestEquityPoints` stores one close and a derived equity record per session, indexed uniquely by run and date. Saving the run and both child collections is atomic. Deleting a run cascades to its child rows. A saved rule is copied by value so edits and deletions of the original rule do not change past runs.

The service accepts one stock and up to five years of daily candles per run. Processing yields to the server between batches. Each process allows three concurrent runs and returns HTTP 503 when busy. The API returns completed runs synchronously within these bounds.

## HTTP contract v1

All endpoints use the existing bearer-token middleware. Responses include `contractVersion: "1"`. Errors include a code and message, and lookups of missing or foreign records return HTTP 404.

| Method and path | Behavior |
| --- | --- |
| `POST /api/backtests` | Validates, executes and saves a run. Returns HTTP 201 with `backtest`, including metrics, trade records and equity. |
| `GET /api/backtests` | Returns the owner's latest 20 summaries and a `nextCursor`. Pass `?before=<cursor>` for older runs. |
| `GET /api/backtests/:id` | Returns one owned run's configuration, metrics and data provenance. |
| `GET /api/backtests/:id/trades` | Returns the owned run's closed trades in execution order. |
| `GET /api/backtests/:id/equity` | Returns daily equity and close points in chronological order. |
| `POST /api/backtests/compare` | Takes `{ "ids": [12, 14, 15] }`. Requires two or three distinct completed runs with the same symbol, period, candle hash, rule snapshot, capital, sizing, cost, and risk assumptions. Strategy parameters and Fibonacci crossing levels can differ. The result preserves selection order. |
| `DELETE /api/backtests/:id` | Removes one owned run and its child rows. Returns HTTP 204. |

Example configuration:

```json
{
  "symbol": "POLYCAB",
  "strategyId": "fibonacci-retracement",
  "strategyParameters": { "lookback": 60 },
  "fibonacciTriggerPercent": 61.8,
  "userRuleId": null,
  "startDate": "2025-01-01",
  "endDate": "2026-12-01",
  "initialCapital": 1000000,
  "positionSizePercent": 10,
  "brokeragePercent": 0.1,
  "slippagePercent": 0.05,
  "stopLossPercent": 5,
  "targetPercent": 10,
  "includePotentialSignals": false
}
```

At least one of `strategyId` or `userRuleId` is required. The default initial capital is ₹10,00,000, position size is 10% of available cash, and simulated brokerage and slippage are 0.1% and 0.05% per order. Supply `positionQuantity` in place of `positionSizePercent` to use fixed whole shares. Costs can be zero. A missing `stopLossPercent` or `targetPercent` disables that exit. Enabled technical rules can use their usual operators. Historical fundamental inputs remain unavailable, so the existing evaluator can report missing data or use the available evidence in an OR rule.

## Simulation assumptions

- Candles arrive through the existing Yahoo Finance history service. Each calculation receives only completed candles up to its decision close. A signal fills at the next available candle's open. The selected date range supplies the warm-up period. Skipped decisions and unaffordable entries are counted separately.
- An ordinary strategy uses its existing BUY and SELL interpretations. Enable **Trade on potential signals** to simulate potential BUY and SELL interpretations as orders. With a strategy and rule, both must indicate BUY to enter. Either can signal SELL to exit. Fibonacci in reference-only mode can accompany a rule-driven run without affecting orders. With a Fibonacci trigger enabled, the previous session's selected level sets the threshold for a fresh close crossing. An upward cross produces BUY and a downward cross produces SELL. An unresolved swing supplies no trigger level.
- The engine holds at most one long position. Fixed-size entries are skipped if the full order exceeds available cash. Percentage sizing buys the largest whole number of shares that fits the budget after brokerage and slippage.
- Prices and cash are accounted in paise. Provider quotes round to the nearest paisa. Slippage moves per-share fills against the position and rounds up to a paisa. The minimum sell fill is one paisa. Brokerage applies to each post-slippage order value and rounds half-up to a paisa.
- Stop and target levels use the actual entry fill. A gap through either level exits at the opening price before a scheduled signal exit. An intraday touch fills at the corresponding level before slippage. If both levels are touched and ordering is unknown, the stop wins and the trade records `ambiguous: true`. Any remaining position liquidates at the last close. The last close generates no new orders.
- Explicitly missing, invalid, duplicate, or out-of-order candles fail validation. Weekdays without a candle are flagged as possible gaps because the provider feed lacks an exchange holiday calendar. Confirmed split events in the selected range are rejected. The price series uses provider OHLC fields, excluding adjusted-close values. The provider's point-in-time price vintage is unverified. Dividends and other corporate actions are outside the simulation.

## Calculations and outcome records

| Output | Calculation |
| --- | --- |
| Trade gross P&L | Quantity × change in reference prices, before slippage and brokerage. |
| Trade net P&L | Actual exit proceeds minus actual entry cost and both brokerages. Equivalent to gross P&L minus brokerage and slippage. |
| Trade return | 100 × net P&L ÷ all-in entry cost. |
| Total return | 100 × (final cash − initial cash) ÷ initial cash. Final cash includes end-of-period liquidation. |
| Win rate | 100 × trades with positive net P&L ÷ all closed trades, including breakeven trades. |
| Profit factor | Sum of positive trade net P&L ÷ absolute sum of negative trade net P&L. |
| Equity | Cash plus close-marked share value. Unrealised P&L subtracts the open entry fill cost and entry brokerage. Realised P&L sums closed trade net P&L. |
| Drawdown | 100 × (prior or current equity peak − current equity) ÷ peak, with initial cash as the first peak. Maximum drawdown is the largest close-to-close value observed. |
| Exposure | 100 × sessions exposed for any part of the session ÷ sessions in the range. |

Undefined ratios and averages are JSON `null`, including profit factor with no losses and win rate with zero trades. Metrics use closed trades only. Holding days are calendar days from entry to exit. A trade stores its entry decision timestamp, close-time feature map, previous feature map, candle context, strategy and rule interpretations, and the later outcome date and execution phase. Outcomes include fills, costs, net return, holding time, exit drawdown and win/loss/breakeven. The run records strategy parameters, the saved rule snapshot, the candle fingerprint, source and engine version. These are dataset inputs for a future model, subject to price-vintage and missing-session checks.

## Verification

```sh
node --test --test-timeout=10000 backend/tests/*.test.js
```

To exercise the UI manually, run `POLYCAB` on the one-year default range. Select Fibonacci Retracement and enable crosses of the 61.8% level. Open the completed run to check fills, metrics, and equity and drawdown charts. Run another strategy on the same dates with the same sizing, costs and risk settings. Select both saved runs and compare them.


### Live verification on 2026-12-15

The browser check used disposable SQLite and a one-year POLYCAB.NS history from Yahoo Finance. With a 61.8% Fibonacci trigger, 10% cash sizing, ₹10,00,000 starting capital, 0.1% brokerage and 0.05% slippage per order, the engine recorded three trades. The saved run reopened with six entry and exit markers, equity and drawdown curves, and the trade table. The comparison table displayed both this run and an SMA Crossover run on the same candles.
