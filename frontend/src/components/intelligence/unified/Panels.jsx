import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import PriceChart from '../../stocks/PriceChart';
import { buttonClass } from '../shared';

const numbers = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const counts = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const signedNumbers = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2, signDisplay: 'exceptZero' });
const number = value => Number.isFinite(value) ? numbers.format(value) : 'Unavailable';
const whole = value => Number.isFinite(value) ? counts.format(value) : 'Unavailable';
const percent = value => Number.isFinite(value) ? `${numbers.format(value)}%` : 'Unavailable';
const signedPercent = value => Number.isFinite(value) ? `${signedNumbers.format(value)}%` : 'Unavailable';
const share = value => Number.isFinite(value) ? percent(value * 100) : 'Unavailable';
const featureName = key => key.replaceAll('_', ' ');
const evidenceClass = 'min-w-0 rounded-lg border border-border px-3 py-2';
const summaryClass = 'cursor-pointer py-1 text-sm font-semibold';
const selectedClass = `${buttonClass} aria-pressed:border-primary aria-pressed:bg-primary/10`;
const periods = { '1D': 'Day', '1W': 'Week', '1M': 'Month', '1Y': 'Year' };
const plainTrend = {
    'Strongly bearish': 'Strongly downward', Bearish: 'Downward', Neutral: 'Mixed',
    Bullish: 'Upward', 'Strongly bullish': 'Strongly upward'
};
const indicators = {
    SMA: 'Simple moving average', EMA: 'Exponential moving average', RSI: 'Momentum index (RSI)',
    MACD: 'Gap between moving averages (MACD)', Momentum: 'Momentum return', ATR: 'Typical price range (ATR)',
    'Relative volume': 'Trading volume vs usual', 'Prior range low': 'Previous low', 'Prior range high': 'Previous high'
};
const benchmarkName = {
    historicalAverage: 'Historical average', regimeAverage: 'Average in similar markets', fixedSma: 'Moving-average strategy',
    cash: 'Cash', buyHold: 'Buy and hold'
};
const outcomes = [
    ['positive', 'Rose', 'bg-emerald-600'],
    ['neutral', 'Held steady', 'bg-slate-500'],
    ['negative', 'Fell', 'bg-rose-600']
];
const patternFeatures = {
    return1: '1-session return', return5: '5-session return', return21: '21-session return', return63: '63-session return',
    rsi14: 'Momentum index (RSI)', macd12_26: 'Moving average gap as share of price',
    sma20_distance: 'Distance from 20-session average', sma50_distance: 'Distance from 50-session average',
    volatility20: 'Daily price volatility', atr14: 'Typical price range as share of price', relative_volume20: 'Trading volume vs usual',
    bollinger_width: 'Bollinger Band width', drawdown63: 'Decline from the 63-session high',
    market_structure: 'Position in the prior range', trend1d: 'Day trend score', trend1w: 'Week trend score',
    trend1m: 'Month trend score'
};

function trendLabel(reading) {
    return plainTrend[reading.classification] ?? reading.classification;
}

function formatIndicator(key, value) {
    if (!Number.isFinite(value)) return 'Unavailable';
    if (key === 'Momentum') return signedPercent(value);
    if (key === 'Relative volume') return `${number(value)}×`;
    if (key === 'RSI') return number(value);
    return `₹${number(value)}`;
}

function formatPatternValue(key, value) {
    if (!Number.isFinite(value)) return 'Unavailable';
    if (key === 'relative_volume20') return `${number(value)}×`;
    if (key === 'rsi14' || key.startsWith('trend')) return whole(value * 100);
    if (key === 'market_structure') return number(value);
    return percent(value * 100);
}

export function Trend({ data }) {
    const [chosen, choose] = useState('1D');
    const selected = data.periods.find(item => item.period === chosen);
    const week = data.periods.find(item => item.period === '1W');
    const year = data.periods.find(item => item.period === '1Y');
    const compare = [week, year].every(item => Number.isFinite(item?.score));
    return <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {data.periods.map(item => {
                const { score } = item;
                const color = score < 40 ? '#e26b86' : score > 60 ? '#219b7d' : '#c88126';
                return <button type="button" key={item.period} aria-pressed={chosen === item.period}
                    onClick={() => choose(item.period)} className={`${selectedClass} flex min-w-0 flex-col gap-1 p-3 text-left`}>
                    <span className="font-bold">{periods[item.period]}</span>
                    <span className="text-xs font-normal text-foreground/70">{item.sessions} {item.sessions === 1 ? 'session' : 'sessions'}</span>
                    <span>{trendLabel(item)}</span>
                    {Number.isFinite(score) && <>
                        <span role="meter" className="h-2 w-full overflow-hidden rounded-full bg-foreground/10"
                            aria-valuemin={0} aria-valuemax={100} aria-valuenow={score} aria-label={`${item.period} trend score`}>
                            <span aria-hidden="true" className="block h-full rounded-full" style={{ width: `${score}%`, backgroundColor: color }} />
                        </span>
                        <small className="font-normal text-foreground/70">{whole(score)} out of 100</small>
                    </>}
                    {Number.isFinite(item.returnPercent) && <small className="text-foreground/70">{signedPercent(item.returnPercent)} return</small>}
                </button>;
            })}
        </div>
        <div className="space-y-1 text-sm">
            {compare && <p className="font-semibold">{trendLabel(week)} over the past week · {trendLabel(year)} over the past year</p>}
            <p className="text-foreground/70">Scores summarize past price and trading activity. Higher scores indicate a stronger upward trend.</p>
            {data.warnings.map(warning => <p key={warning} className="text-amber-700 dark:text-amber-300">{
                warning.includes('253 closes') ? 'The year view needs a continuous span of 253 closing prices.' : warning
            }</p>)}
        </div>
        {selected && <details className={evidenceClass}>
            <summary className={summaryClass}>{periods[chosen]} trend details</summary>
            <p className="my-2 text-sm text-foreground/70">{percent(selected.coverage)} of the score’s indicator weight was available.</p>
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                {Object.entries(selected.indicators).map(([key, value]) => <div key={key}>
                    <dt className="text-foreground/70">{indicators[key] ?? key}</dt>
                    <dd>{formatIndicator(key, value)}</dd>
                </div>)}
            </dl>
            <ul className="my-3 grid gap-2 text-sm sm:grid-cols-2">
                {selected.contributions.map(item => <li key={item.label}>{item.label} · {Number.isFinite(item.contribution)
                    ? `${signedNumbers.format(item.contribution)} weighted points` : 'Unavailable'}</li>)}
            </ul>
        </details>}
    </div>;
}

function PatternCounts({ stats, count }) {
    return <div className="space-y-2">
        <div className="flex h-2 overflow-hidden rounded-full bg-foreground/10" aria-hidden="true">
            {outcomes.map(([key, , color]) => <span key={key} className={color} style={{ width: `${100 * stats[key]}%` }} />)}
        </div>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {outcomes.map(([key, label, color]) => <li key={key} className="flex items-center gap-1.5">
                <span className={`size-2 rounded-full ${color}`} aria-hidden="true" />{whole(stats[key] * count)} {label.toLowerCase()}
            </li>)}
        </ul>
    </div>;
}

export function Patterns({ data }) {
    const [horizon, chooseHorizon] = useState(5);
    const [date, chooseDate] = useState(null);
    if (data.status !== 'AVAILABLE') return <p>There aren’t enough separate historical matches to summarize. {whole(data.eligible)} periods qualified for review.</p>;
    const match = data.matches.find(item => item.date === date) ?? data.matches[0];
    const stats = data.statistics.find(item => item.sessions === horizon);
    const baseline = data.baseline.find(item => item.sessions === horizon);
    const horizonIndex = [1, 5, 21].indexOf(horizon);
    const realizedReturns = data.matches.map(item => ({ date: item.date, value: item.returns[horizonIndex] }));
    return <div className="space-y-4">
        <p className="text-sm text-foreground/70">Found {whole(data.independent)} similar, non-overlapping periods through {data.asOf}. Their outcomes describe what happened in the past.</p>
        <div className="flex flex-wrap gap-2" aria-label="Time after each match">
            {[1, 5, 21].map(value => <button type="button" key={value} className={selectedClass}
                aria-pressed={value === horizon} onClick={() => chooseHorizon(value)}>{value} {value === 1 ? 'session' : 'sessions'}</button>)}
        </div>
        <div className="space-y-3 rounded-lg border border-border p-3">
            <p className="font-semibold">What happened after {horizon} trading {horizon === 1 ? 'session' : 'sessions'}</p>
            <PatternCounts stats={stats} count={data.independent} />
            <dl className="grid grid-cols-2 gap-3 text-sm">
                <div><dt className="text-foreground/70">Middle return</dt><dd className="font-semibold">{signedPercent(stats.median)}</dd></div>
                <div><dt className="text-foreground/70">Worst to best</dt><dd className="font-semibold">{signedPercent(stats.worst)} to {signedPercent(stats.best)}</dd></div>
            </dl>
        </div>
        <details className={evidenceClass}>
            <summary className={summaryClass}>Explore matching dates and price charts</summary>
            <div className="my-2 h-44 min-w-0" aria-label="Realized returns for each historical match">
                <ResponsiveContainer>
                    <BarChart data={realizedReturns}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="date" hide />
                        <YAxis tickFormatter={signedPercent} width={58} />
                        <Tooltip formatter={signedPercent} />
                        <Bar dataKey="value" name="Realized return" isAnimationActive={false} onClick={item => {
                            if (item.payload?.date) chooseDate(item.payload.date);
                        }}>
                            {realizedReturns.map(item => <Cell key={item.date}
                                fill={item.value > .1 ? '#219b7d' : item.value < -.1 ? '#d96381' : '#64748b'} />)}
                        </Bar>
                    </BarChart>
                </ResponsiveContainer>
            </div>
            <label className="my-3 flex flex-col items-start gap-2 text-sm font-medium sm:flex-row sm:items-center">
                <span>Historical match</span>
                <select value={match.date} onChange={event => chooseDate(event.target.value)}
                    className="max-w-full rounded-lg border border-border bg-background px-3 py-2">
                    {data.matches.map(item => <option key={item.date} value={item.date}>{item.date} · {whole(item.similarity)} match score</option>)}
                </select>
            </label>
            <p className="mb-2 text-sm text-foreground/70">A higher match score means the indicators looked more alike.</p>
            <p className="mb-3 text-sm">Returns after this match were {signedPercent(match.returns[0])} after 1 session, {signedPercent(match.returns[1])}
                {' '}after 5, and {signedPercent(match.returns[2])} after 21.</p>
            {!!match.candles.length && <PriceChart candles={match.candles} symbol={`${data.symbol} match ${match.date}`}
                markers={[{ time: match.date, position: 'aboveBar', color: '#5284ea', shape: 'circle', text: 'Match' }]} />}
            <details className="my-2">
                <summary className={summaryClass}>Indicators behind this match</summary>
                <ul className="grid gap-2 text-sm sm:grid-cols-2">
                    {match.features.map(item => <li key={item.name}>{patternFeatures[item.name] ?? featureName(item.name)} · current {formatPatternValue(item.name, item.current)}
                        {' '}· match {formatPatternValue(item.name, item.match)}</li>)}
                </ul>
            </details>
        </details>
        <details className={evidenceClass}>
            <summary className={summaryClass}>Compare with all historical periods</summary>
            <p className="my-1 text-sm">Average return after {horizon} sessions was {signedPercent(stats.mean)} for the matches and {signedPercent(baseline.mean)}
                {' '}across {whole(data.eligible)} eligible periods. Moves within 0.1% of zero count as steady.</p>
            <ul className="space-y-1 text-sm text-foreground/70">
                {data.validation.map(item => <li key={item.sessions}>{item.sessions} sessions · average prediction error {number(item.neighbourMae)}
                    {' '}percentage points with matches and {number(item.baselineMae)} with the wider historical average ({whole(item.cases)} test dates)</li>)}
            </ul>
        </details>
    </div>;
}

function Evaluation({ report }) {
    const benchmarks = report.baselines.test;
    return <details className={evidenceClass}>
        <summary className={summaryClass}>How the model was tested</summary>
        <div className="space-y-3 py-2 text-sm">
            <p>{report.validationStatus === 'APPROVED' ? 'The model passed the required tests.' : 'The model fell short of the tests required to display estimates.'}
                {' '}Training, validation and final test used {report.dataset.partitionCounts.map(whole).join(' / ')} dates.</p>
            <dl className="grid grid-cols-3 gap-2">
                {[[report.algorithm, report.test.portfolio], ['Buy and hold', benchmarks.buyHold], ['Cash', benchmarks.cash]].map(([key, performance]) => (
                    <div key={key} className="min-w-0"><dt className="text-foreground/70">{key}</dt><dd className="font-semibold">{signedPercent(performance.netReturn)}</dd></div>
                ))}
            </dl>
            <details>
                <summary className={summaryClass}>Full test and baseline metrics</summary>
                <div className="overflow-x-auto">
                    <table className="w-full whitespace-nowrap text-sm">
                        <thead><tr>{['Model or baseline', 'Average error', 'RMSE', 'Rank agreement', 'Best pick', 'Top 3', 'Net return', 'Sharpe ratio', 'Largest decline'].map(key =>
                            <th key={key} className="p-2 text-left">{key}</th>)}</tr></thead>
                        <tbody>{['validation', 'test'].flatMap(set => [[report.algorithm, report[set]], ...Object.entries(report.baselines[set])].map(([key, result]) => {
                            const performance = result.portfolio ?? result;
                            return <tr key={set + key} className="border-t border-border">
                                <th scope="row" className="p-2 text-left">{set === 'test' ? 'Final test' : 'Validation'} · {benchmarkName[key] ?? key}</th>
                                {['mae', 'rmse', 'spearman'].map(metric => <td className="p-2" key={metric}>{number(result[metric])}</td>)}
                                <td className="p-2">{share(result.top1)}</td><td className="p-2">{share(result.top3)}</td>
                                <td className="p-2">{signedPercent(performance.netReturn)}</td><td className="p-2">{number(performance.sharpe)}</td>
                                <td className="p-2">{percent(performance.maxDrawdown)}</td>
                            </tr>;
                        }))}</tbody>
                    </table>
                </div>
                <ul className="space-y-1 text-sm">
                    {Object.entries(report.candidates).map(([name, item]) => <li key={name}>
                        {name} · validation average error {number(item.validation.mae)} · repeated tests {item.walkForwardMae.map(number).join(' / ') || 'Unavailable'}</li>)}
                </ul>
            </details>
        </div>
    </details>;
}

function StrategyCard({ item, name, predictive, sampleCount, openBacktest }) {
    const cash = item.strategyId === 'cash';
    return <li className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3 text-sm">
        <div>
            <h3 className="font-semibold">#{whole(item.rank)} · {name}</h3>
            <p className="text-foreground/70">Relative score {whole(item.suitability)} out of 100</p>
            {Number.isFinite(item.suitability) && <meter className="w-full" min={0} max={100}
                value={item.suitability} aria-label={`${name} relative score`} />}
        </div>
        <dl className="grid grid-cols-2 gap-2">
            <div>
                <dt className="text-foreground/70">{predictive ? '21-session estimate' : 'Historical average'}</dt>
                <dd className="font-semibold">{signedPercent(predictive ? item.predictedNet : item.meanReturn)}</dd>
            </div>
            <div><dt className="text-foreground/70">Largest decline</dt><dd className="font-semibold">{percent(item.drawdown)}</dd></div>
        </dl>
        <details>
            <summary className={summaryClass}>Performance details</summary>
            <p className="mb-1 text-foreground/70">{cash ? 'No money put at risk in this comparison.' : item.active > 0
                ? `Traded in ${whole(item.active)} of ${whole(item.eligible)} periods.` : 'This strategy placed no trades in the periods reviewed.'}</p>
            {!cash && <dl className="grid grid-cols-2 gap-2">
                <div><dt className="text-foreground/70">Average over {whole(sampleCount)} periods</dt><dd>{signedPercent(item.meanReturn)}</dd></div>
                <div><dt className="text-foreground/70">Total historical return</dt><dd>{signedPercent(item.historicalNet)}</dd></div>
                <div><dt className="text-foreground/70">Winning trades</dt><dd>{share(item.winRate)}</dd></div>
                <div><dt className="text-foreground/70">Gains per unit lost</dt><dd>{number(item.profitFactor)}</dd></div>
            </dl>}
            {!!item.drivers?.length && <ul className="mt-2 space-y-1 text-foreground/70">
                {item.drivers.map(driver => <li key={driver.feature}>{featureName(driver.feature)} {signedNumbers.format(driver.contribution)} percentage points</li>)}
            </ul>}
        </details>
        {!cash && <button type="button" className={`${buttonClass} mt-auto self-start`} onClick={openBacktest}>Open backtest</button>}
    </li>;
}

export function Ranking({ data, catalog, openBacktest }) {
    if (data.status === 'INSUFFICIENT_DATA') return <p>This history contains {whole(data.independent)} separate test periods. A ranking needs at least eight.</p>;
    const predictive = data.status === 'PREDICTIVE';
    const name = item => catalog.find(entry => entry.id === item.strategyId)?.name
        ?? (item.strategyId === 'cash' ? 'Cash / no trade' : item.strategyId.replaceAll('-', ' '));
    const display = item => <StrategyCard key={item.strategyId} item={item} name={name(item)} predictive={predictive}
        sampleCount={data.contextWindows} openBacktest={() => openBacktest(data.symbol, item.strategyId)} />;

    return <div className="space-y-4">
        <div className="space-y-1 text-sm">
            <p className="font-semibold">{predictive ? 'Validated model ranking' : 'Historical evidence ranking'}</p>
            <p>{data.historicalContext === 'REGIME_MATCHED' ? `Historical averages use ${whole(data.contextWindows)} separate test periods with similar market behaviour.`
                : `Historical averages use all ${whole(data.independent)} separate test periods.`} {data.cashLeads && 'Holding cash leads this comparison.'}</p>
            <p className="text-foreground/70">The score shows relative standing among the approaches reviewed. Estimates require a current model that passed validation.</p>
        </div>
        <ol className="grid gap-3 md:grid-cols-3">{data.rankings.slice(0, 3).map(display)}</ol>
        {data.rankings.length > 3 && <details className={evidenceClass}>
            <summary className={summaryClass}>See the remaining approaches ({data.rankings.length - 3})</summary>
            <ol className="my-2 grid gap-3 md:grid-cols-3">{data.rankings.slice(3).map(display)}</ol>
        </details>}
        {data.evaluation && <Evaluation report={data.evaluation} />}
    </div>;
}
