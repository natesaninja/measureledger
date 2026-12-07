import test from 'node:test';
import assert from 'node:assert/strict';
import { M_PER } from '../js/units.js';
import { estimateRoom } from '../js/estimate.js';
import { askGrok, grokBrief, grokPayload, GROK_MODEL } from '../js/grok.js';
import { parseImport, toCSV } from '../js/csv.js';

/*
 * Hand check, 12 × 10 × 8 ft, one 3 × 6.8 ft door, one 3 × 4 ft window.
 * Perimeter 2×(12+10) = 44 ft. Floor 120 sq ft. Gross walls 44×8 = 352 sq ft.
 * Openings 3×6.8 + 3×4 = 20.4 + 12 = 32.4 sq ft. Net walls 319.6 sq ft.
 * Paint, 2 coats, 350 sq ft/gal, no ceiling: 319.6×2/350 = 1.8262857 gal → 2.000 gal (quart) or 2 gal.
 * Drywall 4×8, 10% waste: 319.6/32×1.1 = 10.98625 → 11 sheets.
 * Tape 11×16 = 176 ft. Screws 11×32 = 352. Mud ceil(319.6/100) = 4 gal.
 * Flooring 10% waste: 120×1.1 = 132 sq ft. Baseboard 44−3 = 41 ft → 6 of 8 ft, 4 of 12 ft, 3 of 16 ft.
 */
const FT = M_PER.ft;
const room = {
  lengthM: 12 * FT, widthM: 10 * FT, heightM: 8 * FT,
  doorCount: 1, windowCount: 1,
  coats: 2, coverageSqFtPerGal: 350, ceiling: false, roundTo: 'quart',
  sheet: '4x8', waste: 0.10,
  flooringWaste: 0.10,
};

test('12x10x8 ft with one door and one window matches the hand check', () => {
  const est = estimateRoom(room);
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);
  near(est.geometry.perimeterM / FT, 44);
  near(est.geometry.floorM2 / FT ** 2, 120);
  near(est.geometry.netWallM2 / FT ** 2, 319.6);
  near(est.paint.exactGallons, 319.6 * 2 / 350);
  assert.equal(est.paint.gallons, 2);
  assert.equal(estimateRoom({ ...room, roundTo: 'gallon' }).paint.gallons, 2);
  assert.equal(est.drywall.sheets, 11);
  assert.equal(est.drywall.tapeFt, 176);
  assert.equal(est.drywall.screws, 352);
  assert.equal(est.drywall.mudGallons, 4);
  near(est.flooring.withWasteSqFt, 132);
  assert.equal(est.flooring.boxes, null);
  assert.equal(estimateRoom({ ...room, boxSqFt: 20 }).flooring.boxes, 7);
  near(est.trim.linearFt, 41);
  assert.deepEqual(est.trim.pieces.map(p => p.pieces), [6, 4, 3]);
  const tile = estimateRoom({ ...room, flooringWaste: 0.15 });
  near(tile.flooring.withWasteSqFt, 138);
});

test('a saved estimate can ride along in the CSV without becoming a measurement', () => {
  const csv = toCSV([], 'ft', true, 3, [{ room: 'Kitchen', result: 'Paint 2.000 gal' }]);
  const parsed = parseImport(csv);
  assert.equal(parsed.items.length, 0);
  assert.equal(parsed.errors.length, 0);
  assert.match(csv, /Paint 2\.000 gal/);
});

test('Ask Grok sends only the room, the estimate, and the question', async () => {
  assert.equal(GROK_MODEL, 'grok-4.20-non-reasoning');
  const est = estimateRoom(room);
  const brief = grokBrief(est);
  const body = grokPayload(brief, 'what else do I need to tile this bathroom?');
  const packed = JSON.stringify(body);
  assert.equal(body.model, GROK_MODEL);
  assert.match(packed, /tile this bathroom/);
  assert.doesNotMatch(packed, /photo|apiKey|xai-|backup/i);
  let seen;
  const res = await askGrok({
    key: 'test-key', brief, question: 'mud?',
    fetchImpl: async (url, init) => {
      seen = { url, auth: init.headers.Authorization, body: init.body };
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'Buy tape.' } }] }) };
    },
  });
  assert.equal(res.text, 'Buy tape.');
  assert.equal(seen.auth, 'Bearer test-key');
  assert.doesNotMatch(seen.body, /test-key/);
  assert.equal((await askGrok({ key: '', brief })).error, 'Add your xAI key in Settings.');
  assert.match((await askGrok({ key: 'k', brief, fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({}) }) })).error, /401/);
  assert.match((await askGrok({ key: 'k', brief, fetchImpl: async () => ({ ok: false, status: 429, json: async () => ({}) }) })).error, /429/);
  assert.match((await askGrok({ key: 'k', brief, fetchImpl: async () => { throw new Error('offline'); } })).error, /network/i);
});
