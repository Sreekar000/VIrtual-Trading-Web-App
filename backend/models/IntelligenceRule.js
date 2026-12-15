const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

module.exports = sequelize.define('IntelligenceRule', {
    userId: {
        type: DataTypes.INTEGER,
        allowNull: false,
        references: { model: 'Users', key: 'id' },
        onDelete: 'CASCADE'
    },
    name: { type: DataTypes.STRING(100), allowNull: false },
    enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    logic: { type: DataTypes.ENUM('AND', 'OR'), allowNull: false },
    action: { type: DataTypes.ENUM('BUY', 'SELL', 'HOLD'), allowNull: false },
    conditions: { type: DataTypes.JSON, allowNull: false }
}, { indexes: [{ fields: ['userId'] }] });
