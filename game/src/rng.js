// Deterministic randomness for Terra Glide.
//
// Everything the world needs (course layout, clouds, trees, balloons) comes
// from a seeded generator so a given ?seed= always builds the same valley,
// and the screenshot poses render identically on every machine.

/** mulberry32: tiny, fast, good enough for scenery placement. */
export function makeRng(seed) {
  let a = (seed >>> 0) || 1;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Range helper bound to an rng stream. */
export function rngRange(rng, lo, hi) {
  return lo + rng() * (hi - lo);
}

/**
 * Integer lattice hash -> [0,1). Used by the terrain value-noise so the
 * heightfield is a pure function of (x, z, seed): no stored grid, and the
 * physics can ask for ground height anywhere at any time.
 */
export function hash2(ix, iz, seed) {
  let h = Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263) + Math.imul(seed | 0, 974634211);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smooth(t) {
  return t * t * (3 - 2 * t);
}

/** Bilinear value noise at world scale `cell` metres. */
export function valueNoise(x, z, cell, seed) {
  const gx = x / cell;
  const gz = z / cell;
  const ix = Math.floor(gx);
  const iz = Math.floor(gz);
  const fx = smooth(gx - ix);
  const fz = smooth(gz - iz);
  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}

/** Fractal sum of value-noise octaves, result roughly in [0,1). */
export function fbm(x, z, baseCell, seed, octaves = 4) {
  let sum = 0;
  let amp = 0.55;
  let cell = baseCell;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x, z, cell, seed + i * 101);
    norm += amp;
    amp *= 0.5;
    cell *= 0.5;
  }
  return sum / norm;
}

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
/** Frame-rate independent exponential approach. */
export const approach = (v, target, rate, dt) => v + (target - v) * (1 - Math.exp(-rate * dt));
/** Shortest signed angle from a to b, in radians. */
export function angleDelta(a, b) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
