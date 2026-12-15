const { ServiceError, withTimeout } = require('../intelligence/contracts');

function createMlClient({ url, token, fetchImpl = fetch, timeoutMs = 4000 }) {
    let upstream = null;
    if (url && token) {
        try {
            const candidate = new URL(url);
            if (['http:', 'https:'].includes(candidate.protocol) && !candidate.username && !candidate.password
                && !candidate.search && !candidate.hash && (candidate.pathname === '/' || candidate.pathname === '')) {
                upstream = candidate.origin;
            }
        } catch {
            // The status endpoint reports missing or invalid configuration.
        }
    }

    return {
        async request(userId, path, data) {
            if (!upstream) throw new ServiceError(503, 'ML_NOT_CONFIGURED', 'The ML service is not configured.');
            try {
                return await withTimeout(async signal => {
                    const response = await fetchImpl(upstream + path, {
                        method: data === undefined ? 'GET' : 'POST',
                        headers: { authorization: `Bearer ${token}`, 'x-ml-owner': String(userId), 'content-type': 'application/json' },
                        body: data === undefined ? undefined : JSON.stringify(data),
                        redirect: 'error', signal
                    });
                    const body = await response.json();
                    if (!response.ok) {
                        const detail = body?.detail;
                        if ([400, 404, 413, 422, 429, 503].includes(response.status)
                            && typeof detail?.message === 'string' && typeof detail?.code === 'string') {
                            throw new ServiceError(response.status, detail.code, detail.message);
                        }
                        throw new ServiceError(502, 'ML_SERVICE_ERROR', 'The ML service could not complete the request.');
                    }
                    if (!body || typeof body !== 'object' || Array.isArray(body)) {
                        throw new ServiceError(502, 'ML_SERVICE_ERROR', 'The ML service returned an invalid response.');
                    }
                    return body;
                }, timeoutMs);
            } catch (error) {
                if (error instanceof ServiceError) throw error;
                throw new ServiceError(503, 'ML_SERVICE_UNAVAILABLE', 'The ML service is unavailable.');
            }
        }
    };
}

module.exports = { createMlClient };
