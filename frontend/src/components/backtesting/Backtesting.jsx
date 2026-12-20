import React, { useEffect, useRef, useState } from 'react';
import { api, buttonClass, Panel, RequestStatus, useRequest } from '../intelligence/shared';
import BacktestForm from './BacktestForm';
import BacktestResults, { metrics, runName } from './BacktestResults';

const comparisonMetrics = ['totalReturnPercent', 'winRatePercent', 'profitFactor', 'maximumDrawdownPercent', 'totalTrades', 'finalCapital']
    .map(key => metrics.find(metric => metric[1] === key));

function Comparison({ result }) {
    return (
        <Panel title="Strategy comparison">
            <p className="text-sm text-foreground/70">These runs share the same historical candles and execution assumptions.</p>
            <div className="overflow-x-auto">
                <table className="w-full whitespace-nowrap text-left text-sm">
                    <caption className="sr-only">Performance by saved backtest</caption>
                    <thead className="border-b border-border">
                        <tr><th scope="col" className="p-2">Metric</th>{result.backtests.map(run => (
                            <th key={run.id} scope="col" className="p-2">{runName(run)} (#{run.id})</th>
                        ))}</tr>
                    </thead>
                    <tbody>
                        {comparisonMetrics.map(([label, key, format]) => (
                            <tr key={key} className="border-b border-border/60">
                                <th scope="row" className="p-2">{label}</th>
                                {result.backtests.map(run => <td className="p-2 tabular-nums" key={run.id}>{format(run.metrics[key])}</td>)}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </Panel>
    );
}

export default function Backtesting({ symbol, initialStrategy, catalog, savedRules, retryCatalog, retryRules }) {
    const [history, loadHistory] = useRequest();
    const [result, loadResult] = useRequest();
    const [comparison, loadComparison] = useRequest();
    const [checks, setChecks] = useState([]);
    const [before, setBefore] = useState(null);
    const busyRun = useRef(false);
    const lastRun = useRef();
    const lastComparison = useRef([]);

    function list(cursor = null) {
        setBefore(cursor);
        loadHistory(signal => api('/backtests', { params: cursor ? { before: cursor } : {}, signal }));
    }
    useEffect(() => {
        list();
        // Load the first page on mount.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    function run(payload) {
        if (busyRun.current) return;
        busyRun.current = true;
        lastRun.current = () => run(payload);
        loadResult(async signal => {
            try {
                const { backtest } = await api('/backtests', { method: 'POST', data: payload, signal, timeout: 45000 });
                if (!signal.aborted) list();
                return backtest;
            } finally {
                busyRun.current = false;
            }
        });
    }

    function revisit(id) {
        lastRun.current = () => revisit(id);
        loadResult(async signal => {
            const [details, trades, equity] = await Promise.all([
                api(`/backtests/${id}`, { signal }), api(`/backtests/${id}/trades`, { signal }),
                api(`/backtests/${id}/equity`, { signal })
            ]);
            return { ...details.backtest, ...trades, ...equity };
        });
    }

    function compare(ids) {
        lastComparison.current = ids;
        loadComparison(signal => api('/backtests/compare', { method: 'POST', data: { ids }, signal }));
    }

    return (
        <div className="space-y-5">
            <RequestStatus state={catalog} retry={retryCatalog} loading="Loading strategies…" />
            <RequestStatus state={savedRules} retry={retryRules} loading="Loading saved rules…" />
            <BacktestForm symbol={symbol} initialStrategy={initialStrategy} strategies={catalog.data?.strategies ?? []} savedRules={savedRules.data?.rules ?? []}
                onRun={run} busy={result.loading} />
            <RequestStatus state={result} retry={() => lastRun.current?.()} loading="Loading backtest results…" />
            {result.data && <BacktestResults result={result.data} />}
            <Panel title="Saved backtests">
                <RequestStatus state={history} retry={() => list(before)} loading="Loading saved backtests…" />
                {history.data?.backtests.length === 0 && <p className="text-sm text-foreground/70">Completed runs will appear here.</p>}
                {history.data?.backtests.length > 0 && (
                    <ul className="divide-y divide-border rounded-lg border border-border">
                        {history.data.backtests.map(entry => (
                            <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                                <div>
                                    <p className="text-sm font-semibold">{entry.symbol} · {runName(entry)} · #{entry.id}</p>
                                    <p className="text-xs text-foreground/70">{entry.startDate} to {entry.endDate}</p>
                                </div>
                                <div className="flex items-center gap-3 text-sm">
                                    <label className="flex items-center gap-2">
                                        <input type="checkbox" checked={checks.includes(entry.id)}
                                            aria-label={`Compare run #${entry.id}`}
                                            disabled={!checks.includes(entry.id) && checks.length >= 3}
                                            onChange={event => setChecks(event.target.checked
                                                ? [...checks, entry.id] : checks.filter(id => id !== entry.id))} />
                                        Compare
                                    </label>
                                    <button className={buttonClass} type="button" disabled={result.loading} onClick={() => revisit(entry.id)}>
                                        View run
                                    </button>
                                </div>
                            </li>
                        ))}
                    </ul>
                )}
                <div className="flex flex-wrap items-center gap-2">
                    {before && <button type="button" className={buttonClass} onClick={() => list()}>Latest runs</button>}
                    {history.data?.nextCursor && <button type="button" className={buttonClass} onClick={() => list(history.data.nextCursor)}>Older runs</button>}
                    <button type="button" className={buttonClass} disabled={checks.length < 2 || comparison.loading}
                        onClick={() => compare(checks)}>Compare selected ({checks.length}/3)</button>
                    {checks.length > 0 && <button type="button" className={buttonClass} onClick={() => setChecks([])}>Clear selection</button>}
                </div>
                <RequestStatus state={comparison} retry={() => compare(lastComparison.current)} loading="Comparing saved runs…" />
            </Panel>
            {comparison.data && <Comparison result={comparison.data} />}
        </div>
    );
}
