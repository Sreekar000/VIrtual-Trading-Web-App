import { useEffect, useState } from 'react';
import { api, buttonClass, fieldClass, Field, Panel, primaryClass, RequestStatus, useRequest } from '../shared';
import { Patterns, Ranking, Trend } from './Panels';
import MarketBehaviour from './MarketBehaviour';

const submit = (path, data, signal) => api(`/unified/${path}`, { method: 'POST', data, signal, timeout: 90000 });

function PanelRequest({ title, endpoint, request, component: Content, contentProps }) {
    const [state, run] = useRequest();
    const reload = () => run(signal => endpoint === 'trend'
        ? api(`/unified/trend/${encodeURIComponent(request.symbol)}`, { signal, timeout: 25000 })
        : submit(endpoint, request, signal));
    useEffect(() => {
        reload();
        // This component is keyed by the submitted request.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return <Panel title={title}><RequestStatus state={state} retry={reload} />
        {state.data && <Content data={state.data} {...contentProps} />}</Panel>;
}

function StrategyIntelligence({ request, catalog, openBacktest, state, load }) {
    const [service, loadService] = useRequest();
    const [training, train] = useRequest();
    const [job, setJob] = useState(null);
    const [pollError, setPollError] = useState('');
    const reload = () => load(signal => submit('rank', request, signal));
    const status = () => loadService(signal => api('/ml/status', { signal }));
    const start = force => train(async signal => {
        const result = await submit('train', { ...request, force }, signal);
        if (!signal.aborted) setJob(result);
        if (result.status === 'REUSED' && !signal.aborted) reload();
        return result;
    });
    useEffect(() => {
        reload();
        loadService(async signal => {
            const serviceInfo = await api('/ml/status', { signal });
            if (serviceInfo.serviceStatus === 'AVAILABLE') {
                const { jobs } = await api('/unified/jobs', { signal });
                const running = jobs.find(item => item.symbol === (request.symbol.includes('.') ? request.symbol : request.symbol + '.NS')
                    && item.years === request.years && item.status === 'RUNNING');
                if (running && !signal.aborted) setJob(running);
            }
            return serviceInfo;
        });
        // The parent remounts this panel when the submitted stock or period changes.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    const id = job?.status === 'RUNNING' ? job.jobId : null;
    useEffect(() => {
        if (!id) return undefined;
        let timer;
        const controller = new AbortController();
        async function poll() {
            try {
                const { jobs } = await api('/unified/jobs', { signal: controller.signal });
                if (controller.signal.aborted) return;
                const item = jobs.find(row => row.jobId === id);
                if (item) setJob(item);
                setPollError('');
                if (item && item.status !== 'RUNNING') {
                    reload();
                    return;
                }
            } catch (error) {
                if (controller.signal.aborted) return;
                setPollError(error.message);
            }
            timer = setTimeout(poll, 2400);
        }
        poll();
        return () => { clearTimeout(timer); controller.abort(); };
        // The job ID remains unchanged when progress updates.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id]);

    const canTrain = service.data?.serviceStatus === 'AVAILABLE' && service.data.canTrain;
    return <Panel title="Strategy comparison">
        <RequestStatus state={state} retry={reload} loading="Comparing how strategies performed after costs…" />
        {state.data && <Ranking data={state.data} catalog={catalog} openBacktest={openBacktest} />}
        <details className="space-y-3 rounded-lg border border-border p-3">
            <summary className="cursor-pointer font-semibold">Strategy model training</summary>
            <p className="text-sm text-foreground/70">Training tests whether the model can improve on simple historical comparisons. The strategy comparison still works with historical results alone.</p>
            <div className="flex flex-wrap gap-2">
                <button type="button" className={primaryClass} disabled={!canTrain || training.loading || Boolean(id)}
                    onClick={() => start(false)}>Train strategy model</button>
                {state.data?.evaluation && <button type="button" className={buttonClass}
                    disabled={!canTrain || training.loading || Boolean(id)} onClick={() => start(true)}>Retrain</button>}
            </div>
            {service.data?.serviceStatus === 'AVAILABLE' && !service.data.canTrain && <p className="text-sm">This account can view historical comparisons. Contact the app administrator for model training access.</p>}
            {service.data && service.data.serviceStatus !== 'AVAILABLE' && <p className="text-sm">Model training is currently unavailable.</p>}
            <RequestStatus state={service} retry={status} />
            <RequestStatus state={training} retry={() => start(false)} loading="Preparing costed outcomes for all ten strategies…" />
            {job && <p role="status">{job.status.replaceAll('_', ' ')}{job.status === 'RUNNING' && job.stage ? ` · ${job.stage.replaceAll('_', ' ')}` : ''}
                {job.message ? ` · ${job.message}` : ''}</p>}
            {pollError && <p role="status">Training status temporarily unavailable. Retrying.</p>}
        </details>
    </Panel>;
}

function ResearchResults({ request, catalog, openBacktest }) {
    const [ranking, loadRanking] = useRequest();
    return <div className="space-y-5">
        <p className="text-sm font-semibold text-foreground/70" role="status">Research for {request.symbol} · Up to {request.years} years</p>
        <PanelRequest title="Price trends" endpoint="trend" request={request} component={Trend} />
        <PanelRequest title="Market Behaviour" endpoint="regimes" request={request} component={MarketBehaviour}
            contentProps={{ historicalEvidence: ranking.data?.regimeEvidence, evidenceLoading: ranking.loading,
                evidenceError: ranking.error, catalog }} />
        <PanelRequest title="Similar periods in history" endpoint="patterns" request={request} component={Patterns} />
        <StrategyIntelligence request={request} catalog={catalog} openBacktest={openBacktest} state={ranking} load={loadRanking} />
    </div>;
}

export default function UnifiedDashboard({ openBacktest, catalog }) {
    const [symbol, setSymbol] = useState('POLYCAB.NS');
    const [years, setYears] = useState(5);
    const [request, setRequest] = useState(null);
    return <div className="space-y-5">
        <Panel title="Unified stock research">
            <form className="grid items-end gap-3 sm:grid-cols-3" onSubmit={event => {
                event.preventDefault();
                setRequest(previous => ({ symbol: symbol.trim().toUpperCase(), years, revision: (previous?.revision ?? 0) + 1 }));
            }}>
                <Field label="Stock symbol"><input className={fieldClass} value={symbol} required maxLength={28} onChange={e => setSymbol(e.target.value)} /></Field>
                <Field label="History window"><select className={fieldClass} value={years} onChange={e => setYears(Number(e.target.value))}>
                    <option value={5}>5 years</option><option value={10}>10 years</option>
                </select></Field>
                <button className={primaryClass}>Run unified research</button>
            </form>
            <p className="text-sm text-foreground/70">See how the price has moved, find similar periods and compare strategies after costs. Use .NS for NSE and .BO for BSE.</p>
        </Panel>
        {request && <ResearchResults key={request.revision} request={{ symbol: request.symbol, years: request.years }}
            catalog={catalog} openBacktest={openBacktest} />}
    </div>;
}
