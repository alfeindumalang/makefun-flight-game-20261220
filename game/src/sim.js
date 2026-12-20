// Flight model and game rules for Terra Glide. Pure logic, no DOM and no
// rendering: the browser feeds it keyboard/mouse input each frame, and the
// Node play-test feeds it an autopilot, so both fly identical physics.
//
// Conventions: metres, seconds, radians. Heading 0 = north (-Z), heading
// grows clockwise seen from above (east is +PI/2). Pitch positive = nose up,
// roll positive = banked right.

import { createWorld } from './world.js';
import { clamp, approach, angleDelta } from './rng.js';

export const STALL_SPEED = 30;
export const MAX_SPEED = 128;

export function createGame(seed = 1, level = 1, carryScore = 0) {
  const world = createWorld(seed, level);
  const s = world.start;
  return {
    seed, level, world,
    phase: 'title', // title | flying | paused | won | crashed
    time: 0,
    plane: {
      x: s.x, y: s.y, z: s.z, heading: s.heading,
      pitch: 0, roll: 0, speed: s.speed, throttle: 0.62, vy: 0,
    },
    fuel: Math.max(66, 100 - (level - 1) * 6),
    score: carryScore,
    ringIndex: 0,
    ringSide: -1, // sign of (plane - ring) along ring normal, last frame
    streak: 0,
    message: null, // { text, sub, until }
    endReason: '',
    stats: { rings: 0, bestAccuracy: 0, topSpeed: 0, landedSpeed: 0 },
    balloons: world.balloons.map((b) => ({ ...b })),
    particles: [],
  };
}

export function startFlight(state) {
  if (state.phase === 'title' || state.phase === 'paused') state.phase = 'flying';
}

/** What the guidance arrow points at: the active ring, else the runway. */
export function currentTarget(state) {
  const ring = state.world.rings[state.ringIndex];
  if (ring) return { x: ring.x, y: ring.y, z: ring.z, kind: 'ring', ring };
  const r = state.world.runway;
  return { x: r.cx, y: r.elevation + 26, z: r.thresholdZ + 320, kind: 'runway' };
}

function say(state, text, sub = '', seconds = 2.6) {
  state.message = { text, sub, until: state.time + seconds };
}

function burst(state, x, y, z, kind, n = 42) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = 6 + Math.random() * 26;
    state.particles.push({
      x, y, z, kind,
      vx: Math.cos(a) * sp, vy: (Math.random() - 0.25) * sp, vz: Math.sin(a) * sp,
      life: 0, maxLife: 0.9 + Math.random() * 1.1,
    });
  }
}

/**
 * Advance the simulation. `input` = { pitch, roll, throttle, boost } with
 * pitch/roll in [-1, 1] (pitch +1 = climb, roll +1 = bank right) and
 * throttle a rate in [-1, 1]. Returns an array of event strings for audio.
 */
export function step(state, input, dt) {
  const events = [];
  if (state.phase !== 'flying') {
    updateParticles(state, dt);
    return events;
  }
  dt = Math.min(dt, 1 / 20);
  state.time += dt;
  const p = state.plane;
  const world = state.world;

  // --- controls -----------------------------------------------------------
  p.throttle = clamp(p.throttle + (input.throttle || 0) * dt * 0.55, 0, 1);
  const stalled = p.speed < STALL_SPEED;
  const targetRoll = clamp(input.roll || 0, -1, 1) * 1.08;
  p.roll = approach(p.roll, targetRoll, 3.4, dt);
  let targetPitch = clamp(input.pitch || 0, -1, 1) * 0.54;
  if (stalled) targetPitch = Math.min(targetPitch, -0.34); // nose drops
  p.pitch = approach(p.pitch, targetPitch, 2.7, dt);

  // --- aerodynamics (arcade, but stall / energy / bank-turns are real) ---
  const boost = input.boost && state.fuel > 0 ? 1 : 0;
  const thrust = state.fuel > 0 ? p.throttle * 15 + boost * 9 : 0;
  const drag = 0.00155 * p.speed * p.speed + Math.abs(Math.sin(p.roll)) * 1.6;
  p.speed = clamp(p.speed + (thrust - drag - Math.sin(p.pitch) * 21) * dt, 0, MAX_SPEED);
  const turnRate = (9.81 * Math.tan(p.roll)) / Math.max(p.speed, 34) * 1.6;
  p.heading += turnRate * dt;
  const lift = clamp((p.speed - 22) / 26, 0, 1);
  p.vy = Math.sin(p.pitch) * p.speed - (1 - lift) * 17;
  state.stats.topSpeed = Math.max(state.stats.topSpeed, p.speed);

  const hs = p.speed * Math.cos(p.pitch);
  const windX = world.wind ? Math.sin(state.time * 0.35) * world.wind : 0;
  p.x += (Math.sin(p.heading) * hs + windX) * dt;
  p.z += -Math.cos(p.heading) * hs * dt;
  p.y += p.vy * dt;
  if (p.y > 980) { p.y = 980; p.vy = Math.min(p.vy, 0); }

  // --- fuel ---------------------------------------------------------------
  if (state.fuel > 0) {
    state.fuel = Math.max(0, state.fuel - dt * (0.2 + p.throttle * 0.46 + boost * 0.55));
    if (state.fuel === 0) { say(state, 'OUT OF FUEL', 'Glide her in, courier'); events.push('fuelout'); }
  }

  // --- balloons drift -----------------------------------------------------
  for (const b of state.balloons) {
    b.x += b.vx * dt; b.z += b.vz * dt; b.bob += dt * 0.5;
    if (Math.abs(b.x) > 3600) b.vx *= -1;
    if (Math.abs(b.z) > 4000) b.vz *= -1;
    const d = Math.hypot(p.x - b.x, p.y - (b.y + Math.sin(b.bob) * 6), p.z - b.z);
    if (d < 27) return crash(state, events, 'You clipped a sightseeing balloon.');
  }
  for (const t of world.turbines) {
    if (Math.abs(p.x - t.x) < 15 && Math.abs(p.z - t.z) < 15 && p.y < t.y + 98 && p.y > t.y) {
      return crash(state, events, 'A wind turbine blade ended the delivery.');
    }
  }

  // --- rings --------------------------------------------------------------
  const ring = world.rings[state.ringIndex];
  if (ring) {
    const dx = p.x - ring.x, dy = p.y - ring.y, dz = p.z - ring.z;
    const along = dx * ring.nx + dz * ring.nz;
    const radial = Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - along * along));
    const side = along >= 0 ? 1 : -1;
    const crossed = state.ringSide < 0 && side > 0;
    if ((crossed && radial <= ring.radius) || Math.hypot(dx, dy, dz) < ring.radius * 0.5) {
      const accuracy = clamp(1 - radial / ring.radius, 0, 1);
      state.streak = accuracy > 0.55 ? state.streak + 1 : 0;
      const gained = Math.round(400 + accuracy * 600 + state.streak * 75);
      state.score += gained;
      state.stats.rings += 1;
      state.stats.bestAccuracy = Math.max(state.stats.bestAccuracy, accuracy);
      state.ringIndex += 1;
      state.ringSide = -1;
      burst(state, ring.x, ring.y, ring.z, 'ring');
      events.push('ring');
      if (state.ringIndex >= world.rings.length) {
        say(state, 'ALL RINGS CLEAR', 'Bring her home — land on runway 36', 3.6);
      } else {
        say(state, `RING ${state.ringIndex}/${world.rings.length}`, `+${gained}${state.streak > 1 ? ` · streak x${state.streak}` : ''}`);
      }
    } else {
      if (crossed && radial > ring.radius && radial < ring.radius * 3.2) {
        say(state, 'MISSED THE RING', 'Circle back and thread it');
        events.push('missed');
        state.streak = 0;
      }
      state.ringSide = side;
    }
  }

  // --- ground -------------------------------------------------------------
  const ground = world.heightAt(p.x, p.z);
  if (p.y <= ground + 2.4) {
    const r = world.runway;
    const onStrip = Math.abs(p.x - r.cx) <= r.width / 2 + 5 && p.z <= r.thresholdZ + 14 && p.z >= r.farZ - 30;
    const aligned = Math.abs(angleDelta(p.heading, r.heading)) < 0.46;
    const gentle = p.vy > -8 && Math.abs(p.roll) < 0.38 && p.speed < 62;
    if (onStrip && aligned && gentle) {
      p.y = ground + 2.4;
      state.stats.landedSpeed = p.speed;
      if (state.ringIndex >= world.rings.length) {
        const fuelBonus = Math.round(state.fuel * 14);
        const timeBonus = Math.max(0, Math.round((300 - state.time) * 6));
        const smoothBonus = Math.round(clamp(1 - Math.abs(p.vy) / 8, 0, 1) * 500);
        state.score += 1500 + fuelBonus + timeBonus + smoothBonus;
        state.phase = 'won';
        state.endReason = `Touchdown at ${Math.round(p.speed * 1.94)} kt · fuel bonus +${fuelBonus} · time bonus +${timeBonus} · smooth +${smoothBonus}`;
        burst(state, p.x, p.y + 8, p.z, 'confetti', 90);
        events.push('won');
      } else {
        state.phase = 'crashed';
        state.endReason = `You landed safely, but ${world.rings.length - state.ringIndex} ring(s) were still undelivered.`;
        events.push('landed-early');
      }
    } else if (ground < 4) {
      return crash(state, events, 'You ditched in the water.');
    } else if (onStrip && !aligned) {
      return crash(state, events, 'You came in sideways across the runway.');
    } else if (onStrip && p.speed >= 62) {
      return crash(state, events, 'Too fast — you ran out of runway.');
    } else if (onStrip) {
      return crash(state, events, 'You slammed her down too hard.');
    } else {
      return crash(state, events, state.fuel <= 0 ? 'Out of fuel, down in the fields.' : 'You flew into the terrain.');
    }
  }

  updateParticles(state, dt);
  return events;
}

function crash(state, events, reason) {
  const p = state.plane;
  state.phase = 'crashed';
  state.endReason = reason;
  burst(state, p.x, Math.max(p.y, state.world.heightAt(p.x, p.z) + 4), p.z, 'fire', 70);
  events.push('crash');
  return events;
}

function updateParticles(state, dt) {
  for (const pt of state.particles) {
    pt.life += dt;
    pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.z += pt.vz * dt;
    pt.vy -= (pt.kind === 'confetti' ? 7 : 2.5) * dt;
    pt.vx *= 0.985; pt.vz *= 0.985;
  }
  state.particles = state.particles.filter((pt) => pt.life < pt.maxLife);
}

/** Warnings the HUD should flash right now. */
export function warnings(state) {
  const p = state.plane;
  const out = [];
  if (state.phase !== 'flying') return out;
  if (p.speed < STALL_SPEED + 4) out.push('STALL');
  const ground = state.world.heightAt(p.x, p.z);
  if (p.y - ground < 55 && p.vy < -4) out.push('TERRAIN');
  if (state.fuel <= 12 && state.fuel > 0) out.push('LOW FUEL');
  if (state.fuel <= 0) out.push('NO FUEL');
  return out;
}
