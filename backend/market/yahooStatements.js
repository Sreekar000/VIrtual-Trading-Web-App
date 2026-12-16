// The client drops reported zeros and currency metadata when grouping its result.
// Group the documented provider points directly, keeping their individual currency and period.
function decodeAnnualStatements(payload) {
    const series = payload?.timeseries?.result;
    if (!Array.isArray(series)) throw new Error('Unexpected Yahoo Finance statement shape.');
    const groups = new Map();
    for (const entry of series) {
        for (const [key, points] of Object.entries(entry)) {
            if (!/^annual[A-Z]/.test(key) || !Array.isArray(points)) continue;
            const name = key.slice(6).replace(/^[A-Z](?=[a-z])/, letter => letter.toLowerCase());
            for (const point of points) {
                const date = point?.asOfDate;
                const currency = point?.currencyCode;
                const value = point?.reportedValue?.raw;
                if (point?.periodType !== '12M' || !/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')
                    || !/^[A-Z]{3}$/.test(currency ?? '') || !Number.isFinite(value)) continue;
                if (!groups.has(currency)) groups.set(currency, new Map());
                const dates = groups.get(currency);
                if (!dates.has(date)) dates.set(date, { date });
                dates.get(date)[name] = value;
            }
        }
    }
    const currencies = [...groups].sort((a, b) => b[1].size - a[1].size);
    const [currency, dates] = currencies[0] ?? [];
    return { currency: currencies.length === 1 ? currency : null,
        rows: currencies.length === 1 ? [...dates.values()].sort((a, b) => b.date.localeCompare(a.date)) : [] };
}

module.exports = { decodeAnnualStatements };
