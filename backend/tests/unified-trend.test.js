const test = require('node:test');
const assert = require('node:assert/strict');
const { describeTrend, periods, segments, vector } = require('../intelligence/unified/trend');

const candles = Array.from({ length: 300 }, (_, index) => ({
    date: new Date(Date.UTC(2025, 0, 1 + index)).toISOString().slice(0, 10),
    close: 100 + index, open: 100 + index, low: 99 + index, high: 101 + index, volume: 10000
}));

test('returns use exact session offsets and weighted scores stay bounded', () => {
    const result = periods(candles);
    [1, 5, 21, 252].forEach((count, index) => {
        assert.ok(Math.abs(result[index].returnPercent - (399 / (399 - count) - 1) * 100) < 1e-9);
        assert.ok(result[index].score >= 0 && result[index].score <= 100);
        assert.equal(result[index].coverage, 100);
    });
    assert.equal(vector(candles).length, 18);
    assert.equal(periods(candles.slice(-5))[3].score, null);
    assert.ok(periods([])[0].contributions.every(value => value.direction === null));
});

test('known corporate actions and missing sessions restart technical warm-up', () => {
    const event = candles[290].date;
    const source = { candles, splitDates: [event], quality: { missingDates: [candles[270].date] }, freshness: 'COVERED' };
    assert.equal(segments(source).at(-1).segment, 2);
    const trend = describeTrend(source);
    assert.equal(trend.periods[3].score, null);
    assert.ok(trend.warnings.length);
});
