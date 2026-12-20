import { useMemo, useState } from 'react';
import { CartesianGrid, Legend, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from 'recharts';
import PriceChart from '../../stocks/PriceChart';

const separationThreshold = 0.25;
const stabilityThreshold = 0.50;
const decimals = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });
const returns = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2, signDisplay: 'exceptZero' });
const integers = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const validation = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const percent = (value, formatter = decimals) => Number.isFinite(value) ? `${formatter.format(value)}%` : 'Unavailable';
const statistic = value => Number.isFinite(value) ? validation.format(value) : 'Unavailable';
const clusterColours = ['#5284ea', '#0d997e', '#c28718', '#c65d91'];

const trends = {
    'Bullish trend': { name: 'Uptrend', colour: '#0d997e', high: '#2474be' },
    'Bearish trend': { name: 'Downtrend', colour: '#cf5772', high: '#9a59c8' },
    'Sideways consolidation': { name: 'Sideways market', colour: '#ae781c', high: '#d16a32' }
};

function condition(regime) {
    const trend = trends[regime.trend] ?? { name: regime.trend, colour: '#68768d', high: '#5464a0' };
    const high = regime.volatility === 'High volatility';
    const volatility = high ? 'High volatility' : 'Typical or lower volatility';
    return { label: `${trend.name} · ${volatility}`, name: trend.name, volatility, color: high ? trend.high : trend.colour };
}

function ColourKey({ color }) {
    return <span aria-hidden="true" className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: color }} />;
}

function Reading({ label, value, interpretation }) {
    return <div className="min-w-0 rounded-xl border border-border bg-background/35 p-3">
        <dt className="text-sm text-foreground/70">{label}</dt>
        <dd className="mt-1 text-xl font-semibold tabular-nums">{value}</dd>
        {interpretation && <dd className="mt-1 text-xs leading-relaxed text-foreground/70">{interpretation}</dd>}
    </div>;
}

function trendSummary(score, smaDistance) {
    if (!Number.isFinite(score)) return 'Too little data for a trend score.';
    const direction = score > 60 ? 'Recent indicators point up.' : score < 40 ? 'Recent indicators point down.'
        : 'Recent indicators give a mixed reading.';
    if (!Number.isFinite(smaDistance)) return direction;
    return `${direction} Price is ${percent(smaDistance, returns)} versus its 20-session average.`;
}

function rangeSummary(value) {
    if (!Number.isFinite(value)) return 'Too little data to establish the prior closing range.';
    if (value <= 0) return 'At or below the bottom of the prior closing range.';
    if (value >= 100) return 'At or above the top of the prior closing range.';
    if (value <= 25) return 'Near the lower end of the prior closing range.';
    if (value >= 75) return 'Near the upper end of the prior closing range.';
    return 'Within the middle half of the prior closing range.';
}

function volatilitySummary(value, historical) {
    if (!Number.isFinite(value)) return 'Too little data to estimate current price swings.';
    if (!Number.isFinite(historical)) return 'Annualised from recent daily price changes.';
    if (value > historical + 1) return 'Recent price swings are larger than this regime’s historical average.';
    if (value < historical - 1) return 'Recent price swings are smaller than this regime’s historical average.';
    return 'Recent price swings are close to this regime’s historical average.';
}

function ValidationNotice({ silhouette, stability }) {
    const weakSeparation = Number.isFinite(silhouette) && silhouette < separationThreshold;
    const weakStability = Number.isFinite(stability) && stability < stabilityThreshold;
    const unavailable = !Number.isFinite(silhouette) || !Number.isFinite(stability);
    if (!weakSeparation && !weakStability && !unavailable) return null;
    return <aside className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2.5 text-sm text-amber-900 dark:text-amber-200">
        <p className="font-semibold">
            {weakSeparation && weakStability ? 'Market condition labels are weak and unstable'
                : weakSeparation ? 'Market conditions overlap'
                    : weakStability ? 'Market condition labels vary across time periods' : 'Limited validation for this sample'}
        </p>
        <p className="mt-0.5">
            {weakSeparation && 'Similar sessions can receive different labels. '}
            {weakStability && 'Models trained on different periods often disagree. '}
            {unavailable && 'One or more validation checks could not be calculated.'}
        </p>
    </aside>;
}

function HistoricalDistribution({ groups, total }) {
    if (!total || !groups.length) return null;
    return <section aria-label="Historical market conditions" className="min-w-0 space-y-2">
        <h3 className="font-semibold">How often each condition appeared</h3>
        <div aria-hidden="true" className="flex h-3 overflow-hidden rounded-full">
            {groups.map(item => <span key={item.label} className="h-full" style={{ width: `${100 * item.count / total}%`, backgroundColor: item.color }} />)}
        </div>
        <ul className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
            {groups.map(item => <li key={item.label} className="flex min-w-0 items-baseline gap-2">
                <ColourKey color={item.color} /><span className="min-w-0 grow">{item.label}</span>
                <span className="shrink-0 tabular-nums text-foreground/75">{percent(100 * item.count / total)} · {integers.format(item.count)}</span>
            </li>)}
        </ul>
        <p className="text-xs text-foreground/65">Share and session count across {integers.format(total)} classified sessions.</p>
    </section>;
}

function StrategyComparison({ evidence, catalog = [], loading, error }) {
    if (loading) return <p role="status" className="text-sm text-foreground/70">Comparing historical strategy windows…</p>;
    if (!evidence || error) return <p className="text-sm text-foreground/70">Historical strategy evidence is unavailable.</p>;
    const { windows, horizon, minWindows, minActive } = evidence;
    const comparable = (evidence.strategies ?? []).filter(item => item.activeWindows >= minActive && Number.isFinite(item.meanNet))
        .sort((a, b) => b.meanNet - a.meanNet);
    const label = strategyId => catalog.find(entry => entry.id === strategyId)?.name
        ?? strategyId.split('-').map(word => word.length <= 3 ? word.toUpperCase() : word[0].toUpperCase() + word.slice(1)).join(' ');
    const benchmark = evidence.buyHoldMean > evidence.cashMean ? 'Buy and hold' : 'Cash';
    const benchmarkReturn = Number.isFinite(evidence.buyHoldMean) && Number.isFinite(evidence.cashMean)
        ? Math.max(evidence.cashMean, evidence.buyHoldMean) : null;
    const shortfall = windows < minWindows
        ? `Found ${integers.format(windows ?? 0)} comparable windows. The comparison requires at least ${minWindows}.`
        : `Found ${integers.format(windows)} comparable windows. No strategy traded in at least ${minActive} of them.`;
    return <section aria-label="Historical strategy considerations" className="space-y-2 rounded-xl border border-border p-3 sm:p-4">
        <h3 className="font-semibold">How strategies did in this condition</h3>
        {evidence.status !== 'AVAILABLE' ? <p className="text-sm text-foreground/70">{shortfall}</p> : <>
            <p className="text-sm text-foreground/70">
                {integers.format(windows)} separate {horizon}-session windows with the same market condition
                {evidence.from && evidence.through ? ` from ${evidence.from} through ${evidence.through}.` : '.'}
                {' '}Returns are averages after simulated trading costs.
            </p>
            <dl className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
                <div><dt className="text-foreground/70">Cash benchmark</dt><dd className="font-semibold">{percent(evidence.cashMean, returns)}</dd></div>
                <div><dt className="text-foreground/70">Buy-and-hold benchmark</dt><dd className="font-semibold">{percent(evidence.buyHoldMean, returns)}</dd></div>
            </dl>
            {comparable.length ? <ul className="grid gap-2 sm:grid-cols-3">
                {comparable.slice(0, 3).map(item => <li key={item.strategyId} className="min-w-0 rounded-lg bg-background/45 p-2.5 text-sm">
                    <p className="font-semibold">{label(item.strategyId)} <span className="tabular-nums">{percent(item.meanNet, returns)}</span></p>
                    <p className="text-foreground/70">{item.positiveWindows} of {windows} profitable windows · Trading in {item.activeWindows}</p>
                </li>)}
            </ul> : <p className="text-sm text-foreground/70">The comparison requires at least {minActive} windows with trades for a strategy.</p>}
            {comparable.length > 0 && Number.isFinite(benchmarkReturn) && comparable[0].meanNet <= benchmarkReturn
                && <p className="text-sm">{benchmark} {comparable[0].meanNet === benchmarkReturn ? 'matched' : 'beat'} the highest strategy average shown.</p>}
            <p className="text-xs text-foreground/65">These results describe past simulations under similar conditions.</p>
        </>}
    </section>;
}

function Methodology({ data }) {
    const [expanded, setExpanded] = useState(false);
    return <details className="rounded-xl border border-border p-3 sm:p-4" onToggle={event => setExpanded(event.currentTarget.open)}>
        <summary className="cursor-pointer font-semibold">Model Methodology &amp; Validation</summary>
        {expanded && <div className="mt-3 space-y-4">
            <p className="text-sm text-foreground/70">K-Means fitted on earlier data through {data.trainingThrough}.
                The scatter plot projects the features into two dimensions for inspection.</p>
            <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
                <div><dt>Silhouette</dt><dd className="font-semibold">{statistic(data.silhouette)}</dd></div>
                <div><dt>Centroid separation</dt><dd className="font-semibold">{statistic(data.separation)}</dd></div>
                <div><dt>Chronological stability</dt><dd className="font-semibold">{statistic(data.stability)}</dd></div>
            </dl>
            <p className="text-xs text-foreground/65">Silhouette below {separationThreshold.toFixed(2)} and chronological stability below {stabilityThreshold.toFixed(2)}
                are flagged as weak for interpretation. The flags do not change how the model classifies sessions.</p>
            <div className="h-60 min-w-0" role="img" aria-label="PCA scatter plot of market condition clusters">
                <ResponsiveContainer>
                    <ScatterChart>
                        <CartesianGrid />
                        <XAxis type="number" dataKey="x" name="PC 1" tickFormatter={statistic} />
                        <YAxis type="number" dataKey="y" name="PC 2" tickFormatter={statistic} />
                        <Tooltip formatter={statistic} /><Legend />
                        {data.clusters.map(cluster => <Scatter key={cluster.id} name={`Cluster ${cluster.id + 1}`}
                            data={data.points.filter(item => item.id === cluster.id)} fill={clusterColours[cluster.id % clusterColours.length]} />)}
                    </ScatterChart>
                </ResponsiveContainer>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
                {data.clusters.map(cluster => <details key={cluster.id} className="rounded-lg border border-border p-2.5 text-sm">
                    <summary className="cursor-pointer font-semibold">Cluster {cluster.id + 1} · {condition(cluster).label}</summary>
                    <p>{cluster.count} sessions · Mean 21-session return {percent(cluster.meanForward21, returns)}
                        {' '}· Annualised volatility {percent(cluster.annualizedVolatility)}</p>
                    <dl className="mt-2 grid grid-cols-2 gap-1">
                        {Object.entries(cluster.description).map(([key, value]) => <div key={key}>
                            <dt className="text-foreground/70">{key.replaceAll('_', ' ')}</dt><dd>{statistic(value)}</dd>
                        </div>)}
                    </dl>
                </details>)}
            </div>
            <details className="text-sm">
                <summary className="cursor-pointer font-semibold">Recent cluster transitions · {data.transitions.length} total</summary>
                <ul className="mt-1 space-y-1">{data.transitions.slice(-12).reverse().map(item => <li key={item.date}>
                    {item.date} · Cluster {item.from + 1} to {item.to + 1}
                </li>)}</ul>
            </details>
        </div>}
    </details>;
}

export default function MarketBehaviour({ data, historicalEvidence, catalog, evidenceLoading, evidenceError }) {
    const conditions = useMemo(() => new Map((data.clusters ?? []).map(regime => [regime.id, condition(regime)])), [data.clusters]);
    const sessions = useMemo(() => new Map((data.timeline ?? []).map(item => [item.date, conditions.get(item.id)])),
        [data.timeline, conditions]);
    const current = data.status === 'AVAILABLE' ? condition(data.current) : null;
    const behaviour = data.behaviour ?? {};
    const distribution = new Map();
    for (const cluster of data.clusters ?? []) {
        if (!cluster.count) continue;
        const appearance = conditions.get(cluster.id);
        const count = (distribution.get(appearance.label)?.count ?? 0) + cluster.count;
        distribution.set(appearance.label, { ...appearance, count });
    }
    const groups = [...distribution.values()].sort((a, b) => b.count - a.count);
    const range = behaviour.rangePositionPercent;

    return <div className="min-w-0 space-y-4">
        <div className="rounded-xl border border-border bg-background/35 p-4">
            <p className="text-xs text-foreground/65">Current market condition · {data.asOf}</p>
            {current ? <>
                <p className="mt-1 flex items-center gap-2 text-lg font-bold"><ColourKey color={current.color} />{current.name}</p>
                <p className="mt-0.5 text-sm text-foreground/70">{current.volatility} for this stock’s history</p>
            </> : <p className="mt-1 text-sm text-foreground/70">Too little usable history to classify the current market condition.</p>}
        </div>
        {current && <ValidationNotice silhouette={data.silhouette} stability={data.stability} />}
        <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <Reading label="Annualised volatility" value={percent(behaviour.annualizedVolatility)}
                interpretation={volatilitySummary(behaviour.annualizedVolatility, data.current?.annualizedVolatility)} />
            <Reading label="Trend strength" value={Number.isFinite(behaviour.trendScore) ? `${integers.format(behaviour.trendScore)} / 100` : 'Unavailable'}
                interpretation={trendSummary(behaviour.trendScore, behaviour.smaDistancePercent)} />
            <Reading label="Momentum" value={percent(behaviour.momentumPercent, returns)}
                interpretation={Number.isFinite(behaviour.momentumPercent) ? 'Price change over the last 21 trading sessions.' : 'A 21-session price change is unavailable.'} />
            <Reading label="Market structure" value={Number.isFinite(range) ? `${percent(range, integers)} of range` : 'Unavailable'}
                interpretation={rangeSummary(range)} />
        </dl>
        <HistoricalDistribution groups={groups} total={data.classified} />
        {data.candles?.length > 0 && <section className="min-w-0 space-y-2">
            <h3 className="font-semibold">{current ? 'Price and changing market conditions' : 'Recent price history'}</h3>
            {current && <p className="text-xs text-foreground/65">The colour band uses the labels above. Hover or tap a candle to see its condition.</p>}
            <PriceChart candles={data.candles} symbol={`${data.symbol} market conditions`} sessionOverlays={current ? sessions : undefined} />
        </section>}
        {current && <StrategyComparison evidence={historicalEvidence} catalog={catalog} loading={evidenceLoading} error={evidenceError} />}
        {current && <Methodology data={data} />}
    </div>;
}
