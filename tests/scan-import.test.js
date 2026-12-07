import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyLaser, parseScanFile, scanLaserDelta, setUseLaser, snapCorner } from '../js/scan-import.js';
import { solveRoom } from '../js/sketch-geom.js';
import { syncShape } from '../js/shape.js';
import { roomGeometry } from '../js/estimate.js';
import { planDXF } from '../js/dxf.js';

const fixture = name => readFileSync(new URL('./fixtures/' + name, import.meta.url), 'utf8');
const L_AREA = 6.096 * 4.8768 - 2.4384 * 2.4384;

test('RoomPlan JSON: L kitchen, objects ignored, corners already square', () => {
  const parsed = parseScanFile(fixture('l-room.json'), 'Kitchen.json');
  assert.equal(parsed.ok, true);
  assert.equal(parsed.format, 'roomplan');
  assert.equal(parsed.rooms.length, 1);
  const room = parsed.rooms[0];
  assert.equal(room.name, 'Kitchen');
  assert.equal(room.story, 0);
  assert.deepEqual(room.turns, [90, 90, -90, 90, 90, 90]);
  assert.deepEqual(room.walls.map(w => w.scanLength), [6.096, 2.4384, 2.4384, 2.4384, 3.6576, 4.8768]);
  assert.ok(room.walls.every(w => w.length === w.scanLength && w.laserLength == null && w.useLaser === false));
  assert.equal(room.openings.length, 0);
  assert.ok(!room.walls.some(w => Math.abs(w.scanLength - 0.8) < 1e-6));
  const solved = solveRoom(room);
  assert.ok(Math.abs(solved.area - L_AREA) < 1e-6, solved.area);
  assert.equal(solved.perimeter, 6.096 + 2.4384 + 2.4384 + 2.4384 + 3.6576 + 4.8768);
});

test('RoomPlan JSON: rectangle keeps a door and a window and drops the chair', () => {
  const parsed = parseScanFile(fixture('rect-openings.json'), 'living.json');
  const room = parsed.rooms[0];
  assert.equal(room.name, 'Living room');
  assert.equal(room.walls.length, 4);
  assert.deepEqual(room.walls.map(w => w.scanLength), [4, 3, 4, 3]);
  const door = room.openings.find(o => o.type === 'door');
  const win = room.openings.find(o => o.type === 'window');
  assert.equal(door.wall, 0);
  assert.equal(door.offset, 1);
  assert.equal(door.width, 0.9);
  assert.equal(door.height, 2.1);
  assert.equal(win.wall, 1);
  assert.equal(win.offset, 0.4);
  assert.equal(win.width, 0.8);
  assert.equal(win.height, 1.2);
  const solved = solveRoom(room);
  assert.equal(solved.area, 12);
  assert.ok(Math.abs(solved.openingArea - (0.9 * 2.1 + 0.8 * 1.2)) < 1e-9);
  const geom = roomGeometry({
    useShape: true, floorM2: solved.area, perimeterM: solved.perimeter, heightM: room.height,
    doors: [{ widthM: door.width, heightM: door.height }], doorCount: 1,
    windows: [{ widthM: win.width, heightM: win.height }], windowCount: 1,
  });
  assert.equal(geom.floorM2, 12);
  assert.ok(Math.abs(geom.netWallM2 - (14 * 2.4 - 2.85)) < 1e-9);
});

test('near-90 corners snap and the scan length stays raw', () => {
  assert.equal(snapCorner(85).turn, 90);
  assert.equal(snapCorner(-95).turn, -90);
  assert.equal(snapCorner(40).turn, 40);
  const room = parseScanFile(fixture('corner-85.json'), 'corner.json').rooms[0];
  assert.equal(room.name, 'Room 1');
  assert.deepEqual(room.turns, [90, 90, 90, 90]);
  assert.ok(Math.abs(room.walls[0].rawTurn - 85) < 0.05);
  assert.equal(room.walls[0].scanLength, 4);
  assert.equal(room.walls[1].scanLength, 3);
  assert.ok(room.walls[2].scanLength > 4.2);
  assert.equal(room.openings.length, 0);
});

test('floor-plan DXF: L room, rectangle openings, a door gap, and feet', () => {
  const l = parseScanFile(fixture('l-room.dxf'), 'basement.dxf');
  assert.equal(l.format, 'dxf');
  assert.equal(l.assumedMeters, false);
  assert.equal(l.rooms[0].name, 'Basement');
  assert.deepEqual(l.rooms[0].walls.map(w => +w.scanLength.toFixed(4)), [6.096, 2.4384, 2.4384, 2.4384, 3.6576, 4.8768]);
  assert.equal(l.rooms.length, 1);

  const rect = parseScanFile(fixture('rect-openings.dxf'), 'Kitchen.dxf');
  assert.equal(rect.rooms.length, 1);
  assert.equal(rect.rooms[0].name, 'Kitchen');
  assert.equal(rect.rooms[0].walls.length, 4);
  const door = rect.rooms[0].openings.find(o => o.type === 'door');
  const win = rect.rooms[0].openings.find(o => o.type === 'window');
  assert.equal(door.width, 0.9);
  assert.equal(door.offset, 0.5);
  assert.equal(door.height, 2.032);
  assert.equal(win.width, 1.2);
  assert.equal(win.offset, 0.4);
  assert.equal(win.height, 1.2192);

  const broken = parseScanFile(fixture('broken-door.dxf'), 'split.dxf');
  assert.equal(broken.rooms[0].name, 'Kitchen');
  assert.deepEqual(broken.rooms[0].walls.map(w => w.scanLength), [4, 3, 4, 3]);
  assert.equal(broken.rooms[0].openings.length, 1);
  assert.equal(broken.rooms[0].openings[0].type, 'door');
  assert.equal(broken.rooms[0].openings[0].offset, 1);
  assert.equal(broken.rooms[0].openings[0].width, 0.9);

  const feet = parseScanFile(fixture('feet-square.dxf'), 'square.dxf');
  assert.equal(feet.units, 'ft');
  assert.ok(feet.rooms[0].walls.every(w => Math.abs(w.scanLength - 3.048) < 1e-9));
});

test('a laser shot is kept beside the scan, wins until toggled, and survives a rebuild', () => {
  const room = parseScanFile(fixture('rect-openings.json'), 'living.json').rooms[0];
  const scan = room.walls[0].scanLength;
  room.walls[0] = applyLaser(room.walls[0], scan + 0.05);
  assert.equal(room.walls[0].scanLength, scan);
  assert.equal(room.walls[0].laserLength, scan + 0.05);
  assert.equal(room.walls[0].useLaser, true);
  assert.equal(room.walls[0].length, scan + 0.05);
  const flagged = scanLaserDelta(scan, scan + 0.05, 'ftin');
  assert.equal(flagged.flag, true);
  assert.ok(Math.abs(flagged.threshold - 0.04) < 1e-9);
  room.walls[0] = setUseLaser(room.walls[0], false);
  assert.equal(room.walls[0].length, scan);
  assert.equal(room.walls[0].laserLength, scan + 0.05);
  room.walls[0] = applyLaser(room.walls[0], scan + 0.02);
  assert.equal(room.walls[0].useLaser, false);
  assert.equal(room.walls[0].length, scan);
  assert.equal(room.walls[0].laserLength, scan + 0.02);
  syncShape(room);
  assert.equal(room.walls[0].scanLength, scan);
  assert.equal(room.walls[0].laserLength, scan + 0.02);
  assert.equal(room.walls[1].scanLength, 3);

  assert.equal(scanLaserDelta(4, 4.03, 'ftin').flag, false);
  assert.equal(scanLaserDelta(1, 1.03, 'm').flag, true);
  assert.equal(scanLaserDelta(1, 1.02, 'mm').flag, false);
  assert.equal(scanLaserDelta(4, 4, 'ftin').flag, false);
  assert.equal(scanLaserDelta(4, null, 'ftin'), null);

  room.offset = { x: 0, y: 0 };
  const solved = solveRoom(room);
  const dxf = planDXF([room], [solved]);
  assert.match(dxf, /\nPOLYLINE\n/);
  assert.match(dxf, /\n70\n1\n/);
  assert.match(dxf, /Living room/);
});

test('stories stay apart, and the heavy exports are refused', () => {
  const one = JSON.parse(fixture('rect-openings.json'));
  const other = structuredClone(one);
  other.sections[0] = { identifier: 'bath', label: 'bathroom', story: 1, center: [2, 0, 1.5] };
  other.walls.forEach(w => { w.parentIdentifier = 'bath'; });
  const parsed = parseScanFile(JSON.stringify({ rooms: [one, other] }), 'house.json');
  assert.equal(parsed.rooms.length, 2);
  assert.deepEqual(parsed.rooms.map(r => r.name), ['Living room', 'Bathroom']);
  assert.deepEqual(parsed.rooms.map(r => r.story), [0, 1]);

  const csv = parseScanFile('room,type,width,height\nKitchen,door,36,80\n', 'schedule.csv');
  assert.equal(csv.ok, false);
  assert.match(csv.error, /DXF/);
  assert.match(parseScanFile('not a model', 'scan.usdz').error, /2D floor plan/);
  assert.match(parseScanFile('', 'plans.zip').error, /DXF/);
  let cloud = '0\nSECTION\n2\nENTITIES\n';
  for (let i = 0; i < 10; i++) cloud += `0\nPOINT\n8\nPOINTS\n10\n${i}\n20\n${i}\n`;
  cloud += '0\nENDSEC\n0\nEOF\n';
  assert.match(parseScanFile(cloud, 'cloud.dxf').error, /point cloud/);
});
