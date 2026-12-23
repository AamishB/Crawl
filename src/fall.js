// src/fall.js
// The fall into the cave, made live with the Web Audio API (no sound files).
// Plays over a black screen between the home screen and the cave:
//   1. the ground gives way: a crack and a short crumble
//   2. the drop: rushing air that rises in pitch, rocks scraping past
//   3. the landing: a heavy thud, a cave echo, loose stones trickling down
//   4. silence, then the cave
// playFall() resolves when the sound has finished.

'use strict';

const rand = (a, b) => a + Math.random() * (b - a);

function noise(ctx, seconds) {
    const buf = ctx.createBuffer(2, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    return buf;
}

function echoBus(ctx, seconds = 3.8) {
    const buf = ctx.createBuffer(2, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch);
        for (let i = 0; i < d.length; i++) {
            const t = i / ctx.sampleRate;
            d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t / seconds, 3) * (t < 0.01 ? t / 0.01 : 1);
        }
    }
    const conv = ctx.createConvolver();
    conv.buffer = buf;
    return conv;
}

// A short burst of filtered noise: a stone hitting or scraping rock.
function hit(ctx, out, echo, buf, t, { freq = 900, q = 1.2, len = 0.12, gain = 0.5, pan = 0, wet = 0.4 } = {}) {
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0008, t + len);
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    src.connect(bp).connect(g).connect(p);
    p.connect(out);
    const w = ctx.createGain(); w.gain.value = wet;
    p.connect(w).connect(echo);
    src.start(t, rand(0, 1.5), len + 0.05);
}

function playFall({ volume = 0.8 } = {}) {
    const ctx = new AudioContext();
    const master = ctx.createGain();
    master.gain.value = volume;
    master.connect(ctx.destination);
    const echo = echoBus(ctx);
    const echoTone = ctx.createBiquadFilter();
    echoTone.type = 'lowpass'; echoTone.frequency.value = 1800;
    echo.connect(echoTone).connect(master);

    const buf = noise(ctx, 3);
    const t0 = ctx.currentTime + 0.25;

    // 1. The ground gives way.
    hit(ctx, master, echo, buf, t0, { freq: 260, q: 0.7, len: 0.5, gain: 0.9, wet: 0.6 });
    hit(ctx, master, echo, buf, t0 + 0.03, { freq: 1800, q: 2, len: 0.08, gain: 0.5 });
    for (let i = 0; i < 14; i++) {
        hit(ctx, master, echo, buf, t0 + 0.1 + rand(0, 0.9), {
            freq: rand(400, 2400), q: rand(1, 4), len: rand(0.03, 0.1), gain: rand(0.1, 0.35), pan: rand(-0.6, 0.6),
        });
    }

    // 2. The drop: rushing air, rising, with a slow left-right flutter.
    const DROP = 1.6;   // seconds in the air: a short, bone-jarring drop, not a long plunge
    const fallStart = t0 + 0.55, fallEnd = fallStart + DROP;
    const air = ctx.createBufferSource();
    air.buffer = buf; air.loop = true;
    const airBp = ctx.createBiquadFilter();
    airBp.type = 'bandpass'; airBp.Q.value = 0.8;
    airBp.frequency.setValueAtTime(220, fallStart);
    airBp.frequency.exponentialRampToValueAtTime(1600, fallEnd);
    const airG = ctx.createGain();
    airG.gain.setValueAtTime(0, fallStart);
    airG.gain.linearRampToValueAtTime(0.25, fallStart + DROP * 0.3);
    airG.gain.linearRampToValueAtTime(0.75, fallEnd - 0.05);
    airG.gain.linearRampToValueAtTime(0, fallEnd);
    const airPan = ctx.createStereoPanner();
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.7;
    const lfoAmt = ctx.createGain(); lfoAmt.gain.value = 0.45;
    lfo.connect(lfoAmt).connect(airPan.pan);
    air.connect(airBp).connect(airG).connect(airPan).connect(master);
    air.start(fallStart); air.stop(fallEnd + 0.1);
    lfo.start(fallStart); lfo.stop(fallEnd + 0.1);

    // A low rumble under the air.
    const low = ctx.createBufferSource();
    low.buffer = buf; low.loop = true;
    const lowLp = ctx.createBiquadFilter();
    lowLp.type = 'lowpass'; lowLp.frequency.value = 120;
    const lowG = ctx.createGain();
    lowG.gain.setValueAtTime(0, fallStart);
    lowG.gain.linearRampToValueAtTime(0.9, fallEnd - 0.1);
    lowG.gain.linearRampToValueAtTime(0, fallEnd);
    low.connect(lowLp).connect(lowG).connect(master);
    low.start(fallStart); low.stop(fallEnd + 0.1);

    // Rock scraping past on the way down, closer and louder near the bottom.
    for (let i = 0; i < 5; i++) {
        const k = i / 5;
        hit(ctx, master, echo, buf, fallStart + 0.2 + k * (DROP - 0.4) + rand(-0.08, 0.08), {
            freq: rand(300, 1200), q: rand(0.6, 2), len: rand(0.12, 0.35), gain: 0.15 + k * 0.4, pan: rand(-0.9, 0.9), wet: 0.3,
        });
    }

    // 3. The landing.
    const land = fallEnd;
    const thump = ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(78, land);
    thump.frequency.exponentialRampToValueAtTime(28, land + 0.5);
    const thumpG = ctx.createGain();
    thumpG.gain.setValueAtTime(0, land);
    thumpG.gain.linearRampToValueAtTime(1.2, land + 0.006);
    thumpG.gain.exponentialRampToValueAtTime(0.001, land + 0.9);
    thump.connect(thumpG).connect(master);
    const thumpWet = ctx.createGain(); thumpWet.gain.value = 0.5;
    thumpG.connect(thumpWet).connect(echo);
    thump.start(land); thump.stop(land + 1);
    hit(ctx, master, echo, buf, land, { freq: 180, q: 0.5, len: 0.6, gain: 1.0, wet: 0.9 });
    hit(ctx, master, echo, buf, land + 0.01, { freq: 1400, q: 1.5, len: 0.12, gain: 0.45, wet: 0.7 });

    // Loose stones trickling down after.
    for (let i = 0; i < 16; i++) {
        const t = land + 0.25 + Math.pow(Math.random(), 1.6) * 2.4;
        hit(ctx, master, echo, buf, t, {
            freq: rand(1200, 4200), q: rand(3, 8), len: rand(0.02, 0.06), gain: rand(0.04, 0.2), pan: rand(-0.8, 0.8), wet: 0.7,
        });
    }

    // 4. Silence while the echo dies away.
    const done = land + 3.4;
    return new Promise((resolve) => {
        setTimeout(() => {
            ctx.close().catch(() => {});
            resolve();
        }, (done - ctx.currentTime) * 1000);
    });
}

module.exports = { playFall, FALL_LAND_SECONDS: 0.25 + 0.55 + 1.6 };
