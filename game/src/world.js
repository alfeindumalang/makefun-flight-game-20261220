// The valley of Terra Glide: a seeded heightfield with rice terraces, a
// river, a volcano, a coastal town and one runway, plus the ring course
// that threads through it. Pure data + math, no DOM, so the Node play-test
// can fly the exact same world the browser renders.

import { makeRng, rngRange, fbm, valueNoise, hash2, clamp, lerp } from './rng.js';

export const WATER_Y = 2.5;

// Runway 36: threshold at the south end, landing roll toward -Z (north).
export const RUNWAY = {
  cx: 0, cz: 0, length: 760, width: 48, heading: 0, // heading 0 = north = -Z
  thresholdZ: 380, farZ: -380, elevation: 14,
};

const VOLCANO = { x: -2750, z: -3350, radius: 2300, peak: 840 };

/** River centreline x for a given z (it wanders down the west side). */
export function riverX(z) {
  return -980 + 470 * Math.sin(z * 0.00042 + 1.15) + 160 * Math.sin(z * 0.0011);
}

function smoothstep(a, b, v) {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Build the world for a seed and level. `heightAt` / `colorAt` are closures
 * over the seed so physics and rendering share one heightfield.
 */
export function createWorld(seed, level = 1) {
  const rng = makeRng(seed * 7919 + level * 104729);

  function heightAt(x, z) {
    // Rolling green hills.
    let h = 26 + (fbm(x, z, 1050, seed, 4) - 0.42) * 300;
    // Ridged highlands to the west and north.
    const ridge = Math.pow(1 - Math.abs(2 * fbm(x + 4000, z - 2000, 1500, seed + 7, 3) - 1), 2);
    const westness = smoothstep(-700, -2600, x) + smoothstep(-1600, -3400, z) * 0.7;
    h += ridge * 300 * clamp(westness, 0, 1.15);
    // The volcano cone, with a shallow crater bowl.
    const dv = Math.hypot(x - VOLCANO.x, z - VOLCANO.z);
    if (dv < VOLCANO.radius) {
      const t = 1 - dv / VOLCANO.radius;
      h = Math.max(h, VOLCANO.peak * Math.pow(t, 1.55) + 30 * t);
      if (dv < 260) h -= 55 * (1 - dv / 260);
    }
    // Coast: the land falls away into the sea to the east.
    h = lerp(h, -34, smoothstep(1250, 2500, x));
    // Southern plain where the courier route begins.
    h = lerp(h, 30 + 26 * fbm(x, z, 700, seed + 3, 3), smoothstep(1500, 2800, z) * 0.75);
    // River carve.
    const dr = Math.abs(x - riverX(z));
    if (dr < 340) {
      const carve = Math.exp(-(dr / 105) * (dr / 105));
      h = lerp(h, 4.5, carve * 0.92);
    }
    // Airfield + town plateau: flat enough to land and build on.
    const da = Math.hypot((x - 260) / 1250, z / 1050);
    if (da < 1.25) h = lerp(RUNWAY.elevation + 3 * fbm(x, z, 500, seed + 5, 2), h, smoothstep(0.55, 1.25, da));
    // Keep the strip itself perfectly flat.
    const strip = Math.max(Math.abs(x - RUNWAY.cx) / (RUNWAY.width * 2.6), Math.abs(z - RUNWAY.cz) / (RUNWAY.length * 0.72));
    if (strip < 1.6) h = lerp(RUNWAY.elevation, h, smoothstep(0.75, 1.6, strip));
    return h;
  }

  /** Terrain colour as [r,g,b] 0-255, before fog and slope shading. */
  function colorAt(x, z, h, slope) {
    if (h < WATER_Y + 0.6) {
      // Sea / river water, lighter at the shore.
      const t = clamp((h + 26) / 30, 0, 1);
      return [lerp(16, 52, t), lerp(84, 150, t), lerp(138, 196, t)];
    }
    if (h < 9 && slope < 0.5) return [226, 205, 150]; // sand
    const patch = valueNoise(x, z, 260, seed + 11);
    const moist = valueNoise(x, z, 620, seed + 13);
    // Patchwork fields around the town and airfield.
    const nearTown = Math.hypot((x - 350) / 1150, z / 950) < 1;
    if (nearTown && h < 60 && slope < 0.35) {
      const cell = hash2(Math.floor(x / 150), Math.floor(z / 150), seed + 17);
      if (cell < 0.34) return [122, 174, 76];
      if (cell < 0.58) return [184, 194, 94];
      if (cell < 0.8) return [88, 160, 78];
      return [202, 180, 112];
    }
    // Rice terraces: banded greens following the contour lines.
    if (h < 175 && slope < 0.85 && moist > 0.34) {
      const band = Math.floor(h / 8) % 2 === 0;
      const g = band ? [86, 178, 84] : [116, 198, 92];
      const wet = patch > 0.72; // flooded paddies mirror the sky
      return wet ? [110, 190, 168] : g;
    }
    if (h > 640) return [240, 244, 248]; // snow cap
    if (h > 400 || slope > 1.15) {
      const t = clamp((h - 400) / 260, 0, 1);
      return [lerp(112, 150, t), lerp(104, 146, t), lerp(98, 150, t)];
    }
    // Forest and grassland.
    const t = clamp(patch, 0, 1);
    return [lerp(46, 96, t), lerp(118, 168, t), lerp(58, 82, t)];
  }

  // ---- Ring course -------------------------------------------------------
  // Hand-authored circuit (south plain -> river -> volcano foothills ->
  // north turn -> coast -> town -> downwind -> final), jittered by seed.
  // Each ring faces along the course direction so you fly through it.
  const baseCourse = [
    [0, 235, 1750],
    [-540, 265, 980],
    [-1180, 330, 260],
    [-1560, 440, -640],
    [-980, 395, -1420],
    [180, 345, -1780],
    [1180, 295, -1220],
    [980, 240, -140],
  ];
  const extra = Math.min(4, (level - 1) * 2);
  const points = [];
  let inserted = 0;
  for (let i = 0; i < baseCourse.length; i++) {
    points.push(baseCourse[i]);
    if (inserted < extra && i < baseCourse.length - 1) {
      const a = baseCourse[i];
      const b = baseCourse[i + 1];
      if (Math.hypot(b[0] - a[0], b[2] - a[2]) > 950) {
        points.push([(a[0] + b[0]) / 2 + rngRange(rng, -140, 140), (a[1] + b[1]) / 2 + 24, (a[2] + b[2]) / 2]);
        inserted++;
      }
    }
  }
  const ringRadius = Math.max(30, 44 - (level - 1) * 4);
  const rings = points.map((p, i) => {
    const prev = i === 0 ? [0, 235, 2650] : points[i - 1];
    const next = i === points.length - 1 ? [520, 215, 880] : points[i + 1];
    let dx = next[0] - prev[0];
    let dz = next[2] - prev[2];
    const len = Math.hypot(dx, dz) || 1;
    dx /= len; dz /= len;
    return {
      x: p[0] + (i === 0 ? 0 : rngRange(rng, -46, 46)),
      y: Math.max(p[1] + rngRange(rng, -14, 14), 0), // raised below if terrain is close
      z: p[2] + (i === 0 ? 0 : rngRange(rng, -46, 46)),
      nx: dx, nz: dz, radius: ringRadius, index: i,
    };
  });
  for (const r of rings) {
    const ground = heightAt(r.x, r.z);
    if (r.y < ground + 95) r.y = ground + 95;
  }

  // ---- Scenery -----------------------------------------------------------
  const trees = [];
  for (let i = 0; i < 2600 && trees.length < 900; i++) {
    const x = rngRange(rng, -3400, 2100);
    const z = rngRange(rng, -3600, 3400);
    const h = heightAt(x, z);
    if (h < 10 || h > 330) continue;
    if (Math.abs(x) < 190 && Math.abs(z) < 620) continue; // keep the strip clear
    if (Math.hypot((x - 560) / 620, (z - 60) / 560) < 1) continue; // town
    if (Math.abs(x - riverX(z)) < 70) continue;
    trees.push({ x, z, y: h, s: rngRange(rng, 0.75, 1.5), hue: rng() });
  }

  const houses = [];
  for (let i = 0; i < 130; i++) {
    const x = 330 + rngRange(rng, 0, 780);
    const z = rngRange(rng, -480, 620);
    if (Math.abs(x) < 150) continue;
    houses.push({
      x, z, y: heightAt(x, z),
      w: rngRange(rng, 20, 38), d: rngRange(rng, 18, 32), h: rngRange(rng, 12, 30),
      rot: (rng() < 0.5 ? 0 : Math.PI / 2) + rngRange(rng, -0.12, 0.12),
      tone: rng(),
    });
  }
  // A lighthouse on the point east of town.
  const lighthouse = { x: 1420, z: 420, y: Math.max(6, heightAt(1420, 420)) };

  const turbines = [];
  for (let i = 0; i < 7; i++) {
    const x = -2050 + i * 190 + rngRange(rng, -40, 40);
    const z = -260 - i * 150 + rngRange(rng, -50, 50);
    turbines.push({ x, z, y: heightAt(x, z), phase: rng() * Math.PI * 2 });
  }

  const clouds = [];
  for (let i = 0; i < 46; i++) {
    clouds.push({
      x: rngRange(rng, -4200, 4200), y: rngRange(rng, 520, 860), z: rngRange(rng, -4600, 4200),
      s: rngRange(rng, 130, 340), puffs: 4 + Math.floor(rng() * 4), seed: rng() * 1000,
    });
  }

  // Hot-air balloons: slow drifting obstacles near the course.
  const balloonCount = 3 + Math.min(4, level);
  const balloons = [];
  for (let i = 0; i < balloonCount; i++) {
    const near = rings[Math.floor(rng() * rings.length)];
    balloons.push({
      x: near.x + rngRange(rng, -420, 420), y: near.y + rngRange(rng, -30, 90),
      z: near.z + rngRange(rng, -420, 420),
      vx: rngRange(rng, -3.2, 3.2), vz: rngRange(rng, -3.2, 3.2),
      tone: rng(), bob: rng() * Math.PI * 2,
    });
  }

  return {
    seed, level, rings, trees, houses, turbines, clouds, balloons, lighthouse,
    runway: RUNWAY,
    start: { x: 0, y: 245, z: 2680, heading: 0, speed: 62 },
    heightAt, colorAt,
    wind: level <= 1 ? 0 : Math.min(9, 2.5 + level * 1.6),
  };
}
