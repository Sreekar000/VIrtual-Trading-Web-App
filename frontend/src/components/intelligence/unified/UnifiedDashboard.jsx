import { useEffect, useState } from 'react';
import { api, buttonClass, fieldClass, Field, Panel, primaryClass, RequestStatus, useRequest } from '../shared';
import { Patterns, Ranking, Regimes, Trend } from './Panels';

const submit = (path, data, signal) => api(`/unified/${path}`, { method: 'POST', data, signal, timeout: 90000 });

function PanelRequest({ title, endpoint, request, component: Content }) {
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
        {state.data && <Content data={state.data} />}</Panel>;
}

function StrategyIntelligence({ request, catalog, openBacktest }) {
    const [state, load] = useRequest();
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

    return <Panel title="Strategy intelligence">
        <div className="flex flex-wrap gap-2">
            <button type="button" className={primaryClass} disabled={!service.data?.canTrain || training.loading || Boolean(id)}
                onClick={() => start(false)}>Train strategy model</button>
            {state.data?.evaluation && <button type="button" className={buttonClass}
                disabled={!service.data?.canTrain || training.loading || Boolean(id)} onClick={() => start(true)}>Retrain</button>}
        </div>
        {service.data && !service.data.canTrain && <p className="text-sm">Training requires an account listed in ML_TRAINER_USER_IDS.</p>}
        <RequestStatus state={service} retry={status} />
        <RequestStatus state={training} retry={() => start(false)} loading="Preparing costed outcomes for all ten strategies…" />
        {job && <p role="status">{job.status.replaceAll('_', ' ')}{job.status === 'RUNNING' && job.stage ? ` · ${job.stage.replaceAll('_', ' ')}` : ''}
            {job.message ? ` · ${job.message}` : ''}</p>}
        {pollError && <p role="status">Training status temporarily unavailable. Retrying.</p>}
        <RequestStatus state={state} retry={reload} loading="Preparing independent historical strategy evidence…" />
        {state.data && <Ranking data={state.data} catalog={catalog} openBacktest={openBacktest} />}
    </Panel>;
}

export default function UnifiedDashboard({ openBacktest, catalog }) {
    const [symbol, setSymbol] = useState('POLYCAB.NS');
    const [years, setYears] = useState(5);
    const [request, setRequest] = useState(null);
    return <div className="space-y-5">
        <Panel title="Unified stock research">
            <form className="grid items-end gap-3 sm:grid-cols-3" onSubmit={event => {
                event.preventDefault();
                setRequest({ symbol: symbol.trim().toUpperCase(), years });
            }}>
                <Field label="Research stock"><input className={fieldClass} value={symbol} required maxLength={28} onChange={e => setSymbol(e.target.value)} /></Field>
                <Field label="Research period"><select className={fieldClass} value={years} onChange={e => setYears(Number(e.target.value))}>
                    <option value={5}>5 years</option><option value={10}>10 years</option>
                </select></Field>
                <button className={primaryClass}>Run unified research</button>
            </form>
            <p className="text-sm text-foreground/70">NSE symbols use .NS and BSE symbols use .BO. Each panel reports its own data coverage.</p>
        </Panel>
        {request && <div key={JSON.stringify(request)} className="space-y-5">
            <PanelRequest title="Technical trend analysis" endpoint="trend" request={request} component={Trend} />
            <PanelRequest title="Historical pattern intelligence" endpoint="patterns" request={request} component={Patterns} />
            <PanelRequest title="Market regime detection" endpoint="regimes" request={request} component={Regimes} />
            <StrategyIntelligence request={request} catalog={catalog} openBacktest={openBacktest} />
            <Panel title="Methodology">
                <details><summary className="cursor-pointer font-semibold">How this dashboard uses historical evidence</summary>
                    <p className="text-sm">Trend scores use observed indicators. Pattern matches use past observations with completed outcomes.
                        Regime clusters describe price and volatility. Strategy models estimate costed 21-session returns only after chronological
                        validation. Cash is included as an alternative. The dashboard never places an order.</p>
                </details>
            </Panel>
        </div>}
    </div>;
}
