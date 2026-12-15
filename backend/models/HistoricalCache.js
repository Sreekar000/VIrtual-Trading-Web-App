const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

module.exports = sequelize.define('HistoricalCache', {
    key: { type: DataTypes.STRING, primaryKey: true },
    expiresAt: { type: DataTypes.BIGINT, allowNull: false },
    response: { type: DataTypes.JSON, allowNull: false }
}, { timestamps: false, indexes: [{ fields: ['expiresAt'] }] });
