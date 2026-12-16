import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from 'recharts';
import PriceChart from '../../stocks/PriceChart';
import { buttonClass, formatNumber } from '../shared';

const percent = value => value == null ? 'Unavailable' : `${formatNumber(value)}%`;
const share = value => value == null ? 'Unavailable' : percent(value * 100);
const colors = ['#5284ea', '#149a80', '#d69238', '#d96381'];
const gaugeColor = value => value == null ? 'hsl(var(--muted-foreground))' : value < 40 ? '#d96381' : value > 60 ? '#149a80' : '#d69238';
const featureName = key => key.replaceAll('_', ' ');
const regimeName = item => `${item.trend} · ${item.volatility}`;

export function Trend({ data }) {
    const [chosen, choose] = useState('1D');
    const selected = data.periods.find(item => item.period === chosen);
    return <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {data.periods.map(item => <button type="button" key={item.period} aria-pressed={chosen === item.period}
                onClick={() => choose(item.period)} className={`${buttonClass} flex min-w-0 flex-col gap-1 p-3 text-left aria-pressed:border-primary`}>
                <span className="font-bold">{item.period} <span className="text-xs font-normal">{item.sessions} sessions</span></span>
                <meter className="w-full accent-current" style={{ color: gaugeColor(item.score) }} min={0} max={100}
                    value={item.score ?? 0} aria-label={item.score === null ? 'Trend score unavailable' : `${item.period} trend score`} hidden={item.score === null} />
                <span>{item.score === null ? 'Unavailable' : formatNumber(item.score)} · {item.classification}</span>
                <small className="text-foreground/70">{percent(item.returnPercent)} return</small>
            </button>)}
        </div>
        {data.comparison && <p className="text-sm">{data.comparison}</p>}
        {data.warnings.map(warning => <p key={warning} className="text-sm text-amber-700 dark:text-amber-300">{warning}</p>)}
        <details open className="rounded border border-border p-3">
            <summary className="cursor-pointer font-semibold">{chosen} indicators and contributions</summary>
            <p className="my-2 text-sm">Available category weight {percent(selected.coverage)}. The score describes observed trend conditions.</p>
            <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                {Object.entries(selected.indicators).map(([key, value]) => <div key={key}><dt className="text-foreground/60">{key}</dt><dd>{formatNumber(value)}</dd></div>)}
            </dl>
            <ul className="my-2 grid gap-1 text-sm sm:grid-cols-2">
                {selected.contributions.map(item => <li key={item.label}>{item.label} · {formatNumber(item.contribution)} weighted points ({formatNumber(item.weight)} available)</li>)}
            </ul>
        </details>
    </div>;
}

export function Patterns({ data }) {
    const [horizon, chooseHorizon] = useState(5);
    const [date, chooseDate] = useState(null);
    if (data.status !== 'AVAILABLE') return <p>Insufficient data for independent historical matches. {data.eligible} eligible observations.</p>;
    const match = data.matches.find(item => item.date === date) ?? data.matches[0];
    const stats = data.statistics.find(item => item.sessions === horizon);
    const baseline = data.baseline.find(item => item.sessions === horizon);
    const rows = data.matches.map(item => ({ date: item.date, value: item.returns[[1, 5, 21].indexOf(horizon)] }));
    return <div className="space-y-4">
        <p className="text-sm">{data.independent} independent matches from {data.eligible} eligible observations · As of {data.asOf}</p>
        <div className="flex flex-wrap gap-2">{[1, 5, 21].map(value => <button type="button" key={value} className={buttonClass}
            aria-pressed={value === horizon} onClick={() => chooseHorizon(value)}>{value} sessions</button>)}</div>
        <div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-sm">
            <thead><tr>{['Sample', 'Positive', 'Negative', 'Neutral', 'Mean', 'Median', 'Best', 'Worst'].map(key => <th key={key} className="p-2 text-left">{key}</th>)}</tr></thead>
            <tbody>{[['Matches', stats], ['All eligible', baseline]].map(([label, item]) => <tr key={label} className="border-t border-border">
                <th scope="row" className="p-2 text-left">{label}</th>
                {['positive', 'negative', 'neutral'].map(key => <td className="p-2" key={key}>{share(item[key])}</td>)}
                {['mean', 'median', 'best', 'worst'].map(key => <td className="p-2" key={key}>{percent(item[key])}</td>)}
            </tr>)}</tbody>
        </table></div>
        <div className="h-52 min-w-0" aria-label="Historical match return distribution">
            <ResponsiveContainer><BarChart data={rows}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="date" hide />
                <YAxis /><Tooltip formatter={percent} /><Bar dataKey="value" name="Realized return" fill="#5284ea" /></BarChart></ResponsiveContainer>
        </div>
        <div className="flex flex-wrap gap-2">{data.matches.map(item => <button key={item.date} type="button" className={buttonClass}
            aria-pressed={match.date === item.date} onClick={() => chooseDate(item.date)}>{item.date} · {formatNumber(item.similarity)} similarity</button>)}</div>
        <p className="text-sm">Matched {match.date} · outcomes through {match.outcomeThrough} · 1D {percent(match.returns[0])} · 1W {percent(match.returns[1])} · 1M {percent(match.returns[2])}</p>
        {!!match.candles.length && <PriceChart candles={match.candles} symbol={`${data.symbol} match ${match.date}`}
            markers={[{ time: match.date, position: 'aboveBar', color: '#5284ea', shape: 'circle', text: 'Match' }]} />}
        <details><summary className="cursor-pointer font-semibold">Feature comparisons and chronological benchmark</summary>
            <ul className="grid gap-1 text-sm sm:grid-cols-2">{match.features.map(item => <li key={item.name}>
                {featureName(item.name)} · current {formatNumber(item.current)} · match {formatNumber(item.match)}</li>)}</ul>
            {data.validation.map(item => <p className="mt-1 text-sm" key={item.sessions}>{item.sessions} sessions · {item.cases} anchors ·
                neighbour MAE {formatNumber(item.neighbourMae)} vs unconditional {formatNumber(item.baselineMae)}</p>)}
        </details>
        <p className="text-sm text-foreground/70">These frequencies describe past observations. They are not forecast probabilities.</p>
    </div>;
}

export function Regimes({ data }) {
    const markers = useMemo(() => (data.transitions ?? []).map(item => ({
        time: item.date, position: 'aboveBar', color: colors[item.to], shape: 'circle', size: .65
    })), [data.transitions]);
    if (data.status !== 'AVAILABLE') return <p>Insufficient or degenerate data for market regime detection.</p>;
    return <div className="space-y-4">
        <p className="font-semibold">{regimeName(data.current)} · {data.asOf}</p>
        <p className="text-sm">Model fit through {data.trainingThrough} · {data.classified} chronological evaluation sessions · silhouette {formatNumber(data.silhouette)} ·
            centroid separation {formatNumber(data.separation)} · chronological stability {formatNumber(data.stability)}</p>
        <div className="h-60 min-w-0" aria-label="Regime clusters projected into two dimensions">
            <ResponsiveContainer><ScatterChart><CartesianGrid /><XAxis type="number" dataKey="x" name="PC 1" />
                <YAxis type="number" dataKey="y" name="PC 2" /><Tooltip /><Legend />
                {data.clusters.map(cluster => <Scatter key={cluster.id} name={`Cluster ${cluster.id + 1}`}
                    data={data.points.filter(item => item.id === cluster.id)} fill={colors[cluster.id]} />)}
            </ScatterChart></ResponsiveContainer>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">{data.clusters.map(cluster => <details key={cluster.id} className="rounded border border-border p-3 text-sm">
            <summary className="cursor-pointer font-semibold" style={{ color: colors[cluster.id] }}>Cluster {cluster.id + 1} · {regimeName(cluster)}</summary>
            <p>{cluster.count} sessions · {share(cluster.count / data.classified)} · mean next 21 sessions {percent(cluster.meanForward21)}
                {' '}· annualized volatility {percent(cluster.annualizedVolatility)}</p>
            <ul>{Object.entries(cluster.description).map(([key, value]) => <li key={key}>{featureName(key)} {formatNumber(value)}</li>)}</ul>
        </details>)}</div>
        <PriceChart candles={data.candles} symbol={`${data.symbol} regime transitions`} markers={markers} />
        <details><summary className="cursor-pointer font-semibold">Recent transitions ({data.transitions.length} total)</summary>
            <ul className="text-sm">{data.transitions.slice(-12).reverse().map(item => <li key={item.date}>{item.date} · Cluster {item.from + 1} to {item.to + 1}</li>)}</ul>
        </details>
    </div>;
}

function Evaluation({ report }) {
    return <details open className="space-y-2">
        <summary className="cursor-pointer font-semibold">Model and benchmark evaluation</summary>
        <p className="text-sm">{report.validationStatus.replaceAll('_', ' ')} · {report.dataset.dates} dates · train / validation / test {report.dataset.partitionCounts.join(' / ')}</p>
        <div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-sm">
            <thead><tr>{['Set / model', 'MAE', 'RMSE', 'Spearman', 'Top 1', 'Top 3', 'Net', 'Sharpe', 'Drawdown'].map(key => <th key={key} className="p-2 text-left">{key}</th>)}</tr></thead>
            <tbody>{['validation', 'test'].flatMap(set => [[report.algorithm, report[set]], ...Object.entries(report.baselines[set])].map(([key, result]) => {
                const performance = result.portfolio ?? result;
                return <tr key={set + key} className="border-t border-border">
                    <th scope="row" className="p-2 text-left">{set} · {key}</th>
                    {['mae', 'rmse', 'spearman'].map(metric => <td className="p-2" key={metric}>{formatNumber(result[metric])}</td>)}
                    <td className="p-2">{share(result.top1)}</td><td className="p-2">{share(result.top3)}</td>
                    <td className="p-2">{percent(performance.netReturn)}</td><td className="p-2">{formatNumber(performance.sharpe)}</td>
                    <td className="p-2">{percent(performance.maxDrawdown)}</td>
                </tr>;
            }))}</tbody>
        </table></div>
        <ul className="text-sm">{Object.entries(report.candidates).map(([name, item]) => <li key={name}>
            {name} · validation MAE {formatNumber(item.validation.mae)} · walk-forward MAE {item.walkForwardMae.map(formatNumber).join(' / ') || 'Unavailable'}</li>)}</ul>
    </details>;
}

export function Ranking({ data, catalog, openBacktest }) {
    if (data.status === 'INSUFFICIENT_DATA') return <p>Insufficient independent strategy evidence ({data.independent} eligible non-overlapping windows).</p>;
    return <div className="space-y-4">
        <p className="font-semibold">{data.status === 'PREDICTIVE' ? 'Validated predictive ranking' : 'Historical evidence ranking'}</p>
        <p className="text-sm">{data.eligible} eligible dates · {data.independent} independent windows · {data.contextWindows} in ranking context ·
            {' '}{data.regime?.join(' · ') ?? 'Regime unavailable'} · {data.patternMatches} independent pattern matches</p>
        <p className="text-sm">{data.historicalContext === 'REGIME_MATCHED' ? 'Historical context uses windows with a matching regime.' : 'Historical context uses all independent windows.'}
            {data.cashLeads && ' Cash leads this ranking.'} Suitability is a relative position, not probability of profit.</p>
        <div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-sm">
            <thead><tr>{['Rank', 'Strategy', 'Suitability', 'Estimated net', 'Historical mean', 'Historical net', 'Win rate', 'Profit factor', 'Drawdown', 'Active / eligible', 'Evidence', ''].map(key =>
                <th key={key} className="p-2 text-left">{key}</th>)}</tr></thead>
            <tbody>{data.rankings.map(item => <tr key={item.strategyId} className="border-t border-border">
                <td className="p-2">{item.rank}</td>
                <th scope="row" className="p-2 text-left">{catalog.find(entry => entry.id === item.strategyId)?.name ?? (item.strategyId === 'cash' ? 'Cash / no trade' : item.strategyId)}</th>
                <td className="p-2">{formatNumber(item.suitability)} / 100</td><td className="p-2">{percent(item.predictedNet)}</td>
                <td className="p-2">{percent(item.meanReturn)}</td><td className="p-2">{percent(item.historicalNet)}</td>
                <td className="p-2">{share(item.winRate)}</td><td className="p-2">{formatNumber(item.profitFactor)}</td>
                <td className="p-2">{percent(item.drawdown)}</td><td className="p-2">{item.active} / {item.eligible}</td>
                <td className="p-2">{item.drivers?.length ? item.drivers.map(driver => (
                    <div key={driver.feature}>{featureName(driver.feature)} {formatNumber(driver.contribution)} pp</div>
                )) : item.strategyId === 'cash' ? 'No exposure or costs' : item.active === 0 ? 'No trades in eligible windows'
                    : `Mean net return over ${data.contextWindows} comparable windows`}</td>
                <td className="p-2">{item.strategyId !== 'cash' && <button type="button" className={buttonClass} onClick={() => openBacktest(data.symbol, item.strategyId)}>Open backtest</button>}</td>
            </tr>)}</tbody>
        </table></div>
        {data.evaluation && <Evaluation report={data.evaluation} />}
    </div>;
}
