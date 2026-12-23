// src/bridge.js
// Browser stand-in for the SDK's Electron preload bridge.
//
// `@smartspectra/node-sdk/renderer` expects `window.__smartspectraBridge` with
// attach / postMessage / onMessage / close. In Electron that's an IPC port to
// the main process; here it's a WebSocket to our local Node server, which runs
// the native SDK (see lib/session.js).

'use strict';

const { encode, decode } = require('../lib/wire');

// If the socket backs up (slow machine), drop camera frames rather than
// queueing seconds of video. Control messages are never dropped.
const MAX_BUFFERED_BYTES = 8 * 1024 * 1024;

function installBridge() {
    let ws = null;
    let listener = null;
    let queue = [];

    const deliver = (msg) => { if (listener) listener(msg); };

    function flush() {
        for (const m of queue) ws.send(m);
        queue = [];
    }

    window.__smartspectraBridge = {
        diagnostics: false,

        attach() {
            if (ws) return;
            ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/smartspectra`);
            ws.binaryType = 'arraybuffer';
            ws.onopen = flush;
            ws.onmessage = (ev) => {
                try { deliver(decode(ev.data)); } catch (e) { console.warn('[bridge] bad message', e); }
            };
            ws.onclose = () => {
                if (!ws) return;  // closed on purpose
                ws = null;
                deliver({ kind: 'error', code: 0, retryable: true,
                    message: 'Lost connection to the local server. Is `npm start` still running?' });
            };
        },

        postMessage(msg) {
            if (!ws) throw new Error('bridge: postMessage before attach()');
            if (msg && msg.kind === 'frame') {
                if (ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > MAX_BUFFERED_BYTES) return;
                ws.send(encode(msg));
                return;
            }
            const data = encode(msg);
            if (ws.readyState === WebSocket.OPEN) ws.send(data); else queue.push(data);
        },

        onMessage(cb) { listener = typeof cb === 'function' ? cb : null; },

        close() {
            const s = ws;
            ws = null;
            queue = [];
            listener = null;
            if (s) try { s.close(); } catch { /* already closed */ }
        },
    };
}

module.exports = { installBridge };
