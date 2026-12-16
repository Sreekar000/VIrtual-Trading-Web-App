import { useEffect, useRef } from 'react';
import { createChart, HistogramSeries, LineSeries } from 'lightweight-charts';
import { useTheme } from '../../context/ThemeContext';
import { formatNumber } from '../intelligence/shared';

const statisticNames = {
    accuracy: 'Accuracy', balancedAccuracy: 'Balanced accuracy', precision: 'Precision', recall: 'Recall',
    f1: 'F1', rocAuc: 'ROC-AUC', brier: 'Brier score'
};
const pct = value => value === null || value === undefined ? 'Unavailable' : `${(value * 100).toFixed(1)}%`;
const score = (value, key) => key === 'brier' || key === 'rocAuc' ? formatNumber(value) : pct(value);

function OutcomeChart({ history, approved }) {
    const container = useRef(null);
    const { theme } = useTheme();
    useEffect(() => {
        if (!history.length) return undefined;
        const dark = theme === 'dark';
        const chart = createChart(container.current, {
            autoSize: true, layout: { background: { color: dark ? '#101724' : '#fff' },
                textColor: dark ? '#bac6d8' : '#46536a', attributionLogo: true }
        });
        const actual = chart.addSeries(HistogramSeries, { title: 'Actual return %', base: 0 });
        actual.setData(history.map(row => ({ time: row.date, value: row.returnPercent,
            color: row.actualUp ? '#16a085' : '#e05c66' })));
        if (approved) {
            const probability = chart.addSeries(LineSeries, { title: 'Up probability %', color: '#5085f2' }, 1);
            probability.setData(history.map(row => ({ time: row.date, value: row.upProbability * 100 })));
        }
        chart.timeScale().fitContent();
        return () => chart.remove();
    }, [history, approved, theme]);

    return <section className="space-y-2" aria-label="Held-out historical outcomes">
        <h4 className="font-semibold">Held-out historical outcomes</h4>
        <p className="text-sm text-foreground/70">Bars show horizon returns by observation date, in percent.
            {approved && ' The blue line shows the model’s held-out upward probability.'}</p>
        <div ref={container} className="h-72 min-w-0" />
        <a className="text-xs text-foreground/60 underline" href="https://www.tradingview.com/" target="_blank" rel="noreferrer">Charts by TradingView</a>
    </section>;
}

export function DirectionDataset({ data }) {
    return <div className="space-y-2">
        <p>{data.candles} candles · {data.observations} eligible observations · {data.from ?? '—'} to {data.to ?? '—'}</p>
        <p>{data.positive} up · {data.nonPositive} non-up · {data.purged ?? 0} purged at split boundaries</p>
        {data.reportedMissingSessions > 0 && <p>{data.reportedMissingSessions} missing provider sessions used as separate segment boundaries.</p>}
        {data.splits && <dl className="grid gap-2 sm:grid-cols-3">
            {Object.entries(data.splits).map(([name, split]) => <div key={name} className="rounded border border-border p-2">
                <dt className="font-semibold capitalize">{name}</dt>
                <dd>{split.total} ({split.positive} up, {split.nonPositive} non-up)</dd>
                <dd className="text-xs">{split.from ?? '—'} to {split.to ?? '—'}</dd>
            </div>)}
        </dl>}
    </div>;
}

export default function DirectionEvidence({ model }) {
    const approved = model.validationStatus === 'APPROVED';
    return <div className="space-y-4 rounded-xl border border-border p-4 text-sm">
        <h3 className="font-bold">{model.algorithm} · {model.dataset.symbol} · {model.dataset.horizon} sessions</h3>
        <p className="font-semibold">{approved ? 'Passed the holdout evidence gate' : 'Insufficient predictive evidence'}</p>
        <p className="text-foreground/70">Training cutoff {model.dataset.trainingCutoff} · {model.featureSchema}</p>
        <DirectionDataset data={model.dataset} />
        {model.runtimeNotice && <p>{model.runtimeNotice}</p>}
        <div className="overflow-x-auto">
            <table className="w-full whitespace-nowrap text-right">
                <caption className="text-left font-semibold">Validation and untouched test</caption>
                <thead><tr><th className="p-2 text-left">Set · model</th>{Object.values(statisticNames).map(name => <th key={name} className="p-2">{name}</th>)}</tr></thead>
                <tbody>{['validation', 'test'].flatMap(set =>
                    [[model.algorithm, model[set]], ...Object.entries(model.baselines[set])].map(([name, metrics]) =>
                        <tr key={set + name} className="border-t border-border"><th scope="row" className="p-2 text-left">{set} · {name}</th>
                            {Object.keys(statisticNames).map(key => <td key={key} className="p-2">{score(metrics[key], key)}</td>)}</tr>))}
                </tbody>
            </table>
        </div>
        <details>
            <summary className="cursor-pointer font-semibold">Candidate selection and calibration</summary>
            <ul className="ml-4 list-disc">
                {model.candidates.map(candidate => <li key={candidate.algorithm}>{candidate.algorithm} · validation Brier {formatNumber(candidate.validation.brier)}
                    {candidate.folds > 0 && ` · tuning Brier ${formatNumber(candidate.tuningBrier)} over ${candidate.folds} folds`}</li>)}
            </ul>
            <p>Test confusion matrix (actual non-up/up by predicted non-up/up): {model.test.confusionMatrix.map(row => row.join(' / ')).join(' · ')}</p>
            {model.independent && <ul className="ml-4 list-disc">
                {Object.entries(model.independent).map(([set, check]) => <li key={set}>{set} · {check.total} non-overlapping outcomes
                    · Brier {formatNumber(check.modelBrier)} vs {formatNumber(check.bestBaselineBrier)} best baseline · {check.passed ? 'Passed' : 'Below gate'}</li>)}
            </ul>}
            <ul className="ml-4 list-disc">
                {model.test.calibration.map(bin => <li key={bin.lower}>{pct(bin.lower)}–{pct(bin.upper)} ({bin.count}): mean score {pct(bin.meanProbability)}, observed up rate {pct(bin.observedPositiveRate)}</li>)}
            </ul>
        </details>
        <details open>
            <summary className="cursor-pointer font-semibold">Predictive features on validation</summary>
            {model.importance.length ? <ul className="ml-4 list-disc">{model.importance.map(item =>
                <li key={item.feature}>{item.feature.replaceAll('_', ' ')} · Brier increase {formatNumber(item.brierIncrease)}</li>)}</ul>
                : <p>No feature improved validation Brier under permutation.</p>}
        </details>
        <OutcomeChart history={model.history} approved={approved} />
        <p className="text-foreground/70">Overlapping outcome windows and changing market regimes limit the evidence. Scores are research estimates.</p>
    </div>;
}

export function DirectionPrediction({ prediction }) {
    const messages = {
        NOT_TRAINED: 'Train a model for this symbol, period, and horizon.',
        INSUFFICIENT_PREDICTIVE_EVIDENCE: 'Insufficient predictive evidence',
        INSUFFICIENT_DATA: 'The latest history does not support a feature observation.',
        MODEL_UNAVAILABLE: 'The saved model or its runtime is unavailable.',
        STALE_MODEL: 'The observation must be after the training cutoff and within 90 calendar days of it.',
        UNAVAILABLE: 'Direction analysis is unavailable.'
    };
    return <div className="space-y-1 rounded border border-border p-3 text-sm">
        <p className="font-semibold">{prediction.symbol} · {prediction.horizon} trading days{prediction.algorithm && ` · ${prediction.algorithm}`}</p>
        {prediction.observationDate && <p>Observation {prediction.observationDate}</p>}
        {prediction.status === 'APPROVED'
            ? <p>Up {pct(prediction.upProbability)} · Down or unchanged {pct(prediction.downProbability)}</p>
            : <p>{messages[prediction.status] ?? prediction.status}</p>}
    </div>;
}
