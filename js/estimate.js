/** Offline material takeoff. Lengths are metres. Nothing here needs a network or an API key. */
import { M_PER } from './units.js';

export const DOOR_W_M = 3 * M_PER.ft;
export const DOOR_H_M = 6.8 * M_PER.ft;
export const WINDOW_W_M = 3 * M_PER.ft;
export const WINDOW_H_M = 4 * M_PER.ft;
export const DEFAULT_COATS = 2;
export const DEFAULT_COVERAGE_SQFT = 350;
export const DEFAULT_WASTE = 0.10;
export const TILE_WASTE = 0.15;
export const SHEET_SQFT = { '4x8': 32, '4x12': 48 };
/** Rough joint tape: one long edge and one short edge of a 4x8 sheet. */
export const TAPE_FT_PER_SHEET = 16;
/** About one screw per square foot of a 4x8 sheet. */
export const SCREWS_PER_SHEET = 32;
/** All-purpose compound, about one gallon per 100 sq ft of board. */
export const MUD_SQFT_PER_GAL = 100;
export const TRIM_STOCK_FT = [8, 12, 16];

const sqft = m2 => m2 / (M_PER.ft ** 2);
const ceilStep = (n, step) => Math.ceil(n / step - 1e-9) * step;

function openings(list, count, widthM, heightM) {
  const measured = Array.isArray(list) ? list.filter(o => o && o.widthM > 0 && o.heightM > 0) : [];
  const n = Number.isFinite(+count) ? Math.max(0, Math.floor(+count)) : measured.length;
  const out = [];
  for (let i = 0; i < n; i++) out.push(measured[i] || { widthM, heightM });
  return out;
}

/** Perimeter, floor, net wall (openings removed), and ceiling. A plan shape supplies its own floor and perimeter. */
export function roomGeometry(input = {}) {
  const shaped = input.useShape && Number.isFinite(+input.floorM2) && Number.isFinite(+input.perimeterM);
  const lengthM = +input.lengthM || 0;
  const widthM = +input.widthM || 0;
  const heightM = +input.heightM || 0;
  const doors = openings(input.doors, input.doorCount, input.doorWidthM ?? DOOR_W_M, input.doorHeightM ?? DOOR_H_M);
  const windows = openings(input.windows, input.windowCount, input.windowWidthM ?? WINDOW_W_M, input.windowHeightM ?? WINDOW_H_M);
  const perimeterM = shaped ? +input.perimeterM : 2 * (lengthM + widthM);
  const floorM2 = shaped ? +input.floorM2 : lengthM * widthM;
  const grossWallM2 = perimeterM * heightM;
  const openingM2 = [...doors, ...windows].reduce((s, o) => s + o.widthM * o.heightM, 0);
  const doorWidthM = doors.reduce((s, o) => s + o.widthM, 0);
  return {
    lengthM, widthM, heightM, doors, windows,
    perimeterM, floorM2, grossWallM2,
    openingM2, netWallM2: Math.max(0, grossWallM2 - openingM2),
    ceilingM2: floorM2, doorWidthM,
  };
}

export function estimatePaint(geom, { coats = DEFAULT_COATS, coverageSqFtPerGal = DEFAULT_COVERAGE_SQFT, ceiling = false, roundTo = 'quart' } = {}) {
  const areaM2 = geom.netWallM2 + (ceiling ? geom.ceilingM2 : 0);
  const areaSqFt = sqft(areaM2);
  const exactGallons = coverageSqFtPerGal > 0 ? areaSqFt * coats / coverageSqFtPerGal : 0;
  const step = roundTo === 'gallon' ? 1 : 0.25;
  return { areaM2, areaSqFt, coats, coverageSqFtPerGal, ceiling, roundTo, exactGallons, gallons: ceilStep(exactGallons, step) };
}

export function estimateDrywall(geom, { sheet = '4x8', waste = DEFAULT_WASTE, ceiling = false } = {}) {
  const areaM2 = geom.netWallM2 + (ceiling ? geom.ceilingM2 : 0);
  const areaSqFt = sqft(areaM2);
  const sheetSqFt = SHEET_SQFT[sheet] || SHEET_SQFT['4x8'];
  const sheets = Math.ceil(areaSqFt * (1 + waste) / sheetSqFt - 1e-9);
  return {
    areaM2, areaSqFt, sheet, sheetSqFt, waste, ceiling, sheets,
    tapeFt: sheets * TAPE_FT_PER_SHEET,
    screws: sheets * SCREWS_PER_SHEET,
    mudGallons: Math.ceil(areaSqFt / MUD_SQFT_PER_GAL - 1e-9),
  };
}

export function estimateFlooring(geom, { waste = DEFAULT_WASTE, boxSqFt = null } = {}) {
  const areaSqFt = sqft(geom.floorM2);
  const withWasteSqFt = areaSqFt * (1 + waste);
  const boxes = boxSqFt > 0 ? Math.ceil(withWasteSqFt / boxSqFt - 1e-9) : null;
  return { areaM2: geom.floorM2, areaSqFt, waste, withWasteSqFt, withWasteM2: geom.floorM2 * (1 + waste), boxSqFt: boxSqFt > 0 ? boxSqFt : null, boxes };
}

export function estimateTrim(geom, stocks = TRIM_STOCK_FT) {
  const linearFt = Math.max(0, geom.perimeterM / M_PER.ft - geom.doorWidthM / M_PER.ft);
  return {
    linearFt, linearM: linearFt * M_PER.ft,
    pieces: stocks.map(stockFt => ({ stockFt, pieces: linearFt === 0 ? 0 : Math.ceil(linearFt / stockFt - 1e-9) })),
  };
}

export function estimateRoom(input = {}) {
  const geom = roomGeometry(input);
  const paint = estimatePaint(geom, input);
  const drywall = estimateDrywall(geom, { sheet: input.sheet, waste: input.waste, ceiling: input.drywallCeiling });
  const flooring = estimateFlooring(geom, { waste: input.flooringWaste, boxSqFt: input.boxSqFt });
  const trim = estimateTrim(geom, input.stocks);
  return { geometry: geom, paint, drywall, flooring, trim };
}
