/** Dimension lines on a photo. Coordinates are 0–1 on the image. Lengths are meters. */
import { parseLength, formatLength } from './units.js';

export function clamp01(n) {
  if (!Number.isFinite(+n)) return 0;
  return Math.min(1, Math.max(0, +n));
}

export function normalizePoint(px, py, width, height) {
  const w = width || 1, h = height || 1;
  return { x: clamp01(px / w), y: clamp01(py / h) };
}

export function denormalizePoint(x, y, width, height) {
  return { x: (+x || 0) * (width || 0), y: (+y || 0) * (height || 0) };
}

/** Older photos have no annotations field. Unknown shapes are kept. */
export function readAnnotations(rec) {
  if (!rec || !Array.isArray(rec.annotations)) return [];
  return rec.annotations.filter(s => s && typeof s === 'object');
}

export function isDimension(s) {
  return !!s && s.t === 'dim' && [s.x1, s.y1, s.x2, s.y2, s.value].every(n => Number.isFinite(+n));
}

export function dimensionsOf(rec) {
  return readAnnotations(rec).filter(isDimension);
}

/** Typed length → meters, using the same parser as the rest of the app. */
export function parseDimensionInput(text, defaultUnit = 'ft') {
  const parsed = parseLength(text, defaultUnit);
  if (!parsed || !Number.isFinite(parsed.meters)) return null;
  return { value: parsed.meters, unit: parsed.unit || 'm' };
}

export function createDimension(x1, y1, x2, y2, parsed, label = '') {
  if (!parsed || !Number.isFinite(+parsed.value)) return null;
  const a = clamp01(x1), b = clamp01(y1), c = clamp01(x2), d = clamp01(y2);
  if (Math.hypot(c - a, d - b) < 1e-4) return null;
  return { t: 'dim', x1: a, y1: b, x2: c, y2: d, value: +parsed.value, unit: parsed.unit || 'm', label: String(label || '').slice(0, 80) };
}

export function editDimension(dim, parsed, label = dim?.label || '') {
  if (!isDimension(dim) || !parsed || !Number.isFinite(+parsed.value)) return dim;
  return { ...dim, value: +parsed.value, unit: parsed.unit || 'm', label: String(label || '').slice(0, 80) };
}

/** Slide the whole line, then push it back inside the photo. */
export function moveDimension(dim, dx, dy) {
  if (!isDimension(dim)) return dim;
  let x1 = dim.x1 + dx, y1 = dim.y1 + dy, x2 = dim.x2 + dx, y2 = dim.y2 + dy;
  const minX = Math.min(x1, x2), maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2), maxY = Math.max(y1, y2);
  if (minX < 0) { x1 -= minX; x2 -= minX; }
  else if (maxX > 1) { const s = maxX - 1; x1 -= s; x2 -= s; }
  if (minY < 0) { y1 -= minY; y2 -= minY; }
  else if (maxY > 1) { const s = maxY - 1; y1 -= s; y2 -= s; }
  return { ...dim, x1, y1, x2, y2 };
}

export function setDimensionEnd(dim, end, x, y) {
  if (!isDimension(dim)) return dim;
  const nx = clamp01(x), ny = clamp01(y);
  if (end === 'a') return { ...dim, x1: nx, y1: ny };
  return { ...dim, x2: nx, y2: ny };
}

/** Caption in whatever unit the screen is using, including three-decimal feet. */
export function dimensionCaption(dim, format) {
  if (!isDimension(dim)) return '';
  const text = typeof format === 'function' ? format(+dim.value) : formatLength(+dim.value, 'ft', { ftDigits: 3 });
  const label = String(dim.label || '').trim();
  return label ? `${label} ${text}` : text;
}

function segmentDistance(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Hit in normalized coordinates. Returns 'a', 'b', 'line', or ''. tolPx is in the same pixel space as width/height. */
export function hitDimension(dim, x, y, width, height, tolPx = 14) {
  if (!isDimension(dim)) return '';
  const a = denormalizePoint(dim.x1, dim.y1, width, height);
  const b = denormalizePoint(dim.x2, dim.y2, width, height);
  const p = denormalizePoint(x, y, width, height);
  const da = Math.hypot(p.x - a.x, p.y - a.y);
  const db = Math.hypot(p.x - b.x, p.y - b.y);
  if (da <= tolPx || db <= tolPx) return da <= db ? 'a' : 'b';
  if (segmentDistance(p, a, b) <= tolPx) return 'line';
  return '';
}

function arrowHead(x, y, tipAngle, size) {
  return [
    { x, y },
    { x: x - size * Math.cos(tipAngle - 0.42), y: y - size * Math.sin(tipAngle - 0.42) },
    { x: x - size * Math.cos(tipAngle + 0.42), y: y - size * Math.sin(tipAngle + 0.42) },
  ];
}

/** Pixel geometry for a flattened render: line, both arrowheads, label box. */
export function dimensionGeometry(dim, width, height, { text = '', textWidth = 0, fontSize = 16 } = {}) {
  const x1 = dim.x1 * width, y1 = dim.y1 * height, x2 = dim.x2 * width, y2 = dim.y2 * height;
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const size = Math.max(8, fontSize * 0.7);
  const pad = fontSize * 0.35;
  const tw = textWidth > 0 ? textWidth : Math.max(8, String(text).length * fontSize * 0.55);
  const w = tw + pad * 2, h = fontSize + pad;
  const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
  const ox = Math.sin(ang) * (h * 0.15), oy = -Math.cos(ang) * (h * 0.15);
  let lx = mx - w / 2 + ox, ly = my - h / 2 + oy;
  if (width > 0) lx = Math.max(0, Math.min(Math.max(0, width - w), lx));
  if (height > 0) ly = Math.max(0, Math.min(Math.max(0, height - h), ly));
  return {
    x1, y1, x2, y2,
    heads: [arrowHead(x1, y1, ang + Math.PI, size), arrowHead(x2, y2, ang, size)],
    label: { x: lx, y: ly, w, h, text: String(text) },
  };
}

/** Rows for the spreadsheet. `format` turns meters into the current display unit. */
export function dimensionExportRows(photos, format) {
  const rows = [['Photo', 'Label', 'Shown', 'Meters', 'Entered as', 'x1', 'y1', 'x2', 'y2']];
  for (const ph of photos || []) {
    for (const d of dimensionsOf(ph)) {
      rows.push([
        ph.name || ph.id || '',
        d.label || '',
        typeof format === 'function' ? format(+d.value) : d.value,
        +d.value,
        d.unit || 'm',
        +(+d.x1).toFixed(4), +(+d.y1).toFixed(4), +(+d.x2).toFixed(4), +(+d.y2).toFixed(4),
      ]);
    }
  }
  return rows;
}
