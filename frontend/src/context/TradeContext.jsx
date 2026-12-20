import React, { createContext, useContext, useState, useCallback } from 'react';
import axios from 'axios';
import { useAuth } from './AuthContext';
import { usePortfolio } from './PortfolioContext';
import API_BASE_URL from '../config';

const TradeContext = createContext();

export const useTrade = () => useContext(TradeContext);

export const TradeProvider = ({ children }) => {
    const { user, setUser } = useAuth();
    const { refreshPortfolio, refreshStats } = usePortfolio();
    const [tradeHistory, setTradeHistory] = useState([]);
    const [historyLoading, setHistoryLoading] = useState(false);
    const [historyError, setHistoryError] = useState('');

    const executeTrade = useCallback(async (type, symbol, quantity) => {
        try {
            const res = await axios.post(`${API_BASE_URL}/trades/${type.toLowerCase()}`, {
                symbol,
                quantity: Number(quantity)
            });
            setUser(current => current && current.id === user?.id ? { ...current, balance: res.data.balance } : current);
            // Refresh portfolio and stats after trade
            await refreshPortfolio(true);
            await refreshStats();
            return { success: true, message: res.data.message, balance: res.data.balance };
        } catch (err) {
            return { success: false, message: err.response?.data?.message || 'Trade failed' };
        }
    }, [user, setUser, refreshPortfolio, refreshStats]);

    const fetchHistory = useCallback(async () => {
        setHistoryLoading(true);
        setHistoryError('');
        try {
            const res = await axios.get(`${API_BASE_URL}/trades/history`);
            setTradeHistory(res.data);
        } catch (err) {
            setHistoryError(err.response?.data?.message || 'Trade history is unavailable.');
        } finally {
            setHistoryLoading(false);
        }
    }, []);

    return (
        <TradeContext.Provider value={{
            tradeHistory,
            historyLoading,
            historyError,
            executeTrade,
            fetchHistory
        }}>
            {children}
        </TradeContext.Provider>
    );
};
