import React, { useState } from 'react';
import { api, buttonClass, describeError, fieldClass, Field, formatNumber, Panel, primaryClass, RequestStatus } from './shared';

const fundamentalKeys = ['ROI', 'PE', 'PB', 'ROE', 'ROCE', 'EPS', 'REVENUE_GROWTH', 'DEBT_TO_EQUITY'];
const blankCondition = () => ({ indicator: 'RSI', operator: 'LT', threshold: '' });
const blankRule = () => ({ name: '', logic: 'AND', action: 'BUY', enabled: true, conditions: [blankCondition()] });

function RuleEditor({ draft, setDraft, metadata, busy, save, close }) {
    const set = (key, value) => setDraft(previous => ({ ...previous, [key]: value }));
    const setCondition = (index, key, value) => set('conditions', draft.conditions.map((condition, i) => (
        i === index ? { ...condition, [key]: value } : condition
    )));

    return (
        <form onSubmit={event => { event.preventDefault(); save(); }} className="space-y-3 rounded-lg border border-border p-3">
            <h3 className="font-bold">{draft.id ? 'Edit rule' : 'New rule'}</h3>
            <fieldset disabled={busy} className="space-y-3">
                <Field label="Rule name">
                    <input className={fieldClass} required maxLength={100} value={draft.name} onChange={event => set('name', event.target.value)} />
                </Field>
                <div className="grid grid-cols-2 gap-2">
                    <Field label="Match">
                        <select className={fieldClass} value={draft.logic} onChange={event => set('logic', event.target.value)}>
                            <option value="AND">All conditions (AND)</option><option value="OR">Any condition (OR)</option>
                        </select>
                    </Field>
                    <Field label="Action when matched">
                        <select className={fieldClass} value={draft.action} onChange={event => set('action', event.target.value)}>
                            {metadata.actions.map(action => <option key={action}>{action}</option>)}
                        </select>
                    </Field>
                </div>
                <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={draft.enabled} onChange={event => set('enabled', event.target.checked)} /> Enabled
                </label>
                {draft.conditions.map((condition, index) => (
                    <fieldset key={index} className="grid gap-2 rounded-lg border border-border p-2 sm:grid-cols-2">
                        <legend className="px-1 text-xs font-semibold">Condition {index + 1}</legend>
                        <Field label="Indicator">
                            <select className={fieldClass} value={condition.indicator} onChange={event => setCondition(index, 'indicator', event.target.value)}>
                                {Object.entries(metadata.indicators).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                            </select>
                        </Field>
                        <Field label="Operator">
                            <select className={fieldClass} value={condition.operator} onChange={event => setCondition(index, 'operator', event.target.value)}>
                                {Object.entries(metadata.operators).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                            </select>
                        </Field>
                        <Field label="Threshold">
                            <input className={fieldClass} type="number" step="any" required value={condition.threshold}
                                onChange={event => setCondition(index, 'threshold', event.target.value)} />
                        </Field>
                        <button type="button" className={`${buttonClass} self-end`} disabled={draft.conditions.length === 1}
                            onClick={() => set('conditions', draft.conditions.filter((_, i) => i !== index))}>Remove condition</button>
                    </fieldset>
                ))}
                <div className="flex flex-wrap gap-2">
                    <button type="button" className={buttonClass} disabled={draft.conditions.length >= 20}
                        onClick={() => set('conditions', [...draft.conditions, blankCondition()])}>Add condition</button>
                    <button className={primaryClass}>{busy ? 'Saving…' : 'Save rule'}</button>
                    <button type="button" className={buttonClass} onClick={close}>Cancel</button>
                </div>
            </fieldset>
        </form>
    );
}

function RuleResults({ data, metadata }) {
    return (
        <div className="space-y-3">
            <p className="text-sm text-foreground/70">
                {data.symbol}{data.technicalAsOf && ` · Technical values as of ${data.technicalAsOf}`}
            </p>
            {data.warnings.map(warning => <p key={warning} className="text-sm text-amber-700 dark:text-amber-300">{warning}</p>)}
            {!data.results.length && <p className="text-sm">Create a saved rule to evaluate this stock.</p>}
            {data.results.map(rule => (
                <article key={rule.ruleId} className="space-y-2 rounded-lg border border-border p-3">
                    <h3 className="font-bold">{rule.ruleName}</h3>
                    <p className="text-sm font-semibold">{rule.overallResult.replaceAll('_', ' ')} · {rule.action}</p>
                    {rule.overallResult !== 'DISABLED' && (
                        <p className="text-xs text-foreground/70">
                            {rule.conditionsPassed} passed · {rule.conditionsFailed} failed · {rule.missingData.length} missing · Configured action {rule.configuredAction}
                        </p>
                    )}
                    <ul className="space-y-2 text-sm">
                        {rule.conditions.map((condition, index) => (
                            <li key={index} className="rounded-lg bg-background/70 p-2">
                                <p className="font-medium">
                                    {metadata?.indicators[condition.indicator] ?? condition.indicator} · {metadata?.operators[condition.operator] ?? condition.operator} {formatNumber(condition.threshold)}
                                </p>
                                <p className="text-foreground/75">Actual {formatNumber(condition.actual)} · {condition.status.replaceAll('_', ' ')}</p>
                                {condition.operator.startsWith('CROSSES_') && <p className="text-foreground/75">Previous {formatNumber(condition.previousActual)}</p>}
                                {data.fundamentalsSources[condition.indicator] && <p className="text-xs text-foreground/65">{data.fundamentalsSources[condition.indicator]}</p>}
                            </li>
                        ))}
                    </ul>
                </article>
            ))}
        </div>
    );
}

export default function RulesPanel({ saved, metadata, reload, state, retry, apply, canApply, values, setValues, previousValues, setPreviousValues }) {
    const [draft, setDraft] = useState(null);
    const [confirmId, setConfirmId] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const rules = saved.data?.rules ?? [];
    const schema = metadata.data;
    const fundamentalInUse = fundamentalKeys.filter(key => rules.some(rule => rule.enabled
        && rule.conditions.some(condition => condition.indicator === key)));
    const priorInUse = fundamentalInUse.filter(key => rules.some(rule => rule.enabled
        && rule.conditions.some(condition => condition.indicator === key && condition.operator.startsWith('CROSSES_'))));

    async function mutate(path, options, after) {
        setBusy(true);
        setError('');
        try {
            await api(path, options);
            after();
            reload.rules();
        } catch (error) {
            setError(describeError(error));
        } finally {
            setBusy(false);
        }
    }

    function save() {
        const data = { ...draft, conditions: draft.conditions.map(condition => ({ ...condition, threshold: Number(condition.threshold) })) };
        const path = draft.id ? `/rules/${draft.id}` : '/rules';
        return mutate(path, { method: draft.id ? 'PUT' : 'POST', data }, () => setDraft(null));
    }

    return (
        <Panel title="User-defined rules">
            <RequestStatus state={saved} retry={reload.rules} />
            <RequestStatus state={metadata} retry={reload.metadata} />
            <div className="flex flex-wrap items-center gap-2">
                <button type="button" className={primaryClass} disabled={!schema || busy} onClick={() => setDraft(blankRule())}>Create rule</button>
                <button type="button" className={buttonClass} disabled={!canApply || state.loading || !rules.length}
                    onClick={() => apply()}>Evaluate saved rules</button>
            </div>
            {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
            {draft && schema && <RuleEditor draft={draft} setDraft={setDraft} metadata={schema} save={save} busy={busy} close={() => setDraft(null)} />}
            {saved.data && !rules.length && <p className="text-sm text-foreground/65">No saved rules yet.</p>}
            {rules.length > 0 && (
                <ul className="space-y-2">
                    {rules.map(rule => (
                        <li key={rule.id} className="rounded-lg border border-border p-3">
                            <p className="break-words text-sm font-semibold">{rule.name}</p>
                            <p className="mb-2 text-xs text-foreground/65">{rule.enabled ? 'Enabled' : 'Disabled'} · {rule.logic} · {rule.action}</p>
                            <div className="flex flex-wrap gap-2">
                                <button type="button" className={buttonClass} disabled={!canApply || state.loading} onClick={() => apply(rule.id)}>Apply rule</button>
                                <button type="button" className={buttonClass} disabled={!schema || busy} onClick={() => setDraft(rule)}>Edit</button>
                                <button type="button" className={buttonClass} disabled={busy}
                                    onClick={() => mutate(`/rules/${rule.id}`, { method: 'PATCH', data: { enabled: !rule.enabled } }, () => {
                                        if (draft?.id === rule.id) setDraft({ ...draft, enabled: !rule.enabled });
                                    })}>{rule.enabled ? 'Disable' : 'Enable'}</button>
                                <button type="button" className={buttonClass} disabled={busy} onClick={() => setConfirmId(rule.id)}>Delete</button>
                            </div>
                            {confirmId === rule.id && (
                                <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                                    <span>Delete {rule.name}?</span>
                                    <button type="button" className={buttonClass} disabled={busy}
                                        onClick={() => mutate(`/rules/${rule.id}`, { method: 'DELETE' }, () => {
                                            setConfirmId(null);
                                            if (draft?.id === rule.id) setDraft(null);
                                        })}>Confirm delete</button>
                                    <button type="button" className={buttonClass} onClick={() => setConfirmId(null)}>Cancel</button>
                                </div>
                            )}
                        </li>
                    ))}
                </ul>
            )}
            {fundamentalInUse.length > 0 && (
                <details open={fundamentalInUse.includes('ROI') || fundamentalInUse.includes('ROCE')}>
                    <summary className="text-sm font-semibold">Supply fundamental values</summary>
                    <p className="my-2 text-sm text-foreground/75">
                        Optional values apply to this request. ROI, ROCE, and previous fundamentals require a supplied value.
                    </p>
                    <div className="grid gap-2 sm:grid-cols-2">
                        {fundamentalInUse.map(key => (
                            <Field key={key} label={schema?.indicators[key] ?? key}>
                                <input className={fieldClass} type="number" step="any" disabled={!canApply} value={values[key] ?? ''}
                                    onChange={event => setValues({ ...values, [key]: event.target.value })} />
                            </Field>
                        ))}
                        {priorInUse.map(key => (
                            <Field key={key} label={`Previous ${schema?.indicators[key] ?? key}`}>
                                <input className={fieldClass} type="number" step="any" disabled={!canApply} value={previousValues[key] ?? ''}
                                    onChange={event => setPreviousValues({ ...previousValues, [key]: event.target.value })} />
                            </Field>
                        ))}
                    </div>
                </details>
            )}
            <RequestStatus state={state} retry={retry} loading="Evaluating saved rules…" />
            {state.data && <RuleResults data={state.data} metadata={schema} />}
        </Panel>
    );
}
