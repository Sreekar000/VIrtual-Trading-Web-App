import React, { useState } from 'react';
import { Area, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from 'recharts';
import { buttonClass, formatNumber, Panel } from '../intelligence/shared';

export const money = value => value == null ? '—' : value.toLocaleString('en-IN', {
    style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2
});
const number = value => value == null ? '—' : formatNumber(value);
const percentage = value => value == null ? '—' : `${formatNumber(value)}%`;
export const metrics = [
    ['Initial capital', 'initialCapital', money],
    ['Final capital', 'finalCapital', money],
    ['Net P&L', 'netPnL', money],
    ['Total return', 'totalReturnPercent', percentage],
    ['Win rate', 'winRatePercent', percentage],
    ['Profit factor', 'profitFactor', number],
    ['Maximum drawdown', 'maximumDrawdownPercent', percentage],
    ['Total trades', 'totalTrades', number],
    ['Winning trades', 'winningTrades', number],
    ['Losing trades', 'losingTrades', number],
    ['Breakeven trades', 'breakevenTrades', number],
    ['Gross profit', 'grossProfit', money],
    ['Gross loss', 'grossLoss', money],
    ['Average winning trade', 'averageWinningTrade', money],
    ['Average losing trade', 'averageLosingTrade', money],
    ['Largest win', 'largestWinningTrade', money],
    ['Largest loss', 'largestLosingTrade', money],
    ['Average trade return', 'averageReturnPerTradePercent', percentage],
    ['Average holding days', 'averageHoldingDays', number],
    ['Exposure', 'exposurePercent', percentage]
];

export const runName = run => [run.strategyName, run.rule?.name].filter(Boolean).join(' + ');
const reasons = {
    SIGNAL_EXIT: 'Exit signal', STOP_LOSS: 'Stop-loss', TARGET: 'Target', END_OF_PERIOD: 'End of period'
};
const PAGE_SIZE = 15;

function TradeTable({ trades }) {
    const [page, setPage] = useState(0);
    if (!trades.length) return <p className="text-sm text-foreground/70">This run produced no closed trades.</p>;
    const pages = Math.ceil(trades.length / PAGE_SIZE);
    return <>
        <div className="overflow-x-auto">
            <table className="w-full whitespace-nowrap text-left text-sm">
                <caption className="sr-only">Simulated trade history</caption>
                <thead className="border-b border-border">
                    <tr>{['Entry date', 'Exit date', 'Entry fill', 'Exit fill', 'Shares', 'Brokerage', 'Slippage', 'Net P&L', 'Return', 'Exit reason']
                        .map(label => <th key={label} scope="col" className="p-2">{label}</th>)}</tr>
                </thead>
                <tbody>
                    {trades.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(trade => (
                        <tr key={trade.decisionAt} className="border-b border-border/60 tabular-nums">
                            {[trade.entryDate, trade.exitDate, money(trade.entryPrice), money(trade.exitPrice), number(trade.quantity),
                                money(trade.brokerage), money(trade.slippage), money(trade.netPnL), percentage(trade.returnPercent),
                                reasons[trade.exitReason] + (trade.ambiguous ? ' (stop and target touched)' : '')].map((cell, i) => (
                                <td key={i} className="p-2">{cell}</td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
        <div className="flex items-center justify-between gap-2 text-sm">
            <button type="button" className={buttonClass} disabled={!page} onClick={() => setPage(page - 1)}>Previous trades</button>
            <span>Page {page + 1} of {pages}</span>
            <button type="button" className={buttonClass} disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next trades</button>
        </div>
    </>;
}

function Curve({ rows, label, kind }) {
    const price = kind === 'close';
    const drawdown = kind === 'drawdown';
    const formatter = drawdown ? percentage : money;
    return (
        <div className="min-w-0 space-y-2">
            <h3 className="font-semibold">{label}</h3>
            <div className="h-56" role="img" aria-label={label}>
                <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={rows} margin={{ right: 12 }}>
                        <CartesianGrid stroke="hsl(var(--border))" vertical={false} />
                        <XAxis dataKey="date" type="category" minTickGap={46} tick={{ fontSize: 11 }} />
                        <YAxis domain={drawdown ? [0, 'auto'] : ['auto', 'auto']} tickFormatter={formatter} width={95} tick={{ fontSize: 10 }} />
                        <Tooltip formatter={formatter} contentStyle={{ background: 'hsl(var(--card))', borderColor: 'hsl(var(--border))' }} />
                        {drawdown
                            ? <Area type="linear" dataKey="drawdown" name="Drawdown" stroke="#dc6967" fill="#dc6967" fillOpacity={0.2} isAnimationActive={false} />
                            : <Line type="linear" dataKey={kind} name={price ? 'Daily close' : 'Equity'} dot={false} stroke="hsl(var(--primary))" strokeWidth={2} isAnimationActive={false} />}
                        {price && <>
                            <Legend />
                            <Scatter name="Entry fill" dataKey="entry" fill="#15947b" shape="triangle" isAnimationActive={false} />
                            <Scatter name="Exit fill" dataKey="exit" fill="#dc6967" shape="diamond" isAnimationActive={false} />
                        </>}
                    </ComposedChart>
                </ResponsiveContainer>
            </div>
        </div>
    );
}

export default function BacktestResults({ result }) {
    const entries = new Map(result.trades.map(trade => [trade.entryDate, trade.entryPrice]));
    const exits = new Map(result.trades.map(trade => [trade.exitDate, trade.exitPrice]));
    const priceRows = result.equity.map(point => ({ ...point, entry: entries.get(point.date), exit: exits.get(point.date) }));
    const { configuration, historical, diagnostics } = result;
    return <>
        <Panel title="Backtest performance">
            <div>
                <p className="font-semibold">{result.symbol} · {runName(result)} · Run #{result.id}</p>
                <p className="text-sm text-foreground/70">
                    {result.startDate} to {result.endDate} · {historical.candleCount} daily candles · {historical.source}
                </p>
            </div>
            <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {metrics.slice(0, 8).map(([label, key, formatter]) => (
                    <div className="rounded-lg border border-border p-3" key={key}>
                        <dt className="text-sm text-foreground/70">{label}</dt>
                        <dd className="mt-1 text-lg font-semibold tabular-nums">{formatter(result.metrics[key])}</dd>
                    </div>
                ))}
            </dl>
            <p className="text-sm text-foreground/70">
                {percentage(configuration.brokeragePercent)} brokerage and {percentage(configuration.slippagePercent)} slippage per order.
                {' '}{configuration.positionQuantity === null ? `${percentage(configuration.positionSizePercent)} of available cash` : `${configuration.positionQuantity} shares`} per entry.
                {' '}Stop-loss {percentage(configuration.stopLossPercent)}. Target {percentage(configuration.targetPercent)}.
            </p>
            <details className="text-sm">
                <summary className="font-semibold">Saved simulation settings</summary>
                <dl className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {Object.entries(configuration.strategyParameters).map(([key, value]) => (
                        <div key={key}><dt className="capitalize text-foreground/70">{key}</dt><dd>{formatNumber(value)}</dd></div>
                    ))}
                    <div><dt className="text-foreground/70">Potential signals</dt><dd>{configuration.includePotentialSignals ? 'Executed' : 'Informational'}</dd></div>
                    {result.strategyId === 'fibonacci-retracement' && <div>
                        <dt className="text-foreground/70">Fibonacci trigger</dt>
                        <dd>{configuration.fibonacciTriggerPercent === null ? 'Reference levels only' : `Close cross of ${configuration.fibonacciTriggerPercent}%`}</dd>
                    </div>}
                </dl>
            </details>
            {diagnostics.skippedDecisions > 0 && <p className="text-sm">{diagnostics.skippedDecisions} decisions skipped for unavailable indicators or rule inputs.</p>}
            {diagnostics.skippedEntries > 0 && <p className="text-sm">{diagnostics.skippedEntries} entries skipped for insufficient cash or position budget.</p>}
            {historical.possibleMissingDates.length > 0 && <details className="text-sm text-foreground/75">
                <summary>{historical.possibleMissingDates.length} weekdays without candles, including possible exchange holidays</summary>
                {historical.possibleMissingDates.join(', ')}
            </details>}
            <details>
                <summary className="text-sm font-semibold">Additional metrics</summary>
                <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                    {metrics.slice(8).map(([label, key, formatter]) => (
                        <div key={key}><dt className="text-foreground/70">{label}</dt><dd className="font-semibold">{formatter(result.metrics[key])}</dd></div>
                    ))}
                </dl>
            </details>
        </Panel>
        <Panel title="Backtest charts">
            <div className="grid gap-5 lg:grid-cols-2">
                <Curve rows={result.equity} kind="equity" label="Equity curve" />
                <Curve rows={result.equity} kind="drawdown" label="Drawdown" />
            </div>
            <Curve rows={priceRows} kind="close" label="Historical close and simulated fills" />
        </Panel>
        <Panel title="Simulated trades"><TradeTable key={result.id} trades={result.trades} /></Panel>
    </>;
}
