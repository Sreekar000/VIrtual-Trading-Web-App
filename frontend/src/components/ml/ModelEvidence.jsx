import React from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { Panel, formatNumber } from '../intelligence/shared';

const metricKeys = [
    ['Accuracy', 'accuracy'], ['Precision', 'precision'], ['Recall', 'recall'], ['F1', 'f1'],
    ['ROC-AUC', 'rocAuc'], ['Average precision', 'prAuc'], ['Brier score', 'brier']
];
const number = value => value == null ? '—' : formatNumber(value);
const pct = value => value == null ? '—' : `${formatNumber(value)}%`;
const metric = value => value == null ? '—' : value.toFixed(4);
const readable = value => value?.replaceAll('_', ' ');
const FeatureName = value => value.replaceAll('_', ' ').replace('strategy:', 'Strategy · ').replace('parameter:', 'Parameter · ');

export function DatasetSummary({ dataset }) {
    if (!dataset) return null;
    return (
        <div className="space-y-2 text-sm">
            <p>{dataset.count} unique trades · {dataset.positive} positive · {dataset.nonPositive} non-positive
                {dataset.purged != null ? ` · ${dataset.purged} purged at split boundaries` : ''}</p>
            {Object.entries(dataset.excluded ?? {}).length > 0 && <p className="text-foreground/70">
                Excluded {Object.entries(dataset.excluded).map(([name, value]) =>
                    `${value} ${name.replace(/([A-Z])/g, ' $1').toLowerCase()}`).join(', ')}.
            </p>}
            {dataset.splits && <dl className="grid gap-3 md:grid-cols-3">
                {Object.entries(dataset.splits).map(([name, split]) => (
                    <div key={name} className="rounded-lg border border-border p-3">
                        <dt className="font-semibold capitalize">{name}</dt>
                        <dd>{split.firstDecision ?? '—'} to {split.lastDecision ?? '—'}</dd>
                        <dd>{split.count} trades · {split.positive} positive · {split.nonPositive} non-positive</dd>
                    </div>
                ))}
            </dl>}
        </div>
    );
}

function PerformanceTable({ candidates, label }) {
    return (
        <div className="overflow-x-auto">
            <table className="w-full whitespace-nowrap text-left text-sm">
                <caption className="py-2 text-left font-semibold">{label}</caption>
                <thead><tr><th scope="col" className="p-2">Metric</th>
                    {candidates.map(([name]) => <th className="p-2" key={name} scope="col">{name}</th>)}</tr></thead>
                <tbody>{metricKeys.map(([name, key]) => (
                    <tr className="border-t border-border" key={key}>
                        <th scope="row" className="p-2 font-medium">{name}</th>
                        {candidates.map(([model, scores]) => <td key={model} className="p-2 tabular-nums">{metric(scores[key])}</td>)}
                    </tr>
                ))}</tbody>
            </table>
        </div>
    );
}

export function HistoricalSummary({ stats }) {
    if (!stats) return null;
    return <dl className="grid grid-cols-2 gap-3 text-sm lg:grid-cols-4">
        {[['Completed trades', stats.completedTrades], ['Positive outcomes', pct(stats.positivePercent)],
            ['Mean net return', pct(stats.averageNetReturn)], ['Mean holding days', stats.averageHoldingDays],
            ['Max observed exit drawdown', pct(stats.maximumObservedExitDrawdown)]].map(([name, value]) => (
            <div key={name}><dt className="text-foreground/70">{name}</dt><dd className="font-semibold">{number(value)}</dd></div>
        ))}
    </dl>;
}

export default function ModelEvidence({ model }) {
    if (!model) return null;
    const calibration = model.finalTest.calibration;
    const [negative, positive] = model.finalTest.confusionMatrix;
    const importance = model.featureImportance.map(item => ({ ...item, label: FeatureName(item.feature) }));
    return <>
        <Panel title="Model validation">
            <p className="font-semibold">{model.algorithm} · {readable(model.validationStatus)}</p>
            <p className="break-words text-sm text-foreground/70">
                {model.modelVersion} · {model.featureSchema} · Trained {new Date(model.trainedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
            </p>
            <DatasetSummary dataset={model.dataset} />
            <PerformanceTable label="Validation comparison" candidates={Object.entries(model.candidates).map(([name, result]) => [name, result.validation])} />
            <PerformanceTable label="Final test" candidates={[[model.algorithm, model.finalTest], ['Majority baseline', model.finalTestBaseline]]} />
            {model.optionalAlgorithmNote && <p className="text-sm text-foreground/70">{model.optionalAlgorithmNote}</p>}
            <details className="text-sm">
                <summary className="font-semibold">Walk-forward and probability calibration</summary>
                <div className="mt-3 space-y-2">
                    {model.walkForward.length ? <ul>{model.walkForward.map(fold => (
                        <li key={fold.evaluation.firstDecision}>{fold.evaluation.firstDecision} to {fold.evaluation.lastDecision} ·
                            {' '}{fold.evaluation.count} trades · Brier {metric(fold.metrics.brier)} · ROC-AUC {metric(fold.metrics.rocAuc)}</li>
                    ))}</ul> : <p>There were too few examples for an additional walk-forward fold.</p>}
                    <p>Final-test confusion matrix. True negatives {negative[0]}, false positives {negative[1]}, false negatives {positive[0]}, true positives {positive[1]}.</p>
                    <ul>{calibration.map(bin => (
                        <li key={bin.lower}>{pct(bin.lower * 100)} to {pct(bin.upper * 100)} bin · {bin.count} trades ·
                            {' '}{pct(bin.meanProbability * 100)} mean estimate · {pct(bin.observedPositiveRate * 100)} observed</li>
                    ))}</ul>
                </div>
            </details>
        </Panel>
        <Panel title="Feature importance">
            <p className="text-sm text-foreground/70">Increase in validation Brier score after shuffling one feature. This measures predictive association.</p>
            {importance.length ? <div className="h-72" role="img" aria-label="Permutation feature importance on validation data">
                <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={importance} layout="vertical" margin={{ right: 20 }}>
                        <CartesianGrid stroke="hsl(var(--border))" horizontal={false} />
                        <XAxis type="number" tickFormatter={metric} tick={{ fontSize: 11 }} />
                        <YAxis dataKey="label" type="category" width={135} tick={{ fontSize: 10 }} />
                        <Tooltip formatter={metric} contentStyle={{ background: 'hsl(var(--card))', borderColor: 'hsl(var(--border))' }} />
                        <Bar dataKey="brierIncrease" name="Brier increase" fill="hsl(var(--primary))" isAnimationActive={false} />
                    </BarChart>
                </ResponsiveContainer>
            </div> : <p className="text-sm text-foreground/70">No feature had positive permutation importance on this validation set.</p>}
        </Panel>
        <Panel title="Historical performance">
            <HistoricalSummary stats={model.historical.overall} />
            {[['By strategy', model.historical.byStrategy], ['By market condition', model.historical.byMarketCondition]].map(([label, groups]) => (
                <details key={label}><summary className="text-sm font-semibold">{label}</summary>
                    <dl className="mt-2 space-y-2 text-sm">{Object.entries(groups).map(([key, group]) => (
                        <div key={key}><dt className="font-semibold">{key}</dt>
                            <dd>{group.completedTrades} trades · {pct(group.positivePercent)} positive · {pct(group.averageNetReturn)} mean net return</dd></div>
                    ))}</dl>
                </details>
            ))}
        </Panel>
    </>;
}
