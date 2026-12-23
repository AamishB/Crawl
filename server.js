// server.js
// Local server for the SmartSpectra browser app.
//
//   http://127.0.0.1:5173/          the page (public/)
//   ws://127.0.0.1:5173/smartspectra the SDK link: the page streams camera
//                                     frames here, the native SDK runs in this
//                                     Node process, and metrics stream back.
//
// The native SDK can't run inside a browser, so this process hosts it. The API
// key stays here (read from .env) and is never sent to the page.

'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const { WebSocketServer } = require('ws');

// Load .env if present (built into Node 20.12+).
try { process.loadEnvFile(path.join(__dirname, '.env')); } catch { /* no .env: fine */ }

const { attachSession } = require('./lib/session');

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT) || 5173;
const PUBLIC_DIR = path.join(__dirname, 'public');
const API_KEY = (process.env.SMARTSPECTRA_API_KEY || '').trim();
const HAS_KEY = API_KEY !== '' && API_KEY !== 'YOUR_API_KEY_HERE';

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js':   'text/javascript; charset=utf-8',
    '.css':  'text/css; charset=utf-8',
    '.map':  'application/json; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg':  'image/svg+xml',
    '.png':  'image/png',
    '.gif':  'image/gif',
    '.webp': 'image/webp',
    '.webm': 'video/webm',
    '.mp4':  'video/mp4',
    '.wasm': 'application/wasm',
    '.tflite': 'application/octet-stream',
    '.glb':  'model/gltf-binary',
    '.ico':  'image/x-icon',
};

function handler(req, res) {
    const url = new URL(req.url, 'http://local');

    if (url.pathname === '/api/status') {
        res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify({ ok: true, apiKeyConfigured: HAS_KEY }));
    }

    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const filePath = path.resolve(PUBLIC_DIR, rel);
    if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
        res.writeHead(403); return res.end('Forbidden');
    }
    fs.readFile(filePath, (err, data) => {
        if (err) {
            res.writeHead(404, { 'Content-Type': 'text/plain' });
            return res.end(rel.startsWith('dist/') ? 'Not built yet: run `npm run build`.' : 'Not found');
        }
        res.writeHead(200, {
            'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
            'Cache-Control': 'no-cache',
        });
        res.end(data);
    });
}

function start({ host = HOST, port = PORT } = {}) {
    return new Promise((resolve, reject) => {
        const server = http.createServer(handler);
        const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 * 1024 });

        server.on('upgrade', (req, socket, head) => {
            const { pathname } = new URL(req.url, 'http://local');
            // Only accept our own page: other websites could otherwise open a
            // socket to localhost and use your camera session and API key.
            // The Host check also blocks DNS-rebinding tricks.
            const host = req.headers.host || '';
            const hostOk = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(host);
            const origin = req.headers.origin || '';
            if (pathname !== '/smartspectra' || !hostOk || origin !== `http://${host}`) {
                socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
                return socket.destroy();
            }
            wss.handleUpgrade(req, socket, head, (ws) => {
                if (!HAS_KEY) {
                    ws.send(JSON.stringify({ kind: 'error', code: 0, retryable: false,
                        message: 'No API key on the server. Copy .env.example to .env, set SMARTSPECTRA_API_KEY, and restart.' }));
                }
                attachSession(ws, { apiKey: API_KEY });
            });
        });

        server.once('error', reject);
        server.listen(port, host, () => resolve({ server, url: `http://${host}:${server.address().port}` }));
    });
}

function openBrowser(url) {
    const cmd = process.platform === 'win32' ? `start "" "${url}"`
        : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
    exec(cmd, () => { /* best effort */ });
}

module.exports = { start };

// Keep the server up if something unexpected throws; print it instead.
process.on('uncaughtException', (err) => console.error('[server] unexpected error:', err));
process.on('unhandledRejection', (err) => console.error('[server] unhandled rejection:', err));

if (require.main === module) {
    start()
        .then(({ url }) => {
            console.log(`SmartSpectra running at ${url}  (open it in Chrome or Edge)`);
            if (!HAS_KEY) console.warn('Warning: SMARTSPECTRA_API_KEY is not set in .env, so measuring will fail.');
            if (process.env.NO_OPEN !== '1') openBrowser(url);
        })
        .catch((err) => {
            console.error(err.code === 'EADDRINUSE'
                ? `Port ${PORT} is busy. Set another PORT in .env.` : err.message);
            process.exit(1);
        });
}
