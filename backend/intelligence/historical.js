const {
    VERSION, DAY, INDIA_OFFSET, ServiceError, invalid, normalizeSymbol,
    exchangeDate, dateOnly, validCandle, withTimeout
} = require('./contracts');

const PERIODS = { '1m': 30, '3m': 90, '6m': 182, '1y': 365, '2y': 730, '5y': 1826 };
const SOURCE = 'Yahoo Finance';
const CACHE_LIMIT = 128;
const CACHE_VERSION = 'daily-2';
const REQUEST_LIMIT = 16;

function historicalQuery(input, now = Date.now(), maxDays = PERIODS['5y']) {
    const symbol = normalizeSymbol(input.symbol);
    const { interval = '1d', period, from, to } = input;
    if (interval !== '1d') throw invalid('The supported interval is 1d.');
    if ((from !== undefined || to !== undefined) && period !== undefined) {
        throw invalid('Choose a predefined period or a custom date range.');
    }

    const today = exchangeDate(now);
    const yesterday = exchangeDate(now - DAY);
    if (from !== undefined || to !== undefined) {
        if (!dateOnly(from) || !dateOnly(to) || from > to || to >= today
            || Date.parse(to) - Date.parse(from) >= maxDays * DAY) {
            throw invalid('Choose a valid inclusive date range within the supported limit ending before today (IST).');
        }
        return { symbol, interval, from, to };
    }

    const range = period === undefined ? '1y' : period;
    if (typeof range !== 'string' || !Object.hasOwn(PERIODS, range)) {
        throw invalid('Choose a supported period (1m, 3m, 6m, 1y, 2y, 5y).');
    }
    return { symbol, interval, from: exchangeDate(now - PERIODS[range] * DAY), to: yesterday };
}

function dateFromProvider(value) {
    const timestamp = value instanceof Date || typeof value === 'string' || typeof value === 'number'
        ? new Date(value).getTime() : NaN;
    return Number.isFinite(timestamp) && Math.abs(timestamp) < 8.63e15 ? timestamp : null;
}

function splitDates(events, from, to) {
    if (!Array.isArray(events?.splits)) return [];
    const dates = events.splits.flatMap(split => {
        const raw = split?.date;
        const timestamp = dateFromProvider(typeof raw === 'number' ? raw * 1000 : raw);
        if (timestamp === null) return [];
        const date = exchangeDate(timestamp);
        return date >= from && date <= to ? [date] : [];
    });
    return [...new Set(dates)].sort();
}

function normalizeCandles(rows, { from, to }, adjusted = false) {
    const byDate = new Map();
    const invalidDates = new Set();
    let invalidRows = 0;
    let duplicateRows = 0;
    for (const row of rows) {
        const timestamp = dateFromProvider(row?.date);
        const date = timestamp === null ? null : exchangeDate(timestamp);
        if (date && (date < from || date > to)) continue;
        const { open, high, low, close, volume } = row ?? {};
        const candle = { date, open, high, low, close, volume };
        if (!validCandle(candle) || (adjusted && (!Number.isFinite(row.adjclose) || row.adjclose <= 0))) {
            invalidRows++;
            if (date) invalidDates.add(date);
            continue;
        }
        if (byDate.has(date)) {
            duplicateRows++;
            continue;
        }
        byDate.set(date, { ...candle, timestamp: new Date(timestamp).toISOString(),
            ...(adjusted ? { adjustedClose: row.adjclose } : {}) });
    }
    const candles = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
    const possibleMissingDates = [];
    // Dates inside the requested range with no row can include market holidays.
    for (let time = Date.parse(from); time <= Date.parse(to); time += DAY) {
        const date = new Date(time);
        if (date.getUTCDay() === 0 || date.getUTCDay() === 6) continue;
        const key = date.toISOString().slice(0, 10);
        if (!byDate.has(key) && !invalidDates.has(key)) possibleMissingDates.push(key);
    }
    return {
        candles,
        quality: {
            invalidRows, duplicateRows,
            missingDates: [...invalidDates].filter(date => !byDate.has(date)).sort(),
            possibleMissingDates
        }
    };
}

function listedDividends(events, from, to) {
    if (!Array.isArray(events?.dividends)) return [];
    return events.dividends.flatMap(item => {
        const raw = item?.date;
        const timestamp = dateFromProvider(typeof raw === 'number' ? raw * 1000 : raw);
        if (timestamp === null || !Number.isFinite(item.amount) || item.amount <= 0) return [];
        const date = exchangeDate(timestamp);
        return date >= from && date <= to ? [{ date, amount: item.amount }] : [];
    }).sort((a, b) => a.date.localeCompare(b.date));
}

function validCache(row, query, now) {
    const data = row?.data;
    const retrieval = Date.parse(data?.retrievedAt);
    return row?.expiresAt > now && retrieval <= now && data.source === SOURCE &&
        Object.entries(query).every(([name, value]) => data[name] === value) &&
        data.contractVersion === VERSION && data.priceBasis === 'PROVIDER_OHLC' && data.dataStatus === 'VALID' &&
        data.vintage === 'UNVERIFIED' && ['COVERED', 'UNCONFIRMED'].includes(data.freshness) &&
        data.trailingWeekdays === (data.freshness === 'COVERED' ? 0 : 1) &&
        Array.isArray(data.quality?.possibleMissingDates) && Array.isArray(data.quality?.missingDates) &&
        Array.isArray(data.splitDates) && Array.isArray(data.dividends) &&
        Array.isArray(data.candles) && data.candles.length > 0 && data.candles.length <= 1826 &&
        data.latestCandle === data.candles.at(-1)?.date &&
        data.candles.every((item, index, list) => validCandle(item) && item.date >= query.from &&
            item.date <= query.to && (index === 0 || item.date > list[index - 1].date));
}

function createHistoricalService({ chart, persistence, now = Date.now, ttlMs = 300_000, timeoutMs = 3500,
    adjusted = false, maxDays = adjusted ? 3660 : undefined }) {
    const cache = new Map();
    const pending = new Map();

    async function load(query) {
        const { symbol, interval, from, to } = query;
        const options = {
            period1: new Date(Date.parse(from) - INDIA_OFFSET),
            period2: new Date(Date.parse(to) + DAY - INDIA_OFFSET),
            interval,
            includePrePost: false
        };
        let result;
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                result = await withTimeout(signal => chart(symbol, options, signal), timeoutMs);
                break;
            } catch (error) {
                const status = error?.response?.status ?? error?.status ?? (Number.isInteger(error?.code) ? error.code : null);
                if (status === 404 || error?.name === 'NoDataError') {
                    throw new ServiceError(404, 'SYMBOL_UNAVAILABLE', 'Yahoo Finance has no chart for this symbol.');
                }
                // Avoid retrying throttling and permanent HTTP errors.
                if (attempt === 0 && !(status >= 400 && status < 500)) continue;
                if (error?.code === 'TIMEOUT') throw error;
                throw new ServiceError(502, 'PROVIDER_UNAVAILABLE', 'Yahoo Finance historical data is unavailable.');
            }
        }
        if (!Array.isArray(result?.quotes)) {
            throw new ServiceError(502, 'PROVIDER_UNAVAILABLE', 'Yahoo Finance returned an invalid chart response.');
        }
        const { candles, quality } = normalizeCandles(result.quotes, query, adjusted);
        const latestCandle = candles.at(-1)?.date ?? null;
        const trailingWeekdays = latestCandle ? quality.possibleMissingDates.filter(date => date > latestCandle).length : null;
        return {
            contractVersion: VERSION, ...query, source: SOURCE, priceBasis: adjusted ? 'YAHOO_ADJUSTED_CLOSE' : 'PROVIDER_OHLC',
            vintage: 'UNVERIFIED', latestCandle, trailingWeekdays,
            freshness: !latestCandle ? 'UNAVAILABLE' : trailingWeekdays >= 2 ? 'STALE' : trailingWeekdays ? 'UNCONFIRMED' : 'COVERED',
            currency: result.meta?.currency ?? null, retrievedAt: new Date(now()).toISOString(),
            dataStatus: !candles.length ? 'NO_DATA' : quality.invalidRows || quality.duplicateRows ? 'PARTIAL' : 'VALID',
            candles, quality, splitDates: splitDates(result.events, from, to), dividends: listedDividends(result.events, from, to)
        };
    }

    const keyFor = query => `${CACHE_VERSION}:${JSON.stringify(query)}`;

    function remember(key, row) {
        cache.delete(key);
        if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
        cache.set(key, row);
    }

    async function read(query, key) {
        if (persistence) {
            try {
                const stored = await persistence.get(key, now());
                if (validCache(stored, query, now())) {
                    remember(key, stored);
                    return stored.data;
                }
            } catch {
                // A cache outage must not prevent a provider request.
            }
        }
        const data = await load(query);
        if (data.dataStatus === 'VALID' && data.freshness !== 'STALE') {
            const time = now();
            const row = { data, expiresAt: time + ttlMs };
            remember(key, row);
            try {
                await persistence?.put(key, data, row.expiresAt, time);
            } catch {
                // The in-process cache remains available.
            }
        }
        return data;
    }

    async function get(input) {
        const query = historicalQuery(input, now(), maxDays);
        const key = keyFor(query);
        const cached = cache.get(key);
        if (cached?.expiresAt > now()) return structuredClone(cached.data);
        if (pending.has(key)) return structuredClone(await pending.get(key));
        if (pending.size >= REQUEST_LIMIT) {
            throw new ServiceError(503, 'HISTORY_BUSY', 'Historical data is busy. Try again.');
        }

        const request = read(query, key).finally(() => pending.delete(key));
        pending.set(key, request);
        return structuredClone(await request);
    }

    async function invalidate(input) {
        const key = keyFor(historicalQuery(input, now(), maxDays));
        await pending.get(key)?.catch(() => {});
        cache.delete(key);
        await persistence?.remove(key);
    }

    return { get, invalidate };
}

module.exports = { createHistoricalService, historicalQuery, normalizeCandles };
