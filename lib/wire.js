// lib/wire.js
// Encoding for bridge messages over a WebSocket, shared by server and browser.
//
// Messages are plain objects with a `kind`. Most go as JSON text. Messages
// carrying binary data in `buffer` (camera frames one way, metrics the other)
// go as one binary WebSocket message:
//   [uint32 little-endian header length][header JSON, utf-8][buffer bytes]

'use strict';

const enc = new TextEncoder();
const dec = new TextDecoder();

function encode(msg) {
    const buf = msg && msg.buffer;
    if (!buf || typeof buf.byteLength !== 'number') return JSON.stringify(msg);
    const { buffer: _omit, ...rest } = msg;
    const header = enc.encode(JSON.stringify(rest));
    const bytes = buf instanceof ArrayBuffer ? new Uint8Array(buf)
        : new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    const out = new Uint8Array(4 + header.byteLength + bytes.byteLength);
    new DataView(out.buffer).setUint32(0, header.byteLength, true);
    out.set(header, 4);
    out.set(bytes, 4 + header.byteLength);
    return out;
}

// `data` is a string, or binary as ArrayBuffer / Uint8Array / Node Buffer.
function decode(data) {
    if (typeof data === 'string') return JSON.parse(data);
    const u8 = data instanceof ArrayBuffer ? new Uint8Array(data)
        : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const len = new DataView(u8.buffer, u8.byteOffset, u8.byteLength).getUint32(0, true);
    const msg = JSON.parse(dec.decode(u8.subarray(4, 4 + len)));
    // Copy into a standalone ArrayBuffer so receivers can keep it.
    msg.buffer = u8.slice(4 + len).buffer;
    return msg;
}

module.exports = { encode, decode };
