const { finite, normalizeSymbol, ServiceError, withTimeout } = require('./contracts');

const definitions = {
    PE: ['P/E', 'ratio', 'Valuation'], PB: ['P/B', 'ratio', 'Valuation'],
    EPS: ['EPS', 'perShare', 'Valuation'], MARKET_CAP: ['Market cap', 'money', 'Valuation'],
    BOOK_VALUE: ['Book value per share', 'perShare', 'Valuation'],
    DIVIDEND_YIELD: ['Dividend yield', 'percent', 'Valuation'],
    ROE: ['ROE', 'percent', 'Profitability'], ROCE: ['ROCE', 'percent', 'Profitability'],
    ROA: ['ROA', 'percent', 'Profitability'], OPERATING_MARGIN: ['Operating margin', 'percent', 'Profitability'],
    NET_PROFIT_MARGIN: ['Net profit margin', 'percent', 'Profitability'],
    REVENUE: ['Revenue', 'money', 'Financial performance'], NET_PROFIT: ['Net profit', 'money', 'Financial performance'],
    REVENUE_GROWTH: ['Revenue growth', 'percent', 'Financial performance'],
    PROFIT_GROWTH: ['Profit growth', 'percent', 'Financial performance'],
    TOTAL_DEBT: ['Total debt', 'money', 'Financial health'],
    DEBT_TO_EQUITY: ['Debt-to-equity', 'ratio', 'Financial health'],
    CURRENT_RATIO: ['Current ratio', 'ratio', 'Financial health'],
    INTEREST_COVERAGE: ['Interest coverage', 'ratio', 'Financial health'],
    FREE_CASH_FLOW: ['Free cash flow', 'money', 'Financial health']
};

const modules = ['summaryDetail', 'defaultKeyStatistics', 'financialData', 'price', 'assetProfile'];
const numeric = value => finite(value) ? value : null;
const currencyCode = value => typeof value === 'string' && /^[A-Z]{3}$/.test(value) ? value : null;
const divide = (top, bottom) => finite(top) && finite(bottom) && bottom > 0 ? numeric(top / bottom) : null;
const percent = value => finite(value) ? numeric(value * 100) : null;
const difference = (a, b) => finite(a) && finite(b) ? a - b : null;
const mean = (a, b) => finite(a) && finite(b) ? (a + b) / 2 : null;
const first = (...values) => values.find(finite) ?? null;

function snapshot(summary = {}, annual = {}) {
    const { summaryDetail: detail = {}, defaultKeyStatistics: stats = {}, financialData: fin = {}, price = {}, assetProfile = {} } = summary;
    const listingCurrency = currencyCode(price.currency);
    const financialCurrency = currencyCode(fin.financialCurrency);
    const statementCurrency = currencyCode(annual.currency);
    const [year = {}, previous = {}] = annual.rows ?? [];
    const annualDate = year.date ?? null;
    const consecutive = annualDate && previous.date
        && (Date.parse(annualDate) - Date.parse(previous.date)) / 86400000 >= 350
        && (Date.parse(annualDate) - Date.parse(previous.date)) / 86400000 <= 380;
    const isBank = /bank/i.test(assetProfile.industry ?? '')
        || (annualDate && !finite(year.currentAssets) && !finite(year.currentLiabilities)
            && finite(year.interestIncome) && finite(year.netInterestIncome) && !finite(year.operatingIncome));
    const metrics = Object.fromEntries(Object.entries(definitions).map(([key, [label, unit, group]]) => [
        key, { label, unit, group, value: null, status: 'MISSING', source: null, period: null, asOf: null, currency: null }
    ]));

    function set(key, value, period, source, currency = null, asOf = null) {
        const metric = metrics[key];
        if (metric.value !== null || !finite(value) || (['money', 'perShare'].includes(metric.unit) && !currency)) return;
        Object.assign(metric, { value, status: 'AVAILABLE', period, source, currency, asOf });
    }
    const point = (key, value, period, currency) => set(key, value, period, 'Yahoo Finance quote summary', currency);
    const report = (key, value, method, currency = null, period = 'FY') => set(key, value, period, method, currency, annualDate);
    const direct = 'Yahoo Finance annual statements';
    const computed = 'Calculated from Yahoo Finance annual statements';
    const equity = first(year.commonStockEquity, year.stockholdersEquity);
    const previousEquity = first(previous.commonStockEquity, previous.stockholdersEquity);
    const profit = first(year.netIncomeCommonStockholders, year.netIncome);
    const priorProfit = first(previous.netIncomeCommonStockholders, previous.netIncome);
    const book = divide(equity, year.ordinarySharesNumber);
    const operatingIncome = year.operatingIncome;
    const interest = first(year.interestExpense, year.interestExpenseNonOperating);
    const ebit = first(year.EBIT, year.ebit, finite(year.pretaxIncome) && finite(interest) ? year.pretaxIncome + Math.abs(interest) : null);
    const matchingQuoteCurrency = listingCurrency && statementCurrency === listingCurrency;

    point('PE', first(detail.trailingPE, price.trailingPE), 'TTM');
    point('PB', stats.priceToBook, 'Latest');
    point('EPS', stats.trailingEps, 'TTM', listingCurrency);
    point('MARKET_CAP', first(price.marketCap, detail.marketCap), 'Latest', listingCurrency);
    if (price.regularMarketPrice > 0 && stats.sharesOutstanding > 0) {
        set('MARKET_CAP', price.regularMarketPrice * stats.sharesOutstanding, 'Latest', 'Yahoo price × shares outstanding', listingCurrency);
    }
    point('BOOK_VALUE', stats.bookValue, 'Latest', listingCurrency);
    point('DIVIDEND_YIELD', percent(detail.dividendYield), 'Indicated annual');
    point('DIVIDEND_YIELD', percent(detail.trailingAnnualDividendYield), 'TTM');
    point('ROE', percent(fin.returnOnEquity), 'TTM');
    point('ROA', percent(fin.returnOnAssets), 'TTM');
    point('OPERATING_MARGIN', percent(fin.operatingMargins), 'TTM');
    point('NET_PROFIT_MARGIN', percent(first(fin.profitMargins, stats.profitMargins)), 'TTM');
    point('REVENUE', fin.totalRevenue, 'TTM', financialCurrency);
    point('NET_PROFIT', stats.netIncomeToCommon, 'TTM', financialCurrency);
    point('REVENUE_GROWTH', percent(fin.revenueGrowth), 'Latest quarter YoY');
    point('PROFIT_GROWTH', percent(first(stats.earningsQuarterlyGrowth, fin.earningsGrowth)), 'Latest quarter YoY');
    point('TOTAL_DEBT', fin.totalDebt, 'Latest quarter', financialCurrency);
    point('DEBT_TO_EQUITY', divide(fin.debtToEquity, 100), 'Latest quarter');
    point('CURRENT_RATIO', fin.currentRatio, 'Latest quarter');

    report('BOOK_VALUE', book, computed, statementCurrency, 'FY end');
    report('EPS', first(year.dilutedEPS, year.basicEPS), direct, statementCurrency);
    if (matchingQuoteCurrency) {
        report('PE', divide(price.regularMarketPrice, first(year.dilutedEPS, year.basicEPS)), 'Yahoo quote ÷ annual EPS', null, 'Latest price / FY');
        report('PB', divide(price.regularMarketPrice, book), 'Yahoo quote ÷ annual book value', null, 'Latest price / FY end');
    }
    report('ROE', percent(divide(profit, consecutive ? mean(equity, previousEquity) : null)), computed);
    report('ROA', percent(divide(profit, consecutive ? mean(year.totalAssets, previous.totalAssets) : null)), computed);
    report('NET_PROFIT_MARGIN', percent(divide(profit, year.totalRevenue)), computed);
    report('REVENUE', year.totalRevenue, direct, statementCurrency);
    report('NET_PROFIT', profit, direct, statementCurrency);
    report('REVENUE_GROWTH', consecutive ? percent(divide(difference(year.totalRevenue, previous.totalRevenue), previous.totalRevenue)) : null, computed, null, 'FY YoY');
    report('PROFIT_GROWTH', consecutive ? percent(divide(difference(profit, priorProfit), priorProfit)) : null, computed, null, 'FY YoY');
    report('TOTAL_DEBT', year.totalDebt, direct, statementCurrency, 'FY end');
    report('DEBT_TO_EQUITY', divide(year.totalDebt, equity), computed, null, 'FY end');
    if (!isBank) {
        report('ROCE', percent(divide(ebit, difference(year.totalAssets, year.currentLiabilities))), computed);
        report('OPERATING_MARGIN', percent(divide(operatingIncome, year.totalRevenue)), computed);
        report('CURRENT_RATIO', divide(year.currentAssets, year.currentLiabilities), computed, null, 'FY end');
        report('INTEREST_COVERAGE', divide(ebit, finite(interest) ? Math.abs(interest) : null), computed);
    }
    report('FREE_CASH_FLOW', year.freeCashFlow, direct, statementCurrency);
    report('FREE_CASH_FLOW', difference(year.operatingCashFlow, finite(year.capitalExpenditure) ? Math.abs(year.capitalExpenditure) : null), computed, statementCurrency);
    if (isBank) {
        for (const key of ['ROCE', 'CURRENT_RATIO', 'INTEREST_COVERAGE']) {
            if (metrics[key].value === null) metrics[key].status = 'NOT_APPLICABLE';
        }
    }
    return metrics;
}

// Retain the numeric mapping used by existing callers and rules.
function mapFundamentals(summary) {
    return Object.fromEntries(Object.entries(snapshot(summary)).map(([key, metric]) => [key, metric.value]));
}

function diagnostic(error) {
    const status = error?.status ?? error?.response?.status;
    if (error?.code === 'TIMEOUT' || error?.name === 'AbortError') return 'TIMEOUT';
    if (status === 429) return 'RATE_LIMITED';
    if (status === 404) return 'SYMBOL_UNAVAILABLE';
    if (status === 401 || status === 403) return 'ACCESS_DENIED';
    if (status >= 500) return 'UPSTREAM_ERROR';
    return 'REQUEST_FAILED';
}

function createFundamentalsProvider({ quoteSummary, annualStatements }, { now = Date.now, timeout = 4500 } = {}) {
    const cache = new Map();
    const pending = new Map();
    async function fetchPart(name, task) {
        for (let attempt = 1; ; attempt++) {
            try {
                return { name, status: 'OK', attempts: attempt, data: await withTimeout(task, timeout) };
            } catch (error) {
                const code = diagnostic(error);
                if (attempt === 2 || !['TIMEOUT', 'UPSTREAM_ERROR', 'REQUEST_FAILED'].includes(code)) {
                    return { name, status: 'ERROR', attempts: attempt, code };
                }
                await new Promise(resolve => setTimeout(resolve, 200));
            }
        }
    }

    async function load(symbol) {
        const start = new Date(now());
        start.setUTCFullYear(start.getUTCFullYear() - 4);
        const [summary, annual] = await Promise.all([
            fetchPart('quoteSummary', signal => quoteSummary(symbol, { modules }, signal)),
            fetchPart('annualStatements', signal => annualStatements(symbol, start, signal))
        ]);
        const metrics = snapshot(summary.data, annual.data);
        const applicable = Object.values(metrics).filter(metric => metric.status !== 'NOT_APPLICABLE');
        const available = applicable.filter(metric => metric.status === 'AVAILABLE').length;
        const status = !available ? 'UNAVAILABLE' : available < applicable.length ? 'PARTIAL' : 'AVAILABLE';
        const diagnostics = [summary, annual].map(({ name, status, attempts, code }) => ({ name, status, attempts, code }));
        return { symbol, status, source: 'Yahoo Finance', retrievedAt: new Date(now()).toISOString(), metrics, diagnostics };
    }

    return {
        async get(input) {
            const symbol = normalizeSymbol(input);
            const saved = cache.get(symbol);
            if (saved?.expires > now()) return saved.data;
            if (pending.has(symbol)) return pending.get(symbol);
            if (pending.size >= 6) throw new ServiceError(503, 'FUNDAMENTALS_BUSY', 'Fundamentals are busy. Try again shortly.');
            const request = load(symbol).then(data => {
                cache.delete(symbol);
                if (cache.size >= 128) cache.delete(cache.keys().next().value);
                const degraded = data.diagnostics.some(part => part.status === 'ERROR') || data.status === 'UNAVAILABLE';
                cache.set(symbol, { data, expires: now() + (degraded ? 30_000 : 15 * 60_000) });
                return data;
            }).finally(() => pending.delete(symbol));
            pending.set(symbol, request);
            return request;
        }
    };
}

module.exports = { createFundamentalsProvider, definitions, mapFundamentals, snapshot };
