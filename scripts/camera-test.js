// Camera check for the SmartSpectra SDK, outside the game.
//   node scripts/camera-test.js              (pulse only, like the game)
//   node scripts/camera-test.js --breathing  (pulse and breathing: needs your chest in view)
// Opens the first camera natively for 45 s and prints status, hints, errors
// and how many readings arrive. Uses your .env key (a few seconds of credits).
'use strict';

const path = require('path');
try { process.loadEnvFile(path.join(__dirname, '..', '.env')); } catch { /* no .env */ }
const { SmartSpectraSDK, CameraSelection, ProcessingStatus, ValidationCode, SmartSpectraLogLevel,
    breathingMetrics, cardioMetrics, decodeMetrics } = require('@smartspectra/node-sdk');

const name = (t, v) => (Object.entries(t).find(([, x]) => x === v) || [String(v)])[0];
const t0 = Date.now();
const at = () => ((Date.now() - t0) / 1000).toFixed(1).padStart(5) + 's';

const cams = SmartSpectraSDK.availableCameras();
console.log('Cameras:', cams.map((c) => `${c.name || '?'} [${c.id}]`).join(' | ') || 'none');
const sdk = new SmartSpectraSDK({
    apiKey: (process.env.SMARTSPECTRA_API_KEY || '').trim(),
    requestedMetrics: process.argv.includes('--breathing') ? [...breathingMetrics, ...cardioMetrics] : [...cardioMetrics],
    logLevel: SmartSpectraLogLevel.kInfo,
});
let readings = 0, lastHint = null;
sdk.on('processingStatus', (s) => console.log(at(), 'status', name(ProcessingStatus, s)));
sdk.on('validationStatus', (c) => { const n = name(ValidationCode, c); if (n !== lastHint) console.log(at(), 'hint', n); lastHint = n; });
sdk.on('metrics', (buf) => {
    readings++;
    if (readings % 10 === 1) {
        const m = decodeMetrics(buf);
        const p = m.cardio && m.cardio.pulseRate && m.cardio.pulseRate.slice(-1)[0];
        console.log(at(), `readings ${readings}`, p ? `(pulse value received)` : '');
    }
});
sdk.on('error', (code, msg, retry) => console.log(at(), 'ERROR', msg, retry ? '(retryable)' : ''));
sdk.useCamera(cams[0] ? CameraSelection.byId(cams[0].id) : CameraSelection.default);
sdk.start();
setTimeout(async () => {
    console.log(at(), `done, ${readings} readings`);
    try { await sdk.stopAsync(); await sdk.destroy(); } catch { /* fine */ }
    process.exit(0);
}, 45000);
