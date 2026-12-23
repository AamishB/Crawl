// lib/session.js
// One SmartSpectra session per browser connection, running in Node.
//
// The browser page uses the SDK's renderer module, which captures the camera
// and speaks a small message protocol (configure / start / stop / reset /
// frame / destroy, answered with acks and events). This file is the Node end
// of that protocol: it feeds frames into the native SDK and sends status and
// metrics back. It mirrors what `@smartspectra/node-sdk/main` does inside
// Electron, but over a WebSocket.

'use strict';

const {
    SmartSpectraSDK, SmartSpectraLogLevel, ProcessingStatus, SmartSpectraErrorCode, CameraSelection, ValidationCode,
} = require('@smartspectra/node-sdk');
const { encode, decode } = require('./wire');

const MAX_FRAME_DIM = 4096;
const MAX_FRAME_BYTES = 64 * 1024 * 1024;

const nameOf = (table) => Object.fromEntries(Object.entries(table).map(([k, v]) => [v, k.replace(/^k/, '')]));
const STATUS = nameOf(ProcessingStatus);
const ERROR = nameOf(SmartSpectraErrorCode);
const VALIDATION = nameOf(ValidationCode);

// SDK native log level. kError hides the engine's routine warnings; set
// SMARTSPECTRA_LOG=warning (or info / debug) in .env to see more.
const LOG_LEVEL = {
    debug: SmartSpectraLogLevel.kDebug, info: SmartSpectraLogLevel.kInfo,
    warning: SmartSpectraLogLevel.kWarning, error: SmartSpectraLogLevel.kError, none: SmartSpectraLogLevel.kNone,
}[(process.env.SMARTSPECTRA_LOG || 'error').toLowerCase()] ?? SmartSpectraLogLevel.kError;

function attachSession(ws, { apiKey, log = console }) {
    let sdk = null;
    let teardown = Promise.resolve();
    let dropped = 0;
    let status = ProcessingStatus.kUninitialized;
    let framesIn = 0;
    let nativeCamera = false;
    let stopReadLog = () => {};   // the SDK reads the camera itself: no frames to count
    let fpsTimer = null;

    // While measuring, print how many frames per second actually arrive.
    // The SDK needs a steady ~30 fps; much lower usually means the PC or
    // browser can't keep up.
    function startFpsLog() {
        stopFpsLog();
        framesIn = 0;
        fpsTimer = setInterval(() => {
            log.log(`[smartspectra] receiving ${(framesIn / 10).toFixed(1)} frames/s`);
            framesIn = 0;
        }, 10000);
        fpsTimer.unref();
    }
    function stopFpsLog() { if (fpsTimer) clearInterval(fpsTimer); fpsTimer = null; }

    const send = (msg) => {
        if (ws.readyState !== ws.OPEN) return;
        try { ws.send(encode(msg)); } catch (e) { log.warn(`[session] send failed: ${e.message}`); }
    };
    const ackOk = (replyId, payload = null) => send({ kind: 'ack', replyId, ok: true, payload });
    const ackFail = (replyId, e) => send({
        kind: 'ack', replyId, ok: false,
        error: { code: typeof e.code === 'number' ? e.code : 0, message: e.message || String(e), retryable: !!e.retryable },
    });

    function retire() {
        stopFpsLog();
        stopReadLog();
        if (!sdk) return;
        const old = sdk;
        sdk = null;
        let done;
        try { done = old.destroy(); } catch (e) { done = Promise.reject(e); }
        teardown = Promise.allSettled([teardown, Promise.resolve(done)]).then(() => {});
    }

    function configure(options = {}) {
        retire();
        const metrics = Array.isArray(options.requestedMetrics)
            ? options.requestedMetrics.filter((v) => Number.isInteger(v)).slice(0, 128)
            : undefined;
        // The API key always comes from the server's .env, never the browser.
        sdk = new SmartSpectraSDK({
            apiKey,
            requestedMetrics: metrics && metrics.length ? metrics : undefined,
            enableAccumulatedOutput: !!options.enableAccumulatedOutput,
            logLevel: LOG_LEVEL,
            enableTelemetry: false,     // no diagnostic reports sent to Presage
        });
        status = ProcessingStatus.kUninitialized;
        sdk.on('processingStatus', (st) => {
            status = st;
            log.log(`[smartspectra] status: ${STATUS[st] || st}`);
            if (st === ProcessingStatus.kRunning && !nativeCamera) startFpsLog();
            else if (st !== ProcessingStatus.kStarting) stopFpsLog();
            send({ kind: 'processingStatus', status: st });
        });
        let lastHint = null;
        sdk.on('validationStatus', (code, ts, hint) => {
            const name = VALIDATION[code] || code;
            // ChestNotVisible only matters for breathing, which the game doesn't ask for.
            if (name !== lastHint && name !== 'ChestNotVisible') { log.log(`[smartspectra] hint: ${name}`); lastHint = name; }
            send({ kind: 'validationStatus', code, timestampUs: ts, hint });
        });
        let readings = 0;
        sdk.on('metrics', (buf, ts) => { readings++; send({ kind: 'metrics', buffer: buf, timestampUs: ts }); });
        // Every 10 s: how many readings came through (a count only, never the values).
        const readTimer = setInterval(() => {
            if (status === ProcessingStatus.kRunning) log.log(`[smartspectra] readings in last 10 s: ${readings}`);
            readings = 0;
        }, 10000);
        readTimer.unref();
        stopReadLog = () => clearInterval(readTimer);
        sdk.on('accumulatedMetrics', (buf, ts) => send({ kind: 'accumulatedMetrics', buffer: buf, timestampUs: ts }));
        sdk.on('frameSentThrough', (sent, ts) => send({ kind: 'frameSentThrough', sent, timestampUs: ts }));
        sdk.on('error', (code, message, retryable) => {
            log.error(`[smartspectra] ERROR ${ERROR[code] || code}: ${message}${retryable ? ' (retryable)' : ''}`);
            send({ kind: 'error', code, name: ERROR[code] || null, message, retryable });
        });
    }

    function onFrame(m) {
        // Only feed frames while a session is starting or running. After an
        // error the browser keeps sending until Stop; those are dropped here
        // quietly instead of flooding the console.
        if (!sdk || (status !== ProcessingStatus.kStarting && status !== ProcessingStatus.kRunning)) return;
        const w = m.width | 0, h = m.height | 0;
        if (w <= 0 || h <= 0 || w > MAX_FRAME_DIM || h > MAX_FRAME_DIM ||
            !m.buffer || m.buffer.byteLength > MAX_FRAME_BYTES) return;
        try {
            sdk.sendFrame(Buffer.from(m.buffer), w, h, m.stride | 0, m.pixelFormat | 0, m.timestampUs);
            framesIn++;
        } catch (e) {
            if (++dropped === 1 || dropped % 30 === 0) log.warn(`[session] dropped frame (${dropped}): ${e.message}`);
        }
    }

    ws.on('message', (data, isBinary) => {
        let m;
        try { m = decode(isBinary ? data : data.toString()); } catch { return; }
        if (!m || typeof m.kind !== 'string') return;
        try {
            switch (m.kind) {
                case 'configure': return configure(m.options);
                case 'frame': return onFrame(m);
                case 'start': {
                    if (!sdk) throw new Error('start before configure');
                    const target = sdk;
                    teardown.then(() => {
                        if (sdk !== target) return ackFail(m.replyId, new Error('session replaced before start'));
                        target.useCustomInput(m.frameTransform | 0);
                        target.start();
                        ackOk(m.replyId);
                    }).catch((e) => ackFail(m.replyId, e));
                    return;
                }
                case 'startCamera': {
                    // The game's path: the native SDK opens the camera itself, here
                    // in Node, so no frames have to cross from the page (the page is
                    // busy drawing the cave and could only ship ~10 frames/s).
                    if (!sdk) throw new Error('startCamera before configure');
                    const target = sdk;
                    teardown.then(() => {
                        if (sdk !== target) return ackFail(m.replyId, new Error('session replaced before start'));
                        // Windows cameras don't report which way they face, so pick the
                        // first one found by its id, at the SDK's own default capture mode.
                        let cams = [];
                        try { cams = SmartSpectraSDK.availableCameras(); } catch { /* discovery failed */ }
                        const cam = cams[0];
                        log.log(`[smartspectra] camera: ${cam ? `${cam.name || cam.id}` : 'default'}`);
                        target.useCamera(cam ? CameraSelection.byId(cam.id) : CameraSelection.default);
                        nativeCamera = true;
                        target.start();
                        ackOk(m.replyId);
                    }).catch((e) => ackFail(m.replyId, e));
                    return;
                }
                case 'stop':
                    if (!sdk) return ackOk(m.replyId);
                    sdk.stopAsync().then(() => ackOk(m.replyId), (e) => ackFail(m.replyId, e));
                    return;
                case 'reset':
                    if (sdk) sdk.reset();
                    return ackOk(m.replyId);
                case 'requestInsight': {
                    if (!sdk) throw new Error('requestInsight before configure');
                    return ackOk(m.replyId, { requestId: sdk.requestInsight(String(m.text).slice(0, 8192)) });
                }
                case 'debugFear':
                    log.log(`[fear] ${m.calibrated ? `level ${Number(m.fear).toFixed(2)}` : 'measuring your calm baseline…'}`);
                    return;
                case 'destroy':
                    retire();
                    return;
                default:
                    return;
            }
        } catch (e) {
            if (typeof m.replyId === 'number') ackFail(m.replyId, e);
            else send({ kind: 'error', code: 0, message: e.message || String(e), retryable: false });
        }
    });

    ws.on('close', retire);
    ws.on('error', retire);
}

module.exports = { attachSession };
