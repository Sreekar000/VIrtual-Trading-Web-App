import React, { useEffect, useState } from 'react';
import { api, buttonClass, describeError, fieldClass, Field, Panel, primaryClass, RequestStatus, useRequest } from '../intelligence/shared';
import { runName } from '../backtesting/BacktestResults';
import ModelEvidence, { DatasetSummary, HistoricalSummary } from './ModelEvidence';

const serviceMessages = {
    ML_NOT_CONFIGURED: 'The ML service is not configured for this app.',
    ML_SERVICE_UNAVAILABLE: 'The ML service is currently unavailable.'
};
const statuses = {
    MODEL_NOT_TRAINED: 'No model has been trained for this account.',
    MODEL_NOT_VALIDATED: 'The model did not pass the out-of-sample validation gate.',
    MODEL_UNAVAILABLE: 'The saved model could not be loaded.',
    INSUFFICIENT_DATA: 'There is insufficient support for this analysis.',
    NO_ENTRY_SIGNAL: 'The selected execution profile did not produce an entry signal at the latest close.'
};
const dataMessages = {
    UNSEEN_PROFILE: 'This execution profile is absent from the evaluated dataset.',
    LOW_PROFILE_SUPPORT: 'This profile has fewer than 15 eligible historical trades.',
    MODEL_CONTAINS_LATER_OUTCOMES: 'The decision date must come after the model’s last recorded outcome.',
    MISSING_TECHNICAL_FEATURES: 'The current history lacks a required technical indicator.',
    HISTORY_REQUIRED: 'The historical data service did not return a usable daily series.'
};
const pct = value => value == null ? '—' : `${value.toFixed(2)}%`;

function Recommendation({ result, reloadRules }) {
    const [decision, setDecision] = useState('');
    const [state, save] = useRequest();
    const suggestion = result.recommendation;
    if (!suggestion) return <p className="text-sm text-foreground/70">No strategy modification met the evidence requirements for this profile.</p>;
    const confirm = () => save(async signal => {
        const response = await api('/ml/recommendations/save', {
            method: 'POST', data: { version: result.modelVersion, profileId: result.profileId, suggestionId: suggestion.id }, signal
        });
        reloadRules();
        return response;
    });
    return (
        <div className="space-y-2 rounded-lg border border-border p-3 text-sm">
            <h3 className="font-semibold">Strategy modification hypothesis</h3>
            <p>{suggestion.originalConditions.length
                ? `Original rule: ${suggestion.originalConditions.map(item => `${item.indicator} ${item.operator} ${item.threshold}`).join(' AND ')}.`
                : 'Original setup: entry signals from the selected strategy.'}</p>
            <p>Suggested additional condition: RSI ≥ {suggestion.condition.threshold}.</p>
            <p>{suggestion.reason}</p>
            <p>Validation status: evaluated against the original entries on a separate historical holdout.</p>
            <p>Final test retained {suggestion.test.filtered.completedTrades} of {suggestion.test.original.completedTrades} trades.
                Mean net return moved from {pct(suggestion.test.original.averageNetReturn)} to {pct(suggestion.test.filtered.averageNetReturn)}.</p>
            <p className="text-foreground/70">{suggestion.limitation}</p>
            {state.data ? <p role="status">Saved a separate rule. Apply it in a fresh backtest to evaluate the change.</p>
                : decision === 'rejected' ? <p role="status">Suggestion rejected for this review.</p>
                    : <div className="flex flex-wrap gap-2">
                        <button type="button" className={buttonClass} disabled={state.loading} onClick={confirm}>Accept and save as a new rule</button>
                        <button type="button" className={buttonClass} disabled={state.loading} onClick={() => setDecision('rejected')}>Reject</button>
                    </div>}
            <RequestStatus state={state} retry={confirm} loading="Saving a separate rule…" />
        </div>
    );
}

export default function MlAnalysis({ symbol, strategyId, reloadRules }) {
    const [service, loadService] = useRequest();
    const [runs, loadRuns] = useRequest();
    const [models, loadModels] = useRequest();
    const [model, loadModel] = useRequest();
    const [analysis, analyze] = useRequest();
    const [validation, validate] = useRequest();
    const [training, start] = useRequest();
    const [progress, setProgress] = useState(null);
    const [pollError, setPollError] = useState('');
    const [pollRetry, setPollRetry] = useState(0);
    const [entries, setEntries] = useState([]);
    const [cursor, setCursor] = useState(null);
    const [selected, setSelected] = useState('');
    const [chosen, setChosen] = useState([]);
    const [version, setVersion] = useState('');

    const refreshService = () => loadService(signal => api('/ml/status', { signal }));
    const refreshModels = () => loadModels(signal => api('/ml/models', { signal }));
    function page(before = null) {
        loadRuns(async signal => {
            const response = await api('/backtests', { signal, params: before ? { before } : {} });
            if (!signal.aborted) {
                setEntries(previous => before ? [...previous, ...response.backtests.filter(run => !previous.some(item => item.id === run.id))] : response.backtests);
                setCursor(response.nextCursor);
                const match = response.backtests.find(run => run.symbol.replace(/\.NS$/, '') === symbol.replace(/\.NS$/, '')
                    && run.strategyId === strategyId);
                setSelected(previous => previous || String(match?.id ?? response.backtests[0]?.id ?? ''));
            }
            return response;
        });
    }

    useEffect(() => {
        refreshService();
        page();
        // Load saved execution profiles and service status when this section opens.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    useEffect(() => {
        if (service.data?.serviceStatus === 'AVAILABLE') refreshModels();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [service.data?.serviceStatus]);
    useEffect(() => {
        if (service.data?.serviceStatus !== 'AVAILABLE' || !service.data.canTrain) return undefined;
        const controller = new AbortController();
        api('/ml/training/latest', { signal: controller.signal })
            .then(({ job }) => { if (!controller.signal.aborted) setProgress(previous => previous ?? job); })
            .catch(() => {});
        return () => controller.abort();
    }, [service.data]);
    useEffect(() => {
        if (models.data?.models.length) setVersion(previous => previous || models.data.models[0].modelVersion);
    }, [models.data]);
    useEffect(() => {
        if (version) loadModel(signal => api(`/ml/models/${version}`, { signal }).then(result => result.model));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [version]);

    const jobId = progress?.jobId;
    const jobStatus = progress?.status;
    useEffect(() => {
        if (!jobId || jobStatus !== 'RUNNING') return undefined;
        const controller = new AbortController();
        let timer;
        async function poll() {
            try {
                const job = await api(`/ml/training/${jobId}`, { signal: controller.signal });
                if (controller.signal.aborted) return;
                setProgress(job);
                setPollError('');
                if (job.status === 'RUNNING') timer = setTimeout(poll, 2000);
                if (job.status === 'COMPLETED') { refreshModels(); setVersion(job.modelVersion); }
            } catch (error) {
                if (!controller.signal.aborted) setPollError(describeError(error));
            }
        }
        poll();
        return () => { controller.abort(); clearTimeout(timer); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [jobId, jobStatus, pollRetry]);

    function runTraining(ids) {
        start(async signal => {
            const job = await api('/ml/train', { method: 'POST', data: { runIds: ids }, signal, timeout: 15000 });
            if (!signal.aborted) { setPollError(''); setProgress(job); }
            return job;
        });
    }
    function validateDataset(ids) {
        validate(signal => api('/ml/dataset/validate', { method: 'POST', data: { runIds: ids }, signal, timeout: 15000 }));
    }
    function analyzeProfile(id) {
        analyze(signal => api('/ml/analyze', { method: 'POST', data: { runId: Number(id) }, signal, timeout: 15000 }));
    }

    const [lastAnalysis, setLastAnalysis] = useState('');
    const [lastTraining, setLastTraining] = useState([]);
    const [lastValidation, setLastValidation] = useState([]);
    const available = service.data?.serviceStatus === 'AVAILABLE';
    const result = analysis.data;
    return (
        <div className="space-y-5">
            <Panel title="ML strategy analysis">
                <RequestStatus state={service} retry={refreshService} />
                {service.data && !available && <div className="flex items-center gap-3 text-sm">
                    <p role="status">{serviceMessages[service.data.serviceStatus] ?? 'The ML service is unavailable.'}</p>
                    <button type="button" className={buttonClass} onClick={refreshService}>Retry connection</button>
                </div>}
                <RequestStatus state={runs} retry={() => page()} loading="Loading saved backtest profiles…" />
                {runs.data && !entries.length && <p className="text-sm text-foreground/70">Run a backtest to create an execution profile.</p>}
                {entries.length > 0 && <div className="flex flex-wrap items-end gap-3">
                    <div className="min-w-0 flex-1"><Field label="Saved execution profile">
                        <select className={fieldClass} value={selected} onChange={event => setSelected(event.target.value)}>
                            {entries.map(run => <option key={run.id} value={run.id}>{run.symbol} · {runName(run)} · #{run.id}</option>)}
                        </select>
                    </Field></div>
                    {cursor && <button type="button" className={buttonClass} disabled={runs.loading} onClick={() => page(cursor)}>Load older runs</button>}
                    <button type="button" className={primaryClass} disabled={!available || !selected || analysis.loading}
                        onClick={() => { setLastAnalysis(selected); analyzeProfile(selected); }}>Analyse execution profile</button>
                </div>}
                <RequestStatus state={analysis} retry={() => analyzeProfile(lastAnalysis)} loading="Analysing latest completed candles…" />
                {result && <div className="space-y-3 rounded-lg border border-border p-3 text-sm" aria-live="polite">
                    <p className="font-semibold">{result.symbol} · {result.strategyId}{result.dataTimestamp ? ` · ${result.dataTimestamp}` : ''}</p>
                    {result.positiveOutcomeProbability != null
                        ? <p className="text-lg font-semibold">{pct(result.positiveOutcomeProbability * 100)} estimated probability of positive net outcome</p>
                        : <p>{statuses[result.analysisStatus] ?? result.analysisStatus.replaceAll('_', ' ')}</p>}
                    <p className="text-foreground/70">{result.historicalSampleSize} historical trades for this profile
                        {result.modelVersion ? ` · ${result.modelVersion} · ${result.validationStatus?.replaceAll('_', ' ')}` : ''}</p>
                    {dataMessages[result.dataStatus] && <p className="text-foreground/70">{dataMessages[result.dataStatus]}</p>}
                    {result.historicalThrough && <p className="text-foreground/70">Historical cohort through {result.historicalThrough}.</p>}
                    <HistoricalSummary stats={result.historical} />
                    {result.limitations?.length > 0 && <ul className="list-disc space-y-1 pl-4 text-foreground/70">
                        {result.limitations.map(item => <li key={item}>{item}</li>)}
                    </ul>}
                    <Recommendation key={`${result.modelVersion}:${result.profileId}`} result={result} reloadRules={reloadRules} />
                </div>}
            </Panel>
            {service.data?.canTrain && <Panel title="Training">
                <p className="text-sm text-foreground/70">Choose up to 16 completed backtests. Training and evaluation use completed trade outcomes in chronological order.</p>
                <ul className="max-h-64 space-y-2 overflow-y-auto">
                    {entries.map(run => <li key={run.id}><label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" checked={chosen.includes(run.id)}
                            disabled={(!chosen.includes(run.id) && chosen.length >= 16) || jobStatus === 'RUNNING'}
                            onChange={event => setChosen(event.target.checked ? [...chosen, run.id] : chosen.filter(id => id !== run.id))} />
                        {run.symbol} · {runName(run)} · #{run.id} · {run.metrics.totalTrades} trades
                    </label></li>)}
                </ul>
                <div className="flex flex-wrap gap-2">
                    <button type="button" className={buttonClass} disabled={!available || !chosen.length || validation.loading}
                        onClick={() => { setLastValidation(chosen); validateDataset(chosen); }}>Validate dataset</button>
                    <button type="button" className={primaryClass} disabled={!available || !chosen.length || training.loading || jobStatus === 'RUNNING'}
                        onClick={() => { setLastTraining(chosen); runTraining(chosen); }}>Train models</button>
                </div>
                <RequestStatus state={validation} retry={() => validateDataset(lastValidation)} />
                <RequestStatus state={training} retry={() => runTraining(lastTraining)} />
                {validation.data && <>
                    <p className="text-sm font-semibold" role="status">{validation.data.message ?? 'Dataset passed temporal-split checks.'}</p>
                    <DatasetSummary dataset={validation.data.dataset} />
                </>}
                {progress && <>
                    <p role="status" className="text-sm font-semibold">Training {progress.status.toLowerCase().replaceAll('_', ' ')}. {progress.message}</p>
                    <DatasetSummary dataset={progress.dataset} />
                </>}
                {pollError && <div role="alert" className="flex items-center gap-2 text-sm">
                    {pollError}<button type="button" className={buttonClass} onClick={() => setPollRetry(pollRetry + 1)}>Retry status</button>
                </div>}
            </Panel>}
            {available && <Panel title="Model versions">
                <RequestStatus state={models} retry={refreshModels} />
                {models.data?.models.length === 0 && <p className="text-sm text-foreground/70">{models.data.registryStatus === 'UNAVAILABLE' ? 'The model registry could not load its saved reports.' : 'No completed model evaluations yet.'}</p>}
                {models.data?.models.length > 0 && <Field label="Model version">
                    <select className={fieldClass} value={version} onChange={event => setVersion(event.target.value)}>
                        {models.data.models.map(entry => <option value={entry.modelVersion} key={entry.modelVersion}>
                            {entry.algorithm} · {new Date(entry.trainedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                        </option>)}
                    </select>
                </Field>}
                <RequestStatus state={model} retry={() => loadModel(signal => api(`/ml/models/${version}`, { signal }).then(response => response.model))} />
            </Panel>}
            {available && <ModelEvidence model={model.data} />}
        </div>
    );
}
