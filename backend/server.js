const express = require('express');
const cors = require('cors');
if (require.main === module) require('dotenv').config({ path: ['.env.local', '.env'] });

const app = express();
app.disable('x-powered-by');
const browserOrigins = new Set((process.env.CORS_ORIGINS ?? '').split(',').map(origin => origin.trim()).filter(Boolean));
if (process.env.NODE_ENV !== 'production') {
    browserOrigins.add('http://localhost:5173');
    browserOrigins.add('http://127.0.0.1:5173');
    browserOrigins.add('http://localhost:3000');
}
app.use(cors({ origin: (origin, done) => done(null, Boolean(origin && browserOrigins.has(origin))) }));
app.use(express.json());

const path = require('path');

// Serve Static Files
app.use(express.static(path.join(__dirname, '../frontend/dist')));

const sequelize = require('./config/database');
const { sessionSecret } = require('./config/session');

app.get('/api/health', async (_req, res) => {
    try {
        await sequelize.authenticate();
        res.json({ status: 'OK' });
    } catch {
        res.status(503).json({ status: 'DATABASE_UNAVAILABLE' });
    }
});

// Routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/stocks', require('./routes/stocks'));
app.use('/api/trades', require('./routes/trades'));
app.use('/api/leaderboard', require('./routes/leaderboard'));
app.use('/api/watchlists', require('./routes/watchlists'));
app.use('/api', require('./intelligence'));

// Handle SPA
app.get('*', (req, res) => {
    if (req.path.startsWith('/api')) return res.status(404).json({ message: 'API Route Not Found' });
    res.sendFile(path.join(__dirname, '../frontend/dist/index.html'));
});

app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (req.path.startsWith('/api')) {
        const status = [400, 413, 415].includes(error.status) ? error.status : 500;
        return res.status(status).json({ message: status === 500 ? 'The request could not be completed.' : 'Invalid request body.' });
    }
    return res.status(error.status === 404 ? 404 : 500).send('The application could not load this page.');
});

async function start() {
    try {
        const port = Number(process.env.PORT ?? 5000);
        if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Configure a valid PORT.');
        sessionSecret();
        await sequelize.sync();
        await new Promise((resolve, reject) => {
            const server = app.listen(port, resolve);
            server.once('error', reject);
        });
        console.log(`Server running on port ${port}`);
    } catch (error) {
        const configuredInput = error.message.startsWith('JWT_SECRET') || error.message.startsWith('Configure a valid PORT');
        console.error(configuredInput ? error.message : `Server startup failed (${error.code ?? error.name}).`);
        process.exitCode = 1;
        await sequelize.close().catch(() => {});
    }
}

if (require.main === module) start();
module.exports = app;
