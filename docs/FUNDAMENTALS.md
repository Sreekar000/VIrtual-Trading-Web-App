# Stock fundamentals and chart verification

Open **Trade Stocks**, select a symbol, and scroll to **Stock fundamentals**. In **Stock Intelligence**, an analysis with a preset period also displays the current overview. The panels report valuation, profitability, financial performance, and financial health. Use the source on each metric and its reporting period to interpret it. On a chart, drag to pan, scroll or pinch to zoom, use the crosshair to inspect OHLC and volume, or enable SMA 20. **Fullscreen** expands the chart and **Reset view** restores the selected range. [TradingView Lightweight Charts](https://tradingview.github.io/lightweight-charts/docs/5.1)

## API and rule units

`GET /api/fundamentals/:symbol` requires an app session. The response includes the normalized symbol, retrieval time, per-module diagnostics, and a metric object keyed by the same indicator IDs as `GET /api/rules/metadata`. Each metric carries its raw numeric value, unit, period, source, applicable financial period end, and ISO currency where relevant. Missing values are JSON `null`. Status distinguishes available, missing, and structurally inapplicable measures.

- Percentage rules use percentage points. Enter 15 for 15%. Multiple and leverage rules use ratios. Enter 0.75 for debt equal to 75% of equity.
- Money and per-share threshold values use the currency reported on the metric and absolute units. The overview uses compact formatting for large amounts. For example, `INR 1Cr` corresponds to a rule threshold of `10000000`. Rules do not convert currencies.
- Provider values are used in current preset-period analysis when a saved condition needs them. A supplied current value takes precedence. ROI remains caller-supplied. Previous values for crossings require supplied observations. Custom-date rules accept only supplied point-in-time fundamentals, and historical backtesting has no access to the current snapshot.
- Summary fields may describe current market values, a trailing year, or the latest quarter, as labeled. Annual calculations use matching reported fiscal-year fields, with beginning and ending balances for ROE and ROA. The ROCE denominator is fiscal year-end total assets less current liabilities. Annual interest coverage uses EBIT divided by positive interest expense. FCF uses the reported line or operating cash flow less absolute capital expenditure. YoY growth requires consecutive comparable fiscal years and a positive prior amount.

The old mapper used six quote-summary fields, omitted the statements endpoint, duplicated the subset in the frontend, and excluded ROCE from provider-backed rule evaluation. The raw Yahoo responses showed blank conventional bank liquidity fields and genuine reported statement zeros. The installed client removes zeros when grouping those statement responses and discards per-field currency. The adapter keeps finite reported values and preserves dates and currencies from the public statement payload. Yahoo returned INR quote fields and USD financial statements for Infosys. Annual metrics are withheld when the statement payload has mixed currencies. [Yahoo Finance quote summary](https://github.com/gadicc/yahoo-finance2/blob/dev/src/modules/quoteSummary.ts) · [Yahoo Finance annual statements](https://github.com/gadicc/yahoo-finance2/blob/dev/src/modules/fundamentalsTimeSeries.ts)

Successful snapshots are held in a bounded 128-symbol in-memory cache for 15 minutes. Provider errors receive a 30-second cache hold. Concurrent requests for one symbol share a fetch. Each module has a 4.5-second timeout per attempt and at most one retry for transient failures. Access denials, absent symbols and rate limiting are reported without immediate retries. No requests go to Yahoo for cached snapshots.

## Live NSE availability matrix

Sampled on 16 December 2026 at approximately 14:12 IST through `yahoo-finance2`. `Q` means quote summary, `A` means directly reported annual statement value, `C` means calculated from reported statements, and `N/A` marks conventional ratios withheld for banks. All ten symbols had annual statements through 31 March 2026. These are availability checks against public Yahoo responses, not an independent financial statement reconciliation.

| NSE symbol | P/E | P/B | EPS | Mkt cap | BVPS | Div yield | ROE | ROCE | ROA | Op margin | Net margin |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| RELIANCE.NS | Q | Q | Q | Q | Q | Q | Q | C | Q | Q | Q |
| TCS.NS | Q | Q | Q | Q | Q | Q | Q | C | Q | Q | Q |
| HDFCBANK.NS | Q | Q | Q | Q | Q | Q | Q | N/A | Q | Q | Q |
| INFY.NS | Q | Q | Q | Q | Q | Q | Q | C | Q | Q | Q |
| ICICIBANK.NS | Q | Q | Q | Q | Q | Q | Q | N/A | Q | Q | Q |
| SBIN.NS | Q | Q | Q | Q | Q | Q | Q | N/A | Q | Q | Q |
| LT.NS | Q | Q | Q | Q | Q | Q | Q | C | Q | Q | Q |
| ITC.NS | Q | Q | Q | Q | Q | Q | Q | C | Q | Q | Q |
| POLYCAB.NS | Q | Q | Q | Q | Q | Q | Q | C | Q | Q | Q |
| SUNPHARMA.NS | Q | Q | Q | Q | Q | Q | Q | C | Q | Q | Q |

| NSE symbol | Revenue | Net profit | Rev growth | Profit growth | Total debt | D/E | Current ratio | Interest cover | FCF |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| RELIANCE.NS | Q | Q | Q | Q | Q | Q | Q | C | A |
| TCS.NS | Q | Q | Q | Q | Q | Q | Q | C | A |
| HDFCBANK.NS | Q | Q | Q | Q | Q | C | N/A | N/A | A |
| INFY.NS | Q | Q | Q | Q | Q | Q | Q | C | A |
| ICICIBANK.NS | Q | Q | Q | Q | Q | C | N/A | N/A | A |
| SBIN.NS | Q | Q | Q | Q | Q | C | N/A | N/A | A |
| LT.NS | Q | Q | Q | Q | Q | Q | Q | C | A |
| ITC.NS | Q | Q | Q | Q | Q | Q | Q | C | A |
| POLYCAB.NS | Q | Q | Q | Q | Q | Q | Q | C | A |
| SUNPHARMA.NS | Q | Q | Q | Q | Q | Q | Q | C | A |

Yahoo covered all 191 applicable stock/metric combinations in this sample. Three banks each excluded ROCE, current ratio, and conventional interest coverage. These ratios assume a non-bank operating and liability structure. The conditional DalalOS fallback test was unnecessary. Other stocks and market cycles may have different coverage. Provider data can lag filings or be revised, and trailing and fiscal-year values can differ.

## Verification

- The live API authenticated a disposable account and retrieved one year of daily market data for each stock. All ten strategies executed against each candle set, for 100 executions. A saved POLYCAB ROCE rule passed for a current snapshot and returned missing data when rerun on a custom historical range.
- Chrome verified sign-up, the overview on both stock screens, candlestick and line rendering, volume, crosshair interaction, dragging, zoom, SMA 20, reset, fullscreen and a 390 px layout.
- Backend regressions cover provider mapping, statement zeros and ambiguous currencies, denominator and period guards, request coalescing, cache expiry and bounded retries. Existing backtest and ML regression suites remain in place.
