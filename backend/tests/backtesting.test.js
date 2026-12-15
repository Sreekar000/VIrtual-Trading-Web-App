const test = require('node:test');
const assert = require('node:assert/strict');
const { configuration } = require('../backtesting/configuration');
const { simulate } = require('../backtesting/engine');
const { createDecisionEvaluator } = require('../backtesting/decisions');

const now = Date.parse('2026-12-15T00:00:00Z');
const input = { symbol: 'POLYCAB', startDate: '2026-12-01', endDate: '2026-12-14', strategyId: 'rsi' };
const config = overrides => configuration({ ...input, initialCapital: 1000, brokeragePercent: 0, slippagePercent: 0, ...overrides }, now);
const candle = (day, open, close = open, high = Math.max(open, close), low = Math.min(open, close)) =>
    ({ date: `2026-12-${String(day).padStart(2, '0')}`, open, high, low, close, volume: 1000 });
const run = (candles, signals, overrides, quality) => simulate({
    config: config(overrides), history: { candles, dataStatus: 'VALID', quality },
    decide: prefix => ({ ready: true, signal: signals[prefix.length - 1] ?? 'HOLD', features: { close: prefix.at(-1).close } })
});
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} differs from ${expected}`);

test('validates defaults, amount/rate precision, sizing, timestamps and strategy options', () => {
    const defaults = configuration(input, now);
    assert.equal(defaults.initialCapital, 1_000_000);
    assert.equal(defaults.positionSizePercent, 10);
    assert.equal(defaults.symbol, 'POLYCAB.NS');
    for (const change of [
        { initialCapital: -1 }, { initialCapital: 100.001 }, { initialCapital: { valueOf: false, toString: false } },
        { startDate: '2026-11-31' }, { endDate: '2026-12-15' }, { positionQuantity: 3.5 },
        { positionQuantity: 3, positionSizePercent: 10 }, { positionSizePercent: null },
        { slippagePercent: -1 }, { brokeragePercent: 10.1 }, { stopLossPercent: 100 },
        { targetPercent: 1.00001 }, { strategyId: null }, { strategyId: [] },
        { fibonacciTriggerPercent: 61.8 }, { userRuleId: '' }
    ]) assert.throws(() => configuration({ ...input, ...change }, now), { status: 400 });
});

test('executes signals at the next open, isolates cash and equity, and liquidates at last close', async () => {
    const rows = [candle(1, 90), candle(2, 100, 120), candle(3, 110), candle(4, 125, 130)];
    const result = await run(rows, ['BUY', 'BUY', 'HOLD', 'SELL'], { positionQuantity: 2 });
    assert.equal(result.trades.length, 1);
    assert.equal(result.trades[0].entryDate, rows[1].date);
    assert.equal(result.trades[0].decisionAt, rows[0].date);
    assert.equal(result.trades[0].decision.features.close, 90);
    assert.equal(result.trades[0].exitDate, rows[3].date);
    assert.equal(result.trades[0].entryPrice, 100);
    assert.equal(result.trades[0].exitPrice, 130);
    assert.equal(result.trades[0].exitReason, 'END_OF_PERIOD');
    assert.deepEqual(result.equity.map(point => point.equity), [1000, 1040, 1020, 1060]);
    assert.deepEqual(result.equity.map(point => point.unrealisedPnL), [0, 40, 20, 0]);
    assert.equal(result.equity.at(-1).realisedPnL, 60);
    near(result.metrics.maximumDrawdownPercent, 20 / 1040 * 100);
    near(result.metrics.totalReturnPercent, 6);
    near(result.metrics.exposurePercent, 75);
});

test('computes costs on both sides, closed-trade statistics and sequential transactions', async () => {
    const result = await run([candle(1, 95), candle(2, 100), candle(3, 120), candle(4, 125), candle(7, 125), candle(8, 100)],
        ['BUY', 'SELL', 'SELL', 'BUY', 'SELL'], { positionQuantity: 2, brokeragePercent: 1, slippagePercent: 1 });
    const [first, second] = result.trades;
    assert.equal(first.entryPrice, 101);
    assert.equal(first.exitPrice, 118.8);
    assert.equal(first.brokerage, 4.4);
    assert.equal(first.slippage, 4.4);
    assert.equal(first.grossPnL, 40);
    assert.equal(first.netPnL, 31.2);
    assert.equal(second.netPnL, -59.01);
    assert.equal(first.exitDecision.asOf, '2026-12-02');
    assert.equal(first.exitReason, 'SIGNAL_EXIT');
    assert.equal(first.outcomePhase, 'OPEN');
    assert.equal(result.metrics.finalCapital, 972.19);
    assert.equal(result.metrics.grossProfit, 31.2);
    assert.equal(result.metrics.grossLoss, 59.01);
    assert.equal(result.metrics.winRatePercent, 50);
    assert.equal(result.metrics.averageHoldingDays, 1);
    near(result.metrics.profitFactor, 31.2 / 59.01);
    near(result.metrics.totalReturnPercent, -2.781);
});

test('sizes percentage positions using all-in entry cost and skips unaffordable fixed orders', async () => {
    const rows = [candle(1, 9), candle(2, 10), candle(3, 11)];
    const result = await run(rows, ['BUY', 'SELL'], { positionSizePercent: 10, brokeragePercent: 1 });
    assert.equal(result.trades[0].quantity, 9);
    assert.equal(result.equity[1].cash, 909.1);
    const skipped = await run(rows, ['BUY', 'SELL'], { positionQuantity: 101 });
    assert.equal(skipped.diagnostics.skippedEntries, 1);
    assert.equal(skipped.metrics.totalTrades, 0);
    assert.equal(skipped.metrics.profitFactor, null);
    assert.equal(skipped.metrics.winRatePercent, null);
    assert.equal(skipped.metrics.finalCapital, 1000);
    assert.ok(!JSON.stringify(skipped).includes('Infinity'));
});

test('handles stops, profit targets, opening gaps and ambiguous sessions conservatively', async () => {
    const risk = { positionQuantity: 1, stopLossPercent: 5, targetPercent: 10 };
    const first = candle(1, 100);
    for (const [rows, reason, price, ambiguous] of [
        [[first, candle(2, 100, 103, 111, 94)], 'STOP_LOSS', 95, true],
        [[first, candle(2, 100, 103, 111, 97)], 'TARGET', 110, false],
        [[first, candle(2, 100), candle(3, 90, 105)], 'STOP_LOSS', 90, false],
        [[first, candle(2, 100), candle(3, 120, 94)], 'TARGET', 120, false]
    ]) {
        const result = await run(rows, ['BUY'], risk);
        assert.equal(result.trades[0].exitReason, reason);
        assert.equal(result.trades[0].exitPrice, price);
        assert.equal(result.trades[0].ambiguous, ambiguous);
    }
});

test('rejects candle problems and insufficient indicator history; each decision receives only its prefix', async () => {
    const rows = [candle(1, 100), candle(2, 200), candle(3, 300)];
    for (const invalid of [[rows[0]], [rows[2], rows[1]], [rows[0], rows[0]], [rows[0], { ...rows[1], close: null }]]) {
        await assert.rejects(run(invalid, ['BUY']), { status: 422 });
    }
    for (const quality of [{ missingDates: ['2026-12-08'] }, { duplicateRows: 1 }]) {
        await assert.rejects(run(rows, ['BUY'], {}, quality), { code: 'INCOMPLETE_HISTORY' });
    }
    await assert.rejects(simulate({
        config: config(), history: { candles: rows, dataStatus: 'VALID', splitDates: [rows[1].date] },
        decide: () => { throw new Error('should not evaluate a range containing a split'); }
    }), { code: 'UNSUPPORTED_SPLIT' });
    const prefixes = [];
    await assert.rejects(simulate({
        config: config(), history: { candles: rows, dataStatus: 'VALID' },
        decide(prefix) {
            prefixes.push(prefix.map(row => row.close));
            return { ready: false, signal: 'BUY' };
        }
    }), { code: 'INSUFFICIENT_SIGNAL_DATA' });
    assert.deepEqual(prefixes, [[100], [100, 200]]);
});

test('turns potential signals into orders only when requested and uses prior Fibonacci levels', () => {
    const rows = [candle(1, 100), candle(2, 120), candle(3, 90)];
    const signal = output => ({ dataStatus: 'VALID', signal: output, values: {} });
    const evaluate = options => createDecisionEvaluator({ getTechnicalFeatures: () => ({ current: {}, previous: {} }), ...options });
    assert.equal(evaluate({ config: config(), strategy: () => signal('POTENTIAL_BUY') })(rows).signal, 'HOLD');
    assert.equal(evaluate({ config: config({ includePotentialSignals: true }), strategy: () => signal('POTENTIAL_BUY') })(rows).signal, 'BUY');

    const fibonacci = evaluate({
        config: config({ strategyId: 'fibonacci-retracement', fibonacciTriggerPercent: 61.8 }),
        strategy: prefix => ({ ...signal('HOLD'), values: { direction: 'UP', levels: { '61.8%': prefix.length === 1 ? 110 : 150 } } })
    });
    assert.equal(fibonacci(rows.slice(0, 1)).ready, false);
    const decision = fibonacci(rows.slice(0, 2));
    assert.equal(decision.signal, 'BUY');
    assert.equal(decision.fibonacciReferenceLevel, 110);
});
