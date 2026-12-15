const { TokenExpiredError, JsonWebTokenError, NotBeforeError } = require('jsonwebtoken');
const { verify } = require('../config/session');

module.exports = (req, res, next) => {
    const token = req.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
    if (!token) return res.status(401).json({ message: 'A bearer token is required.' });
    try {
        const verified = verify(token);
        if (!Number.isSafeInteger(verified?.id) || verified.id < 1) {
            return res.status(401).json({ message: 'The session is invalid or expired.' });
        }
        req.user = verified.id;
    } catch (error) {
        if (error instanceof TokenExpiredError || error instanceof JsonWebTokenError || error instanceof NotBeforeError) {
            return res.status(401).json({ message: 'The session is invalid or expired.' });
        }
        return res.status(503).json({ message: 'Authentication is unavailable.' });
    }
    return next();
};
