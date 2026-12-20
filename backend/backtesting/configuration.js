const { DAY, dateOnly, exchangeDate, invalid, isRecord, normalizeSymbol } = require('../intelligence/contracts');

const MAX_DAYS = 1826;
const MAX_CAPITAL = 1_000_000_000;
const FIBONACCI_LEVELS = [23.6, 38.2, 50, 61.8, 78.6];
const RATE_SCALE = 1_000_000n;

function scaled(value, minimum, maximum, scale, label) {
    const units = typeof value === 'number' ? Math.round(value * scale) : NaN;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum
        || units / scale !== value) {
        throw invalid(`${label} must be between ${minimum} and ${maximum}, with up to ${Math.log10(scale)} decimal places.`);
    }
    return units;
}

function id(value, label) {
    if (!['number', 'string'].includes(typeof value) || !/^[1-9]\d*$/.test(String(value))
        || !Number.isSafeInteger(Number(value))) throw invalid(`Invalid ${label}.`);
    return Number(value);
}

function configuration(input, now = Date.now()) {
    if (!isRecord(input)) throw invalid('Supply a backtest configuration object.');
    const {
        startDate, endDate, strategyId = null, userRuleId = null, strategyParameters = {},
        initialCapital = 1_000_000, positionQuantity, positionSizePercent,
        brokeragePercent = 0.1, slippagePercent = 0.05, stopLossPercent = null, targetPercent = null,
        includePotentialSignals = false, fibonacciTriggerPercent = null
    } = input;
    const symbol = normalizeSymbol(input.symbol);
    if (!dateOnly(startDate) || !dateOnly(endDate) || endDate < startDate
        || endDate >= exchangeDate(now) || Date.parse(endDate) - Date.parse(startDate) >= MAX_DAYS * DAY) {
        throw invalid('Choose inclusive dates spanning up to five years and ending before today in IST.');
    }
    if ((!strategyId && userRuleId === null) || (strategyId !== null && (typeof strategyId !== 'string' || !strategyId))
        || !isRecord(strategyParameters) || (strategyId === null && Object.keys(strategyParameters).length)
        || typeof includePotentialSignals !== 'boolean' || (strategyId === null && includePotentialSignals)) {
        throw invalid('Select a strategy, an owned rule, or both. Configure strategy options only when a strategy is selected.');
    }
    if (fibonacciTriggerPercent !== null && (strategyId !== 'fibonacci-retracement' || !FIBONACCI_LEVELS.includes(fibonacciTriggerPercent))) {
        throw invalid('Select a supported Fibonacci crossing level for Fibonacci Retracement.');
    }
    if (positionQuantity !== undefined && positionSizePercent !== undefined) {
        throw invalid('Choose either a fixed share quantity or a percentage position size.');
    }
    scaled(initialCapital, 0.01, MAX_CAPITAL, 100, 'Initial capital');
    const sizePercent = positionSizePercent === undefined ? 10 : positionSizePercent;
    if (positionQuantity !== undefined) scaled(positionQuantity, 1, 100_000_000, 1, 'Share quantity');
    else scaled(sizePercent, 0.0001, 100, 10_000, 'Position size');
    scaled(brokeragePercent, 0, 10, 10_000, 'Brokerage');
    scaled(slippagePercent, 0, 10, 10_000, 'Slippage');
    if (stopLossPercent !== null) scaled(stopLossPercent, 0.0001, 99.9999, 10_000, 'Stop-loss');
    if (targetPercent !== null) scaled(targetPercent, 0.0001, 1000, 10_000, 'Target');

    return {
        symbol, startDate, endDate, strategyId, strategyParameters,
        userRuleId: userRuleId === null ? null : id(userRuleId, 'rule ID'),
        initialCapital, positionQuantity: positionQuantity ?? null,
        positionSizePercent: positionQuantity === undefined ? sizePercent : null,
        brokeragePercent, slippagePercent, stopLossPercent, targetPercent,
        includePotentialSignals, fibonacciTriggerPercent
    };
}

const rate = percentage => BigInt(Math.round(percentage * 10_000));
const paise = rupees => BigInt(Math.round(rupees * 100));
function rupees(value) {
    const maximum = 100_000_000_000_000n;
    if (value < -maximum || value > maximum) throw invalid('The simulated monetary amount exceeds the supported range.');
    return Number(value) / 100;
}

module.exports = { configuration, id, rate, paise, rupees, RATE_SCALE };
