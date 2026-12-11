/** Branded project PDF. The model and the bytes are built on the device. */
import { solveRoom } from './sketch-geom.js';
import { formatArea, formatLength } from './units.js';
import { estimateRoom } from './estimate.js';
import { anchorDownloadWorks } from './ble.js';
import { jpegInfo, pdfLiteral, PdfDoc } from './pdf-doc.js';
import { diagramSegments, formatSixteenth } from './trim.js';

export function reportSettings(settings) {
  const r = settings?.report || {};
  return {
    name: String(r.name || ''),
    company: String(r.company || ''),
    phone: String(r.phone || ''),
    page: r.page === 'a4' ? 'a4' : 'letter',
    logo: typeof r.logo === 'string' && r.logo.startsWith('data:image/jpeg;base64,') ? r.logo : null,
  };
}

const optOf = (unit, ftDigits, denom) => ({ ftDigits: ftDigits ?? 3, denom: denom ?? 16 });

function len(meters, unit, opt) {
  if (!(meters > 0) && meters !== 0) return '';
  return formatLength(meters, unit, opt);
}

function area(m2, unit, opt) {
  return formatArea(m2, unit, opt);
}

function sameName(a, b) {
  return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
}

function wallSource(wall, info) {
  if (wall?.laserLength > 0 && wall.useLaser !== false) return 'laser';
  if (wall?.scanLength > 0) return 'scan';
  if (info?.derived || wall?.derived) return 'derived';
  if (info?.assigned) return 'reading';
  return 'drawn';
}

function shotText(meas, unit, opt) {
  if (!meas?.shots || meas.shots.length < 2) return '';
  return meas.shots.map(s => len(s.value ?? s, unit, opt)).join(', ');
}

function spreadText(meas, unit, opt) {
  if (!meas?.shots || meas.shots.length < 2 || meas.spread == null) return '';
  return len(meas.spread, unit, opt);
}

function packEstimate(est, { saved, grok }) {
  const g = est.geometry;
  const doors = g.doors.map(d => ({ widthM: d.widthM, heightM: d.heightM }));
  const windows = g.windows.map(d => ({ widthM: d.widthM, heightM: d.heightM }));
  return {
    saved: !!saved,
    grok: grok && String(grok).trim() ? String(grok).trim() : null,
    floorM2: g.floorM2,
    perimeterM: g.perimeterM,
    netWallM2: g.netWallM2,
    openingM2: g.openingM2,
    heightM: g.heightM,
    paintGallons: est.paint.gallons,
    paintExact: est.paint.exactGallons,
    coats: est.paint.coats,
    coverage: est.paint.coverageSqFtPerGal,
    paintCeiling: !!est.paint.ceiling,
    drywallSheets: est.drywall.sheets,
    sheet: est.drywall.sheet,
    waste: est.drywall.waste,
    drywallCeiling: !!est.drywall.ceiling,
    tapeFt: est.drywall.tapeFt,
    screws: est.drywall.screws,
    mudGallons: est.drywall.mudGallons,
    flooringM2: est.flooring.withWasteM2,
    flooringWaste: est.flooring.waste,
    boxes: est.flooring.boxes,
    trimM: est.trim.linearM,
    doors,
    windows,
  };
}

function assumptions(est, unit, opt) {
  const door = est.doors[0];
  const win = est.windows[0];
  const lines = [
    `${est.coats} paint coats at ${est.coverage} sq ft per gallon${est.paintCeiling ? ', including the ceiling' : ', walls only'}.`,
    `Drywall ${est.sheet}, ${Math.round(est.waste * 100)}% waste${est.drywallCeiling ? ', including the ceiling' : ''}. Tape ${est.tapeFt} ft, ${est.screws} screws, ${est.mudGallons} gal of mud.`,
    `Flooring waste ${Math.round(est.flooringWaste * 100)}%.`,
    door ? `Doors ${est.doors.length} at ${len(door.widthM, unit, opt)} × ${len(door.heightM, unit, opt)}.` : 'No doors.',
    win ? `Windows ${est.windows.length} at ${len(win.widthM, unit, opt)} × ${len(win.heightM, unit, opt)}.` : 'No windows.',
    est.saved ? 'Saved on this project.' : 'Default assumptions. Not saved on the project.',
  ];
  return lines;
}

function openingsOf(room) {
  const doors = [], windows = [];
  for (const o of room?.openings || []) {
    if (!(o.width > 0) || !(o.height > 0)) continue;
    (o.type === 'window' ? windows : doors).push({ widthM: o.width, heightM: o.height });
  }
  return { doors, windows };
}

function computedEstimate(room, solved) {
  const ops = openingsOf(room);
  const shaped = !!(room?.closed && room.pts?.length >= 3 && solved);
  return estimateRoom({
    useShape: shaped,
    floorM2: solved?.area,
    perimeterM: solved?.perimeter,
    heightM: room?.height || 2.44,
    lengthM: shaped ? 0 : (room?.walls?.[0]?.length || solved?.lengths?.[0] || 0),
    widthM: shaped ? 0 : (room?.walls?.[1]?.length || solved?.lengths?.[1] || 0),
    doorCount: ops.doors.length,
    windowCount: ops.windows.length,
    doors: ops.doors,
    windows: ops.windows,
  });
}

function savedDetail(calc) {
  const d = calc?.detail;
  if (!d || !(d.paintGallons >= 0) || !(d.floorM2 >= 0)) return null;
  return {
    saved: true,
    grok: calc.grok && String(calc.grok).trim() ? String(calc.grok).trim() : null,
    floorM2: +d.floorM2,
    perimeterM: +d.perimeterM || 0,
    netWallM2: +d.netWallM2 || 0,
    openingM2: +d.openingM2 || 0,
    heightM: +d.heightM || 0,
    paintGallons: +d.paintGallons,
    paintExact: +d.paintExact || +d.paintGallons,
    coats: d.coats ?? 2,
    coverage: d.coverage ?? 350,
    paintCeiling: !!d.paintCeiling,
    drywallSheets: +d.drywallSheets || 0,
    sheet: d.sheet || '4x8',
    waste: d.waste ?? 0.1,
    drywallCeiling: !!d.drywallCeiling,
    tapeFt: +d.tapeFt || 0,
    screws: +d.screws || 0,
    mudGallons: +d.mudGallons || 0,
    flooringM2: +d.flooringM2 || 0,
    flooringWaste: d.flooringWaste ?? 0.1,
    boxes: d.boxes ?? null,
    trimM: +d.trimM || 0,
    doors: d.doors || [],
    windows: d.windows || [],
  };
}

/** Numbers stored on a saved estimate so a later report can format them in any unit. */
export function estimateDetail(est) {
  const packed = packEstimate(est, { saved: true, grok: null });
  const { grok, saved, ...detail } = packed;
  return detail;
}

function findEstimate(room, calcs) {
  return (calcs || []).find(c => c && c.type === 'estimate' && (c.roomId === room.id || c.title === `Materials · ${room.name}`));
}

function roomPhotos(room, measurements, photos) {
  const ids = new Set();
  for (const m of measurements) if (sameName(m.group, room.name)) ids.add(m.id);
  for (const w of room.walls || []) if (w?.measId) ids.add(w.measId);
  return (photos || []).filter(ph => {
    if (!ph?.jpeg) return false;
    if (ph.roomId && ph.roomId === room.id) return true;
    if (ph.measurementId && ids.has(ph.measurementId)) return true;
    return false;
  });
}

/**
 * Sections for one project. Imported scans and hand sketches use the same room block.
 * Grok text is included only when it was saved on that room's estimate.
 */
export function buildReportModel({
  project, rooms = [], measurements = [], calcs = [], photos = [],
  branding = {}, unit = 'ftin', ftDigits = 3, denom = 16, date = '',
} = {}) {
  const opt = optOf(unit, ftDigits, denom);
  const brand = reportSettings({ report: branding });
  const sections = [{
    kind: 'cover',
    title: project?.name || 'Project',
    address: project?.description || '',
    date: date || '',
    branding: brand,
  }];
  const roomSections = [];
  for (const room of rooms) {
    const solved = room.pts?.length >= 2 ? solveRoom(room) : null;
    const meas = (measurements || []).filter(m => m && m.value != null && (sameName(m.group, room.name) || (room.walls || []).some(w => w?.measId === m.id)));
    const byId = new Map(meas.map(m => [m.id, m]));
    const walls = (solved?.wallInfo || []).map((info, i) => {
      const wall = room.walls?.[i] || {};
      const linked = wall.measId ? byId.get(wall.measId) : null;
      return {
        label: info.label || wall.label || String.fromCharCode(65 + i),
        lengthM: info.length,
        lengthText: len(info.length, unit, opt),
        source: wallSource(wall, info),
        scanText: wall.scanLength > 0 ? len(wall.scanLength, unit, opt) : '',
        laserText: wall.laserLength > 0 ? len(wall.laserLength, unit, opt) : '',
        shotsText: shotText(linked, unit, opt),
        spreadText: spreadText(linked, unit, opt),
      };
    });
    const calc = findEstimate(room, calcs);
    const saved = savedDetail(calc);
    const estimate = saved || packEstimate(computedEstimate(room, solved), { saved: false, grok: calc?.grok });
    const plan = solved ? {
      verts: solved.verts.map(v => ({ x: v.x, y: v.y })),
      labels: walls.map((w, i) => ({ index: i, text: `${w.label} ${w.lengthText}` })),
      openings: (room.openings || []).map(o => ({ wall: o.wall, offset: o.offset || 0, width: o.width || 0, type: o.type || 'opening' })),
      areaText: area(solved.area, unit, opt),
      perimeterText: len(solved.perimeter, unit, opt),
    } : null;
    roomSections.push({
      kind: 'room',
      id: room.id,
      name: room.name || 'Room',
      floor: room.floor || '',
      imported: !!(room.scanSource || (room.walls || []).some(w => w?.scanLength > 0)),
      heightText: room.height ? len(room.height, unit, opt) : '',
      plan,
      walls,
      measurements: meas.map(m => ({
        label: m.label || '(unlabeled)',
        valueText: len(m.value, unit, opt),
        shotsText: shotText(m, unit, opt),
        spreadText: spreadText(m, unit, opt),
      })),
      photos: roomPhotos(room, measurements, photos).map(ph => ({ caption: ph.caption || '', jpeg: ph.jpeg })),
      estimate,
      assumptions: assumptions(estimate, unit, opt),
    });
  }
  sections.push(...roomSections);
  const totals = roomSections.reduce((s, r) => ({
    paintGallons: s.paintGallons + r.estimate.paintGallons,
    drywallSheets: s.drywallSheets + r.estimate.drywallSheets,
    flooringM2: s.flooringM2 + r.estimate.flooringM2,
    trimM: s.trimM + r.estimate.trimM,
  }), { paintGallons: 0, drywallSheets: 0, flooringM2: 0, trimM: 0 });
  const loose = (photos || []).filter(ph => ph?.jpeg && !roomSections.some(r => r.photos.some(p => p.jpeg === ph.jpeg)));
  if (loose.length) sections.push({ kind: 'photos', photos: loose.map(ph => ({ caption: ph.caption || 'Photo', jpeg: ph.jpeg })) });
  for (const calc of calcs || []) {
    if (calc?.type === 'trim' && calc.detail?.plan?.pieces) {
      sections.push({ kind: 'trim', title: calc.title || 'Trim', plan: calc.detail.plan });
    }
  }
  sections.push({
    kind: 'summary',
    totals,
    lines: [
      `Paint ${totals.paintGallons.toFixed(3)} gal`,
      `Drywall ${totals.drywallSheets} sheets`,
      `Flooring ${area(totals.flooringM2, unit, opt)} with waste`,
      `Trim ${len(totals.trimM, unit, opt)}`,
    ],
  });
  return { pageSize: brand.page, unit, ftDigits, sections, totals, roomCount: roomSections.length };
}

function logoBytes(dataUrl) {
  if (!dataUrl) return null;
  const m = String(dataUrl).match(/^data:image\/jpeg;base64,(.+)$/);
  if (!m) return null;
  const bin = atob(m[1]);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  try { jpegInfo(out); return out; } catch { return null; }
}

function drawPlan(doc, plan) {
  const verts = plan?.verts || [];
  if (verts.length < 2) return;
  const boxH = 180;
  doc.need(boxH + 8);
  const top = doc.y;
  const bottom = top - boxH;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const v of verts) {
    minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x);
    minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
  }
  const spanX = Math.max(maxX - minX, 0.01);
  const spanY = Math.max(maxY - minY, 0.01);
  const boxW = doc.w - doc.margin * 2;
  const scale = Math.min((boxW - 48) / spanX, (boxH - 36) / spanY);
  const usedW = spanX * scale;
  const usedH = spanY * scale;
  const ox = doc.margin + (boxW - usedW) / 2;
  const oy = bottom + (boxH - usedH) / 2;
  const map = v => ({ x: ox + (v.x - minX) * scale, y: oy + (maxY - v.y) * scale });
  const pts = verts.map(map);
  doc.cur.ops.push('1.4 w 0 0 0 RG');
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length];
    doc.line(p.x, p.y, q.x, q.y, 1.4);
  });
  for (const op of plan.openings || []) {
    const a = verts[op.wall], b = verts[(op.wall + 1) % verts.length];
    if (!a || !b) continue;
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const s = Math.max(0, Math.min(L, op.offset || 0));
    const e = Math.max(0, Math.min(L, s + (op.width || 0)));
    const p1 = map({ x: a.x + (b.x - a.x) * (s / L), y: a.y + (b.y - a.y) * (s / L) });
    const p2 = map({ x: a.x + (b.x - a.x) * (e / L), y: a.y + (b.y - a.y) * (e / L) });
    doc.cur.ops.push(`2.5 w ${op.type === 'window' ? '0.15 0.35 0.7' : '0.75 0.4 0.1'} RG ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} m ${p2.x.toFixed(2)} ${p2.y.toFixed(2)} l S`);
  }
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const label = plan.labels?.[i]?.text || '';
    if (!label) continue;
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    doc.cur.ops.push(`BT /F1 8 Tf 0 0 0 rg ${mx.toFixed(2)} ${(my + 4).toFixed(2)} Td (${pdfLiteral(label)}) Tj ET`);
  }
  const mPerIn = 72 / scale;
  doc.y = bottom - 4;
  doc.text(`To scale. 1 in on this page = ${formatLength(mPerIn, 'ft', { ftDigits: 2 })}.`, 9);
}

function wallTable(doc, room) {
  doc.text('Walls', 12, { bold: true });
  const widths = [52, 100, 70, 180, 70];
  const head = ['Wall', 'Length', 'Source', 'Shots', 'Spread'];
  const rows = [head, ...room.walls.map(w => {
    const source = w.scanText && w.source === 'laser' ? `laser (scan ${w.scanText})` : (w.scanText && w.source === 'scan' ? 'scan' : w.source);
    return [w.label, w.lengthText, source, w.shotsText, w.spreadText];
  })];
  for (const row of rows) {
    doc.need(14);
    let x = doc.margin;
    row.forEach((cell, i) => {
      const size = 8;
      const max = Math.max(4, Math.floor(widths[i] / (size * 0.5)));
      doc.cur.ops.push(`BT /F1 ${size} Tf 0 0 0 rg ${x.toFixed(2)} ${doc.y.toFixed(2)} Td (${pdfLiteral(String(cell || '').slice(0, max))}) Tj ET`);
      x += widths[i];
    });
    doc.y -= 12;
  }
}

function estimateBlock(doc, room, unit, opt) {
  const e = room.estimate;
  doc.text('Materials', 12, { bold: true });
  doc.paragraph(`Floor ${formatArea(e.floorM2, unit, opt)} · net walls ${formatArea(e.netWallM2, unit, opt)} · openings ${formatArea(e.openingM2, unit, opt)}`);
  doc.paragraph(`Paint ${e.paintGallons.toFixed(3)} gal (${e.paintExact.toFixed(3)} before rounding).`);
  doc.paragraph(`Drywall ${e.drywallSheets} sheets of ${e.sheet}.`);
  doc.paragraph(`Flooring ${formatArea(e.flooringM2, unit, opt)} with waste${e.boxes != null ? `, ${e.boxes} boxes` : ''}.`);
  doc.paragraph(`Trim ${formatLength(e.trimM, unit, opt)}.`);
  doc.text('Assumptions', 11, { bold: true });
  for (const line of room.assumptions) doc.paragraph(line, 9);
  if (e.grok) {
    doc.text('Grok', 11, { bold: true });
    doc.paragraph(e.grok, 10);
  }
}

function drawPhotos(doc, photos) {
  for (const ph of photos || []) {
    if (!ph?.jpeg) continue;
    let info;
    try { info = jpegInfo(ph.jpeg); } catch { continue; }
    const maxW = doc.w - doc.margin * 2;
    const maxH = 180;
    const scale = Math.min(maxW / info.width, maxH / info.height, 1);
    const h = info.height * scale;
    doc.need(h + 28);
    if (ph.caption) doc.text(ph.caption, 9);
    const y = doc.y - h;
    doc.image(ph.jpeg, { x: doc.margin, y, w: maxW, h });
    doc.y = y - 10;
  }
}

const TRIM_NAME = { base: 'Baseboard', shoe: 'Shoe', crown: 'Crown', casing: 'Casing' };
const CORNER_WORD = { inside: 'in', outside: 'out', stop: 'stop' };
const GAP_WORD = { door: 'door', window: 'window', gap: 'gap' };

function drawTrim(doc, section) {
  const plan = section.plan || {};
  doc.text(section.title || plan.roomName || 'Trim', 16, { bold: true });
  doc.paragraph('Lengths are to the nearest 1/16 inch. Inside corners can be coped instead of mitered.', 10);
  for (const [key, prof] of Object.entries(plan.profiles || {})) {
    const waste = plan.wasteOn ? ` With 10% waste, ${formatSixteenth(prof.withWasteM)}.` : '';
    doc.paragraph(`${TRIM_NAME[key] || key}: ${formatSixteenth(prof.netM)}.${waste} Buy ${prof.sticks} board${prof.sticks === 1 ? '' : 's'} of ${plan.stockFt} ft.`, 11);
  }
  drawTrimMap(doc, plan);
  doc.text('Cut list', 12, { bold: true });
  for (const p of plan.pieces || []) {
    doc.paragraph(`${p.id} ${p.typeLabel} ${p.lengthText}. ${p.start.label} to ${p.end.label}.${p.jog ? ' Short piece.' : ''}`, 10);
  }
  doc.text('Boards', 12, { bold: true });
  for (const [key, prof] of Object.entries(plan.profiles || {})) {
    prof.packed.forEach((stick, i) => {
      const left = stick.over ? 'longer than one board' : `left over ${formatSixteenth(Math.max(0, stick.leftoverM))}`;
      doc.paragraph(`${TRIM_NAME[key] || key} board ${i + 1}: ${stick.cuts.map(c => `${c.id} ${c.lengthText}`).join(', ')}. ${left}.`, 10);
    });
  }
}

function drawTrimMap(doc, plan) {
  const segs = diagramSegments(plan.layout?.segments || []);
  if (!segs.length) return;
  const boxH = 160;
  doc.need(boxH + 20);
  const top = doc.y;
  const bottom = top - boxH;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of segs) {
    minX = Math.min(minX, s.x1, s.x2); maxX = Math.max(maxX, s.x1, s.x2);
    minY = Math.min(minY, s.y1, s.y2); maxY = Math.max(maxY, s.y1, s.y2);
  }
  const spanX = Math.max(maxX - minX, 0.05);
  const spanY = Math.max(maxY - minY, 0.05);
  const boxW = doc.w - doc.margin * 2;
  const scale = Math.min((boxW - 36) / spanX, (boxH - 28) / spanY);
  const usedW = spanX * scale;
  const usedH = spanY * scale;
  const ox = doc.margin + (boxW - usedW) / 2;
  const oy = bottom + (boxH - usedH) / 2;
  const map = (x, y) => ({ x: ox + (x - minX) * scale, y: oy + (maxY - y) * scale });
  const ids = (wallIndex, side) => (plan.pieces || [])
    .filter(p => p.wallIndex === wallIndex && p.type !== 'casing' && (side === 'any' || p.side === side || p.side === 'full'))
    .map(p => p.id).join(' ');
  const label = (x, y, text) => {
    if (!text) return;
    doc.cur.ops.push(`BT /F1 8 Tf 0 0 0 rg ${x.toFixed(2)} ${(y + 3).toFixed(2)} Td (${pdfLiteral(text)}) Tj ET`);
  };
  for (const seg of segs) {
    const a = map(seg.x1, seg.y1);
    const b = map(seg.x2, seg.y2);
    const opening = plan.openings?.[seg.wallIndex];
    const part = (t0, t1, dashed) => {
      const x1 = a.x + (b.x - a.x) * t0;
      const y1 = a.y + (b.y - a.y) * t0;
      const x2 = a.x + (b.x - a.x) * t1;
      const y2 = a.y + (b.y - a.y) * t1;
      doc.line(x1, y1, x2, y2, dashed ? 1 : 1.4, dashed);
      return { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
    };
    if (opening && opening.widthM > 0 && opening.widthM < seg.lengthM) {
      const half = (opening.widthM / seg.lengthM) / 2;
      const left = part(0, 0.5 - half, false);
      label(left.x, left.y, ids(seg.wallIndex, 'left'));
      const gap = part(0.5 - half, 0.5 + half, true);
      label(gap.x, gap.y - 10, GAP_WORD[opening.kind] || 'gap');
      const right = part(0.5 + half, 1, false);
      label(right.x, right.y, ids(seg.wallIndex, 'right'));
    } else {
      const mid = part(0, 1, false);
      label(mid.x, mid.y, ids(seg.wallIndex, 'any'));
    }
    const end = map(seg.x2, seg.y2);
    label(end.x, end.y - 12, CORNER_WORD[seg.corner] || '');
  }
  doc.y = bottom - 4;
  doc.text(plan.layout?.closed ? 'Diagram, not to scale. in / out / stop are words.' : 'Diagram, not to scale. These walls did not close. in / out / stop are words.', 9);
}

/** Build the PDF bytes for a report model. */
export function renderReportPdf(model) {
  const doc = new PdfDoc(model.pageSize || 'letter');
  const opt = optOf(model.unit, model.ftDigits, 16);
  for (const section of model.sections) {
    if (section.kind === 'cover') {
      doc.fill(0, doc.h - 6, doc.w, 6);
      const logo = logoBytes(section.branding?.logo);
      if (logo) {
        const h = doc.image(logo, { x: doc.margin, y: doc.y - 64, w: 160, h: 64 });
        doc.y -= h + 12;
      }
      doc.text(section.title || 'Project', 22, { bold: true });
      if (section.address) doc.paragraph(section.address, 12);
      if (section.date) doc.text(section.date, 11);
      const b = section.branding || {};
      for (const line of [b.name, b.company, b.phone].filter(Boolean)) doc.text(line, 11);
      doc.gap(6);
      doc.text('MeasureLedger', 9);
      doc.rule();
      continue;
    }
    if (section.kind === 'room') {
      doc.newPage();
      const where = section.floor ? ` · ${section.floor}` : '';
      doc.text(`${section.name}${where}`, 16, { bold: true });
      if (section.imported) doc.text('Imported scan', 9);
      if (section.plan) {
        doc.paragraph(`Floor ${section.plan.areaText} · perimeter ${section.plan.perimeterText}${section.heightText ? ` · height ${section.heightText}` : ''}`, 10);
        drawPlan(doc, section.plan);
      }
      if (section.walls?.length) wallTable(doc, section);
      if (section.measurements?.length) {
        doc.text('Measurements', 12, { bold: true });
        for (const m of section.measurements) {
          const extra = [m.shotsText ? `shots ${m.shotsText}` : '', m.spreadText ? `spread ${m.spreadText}` : ''].filter(Boolean).join(' · ');
          doc.paragraph(`${m.label}: ${m.valueText}${extra ? ` · ${extra}` : ''}`, 10);
        }
      }
      estimateBlock(doc, section, model.unit, opt);
      if (section.photos?.length) {
        doc.text('Photos', 12, { bold: true });
        drawPhotos(doc, section.photos);
      }
      continue;
    }
    if (section.kind === 'photos') {
      doc.newPage();
      doc.text('Photos', 16, { bold: true });
      drawPhotos(doc, section.photos);
      continue;
    }
    if (section.kind === 'trim') {
      doc.newPage();
      drawTrim(doc, section);
      continue;
    }
    if (section.kind === 'summary') {
      doc.newPage();
      doc.text('Project materials', 16, { bold: true });
      doc.paragraph(`${model.roomCount} room${model.roomCount === 1 ? '' : 's'}.`);
      for (const line of section.lines) doc.paragraph(line, 12);
    }
  }
  return doc.bytes();
}

/**
 * Share the PDF when the browser can, otherwise open it (Bluefy) or hand back a download.
 * `open` and `URL` are passed in so this can be tested without a window.
 */
export async function deliverPdf(bytes, filename, env = {}) {
  const nav = env.navigator ?? globalThis.navigator;
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const FileCtor = env.File ?? globalThis.File;
  const file = typeof FileCtor === 'function' ? new FileCtor([blob], filename, { type: 'application/pdf' }) : null;
  try {
    if (file && typeof nav?.share === 'function' && nav.canShare?.({ files: [file] })) {
      await nav.share({ files: [file], title: filename });
      return { ok: true, via: 'share' };
    }
  } catch (e) {
    if (e?.name === 'AbortError') return { ok: false, via: 'share', error: 'cancelled' };
  }
  if (!anchorDownloadWorks(nav?.userAgent || '')) {
    const URL_ = env.URL ?? globalThis.URL;
    const open = env.open ?? globalThis.open;
    if (typeof URL_?.createObjectURL === 'function' && typeof open === 'function') {
      const url = URL_.createObjectURL(blob);
      const win = open(url, '_blank');
      if (win) return { ok: true, via: 'tab', url };
    }
    return { ok: false, via: 'none', error: 'share-unavailable', blob };
  }
  return { ok: true, via: 'download', blob };
}

/** JPEG small enough that a few rooms stay under a few megabytes. */
export async function canvasToJpeg(canvas, maxEdge = 1100, quality = 0.68) {
  const scale = Math.min(1, maxEdge / Math.max(canvas.width, canvas.height, 1));
  const w = Math.max(1, Math.round(canvas.width * scale));
  const h = Math.max(1, Math.round(canvas.height * scale));
  const out = scale === 1 ? canvas : Object.assign(document.createElement('canvas'), { width: w, height: h });
  if (out !== canvas) out.getContext('2d').drawImage(canvas, 0, 0, w, h);
  const blob = await new Promise(res => out.toBlob(res, 'image/jpeg', quality));
  if (!blob) return null;
  return new Uint8Array(await blob.arrayBuffer());
}

/** One tap from the project screen. Photos are flattened and downscaled here. */
export async function exportProjectPdf(ctx, projectId) {
  const project = ctx.proj(projectId);
  if (!project) return { ok: false, error: 'missing' };
  const rooms = ctx.db.rooms.filter(r => r.projectId === projectId);
  const measurements = ctx.measOf(projectId);
  const calcs = ctx.db.calcs.filter(c => c.projectId === projectId);
  const branding = reportSettings(ctx.db.settings);
  let photos = [];
  try {
    const media = await ctx.media.byProject(projectId);
    const list = media.filter(m => m.kind === 'photo' && m.blob);
    if (list.length) {
      const { renderAnnotated } = await import('./photos.js');
      const maxEdge = list.length > 8 ? 800 : 1100;
      const quality = list.length > 8 ? 0.6 : 0.68;
      for (const ph of list) {
        try {
          const canvas = await renderAnnotated(ctx, ph);
          const jpeg = await canvasToJpeg(canvas, maxEdge, quality);
          if (!jpeg) continue;
          const meas = measurements.find(m => m.id === ph.measurementId);
          photos.push({
            measurementId: ph.measurementId || null,
            caption: meas?.label || ph.name || 'Photo',
            jpeg,
          });
        } catch (err) { console.warn(err); }
      }
    }
  } catch (err) { console.warn(err); }
  const model = buildReportModel({
    project, rooms, measurements, calcs, photos, branding,
    unit: ctx.unit(), ftDigits: ctx.db.settings.ftDigits ?? 3, denom: ctx.db.settings.denom,
    date: new Date().toLocaleString(),
  });
  const bytes = renderReportPdf(model);
  const name = `${(project.name || 'project').replace(/[^\w-]+/g, '_').slice(0, 40)}.pdf`;
  const sent = await deliverPdf(bytes, name);
  return { ...sent, bytes, pages: model.sections.filter(s => s.kind === 'room').length, model };
}
