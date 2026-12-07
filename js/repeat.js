/** Repeat-and-average for plain S50 distance shots. Area, volume, and Pythagoras stay one shot. */
import { formatLength } from './units.js';
import { checkOutlier } from './sanity.js';

/** 0.5% of the larger shot, or the absolute floor, whichever is larger. */
export const SPREAD_PERCENT = 0.005;
/** 1/4 inch. Used when the display unit is feet or inches. */
export const SPREAD_ABS_IN_M = 0.25 * 0.0254;
/** 6 mm. Used when the display unit is m, cm, or mm. */
export const SPREAD_ABS_MM_M = 0.006;
/**
 * Identical frames closer than this are one notification, not two presses.
 * Nathan's S50 repeats the same 20-byte frame on later presses (about 7 s apart).
 * Those are real shots. Do not drop them.
 */
export const SHOT_ECHO_MS = 400;

export function shotsSetting(n) {
  const v = Math.round(Number(n));
  return v === 2 || v === 3 ? v : 1;
}

export function isMetricUnit(unit) {
  return unit === 'm' || unit === 'cm' || unit === 'mm';
}

/** Absolute floor for the display unit: 6 mm, or 1/4 inch. */
export function spreadFloorM(unit) {
  return isMetricUnit(unit) ? SPREAD_ABS_MM_M : SPREAD_ABS_IN_M;
}

export function shotValues(shots) {
  return (shots || []).map(s => (typeof s === 'number' ? s : s?.value)).filter(v => Number.isFinite(+v)).map(Number);
}

/** 0.5% of the larger shot, and never tighter than the unit's absolute floor. */
export function spreadThresholdM(values, unit = 'ftin') {
  const xs = shotValues(values);
  const ref = xs.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  return Math.max(SPREAD_PERCENT * ref, spreadFloorM(unit));
}

export function shotStats(values) {
  const xs = shotValues(values);
  if (!xs.length) return { count: 0, mean: null, median: null, min: null, max: null, spread: 0 };
  const sorted = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  return { count: xs.length, mean, median, min: sorted[0], max: sorted[sorted.length - 1], spread: sorted[sorted.length - 1] - sorted[0] };
}

/**
 * Among exactly three shots, the index of one that sits farther than the spread
 * threshold from both of the others while those two still agree.
 */
export function outlierIndex(values, unit = 'ftin') {
  const xs = shotValues(values);
  if (xs.length !== 3) return -1;
  const threshold = spreadThresholdM(xs, unit);
  for (let i = 0; i < 3; i++) {
    const others = [xs[(i + 1) % 3], xs[(i + 2) % 3]];
    if (!wider(Math.abs(others[0] - others[1]), threshold)
      && wider(Math.abs(xs[i] - others[0]), threshold)
      && wider(Math.abs(xs[i] - others[1]), threshold)) return i;
  }
  return -1;
}

function shown(meters, unit, denom, ftDigits) {
  return formatLength(meters, unit, { denom, ftDigits });
}

/** A nanometre past the threshold counts as over. Exact equality stays quiet. */
function wider(spread, threshold) {
  return spread > threshold + 1e-9;
}

/** Warn only when max − min is greater than the threshold. Equal to it stays quiet. */
export function spreadWarning(values, unit = 'ftin', { denom = 16, ftDigits = 3 } = {}) {
  const stats = shotStats(values);
  if (stats.count < 2) return null;
  const threshold = spreadThresholdM(values, unit);
  if (!wider(stats.spread, threshold)) return null;
  const outlier = outlierIndex(values, unit);
  const gap = shown(stats.spread, unit, denom, ftDigits);
  if (outlier >= 0) {
    return { code: 'shot-outlier', outlier, spread: stats.spread, threshold, message: `One shot sits apart (${gap}) — drop it or reshoot?` };
  }
  return { code: 'spread', outlier: -1, spread: stats.spread, threshold, message: `Shots differ by ${gap} — reshoot?` };
}

export function normalizeShot(reading, now = Date.now()) {
  const atMs = Number.isFinite(now) ? now : (Number.isFinite(reading?.atMs) ? reading.atMs : Date.parse(reading?.at) || Date.now());
  return {
    value: +reading.value,
    counts: reading.counts ?? null,
    at: reading.at || new Date(atMs).toISOString(),
    atMs,
    hex: reading.hex || '',
  };
}

/** True only when this frame is the same shot arriving again, inside SHOT_ECHO_MS. */
export function isEcho(prev, next, gapMs = SHOT_ECHO_MS) {
  if (!prev || !next) return false;
  const dt = next.atMs - prev.atMs;
  if (!(dt >= 0 && dt < gapMs)) return false;
  if (prev.hex && next.hex && prev.hex === next.hex) return true;
  if (prev.counts != null && next.counts != null && prev.counts === next.counts) return true;
  return false;
}

/**
 * Mean of the shots. For three shots with one outlier, the median, which drops that shot
 * from the saved value. The individual shots stay on the result either way.
 */
export function settleShots(shots, opts = {}) {
  const unit = opts.unit || 'ftin';
  const list = (shots || []).filter(s => s && Number.isFinite(+(s.value ?? s))).map(s => (typeof s === 'number' ? normalizeShot({ value: s }, opts.now) : { ...s }));
  const stats = shotStats(list);
  const outlier = outlierIndex(list, unit);
  const value = stats.count ? (outlier >= 0 ? stats.median : stats.mean) : null;
  const warning = spreadWarning(list, unit, opts);
  const last = list[list.length - 1];
  return {
    value, mean: stats.mean, median: stats.median, spread: stats.spread,
    threshold: spreadThresholdM(list, unit), outlier, shots: list, warning,
    reading: list.length ? {
      value, counts: last.counts ?? null, at: last.at, hex: last.hex || '',
      shots: list, spread: stats.spread,
    } : null,
  };
}

/** Remove the single outlier from a 3-shot set and average the two that agree. */
export function dropOutlier(shots, opts = {}) {
  const i = outlierIndex(shots, opts.unit || 'ftin');
  if (i < 0) return null;
  return settleShots(shots.filter((_, n) => n !== i), opts);
}

/** Append one press to a running average. Identical frames count once the gap has passed. */
export function pushRunning(shots, reading, { now = Date.now(), gapMs = SHOT_ECHO_MS } = {}) {
  if (!reading || !Number.isFinite(+reading.value)) return { action: 'drop', shots: shots || [] };
  const shot = normalizeShot(reading, now);
  const prev = (shots || [])[shots.length - 1];
  if (isEcho(prev, shot, gapMs)) return { action: 'echo', shots: shots || [], shot };
  return { action: 'took', shots: [...(shots || []), shot], shot };
}

/**
 * One distance prompt. shotsPer 1 saves every frame and does not look for echoes.
 * 2 or 3 collect that many presses, then save the mean (median if one of three is an outlier).
 */
export function pushDistance(group, reading, opts = {}) {
  const want = shotsSetting(opts.shotsPer);
  const now = opts.now ?? Date.now();
  const current = group?.shots || [];
  if (!reading || !Number.isFinite(+reading.value)) return { action: 'drop', group: group || { shots: [] } };
  if (want <= 1) {
    const shot = normalizeShot(reading, now);
    return { action: 'save', group: { shots: [] }, reading: { value: shot.value, counts: shot.counts, at: shot.at }, warning: null };
  }
  const hit = pushRunning(current, reading, { now, gapMs: opts.gapMs });
  if (hit.action !== 'took') return { action: hit.action, group: { shots: current }, warning: null };
  if (hit.shots.length < want) return { action: 'partial', group: { shots: hit.shots }, warning: null };
  const settled = settleShots(hit.shots, opts);
  if (settled.warning) {
    return { action: 'warn', group: { shots: hit.shots, held: true, warning: settled.warning, settled: settled.reading }, reading: settled.reading, warning: settled.warning, settled };
  }
  return { action: 'save', group: { shots: [] }, reading: settled.reading, warning: null, settled };
}

/** A normal distance frame. Area, volume, Pythagoras, and other modes stay single-shot. */
export function isRepeatableDistance(row) {
  if (!row || row.progress || row.value == null || !Number.isFinite(+row.value)) return false;
  if (row.kind && row.kind !== 'length') return false;
  const name = row.modeName || '';
  if (name && name !== 'distance') return false;
  if (row.mode != null && row.mode !== 0) return false;
  return true;
}

/** The Live repeat check PR #12 left unwired: the newest shot against the previous ones. */
export function liveSpotWarning(shots) {
  const values = shotValues(shots);
  if (values.length < 4) return null;
  return checkOutlier(values[values.length - 1], values.slice(0, -1), { sameSpot: true });
}
