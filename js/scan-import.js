/** Offline Polycam / Apple RoomPlan import. DXF and CapturedRoom JSON only. No network. */
import { isMetricUnit, polygonFromWalls } from './shape.js';

/** Snap a corner when it sits this close to ±90°. Raw degrees are kept on the wall. */
export const CORNER_SNAP_DEG = 8;
/** Endpoints closer than this are the same corner. */
const JOIN_M = 0.15;
/** Colinear wall pieces with a door-sized gap are one wall. */
const GAP_M = 1.4;
const DOOR_H_M = 2.032;
const WINDOW_H_M = 1.2192;

export const SCAN_LASER_PERCENT = 0.01;
const LASER_FLOOR_IN_M = 0.0254;
const LASER_FLOOR_MM_M = 0.025;

const TO_M = { 1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1 };

const SECTION_NAMES = {
  livingroom: 'Living room',
  bedroom: 'Bedroom',
  bathroom: 'Bathroom',
  kitchen: 'Kitchen',
  diningroom: 'Dining room',
  hallway: 'Hallway',
  laundryroom: 'Laundry',
  office: 'Office',
  garage: 'Garage',
  closet: 'Closet',
  storage: 'Storage',
  unidentified: null,
};

function dist(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function heading(a, b) {
  return Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
}

function normDeg(d) {
  let x = d;
  while (x <= -180) x += 360;
  while (x > 180) x -= 360;
  return x;
}

/** Snap only near-90° corners. Other angles stay as measured, rounded to 0.1°. */
export function snapCorner(deg) {
  const raw = normDeg(+deg || 0);
  for (const target of [90, -90]) {
    if (Math.abs(normDeg(raw - target)) <= CORNER_SNAP_DEG) {
      return { turn: target, raw, snapped: Math.abs(raw - target) > 1e-6 };
    }
  }
  return { turn: Math.round(raw * 10) / 10, raw, snapped: false };
}

export function scanLaserFloorM(unit) {
  return isMetricUnit(unit) ? LASER_FLOOR_MM_M : LASER_FLOOR_IN_M;
}

/** Flag when |laser − scan| is wider than the larger of 1% of the scan and 1 in / 25 mm. */
export function scanLaserDelta(scanM, laserM, unit = 'ftin') {
  const scan = +scanM, laser = +laserM;
  if (!(scan > 0) || !(laser > 0)) return null;
  const diff = Math.abs(laser - scan);
  const threshold = Math.max(SCAN_LASER_PERCENT * scan, scanLaserFloorM(unit));
  return { scan, laser, diff, threshold, flag: diff > threshold + 1e-9 };
}

/** A laser shot is kept beside the scan. It becomes the plan length unless the wall is toggled back. */
export function applyLaser(wall, laserM) {
  const prev = wall || {};
  const useLaser = prev.laserLength > 0 ? prev.useLaser !== false : true;
  const scan = prev.scanLength > 0 ? prev.scanLength : null;
  return {
    ...prev,
    laserLength: laserM,
    useLaser,
    length: useLaser ? laserM : (scan ?? laserM),
    derived: false,
    measId: null,
  };
}

export function setUseLaser(wall, useLaser) {
  const on = !!useLaser && wall?.laserLength > 0;
  const length = on ? wall.laserLength : (wall?.scanLength > 0 ? wall.scanLength : wall?.length);
  return { ...wall, useLaser: on, length, derived: false };
}

function defaultHeight(kind) {
  if (kind === 'window') return WINDOW_H_M;
  return DOOR_H_M;
}

function layerKind(layer) {
  const s = String(layer || '').toLowerCase();
  if (/furn|object|chair|sofa|table|bed|appliance|clutter|cabinet|fixture/.test(s)) return 'object';
  if (/window/.test(s)) return 'window';
  if (/door/.test(s)) return 'door';
  if (/opening|aperture/.test(s)) return 'opening';
  if (/wall|partition/.test(s)) return 'wall';
  if (/dim|anno|grid|label|text|title/.test(s)) return 'note';
  return 'unknown';
}

function storyFromLayer(layer) {
  const m = String(layer || '').match(/(?:story|storey|level|floor)\s*[-_ ]*(\d+)/i);
  return m ? +m[1] : 0;
}

function prettySection(section) {
  if (!section) return null;
  let raw = section.label ?? section.category ?? section.name;
  if (raw && typeof raw === 'object') raw = Object.keys(raw)[0];
  if (!raw) return null;
  const key = String(raw).replace(/[\s_-]/g, '').toLowerCase();
  if (Object.prototype.hasOwnProperty.call(SECTION_NAMES, key)) return SECTION_NAMES[key];
  const words = String(raw).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function inside(pt, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const pi = poly[i], pj = poly[j];
    const cross = ((pj.y - pi.y) || (pj.y > pi.y ? 1e-12 : -1e-12));
    if ((pi.y > pt.y) !== (pj.y > pt.y) && pt.x < ((pj.x - pi.x) * (pt.y - pi.y)) / cross + pi.x) c = !c;
  }
  return c;
}

function chainLoops(segments) {
  const items = segments.map(s => ({ a: { ...s.a }, b: { ...s.b }, meta: s.meta || null, gaps: s.gaps || [], used: false }));
  const loops = [];
  for (const seed of items) {
    if (seed.used) continue;
    const loop = [seed];
    seed.used = true;
    let guard = 0;
    while (guard++ < items.length + 2) {
      const end = loop[loop.length - 1].b;
      if (loop.length >= 3 && dist(end, loop[0].a) <= JOIN_M) break;
      let best = null, bestD = JOIN_M, flip = false;
      for (const s of items) {
        if (s.used) continue;
        const dA = dist(end, s.a), dB = dist(end, s.b);
        if (dA < bestD) { best = s; bestD = dA; flip = false; }
        if (dB < bestD) { best = s; bestD = dB; flip = true; }
      }
      if (!best) break;
      best.used = true;
      if (flip) {
        const len = dist(best.a, best.b);
        best.gaps = (best.gaps || []).map(g => ({ t0: len - g.t1, t1: len - g.t0 }));
        const t = best.a; best.a = best.b; best.b = t;
      }
      loop.push(best);
    }
    if (loop.length >= 3 && dist(loop[loop.length - 1].b, loop[0].a) <= JOIN_M * 2) loops.push(loop);
  }
  return loops;
}

function nearlyColinear(a, b) {
  let d = Math.abs(normDeg(heading(a.a, a.b) - heading(b.a, b.b)));
  if (d > 180) d = 360 - d;
  return d <= CORNER_SNAP_DEG || Math.abs(d - 180) <= CORNER_SNAP_DEG;
}

/** Join split wall pieces that sit on one line with a door-sized gap between them. */
function mergeColinear(segments) {
  const items = segments.map(s => ({ a: { ...s.a }, b: { ...s.b }, meta: s.meta || null, gaps: [...(s.gaps || [])] }));
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < items.length && !changed; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const A = items[i], B = items[j];
        if (!nearlyColinear(A, B)) continue;
        const vx = A.b.x - A.a.x, vy = A.b.y - A.a.y;
        const len = Math.hypot(vx, vy) || 1;
        const axis = { x: vx / len, y: vy / len };
        const proj = p => (p.x - A.a.x) * axis.x + (p.y - A.a.y) * axis.y;
        const perp = p => Math.abs((p.x - A.a.x) * -axis.y + (p.y - A.a.y) * axis.x);
        if (perp(B.a) > 0.08 || perp(B.b) > 0.08) continue;
        const marks = [0, len, proj(B.a), proj(B.b)].sort((p, q) => p - q);
        const span = marks[3] - marks[0];
        const cover = len + dist(B.a, B.b);
        const gap = span - cover;
        if (gap > GAP_M) continue;
        const a = { x: A.a.x + axis.x * marks[0], y: A.a.y + axis.y * marks[0] };
        const b = { x: A.a.x + axis.x * marks[3], y: A.a.y + axis.y * marks[3] };
        const gaps = [...(A.gaps || []), ...(B.gaps || [])];
        if (gap > 0.05) gaps.push({ t0: marks[1] - marks[0], t1: marks[2] - marks[0] });
        items[i] = { a, b, meta: A.meta || B.meta, gaps };
        items.splice(j, 1);
        changed = true;
        break;
      }
    }
  }
  return items;
}

function projectOpening(openSeg, loop) {
  const mx = (openSeg.a.x + openSeg.b.x) / 2, my = (openSeg.a.y + openSeg.b.y) / 2;
  const width = dist(openSeg.a, openSeg.b);
  let best = null;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i].a, b = loop[i].b;
    const vx = b.x - a.x, vy = b.y - a.y;
    const len = Math.hypot(vx, vy) || 1;
    const ux = vx / len, uy = vy / len;
    const t = (mx - a.x) * ux + (my - a.y) * uy;
    const perp = Math.hypot(mx - (a.x + ux * t), my - (a.y + uy * t));
    if (t < -0.25 || t > len + 0.25 || perp > 0.45) continue;
    if (!best || perp < best.perp) best = { i, t, perp, width, len };
  }
  return best;
}

function roomFromLoop(loop, openings, texts, name, story) {
  const n = loop.length;
  const rawTurns = [];
  const turns = [];
  const lengths = [];
  for (let i = 0; i < n; i++) {
    lengths.push(Math.round(dist(loop[i].a, loop[i].b) * 1e6) / 1e6);
    const next = loop[(i + 1) % n];
    const snap = snapCorner(heading(next.a, next.b) - heading(loop[i].a, loop[i].b));
    rawTurns.push(snap.raw);
    turns.push(snap.turn);
  }
  if (lengths.some(L => !(L > 0.05))) return null;
  const poly = polygonFromWalls(lengths, turns);
  const heights = loop.map(s => s.meta?.height).filter(h => h > 0.5);
  const pts = poly.pts.map(p => ({ x: +p.x.toFixed(6), y: +p.y.toFixed(6) }));
  const outline = loop.map(s => s.a);
  let roomName = name || null;
  if (!roomName && texts?.length) {
    const insideText = texts.filter(t => t.text && inside(t, outline));
    const word = insideText.find(t => !/^[\d\s.'"°/\\-]+$/.test(t.text));
    if (word || insideText[0]) roomName = (word || insideText[0]).text;
  }
  const roomOpenings = [];
  const addOpening = (wall, type, offset, width, height) => {
    if (!(width > 0.05) || wall < 0 || wall >= n) return;
    const off = Math.max(0, Math.min(offset, lengths[wall] - width));
    const dup = roomOpenings.some(o => o.wall === wall && Math.abs(o.offset - off) < 0.2 && Math.abs(o.width - width) < 0.2);
    if (dup) return;
    roomOpenings.push({
      wall, type: type || 'opening', offset: +off.toFixed(4), width: +width.toFixed(4),
      height: height > 0.2 ? height : defaultHeight(type), sill: 0,
    });
  };
  for (const op of openings || []) {
    const hit = projectOpening(op, loop);
    if (!hit) continue;
    addOpening(hit.i, op.meta?.kind || op.kind || 'opening', hit.t - hit.width / 2, hit.width, op.meta?.height || op.height);
  }
  loop.forEach((seg, i) => {
    for (const g of seg.gaps || []) {
      const width = g.t1 - g.t0;
      const mid = (g.t0 + g.t1) / 2;
      const covered = roomOpenings.some(o => o.wall === i && mid >= o.offset - 0.15 && mid <= o.offset + o.width + 0.15);
      if (!covered) addOpening(i, 'opening', g.t0, width, 0);
    }
  });
  const wallStory = loop.map(s => s.meta?.story).find(s => s > 0) || 0;
  return {
    name: roomName,
    story: story || wallStory || 0,
    height: heights.length ? Math.max(...heights) : 2.44,
    pts, turns, closed: true,
    walls: lengths.map((scanLength, i) => ({
      label: '',
      scanLength,
      length: scanLength,
      laserLength: null,
      useLaser: false,
      derived: false,
      rawTurn: rawTurns[i],
    })),
    openings: roomOpenings,
    rawTurns,
  };
}

function nameRooms(rooms) {
  const used = new Set(rooms.map(r => r.name).filter(Boolean));
  let n = 1;
  for (const r of rooms) {
    if (r.name) continue;
    while (used.has(`Room ${n}`)) n += 1;
    r.name = `Room ${n}`;
    used.add(r.name);
    n += 1;
  }
  return rooms;
}

function finish(format, rooms, extra) {
  const built = nameRooms(rooms.filter(Boolean));
  if (!built.length) {
    return { ok: false, error: 'No wall outlines in that file. Export the 2D floor plan as DXF, not the point cloud or the 3D model.' };
  }
  return { ok: true, format, rooms: built, ...extra };
}

function numList(v) {
  if (Array.isArray(v) && v.length >= 3 && v.every(n => typeof n === 'number' || typeof n === 'string')) return v.map(Number);
  if (v && typeof v === 'object' && 'x' in v) return [+v.x, +v.y, +v.z];
  return null;
}

function matrixOf(t) {
  if (Array.isArray(t) && t.length >= 16) return t.slice(0, 16).map(Number);
  if (Array.isArray(t) && t.length === 4 && Array.isArray(t[0])) {
    const m = [];
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) m.push(+t[c][r] || 0);
    return m;
  }
  return null;
}

function kindFromCategory(item) {
  const c = item?.category ?? item?.type;
  const raw = typeof c === 'string' ? c : (c && typeof c === 'object' ? Object.keys(c)[0] : '');
  if (/window/i.test(raw)) return 'window';
  if (/door/i.test(raw)) return 'door';
  return 'opening';
}

/** Apple column-major transform. Plan X is ARKit X. Plan Y is ARKit Z (looking down). */
function tagged(list, kind) {
  const out = [];
  for (const item of list || []) {
    const s = surface(item);
    if (!s) continue;
    s.kind = kind || kindFromCategory(item);
    s.meta.kind = s.kind;
    out.push(s);
  }
  return out;
}

function surface(item) {
  const dim = numList(item?.dimensions) || numList(item?.dimension);
  const m = matrixOf(item?.transform || item?.matrix);
  if (!dim || !m) return null;
  let dirx = m[0], dirz = m[2];
  if (Math.hypot(dirx, dirz) < 0.2) { dirx = m[8]; dirz = m[10]; }
  const dlen = Math.hypot(dirx, dirz) || 1;
  dirx /= dlen; dirz /= dlen;
  const length = Math.abs(dim[0]);
  if (!(length > 0.05)) return null;
  const half = length / 2;
  const cx = m[12], cy = m[14];
  return {
    a: { x: cx - dirx * half, y: cy - dirz * half },
    b: { x: cx + dirx * half, y: cy + dirz * half },
    meta: {
      height: Math.abs(dim[1] || 0),
      story: +item.story || +item.storyIndex || 0,
      parent: item.parentIdentifier || item.sectionIdentifier || null,
      kind: kindFromCategory(item),
    },
  };
}

function sectionCenter(section) {
  const c = numList(section?.center) || numList(section?.transform && matrixOf(section.transform)?.slice(12));
  if (!c) return null;
  return { x: c[0], y: c.length > 2 ? c[2] : c[1] };
}

function groupWalls(walls, sections) {
  const parents = walls.map(w => w.meta?.parent).filter(Boolean);
  if (parents.length) {
    const map = new Map();
    for (const w of walls) {
      const key = w.meta.parent || '__room';
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(w);
    }
    return [...map.entries()].map(([key, list]) => ({
      walls: list,
      section: (sections || []).find(s => s.identifier === key) || null,
    }));
  }
  if (sections?.length > 1) {
    const buckets = sections.map(s => ({ section: s, walls: [] }));
    for (const w of walls) {
      const mx = (w.a.x + w.b.x) / 2, my = (w.a.y + w.b.y) / 2;
      let best = buckets[0], bestD = Infinity;
      for (const b of buckets) {
        const c = sectionCenter(b.section);
        if (!c) continue;
        const d = Math.hypot(mx - c.x, my - c.y);
        if (d < bestD) { best = b; bestD = d; }
      }
      best.walls.push(w);
    }
    return buckets.filter(b => b.walls.length);
  }
  return [{ walls, section: sections?.[0] || null }];
}

function capturedRooms(data) {
  if (Array.isArray(data)) return data.filter(r => Array.isArray(r?.walls));
  if (Array.isArray(data?.walls)) return [data];
  for (const key of ['capturedRoom', 'capturedRooms', 'rooms', 'room']) {
    const v = data?.[key];
    if (Array.isArray(v) && v.some(r => Array.isArray(r?.walls))) return v.filter(r => Array.isArray(r?.walls));
    if (v && Array.isArray(v.walls)) return [v];
  }
  return null;
}

function parseRoomPlanJson(text) {
  let data;
  try { data = JSON.parse(text); } catch { return { ok: false, error: 'This JSON could not be read.' }; }
  const caps = capturedRooms(data);
  if (!caps) return { ok: false, error: 'No RoomPlan walls in this file. In Polycam, export the 2D floor plan as DXF.' };
  const rooms = [];
  for (const cap of caps) {
    const sections = Array.isArray(cap.sections) ? cap.sections : (Array.isArray(data.sections) ? data.sections : []);
    const walls = (cap.walls || []).map(surface).filter(Boolean);
    const openings = [
      ...tagged(cap.doors, 'door'),
      ...tagged(cap.windows, 'window'),
      ...tagged(cap.openings, null),
    ];
    const groups = groupWalls(walls, sections);
    for (const g of groups) {
      const loops = chainLoops(mergeColinear(g.walls));
      const story = +g.section?.story || +cap.story || 0;
      const label = prettySection(g.section) || prettySection(cap);
      for (const loop of loops) rooms.push(roomFromLoop(loop, openings, [], loops.length === 1 ? label : null, story));
    }
  }
  return finish('roomplan', rooms, { units: 'm', assumedMeters: false });
}

function dxfPairs(text) {
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/);
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([lines[i].trim(), lines[i + 1].trim()]);
  return pairs;
}

function parseDxfEntities(text) {
  const pairs = dxfPairs(text);
  let section = '';
  let insunits = null;
  let wantUnits = false;
  const entities = [];
  let ent = null;
  let poly = null;
  const take = () => {
    if (poly) { entities.push(poly); poly = null; }
    else if (ent && ent.type !== 'VERTEX') entities.push(ent);
    ent = null;
  };
  for (const [code, value] of pairs) {
    if (code === '0' && value === 'SECTION') { take(); section = ''; continue; }
    if (code === '0' && (value === 'ENDSEC' || value === 'EOF')) { take(); section = ''; if (value === 'EOF') break; continue; }
    if (code === '2' && !ent && !poly && /^(HEADER|ENTITIES|TABLES|BLOCKS|OBJECTS)$/.test(value)) { section = value; continue; }
    if (section === 'HEADER') {
      if (code === '9') wantUnits = value === '$INSUNITS';
      else if (wantUnits && code === '70') { insunits = +value; wantUnits = false; }
      else wantUnits = false;
      continue;
    }
    if (section !== 'ENTITIES') continue;
    if (code === '0') {
      if (value === 'SEQEND') { if (poly) entities.push(poly); poly = null; ent = null; continue; }
      if (value === 'VERTEX' && poly) { ent = { type: 'VERTEX' }; continue; }
      take();
      if (value === 'POLYLINE') {
        poly = { type: 'LWPOLYLINE', layer: '0', xs: [], ys: [], flags: 0, text: '' };
        ent = poly;
        continue;
      }
      if (value === 'LINE' || value === 'LWPOLYLINE' || value === 'TEXT' || value === 'MTEXT' || value === 'POINT') {
        ent = { type: value === 'MTEXT' ? 'TEXT' : value, layer: '0', xs: [], ys: [], flags: 0, text: '', x2: null, y2: null };
      }
      continue;
    }
    const cur = ent?.type === 'VERTEX' ? poly : ent;
    if (!cur) continue;
    if (code === '8') cur.layer = value;
    else if (code === '10') cur.xs.push(+value);
    else if (code === '20') cur.ys.push(+value);
    else if (code === '11') cur.x2 = +value;
    else if (code === '21') cur.y2 = +value;
    else if (code === '1' || code === '3') cur.text += value;
    else if (code === '70') cur.flags = +value;
  }
  take();
  return { insunits, entities };
}

function scaleOf(insunits) {
  if (insunits == null || insunits === 0 || !TO_M[insunits]) return { factor: 1, units: 'm', assumedMeters: insunits !== 6 };
  const units = { 1: 'in', 2: 'ft', 4: 'mm', 5: 'cm', 6: 'm' }[insunits];
  return { factor: TO_M[insunits], units, assumedMeters: false };
}

function parseFloorplanDxf(text) {
  const { insunits, entities } = parseDxfEntities(text);
  const scale = scaleOf(insunits);
  const points = entities.filter(e => e.type === 'POINT').length;
  const walls = [];
  const openings = [];
  const texts = [];
  const pushSeg = (a, b, layer, kind) => {
    const A = { x: a.x * scale.factor, y: a.y * scale.factor };
    const B = { x: b.x * scale.factor, y: b.y * scale.factor };
    if (dist(A, B) < 0.02) return;
    const seg = { a: A, b: B, meta: { height: 0, story: storyFromLayer(layer), kind } };
    if (kind === 'wall' || kind === 'unknown') walls.push(seg);
    else if (kind === 'door' || kind === 'window' || kind === 'opening') openings.push(seg);
  };
  for (const e of entities) {
    const kind = layerKind(e.layer);
    if (e.type === 'TEXT' && e.text && e.xs.length) {
      texts.push({ x: e.xs[0] * scale.factor, y: (e.ys[0] || 0) * scale.factor, text: e.text.replace(/\\P/g, ' ').trim() });
      continue;
    }
    if (kind === 'object' || kind === 'note') continue;
    if (e.type === 'LINE' && e.xs.length && e.x2 != null) pushSeg({ x: e.xs[0], y: e.ys[0] || 0 }, { x: e.x2, y: e.y2 || 0 }, e.layer, kind);
    if (e.type === 'LWPOLYLINE' && e.xs.length >= 2) {
      const closed = (e.flags & 1) === 1 || dist({ x: e.xs[0], y: e.ys[0] }, { x: e.xs.at(-1), y: e.ys.at(-1) }) < 1e-6;
      const n = Math.min(e.xs.length, e.ys.length);
      const count = closed ? n : n - 1;
      for (let i = 0; i < count; i++) {
        const j = (i + 1) % n;
        pushSeg({ x: e.xs[i], y: e.ys[i] }, { x: e.xs[j], y: e.ys[j] }, e.layer, kind);
      }
    }
  }
  if (!walls.length && points > 8) {
    return { ok: false, error: 'This DXF is a point cloud. In Polycam, export the 2D floor plan DXF, not the point cloud.' };
  }
  const loops = chainLoops(mergeColinear(walls));
  const rooms = loops.map(loop => {
    const story = loop.map(s => s.meta?.story).find(s => s > 0) || 0;
    return roomFromLoop(loop, openings, texts, null, story);
  });
  return finish('dxf', rooms, { units: scale.units, assumedMeters: scale.assumedMeters, insunits: insunits ?? null });
}

/**
 * Read a scan the user picked on the phone.
 * Polycam Space mode: 2D floor plan DXF. Apple RoomPlan: CapturedRoom JSON.
 * USDZ, OBJ, and the openings CSV are refused.
 */
export function parseScanFile(text, filename = '') {
  const name = String(filename || '').toLowerCase();
  if (/\.(usdz|usd|obj|gltf|glb|ply|las|laz)$/.test(name)) {
    return { ok: false, error: 'That is a 3D model. In Polycam, export the 2D floor plan as DXF.' };
  }
  if (name.endsWith('.zip')) {
    return { ok: false, error: 'Unzip the download in Files and import the floor-plan DXF.' };
  }
  const trimmed = String(text || '').replace(/^\uFEFF/, '').trim();
  if (!trimmed) return { ok: false, error: 'The file is empty.' };
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return parseRoomPlanJson(trimmed);
  if (name.endsWith('.csv') || (/^[^0\s]/.test(trimmed) && trimmed.includes(',') && /width|height|opening/i.test(trimmed.split(/\r?\n/, 1)[0]))) {
    return { ok: false, error: 'A floor-plan CSV lists openings only. Export the 2D floor plan as DXF.' };
  }
  if (name.endsWith('.dxf') || /^\s*0\s*$/m.test(trimmed) || trimmed.includes('SECTION')) return parseFloorplanDxf(trimmed);
  return { ok: false, error: 'Use a Polycam 2D floor-plan DXF, or an Apple RoomPlan JSON file.' };
}
