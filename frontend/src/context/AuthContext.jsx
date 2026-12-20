import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import axios from 'axios';
import API_BASE_URL from '../config';

const AuthContext = createContext();

export const useAuth = () => useContext(AuthContext);

export const AuthProvider = ({ children }) => {
    const [user, setUser] = useState(null);
    const [loading, setLoading] = useState(true);
    const [sessionError, setSessionError] = useState('');
    const verification = useRef(null);

    const login = useCallback((token, userData) => {
        verification.current?.abort();
        localStorage.setItem('token', token);
        axios.defaults.headers.common.Authorization = `Bearer ${token}`;
        setUser(userData);
        setSessionError('');
        setLoading(false);
    }, []);

    const logout = useCallback(() => {
        verification.current?.abort();
        localStorage.removeItem('token');
        delete axios.defaults.headers.common.Authorization;
        setUser(null);
        setSessionError('');
        setLoading(false);
    }, []);

    const restore = useCallback(async () => {
        verification.current?.abort();
        const token = localStorage.getItem('token');
        if (!token) { setLoading(false); return; }
        const controller = new AbortController();
        verification.current = controller;
        axios.defaults.headers.common.Authorization = `Bearer ${token}`;
        setLoading(true);
        setSessionError('');
        try {
            const response = await axios.get(`${API_BASE_URL}/auth/me`, { signal: controller.signal, timeout: 8000 });
            if (!controller.signal.aborted) setUser(response.data);
        } catch (error) {
            if (controller.signal.aborted) return;
            if (error.response?.status === 401) logout();
            else setSessionError('Your session could not be checked while the server is unavailable.');
        } finally {
            if (!controller.signal.aborted) setLoading(false);
        }
    }, [logout]);

    useEffect(() => {
        const interceptor = axios.interceptors.response.use(response => response, error => {
            const config = error.config;
            const rejected = config?.headers?.Authorization ?? config?.headers?.get?.('Authorization');
            const current = axios.defaults.headers.common.Authorization;
            if (error.response?.status === 401 && current && rejected === current &&
                config?.url?.startsWith(API_BASE_URL + '/') && !/\/auth\/(login|signup)$/.test(config.url)) {
                logout();
            }
            return Promise.reject(error);
        });
        return () => axios.interceptors.response.eject(interceptor);
    }, [logout]);

    useEffect(() => {
        restore();
        return () => verification.current?.abort();
    }, [restore]);

    return <AuthContext.Provider value={{ user, setUser, loading, sessionError, restore, login, logout }}>{children}</AuthContext.Provider>;
};
