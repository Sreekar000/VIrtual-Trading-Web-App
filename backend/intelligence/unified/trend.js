const { mean, sma, ema, rsi, macdSeries, bollinger } = require('../indicators');

const windows = [
    ['1D', 1, 5, 7, 5], ['1W', 5, 10, 10, 10], ['1M', 21, 21, 14, 21], ['1Y', 252, 200, 30, 63]
];
const weights = { trend: 30, momentum: 25, returns: 20, volume: 15, structure: 10 };
const limit = value => Math.max(-1, Math.min(1, value));
const finite = Number.isFinite;
const divide = (value, base) => finite(value) && base > 0 ? value / base : null;
const change = (value, base) => finite(value) && base > 0 ? value / base - 1 : null;
const signed = (value, scale) => finite(value) && scale > 0 ? limit(value / scale) : null;
const percent = value => value === null ? null : value * 100;
const classify = score => score < 20 ? 'Strongly bearish' : score < 40 ? 'Bearish'
    : score <= 60 ? 'Neutral' : score <= 80 ? 'Bullish' : 'Strongly bullish';

function trueRange(rows, size) {
    if (rows.length <= size) return null;
    const recent = rows.slice(-size - 1);
    return mean(recent.slice(1).map((bar, index) => Math.max(bar.high - bar.low,
        Math.abs(bar.high - recent[index].close), Math.abs(bar.low - recent[index].close))));
}

function inputs(rows) {
    const closes = rows.map(row => row.close);
    const close = closes.at(-1);
    const recent = closes.slice(-21);
    const returns = recent.slice(1).map((value, i) => value / recent[i] - 1);
    const volatility = returns.length === 20 ? Math.sqrt(mean(returns.map(value => (value - mean(returns)) ** 2))) : null;
    const atr = trueRange(rows, 14);
    const atrPct = divide(atr, close);
    const history = closes.length >= 20 ? bollinger(closes, 20, 2) : null;
    const peak = closes.length >= 63 ? Math.max(...closes.slice(-63)) : null;
    return {
        closes, close, volatility, atrPct, drawdown: change(close, peak),
        relativeVolume: rows.length > 20 ? divide(rows.at(-1).volume, mean(rows.slice(-21, -1).map(row => row.volume))) : null,
        width: history ? divide(history.upper - history.lower, history.middle) : null
    };
}

function periods(rows, common = inputs(rows)) {
    const { closes, close, volatility } = common;
    return windows.map(([period, sessions, average, oscillator, structureWindow]) => {
        const fast = Math.max(3, Math.round(average / 2));
        const slow = average + 5;
        const moving = sma(closes, average);
        const exponential = ema(closes, average);
        const index = rsi(closes, oscillator);
        const macd = macdSeries(closes, fast, slow).at(-1) ?? null;
        const atr = trueRange(rows, oscillator);
        const atrFraction = divide(atr, close);
        const realised = change(close, closes.at(-sessions - 1));
        const momentum = change(close, closes.at(-average - 1));
        const previous = rows.slice(-2 * structureWindow, -structureWindow);
        const recent = rows.slice(-structureWindow);
        const volume = recent.length === structureWindow && previous.length === structureWindow
            ? divide(mean(recent.map(row => row.volume)), mean(previous.map(row => row.volume))) : null;
        const levels = closes.length > structureWindow ? closes.slice(-structureWindow - 1, -1) : [];
        const low = levels.length ? Math.min(...levels) : null;
        const high = levels.length ? Math.max(...levels) : null;
        const structure = low === null ? null : high === low ? Math.sign(close - low) : limit(2 * (close - low) / (high - low) - 1);
        const singleScale = Math.max(0.004, (atrFraction ?? 0) * 2);
        const returnScale = Math.max(0.006, (volatility ?? atrFraction ?? 0.014) * Math.sqrt(sessions) * 2.5);
        const categories = {
            trend: [['Close vs SMA', signed(change(close, moving), singleScale * 2)],
                ['Close vs EMA', signed(change(close, exponential), singleScale * 2)]],
            momentum: [['RSI', signed(index === null ? null : index - 50, 25)],
                ['MACD', signed(divide(macd, close), singleScale)],
                ['Momentum', signed(momentum, returnScale)]],
            returns: [['Horizon return', signed(realised, returnScale)]],
            volume: [['Directional participation', volume === null || realised === null ? null
                : Math.sign(realised) * limit(Math.max(0, volume - 1))]],
            structure: [['Close in prior range', structure]]
        };
        let weight = 0;
        let score = 0;
        const contributions = Object.entries(categories).flatMap(([category, items]) => items.map(([label, input]) => {
            const points = weights[category] / items.length;
            if (input !== null) {
                weight += points;
                score += points * input;
            }
            return { category, label, weight: points, direction: input, contribution: input === null ? null : points * input };
        }));
        const value = realised !== null && weight >= 70 ? 50 + 50 * score / weight : null;
        return { period, sessions, score: value, classification: value === null ? 'Insufficient history' : classify(value),
            coverage: weight, returnPercent: percent(realised), contributions,
            indicators: { SMA: moving, EMA: exponential, RSI: index, MACD: macd, Momentum: percent(momentum),
                ATR: atr, 'Relative volume': volume, 'Prior range low': low, 'Prior range high': high } };
    });
}

const names = ['return1', 'return5', 'return21', 'return63', 'rsi14', 'macd12_26', 'sma20_distance',
    'sma50_distance', 'volatility20', 'atr14', 'relative_volume20', 'bollinger_width', 'drawdown63',
    'market_structure', 'trend1d', 'trend1w', 'trend1m', 'trend1y'];

function vector(rows) {
    if (rows.length < 64) return null;
    const common = inputs(rows);
    const { closes, close, volatility, atrPct, relativeVolume, width, drawdown } = common;
    const horizon = periods(rows, common);
    const values = [
        ...[1, 5, 21, 63].map(sessions => change(close, closes.at(-sessions - 1))),
        rsi(closes, 14) / 100, divide(macdSeries(closes, 12, 26).at(-1), close),
        change(close, sma(closes, 20)), change(close, sma(closes, 50)), volatility, atrPct,
        relativeVolume, width, drawdown, horizon[2].contributions.at(-1).direction,
        ...horizon.map(item => item.score === null ? null : item.score / 100)
    ];
    return values.slice(0, -1).every(finite) ? values : null;
}

function segments(history) {
    const boundaries = [...new Set([...(history.splitDates ?? []), ...(history.quality?.missingDates ?? [])])].sort();
    let segment = 0;
    let index = 0;
    return history.candles.map((row, i) => {
        let restart = i > 0 && Date.parse(row.date) - Date.parse(history.candles[i - 1].date) > 7 * 86400000;
        while (boundaries[index] <= row.date) {
            restart ||= i > 0;
            index++;
        }
        if (restart) segment++;
        return { ...row, segment };
    });
}

function describeTrend(history) {
    const rows = segments(history);
    const current = rows.filter(row => row.segment === rows.at(-1)?.segment).slice(-310);
    const metrics = periods(current);
    const [short, long] = [metrics[1], metrics[3]];
    return { symbol: history.symbol, asOf: rows.at(-1)?.date ?? null, freshness: history.freshness,
        periods: metrics, comparison: short.score === null || long.score === null ? null : short.classification === long.classification
            ? `1W and 1Y agree: ${short.classification.toLowerCase()}.`
            : `1W is ${short.classification.toLowerCase()} and 1Y is ${long.classification.toLowerCase()}.`,
        warnings: [...(history.dataStatus === 'PARTIAL' ? ['Reported invalid candles or duplicates affect coverage.'] : []),
            ...(history.freshness !== 'COVERED' ? ['The latest exchange session could not be confirmed.'] : []),
            ...(current.length < 253 ? ['The current uninterrupted segment has fewer than 253 closes.'] : [])] };
}

module.exports = { describeTrend, names, periods, segments, vector };
