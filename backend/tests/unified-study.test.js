const test = require('node:test');
const assert = require('node:assert/strict');
const { observations, buildLabels, anchors } = require('../intelligence/unified/study');
const strategies = require('../intelligence/strategies');

test('creates ten costed strategy labels per eligible observation without crossing known gaps', async () => {
    const candles = Array.from({ length: 430 }, (_, index) => {
        const close = 100 + Math.sin(index / 4) * 8 + index / 20;
        return { date: new Date(Date.UTC(2024, 0, index + 1)).toISOString().slice(0, 10),
            open: close - .15, close, high: close + 1, low: close - 1, volume: 15000 + index };
    });
    const { rows, data } = await observations({ candles, splitDates: [candles[130].date] });
    const expected = anchors(rows, data);
    const result = await buildLabels('TCS.NS', rows, data, strategies);
    assert.ok(expected.length > 4);
    assert.ok(result.samples.length > 4);
    assert.equal(result.samples.length + result.excluded, expected.length);
    assert.ok(result.samples.every(group => expected.includes(group.anchor)));
    result.samples.forEach(group => {
        assert.equal(rows[group.anchor].segment, rows[group.anchor + 21].segment);
        assert.equal(group.outcomes.length, 10);
        assert.ok(group.outcomes.every(outcome => outcome.trades > 0 || outcome.net === 0));
        assert.ok(Number.isFinite(group.buyHold));
    });
});
