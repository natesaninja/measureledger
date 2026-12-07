import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { newRoom } from '../js/sketch-geom.js';
import { presetShape } from '../js/shape.js';
import { parseScanFile } from '../js/scan-import.js';
import { estimateRoom } from '../js/estimate.js';
import { formatLength } from '../js/units.js';
import { buildReportModel, deliverPdf, estimateDetail, renderReportPdf } from '../js/pdf-report.js';
import { pdfPageCount } from '../js/pdf-doc.js';

const TINY_JPEG = Uint8Array.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43, 0x00,
  0x08, 0x06, 0x06, 0x07, 0x06, 0x05, 0x08, 0x07, 0x07, 0x07, 0x09, 0x09, 0x08, 0x0a, 0x0c, 0x14, 0x0d, 0x0c, 0x0b, 0x0b, 0x0c, 0x19, 0x12, 0x13, 0x0f, 0x14, 0x1d, 0x1a, 0x1f, 0x1e, 0x1d, 0x1a, 0x1c, 0x1c, 0x20, 0x24, 0x2e, 0x27, 0x20, 0x22, 0x2c, 0x23, 0x1c, 0x1c, 0x28, 0x37, 0x29, 0x2c, 0x30, 0x31, 0x34, 0x34, 0x34, 0x1f, 0x27, 0x39, 0x3d, 0x38, 0x32, 0x3c, 0x2e, 0x33, 0x34, 0x32, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xc4, 0x00, 0x1f, 0x00, 0x00, 0x01, 0x05, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b, 0xff, 0xc4, 0x00, 0xb5, 0x10, 0x00, 0x02, 0x01, 0x03, 0x03, 0x02, 0x04, 0x03, 0x05, 0x05, 0x04, 0x04, 0x00, 0x00, 0x01, 0x7d, 0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa, 0xff, 0xda, 0x00, 0x08, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x3f, 0x00, 0xfb, 0xff, 0xd9,
]);

const ft = m => formatLength(m, 'ft', { ftDigits: 3 });

function kitchen() {
  const room = newRoom({ id: 'kit', name: 'Kitchen', floor: 'Basement', height: 2.4384, projectId: 'p1' });
  Object.assign(room, presetShape('l'));
  const lengths = [20, 8, 8, 8, 12, 16].map(n => n * 0.3048);
  room.walls = lengths.map(length => ({ length }));
  return room;
}

function polycamLiving() {
  const text = readFileSync(new URL('./fixtures/rect-openings.json', import.meta.url), 'utf8');
  const src = parseScanFile(text, 'living.json').rooms[0];
  const room = newRoom({ id: 'liv', name: src.name, floor: 'Main', height: src.height, projectId: 'p1' });
  Object.assign(room, { pts: src.pts, closed: true, turns: src.turns, walls: src.walls, openings: src.openings, scanSource: 'roomplan' });
  return room;
}

test('report sections keep units, shots, scan rooms, and saved Grok text', () => {
  const kit = kitchen();
  const liv = polycamLiving();
  const kitEst = estimateRoom({ useShape: true, floorM2: 23.78317824, perimeterM: 21.9456, heightM: 2.4384, doorCount: 0, windowCount: 0, doors: [], windows: [] });
  const model = buildReportModel({
    project: { name: 'Oak Street', description: '12 Oak Street' },
    rooms: [kit, liv],
    measurements: [{
      id: 'm1', group: 'Kitchen', label: 'North wall', value: 6.096, kind: 'length',
      shots: [{ value: 6.095 }, { value: 6.097 }], spread: 0.002,
    }],
    calcs: [
      { type: 'estimate', title: 'Materials · Kitchen', roomId: 'kit', detail: estimateDetail(kitEst), grok: 'Buy the primer first.' },
      { type: 'estimate', title: 'Materials · Living room', roomId: 'liv', result: 'saved without a reply' },
    ],
    photos: [{ measurementId: 'm1', caption: 'North wall', jpeg: TINY_JPEG }],
    branding: { name: 'Nathan', company: 'Oak Jobs', phone: '555-0100', page: 'letter' },
    unit: 'ft', ftDigits: 3, date: '2026-12-07',
  });
  assert.deepEqual(model.sections.map(s => s.kind), ['cover', 'room', 'room', 'summary']);
  assert.equal(model.sections[0].title, 'Oak Street');
  assert.equal(model.sections[0].address, '12 Oak Street');
  assert.equal(model.sections[0].branding.name, 'Nathan');
  const kitchenSection = model.sections[1];
  const living = model.sections[2];
  assert.equal(kitchenSection.name, 'Kitchen');
  assert.equal(kitchenSection.imported, false);
  assert.equal(kitchenSection.walls[0].lengthText, '20.000 ft');
  assert.equal(kitchenSection.measurements[0].valueText, ft(6.096));
  assert.equal(kitchenSection.measurements[0].shotsText, `${ft(6.095)}, ${ft(6.097)}`);
  assert.equal(kitchenSection.measurements[0].spreadText, ft(0.002));
  assert.equal(kitchenSection.measurements[0].shotsText, '19.997 ft, 20.003 ft');
  assert.equal(kitchenSection.measurements[0].spreadText, '0.007 ft');
  assert.equal(kitchenSection.estimate.grok, 'Buy the primer first.');
  assert.equal(kitchenSection.estimate.saved, true);
  assert.equal(living.name, 'Living room');
  assert.equal(living.imported, true);
  assert.equal(living.walls.length, 4);
  assert.equal(living.walls[0].source, 'scan');
  assert.equal(living.walls[0].lengthText, '13.123 ft');
  assert.equal(living.walls[0].scanText, '13.123 ft');
  assert.equal(living.openings, undefined);
  assert.equal(living.plan.openings.length, 2);
  assert.equal(living.estimate.grok, null);
  assert.equal(living.estimate.saved, false);
  assert.equal(living.photos.length, 0);
  assert.equal(kitchenSection.photos.length, 1);
  const livEst = estimateRoom({
    useShape: true, floorM2: 12, perimeterM: 14, heightM: liv.height || 2.4,
    doorCount: 1, windowCount: 1,
    doors: [{ widthM: 0.9, heightM: 2.1 }], windows: [{ widthM: 0.8, heightM: 1.2 }],
  });
  assert.equal(model.totals.paintGallons, kitEst.paint.gallons + livEst.paint.gallons);
  assert.equal(model.totals.drywallSheets, kitEst.drywall.sheets + livEst.drywall.sheets);
  assert.ok(Math.abs(model.totals.flooringM2 - (kitEst.flooring.withWasteM2 + livEst.flooring.withWasteM2)) < 1e-9);
  assert.ok(Math.abs(model.totals.trimM - (kitEst.trim.linearM + livEst.trim.linearM)) < 1e-6);
  assert.match(living.assumptions.join(' '), /Default assumptions/);
  assert.match(kitchenSection.assumptions.join(' '), /Saved on this project/);
});

test('fixture PDF has a header, trailer, and one page per section', () => {
  const kit = kitchen();
  const liv = polycamLiving();
  const kitEst = estimateRoom({ useShape: true, floorM2: 23.78317824, perimeterM: 21.9456, heightM: 2.4384, doorCount: 0, windowCount: 0, doors: [], windows: [] });
  const model = buildReportModel({
    project: { name: 'Oak Street', description: '12 Oak Street' },
    rooms: [kit, liv],
    measurements: [{ id: 'm1', group: 'Kitchen', label: 'North wall', value: 6.096, shots: [{ value: 6.095 }, { value: 6.097 }], spread: 0.002 }],
    calcs: [{ type: 'estimate', roomId: 'kit', title: 'Materials · Kitchen', detail: estimateDetail(kitEst), grok: 'Buy the primer first.' }],
    photos: [{ measurementId: 'm1', caption: 'North wall', jpeg: TINY_JPEG }],
    branding: { name: 'Nathan', company: 'Oak Jobs', phone: '555-0100' },
    unit: 'ft', ftDigits: 3, date: '2026-12-07',
  });
  const bytes = renderReportPdf(model);
  const text = new TextDecoder('latin1').decode(bytes);
  assert.equal(text.startsWith('%PDF-1.4'), true);
  assert.match(text, /trailer/);
  assert.match(text, /startxref/);
  assert.match(text, /%%EOF/);
  assert.equal(pdfPageCount(bytes), 4);
  assert.match(text, /Oak Street/);
  assert.match(text, /Living room/);
  assert.match(text, /Buy the primer first/);
  assert.match(text, /20\.000 ft/);
  assert.equal(bytes.length < 20_000, true);

  const a4 = renderReportPdf({ ...model, pageSize: 'a4' });
  const a4text = new TextDecoder('latin1').decode(a4);
  assert.match(a4text, /595\.28 841\.89/);
  assert.doesNotMatch(new TextDecoder('latin1').decode(bytes), /595\.28 841\.89/);
});

test('the PDF is shared as a file, or opened when a download will not stick', async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const shared = [];
  const shareNav = {
    userAgent: 'Mozilla/5.0 Bluefy',
    canShare: () => true,
    share: async payload => { shared.push(payload); },
  };
  const sharedRes = await deliverPdf(bytes, 'oak.pdf', { navigator: shareNav });
  assert.equal(sharedRes.via, 'share');
  assert.equal(shared[0].files[0].type, 'application/pdf');
  assert.equal(shared[0].files[0].name, 'oak.pdf');

  let opened = '';
  const tab = await deliverPdf(bytes, 'oak.pdf', {
    navigator: { userAgent: 'Bluefy', canShare: () => false },
    URL: { createObjectURL: () => 'blob:pdf' },
    open: url => { opened = url; return {}; },
  });
  assert.equal(tab.via, 'tab');
  assert.equal(opened, 'blob:pdf');

  const desk = await deliverPdf(bytes, 'oak.pdf', { navigator: { userAgent: 'Chrome', canShare: () => false } });
  assert.equal(desk.via, 'download');
  assert.equal(desk.blob.type, 'application/pdf');
});
