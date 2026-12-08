/** What each screen and meter mode is for. Flags live in localStorage, not in the project file. */

export const SEEN_KEY = 'measureledger.modeSeen';
export const ONBOARD_KEY = 'measureledger.onboarded';
export const LAST_S50_KEY = 'measureledger.lastS50';

const diagram = inner => `<svg class="diagram" viewBox="0 0 240 88" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2">${inner}</svg>`;

export const MODES = [
  {
    id: 'distance',
    label: 'Distance',
    kind: 'length',
    what: 'The straight line from the meter to the surface you are pointing at.',
    when: 'A wall, a doorway, or anything you can aim at.',
    shots: 'One press of measure. If Settings is 2 or 3 shots, those distance presses are averaged.',
    diagram: diagram('<line x1="28" y1="44" x2="212" y2="44"/><line x1="28" y1="32" x2="28" y2="56"/><line x1="212" y1="32" x2="212" y2="56"/><circle cx="28" cy="44" r="4" fill="currentColor" stroke="none"/>'),
  },
  {
    id: 'area',
    label: 'Area',
    kind: 'area',
    what: 'The surface enclosed by a length and a width.',
    when: 'Flooring, paint, or drywall.',
    shots: 'Two shots on the meter: length, then width. It sends one area.',
    diagram: diagram('<rect x="48" y="16" width="144" height="56" rx="2"/><text x="120" y="48" fill="currentColor" stroke="none" font-size="12" text-anchor="middle">L × W</text>'),
  },
  {
    id: 'volume',
    label: 'Volume',
    kind: 'volume',
    what: 'The space inside a length, a width, and a height.',
    when: 'Concrete, gravel, or the air in a room when you are sizing HVAC.',
    shots: 'Three shots: length, width, then height. The meter sends one volume.',
    diagram: diagram('<path d="M70 28h80v36H70z"/><path d="M70 28l22-12h80l-22 12"/><path d="M150 28l22-12v36l-22 12"/>'),
  },
  {
    id: 'pythagoras',
    label: 'Pythagoras',
    kind: 'length',
    what: 'A length you cannot point at, worked out from the sides you can.',
    when: 'An exterior wall, or a tall ceiling, where the laser cannot hit the far end.',
    shots: 'Two or three shots that make a right triangle. The long side is the result.',
    diagram: diagram('<path d="M48 68h120L48 20z"/><path d="M48 56h12v12"/>'),
  },
];

export function modeById(id) {
  return MODES.find(m => m.id === id) || MODES[0];
}

export function matchesMode(reading, modeId) {
  if (!reading) return false;
  if (modeId === 'area') return reading.kind === 'area';
  if (modeId === 'volume') return reading.kind === 'volume';
  if (modeId === 'pythagoras') return reading.modeName === 'pythagoras' || reading.mode === 'pythagorean';
  return (reading.kind === 'length' || !reading.kind) && reading.modeName !== 'pythagoras' && reading.mode !== 'pythagorean';
}

function readJson(storage, key) {
  try {
    const raw = storage?.getItem?.(key);
    const obj = raw ? JSON.parse(raw) : null;
    return obj && typeof obj === 'object' ? obj : {};
  } catch { return {}; }
}

export function modeNeedsIntro(id, storage) {
  return !readJson(storage, SEEN_KEY)[id];
}

export function markModeSeen(id, storage) {
  const all = readJson(storage, SEEN_KEY);
  all[id] = true;
  storage?.setItem?.(SEEN_KEY, JSON.stringify(all));
  return all;
}

export function onboardingDone(storage) {
  return storage?.getItem?.(ONBOARD_KEY) === '1';
}

export function finishOnboarding(storage) {
  storage?.setItem?.(ONBOARD_KEY, '1');
}

export function rememberMeter(state, storage) {
  if (!state?.id && !state?.name) return null;
  const rec = { id: state.id || '', name: state.name || '' };
  storage?.setItem?.(LAST_S50_KEY, JSON.stringify(rec));
  return rec;
}

export function loadLastMeter(storage) {
  const rec = readJson(storage, LAST_S50_KEY);
  if (!rec.id && !rec.name) return null;
  return { id: rec.id || '', name: rec.name || '' };
}

/** Which bottom tab owns a hash. Every existing screen stays on one of the four. */
export function tabFor(hash) {
  const h = hash || '#/';
  if (h === '#/' || h === '#' || h.startsWith('#/measure') || h.startsWith('#/live')) return 'measure';
  if (h.startsWith('#/projects') || h.startsWith('#/p/') || h.startsWith('#/plan/') || h.startsWith('#/estimate/') || h.startsWith('#/report/') || h.startsWith('#/capture')) return 'projects';
  if (h.startsWith('#/tools') || h.startsWith('#/calc') || h.startsWith('#/compare') || h.startsWith('#/search')) return 'tools';
  if (h.startsWith('#/more') || h.startsWith('#/settings') || h.startsWith('#/ble') || h.startsWith('#/audit')) return 'more';
  return 'measure';
}

export const NAV = [
  { id: 'measure', href: '#/measure', label: 'Measure' },
  { id: 'projects', href: '#/projects', label: 'Projects' },
  { id: 'tools', href: '#/tools', label: 'Tools' },
  { id: 'more', href: '#/more', label: 'More' },
];
