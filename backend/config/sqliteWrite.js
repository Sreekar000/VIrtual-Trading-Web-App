const { Transaction } = require('sequelize');

const writes = new WeakMap();

// Serialize writes within this app. IMMEDIATE also takes the SQLite write lock
// before reading balances when another process uses the same database.
function sqliteWrite(sequelize, task) {
    const previous = writes.get(sequelize) ?? Promise.resolve();
    const operation = previous.then(() => sequelize.transaction({ type: Transaction.TYPES.IMMEDIATE }, task));
    writes.set(sequelize, operation.catch(() => {}));
    return operation;
}

module.exports = { sqliteWrite };
