// Player settings, kept between runs in localStorage.
//   sensitivity  mouse look multiplier (0.3 to 2.5)
//   volume       master volume for all game sound (0 to 1)
//   mic          use the microphone: talking or gasping makes noise the creature can hear
//   camera       camera mode: the SDK reads pulse and breathing in the cave (off = no-camera mode)
//   level        easy / normal / hard: asked each time you press Enter (kept for Try again)

const KEY = 'crawl.settings';
const DEFAULTS = { sensitivity: 1, volume: 0.8, mic: false, camera: false, level: 'normal' };

export function loadSettings() {
    try {
        return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
    } catch {
        return { ...DEFAULTS };
    }
}

export function saveSettings(s) {
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode: just don't keep them */ }
}
