const market = require('../market/yahoo');
const HistoricalCache = require('../models/HistoricalCache');
const { persistentHistory } = require('./historicalCache');
const auth = require('../middleware/auth');
const IntelligenceRule = require('../models/IntelligenceRule');
const { createHistoricalService } = require('./historical');
const strategy = require('./strategies');
const { createRulesService } = require('./rules');
const { createFundamentalsProvider } = require('./fundamentals');
const { createIntelligenceRouter } = require('./routes');
const { technicalFeatures } = require('./indicators');
const { createBacktestingService } = require('../backtesting/service');
const { createRepository } = require('../backtesting/repository');
const { createBacktestRouter } = require('../backtesting/routes');
const backtestModels = require('../models/Backtest');
const { createMlClient } = require('../ml/client');
const { createMlRouter } = require('../ml/routes');
const { createDirectionRouter } = require('../ml/direction');
const { createUnifiedRouter } = require('./unified/routes');
const { createAnalysis } = require('./analysis');

const historical = createHistoricalService({ chart: market.chart, persistence: persistentHistory(HistoricalCache) });
const rules = createRulesService(IntelligenceRule);
const fundamentals = createFundamentalsProvider(market);
const router = createIntelligenceRouter({
    auth, historical, strategy, rules,
    fundamentals
});

const repository = createRepository(backtestModels);
const service = createBacktestingService({
    historical, rules, repository, getTechnicalFeatures: technicalFeatures,
    strategies: {
        configure(id, supplied) {
            const { strategy: definition, parameters } = strategy.configureStrategy(id, supplied);
            return { name: definition.name, parameters };
        },
        execute: strategy.executeStrategy
    }
});
router.use('/backtests', createBacktestRouter({ auth, service, repository }));
const client = createMlClient({ url: process.env.ML_SERVICE_URL, token: process.env.ML_SERVICE_TOKEN });
const trainers = new Set((process.env.ML_TRAINER_USER_IDS ?? '').split(',').map(value => value.trim()).filter(Boolean));
router.use('/unified', createUnifiedRouter({ auth, trendHistory: historical, strategy, trainers,
    history: createHistoricalService({ chart: market.chart, maxDays: 3660, timeoutMs: 5000 }),
    client: createMlClient({ url: process.env.ML_SERVICE_URL, token: process.env.ML_SERVICE_TOKEN, timeoutMs: 25000 }) }));
router.use('/ml/direction', createDirectionRouter({ auth, client, repository, trainers,
    historical: createHistoricalService({ chart: market.chart, adjusted: true, timeoutMs: 4500 }),
    analyze: createAnalysis({ historical, rules, strategy, fundamentals }) }));
router.use('/ml', createMlRouter({ auth, client, repository, historical, strategy, rules, technicalFeatures, trainers }));
module.exports = router;
