// The noise system: one number for how loud you are right now, plus a short
// list of loud moments and where they happened. The creature will read this.
//
// Sources:
//   steady   your movement this frame (crawl quiet, walk louder, Shift loudest)
//   mic      your real voice and breathing, if the microphone is on
//   fear     your pulse and breathing from the camera (src/fear.js), hidden
//   emit()   one-off sounds: a drop, a climb scrape, a stone landing (at the stone)

export function createNoise() {
    let level = 0;          // 0..1, eases down after a loud moment
    let steady = 0, mic = 0, fear = 0;
    let fearWeight = 0.6;   // how much of your fear carries as noise (set by Easy / Normal / Hard)
    const events = [];      // recent one-off sounds: { kind, amount, pos, t }
    let unread = [];        // one-off sounds the creature hasn't heard yet
    let clock = 0;

    return {
        emit(kind, amount, pos) {
            level = Math.min(1, Math.max(level, amount));
            const e = { kind, amount, pos: pos.clone(), t: clock };
            events.push(e);
            unread.push(e);
            if (events.length > 24) events.shift();
        },
        setSteady(v) { steady = v; },
        setMic(v) { mic = v; },
        setFear(v) { fear = v; },
        update(dt) {
            clock += dt;
            const floor = Math.max(steady, mic, fear * fearWeight);
            level = Math.max(floor, level * Math.exp(-dt / 0.8));
        },
        get level() { return level; },
        // The steady part: movement, voice, fear (what is going on right now).
        get floor() { return Math.max(steady, mic, fear * fearWeight); },
        setFearWeight(w) { fearWeight = w; },
        // One-off sounds since the last call (the creature calls this each frame).
        takeNew() { const e = unread; unread = []; return e; },
        get parts() { return { steady, mic, fear }; },
        // Sounds made in the last `seconds`, loudest first.
        recent(seconds = 3) {
            return events.filter((e) => clock - e.t <= seconds).sort((a, b) => b.amount - a.amount);
        },
    };
}
