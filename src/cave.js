// src/cave.js
// The cave, in three.js. Just the cave and a torch, to see how it looks in game.
//
//   Mouse      look around (click the screen first to grab the mouse,
//              or hold a mouse button and drag)
//   W A S D    crawl
//   Shift      move a little faster
//   Esc        let go of the mouse
//   H          back to the home screen (while the mouse is free)
//
// The cave comes from blender/cave_01.blend, exported to
// public/assets/cave/cave_01.glb. The torch is only light: a narrow beam from
// just below the eyes that lags a little behind the view, and a faint glow
// around the hands so the nearest rock never goes fully black.

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DecalGeometry } from 'three/examples/jsm/geometries/DecalGeometry.js';
import { createNoise } from './noise.js';
import { startMic } from './mic.js';
import { loadSettings } from './settings.js';
import { rockMaterial, roughenRock } from './rock.js';
import { createMonster } from './monster.js';
import { createMonsterVoice } from './monsterVoice.js';
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';

THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

const CAVE_URL = '/assets/cave/cave_01.glb';
// Props placed in Blender (collection Remains in blender/cave_01.blend).
const REMAINS_URL = '/assets/remains/placement.json';
const CLAW_URL = '/assets/claw/placement.json';

// Blender is Z-up, the game is Y-up: Blender (x, y, z) is (x, z, -y) here.
const fromBlender = (x, y, z) => new THREE.Vector3(x, z, -y);

const SPAWN = fromBlender(1.0, 0.2, 1.6);       // top of the descent
const SPAWN_LOOK = fromBlender(10, 1, -3.5);     // down toward the squeeze
const CHASM_GLOW = fromBlender(34, 9, -19);
// The ledge into the Maw: walk off and drop (loud), or hold E to climb down quietly.
const LEDGE_TOP = fromBlender(25.7, 5.6, -6.6);
const LEDGE_BOTTOM = fromBlender(27.0, 6.0, -11.4);
// The exit climb: a rock face past the Maw that you hold E to climb.
const CLIMB_FOOT = fromBlender(45.2, 14.1, -11.6);
const CLIMB_TOP = fromBlender(45.6, 14.9, -8.6);
// Daylight through a crack at the top of the last tunnel. Reaching it ends the run.
const EXIT_LIGHT = fromBlender(56.4, 19.4, 0.4);
const EXIT_REACH = fromBlender(55.6, 19.1, -0.6);
// The creature. Home is the Maw floor by the chasm, facing the ledge you come
// down. It patrols a loop round the chasm (each leg checked clear of walls and
// drops), resting at home between rounds, and comes for what it hears (monster.js).
const MONSTER_URL = '/assets/monster/monster_game.glb';
const MONSTER_AT = fromBlender(31.5, 8.0, -11.0);      // home: dropped onto the floor below this
const MONSTER_FACE = fromBlender(27.0, 6.0, -12.0);    // looks toward the foot of the ledge
const MONSTER_ROUTE = [                                 // then back home (the last leg)
    fromBlender(30.5, 12.0, -12), fromBlender(37.5, 14.0, -12), fromBlender(43.0, 12.5, -12),
    fromBlender(41.5, 6.5, -12), fromBlender(34.5, 5.0, -12), fromBlender(31.5, 8.0, -12),
];

const EYE = 0.7;          // eye height on hands and knees
const EYE_MIN = 0.22;     // flat on your belly in the tightest squeeze
const EYE_STAND = 1.5;    // upright, where the roof allows it
const RADIUS = 0.2;       // how close the head gets to rock
// How fast you go depends on how upright the roof lets you be (eye height, m/s):
// belly-crawl in squeezes, hands and knees, stooping, walking in the big caverns.
const SPEEDS = [[EYE_MIN, 0.45], [EYE, 0.8], [1.1, 1.15], [EYE_STAND, 1.7]];
const FAST = 1.65;        // Shift: hurry, at any height (and louder, later)
// Eye height for the room between floor and roof.
const eyeFor = (gap) => Math.max(EYE_MIN, Math.min(EYE_STAND, gap < 1.2 ? gap * 0.6 : gap - 0.5));
function speedFor(eye) {
    if (eye <= SPEEDS[0][0]) return SPEEDS[0][1];
    for (let i = 1; i < SPEEDS.length; i++) {
        const [e1, v1] = SPEEDS[i], [e0, v0] = SPEEDS[i - 1];
        if (eye <= e1) return v0 + (v1 - v0) * (eye - e0) / (e1 - e0);
    }
    return SPEEDS[SPEEDS.length - 1][1];
}
const STEP = 0.55;        // tallest ledge you can climb onto
const GRAVITY = 9.8;

// Easy / Normal / Hard. The creature: how far it hears (m to half strength),
// how much it takes to wake it, to make it search hard, and to be sure it's
// you; how long it keeps looking; how far it leaps from; how fast it runs and
// searches. fear: how much of your fear (camera mode) carries as noise.
// catch: how close its leap must land to get you.
const LEVELS = {
    easy:   { monster: { earRange: 4.5, wake: 0.42, urgent: 0.9,  sure: 1.35, giveUp: 10, pounce: 1.8, huntSpeed: 1.5, searchSpeed: 0.75 }, fear: 0.3, catch: 1.1, exit: { light: 10, reach: 15, spill: 30, glow: 1.9, alpha: 1 } },
    normal: { monster: { earRange: 6,   wake: 0.3,  urgent: 0.7,  sure: 1.0,  giveUp: 16, pounce: 2.2, huntSpeed: 2.0, searchSpeed: 0.95 }, fear: 0.5, catch: 1.5, exit: { light: 7, reach: 13, spill: 16, glow: 1.6, alpha: 0.85 } },
    hard:   { monster: { earRange: 7.5, wake: 0.22, urgent: 0.55, sure: 0.8,  giveUp: 24, pounce: 2.6, huntSpeed: 2.4, searchSpeed: 1.1 },  fear: 0.8, catch: 1.8, exit: { light: 4, reach: 9,  spill: 7,  glow: 1.0, alpha: 0.45 } },
};

export function createCave({ container, onHome, onEscape, onRestart, fear = null, level = 'normal' }) {
    const LEVEL = LEVELS[level] || LEVELS.normal;
    const settings = loadSettings();
    const noise = createNoise();
    noise.setFearWeight(LEVEL.fear);
    let mic = null;                // microphone loudness, if turned on in settings
    let curEye = 0.7, curHurry = false, lastStep = 0;
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    // Resolution follows the frame rate (see fitResolution): full sharpness when
    // the machine keeps up, a little softer when it doesn't.
    const MAX_RATIO = Math.min(window.devicePixelRatio, 1.5);
    const MIN_RATIO = Math.min(MAX_RATIO, 0.75);
    let ratio = MAX_RATIO;
    renderer.setPixelRatio(ratio);
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.9;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.domElement.className = 'cave-canvas';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x000000);
    scene.fog = new THREE.FogExp2(0x000000, 0.06);

    const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.03, 50);   // the fog is black long before 50 m
    scene.add(camera);

    // Almost nothing outside the torch: just enough to sense the walls.
    scene.add(new THREE.HemisphereLight(0x1a1714, 0x050303, 0.12));

    // The torch beam.
    const torch = new THREE.SpotLight(0xffd9a8, 20, 28, 0.42, 0.6, 2);
    torch.castShadow = true;
    torch.shadow.mapSize.set(1024, 1024);
    torch.shadow.camera.near = 0.1;
    torch.shadow.camera.far = 28;
    torch.shadow.bias = -0.0005;
    torch.shadow.normalBias = 0.03;
    scene.add(torch, torch.target);

    // The spill around the hands.
    const spill = new THREE.PointLight(0xffc890, 0.35, 3.2, 2);
    scene.add(spill);

    // You start with no light. The dead explorer's flashlight lies on the floor,
    // still on and dying; walk up to it to take it. (The lights stay in the scene
    // with zero intensity so picking it up doesn't recompile every shader.)
    let climb = null;              // set while scrambling up the exit climb
    let ended = false;
    let runTime = 0;               // seconds played, pauses not counted
    let haveTorch = false;
    let torchOn = true;            // right mouse button switches it
    let stones = 0;
    let stoneTemplate = null;      // the stone model, for throwing
    const thrown = [];             // stones in flight
    const dropped = new THREE.PointLight(0xfff0d8, 0, 4.5, 2);
    scene.add(dropped);
    let droppedProp = null;        // the flashlight model on the floor
    const stoneProps = [];         // stones still lying around
    let outage = 0;                // seconds the dying flashlight stays dark
    const PICK_RANGE = 0.9;        // metres, along the floor

    // The red glow far down the chasm.
    const glow = new THREE.PointLight(0xff2a10, 60, 30, 2);
    glow.position.copy(CHASM_GLOW);
    scene.add(glow);

    // Grey daylight leaking in at the end of the exit tunnel.
    const daylight = new THREE.PointLight(0xd8e4ff, LEVEL.exit.light, LEVEL.exit.reach, 2);
    daylight.position.copy(EXIT_LIGHT);
    scene.add(daylight);
    // Daylight spilling down the tunnel toward the climb, so the way out shows
    // from the top of the climb. Brighter on easy, faint on hard.
    const daySpill = new THREE.SpotLight(0xd8e4ff, LEVEL.exit.spill, 21, 0.5, 1, 1.5);
    daySpill.position.copy(EXIT_LIGHT);
    daySpill.target.position.copy(CLIMB_FOOT);
    scene.add(daySpill, daySpill.target);
    {
        const c = document.createElement('canvas');
        c.width = c.height = 128;
        const g = c.getContext('2d');
        const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
        grad.addColorStop(0, 'rgba(235,242,255,1)');
        grad.addColorStop(0.25, 'rgba(200,215,240,0.55)');
        grad.addColorStop(1, 'rgba(160,180,220,0)');
        g.fillStyle = grad;
        g.fillRect(0, 0, 128, 128);
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
            map: tex, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, transparent: true, opacity: LEVEL.exit.alpha,
        }));
        sprite.scale.set(LEVEL.exit.glow, LEVEL.exit.glow, 1);
        sprite.position.lerpVectors(EXIT_LIGHT, EXIT_REACH, 0.45);   // just clear of the rock
        scene.add(sprite);
    }

    // ---------------------------------------------------------------- sound

    // Small sounds made on the spot: the flashlight switch, a throw, a stone hitting rock.
    const sound = (() => {
        let ac = null, out = null, noiseBuf = null, echoIn = null, bodyOut = null;
        let nextBeat = 0, nextBreath = 0, breathIn = true;
        const wake = () => {
            if (ac) { if (ac.state === 'suspended') ac.resume(); return; }
            ac = new AudioContext();
            out = ac.createGain(); out.gain.value = 0.9 * settings.volume; out.connect(ac.destination);
            // The cave answers back: an echo that swells the louder you are.
            echoIn = ac.createGain(); echoIn.gain.value = 0;
            const dl = ac.createDelay(1); dl.delayTime.value = 0.27;
            const fb = ac.createGain(); fb.gain.value = 0.38;
            const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400;
            out.connect(echoIn).connect(dl).connect(lp).connect(fb).connect(dl);
            lp.connect(ac.destination);
            // Your own body, close and dry: heartbeat and breath.
            bodyOut = ac.createGain(); bodyOut.gain.value = settings.volume; bodyOut.connect(ac.destination);
            noiseBuf = ac.createBuffer(1, ac.sampleRate * 0.5, ac.sampleRate);
            const d = noiseBuf.getChannelData(0);
            for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        };
        const noise = (t, dur, freq, q, gain) => {
            const src = ac.createBufferSource(); src.buffer = noiseBuf;
            const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = q;
            const g = ac.createGain();
            g.gain.setValueAtTime(gain, t);
            g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
            src.connect(bp).connect(g).connect(out);
            src.start(t, Math.random() * 0.3); src.stop(t + dur + 0.02);
        };
        // One heartbeat: a low lub-dub you feel more than hear.
        const beat = (t, g) => {
            for (const [dt, f, k] of [[0, 62, 1], [0.16, 54, 0.7]]) {
                const o = ac.createOscillator(); o.type = 'sine';
                o.frequency.setValueAtTime(f, t + dt);
                o.frequency.exponentialRampToValueAtTime(f * 0.6, t + dt + 0.12);
                const og = ac.createGain();
                og.gain.setValueAtTime(0.0001, t + dt);
                og.gain.exponentialRampToValueAtTime(g * k, t + dt + 0.012);
                og.gain.exponentialRampToValueAtTime(0.0001, t + dt + 0.18);
                o.connect(og).connect(bodyOut); o.start(t + dt); o.stop(t + dt + 0.2);
            }
        };
        // One half-breath: air through the mouth, in (brighter) or out (lower).
        const breathe = (t, dur, g, inhale) => {
            const src = ac.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
            const bp = ac.createBiquadFilter(); bp.type = 'bandpass';
            bp.frequency.value = inhale ? 1500 : 900; bp.Q.value = 0.6;
            const bg = ac.createGain();
            bg.gain.setValueAtTime(0.0001, t);
            bg.gain.exponentialRampToValueAtTime(g, t + dur * 0.35);
            bg.gain.exponentialRampToValueAtTime(0.0001, t + dur);
            src.connect(bp).connect(bg).connect(bodyOut);
            src.start(t, Math.random() * 0.2); src.stop(t + dur + 0.05);
        };
        return {
            context: () => ac,
            wake,
            // How loud you are sets how much the cave echoes you.
            echo(level) {
                if (!ac) return;
                echoIn.gain.setTargetAtTime(0.05 + level * 0.55, ac.currentTime, 0.15);
            },
            // Your body, every frame. fear: 0..1 from the camera; strain: 0..1 from
            // hurrying and climbing. Calm, it is silent; scared, you hear your heart
            // thumping faster and your breath going short and loud.
            body(fear, strain) {
                if (!ac) return;
                const t = ac.currentTime;
                const heart = Math.max(fear, strain * 0.5);
                if (heart > 0.12 && t >= nextBeat) {
                    beat(Math.max(t, nextBeat), 0.12 + heart * 0.5);
                    const perMin = 70 + heart * 65;
                    nextBeat = Math.max(t, nextBeat) + 60 / perMin;
                    onBeat(heart);
                } else if (heart <= 0.12) nextBeat = t;
                const air = Math.max(fear * 0.9, strain);
                if (air > 0.15 && t >= nextBreath) {
                    const perMin = 14 + air * 22;
                    const half = 30 / perMin;
                    breathe(Math.max(t, nextBreath), half * 0.9, 0.015 + air * 0.07, breathIn);
                    breathIn = !breathIn;
                    nextBreath = Math.max(t, nextBreath) + half;
                } else if (air <= 0.15) nextBreath = t;
            },
            click() {
                if (!ac) return;
                const t = ac.currentTime;
                noise(t, 0.025, 3200, 2, 0.35);
                noise(t + 0.045, 0.02, 2400, 2, 0.2);
            },
            // It got you: a heavy hit and a crunch, then a deeper one as it all goes black.
            // (The creature's own shriek comes with its sounds.)
            caught() {
                if (!ac) return;
                const t = ac.currentTime;
                const o = ac.createOscillator(), g = ac.createGain();
                o.type = 'sine';
                o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(35, t + 0.5);
                g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.9, t + 0.02);
                g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
                o.connect(g).connect(out); o.start(t); o.stop(t + 1);
                noise(t, 0.5, 900, 0.7, 0.6);
                noise(t + 0.85, 0.7, 260, 0.8, 0.8);
            },
            scrape() {
                if (!ac) return;
                const t = ac.currentTime;
                for (let i = 0; i < 5; i++) noise(t + i * 0.42 + Math.random() * 0.1, 0.22, 500 + Math.random() * 500, 1.2, 0.12);
            },
            // Out in the open: wind, and now and then a bird.
            outside() {
                wake();
                const t = ac.currentTime;
                const wind = ac.createBufferSource(); wind.buffer = noiseBuf; wind.loop = true;
                const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 520;
                const wg = ac.createGain(); wg.gain.setValueAtTime(0.0001, t);
                wg.gain.exponentialRampToValueAtTime(0.32, t + 5);
                const lfo = ac.createOscillator(); lfo.frequency.value = 0.13;
                const lfoGain = ac.createGain(); lfoGain.gain.value = 260;
                lfo.connect(lfoGain).connect(lp.frequency);
                wind.connect(lp).connect(wg).connect(out);
                wind.start(t); lfo.start(t);
                const bird = () => {
                    const t0 = ac.currentTime;
                    const notes = 2 + Math.floor(Math.random() * 3);
                    const base = 2600 + Math.random() * 1400;
                    for (let i = 0; i < notes; i++) {
                        const o = ac.createOscillator(); o.type = 'sine';
                        const at = t0 + i * (0.12 + Math.random() * 0.06);
                        o.frequency.setValueAtTime(base, at);
                        o.frequency.exponentialRampToValueAtTime(base * (1.25 + Math.random() * 0.3), at + 0.07);
                        const g = ac.createGain();
                        g.gain.setValueAtTime(0.0001, at);
                        g.gain.exponentialRampToValueAtTime(0.05, at + 0.015);
                        g.gain.exponentialRampToValueAtTime(0.0001, at + 0.09);
                        o.connect(g).connect(out); o.start(at); o.stop(at + 0.1);
                    }
                    setTimeout(bird, 2500 + Math.random() * 5000);
                };
                setTimeout(bird, 3500);
            },
            // Your own movement: belly-crawl, hands and knees, stooping, walking.
            step(eye, hurry, level = 0) {
                if (!ac) return;
                const t = ac.currentTime;
                const h = (hurry ? 1.6 : 1) * (1 + level * 0.8);   // louder when you are loud
                if (eye < 0.95) {
                    // Cloth and palms dragging over grit.
                    noise(t, 0.24, 320 + Math.random() * 120, 0.7, 0.07 * h);
                    noise(t + 0.05, 0.08, 2300 + Math.random() * 800, 1.5, 0.025 * h);
                } else if (eye < 1.25) {
                    noise(t, 0.14, 600 + Math.random() * 200, 0.9, 0.08 * h);
                    noise(t + 0.02, 0.06, 2600, 1.5, 0.035 * h);
                } else {
                    // A boot on loose stone: a soft thud and a crunch.
                    const o = ac.createOscillator(); o.type = 'sine';
                    o.frequency.setValueAtTime(85, t);
                    o.frequency.exponentialRampToValueAtTime(45, t + 0.08);
                    const og = ac.createGain();
                    og.gain.setValueAtTime(0.18 * h, t);
                    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
                    o.connect(og).connect(out); o.start(t); o.stop(t + 0.12);
                    noise(t, 0.1, 1000 + Math.random() * 300, 1, 0.1 * h);
                    noise(t + 0.03, 0.07, 2800, 1.5, 0.05 * h);
                }
            },
            thud(strength) {
                if (!ac) return;
                const t = ac.currentTime;
                const o = ac.createOscillator(); o.type = 'sine';
                o.frequency.setValueAtTime(90, t);
                o.frequency.exponentialRampToValueAtTime(35, t + 0.25);
                const og = ac.createGain();
                og.gain.setValueAtTime(0.9 * strength, t);
                og.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
                o.connect(og).connect(out); o.start(t); o.stop(t + 0.4);
                noise(t, 0.18, 300, 0.7, 0.6 * strength);
                noise(t + 0.05, 0.3, 1800, 1.5, 0.15 * strength);   // grit
            },
            whoosh() {
                if (!ac) return;
                noise(ac.currentTime, 0.18, 900, 0.8, 0.08);
            },
            knock(strength, dist) {
                if (!ac) return;
                const t = ac.currentTime;
                const g = strength / (1 + dist * 0.45);
                if (g < 0.01) return;
                noise(t, 0.06, 1400 + Math.random() * 600, 3, 0.9 * g);
                const o = ac.createOscillator(); o.type = 'sine';
                o.frequency.setValueAtTime(320 + Math.random() * 120, t);
                o.frequency.exponentialRampToValueAtTime(140, t + 0.08);
                const og = ac.createGain();
                og.gain.setValueAtTime(0.5 * g, t);
                og.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
                o.connect(og).connect(out); o.start(t); o.stop(t + 0.12);
            },
        };
    })();

    // ---------------------------------------------------------------- how you feel
    // Never a number on screen. Fear shows as the edges of your view closing in
    // and pulsing with each heartbeat, and the torch trembling in your hand.
    let strain = 0;                // 0..1: hurrying and climbing wind you
    let feel = 0;                  // smoothed fear for the screen
    let beatKick = 0;              // a short darkening on each heartbeat
    function onBeat(h) { beatKick = Math.min(1, 0.35 + h * 0.5); }
    const vignette = document.createElement('div');
    vignette.className = 'cave-fear';
    container.appendChild(vignette);

    // ---------------------------------------------------------------- player

    const pos = SPAWN.clone();
    let vy = 0;
    let yaw = 0, pitch = 0;
    {
        const d = SPAWN_LOOK.clone().sub(SPAWN);
        yaw = Math.atan2(-d.x, -d.z);
        pitch = Math.atan2(d.y, Math.hypot(d.x, d.z)) * 0.5;
    }
    const keys = new Set();
    let collider = null;
    let bob = 0;
    const torchDir = new THREE.Vector3();
    const torchPos = new THREE.Vector3();
    const glareRay = new THREE.Raycaster();
    glareRay.firstHitOnly = true;
    let glare = 1;                 // torch brightness scale, eased

    const ray = new THREE.Raycaster();
    ray.firstHitOnly = true;
    const DOWN = new THREE.Vector3(0, -1, 0), UP = new THREE.Vector3(0, 1, 0);

    function castY(from, dir, far) {
        ray.set(from, dir); ray.far = far;
        const hit = ray.intersectObject(collider, false)[0];
        return hit ? hit.point.y : null;
    }

    // Floor under a point, and the ceiling above that floor.
    function ground(p) {
        const from = new THREE.Vector3(p.x, p.y + 0.35, p.z);
        const floor = castY(from, DOWN, 6);
        if (floor === null) return null;
        const ceil = castY(new THREE.Vector3(p.x, floor + 0.05, p.z), UP, 4);
        return { floor, ceil: ceil === null ? floor + 4 : ceil };
    }

    const tmp = new THREE.Vector3();
    const hitInfo = {};
    // Push the head out of any rock closer than RADIUS.
    function pushOut() {
        const bvh = collider.geometry.boundsTree;
        for (let i = 0; i < 4; i++) {
            const res = bvh.closestPointToPoint(pos, hitInfo, 0, RADIUS);
            if (!res) return;
            tmp.copy(pos).sub(res.point);
            const d = tmp.length();
            if (d >= RADIUS) return;
            if (d < 1e-5) return;
            pos.addScaledVector(tmp.divideScalar(d), RADIUS - d + 0.001);
        }
    }

    function settle() {
        // Drop the spawn point onto the floor.
        const g = ground(pos);
        if (g) pos.y = g.floor + eyeFor(g.ceil - g.floor);
    }

    function update(dt) {
        if (!collider || ended) return;
        runTime += dt;
        // The creature hears you (where you are, how loud) and any new one-off
        // sounds, like a stone landing far from you.
        if (monster) monster.update(dt, { at: new THREE.Vector3(pos.x, pos.y - curEye, pos.z), steady: noise.floor, events: noise.takeNew() });
        voiceTick();
        const fwd = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
        const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
        const wish = new THREE.Vector3();
        if (keys.has('KeyW') || keys.has('ArrowUp')) wish.add(fwd);
        if (keys.has('KeyS') || keys.has('ArrowDown')) wish.sub(fwd);
        if (keys.has('KeyD') || keys.has('ArrowRight')) wish.add(right);
        if (keys.has('KeyA') || keys.has('ArrowLeft')) wish.sub(right);
        const moving = wish.lengthSq() > 0;
        // Speed from how upright you are right now (eye height eases between stances).
        const gNow = ground(pos);
        const eyeNow = gNow ? pos.y - gNow.floor : EYE;
        const hurry = keys.has('ShiftLeft') || keys.has('ShiftRight');
        const speed = speedFor(eyeNow) * (hurry ? FAST : 1);
        curEye = eyeNow; curHurry = hurry;

        // Noise: how loud your movement is right now, plus the microphone.
        const moveNoise = !moving ? 0
            : (eyeNow < 0.5 ? 0.04 : eyeNow < 0.95 ? 0.07 : eyeNow < 1.25 ? 0.12 : 0.2) * (hurry ? 2.5 : 1);
        noise.setSteady(Math.min(0.75, moveNoise));
        if (mic) noise.setMic(mic.level());
        const fearNow = fear ? fear.update(dt) : 0;
        if (fear) noise.setFear(fearNow);
        noise.update(dt);
        // Hurrying or climbing winds you; resting brings you back down.
        const working = (moving && hurry) || (climb && keys.has('KeyE'));
        strain += ((working ? 1 : 0) - strain) * (1 - Math.exp(-dt / (working ? 6 : 9)));
        feel += (fearNow - feel) * Math.min(1, dt * 1.5);
        beatKick *= Math.exp(-dt / 0.18);
        sound.body(fearNow, strain);
        sound.echo(noise.level);
        // Tunnel vision: calm, the ring sits off screen; scared, it closes in and throbs.
        const close = Math.min(1, feel + beatKick * (0.04 + feel * 0.12));
        vignette.style.opacity = Math.min(1, close * 1.6).toFixed(3);
        vignette.style.transform = `translate(-50%, -50%) scale(${(1.6 - close * 0.95).toFixed(3)})`;
        // The cave is mostly black, so the ring alone barely shows: your sight also
        // dims a little as fear rises, and dips with each heartbeat.
        renderer.toneMappingExposure = 0.9 * (1 - feel * 0.22 - beatKick * (0.03 + feel * 0.1));
        if (moving) wish.normalize().multiplyScalar(speed * dt);

        // Climbing (down the ledge or up the exit): the body is carried while E is
        // held, the view stays free. Let go of E and you hang where you are.
        if (climb) {
            if (keys.has('KeyE')) {
                climb.t = Math.min(1, climb.t + dt / climb.dur);
                climb.scrape -= dt;
                if (climb.scrape <= 0) { sound.scrape(); noise.emit('climb', 0.15, pos); climb.scrape = 2.1; }
                bob += dt * 4;
            }
            const e = climb.t * climb.t * (3 - 2 * climb.t);
            pos.lerpVectors(climb.from, climb.to, e);
            pos.y += Math.sin(climb.t * Math.PI) * 0.25;   // over the lip
            if (climb.t >= 1) { climb = null; vy = 0; }
            afterMove(false, dt);
            return;
        }
        const spot = climbSpot();
        if (spot && keys.has('KeyE')) {
            climb = { from: pos.clone(), to: spot.to.clone().add(new THREE.Vector3(0, EYE, 0)), t: 0, dur: spot.dur, scrape: 0 };
            afterMove(false, dt);
            return;
        }

        const before = pos.clone();
        const gBefore = gNow;
        pos.add(wish);
        let g = ground(pos);
        // A wall or a ledge too tall to climb: stay put.
        if (g && gBefore && g.floor - gBefore.floor > STEP) { pos.copy(before); g = gBefore; }

        if (g) {
            const eye = eyeFor(g.ceil - g.floor);
            const target = g.floor + eye;
            if (pos.y > target + 0.05) {
                // Dropping off a ledge.
                vy -= GRAVITY * dt;
                pos.y = Math.max(target, pos.y + vy * dt);
                if (pos.y === target) {
                    // A real drop lands hard, and loud.
                    if (vy < -4) {
                        const hard = Math.min(1, -vy / 9);
                        sound.thud(hard);
                        noise.emit('drop', 0.4 + 0.6 * hard, pos);
                    }
                    vy = 0;
                }
            } else {
                vy = 0;
                pos.y += (target - pos.y) * Math.min(1, dt * 10);
            }
        } else {
            vy -= GRAVITY * dt;
            pos.y += vy * dt;
        }
        pushOut();

        // Fell out of the world: back to the start.
        if (pos.y < SPAWN.y - 60) { pos.copy(SPAWN); vy = 0; settle(); }
        afterMove(moving, dt, speed);
    }

    // Where E does something: the top of the ledge, the foot of the exit climb.
    function climbSpot() {
        // p is a floor point; your eyes are 0.2 to 1.5 m above the floor you're on.
        const near = (p, r) => Math.hypot(p.x - pos.x, p.z - pos.z) < r && pos.y - p.y > -0.4 && pos.y - p.y < 2.4;
        if (near(LEDGE_TOP, 1.0)) return { to: LEDGE_BOTTOM, dur: 3.0, label: 'Hold E to climb down' };
        if (near(CLIMB_FOOT, 1.0)) return { to: CLIMB_TOP, dur: 2.4, label: 'Hold E to climb' };
        return null;
    }

    function afterMove(moving, dt, speed = 0.8) {
        // The E prompt, only where it does something.
        const spot = climb ? null : climbSpot();
        const label = spot ? spot.label : '';
        if (prompt.textContent !== label) prompt.textContent = label;
        prompt.classList.toggle('hidden', !spot);

        // Out into the daylight: the run is over.
        if (!ended && pos.distanceTo(EXIT_REACH) < 1.4) endRun();

        // Crawling sways the view a little.
        // Slow, heavy sway crawling; quicker steps walking.
        if (moving) bob += dt * (3.5 + speed * 2.5);
        // A step, a shuffle or a knee on gravel at each sway.
        const stepNow = Math.floor(bob / Math.PI);
        if (moving && stepNow !== lastStep) sound.step(curEye, curHurry, noise.level);
        lastStep = stepNow;
        if (meter) meter.style.width = (noise.level * 100).toFixed(0) + '%';
        const sway = moving ? 1 : 0.25;
        camera.position.copy(pos);
        camera.position.y += Math.sin(bob * 2) * 0.018 * sway;
        camera.rotation.set(pitch + Math.sin(bob) * 0.006 * sway, yaw, Math.sin(bob) * 0.012 * sway, 'YXZ');

        // The torch follows the view with a small lag, held low and to the right.
        const look = new THREE.Vector3(0, 0, -1).applyEuler(camera.rotation);
        // A scared hand shakes the beam.
        if (feel > 0.05) {
            const tt = performance.now() / 1000, a = feel * feel * 0.03;
            look.x += (Math.sin(tt * 23.7) + Math.sin(tt * 37.1) * 0.6) * a;
            look.y += (Math.sin(tt * 29.3) + Math.sin(tt * 41.9) * 0.6) * a;
        }
        torchDir.lerp(look, Math.min(1, dt * 7)).normalize();
        const r = new THREE.Vector3(1, 0, 0).applyEuler(camera.rotation);
        torchPos.copy(camera.position).addScaledVector(r, 0.16).add(new THREE.Vector3(0, -0.14, 0));
        torch.position.copy(torchPos);
        torch.target.position.copy(torchPos).addScaledVector(torchDir, 6);
        spill.position.copy(torchPos).addScaledVector(torchDir, 0.35);

        // An old torch: a slow waver and the odd tiny dip.
        const t = performance.now() / 1000;
        const flicker = 1 + Math.sin(t * 7.3) * 0.025 + Math.sin(t * 13.1) * 0.015 + (Math.random() < 0.01 ? -0.12 : 0);
        const lit = haveTorch && torchOn;
        // Close to rock the beam would blow out to a white blob (light falls off
        // with distance squared), so dim it the way your eyes would adapt.
        glareRay.set(torchPos, torchDir); glareRay.far = 2.5;
        const wall = collider && glareRay.intersectObject(collider, false)[0];
        const near = wall ? Math.max(0.1, Math.min(1, (wall.distance / 1.6) ** 2)) : 1;
        glare += (near - glare) * Math.min(1, dt * 8);
        torch.intensity = lit ? 20 * flicker * glare : 0;
        spill.intensity = lit ? 0.35 * flicker * (0.5 + 0.5 * glare) : 0;

        // The flashlight on the floor: a weak buzz, cutting out now and then.
        if (droppedProp) {
            if (outage > 0) outage -= dt;
            else if (Math.random() < dt * 1.2) outage = 0.06 + Math.random() * (Math.random() < 0.3 ? 0.9 : 0.25);
            const buzz = 1 + Math.sin(t * 31) * 0.08 + (Math.random() - 0.5) * 0.25;
            dropped.intensity = outage > 0 ? 0.02 : 1.4 * buzz;
        }
        flyStones(dt);
        pickUp();
    }

    // ---------------------------------------------------------------- stones

    const THROW_SPEED = 7.5;       // m/s
    const STONE_SCALE = 0.45;      // matches the stones lying in the cave
    const STONE_R = 0.03;
    const segRay = new THREE.Raycaster();
    segRay.firstHitOnly = true;

    function throwStone() {
        if (!stones || !stoneTemplate) return;
        stones--;
        updateHud();
        const obj = stoneTemplate.clone(true);
        obj.matrixAutoUpdate = false;
        obj.traverse((o) => { if (o.isMesh) o.castShadow = true; });
        scene.add(obj);
        const dir = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
        // Out of the right hand, a little below the eyes, with a slight lob.
        const start = pos.clone()
            .addScaledVector(new THREE.Vector3(-dir.z, 0, dir.x).normalize(), 0.12)
            .add(new THREE.Vector3(0, -0.08, 0));
        // Don't start it inside a wall when you throw with your face to the rock.
        segRay.set(pos, start.clone().sub(pos).normalize()); segRay.far = pos.distanceTo(start) + STONE_R;
        if (segRay.intersectObject(collider, false)[0]) start.copy(pos);
        const vel = dir.multiplyScalar(THROW_SPEED).add(new THREE.Vector3(0, 1.2, 0));
        const spin = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
        thrown.push({ obj, p: start, vel, q: new THREE.Quaternion(), spin, bounces: 0, age: 0 });
        sound.whoosh();
        noise.emit('throw', 0.05, pos);
    }

    function flyStones(dt) {
        const scale = new THREE.Vector3(STONE_SCALE, STONE_SCALE, STONE_SCALE);
        for (let i = thrown.length - 1; i >= 0; i--) {
            const s = thrown[i];
            s.age += dt;
            const steps = 3;
            const h = dt / steps;
            let rest = false;
            for (let k = 0; k < steps && !rest; k++) {
                s.vel.y -= GRAVITY * h;
                const move = s.vel.clone().multiplyScalar(h);
                const len = move.length();
                if (len < 1e-6) continue;
                segRay.set(s.p, move.clone().divideScalar(len));
                segRay.far = len + STONE_R;
                const hit = segRay.intersectObject(collider, false)[0];
                if (!hit) { s.p.add(move); continue; }
                const n = hit.face.normal.clone();
                if (n.dot(move) > 0) n.negate();
                const speed = s.vel.length();
                const force = Math.min(1, speed / THROW_SPEED);
                sound.knock(force, s.p.distanceTo(pos));
                // The noise is where the stone lands, not where you are: a decoy.
                if (force > 0.15) noise.emit('stone', 0.9 * force, s.p);
                s.p.copy(hit.point).addScaledVector(n, STONE_R);
                // Bounce: lose most of the push into the rock, some of the slide.
                const vn = n.clone().multiplyScalar(s.vel.dot(n));
                const vt = s.vel.clone().sub(vn);
                s.vel.copy(vt.multiplyScalar(0.55)).addScaledVector(vn, -0.3);
                s.bounces++;
                // Settles on anything floor-like once it's slow, or after a few hits.
                if ((n.y > 0.5 && s.vel.length() < 0.8) || s.bounces > 6) rest = true;
            }
            if (!rest && (s.age > 6 || s.p.y < pos.y - 60)) rest = true;   // lost down the chasm
            s.q.multiply(new THREE.Quaternion().setFromAxisAngle(s.spin, s.vel.length() * dt * 3));
            if (rest) {
                // Lie flat on the floor right under it.
                segRay.set(s.p.clone().add(new THREE.Vector3(0, 0.2, 0)), DOWN); segRay.far = 1;
                const floorHit = segRay.intersectObject(collider, false)[0];
                if (floorHit) s.p.y = floorHit.point.y - 0.012;
                s.q.setFromAxisAngle(UP, Math.random() * Math.PI * 2);
                thrown.splice(i, 1);
                s.obj.userData.armed = false;   // can't be picked up until you step away
                if (s.age <= 6) stoneProps.push(s.obj);
            }
            s.obj.matrix.compose(s.p, s.q, scale);
        }
    }

    // Walk up to the flashlight or a stone to take it.
    function near(obj) {
        const e = obj.matrix.elements;
        // Items lie on the floor; your eyes are 0.2 m (crawling) to 1.5 m (standing) above it.
        const above = pos.y - e[13];
        return Math.hypot(e[12] - pos.x, e[14] - pos.z) < PICK_RANGE && above > -0.4 && above < 2.0;
    }
    function pickUp() {
        if (droppedProp && near(droppedProp)) {
            droppedProp.visible = false;
            droppedProp = null;
            dropped.intensity = 0;
            haveTorch = true;
            // Start the beam where you're looking, not swinging in from the old direction.
            torchDir.set(0, 0, -1).applyEuler(camera.rotation);
            updateHud(true);
        }
        for (let i = stoneProps.length - 1; i >= 0; i--) {
            const sp = stoneProps[i];
            if (sp.userData.armed === false) { if (!near(sp)) sp.userData.armed = true; continue; }
            if (!near(sp)) continue;
            stoneProps[i].visible = false;
            stoneProps.splice(i, 1);
            stones++;
            updateHud(false, true);
        }
    }

    // ---------------------------------------------------------------- input

    const canvas = renderer.domElement;
    const hint = document.createElement('div');
    hint.className = 'cave-hint';
    hint.innerHTML = 'Click to look around <span>·</span> W A S D to crawl <span>·</span> H for home';
    container.appendChild(hint);

    // What you carry, at the bottom: the flashlight and your stones.
    const hud = document.createElement('div');
    hud.className = 'cave-hud';
    hud.innerHTML = '<div class="slot torch"><img src="/assets/hud/flashlight.png" alt=""></div>'
        + '<div class="slot stones"><img src="/assets/hud/stone.png" alt=""><span class="count">0</span></div>';
    container.appendChild(hud);

    // Context prompt above the slots ("Hold E to climb").
    const prompt = document.createElement('div');
    prompt.className = 'cave-prompt hidden';
    container.appendChild(prompt);

    // ?debug only: a thin bar at the top showing the noise level.
    let meter = null;
    if (/[?&]debug\b/.test(location.search)) {
        const box = document.createElement('div');
        box.style.cssText = 'position:absolute;left:12px;top:12px;width:160px;height:4px;background:#222;pointer-events:none';
        meter = document.createElement('div');
        meter.style.cssText = 'height:100%;width:0;background:#a33';
        box.appendChild(meter);
        container.appendChild(box);
    }
    const torchSlot = hud.querySelector('.torch');
    const stoneSlot = hud.querySelector('.stones');
    const countEl = hud.querySelector('.count');
    const pulse = (el) => { el.classList.remove('got'); void el.offsetWidth; el.classList.add('got'); };
    function updateHud(gotTorch, gotStone) {
        torchSlot.classList.toggle('have', haveTorch);
        torchSlot.classList.toggle('off', haveTorch && !torchOn);
        stoneSlot.classList.toggle('have', stones > 0);
        countEl.textContent = String(stones);
        if (gotTorch) pulse(torchSlot);
        if (gotStone) pulse(stoneSlot);
    }

    // Look around: click to grab the mouse (pointer lock). The game only runs
    // while the mouse is grabbed; Esc frees it and pauses.
    const locked = () => document.pointerLockElement === canvas;
    const grab = () => {
        try {
            const p = canvas.requestPointerLock();
            if (p && p.catch) p.catch((err) => console.warn('[cave] mouse lock refused:', err && err.message));
        } catch (err) { console.warn('[cave] mouse lock refused:', err && err.message); }
    };
    // Mouse moves to skip: the first few after the mouse is grabbed or freed carry
    // a jump from where the cursor was, which spun the view to a random spot.
    let skip = 0;
    canvas.addEventListener('mousedown', (e) => {
        if (ended) return;
        sound.wake();
        if (locked()) {
            // Playing: left switches the flashlight, right throws a stone.
            if (e.button === 2) throwStone();
            if (e.button === 0 && haveTorch) { torchOn = !torchOn; sound.click(); noise.emit('switch', 0.03, pos); updateHud(); }
            return;
        }
        if (e.button !== 0) return;
        skip = 2;
        grab();
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
        // Mouse free = paused: the controls show and the world stops.
        hint.classList.toggle('hidden', locked() || ended);
        if (!locked()) prompt.classList.add('hidden');
        if (!locked()) keys.clear();
        skip = 3;
    });
    const LOOK = 0.0022 * settings.sensitivity;
    const SPIKE = 120;   // px in one event: no hand moves that fast; it's a glitch
    document.addEventListener('mousemove', (e) => {
        if (!locked()) return;
        if (skip > 0) { skip--; return; }
        const dx = e.movementX, dy = e.movementY;
        if (Math.abs(dx) > SPIKE || Math.abs(dy) > SPIKE) return;
        yaw -= dx * LOOK;
        pitch = Math.max(-1.35, Math.min(1.35, pitch - dy * LOOK));
    });
    const onKeyDown = (e) => {
        keys.add(e.code);
        if (e.code === 'KeyH' && !locked() && onHome) onHome();
        if (e.code === 'KeyR' && caughtT > 1.5 && onRestart) onRestart();
    };
    const onKeyUp = (e) => keys.delete(e.code);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', () => keys.clear());
    window.addEventListener('resize', () => {
        camera.aspect = window.innerWidth / window.innerHeight;
        camera.updateProjectionMatrix();
        renderer.setSize(window.innerWidth, window.innerHeight);
    });

    // ---------------------------------------------------------------- load

    async function load() {
        if (settings.mic) {
            startMic().then((m) => { mic = m; }).catch((err) => console.warn('[cave] microphone off:', err && err.message));
        }
        const gltf = await new GLTFLoader().loadAsync(CAVE_URL);
        const parts = [];
        const walls = [];
        gltf.scene.updateMatrixWorld(true);
        // Only the cave itself is used (the export may carry stray helper objects).
        gltf.scene.traverse((o) => { if (o.isMesh && !/^(Cave|Stalactites)/.test(o.name)) o.visible = false; });
        gltf.scene.traverse((o) => {
            if (!o.isMesh || !o.visible) return;
            const hasColors = !!o.geometry.attributes.color;
            // Rough up the smooth voxel shape first: the collider and the claw
            // decals below are built from this same, moved geometry.
            roughenRock(o.geometry, o.matrixWorld, /^Stalactites/.test(o.name) ? 0.15 : 1);
            o.material = rockMaterial(hasColors);
            o.castShadow = true;
            o.receiveShadow = true;
            if (/^Cave/.test(o.name)) walls.push(o);
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', o.geometry.attributes.position.clone());
            if (o.geometry.index) g.setIndex(o.geometry.index.clone());
            g.applyMatrix4(o.matrixWorld);
            parts.push(g.index ? g.toNonIndexed() : g);
        });
        scene.add(gltf.scene);
        await loadRemains();
        await loadClaws(walls);
        // The cave is one huge mesh: cut it into blocks so only what is in view gets drawn.
        gltf.scene.traverse((o) => { if (o.isMesh && o.visible && !o.userData.chunk) chunkMesh(o); });
        const merged = mergeGeometries(parts, false);
        merged.computeBoundsTree();
        collider = new THREE.Mesh(merged, new THREE.MeshBasicMaterial());
        collider.visible = false;
        await loadMonster();
        settle();
        torchDir.set(0, 0, -1).applyEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
        update(0);
        // Compile shaders now so the first frame doesn't stutter.
        renderer.compile(scene, camera);
    }

    // The creature: loaded once, then it lives on its own (see monster.js).
    let monster = null;
    async function loadMonster() {
        try {
            const g = await new GLTFLoader().loadAsync(MONSTER_URL);
            g.scene.name = 'Monster';
            g.scene.traverse((o) => {
                if (!o.isMesh) return;
                o.castShadow = true;
                o.receiveShadow = true;
                o.frustumCulled = false;    // skinned: its bounds don't follow the pose
            });
            const castDist = (from, dir, far) => {
                ray.set(from, dir); ray.far = far;
                const hit = ray.intersectObject(collider, false)[0];
                return hit ? hit.distance : null;
            };
            monster = createMonster(g, { castFloor: castY, castDist, home: MONSTER_AT, route: MONSTER_ROUTE, faceAt: MONSTER_FACE, tune: LEVEL.monster,
                // The leap lands on you if you're still within reach of it.
                onPounce: (e) => { if (e.reach < LEVEL.catch) caught(); } });
            scene.add(monster.root);
            monster.update(0);
        } catch (err) { console.warn('[cave] no monster:', err); }
    }

    // Cut a big mesh into CHUNK-metre blocks (by triangle centre). The blocks share
    // the mesh's vertex buffers and only get their own index list, so the GPU
    // holds the cave once; three.js then skips every block outside the view, and
    // outside the torch's cone when it draws the shadow map.
    const CHUNK = 8;
    function chunkMesh(o) {
        const g = o.geometry;
        const p = g.attributes.position;
        const idx = g.index ? g.index.array : null;
        const tris = idx ? idx.length / 3 : p.count / 3;
        const at = (k) => (idx ? idx[k] : k);
        const buckets = new Map();
        const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
        for (let t = 0; t < tris; t++) {
            a.fromBufferAttribute(p, at(t * 3)); b.fromBufferAttribute(p, at(t * 3 + 1)); c.fromBufferAttribute(p, at(t * 3 + 2));
            a.add(b).add(c).divideScalar(3).applyMatrix4(o.matrixWorld);
            const key = Math.floor(a.x / CHUNK) + ',' + Math.floor(a.y / CHUNK) + ',' + Math.floor(a.z / CHUNK);
            let list = buckets.get(key);
            if (!list) buckets.set(key, list = []);
            list.push(at(t * 3), at(t * 3 + 1), at(t * 3 + 2));
        }
        if (buckets.size < 2) return;
        const v = new THREE.Vector3();
        for (const list of buckets.values()) {
            const part = new THREE.BufferGeometry();
            for (const name in g.attributes) part.setAttribute(name, g.attributes[name]);
            part.setIndex(list);
            // Bounds from this block's own vertices (not the whole shared buffer).
            const box = new THREE.Box3();
            for (const k of list) box.expandByPoint(v.fromBufferAttribute(p, k));
            part.boundingBox = box;
            part.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
            const m = new THREE.Mesh(part, o.material);
            m.position.copy(o.position); m.quaternion.copy(o.quaternion); m.scale.copy(o.scale);
            m.castShadow = o.castShadow; m.receiveShadow = o.receiveShadow;
            m.userData.chunk = true;
            o.parent.add(m);
        }
        o.visible = false;
    }

    // Claw marks on the squeeze walls: decals projected straight onto the rock.
    async function loadClaws(walls) {
        let marks;
        try {
            const res = await fetch(CLAW_URL);
            if (!res.ok) return;
            marks = (await res.json()).marks || [];
        } catch (err) { console.warn('[cave] no claw marks:', err); return; }
        const tl = new THREE.TextureLoader();
        const mats = new Map();
        const material = (tex) => {
            if (!mats.has(tex)) {
                const map = tl.load(`/assets/claw/claw_${tex}.png`);
                map.colorSpace = THREE.SRGBColorSpace;
                map.anisotropy = 4;
                mats.set(tex, new THREE.MeshStandardMaterial({
                    map, transparent: true, depthWrite: false, roughness: 0.95,
                    polygonOffset: true, polygonOffsetFactor: -4,
                }));
            }
            return mats.get(tex);
        };
        const up = new THREE.Vector3(0, 1, 0);
        for (const m of marks) {
            const pos = new THREE.Vector3().fromArray(m.pos);
            const normal = new THREE.Vector3().fromArray(m.normal).normalize();
            // Face the decal box into the wall, then spin it around the wall's normal.
            const q = new THREE.Quaternion().setFromRotationMatrix(
                new THREE.Matrix4().lookAt(pos.clone().add(normal), pos, up));
            q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), m.spin || 0));
            const rot = new THREE.Euler().setFromQuaternion(q);
            const size = new THREE.Vector3(m.size, m.size, 0.5);
            for (const wall of walls) {
                const geo = new DecalGeometry(wall, pos, rot, size);
                if (!geo.attributes.position.count) { geo.dispose(); continue; }
                const decal = new THREE.Mesh(geo, material(m.tex));
                decal.receiveShadow = true;
                decal.renderOrder = 1;
                scene.add(decal);
            }
        }
    }

    // The dead explorer and their gear. A missing file only costs the props, not the cave.
    async function loadRemains() {
        let list;
        try {
            const res = await fetch(REMAINS_URL);
            if (!res.ok) return;
            list = (await res.json()).items || [];
        } catch (err) { console.warn('[cave] no remains:', err); return; }
        const loader = new GLTFLoader();
        // The same model can be placed many times (stones, skulls): load each file once.
        const files = new Map();
        const get = (url) => {
            if (!files.has(url)) files.set(url, loader.loadAsync(url));
            return files.get(url);
        };
        await Promise.all(list.map(async (item) => {
            try {
                const g = await get(item.file);
                const root = g.scene.clone(true);
                root.matrixAutoUpdate = false;
                root.matrix.fromArray(item.matrix);
                root.traverse((o) => {
                    if (!o.isMesh) return;
                    o.castShadow = true;
                    o.receiveShadow = true;
                    // The baked rope reads too white under the torch: tone it toward the dirty off-white in the reference.
                    if (item.file.includes('rope')) o.material.color.setScalar(0.7);
                });
                root.name = item.name;
                scene.add(root);
                if (/flashlight/.test(item.file) && !droppedProp) {
                    droppedProp = root;
                    const e = root.matrix.elements;
                    dropped.position.set(e[12], e[13] + 0.15, e[14]);
                }
                if (/stone/.test(item.file)) {
                    stoneProps.push(root);
                    if (!stoneTemplate) stoneTemplate = g.scene;
                }
            } catch (err) { console.warn('[cave] could not load', item.file, err); }
        }));
    }

    // ---------------------------------------------------------------- ending

    // You reach the daylight: the screen washes out, then a short end card.
    function endRun() {
        ended = true;
        keys.clear();
        hint.classList.add('hidden');
        hud.classList.add('hidden');
        prompt.classList.add('hidden');
        vignette.style.transition = 'opacity 3s ease'; vignette.style.opacity = '0';   // relief
        if (document.pointerLockElement) document.exitPointerLock();
        if (onEscape) onEscape();          // the cave drone fades out
        if (mic) { mic.stop(); mic = null; }
        canvas.classList.add('outro');     // the view goes soft behind the card
        sound.outside();                   // wind and birds come in
        const m = Math.floor(runTime / 60), sec = Math.floor(runTime % 60);
        const end = document.createElement('div');
        end.className = 'cave-end';
        end.innerHTML = '<div class="cave-end-card">'
            + '<img class="t" src="/assets/end/you-crawled-out.jpg" alt="You crawled out">'
            + `<div class="time">${m}:${String(sec).padStart(2, '0')}</div>`
            + '<div class="h">H for home</div></div>';
        container.appendChild(end);
        requestAnimationFrame(() => end.classList.add('in'));      // slow fade to a dim dawn
        setTimeout(() => end.classList.add('card'), 4000);         // title rises out of it
    }

    // Its sounds, placed at its head (see monsterVoice.js). Made once the audio is awake.
    let voice = null;
    const vFace = new THREE.Vector3(), vFwd = new THREE.Vector3(), vUp = new THREE.Vector3();
    function voiceTick() {
        if (!monster) return;
        const ac = sound.context();
        if (!ac) return;
        if (!voice) voice = createMonsterVoice(ac, settings.volume);
        camera.getWorldDirection(vFwd);
        vUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
        voice.update({ at: monster.face(vFace), mode: monster.state.mode, ear: camera.position, fwd: vFwd, up: vUp });
    }

    // ---------------------------------------------------------------- caught

    // The leap lands: the view snaps to it as it springs at your face, jaws
    // wide, filling the screen in a split second, and a hard cut to black. Then a short card: R to try again, H for home.
    let caughtT = -1;              // seconds since it caught you (-1: it hasn't)
    function caught() {
        if (ended) return;
        ended = true; caughtT = 0;
        keys.clear();
        hint.classList.add('hidden');
        hud.classList.add('hidden');
        prompt.classList.add('hidden');
        if (document.pointerLockElement) document.exitPointerLock();
        if (mic) { mic.stop(); mic = null; }
        if (onEscape) onEscape();          // the cave drone and the camera reading stop
        // It springs at your face from the side it came from (see monster.grab).
        if (monster) monster.grab(new THREE.Vector3(pos.x, pos.y - curEye, pos.z), monster.position.clone());
        sound.caught();
    }
    let caughtCard = null;
    function caughtAnim(dt) {
        caughtT += dt;
        if (monster) monster.update(dt);
        voiceTick();
        // Snap round to its face, fast, while it comes in.
        const face = monster ? monster.face() : pos.clone();
        const want = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(camera.position, face, UP));
        camera.quaternion.slerp(want, Math.min(1, dt * 14));
        // A jolt: the view shakes as it hits.
        const k = Math.max(0, 1 - caughtT / 0.6) * 0.04;
        camera.position.x += (Math.random() - 0.5) * k;
        camera.position.z += (Math.random() - 0.5) * k;
        if (caughtT > 0.42 && !caughtCard) {     // its jaws fill the view: cut
            const m = Math.floor(runTime / 60), sec = Math.floor(runTime % 60);
            caughtCard = document.createElement('div');
            caughtCard.className = 'cave-caught';
            caughtCard.innerHTML = '<div class="cave-caught-card">'
                + '<img class="t" src="/assets/caught.webp" alt="Caught">'
                + `<div class="time">${m}:${String(sec).padStart(2, '0')}</div>`
                + '<div class="h">R to try again <span>·</span> H for home</div></div>';
            container.appendChild(caughtCard);                       // a cut to black, no fade
            setTimeout(() => caughtCard.classList.add('card'), 1400);
        }
    }

    // The caught banner, fetched now so it is there the instant you are caught.
    new Image().src = '/assets/caught.webp';

    // After the escape the view keeps drifting toward the light, which blooms
    // out to a bright, washed daylight behind the end card.
    // Pre-dawn outside: cold and dim. After a run in the dark a bright flash would hurt.
    const DAY = new THREE.Color(0x1c222c);
    const clear = new THREE.Color(0x000000);
    function outro(dt) {
        const k = Math.min(1, dt * 0.35);
        const to = EXIT_LIGHT.clone().sub(camera.position);
        if (to.length() > 0.8) camera.position.addScaledVector(to.normalize(), dt * 0.22);
        const want = new THREE.Quaternion().setFromRotationMatrix(
            new THREE.Matrix4().lookAt(camera.position, EXIT_LIGHT, UP));
        camera.quaternion.slerp(want, Math.min(1, dt * 0.4));
        renderer.toneMappingExposure += (1.25 - renderer.toneMappingExposure) * k;
        clear.lerp(DAY, k);
        renderer.setClearColor(clear);
        daylight.intensity += (22 - daylight.intensity) * k;
        daylight.distance = 30;
        scene.fog.color.lerp(DAY, k);
        scene.fog.density += (0.35 - scene.fog.density) * k;   // the cave dissolves into haze
        torch.intensity = 0;
        spill.intensity = 0;
    }

    // ---------------------------------------------------------------- loop

    let last = performance.now();
    let running = false;
    // Every 2 s: if frames ran slow, draw fewer pixels; if there is room, more.
    let slowT = 0, slowN = 0;
    function fitResolution(ms) {
        if (ms > 100) return;                 // a pause or a hitch, not the steady rate
        slowT += ms; slowN++;
        if (slowT < 2000) return;
        const avg = slowT / slowN;
        slowT = 0; slowN = 0;
        let next = ratio;
        if (avg > 21) next = Math.max(MIN_RATIO, ratio - 0.125);          // under ~48 fps
        else if (avg < 17.5) next = Math.min(MAX_RATIO, ratio + 0.125);   // keeping up at 60
        if (next !== ratio) { ratio = next; renderer.setPixelRatio(ratio); }
    }
    function frame(now) {
        if (!running) return;
        fitResolution(now - last);
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        if (ended) { if (caughtT >= 0) caughtAnim(dt); else outro(dt); }
        else if (locked()) update(dt);
        renderer.render(scene, camera);
        requestAnimationFrame(frame);
    }

    return {
        load,
        start() {
            running = true;
            last = performance.now();
            requestAnimationFrame(frame);
        },
        // For tests: place the player and render one frame.
        debug: { pos, setView(y, p) { yaw = y; pitch = p; }, state: () => ({ noise: +noise.level.toFixed(2), fear: fear ? fear.state : null, monster: monster ? monster.state : null, loud: noise.recent(3).map((e) => e.kind + ':' + e.amount.toFixed(2)), ended, climbing: !!climb, runTime: Math.round(runTime), haveTorch, torchOn, stones, flying: thrown.length, lying: stoneProps.length }),
            throwStone, endRun, caught, isEnded: () => ended, toggleTorch: () => { if (haveTorch) torchOn = !torchOn; }, renderer, scene, camera, update, render: () => renderer.render(scene, camera) },
    };
}

