import test from 'node:test';
import assert from 'node:assert/strict';
import { M_PER } from '../js/units.js';
import { shoelace, solveRoom } from '../js/sketch-geom.js';
import { planDXF } from '../js/dxf.js';
import { estimateRoom } from '../js/estimate.js';
import { toCSV, parseImport } from '../js/csv.js';
import {
  CLOSURE_ABS_IN_M, CLOSURE_ABS_MM_M, CLOSURE_PERCENT, PRESETS, closureWarning, dependentMismatches,
  distributeClosure, ensureTurns, polygonFromWalls, presetShape, solveDependent,
} from '../js/shape.js';

const FT = M_PER.ft;
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} != ${b}`);

test('shoelace area of the L, U, and T presets', () => {
  // L: 20 ft by 16 ft with an 8 ft by 8 ft corner missing. Area 20×8 + 12×8 = 256 sq ft.
  const l = polygonFromWalls(PRESETS.l.lengths, PRESETS.l.turns);
  near(l.gap, 0, 1e-9);
  near(l.area / FT ** 2, 256, 1e-6);
  near(Math.abs(shoelace(l.pts)) / FT ** 2, 256, 1e-6);
  const solved = solveDependent([20, 8, 8, 8, null, null].map(v => v == null ? null : v * FT), PRESETS.l.turns);
  near(solved.lengths[4] / FT, 12);
  near(solved.lengths[5] / FT, 16);
  assert.equal(solved.derived[4], true);
  assert.equal(solved.derived[0], false);
  // U: 4 m by 3 m with a 2 m × 1.2 m bay. Area 4×3 − 2×1.2 = 9.6 m².
  const u = polygonFromWalls(PRESETS.u.lengths, PRESETS.u.turns);
  near(u.gap, 0, 1e-9);
  near(u.area, 9.6, 1e-9);
  // T: crossbar 4 m × 1 m plus a 1.5 m × 1.5 m stem. Area 4 + 2.25 = 6.25 m².
  const t = polygonFromWalls(PRESETS.t.lengths, PRESETS.t.turns);
  near(t.gap, 0, 1e-9);
  near(t.area, 6.25, 1e-9);
});

test('closure warns above 0.5% of the perimeter or 1 in / 25 mm, and the error can be shared', () => {
  assert.equal(CLOSURE_PERCENT, 0.005);
  assert.equal(CLOSURE_ABS_IN_M, 0.0254);
  assert.equal(CLOSURE_ABS_MM_M, 0.025);
  const lengths = PRESETS.l.lengths.slice();
  assert.equal(closureWarning(0, 72 * FT, 'ftin'), null);
  // A short run: 0.5% of 2 m is 10 mm, so the 1 inch / 25 mm floor binds.
  assert.equal(closureWarning(CLOSURE_ABS_IN_M, 2, 'ft'), null);
  assert.equal(closureWarning(CLOSURE_ABS_IN_M + 1e-4, 2, 'in').code, 'closure');
  assert.equal(closureWarning(CLOSURE_ABS_MM_M, 2, 'm'), null);
  assert.equal(closureWarning(CLOSURE_ABS_MM_M + 1e-4, 2, 'mm').code, 'closure');
  // The L's perimeter is 72 ft, so 0.5% is 0.36 ft. A half-foot miss on the 12 ft wall warns.
  lengths[4] = 12.5 * FT;
  const open = polygonFromWalls(lengths, PRESETS.l.turns);
  near(open.gap / FT, 0.5, 1e-6);
  assert.equal(closureWarning(open.gap, lengths.reduce((s, n) => s + n, 0), 'ft').code, 'closure');
  const fixed = distributeClosure(lengths, PRESETS.l.turns);
  const closed = polygonFromWalls(fixed, PRESETS.l.turns);
  near(closed.gap, 0, 1e-6);
  const miss = dependentMismatches(lengths, PRESETS.l.turns, 'ft');
  assert.ok(miss.some(m => m.index === 4));
});

test('a rectangle shape matches the length-times-width estimate, and an old rectangle still loads', () => {
  const shape = {
    lengthM: 12 * FT, widthM: 10 * FT, heightM: 8 * FT,
    useShape: true, floorM2: 120 * FT ** 2, perimeterM: 44 * FT,
    doorCount: 1, windowCount: 1,
    coats: 2, coverageSqFtPerGal: 350, ceiling: false, roundTo: 'quart',
    sheet: '4x8', waste: 0.10, flooringWaste: 0.10,
  };
  const typed = estimateRoom({ ...shape, useShape: false });
  const fromPlan = estimateRoom(shape);
  near(fromPlan.geometry.floorM2, typed.geometry.floorM2);
  near(fromPlan.geometry.perimeterM, typed.geometry.perimeterM);
  near(fromPlan.geometry.netWallM2, typed.geometry.netWallM2);
  near(fromPlan.paint.exactGallons, typed.paint.exactGallons);
  assert.equal(fromPlan.paint.gallons, typed.paint.gallons);
  assert.equal(fromPlan.drywall.sheets, typed.drywall.sheets);
  const legacy = {
    pts: [{ x: 0, y: 0 }, { x: 12 * FT, y: 0 }, { x: 12 * FT, y: 10 * FT }, { x: 0, y: 10 * FT }],
    closed: true, walls: [{}, {}, {}, {}], openings: [], height: 8 * FT, offset: { x: 0, y: 0 },
  };
  const before = legacy.pts.map(p => ({ ...p }));
  const turns = ensureTurns(legacy);
  assert.deepEqual(turns, [90, 90, 90, 90]);
  assert.deepEqual(legacy.pts, before);
  near(solveRoom(legacy, () => null).area / FT ** 2, 120);
  const dxf = planDXF([{ ...presetShape('l'), name: 'L room', floor: 'Ground', height: 2.4, openings: [], offset: { x: 0, y: 0 } }], [solveRoom({ ...presetShape('l'), height: 2.4, openings: [], offset: { x: 0, y: 0 } }, () => null)]);
  assert.ok(dxf.includes('\n0\nPOLYLINE\n'));
  assert.ok(dxf.includes('\n70\n1\n'));
  assert.ok(dxf.includes('\n0\nSEQEND\n'));
  assert.ok(dxf.includes(PRESETS.l.lengths[0].toFixed(4)));
  const csv = toCSV([], 'ft', false, 3, null, [{ room: 'L room', wall: 'A', length: PRESETS.l.lengths[0], source: 'measured' }]);
  const back = parseImport(csv);
  assert.equal(back.items.length, 0);
  assert.ok(csv.includes('wall,L room,A'));
});
