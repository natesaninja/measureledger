/**
 * Guided trim job: walk the room, then every base, shoe, crown, and casing cut.
 * Lengths are metres. Corners are treated as 90 degrees. A jog, step, or return
 * is its own short piece. A run that stops at a tub or shower ends square.
 */

const IN_M = 0.0254;
const FT_M = 0.3048;
export const TRIM_KERF_M = 0.125 * IN_M;
export const DEFAULT_REVEAL_M = (3 / 16) * IN_M;
export const DEFAULT_CASING_M = 2.25 * IN_M;

export function createTrim() {
  return {
    phase: 'setup',
    roomName: 'Basement bathroom',
    types: { base: true, door: false, window: false, shoe: false, crown: false },
    stockFt: 16,
    wasteOn: true,
    revealM: DEFAULT_REVEAL_M,
    casingM: DEFAULT_CASING_M,
    walls: [],
    draft: null,
    casing: [],
    casingIndex: 0,
    history: [],
  };
}

function snapshot(trim) {
  const { history, ...rest } = trim;
  return JSON.parse(JSON.stringify(rest));
}

function commit(trim, next) {
  return { ...next, history: [...(trim.history || []), snapshot(trim)] };
}

export function trimRedo(trim) {
  const history = trim?.history || [];
  if (history.length) {
    const prev = history[history.length - 1];
    return { ...prev, history: history.slice(0, -1) };
  }
  if (trim?.phase === 'walk' && trim.draft?.ask === 'next' && trim.walls?.length) {
    const walls = trim.walls.slice(0, -1);
    return { ...trim, walls, draft: walls.length ? { ask: 'next', jog: false } : { ask: 'length', jog: false } };
  }
  return trim;
}

export function beginWalk(trim, setup) {
  const next = {
    ...trim,
    roomName: setup.roomName || 'Basement bathroom',
    types: { base: true, door: false, window: false, shoe: false, crown: false, ...setup.types },
    stockFt: [8, 12, 16].includes(setup.stockFt) ? setup.stockFt : 16,
    wasteOn: setup.wasteOn !== false,
    revealM: setup.revealM > 0 ? setup.revealM : DEFAULT_REVEAL_M,
    casingM: setup.casingM > 0 ? setup.casingM : DEFAULT_CASING_M,
    phase: 'walk',
    walls: [],
    draft: { ask: 'length', jog: false },
    casing: [],
    casingIndex: 0,
  };
  return commit(trim, next);
}

export function trimWaiting(trim) {
  if (!trim) return false;
  if (trim.phase === 'walk' && (trim.draft?.ask === 'length' || trim.draft?.ask === 'width')) return true;
  return trim.phase === 'casing';
}

function pushWall(trim) {
  const d = trim.draft;
  const opening = d.openingKind && d.openingKind !== 'none'
    ? { kind: d.openingKind, widthM: d.widthM }
    : null;
  return {
    lengthM: d.lengthM,
    corner: d.corner,
    jog: !!d.jog,
    opening,
  };
}

function casingQueue(trim) {
  const list = [];
  trim.walls.forEach((wall, wallIndex) => {
    const kind = wall.opening?.kind;
    if (kind === 'door' && trim.types.door) list.push({ kind, wallIndex, widthM: wall.opening.widthM, heightM: null });
    if (kind === 'window' && trim.types.window) list.push({ kind, wallIndex, widthM: wall.opening.widthM, heightM: null });
  });
  return list;
}

function finishWalk(trim) {
  const casing = casingQueue(trim);
  if (!casing.length) return { ...trim, phase: 'done', draft: null, casing: [], casingIndex: 0 };
  return { ...trim, phase: 'casing', draft: null, casing, casingIndex: 0 };
}

export function trimShot(trim, meters) {
  const n = Number(meters);
  if (!trim || !(n > 0)) return trim;
  if (trim.phase === 'walk' && trim.draft?.ask === 'length') {
    return commit(trim, { ...trim, draft: { ...trim.draft, lengthM: n, ask: 'corner' } });
  }
  if (trim.phase === 'walk' && trim.draft?.ask === 'width') {
    const draft = { ...trim.draft, widthM: n };
    const walls = trim.walls.concat(pushWall({ ...trim, draft }));
    return commit(trim, { ...trim, walls, draft: { ask: 'next', jog: false } });
  }
  if (trim.phase === 'casing') {
    const casing = trim.casing.map((c, i) => (i === trim.casingIndex ? { ...c, heightM: n } : c));
    const more = trim.casingIndex + 1 < casing.length;
    return commit(trim, {
      ...trim,
      casing,
      casingIndex: more ? trim.casingIndex + 1 : trim.casingIndex,
      phase: more ? 'casing' : 'done',
    });
  }
  return trim;
}

export function trimChoose(trim, choice) {
  if (!trim || trim.phase !== 'walk' || !trim.draft) return trim;
  const ask = trim.draft.ask;
  if (ask === 'corner' && (choice === 'inside' || choice === 'outside' || choice === 'stop')) {
    return commit(trim, { ...trim, draft: { ...trim.draft, corner: choice, ask: 'opening' } });
  }
  if (ask === 'opening' && choice === 'none') {
    const walls = trim.walls.concat(pushWall({ ...trim, draft: { ...trim.draft, openingKind: 'none' } }));
    return commit(trim, { ...trim, walls, draft: { ask: 'next', jog: false } });
  }
  if (ask === 'opening' && (choice === 'door' || choice === 'window' || choice === 'gap')) {
    return commit(trim, { ...trim, draft: { ...trim.draft, openingKind: choice, ask: 'width' } });
  }
  if (ask === 'next' && choice === 'add') {
    return commit(trim, { ...trim, draft: { ask: 'length', jog: false } });
  }
  if (ask === 'next' && choice === 'jog') {
    return commit(trim, { ...trim, draft: { ask: 'length', jog: true } });
  }
  if (ask === 'next' && choice === 'done') {
    if (!trim.walls.length) return trim;
    return commit(trim, finishWalk(trim));
  }
  return trim;
}

export function trimEdit(trim) {
  if (!trim || trim.phase !== 'done') return trim;
  return {
    ...trim,
    phase: 'walk',
    draft: trim.walls.length ? { ask: 'next', jog: false } : { ask: 'length', jog: false },
  };
}

export function trimPrompt(trim) {
  if (!trim || trim.phase === 'setup') return null;
  if (trim.phase === 'done') return null;
  if (trim.phase === 'casing') {
    const c = trim.casing[trim.casingIndex];
    const which = c?.kind === 'window' ? 'Window' : 'Door';
    return {
      kicker: `${which} ${trim.casingIndex + 1} of ${trim.casing.length}`,
      prompt: `${which} on wall ${c.wallIndex + 1}. Measure its height for the casing.`,
      hint: 'The width is the opening you already measured. Press the button on your meter, or type the height.',
      choices: [],
      waiting: true,
    };
  }
  const d = trim.draft;
  const n = trim.walls.length + (d?.ask === 'next' ? 0 : 1);
  if (d?.ask === 'length' && d.jog) {
    return {
      kicker: 'Jog, step, or return',
      prompt: 'Measure this short piece, even if it is only a few inches.',
      hint: 'A step in front of the shower, a jog, or a return becomes its own baseboard piece.',
      choices: [],
      waiting: true,
    };
  }
  if (d?.ask === 'length') {
    return {
      kicker: `Wall ${n}`,
      prompt: n === 1
        ? 'Start at the door and go clockwise. Measure this wall from corner to corner.'
        : `Measure wall ${n} from corner to corner.`,
      hint: 'Press the button on your meter, or type the number.',
      choices: [],
      waiting: true,
    };
  }
  if (d?.ask === 'corner') {
    return {
      kicker: d.jog ? 'End of the jog' : `End of wall ${n}`,
      prompt: 'What happens at the end of this piece?',
      hint: 'Inside is a normal room corner. Outside is a step or a jog. Stop if the trim ends at the tub or shower.',
      choices: [
        { id: 'inside', label: 'Inside corner' },
        { id: 'outside', label: 'Outside corner' },
        { id: 'stop', label: 'Stops at tub or shower' },
      ],
      waiting: false,
    };
  }
  if (d?.ask === 'opening') {
    return {
      kicker: d.jog ? 'This short piece' : `Wall ${n}`,
      prompt: 'Does baseboard have to skip a door, a window, or a tub?',
      hint: 'A tub or vanity gap is skipped. It does not get casing.',
      choices: [
        { id: 'none', label: 'Nothing to skip' },
        { id: 'door', label: 'Door' },
        { id: 'window', label: 'Window' },
        { id: 'gap', label: 'Tub or vanity' },
      ],
      waiting: false,
    };
  }
  if (d?.ask === 'width') {
    const name = d.openingKind === 'window' ? 'window' : d.openingKind === 'gap' ? 'tub or vanity' : 'door';
    return {
      kicker: `Opening on wall ${n}`,
      prompt: `Measure the width of the ${name}.`,
      hint: 'Baseboard stops on both sides of it. Press the button on your meter, or type the width.',
      choices: [],
      waiting: true,
    };
  }
  const jogs = trim.walls.filter(w => w.jog).length;
  const wallCount = trim.walls.length - jogs;
  return {
    kicker: `${wallCount} wall${wallCount === 1 ? '' : 's'}${jogs ? `, ${jogs} jog${jogs === 1 ? '' : 's'}` : ''} so far`,
    prompt: 'Add the next wall, add a short jog or step, or finish.',
    hint: 'Keep going clockwise until you are back at the door.',
    choices: [
      { id: 'add', label: 'Add wall' },
      { id: 'jog', label: 'Add a jog / step / return' },
      { id: 'done', label: 'Done' },
    ],
    waiting: false,
  };
}

function gcd(a, b) {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y) { const t = y; y = x % y; x = t; }
  return x || 1;
}

/** Nearest 1/16 inch, as feet and inches. */
export function formatSixteenth(meters) {
  let sixteenths = Math.round(Number(meters) / IN_M * 16);
  if (!Number.isFinite(sixteenths) || sixteenths < 0) sixteenths = 0;
  const ft = Math.floor(sixteenths / (12 * 16));
  const rem = sixteenths - ft * 12 * 16;
  const inches = Math.floor(rem / 16);
  const frac = rem % 16;
  const g = gcd(frac, 16);
  const fracTxt = frac ? ` ${frac / g}/${16 / g}` : '';
  const inchTxt = `${inches}${fracTxt}"`;
  return ft ? `${ft}' ${inchTxt}` : inchTxt;
}

function cutFor(corner) {
  if (corner === 'outside') return { kind: 'miter-out', label: '45° miter, outside' };
  if (corner === 'inside') return { kind: 'miter-in', label: '45° miter, inside', note: 'Cope this inside corner instead of the miter if you prefer.' };
  return { kind: 'square', label: 'square / butt' };
}

function startCut(prevCorner, closedStart) {
  if (closedStart === false) return cutFor('stop');
  if (!prevCorner || prevCorner === 'stop') return cutFor('stop');
  return cutFor(prevCorner);
}

export function layoutWalls(walls) {
  const segments = [];
  let x = 0;
  let y = 0;
  let dx = 1;
  let dy = 0;
  for (let i = 0; i < walls.length; i++) {
    const wall = walls[i];
    const len = wall.lengthM;
    const x2 = x + dx * len;
    const y2 = y + dy * len;
    segments.push({ wallIndex: i, x1: x, y1: y, x2, y2, lengthM: len, jog: !!wall.jog, corner: wall.corner });
    x = x2;
    y = y2;
    if (wall.corner === 'inside') { const ndx = -dy; const ndy = dx; dx = ndx; dy = ndy; }
    else if (wall.corner === 'outside') { const ndx = dy; const ndy = -dx; dx = ndx; dy = ndy; }
  }
  const perimeter = walls.reduce((s, w) => s + w.lengthM, 0);
  const gap = Math.hypot(x, y);
  const closed = walls.length >= 3 && gap <= Math.max(0.05, perimeter * 0.01);
  return { closed, segments, end: { x, y } };
}

function piece(fields) {
  return {
    lengthText: formatSixteenth(fields.lengthM),
    ...fields,
  };
}

function runPieces(wall, index, start, end, prefix, type, label) {
  const opening = wall.opening;
  const width = opening?.widthM || 0;
  if (opening && width > 0 && width < wall.lengthM - 1e-6) {
    const each = (wall.lengthM - width) / 2;
    return [
      piece({ id: '', type, typeLabel: label, prefix, wallIndex: index, jog: !!wall.jog, lengthM: each, start, end: cutFor('stop'), side: 'left' }),
      piece({ id: '', type, typeLabel: label, prefix, wallIndex: index, jog: !!wall.jog, lengthM: each, start: cutFor('stop'), end, side: 'right' }),
    ];
  }
  if (opening && width >= wall.lengthM - 1e-6) return [];
  return [piece({ id: '', type, typeLabel: label, prefix, wallIndex: index, jog: !!wall.jog, lengthM: wall.lengthM, start, end, side: 'full' })];
}

function numberPieces(list) {
  const counts = {};
  return list.map(p => {
    counts[p.prefix] = (counts[p.prefix] || 0) + 1;
    return { ...p, id: `${p.prefix}${counts[p.prefix]}` };
  });
}

export function packSticks(pieces, stockM, kerfM = TRIM_KERF_M) {
  const items = [...pieces].filter(p => p.lengthM > 0).sort((a, b) => b.lengthM - a.lengthM);
  const sticks = [];
  for (const p of items) {
    if (p.lengthM > stockM + 1e-9) {
      sticks.push({ cuts: [p], usedM: p.lengthM, leftoverM: stockM - p.lengthM, over: true });
      continue;
    }
    let stick = sticks.find(s => !s.over && s.leftoverM + 1e-9 >= p.lengthM + (s.cuts.length ? kerfM : 0));
    if (!stick) {
      stick = { cuts: [], usedM: 0, leftoverM: stockM, over: false };
      sticks.push(stick);
    }
    const kerf = stick.cuts.length ? kerfM : 0;
    stick.cuts.push(p);
    stick.usedM += p.lengthM + kerf;
    stick.leftoverM -= p.lengthM + kerf;
  }
  return sticks;
}

function profileTotals(pieces, stockM, wasteOn) {
  const netM = pieces.reduce((s, p) => s + p.lengthM, 0);
  const withWasteM = wasteOn ? netM * 1.1 : netM;
  const packed = packSticks(pieces, stockM);
  const byWaste = stockM > 0 ? Math.ceil(withWasteM / stockM - 1e-9) : 0;
  const sticks = Math.max(byWaste, packed.length);
  return { pieces, netM, withWasteM, packed, sticks, extraForWaste: Math.max(0, sticks - packed.length) };
}

export function buildTrimPlan(input) {
  const walls = input.walls || [];
  const layout = layoutWalls(walls);
  const stockM = (input.stockFt || 16) * FT_M;
  const reveal = input.revealM > 0 ? input.revealM : DEFAULT_REVEAL_M;
  const casingW = input.casingM > 0 ? input.casingM : DEFAULT_CASING_M;
  const base = [];
  const shoe = [];
  const crown = [];
  const casing = [];
  walls.forEach((wall, index) => {
    const prev = index === 0 ? (layout.closed ? walls[walls.length - 1].corner : null) : walls[index - 1].corner;
    const start = startCut(prev, index === 0 ? layout.closed : true);
    const end = cutFor(wall.corner);
    if (input.types?.base !== false) base.push(...runPieces(wall, index, start, end, 'B', 'base', 'Baseboard'));
    if (input.types?.shoe) shoe.push(...runPieces(wall, index, start, end, 'S', 'shoe', 'Shoe'));
    if (input.types?.crown) {
      crown.push(piece({
        id: '', type: 'crown', typeLabel: 'Crown', prefix: 'N', wallIndex: index, jog: !!wall.jog,
        lengthM: wall.lengthM, start, end, side: 'full',
      }));
    }
  });
  const openings = input.casing || [];
  openings.forEach(op => {
    if (!(op.heightM > 0)) return;
    if (op.kind === 'door' && !input.types?.door) return;
    if (op.kind === 'window' && !input.types?.window) return;
    const leg = op.heightM + reveal;
    const head = op.widthM + 2 * reveal + 2 * casingW;
    const miter = { kind: 'miter', label: '45° miter' };
    const square = cutFor('stop');
    const where = `${op.kind === 'window' ? 'Window' : 'Door'} on wall ${op.wallIndex + 1}`;
    casing.push(
      piece({ id: '', type: 'casing', typeLabel: 'Casing', prefix: 'C', wallIndex: op.wallIndex, lengthM: leg, start: square, end: miter, side: 'leg', note: where }),
      piece({ id: '', type: 'casing', typeLabel: 'Casing', prefix: 'C', wallIndex: op.wallIndex, lengthM: head, start: miter, end: miter, side: 'head', note: where }),
      piece({ id: '', type: 'casing', typeLabel: 'Casing', prefix: 'C', wallIndex: op.wallIndex, lengthM: leg, start: square, end: miter, side: 'leg', note: where }),
    );
  });
  const numbered = {
    base: numberPieces(base),
    shoe: numberPieces(shoe),
    crown: numberPieces(crown),
    casing: numberPieces(casing),
  };
  const profiles = {};
  for (const key of ['base', 'shoe', 'crown', 'casing']) {
    if (!numbered[key].length) continue;
    profiles[key] = profileTotals(numbered[key], stockM, input.wasteOn !== false);
  }
  const pieces = ['base', 'shoe', 'crown', 'casing'].flatMap(k => numbered[k]);
  const gaps = {};
  walls.forEach((w, i) => {
    if (w.opening?.widthM > 0 && w.opening.widthM < w.lengthM) gaps[i] = w.opening;
  });
  return {
    roomName: input.roomName || 'Room',
    stockFt: input.stockFt || 16,
    stockM,
    wasteOn: input.wasteOn !== false,
    revealM: reveal,
    casingM: casingW,
    layout,
    openings: gaps,
    profiles,
    pieces,
  };
}

export function trimPlan(trim) {
  if (!trim) return null;
  const casing = (trim.casing || []).map(c => ({ ...c }));
  trim.walls.forEach((wall, wallIndex) => {
    if (!wall.opening) return;
    if (casing.some(c => c.wallIndex === wallIndex)) return;
    if (wall.opening.heightM > 0) casing.push({ kind: wall.opening.kind, wallIndex, widthM: wall.opening.widthM, heightM: wall.opening.heightM });
  });
  return buildTrimPlan({ ...trim, casing });
}

const OPENING_WORD = { door: 'door', window: 'window', gap: 'gap' };
const CORNER_WORD = { inside: 'in', outside: 'out', stop: 'stop' };

/** Stretch a few-inch step so its label has room. Directions stay the same. */
export function diagramSegments(segments) {
  const out = [];
  for (const s of segments || []) {
    const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1) || s.lengthM || 0.01;
    const shown = Math.max(len, 0.85);
    const ux = (s.x2 - s.x1) / len || 1;
    const uy = (s.y2 - s.y1) / len || 0;
    const prev = out[out.length - 1];
    const x1 = prev ? prev.x2 : s.x1;
    const y1 = prev ? prev.y2 : s.y1;
    out.push({ ...s, x1, y1, x2: x1 + ux * shown, y2: y1 + uy * shown });
  }
  return out;
}

export function trimMapSvg(plan) {
  const segs = diagramSegments(plan?.layout?.segments || []);
  if (!segs.length) return '';
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of segs) {
    minX = Math.min(minX, s.x1, s.x2); maxX = Math.max(maxX, s.x1, s.x2);
    minY = Math.min(minY, s.y1, s.y2); maxY = Math.max(maxY, s.y1, s.y2);
  }
  const spanX = Math.max(maxX - minX, 0.2);
  const spanY = Math.max(maxY - minY, 0.2);
  const pad = 48;
  const noteH = 36;
  const width = 360;
  const height = Math.max(220, Math.round(width * (spanY / spanX)) + pad * 2) + noteH;
  const scale = Math.min((width - pad * 2) / spanX, (height - pad * 2 - noteH) / spanY);
  const ox = (width - spanX * scale) / 2;
  const oy = (height - spanY * scale) / 2;
  const pt = (x, y) => ({ x: ox + (x - minX) * scale, y: oy + (y - minY) * scale });
  const idsOn = (wallIndex, side) => (plan.pieces || [])
    .filter(p => p.wallIndex === wallIndex && p.type !== 'casing' && (side === 'any' || p.side === side || p.side === 'full'))
    .map(p => p.id);
  const lines = [];
  const texts = [];
  for (const seg of segs) {
    const a = pt(seg.x1, seg.y1);
    const b = pt(seg.x2, seg.y2);
    const opening = plan.openings?.[seg.wallIndex];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const draw = (t0, t1, dashed) => {
      const x1 = a.x + dx * t0;
      const y1 = a.y + dy * t0;
      const x2 = a.x + dx * t1;
      const y2 = a.y + dy * t1;
      lines.push(`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="currentColor" stroke-width="${dashed ? 1.5 : 2.5}"${dashed ? ' stroke-dasharray="6 4"' : ''}/>`);
      return { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
    };
    const labelAt = (p, text) => {
      if (!text) return;
      texts.push(`<text x="${p.x.toFixed(1)}" y="${(p.y - 8).toFixed(1)}" text-anchor="middle" font-size="11" fill="currentColor">${text}</text>`);
    };
    if (opening && opening.widthM > 0 && opening.widthM < seg.lengthM) {
      const mid = 0.5;
      const half = (opening.widthM / seg.lengthM) / 2;
      labelAt(draw(0, mid - half, false), idsOn(seg.wallIndex, 'left').join(' '));
      const gap = draw(mid - half, mid + half, true);
      texts.push(`<text x="${gap.x.toFixed(1)}" y="${(gap.y + 14).toFixed(1)}" text-anchor="middle" font-size="11" fill="currentColor">${OPENING_WORD[opening.kind] || 'gap'}</text>`);
      labelAt(draw(mid + half, 1, false), idsOn(seg.wallIndex, 'right').join(' '));
    } else {
      labelAt(draw(0, 1, false), idsOn(seg.wallIndex, 'any').join(' '));
    }
    const end = pt(seg.x2, seg.y2);
    const word = CORNER_WORD[seg.corner] || '';
    if (word) texts.push(`<text x="${end.x.toFixed(1)}" y="${(end.y + 16).toFixed(1)}" text-anchor="middle" font-size="11" fill="currentColor">${word}</text>`);
  }
  const note1 = plan.layout.closed ? 'Not to scale.' : 'Did not close. Not to scale.';
  const note2 = 'Short pieces are drawn bigger so you can read them.';
  return `<svg class="trim-map" viewBox="0 0 ${width} ${height}" role="img" aria-label="Trim map">
  <rect width="100%" height="100%" fill="none"/>
  ${lines.join('\n  ')}
  ${texts.join('\n  ')}
  <text x="12" y="${height - 26}" font-size="11" fill="currentColor">${note1}</text>
  <text x="12" y="${height - 12}" font-size="11" fill="currentColor">${note2}</text>
</svg>`;
}

