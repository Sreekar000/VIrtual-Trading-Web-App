const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { request } = require('./helpers/http');
const { technicalFeatures } = require('../intelligence/indicators');
const strategy = require('../intelligence/strategies');
const { ServiceError } = require('../intelligence/contracts');
const { createMlClient } = require('../ml/client');
const { createMlRouter } = require('../ml/routes');
const { exportDataset } = require('../ml/contracts');

const configuration = {
    strategyParameters: { period: 2 }, initialCapital: 1000000, positionQuantity: null, positionSizePercent: 10,
    brokeragePercent: 0.1, slippagePercent: 0.05, stopLossPercent: 3, targetPercent: 4,
    includePotentialSignals: true, fibonacciTriggerPercent: null
};
const saved = {
    id: 12, symbol: 'POLYCAB.NS', rule: null, strategyId: 'rsi', configuration, engineVersion: '1', status: 'COMPLETED',
    historical: { source: 'Yahoo Finance', vintage: 'PROVIDER_HISTORY_VINTAGE_UNVERIFIED', fingerprint: 'a'.repeat(64) }
};
const candle = (date, close, volume = 10) => ({ date, close, high: close, low: close, open: close, volume });
function fakeRepository() {
    return {
        async get(owner, id) {
            if (owner !== 7 || id !== saved.id) throw new ServiceError(404, 'BACKTEST_NOT_FOUND', 'Backtest not found.');
            return saved;
        },
        async trades() {
            const market = candle('2026-10-01', 10);
            return [{
                decisionAt: market.date, entryDate: '2026-10-02', outcomeAt: '2026-10-06', entryPrice: 11, exitPrice: 13,
                grossPnL: 4, netPnL: 4, quantity: 2, brokerage: 0, slippage: 0, returnPercent: 18.18, holdingDays: 4,
                exitReason: 'SIGNAL_EXIT', exitDrawdownPercent: 1,
                decision: { asOf: market.date, market, featurePhase: 'SESSION_CLOSE', signal: 'BUY', strategySignal: 'BUY',
                    features: technicalFeatures([market]).current, previousFeatures: technicalFeatures([market]).previous,
                    strategyValues: {}, fibonacciReferenceLevel: null }
            }];
        }
    };
}

function routerWith({ client, historical, rules = {} }) {
    const app = express();
    app.use(express.json());
    app.use('/api/ml', createMlRouter({
        auth(req, res, next) {
            if (!req.headers.authorization) return res.status(401).json({ message: 'Missing token.' });
            req.user = Number(req.headers.authorization.split(' ').at(-1));
            return next();
        },
        client, historical, rules, strategy, technicalFeatures, repository: fakeRepository(), trainers: new Set(['7'])
    }));
    return app;
}

test('dataset export scopes reads to the caller and keeps labels outside decision features', async () => {
    const repo = fakeRepository();
    await assert.rejects(exportDataset(repo, 8, [12]), { status: 404 });
    await assert.rejects(exportDataset(repo, 7, [12, 12]), { status: 400 });
    const result = await exportDataset(repo, 7, [12]);
    const [exported] = result.runs[0].trades;
    assert.equal(exported.tradeId, '12:1');
    assert.equal(exported.decision.featureDate, '2026-10-01');
    assert.equal(exported.outcome.netPnL, 4);
    assert.doesNotMatch(JSON.stringify(exported.decision), /netPnL|exitPrice|outcome|returnPercent/);
});

test('ML routes enforce training access and project live features using the saved rules and strategy path', async () => {
    const calls = [];
    const client = { async request(owner, path, data) {
        calls.push({ owner, path, data });
        if (path === '/models') return { models: [{ modelVersion: 'version' }] };
        if (path === '/training/run') return { status: 'RUNNING', jobId: 'a'.repeat(32) };
        if (path === '/analysis/evaluate') return { analysisStatus: 'RESEARCH_ONLY' };
    } };
    const bars = Array.from({ length: 30 }, (_, index) => candle(
        new Date(Date.UTC(2026, 10, index + 1)).toISOString().slice(0, 10), 100 - index, 10 + index
    ));
    const app = routerWith({ client, historical: { async get(input) {
        assert.equal(input.symbol, saved.symbol);
        return { dataStatus: 'VALID', candles: bars };
    } } });
    const run = (token, path, data) => request(app, 'POST', '/api/ml' + path, { token, data });
    assert.equal((await run(undefined, '/train', { runIds: [12] })).status, 401);
    assert.equal((await run('8', '/train', { runIds: [12] })).status, 403);
    assert.equal((await run('8', '/analyze', { runId: 12 })).status, 404);
    assert.equal((await run('7', '/train', { runIds: [12] })).status, 202);
    assert.equal((await run('7', '/analyze', { runId: 12 })).status, 200);
    assert.deepEqual(calls.map(call => call.path), ['/training/run', '/models', '/analysis/evaluate']);
    const { decision, profile } = calls.at(-1).data;
    assert.equal(profile.strategyId, 'rsi');
    assert.equal(decision.signal, 'BUY');
    assert.equal(decision.strategySignal, 'POTENTIAL_BUY');
    assert.equal(decision.technical.RSI, 0);
    assert.equal(decision.technical.SMA, 80.5);
    assert.equal(decision.technical.EMA, 76.5);
    assert.ok(Math.abs(decision.technical.MACD - -7) < 1e-9);
    assert.equal(decision.previous.VOLUME, 38);
    assert.equal(decision.date, bars.at(-1).date);
});

test('untrained models return explicitly without loading historical candles', async () => {
    const app = routerWith({
        client: { request: async () => ({ models: [], registryStatus: 'AVAILABLE' }) },
        historical: { async get() { assert.fail('Untrained inference must not fetch history'); } }
    });
    const response = await request(app, 'POST', '/api/ml/analyze', { token: '7', data: { runId: 12 } });
    assert.equal(response.status, 200);
    assert.equal(response.body.analysisStatus, 'MODEL_NOT_TRAINED');
    assert.equal(response.body.positiveOutcomeProbability, null);
});

test('ML HTTP client binds ownership, blocks redirects, handles timeouts and redacts remote failures', async () => {
    const client = createMlClient({
        url: 'http://127.0.0.1:8000', token: 'disposable-test-token',
        fetchImpl: async (url, options) => {
            assert.equal(url, 'http://127.0.0.1:8000/models');
            assert.equal(options.headers['x-ml-owner'], '7');
            assert.equal(options.redirect, 'error');
            return new Response(JSON.stringify({ detail: '/private/path traceback' }), { status: 500 });
        }
    });
    await assert.rejects(client.request(7, '/models'), { code: 'ML_SERVICE_ERROR', message: 'The ML service could not complete the request.' });
    let signal;
    const slow = createMlClient({
        url: 'http://127.0.0.1:8000', token: 'disposable-test-token', timeoutMs: 5,
        fetchImpl: (_, options) => { signal = options.signal; return new Promise(() => {}); }
    });
    await assert.rejects(slow.request(7, '/models'), { code: 'TIMEOUT' });
    assert.ok(signal.aborted);
    await assert.rejects(createMlClient({}).request(7, '/models'), { code: 'ML_NOT_CONFIGURED' });
});

test('accepting evaluated evidence creates a separate rule from the registry snapshot', async () => {
    const version = 'v1-' + 'a'.repeat(32);
    const profileId = 'b'.repeat(64);
    const added = { indicator: 'RSI', operator: 'GTE', threshold: 40 };
    const original = { indicator: 'SMA', operator: 'GT', threshold: 100 };
    let created;
    const app = routerWith({
        client: { async request(owner, path) {
            assert.equal(owner, 7);
            assert.equal(path, `/models/${version}`);
            return { model: { profiles: { [profileId]: { symbol: 'POLYCAB.NS' } },
                recommendations: { [profileId]: {
                    id: 'rsi-min-40', validationStatus: 'HISTORICAL_FILTER_HOLDOUT',
                    originalConditions: [original], condition: added
                } } } };
        } },
        rules: { async create(owner, rule) {
            assert.equal(owner, 7);
            created = rule;
            return { id: 99, ...rule };
        } }
    });
    const save = data => request(app, 'POST', '/api/ml/recommendations/save', { token: '7', data });
    assert.equal((await save({ version, profileId, suggestionId: 'unknown' })).status, 404);
    assert.equal(created, undefined);
    const result = await save({ version, profileId, suggestionId: 'rsi-min-40', condition: { threshold: 99 } });
    assert.equal(result.status, 201);
    assert.deepEqual(result.body.rule.conditions, [original, added]);
});
