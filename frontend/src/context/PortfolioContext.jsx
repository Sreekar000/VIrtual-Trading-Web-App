import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import axios from 'axios';
import { useAuth } from './AuthContext';
import { useMarketData } from './MarketDataContext';
import API_BASE_URL from '../config';

const PortfolioContext = createContext();

export const usePortfolio = () => useContext(PortfolioContext);

export const PortfolioProvider = ({ children }) => {
    const { user, setUser } = useAuth();
    const userId = user?.id;
    const { prices, subscribe, unsubscribe } = useMarketData();
    const [portfolioItems, setPortfolioItems] = useState([]);
    const [lifetimeStats, setLifetimeStats] = useState(null);
    const [loading, setLoading] = useState(true);
    const [portfolioError, setPortfolioError] = useState('');
    const request = useRef(0);
    const statsRequest = useRef(0);

    const fetchPortfolio = useCallback(async (silent = false) => {
        if (!userId) return;
        const version = ++request.current;
        if (!silent) setLoading(true);
        try {
            const res = await axios.get(`${API_BASE_URL}/trades/portfolio`);
            if (version === request.current) {
                setPortfolioItems(res.data);
                setPortfolioError('');
            }
        } catch (err) {
            if (version === request.current) setPortfolioError(err.response?.data?.message || 'Portfolio data is unavailable.');
        } finally {
            if (version === request.current) setLoading(false);
        }
    }, [userId]);

    // Handle price subscriptions for portfolio items
    useEffect(() => {
        if (!portfolioItems.length) return;
        const symbols = portfolioItems.map(item => item.stockSymbol);
        symbols.forEach(symbol => subscribe(symbol, 'portfolio'));

        return () => {
            symbols.forEach(symbol => unsubscribe(symbol, 'portfolio'));
        };
    }, [portfolioItems, subscribe, unsubscribe]);

    const enrichedPortfolio = useMemo(() => portfolioItems.map(item => {
        const quote = prices[item.stockSymbol];
        const hasMarketQuote = Number.isFinite(quote?.c);
        const currentPrice = hasMarketQuote ? quote.c : item.averagePrice;
        const value = currentPrice * item.quantity;
        const invested = item.averagePrice * item.quantity;
        const profit = value - invested;
        const close = quote?.pc;
        const dayChange = hasMarketQuote && Number.isFinite(close) && close > 0 ? (currentPrice - close) * item.quantity : null;
        return {
            ...item, currentPrice, value, profit, profitPercent: invested > 0 ? profit / invested * 100 : 0,
            hasMarketQuote, valuationBasis: hasMarketQuote ? 'MARKET_QUOTE' : 'COST_BASIS',
            dayChange, dayChangePercent: dayChange === null ? null : dayChange / (close * item.quantity) * 100,
            open: quote?.o, high: quote?.h, low: quote?.l, prevClose: close
        };
    }), [portfolioItems, prices]);

    const stats = useMemo(() => {
        const totalInvested = enrichedPortfolio.reduce((sum, position) => sum + position.quantity * position.averagePrice, 0);
        const currentValue = enrichedPortfolio.reduce((sum, position) => sum + position.value, 0);
        const dayChange = enrichedPortfolio.reduce((sum, position) => sum + (position.dayChange ?? 0), 0);
        const profit = currentValue - totalInvested;
        return {
            totalValue: currentValue + (user?.balance ?? 0), totalInvested, currentValue, profit,
            profitPercent: totalInvested > 0 ? profit / totalInvested * 100 : 0,
            dayChange, dayChangePercent: currentValue > dayChange ? dayChange / (currentValue - dayChange) * 100 : 0,
            hasEstimatedValues: enrichedPortfolio.some(item => !item.hasMarketQuote)
        };
    }, [enrichedPortfolio, user?.balance]);

    const fetchLifetimeStats = useCallback(async () => {
        if (!userId) return;
        const version = ++statsRequest.current;
        try {
            const res = await axios.get(`${API_BASE_URL}/trades/stats`);
            if (version === statsRequest.current) setLifetimeStats(res.data);
        } catch {
            if (version === statsRequest.current) setLifetimeStats(null);
        }
    }, [userId]);

    const sellStock = async (symbol, quantity) => {
        try {
            const res = await axios.post(`${API_BASE_URL}/trades/sell`, { symbol, quantity: Number(quantity) });
            setUser(current => current && current.id === userId ? { ...current, balance: res.data.balance } : current);
            await fetchPortfolio(true);
            await fetchLifetimeStats();
            return { success: true, message: res.data.message };
        } catch (err) {
            return { success: false, message: err.response?.data?.message || 'Sale failed' };
        }
    };

    const invalidateRequests = useCallback(() => { request.current++; statsRequest.current++; }, []);
    useEffect(() => {
        if (userId) {
            fetchPortfolio();
            fetchLifetimeStats();
        }
        return invalidateRequests;
    }, [userId, fetchPortfolio, fetchLifetimeStats, invalidateRequests]);

    return (
        <PortfolioContext.Provider value={{
            portfolio: enrichedPortfolio,
            stats,
            lifetimeStats,
            loading, portfolioError,
            refreshPortfolio: fetchPortfolio,
            refreshStats: fetchLifetimeStats,
            sellStock
        }}>
            {children}
        </PortfolioContext.Provider>
    );
};
