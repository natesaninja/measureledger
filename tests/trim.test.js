import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  beginWalk, buildTrimPlan, createTrim, formatSixteenth, packSticks, trimChoose, trimPlan, trimPrompt, trimRedo, trimShot, trimMapSvg,
  DEFAULT_CASING_M, DEFAULT_REVEAL_M, TRIM_KERF_M,
} from '../js/trim.js';
import { buildReportModel, renderReportPdf } from '../js/pdf-report.js';
import { pdfPageCount } from '../js/pdf-doc.js';

const FT = 0.3048;
const IN = 0.0254;
const ft = n => n * FT;

function walk(setup, steps) {
  let t = beginWalk(createTrim(), {
    roomName: 'Basement bathroom',
    types: { base: true, door: true, window: false, shoe: false, crown: false },
    stockFt: 16,
    wasteOn: true,
    revealM: DEFAULT_REVEAL_M,
    casingM: DEFAULT_CASING_M,
    ...setup,
  });
  for (const step of steps) {
    if (typeof step === 'number') t = trimShot(t, step);
    else t = trimChoose(t, step);
  }
  return t;
}

test('a wall with a door is two base pieces and the opening is subtracted', () => {
  const plan = buildTrimPlan({
    types: { base: true },
    stockFt: 16,
    wasteOn: true,
    walls: [
      { lengthM: ft(8), corner: 'inside', opening: { kind: 'door', widthM: ft(2.5) } },
      { lengthM: ft(5), corner: 'inside' },
      { lengthM: ft(8), corner: 'inside' },
      { lengthM: ft(5), corner: 'inside' },
    ],
  });
  const base = plan.profiles.base.pieces;
  assert.equal(base.length, 5);
  assert.equal(base[0].id, 'B1');
  assert.equal(base[1].id, 'B2');
  assert.ok(Math.abs(base[0].lengthM - ft(2.75)) < 1e-9);
  assert.ok(Math.abs(base[1].lengthM - ft(2.75)) < 1e-9);
  assert.equal(base[0].end.kind, 'square');
  assert.equal(base[1].start.kind, 'square');
  assert.equal(base[0].start.kind, 'miter-in');
  assert.equal(base[1].end.kind, 'miter-in');
  const net = plan.profiles.base.netM;
  assert.ok(Math.abs(net - ft(8 + 5 + 8 + 5 - 2.5)) < 1e-6);
  assert.ok(Math.abs(plan.profiles.base.withWasteM - net * 1.1) < 1e-6);
  assert.equal(plan.layout.closed, true);
  const svg = trimMapSvg(plan);
  assert.match(svg, /stroke-dasharray/);
  assert.match(svg, />door</);
  assert.doesNotMatch(svg, /#[0-9a-fA-F]{3,8}/);
});

test('casing is a head on two legs using the reveal and the casing width', () => {
  const width = 36 * IN;
  const height = 80 * IN;
  const plan = buildTrimPlan({
    types: { base: true, door: true },
    stockFt: 16,
    wasteOn: false,
    revealM: DEFAULT_REVEAL_M,
    casingM: DEFAULT_CASING_M,
    walls: [{ lengthM: ft(8), corner: 'stop', opening: { kind: 'door', widthM: width } }],
    casing: [{ kind: 'door', wallIndex: 0, widthM: width, heightM: height }],
  });
  const legs = plan.profiles.casing.pieces.filter(p => p.side === 'leg');
  const head = plan.profiles.casing.pieces.find(p => p.side === 'head');
  assert.equal(legs.length, 2);
  assert.equal(head.id, 'C2');
  assert.ok(Math.abs(legs[0].lengthM - (height + DEFAULT_REVEAL_M)) < 1e-9);
  assert.ok(Math.abs(head.lengthM - (width + 2 * DEFAULT_REVEAL_M + 2 * DEFAULT_CASING_M)) < 1e-9);
  assert.equal(legs[0].start.kind, 'square');
  assert.equal(legs[0].end.label, '45° miter');
  assert.equal(head.start.label, '45° miter');
  assert.equal(head.end.label, '45° miter');
  assert.equal(formatSixteenth(head.lengthM), '3\' 4 7/8"');
});

test('inside corners say miter and offer a cope note; a tub stop is square', () => {
  const plan = buildTrimPlan({
    types: { base: true },
    stockFt: 16,
    wasteOn: false,
    walls: [
      { lengthM: ft(4), corner: 'inside' },
      { lengthM: ft(3), corner: 'stop' },
    ],
  });
  const [a, b] = plan.profiles.base.pieces;
  assert.equal(a.end.kind, 'miter-in');
  assert.match(a.end.note, /Cope/);
  assert.equal(a.end.label, '45° miter, inside');
  assert.equal(b.start.kind, 'miter-in');
  assert.equal(b.end.kind, 'square');
  assert.equal(b.end.label, 'square / butt');
});

test('a step with two outside corners is its own piece, mitered on both ends', () => {
  const step = 4 * IN;
  const plan = buildTrimPlan({
    types: { base: true, shoe: true },
    stockFt: 16,
    wasteOn: false,
    walls: [
      { lengthM: ft(6), corner: 'outside' },
      { lengthM: step, corner: 'outside', jog: true },
      { lengthM: ft(2), corner: 'inside', jog: true },
      { lengthM: ft(6), corner: 'stop' },
    ],
  });
  const jog = plan.profiles.base.pieces.find(p => p.lengthM === step);
  assert.ok(jog);
  assert.equal(jog.jog, true);
  assert.equal(jog.start.kind, 'miter-out');
  assert.equal(jog.end.kind, 'miter-out');
  assert.equal(jog.start.label, '45° miter, outside');
  assert.equal(jog.end.label, '45° miter, outside');
  const shoe = plan.profiles.shoe.pieces.find(p => p.lengthM === step);
  assert.equal(shoe.start.kind, 'miter-out');
  assert.equal(shoe.end.kind, 'miter-out');
  const svg = trimMapSvg(plan);
  assert.match(svg, new RegExp(jog.id));
  assert.match(svg, new RegExp(shoe.id));
  assert.match(svg, />out</);
  assert.doesNotMatch(svg, /#[0-9a-fA-F]{3,8}/);
  assert.equal(plan.layout.segments.some(s => s.jog && Math.abs(s.lengthM - step) < 1e-9), true);
});

test('cuts pack onto stock boards and leftovers stay on the stick', () => {
  const pieces = [
    { id: 'B1', lengthM: ft(10) },
    { id: 'B2', lengthM: ft(10) },
    { id: 'B3', lengthM: ft(5) },
  ];
  const sticks = packSticks(pieces, ft(16), TRIM_KERF_M);
  assert.equal(sticks.length, 2);
  assert.deepEqual(sticks[0].cuts.map(p => p.id), ['B1', 'B3']);
  assert.ok(Math.abs(sticks[0].leftoverM - (ft(1) - TRIM_KERF_M)) < 1e-9);
  assert.equal(sticks[1].cuts[0].id, 'B2');
  assert.ok(Math.abs(sticks[1].leftoverM - ft(6)) < 1e-9);
  const over = packSticks([{ id: 'B9', lengthM: ft(18) }], ft(16));
  assert.equal(over[0].over, true);
  assert.ok(over[0].leftoverM < 0);
});

test('the walk accepts a jog between walls and a square stop at the shower', () => {
  const t = walk({ types: { base: true, door: false } }, [
    ft(5), 'outside', 'none',
    'jog', 4 * IN, 'outside', 'none',
    'add', ft(5), 'stop', 'none',
    'done',
  ]);
  assert.equal(t.phase, 'done');
  assert.equal(t.walls.length, 3);
  assert.equal(t.walls[1].jog, true);
  assert.equal(t.walls[1].corner, 'outside');
  assert.equal(t.walls[2].corner, 'stop');
  const plan = trimPlan(t);
  const short = plan.pieces.find(p => p.jog && p.lengthM < ft(1));
  assert.equal(short.start.kind, 'miter-out');
  assert.equal(short.end.kind, 'miter-out');
  assert.equal(plan.pieces.at(-1).end.kind, 'square');
  const prompt = trimPrompt(beginWalk(createTrim(), { types: { base: true } }));
  assert.match(prompt.prompt, /clockwise/);
  const after = trimChoose(trimShot(beginWalk(createTrim(), { types: { base: true } }), ft(4)), 'inside');
  const choices = trimPrompt(after).choices.map(c => c.label);
  assert.ok(choices.includes('Add a jog / step / return') === false);
  const next = trimChoose(trimChoose(after, 'none'), 'jog');
  assert.match(trimPrompt(next).prompt, /few inches/);
});

test('redo steps back one question and a closed room keeps inside miters all the way around', () => {
  let t = beginWalk(createTrim(), { types: { base: true }, wasteOn: false });
  t = trimShot(t, ft(4));
  t = trimChoose(t, 'inside');
  t = trimRedo(t);
  assert.equal(t.draft.ask, 'corner');
  t = trimRedo(t);
  assert.equal(t.draft.ask, 'length');
  const plan = buildTrimPlan({
    types: { base: true, crown: true },
    stockFt: 8,
    wasteOn: false,
    walls: [0, 1, 2, 3].map(() => ({ lengthM: ft(4), corner: 'inside' })),
  });
  assert.equal(plan.layout.closed, true);
  for (const p of plan.profiles.base.pieces) {
    assert.equal(p.start.kind, 'miter-in');
    assert.equal(p.end.kind, 'miter-in');
  }
  assert.equal(plan.profiles.crown.pieces[0].id, 'N1');
  assert.equal(plan.profiles.crown.pieces.length, 4);
  assert.equal(formatSixteenth(ft(4)), '4\' 0"');
});

test('the trim plan is its own PDF section and the measure screen offers the jog', () => {
  const step = 4 * IN;
  const plan = buildTrimPlan({
    roomName: 'Basement bathroom',
    types: { base: true },
    stockFt: 16,
    wasteOn: false,
    walls: [
      { lengthM: ft(6), corner: 'outside' },
      { lengthM: step, corner: 'outside', jog: true },
      { lengthM: ft(6), corner: 'stop' },
    ],
  });
  const model = buildReportModel({
    project: { name: 'Bath' },
    calcs: [{ type: 'trim', title: 'Basement bathroom trim', detail: { plan } }],
  });
  assert.deepEqual(model.sections.map(s => s.kind), ['cover', 'trim', 'summary']);
  const text = Buffer.from(renderReportPdf(model)).toString('latin1');
  assert.match(text, /B2/);
  assert.match(text, /outside/);
  assert.ok(pdfPageCount(renderReportPdf(model)) >= 2);
  const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.match(app, /Trim \/ baseboard/);
  assert.match(app, /Add a jog \/ step \/ return|data-trim-choice/);
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.match(sw, /js\/trim\.js/);
});
