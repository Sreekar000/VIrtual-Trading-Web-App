import { useState } from 'react';
import { api, buttonClass, fieldClass, Field, Panel, RequestStatus, useRequest } from '../intelligence/shared';
import { DirectionPrediction } from './DirectionEvidence';

export default function DirectionResearch({ symbol, period, strategy, fundamentals, previousFundamentals }) {
    const [years, setYears] = useState(3);
    const [horizon, setHorizon] = useState(10);
    const [state, run] = useRequest();
    const calculate = () => run(signal => api('/ml/direction/research', { method: 'POST', timeout: 25000, signal,
        data: { symbol, period, years, horizon, strategy, fundamentals, previousFundamentals } }));
    const result = state.data?.prediction.horizon === horizon && state.data?.prediction.years === years ? state.data : null;
    return <Panel title="Combined research signal">
        <div className="flex flex-wrap items-end gap-2">
            <Field label="Direction model period"><select className={fieldClass} value={years} onChange={event => setYears(Number(event.target.value))}>
                {[3, 5, 10].map(value => <option value={value} key={value}>{value} years</option>)}</select></Field>
            <Field label="Direction model horizon"><select className={fieldClass} value={horizon} onChange={event => setHorizon(Number(event.target.value))}>
                {[5, 10, 20].map(value => <option value={value} key={value}>{value} trading days</option>)}</select></Field>
            <button type="button" className={buttonClass} disabled={state.loading} onClick={calculate}>Evaluate combined signal</button>
        </div>
        <RequestStatus state={state} retry={calculate} loading="Checking ML, strategy, and rules…" />
        {result && <>
            <p className="font-bold">{result.signal} · Research signal</p>
            <p className="text-sm">{result.reason} Strategy: {result.strategySignal ?? 'Unavailable'}.</p>
            <DirectionPrediction prediction={result.prediction} />
            <p className="text-sm text-foreground/70">
                {result.backtests.length ? 'Recent saved runs for this stock and strategy inform context.' : 'Saved backtest evidence is unavailable for this selection.'}
            </p>
            <ul className="text-sm">{result.backtests.map(item => <li key={item.id}>
                Run #{item.id} · {item.startDate} to {item.endDate} · Return {Number.isFinite(item.totalReturn) ? `${item.totalReturn.toFixed(2)}%` : 'Unavailable'}
            </li>)}</ul>
        </>}
    </Panel>;
}
