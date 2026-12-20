const { ServiceError, invalid } = require('../intelligence/contracts');

const FEATURE_SCHEMA = 'decision-v1';
const policyKeys = [
    'initialCapital', 'positionQuantity', 'positionSizePercent', 'brokeragePercent', 'slippagePercent',
    'stopLossPercent', 'targetPercent', 'includePotentialSignals', 'fibonacciTriggerPercent'
];

function profile(run) {
    const { configuration, rule, engineVersion, strategyId, symbol } = run;
    return {
        symbol, strategyId: strategyId ?? 'rule-only', engineVersion,
        parameters: configuration.strategyParameters,
        policy: Object.fromEntries(policyKeys.map(key => [key, configuration[key]])),
        rule: rule ? { logic: rule.logic, action: rule.action, conditions: rule.conditions } : null
    };
}

function decisionInput(decision, date) {
    const values = decision.strategyValues;
    return {
        date, featureDate: decision.market.date, phase: decision.featurePhase,
        market: decision.market, technical: decision.features, previous: decision.previousFeatures,
        strategySignal: decision.strategySignal, signal: decision.signal,
        rulePassed: decision.ruleResult?.conditionsPassed ?? 0,
        ruleTotal: decision.ruleResult?.conditions?.length ?? 0,
        macdHistogram: values?.histogram ?? null, fibonacciReference: decision.fibonacciReferenceLevel
    };
}

function tradeInput(run, trade, index) {
    if (!trade.decision?.market || trade.decision.asOf !== trade.decisionAt) {
        throw new ServiceError(422, 'LEGACY_BACKTEST', 'The backtest lacks a versioned decision snapshot. Rerun it before training.');
    }
    return {
        tradeId: `${run.id}:${index + 1}`,
        decision: decisionInput(trade.decision, trade.decisionAt),
        outcome: {
            entryAt: trade.entryDate, exitAt: trade.outcomeAt, entryPrice: trade.entryPrice, exitPrice: trade.exitPrice,
            quantity: trade.quantity, grossPnL: trade.grossPnL, netPnL: trade.netPnL, brokerage: trade.brokerage,
            slippage: trade.slippage, netReturn: trade.returnPercent, holdingDays: trade.holdingDays,
            exitReason: trade.exitReason, exitDrawdown: trade.exitDrawdownPercent
        }
    };
}

function numericId(value) {
    if (!Number.isSafeInteger(value) || value < 1) throw invalid('Choose a valid saved backtest ID.');
    return value;
}

async function exportDataset(repository, userId, ids) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 16 || new Set(ids).size !== ids.length) {
        throw invalid('Choose one to sixteen distinct saved backtests.');
    }
    const runs = [];
    let count = 0;
    for (const id of ids.map(numericId)) {
        const run = await repository.get(userId, id);
        if (run.status !== 'COMPLETED') throw invalid('Only completed backtests can be used.');
        const trades = await repository.trades(userId, id);
        count += trades.length;
        if (count > 3500) throw invalid('Choose backtests with at most 3,500 recorded trades in total.');
        runs.push({
            runId: id, profile: profile(run), source: run.historical.source,
            vintage: run.historical.vintage, fingerprint: run.historical.fingerprint,
            trades: trades.map((trade, index) => tradeInput(run, trade, index))
        });
    }
    return { featureSchema: FEATURE_SCHEMA, runs };
}

module.exports = { FEATURE_SCHEMA, profile, decisionInput, exportDataset, numericId };
