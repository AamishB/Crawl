// Microphone loudness, 0..1. Echo cancellation keeps the game's own sounds
// coming out of the speakers from counting as your noise.

export async function startMic() {
    const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false },
    });
    const ctx = new AudioContext();
    const src = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    src.connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    let smooth = 0;
    return {
        level() {
            analyser.getFloatTimeDomainData(buf);
            let sum = 0;
            for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
            const db = 20 * Math.log10(Math.sqrt(sum / buf.length) + 1e-9);
            // Room hum around -60 dB is silence; a gasp or a word around -20 dB is loud.
            const v = Math.max(0, Math.min(1, (db + 55) / 35));
            smooth = Math.max(v, smooth * 0.9);
            return smooth;
        },
        stop() { stream.getTracks().forEach((t) => t.stop()); ctx.close(); },
    };
}
