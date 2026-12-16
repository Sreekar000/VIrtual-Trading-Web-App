const YahooFinance = require('yahoo-finance2').default;
const { ServiceError, withTimeout } = require('../intelligence/contracts');
const { decodeAnnualStatements } = require('./yahooStatements');

const quietLogger = Object.fromEntries(['info', 'debug', 'warn', 'error', 'dir', 'log'].map(key => [key, () => {}]));
const yahoo = new YahooFinance({ logger: quietLogger });
const QUOTE_TTL = 5000;
const MARKET_MAX_DELAY = 30 * 60 * 1000;
const quotes = new Map();
const pending = new Map();

async function safeFetch(url, options) {
    const response = await fetch(url, options);
    if (!response.ok && /^(?:\/v\d+\/finance\/|\/ws\/fundamentals-timeseries\/)/.test(new URL(url).pathname)) {
        await response.body?.cancel().catch(() => {});
        throw Object.assign(new Error('Yahoo Finance request failed.'), { status: response.status });
    }
    return response;
}

const options = signal => ({ fetch: safeFetch, fetchOptions: { signal } });
const chart = (symbol, query, signal) => yahoo.chart(symbol, query, options(signal));
const quoteSummary = (symbol, query, signal) => yahoo.quoteSummary(symbol, query, {
    ...options(signal), validateResult: false
});

async function annualStatements(symbol, period1, signal) {
    let statements;
    try {
        await yahoo.fundamentalsTimeSeries(symbol, { period1, module: 'all', type: 'annual' }, {
            ...options(signal), validateResult: false,
            async fetch(url, config) {
                const response = await safeFetch(url, config);
                if (new URL(url).pathname.includes('/fundamentals-timeseries/')) {
                    statements = decodeAnnualStatements(await response.clone().json());
                }
                return response;
            }
        });
    } catch (error) {
        if (!statements) throw error;
    }
    if (!statements) throw new Error('Yahoo Finance returned no annual statement response.');
    return statements;
}

const price = value => Number.isFinite(value) && value > 0 ? value : null;
const metric = value => Number.isFinite(value) ? value : null;
function unavailable() {
    return new ServiceError(502, 'QUOTE_UNAVAILABLE', 'Yahoo Finance did not return an available quote for this stock.');
}

async function loadQuote(symbol) {
    try {
        const quote = await withTimeout(signal => yahoo.quote(symbol, {}, options(signal)), 3600);
        const current = price(quote?.regularMarketPrice);
        if (current === null) throw unavailable();
        const timestamp = quote.regularMarketTime instanceof Date ? quote.regularMarketTime.getTime() : null;
        return {
            c: current, h: price(quote.regularMarketDayHigh), l: price(quote.regularMarketDayLow),
            o: price(quote.regularMarketOpen), pc: price(quote.regularMarketPreviousClose),
            d: metric(quote.regularMarketChange), dp: metric(quote.regularMarketChangePercent),
            t: metric(timestamp), retrievedAt: new Date().toISOString(), currency: quote.currency ?? null,
            marketState: quote.marketState ?? null, source: 'Yahoo Finance', isMock: false, dataStatus: 'AVAILABLE'
        };
    } catch (error) {
        if (error instanceof ServiceError) throw error;
        throw unavailable();
    }
}

async function getQuote(symbol) {
    const cached = quotes.get(symbol);
    if (cached?.expires > Date.now()) return { ...cached.quote };
    if (pending.has(symbol)) return { ...await pending.get(symbol) };
    if (pending.size >= 32) throw new ServiceError(503, 'QUOTE_BUSY', 'Market data is busy. Try again shortly.');
    const request = loadQuote(symbol).then(quote => {
        quotes.delete(symbol);
        if (quotes.size >= 256) quotes.delete(quotes.keys().next().value);
        quotes.set(symbol, { quote, expires: Date.now() + QUOTE_TTL });
        return quote;
    }).finally(() => pending.delete(symbol));
    pending.set(symbol, request);
    return { ...await request };
}

async function executablePrice(symbol) {
    const quote = await getQuote(symbol);
    const age = Date.now() - quote.t;
    if (quote.currency !== 'INR' || quote.marketState !== 'REGULAR' || !Number.isFinite(quote.t)
        || age < -60_000 || age > MARKET_MAX_DELAY || quote.c < 0.01 || quote.c > 1_000_000_000) {
        throw new ServiceError(503, 'QUOTE_NOT_EXECUTABLE', 'An eligible, recent INR quote is required to execute this order.');
    }
    return Math.round(quote.c * 100);
}

async function search(query) {
    return withTimeout(signal => yahoo.search(query, { quotesCount: 20, newsCount: 0 }, {
        ...options(signal), validateResult: false // Search includes result types whose metadata varies by exchange.
    }), 3500);
}

module.exports = { chart, quoteSummary, annualStatements, getQuote, executablePrice, search };
