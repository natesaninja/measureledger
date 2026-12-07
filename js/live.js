/** Recent S50 shots. Stored in localStorage so a disconnect or reload keeps them. */
export const LIVE_KEY = 'measureledger.live';
export const LIVE_MAX = 100;

export function emptyLive() { return { readings: [] }; }

export function loadLive(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem?.(LIVE_KEY);
    const obj = raw ? JSON.parse(raw) : null;
    const readings = Array.isArray(obj?.readings) ? obj.readings.filter(r => r && r.value != null) : [];
    return { readings: readings.slice(0, LIVE_MAX) };
  } catch { return emptyLive(); }
}

export function saveLive(state, storage = globalThis.localStorage) {
  storage?.setItem?.(LIVE_KEY, JSON.stringify({ readings: (state?.readings || []).slice(0, LIVE_MAX) }));
}

/** A decoded APP:DIST (or other length) becomes a history row. Unknown frames do not. */
export function readingFromDecoded(decoded, meta = {}) {
  if (!decoded || decoded.unknown || decoded.value == null || !Number.isFinite(decoded.value)) return null;
  return {
    id: meta.id || `live_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    at: meta.at || new Date().toISOString(),
    value: decoded.value,
    kind: decoded.kind || 'length',
    counts: decoded.counts ?? null,
    hex: meta.hex || '',
    deviceName: meta.deviceName || '',
    deviceId: meta.deviceId || '',
    checksumOk: decoded.checksumOk !== false,
  };
}

/** Newest first. Keeps at most LIVE_MAX rows. */
export function pushReading(state, reading, max = LIVE_MAX) {
  if (!reading) return state || emptyLive();
  const prev = state?.readings || [];
  return { readings: [reading, ...prev.filter(r => r.id !== reading.id)].slice(0, max) };
}

export function clearLive() { return emptyLive(); }

export function agoText(at, now = Date.now()) {
  const t = Date.parse(at);
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}
