// src/monsterVoice.js
// The creature's sounds, placed in 3D at its head so you can hear where it is
// in the dark: which side, how far, in front or behind (HRTF panning).
//
//   breathing  always, slow and wet at rest; quick, ragged panting when it hunts
//   clicks     short trains of clicks, like it is feeling out the cave by echo;
//              now and then on patrol, often when it is checking or searching
//   sniffing   quick runs of sniffs when it stops to scan
//   growl      a low rattle under its breath while it runs at you
//   shriek     when it becomes sure it's you, and as it leaps
//
// Further away it is muffled (the rock eats the highs), and a cave reverb
// carries it round corners. All sounds are made here (no audio files).

const REVERB_S = 2.4;

export function createMonsterVoice(ac, volume = 1) {
    // ---- the chain: sources -> panner -> muffle -> out (+ cave reverb)
    const panner = ac.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 3;
    panner.rolloffFactor = 0.8;
    panner.maxDistance = 80;
    const muffle = ac.createBiquadFilter();
    muffle.type = 'lowpass'; muffle.frequency.value = 8000; muffle.Q.value = 0.5;
    const out = ac.createGain(); out.gain.value = 2 * volume;
    panner.connect(muffle).connect(out).connect(ac.destination);
    // A cave answer: a decaying noise impulse, dark and long.
    const verb = ac.createConvolver();
    const len = Math.floor(ac.sampleRate * REVERB_S);
    const ir = ac.createBuffer(2, len, ac.sampleRate);
    for (let c = 0; c < 2; c++) {
        const d = ir.getChannelData(c);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
    }
    verb.buffer = ir;
    const verbLp = ac.createBiquadFilter(); verbLp.type = 'lowpass'; verbLp.frequency.value = 2200;
    const wet = ac.createGain(); wet.gain.value = 0.9 * volume;
    muffle.connect(verb).connect(verbLp).connect(wet).connect(ac.destination);

    const noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
    { const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }

    // ---- small sound makers (all go into the panner)
    function burst(t, dur, freq, q, gain, { type = 'bandpass', sweep = 0, attack = 0.004 } = {}) {
        const src = ac.createBufferSource(); src.buffer = noiseBuf;
        const f = ac.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
        if (sweep) f.frequency.exponentialRampToValueAtTime(Math.max(60, freq * sweep), t + dur);
        const g = ac.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(gain, t + attack);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        src.connect(f).connect(g).connect(panner);
        src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.05);
    }
    // One breath: a wet, throaty rush of air (in rises, out falls).
    function breath(t, dur, gain, inhale) {
        burst(t, dur, inhale ? 700 : 520, 1.4, gain, { sweep: inhale ? 1.5 : 0.65, attack: dur * 0.35 });
        burst(t, dur * 0.9, 180, 2.5, gain * 0.6, { attack: dur * 0.3 });       // the chest behind it
    }
    // A click: a sharp tick with a little body, like a tongue off the palate.
    function click(t, gain) {
        burst(t, 0.018, 2600 + Math.random() * 1400, 6, gain, { attack: 0.001 });
        burst(t, 0.03, 900, 4, gain * 0.4, { attack: 0.001 });
    }
    function sniff(t, gain) { burst(t, 0.09, 2200, 1.8, gain, { sweep: 1.4, attack: 0.02 }); }
    // The shriek: a cluster of detuned saws screaming up then cracking down,
    // pushed through a hard clip and a nasal band.
    const shaper = ac.createWaveShaper();
    { const n = 1024, c = new Float32Array(n); for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(x * 4); } shaper.curve = c; }
    const shriekBand = ac.createBiquadFilter(); shriekBand.type = 'bandpass'; shriekBand.frequency.value = 1900; shriekBand.Q.value = 1.1;
    const shriekOut = ac.createGain(); shriekOut.gain.value = 0.3;      // the clip makes it loud whatever goes in
    shaper.connect(shriekBand).connect(shriekOut).connect(panner);
    function shriek(t, gain = 0.5, dur = 1.25) {
        const g = ac.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(gain, t + 0.05);
        g.gain.setValueAtTime(gain, t + dur * 0.55);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        g.connect(shaper);
        for (const det of [-1, -0.37, 0.41, 1]) {
            const o = ac.createOscillator(); o.type = 'sawtooth';
            const base = 620 * (1 + det * 0.035);
            o.frequency.setValueAtTime(base * 0.7, t);
            o.frequency.exponentialRampToValueAtTime(base * 1.6, t + dur * 0.25);
            o.frequency.exponentialRampToValueAtTime(base * 1.25, t + dur * 0.6);
            o.frequency.exponentialRampToValueAtTime(base * 0.45, t + dur);
            // a fast wobble: the throat fluttering
            const lfo = ac.createOscillator(), lg = ac.createGain();
            lfo.frequency.value = 23 + det * 6; lg.gain.value = base * 0.06;
            lfo.connect(lg).connect(o.frequency);
            o.connect(g); o.start(t); o.stop(t + dur + 0.05); lfo.start(t); lfo.stop(t + dur + 0.05);
        }
        burst(t, dur * 0.8, 3200, 0.8, gain * 0.5, { attack: 0.03 });           // breath torn through it
    }
    // A growl: a low pulsing rattle.
    function growl(t, dur, gain) {
        const o = ac.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 62 + Math.random() * 10;
        const am = ac.createOscillator(), amg = ac.createGain(); am.frequency.value = 17; amg.gain.value = 0.5;
        const pulse = ac.createGain(); pulse.gain.value = 0.5;          // 0..1, rattling 17 times a second
        const g = ac.createGain();
        const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420;
        am.connect(amg).connect(pulse.gain);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(gain, t + 0.15);
        g.gain.linearRampToValueAtTime(0.0001, t + dur);
        o.connect(lp).connect(pulse).connect(g).connect(panner);
        o.start(t); o.stop(t + dur + 0.05); am.start(t); am.stop(t + dur + 0.05);
    }

    // ---- what it does when, by what the creature is up to
    let lastMode = '', nextBreath = 0, inhale = true, nextClick = 0, nextSniff = 0, nextGrowl = 0;
    const rnd = (a, b) => a + Math.random() * (b - a);
    const L = ac.listener;
    function setListener(p, fwd, up) {
        const t = ac.currentTime;
        if (L.positionX) {
            L.positionX.setValueAtTime(p.x, t); L.positionY.setValueAtTime(p.y, t); L.positionZ.setValueAtTime(p.z, t);
            L.forwardX.setValueAtTime(fwd.x, t); L.forwardY.setValueAtTime(fwd.y, t); L.forwardZ.setValueAtTime(fwd.z, t);
            L.upX.setValueAtTime(up.x, t); L.upY.setValueAtTime(up.y, t); L.upZ.setValueAtTime(up.z, t);
        } else { L.setPosition(p.x, p.y, p.z); L.setOrientation(fwd.x, fwd.y, fwd.z, up.x, up.y, up.z); }
    }

    // Each frame: where it is (its head), what it is doing, and where you are.
    function update({ at, mode, ear, fwd, up }) {
        const t = ac.currentTime;
        if (panner.positionX) {
            panner.positionX.setTargetAtTime(at.x, t, 0.03);
            panner.positionY.setTargetAtTime(at.y, t, 0.03);
            panner.positionZ.setTargetAtTime(at.z, t, 0.03);
        } else panner.setPosition(at.x, at.y, at.z);
        setListener(ear, fwd, up);
        // Muffled with distance: the rock between you eats the highs.
        const d = Math.hypot(at.x - ear.x, at.y - ear.y, at.z - ear.z);
        muffle.frequency.setTargetAtTime(Math.max(700, 9000 / (1 + d / 6)), t, 0.1);

        const hunting = mode === 'hunt' || mode === 'pounce' || mode === 'grab';
        const searching = mode === 'search-hard' || mode === 'search';
        const checking = mode === 'check' || mode === 'look';
        if (mode !== lastMode) {
            // It knows it's you: it screams, then it comes.
            if (mode === 'hunt' && lastMode !== 'pounce') shriek(t + 0.05, 0.22, 1.3);
            if (mode === 'pounce') shriek(t + 0.1, 0.26, 0.9);
            if (mode === 'grab') { shriek(t, 0.32, 1.0); nextBreath = t + 0.6; }
            if (mode === 'search' || mode === 'look') nextSniff = t + rnd(0.2, 0.8);
            lastMode = mode;
        }
        // Breathing: slow at rest, quicker as it works, panting on the hunt.
        if (t >= nextBreath) {
            const half = hunting ? rnd(0.22, 0.3) : searching ? rnd(0.5, 0.7) : checking ? rnd(0.8, 1.0) : rnd(1.2, 1.6);
            const gain = hunting ? 0.3 : searching ? 0.3 : 0.24;
            breath(t, half * 0.95, gain, inhale);
            inhale = !inhale;
            nextBreath = t + half + (inhale && !hunting ? rnd(0.1, 0.5) : 0);
        }
        // Clicks: feeling out the cave.
        if (!hunting && t >= nextClick) {
            const n = 3 + Math.floor(Math.random() * 4), gap = rnd(0.05, 0.09), gain = searching ? 0.45 : 0.34;
            for (let i = 0; i < n; i++) click(t + i * gap, gain * (1 - i * 0.08));
            nextClick = t + (searching ? rnd(1.2, 2.5) : checking ? rnd(2, 4) : mode === 'rest' ? rnd(9, 18) : rnd(4, 8));
        }
        // Sniffing when it stops to take the air.
        if ((mode === 'search' || mode === 'look' || mode === 'search-hard') && t >= nextSniff) {
            const n = 3 + Math.floor(Math.random() * 3);
            for (let i = 0; i < n; i++) sniff(t + i * rnd(0.11, 0.16), 0.32);
            nextSniff = t + rnd(1.5, 3.5);
        }
        // Growling under its breath as it runs.
        if (mode === 'hunt' && t >= nextGrowl) { growl(t, rnd(0.7, 1.1), 0.22); nextGrowl = t + rnd(1.0, 1.6); }
    }

    return { update, shriek: () => shriek(ac.currentTime, 0.3, 1.2) };
}
