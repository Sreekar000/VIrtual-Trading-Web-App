const express = require('express');
const { fn, col, where } = require('sequelize');
const User = require('../models/User');
const sequelize = require('../config/database');
const auth = require('../middleware/auth');
const { sign, sessionSecret } = require('../config/session');
const { sqliteWrite } = require('../config/sqliteWrite');

const router = express.Router();
const ATTEMPTS = 20;
const WINDOW_MS = 300_000;
const recent = new Map();

function throttle(req, res, next) {
    const now = Date.now();
    const address = req.ip;
    const bucket = recent.get(address);
    if (bucket?.until > now) {
        if (bucket.count >= ATTEMPTS) {
            res.set('Retry-After', String(Math.ceil((bucket.until - now) / 1000)));
            return res.status(429).json({ message: 'Too many attempts. Try again shortly.' });
        }
        bucket.count++;
    } else {
        if (recent.size >= 4096) {
            for (const [key, entry] of recent) if (entry.until <= now) recent.delete(key);
            if (recent.size >= 4096) {
                res.set('Retry-After', '60');
                return res.status(429).json({ message: 'Authentication is busy. Try again shortly.' });
            }
        }
        recent.set(address, { count: 1, until: now + WINDOW_MS });
    }
    return next();
}

function credentials(body, creating = false) {
    const suppliedEmail = typeof body?.email === 'string' ? body.email : '';
    const email = creating ? suppliedEmail.trim() : suppliedEmail;
    const password = body?.password;
    if (!email.trim() || email.length > 254 || typeof password !== 'string' || !password ||
        Buffer.byteLength(password) > (creating ? 72 : 1024)) return null;
    if (creating && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
    return { email, password };
}

const caseInsensitive = email => where(fn('lower', col('email')), email.trim().toLowerCase());
const profile = user => ({ id: user.id, name: user.name, email: user.email, balance: user.balance });
const authenticated = user => ({ token: sign(user.id), user: profile(user) });

router.post('/signup', throttle, async (req, res) => {
    const input = credentials(req.body, true);
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!input || input.password.length < 8 || !name || name.length > 100) {
        return res.status(400).json({ message: 'Enter a name, a valid email address and a password of at least 8 characters (maximum 72 bytes).' });
    }
    try {
        sessionSecret();
        const user = await sqliteWrite(sequelize, async transaction => {
            const existing = await User.findOne({ where: caseInsensitive(input.email), transaction });
            return existing ? null : User.create({ ...input, email: input.email.toLowerCase(), name }, { transaction });
        });
        if (!user) return res.status(409).json({ message: 'An account already uses this email.' });
        return res.json(authenticated(user));
    } catch {
        return res.status(503).json({ message: 'Signup is temporarily unavailable.' });
    }
});

router.post('/login', throttle, async (req, res) => {
    const input = credentials(req.body);
    if (!input) return res.status(401).json({ message: 'Invalid credentials.' });
    try {
        let user = await User.findOne({ where: { email: input.email } });
        if (!user) {
            const matches = await User.findAll({ where: caseInsensitive(input.email), limit: 2 });
            if (matches.length === 1) [user] = matches;
        }
        if (!user || !await user.comparePassword(input.password)) {
            return res.status(401).json({ message: 'Invalid credentials.' });
        }
        return res.json(authenticated(user));
    } catch {
        return res.status(503).json({ message: 'Login is temporarily unavailable.' });
    }
});

router.get('/me', auth, async (req, res) => {
    try {
        const user = await User.findByPk(req.user, { attributes: ['id', 'name', 'email', 'balance'] });
        if (!user) return res.status(401).json({ message: 'The session no longer has an account.' });
        return res.json(profile(user));
    } catch {
        return res.status(503).json({ message: 'The account could not be loaded.' });
    }
});

module.exports = router;
