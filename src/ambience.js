// src/ambience.js
// Quiet cave ambience for the home screen, made live with the Web Audio API
// (no sound files, and it never loops the same way twice):
//   - a low rumble of air moving through the cave
//   - water drips every few seconds, each with a cave echo, from random sides
//   - now and then, far away, a short run of clicks... something listening

'use strict';

const rand = (a, b) => a + Math.random() * (b - a);

function noiseBuffer(ctx, seconds, brown) {
    const buf = ctx.createBuffer(2, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch);
        let last = 0;
        for (let i = 0; i < d.length; i++) {
            const w = Math.random() * 2 - 1;
            if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
        }
    }
    return buf;
}

// A long, dark echo: decaying noise as the reverb's impulse response.
function caveEcho(ctx) {
    const seconds = 3.2;
    const buf = ctx.createBuffer(2, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch);
        for (let i = 0; i < d.length; i++) {
            const t = i / ctx.sampleRate;
            d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t / seconds, 3.2) * (t < 0.012 ? t / 0.012 : 1);
        }
    }
    const conv = ctx.createConvolver();
    conv.buffer = buf;
    return conv;
}

function createAmbience({ volume = 0.6 } = {}) {
    const ctx = new AudioContext();
    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);

    // Echo bus: dry sounds feed it, it feeds the master through a low-pass.
    const echo = caveEcho(ctx);
    const echoTone = ctx.createBiquadFilter();
    echoTone.type = 'lowpass';
    echoTone.frequency.value = 2600;
    const echoGain = ctx.createGain();
    echoGain.gain.value = 0.55;
    echo.connect(echoTone).connect(echoGain).connect(master);

    // Rumble: brown noise, low-passed, slowly swelling.
    const rumble = ctx.createBufferSource();
    rumble.buffer = noiseBuffer(ctx, 8, true);
    rumble.loop = true;
    const rumbleTone = ctx.createBiquadFilter();
    rumbleTone.type = 'lowpass';
    rumbleTone.frequency.value = 140;
    const rumbleGain = ctx.createGain();
    rumbleGain.gain.value = 0.22;
    const swell = ctx.createOscillator();
    swell.frequency.value = 0.05;
    const swellDepth = ctx.createGain();
    swellDepth.gain.value = 0.1;
    swell.connect(swellDepth).connect(rumbleGain.gain);
    rumble.connect(rumbleTone).connect(rumbleGain).connect(master);
    rumble.start();
    swell.start();

    const clickNoise = noiseBuffer(ctx, 0.05, false);

    function out(pan, wet, dry) {
        const p = ctx.createStereoPanner();
        p.pan.value = pan;
        const d = ctx.createGain(); d.gain.value = dry;
        const w = ctx.createGain(); w.gain.value = wet;
        p.connect(d).connect(master);
        p.connect(w).connect(echo);
        return p;
    }

    function drip(when) {
        const dest = out(rand(-0.9, 0.9), rand(0.6, 1), rand(0.15, 0.4));
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        const f = rand(900, 1900);
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f * 1.6, when);
        osc.frequency.exponentialRampToValueAtTime(f, when + 0.03);
        osc.frequency.exponentialRampToValueAtTime(f * 1.15, when + 0.12);
        g.gain.setValueAtTime(0, when);
        g.gain.linearRampToValueAtTime(rand(0.08, 0.18), when + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0001, when + rand(0.12, 0.22));
        osc.connect(g).connect(dest);
        osc.start(when);
        osc.stop(when + 0.3);
    }

    function clicks(when) {
        const dest = out(Math.random() < 0.5 ? rand(-1, -0.6) : rand(0.6, 1), 1, 0.05);
        const n = Math.floor(rand(3, 7));
        let t = when;
        for (let i = 0; i < n; i++) {
            const src = ctx.createBufferSource();
            src.buffer = clickNoise;
            const band = ctx.createBiquadFilter();
            band.type = 'bandpass';
            band.frequency.value = rand(2200, 3800);
            band.Q.value = 6;
            const g = ctx.createGain();
            g.gain.setValueAtTime(0.0001, t);
            g.gain.linearRampToValueAtTime(rand(0.25, 0.4), t + 0.001);
            g.gain.exponentialRampToValueAtTime(0.0001, t + 0.012);
            src.connect(band).connect(g).connect(dest);
            src.start(t);
            src.stop(t + 0.05);
            t += rand(0.06, 0.13);
        }
    }

    let timers = [];
    function every(min, max, play) {
        const next = () => {
            const id = setTimeout(() => { play(ctx.currentTime + 0.05); next(); }, rand(min, max) * 1000);
            timers.push(id);
        };
        next();
    }

    let started = false;
    return {
        // Fades the ambience in. Safe to call more than once.
        async start(fadeSeconds = 4) {
            if (ctx.state !== 'running') { try { await ctx.resume(); } catch { /* blocked until a click */ } }
            if (started) return;
            started = true;
            master.gain.cancelScheduledValues(ctx.currentTime);
            master.gain.setValueAtTime(master.gain.value, ctx.currentTime);
            master.gain.linearRampToValueAtTime(volume, ctx.currentTime + fadeSeconds);
            every(1.5, 6, drip);
            every(14, 32, clicks);
        },
        // Fades it out and stops scheduling new sounds.
        stop(fadeSeconds = 1.5) {
            started = false;
            timers.forEach(clearTimeout); timers = [];
            master.gain.cancelScheduledValues(ctx.currentTime);
            master.gain.setValueAtTime(master.gain.value, ctx.currentTime);
            master.gain.linearRampToValueAtTime(0, ctx.currentTime + fadeSeconds);
        },
        // Changes the level (from the settings screen); takes effect at once.
        setVolume(v) {
            volume = v;
            if (!started) return;
            master.gain.cancelScheduledValues(ctx.currentTime);
            master.gain.setTargetAtTime(volume, ctx.currentTime, 0.1);
        },
        get running() { return ctx.state === 'running'; },
    };
}

module.exports = { createAmbience };
