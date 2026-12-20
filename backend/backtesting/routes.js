const express = require('express');
const { VERSION, ServiceError } = require('../intelligence/contracts');

function createBacktestRouter({ auth, service, repository }) {
    const router = express.Router();
    router.use(auth);

    function json(handler, status = 200) {
        return async (req, res) => {
            try {
                const result = await handler(req);
                if (status === 204) return res.status(204).end();
                res.status(status).json({ contractVersion: VERSION, ...result });
            } catch (error) {
                const known = error instanceof ServiceError;
                const message = known ? error.message : 'The backtest request could not be completed.';
                res.status(known ? error.status : 500).json({
                    contractVersion: VERSION, message,
                    error: { code: known ? error.code : 'BACKTEST_ERROR', message }
                });
            }
        };
    }

    router.post('/', json(async req => ({ backtest: await service.run(req.user, req.body) }), 201));
    router.get('/', json(req => repository.list(req.user, req.query.before)));
    router.post('/compare', json(req => repository.compare(req.user, req.body?.ids)));
    router.get('/:id', json(async req => ({ backtest: await repository.get(req.user, req.params.id) })));
    router.get('/:id/trades', json(async req => ({ trades: await repository.trades(req.user, req.params.id) })));
    router.get('/:id/equity', json(async req => ({ equity: await repository.equity(req.user, req.params.id) })));
    router.delete('/:id', json(req => repository.remove(req.user, req.params.id), 204));
    return router;
}

module.exports = { createBacktestRouter };
