import React, { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import API_BASE_URL from '../../config';

export const fieldClass = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground';
export const buttonClass = 'rounded-lg border border-border px-3 py-2 text-sm font-semibold hover:bg-primary/10 disabled:opacity-50';
export const primaryClass = 'rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50';
export const api = (path, options) => axios({ url: API_BASE_URL + path, timeout: 12000, ...options }).then(res => res.data);
export const describeError = error => error.response?.data?.message || error.message || 'The request failed.';
export const formatNumber = value => value == null ? 'Unavailable' : typeof value === 'number'
    ? value.toLocaleString('en-IN', { maximumFractionDigits: 4 }) : value;

export function useRequest() {
    const [state, setState] = useState({});
    const active = useRef();
    useEffect(() => () => active.current?.abort(), []);

    async function run(request) {
        active.current?.abort();
        const controller = new AbortController();
        active.current = controller;
        setState({ loading: true });
        try {
            const data = await request(controller.signal);
            if (!controller.signal.aborted) setState({ data });
        } catch (error) {
            if (!controller.signal.aborted) setState({ error: describeError(error) });
        }
    }
    return [state, run];
}

export function RequestStatus({ state, retry, loading = 'Loading…' }) {
    if (state.loading) return <p role="status" className="text-sm text-foreground/70">{loading}</p>;
    if (!state.error) return null;
    return (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-red-500/40 p-3 text-sm">
            <span>{state.error}</span>
            <button type="button" className={buttonClass} onClick={retry}>Retry</button>
        </div>
    );
}

export function Panel({ title, children }) {
    return (
        <section className="glass-card min-w-0 space-y-4 p-4 md:p-5">
            <h2 className="text-lg font-bold">{title}</h2>
            {children}
        </section>
    );
}

export function Field({ label, children }) {
    return <label className="block space-y-1 text-sm font-medium"><span>{label}</span>{children}</label>;
}
