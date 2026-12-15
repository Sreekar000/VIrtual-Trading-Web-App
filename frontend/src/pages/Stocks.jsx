import React, { useState, useEffect, useRef, useCallback } from 'react';
import axios from 'axios';
import { Search, TrendingUp, Activity, X, Star, BarChart3 } from 'lucide-react';
import { Area, XAxis, YAxis, Tooltip, ResponsiveContainer, Bar, ComposedChart } from 'recharts';
import { motion, AnimatePresence } from 'framer-motion';
import { useTrade } from '../context/TradeContext';
import { useWatchlist } from '../context/WatchlistContext';
import { useMarketData } from '../context/MarketDataContext';
import { SkeletonCard } from '../components/LoadingSkeleton';
import WatchlistPanel from '../components/WatchlistPanel';
import API_BASE_URL from '../config';

const Stocks = () => {
    const { executeTrade } = useTrade();
    const { watchlists, addToWatchlist } = useWatchlist();
    const { prices, subscribe, unsubscribe } = useMarketData();
    const [search, setSearch] = useState('');
    const [suggestions, setSuggestions] = useState([]);
    const [showSuggestions, setShowSuggestions] = useState(false);
    const [highlightIndex, setHighlightIndex] = useState(-1);
    const [selectedStock, setSelectedStock] = useState(null);
    const [localQuote, setLocalQuote] = useState(null); // Used for initial fetch and search results
    const [quantity, setQuantity] = useState(1);
    const [message, setMessage] = useState({ text: '', type: '' });
    const [quoteLoading, setQuoteLoading] = useState(false);
    const [searchLoading, setSearchLoading] = useState(false);
    const [watchlistModal, setWatchlistModal] = useState(null); // { symbol, description }
    const [showChart, setShowChart] = useState(false);
    const [chartData, setChartData] = useState([]);
    const [chartRange, setChartRange] = useState('1m');
    const [chartType, setChartType] = useState('line'); // 'line' or 'candle'
    const [chartLoading, setChartLoading] = useState(false);
    const [chartError, setChartError] = useState('');
    const [searchError, setSearchError] = useState('');
    const [quoteError, setQuoteError] = useState('');
    const [ordering, setOrdering] = useState(false);
    const orderPending = useRef(false);
    const searchRequest = useRef(null);
    const quoteRequest = useRef(null);

    const searchRef = useRef(null);
    const suggestionsRef = useRef(null);
    const debounceRef = useRef(null);

    // Subscription management for selected stock and suggestions
    useEffect(() => {
        if (!selectedStock) return;
        subscribe(selectedStock, 'stock-detail');
        return () => unsubscribe(selectedStock, 'stock-detail');
    }, [selectedStock, subscribe, unsubscribe]);

    useEffect(() => {
        if (!suggestions.length) return;
        const symbols = suggestions.map(s => s.symbol);
        symbols.forEach(sym => subscribe(sym, 'search-suggestions'));
        return () => symbols.forEach(sym => unsubscribe(sym, 'search-suggestions'));
    }, [suggestions, subscribe, unsubscribe]);

    // Derived quote from MarketDataContext (shared) falling back to localQuote (initial)
    const quote = prices[selectedStock] ?? localQuote;
    const validQuantity = Number.isSafeInteger(Number(quantity)) && Number(quantity) >= 1 && Number(quantity) <= 1_000_000;
    const canOrder = Number.isFinite(quote?.c) && quote.marketState === 'REGULAR' &&
        Number.isFinite(quote.t) && Date.now() - quote.t <= 30 * 60 * 1000 && validQuantity;
    const quoteMoney = value => Number.isFinite(value) ? `₹${value.toFixed(2)}` : 'Unavailable';

    useEffect(() => () => {
        clearTimeout(debounceRef.current);
        searchRequest.current?.abort();
        quoteRequest.current?.abort();
    }, []);

    useEffect(() => {
        const handleClickOutside = (e) => {
            if (searchRef.current && !searchRef.current.contains(e.target)) {
                setShowSuggestions(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const debouncedSearch = useCallback((value) => {
        clearTimeout(debounceRef.current);
        searchRequest.current?.abort();
        setSearchError('');
        const query = value.trim();
        if (!query) {
            setSuggestions([]); setShowSuggestions(false); setSearchLoading(false);
            return;
        }
        const controller = new AbortController();
        searchRequest.current = controller;
        setSearchLoading(true);
        debounceRef.current = setTimeout(async () => {
            try {
                const res = await axios.get(`${API_BASE_URL}/stocks/search`, { params: { q: query }, signal: controller.signal, timeout: 8000 });
                if (controller.signal.aborted) return;
                setSuggestions(res.data.result ?? []);
                setShowSuggestions(true);
                setHighlightIndex(-1);
            } catch (error) {
                if (!controller.signal.aborted) {
                    setSuggestions([]);
                    setSearchError(error.response?.data?.message || 'Stock search is unavailable.');
                }
            } finally {
                if (!controller.signal.aborted) setSearchLoading(false);
            }
        }, 300);
    }, []);

    const handleInputChange = (e) => { const val = e.target.value; setSearch(val); debouncedSearch(val); };

    const handleKeyDown = (e) => {
        if (!showSuggestions || suggestions.length === 0) return;
        if (e.key === 'ArrowDown') { e.preventDefault(); setHighlightIndex(prev => Math.min(prev + 1, suggestions.length - 1)); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlightIndex(prev => Math.max(prev - 1, 0)); }
        else if (e.key === 'Enter') { e.preventDefault(); if (highlightIndex >= 0) selectStock(suggestions[highlightIndex].symbol); }
        else if (e.key === 'Escape') { setShowSuggestions(false); }
    };

    useEffect(() => {
        if (highlightIndex >= 0 && suggestionsRef.current) {
            const items = suggestionsRef.current.children;
            if (items[highlightIndex]) items[highlightIndex].scrollIntoView({ block: 'nearest' });
        }
    }, [highlightIndex]);

    const selectStock = async (symbol) => {
        clearTimeout(debounceRef.current);
        searchRequest.current?.abort();
        quoteRequest.current?.abort();
        const controller = new AbortController();
        quoteRequest.current = controller;
        setSearch(symbol);
        setSelectedStock(symbol);
        setLocalQuote(null);
        setChartData([]);
        setSuggestions([]);
        setShowSuggestions(false);
        setSearchLoading(false);
        setQuoteLoading(true);
        setQuoteError('');
        setMessage({ text: '', type: '' });
        try {
            const res = await axios.get(`${API_BASE_URL}/stocks/quote/${encodeURIComponent(symbol)}`, {
                signal: controller.signal, timeout: 5500
            });
            if (!controller.signal.aborted) setLocalQuote(res.data);
        } catch (error) {
            if (!controller.signal.aborted) setQuoteError(error.response?.data?.message || 'Quote unavailable.');
        } finally {
            if (!controller.signal.aborted) setQuoteLoading(false);
        }
    };

    useEffect(() => {
        if (!showChart || !selectedStock) return undefined;
        const controller = new AbortController();
        setChartLoading(true);
        setChartData([]);
        setChartError('');
        axios.get(`${API_BASE_URL}/stocks/chart/${encodeURIComponent(selectedStock)}`, {
            params: { range: chartRange }, signal: controller.signal, timeout: 6000
        }).then(({ data }) => {
            if (controller.signal.aborted) return;
            setChartData(data.data.map(row => ({ ...row, candleRange: [row.low, row.high] })));
            if (data.dataStatus === 'PARTIAL') setChartError('Some provider candles were invalid and were omitted.');
        }).catch(error => {
            if (!controller.signal.aborted) setChartError(error.response?.data?.message || 'Chart data unavailable.');
        }).finally(() => {
            if (!controller.signal.aborted) setChartLoading(false);
        });
        return () => controller.abort();
    }, [showChart, selectedStock, chartRange]);

    // Custom Candlestick shape for Recharts
    const Candlestick = (props) => {
        const { x, y, width, height, payload } = props;
        const { low, high, open, close } = payload;
        if (low === undefined || high === undefined) return null;

        const isUp = close >= open;
        const color = isUp ? '#10b981' : '#ef4444';

        const wickHeight = Math.abs(height);
        const scale = high === low ? 0 : wickHeight / (high - low);
        const bodyStart = y + (high - Math.max(open, close)) * scale;
        const bodyHeight = Math.max(Math.abs(open - close) * scale, 1);

        return (
            <g>
                <line x1={x + width / 2} y1={y} x2={x + width / 2} y2={y + wickHeight} stroke={color} strokeWidth={1.5} />
                <rect x={x} y={bodyStart} width={width} height={bodyHeight} fill={color} rx={1} />
            </g>
        );
    };

    const handleTrade = async (type) => {
        if (!canOrder || orderPending.current) return;
        orderPending.current = true;
        setOrdering(true);
        try {
            const result = await executeTrade(type, selectedStock, quantity);
            setMessage({ text: result.message, type: result.success ? 'success' : 'error' });
        } finally {
            orderPending.current = false;
            setOrdering(false);
        }
    };

    const handleAddToWatchlist = async (watchlistId) => {
        if (!watchlistModal) return;
        const result = await addToWatchlist(watchlistId, watchlistModal.symbol, watchlistModal.description);
        setWatchlistModal(null);
        if (!result.success) {
            setMessage({ text: result.message, type: 'error' });

        }
    };

    const highlightMatch = (text, query) => {
        if (!query) return text;
        const regex = new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
        const parts = text.split(regex);
        return parts.map((part, i) =>
            regex.test(part) ? <mark key={i} className="bg-primary/30 text-primary font-bold rounded px-0.5">{part}</mark> : part
        );
    };

    return (
        <div className="max-w-7xl mx-auto space-y-8">
            <header>
                <h1 className="text-3xl font-black">Trade Stocks</h1>
                <p className="text-foreground/50">Search, trade, and track your favorite stocks</p>
            </header>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
                {/* Left: Search + Watchlist */}
                <div className="lg:col-span-4 space-y-6">
                    <div ref={searchRef} className="relative">
                        <div className="relative">
                            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-foreground/30" size={20} />
                            <input
                                type="text"
                                className="w-full pl-11 pr-10 py-3.5 glass-card bg-card border-0 rounded-xl focus:ring-2 focus:ring-primary outline-none text-sm font-medium"
                                placeholder="Search stocks (e.g. RELIANCE, TCS)"
                                value={search}
                                onChange={handleInputChange}
                                onKeyDown={handleKeyDown}
                                onFocus={() => suggestions.length > 0 && setShowSuggestions(true)}
                                id="stock-search-input"
                            />
                            {searchLoading && (
                                <div className="absolute right-3.5 top-1/2 -translate-y-1/2">
                                    <div className="w-4 h-4 border-2 border-primary/30 border-t-primary rounded-full animate-spin" />
                                </div>
                            )}
                            {search && !searchLoading && (
                                <button onClick={() => { setSearch(''); setSuggestions([]); setShowSuggestions(false); }}
                                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-foreground/30 hover:text-foreground/60"><X size={16} /></button>
                            )}
                        </div>

                        {/* Autocomplete Dropdown with Star */}
                        <AnimatePresence>
                            {searchError && <p role="alert" className="text-sm text-red-400">{searchError}</p>}
                            {showSuggestions && !searchLoading && !suggestions.length && <p role="status" className="text-sm text-foreground/65">No matching NSE or BSE stocks.</p>}
                            {showSuggestions && suggestions.length > 0 && (
                                <motion.div
                                    initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}
                                    transition={{ duration: 0.15 }}
                                    className="absolute z-50 w-full mt-1.5 glass-card rounded-xl overflow-hidden shadow-2xl shadow-black/20 max-h-[380px] overflow-y-auto"
                                    ref={suggestionsRef} id="stock-suggestions-dropdown"
                                >
                                    <div className="p-2 text-[10px] text-foreground/30 uppercase tracking-wider font-bold border-b border-border/20 px-3">
                                        {suggestions.length} result{suggestions.length !== 1 ? 's' : ''}
                                    </div>
                                    {suggestions.map((s, index) => (
                                        <div
                                            key={s.symbol}
                                            className={`flex items-center transition-all ${index === highlightIndex ? 'bg-primary/10 border-l-2 border-l-primary' : 'hover:bg-background/50 border-l-2 border-l-transparent'}`}
                                        >
                                            <button
                                                onClick={() => selectStock(s.symbol)}
                                                className="flex-1 p-3 text-left flex items-center justify-between"
                                            >
                                                <div className="flex-1 min-w-0">
                                                    <p className="font-bold text-sm">{highlightMatch(s.symbol.replace('.NS', '').replace('.BO', ''), search)}</p>
                                                    <p className="text-[11px] text-foreground/40 truncate">{highlightMatch(s.description, search)} <span className="text-foreground/65">{s.exchange}</span></p>
                                                </div>
                                                <div className="text-right ml-3 flex-shrink-0">
                                                    {(prices[s.symbol]?.c || s.price) ? (
                                                        <>
                                                            <p className={`text-sm font-bold ${(prices[s.symbol]?.priceDirection === 'up') ? 'text-emerald-400' : (prices[s.symbol]?.priceDirection === 'down') ? 'text-red-400' : ''}`}>
                                                                ₹{(prices[s.symbol]?.c || s.price)?.toFixed(2)}
                                                            </p>
                                                            <p className={`text-[10px] font-bold ${(prices[s.symbol]?.dp || s.changePercent || 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                                                                {Number.isFinite(prices[s.symbol]?.dp) ? `${prices[s.symbol].dp >= 0 ? '+' : ''}${prices[s.symbol].dp.toFixed(2)}%` : '—'}
                                                            </p>
                                                        </>
                                                    ) : (<TrendingUp size={14} className="text-foreground/20" />)}
                                                </div>
                                            </button>
                                            {/* Star icon for watchlist */}
                                            <button
                                                onClick={(e) => { e.stopPropagation(); setWatchlistModal({ symbol: s.symbol, description: s.description }); }}
                                                className="p-2 mr-1 text-foreground/20 hover:text-amber-400 transition-colors"
                                                title="Add to watchlist"
                                            >
                                                <Star size={14} />
                                            </button>
                                        </div>
                                    ))}
                                    <div className="p-2 border-t border-border/20 text-center">
                                        <p className="text-[10px] text-foreground/20">↑↓ Navigate • Enter Select • ★ Watchlist</p>
                                    </div>
                                </motion.div>
                            )}
                        </AnimatePresence>
                    </div>

                    {/* Watchlist Panel */}
                    <div className="glass-card p-4">
                        <WatchlistPanel onSelect={selectStock} />
                    </div>
                </div>

                {/* Right: Quote Panel */}
                <div className="lg:col-span-8">
                    {quoteLoading ? (
                        <div className="space-y-4"><SkeletonCard /><SkeletonCard /></div>
                    ) : selectedStock ? (
                        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="glass-card p-8 space-y-8">
                            <div className="flex items-start justify-between">
                                <div>
                                    <h2 className="text-4xl font-black">{selectedStock.replace('.NS', '').replace('.BO', '')}</h2>
                                    <p className="text-foreground/40 text-sm">{selectedStock}</p>
                                </div>
                                <div className="text-right">
                                    <p className="text-4xl font-black text-primary">{quoteMoney(quote?.c)}</p>
                                    {Number.isFinite(quote?.dp) && <p className={quote.dp >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                                        {quote.dp >= 0 ? '+' : ''}{quote.dp.toFixed(2)}%
                                    </p>}
                                    {Number.isFinite(quote?.t) && <p className="text-xs text-foreground/60">
                                        Yahoo Finance · {new Date(quote.t).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                                    </p>}
                                    {!Number.isFinite(quote?.c) && <p role="status" className="text-sm">{quoteError || 'Quote unavailable.'}</p>}
                                </div>
                            </div>

                            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                                {[{ label: 'Open', value: quote?.o }, { label: 'High', value: quote?.h }, { label: 'Low', value: quote?.l }, { label: 'Prev Close', value: quote?.pc }].map(({ label, value }) => (
                                    <div key={label} className="p-4 bg-background/50 rounded-xl">
                                        <p className="text-xs text-foreground/40">{label}</p>
                                        <p className="font-bold">{quoteMoney(value)}</p>
                                    </div>
                                ))}
                            </div>

                            {/* Chart Toggle + Chart */}
                            <div className="space-y-4">
                                <button
                                    onClick={() => setShowChart(!showChart)}
                                    className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold transition-all ${showChart
                                        ? 'bg-primary/10 text-primary ring-1 ring-primary/30'
                                        : 'bg-background/50 text-foreground/60 hover:bg-background/80 hover:text-foreground'
                                        }`}
                                    id="chart-toggle-button"
                                >
                                    <BarChart3 size={16} />
                                    {showChart ? 'Hide Chart' : 'Show Chart'}
                                </button>

                                <AnimatePresence>
                                    {showChart && (
                                        <motion.div
                                            initial={{ opacity: 0, height: 0 }}
                                            animate={{ opacity: 1, height: 'auto' }}
                                            exit={{ opacity: 0, height: 0 }}
                                            transition={{ duration: 0.3 }}
                                            className="overflow-hidden"
                                        >
                                            <div className="bg-background/30 rounded-2xl border border-border/20 p-5 space-y-4">
                                                {/* Time Range Tabs + Chart Type Toggle */}
                                                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                                                    <div className="flex items-center gap-4">
                                                        <p className="text-xs font-bold text-foreground/40 uppercase tracking-wider">Price Chart</p>
                                                        <div className="flex gap-1 bg-background/50 rounded-lg p-1">
                                                            {[
                                                                { id: 'line', label: 'Line' },
                                                                { id: 'candle', label: 'Candles' }
                                                            ].map((t) => (
                                                                <button
                                                                    key={t.id}
                                                                    onClick={() => setChartType(t.id)}
                                                                    className={`px-3 py-1 text-[10px] font-bold rounded-md transition-all ${chartType === t.id
                                                                        ? 'bg-primary/20 text-primary'
                                                                        : 'text-foreground/40 hover:text-foreground/70'
                                                                        }`}
                                                                >
                                                                    {t.label}
                                                                </button>
                                                            ))}
                                                        </div>
                                                    </div>
                                                    <div className="flex gap-1 bg-background/50 rounded-lg p-1">
                                                        {['1d', '1w', '1m', '3m', '1y'].map((r) => (
                                                            <button
                                                                key={r}
                                                                onClick={() => setChartRange(r)}
                                                                className={`px-3 py-1.5 text-[11px] font-bold rounded-md transition-all ${chartRange === r
                                                                    ? 'bg-primary text-white shadow-md shadow-primary/20'
                                                                    : 'text-foreground/40 hover:text-foreground/70'
                                                                    }`}
                                                            >
                                                                {r.toUpperCase()}
                                                            </button>
                                                        ))}
                                                    </div>
                                                </div>

                                                {/* Chart Area */}
                                                <div className="h-[320px] w-full mt-4">
                                                    {chartLoading ? (
                                                        <div className="h-full flex items-center justify-center">
                                                            <div className="w-6 h-6 border-2 border-primary/30 border-t-primary rounded-full animate-spin" />
                                                        </div>
                                                    ) : chartData.length > 0 ? (
                                                        <ResponsiveContainer width="100%" height="100%">
                                                            <ComposedChart data={chartData} margin={{ top: 10, right: 5, left: 0, bottom: 0 }}>
                                                                <defs>
                                                                    <linearGradient id="chartGradient" x1="0" y1="0" x2="0" y2="1">
                                                                        <stop
                                                                            offset="0%"
                                                                            stopColor={chartData[chartData.length - 1]?.close >= chartData[0]?.close ? '#10b981' : '#ef4444'}
                                                                            stopOpacity={0.2}
                                                                        />
                                                                        <stop
                                                                            offset="100%"
                                                                            stopColor={chartData[chartData.length - 1]?.close >= chartData[0]?.close ? '#10b981' : '#ef4444'}
                                                                            stopOpacity={0}
                                                                        />
                                                                    </linearGradient>
                                                                </defs>
                                                                <XAxis
                                                                    dataKey="date"
                                                                    axisLine={false}
                                                                    tickLine={false}
                                                                    tick={{ fontSize: 10, fill: 'currentColor', opacity: 0.3 }}
                                                                    interval={Math.max(0, Math.floor(chartData.length / 6))}
                                                                />
                                                                <YAxis
                                                                    yAxisId="price"
                                                                    domain={['auto', 'auto']}
                                                                    axisLine={false}
                                                                    tickLine={false}
                                                                    tick={{ fontSize: 10, fill: 'currentColor', opacity: 0.3 }}
                                                                    width={60}
                                                                    tickFormatter={(v) => `₹${v.toLocaleString()}`}
                                                                />
                                                                <YAxis
                                                                    yAxisId="volume"
                                                                    orientation="right"
                                                                    domain={[0, (dataMax) => dataMax * 4]}
                                                                    hide
                                                                />
                                                                <Tooltip
                                                                    content={({ active, payload }) => {
                                                                        if (active && payload && payload.length) {
                                                                            const d = payload[0].payload;
                                                                            return (
                                                                                <div className="glass-card p-3 shadow-2xl border border-border/50 text-[11px] space-y-1 min-w-[140px]">
                                                                                    <p className="font-bold border-b border-border/20 pb-1 mb-1">{d.date}</p>
                                                                                    <div className="flex justify-between gap-4">
                                                                                        <span className="text-foreground/40">Close:</span>
                                                                                        <span className="font-bold text-primary">₹{d.close.toLocaleString()}</span>
                                                                                    </div>
                                                                                    {d.open && (
                                                                                        <div className="flex justify-between gap-4">
                                                                                            <span className="text-foreground/40">Open:</span>
                                                                                            <span className="font-medium">₹{d.open.toLocaleString()}</span>
                                                                                        </div>
                                                                                    )}
                                                                                    {d.high && (
                                                                                        <div className="flex justify-between gap-4 text-emerald-400/80">
                                                                                            <span>High:</span>
                                                                                            <span>₹{d.high.toLocaleString()}</span>
                                                                                        </div>
                                                                                    )}
                                                                                    {d.low && (
                                                                                        <div className="flex justify-between gap-4 text-red-400/80">
                                                                                            <span>Low:</span>
                                                                                            <span>₹{d.low.toLocaleString()}</span>
                                                                                        </div>
                                                                                    )}
                                                                                    {d.volume > 0 && (
                                                                                        <div className="flex justify-between gap-4 pt-1 border-t border-border/10">
                                                                                            <span className="text-foreground/40">Vol:</span>
                                                                                            <span>{d.volume.toLocaleString()}</span>
                                                                                        </div>
                                                                                    )}
                                                                                </div>
                                                                            );
                                                                        }
                                                                        return null;
                                                                    }}
                                                                />
                                                                <Bar
                                                                    yAxisId="volume"
                                                                    dataKey="volume"
                                                                    fill="currentColor"
                                                                    opacity={0.1}
                                                                    radius={[2, 2, 0, 0]}
                                                                />
                                                                {chartType === 'line' ? (
                                                                    <Area
                                                                        yAxisId="price"
                                                                        type="monotone"
                                                                        dataKey="close"
                                                                        stroke={chartData[chartData.length - 1]?.close >= chartData[0]?.close ? '#10b981' : '#ef4444'}
                                                                        strokeWidth={2}
                                                                        fill="url(#chartGradient)"
                                                                        animationDuration={800}
                                                                    />
                                                                ) : (
                                                                    <Bar
                                                                        yAxisId="price"
                                                                        dataKey="candleRange"
                                                                        shape={<Candlestick />}
                                                                        animationDuration={800}
                                                                    />
                                                                )}
                                                            </ComposedChart>
                                                        </ResponsiveContainer>
                                                    ) : (
                                                        <div className="h-full flex items-center justify-center text-foreground/30 text-sm">
                                                            No chart data available
                                                        </div>
                                                    )}
                                                </div>

                                                {/* Chart Stats */}
                                                {chartError && <p role="status" className="text-sm text-amber-400">{chartError}</p>}
                                                {chartData.length > 1 && (
                                                    <div className="flex items-center justify-between text-[11px] text-foreground/40 pt-2 border-t border-border/10">
                                                        <span>Range: ₹{Math.min(...chartData.map(d => d.low || d.close)).toFixed(2)} — ₹{Math.max(...chartData.map(d => d.high || d.close)).toFixed(2)}</span>
                                                        <span className={`font-bold ${chartData[chartData.length - 1]?.close >= chartData[0]?.close ? 'text-emerald-400' : 'text-red-400'}`}>
                                                            {((chartData[chartData.length - 1]?.close - chartData[0]?.close) / chartData[0]?.close * 100).toFixed(2)}% over period
                                                        </span>
                                                    </div>
                                                )}
                                            </div>
                                        </motion.div>
                                    )}
                                </AnimatePresence>
                            </div>

                            <div className="bg-background/30 p-6 rounded-2xl border border-border/20 space-y-6">
                                <div className="flex items-center justify-between">
                                    <label className="font-bold">Order Quantity</label>
                                    <input type="number" min="1" className="w-24 p-2.5 bg-card border border-border rounded-xl text-center font-bold outline-none focus:ring-2 focus:ring-primary"
                                        step="1" max="1000000" value={quantity} onChange={(e) => setQuantity(e.target.value)} id="order-quantity-input" />
                                </div>
                                <div className="flex items-center justify-between py-3 border-t border-border/20">
                                    <p className="text-foreground/50">Estimated Total</p>
                                    <p className="text-xl font-black">{Number.isFinite(quote?.c) && validQuantity ? quoteMoney(quote.c * Number(quantity)) : 'Unavailable'}</p>
                                </div>
                                <AnimatePresence>
                                    {message.text && (
                                        <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}
                                            className={`p-3 rounded-lg text-center font-medium text-sm ${message.type === 'success' ? 'bg-emerald-500/10 text-emerald-400' : 'bg-red-500/10 text-red-400'}`}>
                                            {message.text}
                                        </motion.div>
                                    )}
                                </AnimatePresence>
                                <div className="grid grid-cols-2 gap-4 pt-2">
                                    <button disabled={!canOrder || ordering} onClick={() => handleTrade('BUY')} className="disabled:opacity-50 py-4 bg-emerald-500 text-white font-black rounded-xl hover:bg-emerald-600 transition-all shadow-lg shadow-emerald-500/20 active:scale-[0.98]" id="buy-button">BUY</button>
                                    <button disabled={!canOrder || ordering} onClick={() => handleTrade('SELL')} className="disabled:opacity-50 py-4 bg-red-500 text-white font-black rounded-xl hover:bg-red-600 transition-all shadow-lg shadow-red-500/20 active:scale-[0.98]" id="sell-button">SELL</button>
                                </div>
                            </div>
                        </motion.div>
                    ) : (
                        <div className="h-[500px] flex flex-col items-center justify-center glass-card text-foreground/30 space-y-4">
                            <Activity size={64} className="opacity-20 text-primary" />
                            <p className="text-xl font-medium">Select a stock to see market data</p>
                            <p className="text-sm text-foreground/20">Use the search bar to find stocks</p>
                        </div>
                    )}
                </div>
            </div>

            {/* Watchlist Add Modal */}
            <AnimatePresence>
                {watchlistModal && (
                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                        className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4"
                        onClick={() => setWatchlistModal(null)}>
                        <motion.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.9, opacity: 0 }}
                            className="glass-card p-6 w-full max-w-sm space-y-4" onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center justify-between">
                                <h3 className="font-black">Add to Watchlist</h3>
                                <button onClick={() => setWatchlistModal(null)} className="text-foreground/40 hover:text-foreground"><X size={18} /></button>
                            </div>
                            <p className="text-sm text-foreground/50">Add <span className="font-bold text-foreground">{watchlistModal.symbol?.replace('.NS', '')}</span> to:</p>

                            <div className="space-y-1 max-h-48 overflow-y-auto">
                                {watchlists.map(wl => (
                                    <button key={wl.id} onClick={() => handleAddToWatchlist(wl.id)}
                                        className="w-full p-3 text-left rounded-xl hover:bg-primary/10 transition-colors flex items-center gap-2">
                                        <Star size={14} className="text-amber-400" />
                                        <span className="font-medium text-sm">{wl.name}</span>
                                        <span className="text-[10px] text-foreground/30 ml-auto">{wl.WatchlistItems?.length || 0} stocks</span>
                                    </button>
                                ))}
                            </div>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
};

export default Stocks;
