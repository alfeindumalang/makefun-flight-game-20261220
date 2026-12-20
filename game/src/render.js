// Canvas 2D renderer for Terra Glide: a software-projected 3D valley.
// Terrain is a heightfield mesh re-sampled around the plane every frame,
// scenery is painter-sorted billboards and simple solids, and the courier
// plane is a detailed vector sprite in chase view. No libraries, no images,
// no network — every pixel is drawn from the seeded world data.

import { clamp, lerp, approach } from './rng.js';
import { WATER_Y } from './world.js';
import { drawHud, drawScreens } from './hud.js';

const SUN = { azimuth: -0.85, elevation: 0.62 }; // fixed morning sun, NW
const FOG = [196, 224, 240];

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const cam = { heading: null, pitch: 0, roll: 0, x: 0, y: 0, z: 0 };

  function draw(state, dt) {
    const W = canvas.width;
    const H = canvas.height;
    const p = state.plane;
    const world = state.world;
    const t = state.time;

    // --- chase camera (smoothed, snaps after teleports / shot poses) ------
    if (cam.heading === null || Math.hypot(p.x - cam.x, p.z - cam.z) > 400) {
      cam.heading = p.heading; cam.pitch = p.pitch; cam.roll = p.roll;
    } else {
      let dh = p.heading - cam.heading;
      dh = Math.atan2(Math.sin(dh), Math.cos(dh));
      cam.heading += dh * (1 - Math.exp(-4.2 * dt));
      cam.pitch = approach(cam.pitch, p.pitch, 3.6, dt);
      cam.roll = approach(cam.roll, p.roll, 4.5, dt);
    }
    cam.x = p.x; cam.z = p.z;
    const ch = cam.heading;
    const cp = cam.pitch * 0.55;
    const cr = cam.roll * 0.42;
    const fwd = [Math.sin(ch) * Math.cos(cp), Math.sin(cp), -Math.cos(ch) * Math.cos(cp)];
    const right0 = [Math.cos(ch), 0, Math.sin(ch)];
    const up0 = [
      right0[1] * fwd[2] - right0[2] * fwd[1],
      right0[2] * fwd[0] - right0[0] * fwd[2],
      right0[0] * fwd[1] - right0[1] * fwd[0],
    ];
    const cosR = Math.cos(cr), sinR = Math.sin(cr);
    const right = right0.map((v, i) => v * cosR + up0[i] * sinR);
    const up = up0.map((v, i) => v * cosR - right0[i] * sinR);
    const camPos = [
      p.x - fwd[0] * 25,
      p.y - fwd[1] * 25 + 8.2,
      p.z - fwd[2] * 25,
    ];
    const focal = (H / 2) / Math.tan((62 * Math.PI) / 360);
    // On the title screen the scene shifts right so the menu panel and the
    // plane/ring both get clear space.
    const shiftX = state.phase === 'title' ? W * 0.17 : 0;
    const project = (x, y, z) => {
      const dx = x - camPos[0], dy = y - camPos[1], dz = z - camPos[2];
      const cz = dx * fwd[0] + dy * fwd[1] + dz * fwd[2];
      if (cz < 3) return null;
      const cx = dx * right[0] + dy * right[1] + dz * right[2];
      const cy = dx * up[0] + dy * up[1] + dz * up[2];
      return { x: W / 2 + shiftX + (cx / cz) * focal, y: H / 2 - (cy / cz) * focal, z: cz, s: focal / cz };
    };
    const view = { W, H, focal, project, camPos, heading: ch, roll: cr, time: t };

    drawSky(ctx, view);
    drawTerrain(ctx, state, view, ch);
    drawRunway(ctx, state, view);
    drawClouds(ctx, state, view);
    drawObjects(ctx, state, view);
    drawRings(ctx, state, view);
    drawParticles(ctx, state, view);
    drawPlaneShadow(ctx, state, view);
    drawPlane(ctx, state, view);
    drawHud(ctx, state, view);
    drawScreens(ctx, state, view);
  }

  return { draw };
}

function drawSky(ctx, view) {
  const { W, H } = view;
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#2a63c8');
  g.addColorStop(0.42, '#6fa8dc');
  g.addColorStop(0.72, '#bcdcf0');
  g.addColorStop(1, '#e8f2e4');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  // Sun disc + halo, projected from its fixed direction.
  const sd = [
    Math.sin(SUN.azimuth) * Math.cos(SUN.elevation),
    Math.sin(SUN.elevation),
    -Math.cos(SUN.azimuth) * Math.cos(SUN.elevation),
  ];
  const c = view.camPos;
  const sp = view.project(c[0] + sd[0] * 4000, c[1] + sd[1] * 4000, c[2] + sd[2] * 4000);
  if (sp) {
    const halo = ctx.createRadialGradient(sp.x, sp.y, 4, sp.x, sp.y, H * 0.42);
    halo.addColorStop(0, 'rgba(255,246,200,0.95)');
    halo.addColorStop(0.12, 'rgba(255,238,170,0.55)');
    halo.addColorStop(1, 'rgba(255,238,170,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#fff8dc';
    ctx.beginPath();
    ctx.arc(sp.x, sp.y, H * 0.032, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawTerrain(ctx, state, view, heading) {
  const world = state.world;
  const p = state.plane;
  const rows = 50;
  const cols = 62;
  const fx = Math.sin(heading), fz = -Math.cos(heading);
  const rx = Math.cos(heading), rz = Math.sin(heading);
  // Sample the mesh: exponential row spacing out to ~5.4 km.
  const grid = [];
  for (let j = 0; j <= rows; j++) {
    const dist = 46 * Math.pow(1.1005, j) - 70; // starts behind the plane: no ground gap
    const halfWidth = dist * 1.28 + 130;
    const row = [];
    for (let i = 0; i <= cols; i++) {
      const lat = (i / cols - 0.5) * 2 * halfWidth;
      const x = p.x + fx * dist + rx * lat;
      const z = p.z + fz * dist + rz * lat;
      const h = world.heightAt(x, z);
      row.push({ x, z, h, dist, pr: view.project(x, Math.max(h, WATER_Y), z) });
    }
    grid.push(row);
  }
  for (let j = rows - 1; j >= 0; j--) {
    const near = grid[j];
    const far = grid[j + 1];
    const rowDist = near[0].dist;
    const fogT = 1 - Math.exp(-rowDist / 2700);
    for (let i = 0; i < cols; i++) {
      const a = near[i], b = near[i + 1], c = far[i + 1], d = far[i];
      if (!a.pr || !b.pr || !c.pr || !d.pr) continue;
      if (a.pr.x < -80 && b.pr.x < -80 && c.pr.x < -80 && d.pr.x < -80) continue;
      if (a.pr.x > view.W + 80 && b.pr.x > view.W + 80 && c.pr.x > view.W + 80 && d.pr.x > view.W + 80) continue;
      const mx = (a.x + c.x) / 2, mz = (a.z + c.z) / 2;
      const mh = (a.h + b.h + c.h + d.h) / 4;
      const span = Math.max(18, Math.hypot(b.x - a.x, b.z - a.z));
      const slope = Math.max(Math.abs(b.h - a.h), Math.abs(d.h - a.h)) / span;
      let [r, g, bl] = world.colorAt(mx, mz, mh, slope);
      // Slope shading: faces tilted toward the sun brighten.
      const shade = clamp(1 + ((a.h - d.h) / span) * 0.55 + ((b.h - a.h) / span) * 0.3, 0.62, 1.22);
      r *= shade; g *= shade; bl *= shade;
      if (mh < WATER_Y + 0.6) {
        // Sun glitter on water.
        const gl = 0.9 + 0.18 * Math.sin(mx * 0.11 + mz * 0.07 + view.time * 1.7);
        r *= gl; g *= gl; bl *= gl;
      }
      r = lerp(r, FOG[0], fogT); g = lerp(g, FOG[1], fogT); bl = lerp(bl, FOG[2], fogT);
      ctx.fillStyle = `rgb(${r | 0},${g | 0},${bl | 0})`;
      ctx.beginPath();
      ctx.moveTo(a.pr.x, a.pr.y);
      ctx.lineTo(b.pr.x, b.pr.y);
      ctx.lineTo(c.pr.x, c.pr.y);
      ctx.lineTo(d.pr.x, d.pr.y);
      ctx.closePath();
      ctx.fill();
    }
  }
}

function poly(ctx, pts, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
  ctx.fill();
}

function drawRunway(ctx, state, view) {
  const r = state.world.runway;
  const P = view.project;
  const y = r.elevation + 0.35;
  const dist = Math.hypot(state.plane.x - r.cx, state.plane.z - r.cz);
  if (dist > 5600) return;
  const hw = r.width / 2;
  // Shoulder + asphalt in segments, so the strip still draws when part of
  // it is behind the camera (e.g. rolling out after touchdown).
  for (let z = r.thresholdZ + 16; z > r.farZ - 16; z -= 47) {
    const z2 = Math.max(z - 47, r.farZ - 16);
    const sh = [P(r.cx - hw - 9, y - 0.1, z), P(r.cx + hw + 9, y - 0.1, z),
      P(r.cx + hw + 9, y - 0.1, z2), P(r.cx - hw - 9, y - 0.1, z2)];
    if (sh.every(Boolean)) poly(ctx, sh, '#8a8f7a');
    const as = [P(r.cx - hw, y, z), P(r.cx + hw, y, z), P(r.cx + hw, y, z2), P(r.cx - hw, y, z2)];
    if (as.every(Boolean)) poly(ctx, as, '#3c4148');
  }
  const nearPt = P(r.cx, y, state.plane.z - 120);
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = Math.max(1, (nearPt ? nearPt.s : 1) * 0.7);
  for (const side of [-1, 1]) {
    for (let z = r.thresholdZ; z > r.farZ; z -= 47) {
      const a = P(r.cx + side * (hw - 2), y + 0.05, z);
      const b = P(r.cx + side * (hw - 2), y + 0.05, Math.max(z - 47, r.farZ));
      if (a && b) { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
    }
  }
  // Threshold piano keys.
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  for (let i = 0; i < 8; i++) {
    const x0 = r.cx - hw + 4 + i * ((r.width - 8) / 8);
    const quad = [P(x0, y + 0.06, r.thresholdZ - 4), P(x0 + 3.4, y + 0.06, r.thresholdZ - 4),
      P(x0 + 3.4, y + 0.06, r.thresholdZ - 34), P(x0, y + 0.06, r.thresholdZ - 34)];
    if (quad.every(Boolean)) poly(ctx, quad, 'rgba(255,255,255,0.92)');
  }
  // Centreline dashes + touchdown bars.
  for (let z = r.thresholdZ - 70; z > r.farZ + 40; z -= 62) {
    const quad = [P(r.cx - 1.1, y + 0.06, z), P(r.cx + 1.1, y + 0.06, z),
      P(r.cx + 1.1, y + 0.06, z - 32), P(r.cx - 1.1, y + 0.06, z - 32)];
    if (quad.every(Boolean)) poly(ctx, quad, 'rgba(255,255,255,0.9)');
  }
  for (const side of [-1, 1]) {
    const quad = [P(r.cx + side * 9 - 2.4, y + 0.06, r.thresholdZ - 120), P(r.cx + side * 9 + 2.4, y + 0.06, r.thresholdZ - 120),
      P(r.cx + side * 9 + 2.4, y + 0.06, r.thresholdZ - 165), P(r.cx + side * 9 - 2.4, y + 0.06, r.thresholdZ - 165)];
    if (quad.every(Boolean)) poly(ctx, quad, 'rgba(255,255,255,0.9)');
  }
  // Edge lights.
  for (let z = r.thresholdZ; z >= r.farZ; z -= 76) {
    for (const side of [-1, 1]) {
      const pt = P(r.cx + side * (hw + 4), y + 1.1, z);
      if (!pt) continue;
      ctx.fillStyle = '#ffe9a3';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, clamp(pt.s * 0.55, 1, 4.5), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // PAPI lights: white/red by glidepath, left of the threshold.
  const p = state.plane;
  const ideal = r.elevation + Math.max(0, p.z - r.thresholdZ) * 0.085;
  const dev = p.y - ideal;
  for (let i = 0; i < 4; i++) {
    const pt = P(r.cx - hw - 14 - i * 7, y + 1.4, r.thresholdZ - 90);
    if (!pt) continue;
    ctx.fillStyle = dev > (1.5 - i) * 9 ? '#ffffff' : '#ff3b30';
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, clamp(pt.s * 0.8, 1.2, 6), 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawClouds(ctx, state, view) {
  const p = state.plane;
  const list = state.world.clouds
    .map((c) => ({ c, d: Math.hypot(c.x - p.x, c.z - p.z) }))
    .filter((e) => e.d < 6500)
    .sort((a, b) => b.d - a.d);
  for (const { c } of list) {
    const base = view.project(c.x, c.y, c.z);
    if (!base) continue;
    const w = c.s * base.s;
    if (w < 30 || base.x < -w || base.x > view.W + w) continue;
    const hgt = w * 0.3;
    for (let i = 0; i < c.puffs; i++) {
      const f = i / Math.max(1, c.puffs - 1) - 0.5;
      const px = base.x + f * w * 0.92;
      const py = base.y + Math.sin(c.seed + i * 2.3) * hgt * 0.32;
      const rad = hgt * (0.75 - Math.abs(f) * 0.55) * (0.85 + 0.3 * Math.sin(c.seed * 3 + i));
      const grad = ctx.createRadialGradient(px, py - rad * 0.35, rad * 0.15, px, py, rad);
      grad.addColorStop(0, 'rgba(255,255,255,0.96)');
      grad.addColorStop(0.72, 'rgba(244,249,255,0.88)');
      grad.addColorStop(1, 'rgba(214,230,244,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(px, py, rad * 1.5, rad, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawObjects(ctx, state, view) {
  const world = state.world;
  const p = state.plane;
  const items = [];
  for (const tr of world.trees) {
    const d = Math.hypot(tr.x - p.x, tr.z - p.z);
    if (d < 2400) items.push({ kind: 'tree', o: tr, d });
  }
  for (const hs of world.houses) {
    const d = Math.hypot(hs.x - p.x, hs.z - p.z);
    if (d < 3400) items.push({ kind: 'house', o: hs, d });
  }
  for (const tu of world.turbines) {
    const d = Math.hypot(tu.x - p.x, tu.z - p.z);
    if (d < 4200) items.push({ kind: 'turbine', o: tu, d });
  }
  const lh = world.lighthouse;
  const dlh = Math.hypot(lh.x - p.x, lh.z - p.z);
  if (dlh < 4600) items.push({ kind: 'lighthouse', o: lh, d: dlh });
  for (const b of state.balloons) {
    const d = Math.hypot(b.x - p.x, b.z - p.z);
    if (d < 4200) items.push({ kind: 'balloon', o: b, d });
  }
  items.sort((a, b) => b.d - a.d);
  for (const it of items) {
    if (it.kind === 'tree') drawTree(ctx, view, it.o);
    else if (it.kind === 'house') drawHouse(ctx, view, it.o);
    else if (it.kind === 'turbine') drawTurbine(ctx, view, it.o);
    else if (it.kind === 'lighthouse') drawLighthouse(ctx, view, it.o);
    else drawBalloon(ctx, view, it.o);
  }
}

function drawTree(ctx, view, tr) {
  const base = view.project(tr.x, tr.y, tr.z);
  if (!base || base.x < -30 || base.x > view.W + 30) return;
  const hgt = 15 * tr.s * base.s;
  if (hgt < 2.5) return;
  const w = hgt * 0.34;
  ctx.strokeStyle = '#5d4630';
  ctx.lineWidth = Math.max(1, hgt * 0.05);
  ctx.beginPath();
  ctx.moveTo(base.x, base.y);
  ctx.lineTo(base.x, base.y - hgt * 0.32);
  ctx.stroke();
  const greens = tr.hue < 0.5 ? ['#2e6b34', '#3c8543'] : ['#3f7d2e', '#579c3c'];
  for (let i = 0; i < 2; i++) {
    const yBase = base.y - hgt * (0.22 + i * 0.3);
    const yTop = base.y - hgt * (0.68 + i * 0.32);
    const ww = w * (1 - i * 0.34);
    ctx.fillStyle = greens[i];
    ctx.beginPath();
    ctx.moveTo(base.x - ww, yBase);
    ctx.lineTo(base.x, yTop);
    ctx.lineTo(base.x + ww, yBase);
    ctx.closePath();
    ctx.fill();
  }
}

function drawHouse(ctx, view, hs) {
  const cos = Math.cos(hs.rot), sin = Math.sin(hs.rot);
  const corner = (lx, ly, lz) => view.project(
    hs.x + lx * cos - lz * sin, hs.y + ly, hs.z + lx * sin + lz * cos);
  const hw = hs.w / 2, hd = hs.d / 2;
  const b = [corner(-hw, 0, -hd), corner(hw, 0, -hd), corner(hw, 0, hd), corner(-hw, 0, hd)];
  const t = [corner(-hw, hs.h, -hd), corner(hw, hs.h, -hd), corner(hw, hs.h, hd), corner(-hw, hs.h, hd)];
  if (b.some((c) => !c) || t.some((c) => !c)) return;
  if (b[0].x < -120 || b[0].x > view.W + 120) return;
  const walls = ['#e8dcc4', '#dfc9a8', '#e5e0d2', '#d9b48f'];
  const roofs = ['#b5523c', '#8c4a3a', '#6e7b8a', '#a85f35'];
  const wall = walls[Math.floor(hs.tone * 4) % 4];
  const roof = roofs[Math.floor(hs.tone * 7) % 4];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    poly(ctx, [b[i], b[j], t[j], t[i]], i % 2 ? wall : shade(wall, 0.82));
  }
  const ridgeY = hs.h + hs.w * 0.26;
  const r1 = corner(0, ridgeY, -hd - 1.5);
  const r2 = corner(0, ridgeY, hd + 1.5);
  if (r1 && r2) {
    poly(ctx, [t[0], r1, r2, t[3]], shade(roof, 0.85));
    poly(ctx, [t[1], t[2], r2, r1], roof);
  }
  // Lit windows when close.
  if (b[0].s > 1.1) {
    ctx.fillStyle = 'rgba(255,214,120,0.9)';
    const win = corner(hw * 0.4, hs.h * 0.55, hd + 0.2);
    if (win) ctx.fillRect(win.x - 2, win.y - 2.5, 4, 5);
  }
}

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const r = clamp(((n >> 16) & 255) * f, 0, 255) | 0;
  const g = clamp(((n >> 8) & 255) * f, 0, 255) | 0;
  const b = clamp((n & 255) * f, 0, 255) | 0;
  return `rgb(${r},${g},${b})`;
}

function drawTurbine(ctx, view, tu) {
  const base = view.project(tu.x, tu.y, tu.z);
  const hub = view.project(tu.x, tu.y + 62, tu.z);
  if (!base || !hub) return;
  ctx.strokeStyle = '#eef2f4';
  ctx.lineWidth = clamp(base.s * 1.6, 1, 7);
  ctx.beginPath();
  ctx.moveTo(base.x, base.y);
  ctx.lineTo(hub.x, hub.y);
  ctx.stroke();
  const blade = 34 * hub.s;
  ctx.lineWidth = clamp(base.s * 1.1, 1, 5);
  const ang = view.time * 1.15 + tu.phase;
  for (let i = 0; i < 3; i++) {
    const a = ang + (i * Math.PI * 2) / 3;
    ctx.beginPath();
    ctx.moveTo(hub.x, hub.y);
    ctx.lineTo(hub.x + Math.cos(a) * blade, hub.y + Math.sin(a) * blade);
    ctx.stroke();
  }
  ctx.fillStyle = '#dfe6ea';
  ctx.beginPath();
  ctx.arc(hub.x, hub.y, clamp(hub.s * 2.2, 1.5, 8), 0, Math.PI * 2);
  ctx.fill();
}

function drawLighthouse(ctx, view, lh) {
  const base = view.project(lh.x, lh.y, lh.z);
  const top = view.project(lh.x, lh.y + 46, lh.z);
  if (!base || !top) return;
  const wBase = 7 * base.s, wTop = 4.4 * top.s;
  for (let i = 0; i < 4; i++) {
    const f0 = i / 4, f1 = (i + 1) / 4;
    const y0 = lerp(base.y, top.y, f0), y1 = lerp(base.y, top.y, f1);
    const w0 = lerp(wBase, wTop, f0), w1 = lerp(wBase, wTop, f1);
    const cx0 = lerp(base.x, top.x, f0), cx1 = lerp(base.x, top.x, f1);
    poly(ctx, [
      { x: cx0 - w0, y: y0 }, { x: cx0 + w0, y: y0 },
      { x: cx1 + w1, y: y1 }, { x: cx1 - w1, y: y1 },
    ], i % 2 ? '#e8e4da' : '#c8402e');
  }
  const lamp = view.project(lh.x, lh.y + 50, lh.z);
  if (lamp) {
    const glow = ctx.createRadialGradient(lamp.x, lamp.y, 1, lamp.x, lamp.y, 26 * lamp.s + 8);
    glow.addColorStop(0, 'rgba(255,240,180,0.95)');
    glow.addColorStop(1, 'rgba(255,240,180,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(lamp.x, lamp.y, 26 * lamp.s + 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#333a42';
    ctx.fillRect(lamp.x - wTop * 0.8, lamp.y - wTop * 0.7, wTop * 1.6, wTop * 1.1);
  }
}

function drawBalloon(ctx, view, b) {
  const y = b.y + Math.sin(b.bob) * 6;
  const c = view.project(b.x, y, b.z);
  if (!c) return;
  const R = 15 * c.s;
  if (R < 3) return;
  const palettes = [['#e2483d', '#f6c453'], ['#2e7fc2', '#f2f2f2'], ['#7b4fa6', '#f28bb4'], ['#2fa36b', '#f6e27a']];
  const [c1, c2] = palettes[Math.floor(b.tone * 4) % 4];
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(c.x, c.y, R * 0.92, R * 1.08, 0, 0, Math.PI * 2);
  ctx.clip();
  for (let i = -3; i <= 3; i++) {
    ctx.fillStyle = i % 2 ? c1 : c2;
    ctx.fillRect(c.x + i * R * 0.3 - R * 0.15, c.y - R * 1.15, R * 0.3, R * 2.3);
  }
  const sh = ctx.createLinearGradient(c.x - R, 0, c.x + R, 0);
  sh.addColorStop(0, 'rgba(0,0,40,0.28)');
  sh.addColorStop(0.45, 'rgba(255,255,255,0.16)');
  sh.addColorStop(1, 'rgba(0,0,40,0.34)');
  ctx.fillStyle = sh;
  ctx.fillRect(c.x - R, c.y - R * 1.15, R * 2, R * 2.3);
  ctx.restore();
  ctx.strokeStyle = 'rgba(60,44,30,0.85)';
  ctx.lineWidth = Math.max(1, R * 0.045);
  for (const s of [-0.45, 0.45]) {
    ctx.beginPath();
    ctx.moveTo(c.x + s * R, c.y + R * 0.92);
    ctx.lineTo(c.x + s * R * 0.55, c.y + R * 1.42);
    ctx.stroke();
  }
  ctx.fillStyle = '#8a613c';
  ctx.fillRect(c.x - R * 0.34, c.y + R * 1.42, R * 0.68, R * 0.5);
}

function drawRings(ctx, state, view) {
  const rings = state.world.rings;
  const order = rings.map((r, i) => ({ r, i, d: Math.hypot(r.x - state.plane.x, r.z - state.plane.z) }))
    .sort((a, b) => b.d - a.d);
  for (const { r, i } of order) {
    const done = i < state.ringIndex;
    const active = i === state.ringIndex;
    const ux = r.nz, uz = -r.nx; // horizontal axis of the ring plane
    const pulse = active ? 1 + Math.sin(view.time * 3.4) * 0.025 : 1;
    const pts = [];
    let ok = true;
    for (let k = 0; k <= 40; k++) {
      const a = (k / 40) * Math.PI * 2;
      const px = r.x + ux * Math.cos(a) * r.radius * pulse;
      const py = r.y + Math.sin(a) * r.radius * pulse;
      const pz = r.z + uz * Math.cos(a) * r.radius * pulse;
      const pr = view.project(px, py, pz);
      if (!pr) { ok = false; break; }
      pts.push(pr);
    }
    if (!ok) continue;
    const center = view.project(r.x, r.y, r.z);
    if (!center) continue;
    const width = clamp(r.radius * center.s * 0.09, 1.6, 15);
    if (active) {
      // Light pillar to the ground so the target reads from far away.
      const ground = view.project(r.x, state.world.heightAt(r.x, r.z), r.z);
      if (ground) {
        const grad = ctx.createLinearGradient(0, center.y, 0, ground.y);
        grad.addColorStop(0, 'rgba(255,205,60,0.35)');
        grad.addColorStop(1, 'rgba(255,205,60,0)');
        ctx.strokeStyle = grad;
        ctx.lineWidth = clamp(width * 2.6, 3, 34);
        ctx.beginPath();
        ctx.moveTo(center.x, center.y);
        ctx.lineTo(ground.x, ground.y);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(255,205,60,0.10)';
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (const pt of pts) ctx.lineTo(pt.x, pt.y);
      ctx.closePath();
      ctx.fill();
    }
    const passes = active
      ? [[width * 3.1, 'rgba(255,170,30,0.28)'], [width * 1.7, 'rgba(255,205,60,0.75)'], [width, '#ffe9a3']]
      : done
        ? [[width, 'rgba(90,220,140,0.4)']]
        : [[width * 1.5, 'rgba(70,190,230,0.30)'], [width * 0.8, 'rgba(150,225,250,0.85)']];
    for (const [w, style] of passes) {
      ctx.strokeStyle = style;
      ctx.lineWidth = w;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (const pt of pts) ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
    }
    if (active && center.s > 0.12) {
      // Chevrons on the rim pointing inward.
      ctx.fillStyle = '#fff3c4';
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI * 2 + view.time * 0.7;
        const px = r.x + ux * Math.cos(a) * r.radius * 0.86;
        const py = r.y + Math.sin(a) * r.radius * 0.86;
        const pz = r.z + uz * Math.cos(a) * r.radius * 0.86;
        const pr = view.project(px, py, pz);
        if (!pr) continue;
        const s = clamp(4.4 * pr.s, 3, 17);
        const ang = Math.atan2(center.y - pr.y, center.x - pr.x);
        ctx.save();
        ctx.translate(pr.x, pr.y);
        ctx.rotate(ang);
        ctx.beginPath();
        ctx.moveTo(s, 0); ctx.lineTo(-s * 0.7, -s * 0.62); ctx.lineTo(-s * 0.7, s * 0.62);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }
  }
}

function drawParticles(ctx, state, view) {
  for (const pt of state.particles) {
    const pr = view.project(pt.x, pt.y, pt.z);
    if (!pr) continue;
    const f = 1 - pt.life / pt.maxLife;
    const colors = {
      ring: `rgba(255,214,80,${0.9 * f})`,
      confetti: `hsla(${(pt.x * 37 + pt.z * 17) % 360},85%,62%,${f})`,
      fire: pt.life < 0.35 ? `rgba(255,${140 + (f * 90) | 0},40,${0.95 * f})` : `rgba(70,66,64,${0.55 * f})`,
    };
    ctx.fillStyle = colors[pt.kind] || colors.ring;
    const worldR = pt.kind === 'fire' ? 1.7 : pt.kind === 'confetti' ? 0.42 : 0.6;
    ctx.beginPath();
    ctx.arc(pr.x, pr.y, clamp(worldR * pr.s * (1.7 - f), 1, 15), 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawPlaneShadow(ctx, state, view) {
  const p = state.plane;
  const ground = Math.max(state.world.heightAt(p.x, p.z), WATER_Y);
  const pr = view.project(p.x, ground + 0.6, p.z);
  if (!pr) return;
  const alt = p.y - ground;
  const alpha = clamp(0.34 - alt / 1000, 0.04, 0.34);
  const w = 7.6 * pr.s * (1 + alt / 850);
  ctx.fillStyle = `rgba(10,26,18,${alpha})`;
  ctx.beginPath();
  ctx.ellipse(pr.x, pr.y, w, w * 0.3, 0, 0, Math.PI * 2);
  ctx.fill();
}

/** The courier plane: detailed rear three-quarter vector sprite. */
function drawPlane(ctx, state, view) {
  const p = state.plane;
  const pr = view.project(p.x, p.y, p.z);
  if (!pr) return;
  const u = view.H / 720; // sprite unit
  const bob = Math.sin(view.time * 7.3) * 1.6 * u;
  ctx.save();
  ctx.translate(pr.x, pr.y + bob);
  ctx.rotate(clamp(p.roll - view.roll, -1.2, 1.2));
  const squash = 1 - Math.abs(Math.sin(p.roll)) * 0.16;
  ctx.scale(squash, 1);
  const s = u * 1.18;

  // Propeller disc at the nose (top of sprite).
  const propY = -118 * s;
  ctx.fillStyle = 'rgba(30,36,44,0.20)';
  ctx.beginPath();
  ctx.ellipse(0, propY, 66 * s, 13 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(30,36,44,0.35)';
  ctx.lineWidth = 2 * s;
  ctx.beginPath();
  ctx.ellipse(0, propY, 66 * s, 13 * s, 0, 0, Math.PI * 2);
  ctx.stroke();
  const bladeA = view.time * 46;
  ctx.strokeStyle = 'rgba(24,28,34,0.75)';
  ctx.lineWidth = 5 * s;
  ctx.lineCap = 'round';
  for (let i = 0; i < 3; i++) {
    const a = bladeA + (i * Math.PI * 2) / 3;
    ctx.beginPath();
    ctx.moveTo(0, propY);
    ctx.lineTo(Math.cos(a) * 62 * s, propY + Math.sin(a) * 12 * s);
    ctx.stroke();
  }

  // Main wing (behind fuselage), teal with orange tips.
  const wingGrad = ctx.createLinearGradient(-150 * s, 0, 150 * s, 0);
  wingGrad.addColorStop(0, '#0f6f7a');
  wingGrad.addColorStop(0.5, '#17a2b0');
  wingGrad.addColorStop(1, '#0f6f7a');
  ctx.fillStyle = wingGrad;
  ctx.beginPath();
  ctx.moveTo(-152 * s, 26 * s);
  ctx.quadraticCurveTo(-80 * s, -2 * s, -24 * s, -6 * s);
  ctx.lineTo(24 * s, -6 * s);
  ctx.quadraticCurveTo(80 * s, -2 * s, 152 * s, 26 * s);
  ctx.lineTo(146 * s, 44 * s);
  ctx.quadraticCurveTo(70 * s, 30 * s, 0, 30 * s);
  ctx.quadraticCurveTo(-70 * s, 30 * s, -146 * s, 44 * s);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#f2762e';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(side * 152 * s, 26 * s);
    ctx.lineTo(side * 122 * s, 17 * s);
    ctx.lineTo(side * 118 * s, 37 * s);
    ctx.lineTo(side * 146 * s, 44 * s);
    ctx.closePath();
    ctx.fill();
    // Wingtip light.
    ctx.fillStyle = side < 0 ? '#ff4040' : '#3dff7a';
    ctx.beginPath();
    ctx.arc(side * 150 * s, 30 * s, 4.4 * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f2762e';
  }
  // Aileron hinge lines.
  ctx.strokeStyle = 'rgba(6,60,68,0.55)';
  ctx.lineWidth = 2 * s;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(side * 52 * s, 24 * s);
    ctx.quadraticCurveTo(side * 100 * s, 28 * s, side * 140 * s, 40 * s);
    ctx.stroke();
  }

  // Tailplane.
  ctx.fillStyle = '#12808d';
  ctx.beginPath();
  ctx.moveTo(-62 * s, 108 * s);
  ctx.quadraticCurveTo(0, 92 * s, 62 * s, 108 * s);
  ctx.lineTo(56 * s, 122 * s);
  ctx.quadraticCurveTo(0, 110 * s, -56 * s, 122 * s);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#f2762e';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(side * 62 * s, 108 * s);
    ctx.lineTo(side * 44 * s, 102 * s);
    ctx.lineTo(side * 42 * s, 116 * s);
    ctx.lineTo(side * 56 * s, 122 * s);
    ctx.closePath();
    ctx.fill();
  }

  // Fuselage.
  const bodyGrad = ctx.createLinearGradient(-30 * s, 0, 30 * s, 0);
  bodyGrad.addColorStop(0, '#d8dde2');
  bodyGrad.addColorStop(0.42, '#ffffff');
  bodyGrad.addColorStop(1, '#b9c2cb');
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.moveTo(0, -122 * s);
  ctx.quadraticCurveTo(24 * s, -104 * s, 27 * s, -58 * s);
  ctx.quadraticCurveTo(29 * s, 6 * s, 20 * s, 66 * s);
  ctx.quadraticCurveTo(14 * s, 104 * s, 7 * s, 124 * s);
  ctx.lineTo(-7 * s, 124 * s);
  ctx.quadraticCurveTo(-14 * s, 104 * s, -20 * s, 66 * s);
  ctx.quadraticCurveTo(-29 * s, 6 * s, -27 * s, -58 * s);
  ctx.quadraticCurveTo(-24 * s, -104 * s, 0, -122 * s);
  ctx.closePath();
  ctx.fill();
  // Livery stripes down the spine.
  ctx.fillStyle = '#f2762e';
  ctx.beginPath();
  ctx.moveTo(-9 * s, -96 * s);
  ctx.quadraticCurveTo(0, -104 * s, 9 * s, -96 * s);
  ctx.lineTo(6 * s, 118 * s);
  ctx.lineTo(-6 * s, 118 * s);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#17a2b0';
  ctx.fillRect(-13 * s, -70 * s, 4.6 * s, 168 * s);
  ctx.fillRect(8.4 * s, -70 * s, 4.6 * s, 168 * s);

  // Engine cowling + spinner.
  ctx.fillStyle = '#2b3540';
  ctx.beginPath();
  ctx.ellipse(0, -108 * s, 19 * s, 17 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f2762e';
  ctx.beginPath();
  ctx.ellipse(0, -118 * s, 7.5 * s, 9 * s, 0, 0, Math.PI * 2);
  ctx.fill();

  // Canopy glass with sky reflection.
  const glass = ctx.createLinearGradient(0, -84 * s, 0, -18 * s);
  glass.addColorStop(0, '#bfe6f7');
  glass.addColorStop(0.45, '#4d94c4');
  glass.addColorStop(1, '#1d4e73');
  ctx.fillStyle = glass;
  ctx.beginPath();
  ctx.moveTo(0, -86 * s);
  ctx.quadraticCurveTo(17 * s, -76 * s, 18 * s, -46 * s);
  ctx.quadraticCurveTo(17 * s, -24 * s, 0, -16 * s);
  ctx.quadraticCurveTo(-17 * s, -24 * s, -18 * s, -46 * s);
  ctx.quadraticCurveTo(-17 * s, -76 * s, 0, -86 * s);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.beginPath();
  ctx.ellipse(-6.5 * s, -62 * s, 4.6 * s, 13 * s, 0.22, 0, Math.PI * 2);
  ctx.fill();
  // Pilot helmet dot.
  ctx.fillStyle = '#f2f2f2';
  ctx.beginPath();
  ctx.arc(0, -40 * s, 6.4 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f2762e';
  ctx.beginPath();
  ctx.arc(0, -42 * s, 6.4 * s, Math.PI, Math.PI * 2);
  ctx.fill();

  // Vertical fin (seen edge-on from behind, with rudder stripe).
  ctx.fillStyle = '#12808d';
  ctx.beginPath();
  ctx.moveTo(-3.4 * s, 70 * s);
  ctx.quadraticCurveTo(-2 * s, 34 * s, 2.6 * s, 30 * s);
  ctx.quadraticCurveTo(6 * s, 62 * s, 5.4 * s, 104 * s);
  ctx.lineTo(3 * s, 124 * s);
  ctx.lineTo(-3.4 * s, 124 * s);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#ffd23e';
  ctx.fillRect(-1.2 * s, 44 * s, 3.6 * s, 26 * s);

  // Wheel spats.
  ctx.fillStyle = '#2b3540';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(side * 34 * s, 52 * s, 8 * s, 15 * s, side * 0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f2762e';
    ctx.beginPath();
    ctx.ellipse(side * 34 * s, 46 * s, 8 * s, 8 * s, side * 0.1, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2b3540';
  }
  ctx.restore();
}
