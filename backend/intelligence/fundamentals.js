const { finite, withTimeout } = require('./contracts');

function mapFundamentals(summary) {
    const { summaryDetail = {}, defaultKeyStatistics = {}, financialData = {} } = summary;
    const number = value => finite(value) ? value : null;
    const scaled = (value, factor) => finite(value) ? number(value * factor) : null;
    return {
        PE: number(summaryDetail.trailingPE),
        PB: number(defaultKeyStatistics.priceToBook),
        EPS: number(defaultKeyStatistics.trailingEps),
        ROE: scaled(financialData.returnOnEquity, 100),
        REVENUE_GROWTH: scaled(financialData.revenueGrowth, 100),
        DEBT_TO_EQUITY: scaled(financialData.debtToEquity, 0.01)
    };
}

function createFundamentalsProvider(quoteSummary) {
    return {
        async get(symbol) {
            const result = await withTimeout(signal => quoteSummary(symbol, {
                modules: ['summaryDetail', 'defaultKeyStatistics', 'financialData']
            }, signal), 5000);
            return mapFundamentals(result);
        }
    };
}

module.exports = { createFundamentalsProvider, mapFundamentals };
