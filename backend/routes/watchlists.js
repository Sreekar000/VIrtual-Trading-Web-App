const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const { Watchlist, WatchlistItem } = require('../models/Watchlist');
const { sqliteWrite } = require('../config/sqliteWrite');
const { invalid, normalizeSymbol, ServiceError } = require('../intelligence/contracts');
const { Op, fn, col, where } = require('sequelize');

const query = userId => ({
    where: { userId }, include: [WatchlistItem], order: [['createdAt', 'ASC'], ['id', 'ASC']]
});
const owned = (req, transaction) => Watchlist.findOne({ where: { id: req.params.id, userId: req.user }, transaction });

function nameOf(value) {
    const name = typeof value === 'string' ? value.trim() : '';
    if (!name || name.length > 100) throw invalid('Enter a watchlist name of up to 100 characters.');
    return name;
}
function reply(res, error) {
    const known = error instanceof ServiceError;
    return res.status(known ? error.status : 500).json({ message: known ? error.message : 'The watchlist request could not be completed.' });
}

// Get all watchlists for user
router.get('/', auth, async (req, res) => {
    try {
        let watchlists = await Watchlist.findAll(query(req.user));
        if (!watchlists.length) {
            watchlists = await sqliteWrite(Watchlist.sequelize, async transaction => {
                const existing = await Watchlist.findAll({ ...query(req.user), transaction });
                if (existing.length) return existing;
                const created = await Watchlist.create({ userId: req.user, name: 'My Watchlist' }, { transaction });
                return [{ ...created.toJSON(), WatchlistItems: [] }];
            });
        }
        res.json(watchlists);
    } catch (err) {
        reply(res, err);
    }
});

// Create a new watchlist
router.post('/', auth, async (req, res) => {
    try {
        const name = req.body?.name === undefined ? 'New Watchlist' : nameOf(req.body.name);
        const watchlist = await Watchlist.create({ userId: req.user, name });
        res.json({ ...watchlist.toJSON(), WatchlistItems: [] });
    } catch (err) {
        reply(res, err);
    }
});

// Rename watchlist
router.put('/:id', auth, async (req, res) => {
    try {
        const name = nameOf(req.body?.name);
        const watchlist = await Watchlist.findOne({ where: { id: req.params.id, userId: req.user } });
        if (!watchlist) return res.status(404).json({ message: 'Watchlist not found' });

        watchlist.name = name;
        await watchlist.save();
        res.json(watchlist);
    } catch (err) {
        reply(res, err);
    }
});

// Delete watchlist
router.delete('/:id', auth, async (req, res) => {
    try {
        const watchlist = await Watchlist.findOne({ where: { id: req.params.id, userId: req.user } });
        if (!watchlist) return res.status(404).json({ message: 'Watchlist not found' });

        await watchlist.destroy();
        res.json({ message: 'Watchlist deleted' });
    } catch (err) {
        reply(res, err);
    }
});

// Add stock to watchlist
router.post('/:id/items', auth, async (req, res) => {
    try {
        const stockSymbol = normalizeSymbol(req.body?.stockSymbol);
        const { companyName } = req.body;
        if (companyName != null && (typeof companyName !== 'string' || companyName.length > 150)) {
            throw invalid('Enter a company name of up to 150 characters.');
        }
        const symbols = stockSymbol.endsWith('.NS') ? [stockSymbol, stockSymbol.slice(0, -3)] : [stockSymbol];
        const item = await sqliteWrite(Watchlist.sequelize, async transaction => {
            const watchlist = await owned(req, transaction);
            if (!watchlist) throw new ServiceError(404, 'WATCHLIST_NOT_FOUND', 'Watchlist not found.');
            const existing = await WatchlistItem.findOne({ where: { watchlistId: watchlist.id,
                [Op.and]: where(fn('upper', fn('trim', col('stockSymbol'))), { [Op.in]: symbols }) }, transaction });
            if (existing) throw invalid('Stock already in watchlist.');
            return WatchlistItem.create({ watchlistId: watchlist.id, stockSymbol, companyName }, { transaction });
        });
        res.json(item);
    } catch (err) {
        reply(res, err);
    }
});

// Remove stock from watchlist
router.delete('/:id/items/:itemId', auth, async (req, res) => {
    try {
        const watchlist = await Watchlist.findOne({ where: { id: req.params.id, userId: req.user } });
        if (!watchlist) return res.status(404).json({ message: 'Watchlist not found' });

        const item = await WatchlistItem.findOne({ where: { id: req.params.itemId, watchlistId: watchlist.id } });
        if (!item) return res.status(404).json({ message: 'Item not found' });

        await item.destroy();
        res.json({ message: 'Stock removed from watchlist' });
    } catch (err) {
        reply(res, err);
    }
});

module.exports = router;
