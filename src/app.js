// src/app.js
// Home screen logic. Bundled by esbuild into public/dist/app.bundle.js.
//
// - Enter button (and the Enter key): the screen goes black, you fall (sound
//   only), and you land in the cave (src/cave.js).
// - Quit closes the app (through preload.js). Settings: mouse, volume, mic.
// - Cave ambience fades in as soon as the home screen opens.
// - Camera icon: switches camera mode on (SmartSpectra reads you in the cave)
//   or off (no-camera mode). The SDK itself only runs once you are in the cave.

'use strict';

const { createAmbience } = require('./ambience');
const { playFall } = require('./fall');
const { createCave } = require('./cave');
const { loadSettings, saveSettings } = require('./settings');
const { createFear } = require('./fear');

// ---------------------------------------------------------------- Ambience

const settings = loadSettings();
const ambience = createAmbience({ volume: 0.6 * settings.volume });
ambience.start();
// Outside Electron a browser may block sound until the first click or key.
const wake = () => { if (!ambience.running) ambience.start(); };
document.addEventListener('pointerdown', wake);
document.addEventListener('keydown', wake);

// ---------------------------------------------------------------- Quit and Settings

document.getElementById('quit').addEventListener('click', () => {
    ambience.stop(0.4);
    if (window.crawl) setTimeout(() => window.crawl.quit(), 400);
    else window.close();
});

// Settings: mouse sensitivity, volume, microphone. Saved straight away; the
// cave reads them when you enter.
const panel = document.getElementById('settings-panel');
const sens = document.getElementById('set-sensitivity');
const vol = document.getElementById('set-volume');
const micBox = document.getElementById('set-mic');
const showValues = () => {
    document.getElementById('out-sensitivity').textContent = Number(sens.value).toFixed(1) + '×';
    document.getElementById('out-volume').textContent = Math.round(vol.value * 100) + '%';
};
document.getElementById('settings').addEventListener('click', () => {
    sens.value = settings.sensitivity;
    vol.value = settings.volume;
    micBox.checked = settings.mic;
    showValues();
    panel.hidden = false;
});
const store = () => {
    settings.sensitivity = Number(sens.value);
    settings.volume = Number(vol.value);
    settings.mic = micBox.checked;
    saveSettings(settings);
    ambience.setVolume(0.6 * settings.volume);
    showValues();
};
sens.addEventListener('input', store);
vol.addEventListener('input', store);
micBox.addEventListener('change', async () => {
    store();
    // Ask for the microphone now, on the home screen, not mid-run.
    if (micBox.checked) {
        try {
            const s = await navigator.mediaDevices.getUserMedia({ audio: true });
            s.getTracks().forEach((t) => t.stop());
        } catch {
            micBox.checked = false;
            store();
        }
    }
});
const closeSettings = () => { panel.hidden = true; };
document.getElementById('settings-done').addEventListener('click', closeSettings);
panel.addEventListener('pointerdown', (e) => { if (e.target === panel) closeSettings(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) closeSettings(); });

// ---------------------------------------------------------------- Enter

const enter = document.getElementById('enter');

let entering = false;
const loadedAt = performance.now();

// Enter only on a real press: the button must be pressed and released while the
// pointer is on it. A plain "click" event is not used, so nothing that only
// hovers or brushes past the button can start the game.
let armed = false;
enter.addEventListener('pointerdown', (e) => { if (e.button === 0 && e.isPrimary) armed = true; });
enter.addEventListener('pointerleave', () => { armed = false; });
enter.addEventListener('pointerup', (e) => {
    if (!armed || e.button !== 0) return;
    armed = false;
    askLevel();
});

// The Enter key works anywhere on the home screen (but not in the first moment
// after the window opens, so a key still held from starting the app is ignored).
document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.repeat || entering || !panel.hidden) return;
    if (performance.now() - loadedAt < 1000) return;
    if (!levelBox.hidden || !checkBox.hidden) return;   // those handle their own keys
    e.preventDefault();
    e.stopImmediatePropagation();          // this same Enter must not also pick a level
    askLevel();
});

// ---------------------------------------------------------------- Level

// Asked every time you go in: Easy, Normal or Hard. The last choice is
// highlighted and kept for Try again.
const LEVEL_TEXT = {
    easy: 'It hears less, gives up sooner, and your fear barely gives you away.',
    normal: 'The cave as it is meant to be.',
    hard: 'It hears everything. It does not give up. Your fear calls it to you.',
};
const levelBox = document.createElement('div');
levelBox.className = 'level-panel';
levelBox.hidden = true;
levelBox.innerHTML = '<div class="level-box" role="dialog" aria-label="Choose how hard">'
    + '<div class="level-title">How deep do you dare</div>'
    + '<div class="level-options">'
    + ['easy', 'normal', 'hard'].map((l, i) => `<button type="button" class="level-opt" data-level="${l}"><span class="k">${i + 1}</span>${l}</button>`).join('')
    + '</div><div class="level-text"></div>'
    + '<div class="level-hint">Enter to go down <span>·</span> Esc to go back</div></div>';
document.body.appendChild(levelBox);
let picked = settings.level || 'normal';
const showPick = () => {
    levelBox.querySelectorAll('.level-opt').forEach((b) => b.classList.toggle('on', b.dataset.level === picked));
    levelBox.querySelector('.level-text').textContent = LEVEL_TEXT[picked];
};
function askLevel() {
    if (entering) return;
    picked = settings.level || 'normal';
    showPick();
    levelBox.hidden = false;
}
function chooseLevel(l) {
    settings.level = l; saveSettings(settings);
    levelBox.hidden = true;
    if (settings.camera) askCamera(); else enterCave();
}
levelBox.querySelectorAll('.level-opt').forEach((b) => {
    b.addEventListener('mouseenter', () => { picked = b.dataset.level; showPick(); });
    b.addEventListener('click', () => chooseLevel(b.dataset.level));
});
levelBox.addEventListener('pointerdown', (e) => { if (e.target === levelBox) levelBox.hidden = true; });
document.addEventListener('keydown', (e) => {
    if (levelBox.hidden || e.repeat) return;
    const order = ['easy', 'normal', 'hard'];
    if (e.key === 'Escape') { levelBox.hidden = true; return; }
    if (e.key === '1' || e.key === '2' || e.key === '3') { chooseLevel(order[Number(e.key) - 1]); return; }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { picked = order[Math.max(0, order.indexOf(picked) - 1)]; showPick(); }
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { picked = order[Math.min(2, order.indexOf(picked) + 1)]; showPick(); }
    if (e.key === 'Enter') { e.preventDefault(); chooseLevel(picked); }
});

// ---------------------------------------------------------------- Camera check

// In camera mode, before going down: the SDK starts and says what is wrong with
// the picture (face too high, too dark...). Once it reads you, you may go down.
// Just one line of text, never the camera image or the pulse.
let fear = null;
const newFear = () => createFear({ debug: location.search.includes('debug'), enabled: settings.camera });
const CHECK_TEXT = {
    kNoFaceFound: 'It cannot see your face. Sit in front of the camera.',
    kMultipleFacesFound: 'More than one face. Only you should be in view.',
    kFaceNotCentered: 'Move to the middle of the camera.',
    kFaceSizeOutOfRange: 'Move a little closer or further away.',
    kTooDark: 'Too dark. Put a light in front of you.',
    kTooBright: 'Too bright. Move out of the strong light.',
    kCameraTuning: 'The camera is adjusting. Hold on.',
    kFrameRateTooLow: 'The camera is too slow. Close other apps using it.',
    kExcessiveMotion: 'Hold still.',
    kFaceTooClose: 'Too close. Lean back a little.',
    kFaceTooFar: 'Too far. Move a little closer.',
    kFaceTooHigh: 'Your face is too high. Tilt the camera up or sit lower.',
    kFaceTooLow: 'Your face is too low. Tilt the camera down or sit higher.',
    kFaceNotForward: 'Look straight at the screen.',
};
const checkBox = document.createElement('div');
checkBox.className = 'level-panel check-panel';
checkBox.hidden = true;
checkBox.innerHTML = '<div class="level-box" role="dialog" aria-label="Camera check">'
    + '<div class="level-title">Camera check</div>'
    + '<div class="check-text"></div>'
    + '<div class="level-hint"></div></div>';
document.body.appendChild(checkBox);
const checkText = checkBox.querySelector('.check-text');
const checkHint = checkBox.querySelector('.level-hint');
let checkTimer = null, checkPhase = null;
function showCheck() {
    const c = fear.check();
    checkPhase = c.phase;
    let text = 'Starting the camera. Sit still and face the screen.';
    if (c.phase === 'adjust') text = CHECK_TEXT[Object.keys(c.codes).find((k) => c.codes[k] === c.code)] || 'Adjust your camera.';
    if (c.phase === 'ready') text = 'Your camera is right. Stay like this.';
    if (c.phase === 'failed') text = 'The camera reading could not start. You can go down without it.';
    checkText.textContent = text;
    checkBox.classList.toggle('ok', c.phase === 'ready');
    checkHint.innerHTML = (c.phase === 'ready' || c.phase === 'failed')
        ? 'Enter to go down <span>·</span> Esc to go back' : 'Esc to go back';
}
function askCamera() {
    fear = newFear();
    fear.start();
    checkBox.hidden = false;
    showCheck();
    checkTimer = setInterval(showCheck, 200);
}
function closeCheck() {
    checkBox.hidden = true;
    clearInterval(checkTimer);
    checkTimer = null;
}
document.addEventListener('keydown', (e) => {
    if (checkBox.hidden || e.repeat) return;
    if (e.key === 'Escape') { closeCheck(); const f = fear; fear = null; f.stop(); return; }
    if (e.key === 'Enter') {
        e.preventDefault();
        if (checkPhase === 'ready' || checkPhase === 'failed') { closeCheck(); enterCave(); }
    }
});

// Back from "try again": skip the home screen and go straight down.
if (location.search.includes('restart')) setTimeout(() => enterCave(), 300);

async function enterCave() {
    if (entering) return;
    entering = true;
    ambience.stop(0.8);

    // Black out the home screen.
    const home = document.getElementById('home');
    home.classList.add('leaving');
    const game = document.getElementById('game');
    game.hidden = false;

    // Load the cave while the fall plays.
    // Fear from the camera (hidden). Runs only while you are in the cave.
    if (!fear) fear = newFear();     // camera check skipped (no-camera mode, or "try again")
    const cave = createCave({
        container: game, fear, level: settings.level || 'normal',
        onHome: () => { fear.stop().finally(() => location.reload()); },
        onEscape: () => { ambience.stop(3); fear.stop(); },
        // Caught: straight back into the cave (the page reloads and enters again).
        onRestart: () => {
            const again = '?restart' + (location.search.includes('debug') ? '&debug' : '');
            fear.stop().finally(() => { location.href = location.pathname + again; });
        },
    });
    window.addEventListener('pagehide', () => { fear.stop(); });
    if (location.search.includes('debug')) window.crawlDebug = cave.debug;
    const loading = cave.load().then(() => null, (err) => err);
    await new Promise((r) => setTimeout(r, 900));
    home.hidden = true;
    await playFall({ volume: 0.8 * settings.volume });
    const err = await loading;
    if (err) {
        console.error('[cave]', err);
        game.querySelector('.cave-hint').textContent = 'The cave could not be loaded. Press H for home.';
        game.querySelector('.cave-hint').classList.remove('hidden');
        game.classList.add('in');
        return;
    }

    // Eyes open: the cave fades in, and so does its sound.
    cave.start();
    fear.start();      // your calm baseline is read from these first moments
    game.classList.add('in');
    ambience.start(5);
}

// ---------------------------------------------------------------- Camera mode

// The camera icon switches camera mode on and off (kept between runs).
//   on   the SDK reads your pulse and breathing once you are in the cave
//   off  no-camera mode: the game plays the same, without the fear reading
// Turning it on asks for the camera once here, so the cave never stops to ask.
const cameraBtn = document.getElementById('camera');
const statusEl = document.getElementById('camera-status');

const LABELS = {
    off: 'No camera mode',
    starting: 'Asking for camera…',
    on: 'Camera mode',
    blocked: 'Camera blocked',
};

function setState(state) {
    cameraBtn.dataset.state = state;
    statusEl.textContent = LABELS[state];
    cameraBtn.title = state === 'on' ? 'Click to play without the camera' : 'Click to play in camera mode';
    cameraBtn.setAttribute('aria-label', cameraBtn.title);
}

let busy = false;
cameraBtn.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    try {
        if (settings.camera) {
            settings.camera = false;
        } else {
            setState('starting');
            try {
                const s = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
                s.getTracks().forEach((t) => t.stop());
                settings.camera = true;
            } catch (err) {
                console.warn('[camera]', err);
                settings.camera = false;
                saveSettings(settings);
                setState('blocked');
                return;
            }
        }
        saveSettings(settings);
        setState(settings.camera ? 'on' : 'off');
    } finally {
        busy = false;
    }
});
setState(settings.camera ? 'on' : 'off');
