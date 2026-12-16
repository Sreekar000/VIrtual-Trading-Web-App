import { useEffect, useRef, useState } from 'react';
import { CandlestickSeries, CrosshairMode, HistogramSeries, LineSeries, TickMarkType, createChart, createSeriesMarkers } from 'lightweight-charts';
import { useTheme } from '../../context/ThemeContext';

const rising = '#16a085';
const falling = '#e05c66';
const values = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const istTime = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false });
const istDate = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
const istDay = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' });
const calendarDate = time => typeof time === 'string' ? time : `${time.year}-${String(time.month).padStart(2, '0')}-${String(time.day).padStart(2, '0')}`;

function average(rows, length) {
    let sum = 0;
    return rows.flatMap((row, index) => {
        sum += row.close;
        if (index >= length) sum -= rows[index - length].close;
        return index >= length - 1 ? [{ time: row.time, value: sum / length }] : [];
    });
}

export default function PriceChart({ candles, symbol, type = 'candle', intraday = false, markers, sessionOverlays }) {
    const { theme } = useTheme();
    const wrapper = useRef(null);
    const container = useRef(null);
    const instance = useRef(null);
    const [overlay, setOverlay] = useState(false);
    const [hover, setHover] = useState(null);
    const [full, setFull] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const hasSessionOverlays = Boolean(sessionOverlays);

    useEffect(() => {
        const dark = theme === 'dark';
        const chart = createChart(container.current, {
            autoSize: true,
            layout: { background: { color: dark ? '#101724' : '#fff' }, textColor: dark ? '#bac6d8' : '#46536a', attributionLogo: true },
            grid: { vertLines: { color: dark ? '#202b3d' : '#eef1f6' }, horzLines: { color: dark ? '#202b3d' : '#eef1f6' } },
            rightPriceScale: { scaleMargins: { top: 0.09, bottom: 0.24 } },
            timeScale: { timeVisible: intraday, secondsVisible: false, tickMarkFormatter: (time, kind) => {
                if (typeof time !== 'number') return null;
                return (kind === TickMarkType.Time ? istTime : istDay).format(time * 1000);
            } },
            localization: { timeFormatter: time => typeof time === 'number'
                ? `${istDate.format(time * 1000)} ${istTime.format(time * 1000)} IST` : calendarDate(time) },
            crosshair: { mode: CrosshairMode.Normal }
        });
        const candle = chart.addSeries(CandlestickSeries, { upColor: rising, downColor: falling, borderVisible: false, wickUpColor: rising, wickDownColor: falling });
        const overlayMarkers = createSeriesMarkers(candle, []);
        const line = chart.addSeries(LineSeries, { color: '#5085f2', lineWidth: 2 });
        const volume = chart.addSeries(HistogramSeries, { priceScaleId: 'volume', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false });
        volume.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
        // A separate scale keeps the regime band above the candles and off the price axis.
        const sessions = hasSessionOverlays ? chart.addSeries(HistogramSeries, {
            priceScaleId: 'session-overlay', lastValueVisible: false, priceLineVisible: false,
            autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 1 } })
        }) : null;
        sessions?.priceScale().applyOptions({ scaleMargins: { top: 0.01, bottom: 0.95 } });
        const sma = chart.addSeries(LineSeries, { color: '#e4a439', lineWidth: 2, lastValueVisible: false, priceLineVisible: false });
        const byTime = new Map();
        chart.subscribeCrosshairMove(event => setHover(byTime.get(event.time) ?? null));
        instance.current = { chart, candle, line, volume, sessions, sma, byTime, overlayMarkers };
        return () => {
            chart.remove();
            instance.current = null;
        };
    }, [theme, intraday, hasSessionOverlays]);

    useEffect(() => {
        const { chart, candle, line, volume, sessions, sma, byTime, overlayMarkers } = instance.current;
        const rows = candles.map(row => ({ ...row, time: intraday ? Math.floor(row.time / 1000) : row.sessionDate ?? row.date }));
        byTime.clear();
        rows.forEach(row => byTime.set(row.time, row));
        candle.setData(rows);
        overlayMarkers.setMarkers((markers ?? []).filter(marker => byTime.has(marker.time)));
        line.setData(rows.map(row => ({ time: row.time, value: row.close })));
        volume.setData(rows.filter(row => Number.isFinite(row.volume)).map(row => ({
            time: row.time, value: row.volume, color: row.close >= row.open ? '#16a08588' : '#e05c6688'
        })));
        sessions?.setData(rows.map(({ time }) => {
            const classification = sessionOverlays.get(time);
            return classification ? { time, value: 1, color: classification.color } : { time };
        }));
        sma.setData(average(rows, 20));
        chart.timeScale().fitContent();
        setHover(null);
    }, [candles, theme, intraday, markers, sessionOverlays]);

    useEffect(() => {
        const { candle, line, sma } = instance.current;
        candle.applyOptions({ visible: type === 'candle' });
        line.applyOptions({ visible: type === 'line' });
        sma.applyOptions({ visible: overlay });
    }, [theme, intraday, type, overlay, hasSessionOverlays]);

    useEffect(() => {
        const change = () => setFull(document.fullscreenElement === wrapper.current);
        const escape = event => { if (event.key === 'Escape') setExpanded(false); };
        document.addEventListener('fullscreenchange', change);
        document.addEventListener('keydown', escape);
        return () => {
            document.removeEventListener('fullscreenchange', change);
            document.removeEventListener('keydown', escape);
        };
    }, []);

    async function toggleFullscreen() {
        if (expanded) return setExpanded(false);
        if (full) return document.exitFullscreen();
        try {
            if (!wrapper.current.requestFullscreen) return setExpanded(true);
            await wrapper.current.requestFullscreen();
        } catch {
            setExpanded(true);
        }
    }

    const row = hover ?? candles.at(-1);
    const session = row && sessionOverlays?.get(row.sessionDate ?? row.date);
    return (
        <section ref={wrapper} aria-label={`Interactive price chart for ${symbol}`}
            className={`${expanded ? 'fixed inset-0 z-[100] p-4' : ''} flex min-w-0 flex-col gap-2 bg-card`}>
            <div className="flex flex-wrap items-center gap-2 text-xs">
                <button type="button" aria-pressed={overlay} onClick={() => setOverlay(!overlay)}
                    className="rounded border border-border px-2 py-1 aria-pressed:border-primary aria-pressed:text-primary">SMA 20</button>
                <button type="button" className="rounded border border-border px-2 py-1"
                    onClick={() => instance.current.chart.timeScale().fitContent()}>Reset view</button>
                <button type="button" className="ml-auto rounded border border-border px-2 py-1" onClick={toggleFullscreen}>
                    {full || expanded ? 'Exit fullscreen' : 'Fullscreen'}
                </button>
            </div>
            {row && <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-foreground/70 tabular-nums">
                {['open', 'high', 'low', 'close', 'volume'].map(key => (
                    <span key={key}>{key[0].toUpperCase() + key.slice(1)} <strong>{Number.isFinite(row[key]) ? values.format(row[key]) : '—'}</strong></span>
                ))}
                {hasSessionOverlays && <span className="inline-flex items-center gap-1.5">
                    {session && <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ backgroundColor: session.color }} />}
                    <strong>{session?.label ?? 'No regime for this session'}</strong>
                </span>}
            </div>}
            {overlay && candles.length < 20 && <p className="text-xs text-foreground/70">SMA 20 needs at least 20 candles.</p>}
            <div ref={container} className={full || expanded ? 'min-h-0 flex-1' : 'h-72 sm:h-96'} />
            <a className="self-end text-xs text-foreground/60 underline" href="https://www.tradingview.com/" target="_blank" rel="noreferrer">Charts by TradingView</a>
        </section>
    );
}
