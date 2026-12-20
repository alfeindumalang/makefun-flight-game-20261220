// Glass-cockpit HUD and menu screens for Terra Glide, drawn on the same
// canvas as the world so screenshots show exactly what the pilot sees:
// compass tape, speed / altitude tapes, artificial horizon, fuel and
// throttle bars, target marker, course minimap, and the title / pause /
// end screens over the live valley.

import { clamp, lerp } from './rng.js';
import { currentTarget, warnings } from './sim.js';

const FONT = '"Terra Sans", "DejaVu Sans", system-ui, sans-serif';
const PANEL = 'rgba(7,22,38,0.58)';
const INK = '#eaf6ff';
const CYAN = '#7fe3ff';
const GOLD = '#ffd23e';

function panel(ctx, x, y, w, h, r = 12) {
  ctx.fillStyle = PANEL;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
  ctx.strokeStyle = 'rgba(127,227,255,0.35)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
}

function text(ctx, str, x, y, size, color = INK, align = 'left', weight = 700) {
  ctx.fillStyle = color;
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
}

export function drawHud(ctx, state, view) {
  if (state.phase === 'title') {
    drawInstruments(ctx, state, view, true); // compass + tapes only; menu owns the left
    return;
  }
  drawInstruments(ctx, state, view, false);
  drawTargetMarker(ctx, state, view);
  drawMinimap(ctx, state, view);
  drawMessage(ctx, state, view);
  drawWarnings(ctx, state, view);
}

function drawInstruments(ctx, state, view, dim) {
  const { W, H } = view;
  const u = H / 720;
  const p = state.plane;
  ctx.save();
  if (dim) ctx.globalAlpha = 0.92;

  // --- compass tape (top centre) -----------------------------------------
  const cw = 430 * u, cx = W / 2 - cw / 2, cy = 16 * u;
  panel(ctx, cx, cy, cw, 46 * u);
  const headingDeg = ((p.heading * 180) / Math.PI % 360 + 360) % 360;
  ctx.save();
  ctx.beginPath();
  ctx.rect(cx + 6 * u, cy + 3 * u, cw - 12 * u, 40 * u);
  ctx.clip();
  const pxPerDeg = (cw / 130);
  const labels = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
  for (let d = -75; d <= 75; d += 5) {
    const deg = ((Math.round(headingDeg / 5) * 5 + d) % 360 + 360) % 360;
    const x = W / 2 + (Math.round(headingDeg / 5) * 5 + d - headingDeg) * pxPerDeg;
    const major = deg % 45 === 0;
    ctx.strokeStyle = major ? CYAN : 'rgba(234,246,255,0.55)';
    ctx.lineWidth = major ? 2.2 * u : 1.2 * u;
    ctx.beginPath();
    ctx.moveTo(x, cy + 34 * u);
    ctx.lineTo(x, cy + (major ? 22 : 28) * u);
    ctx.stroke();
    if (major) text(ctx, labels[deg], x, cy + 13 * u, 15 * u, deg === 0 ? GOLD : INK, 'center');
  }
  ctx.restore();
  ctx.fillStyle = GOLD;
  ctx.beginPath();
  ctx.moveTo(W / 2 - 7 * u, cy + 44 * u);
  ctx.lineTo(W / 2 + 7 * u, cy + 44 * u);
  ctx.lineTo(W / 2, cy + 34 * u);
  ctx.closePath();
  ctx.fill();
  text(ctx, `${String(Math.round(headingDeg)).padStart(3, '0')}°`, W / 2, cy + 56 * u, 17 * u, GOLD, 'center');

  // --- score block (top left) ---------------------------------------------
  if (!dim) {
  panel(ctx, 16 * u, 16 * u, 238 * u, 96 * u);
  text(ctx, `SCORE ${state.score.toLocaleString('en-US')}`, 30 * u, 38 * u, 21 * u, INK);
  const rings = state.world.rings.length;
  text(ctx, `RINGS ${state.ringIndex}/${rings}`, 30 * u, 66 * u, 17 * u, CYAN);
  for (let i = 0; i < rings; i++) {
    ctx.strokeStyle = i < state.ringIndex ? '#5adc8c' : i === state.ringIndex ? GOLD : 'rgba(150,225,250,0.6)';
    ctx.lineWidth = 2.4 * u;
    ctx.beginPath();
    ctx.arc((132 + i * 15) * u, 66 * u, 5.4 * u, 0, Math.PI * 2);
    ctx.stroke();
  }
  const mm = Math.floor(state.time / 60);
  const ss = Math.floor(state.time % 60);
  text(ctx, `LEVEL ${state.level} · ${mm}:${String(ss).padStart(2, '0')}`, 30 * u, 92 * u, 15 * u, 'rgba(234,246,255,0.8)', 'left', 400);
  }

  // --- speed tape (left) & altitude tape (right) --------------------------
  if (!dim) tape(ctx, view, 16 * u, H / 2 - 150 * u, 'SPD', p.speed * 1.944, 'kt', 10, 50, '#5adc8c');
  tape(ctx, view, W - 92 * u, H / 2 - 150 * u, 'ALT', p.y * 3.281, 'ft', 100, 500, CYAN);
  const agl = Math.max(0, p.y - state.world.heightAt(p.x, p.z));
  if (!dim) {
    text(ctx, `AGL ${Math.round(agl * 3.281)} ft`, 54 * u, H / 2 + 172 * u, 14 * u,
      agl < 60 ? '#ff8a7a' : 'rgba(234,246,255,0.85)', 'center');
  }

  // --- artificial horizon + bars (bottom left) ----------------------------
  if (!dim) {
  const hx = 78 * u, hy = H - 92 * u, hr = 52 * u;
  panel(ctx, 16 * u, H - 158 * u, 252 * u, 142 * u);
  ctx.save();
  ctx.beginPath();
  ctx.arc(hx, hy, hr, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(hx, hy);
  ctx.rotate(-p.roll);
  const pitchPx = clamp(p.pitch, -0.6, 0.6) * hr * 1.5;
  ctx.fillStyle = '#3d84c6';
  ctx.fillRect(-hr * 1.6, -hr * 1.6 + pitchPx, hr * 3.2, hr * 1.6);
  ctx.fillStyle = '#7a5a38';
  ctx.fillRect(-hr * 1.6, pitchPx, hr * 3.2, hr * 1.6);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2 * u;
  ctx.beginPath();
  ctx.moveTo(-hr * 1.6, pitchPx);
  ctx.lineTo(hr * 1.6, pitchPx);
  ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = 'rgba(127,227,255,0.7)';
  ctx.lineWidth = 1.6 * u;
  ctx.beginPath();
  ctx.arc(hx, hy, hr, 0, Math.PI * 2);
  ctx.stroke();
  // Fixed aircraft symbol.
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 3.4 * u;
  ctx.beginPath();
  ctx.moveTo(hx - 30 * u, hy); ctx.lineTo(hx - 10 * u, hy); ctx.lineTo(hx, hy + 7 * u);
  ctx.lineTo(hx + 10 * u, hy); ctx.lineTo(hx + 30 * u, hy);
  ctx.stroke();

  bar(ctx, 148 * u, H - 132 * u, 104 * u, 'THR', p.throttle, CYAN);
  bar(ctx, 148 * u, H - 100 * u, 104 * u, 'FUEL', state.fuel / 100,
    state.fuel < 15 ? '#ff5a4a' : state.fuel < 32 ? '#ffb84a' : '#5adc8c');
  text(ctx, `${Math.round(state.fuel)}%`, 200 * u, H - 66 * u, 14 * u, 'rgba(234,246,255,0.85)', 'center', 400);
  text(ctx, `VS ${p.vy >= 0 ? '+' : ''}${Math.round(p.vy * 196.85)} fpm`, 200 * u, H - 38 * u, 13 * u, 'rgba(234,246,255,0.75)', 'center', 400);
  }

  // --- centre reticle -------------------------------------------------------
  if (dim) { ctx.restore(); return; }
  ctx.strokeStyle = 'rgba(234,246,255,0.75)';
  ctx.lineWidth = 1.8 * u;
  const rx = W / 2, ry = H / 2 - 46 * u;
  ctx.beginPath();
  ctx.arc(rx, ry, 13 * u, 0, Math.PI * 2);
  ctx.moveTo(rx - 26 * u, ry); ctx.lineTo(rx - 16 * u, ry);
  ctx.moveTo(rx + 16 * u, ry); ctx.lineTo(rx + 26 * u, ry);
  ctx.stroke();
  ctx.fillStyle = GOLD;
  ctx.beginPath();
  ctx.arc(rx, ry, 2.4 * u, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function tape(ctx, view, x, y, label, value, unit, step, majorEvery, color) {
  const u = view.H / 720;
  const w = 76 * u, h = 300 * u;
  panel(ctx, x, y, w, h);
  text(ctx, label, x + w / 2, y + 18 * u, 14 * u, 'rgba(234,246,255,0.75)', 'center');
  ctx.save();
  ctx.beginPath();
  ctx.rect(x + 3 * u, y + 30 * u, w - 6 * u, h - 60 * u);
  ctx.clip();
  const pxPerUnit = (h - 70 * u) / (step * 12);
  const base = Math.round(value / step) * step;
  for (let d = -step * 7; d <= step * 7; d += step) {
    const v = base + d;
    if (v < 0) continue;
    const yy = y + h / 2 - (v - value) * pxPerUnit;
    const major = v % majorEvery === 0;
    ctx.strokeStyle = major ? color : 'rgba(234,246,255,0.5)';
    ctx.lineWidth = (major ? 2.2 : 1.2) * u;
    ctx.beginPath();
    ctx.moveTo(x + w - (major ? 26 : 16) * u, yy);
    ctx.lineTo(x + w - 6 * u, yy);
    ctx.stroke();
    if (major) text(ctx, `${v}`, x + 30 * u, yy, 13.5 * u, INK, 'center', 400);
  }
  ctx.restore();
  // Current value box.
  ctx.fillStyle = 'rgba(7,22,38,0.92)';
  ctx.beginPath();
  ctx.roundRect(x + 4 * u, y + h / 2 - 19 * u, w - 8 * u, 38 * u, 7 * u);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6 * u;
  ctx.stroke();
  text(ctx, `${Math.round(value)}`, x + w / 2, y + h / 2 - 4 * u, 21 * u, color, 'center');
  text(ctx, unit, x + w / 2, y + h / 2 + 13 * u, 11.5 * u, 'rgba(234,246,255,0.7)', 'center', 400);
}

function bar(ctx, x, y, w, label, frac, color) {
  const u = 1; // caller already scaled coordinates; label sizes fixed below
  text(ctx, label, x, y - 2, 12.5, 'rgba(234,246,255,0.8)', 'left', 700);
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.beginPath();
  ctx.roundRect(x, y + 8, w, 11, 5);
  ctx.fill();
  ctx.fillStyle = color;
  if (frac > 0.005) {
    ctx.beginPath();
    ctx.roundRect(x, y + 8, Math.max(8, w * clamp(frac, 0, 1)), 11, 5);
    ctx.fill();
  }
  void u;
}

function drawTargetMarker(ctx, state, view) {
  if (state.phase !== 'flying' && state.phase !== 'paused') return;
  const u = view.H / 720;
  const target = currentTarget(state);
  const p = state.plane;
  const dist = Math.hypot(target.x - p.x, target.y - p.y, target.z - p.z);
  const pr = view.project(target.x, target.y, target.z);
  const margin = 74 * u;
  let x, y, onScreen = false;
  if (pr && pr.x > margin && pr.x < view.W - margin && pr.y > margin && pr.y < view.H - margin) {
    x = pr.x; y = pr.y; onScreen = true;
  } else {
    // Clamp to screen edge along the bearing to the target.
    const bearing = Math.atan2(target.x - p.x, -(target.z - p.z));
    let rel = bearing - p.heading;
    rel = Math.atan2(Math.sin(rel), Math.cos(rel));
    const elev = clamp(Math.atan2(target.y - p.y, Math.hypot(target.x - p.x, target.z - p.z)), -0.6, 0.6);
    x = clamp(view.W / 2 + Math.tan(clamp(rel, -1.2, 1.2)) * view.focal, margin, view.W - margin);
    y = clamp(view.H / 2 - Math.tan(elev) * view.focal - 40 * u, margin + 30 * u, view.H - margin);
    if (Math.abs(rel) > Math.PI / 2) y = view.H - margin;
  }
  const color = target.kind === 'ring' ? GOLD : '#5adc8c';
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.PI / 4);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.6 * u;
  const s = (onScreen ? 13 : 11) * u;
  ctx.strokeRect(-s, -s, s * 2, s * 2);
  ctx.restore();
  const label = target.kind === 'ring'
    ? `RING ${state.ringIndex + 1} · ${Math.round(dist)} m`
    : `RUNWAY 36 · ${Math.round(dist)} m`;
  text(ctx, label, x, y - 30 * u, 15 * u, color, 'center');
  if (!onScreen) {
    const bearing = Math.atan2(target.x - p.x, -(target.z - p.z));
    let rel = bearing - p.heading;
    rel = Math.atan2(Math.sin(rel), Math.cos(rel));
    const arrow = rel > 0.25 ? '▶' : rel < -0.25 ? '◀' : '▲';
    text(ctx, arrow, x, y + 30 * u, 17 * u, color, 'center');
  }
}

function drawMinimap(ctx, state, view) {
  const u = view.H / 720;
  const w = 196 * u, h = 196 * u;
  const x = view.W - w - 16 * u, y = view.H - h - 16 * u;
  panel(ctx, x, y, w, h);
  // World window: x in [-2600, 2000], z in [-2600, 3200] (north up).
  const mapX = (wx) => x + ((wx + 2600) / 4600) * w;
  const mapY = (wz) => y + ((wz + 2600) / 5800) * h;
  // Coast hint + river.
  ctx.fillStyle = 'rgba(52,130,190,0.5)';
  ctx.fillRect(mapX(1500), y + 6 * u, x + w - mapX(1500) - 6 * u, h - 12 * u);
  ctx.strokeStyle = 'rgba(90,180,230,0.8)';
  ctx.lineWidth = 2.4 * u;
  ctx.beginPath();
  for (let z = -2600; z <= 3200; z += 200) {
    const rx = -980 + 470 * Math.sin(z * 0.00042 + 1.15) + 160 * Math.sin(z * 0.0011);
    const px = mapX(rx), py = mapY(z);
    if (z === -2600) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.stroke();
  // Course line.
  const rings = state.world.rings;
  ctx.strokeStyle = 'rgba(255,210,62,0.55)';
  ctx.lineWidth = 1.8 * u;
  ctx.setLineDash([5 * u, 4 * u]);
  ctx.beginPath();
  ctx.moveTo(mapX(state.world.start.x), mapY(state.world.start.z));
  for (const r of rings) ctx.lineTo(mapX(r.x), mapY(r.z));
  ctx.lineTo(mapX(0), mapY(700));
  ctx.stroke();
  ctx.setLineDash([]);
  rings.forEach((r, i) => {
    ctx.strokeStyle = i < state.ringIndex ? '#5adc8c' : i === state.ringIndex ? GOLD : 'rgba(150,225,250,0.85)';
    ctx.lineWidth = 2.2 * u;
    ctx.beginPath();
    ctx.arc(mapX(r.x), mapY(r.z), (i === state.ringIndex ? 6 : 4.4) * u, 0, Math.PI * 2);
    ctx.stroke();
  });
  // Runway.
  ctx.fillStyle = '#eaf6ff';
  ctx.fillRect(mapX(0) - 2.4 * u, mapY(-380), 4.8 * u, mapY(380) - mapY(-380));
  text(ctx, '36', mapX(0) + 12 * u, mapY(430), 12 * u, INK, 'left');
  text(ctx, 'N', x + w - 16 * u, y + 16 * u, 14 * u, CYAN, 'center');
  // Plane.
  const p = state.plane;
  ctx.save();
  ctx.translate(clamp(mapX(p.x), x + 8 * u, x + w - 8 * u), clamp(mapY(p.z), y + 8 * u, y + h - 8 * u));
  ctx.rotate(p.heading);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(0, -9 * u);
  ctx.lineTo(6 * u, 7 * u);
  ctx.lineTo(0, 3.6 * u);
  ctx.lineTo(-6 * u, 7 * u);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawMessage(ctx, state, view) {
  const m = state.message;
  if (!m || state.time > m.until) return;
  const u = view.H / 720;
  const fade = clamp((m.until - state.time) / 0.5, 0, 1);
  ctx.save();
  ctx.globalAlpha = fade;
  text(ctx, m.text, view.W / 2, 128 * u, 40 * u, GOLD, 'center');
  if (m.sub) text(ctx, m.sub, view.W / 2, 164 * u, 19 * u, INK, 'center', 400);
  ctx.restore();
}

function drawWarnings(ctx, state, view) {
  const list = warnings(state);
  if (!list.length) return;
  const u = view.H / 720;
  const blink = Math.floor(view.time * 2.6) % 2 === 0;
  if (!blink) return;
  text(ctx, list.join('   ·   '), view.W / 2, view.H / 2 + 128 * u, 26 * u, '#ff6a55', 'center');
}

// ------------------------------------------------------------------ screens

export function drawScreens(ctx, state, view) {
  const { W, H } = view;
  const u = H / 720;
  if (state.phase === 'title') {
    const w = 560 * u, h = 560 * u;
    const x = 44 * u, y = H / 2 - h / 2;
    ctx.fillStyle = 'rgba(6,20,36,0.72)';
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 20 * u);
    ctx.fill();
    ctx.strokeStyle = 'rgba(127,227,255,0.45)';
    ctx.lineWidth = 1.6 * u;
    ctx.stroke();
    text(ctx, 'TERRA GLIDE', x + 40 * u, y + 66 * u, 62 * u, '#ffffff', 'left');
    text(ctx, 'RING COURIER OF THE GREEN VALLEY', x + 42 * u, y + 112 * u, 17 * u, GOLD, 'left');
    const lines = [
      'Thread every glowing ring over the rice terraces,',
      'the river and the volcano foothills — then bring',
      'her home and land on runway 36 before the',
      'fuel runs dry. Mind the balloons.',
    ];
    lines.forEach((line, i) => text(ctx, line, x + 42 * u, y + (152 + i * 27) * u, 18.5 * u, 'rgba(234,246,255,0.92)', 'left', 400));
    const controls = [
      ['↑ ↓ / W S', 'pitch (climb / dive)'],
      ['← → / A D', 'bank & turn'],
      ['Mouse', 'steer toward pointer'],
      ['Shift / Ctrl', 'throttle up / down'],
      ['Space', 'boost (burns fuel)'],
      ['P · M · R', 'pause · mute · restart'],
    ];
    controls.forEach(([key, what], i) => {
      const yy = y + (288 + i * 33) * u;
      ctx.fillStyle = 'rgba(127,227,255,0.16)';
      ctx.beginPath();
      ctx.roundRect(x + 42 * u, yy - 14 * u, 168 * u, 28 * u, 7 * u);
      ctx.fill();
      text(ctx, key, x + 126 * u, yy + 1 * u, 15.5 * u, CYAN, 'center');
      text(ctx, what, x + 228 * u, yy + 1 * u, 16.5 * u, INK, 'left', 400);
    });
    const pulse = 0.72 + 0.28 * Math.sin(view.time * 3.2);
    ctx.save();
    ctx.globalAlpha = pulse;
    text(ctx, 'PRESS ENTER OR CLICK TO FLY', x + w / 2, y + h - 42 * u, 22 * u, GOLD, 'center');
    ctx.restore();
    const p = state.plane;
    const hdg = ((p.heading * 180) / Math.PI % 360 + 360) % 360;
    text(ctx, `SPD ${Math.round(p.speed * 1.944)} kt · ALT ${Math.round(p.y * 3.281)} ft · HDG ${String(Math.round(hdg)).padStart(3, '0')}°`, x + w / 2, y + h - 14 * u, 13.5 * u, CYAN, 'center', 400);
  } else if (state.phase === 'paused') {
    dim(ctx, view);
    text(ctx, 'PAUSED', W / 2, H / 2 - 30 * u, 54 * u, '#ffffff', 'center');
    text(ctx, 'P to resume · R to restart', W / 2, H / 2 + 26 * u, 20 * u, CYAN, 'center', 400);
  } else if (state.phase === 'won' || state.phase === 'crashed') {
    const won = state.phase === 'won';
    const w = 640 * u, h = 392 * u;
    const x = W / 2 - w / 2, y = H / 2 - h / 2 - 86 * u;
    ctx.fillStyle = 'rgba(6,20,36,0.74)';
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 20 * u);
    ctx.fill();
    ctx.strokeStyle = won ? 'rgba(90,220,140,0.6)' : 'rgba(255,106,85,0.6)';
    ctx.lineWidth = 1.8 * u;
    ctx.stroke();
    text(ctx, won ? 'DELIVERY COMPLETE!' : 'FLIGHT OVER', W / 2, y + 64 * u, 46 * u, won ? '#5adc8c' : '#ff8a7a', 'center');
    wrapText(ctx, state.endReason, W / 2, y + 122 * u, w - 90 * u, 19 * u, 'rgba(234,246,255,0.94)');
    const rows = [
      ['Rings threaded', `${state.stats.rings} / ${state.world.rings.length}`],
      ['Best ring accuracy', `${Math.round(state.stats.bestAccuracy * 100)}%`],
      ['Flight time', `${Math.floor(state.time / 60)}:${String(Math.floor(state.time % 60)).padStart(2, '0')}`],
      ['Fuel remaining', `${Math.round(state.fuel)}%`],
      ['SCORE', state.score.toLocaleString('en-US')],
    ];
    rows.forEach(([k, v], i) => {
      const yy = y + (188 + i * 34) * u;
      const last = i === rows.length - 1;
      text(ctx, k, x + 70 * u, yy, last ? 21 * u : 17.5 * u, last ? GOLD : 'rgba(234,246,255,0.8)', 'left', last ? 700 : 400);
      text(ctx, v, x + w - 70 * u, yy, last ? 24 * u : 18.5 * u, last ? GOLD : INK, 'right');
    });
    const pulse = 0.72 + 0.28 * Math.sin(view.time * 3.2);
    ctx.save();
    ctx.globalAlpha = pulse;
    text(ctx, won ? `ENTER — LEVEL ${state.level + 1} (more rings, less fuel, gusty wind)` : 'ENTER — FLY AGAIN', W / 2, y + h - 36 * u, 19 * u, GOLD, 'center');
    ctx.restore();
  }
}

function dim(ctx, view) {
  ctx.fillStyle = 'rgba(6,18,32,0.45)';
  ctx.fillRect(0, 0, view.W, view.H);
}

function wrapText(ctx, str, cx, y, maxWidth, size, color) {
  ctx.font = `400 ${size}px ${FONT}`;
  const words = str.split(' ');
  const lines = [];
  let line = '';
  for (const word of words) {
    const trial = line ? `${line} ${word}` : word;
    if (ctx.measureText(trial).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else line = trial;
  }
  if (line) lines.push(line);
  lines.forEach((l, i) => text(ctx, l, cx, y + i * size * 1.35, size, color, 'center', 400));
}

export { lerp };
