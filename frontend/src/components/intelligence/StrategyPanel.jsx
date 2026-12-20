import React, { useState } from 'react';
import { buttonClass, fieldClass, Field, formatNumber, Panel, primaryClass, RequestStatus } from './shared';

function Values({ values }) {
    return (
        <dl className="grid grid-cols-2 gap-x-5 gap-y-2 text-sm">
            {Object.entries(values).map(([key, value]) => (
                <div key={key} className="min-w-0">
                    <dt className="break-words text-foreground/60">{key.replace(/([a-z])([A-Z])/g, '$1 $2')}</dt>
                    <dd className="font-semibold tabular-nums">
                        {value !== null && typeof value === 'object' ? <Values values={value} /> : formatNumber(value)}
                    </dd>
                </div>
            ))}
        </dl>
    );
}

export default function StrategyPanel({ catalog, retryCatalog, selected, setSelected, parameters, setParameters, apply, state, retry, canApply }) {
    const [search, setSearch] = useState('');
    const [category, setCategory] = useState('');
    const strategies = catalog.data?.strategies ?? [];
    const categories = [...new Set(strategies.map(strategy => strategy.category))];
    const visible = strategies.filter(strategy => (!category || strategy.category === category)
        && `${strategy.name} ${strategy.description} ${strategy.indicators.join(' ')}`.toLowerCase().includes(search.trim().toLowerCase()));
    const strategy = strategies.find(item => item.id === selected);
    return (
        <Panel title="Strategy library">
            <RequestStatus state={catalog} retry={retryCatalog} />
            {strategies.length > 0 && <>
                <div className="grid gap-2 sm:grid-cols-2">
                    <Field label="Search strategies"><input className={fieldClass} type="search" value={search} onChange={event => setSearch(event.target.value)} /></Field>
                    <Field label="Category">
                        <select className={fieldClass} value={category} onChange={event => setCategory(event.target.value)}>
                            <option value="">All categories</option>
                            {categories.map(item => <option key={item}>{item}</option>)}
                        </select>
                    </Field>
                </div>
                <ul className="flex max-h-40 flex-wrap gap-2 overflow-y-auto">
                    {visible.map(item => (
                        <li key={item.id}>
                            <button type="button" className={item.id === selected ? primaryClass : buttonClass} aria-pressed={item.id === selected}
                                onClick={() => { setSelected(item.id); setParameters({}); }}>{item.name}</button>
                        </li>
                    ))}
                </ul>
                {!visible.length && <p className="text-sm">No strategies match the filters.</p>}
            </>}
            {strategy && (
                <form onSubmit={event => { event.preventDefault(); apply(); }} className="space-y-3 border-t border-border pt-4">
                    <div>
                        <h3 className="font-bold">{strategy.name}</h3>
                        <p className="text-sm text-foreground/75">{strategy.description}</p>
                    </div>
                    <details className="rounded-lg border border-border p-3 text-sm">
                        <summary>Methodology and signal definitions</summary>
                        <dl className="mt-2 space-y-2">
                            {[['Indicators', strategy.indicators.join(', ')], ['Calculation', strategy.methodology],
                                ['Entry', strategy.entry], ['Exit', strategy.exit], ['Advantages', strategy.advantages],
                                ['Limitations', strategy.limitations]].map(([label, value]) => (
                                <div key={label}><dt className="font-semibold">{label}</dt><dd className="text-foreground/80">{value}</dd></div>
                            ))}
                        </dl>
                    </details>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        {Object.entries(strategy.parameters).map(([key, spec]) => (
                            <label key={key} className="space-y-1 text-sm font-medium">
                                <span className="block capitalize">{key}</span>
                                <input className={fieldClass} required type="number" min={spec.min} max={spec.max}
                                    step={spec.integer ? 1 : 'any'} value={parameters[key] ?? spec.default}
                                    onChange={event => setParameters({ ...parameters, [key]: event.target.value })} />
                                <span className="block text-xs font-normal text-foreground/65">Default {spec.default}</span>
                            </label>
                        ))}
                    </div>
                    <button className={buttonClass} disabled={!canApply || state.loading}>Apply strategy</button>
                </form>
            )}
            <RequestStatus state={state} retry={retry} loading="Calculating strategy…" />
            {state.data && (
                <div className="space-y-3 rounded-lg border border-border p-3" aria-live="polite">
                    <h3 className="font-semibold">{state.data.strategy} · {state.data.symbol}</h3>
                    <p className="text-sm font-semibold text-primary">{state.data.signal.replaceAll('_', ' ')}</p>
                    <p className="text-sm">{state.data.interpretation}</p>
                    {state.data.asOf && <p className="text-xs text-foreground/65">As of {state.data.asOf} · {state.data.candlesUsed} candles</p>}
                    {state.data.historicalStatus === 'PARTIAL' && <p className="text-sm">Calculated using a partial candle series.</p>}
                    <Values values={state.data.values} />
                    <details className="text-sm"><summary>Applied parameters</summary><Values values={state.data.parameters} /></details>
                </div>
            )}
        </Panel>
    );
}
