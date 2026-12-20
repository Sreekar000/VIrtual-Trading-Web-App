import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import FundamentalsOverview from '../components/stocks/FundamentalsOverview';
import Backtesting from '../components/backtesting/Backtesting';
import HistoricalPanel from '../components/intelligence/HistoricalPanel';
import RulesPanel from '../components/intelligence/RulesPanel';
import StrategyPanel from '../components/intelligence/StrategyPanel';
import { api, buttonClass, Field, fieldClass, Panel, primaryClass, useRequest } from '../components/intelligence/shared';

const UnifiedDashboard = React.lazy(() => import('../components/intelligence/unified/UnifiedDashboard'));
const MlAnalysis = React.lazy(() => import('../components/ml/MlModes'));
const DirectionResearch = React.lazy(() => import('../components/ml/DirectionResearch'));

const periods = { '1m': '1 month', '3m': '3 months', '6m': '6 months', '1y': '1 year', '2y': '2 years', '5y': '5 years', custom: 'Custom dates' };
const numberFields = values => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== '')
    .map(([key, value]) => [key, Number(value)]));

export default function Intelligence() {
    const [searchParams] = useSearchParams();
    const experimentalDirection = searchParams.get('experiment') === 'direction';
    const [section, setSection] = useState('unified');
    const [backtestPreset, setBacktestPreset] = useState(null);
    const [backtestOpened, setBacktestOpened] = useState(false);
    const [mlOpened, setMlOpened] = useState(false);
    const [symbol, setSymbol] = useState('POLYCAB');
    const [period, setPeriod] = useState('1y');
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const [selection, setSelection] = useState('rsi');
    const [parameters, setParameters] = useState({});
    const [fundamentals, setFundamentals] = useState({});
    const [previousFundamentals, setPreviousFundamentals] = useState({});
    const [request, setRequest] = useState(null);
    const [catalog, loadCatalog] = useRequest();
    const [metadata, loadMetadata] = useRequest();
    const [saved, loadSaved] = useRequest();
    const [history, loadHistory] = useRequest();
    const [strategy, loadStrategy] = useRequest();
    const [rules, loadRules] = useRequest();
    const lastRequests = useRef({});

    const get = (load, path) => load(signal => api(path, { signal }));
    useEffect(() => {
        get(loadCatalog, '/strategies');
        get(loadMetadata, '/rules/metadata');
        get(loadSaved, '/rules');
        // Load the initial library and saved rules on mount.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    function run(component, payload) {
        lastRequests.current[component] = payload;
        const load = { historical: loadHistory, strategy: loadStrategy, rules: loadRules }[component];
        return load(async signal => {
            const result = await api('/intelligence/analyze', {
                method: 'POST', data: { ...payload, include: [component] }, signal
            });
            const response = result.components[component];
            if (response.status === 'ERROR') throw new Error(response.error.message);
            return response.data;
        });
    }

    const retry = component => run(component, lastRequests.current[component]);
    const applyStrategy = current => run('strategy', {
        ...current, strategy: { id: selection, parameters: numberFields(parameters) }
    });
    const applyRules = (current, ruleId, useSuppliedValues = true) => run('rules', {
        ...current, ruleId, fundamentals: numberFields(useSuppliedValues ? fundamentals : {}),
        previousFundamentals: numberFields(useSuppliedValues ? previousFundamentals : {})
    });

    function analyze(event) {
        event.preventDefault();
        const current = { symbol: symbol.trim().toUpperCase(), ...(period === 'custom' ? { from, to } : { period }) };
        const sameRequest = JSON.stringify(request) === JSON.stringify(current);
        if (!sameRequest) {
            setFundamentals({});
            setPreviousFundamentals({});
        }
        setRequest(current);
        run('historical', current);
        applyRules(current, undefined, sameRequest);
        applyStrategy(current);
    }

    return (
        <div className="mx-auto max-w-7xl space-y-5">
            <h1 className="text-2xl font-black md:text-3xl">Stock Intelligence</h1>
            <nav aria-label="Stock Intelligence sections" className="flex flex-wrap gap-2">
                <button type="button" aria-pressed={section === 'unified'} className={section === 'unified' ? primaryClass : buttonClass}
                    onClick={() => setSection('unified')}>Unified intelligence</button>
                <button type="button" aria-pressed={section === 'analysis'} className={section === 'analysis' ? primaryClass : buttonClass}
                    onClick={() => setSection('analysis')}>Stock analysis</button>
                <button type="button" aria-pressed={section === 'backtesting'} className={section === 'backtesting' ? primaryClass : buttonClass}
                    onClick={() => { setBacktestOpened(true); setSection('backtesting'); }}>Backtesting</button>
                <button type="button" aria-pressed={section === 'ml'} className={section === 'ml' ? primaryClass : buttonClass}
                    onClick={() => { setMlOpened(true); setSection('ml'); }}>Advanced ML</button>
            </nav>
            <div hidden={section !== 'unified'}>
                <React.Suspense fallback={<p role="status">Loading unified intelligence…</p>}>
                    <UnifiedDashboard catalog={catalog.data?.strategies ?? []} openBacktest={(stock, strategyId) => {
                        setBacktestPreset(previous => ({ symbol: stock, strategyId, visit: (previous?.visit ?? 0) + 1 }));
                        setBacktestOpened(true);
                        setSection('backtesting');
                    }} />
                </React.Suspense>
            </div>
            <div hidden={section !== 'analysis'}>
                <div className="space-y-5">
                    <Panel title="Choose a stock">
                        <form onSubmit={analyze} className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-5">
                            <Field label="NSE or BSE symbol">
                                <input className={fieldClass} required maxLength={28} placeholder="POLYCAB.NS" value={symbol}
                                    onChange={event => setSymbol(event.target.value.toUpperCase())} />
                            </Field>
                            <Field label="Historical period">
                                <select className={fieldClass} value={period} onChange={event => setPeriod(event.target.value)}>
                                    {Object.entries(periods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                                </select>
                            </Field>
                            {period === 'custom' && <>
                                <Field label="From"><input className={fieldClass} required type="date" max={to || undefined} value={from} onChange={event => setFrom(event.target.value)} /></Field>
                                <Field label="To"><input className={fieldClass} required type="date" min={from || undefined} value={to} onChange={event => setTo(event.target.value)} /></Field>
                            </>}
                            <button className={primaryClass}>Analyse stock</button>
                        </form>
                        <p className="text-xs text-foreground/65">
                            Daily candles use completed calendar dates in IST. Add .BO for BSE. Symbols without a suffix use NSE.
                        </p>
                        {request && <p className="text-sm font-semibold" role="status">Analysis for {request.symbol} · {request.period ? periods[request.period] : `${request.from} to ${request.to}`}</p>}
                    </Panel>
                    {request?.period && <FundamentalsOverview key={request.symbol} symbol={request.symbol} />}
                    <div className="grid items-start gap-5 xl:grid-cols-2">
                        <RulesPanel saved={saved} metadata={metadata} reload={{
                            rules: () => get(loadSaved, '/rules'), metadata: () => get(loadMetadata, '/rules/metadata')
                        }} state={rules} retry={() => retry('rules')} apply={ruleId => applyRules(request, ruleId)}
                        canApply={Boolean(request)} values={fundamentals} setValues={setFundamentals}
                        previousValues={previousFundamentals} setPreviousValues={setPreviousFundamentals} />
                        <StrategyPanel catalog={catalog} retryCatalog={() => get(loadCatalog, '/strategies')}
                            selected={selection} setSelected={setSelection} parameters={parameters} setParameters={setParameters}
                            state={strategy} retry={() => retry('strategy')} apply={() => applyStrategy(request)} canApply={Boolean(request)} />
                    </div>
                    {experimentalDirection && request?.period && <React.Suspense fallback={<p role="status">Loading the direction experiment…</p>}>
                        <DirectionResearch
                        key={JSON.stringify([request, selection, parameters, fundamentals, previousFundamentals])}
                        symbol={request.symbol} period={request.period} strategy={{ id: selection, parameters: numberFields(parameters) }}
                        fundamentals={numberFields(fundamentals)} previousFundamentals={numberFields(previousFundamentals)} />
                    </React.Suspense>}
                    <HistoricalPanel state={history} retry={() => retry('historical')} />
                </div>
            </div>
            {backtestOpened && <div hidden={section !== 'backtesting'}>
                <Backtesting key={backtestPreset?.visit ?? 0} initialStrategy={backtestPreset?.strategyId} symbol={backtestPreset?.symbol ?? symbol} catalog={catalog} savedRules={saved}
                    retryCatalog={() => get(loadCatalog, '/strategies')} retryRules={() => get(loadSaved, '/rules')} />
            </div>}
            {mlOpened && <div hidden={section !== 'ml'}>
                <React.Suspense fallback={<p role="status">Loading ML analysis…</p>}>
                    <MlAnalysis experimentalDirection={experimentalDirection} symbol={symbol} strategyId={selection}
                        reloadRules={() => get(loadSaved, '/rules')} />
                </React.Suspense>
            </div>}
        </div>
    );
}
