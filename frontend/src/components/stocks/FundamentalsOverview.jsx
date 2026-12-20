import { useEffect, useState } from 'react';
import { api, Panel, RequestStatus, useRequest } from '../intelligence/shared';

function formatted(metric) {
    if (metric.status === 'NOT_APPLICABLE') return 'Not applicable';
    if (metric.value === null) return 'Unavailable';
    if (metric.currency) {
        return new Intl.NumberFormat('en-IN', { style: 'currency', currency: metric.currency,
            currencyDisplay: 'code', maximumFractionDigits: 2,
            ...(metric.unit === 'money' ? { notation: 'compact' } : {}) }).format(metric.value);
    }
    return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 }).format(metric.value)
        + (metric.unit === 'percent' ? '%' : '×');
}

export default function FundamentalsOverview({ symbol }) {
    const [request, load] = useRequest();
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        load(signal => api(`/fundamentals/${encodeURIComponent(symbol)}`, { signal }));
        // useRequest handles cancellation and this fetch is keyed by symbol and retry.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [symbol, attempt]);

    const snapshot = request.data;
    const groups = new Map();
    for (const metric of Object.values(snapshot?.metrics ?? {})) {
        if (!groups.has(metric.group)) groups.set(metric.group, []);
        groups.get(metric.group).push(metric);
    }
    const issues = snapshot?.diagnostics.filter(part => part.status === 'ERROR') ?? [];
    return (
        <Panel title="Stock fundamentals">
            <RequestStatus state={request} retry={() => setAttempt(value => value + 1)} loading="Loading Yahoo Finance fundamentals…" />
            {snapshot && <>
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-foreground/70">
                    <p>{snapshot.symbol} · {snapshot.source} · Current snapshot</p>
                    <time dateTime={snapshot.retrievedAt}>{new Date(snapshot.retrievedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</time>
                </div>
                {snapshot.status !== 'AVAILABLE' && <p role="status" className="text-sm text-amber-700 dark:text-amber-300">
                    {snapshot.status === 'PARTIAL' ? 'Some fundamentals are unavailable for this stock.' : 'Yahoo Finance did not return usable fundamentals.'}
                </p>}
                {issues.length > 0 && <div className="flex flex-wrap items-center gap-2 text-sm">
                    {issues.map(issue => <span key={issue.name}>{issue.name === 'quoteSummary' ? 'Quote summary' : 'Annual statements'}: {issue.code.toLowerCase().replaceAll('_', ' ')}</span>)}
                    <button type="button" className="rounded border border-border px-2 py-1" onClick={() => setAttempt(value => value + 1)}>Retry fundamentals</button>
                </div>}
                <div className="grid gap-5 xl:grid-cols-2">
                    {[...groups].map(([group, metrics]) => <section key={group} className="min-w-0 rounded-xl border border-border p-3">
                        <h3 className="mb-2 font-semibold">{group}</h3>
                        <dl className="grid grid-cols-2 gap-x-2 divide-y divide-border/60 sm:grid-cols-3">
                            {metrics.map(metric => <div key={metric.label} className="min-w-0 space-y-1 p-2" title={metric.source ?? undefined}>
                                <dt className="text-xs text-foreground/70">{metric.label}</dt>
                                <dd className="break-words text-sm font-semibold tabular-nums">{formatted(metric)}</dd>
                                {metric.period && <dd className="text-xs text-foreground/60">{metric.period}{metric.asOf && ` · ${metric.asOf}`}</dd>}
                            </div>)}
                        </dl>
                    </section>)}
                </div>
            </>}
        </Panel>
    );
}
