import React, { useState } from 'react';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { buttonClass, formatNumber, Panel, RequestStatus } from './shared';

const PAGE_SIZE = 15;

function HistoryResults({ data }) {
    const [page, setPage] = useState(0);
    const { candles, quality } = data;
    const pages = Math.ceil(candles.length / PAGE_SIZE);
    const rows = candles.slice().reverse().slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    return (
        <div className="space-y-4">
            <p className="text-sm text-foreground/75">
                {data.symbol} · {data.source} · {data.interval} · {candles.length} candles
                {data.currency && ` · ${data.currency}`} · {data.dataStatus.replaceAll('_', ' ')}
            </p>
            <p className="text-xs text-foreground/60">
                Retrieved {new Date(data.retrievedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                · {data.from} to {data.to}
            </p>
            {data.freshness === 'STALE' && <p role="status" className="text-sm text-amber-500">
                Latest provider candle {data.latestCandle}. The range ends with {data.trailingWeekdays} weekdays without data.
            </p>}
            {data.dividends?.length > 0 && <details className="text-sm text-foreground/75">
                <summary>{data.dividends.length} provider-reported dividends</summary>
                <ul>{data.dividends.map((item, index) => <li key={index}>{item.date} · {formatNumber(item.amount)} {data.currency}</li>)}</ul>
            </details>}
            {quality.invalidRows > 0 && (
                <p role="status" className="text-sm text-amber-700 dark:text-amber-300">
                    Discarded {quality.invalidRows} invalid provider rows.
                    {quality.missingDates.length > 0 && ` Missing candle dates: ${quality.missingDates.join(', ')}.`}
                </p>
            )}
            {quality.duplicateRows > 0 && <p className="text-sm">Removed {quality.duplicateRows} duplicate candles.</p>}
            {quality.possibleMissingDates.length > 0 && (
                <details className="text-sm text-foreground/75">
                    <summary>{quality.possibleMissingDates.length} weekdays without candles, including possible exchange holidays</summary>
                    <p className="mt-2">{quality.possibleMissingDates.join(', ')}</p>
                </details>
            )}
            {!candles.length && <p className="text-sm">The provider returned no usable candles for this date range.</p>}
            {candles.length > 0 && <>
                <div className="h-64" role="img" aria-label={`Historical closing prices for ${data.symbol}`}>
                    <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={candles} margin={{ right: 10, top: 10 }}>
                            <CartesianGrid stroke="hsl(var(--border))" vertical={false} />
                            <XAxis dataKey="date" minTickGap={48} tick={{ fontSize: 11 }} />
                            <YAxis domain={['auto', 'auto']} tick={{ fontSize: 11 }} />
                            <Tooltip formatter={formatNumber} contentStyle={{ background: 'hsl(var(--card))', borderColor: 'hsl(var(--border))' }} />
                            <Line type="linear" name="Close" dataKey="close" dot={candles.length === 1} strokeWidth={2} stroke="hsl(var(--primary))" isAnimationActive={false} />
                        </LineChart>
                    </ResponsiveContainer>
                </div>
                <div className="overflow-x-auto">
                    <table className="w-full text-right text-sm">
                        <caption className="sr-only">Daily open, high, low, close and volume</caption>
                        <thead className="border-b border-border text-foreground/65">
                            <tr>{['Date', 'Open', 'High', 'Low', 'Close', 'Volume'].map((label, index) => (
                                <th scope="col" key={label} className={`p-2 ${index === 0 ? 'text-left' : ''}`}>{label}</th>
                            ))}</tr>
                        </thead>
                        <tbody>
                            {rows.map(row => (
                                <tr key={row.date} className="border-b border-border/60 tabular-nums">
                                    <th scope="row" className="whitespace-nowrap p-2 text-left font-medium">{row.date}</th>
                                    {['open', 'high', 'low', 'close', 'volume'].map(key => <td className="p-2" key={key}>{formatNumber(row[key])}</td>)}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                <div className="flex items-center justify-between gap-2 text-sm">
                    <button type="button" className={buttonClass} onClick={() => setPage(page - 1)} disabled={page === 0}>Previous</button>
                    <span>Page {page + 1} of {pages}</span>
                    <button type="button" className={buttonClass} onClick={() => setPage(page + 1)} disabled={page + 1 >= pages}>Next</button>
                </div>
            </>}
        </div>
    );
}

export default function HistoricalPanel({ state, retry }) {
    return (
        <Panel title="Historical data">
            <RequestStatus state={state} retry={retry} loading="Fetching daily candles…" />
            {!state.loading && !state.error && !state.data && <p className="text-sm text-foreground/65">Analyse a stock to view daily prices and volume.</p>}
            {state.data && <HistoryResults key={JSON.stringify([state.data.symbol, state.data.from, state.data.to, state.data.retrievedAt])} data={state.data} />}
        </Panel>
    );
}
