const { IncomingMessage, ServerResponse } = require('node:http');
const { Duplex } = require('node:stream');

// Run the actual Express stack over in-process HTTP messages.
function request(app, method, url, { data, token } = {}) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        const socket = new Duplex({
            read() {},
            write(chunk, _encoding, done) { chunks.push(Buffer.from(chunk)); done(); }
        });
        const req = new IncomingMessage(socket);
        req.method = method;
        req.url = url;
        req.httpVersion = '1.0';
        req.httpVersionMajor = 1;
        req.httpVersionMinor = 0;
        req.headers.connection = 'close';
        if (token) req.headers.authorization = `Bearer ${token}`;
        if (data !== undefined) {
            const body = Buffer.from(JSON.stringify(data));
            req.headers['content-type'] = 'application/json';
            req.headers['content-length'] = String(body.length);
            req.push(body);
        }
        req.complete = true;
        req.push(null);
        const res = new ServerResponse(req);
        res.assignSocket(socket);
        res.on('finish', () => {
            const raw = Buffer.concat(chunks).toString('utf8');
            const content = raw.slice(raw.indexOf('\r\n\r\n') + 4);
            try {
                resolve({ status: res.statusCode, body: content ? JSON.parse(content) : null });
            } catch (error) {
                reject(error);
            } finally {
                socket.destroy();
            }
        });
        res.on('error', reject);
        app(req, res);
    });
}

module.exports = { request };
