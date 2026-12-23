// src/monster.js
// The creature: its animation clips, how it moves through the cave, and what it
// does about what it hears.
//
//   rest         lies low at home in the Maw, ears and whiskers twitching
//   patrol/look  crawls its loop round the chasm, stopping to scan
//   investigate  a sound woke it: it crawls to where the sound came from.
//                A faint sound: it just goes to check, slowly. A clear one:
//                it searches hard, crawling fast and scanning in quick bursts.
//   search       it got there: it stops and scans, listening
//   hunt         it is sure it's you (it heard you again close by, or a loud
//                sound of yours left no doubt): it RUNS at you on all fours
//   pounce       you are in reach: it leaps
//   home         nothing for a while: it loses interest and goes back
//
// Hearing: every sound reaches it weaker with distance. Small sounds add up to
// "alert"; once that is high enough it goes to look. A stone landing somewhere
// else is a louder, clearer clue than you are, so it pulls it away from you.
//
// Finding its way: it knows its own loop of the Maw, and it learns the cave from
// your trail (where you have been is somewhere it can go). It plans along those
// points and crawls straight when the way is clear. Tall steps it scales.

import * as THREE from 'three';

// m/s each moving clip covers at normal speed (the crawl on its knees, and the
// knees-up run it uses when hunting)
const STRIDE = { crawl: 0.21, hunt: 0.45 / ((16 * 0.55) / 24) };
const SPEED = { patrol: 0.36, check: 0.5, search: 0.95, hunt: 2.0, home: 0.45 };
const TURN = { patrol: 1.3, check: 1.8, search: 2.6, hunt: 3.6, home: 1.5 };
const FADE = 0.45;            // seconds to blend from one clip to the next
const ONCE = new Set(['laylow', 'pounce']);
const DOWN = new THREE.Vector3(0, -1, 0);
const JAW_AXIS = 1;           // which way round the jaw bone opens

// Hearing
const EAR_RANGE = 6;          // a sound this far away arrives at half strength
const FAINT = 0.02;           // anything quieter than this (after distance) is lost
const WAKE = 0.3;             // alert needed to go and look (just checking)
const URGENT = 0.7;           // alert, or ...
const URGENT_LOUD = 0.12;     // ... a sound this clear: search hard
const SURE = 1.0;             // alert this high and the sound was you: run at you
const HUNT_NEAR = 9;          // m: hearing you within this while awake starts a hunt
const HUNT_HEAR = 0.04;       // ...if you are at least this loud when it reaches it
const LOSE_YOU = 6;           // s without hearing you mid-hunt: go to where you last were
const GIVE_UP = 16;           // s of quiet while searching: go home
const POUNCE_RANGE = 2.2;     // m
// Finding its way
const NODE_GAP = 0.9;         // m between points it learns from your trail
const LINK = 3.5;             // join learned points this close when the way is clear
const CHEST = 0.6;            // height of its "can I get through" check

export function createMonster(gltf, { castFloor, castDist, home, route, faceAt, onPounce, tune = {} }) {
    // Easy / Normal / Hard change how well it hears, how fast it hunts and how
    // long it keeps looking (cave.js picks the numbers; these are Normal).
    const T = {
        earRange: EAR_RANGE, wake: WAKE, urgent: URGENT, sure: SURE, giveUp: GIVE_UP,
        pounce: POUNCE_RANGE, huntSpeed: SPEED.hunt, searchSpeed: SPEED.search, ...tune,
    };
    const root = gltf.scene;
    const mixer = new THREE.AnimationMixer(root);
    const actions = {};
    for (const clip of gltf.animations) {
        const a = mixer.clipAction(clip);
        if (ONCE.has(clip.name)) { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
        actions[clip.name] = a;
    }
    // The parts that touch the ground: hands, fingertips, feet, toes (glTF drops the dots).
    const contacts = [];
    root.traverse((o) => {
        if (o.isBone && /^(hand|f[1-4]_b|thumb_b|foot|toes)[LR]$/.test(o.name)) contacts.push(o);
    });
    const headBone = root.getObjectByName('head');
    let lift = 0;                  // extra height so no hand or foot ends up inside rock
    const tmpV = new THREE.Vector3();
    let current = null, currentName = '';
    function play(name, timeScale = 1) {
        const next = actions[name];
        if (!next) return;
        if (current === next) { next.setEffectiveTimeScale(timeScale); return; }
        next.reset();
        next.setEffectiveTimeScale(timeScale);
        next.setEffectiveWeight(1);
        next.play();
        if (current) next.crossFadeFrom(current, FADE, false);
        current = next; currentName = name;
    }
    const gait = (speed) => speed / (STRIDE[currentName] || STRIDE.crawl);
    const clipLength = (name) => (actions[name] ? actions[name].getClip().duration : 3);

    // ------------------------------------------------------------ where it is
    const pos = home.clone();
    let yaw = Math.atan2(faceAt.x - home.x, faceAt.z - home.z);
    let pitch = 0;
    const floorY = (x, z, nearY, far = 3) => {
        const y = castFloor(new THREE.Vector3(x, nearY + 1.0, z), DOWN, far);
        return y === null ? nearY : y;
    };
    pos.y = floorY(pos.x, pos.z, pos.y, 10);          // drop onto the floor below home
    const homeAt = pos.clone();

    // ------------------------------------------------------------ the map it knows
    const nodes = [];              // { p, links: [index] }
    const lA = new THREE.Vector3(), lB = new THREE.Vector3(), lD = new THREE.Vector3(), lF = new THREE.Vector3();
    // Can it crawl straight from a to b? No rock in the way at chest height, no
    // gap in the floor (the chasm), and no step taller than it can walk.
    function clearLine(a, b) {
        const len = Math.hypot(b.x - a.x, b.z - a.z);
        if (Math.abs(b.y - a.y) > 0.5 + 0.6 * len) return false;
        lA.set(a.x, a.y + CHEST, a.z); lB.set(b.x, b.y + CHEST, b.z);
        lD.subVectors(lB, lA);
        const d = lD.length();
        if (d < 0.05) return true;
        lD.divideScalar(d);
        const hit = castDist(lA, lD, d);
        if (hit !== null && hit < d - 0.15) return false;
        for (const f of [0.25, 0.5, 0.75]) {
            lF.set(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f + 1, a.z + (b.z - a.z) * f);
            if (castFloor(lF, DOWN, 2.4) === null) return false;
        }
        return true;
    }
    function addNode(p, linkTo = -1) {
        const i = nodes.length;
        const n = { p: p.clone(), links: [] };
        nodes.push(n);
        const link = (j) => { if (!n.links.includes(j)) { n.links.push(j); nodes[j].links.push(i); } };
        if (linkTo >= 0) link(linkTo);                    // the way it was actually travelled
        for (let j = 0; j < i; j++) {
            if (j !== linkTo && nodes[j].p.distanceTo(p) < LINK && clearLine(p, nodes[j].p)) link(j);
        }
        return i;
    }
    // Its own loop of the Maw (checked clear when it was laid out).
    const routeAt = route.map((r) => new THREE.Vector3(r.x, floorY(r.x, r.z, r.y, 10), r.z));
    {
        let prev = addNode(homeAt);
        for (const r of routeAt) prev = addNode(r, prev);
        nodes[prev].links.push(0); nodes[0].links.push(prev);
    }
    let trailAt = null, trailIdx = -1;
    function learn(p) {
        if (trailAt && trailAt.distanceTo(p) < NODE_GAP) return;
        trailIdx = addNode(p, trailIdx);
        trailAt = p.clone();
    }
    function nearestReachable(p, maxD) {
        const c = [];
        for (let j = 0; j < nodes.length; j++) {
            const d = nodes[j].p.distanceTo(p);
            if (d < maxD) c.push([d, j]);
        }
        c.sort((a, b) => a[0] - b[0]);
        for (const [, j] of c.slice(0, 8)) if (clearLine(p, nodes[j].p)) return j;
        return c.length ? c[0][1] : -1;
    }
    // A list of points to crawl through to reach `target`.
    function plan(target) {
        if (pos.distanceTo(target) < 8 && clearLine(pos, target)) return [target.clone()];
        const s = nearestReachable(pos, 10), g = nearestReachable(target, 10);
        if (s < 0 || g < 0) return [target.clone()];
        const n = nodes.length;
        const dist = new Float64Array(n).fill(Infinity), from = new Int32Array(n).fill(-1), done = new Uint8Array(n);
        dist[s] = 0;
        for (;;) {
            let u = -1, best = Infinity;
            for (let j = 0; j < n; j++) if (!done[j] && dist[j] < best) { best = dist[j]; u = j; }
            if (u < 0 || u === g) break;
            done[u] = 1;
            for (const v of nodes[u].links) {
                const nd = dist[u] + nodes[u].p.distanceTo(nodes[v].p);
                if (nd < dist[v]) { dist[v] = nd; from[v] = u; }
            }
        }
        if (!Number.isFinite(dist[g])) return [target.clone()];
        const path = [];
        for (let u = g; u >= 0; u = from[u]) path.unshift(nodes[u].p.clone());
        path.push(target.clone());
        // Cut corners it can already see past.
        while (path.length > 1 && pos.distanceTo(path[1]) < 6 && clearLine(pos, path[1])) path.shift();
        return path;
    }

    // ------------------------------------------------------------ moving
    let path = [];
    let climbing = false;
    let stuckT = 0;
    const stuckFrom = pos.clone();
    function turnTo(want, rate, dt) {
        let d = want - yaw;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        yaw += Math.sign(d) * Math.min(Math.abs(d), rate * dt);
        return d;
    }
    // Crawl along `path`. Returns true once it has got to the end.
    function follow(dt, speed, turn) {
        if (!path.length) return true;
        const wp = path[0];
        const dx = wp.x - pos.x, dz = wp.z - pos.z, dy = wp.y - pos.y;
        const flat = Math.hypot(dx, dz);
        if (flat < 0.45 && Math.abs(dy) < 0.9) { path.shift(); stuckT = 0; stuckFrom.copy(pos); return path.length === 0; }
        let want = Math.atan2(dx, dz);
        // A step too tall to walk (a ledge, a climb): it scales the rock.
        climbing = Math.abs(dy) > 0.9 && flat < 1.8;
        if (climbing) {
            const d3 = Math.hypot(flat, dy);
            const step = Math.min(d3, speed * 0.6 * dt);
            pos.x += (dx / d3) * step; pos.y += (dy / d3) * step; pos.z += (dz / d3) * step;
            turnTo(want, turn, dt);
            current.setEffectiveTimeScale(gait(speed * 0.6));
            pitch += (-Math.sign(dy) * 0.9 - pitch) * Math.min(1, dt * 4);
            return false;
        }
        // Feel ahead at chest height: if rock is close in front, veer to the
        // side with more room (the Maw floor is lumpy with boulders).
        const o = new THREE.Vector3(pos.x, pos.y + 0.45, pos.z);
        const probe = (a) => castDist(o, new THREE.Vector3(Math.sin(yaw + a), 0, Math.cos(yaw + a)), 1.4) ?? 1.4;
        const f = probe(0), l = probe(0.6), r = probe(-0.6);
        if (flat > 1.0 && (f < 1.0 || l < 0.55 || r < 0.55)) want = yaw + (l > r ? 1 : -1) * (f < 1.0 ? 0.9 : 0.4);
        const d = turnTo(want, turn, dt);
        const ahead = Math.max(0.25, Math.cos(Math.min(Math.abs(d), Math.PI / 2)));
        const step = Math.min(flat, speed * ahead * dt);
        pos.x += Math.sin(yaw) * step;
        pos.z += Math.cos(yaw) * step;
        current.setEffectiveTimeScale(gait(speed * ahead));
        // Stuck against something: skip to the next point, or stop here.
        stuckT += dt;
        if (stuckT > 2.5) {
            if (pos.distanceTo(stuckFrom) < 0.25) path.shift();
            stuckT = 0; stuckFrom.copy(pos);
            if (!path.length) return true;
        }
        return false;
    }
    function goTo(target) { path = plan(target); stuckT = 0; stuckFrom.copy(pos); }

    // ------------------------------------------------------------ ears and whiskers
    const twitchers = ['earL', 'earR', 'whiskerL', 'whiskerR']
        .map((n, i) => {
            const b = root.getObjectByName(n);
            return b && { b, ear: i < 2, t: -1, amp: 0, next: 1 + Math.random() * 3,
                ax: new THREE.Vector3(1, 0, i % 2 ? -0.5 : 0.5).normalize(), q: new THREE.Quaternion() };
        })
        .filter(Boolean);
    const qInv = new THREE.Quaternion();
    function perk() { for (const w of twitchers) w.next = Math.min(w.next, Math.random() * 0.15); }
    function twitch(dt, often) {
        for (const w of twitchers) {
            w.next -= dt;
            if (w.t < 0 && w.next <= 0) {
                w.t = 0;
                w.amp = (w.ear ? 0.35 : 0.22) * (0.6 + 0.4 * Math.random()) * (Math.random() < 0.5 ? -1 : 1);
                w.next = often ? 0.3 + Math.random() * 0.9 : 1.2 + Math.random() * 3;
            }
            let a = 0;
            if (w.t >= 0) {
                w.t += dt;
                a = Math.sin(Math.PI * Math.min(1, w.t / 0.22)) * w.amp;
                if (w.t > 0.22) w.t = -1;
            }
            w.q.setFromAxisAngle(w.ax, a);
            w.b.quaternion.multiply(w.q);
        }
    }
    function untwitch() {          // take last frame's twitch off before the clips pose it
        for (const w of twitchers) w.b.quaternion.multiply(qInv.copy(w.q).invert());
    }

    // ------------------------------------------------------------ hearing
    let alert = 0;                 // 0..1.5: how sure it is something is out there
    let clue = null, clueLoud = 0, clueIsYou = false, fresh = false;
    let youRaw = 0;                // how loud you were to it this frame
    let quiet = 0;                 // s since it last heard anything worth following
    let sinceYou = 99;             // s since it last heard you
    const you = new THREE.Vector3();
    let knowYou = false;
    const heard = (amount, at) => amount / (1 + (pos.distanceTo(at) / T.earRange) ** 2) - FAINT;
    function hear(dt, { at, steady = 0, events = [] }) {
        you.copy(at); knowYou = true;
        learn(at);
        let loud = 0, where = null, isYou = false;
        youRaw = 0;
        const hs = heard(steady, at);
        if (hs > 0) {
            alert += hs * 2.5 * dt;
            youRaw = hs;
            loud = hs * 3; where = at; isYou = true;     // a steady sound is easy to place
        }
        for (const e of events) {
            const h = heard(e.amount, e.pos);
            if (h <= 0) continue;
            alert += h * 1.6;
            const mine = e.kind !== 'stone';
            if (mine) youRaw = Math.max(youRaw, h);
            const s = mine ? h : h * 1.3;               // a stone's clatter is clearer still
            if (s > loud) { loud = s; where = e.pos; isYou = mine; }
        }
        alert = Math.min(1.5, alert * Math.exp(-dt / 8));
        clueLoud *= Math.exp(-dt / 5);
        if (youRaw > FAINT) sinceYou = 0;
        if (!where || loud < 0.03) return;
        if (loud > 0.1) perk();
        if (loud >= clueLoud * 0.8 || (isYou && clueIsYou)) {
            clue = where.clone(); clueLoud = Math.max(clueLoud, loud); clueIsYou = isYou;
            fresh = true; quiet = 0;
        }
    }

    // ------------------------------------------------------------ what it is doing
    let searched = 0;              // s spent searching since the last clue
    let urgent = false;            // searching hard (fast, quick scans) or just checking
    let mode = 'rest', timer = 0, restPhase = 0, leg = 0, replan = 0, cooldown = 0, struck = false;
    play('laylow');
    function startRest() { mode = 'rest'; timer = 0; restPhase = 0; path = []; play('laylow'); }
    function startPatrol() { mode = 'patrol'; path = [routeAt[leg].clone()]; play('crawl', SPEED.patrol / STRIDE.crawl); }
    function startLook() { mode = 'look'; timer = clipLength('scan'); play('scan'); }
    // How hard to look: a faint sound is only checked; a clear one, or a lot of
    // small ones adding up, makes it search hard.
    const isUrgent = () => alert > T.urgent || clueLoud > URGENT_LOUD;
    function startInvestigate() {
        mode = 'investigate'; searched = 0; urgent = urgent || isUrgent();
        goTo(clue); replan = 1;
        play('crawl', gaitFor('crawl', urgent ? T.searchSpeed : SPEED.check));
    }
    function startSearch() {
        mode = 'search'; timer = clipLength('scan') / (urgent ? 1.5 : 1); restPhase = 0;
        play('scan', urgent ? 1.5 : 1);
    }
    function startHunt() { mode = 'hunt'; urgent = true; goTo(you); replan = 0.5; play('hunt', gaitFor('hunt', T.huntSpeed)); }
    function startHome() { mode = 'home'; urgent = false; goTo(homeAt); play('crawl', gaitFor('crawl', SPEED.home)); }
    function gaitFor(clip, speed) { return speed / STRIDE[clip]; }
    function startPounce() { mode = 'pounce'; timer = 0; struck = false; play('pounce'); }
    // It got you: it springs at your face from a couple of metres out, jaw
    // wide, and fills the view in a split second (the game cuts to black).
    const jawBone = root.getObjectByName('jaw');
    let jawOpen = 0, jawApplied = 0;
    function grab(at, from) {
        mode = 'grab'; timer = 0; you.copy(at); path = [];
        const dx = at.x - from.x, dz = at.z - from.z, d = Math.hypot(dx, dz) || 1;
        pos.x = at.x + (from.x - at.x) / d * 2.6; pos.z = at.z + (from.z - at.z) / d * 2.6;
        pos.y = floorY(pos.x, pos.z, at.y + 0.5);
        yaw = Math.atan2(at.x - pos.x, at.z - pos.z); pitch = 0.18;
        // Straight into the run, flat out, head low and level with yours (no blend
        // out of the leap, which ends rearing up).
        mixer.stopAllAction(); current = null; play('hunt', 2.6);
    }
    const calm = () => mode === 'rest' || mode === 'patrol' || mode === 'look' || mode === 'home';

    function think(dt) {
        cooldown -= dt; quiet += dt; sinceYou += dt; replan -= dt;
        // React to a new sound.
        if (fresh && mode !== 'pounce') {
            fresh = false;
            const near = knowYou && pos.distanceTo(you) < HUNT_NEAR;
            if (calm()) {
                if (alert > T.sure && clueIsYou && near) startHunt();      // no doubt: straight at you
                else if (alert > T.wake) startInvestigate();
            } else if (clueIsYou && near && (youRaw > HUNT_HEAR || alert > T.sure)) {
                if (mode !== 'hunt') startHunt();
            } else if (!clueIsYou || mode !== 'hunt') {
                if (mode !== 'investigate') startInvestigate();
                else {
                    // A clearer sound mid-way: from checking to searching hard.
                    if (!urgent && isUrgent()) { urgent = true; play('crawl', gaitFor('crawl', T.searchSpeed)); }
                    if (replan <= 0) { goTo(clue); replan = 1; }
                }
            }
        }
        switch (mode) {
        case 'rest':
            // Lie low for a while, then stand into idle, then set off round the loop.
            timer += dt;
            if (restPhase === 0 && timer > clipLength('laylow') + 6) { restPhase = 1; timer = 0; play('idle'); }
            else if (restPhase === 1 && timer > 5) { leg = 0; startPatrol(); }
            break;
        case 'patrol':
            if (follow(dt, SPEED.patrol, TURN.patrol)) {
                leg = (leg + 1) % routeAt.length;
                if (leg === 0) startRest(); else startLook();
            }
            break;
        case 'look':
            timer -= dt;
            if (timer <= 0) startPatrol();
            break;
        case 'investigate':
            if (follow(dt, urgent ? T.searchSpeed : SPEED.check, urgent ? TURN.search : TURN.check)) startSearch();
            break;
        case 'search':
            timer -= dt;
            if (timer <= 0 && restPhase === 0) { restPhase = 1; play('idle'); }
            if (restPhase === 1 && timer < (urgent ? -1.5 : -4)) startSearch();     // scan again, still listening
            searched += dt;
            // Give up only after a proper look round, and a long enough quiet.
            if (quiet > T.giveUp && searched > clipLength('scan') + 4) startHome();
            break;
        case 'hunt': {
            const dx = you.x - pos.x, dz = you.z - pos.z;
            if (cooldown <= 0 && Math.hypot(dx, dz) < T.pounce && Math.abs(you.y - pos.y) < 1 && clearLine(pos, you)) {
                startPounce();
                break;
            }
            if (sinceYou > LOSE_YOU) { clue = clue || you.clone(); startInvestigate(); break; }
            if (replan <= 0) { goTo(sinceYou < 1.5 ? you : clue); replan = 0.5; }
            if (follow(dt, T.huntSpeed, TURN.hunt) && sinceYou > 1.5) startSearch();
            break;
        }
        case 'pounce': {
            // Wind up facing you, leap through the middle of the clip, land.
            timer += dt;
            const len = clipLength('pounce');
            if (timer < len * 0.35) turnTo(Math.atan2(you.x - pos.x, you.z - pos.z), 5, dt);
            else if (timer < len * 0.65) {
                const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
                const room = castDist(new THREE.Vector3(pos.x, pos.y + 0.45, pos.z), fwd, 0.8);
                if (room === null) pos.addScaledVector(fwd, 3.2 * dt);
            }
            if (!struck && timer > len * 0.5) {
                struck = true;
                if (onPounce) onPounce({ at: pos.clone(), reach: Math.hypot(you.x - pos.x, you.z - pos.z) });
            }
            if (timer >= len) { cooldown = 4; startSearch(); }
            break;
        }
        case 'home':
            if (follow(dt, SPEED.home, TURN.home)) startRest();
            break;
        case 'grab': {
            timer += dt;
            turnTo(Math.atan2(you.x - pos.x, you.z - pos.z), 10, dt);
            const dx = you.x - pos.x, dz = you.z - pos.z, d = Math.hypot(dx, dz);
            if (d > 1.8) { const step = Math.min(d - 1.8, 7 * dt); pos.x += (dx / d) * step; pos.z += (dz / d) * step; }
            jawOpen = Math.min(1, jawOpen + dt * 6);
            break;
        }
        }
    }

    function update(dt, ears = null) {
        if (ears && dt > 0) hear(dt, ears);
        climbing = false;
        think(dt);

        if (!climbing) {
            // Hands and feet on the rock: feel under both hands and both feet,
            // rest on the highest of each pair, and lean from feet to hands.
            const sy = Math.sin(yaw), cy = Math.cos(yaw);
            const at = (fwd, side) => floorY(pos.x + sy * fwd + cy * side, pos.z + cy * fwd - sy * side, pos.y);
            const center = floorY(pos.x, pos.z, pos.y);
            const hands = Math.max(at(0.55, 0.28), at(0.55, -0.28), at(0.6, 0));
            const feet = Math.max(at(-0.6, 0.22), at(-0.6, -0.22));
            const fy = Math.max(center, (hands + feet) / 2);
            pos.y += (fy - pos.y) * Math.min(1, dt * 8);
            const slope = Math.max(-0.4, Math.min(0.4, Math.atan2(hands - feet, 1.15)));
            // Over you, it bends its head down to your face.
            pitch += ((mode === 'grab' ? 0.18 : -slope) - pitch) * Math.min(1, dt * 4);
        }

        root.rotation.set(0, 0, 0);
        root.rotateY(yaw);
        root.rotateX(pitch);
        root.position.set(pos.x, pos.y + lift, pos.z);
        untwitch();
        if (jawBone && jawApplied) { jawBone.rotateX(-jawApplied); jawApplied = 0; }
        mixer.update(dt);
        if (mode !== 'pounce' && mode !== 'grab') twitch(dt, !calm());
        if (jawBone && jawOpen > 0) { jawApplied = JAW_AXIS * 0.75 * jawOpen; jawBone.rotateX(jawApplied); }     // wide open as it lunges

        // The clips were made on flat ground; this floor is lumpy. After posing,
        // look under every hand, fingertip, foot and toe: if any is inside the
        // rock, raise the whole body just enough (quickly), and let it settle back
        // down slowly once the ground falls away again.
        if (!climbing) {
            root.updateMatrixWorld(true);
            let need = 0;
            for (const b of contacts) {
                b.getWorldPosition(tmpV);
                const fl = castFloor(tmpV.clone().setY(tmpV.y + 1.0), DOWN, 1.8);
                if (fl !== null) need = Math.max(need, fl + 0.02 - tmpV.y);
            }
            const want = Math.min(0.45, Math.max(0, lift + need));
            lift += (want - lift) * Math.min(1, dt * (want > lift ? 18 : 2.5));
        } else lift *= Math.exp(-dt * 3);
        root.position.y = pos.y + lift;
    }

    return {
        root, update, play, grab,
        // Where its face is right now (for the camera when it gets you).
        face(out = new THREE.Vector3()) { return headBone ? headBone.getWorldPosition(out) : out.copy(pos).setY(pos.y + 0.6); },
        get position() { return pos; },
        get state() {
            return { mode: mode === 'investigate' ? (urgent ? 'search-hard' : 'check') : mode, alert: +alert.toFixed(2), quiet: Math.round(quiet), leg, path: path.length, nodes: nodes.length,
                at: pos.toArray().map((v) => +v.toFixed(2)) };
        },
    };
}
