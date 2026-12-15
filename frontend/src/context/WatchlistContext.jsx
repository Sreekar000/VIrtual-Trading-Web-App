import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import { useAuth } from './AuthContext';
import { useMarketData } from './MarketDataContext';
import API_BASE_URL from '../config';

const WatchlistContext = createContext();

export const useWatchlist = () => useContext(WatchlistContext);

export const WatchlistProvider = ({ children }) => {
    const { user } = useAuth();
    const userId = user?.id;
    const { prices, subscribe, unsubscribe } = useMarketData();
    const [watchlists, setWatchlists] = useState([]);
    const [activeWatchlistId, setActiveWatchlistId] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    const fetchWatchlists = useCallback(async signal => {
        if (!userId) return;
        setError('');
        try {
            const res = await axios.get(`${API_BASE_URL}/watchlists`, { signal, timeout: 8000 });
            if (!signal?.aborted) {
                setWatchlists(res.data);
                setActiveWatchlistId(current => res.data.some(item => item.id === current) ? current : res.data[0]?.id ?? null);
            }
        } catch (err) {
            if (!signal?.aborted) setError(err.response?.data?.message || 'Watchlists are unavailable.');
        } finally {
            if (!signal?.aborted) setLoading(false);
        }
    }, [userId]);

    // Handle price subscriptions for active watchlist
    useEffect(() => {
        const activeWl = watchlists.find(w => w.id === activeWatchlistId);
        if (!activeWl || !activeWl.WatchlistItems) return;

        const symbols = activeWl.WatchlistItems.map(item => item.stockSymbol);
        symbols.forEach(symbol => subscribe(symbol, 'watchlist'));

        return () => {
            symbols.forEach(symbol => unsubscribe(symbol, 'watchlist'));
        };
    }, [watchlists, activeWatchlistId, subscribe, unsubscribe]);

    const createWatchlist = async (name) => {
        try {
            const res = await axios.post(`${API_BASE_URL}/watchlists`, { name });
            setWatchlists(prev => [...prev, res.data]);
            return res.data;
        } catch (err) {
            setError(err.response?.data?.message || 'The watchlist could not be created.');
            return null;
        }
    };

    const renameWatchlist = async (id, name) => {
        try {
            await axios.put(`${API_BASE_URL}/watchlists/${id}`, { name });
            setWatchlists(prev => prev.map(w => w.id === id ? { ...w, name } : w));
        } catch (err) { setError(err.response?.data?.message || 'The watchlist could not be updated.'); }
    };

    const deleteWatchlist = async (id) => {
        try {
            await axios.delete(`${API_BASE_URL}/watchlists/${id}`);
            setWatchlists(prev => prev.filter(w => w.id !== id));
            if (activeWatchlistId === id) {
                const remaining = watchlists.filter(w => w.id !== id);
                setActiveWatchlistId(remaining.length > 0 ? remaining[0].id : null);
            }
        } catch (err) { setError(err.response?.data?.message || 'The watchlist could not be updated.'); }
    };

    const addToWatchlist = async (watchlistId, stockSymbol, companyName) => {
        try {
            const res = await axios.post(`${API_BASE_URL}/watchlists/${watchlistId}/items`, { stockSymbol, companyName });
            setWatchlists(prev => prev.map(w => w.id === watchlistId
                ? { ...w, WatchlistItems: [...(w.WatchlistItems || []), res.data] }
                : w
            ));
            return { success: true };
        } catch (err) {
            return { success: false, message: err.response?.data?.message || 'Failed to add' };
        }
    };

    const removeFromWatchlist = async (watchlistId, itemId) => {
        try {
            await axios.delete(`${API_BASE_URL}/watchlists/${watchlistId}/items/${itemId}`);
            setWatchlists(prev => prev.map(w => w.id === watchlistId
                ? { ...w, WatchlistItems: (w.WatchlistItems || []).filter(i => i.id !== itemId) }
                : w
            ));
        } catch (err) { setError(err.response?.data?.message || 'The watchlist could not be updated.'); }
    };

    useEffect(() => {
        const controller = new AbortController();
        if (userId) fetchWatchlists(controller.signal);
        return () => controller.abort();
    }, [userId, fetchWatchlists]);

    return (
        <WatchlistContext.Provider value={{
            watchlists, activeWatchlistId, setActiveWatchlistId,
            watchlistPrices: prices, loading, error,
            createWatchlist, renameWatchlist, deleteWatchlist,
            addToWatchlist, removeFromWatchlist, refreshWatchlists: fetchWatchlists
        }}>
            {children}
        </WatchlistContext.Provider>
    );
};
