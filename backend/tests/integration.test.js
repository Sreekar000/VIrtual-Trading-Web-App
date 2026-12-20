const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { request } = require('./helpers/http');
const { Sequelize } = require('sequelize');
const { createAnalysis } = require('../intelligence/analysis');
const strategy = require('../intelligence/strategies');
const { createRulesService } = require('../intelligence/rules');
const { mapFundamentals } = require('../intelligence/fundamentals');

const savedRule = {
    name: 'Composite', logic: 'OR', action: 'BUY',
    conditions: [
        { indicator: 'ROI', operator: 'GT', threshold: 10 },
        { indicator: 'RSI', operator: 'GT', threshold: 50 }
    ]
};
const candle = (date, close) => ({ date, open: close, high: close, low: close, close, volume: 100 });

test('production route wiring supports isolated and combined analysis alongside existing app flows', async t => {
    const sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
    t.after(() => sequelize.close());
    const dbPath = require.resolve('../config/database');
    require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: sequelize };
    const before = process.env.JWT_SECRET;
    process.env.JWT_SECRET = randomBytes(32).toString('hex');
    t.after(() => {
        if (before === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = before;
    });
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-15T05:00:00Z') });

    const yahoo = require('yahoo-finance2');
    let chartCalls = 0;
    let fundamentalCalls = 0;
    let quotePrice = 100;
    const originalYahoo = yahoo.default;
    t.after(() => { yahoo.default = originalYahoo; });
    yahoo.default = class TestProvider {
        async quote(symbol) {
            if (symbol === 'UNAVAILABLE.NS') throw new Error('provider unavailable');
            return { regularMarketPrice: quotePrice, regularMarketTime: new Date(Date.now() - (symbol === 'STALE.NS' ? 60 * 60 * 1000 : 0)),
                currency: 'INR', marketState: 'REGULAR' };
        }
        async chart(symbol) {
            chartCalls++;
            if (symbol === 'UNAVAILABLE.NS') throw Object.assign(new Error('provider failed'), { status: 503 });
            if (symbol === 'BACKTEST.NS') return {
                meta: { currency: 'INR' },
                quotes: [3, 4, 7, 8, 9, 10, 11].map((day, index) => candle(
                    `2026-12-${String(day).padStart(2, '0')}`, [90, 100, 110, 105, 95, 85, 100][index]
                ))
            };
            return { meta: { currency: 'INR' }, quotes: [
                candle('2026-12-10', 100), candle('2026-12-11', 101), candle('2026-12-14', 103)
            ] };
        }
        async quoteSummary() {
            fundamentalCalls++;
            return { financialData: { returnOnEquity: 0.25 } };
        }
    };
    const app = require('../server');
    await sequelize.sync();
    const http = (method, url, options) => request(app, method, '/api' + url, options);
    const credentials = { name: 'Test user', email: 'test@example.invalid', password: randomBytes(16).toString('hex') };

    assert.equal((await http('GET', '/rules')).status, 401);
    assert.equal((await http('GET', '/trades/history', { token: 'not-a-session' })).status, 401);
    const signup = await http('POST', '/auth/signup', { data: credentials });
    assert.equal(signup.status, 200);
    const login = await http('POST', '/auth/login', { data: credentials });
    assert.equal(login.status, 200);
    const authenticated = { token: login.body.token };
    const asUser = (method, path, data) => http(method, path, { ...authenticated, data });
    assert.equal((await asUser('GET', '/auth/me')).body.id, signup.body.user.id);

    const strategies = await asUser('GET', '/strategies');
    assert.equal(strategies.body.strategies.length, 10);
    const standalone = await asUser('POST', '/strategies/execute', {
        symbol: 'POLYCAB', strategy: 'momentum', parameters: { period: 1 }, candles: [candle('2026-12-11', 99), candle('2026-12-14', 100)]
    });
    assert.equal(standalone.body.signal, 'BUY');
    const rule = await asUser('POST', '/rules', savedRule);
    assert.equal(rule.status, 201);
    const standaloneRules = await asUser('POST', '/rules/evaluate', { symbol: 'POLYCAB', current: { ROI: 12 } });
    assert.equal(standaloneRules.body.results[0].overallResult, 'PASS');
    assert.equal(chartCalls, 0);

    const historical = await asUser('GET', '/historical/POLYCAB?period=1m');
    assert.equal(historical.status, 200, JSON.stringify(historical.body));
    assert.equal(historical.body.candles.length, 3);
    const combined = await asUser('POST', '/intelligence/analyze', {
        symbol: 'POLYCAB', period: '1m', fundamentals: { ROI: 12 }, strategy: { id: 'momentum', parameters: { period: 1 } }
    });
    assert.equal(combined.status, 200);
    assert.equal(combined.body.components.historical.data.candles.length, 3);
    assert.equal(combined.body.components.strategy.data.signal, 'BUY');
    assert.equal(combined.body.components.rules.data.results[0].conditions[1].status, 'MISSING_DATA');
    assert.equal(combined.body.components.rules.data.results[0].overallResult, 'PASS');
    assert.equal(chartCalls, 1);
    assert.equal(fundamentalCalls, 0);

    const roeRule = await asUser('POST', '/rules', {
        ...savedRule, conditions: [{ indicator: 'ROE', operator: 'GT', threshold: 20 }]
    });
    const liveFundamental = { symbol: 'POLYCAB', include: ['rules'], ruleId: roeRule.body.rule.id };
    const roe = await asUser('POST', '/intelligence/analyze', liveFundamental);
    assert.equal(roe.body.components.rules.data.results[0].conditions[0].actual, 25);
    const past = await asUser('POST', '/intelligence/analyze', { ...liveFundamental, from: '2026-12-10', to: '2026-12-12' });
    assert.equal(past.body.components.rules.data.results[0].overallResult, 'MISSING_DATA');
    assert.equal(fundamentalCalls, 1);

    const down = await asUser('POST', '/intelligence/analyze', {
        symbol: 'UNAVAILABLE', strategy: { id: 'rsi' }, fundamentals: { ROI: 25 }
    });
    assert.equal(down.status, 200);
    assert.equal(down.body.components.historical.error.code, 'PROVIDER_UNAVAILABLE');
    assert.equal(down.body.components.strategy.error.code, 'HISTORY_REQUIRED');
    assert.equal(down.body.components.rules.data.results[0].overallResult, 'PASS');

    assert.equal((await asUser('PATCH', `/rules/${rule.body.rule.id}`, { enabled: false })).body.rule.enabled, false);
    assert.equal((await asUser('DELETE', `/rules/${rule.body.rule.id}`)).status, 204);
    assert.equal((await asUser('GET', `/rules/${rule.body.rule.id}`)).status, 404);

    const order = { symbol: 'POLYCAB.NS', quantity: 2 };
    const bought = await asUser('POST', '/trades/buy', order);
    assert.equal(bought.body.balance, signup.body.user.balance - 200);
    const portfolio = await asUser('GET', '/trades/portfolio');
    assert.equal(portfolio.body[0].quantity, 2);
    quotePrice = 110;
    t.mock.timers.setTime(Date.now() + 6000); // A new quote becomes available after the short quote cache expires.
    const sold = await asUser('POST', '/trades/sell', order);
    assert.equal(sold.body.balance, signup.body.user.balance + 20);
    assert.deepEqual((await asUser('GET', '/trades/portfolio')).body, []);
    assert.equal((await asUser('GET', '/trades/history')).body.length, 2);
    assert.equal((await asUser('GET', '/trades/stats')).body.realizedPnl, 20);
    const watchlist = await asUser('POST', '/watchlists', { name: 'Test stocks' });
    await asUser('POST', `/watchlists/${watchlist.body.id}/items`, { stockSymbol: 'POLYCAB.NS', companyName: 'Polycab' });
    const watchlists = await asUser('GET', '/watchlists');
    assert.equal(watchlists.body[0].WatchlistItems[0].stockSymbol, 'POLYCAB.NS');
    assert.equal((await asUser('GET', '/leaderboard')).body[0].id, signup.body.user.id);
    assert.equal((await asUser('GET', '/stocks/quote/POLYCAB.NS')).body.c, 110);
    const badQuantity = await asUser('POST', '/trades/buy', { symbol: 'POLYCAB.NS', quantity: -2 });
    assert.equal(badQuantity.status, 400);
    assert.equal((await asUser('POST', '/trades/sell', { symbol: 'POLYCAB.NS', quantity: '2.5' })).status, 400);
    assert.equal((await asUser('POST', '/trades/buy', { symbol: 'UNAVAILABLE', quantity: 1 })).body.code, 'QUOTE_UNAVAILABLE');
    assert.equal((await asUser('POST', '/trades/buy', { symbol: 'STALE', quantity: 1 })).body.code, 'QUOTE_NOT_EXECUTABLE');
    assert.equal((await asUser('GET', '/stocks/quote/UNAVAILABLE')).status, 502);
    assert.equal((await asUser('GET', '/stocks/chart/UNAVAILABLE?range=3m')).status, 502);
    assert.equal((await asUser('POST', '/stocks/quotes', { symbols: ['POLYCAB.NS', 'UNAVAILABLE'] })).body.UNAVAILABLE.dataStatus, 'UNAVAILABLE');
    assert.equal((await asUser('GET', '/trades/history')).body.length, 2);
    const buy = await Promise.all(Array.from({ length: 2 }, () =>
        asUser('POST', '/trades/buy', { symbol: 'polycab', quantity: 7000 })));
    assert.deepEqual(buy.map(row => row.status).sort(), [200, 400]);
    assert.equal((await asUser('GET', '/trades/portfolio')).body[0].quantity, 7000);
    const sell = await Promise.all(Array.from({ length: 2 }, () =>
        asUser('POST', '/trades/sell', { symbol: 'POLYCAB.NS', quantity: 7000 })));
    assert.deepEqual(sell.map(row => row.status).sort(), [200, 400]);
    assert.equal((await asUser('GET', '/auth/me')).body.balance, signup.body.user.balance + 20);
    const watchlistConcurrent = await Promise.all(Array.from({ length: 2 }, () =>
        asUser('POST', `/watchlists/${watchlist.body.id}/items`, { stockSymbol: 'TCS' })));
    assert.deepEqual(watchlistConcurrent.map(row => row.status).sort(), [200, 400]);
    assert.equal((await asUser('GET', '/watchlists')).body[0].WatchlistItems.length, 2);


    const backtestConfig = {
        symbol: 'BACKTEST', startDate: '2026-12-03', endDate: '2026-12-11',
        strategyId: 'momentum', strategyParameters: { period: 1 },
        initialCapital: 1000, positionQuantity: 2, brokeragePercent: 0, slippagePercent: 0
    };
    assert.equal((await http('POST', '/backtests', { data: backtestConfig })).status, 401);
    const started = await asUser('POST', '/backtests', backtestConfig);
    assert.equal(started.status, 201, JSON.stringify(started.body));
    const run = started.body.backtest;
    assert.deepEqual(run.metrics.finalCapital, 970);
    assert.equal(run.trades[0].decisionAt, '2026-12-04');
    assert.equal(run.trades[0].entryDate, '2026-12-07');
    assert.equal(run.trades[0].outcomeAt, '2026-12-09');
    assert.equal(run.trades[0].decision.features.DAILY_CHANGE > 0, true);
    assert.equal(run.equity.length, 7);
    assert.equal((await asUser('GET', '/backtests')).body.backtests[0].id, run.id);
    assert.deepEqual((await asUser('GET', `/backtests/${run.id}/trades`)).body.trades, run.trades);
    assert.deepEqual((await asUser('GET', `/backtests/${run.id}/equity`)).body.equity, run.equity);
    assert.deepEqual((await asUser('GET', `/backtests/${run.id}`)).body.backtest.metrics, run.metrics);

    const technicalRule = await asUser('POST', '/rules', {
        ...savedRule, conditions: [{ indicator: 'DAILY_CHANGE', operator: 'GT', threshold: 0 }]
    });
    const ruleId = technicalRule.body.rule.id;
    const ruleOnly = await asUser('POST', '/backtests', {
        ...backtestConfig, strategyId: null, strategyParameters: {}, userRuleId: ruleId
    });
    assert.equal(ruleOnly.status, 201);
    assert.equal(ruleOnly.body.backtest.trades[0].exitReason, 'END_OF_PERIOD');
    const combinedRun = await asUser('POST', '/backtests', { ...backtestConfig, userRuleId: ruleId });
    assert.equal(combinedRun.body.backtest.trades[0].decision.ruleResult.overallResult, 'PASS');
    const callsBeforeFundamentalBacktest = fundamentalCalls;
    const fundamentalsOnly = await asUser('POST', '/backtests', {
        ...backtestConfig, strategyId: null, strategyParameters: {}, userRuleId: roeRule.body.rule.id
    });
    assert.equal(fundamentalsOnly.body.error.code, 'INSUFFICIENT_SIGNAL_DATA');
    assert.equal(fundamentalCalls, callsBeforeFundamentalBacktest);

    const runRsi = await asUser('POST', '/backtests', { ...backtestConfig, strategyId: 'rsi', strategyParameters: { period: 2 } });
    assert.equal(runRsi.status, 201);
    const compare = await asUser('POST', '/backtests/compare', { ids: [run.id, runRsi.body.backtest.id] });
    assert.equal(compare.status, 200);
    assert.deepEqual(compare.body.backtests.map(item => item.strategyId), ['momentum', 'rsi']);
    const mismatch = await asUser('POST', '/backtests/compare', { ids: [run.id, combinedRun.body.backtest.id] });
    assert.equal(mismatch.body.error.code, 'COMPARISON_MISMATCH');
    const unavailable = await asUser('POST', '/backtests', { ...backtestConfig, symbol: 'UNAVAILABLE' });
    assert.equal(unavailable.status, 502);
    assert.equal(unavailable.body.error.code, 'PROVIDER_UNAVAILABLE');
    const short = await asUser('POST', '/backtests', { ...backtestConfig, strategyId: 'macd', strategyParameters: {} });
    assert.equal(short.body.error.code, 'INSUFFICIENT_SIGNAL_DATA');

    const other = (await http('POST', '/auth/signup', { data: { ...credentials, email: 'other@example.invalid' } })).body;
    const asOther = (method, path, data) => http(method, path, { token: other.token, data });
    assert.deepEqual((await asOther('GET', '/backtests')).body.backtests, []);
    for (const suffix of ['', '/trades', '/equity']) {
        assert.equal((await asOther('GET', `/backtests/${run.id}${suffix}`)).status, 404);
    }
    assert.equal((await asOther('POST', '/backtests/compare', { ids: [run.id, runRsi.body.backtest.id] })).status, 404);
    assert.equal((await asOther('DELETE', `/backtests/${run.id}`)).status, 404);
    assert.equal((await asOther('POST', '/backtests', { ...backtestConfig, userRuleId: ruleId })).status, 404);
    assert.equal((await asUser('DELETE', `/backtests/${run.id}`)).status, 204);
    const { Backtest, BacktestTrade, BacktestEquityPoint } = require('../models/Backtest');
    assert.equal(await BacktestTrade.count({ where: { backtestId: run.id } }), 0);
    assert.equal(await BacktestEquityPoint.count({ where: { backtestId: run.id } }), 0);

    const savedCount = await Backtest.count();
    const savedTradeCount = await BacktestTrade.count();
    BacktestEquityPoint.addHook('beforeBulkCreate', 'failOnce', () => { throw new Error('injected persistence error'); });
    try {
        const failedSave = await asUser('POST', '/backtests', backtestConfig);
        assert.equal(failedSave.status, 500);
        assert.equal(failedSave.body.error.code, 'BACKTEST_ERROR');
        assert.equal(await Backtest.count(), savedCount);
        assert.equal(await BacktestTrade.count(), savedTradeCount);
    } finally {
        BacktestEquityPoint.removeHook('beforeBulkCreate', 'failOnce');
    }
    assert.equal((await asUser('POST', '/backtests', backtestConfig)).status, 201);

});

test('an execution failure is isolated from history and rule evaluation', async () => {
    const rows = [candle('2026-12-10', 100)];
    const rules = createRulesService();
    const analyze = createAnalysis({
        historical: { get: async () => ({ dataStatus: 'VALID', candles: rows }) },
        rules: { ...rules, list: async () => [savedRule] },
        strategy: { ...strategy, executeStrategy: () => { throw new Error('internal message'); } },
        fundamentals: { get: async () => { throw new Error('fundamentals unavailable'); } }
    });
    const output = await analyze(1, { symbol: 'POLYCAB', strategy: { id: 'rsi' } });
    assert.deepEqual(output.components.historical.data.candles, rows);
    assert.equal(output.components.rules.status, 'OK');
    assert.equal(output.components.strategy.error.code, 'SERVICE_ERROR');
    assert.doesNotMatch(output.components.strategy.error.message, /internal message/);
});

test('maps current fundamentals and preserves unavailable values', () => {
    const snapshot = mapFundamentals({
        summaryDetail: { trailingPE: 18 },
        defaultKeyStatistics: { priceToBook: 2, trailingEps: 4 },
        financialData: { returnOnEquity: 0.25, revenueGrowth: -0.05, debtToEquity: 25 },
        price: { currency: 'INR' }
    });
    assert.deepEqual(Object.fromEntries(Object.entries(snapshot).filter(([, value]) => value !== null)),
        { PE: 18, ROE: 25, PB: 2, EPS: 4, REVENUE_GROWTH: -5, DEBT_TO_EQUITY: 0.25 });
    assert.equal(mapFundamentals({}).PE, null);
});
