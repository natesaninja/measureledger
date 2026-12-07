/** Guided room capture. Pure step list; the page stores it and writes projects. */
import { area, squareness, volume } from './calc.js';

export const CAPTURE_KEY = 'measureledger.capture';
export const DUP_MS = 1000;
/** Warning when the diagonal misses sqrt(L²+W²) by more than half an inch. */
export const HALF_INCH_M = 0.0254 / 2;

const clampCount = n => Math.max(0, Math.min(12, Math.floor(Number(n) || 0)));

export function rectangleSteps({ doors = 0, windows = 0, opposite = false } = {}) {
  const steps = [
    step('length', 'length', 'Wall A length'),
    step('width', 'width', 'Wall B width'),
  ];
  if (opposite) {
    steps.push(step('lengthOpp', 'length', 'Wall C length', { pair: 'length' }));
    steps.push(step('widthOpp', 'width', 'Wall D width', { pair: 'width' }));
  }
  steps.push(step('height', 'height', 'Height'), step('diagonal', 'diagonal', 'Diagonal check'));
  for (let i = 1; i <= clampCount(doors); i++) {
    steps.push(step(`door${i}w`, 'opening-width', `Door ${i} width`, { opening: 'door', n: i }));
    steps.push(step(`door${i}h`, 'opening-height', `Door ${i} height`, { opening: 'door', n: i }));
  }
  for (let i = 1; i <= clampCount(windows); i++) {
    steps.push(step(`window${i}w`, 'opening-width', `Window ${i} width`, { opening: 'window', n: i }));
    steps.push(step(`window${i}h`, 'opening-height', `Window ${i} height`, { opening: 'window', n: i }));
  }
  return steps;
}

export function customSteps(names) {
  return (Array.isArray(names) ? names : String(names || '').split(/\n|,/))
    .map(s => String(s).trim()).filter(Boolean).slice(0, 40)
    .map((label, i) => step('c' + i, 'custom', label));
}

function step(key, role, label, extra = {}) {
  return { key, role, label, prompt: `Press measure: ${label}`, value: null, at: null, counts: null, skipped: false, measId: null, ...extra };
}

export function startSession(opts = {}) {
  const template = opts.template === 'custom' ? 'custom' : 'rectangle';
  const steps = template === 'custom' ? customSteps(opts.names || []) : rectangleSteps(opts);
  if (!steps.length) return null;
  return {
    id: opts.id || `cap_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    roomName: String(opts.roomName || '').trim() || 'Room',
    template, projectId: opts.projectId || null,
    doors: clampCount(opts.doors), windows: clampCount(opts.windows), opposite: !!opts.opposite,
    steps, index: 0, status: 'active', lastFilled: null,
    lastAt: 0, lastValue: null, lastCounts: null,
    savedRoomId: null, calcId: null,
  };
}

function fillStep(s, reading, now) {
  const next = { ...s, value: reading.value, at: reading.at || new Date(now).toISOString(), counts: reading.counts ?? null, skipped: false };
  if (Array.isArray(reading.shots) && reading.shots.length > 1) {
    next.shots = reading.shots;
    next.spread = reading.spread ?? null;
  } else {
    delete next.shots;
    delete next.spread;
  }
  return next;
}

function sameReading(session, reading) {
  if (session.lastCounts != null && reading?.counts != null) return session.lastCounts === reading.counts;
  return session.lastValue != null && reading?.value != null && Math.abs(session.lastValue - reading.value) < 1e-6;
}

/** Fill the current step and move on. A repeat of the last value inside DUP_MS is a double press. */
export function applyReading(session, reading, now = Date.now(), { force = false } = {}) {
  if (!session || !reading || reading.value == null || !Number.isFinite(reading.value)) return { action: 'idle', session };
  if (!force && session.lastAt && now - session.lastAt < DUP_MS && sameReading(session, reading)) {
    return { action: 'duplicate', session, reading };
  }
  if (session.status === 'review') return { action: 'idle', session };
  const index = session.index;
  if (index < 0 || index >= session.steps.length) return { action: 'idle', session };
  const steps = session.steps.map((s, i) => i === index ? fillStep(s, reading, now) : s);
  const last = index >= steps.length - 1;
  return {
    action: 'filled',
    session: {
      ...session, steps, group: null, index: last ? index : index + 1, status: last ? 'review' : 'active', lastFilled: index,
      lastAt: now, lastValue: reading.value, lastCounts: reading.counts ?? null,
    },
  };
}

/**
 * A finished area shot fills Wall A length and Wall B width when both are still empty.
 * It does not also add the second side as its own step.
 */
export function applyAreaFrame(session, frame, now = Date.now(), { force = false } = {}) {
  if (!session || session.status === 'review' || !frame) return null;
  if (frame.side1 == null || frame.side2 == null) return null;
  const lengthIdx = session.steps.findIndex(s => s.key === 'length');
  const widthIdx = session.steps.findIndex(s => s.key === 'width');
  if (lengthIdx < 0 || widthIdx < 0) return null;
  if (session.steps[lengthIdx].value != null || session.steps[widthIdx].value != null) return null;
  if (!force && session.lastAt && now - session.lastAt < DUP_MS && session.lastCounts != null && frame.side2Counts != null && session.lastCounts === frame.side2Counts) {
    return { action: 'duplicate', session, reading: frame };
  }
  const at = frame.at || new Date(now).toISOString();
  const steps = session.steps.map((s, i) => {
    if (i === lengthIdx) return { ...s, value: frame.side1, at, counts: frame.side1Counts ?? null, skipped: false };
    if (i === widthIdx) return { ...s, value: frame.side2, at, counts: frame.side2Counts ?? null, skipped: false };
    return s;
  });
  let index = Math.max(lengthIdx, widthIdx) + 1;
  const last = index >= steps.length;
  if (last) index = steps.length - 1;
  return {
    action: 'filled',
    session: {
      ...session, steps, group: null, index, status: last ? 'review' : 'active', lastFilled: widthIdx,
      lastAt: now, lastValue: frame.side2, lastCounts: frame.side2Counts ?? null,
    },
  };
}

export function redoLast(session) {
  if (!session) return session;
  let i = session.lastFilled;
  if (i == null || session.steps[i]?.value == null) {
    i = -1;
    session.steps.forEach((s, k) => { if (s.value != null) i = k; });
  }
  if (i < 0) return { ...session, status: 'active' };
  const steps = session.steps.map((s, k) => k === i ? { ...s, value: null, at: null, counts: null, skipped: false, shots: null, spread: null } : s);
  return { ...session, steps, index: i, status: 'active', lastAt: 0, lastValue: null, lastCounts: null, group: null };
}

export function skipStep(session) {
  if (!session) return session;
  const steps = session.steps.map((s, i) => i === session.index ? { ...s, skipped: true } : s);
  if (session.index >= steps.length - 1) return { ...session, steps, status: 'review', group: null };
  return { ...session, steps, index: session.index + 1, status: 'active', group: null };
}

export function backStep(session) {
  if (!session) return session;
  return { ...session, index: Math.max(0, session.index - 1), status: 'active', group: null };
}

export function gotoStep(session, index) {
  if (!session) return session;
  const i = Math.max(0, Math.min(session.steps.length - 1, index));
  return { ...session, index: i, status: 'active', group: null };
}

function groupedOpenings(steps) {
  const by = new Map();
  for (const s of steps || []) {
    if (!s.opening || s.n == null) continue;
    const id = `${s.opening}:${s.n}`;
    const row = by.get(id) || { type: s.opening, n: s.n };
    if (s.role === 'opening-width') row.width = s.value;
    if (s.role === 'opening-height') row.height = s.value;
    by.set(id, row);
  }
  return [...by.values()];
}

export function openingArea(steps) {
  return groupedOpenings(steps).reduce((sum, op) => sum + (op.width > 0 && op.height > 0 ? op.width * op.height : 0), 0);
}

export function openingList(steps) {
  let doorAt = 0.3, winAt = 0.3;
  const list = [];
  for (const op of groupedOpenings(steps)) {
    if (!(op.width > 0)) continue;
    const door = op.type === 'door';
    const offset = door ? doorAt : winAt;
    list.push({ wall: door ? 0 : 1, type: door ? 'door' : 'window', offset, width: op.width, height: op.height || 0, sill: door ? 0 : 0.9 });
    if (door) doorAt += op.width + 0.2; else winAt += op.width + 0.2;
  }
  return list;
}

const val = (session, key) => session?.steps?.find(s => s.key === key)?.value ?? null;

/** Floor area, perimeter, wall area, volume, and the diagonal check. Lengths are meters. */
export function roomMath(session) {
  if (!session || session.template !== 'rectangle') return null;
  const L = val(session, 'length'), W = val(session, 'width'), H = val(session, 'height'), D = val(session, 'diagonal');
  if (L == null || W == null) return null;
  const floor = area(L, W);
  const perimeter = 2 * (L + W);
  const openings = openingArea(session.steps);
  const grossWall = H == null ? null : perimeter * H;
  const wall = grossWall == null ? null : Math.max(0, grossWall - openings);
  const vol = H == null ? null : volume(L, W, H);
  let square = null;
  if (D != null) {
    const s = squareness(L, W, D, null, HALF_INCH_M);
    square = { ideal: s.ideal, diff: s.diff, square: s.square, tol: HALF_INCH_M };
  }
  return { floor, perimeter, grossWall, openingArea: openings, wall, volume: vol, square };
}

export function planFromCapture(session) {
  const L = val(session, 'length'), W = val(session, 'width'), H = val(session, 'height'), D = val(session, 'diagonal');
  const capture = snapshot(session);
  const base = { name: session.roomName || 'Room', floor: 'Ground', height: H ?? 2.44, openings: openingList(session.steps), notes: '', capture };
  if (session.template === 'rectangle' && L != null && W != null) {
    return {
      ...base, closed: true,
      pts: [{ x: 0, y: 0 }, { x: L, y: 0 }, { x: L, y: W }, { x: 0, y: W }],
      walls: [
        { label: 'Wall A', length: L }, { label: 'Wall B', length: W },
        { label: 'Wall C', length: L }, { label: 'Wall D', length: W },
      ],
      diagonals: D != null ? [{ a: 0, b: 2, length: D }] : [],
    };
  }
  return { ...base, pts: [], closed: false, walls: [], diagonals: [] };
}

export function measurementDrafts(session) {
  return (session?.steps || []).filter(s => s.value != null).map(s => {
    const draft = {
      measId: s.measId || null, label: s.label, value: s.value, kind: 'length', unit: 'm',
      group: session.roomName || '', source: 'ble', mode: s.role === 'diagonal' ? 'pythagorean' : 'distance',
      tags: ['room'], notes: '', measuredAt: s.at || null, counts: s.counts ?? null, role: s.role, key: s.key,
    };
    if (s.shots?.length > 1) { draft.shots = s.shots; draft.spread = s.spread ?? null; }
    return draft;
  });
}

export function snapshot(session) {
  if (!session) return null;
  const { id, roomName, template, projectId, doors, windows, opposite, steps, index, status, savedRoomId, calcId, lastAt, lastValue, lastCounts, lastFilled, choice, cross, checked, group } = session;
  return { id, roomName, template, projectId, doors, windows, opposite: !!opposite, steps, index, status, savedRoomId, calcId, lastFilled: lastFilled ?? null, lastAt: lastAt || 0, lastValue: lastValue ?? null, lastCounts: lastCounts ?? null, choice: choice || null, cross: cross || null, checked: !!checked, group: group?.shots?.length ? group : null };
}

export function loadCapture(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem?.(CAPTURE_KEY);
    const obj = raw ? JSON.parse(raw) : null;
    if (!obj || !Array.isArray(obj.steps) || !obj.steps.length) return null;
    return { lastAt: 0, lastValue: null, lastCounts: null, savedRoomId: null, calcId: null, projectId: null, ...obj };
  } catch { return null; }
}

export function saveCapture(session, storage = globalThis.localStorage) {
  if (!session) storage?.removeItem?.(CAPTURE_KEY);
  else storage?.setItem?.(CAPTURE_KEY, JSON.stringify(snapshot({ ...session, status: session.status, index: session.index })));
}
