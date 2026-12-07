/** Warn-only checks for a bad laser shot or a typed value. Nothing here blocks a save. */
import { formatLength } from './units.js';

/** Opposite walls: warn when the gap is more than the larger of 2% and 2 inches (about 5 cm). */
export const OPPOSITE_PERCENT = 0.02;
export const OPPOSITE_ABS_M = 2 * 0.0254;
/** Meter result vs the sides. Warn only above 1%. */
export const CROSS_CHECK_PERCENT = 0.01;
/** A length under 5 cm or over 60 m is implausible. */
export const MIN_LENGTH_M = 0.05;
export const MAX_LENGTH_M = 60;
/** Ceiling height outside 6–14 ft, given as 1.8–4.3 m. */
export const MIN_HEIGHT_M = 1.8;
export const MAX_HEIGHT_M = 4.3;
/** A reshoot that moves more than 10% asks which value to keep. */
export const RESHOOT_PERCENT = 0.10;

export function oppositeThreshold(a, b) {
  const ref = Math.max(Math.abs(a) || 0, Math.abs(b) || 0);
  return Math.max(OPPOSITE_PERCENT * ref, OPPOSITE_ABS_M);
}

export function warnLength(meters, unit = 'ftin', denom = 16, ftDigits = 3) {
  const s = formatLength(meters, unit, { denom, ftDigits });
  if ((unit === 'ftin' || unit === 'in') && !s.includes("'")) return s.replace(/"$/, ' in');
  return s;
}

function pctOver(fraction) {
  const n = fraction * 100;
  const text = Math.abs(n - Math.round(n)) < 0.05 ? String(Math.round(n)) : n.toFixed(1);
  return `${text}%`;
}

function relDiff(computed, reported) {
  const denom = Math.abs(reported);
  if (denom === 0) return computed === 0 ? 0 : Infinity;
  return Math.abs(computed - reported) / denom;
}

/** Both walls of a pair. `format` turns the metre gap into the text the user sees. */
export function oppositeWallWarning(a, b, { unit = 'ftin', denom = 16, ftDigits = 3 } = {}) {
  if (a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b)) return null;
  const diff = Math.abs(a - b);
  const threshold = oppositeThreshold(a, b);
  if (diff <= threshold) return null;
  return { code: 'opposite', diff, threshold, message: `Opposite walls differ by ${warnLength(diff, unit, denom, ftDigits)} — reshoot one?` };
}

/** Area L×W, volume L×W×H, Pythagoras sqrt(hyp²−leg²) against the meter's result. */
export function crossCheck(frame) {
  if (!frame || frame.progress || frame.final === false) return [];
  const out = [];
  if (frame.kind === 'area' && frame.side1 != null && frame.side2 != null && frame.value != null) {
    const pct = relDiff(frame.side1 * frame.side2, frame.value);
    if (pct > CROSS_CHECK_PERCENT) out.push({ code: 'area-cross', message: `Area differs from L×W by ${pctOver(pct)}` });
  }
  if (frame.kind === 'volume' && frame.side1 != null && frame.side2 != null && frame.side3 != null && frame.value != null) {
    const pct = relDiff(frame.side1 * frame.side2 * frame.side3, frame.value);
    if (pct > CROSS_CHECK_PERCENT) out.push({ code: 'volume-cross', message: `Volume differs from L×W×H by ${pctOver(pct)}` });
  }
  if (frame.modeName === 'pythagoras' && frame.hyp != null && frame.leg != null) {
    if (frame.leg >= frame.hyp) out.push({ code: 'pyth-leg', message: 'Leg is not shorter than the hypotenuse' });
    else if (frame.value != null) {
      const pct = relDiff(Math.sqrt(frame.hyp * frame.hyp - frame.leg * frame.leg), frame.value);
      if (pct > CROSS_CHECK_PERCENT) out.push({ code: 'pyth-cross', message: `Pythagoras differs from the sides by ${pctOver(pct)}` });
    }
  }
  return out;
}

/** Length bounds, plus ceiling height when this step is the room height. */
export function checkPlausible(value, { height = false } = {}) {
  if (value == null || !Number.isFinite(value)) return [];
  const out = [];
  if (value < MIN_LENGTH_M) out.push({ code: 'too-short', message: 'Shorter than 5 cm' });
  if (value > MAX_LENGTH_M) out.push({ code: 'too-long', message: 'Longer than 60 m' });
  if (height && (value < MIN_HEIGHT_M || value > MAX_HEIGHT_M)) out.push({ code: 'height', message: 'Ceiling height is outside 6–14 ft' });
  return out;
}

/** A reshoot of a step that already has a value. Exactly 10% is kept quiet. */
export function checkReshoot(previous, next) {
  if (previous == null || next == null || !Number.isFinite(previous) || !Number.isFinite(next)) return null;
  const base = Math.abs(previous);
  if (base === 0) return Math.abs(next) === 0 ? null : { code: 'reshoot', previous, next, fraction: Infinity };
  const fraction = Math.abs(next - previous) / base;
  if (fraction <= RESHOOT_PERCENT) return null;
  return { code: 'reshoot', previous, next, fraction, message: `New shot differs by ${pctOver(fraction)} — pick one` };
}

/**
 * Outlier against the last 3 shots of one target. Returns nothing unless the caller
 * says the user is in a same-spot or repeat flow. The app has no such control, so it never asks.
 */
export function checkOutlier(value, recent, { sameSpot = false } = {}) {
  if (!sameSpot || value == null || !Number.isFinite(value)) return null;
  const xs = (recent || []).filter(n => Number.isFinite(n)).slice(-3);
  if (xs.length < 3) return null;
  const mid = [...xs].sort((a, b) => a - b)[1];
  if (mid === 0) return null;
  const fraction = Math.abs(value - mid) / Math.abs(mid);
  if (fraction <= RESHOOT_PERCENT) return null;
  return { code: 'outlier', fraction, message: `Off the last 3 shots by ${pctOver(fraction)}` };
}

const PAIRS = [['length', 'lengthOpp'], ['width', 'widthOpp']];

/** Warnings still worth showing. A checked step or session stays quiet. */
export function roomWarnings(session, { unit = 'ftin', denom = 16, ftDigits = 3 } = {}) {
  if (!session) return [];
  const steps = session.steps || [];
  const out = [];
  for (const [ka, kb] of PAIRS) {
    const a = steps.find(s => s.key === ka);
    const b = steps.find(s => s.key === kb);
    if (!a || !b || a.value == null || b.value == null || a.checked || b.checked) continue;
    const w = oppositeWallWarning(a.value, b.value, { unit, denom, ftDigits });
    if (w) out.push({ ...w, keys: [ka, kb] });
  }
  for (const s of steps) {
    if (s.value == null || s.checked) continue;
    const height = s.key === 'height' || s.role === 'height';
    for (const w of checkPlausible(s.value, { height })) out.push({ ...w, keys: [s.key] });
  }
  if (!session.checked) for (const w of session.cross || []) out.push({ ...w, keys: [] });
  return out;
}

export function readingWarnings(reading) {
  if (!reading || reading.checked) return [];
  const out = [...crossCheck(reading)];
  if (reading.kind === 'length' || !reading.kind) out.push(...checkPlausible(reading.value, { height: false }));
  return out;
}
