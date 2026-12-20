import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import { useAuth } from './AuthContext';
import API_BASE_URL from '../config';

const MarketDataContext = createContext();

export const useMarketData = () => useContext(MarketDataContext);

export const MarketDataProvider = ({ children }) => {
    const { user } = useAuth();
    const userId = user?.id;
    const [prices, setPrices] = useState({});
    const [subscriptions, setSubscriptions] = useState({});

    const subscribe = useCallback((symbol, source) => {
        if (!symbol) return;
        setSubscriptions(previous => {
            if (previous[symbol]?.has(source)) return previous;
            return { ...previous, [symbol]: new Set([...(previous[symbol] ?? []), source]) };
        });
    }, []);

    const unsubscribe = useCallback((symbol, source) => {
        if (!symbol) return;
        setSubscriptions(previous => {
            if (!previous[symbol]?.has(source)) return previous;
            const next = { ...previous };
            const sources = new Set(next[symbol]);
            sources.delete(source);
            if (sources.size) next[symbol] = sources;
            else delete next[symbol];
            return next;
        });
    }, []);

    useEffect(() => {
        const symbols = Object.keys(subscriptions);
        if (!userId || !symbols.length) return undefined;
        const controller = new AbortController();
        let timer;
        async function poll() {
            const records = {};
            try {
                for (let index = 0; index < symbols.length; index += 50) {
                    const batch = symbols.slice(index, index + 50);
                    const response = await axios.post(`${API_BASE_URL}/stocks/quotes`, { symbols: batch }, {
                        signal: controller.signal, timeout: 23_000
                    });
                    Object.assign(records, response.data);
                }
            } catch {
                // Missing batch rows are explicitly unavailable below.
            }
            if (controller.signal.aborted) return;
            setPrices(previous => Object.fromEntries(symbols.map(symbol => {
                const data = records[symbol];
                const old = previous[symbol]?.c;
                if (!Number.isFinite(data?.c)) return [symbol, { ...data, dataStatus: 'UNAVAILABLE' }];
                return [symbol, { ...data, priceDirection: !Number.isFinite(old) || old === data.c
                    ? 'same' : data.c > old ? 'up' : 'down' }];
            })));
            timer = setTimeout(poll, 5000);
        }
        poll();
        return () => { controller.abort(); clearTimeout(timer); };
    }, [subscriptions, userId]);

    return <MarketDataContext.Provider value={{ prices, subscribe, unsubscribe }}>{children}</MarketDataContext.Provider>;
};
