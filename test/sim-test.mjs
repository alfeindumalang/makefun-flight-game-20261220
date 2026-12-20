// Headless play-test for Terra Glide: an autopilot flies the real physics
// (same sim.js the browser uses) through every ring and lands on runway 36;
// separate runs prove the crash, stall and out-of-fuel paths. Run:
//   node test/sim-test.mjs

import { createGame, startFlight, step, currentTarget, warnings } from '../game/src/sim.js';
import { clamp, angleDelta } from '../game/src/rng.js';

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

/** Simple proportional autopilot: steer to a point at a target speed. */
function flyTo(state, tx, ty, tz, targetSpeed) {
  const p = state.plane;
  const desiredHeading = Math.atan2(tx - p.x, -(tz - p.z));
  const roll = clamp(angleDelta(p.heading, desiredHeading) * 1.9, -1, 1);
  const desiredVy = clamp((ty - p.y) * 0.32, -15, 15);
  const desiredPitch = Math.asin(clamp(desiredVy / Math.max(p.speed, 30), -0.55, 0.55));
  const pitch = clamp(desiredPitch / 0.54 + (desiredVy - p.vy) * 0.012, -1, 1);
  const throttle = clamp((targetSpeed - p.speed) * 0.12, -1, 1);
  return { pitch, roll, throttle, boost: false };
}

function autopilotRun(seed, level = 1) {
  const state = createGame(seed, level);
  startFlight(state);
  const dt = 1 / 60;
  let phase = 'rings';
  for (let i = 0; i < 60 * 420 && state.phase === 'flying'; i++) {
    const p = state.plane;
    let input;
    if (state.ringIndex < state.world.rings.length) {
      const ring = state.world.rings[state.ringIndex];
      const d = Math.hypot(ring.x - p.x, ring.z - p.z);
      // Aim through the ring, not just at it, when close.
      const lead = d < 260 ? 170 : 0;
      input = flyTo(state, ring.x + ring.nx * lead, ring.y, ring.z + ring.nz * lead, 72);
      // Balloon avoidance: climb over any balloon close ahead.
      for (const b of state.balloons) {
        if (Math.hypot(b.x - p.x, b.z - p.z) < 150 && Math.abs(b.y - p.y) < 55) {
          input.pitch = clamp(input.pitch + 0.55, -1, 1);
        }
      }
    } else if (phase === 'rings') {
      phase = 'downwind';
      input = flyTo(state, 520, 215, 1180, 64);
    } else if (phase === 'downwind') {
      if (Math.hypot(520 - p.x, 1180 - p.z) < 240) phase = 'final';
      input = flyTo(state, 520, 215, 1180, 60);
    } else if (phase === 'final') {
      if (Math.hypot(0 - p.x, 1250 - p.z) < 200 || (p.z < 1250 && Math.abs(p.x) < 160)) phase = 'land';
      input = flyTo(state, 0, 150, 1250, 52);
    } else {
      // Glidepath to the threshold, slowing to touchdown speed.
      const r = state.world.runway;
      const glideY = r.elevation + Math.max(0, p.z - r.thresholdZ) * 0.088 + 5;
      input = flyTo(state, 0, Math.max(glideY, r.elevation + 2), 60, p.z > 700 ? 50 : 44);
    }
    step(state, input, dt);
  }
  return state;
}

for (const seed of [1, 2, 3]) {
  const s = autopilotRun(seed);
  check(`autopilot seed ${seed} wins`, s.phase === 'won',
    `phase=${s.phase} rings=${s.stats.rings}/${s.world.rings.length} score=${s.score} fuel=${s.fuel.toFixed(1)} time=${s.time.toFixed(0)}s ${s.endReason}`);
}
const lvl2 = autopilotRun(1, 2);
check('autopilot level 2 wins', lvl2.phase === 'won',
  `phase=${lvl2.phase} rings=${lvl2.stats.rings}/${lvl2.world.rings.length} score=${lvl2.score} fuel=${lvl2.fuel.toFixed(1)} ${lvl2.endReason}`);

// Crash: full-throttle dive into the valley floor.
{
  const s = createGame(1, 1);
  startFlight(s);
  for (let i = 0; i < 60 * 60 && s.phase === 'flying'; i++) {
    step(s, { pitch: -1, roll: 0, throttle: 1, boost: false }, 1 / 60);
  }
  check('dive crashes', s.phase === 'crashed', s.endReason);
}

// Stall: throttle idle, nose held up -> speed decays, STALL warning, sink.
{
  const s = createGame(1, 1);
  startFlight(s);
  s.plane.throttle = 0;
  let sawStall = false;
  let minSpeed = 999;
  for (let i = 0; i < 60 * 45 && s.phase === 'flying'; i++) {
    step(s, { pitch: 1, roll: 0, throttle: -1, boost: false }, 1 / 60);
    if (warnings(s).includes('STALL')) sawStall = true;
    minSpeed = Math.min(minSpeed, s.plane.speed);
  }
  check('stall path', sawStall && minSpeed < 34, `minSpeed=${minSpeed.toFixed(1)} m/s phase=${s.phase}`);
}

// Out of fuel: engine cuts, glide ends in a crash landing off-strip.
{
  const s = createGame(1, 1);
  startFlight(s);
  s.fuel = 0.4;
  let sawFuelOut = false;
  for (let i = 0; i < 60 * 240 && s.phase === 'flying'; i++) {
    const events = step(s, { pitch: 0.08, roll: 0.25, throttle: 1, boost: true }, 1 / 60);
    if (events.includes('fuelout')) sawFuelOut = true;
  }
  check('fuel exhaustion ends flight', sawFuelOut && s.phase === 'crashed', s.endReason);
}

// Early landing without rings is a failed delivery, not a win.
{
  const s = createGame(1, 1);
  startFlight(s);
  Object.assign(s.plane, { x: 0, y: 90, z: 1050, heading: 0, speed: 46, throttle: 0.25 });
  for (let i = 0; i < 60 * 90 && s.phase === 'flying'; i++) {
    const r = s.world.runway;
    const glideY = r.elevation + Math.max(0, s.plane.z - r.thresholdZ) * 0.088 + 5;
    step(s, flyTo(s, 0, Math.max(glideY, r.elevation + 2), 60, 44), 1 / 60);
  }
  check('landing before rings fails delivery', s.phase === 'crashed' && /undelivered/.test(s.endReason), s.endReason);
}

// Determinism: same seed builds the same course; different seed differs.
{
  const a = createGame(7, 1).world.rings.map((r) => [r.x.toFixed(2), r.y.toFixed(2), r.z.toFixed(2)].join(',')).join('|');
  const b = createGame(7, 1).world.rings.map((r) => [r.x.toFixed(2), r.y.toFixed(2), r.z.toFixed(2)].join(',')).join('|');
  const c = createGame(8, 1).world.rings.map((r) => [r.x.toFixed(2), r.y.toFixed(2), r.z.toFixed(2)].join(',')).join('|');
  check('seeded course is deterministic', a === b && a !== c);
}

// Rings clear the terrain by a safe margin.
{
  const s = createGame(1, 1);
  const worst = Math.min(...s.world.rings.map((r) => r.y - s.world.heightAt(r.x, r.z)));
  check('rings clear terrain', worst >= 90, `min clearance ${worst.toFixed(0)} m`);
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PLAY-TESTS PASSED');
process.exit(failures ? 1 : 0);
