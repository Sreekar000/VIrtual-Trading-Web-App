const { Op } = require('sequelize');
const { sqliteWrite } = require('../config/sqliteWrite');

function persistentHistory(model, maxEntries = 256) {
    return {
        async get(key, now) {
            const row = await model.findOne({ where: { key, expiresAt: { [Op.gt]: now } } });
            return row ? { data: row.response, expiresAt: Number(row.expiresAt) } : null;
        },
        async put(key, data, expiresAt, now) {
            await sqliteWrite(model.sequelize, async transaction => {
                await model.destroy({ where: { expiresAt: { [Op.lte]: now } }, transaction });
                await model.upsert({ key, expiresAt, response: data }, { transaction });
                const overflow = await model.findAll({
                    offset: maxEntries, attributes: ['key'], order: [['expiresAt', 'DESC'], ['key', 'ASC']], transaction
                });
                if (overflow.length) await model.destroy({ where: { key: overflow.map(row => row.key) }, transaction });
            });
        },
        remove: key => sqliteWrite(model.sequelize, transaction => model.destroy({ where: { key }, transaction }))
    };
}

module.exports = { persistentHistory };
