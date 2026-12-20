const { setImmediate: yieldToServer } = require('node:timers/promises');
const { DAY, ServiceError, validCandle } = require('../intelligence/contracts');
const { RATE_SCALE, rate, paise, rupees } = require('./configuration');
const { performance, percent } = require('./metrics');

function validateHistory(history, config) {
    const candles = history?.candles;
    if (history?.splitDates?.length) {
        throw new ServiceError(422, 'UNSUPPORTED_SPLIT', 'The provider reported a stock split in this range. Choose dates on one side of the split.');
    }
    if (history?.dataStatus === 'PARTIAL' || history?.freshness === 'STALE' || history?.quality?.missingDates?.length || history?.quality?.duplicateRows) {
        throw new ServiceError(422, 'INCOMPLETE_HISTORY', 'The provider reported missing, invalid or duplicate candles for this range.');
    }
    if (!Array.isArray(candles) || candles.length < 2) {
        throw new ServiceError(422, 'INSUFFICIENT_HISTORY', 'A backtest requires at least two daily candles.');
    }
    if (history.dataStatus !== 'VALID' || candles.length > 1826 || candles.some((row, index) =>
        !validCandle(row) || row.date <= (candles[index - 1]?.date ?? '') || row.date < config.startDate || row.date > config.endDate
        || row.low < 0.01 || row.high > 1_000_000_000)) {
        throw new ServiceError(422, 'INVALID_HISTORY', 'The backtest requires complete, unique, chronological daily candles within the selected dates.');
    }
    return candles;
}

const round = (value, divisor = RATE_SCALE) => (value + divisor / 2n) / divisor;
const ceil = (value, divisor = RATE_SCALE) => (value + divisor - 1n) / divisor;

function fill(reference, quantity, brokerage, slippage, side) {
    const adjustment = ceil(reference * slippage);
    let price = side === 'BUY' ? reference + adjustment : reference - adjustment;
    if (price < 1n) price = 1n;
    const value = price * quantity;
    return { price, reference, value, fee: round(value * brokerage), slippage: (side === 'BUY' ? price - reference : reference - price) * quantity };
}

function entryFill(reference, cash, config, brokerage, slippage) {
    const one = fill(reference, 1n, brokerage, slippage, 'BUY');
    if (config.positionQuantity !== null) {
        const quantity = BigInt(config.positionQuantity);
        const transaction = fill(reference, quantity, brokerage, slippage, 'BUY');
        return transaction.value + transaction.fee <= cash ? { ...transaction, quantity } : null;
    }
    const budget = cash * rate(config.positionSizePercent) / RATE_SCALE;
    let low = 0n;
    let high = budget / one.price;
    while (low < high) {
        const candidate = (low + high + 1n) / 2n;
        const order = fill(reference, candidate, brokerage, slippage, 'BUY');
        if (order.value + order.fee <= budget) low = candidate;
        else high = candidate - 1n;
    }
    return low ? { ...fill(reference, low, brokerage, slippage, 'BUY'), quantity: low } : null;
}

function riskLevels(price, config) {
    return {
        stop: config.stopLossPercent === null ? null : round(price * (RATE_SCALE - rate(config.stopLossPercent))) || 1n,
        target: config.targetPercent === null ? null : ceil(price * (RATE_SCALE + rate(config.targetPercent)))
    };
}

function gapExit(position, opening) {
    if (position.stop !== null && opening <= position.stop) return { price: opening, reason: 'STOP_LOSS', phase: 'OPEN' };
    if (position.target !== null && opening >= position.target) return { price: opening, reason: 'TARGET', phase: 'OPEN' };
    return null;
}

function intradayExit(position, opening, low, high) {
    const gap = gapExit(position, opening);
    if (gap) return gap;
    const stop = position.stop !== null && low <= position.stop;
    const target = position.target !== null && high >= position.target;
    if (stop) return { price: position.stop, reason: 'STOP_LOSS', phase: 'INTRADAY', ambiguous: target };
    if (target) return { price: position.target, reason: 'TARGET', phase: 'INTRADAY' };
    return null;
}

async function simulate({ config, history, decide }) {
    const candles = validateHistory(history, config);
    const initialCash = paise(config.initialCapital);
    const brokerage = rate(config.brokeragePercent);
    const slippage = rate(config.slippagePercent);
    const trades = [];
    const equity = [];
    let cash = initialCash;
    let peak = initialCash;
    let position = null;
    let pending = null;
    let exposureSessions = 0;
    let eligibleDecisions = 0;
    let skippedEntries = 0;
    let realised = 0n;

    function closePosition(row, index, exit) {
        const { entry, entryDate, entryIndex, decision } = position;
        const { quantity } = entry;
        const transaction = fill(exit.price, quantity, brokerage, slippage, 'SELL');
        const netExitValue = transaction.value - transaction.fee;
        const entryCost = entry.value + entry.fee;
        const gross = (transaction.reference - entry.reference) * quantity;
        const net = netExitValue - entryCost;
        cash += netExitValue;
        realised += net;
        trades.push({
            symbol: config.symbol, strategyId: config.strategyId, userRuleId: config.userRuleId,
            entryDate, exitDate: row.date, entryPrice: rupees(entry.price), exitPrice: rupees(transaction.price),
            entryReferencePrice: rupees(entry.reference), exitReferencePrice: rupees(transaction.reference),
            quantity: Number(quantity), brokerage: rupees(entry.fee + transaction.fee),
            entryBrokerage: rupees(entry.fee), exitBrokerage: rupees(transaction.fee),
            slippage: rupees(entry.slippage + transaction.slippage), grossPnL: rupees(gross),
            netPnL: rupees(net), netPnLPaise: net, returnPercent: percent(net, entryCost),
            holdingDays: (Date.parse(row.date) - Date.parse(entryDate)) / DAY, holdingSessions: index - entryIndex + 1,
            exitReason: exit.reason, ambiguous: Boolean(exit.ambiguous),
            decisionAt: decision.asOf, entryPhase: 'OPEN', outcomeAt: row.date, outcomePhase: exit.phase,
            decision, exitDecision: exit.decision ?? null,
            outcome: net > 0n ? 'WIN' : net < 0n ? 'LOSS' : 'BREAKEVEN'
        });
        position = null;
    }

    for (let index = 0; index < candles.length; index++) {
        if (index % 24 === 0) await yieldToServer();
        const row = candles[index];
        const final = index === candles.length - 1;
        const opening = paise(row.open);
        const closing = paise(row.close);
        let exposed = Boolean(position);
        if (position) {
            const gap = gapExit(position, opening);
            if (gap) closePosition(row, index, gap);
            else if (pending?.signal === 'SELL') {
                closePosition(row, index, { price: opening, reason: 'SIGNAL_EXIT', phase: 'OPEN', decision: pending });
            }
        } else if (pending?.signal === 'BUY') {
            const entry = entryFill(opening, cash, config, brokerage, slippage);
            if (entry) {
                cash -= entry.value + entry.fee;
                position = { entry, entryDate: row.date, entryIndex: index, decision: pending, ...riskLevels(entry.price, config) };
                exposed = true;
            } else skippedEntries++;
        }

        if (position) {
            const event = intradayExit(position, opening, paise(row.low), paise(row.high));
            if (event) closePosition(row, index, event);
        }
        if (final && position) closePosition(row, index, { price: closing, reason: 'END_OF_PERIOD', phase: 'CLOSE' });
        if (exposed) exposureSessions++;
        const marked = position ? position.entry.quantity * closing : 0n;
        const unrealised = position ? marked - position.entry.value - position.entry.fee : 0n;
        const total = cash + marked;
        if (total > peak) peak = total;
        equity.push({
            date: row.date, close: row.close, cash: rupees(cash), positionValue: rupees(marked),
            realisedPnL: rupees(realised), unrealisedPnL: rupees(unrealised), equity: rupees(total),
            drawdown: percent(peak - total, peak)
        });

        if (final) break;
        const decision = await decide(candles.slice(0, index + 1));
        if (decision.ready) eligibleDecisions++;
        const shouldOrder = position ? decision.signal === 'SELL' : decision.ready && decision.signal === 'BUY';
        pending = shouldOrder ? { ...decision, asOf: row.date } : null;
    }

    if (!eligibleDecisions) {
        throw new ServiceError(422, 'INSUFFICIENT_SIGNAL_DATA', 'No eligible decision had a following trading candle. Choose a longer range or a rule with available historical features.');
    }

    const drawdownByDate = new Map(equity.map(point => [point.date, point.drawdown]));
    return {
        metrics: performance(initialCash, cash, trades, equity, exposureSessions, candles.length),
        diagnostics: { eligibleDecisions, skippedDecisions: candles.length - 1 - eligibleDecisions, skippedEntries },
        trades: trades.map(({ netPnLPaise, ...trade }) => ({
            ...trade, exitDrawdownPercent: drawdownByDate.get(trade.exitDate)
        })),
        equity
    };
}

module.exports = { simulate, validateHistory };
