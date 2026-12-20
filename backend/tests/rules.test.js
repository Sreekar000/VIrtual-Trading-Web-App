const test = require('node:test');
const assert = require('node:assert/strict');
const { Sequelize, DataTypes } = require('sequelize');
const { createRulesService, ruleDefinition } = require('../intelligence/rules');

const condition = (operator = 'GT', indicator = 'ROI', threshold = 10) => ({ operator, indicator, threshold });
const definition = (overrides = {}) => ({
    name: 'Growth', logic: 'AND', action: 'BUY', enabled: true, conditions: [condition()], ...overrides
});
const engine = createRulesService();
const evaluate = (conditions, current, previous = {}, logic = 'AND') => engine.evaluate(
    [definition({ conditions, logic })], { symbol: 'POLYCAB', current, previous }
).results[0];

test('implements each operator including threshold crossing and equality edges', () => {
    for (const [operator, previous, actual, status] of [
        ['GT', 9, 11, 'PASS'], ['GT', 9, 10, 'FAIL'], ['LT', 9, 9, 'PASS'],
        ['EQ', 9, 10, 'PASS'], ['EQ', 9, 10.001, 'FAIL'], ['GTE', 9, 10, 'PASS'], ['LTE', 9, 10, 'PASS'],
        ['CROSSES_ABOVE', 10, 11, 'PASS'], ['CROSSES_ABOVE', 11, 12, 'FAIL'],
        ['CROSSES_BELOW', 10, 9, 'PASS'], ['CROSSES_BELOW', 11, 10, 'FAIL']
    ]) {
        const output = evaluate([condition(operator)], { ROI: actual }, { ROI: previous });
        assert.equal(output.overallResult, status, operator);
        assert.equal(output.conditions[0].actual, actual);
        assert.equal(output.conditions[0].previousActual, previous);
        assert.equal(output.action, status === 'PASS' ? 'BUY' : 'HOLD');
        assert.equal(output.configuredAction, 'BUY');
    }
});

test('implements AND/OR and three-valued logic, including zero and missing previous values', () => {
    const conditions = [condition(), condition('EQ', 'EPS', 0), condition('CROSSES_ABOVE', 'ROE')];
    const and = evaluate(conditions, { EPS: 0, ROE: 11 });
    assert.equal(and.overallResult, 'MISSING_DATA');
    assert.equal(and.conditionsPassed, 1);
    assert.deepEqual(and.missingData, [{ indicator: 'ROI', missing: ['current'] }, { indicator: 'ROE', missing: ['previous'] }]);
    assert.equal(evaluate(conditions, { ROI: 9, EPS: 0 }, {}, 'AND').overallResult, 'FAIL');
    assert.equal(evaluate(conditions, { EPS: 0 }, {}, 'OR').overallResult, 'PASS');
    assert.equal(evaluate(conditions, { EPS: 1 }, {}, 'OR').overallResult, 'MISSING_DATA');
    assert.equal(evaluate(conditions, { ROI: 9, EPS: 1, ROE: 9 }, { ROE: 8 }, 'OR').overallResult, 'FAIL');
});

test('returns individual results across multiple rules and skips disabled rules', () => {
    const output = engine.evaluate([definition({ id: 1 }), definition({ id: 2, enabled: false })],
        { symbol: 'POLYCAB', current: { ROI: 12 } });
    assert.deepEqual(output.results.map(rule => [rule.ruleId, rule.overallResult, rule.action]), [[1, 'PASS', 'BUY'], [2, 'DISABLED', 'HOLD']]);
});

test('rejects invalid thresholds, indicators, expressions, actions and feature payloads', () => {
    for (const invalid of [
        { conditions: [condition('GT', 'unknown')] }, { conditions: [condition('constructor', 'ROI')] },
        { conditions: [condition('GT', 'ROI', '5')] }, { conditions: [condition('GT', 'ROI', Infinity)] },
        { conditions: [condition('GT', 'ROI', null)] }, { conditions: [] }, { conditions: [null] },
        { logic: 'ROI > 10' }, { name: ' ' }, { action: 'EXECUTE' }, { enabled: 'false' }
    ]) assert.throws(() => ruleDefinition(definition(invalid)), { status: 400 });
    assert.throws(() => evaluate([condition()], { ROI: '10' }), { status: 400 });
    assert.throws(() => evaluate([condition()], { imaginary: 10 }), { status: 400 });
});

test('persists rules with the real model and scopes read, write and delete operations to the owner', async t => {
    const sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
    t.after(() => sequelize.close());
    const databasePath = require.resolve('../config/database');
    require.cache[databasePath] = { id: databasePath, filename: databasePath, exports: sequelize, loaded: true };
    const User = sequelize.define('User', { name: DataTypes.STRING });
    const model = require('../models/IntelligenceRule');
    await sequelize.sync();
    const owner = await User.create({ name: 'Owner' });
    const other = await User.create({ name: 'Other' });
    const service = createRulesService(model);
    const first = await service.create(owner.id, { ...definition(), userId: other.id });
    const second = await service.create(owner.id, definition({ name: 'Value' }));
    assert.deepEqual((await service.list(owner.id)).map(rule => rule.id), [first.id, second.id]);
    assert.deepEqual(await service.list(other.id), []);
    await assert.rejects(service.get(other.id, first.id), { status: 404 });
    await assert.rejects(service.update(other.id, first.id, definition()), { status: 404 });
    await assert.rejects(service.setEnabled(other.id, first.id, false), { status: 404 });
    await assert.rejects(service.remove(other.id, first.id), { status: 404 });
    await assert.rejects(service.create(999, definition()), { name: 'SequelizeForeignKeyConstraintError' });
    assert.equal((await service.setEnabled(owner.id, first.id, false)).enabled, false);
    const updated = await service.update(owner.id, first.id, definition({ name: 'Edited', enabled: false }));
    assert.equal(updated.name, 'Edited');
    assert.deepEqual(updated.conditions, first.conditions);
    await service.remove(owner.id, first.id);
    assert.deepEqual((await service.list(owner.id)).map(rule => rule.id), [second.id]);
});
