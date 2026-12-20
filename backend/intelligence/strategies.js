const { VERSION, finite, invalid, isRecord, normalizeSymbol, dateOnly, validCandle } = require('./contracts');
const { mean, sma, ema, emaSeries, rsi, macdSeries, bollinger, crossing } = require('./indicators');

const integer = (defaultValue, min = 2, max = 365) => ({ default: defaultValue, min, max, integer: true });
const decimal = (defaultValue, min, max) => ({ default: defaultValue, min, max, integer: false });
const pair = params => params.fast < params.slow;
const potential = signal => ({ BUY: 'POTENTIAL_BUY', SELL: 'POTENTIAL_SELL', HOLD: 'HOLD' })[signal];
const result = (values, signal, interpretation) => ({ values, signal, interpretation });

function crossoverDefinition(id, name, average, fast, slow) {
    return {
        id, name, category: 'Trend', indicators: [id === 'sma-crossover' ? 'SMA' : 'EMA'],
        description: 'Compare a faster moving average with a slower moving average.',
        parameters: { fast: integer(fast), slow: integer(slow) }, validate: pair,
        methodology: id === 'sma-crossover'
            ? 'SMA is the arithmetic mean of the last N closes.'
            : 'EMA starts at the first N-close SMA and updates by 2/(N+1) times the difference between the close and the previous EMA.',
        entry: 'BUY when the fast average crosses above the slow average.',
        exit: 'SELL when the fast average crosses below. HOLD without a fresh crossover.',
        advantages: 'Filters short-term price noise.',
        limitations: 'Moving averages lag price and can whipsaw in sideways markets.',
        minimum: p => p.slow + 1,
        calculate({ closes }, p) {
            const prior = closes.slice(0, -1);
            const fast = average(closes, p.fast);
            const slow = average(closes, p.slow);
            const signal = crossing(average(prior, p.fast), fast, average(prior, p.slow), slow);
            return result({ fast, slow }, signal, {
                BUY: 'The fast average crossed above the slow average.',
                SELL: 'The fast average crossed below the slow average.',
                HOLD: 'No fresh moving-average crossover.'
            }[signal]);
        }
    };
}

const definitions = [
    crossoverDefinition('sma-crossover', 'SMA Crossover', sma, 20, 50),
    crossoverDefinition('ema-crossover', 'EMA Crossover', ema, 12, 26),
    {
        id: 'rsi', name: 'RSI', category: 'Momentum', indicators: ['RSI'],
        description: 'Measure the balance of recent gains and losses.',
        parameters: { period: integer(14), oversold: decimal(30, 0, 100), overbought: decimal(70, 0, 100) },
        validate: p => p.oversold < p.overbought,
        methodology: 'RSI = 100 − 100/(1 + average gain/average loss). Seed each average with N changes, then use Wilder smoothing with weight 1/N. Flat prices give 50.',
        entry: 'Below oversold indicates POTENTIAL_BUY.',
        exit: 'Above overbought indicates POTENTIAL_SELL. HOLD inside the thresholds.',
        advantages: 'Uses a consistent 0–100 scale.',
        limitations: 'Extreme readings can persist during strong trends.',
        minimum: p => p.period + 1,
        calculate({ closes }, p) {
            const value = rsi(closes, p.period);
            if (value < p.oversold) return result({ rsi: value }, 'POTENTIAL_BUY', 'RSI is below the configured oversold threshold.');
            if (value > p.overbought) return result({ rsi: value }, 'POTENTIAL_SELL', 'RSI is above the configured overbought threshold.');
            return result({ rsi: value }, 'HOLD', 'RSI is within the configured thresholds.');
        }
    },
    {
        id: 'macd', name: 'MACD', category: 'Momentum', indicators: ['EMA', 'MACD'],
        description: 'Compare the MACD line with its smoothed signal line.',
        parameters: { fast: integer(12), slow: integer(26), signal: integer(9) }, validate: pair,
        methodology: 'MACD = fast EMA − slow EMA. Signal line = EMA of MACD. Histogram = MACD − signal line.',
        entry: 'BUY when MACD crosses above the signal line.',
        exit: 'SELL when MACD crosses below. HOLD without a fresh crossover.',
        advantages: 'Shows changes in momentum across two time scales.',
        limitations: 'Signals depend on the warm-up history and can lag reversals.',
        minimum: p => p.slow + p.signal,
        calculate({ closes }, p) {
            const lines = macdSeries(closes, p.fast, p.slow);
            const signals = emaSeries(lines, p.signal);
            const macd = lines.at(-1);
            const signalLine = signals.at(-1);
            const signal = crossing(lines.at(-2), macd, signals.at(-2), signalLine);
            return result({ macd, signalLine, histogram: macd - signalLine }, signal, {
                BUY: 'MACD crossed above its signal line.',
                SELL: 'MACD crossed below its signal line.',
                HOLD: 'No fresh MACD crossover.'
            }[signal]);
        }
    },
    {
        id: 'bollinger-bands', name: 'Bollinger Bands', category: 'Volatility', indicators: ['SMA', 'Standard deviation'],
        description: 'Measure where the close sits relative to a rolling volatility envelope.',
        parameters: { period: integer(20), deviations: decimal(2, 0.1, 10) },
        methodology: 'The center is the N-close SMA. Add and subtract K population standard deviations of those closes.',
        entry: 'A close below the lower band indicates POTENTIAL_BUY in a mean-reversion setup.',
        exit: 'A close above the upper band indicates POTENTIAL_SELL. HOLD inside the bands.',
        advantages: 'The band width adapts to recent volatility.',
        limitations: 'A band break can continue in a trending market.',
        minimum: p => p.period,
        calculate({ closes, close }, p) {
            const values = bollinger(closes, p.period, p.deviations);
            if (close < values.lower) return result(values, 'POTENTIAL_BUY', 'The close is below the lower band.');
            if (close > values.upper) return result(values, 'POTENTIAL_SELL', 'The close is above the upper band.');
            return result(values, 'HOLD', 'The close is within the bands.');
        }
    },
    {
        id: 'fibonacci-retracement', name: 'Fibonacci Retracement', category: 'Price levels', indicators: ['Range high', 'Range low'],
        description: 'Calculate retracement levels for the recent price range.',
        parameters: { lookback: integer(60) },
        methodology: 'Find the highest high and lowest low in the lookback. Measure 23.6%, 38.2%, 50%, 61.8%, and 78.6% of the range from the later extreme toward the earlier extreme. Ties use the latest occurrence.',
        entry: 'Inspect the levels for an entry setup.',
        exit: 'HOLD. Levels alone do not trigger orders or exits.',
        advantages: 'Shows reference prices within a defined range.',
        limitations: 'The chosen lookback determines the extremes and levels.',
        minimum: p => p.lookback,
        calculate({ candles }, p) {
            const window = candles.slice(-p.lookback);
            const high = Math.max(...window.map(row => row.high));
            const low = Math.min(...window.map(row => row.low));
            const highIndex = window.findLastIndex(row => row.high === high);
            const lowIndex = window.findLastIndex(row => row.low === low);
            const direction = highIndex === lowIndex ? 'UNRESOLVED' : highIndex > lowIndex ? 'UP' : 'DOWN';
            const retracements = (start, end) => Object.fromEntries(
                [23.6, 38.2, 50, 61.8, 78.6].map(percent => [`${percent}%`, start + (end - start) * percent / 100])
            );
            const fromHigh = retracements(high, low);
            const fromLow = retracements(low, high);
            const levels = direction === 'UP' ? fromHigh : direction === 'DOWN' || high === low ? fromLow : { fromHigh, fromLow };
            return result({ high, low, direction, levels }, 'HOLD', direction === 'UNRESOLVED'
                ? 'The extremes do not establish a direction at daily resolution.'
                : 'Retracement levels mark reference prices for the selected range.');
        }
    },
    {
        id: 'momentum', name: 'Momentum Strategy', category: 'Momentum', indicators: ['Rate of change'],
        description: 'Measure percentage change over a configurable number of candles.',
        parameters: { period: integer(10, 1), threshold: decimal(0, 0, 100) },
        methodology: 'Momentum = 100 × (latest close / close N sessions ago − 1).',
        entry: 'BUY when momentum exceeds the positive threshold.',
        exit: 'SELL when momentum is below the negative threshold. HOLD inside the thresholds.',
        advantages: 'Shows the magnitude and direction of recent price change.',
        limitations: 'Past momentum can reverse abruptly.',
        minimum: p => p.period + 1,
        calculate({ closes, close }, p) {
            const momentum = 100 * (close / closes.at(-p.period - 1) - 1);
            const signal = momentum > p.threshold ? 'BUY' : momentum < -p.threshold ? 'SELL' : 'HOLD';
            return result({ momentum }, signal, {
                BUY: 'Momentum exceeds the positive threshold.',
                SELL: 'Momentum is below the negative threshold.',
                HOLD: 'Momentum is within the thresholds.'
            }[signal]);
        }
    },
    {
        id: 'volume-breakout', name: 'Volume Breakout', category: 'Volume', indicators: ['Range high', 'Range low', 'Volume SMA'],
        description: 'Look for a range break confirmed by unusually high volume.',
        parameters: { lookback: integer(20), multiplier: decimal(1.5, 1, 10) },
        methodology: 'Compare the latest close with the prior N highs and lows. Latest volume must reach K times the mean of prior N volumes, with a positive baseline.',
        entry: 'BUY on a close above the prior high with volume confirmation.',
        exit: 'SELL on a close below the prior low with volume confirmation. HOLD otherwise.',
        advantages: 'Requires both price and volume confirmation.',
        limitations: 'Thinly traded stocks can have unreliable volume baselines.',
        minimum: p => p.lookback + 1,
        calculate({ candles, close }, p) {
            const prior = candles.slice(-p.lookback - 1, -1);
            const high = Math.max(...prior.map(row => row.high));
            const low = Math.min(...prior.map(row => row.low));
            const volume = candles.at(-1).volume;
            const averageVolume = mean(prior.map(row => row.volume));
            const ratio = averageVolume > 0 ? volume / averageVolume : null;
            const confirmed = ratio !== null && ratio >= p.multiplier;
            const signal = confirmed && close > high ? 'BUY' : confirmed && close < low ? 'SELL' : 'HOLD';
            const explanation = signal === 'BUY' ? 'Price cleared the prior high with volume confirmation.'
                : signal === 'SELL' ? 'Price fell below the prior low with volume confirmation.'
                    : averageVolume === 0 ? 'The prior volume baseline is zero.' : 'No volume-confirmed breakout.';
            return result({ high, low, volume, averageVolume, ratio }, signal, explanation);
        }
    },
    {
        id: 'price-vs-moving-average', name: 'Price vs Moving Average', category: 'Trend', indicators: ['SMA'],
        description: 'Compare the current close with intermediate and long-term moving averages.',
        parameters: { fast: integer(50), slow: integer(200) }, validate: pair,
        methodology: 'Calculate both N-close arithmetic means and compare the latest close to both.',
        entry: 'BUY when the close is above both averages.',
        exit: 'SELL when the close is below both. HOLD when readings are mixed or equal.',
        advantages: 'Requires agreement across two time horizons.',
        limitations: 'Both averages lag fast price changes.',
        minimum: p => p.slow,
        calculate({ closes, close }, p) {
            const fast = sma(closes, p.fast);
            const slow = sma(closes, p.slow);
            const signal = close > Math.max(fast, slow) ? 'BUY' : close < Math.min(fast, slow) ? 'SELL' : 'HOLD';
            return result({ close, fast, slow }, signal, {
                BUY: 'The close is above both moving averages.',
                SELL: 'The close is below both moving averages.',
                HOLD: 'The close is between or equal to the moving averages.'
            }[signal]);
        }
    },
    {
        id: 'support-resistance', name: 'Support and Resistance', category: 'Price levels', indicators: ['Swing highs', 'Swing lows'],
        description: 'Find the latest swing support and resistance confirmed before the latest candle.',
        parameters: { lookback: integer(60, 3), neighbors: integer(2, 1, 20) },
        validate: p => p.lookback >= 2 * p.neighbors + 1,
        methodology: 'A swing must be strictly above or below N neighbors on each side. Search the previous lookback candles for the latest confirmed swing of each type.',
        entry: 'A close crossing above resistance indicates POTENTIAL_BUY.',
        exit: 'A close crossing below support indicates POTENTIAL_SELL. HOLD without a fresh break.',
        advantages: 'Uses observable recent turning points.',
        limitations: 'Confirmation takes N candles and the selected window may contain no confirmed swing.',
        minimum: p => p.lookback + 1,
        calculate({ candles, closes, close }, p) {
            const prior = candles.slice(-p.lookback - 1, -1);
            let resistance = null;
            let support = null;
            for (let i = p.neighbors; i < prior.length - p.neighbors; i++) {
                const middle = prior[i];
                const around = prior.slice(i - p.neighbors, i).concat(prior.slice(i + 1, i + p.neighbors + 1));
                if (around.every(row => row.high < middle.high)) resistance = middle.high;
                if (around.every(row => row.low > middle.low)) support = middle.low;
            }
            const previous = closes.at(-2);
            let signal = 'HOLD';
            if (resistance !== null && previous <= resistance && close > resistance) signal = 'BUY';
            if (support !== null && previous >= support && close < support) signal = 'SELL';
            return result({ support, resistance }, potential(signal), {
                BUY: 'The close crossed above confirmed swing resistance.',
                SELL: 'The close crossed below confirmed swing support.',
                HOLD: 'No fresh break of an available confirmed swing level.'
            }[signal]);
        }
    }
];

const byId = new Map(definitions.map(strategy => [strategy.id, strategy]));
const defaultParameters = strategy => Object.fromEntries(Object.entries(strategy.parameters).map(([key, spec]) => [key, spec.default]));

function listStrategies() {
    return structuredClone(definitions.map(({ calculate, validate, minimum, ...strategy }) => ({
        ...strategy, defaultParameters: defaultParameters(strategy), minimumCandles: minimum(defaultParameters(strategy))
    })));
}

function configureStrategy(id, supplied = {}) {
    const strategy = byId.get(id);
    if (!strategy) throw invalid('Choose a strategy from the library.');
    if (!isRecord(supplied)) throw invalid('Strategy parameters must be an object.');
    const parameters = defaultParameters(strategy);
    for (const [key, value] of Object.entries(supplied)) {
        const spec = Object.hasOwn(strategy.parameters, key) ? strategy.parameters[key] : null;
        if (!spec || !finite(value) || value < spec.min || value > spec.max || (spec.integer && !Number.isInteger(value))) {
            throw invalid(`Invalid strategy parameter: ${key}.`);
        }
        parameters[key] = value;
    }
    if (strategy.validate && !strategy.validate(parameters)) {
        throw invalid('Strategy parameters are inconsistent. Check the period or threshold ordering.');
    }
    return { strategy, parameters };
}

function executeStrategy({ symbol, strategy: id, parameters: supplied, candles, asOf }) {
    const normalizedSymbol = normalizeSymbol(symbol);
    const { strategy, parameters } = configureStrategy(id, supplied);
    if (!Array.isArray(candles) || candles.length > 2000 || candles.some(candle => !validCandle(candle) || candle.low < 0.0001 || candle.high > 1_000_000_000)) {
        throw invalid('Supply up to 2,000 complete daily OHLCV candles.');
    }
    if (asOf !== undefined && !dateOnly(asOf)) throw invalid('asOf must be a calendar date.');
    const sorted = candles.filter(candle => asOf === undefined || candle.date <= asOf)
        .sort((a, b) => a.date.localeCompare(b.date));
    if (sorted.some((candle, index) => candle.date === sorted[index - 1]?.date)) {
        throw invalid('Duplicate candle dates are not allowed.');
    }

    const required = strategy.minimum(parameters);
    const base = {
        contractVersion: VERSION, symbol: normalizedSymbol, strategyId: id, strategy: strategy.name, parameters,
        candlesUsed: sorted.length, requiredCandles: required, asOf: sorted.at(-1)?.date ?? null
    };
    if (sorted.length < required) {
        return {
            ...base, values: {}, signal: 'INSUFFICIENT_DATA', dataStatus: 'INSUFFICIENT_DATA',
            interpretation: `This configuration needs ${required} candles. Received ${sorted.length}.`
        };
    }
    const closes = sorted.map(candle => candle.close);
    const calculated = strategy.calculate({ candles: sorted, closes, close: closes.at(-1) }, parameters);
    if (Object.values(calculated.values).some(value => typeof value === 'number' && !finite(value))) {
        throw invalid('Candle magnitudes are outside the supported calculation range.');
    }
    return { ...base, ...calculated, dataStatus: 'VALID' };
}

module.exports = { listStrategies, configureStrategy, executeStrategy };
