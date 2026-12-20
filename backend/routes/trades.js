const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const User = require('../models/User');
const Trade = require('../models/Trade');
const Portfolio = require('../models/Portfolio');
const sequelize = require('../config/database');

const { Op, fn, col, where } = require('sequelize');
const { sqliteWrite } = require('../config/sqliteWrite');
const { executablePrice } = require('../market/yahoo');
const { INDIA_OFFSET, ServiceError, invalid, normalizeSymbol } = require('../intelligence/contracts');

function marketOpen(now) {
    const local = new Date(now + INDIA_OFFSET);
    const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
    return local.getUTCDay() >= 1 && local.getUTCDay() <= 5 && minutes >= 555 && minutes < 930;
}

function orderQuantity(value) {
    if (typeof value === 'string' && /^\d{1,8}$/.test(value)) value = Number(value);
    if (!Number.isSafeInteger(value) || value < 1 || value > 1_000_000) {
        throw invalid('Enter a whole quantity between 1 and 1,000,000 shares.');
    }
    return value;
}

function positionsFor(symbol, userId) {
    const aliases = symbol.endsWith('.NS') ? [symbol, symbol.slice(0, -3)] : [symbol];
    return { userId, [Op.and]: where(fn('upper', fn('trim', col('stockSymbol'))), { [Op.in]: aliases }) };
}

function order(type) {
    const buying = type === 'BUY';
    return async (req, res) => {
        try {
            const symbol = normalizeSymbol(req.body?.symbol);
            const quantity = orderQuantity(req.body?.quantity);
            if (!marketOpen(Date.now())) throw new ServiceError(400, 'MARKET_CLOSED', 'Paper trading is closed outside regular exchange hours.');
            const pricePaise = await executablePrice(symbol);
            const amount = pricePaise * quantity;
            if (!Number.isSafeInteger(amount)) throw invalid('The order amount exceeds the supported range.');

            const result = await sqliteWrite(sequelize, async transaction => {
                if (!marketOpen(Date.now())) throw new ServiceError(400, 'MARKET_CLOSED', 'Paper trading is closed outside regular exchange hours.');
                const user = await User.findByPk(req.user, { transaction });
                if (!user) throw new ServiceError(404, 'USER_NOT_FOUND', 'User not found.');
                const cash = Math.round(user.balance * 100);
                if (!Number.isSafeInteger(cash) || cash < 0) {
                    throw new ServiceError(409, 'INVALID_BALANCE', 'The account balance requires reconciliation.');
                }
                const positions = await Portfolio.findAll({ where: positionsFor(symbol, user.id), transaction, limit: 2 });
                const [position] = positions;
                if (positions.length > 1 || (position && (!Number.isSafeInteger(position.quantity) ||
                    position.quantity <= 0 || !Number.isFinite(position.averagePrice) || position.averagePrice <= 0))) {
                    throw new ServiceError(409, 'INVALID_POSITION', 'The existing position requires reconciliation.');
                }
                const held = position?.quantity ?? 0;
                if (buying && amount > cash) throw new ServiceError(400, 'INSUFFICIENT_CASH', 'Insufficient balance.');
                if (!buying && held < quantity) throw new ServiceError(400, 'INSUFFICIENT_SHARES', 'Insufficient stock quantity.');
                const balance = buying ? cash - amount : cash + amount;
                const remaining = buying ? held + quantity : held - quantity;
                if (!Number.isSafeInteger(balance) || !Number.isSafeInteger(remaining)) throw invalid('The order exceeds supported balance or position limits.');
                const executedAt = new Date(Date.now() + INDIA_OFFSET).toISOString().slice(0, 19) + '+05:30';
                const price = pricePaise / 100;
                await user.update({ balance: balance / 100 }, { transaction });
                if (!position) {
                    await Portfolio.create({ userId: user.id, stockSymbol: symbol, quantity, averagePrice: price, firstBuyDate: executedAt }, { transaction });
                } else if (!remaining) {
                    await position.destroy({ transaction });
                } else {
                    const averagePrice = buying ? position.averagePrice + (price - position.averagePrice) * (quantity / remaining) : position.averagePrice;
                    await position.update({ quantity: remaining, averagePrice }, { transaction });
                }
                await Trade.create({ userId: user.id, stockSymbol: symbol, quantity, price, type, executedAt }, { transaction });
                return { message: buying ? 'Purchase successful' : 'Sale successful', balance: user.balance, executedAt };
            });
            return res.json(result);
        } catch (error) {
            const known = error instanceof ServiceError;
            return res.status(known ? error.status : 500).json({
                message: known ? error.message : 'The order could not be completed.',
                code: known ? error.code : 'TRADE_ERROR'
            });
        }
    };
}

router.post('/buy', auth, order('BUY'));
router.post('/sell', auth, order('SELL'));

// Get Portfolio
router.get('/portfolio', auth, async (req, res) => {
    try {
        const portfolio = await Portfolio.findAll({ where: { userId: req.user } });
        res.json(portfolio);
    } catch (err) {
        res.status(500).json({ message: 'Trading records could not be loaded.' });
    }
});

// Get History
router.get('/history', auth, async (req, res) => {
    try {
        const trades = await Trade.findAll({
            where: { userId: req.user },
            order: [['createdAt', 'DESC'], ['id', 'DESC']]
        });
        res.json(trades);
    } catch (err) {
        res.status(500).json({ message: 'Trading records could not be loaded.' });
    }
});

// Get Stats - Lifetime performance metrics
router.get('/stats', auth, async (req, res) => {
    try {
        const trades = await Trade.findAll({
            where: { userId: req.user },
            order: [['createdAt', 'ASC'], ['id', 'ASC']]
        });

        if (trades.length === 0) {
            return res.json({
                totalTrades: 0, realizedPnl: 0, winRate: 0,
                avgGain: 0, avgLoss: 0, bestTrade: null, worstTrade: null, totalBrokerage: 0
            });
        }

        const positions = Object.create(null);
        let realizedPnl = 0;
        const completedTrades = [];

        for (const trade of trades) {
            let sym = trade.stockSymbol;
            try { sym = normalizeSymbol(sym); } catch { /* Keep unsupported legacy symbols distinct. */ }
            if (!positions[sym]) positions[sym] = { qty: 0, avgPrice: 0 };

            if (trade.type === 'BUY') {
                const totalCost = (positions[sym].qty * positions[sym].avgPrice) + (trade.quantity * trade.price);
                positions[sym].qty += trade.quantity;
                positions[sym].avgPrice = positions[sym].qty > 0 ? totalCost / positions[sym].qty : 0;
            } else if (trade.type === 'SELL') {
                const profit = (trade.price - positions[sym].avgPrice) * trade.quantity;
                realizedPnl += profit;
                completedTrades.push({
                    symbol: sym, profit,
                    profitPercent: positions[sym].avgPrice > 0 ? (profit / (positions[sym].avgPrice * trade.quantity)) * 100 : 0,
                    date: trade.executedAt || trade.createdAt
                });
                positions[sym].qty -= trade.quantity;
            }
        }

        const wins = completedTrades.filter(t => t.profit > 0);
        const losses = completedTrades.filter(t => t.profit < 0);
        const winRate = completedTrades.length > 0 ? (wins.length / completedTrades.length) * 100 : 0;
        const avgGain = wins.length > 0 ? wins.reduce((s, t) => s + t.profit, 0) / wins.length : 0;
        const avgLoss = losses.length > 0 ? losses.reduce((s, t) => s + t.profit, 0) / losses.length : 0;
        const sortedByProfit = [...completedTrades].sort((a, b) => b.profit - a.profit);
        const bestTrade = sortedByProfit.length > 0 ? sortedByProfit[0] : null;
        const worstTrade = sortedByProfit.length > 0 ? sortedByProfit[sortedByProfit.length - 1] : null;
        const riskRewardRatio = avgLoss !== 0 ? Math.abs(avgGain / avgLoss) : 0;
        const returns = completedTrades.map(t => t.profitPercent);
        const avgReturn = returns.length > 0 ? returns.reduce((s, r) => s + r, 0) / returns.length : 0;
        const stdDev = returns.length > 1 ? Math.sqrt(returns.reduce((s, r) => s + Math.pow(r - avgReturn, 2), 0) / (returns.length - 1)) : 0;
        const sharpeRatio = stdDev > 0 ? (avgReturn / stdDev) : 0;

        res.json({
            totalTrades: trades.length,
            realizedPnl: parseFloat(realizedPnl.toFixed(2)),
            winRate: parseFloat(winRate.toFixed(2)),
            avgGain: parseFloat(avgGain.toFixed(2)),
            avgLoss: parseFloat(avgLoss.toFixed(2)),
            bestTrade, worstTrade,
            totalBrokerage: 0,
            riskRewardRatio: parseFloat(riskRewardRatio.toFixed(2)),
            sharpeRatio: parseFloat(sharpeRatio.toFixed(2)),
            completedTrades: completedTrades.map(t => ({
                ...t, profit: parseFloat(t.profit.toFixed(2)), profitPercent: parseFloat(t.profitPercent.toFixed(2))
            }))
        });
    } catch (err) {
        console.error('Stats error:', err.message);
        res.status(500).json({ message: 'Trading records could not be loaded.' });
    }
});

module.exports = router;
