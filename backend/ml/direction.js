const express = require('express');
const { DAY, ServiceError, exchangeDate, invalid, normalizeSymbol } = require('../intelligence/contracts');
const { json } = require('./routes');

const yearsOptions = [3, 5, 10];
const horizons = [5, 10, 20];
const versionPattern = /^d1-[a-f0-9]{32}$/;
const noModel = input => ({ ...input, status: 'NOT_TRAINED', upProbability: null, downProbability: null });

function settings(body = {}) {
    const symbol = normalizeSymbol(body?.symbol);
    const years = body.years ?? 3;
    const horizon = body.horizon ?? 10;
    const { version } = body;
    if (!yearsOptions.includes(years) || !horizons.includes(horizon)
        || (version !== undefined && (typeof version !== 'string' || !versionPattern.test(version)))) {
        throw invalid('Choose a supported period, horizon, and model version.');
    }
    return { symbol, years, horizon, ...(version ? { version } : {}) };
}

function decideResearch(prediction, rules, technical) {
    if (prediction.status !== 'APPROVED') return { signal: 'HOLD', reason: 'A current, validated direction probability is unavailable.' };
    if (rules?.status !== 'OK' || rules.data.results.some(rule => !['PASS', 'DISABLED'].includes(rule.overallResult))) {
        return { signal: 'HOLD', reason: 'An enabled rule failed, lacks evidence, or could not be evaluated.' };
    }
    const direction = prediction.upProbability >= 0.60 ? 'BUY' : prediction.upProbability <= 0.40 ? 'SELL' : 'HOLD';
    if (direction === 'HOLD') return { signal: 'HOLD', reason: 'The upward probability did not reach either decision threshold.' };
    if (technical?.status !== 'OK' || technical.data.signal !== direction || technical.data.asOf !== prediction.observationDate) {
        return { signal: 'HOLD', reason: 'The technical strategy did not confirm the model direction.' };
    }
    if (rules.data.results.some(rule => rule.overallResult === 'PASS' && rule.configuredAction !== direction)) {
        return { signal: 'HOLD', reason: 'A matched rule conflicts with the model and strategy.' };
    }
    return { signal: direction, reason: 'The validated probability and technical strategy agree, and all enabled rules support the direction.' };
}

function createDirectionRouter({ auth, client, historical, analyze, repository, trainers, now = Date.now }) {
    const router = express.Router();
    const preparing = new Set();
    router.use(auth);

    async function dataset(input) {
        const stamp = now();
        const start = new Date(stamp);
        start.setUTCFullYear(start.getUTCFullYear() - input.years);
        const data = await historical.get({
            symbol: input.symbol, from: exchangeDate(start.getTime()), to: exchangeDate(stamp - DAY)
        });
        const knownGaps = data.quality.missingDates;
        const usable = data.dataStatus === 'VALID' || (data.dataStatus === 'PARTIAL' && !data.quality.duplicateRows
            && data.quality.invalidRows === knownGaps.length && knownGaps.every(date => date < data.latestCandle));
        if (!usable || data.freshness === 'STALE' || data.currency !== 'INR') {
            throw new ServiceError(422, 'DIRECTION_HISTORY_REQUIRED',
                'A recent, complete daily Yahoo series with adjusted closing prices is required.');
        }
        const candles = data.candles.map(({ date, open, high, low, close, adjustedClose, volume }) =>
            ({ date, open, high, low, close, adjustedClose, volume }));
        return { ...input, candles, splitDates: data.splitDates, missingDates: knownGaps, priceBasis: data.priceBasis };
    }

    async function predict(user, input) {
        if (!input.version) {
            const { models } = await client.request(user, '/direction/models');
            const model = models.find(row => row.symbol === input.symbol && row.years === input.years && row.horizon === input.horizon);
            if (!model) return noModel(input);
            input = { ...input, version: model.modelVersion };
        }
        try {
            return await client.request(user, '/direction/analyze', await dataset(input));
        } catch (error) {
            if (error.code === 'DIRECTION_HISTORY_REQUIRED') {
                return { ...noModel(input), status: 'INSUFFICIENT_DATA', modelVersion: input.version };
            }
            throw error;
        }
    }

    router.get('/models', json(req => client.request(req.user, '/direction/models')));
    router.get('/models/:version', json(req => {
        if (!versionPattern.test(req.params.version)) throw invalid('Invalid direction model version.');
        return client.request(req.user, '/direction/models/' + req.params.version);
    }));
    router.get('/jobs', json(req => client.request(req.user, '/direction/jobs')));
    router.post('/train', json(async req => {
        const input = settings(req.body);
        if (!trainers.has(String(req.user))) {
            throw new ServiceError(403, 'ML_TRAINING_FORBIDDEN', 'Training is available to accounts configured as ML trainers.');
        }
        if (preparing.has(req.user) || preparing.size >= 2) {
            throw new ServiceError(503, 'ML_DATASET_BUSY', 'Direction dataset preparation is busy.');
        }
        preparing.add(req.user);
        try {
            return await client.request(req.user, '/direction/train', { ...await dataset(input), force: req.body.force === true });
        } finally {
            preparing.delete(req.user);
        }
    }, 202));
    router.post('/analyze', json(req => predict(req.user, settings(req.body))));
    router.post('/research', json(async req => {
        const input = settings(req.body);
        const [ml, analysis, saved] = await Promise.allSettled([
            predict(req.user, input),
            analyze(req.user, { symbol: input.symbol, period: req.body.period ?? '1y', strategy: req.body.strategy,
                fundamentals: req.body.fundamentals, previousFundamentals: req.body.previousFundamentals,
                include: ['rules', 'strategy'] }),
            repository.list(req.user)
        ]);
        const prediction = ml.status === 'fulfilled' ? ml.value : { ...noModel(input), status: 'UNAVAILABLE' };
        const details = analysis.value?.components;
        const backtests = (saved.value?.backtests ?? []).filter(row => row.symbol === input.symbol
            && row.strategyId === req.body.strategy?.id && row.status === 'COMPLETED').slice(0, 3)
            .map(row => ({ id: row.id, startDate: row.startDate, endDate: row.endDate, totalReturn: row.metrics?.totalReturnPercent }));
        return { ...decideResearch(prediction, details?.rules, details?.strategy), prediction,
            strategySignal: details?.strategy?.data?.signal ?? null, backtests,
            backtestEvidenceAvailable: saved.status === 'fulfilled' };
    }));
    return router;
}

module.exports = { createDirectionRouter, decideResearch };
