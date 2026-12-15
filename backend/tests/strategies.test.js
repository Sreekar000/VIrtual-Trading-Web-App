const test = require('node:test');
const assert = require('node:assert/strict');
const { executeStrategy, listStrategies } = require('../intelligence/strategies');
const { technicalFeatures } = require('../intelligence/indicators');

const candles = (closes, volume = 100) => closes.map((close, index) => ({
    date: new Date(Date.UTC(2024, 0, index + 1)).toISOString().slice(0, 10),
    open: close, high: close, low: close, close, volume
}));
const compute = (strategy, closes, parameters, extras) => executeStrategy({
    symbol: 'POLYCAB', strategy, parameters, candles: candles(closes), ...extras
});
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} differs from ${expected}`);

test('lists exactly the ten strategies with complete configuration metadata', () => {
    const list = listStrategies();
    assert.deepEqual(list.map(({ id }) => id), ['sma-crossover', 'ema-crossover', 'rsi', 'macd', 'bollinger-bands',
        'fibonacci-retracement', 'momentum', 'volume-breakout', 'price-vs-moving-average', 'support-resistance']);
    assert.deepEqual(list.map(item => item.minimumCandles), [51, 27, 15, 35, 20, 60, 11, 21, 200, 61]);
    for (const strategy of list) for (const key of ['description', 'category', 'methodology', 'entry', 'exit', 'advantages', 'limitations']) {
        assert.ok(strategy[key]);
    }
});

test('SMA crossover values and buy, hold, sell transitions', () => {
    const p = { fast: 2, slow: 3 };
    const buy = compute('sma-crossover', [7, 5, 3, 9], p);
    assert.deepEqual(buy.values, { fast: 6, slow: 17 / 3 });
    assert.equal(buy.signal, 'BUY');
    assert.equal(compute('sma-crossover', [7, 5, 3, 9, 10], p).signal, 'HOLD');
    assert.equal(compute('sma-crossover', [3, 5, 7, 1], p).signal, 'SELL');
});

test('EMA seeds from the simple average before applying the smoothing factor', () => {
    const buy = compute('ema-crossover', [7, 5, 3, 9], { fast: 2, slow: 3 });
    near(buy.values.fast, 22 / 3);
    near(buy.values.slow, 7);
    assert.equal(buy.signal, 'BUY');
});

test('Wilder RSI produces known values, potential signals and handles flat or one-sided prices', () => {
    const p = { period: 3, oversold: 30, overbought: 70 };
    near(compute('rsi', [10, 12, 11, 14], p).values.rsi, 100 - 100 / 6);
    near(compute('rsi', [10, 12, 11, 14, 12], p).values.rsi, 55 + 5 / 9);
    assert.equal(compute('rsi', [1, 2, 3, 4], p).signal, 'POTENTIAL_SELL');
    assert.equal(compute('rsi', [4, 3, 2, 1], p).signal, 'POTENTIAL_BUY');
    assert.deepEqual(compute('rsi', [2, 2, 2, 2], p).values, { rsi: 50 });
});

test('MACD aligns both EMA series and the signal line at the same candle', () => {
    const output = compute('macd', [7, 5, 3, 2, 9], { fast: 2, slow: 3, signal: 2 });
    near(output.values.macd, 23 / 36);
    near(output.values.signalLine, 13 / 108);
    near(output.values.histogram, 14 / 27);
    assert.equal(output.signal, 'HOLD');
    assert.equal(compute('macd', [7, 5, 3, 1, 9], { fast: 2, slow: 3, signal: 2 }).signal, 'BUY');
});

test('Bollinger bands use population variance', () => {
    const output = compute('bollinger-bands', [2, 4, 6, 8], { period: 4, deviations: 1 });
    near(output.values.middle, 5);
    near(output.values.upper, 5 + Math.sqrt(5));
    near(output.values.lower, 5 - Math.sqrt(5));
    assert.equal(output.signal, 'POTENTIAL_SELL');
});

test('Fibonacci returns all five levels in both directions and handles tied extremes', () => {
    const up = compute('fibonacci-retracement', [100, 200, 175], { lookback: 3 }).values;
    const down = compute('fibonacci-retracement', [200, 100, 125], { lookback: 3 }).values;
    assert.deepEqual(up.levels, { '23.6%': 176.4, '38.2%': 161.8, '50%': 150, '61.8%': 138.2, '78.6%': 121.4 });
    assert.deepEqual(down.levels, { '23.6%': 123.6, '38.2%': 138.2, '50%': 150, '61.8%': 161.8, '78.6%': 178.6 });
    assert.equal(compute('fibonacci-retracement', [100, 100], { lookback: 2 }).values.levels['50%'], 100);
});

test('Momentum measures change against the close N sessions back', () => {
    const output = compute('momentum', [100, 120, 110], { period: 2, threshold: 5 });
    near(output.values.momentum, 10);
    assert.equal(output.signal, 'BUY');
});

test('Volume breakout excludes the latest candle from the baseline and handles zero volume', () => {
    const p = { lookback: 2, multiplier: 1.5 };
    const rows = candles([10, 11, 12]);
    rows[2].volume = 150;
    const output = compute('volume-breakout', [], p, { candles: rows });
    assert.deepEqual(output.values, { high: 11, low: 10, volume: 150, averageVolume: 100, ratio: 1.5 });
    assert.equal(output.signal, 'BUY');
    const noVolume = compute('volume-breakout', [], p, { candles: candles([10, 11, 12], 0) });
    assert.equal(noVolume.values.ratio, null);
    assert.equal(noVolume.signal, 'HOLD');
});

test('Price vs Moving Average uses both trend windows', () => {
    const close = Array.from({ length: 200 }, (_, i) => i + 1);
    const { values, signal } = compute('price-vs-moving-average', close);
    assert.deepEqual(values, { close: 200, fast: 175.5, slow: 100.5 });
    assert.equal(signal, 'BUY');
});

test('Support and resistance use prior confirmed swings', () => {
    const output = compute('support-resistance', [10, 15, 8, 12, 11, 13, 16], { lookback: 6, neighbors: 1 });
    assert.deepEqual(output.values, { support: 11, resistance: 12 });
    assert.equal(output.signal, 'HOLD');
    const broken = compute('support-resistance', [10, 15, 8, 12, 11, 10, 16], { lookback: 6, neighbors: 1 });
    assert.deepEqual(broken.values, { support: 8, resistance: 12 });
    assert.equal(broken.signal, 'POTENTIAL_BUY');
});

test('sorts daily candles and evaluates only the requested prefix', () => {
    const rows = candles([100, 80, 120, 250]);
    const ordered = compute('momentum', [100, 80, 120], { period: 2 });
    const shuffled = compute('momentum', [], { period: 2 }, { candles: rows.toReversed(), asOf: rows[2].date });
    assert.deepEqual(shuffled, ordered);
    const features = technicalFeatures(rows);
    near(features.current.DAILY_CHANGE, (250 / 120 - 1) * 100);
    near(features.previous.DAILY_CHANGE, 50);
});

test('rejects short, invalid, malformed or duplicate inputs with explicit statuses', () => {
    assert.equal(compute('rsi', [1, 2]).signal, 'INSUFFICIENT_DATA');
    assert.throws(() => compute('rsi', [], { oversold: 80 }), { status: 400 });
    assert.throws(() => compute('rsi', [], { period: '14' }), { status: 400 });
    assert.throws(() => compute('macd', [], { fast: 40 }), { status: 400 });
    const [row] = candles([10]);
    for (const bad of [{ ...row, low: 0 }, { ...row, volume: null }, { ...row, close: null }, { ...row, date: '2026-02-30' }]) {
        assert.throws(() => compute('rsi', [], undefined, { candles: [bad] }), { status: 400 });
    }
    assert.throws(() => compute('rsi', [], undefined, { candles: [row, row] }), { status: 400 });
});
