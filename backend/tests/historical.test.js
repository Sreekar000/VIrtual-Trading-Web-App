const test = require('node:test');
const assert = require('node:assert/strict');
const { createHistoricalService, historicalQuery } = require('../intelligence/historical');

const now = () => Date.parse('2026-12-15T01:00:00Z');
const query = { symbol: 'polycab', from: '2026-12-09', to: '2026-12-14' };
const candle = (date, fields = {}) => ({
    date: new Date(`${date}T03:45:00Z`), open: 100, high: 104, low: 99, close: 102, volume: 0, ...fields
});

test('validates Indian symbols and inclusive daily ranges in IST', () => {
    assert.deepEqual(historicalQuery(query, now()), {
        symbol: 'POLYCAB.NS', interval: '1d', from: query.from, to: query.to
    });
    assert.equal(historicalQuery({ symbol: '500325.bo', period: '1m' }, now()).symbol, '500325.BO');
    assert.equal(historicalQuery({ symbol: 'M&M.NS' }, now()).symbol, 'M&M.NS');
});

test('rejects malformed symbols, dates, intervals and mixed ranges', () => {
    for (const input of [
        { symbol: 'AAPL.US' }, { symbol: 'a/b' }, { symbol: [] }, { interval: '1m' }, { period: 'constructor' },
        { period: null }, { period: '1y', from: query.from, to: query.to }, { from: query.from },
        { from: '2026-02-31', to: query.to }, { from: query.from, to: '2026-12-15' },
        { from: '2000-01-01', to: query.to }, { from: query.to, to: query.from }
    ]) assert.throws(() => historicalQuery({ symbol: query.symbol, ...input }, now()), { status: 400 });
});

test('normalizes, sorts, and reports duplicate, malformed and absent candles', async () => {
    const service = createHistoricalService({ now, chart: async (symbol, options) => {
        assert.equal(symbol, 'POLYCAB.NS');
        assert.equal(options.period1.toISOString(), '2026-12-08T18:30:00.000Z');
        assert.equal(options.period2.toISOString(), '2026-12-14T18:30:00.000Z');
        return {
            meta: { currency: 'INR' },
            events: { splits: [{ date: Date.parse('2026-12-10T03:45:00Z') / 1000 }, { date: new Date('2026-12-15T03:45:00Z') }] },
            quotes: [candle('2026-12-14'), candle('2026-12-09', { high: 95 }), candle('2026-12-10'),
                candle('2026-12-10', { close: 101 }), candle('2026-12-15'), candle('2026-12-14', { volume: null })]
        };
    } });
    const result = await service.get(query);
    assert.equal(result.dataStatus, 'PARTIAL');
    assert.equal(result.source, 'Yahoo Finance');
    assert.equal(result.retrievedAt, '2026-12-15T01:00:00.000Z');
    assert.equal(result.currency, 'INR');
    assert.deepEqual(result.splitDates, ['2026-12-10']);
    assert.deepEqual(result.candles.map(row => [row.date, row.close, row.volume]), [['2026-12-10', 102, 0], ['2026-12-14', 102, 0]]);
    assert.deepEqual(result.quality, {
        invalidRows: 2, duplicateRows: 1, missingDates: ['2026-12-09'], possibleMissingDates: ['2026-12-11']
    });
});

test('coalesces concurrent requests, protects cache contents and respects expiry', async () => {
    let time = now();
    let calls = 0;
    const service = createHistoricalService({
        now: () => time, ttlMs: 10,
        chart: async () => { calls++; return { quotes: [candle('2026-12-14')] }; }
    });
    const [first, second] = await Promise.all([service.get(query), service.get(query)]);
    assert.equal(calls, 1);
    assert.deepEqual(first, second);
    first.candles[0].close = 999;
    assert.equal((await service.get(query)).candles[0].close, 102);
    time += 11;
    await service.get(query);
    assert.equal(calls, 2);
});

test('retries transient failures once and leaves empty responses uncached', async () => {
    let calls = 0;
    const service = createHistoricalService({ now, chart: async () => {
        if (++calls === 1) throw new Error('socket closed');
        return { quotes: [] };
    } });
    const result = await service.get(query);
    assert.equal(result.dataStatus, 'NO_DATA');
    assert.deepEqual(result.candles, []);
    assert.equal(calls, 2);
    await service.get(query);
    assert.equal(calls, 3);
});

test('provider errors never produce candles and permanent errors are not retried', async () => {
    for (const [status, expected] of [[404, 'SYMBOL_UNAVAILABLE'], [429, 'PROVIDER_UNAVAILABLE'], [500, 'PROVIDER_UNAVAILABLE']]) {
        let calls = 0;
        const service = createHistoricalService({ now, chart: async () => {
            calls++;
            throw Object.assign(new Error('upstream error'), { status });
        } });
        await assert.rejects(service.get(query), { code: expected });
        assert.equal(calls, status === 500 ? 2 : 1);
    }
    const malformed = createHistoricalService({ now, chart: async () => ({}) });
    await assert.rejects(malformed.get(query), { code: 'PROVIDER_UNAVAILABLE' });
});

test('bounds the time spent waiting on a provider and aborts both attempts', async () => {
    const signals = [];
    const service = createHistoricalService({ now, timeoutMs: 5, chart: (_, __, signal) => {
        signals.push(signal);
        return new Promise(() => {});
    } });
    await assert.rejects(service.get(query), { code: 'TIMEOUT' });
    assert.equal(signals.length, 2);
    assert.ok(signals.every(signal => signal.aborted));
});


test('SQLite history cache survives reconnect, invalidates and never serves an expired snapshot', async t => {
    const { Sequelize, DataTypes } = require('sequelize');
    const { mkdtemp, rm } = require('node:fs/promises');
    const path = require('node:path');
    const os = require('node:os');
    const { persistentHistory } = require('../intelligence/historicalCache');
    const directory = await mkdtemp(path.join(os.tmpdir(), 'history-cache-test-'));
    const storage = path.join(directory, 'history.sqlite');
    let database;
    t.after(async () => {
        await database?.close();
        await rm(directory, { recursive: true, force: true });
    });
    async function connect() {
        database = new Sequelize({ dialect: 'sqlite', storage, logging: false });
        const model = database.define('HistoricalCache', {
            key: { type: DataTypes.STRING, primaryKey: true },
            expiresAt: DataTypes.BIGINT, response: DataTypes.JSON
        }, { timestamps: false });
        await database.sync();
        return persistentHistory(model);
    }
    let time = now();
    let calls = 0;
    let failure = false;
    const chart = async () => {
        calls++;
        if (failure) throw Object.assign(new Error('rate limited'), { status: 429 });
        return { quotes: [candle('2026-12-14')] };
    };
    const setup = persistence => createHistoricalService({ chart, persistence, now: () => time, ttlMs: 30 });
    const first = setup(await connect());
    const retrieved = await first.get(query);
    await database.close();
    const restarted = setup(await connect());
    assert.equal((await restarted.get(query)).retrievedAt, retrieved.retrievedAt);
    assert.equal(calls, 1);
    const cacheTable = database.models.HistoricalCache;
    const stored = await cacheTable.findOne();
    await stored.update({ response: { ...stored.response, splitDates: null } });
    const rebuilt = setup(persistentHistory(cacheTable));
    assert.deepEqual((await rebuilt.get(query)).splitDates, []);
    assert.equal(calls, 2);
    await rebuilt.invalidate(query);
    await rebuilt.get(query);
    assert.equal(calls, 3);
    time += 31;
    failure = true;
    await assert.rejects(rebuilt.get(query), { code: 'PROVIDER_UNAVAILABLE' });
    assert.equal(calls, 4);
});

test('trailing weekday gaps are reported and are not cached as current coverage', async () => {
    let calls = 0;
    const service = createHistoricalService({
        now, chart: async () => { calls++; return { quotes: [candle('2026-12-09')] }; }
    });
    const result = await service.get(query);
    assert.equal(result.freshness, 'STALE');
    assert.equal(result.trailingWeekdays, 3);
    assert.equal(result.priceBasis, 'PROVIDER_OHLC');
    await service.get(query);
    assert.equal(calls, 2);
});
