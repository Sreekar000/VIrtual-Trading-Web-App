const { VERSION, ServiceError, finite, invalid, isRecord, withTimeout } = require('./contracts');
const { historicalQuery } = require('./historical');
const { technicalFeatures } = require('./indicators');
const { fundamentalKeys } = require('./rules');

const components = ['historical', 'rules', 'strategy'];

function errorDetails(error) {
    if (error instanceof ServiceError) return { code: error.code, message: error.message };
    return { code: 'SERVICE_ERROR', message: 'This service could not complete the request. Try again.' };
}

const successful = data => ({ status: 'OK', data });
const failed = error => ({ status: 'ERROR', error: errorDetails(error) });
async function capture(run) {
    try {
        return successful(await run());
    } catch (error) {
        return failed(error);
    }
}

function suppliedFundamentals(input = {}) {
    if (!isRecord(input) || Object.entries(input).some(([key, value]) => !fundamentalKeys.includes(key) || !finite(value))) {
        throw invalid('Supplied fundamentals must be finite numeric values for supported fundamental indicators.');
    }
    return input;
}

function createAnalysis({ historical, rules, strategy, fundamentals, now = Date.now }) {
    return async function analyze(userId, body) {
        const { symbol, interval, period, from, to, include = components, ruleId, strategy: selection } = body;
        const historyInput = { symbol, interval, period, from, to };
        const query = historicalQuery(historyInput, now());
        if (!Array.isArray(include) || include.length === 0 || include.length > components.length
            || include.some(component => !components.includes(component)) || new Set(include).size !== include.length) {
            throw invalid('include must select one or more distinct analysis components.');
        }

        let pendingHistory;
        const history = () => {
            pendingHistory ??= capture(() => withTimeout(() => historical.get(query), 7500));
            return pendingHistory;
        };

        async function evaluateRules() {
            const supplied = suppliedFundamentals(body.fundamentals);
            const previousSupplied = suppliedFundamentals(body.previousFundamentals);
            const selected = await withTimeout(() => ruleId === undefined
                ? rules.list(userId) : rules.get(userId, ruleId).then(rule => [rule]), 4000);
            const needsProvider = from === undefined && selected.some(rule => rule.enabled
                && rule.conditions.some(({ indicator }) => fundamentalKeys.includes(indicator)
                    && indicator !== 'ROI' && !Object.hasOwn(supplied, indicator)));
            const fundamentalsResult = needsProvider ? capture(() => fundamentals.get(query.symbol)) : null;
            const usesTechnical = selected.some(rule => rule.enabled
                && rule.conditions.some(({ indicator }) => !fundamentalKeys.includes(indicator)));
            const historicalResult = usesTechnical ? await history() : null;
            const historicalData = historicalResult?.data;
            const usable = historicalData?.dataStatus === 'VALID' && historicalData.freshness !== 'STALE';
            const technical = technicalFeatures(usable ? historicalData.candles : []);
            const provider = await fundamentalsResult;
            const metrics = provider?.data?.metrics ?? {};
            const currentMetrics = Object.fromEntries(Object.entries(metrics).map(([key, metric]) => [key, metric.value]));
            const evaluated = rules.evaluate(selected, {
                symbol: query.symbol,
                current: { ...technical.current, ...currentMetrics, ...supplied },
                previous: { ...technical.previous, ...previousSupplied }
            });
            return {
                ...evaluated,
                technicalAsOf: historicalResult?.data?.candles.at(-1)?.date ?? null,
                historicalStatus: historicalResult?.data?.dataStatus ?? historicalResult?.status ?? 'SKIPPED',
                fundamentalsStatus: provider?.data?.status ?? provider?.status ?? 'SKIPPED',
                fundamentalsSources: Object.fromEntries(fundamentalKeys.flatMap(key => {
                    if (Object.hasOwn(supplied, key)) return [[key, 'User supplied']];
                    const metric = metrics[key];
                    return finite(metric?.value) ? [[key, [metric.source, metric.period, metric.currency].filter(Boolean).join(' · ')]] : [];
                })),
                warnings: [historicalResult?.error?.message, provider?.error?.message,
                    provider?.data?.status === 'UNAVAILABLE' ? 'Yahoo Finance fundamentals are currently unavailable.' : null,
                    historicalData?.dataStatus === 'PARTIAL' ? 'Technical values are unavailable because the candle series is incomplete.' : null,
                    historicalData?.freshness === 'STALE' ? 'Technical values are unavailable because the candle series has a trailing coverage gap.' : null
                ].filter(Boolean)
            };
        }

        async function executeStrategy() {
            if (!isRecord(selection)) throw invalid('Supply a strategy selection.');
            const { id, parameters } = selection;
            strategy.configureStrategy(id, parameters);
            const historicalResult = await history();
            if (historicalResult.status === 'ERROR') {
                throw new ServiceError(502, 'HISTORY_REQUIRED', historicalResult.error.message);
            }
            if (historicalResult.data.dataStatus === 'PARTIAL' || historicalResult.data.freshness === 'STALE') {
                throw new ServiceError(422, 'HISTORY_QUALITY', 'Strategy execution requires a complete candle series without a material trailing gap.');
            }
            return {
                ...strategy.executeStrategy({ symbol: query.symbol, strategy: id, parameters, candles: historicalResult.data.candles }),
                historicalStatus: historicalResult.data.dataStatus
            };
        }

        const runs = {
            historical: history,
            rules: () => capture(evaluateRules),
            strategy: () => capture(executeStrategy)
        };
        const results = await Promise.all(include.map(async key => [key, await runs[key]()]));
        return { contractVersion: VERSION, symbol: query.symbol, components: Object.fromEntries(results) };
    };
}

module.exports = { createAnalysis, errorDetails };
