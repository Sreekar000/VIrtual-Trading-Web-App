const express = require('express');
const { VERSION, ServiceError, invalid, isRecord } = require('./contracts');
const { ruleMetadata } = require('./rules');
const { errorDetails, createAnalysis } = require('./analysis');

function json(handler, status = 200) {
    return async (req, res) => {
        try {
            const data = await handler(req);
            if (status === 204) return res.sendStatus(status);
            res.status(status).json(data);
        } catch (error) {
            const detail = errorDetails(error);
            res.status(error instanceof ServiceError ? error.status : 500).json({
                contractVersion: VERSION, error: detail, message: detail.message
            });
        }
    };
}
function body(req) {
    if (!isRecord(req.body)) throw invalid('Supply a JSON object.');
    return req.body;
}

function createIntelligenceRouter({ auth, historical, strategy, rules, fundamentals }) {
    const router = express.Router();
    const analyze = createAnalysis({ historical, strategy, rules, fundamentals });

    router.get('/historical/:symbol', auth, json(req => historical.get({ ...req.query, symbol: req.params.symbol })));
    router.get('/fundamentals/:symbol', auth, json(req => fundamentals.get(req.params.symbol)));

    router.get('/strategies', auth, json(() => ({ contractVersion: VERSION, strategies: strategy.listStrategies() })));
    router.post('/strategies/execute', auth, json(req => strategy.executeStrategy(body(req))));

    router.get('/rules/metadata', auth, json(ruleMetadata));
    router.get('/rules', auth, json(async req => ({ contractVersion: VERSION, rules: await rules.list(req.user) })));
    router.post('/rules', auth, json(async req => ({ contractVersion: VERSION, rule: await rules.create(req.user, body(req)) }), 201));
    router.get('/rules/:id', auth, json(async req => ({ contractVersion: VERSION, rule: await rules.get(req.user, req.params.id) })));
    router.put('/rules/:id', auth, json(async req => ({ contractVersion: VERSION, rule: await rules.update(req.user, req.params.id, body(req)) })));
    router.patch('/rules/:id', auth, json(async req => ({ contractVersion: VERSION, rule: await rules.setEnabled(req.user, req.params.id, body(req).enabled) })));
    router.delete('/rules/:id', auth, json(req => rules.remove(req.user, req.params.id), 204));
    router.post('/rules/evaluate', auth, json(async req => {
        const input = body(req);
        const selected = input.ruleId === undefined ? await rules.list(req.user) : [await rules.get(req.user, input.ruleId)];
        return rules.evaluate(selected, input);
    }));

    router.post('/intelligence/analyze', auth, json(req => analyze(req.user, body(req))));
    return router;
}

module.exports = { createIntelligenceRouter };
