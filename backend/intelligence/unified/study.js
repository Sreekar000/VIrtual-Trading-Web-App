const { createHash } = require('node:crypto');
const { setImmediate: yieldToServer } = require('node:timers/promises');
const { configuration } = require('../../backtesting/configuration');
const { createDecisionEvaluator } = require('../../backtesting/decisions');
const { simulate } = require('../../backtesting/engine');
const { invalid, normalizeSymbol } = require('../contracts');
const { segments, vector } = require('./trend');

const HORIZON = 21;
const POLICY = Object.freeze({ initialCapital: 1_000_000, positionSizePercent: 100, brokeragePercent: .1,
    slippagePercent: .05, includePotentialSignals: true });
const signalFeatures = () => ({ current: {}, previous: {} });

function scope(input) {
    const { years = 5, symbol } = input ?? {};
    if (![5, 10].includes(years)) throw invalid('Choose five or ten years.');
    return { symbol: normalizeSymbol(symbol), years };
}

async function observations(history) {
    const rows = segments(history);
    let start = 0;
    const data = [];
    for (let i = 0; i < rows.length; i++) {
        if (i % 32 === 0) await yieldToServer();
        if (rows[i].segment !== rows[i - 1]?.segment) start = i;
        const { date, close, segment } = rows[i];
        data.push({ date, close, segment,
            features: vector(rows.slice(Math.max(start, i - 309), i + 1)) });
    }
    return { rows, data };
}

function anchors(rows, features, horizon = HORIZON) {
    const step = Math.max(5, Math.ceil(rows.length / 220));
    const result = [];
    for (let i = 0; i + horizon < rows.length - 1; i += step) {
        if (features[i]?.features && rows[i].segment === rows[i + horizon].segment
            && rows[i - 199]?.segment === rows[i].segment) result.push(i);
    }
    return result;
}

async function buildLabels(symbol, rows, features, strategies, progress = () => {}) {
    const eligible = anchors(rows, features);
    const catalog = strategies.listStrategies();
    const needed = new Set(eligible.flatMap(anchor => Array.from({ length: HORIZON }, (_, offset) => anchor + offset)));
    const days = [...needed].sort((a, b) => a - b);
    const samples = eligible.map(anchor => ({ anchor, outcomes: [] }));
    const starts = [];
    for (let i = 0, start = 0; i < rows.length; i++) {
        if (rows[i].segment !== rows[i - 1]?.segment) start = i;
        starts.push(start);
    }

    for (const strategy of catalog) {
        progress(strategy.id);
        const strategyId = strategy.id;
        const { parameters } = strategies.configureStrategy(strategyId);
        const config = { ...POLICY, strategyId, strategyParameters: parameters,
            fibonacciTriggerPercent: strategyId === 'fibonacci-retracement' ? 61.8 : null };
        const decide = createDecisionEvaluator({ config, getTechnicalFeatures: signalFeatures,
            strategy: candles => strategies.executeStrategy({ symbol, strategy: strategyId, parameters, candles }) });
        const decisions = new Map();
        let last;
        for (const index of days) {
            if (index % 25 === 0) await yieldToServer();
            if (config.fibonacciTriggerPercent !== null && (last !== index - 1 || starts[last] !== starts[index])) {
                if (index > starts[index]) decide(rows.slice(Math.max(starts[index], index - 310), index));
            }
            decisions.set(rows[index].date, decide(rows.slice(Math.max(starts[index], index - 309), index + 1)));
            last = index;
        }
        for (const sample of samples) {
            if (sample.unavailable) continue;
            const candles = rows.slice(sample.anchor, sample.anchor + HORIZON + 1);
            if (!candles.slice(0, -1).some(row => decisions.get(row.date).ready)) {
                sample.unavailable = true;
                continue;
            }
            const run = await simulate({ config: configuration({
                ...config, symbol, startDate: candles[0].date, endDate: candles.at(-1).date
            }), history: { dataStatus: 'VALID', candles }, decide: prefix => decisions.get(prefix.at(-1).date) });
            const { totalReturnPercent, totalTrades, winningTrades, grossProfit, grossLoss, maximumDrawdownPercent } = run.metrics;
            sample.outcomes.push({ strategyId, net: totalReturnPercent, trades: totalTrades, wins: winningTrades,
                grossProfit, grossLoss, drawdown: maximumDrawdownPercent });
        }
    }

    const complete = samples.filter(sample => !sample.unavailable);
    for (const sample of complete) {
        const candles = rows.slice(sample.anchor, sample.anchor + HORIZON + 1);
        const result = await simulate({ config: configuration({
            ...POLICY, symbol, strategyId: 'buy-hold', startDate: candles[0].date, endDate: candles.at(-1).date
        }), history: { dataStatus: 'VALID', candles }, decide: prefix => ({
            signal: prefix.length === 1 ? 'BUY' : 'HOLD', ready: true
        }) });
        sample.buyHold = result.metrics.totalReturnPercent;
    }
    const fingerprint = createHash('sha256').update(JSON.stringify({ samples: complete, catalog, policy: POLICY,
        basis: 'provider-ohlc-21-v1', candles: rows.map(({ date, open, high, low, close, volume, segment }) =>
            [date, open, high, low, close, volume, segment]) })).digest('hex');
    return { samples: complete, excluded: samples.length - complete.length,
        catalog: catalog.map(({ id, name }) => ({ id, name })), fingerprint };
}

module.exports = { HORIZON, POLICY, scope, observations, anchors, buildLabels };
