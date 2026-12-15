const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const Backtest = sequelize.define('Backtest', {
    userId: {
        type: DataTypes.INTEGER, allowNull: false,
        references: { model: 'Users', key: 'id' }, onDelete: 'CASCADE'
    },
    symbol: { type: DataTypes.STRING, allowNull: false },
    startDate: { type: DataTypes.DATEONLY, allowNull: false },
    endDate: { type: DataTypes.DATEONLY, allowNull: false },
    strategyId: { type: DataTypes.STRING, allowNull: true },
    status: { type: DataTypes.STRING, allowNull: false },
    configuration: { type: DataTypes.JSON, allowNull: false },
    rule: { type: DataTypes.JSON, allowNull: true },
    strategyName: { type: DataTypes.STRING, allowNull: true },
    metrics: { type: DataTypes.JSON, allowNull: false },
    diagnostics: { type: DataTypes.JSON, allowNull: false },
    historical: { type: DataTypes.JSON, allowNull: false },
    comparisonKey: { type: DataTypes.STRING(64), allowNull: false },
    engineVersion: { type: DataTypes.STRING, allowNull: false }
}, { indexes: [{ fields: ['userId', 'id'] }] });

const BacktestTrade = sequelize.define('BacktestTrade', {
    backtestId: { type: DataTypes.INTEGER, allowNull: false },
    entryDate: { type: DataTypes.DATEONLY, allowNull: false },
    exitDate: { type: DataTypes.DATEONLY, allowNull: false },
    detail: { type: DataTypes.JSON, allowNull: false }
}, { timestamps: false, indexes: [{ fields: ['backtestId', 'id'] }] });

const BacktestEquityPoint = sequelize.define('BacktestEquityPoint', {
    backtestId: { type: DataTypes.INTEGER, allowNull: false },
    date: { type: DataTypes.DATEONLY, allowNull: false },
    detail: { type: DataTypes.JSON, allowNull: false }
}, { timestamps: false, indexes: [{ unique: true, fields: ['backtestId', 'date'] }] });

Backtest.hasMany(BacktestTrade, { foreignKey: 'backtestId', onDelete: 'CASCADE' });
BacktestTrade.belongsTo(Backtest, { foreignKey: 'backtestId' });
Backtest.hasMany(BacktestEquityPoint, { foreignKey: 'backtestId', onDelete: 'CASCADE' });
BacktestEquityPoint.belongsTo(Backtest, { foreignKey: 'backtestId' });

module.exports = { Backtest, BacktestTrade, BacktestEquityPoint };
