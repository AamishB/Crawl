// src/fear.js
// Fear from the camera, through the SmartSpectra SDK. Nothing here is ever shown
// on screen: the game only gets one hidden number, `level`, from 0 (calm) to 1.
//
// How it reads you:
//   1. The SDK runs only while you are in the cave (start on landing, stop at
//      the end or when you leave), so credits are spent only during play. It
//      opens the camera itself in the local server (Node), not in this page.
//   2. Your first stretch in the cave is your calm baseline: the median pulse
//      and breathing rate over BASELINE_S seconds.
//   3. After that, fear is how far your pulse and breathing have climbed above
//      your own baseline, plus a short jolt when you flinch (sudden motion).
//   4. If the reading drops out (face out of view, too dark), the last value is
//      held and slowly eases off, instead of snapping to zero.
// With no API key, or if the SDK fails, `level` simply stays 0 and the game
// plays on (movement and microphone noise still work).

'use strict';

const { installBridge } = require('./bridge');

const BASELINE_S = 30;        // seconds of calm reading before fear counts
const PULSE_SPAN = 20;        // beats/min above baseline that reads as full fear
const BREATH_SPAN = 10;       // breaths/min above baseline that reads as full fear
const FLINCH = 0.3;           // a sudden jolt of motion
const STILL_S = 3;            // ...out of at least this long holding still
const FLINCH_GAP_S = 8;       // and not more often than this
const SMOOTH_S = 2.5;         // how quickly the level follows the reading
const STALE_S = 4;            // no fresh reading for this long: the face is lost
const LOST_EASE_S = 12;       // then the held value eases off this slowly
const CAMERA = { width: 640, height: 480, fps: 30 };   // the SDK's own camera capture

const latest = (arr) => (Array.isArray(arr) && arr.length ? arr[arr.length - 1] : null);
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : null; };
const clamp01 = (v) => Math.max(0, Math.min(1, v));

function createFear({ debug = false, enabled = true } = {}) {
    let mods = null, retries = 0;
    let stillSince = 0, lastFlinch = -1e9;
    let active = false, running = false;
    let level = 0, flinch = 0, target = 0;
    let pulse = null, breath = null, lastReading = -1e9, clock = 0, runningSince = null;
    const basePulse = [], baseBreath = [];
    let baseline = null;          // { pulse, breath } once measured
    let logTimer = null;
    // For the camera check before the cave: the SDK's latest hint (it only sends
    // one when it changes) and since when the picture has been fine.
    let hint = null, okSince = null, failed = false;

    const log = (...a) => { if (debug) console.log('[fear]', ...a); };

    function onMetrics(buf) {
        let m;
        try { m = mods.decodeMetrics(buf); } catch { return; }
        const p = latest(m.cardio && m.cardio.pulseRate);
        const b = latest(m.breathing && m.breathing.rate);
        let fresh = false;
        if (p && p.value > 30 && p.value < 220 && (p.confidence == null || p.confidence > 0.2)) { pulse = p.value; fresh = true; }
        if (b && b.value > 3 && b.value < 60) { breath = b.value; fresh = true; }
        if (!fresh) return;
        lastReading = clock;
        if (!baseline) {
            if (pulse != null) basePulse.push(pulse);
            if (breath != null) baseBreath.push(breath);
            if (runningSince != null && clock - runningSince >= BASELINE_S && basePulse.length >= 5) {
                baseline = { pulse: median(basePulse), breath: median(baseBreath) };
                log('calm baseline', baseline);
            }
            return;
        }
        const pRise = pulse != null ? (pulse - baseline.pulse) / PULSE_SPAN : 0;
        const bRise = breath != null && baseline.breath != null ? (breath - baseline.breath) / BREATH_SPAN : 0;
        target = clamp01(breath != null ? 0.65 * Math.max(0, pRise) + 0.35 * Math.max(0, bRise) : Math.max(0, pRise));
    }

    // A small client for the local server's SmartSpectra link. The native SDK
    // opens the camera itself in Node, so the page sends no video at all.
    let link = null, nextId = 1;
    const pending = new Map();
    function call(kind, extra = {}) {
        const replyId = nextId++;
        return new Promise((resolve, reject) => {
            pending.set(replyId, { resolve, reject });
            link.postMessage({ kind, replyId, ...extra });
            setTimeout(() => { if (pending.delete(replyId)) reject(new Error(kind + ' timed out')); }, 30000);
        });
    }
    function onLink(m) {
        if (!m) return;
        const { ProcessingStatus, ValidationCode } = mods;
        switch (m.kind) {
            case 'ack': {
                const p = pending.get(m.replyId);
                if (!p) return;
                pending.delete(m.replyId);
                if (m.ok) p.resolve(m.payload); else p.reject(new Error((m.error && m.error.message) || 'failed'));
                return;
            }
            case 'processingStatus':
                running = m.status === ProcessingStatus.kRunning;
                if (running && runningSince == null) runningSince = clock;
                log('status', m.status);
                return;
            case 'validationStatus':
                hint = m.code;
                if (m.code === ValidationCode.kOk || m.code === ValidationCode.kChestNotVisible) { if (okSince == null) okSince = performance.now(); }
                else okSince = null;
                // Players move all the time, so only a jolt out of a still moment
                // counts as a flinch, and at most one every FLINCH_GAP_S seconds.
                if (m.code === ValidationCode.kExcessiveMotion) {
                    if (clock - stillSince >= STILL_S && clock - lastFlinch >= FLINCH_GAP_S) { flinch = FLINCH; lastFlinch = clock; }
                    stillSince = Infinity;
                } else if (m.code === ValidationCode.kOk && stillSince === Infinity) {
                    stillSince = clock;
                }
                return;
            case 'metrics':
                onMetrics(new Uint8Array(m.buffer));
                return;
            case 'error':
                console.warn('[fear] SmartSpectra:', m.message);
                // A retryable stop (e.g. a slow stretch of frames): try again a few times.
                if (m.retryable && retries < 3 && active) {
                    retries++;
                    setTimeout(async () => {
                        if (!active || !link) return;
                        try { await call('reset'); await call('startCamera', { options: CAMERA }); log('restarted', retries); }
                        catch (e) { console.warn('[fear] restart failed:', e && e.message); }
                    }, 4000);
                }
                return;
            default:
        }
    }

    async function start() {
        if (active || !enabled) { if (!enabled) log('no-camera mode'); return; }
        active = true;
        try {
            const st = await fetch('/api/status').then((r) => r.json());
            if (!st.apiKeyConfigured) { log('no API key: camera fear off'); active = false; failed = true; return; }
            if (!window.__smartspectraBridge) installBridge();
            mods = {
                ...require('@smartspectra/node-sdk/renderer'),
                decodeMetrics: require('@smartspectra/node-sdk/messages').decodeMetrics,
            };
            const { cardioMetrics } = mods;
            link = window.__smartspectraBridge;
            link.onMessage(onLink);
            link.attach();
            // The key lives in the local server; the page never sees it.
            // Pulse only: breathing needs your chest in view, and at a desk the camera
            // usually sees just your face (the SDK then waits in Starting with kChestNotVisible).
            link.postMessage({ kind: 'configure', options: { requestedMetrics: [...cardioMetrics] } });
            if (!active) return;            // stopped while setting up
            await call('startCamera', { options: CAMERA });
            // Debug: the fear level (never the pulse) goes to the app's terminal every 5 s.
            if (debug) logTimer = setInterval(() => {
                if (link) link.postMessage({ kind: 'debugFear', fear: +level.toFixed(2), calibrated: !!baseline });
            }, 5000);
        } catch (err) {
            console.warn('[fear] camera fear off:', err && err.message);
            failed = true;
            await stop();
        }
    }

    async function stop() {
        active = false;
        running = false;
        if (logTimer) clearInterval(logTimer);
        logTimer = null;
        const l = link;
        if (!l) return;
        try { await call('stop'); } catch { /* not running */ }
        try { l.postMessage({ kind: 'destroy' }); } catch { /* gone */ }
        pending.clear();
        link = null;
        try { l.close(); } catch { /* already closed */ }
    }

    // Called every frame by the cave.
    function update(dt) {
        clock += dt;
        flinch *= Math.exp(-dt / 1.2);
        if (baseline && clock - lastReading > STALE_S) target *= Math.exp(-dt / LOST_EASE_S);
        const goal = Math.max(target, flinch);
        level += (goal - level) * (1 - Math.exp(-dt / SMOOTH_S));
        return level;
    }

    return {
        start, stop, update,
        get level() { return level; },
        // The camera check: 'starting', 'adjust' (code says what is wrong),
        // 'ready' (the SDK is reading you and the picture has been fine for a moment) or 'failed'.
        check() {
            if (failed) return { phase: 'failed' };
            if (!mods) return { phase: 'starting' };
            const ok = okSince != null && performance.now() - okSince > 1500;
            if (running && ok) return { phase: 'ready' };
            if (hint == null || okSince != null) return { phase: 'starting' };
            return { phase: 'adjust', code: hint, codes: mods.ValidationCode };
        },
        // For the debug console only (never drawn on screen).
        get state() { return { running, baseline, pulse, breath, level: +level.toFixed(2) }; },
    };
}

module.exports = { createFear };
