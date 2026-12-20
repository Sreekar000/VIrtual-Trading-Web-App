function mean(values) {
    return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function sma(values, period) {
    return values.length >= period ? mean(values.slice(-period)) : null;
}

function emaSeries(values, period) {
    if (values.length < period) return [];
    const alpha = 2 / (period + 1);
    let average = mean(values.slice(0, period));
    return [average, ...values.slice(period).map(value => {
        average += alpha * (value - average);
        return average;
    })];
}

const ema = (values, period) => emaSeries(values, period).at(-1) ?? null;

function rsi(values, period) {
    if (values.length <= period) return null;
    const changes = values.slice(1).map((value, index) => value - values[index]);
    const seed = changes.slice(0, period);
    let gain = mean(seed.map(change => Math.max(change, 0)));
    let loss = mean(seed.map(change => Math.max(-change, 0)));
    for (const change of changes.slice(period)) {
        gain = (gain * (period - 1) + Math.max(change, 0)) / period;
        loss = (loss * (period - 1) + Math.max(-change, 0)) / period;
    }
    if (loss === 0) return gain === 0 ? 50 : 100;
    return 100 - 100 / (1 + gain / loss);
}

function macdSeries(values, fast, slow) {
    const fastValues = emaSeries(values, fast).slice(slow - fast);
    return emaSeries(values, slow).map((value, index) => fastValues[index] - value);
}

function bollinger(values, period, deviations) {
    const window = values.slice(-period);
    const middle = mean(window);
    const deviation = Math.sqrt(mean(window.map(value => (value - middle) ** 2)));
    return { upper: middle + deviations * deviation, middle, lower: middle - deviations * deviation };
}

function crossing(previous, current, previousReference, reference) {
    if (previous <= previousReference && current > reference) return 'BUY';
    if (previous >= previousReference && current < reference) return 'SELL';
    return 'HOLD';
}

function technicalFeatures(candles) {
    function at(rows) {
        const closes = rows.map(row => row.close);
        const current = closes.at(-1);
        const previous = closes.at(-2);
        return {
            RSI: rsi(closes, 14),
            SMA: sma(closes, 20),
            EMA: ema(closes, 12),
            MACD: macdSeries(closes, 12, 26).at(-1) ?? null,
            VOLUME: rows.at(-1)?.volume ?? null,
            DAILY_CHANGE: previous === undefined ? null : 100 * (current / previous - 1)
        };
    }
    return { current: at(candles), previous: at(candles.slice(0, -1)) };
}

module.exports = { mean, sma, ema, emaSeries, rsi, macdSeries, bollinger, crossing, technicalFeatures };
