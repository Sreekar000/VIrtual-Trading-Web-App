const jwt = require('jsonwebtoken');

const SESSION_AGE = '7d';

function sessionSecret() {
    const secret = process.env.JWT_SECRET;
    const weakDefault = !secret?.trim() || ['fallback_secret', 'yoursecretkeyhere', 'your_super_secret_key'].includes(secret.trim());
    if (weakDefault || (process.env.NODE_ENV === 'production' && Buffer.byteLength(secret) < 32)) {
        throw new Error('JWT_SECRET must be configured with a strong, non-default value.');
    }
    return secret;
}

const sign = id => jwt.sign({ id }, sessionSecret(), { algorithm: 'HS256', expiresIn: SESSION_AGE });
const verify = token => jwt.verify(token, sessionSecret(), { algorithms: ['HS256'], maxAge: SESSION_AGE });

module.exports = { sign, verify, sessionSecret };
