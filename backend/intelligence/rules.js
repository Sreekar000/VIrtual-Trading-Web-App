const { VERSION, ServiceError, invalid, isRecord, finite, normalizeSymbol } = require('./contracts');
const { crossing } = require('./indicators');
const { definitions } = require('./fundamentals');

const fundamentalLabels = { ROI: 'ROI (%) — supplied', ...Object.fromEntries(Object.entries(definitions).map(([key, [name, unit]]) => [
    key, name + ({ percent: ' (%)', money: ' (reported currency units)', perShare: ' (reported currency per share)', ratio: ' (ratio)' }[unit])
])) };
const indicators = {
    ...fundamentalLabels,
    RSI: 'RSI 14', SMA: 'SMA 20', EMA: 'EMA 12', MACD: 'MACD 12/26 line',
    VOLUME: 'Volume', DAILY_CHANGE: 'Daily Percentage Change (%)'
};
const fundamentalKeys = Object.keys(fundamentalLabels);
const operators = {
    GT: 'Greater than', LT: 'Less than', EQ: 'Equal to', GTE: 'Greater than or equal to',
    LTE: 'Less than or equal to', CROSSES_ABOVE: 'Crosses above', CROSSES_BELOW: 'Crosses below'
};
const comparisons = {
    GT: (value, threshold) => value > threshold,
    LT: (value, threshold) => value < threshold,
    EQ: (value, threshold) => value === threshold,
    GTE: (value, threshold) => value >= threshold,
    LTE: (value, threshold) => value <= threshold,
    CROSSES_ABOVE: (value, threshold, previous) => crossing(previous, value, threshold, threshold) === 'BUY',
    CROSSES_BELOW: (value, threshold, previous) => crossing(previous, value, threshold, threshold) === 'SELL'
};
const actions = ['BUY', 'SELL', 'HOLD'];

function ruleDefinition(input) {
    if (!isRecord(input)) throw invalid('Supply a rule object.');
    const { name, logic, action, enabled = true, conditions } = input;
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) {
        throw invalid('Rule name must be 1 to 100 characters.');
    }
    if (!['AND', 'OR'].includes(logic) || !actions.includes(action) || typeof enabled !== 'boolean') {
        throw invalid('Choose AND or OR, a valid action, and a boolean enabled value.');
    }
    if (!Array.isArray(conditions) || !conditions.length || conditions.length > 20) {
        throw invalid('A rule must have 1 to 20 conditions.');
    }
    return {
        name: name.trim(), logic, action, enabled,
        conditions: conditions.map(condition => {
            if (!isRecord(condition)) throw invalid('Every condition must be an object.');
            const { indicator, operator, threshold } = condition;
            if (typeof indicator !== 'string' || typeof operator !== 'string'
                || !Object.hasOwn(indicators, indicator) || !Object.hasOwn(operators, operator)
                || !finite(threshold)) {
                throw invalid('Each condition needs a supported indicator, operator and finite numeric threshold.');
            }
            return { indicator, operator, threshold };
        })
    };
}

function featureValues(input = {}) {
    if (!isRecord(input)) throw invalid('Feature values must be an object.');
    for (const [key, value] of Object.entries(input)) {
        if (!Object.hasOwn(indicators, key) || (value !== null && !finite(value))) {
            throw invalid('Feature values must use supported indicators and finite numbers or null.');
        }
    }
    return input;
}

function evaluate(rule, stock, current, previous) {
    const base = { ruleId: rule.id, stock, ruleName: rule.name, configuredAction: rule.action };
    if (!rule.enabled) {
        return { ...base, overallResult: 'DISABLED', action: 'HOLD', conditions: [], conditionsPassed: 0, conditionsFailed: 0, missingData: [] };
    }
    const conditions = rule.conditions.map(condition => {
        const { indicator, operator, threshold } = condition;
        const actual = current[indicator] ?? null;
        const previousActual = previous[indicator] ?? null;
        const missing = [];
        if (actual === null) missing.push('current');
        if (operator.startsWith('CROSSES_') && previousActual === null) missing.push('previous');
        const status = missing.length ? 'MISSING_DATA'
            : comparisons[operator](actual, threshold, previousActual) ? 'PASS' : 'FAIL';
        return { ...condition, actual, previousActual, status, missing };
    });
    const conditionsPassed = conditions.filter(condition => condition.status === 'PASS').length;
    const conditionsFailed = conditions.filter(condition => condition.status === 'FAIL').length;
    const missingData = conditions.filter(condition => condition.missing.length)
        .map(({ indicator, missing }) => ({ indicator, missing }));
    let overallResult;
    if (rule.logic === 'AND') overallResult = conditionsFailed ? 'FAIL' : missingData.length ? 'MISSING_DATA' : 'PASS';
    else overallResult = conditionsPassed ? 'PASS' : missingData.length ? 'MISSING_DATA' : 'FAIL';

    return {
        ...base, conditionsPassed, conditionsFailed, conditions, missingData, overallResult,
        action: overallResult === 'PASS' ? rule.action : 'HOLD'
    };
}

function createRulesService(repository) {
    function where(userId, id) {
        if (typeof id !== 'string' && typeof id !== 'number') throw invalid('Invalid rule ID.');
        if (!/^[1-9]\d*$/.test(String(id)) || !Number.isSafeInteger(Number(id))) throw invalid('Invalid rule ID.');
        return { id: Number(id), userId };
    }

    const missingRule = () => new ServiceError(404, 'RULE_NOT_FOUND', 'Rule not found.');
    const serialize = rule => ({
        id: rule.id, name: rule.name, enabled: rule.enabled, action: rule.action,
        logic: rule.logic, conditions: rule.conditions, createdAt: rule.createdAt, updatedAt: rule.updatedAt
    });
    const list = async userId => (await repository.findAll({ where: { userId }, order: [['id', 'ASC']] })).map(serialize);

    return {
        list,
        async get(userId, id) {
            const rule = await repository.findOne({ where: where(userId, id) });
            if (!rule) throw missingRule();
            return serialize(rule);
        },
        async create(userId, input) {
            return serialize(await repository.create({ ...ruleDefinition(input), userId }));
        },
        async update(userId, id, input) {
            const query = where(userId, id);
            const [updated] = await repository.update(ruleDefinition(input), { where: query });
            if (!updated) throw missingRule();
            return this.get(userId, id);
        },
        async setEnabled(userId, id, enabled) {
            if (typeof enabled !== 'boolean') throw invalid('enabled must be a boolean.');
            const [updated] = await repository.update({ enabled }, { where: where(userId, id) });
            if (!updated) throw missingRule();
            return this.get(userId, id);
        },
        async remove(userId, id) {
            if (!await repository.destroy({ where: where(userId, id) })) throw missingRule();
        },
        evaluate(selected, { symbol, current, previous }) {
            const stock = normalizeSymbol(symbol);
            const currentValues = featureValues(current);
            const previousValues = featureValues(previous);
            return {
                contractVersion: VERSION, symbol: stock,
                results: selected.map(rule => evaluate(rule, stock, currentValues, previousValues))
            };
        }
    };
}

function ruleMetadata() {
    return { contractVersion: VERSION, indicators: { ...indicators }, fundamentalKeys: [...fundamentalKeys], operators: { ...operators }, actions: [...actions] };
}

module.exports = { createRulesService, ruleMetadata, fundamentalKeys, ruleDefinition, featureValues };
