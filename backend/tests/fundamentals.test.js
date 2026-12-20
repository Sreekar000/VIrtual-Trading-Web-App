const test = require('node:test');
const assert = require('node:assert/strict');
const { decodeAnnualStatements } = require('../market/yahooStatements');
const { createFundamentalsProvider, snapshot } = require('../intelligence/fundamentals');

test('keeps reported zeros and fiscal periods, and rejects ambiguous statement currency', () => {
    const series = [{ annualTotalDebt: [
        { asOfDate: '2026-03-31', periodType: '12M', currencyCode: 'INR', reportedValue: { raw: 0 } },
        { asOfDate: '2025-09-30', periodType: '3M', currencyCode: 'INR', reportedValue: { raw: 10 } }
    ] }];
    const decoded = decodeAnnualStatements({ timeseries: { result: series } });
    assert.deepEqual(decoded, { currency: 'INR', rows: [{ date: '2026-03-31', totalDebt: 0 }] });
    series.push({ annualTotalRevenue: [{ asOfDate: '2026-03-31', periodType: '12M',
        currencyCode: 'USD', reportedValue: { raw: 700 } }] });
    assert.deepEqual(decodeAnnualStatements({ timeseries: { result: series } }), { currency: null, rows: [] });
});

test('derives financial ratios without mixing currencies or supplying undefined or bank-specific measures', () => {
    const rows = [{ date: '2026-03-31', netIncome: 20, totalRevenue: 100, EBIT: 28, interestExpense: 4,
        totalAssets: 100, currentLiabilities: 30, operatingCashFlow: 25, capitalExpenditure: -5, dilutedEPS: 2 },
    { date: '2025-03-31', netIncome: -1, totalRevenue: 80, totalAssets: 60 }];
    const result = snapshot({ price: { currency: 'INR', regularMarketPrice: 100 } }, { currency: 'USD', rows });
    assert.equal(result.PE.value, null);
    assert.equal(result.EPS.currency, 'USD');
    assert.equal(result.ROCE.value, 40);
    assert.equal(result.ROA.value, 25);
    assert.equal(result.INTEREST_COVERAGE.value, 7);
    assert.equal(result.FREE_CASH_FLOW.value, 20);
    assert.equal(result.REVENUE_GROWTH.value, 25);
    assert.equal(result.PROFIT_GROWTH.value, null);
    assert.equal(snapshot({ assetProfile: { industry: 'Banks - Regional' } }, { currency: 'USD', rows }).ROCE.status, 'NOT_APPLICABLE');
});

test('coalesces requests, bounds retries and caches a degraded snapshot briefly', async () => {
    let time = Date.parse('2026-12-16');
    let summaryCalls = 0;
    let annualCalls = 0;
    const provider = createFundamentalsProvider({
        quoteSummary: async () => {
            summaryCalls++;
            if (summaryCalls === 1) throw Object.assign(new Error('temporary'), { status: 502 });
            return { summaryDetail: { trailingPE: 15 } };
        },
        annualStatements: async () => { annualCalls++; throw Object.assign(new Error('throttled'), { status: 429 }); }
    }, { now: () => time });
    const [first, second] = await Promise.all([provider.get('TCS'), provider.get('TCS.NS')]);
    assert.equal(first, second);
    assert.equal(first.metrics.PE.value, 15);
    assert.equal(first.status, 'PARTIAL');
    assert.deepEqual(first.diagnostics.map(({ attempts, code }) => [attempts, code]), [[2, undefined], [1, 'RATE_LIMITED']]);
    assert.equal(await provider.get('TCS'), first);
    time += 30_001;
    assert.notEqual(await provider.get('TCS'), first);
    assert.equal(summaryCalls, 3);
    assert.equal(annualCalls, 2);
});
