import { useEffect, useState } from 'react';
import { api, buttonClass, fieldClass, Field, Panel, primaryClass, RequestStatus, useRequest } from '../intelligence/shared';
import DirectionEvidence, { DirectionDataset, DirectionPrediction } from './DirectionEvidence';

const timeout = 25000;
const running = jobs => jobs?.find(job => job.status === 'RUNNING');

export default function DirectionAnalysis({ symbol }) {
    const [stock, setStock] = useState(symbol || 'POLYCAB');
    const [years, setYears] = useState(3);
    const [horizon, setHorizon] = useState(10);
    const [version, setVersion] = useState('');
    const [service, loadService] = useRequest();
    const [jobs, loadJobs] = useRequest();
    const [models, loadModels] = useRequest();
    const [report, loadReport] = useRequest();
    const [training, train] = useRequest();
    const [analysis, analyze] = useRequest();
    const [job, setJob] = useState(null);
    const input = { symbol: stock.trim().toUpperCase(), years, horizon };
    const refreshModels = () => loadModels(signal => api('/ml/direction/models', { signal }));
    const openReport = id => loadReport(signal => api('/ml/direction/models/' + id, { signal }));
    const refreshJobs = () => loadJobs(signal => api('/ml/direction/jobs', { signal }));
    const refreshService = () => loadService(signal => api('/ml/status', { signal }));

    useEffect(() => {
        refreshService();
        refreshModels();
        refreshJobs();
        // Initial load for this account.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const activeId = job?.status === 'RUNNING' ? job.jobId : running(jobs.data?.jobs)?.jobId;
    useEffect(() => {
        if (!activeId) return undefined;
        let stopped = false;
        let timer;
        const controller = new AbortController();
        async function poll() {
            try {
                const { jobs: current } = await api('/ml/direction/jobs', { signal: controller.signal });
                if (stopped) return;
                const latest = current.find(item => item.jobId === activeId);
                if (latest) setJob(latest);
                if (latest && latest.status !== 'RUNNING') {
                    refreshJobs();
                    refreshModels();
                    if (latest.modelVersion) {
                        setVersion(latest.modelVersion);
                        openReport(latest.modelVersion);
                    }
                    return;
                }
            } catch {
                if (stopped) return;
            }
            timer = setTimeout(poll, 2000);
        }
        poll();
        return () => { stopped = true; clearTimeout(timer); controller.abort(); };
        // The active job ID is stable while individual progress fields update.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeId]);

    const enabled = service.data?.serviceStatus === 'AVAILABLE';
    const canTrain = enabled && service.data?.canTrain;
    const normalized = input.symbol.includes('.') ? input.symbol : input.symbol + '.NS';
    const compatible = (models.data?.models ?? []).filter(row => row.symbol === normalized && row.years === years && row.horizon === horizon);
    const selected = compatible.find(row => row.modelVersion === version);
    const shownReport = report.data?.model;
    const shownPrediction = analysis.data?.symbol === normalized && analysis.data?.years === years
        && analysis.data?.horizon === horizon && (!selected || analysis.data.modelVersion === version) ? analysis.data : null;
    const submitTraining = force => train(async signal => {
        const state = await api('/ml/direction/train', { method: 'POST', data: { ...input, force }, timeout, signal });
        setJob(state);
        if (state.status === 'REUSED') {
            setVersion(state.modelVersion);
            openReport(state.modelVersion);
        }
        return state;
    });
    const submitAnalysis = () => analyze(async signal => {
        const value = await api('/ml/direction/analyze', {
            method: 'POST', data: { ...input, ...(selected && { version }) }, timeout, signal
        });
        if (value.modelVersion) openReport(value.modelVersion);
        return value;
    });

    return <Panel title="Stock Direction Analysis">
        <RequestStatus state={service} retry={refreshService} />
        {service.data && !enabled && <p role="status">The ML service is unavailable or unconfigured.</p>}
        {enabled && !canTrain && <p role="status">Your account can analyse saved models. Training requires an administrator to add your account ID to ML_TRAINER_USER_IDS.</p>}
        <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Stock symbol"><input className={fieldClass} maxLength={28} value={stock} onChange={event => setStock(event.target.value.toUpperCase())} /></Field>
            <Field label="Historical training period"><select className={fieldClass} value={years} onChange={event => setYears(Number(event.target.value))}>
                {[3, 5, 10].map(value => <option value={value} key={value}>{value} years</option>)}</select></Field>
            <Field label="Prediction horizon"><select className={fieldClass} value={horizon} onChange={event => setHorizon(Number(event.target.value))}>
                {[5, 10, 20].map(value => <option value={value} key={value}>{value} trading days</option>)}</select></Field>
        </div>
        <div className="flex flex-wrap gap-2">
            <button type="button" className={primaryClass} disabled={!canTrain || !stock.trim() || training.loading || Boolean(activeId)}
                onClick={() => submitTraining(false)}>Train Model</button>
            {compatible.length > 0 && <button type="button" className={buttonClass}
                disabled={!canTrain || training.loading || Boolean(activeId)} onClick={() => submitTraining(true)}>Retrain</button>}
            <button type="button" className={buttonClass} disabled={!enabled || !stock.trim() || analysis.loading} onClick={submitAnalysis}>Analyse Stock</button>
        </div>
        <RequestStatus state={training} retry={() => submitTraining(false)} loading="Fetching adjusted daily history and preparing training…" />
        {job && <div className="space-y-2 text-sm" role="status">
            <p>{job.symbol ?? normalized} · {job.horizon ?? horizon} sessions · {job.status.replaceAll('_', ' ')}
                {job.status === 'RUNNING' && job.stage && ` · ${job.stage.replaceAll('_', ' ')}`}</p>
            {job.message && <p>{job.message}</p>}
            {job.status === 'INSUFFICIENT_DATA' && job.dataset && <DirectionDataset data={job.dataset} />}
        </div>}
        <RequestStatus state={analysis} retry={submitAnalysis} loading="Checking latest observation…" />
        {shownPrediction && <DirectionPrediction prediction={shownPrediction} />}
        <details open>
            <summary className="cursor-pointer font-semibold">Saved models for this stock and horizon</summary>
            <RequestStatus state={models} retry={refreshModels} />
            {(compatible.length ? compatible : []).map(model => <button key={model.modelVersion} type="button"
                aria-pressed={version === model.modelVersion} className={`${buttonClass} m-1`} onClick={() => {
                    setVersion(model.modelVersion); openReport(model.modelVersion);
                }}>
                {model.algorithm} · {model.trainingCutoff} · {model.validationStatus === 'APPROVED' ? 'Validated' : 'Research only'}
            </button>)}
            {models.data && !compatible.length && <p className="text-sm">No saved models for this selection.</p>}
        </details>
        <RequestStatus state={report} retry={() => version && openReport(version)} />
        {shownReport?.dataset.symbol === normalized && shownReport.dataset.years === years && shownReport.dataset.horizon === horizon
            && <DirectionEvidence model={shownReport} />}
        <details>
            <summary className="cursor-pointer font-semibold">Training history</summary>
            <RequestStatus state={jobs} retry={refreshJobs} />
            <ul className="space-y-1 text-sm">{(jobs.data?.jobs ?? []).map(item => <li key={item.jobId}>
                {item.symbol} · {item.horizon} sessions · {item.status.replaceAll('_', ' ')} · {new Date(item.startedAt).toLocaleString()}
            </li>)}</ul>
        </details>
    </Panel>;
}
