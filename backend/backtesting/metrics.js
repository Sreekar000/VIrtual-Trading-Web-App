const { rupees } = require('./configuration');
const percent = (part, whole) => whole === 0n ? 0 : 100 * Number(part) / Number(whole);
const mean = list => list.length ? list.reduce((sum, value) => sum + value, 0) / list.length : null;

function performance(initialCash, finalCash, trades, equity, exposureSessions, count) {
    const wins = trades.filter(trade => trade.netPnLPaise > 0n);
    const losses = trades.filter(trade => trade.netPnLPaise < 0n);
    const sum = list => list.reduce((total, trade) => total + trade.netPnLPaise, 0n);
    const grossProfit = sum(wins);
    const grossLoss = -sum(losses);
    return {
        initialCapital: rupees(initialCash),
        finalCapital: rupees(finalCash),
        netPnL: rupees(finalCash - initialCash),
        totalReturnPercent: percent(finalCash - initialCash, initialCash),
        totalTrades: trades.length,
        winningTrades: wins.length,
        losingTrades: losses.length,
        breakevenTrades: trades.length - wins.length - losses.length,
        winRatePercent: trades.length ? 100 * wins.length / trades.length : null,
        grossProfit: rupees(grossProfit),
        grossLoss: rupees(grossLoss),
        profitFactor: grossLoss === 0n ? null : Number(grossProfit) / Number(grossLoss),
        averageWinningTrade: mean(wins.map(trade => rupees(trade.netPnLPaise))),
        averageLosingTrade: mean(losses.map(trade => rupees(trade.netPnLPaise))),
        largestWinningTrade: wins.length ? Math.max(...wins.map(trade => rupees(trade.netPnLPaise))) : null,
        largestLosingTrade: losses.length ? Math.min(...losses.map(trade => rupees(trade.netPnLPaise))) : null,
        averageReturnPerTradePercent: mean(trades.map(trade => trade.returnPercent)),
        averageHoldingDays: mean(trades.map(trade => trade.holdingDays)),
        maximumDrawdownPercent: Math.max(0, ...equity.map(point => point.drawdown)),
        exposurePercent: count ? 100 * exposureSessions / count : 0
    };
}

module.exports = { performance, percent };
