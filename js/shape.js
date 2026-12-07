/** Right-angle and free room shapes. Lengths are meters. A positive turn is a clockwise corner in y-down. */
import { shoelace } from './sketch-geom.js';

export const CLOSURE_PERCENT = 0.005;
/** 1 inch. Used when the display unit is feet or inches. */
export const CLOSURE_ABS_IN_M = 0.0254;
/** 25 mm. Used when the display unit is m, cm, or mm. */
export const CLOSURE_ABS_MM_M = 0.025;

const FT = 0.3048;

function wider(gap, threshold) {
  return gap > threshold + 1e-9;
}

export function isMetricUnit(unit) {
  return unit === 'm' || unit === 'cm' || unit === 'mm';
}

export function closureFloorM(unit) {
  return isMetricUnit(unit) ? CLOSURE_ABS_MM_M : CLOSURE_ABS_IN_M;
}

/** Warn when the gap is greater than the larger of 0.5% of the perimeter and the unit floor. */
export function closureThresholdM(perimeterM, unit = 'ftin') {
  return Math.max(CLOSURE_PERCENT * Math.abs(+perimeterM || 0), closureFloorM(unit));
}

export function closureWarning(gapM, perimeterM, unit = 'ftin') {
  if (gapM == null || !Number.isFinite(+gapM)) return null;
  const threshold = closureThresholdM(perimeterM, unit);
  if (!wider(+gapM, threshold)) return null;
  return { code: 'closure', gap: +gapM, threshold, perimeter: +perimeterM || 0 };
}

function rotate(x, y, deg) {
  const rad = deg * Math.PI / 180;
  const c = Math.cos(rad), s = Math.sin(rad);
  let nx = x * c - y * s, ny = x * s + y * c;
  if (Math.abs(deg % 90) < 1e-6) {
    nx = Math.round(nx);
    ny = Math.round(ny);
  }
  return { x: nx, y: ny };
}

/** Heading of each wall, starting east. `turns[i]` is the corner after wall i. */
export function directionsFromTurns(turns) {
  let x = 1, y = 0;
  const dirs = [];
  for (let i = 0; i < turns.length; i++) {
    dirs.push({ x, y });
    const next = rotate(x, y, +turns[i] || 0);
    x = next.x; y = next.y;
  }
  return dirs;
}

export function isOrthogonal(turns) {
  return Array.isArray(turns) && turns.length >= 3 && turns.every(t => {
    const a = Math.abs(+t);
    return Math.abs(a - 90) < 0.05 || Math.abs(a - 270) < 0.05;
  });
}

/**
 * Fill unknown wall lengths from the two closure equations.
 * `lengths[i]` is meters, or null when it has not been measured.
 * A unique answer is required: one or two unknowns, and a positive result.
 */
export function solveDependent(lengths, turns) {
  const dirs = directionsFromTurns(turns);
  const n = turns.length;
  if (n === 4 && turns.every(t => Math.abs(+t - 90) < 0.05)) {
    const out = lengths.map(L => (L > 0 ? L : null));
    const derived = [false, false, false, false];
    const copy = (a, b) => {
      if (out[a] > 0 && !(out[b] > 0)) { out[b] = out[a]; derived[b] = true; }
      else if (out[b] > 0 && !(out[a] > 0)) { out[a] = out[b]; derived[a] = true; }
    };
    copy(0, 2); copy(1, 3);
    const gap = out.every(L => L > 0) ? Math.hypot(out[0] - out[2], out[1] - out[3]) : null;
    return { lengths: out, derived, gap, dirs };
  }
  const unknown = [];
  for (let i = 0; i < n; i++) if (!(lengths[i] > 0)) unknown.push(i);
  let rx = 0, ry = 0;
  for (let i = 0; i < n; i++) {
    if (unknown.includes(i)) continue;
    rx += dirs[i].x * lengths[i];
    ry += dirs[i].y * lengths[i];
  }
  const out = lengths.map(L => (L > 0 ? L : null));
  const derived = out.map(() => false);
  const fail = (gap) => ({ lengths: out, derived, gap, dirs });
  if (!isOrthogonal(turns)) return fail(null);
  if (unknown.length === 0) return { lengths: out, derived, gap: Math.hypot(rx, ry), dirs };
  if (unknown.length > 2) return fail(null);
  if (unknown.length === 1) {
    const i = unknown[0];
    const dx = dirs[i].x, dy = dirs[i].y;
    const tx = -rx, ty = -ry;
    let L = null;
    if (Math.abs(dx) >= Math.abs(dy) && Math.abs(dx) > 1e-9) L = tx / dx;
    else if (Math.abs(dy) > 1e-9) L = ty / dy;
    const err = L == null ? Infinity : Math.hypot(tx - dx * L, ty - dy * L);
    if (L > 1e-6 && err <= 1e-6) { out[i] = L; derived[i] = true; return { lengths: out, derived, gap: 0, dirs }; }
    return fail(null);
  }
  const [i, j] = unknown;
  const a = dirs[i], b = dirs[j];
  const det = a.x * b.y - a.y * b.x;
  if (Math.abs(det) < 1e-9) return fail(null);
  const tx = -rx, ty = -ry;
  const Li = (tx * b.y - ty * b.x) / det;
  const Lj = (a.x * ty - a.y * tx) / det;
  if (Li > 1e-6 && Lj > 1e-6) {
    out[i] = Li; out[j] = Lj; derived[i] = true; derived[j] = true;
    return { lengths: out, derived, gap: 0, dirs };
  }
  return fail(null);
}

/** A measured wall that the other measured walls already determine. */
export function dependentMismatches(lengths, turns, unit = 'ftin') {
  if (!isOrthogonal(turns)) return [];
  const out = [];
  const peri = lengths.reduce((s, L) => s + (L > 0 ? L : 0), 0);
  const threshold = closureThresholdM(peri, unit);
  for (let i = 0; i < lengths.length; i++) {
    if (!(lengths[i] > 0)) continue;
    const trial = lengths.map((L, k) => (k === i ? null : L));
    const solved = solveDependent(trial, turns);
    if (!solved.derived[i]) continue;
    const diff = Math.abs(solved.lengths[i] - lengths[i]);
    if (wider(diff, threshold)) out.push({ index: i, measured: lengths[i], expected: solved.lengths[i], diff, threshold });
  }
  return out;
}

export function polygonFromWalls(lengths, turns) {
  const dirs = directionsFromTurns(turns);
  const pts = [{ x: 0, y: 0 }];
  for (let i = 0; i < lengths.length; i++) {
    const p = pts[i];
    const L = lengths[i] > 0 ? lengths[i] : 0;
    pts.push({ x: p.x + dirs[i].x * L, y: p.y + dirs[i].y * L });
  }
  const end = pts[pts.length - 1];
  pts.pop();
  return { pts, gap: Math.hypot(end.x, end.y), dirs, area: Math.abs(shoelace(pts)) };
}

/** Spread a right-angle gap across the walls in proportion to their length. */
export function distributeClosure(lengths, turns) {
  if (!isOrthogonal(turns) || lengths.some(L => !(L > 0))) return null;
  const dirs = directionsFromTurns(turns);
  let ex = 0, ey = 0;
  for (let i = 0; i < lengths.length; i++) { ex += dirs[i].x * lengths[i]; ey += dirs[i].y * lengths[i]; }
  const horiz = [], vert = [];
  for (let i = 0; i < lengths.length; i++) (Math.abs(dirs[i].x) > 0.5 ? horiz : vert).push(i);
  const hSum = horiz.reduce((s, i) => s + lengths[i], 0);
  const vSum = vert.reduce((s, i) => s + lengths[i], 0);
  if (!(hSum > 0) || !(vSum > 0)) return null;
  const next = lengths.slice();
  for (const i of horiz) next[i] = lengths[i] - dirs[i].x * ex * (lengths[i] / hSum);
  for (const i of vert) next[i] = lengths[i] - dirs[i].y * ey * (lengths[i] / vSum);
  if (next.some(L => !(L > 1e-6))) return null;
  return next;
}

/** Corner turns read off a closed polyline. Near-90° corners snap to ±90. */
export function turnsFromPts(pts, closed = true) {
  const n = closed ? pts.length : Math.max(0, pts.length - 1);
  if (n < 3) return [];
  const heading = i => {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    return Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
  };
  const turns = [];
  for (let i = 0; i < n; i++) {
    let d = heading((i + 1) % n) - heading(i);
    while (d <= -180) d += 360;
    while (d > 180) d -= 360;
    if (Math.abs(Math.abs(d) - 90) < 5) d = d > 0 ? 90 : -90;
    else d = Math.round(d * 10) / 10;
    turns.push(d);
  }
  return turns;
}

/**
 * Nominal closed shapes, in meters, already closing.
 * L: 20×16 ft outline with an 8×8 ft notch. U is 4×3 m with a 2×1.2 m bay. T is a 4×1 m bar plus a 1.5×1.5 m stem.
 */
export const PRESETS = {
  rect: { turns: [90, 90, 90, 90], lengths: [4, 3, 4, 3] },
  l: { turns: [90, 90, -90, 90, 90, 90], lengths: [20, 8, 8, 8, 12, 16].map(ft => ft * FT) },
  u: { turns: [90, 90, 90, -90, -90, 90, 90, 90], lengths: [4, 3, 1, 1.2, 2, 1.2, 1, 3] },
  t: { turns: [90, 90, -90, 90, 90, -90, 90, 90], lengths: [4, 1, 1.25, 1.5, 1.5, 1.5, 1.25, 1] },
};

export function presetShape(kind) {
  const spec = PRESETS[kind];
  if (!spec) return null;
  const poly = polygonFromWalls(spec.lengths, spec.turns);
  return {
    pts: poly.pts.map(p => ({ x: +p.x.toFixed(6), y: +p.y.toFixed(6) })),
    closed: true,
    turns: spec.turns.slice(),
    walls: spec.turns.map(() => ({})),
    openings: [],
    diagonals: [],
  };
}

/** Rebuild a turned room from measured lengths. Derived walls are filled. Values already stored are kept. */
export function syncShape(room) {
  if (!room || !Array.isArray(room.turns) || room.turns.length < 3) return room;
  const n = room.turns.length;
  const measured = [];
  for (let i = 0; i < n; i++) {
    const w = room.walls?.[i];
    measured.push(w && w.length > 0 && !w.derived ? w.length : null);
  }
  const drawn = [];
  for (let i = 0; i < n; i++) {
    const a = room.pts[i], b = room.pts[(i + 1) % room.pts.length];
    drawn.push(a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 1);
  }
  if (measured.every(L => L == null)) {
    if (!isOrthogonal(room.turns)) {
      const lengths = drawn.map(L => L || 1);
      room.pts = polygonFromWalls(lengths, room.turns).pts.map(p => ({ x: p.x, y: p.y }));
      room.closed = true;
    }
    return room;
  }
  if (!isOrthogonal(room.turns)) {
    const lengths = measured.map((L, i) => L || drawn[i] || 1);
    room.pts = polygonFromWalls(lengths, room.turns).pts.map(p => ({ x: p.x, y: p.y }));
    room.closed = true;
    return room;
  }
  const solved = solveDependent(measured, room.turns);
  const lengths = measured.map((L, i) => solved.lengths[i] || L || drawn[i] || 1);
  const poly = polygonFromWalls(lengths, room.turns);
  room.pts = poly.pts.map(p => ({ x: p.x, y: p.y }));
  room.closed = true;
  room.walls = room.walls || [];
  for (let i = 0; i < n; i++) {
    const prev = room.walls[i] || {};
    if (solved.derived[i]) room.walls[i] = { ...prev, length: solved.lengths[i], derived: true, measId: null };
    else if (prev.derived) room.walls[i] = { ...prev, length: measured[i], derived: false };
    else room.walls[i] = prev;
  }
  return room;
}

/** Turns for an existing closed room, without rewriting its points or wall lengths. */
export function ensureTurns(room) {
  if (!room) return null;
  const n = room.closed ? room.pts?.length || 0 : Math.max(0, (room.pts?.length || 0) - 1);
  if (Array.isArray(room.turns) && room.turns.length === n) return room.turns;
  if (!room.closed || n < 3) return null;
  const turns = turnsFromPts(room.pts, true);
  if (turns.length === n) room.turns = turns;
  return room.turns || null;
}
