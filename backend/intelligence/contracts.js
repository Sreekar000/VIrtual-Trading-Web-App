const VERSION = '1';
const DAY = 86_400_000;
const INDIA_OFFSET = 19_800_000;

class ServiceError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

const invalid = message => new ServiceError(400, 'INVALID_INPUT', message);
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const finite = Number.isFinite;

function normalizeSymbol(value) {
    const symbol = typeof value === 'string' ? value.trim().toUpperCase() : '';
    if (!/^[A-Z0-9][A-Z0-9&-]{0,24}(\.(NS|BO))?$/.test(symbol)) {
        throw invalid('Enter an NSE or BSE stock symbol, such as POLYCAB.NS.');
    }
    return symbol.includes('.') ? symbol : symbol + '.NS';
}

function exchangeDate(timestamp) {
    return new Date(timestamp + INDIA_OFFSET).toISOString().slice(0, 10);
}

function dateOnly(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = Date.parse(value);
    return finite(date) && new Date(date).toISOString().slice(0, 10) === value;
}

function validCandle(candle) {
    if (!isRecord(candle) || !dateOnly(candle.date)) return false;
    const { open, high, low, close, volume } = candle;
    return [open, high, low, close].every(price => finite(price) && price > 0)
        && low <= Math.min(open, close) && high >= Math.max(open, close)
        && Number.isSafeInteger(volume) && volume >= 0;
}

async function withTimeout(run, ms) {
    const controller = new AbortController();
    let timer;
    try {
        return await Promise.race([
            Promise.resolve().then(() => run(controller.signal)),
            new Promise((_, reject) => {
                timer = setTimeout(() => {
                    reject(new ServiceError(504, 'TIMEOUT', 'The request timed out. Try again.'));
                    controller.abort();
                }, ms);
            })
        ]);
    } finally {
        clearTimeout(timer);
    }
}

module.exports = { VERSION, DAY, INDIA_OFFSET, ServiceError, invalid, isRecord, finite, normalizeSymbol, exchangeDate, dateOnly, validCandle, withTimeout };
