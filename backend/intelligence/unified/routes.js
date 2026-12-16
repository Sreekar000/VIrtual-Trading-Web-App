const express = require('express');
const { DAY, ServiceError, exchangeDate } = require('../contracts');
const { json } = require('../../ml/routes');
const { describeTrend } = require('./trend');
const { scope, observations, buildLabels } = require('./study');

function datedWindow(history, date, before, after) {
    const index = history.findIndex(row => row.date === date);
    return index < 0 ? [] : history.slice(Math.max(0, index - before), index + after + 1)
        .filter(row => row.segment === history[index].segment);
}

function createUnifiedRouter({ auth, trendHistory, history, client, strategy, trainers, now = Date.now }) {
    const router = express.Router();
    router.use(auth);
    const recent = new Map();

    async function prepare(input) {
        const today = now();
        const to = exchangeDate(today - DAY);
        const key = [input.symbol, input.years, to].join(':');
        const saved = recent.get(key);
        if (saved && (!saved.ready || saved.expires > today)) return saved;
        const active = [...recent.values()].filter(entry => !entry.ready || entry.preparing).length;
        if (active >= 3) throw new ServiceError(503, 'INTELLIGENCE_BUSY', 'Historical preparation is busy. Try again shortly.');
        const from = new Date(today);
        from.setUTCFullYear(from.getUTCFullYear() - input.years);
        const entry = { ready: false, expires: today + 300_000 };
        entry.promise = (async () => {
            const source = await history.get({ symbol: input.symbol, from: exchangeDate(from.getTime()), to });
            if (source.dataStatus === 'NO_DATA' || source.freshness === 'STALE' || source.quality.duplicateRows
                    || source.quality.invalidRows !== source.quality.missingDates.length
                    || source.quality.missingDates.some(date => date >= source.latestCandle)
                    || source.currency !== 'INR') {
                throw new ServiceError(422, 'UNIFIED_HISTORY_REQUIRED', 'A recent INR daily series with identifiable gaps is required.');
            }
            const { rows, data } = await observations(source);
            return { rows, request: { ...input, observations: data } };
        })().then(value => {
            entry.ready = true;
            return value;
        }).catch(error => {
            recent.delete(key);
            throw error;
        });
        recent.delete(key);
        if (recent.size >= 8) {
            const expired = [...recent].find(([, value]) => value.ready && !value.preparing);
            if (expired) recent.delete(expired[0]);
        }
        recent.set(key, entry);
        return entry;
    }

    async function labels(input) {
        const entry = await prepare(input);
        const { rows, request } = await entry.promise;
        if (!entry.labels) {
            if ([...recent.values()].some(value => value.preparing)) {
                throw new ServiceError(503, 'UNIFIED_LABELS_BUSY', 'Strategy evaluation is preparing another stock.');
            }
            entry.preparing = true;
            entry.labels = buildLabels(input.symbol, rows, request.observations, strategy).catch(error => {
                entry.labels = null;
                throw error;
            }).finally(() => { entry.preparing = false; });
        }
        return { ...request, ...await entry.labels };
    }

    router.get('/trend/:symbol', json(async req => describeTrend(await trendHistory.get({
        symbol: req.params.symbol, period: '2y'
    }))));
    router.post('/patterns', json(async req => {
        const { rows, request } = await (await prepare(scope(req.body))).promise;
        const result = await client.request(req.user, '/unified/patterns', request);
        return { ...result, matches: result.matches?.map(match => ({
            ...match, candles: datedWindow(rows, match.date, 15, 21)
        })) };
    }));
    router.post('/regimes', json(async req => {
        const { rows, request } = await (await prepare(scope(req.body))).promise;
        const result = await client.request(req.user, '/unified/regimes', request);
        return { ...result, candles: rows.slice(-252) };
    }));
    router.post('/rank', json(async req => client.request(req.user, '/unified/rank', await labels(scope(req.body)))));
    router.get('/jobs', json(req => client.request(req.user, '/unified/jobs')));
    router.post('/train', json(async req => {
        if (!trainers.has(String(req.user))) throw new ServiceError(403, 'ML_TRAINING_FORBIDDEN', 'This account cannot train ML models.');
        return client.request(req.user, '/unified/train', { ...await labels(scope(req.body)), force: req.body?.force === true });
    }, 202));
    return router;
}

module.exports = { createUnifiedRouter };
