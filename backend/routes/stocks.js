const express = require('express');
const axios = require('axios');
const auth = require('../middleware/auth');
const market = require('../market/yahoo');
const { DAY, ServiceError, exchangeDate, invalid, normalizeSymbol, withTimeout } = require('../intelligence/contracts');

const router = express.Router();
const ranges = {
    '1d': [1, '5m'], '1w': [7, '15m'], '1m': [30, '1d'], '3m': [90, '1d'], '1y': [365, '1wk']
};
const positive = value => Number.isFinite(value) && value > 0;

function endpoint(handler) {
    return async (req, res) => {
        try {
            res.json(await handler(req));
        } catch (error) {
            const known = error instanceof ServiceError;
            const message = known ? error.message : 'Market data is unavailable.';
            res.status(known ? error.status : 502).json({ message, code: known ? error.code : 'PROVIDER_UNAVAILABLE' });
        }
    };
}

function listing(symbol, description, type) {
    try {
        if (typeof symbol !== 'string' || !/\.(NS|BO)$/i.test(symbol)) return null;
        const stockSymbol = normalizeSymbol(symbol);
        return { symbol: stockSymbol,
            description: typeof description === 'string' && description.trim() ? description.slice(0, 150) : stockSymbol,
            type: typeof type === 'string' && type.trim() ? type.slice(0, 60) : 'Common Stock',
            exchange: stockSymbol.endsWith('.BO') ? 'BSE' : 'NSE' };
    } catch {
        return null;
    }
}

router.get('/search', auth, endpoint(async req => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!query || query.length > 80) throw invalid('Enter a search term of up to 80 characters.');
    const key = process.env.TWELVE_DATA_API_KEY;
    let results = [];
    if (key) {
        try {
            const response = await axios.get('https://api.twelvedata.com/symbol_search', {
                params: { symbol: query, apikey: key }, timeout: 3000
            });
            if (Array.isArray(response.data?.data)) {
                results = response.data.data.flatMap(item => {
                    const suffix = item?.exchange === 'NSE' ? '.NS' : item?.exchange === 'BSE' ? '.BO' : null;
                    const normalized = suffix && typeof item.symbol === 'string'
                        ? listing(item.symbol.replace(/\.(NS|BO)$/i, '') + suffix, item.instrument_name, item.instrument_type) : null;
                    return normalized ? [normalized] : [];
                });
            }
        } catch {
            // Retain the Yahoo search path if Twelve Data is unavailable.
        }
    }
    if (!results.length) {
        const response = await market.search(query);
        if (!Array.isArray(response?.quotes)) throw new ServiceError(502, 'SEARCH_UNAVAILABLE', 'Stock search is unavailable.');
        results = response.quotes.map(item => listing(item?.symbol, item?.longname || item?.shortname, item?.typeDisp)).filter(Boolean);
    }
    return { result: [...new Map(results.map(row => [row.symbol, row])).values()].slice(0, 15) };
}));

router.get('/quote/:symbol', auth, endpoint(req => market.getQuote(normalizeSymbol(req.params.symbol))));
router.post('/quotes', auth, endpoint(async req => {
    const symbols = req.body?.symbols;
    if (!Array.isArray(symbols) || symbols.length > 50) throw invalid('Supply up to 50 stock symbols.');
    const selected = [...new Set(symbols)].map(symbol => [symbol, normalizeSymbol(symbol)]);
    const fetchOne = async ([input, symbol]) => {
        try {
            return [input, await market.getQuote(symbol)];
        } catch (error) {
            return [input, { dataStatus: 'UNAVAILABLE', source: 'Yahoo Finance', error: error.code ?? 'QUOTE_UNAVAILABLE' }];
        }
    };
    const entries = [];
    for (let offset = 0; offset < selected.length; offset += 12) {
        entries.push(...await Promise.all(selected.slice(offset, offset + 12).map(fetchOne)));
    }
    return Object.fromEntries(entries);
}));

router.get('/chart/:symbol', auth, endpoint(async req => {
    const symbol = normalizeSymbol(req.params.symbol);
    const { range = '1m' } = req.query;
    if (typeof range !== 'string' || !Object.hasOwn(ranges, range)) throw invalid('Choose a supported chart range.');
    const [days, interval] = ranges[range];
    const result = await withTimeout(signal => market.chart(symbol, {
        period1: new Date(Date.now() - days * DAY), period2: new Date(), interval, includePrePost: false
    }, signal), 4200);
    if (!Array.isArray(result?.quotes)) throw new ServiceError(502, 'CHART_UNAVAILABLE', 'Yahoo Finance did not return chart data.');
    const dates = new Map();
    for (const row of result.quotes) {
        const time = row.date instanceof Date ? row.date.getTime() : Date.parse(row.date);
        const { open, high, low, close, volume } = row;
        if (!Number.isFinite(time) || ![open, high, low, close].every(positive) ||
            low > Math.min(open, close) || high < Math.max(open, close)) continue;
        if (!dates.has(time)) dates.set(time, { time, sessionDate: exchangeDate(time), date: new Date(time).toLocaleDateString('en-IN', {
            day: '2-digit', month: 'short', timeZone: 'Asia/Kolkata'
        }), open, high, low, close, volume: Number.isSafeInteger(volume) && volume >= 0 ? volume : null });
    }
    const data = [...dates.values()].sort((left, right) => left.time - right.time);
    return { data, symbol, range, source: 'Yahoo Finance', retrievedAt: new Date().toISOString(),
        dataStatus: !data.length ? 'NO_DATA' : data.length < result.quotes.length ? 'PARTIAL' : 'VALID' };
}));

module.exports = router;
