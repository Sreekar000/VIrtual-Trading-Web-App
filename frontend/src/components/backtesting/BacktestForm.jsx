import React, { useState } from 'react';
import { Field, fieldClass, primaryClass, Panel } from '../intelligence/shared';

const day = 86_400_000;
const number = (value, fallback = null) => value === '' ? fallback : Number(value);
const istDate = time => new Date(time + 19_800_000).toISOString().slice(0, 10);

function Numeric({ label, value, onChange, min, max, step = '0.0001', required = true }) {
    return (
        <Field label={label}>
            <input className={fieldClass} type="number" required={required} value={value} min={min} max={max} step={step}
                onChange={event => onChange(event.target.value)} />
        </Field>
    );
}

export default function BacktestForm({ symbol, initialStrategy, strategies, savedRules, onRun, busy }) {
    const now = Date.now();
    const lastDate = istDate(now - day);
    const [fields, setFields] = useState(() => ({
        symbol, strategy: initialStrategy ?? 'fibonacci-retracement', rule: '', startDate: istDate(now - 365 * day), endDate: lastDate,
        capital: '1000000', sizing: 'percent', percent: initialStrategy ? '100' : '10', shares: '10', brokerage: '0.1',
        slippage: '0.05', stop: '', target: '', potential: Boolean(initialStrategy), fibonacci: initialStrategy === 'fibonacci-retracement' ? '61.8' : '',
        parameters: {}
    }));
    const [error, setError] = useState('');
    const strategy = strategies.find(entry => entry.id === fields.strategy);
    const selectedRule = savedRules.find(rule => String(rule.id) === fields.rule);
    const set = (name, value) => setFields(previous => ({ ...previous, [name]: value }));
    function numeric(name, label, options) {
        return <Numeric label={label} value={fields[name]} onChange={value => set(name, value)} {...options} />;
    }

    function submit(event) {
        event.preventDefault();
        setError('');
        if (!fields.strategy && !fields.rule) return setError('Select a strategy, a rule, or both.');
        if (fields.strategy && !strategy) return setError('Choose an available strategy.');
        if (fields.rule && !selectedRule?.enabled) return setError('Choose an enabled saved rule.');
        if (Date.parse(fields.endDate) - Date.parse(fields.startDate) >= 1826 * day) return setError('Choose a range of up to five years.');
        const parameters = Object.fromEntries(Object.entries(fields.parameters).map(([key, value]) => [key, Number(value)]));
        const resolved = { ...strategy?.defaultParameters, ...parameters };
        if (resolved.fast >= resolved.slow || resolved.oversold >= resolved.overbought
            || (resolved.neighbors !== undefined && resolved.lookback < 2 * resolved.neighbors + 1)) {
            return setError('Check the strategy parameter ordering and lookback.');
        }
        onRun({
            symbol: fields.symbol.trim(), startDate: fields.startDate, endDate: fields.endDate,
            strategyId: fields.strategy || null, strategyParameters: fields.strategy ? parameters : {},
            userRuleId: number(fields.rule), initialCapital: Number(fields.capital),
            ...(fields.sizing === 'percent' ? { positionSizePercent: Number(fields.percent) } : { positionQuantity: Number(fields.shares) }),
            brokeragePercent: Number(fields.brokerage), slippagePercent: Number(fields.slippage),
            stopLossPercent: number(fields.stop), targetPercent: number(fields.target),
            includePotentialSignals: Boolean(fields.strategy && fields.potential),
            fibonacciTriggerPercent: fields.strategy === 'fibonacci-retracement' ? number(fields.fibonacci) : null
        });
    }

    return (
        <Panel title="Configure a backtest">
            <p className="text-sm text-foreground/70">Signals use completed daily candles. Orders from those signals fill at the next available open.</p>
            <form onSubmit={submit} className="space-y-4">
                <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <Field label="NSE or BSE symbol">
                        <input className={fieldClass} value={fields.symbol} required pattern="[A-Z0-9][A-Z0-9\x26\-]{0,24}(\.(NS|BO))?"
                            onChange={event => set('symbol', event.target.value.toUpperCase())} />
                    </Field>
                    <Field label="Strategy">
                        <select className={fieldClass} value={fields.strategy} onChange={event => {
                            setFields(previous => ({ ...previous, strategy: event.target.value, fibonacci: '', parameters: {} }));
                        }}>
                            <option value="">Rule only</option>
                            {strategies.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                        </select>
                    </Field>
                    <Field label="Saved rule">
                        <select className={fieldClass} value={fields.rule} onChange={event => set('rule', event.target.value)}>
                            <option value="">None</option>
                            {savedRules.map(rule => <option key={rule.id} value={rule.id} disabled={!rule.enabled}>
                                {rule.name}{rule.enabled ? '' : ' (disabled)'}
                            </option>)}
                        </select>
                    </Field>
                    <Field label="Start date">
                        <input className={fieldClass} type="date" required value={fields.startDate} max={fields.endDate || lastDate}
                            onChange={event => set('startDate', event.target.value)} />
                    </Field>
                    <Field label="End date">
                        <input className={fieldClass} type="date" required value={fields.endDate} min={fields.startDate} max={lastDate}
                            onChange={event => set('endDate', event.target.value)} />
                    </Field>
                    {numeric('capital', 'Initial capital (₹)', { min: 0.01, max: 1_000_000_000, step: '0.01' })}
                    <Field label="Position sizing">
                        <select className={fieldClass} value={fields.sizing} onChange={event => set('sizing', event.target.value)}>
                            <option value="percent">Percentage of available cash</option>
                            <option value="fixed">Fixed number of shares</option>
                        </select>
                    </Field>
                    {fields.sizing === 'percent'
                        ? numeric('percent', 'Position size (%)', { min: 0.0001, max: 100 })
                        : numeric('shares', 'Shares per trade', { min: 1, max: 100_000_000, step: '1' })}
                    {numeric('brokerage', 'Brokerage per order (%)', { min: 0, max: 10 })}
                    {numeric('slippage', 'Slippage per order (%)', { min: 0, max: 10 })}
                    {numeric('stop', 'Stop-loss (%)', { min: 0.0001, max: 99.9999, required: false })}
                    {numeric('target', 'Target (%)', { min: 0.0001, max: 1000, required: false })}
                    {Object.entries(strategy?.parameters ?? {}).map(([key, spec]) => (
                        <Numeric key={key} label={`Strategy ${key}`} min={spec.min} max={spec.max} step={spec.integer ? '1' : 'any'}
                            value={fields.parameters[key] ?? spec.default}
                            onChange={value => set('parameters', { ...fields.parameters, [key]: value })} />
                    ))}
                    {fields.strategy === 'fibonacci-retracement' && <Field label="Fibonacci trade trigger">
                        <select className={fieldClass} value={fields.fibonacci} onChange={event => set('fibonacci', event.target.value)}>
                            <option value="">Reference levels only</option>
                            {[23.6, 38.2, 50, 61.8, 78.6].map(level => (
                                <option key={level} value={level}>Trade close crosses of {level}%</option>
                            ))}
                        </select>
                    </Field>}
                    {strategy && <label className="flex items-center gap-2 text-sm font-medium">
                        <input type="checkbox" checked={fields.potential} onChange={event => set('potential', event.target.checked)} />
                        Trade on potential signals
                    </label>}
                </fieldset>
                {fields.strategy === 'fibonacci-retracement' && fields.fibonacci === '' && !fields.rule && (
                    <p className="text-sm text-foreground/70">Choose a Fibonacci trade trigger or a saved rule to generate trades.</p>
                )}
                {fields.rule && <p className="text-sm text-foreground/70">Rules use historical technical values. Fundamental values remain unavailable.</p>}
                {error && <p role="alert" className="text-sm text-red-600 dark:text-red-300">{error}</p>}
                <button className={primaryClass} disabled={busy}>{busy ? 'Running backtest…' : 'Run backtest'}</button>
            </form>
        </Panel>
    );
}
