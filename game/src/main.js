// Terra Glide bootstrap: canvas, keyboard + mouse input, the frame loop,
// screen flow (title -> flying -> won/crashed -> next level), and the
// deterministic ?shot= poses used for the entry screenshots.

import { createGame, startFlight, step } from './sim.js';
import { createRenderer } from './render.js';
import { createAudio } from './audio.js';
import { clamp } from './rng.js';

const params = new URLSearchParams(location.search);
const seed = Number.parseInt(params.get('seed') || '1', 10) || 1;
const shot = params.get('shot');

const canvas = document.getElementById('game');
const renderer = createRenderer(canvas);
const audio = createAudio();

let state = createGame(seed, 1);
const keys = new Set();
const mouse = { x: 0, y: 0, active: false, down: false };

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.6);
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
}
window.addEventListener('resize', resize);
resize();

// ------------------------------------------------------------------- input

window.addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  keys.add(e.code);
  audio.unlock();
  if (e.code === 'Enter') advance();
  if (e.code === 'KeyP') {
    if (state.phase === 'flying') state.phase = 'paused';
    else if (state.phase === 'paused') state.phase = 'flying';
  }
  if (e.code === 'KeyM') audio.toggleMute();
  if (e.code === 'KeyR' && state.phase !== 'title') restart(state.level, 0);
});
window.addEventListener('keyup', (e) => keys.delete(e.code));

canvas.addEventListener('pointermove', (e) => {
  mouse.x = (e.clientX / window.innerWidth - 0.5) * 2;
  mouse.y = (e.clientY / window.innerHeight - 0.5) * 2;
  mouse.active = true;
});
canvas.addEventListener('pointerdown', (e) => {
  audio.unlock();
  mouse.down = true;
  mouse.x = (e.clientX / window.innerWidth - 0.5) * 2;
  mouse.y = (e.clientY / window.innerHeight - 0.5) * 2;
  if (state.phase !== 'flying' && state.phase !== 'paused') advance();
});
window.addEventListener('pointerup', () => { mouse.down = false; });

function readInput() {
  let pitch = 0;
  let roll = 0;
  if (keys.has('ArrowUp') || keys.has('KeyW')) pitch += 1;
  if (keys.has('ArrowDown') || keys.has('KeyS')) pitch -= 1;
  if (keys.has('ArrowRight') || keys.has('KeyD')) roll += 1;
  if (keys.has('ArrowLeft') || keys.has('KeyA')) roll -= 1;
  if (pitch === 0 && roll === 0 && mouse.active) {
    roll = clamp(mouse.x * 1.7, -1, 1);
    pitch = clamp(-mouse.y * 1.7, -1, 1);
    if (Math.abs(roll) < 0.07) roll = 0;
    if (Math.abs(pitch) < 0.07) pitch = 0;
  }
  let throttle = 0;
  if (keys.has('ShiftLeft') || keys.has('ShiftRight') || keys.has('PageUp')) throttle += 1;
  if (keys.has('ControlLeft') || keys.has('ControlRight') || keys.has('PageDown')) throttle -= 1;
  return { pitch, roll, throttle, boost: keys.has('Space') };
}

// -------------------------------------------------------------- screen flow

function restart(level, carryScore) {
  state = createGame(seed, level, carryScore);
  state.phase = 'flying';
  audio.event('click');
}

function advance() {
  if (shot) return;
  if (state.phase === 'title') {
    state = createGame(seed, state.level, state.score);
    startFlight(state);
    audio.event('click');
  } else if (state.phase === 'won') {
    restart(state.level + 1, state.score);
  } else if (state.phase === 'crashed') {
    restart(state.level, 0);
  }
}

// ------------------------------------------------------- screenshot poses
// Fixed, representative states (same seed => same frame) so the shipped
// screenshots are honest renders of the real game at known moments.

function poseShot(name) {
  state = createGame(seed, 1);
  const p = state.plane;
  if (name === 'start') {
    state.phase = 'title';
    Object.assign(p, { x: 90, y: 282, z: 2180, heading: -0.06, pitch: 0.02, roll: 0.16, speed: 66, throttle: 0.62 });
    state.time = 2.4;
  } else if (name === 'play') {
    state.phase = 'flying';
    const ring = state.world.rings[2];
    Object.assign(p, {
      x: ring.x + 430, y: ring.y + 38, z: ring.z + 400,
      heading: Math.atan2(ring.x - (ring.x + 430), -((ring.z) - (ring.z + 400))),
      pitch: -0.03, roll: -0.52, speed: 74, throttle: 0.68, vy: -2,
    });
    state.ringIndex = 2;
    state.score = 2850;
    state.fuel = 71;
    state.time = 64;
    state.stats.rings = 2;
    state.message = { text: 'RING 2/8', sub: '+940 · streak x2', until: 67 };
  } else if (name === 'approach') {
    state.phase = 'flying';
    Object.assign(p, { x: 58, y: 118, z: 905, heading: 0.02, pitch: -0.06, roll: 0.08, speed: 47, throttle: 0.3, vy: -3.4 });
    state.ringIndex = state.world.rings.length;
    state.score = 8450;
    state.fuel = 34;
    state.time = 171;
    state.stats.rings = state.world.rings.length;
    state.message = { text: 'ALL RINGS CLEAR', sub: 'Bring her home — land on runway 36', until: 175 };
  } else if (name === 'end') {
    state.phase = 'won';
    Object.assign(p, { x: 2, y: state.world.runway.elevation + 2.4, z: 30, heading: 0, pitch: 0, roll: 0, speed: 16, throttle: 0, vy: 0 });
    state.ringIndex = state.world.rings.length;
    state.score = 11240;
    state.fuel = 31;
    state.time = 196;
    state.stats = { rings: state.world.rings.length, bestAccuracy: 0.93, topSpeed: 96, landedSpeed: 44 };
    state.endReason = 'Touchdown at 86 kt · fuel bonus +434 · time bonus +624 · smooth +438';
    for (let i = 0; i < 70; i++) {
      const a = (i / 70) * Math.PI * 2;
      state.particles.push({
        x: p.x + Math.cos(a) * (6 + (i % 5) * 4), y: p.y + 6 + (i % 7) * 2.4, z: p.z + Math.sin(a) * 16,
        vx: Math.cos(a) * 9, vy: 5, vz: Math.sin(a) * 9,
        kind: 'confetti', life: 0.35, maxLife: 1.6,
      });
    }
  }
}

if (shot) poseShot(shot);

// ------------------------------------------------------------------- loop

let last = performance.now();
let attractAngle = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = clamp((now - last) / 1000, 0, 1 / 20);
  last = now;

  if (shot) {
    renderer.draw(state, 0);
    return;
  }

  if (state.phase === 'title') {
    // Attract mode: the courier circles the south plain behind the menu.
    attractAngle += dt * 0.085;
    const p = state.plane;
    p.x = Math.sin(attractAngle) * 950;
    p.z = 1450 + Math.cos(attractAngle) * 950;
    p.y = 300 + Math.sin(attractAngle * 2.3) * 26;
    p.heading = attractAngle + Math.PI / 2 + Math.PI;
    p.roll = 0.34;
    p.pitch = Math.cos(attractAngle * 2.3) * 0.05;
    p.speed = 66;
    state.time += dt;
  } else if (state.phase === 'flying') {
    const input = readInput();
    const steps = Math.max(1, Math.round(dt / (1 / 120)));
    for (let i = 0; i < steps; i++) {
      const events = step(state, input, dt / steps);
      for (const ev of events) audio.event(ev);
      if (state.phase !== 'flying') break;
    }
  } else if (state.phase === 'won') {
    // Roll out down the runway while the results panel shows.
    const p = state.plane;
    p.speed = Math.max(0, p.speed - dt * 7);
    p.z -= p.speed * dt;
    state.time += dt * 0; // clock stops at touchdown
    step(state, {}, dt);
  } else {
    step(state, {}, dt); // particles settle on the crash screen
  }

  audio.update(state);
  renderer.draw(state, dt);
}
requestAnimationFrame(frame);

// Signal for headless screenshot tooling once fonts + first frame are in.
if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(() => {
    renderer.draw(state, 0);
    window.__ready = true;
  });
} else {
  window.__ready = true;
}
window.__terra = { get state() { return state; } };
