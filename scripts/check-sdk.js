// Quick sanity check: loads the native SmartSpectra runtime in plain Node and
// lists cameras, without opening Electron or using an API key.
'use strict';

const { SmartSpectraSDK, breathingMetrics, cardioMetrics } = require('@smartspectra/node-sdk');

console.log(`Platform: ${process.platform}-${process.arch}, Node ${process.versions.node}`);
console.log('SmartSpectra native runtime loaded OK.');
console.log('Breathing metrics:', breathingMetrics.length, '| Cardio metrics:', cardioMetrics.length);
try {
    const cams = SmartSpectraSDK.availableCameras();
    console.log(`Cameras found: ${cams.length}`);
    for (const c of cams) console.log(`  - ${c.id}  ${c.name || ''}`);
} catch (err) {
    console.log('Camera discovery failed:', err.message);
}
