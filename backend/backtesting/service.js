const { createHash } = require('node:crypto');
const { ServiceError } = require('../intelligence/contracts');
const { configuration } = require('./configuration');
const { simulate, validateHistory } = require('./engine');
const { createDecisionEvaluator } = require('./decisions');

const ENGINE_VERSION = '1';
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function snapshot(rule) {
    if (!rule) return null;
    const { id, name, enabled, logic, action, conditions } = rule;
    return { id, name, enabled, logic, action, conditions };
}

function comparisonKey(config, historical, rule) {
    const { strategyId, strategyParameters, fibonacciTriggerPercent, ...shared } = config;
    return digest({ shared, data: historical.fingerprint, source: historical.source, rule, engineVersion: ENGINE_VERSION });
}

function createBacktestingService({ historical, strategies, rules, getTechnicalFeatures, repository, now = Date.now }) {
    let activeRuns = 0;
    return {
        async run(userId, input) {
            const config = configuration(input, now());
            if (activeRuns >= 3) throw new ServiceError(503, 'BACKTEST_BUSY', 'Backtesting is busy. Try again shortly.');
            activeRuns++;
            try {
                const strategy = config.strategyId ? strategies.configure(config.strategyId, config.strategyParameters) : null;
                if (strategy) config.strategyParameters = strategy.parameters;
                const rule = config.userRuleId === null ? null : snapshot(await rules.get(userId, config.userRuleId));
                if (rule && !rule.enabled) throw new ServiceError(422, 'RULE_DISABLED', 'Enable the selected rule before running a backtest.');

                const history = await historical.get({ symbol: config.symbol, from: config.startDate, to: config.endDate });
                const candles = validateHistory(history, config);
                if (history.currency && history.currency !== 'INR') {
                    throw new ServiceError(422, 'UNSUPPORTED_CURRENCY', 'Backtesting supports INR candles.');
                }
                const provenance = {
                    source: history.source, currency: history.currency ?? 'INR', retrievedAt: history.retrievedAt,
                    firstCandle: candles[0].date, lastCandle: candles.at(-1).date, candleCount: candles.length,
                    possibleMissingDates: history.quality?.possibleMissingDates ?? [],
                    fingerprint: digest(candles.map(({ date, open, high, low, close, volume }) => [date, open, high, low, close, volume])),
                    priceBasis: history.priceBasis ?? 'PROVIDER_OHLC',
                    dividends: history.dividends ?? [],
                    vintage: 'PROVIDER_HISTORY_VINTAGE_UNVERIFIED'
                };
                const decide = createDecisionEvaluator({
                    config, rule, getTechnicalFeatures,
                    evaluateRule: (selected, { current, previous }) => rules.evaluate([selected], { symbol: config.symbol, current, previous }),
                    strategy: strategy ? rows => strategies.execute({
                        symbol: config.symbol, strategy: config.strategyId, parameters: config.strategyParameters,
                        candles: rows, asOf: rows.at(-1).date
                    }) : null
                });
                const result = await simulate({ config, history, decide });
                return await repository.create(userId, {
                    ...result, status: 'COMPLETED', engineVersion: ENGINE_VERSION, configuration: config,
                    symbol: config.symbol, startDate: config.startDate, endDate: config.endDate, strategyId: config.strategyId,
                    strategyName: strategy?.name ?? null, rule, historical: provenance,
                    comparisonKey: comparisonKey(config, provenance, rule)
                });
            } finally {
                activeRuns--;
            }
        }
    };
}

module.exports = { createBacktestingService };
