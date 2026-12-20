const express = require('express');
const router = express.Router();
const User = require('../models/User');
const Portfolio = require('../models/Portfolio');

router.get('/', async (req, res) => {
    try {
        // Fetch all users and their portfolios
        const users = await User.findAll({
            attributes: ['id', 'name', 'balance']
        });

        const portfolios = await Portfolio.findAll();

        const bookValues = new Map();
        for (const item of portfolios) {
            bookValues.set(item.userId, (bookValues.get(item.userId) ?? 0) + item.quantity * item.averagePrice);
        }

        // Calculate total worth for each user
        const results = users.map(user => {
            const portfolioValue = bookValues.get(user.id) ?? 0;
            const totalWorth = user.balance + portfolioValue;
            const initialCapital = 1000000;
            const profitPercent = ((totalWorth - initialCapital) / initialCapital) * 100;

            return {
                id: user.id,
                name: user.name,
                balance: user.balance,
                portfolioValue: parseFloat(portfolioValue.toFixed(2)),
                totalWorth: parseFloat(totalWorth.toFixed(2)),
                valuationBasis: 'COST_BASIS',
                profitPercent: parseFloat(profitPercent.toFixed(2))
            };
        });

        // Sort by total worth descending
        results.sort((a, b) => b.totalWorth - a.totalWorth);

        res.json(results.slice(0, 10));
    } catch (err) {
        res.status(503).json({ message: 'Leaderboard data is unavailable.' });
    }
});

module.exports = router;
