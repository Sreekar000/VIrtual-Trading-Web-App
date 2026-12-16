const test = require('node:test');
const assert = require('node:assert/strict');
const { decideResearch } = require('../ml/direction');
const { createHistoricalService } = require('../intelligence/historical');

test('research requires a matching date, validated probability, strategy and every enabled rule', () => {
    const prediction = { status: 'APPROVED', upProbability: 0.63, observationDate: '2026-12-15' };
    const rule = { overallResult: 'PASS', configuredAction: 'BUY' };
    const rules = { status: 'OK', data: { results: [rule] } };
    const strategy = { status: 'OK', data: { signal: 'BUY', asOf: '2026-12-15' } };
    assert.equal(decideResearch(prediction, rules, strategy).signal, 'BUY');
    assert.equal(decideResearch({ ...prediction, status: 'STALE_MODEL' }, rules, strategy).signal, 'HOLD');
    assert.equal(decideResearch({ ...prediction, upProbability: 0.55 }, rules, strategy).signal, 'HOLD');
    assert.equal(decideResearch(prediction, rules, { ...strategy, data: { ...strategy.data, asOf: '2026-12-14' } }).signal, 'HOLD');
    assert.equal(decideResearch(prediction, { ...rules, data: { results: [{ ...rule, overallResult: 'FAIL' }] } }, strategy).signal, 'HOLD');
    assert.equal(decideResearch(prediction, { ...rules, data: { results: [{ ...rule, configuredAction: 'SELL' }] } }, strategy).signal, 'HOLD');
});

test('only the internal adjusted history mode accepts ten-year ranges and requires real adjusted values', async () => {
    const date = new Date('2026-12-15T03:45:00Z');
    const chart = async () => ({ meta: { currency: 'INR' }, quotes: [
        { date, open: 12, high: 13, low: 10, close: 11, adjclose: 10.3, volume: 100 }
    ] });
    const query = { symbol: 'TCS.BO', from: '2016-12-16', to: '2026-12-15' };
    const now = () => Date.parse('2026-12-16');
    const historical = createHistoricalService({ chart, adjusted: true, now });
    const result = await historical.get(query);
    assert.equal(result.priceBasis, 'YAHOO_ADJUSTED_CLOSE');
    assert.equal(result.candles[0].adjustedClose, 10.3);
    await assert.rejects(createHistoricalService({ chart, now }).get(query), { code: 'INVALID_INPUT' });
});
