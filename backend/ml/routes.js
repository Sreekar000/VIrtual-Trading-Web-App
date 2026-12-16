const express = require('express');
const { VERSION, ServiceError, invalid } = require('../intelligence/contracts');
const { createDecisionEvaluator } = require('../backtesting/decisions');
const { FEATURE_SCHEMA, profile, decisionInput, exportDataset, numericId } = require('./contracts');

const MODEL_VERSION = /^v1-[0-9a-f]{32}$/;
const JOB_ID = /^[0-9a-f]{32}$/;

function requireIdentifier(value, pattern) {
    if (typeof value !== 'string' || !pattern.test(value)) throw invalid('Invalid ML identifier.');
    return value;
}

function json(handler, status = 200) {
    return async (req, res) => {
        try {
            res.status(status).json({ contractVersion: VERSION, ...await handler(req) });
        } catch (error) {
            const known = error instanceof ServiceError;
            const message = known ? error.message : 'The ML request could not be completed.';
            res.status(known ? error.status : 500).json({ contractVersion: VERSION, message,
                error: { code: known ? error.code : 'ML_REQUEST_ERROR', message } });
        }
    };
}

function createMlRouter({ auth, client, repository, historical, strategy, rules, technicalFeatures, trainers }) {
    const router = express.Router();
    router.use(auth);
    const canTrain = userId => trainers.has(String(userId));
    const trainer = handler => async req => {
        if (!canTrain(req.user)) throw new ServiceError(403, 'ML_TRAINING_FORBIDDEN', 'Your account does not have training access.');
        return handler(req);
    };

    router.get('/status', json(async req => {
        try {
            const health = await client.request(req.user, '/health');
            return { serviceStatus: health.status === 'OK' ? 'AVAILABLE' : 'ML_SERVICE_UNAVAILABLE', canTrain: canTrain(req.user) };
        } catch (error) {
            return { serviceStatus: error.code ?? 'ML_SERVICE_UNAVAILABLE', canTrain: canTrain(req.user) };
        }
    }));
    router.get('/models', json(req => client.request(req.user, '/models')));
    router.get('/models/:version', json(req => client.request(req.user,
        `/models/${requireIdentifier(req.params.version, MODEL_VERSION)}`)));

    // Refuse repeated exports before loading SQLite data. Python separately limits background jobs.
    const active = new Set();
    const exportAndSend = path => trainer(async req => {
        if (active.has(req.user) || active.size >= 2) {
            throw new ServiceError(503, 'ML_DATASET_BUSY', 'Dataset preparation is busy. Try again shortly.');
        }
        active.add(req.user);
        try {
            const dataset = await exportDataset(repository, req.user, req.body?.runIds);
            return await client.request(req.user, path, dataset);
        } finally {
            active.delete(req.user);
        }
    });
    router.post('/dataset/validate', json(exportAndSend('/dataset/validate')));
    router.post('/train', json(exportAndSend('/training/run'), 202));
    router.get('/training/latest', json(trainer(req => client.request(req.user, '/training/latest'))));
    router.get('/training/:id', json(trainer(req => client.request(req.user,
        `/training/status/${requireIdentifier(req.params.id, JOB_ID)}`))));

    router.post('/analyze', json(async req => {
        const selected = await repository.get(req.user, numericId(req.body?.runId));
        const config = selected.configuration;
        // Return model availability before any market-data call.
        const { models, registryStatus } = await client.request(req.user, '/models');
        const base = { symbol: selected.symbol, strategyId: selected.strategyId ?? 'rule-only',
            featureSchema: FEATURE_SCHEMA, positiveOutcomeProbability: null, historicalSampleSize: 0 };
        if (registryStatus === 'UNAVAILABLE') return { ...base, analysisStatus: 'MODEL_UNAVAILABLE', dataStatus: 'ARTIFACT_UNAVAILABLE' };
        if (!models.length) return { ...base, analysisStatus: 'MODEL_NOT_TRAINED', dataStatus: 'NO_MODEL' };
        const history = await historical.get({ symbol: selected.symbol, period: '2y' });
        const lastSplit = history.splitDates?.at(-1);
        const candles = lastSplit ? history.candles.filter(row => row.date > lastSplit) : history.candles;
        if (history.dataStatus !== 'VALID' || history.freshness === 'STALE' || candles.length < 2 || (history.currency && history.currency !== 'INR')) {
            return { ...base, analysisStatus: 'INSUFFICIENT_DATA', dataStatus: 'HISTORY_REQUIRED' };
        }
        const spec = {
            config, rule: selected.rule,
            strategy: selected.strategyId ? rows => strategy.executeStrategy({
                symbol: selected.symbol, strategy: selected.strategyId, parameters: config.strategyParameters,
                candles: rows, asOf: rows.at(-1).date
            }) : null,
            getTechnicalFeatures: technicalFeatures,
            evaluateRule: (rule, input) => rules.evaluate([rule], { symbol: selected.symbol, ...input })
        };
        const decide = createDecisionEvaluator(spec);
        decide(candles.slice(0, -1)); // Seed the prior Fibonacci retracement level.
        const decision = decide(candles);
        const current = decisionInput(decision, candles.at(-1).date);
        if (!decision.ready && current.signal === 'BUY') current.signal = 'INSUFFICIENT_DATA';
        return client.request(req.user, '/analysis/evaluate', {
            featureSchema: FEATURE_SCHEMA, profile: profile(selected), decision: current
        });
    }));

    router.post('/recommendations/save', json(async req => {
        const version = requireIdentifier(req.body?.version, MODEL_VERSION);
        const profileId = requireIdentifier(req.body?.profileId, /^[0-9a-f]{64}$/);
        const { model } = await client.request(req.user, `/models/${version}`);
        const suggestion = model.recommendations?.[profileId];
        const context = model.profiles?.[profileId];
        if (!suggestion || !context || suggestion.id !== req.body?.suggestionId
            || suggestion.validationStatus !== 'HISTORICAL_FILTER_HOLDOUT') {
            throw new ServiceError(404, 'ML_SUGGESTION_NOT_FOUND', 'The evaluated suggestion was not found.');
        }
        const rule = await rules.create(req.user, {
            name: `ML research filter · ${context.symbol}`, enabled: true, logic: 'AND', action: 'BUY',
            conditions: [...suggestion.originalConditions, suggestion.condition]
        });
        return { rule };
    }, 201));
    return router;
}

module.exports = { createMlRouter, json };
