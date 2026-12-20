const { sqliteWrite } = require('../config/sqliteWrite');
const { Op } = require('sequelize');
const { ServiceError, invalid } = require('../intelligence/contracts');
const { id } = require('./configuration');

const fields = [
    'id', 'symbol', 'startDate', 'endDate', 'strategyId', 'strategyName', 'rule',
    'status', 'configuration', 'historical', 'metrics', 'diagnostics', 'createdAt', 'engineVersion'
];
const summary = row => Object.fromEntries(fields.map(key => [key, row[key]]));
const notFound = () => new ServiceError(404, 'BACKTEST_NOT_FOUND', 'Backtest not found.');

function createRepository({ Backtest, BacktestTrade, BacktestEquityPoint }) {
    const owner = (userId, backtestId) => ({ userId, id: id(backtestId, 'backtest ID') });
    async function owned(userId, backtestId) {
        const row = await Backtest.findOne({ where: owner(userId, backtestId) });
        if (!row) throw notFound();
        return row;
    }
    async function details(userId, backtestId, model, order) {
        const where = owner(userId, backtestId);
        // Fetch the result in one ownership-scoped statement. This also handles deletion races.
        const row = await Backtest.findOne({
            where, include: [{ model, separate: false }], order: [[model, order, 'ASC']]
        });
        if (!row) throw notFound();
        return row[model.options.name.plural].map(item => item.detail);
    }
    return {
        create(userId, { trades, equity, ...data }) {
            return sqliteWrite(Backtest.sequelize, async transaction => {
                const row = await Backtest.create({ ...data, userId }, { transaction });
                await BacktestTrade.bulkCreate(trades.map(trade => ({
                    backtestId: row.id, entryDate: trade.entryDate, exitDate: trade.exitDate, detail: trade
                })), { transaction });
                await BacktestEquityPoint.bulkCreate(equity.map(point => ({
                    backtestId: row.id, date: point.date, detail: point
                })), { transaction });
                return { ...summary(row), trades, equity };
            });
        },
        async list(userId, before) {
            const where = { userId };
            if (before !== undefined) {
                where.id = { [Op.lt]: id(before, 'pagination cursor') };
            }
            const rows = await Backtest.findAll({ where, order: [['id', 'DESC']], limit: 21 });
            return { backtests: rows.slice(0, 20).map(summary), nextCursor: rows.length > 20 ? rows[19].id : null };
        },
        async get(userId, backtestId) {
            return summary(await owned(userId, backtestId));
        },
        trades: (userId, backtestId) => details(userId, backtestId, BacktestTrade, 'id'),
        equity: (userId, backtestId) => details(userId, backtestId, BacktestEquityPoint, 'date'),
        async remove(userId, backtestId) {
            if (!await Backtest.destroy({ where: owner(userId, backtestId) })) throw notFound();
        },
        async compare(userId, ids) {
            if (!Array.isArray(ids) || ids.length < 2 || ids.length > 3) {
                throw invalid('Choose two or three completed backtests.');
            }
            const numeric = ids.map(value => id(value, 'backtest ID'));
            if (new Set(numeric).size !== numeric.length) throw invalid('Choose distinct backtests.');
            const rows = await Backtest.findAll({ where: { userId, id: numeric } });
            const ordered = numeric.map(key => rows.find(row => row.id === key));
            if (ordered.some(row => !row)) throw notFound();
            if (ordered.some(row => row.status !== 'COMPLETED' || row.comparisonKey !== ordered[0].comparisonKey)) {
                throw new ServiceError(422, 'COMPARISON_MISMATCH',
                    'Compare completed runs with the same stock, dates, market data, rule, and execution assumptions.');
            }
            return { backtests: ordered.map(summary) };
        }
    };
}

module.exports = { createRepository };
