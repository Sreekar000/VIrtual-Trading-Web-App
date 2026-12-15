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

const historical = createHistoricalService({ chart: market.chart, persistence: persistentHistory(HistoricalCache) });
const rules = createRulesService(IntelligenceRule);
const router = createIntelligenceRouter({
    auth, historical, strategy, rules,
    fundamentals: createFundamentalsProvider(market.quoteSummary)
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
router.use('/ml', createMlRouter({ auth, client, repository, historical, strategy, rules, technicalFeatures, trainers }));
module.exports = router;
