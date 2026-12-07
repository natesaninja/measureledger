import test from 'node:test';
import assert from 'node:assert/strict';
import { formatLength } from '../js/units.js';
import { buildXLSX, unzipStore } from '../js/xlsx.js';
import {
  createDimension, denormalizePoint, dimensionCaption, dimensionExportRows, dimensionGeometry,
  dimensionsOf, editDimension, hitDimension, moveDimension, normalizePoint, parseDimensionInput,
  readAnnotations, setDimensionEnd,
} from '../js/annotate.js';

test('normalize and denormalize round-trip and clamp to the photo', () => {
  const n = normalizePoint(37, 81, 200, 100);
  assert.ok(Math.abs(n.x - 0.185) < 1e-12);
  assert.ok(Math.abs(n.y - 0.81) < 1e-12);
  const back = denormalizePoint(n.x, n.y, 200, 100);
  assert.ok(Math.abs(back.x - 37) < 1e-9);
  assert.ok(Math.abs(back.y - 81) < 1e-9);
  assert.deepEqual(normalizePoint(-10, 500, 100, 100), { x: 0, y: 1 });
  assert.deepEqual(normalizePoint(0, 0, 0, 0), { x: 0, y: 0 });
});

test('typed lengths convert to meters and captions follow the display unit', () => {
  const ten = parseDimensionInput('10 ft');
  assert.equal(ten.unit, 'ft');
  assert.ok(Math.abs(ten.value - 3.048) < 1e-12);
  const mm = dimensionCaption({ t: 'dim', x1: 0, y1: 0, x2: 1, y2: 0, value: ten.value, unit: 'ft', label: 'Wall' }, m => formatLength(m, 'mm'));
  assert.equal(mm, 'Wall 3048 mm');
  // 1.241 m is 4.072 ft at three decimal places, including the trailing place.
  const feet = dimensionCaption({ t: 'dim', x1: 0, y1: 0, x2: 1, y2: 0, value: 1.241, unit: 'm', label: '' }, m => formatLength(m, 'ft', { ftDigits: 3 }));
  assert.equal(feet, '4.072 ft');
  const held = dimensionCaption({ t: 'dim', x1: 0, y1: 0, x2: 1, y2: 0, value: 4.1 * 0.3048, unit: 'ft', label: 'Opening' }, m => formatLength(m, 'ft', { ftDigits: 3 }));
  assert.equal(held, 'Opening 4.100 ft');
  assert.equal(parseDimensionInput('nope'), null);
  assert.equal(createDimension(0.2, 0.2, 0.2, 0.2, ten, 'Zero'), null);
});

test('old photos without annotations still load, and a dimension can be moved', () => {
  assert.deepEqual(readAnnotations(null), []);
  assert.deepEqual(readAnnotations({}), []);
  assert.deepEqual(readAnnotations({ annotations: null }), []);
  const arrow = { t: 'arrow', x1: 0.1, y1: 0.1, x2: 0.5, y2: 0.5 };
  const dim = createDimension(0.2, 0.3, 0.8, 0.3, { value: 2.5, unit: 'm' }, 'Sink');
  const rec = { annotations: [arrow, dim, { t: 'note' }] };
  assert.equal(readAnnotations(rec).length, 3);
  assert.equal(readAnnotations(rec)[0].t, 'arrow');
  assert.equal(dimensionsOf(rec).length, 1);
  assert.equal(dimensionsOf(rec)[0].label, 'Sink');
  assert.equal(dimensionsOf({ annotations: [{ t: 'dim', x1: 0, y1: 0 }] }).length, 0);
  const edited = editDimension(dim, parseDimensionInput('8 ft'), 'Vanity');
  assert.ok(Math.abs(edited.value - 2.4384) < 1e-12);
  assert.equal(edited.unit, 'ft');
  assert.equal(edited.label, 'Vanity');
  assert.equal(edited.x1, dim.x1);
  const slid = moveDimension(dim, 0.5, 0);
  assert.ok(Math.abs(Math.max(slid.x1, slid.x2) - 1) < 1e-12);
  assert.ok(slid.x1 >= 0 && slid.x2 <= 1);
  assert.equal(setDimensionEnd(dim, 'b', 1.4, -0.2).x2, 1);
  assert.equal(setDimensionEnd(dim, 'b', 1.4, -0.2).y2, 0);
  const rows = dimensionExportRows([{ name: 'Bath', ...rec }], m => formatLength(m, 'm'));
  assert.equal(rows[0][0], 'Photo');
  assert.equal(rows[1][0], 'Bath');
  assert.equal(rows[1][1], 'Sink');
  assert.equal(rows[1][3], 2.5);
  assert.deepEqual(dimensionExportRows([{}]).length, 1);
});

test('flatten geometry puts arrowheads on both ends and a label on the span', () => {
  const dim = createDimension(0.25, 0.5, 0.75, 0.5, { value: 1, unit: 'm' }, 'Width');
  const geo = dimensionGeometry(dim, 200, 100, { text: 'Width 3.281 ft', textWidth: 80, fontSize: 16 });
  assert.equal(geo.x1, 50);
  assert.equal(geo.y1, 50);
  assert.equal(geo.x2, 150);
  assert.equal(geo.y2, 50);
  assert.deepEqual(geo.heads[0][0], { x: 50, y: 50 });
  assert.deepEqual(geo.heads[1][0], { x: 150, y: 50 });
  assert.ok(geo.heads[0][1].x > 50);
  assert.ok(geo.heads[1][1].x < 150);
  assert.ok(geo.label.w > 80);
  assert.ok(geo.label.x >= 0 && geo.label.x + geo.label.w <= 200);
  assert.ok(geo.label.y >= 0 && geo.label.y + geo.label.h <= 100);
  assert.equal(geo.label.text, 'Width 3.281 ft');
  assert.equal(hitDimension(dim, 0.25, 0.5, 200, 100, 14), 'a');
  assert.equal(hitDimension(dim, 0.75, 0.5, 200, 100, 14), 'b');
  assert.equal(hitDimension(dim, 0.5, 0.5, 200, 100, 14), 'line');
  assert.equal(hitDimension(dim, 0.5, 0.9, 200, 100, 14), '');
});

test('a flattened png can ride in the spreadsheet without changing a plain workbook', () => {
  const plain = unzipStore(buildXLSX([{ name: 'Measurements', rows: [['Label'], ['Wall']] }]));
  assert.equal(plain['xl/media/image1.png'], undefined);
  assert.ok(!plain['xl/worksheets/sheet1.xml'].includes('<drawing'));
  const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]);
  const withPhoto = unzipStore(buildXLSX(
    [{ name: 'Photo dimensions', rows: [['Photo', 'Label'], ['Kitchen', 'Wall']] }],
    { images: [{ data: png, width: 20, height: 10 }] },
  ));
  assert.ok(withPhoto['xl/media/image1.png']);
  assert.ok(withPhoto['xl/drawings/drawing1.xml'].includes('r:embed="rId1"'));
  assert.ok(withPhoto['xl/worksheets/sheet1.xml'].includes('<drawing'));
  assert.ok(withPhoto['[Content_Types].xml'].includes('image/png'));
});
