// Photos + voice notes UI (lazy-loaded). Annotation shapes are stored normalized (0..1) on the media record.
import { downscaleImage, pickAudioMime } from './media.js';
import { uid } from './model.js';
import { createDimension, dimensionCaption, dimensionGeometry, editDimension, hitDimension, moveDimension, normalizePoint, parseDimensionInput, setDimensionEnd } from './annotate.js';
import { icon } from './icons.js';

const urls = new Map();
const urlFor = rec => { if (!rec.blob) return ''; let u = urls.get(rec.id); if (!u || u.blob !== rec.blob) { if (u) URL.revokeObjectURL(u.url); u = { blob: rec.blob, url: URL.createObjectURL(rec.blob) }; urls.set(rec.id, u); } return u.url; };

/** Render photo/voice strip for a project or a measurement into el. */
export async function mediaSection(ctx, el, { projectId, measurementId = null, compact = false }) {
  const { esc } = ctx;
  const all = (await ctx.media.byProject(projectId)).filter(r => (measurementId ? r.measurementId === measurementId : true)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const photos = all.filter(r => r.kind === 'photo'), audio = all.filter(r => r.kind === 'audio');
  const canRec = !!pickAudioMime() && !!navigator.mediaDevices?.getUserMedia;
  el.innerHTML = `<div class="row no-print"><label class="btn fix" style="margin:0;color:var(--fg)">${icon.camera} Photo<input type="file" accept="image/*" capture="environment" multiple hidden data-addphoto></label>
   ${canRec ? `<button type="button" class="fix" data-rec>${icon.mic} Voice note</button>` : `<span class="s">Voice notes not supported in this browser</span>`}</div>
   <div class="thumbs">${photos.map(p => `<figure class="thumb"><img src="${urlFor(p)}" alt="${esc(p.name || 'photo')}" data-open="${p.id}" loading="lazy">${p.annotations?.length ? `<span class="badge">${p.annotations.length}</span>` : ''}<figcaption>${esc(measLabel(ctx, p) || p.name || '')}</figcaption></figure>`).join('')}</div>
   ${audio.map(a => `<div class="row audio"><audio controls preload="none" src="${urlFor(a)}"></audio><span class="s fix">${a.createdAt.slice(0, 16).replace('T', ' ')}${!measurementId && a.measurementId ? ' · ' + esc(measLabel(ctx, a)) : ''}</span><button type="button" class="chip danger fix" data-delaudio="${a.id}" aria-label="Delete">${icon.close}</button></div>`).join('')}
   ${!photos.length && !audio.length && !compact ? '<p class="empty">Add a photo of the job. A dimension line stays on the picture and the original file is left alone.</p>' : ''}`;
  const refresh = () => mediaSection(ctx, el, { projectId, measurementId, compact });
  el.querySelector('[data-addphoto]').onchange = async e => {
    for (const f of e.target.files) {
      try { const { blob, width, height } = await downscaleImage(f); await ctx.media.put({ id: uid('ph'), kind: 'photo', mime: 'image/jpeg', blob, width, height, name: f.name, projectId, measurementId, annotations: [], createdAt: new Date().toISOString() }); ctx.log('create', 'photo', '', `Added photo ${f.name}`, projectId); }
      catch (err) { console.error(err); ctx.toast('Could not read image'); }
    }
    ctx.persist(); refresh();
  };
  el.querySelector('[data-rec]')?.addEventListener('click', async () => { if (await recordVoice(ctx, { projectId, measurementId })) refresh(); });
  el.querySelectorAll('[data-open]').forEach(i => i.onclick = async () => { await openAnnotator(ctx, await ctx.media.get(i.dataset.open)); refresh(); });
  el.querySelectorAll('[data-delaudio]').forEach(b => b.onclick = async () => { if (await ctx.confirmBox('Delete this voice note?')) { await ctx.media.del(b.dataset.delaudio); ctx.log('delete', 'audio', b.dataset.delaudio, 'Deleted voice note', projectId); ctx.persist(); refresh(); } });
}
const measLabel = (ctx, r) => (r.measurementId ? ctx.db.measurements.find(m => m.id === r.measurementId)?.label : '') || '';

export async function recordVoice(ctx, { projectId, measurementId }) {
  let stream; try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { ctx.toast('Microphone permission denied'); return false; }
  const mime = pickAudioMime(); const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : {}); const chunks = []; const t0 = Date.now();
  rec.ondataavailable = e => e.data.size && chunks.push(e.data); rec.start();
  const timer = setInterval(() => { const el = document.getElementById('recT'); if (el) el.textContent = ((Date.now() - t0) / 1000).toFixed(0) + ' s'; }, 500);
  const r = await ctx.modal('Recording…', `<p class="out">🔴 <span id="recT">0 s</span></p>`, [{ v: 'ok', label: 'Stop & save', cls: 'primary' }]);
  clearInterval(timer);
  const done = new Promise(res => (rec.onstop = res)); rec.stop(); await done; stream.getTracks().forEach(t => t.stop());
  if (!r || !chunks.length) return false;
  const blob = new Blob(chunks, { type: rec.mimeType || mime || 'audio/webm' });
  await ctx.media.put({ id: uid('au'), kind: 'audio', mime: blob.type, blob, projectId, measurementId, duration: (Date.now() - t0) / 1000, createdAt: new Date().toISOString() });
  ctx.log('create', 'audio', '', 'Recorded voice note', projectId); ctx.persist(); ctx.toast('Voice note saved'); return true;
}

// ---------- drawing ----------
export function drawShapes(g, W, H, shapes, labelFor) {
  const lw = Math.max(2, Math.round(Math.max(W, H) / 300)), fs = Math.max(14, Math.round(Math.max(W, H) / 45));
  for (const s of shapes) {
    const c = s.color || '#ff2d2d'; g.strokeStyle = c; g.fillStyle = c; g.lineWidth = lw; g.lineCap = 'round'; g.lineJoin = 'round';
    const x1 = s.x1 * W, y1 = s.y1 * H, x2 = (s.x2 ?? s.x1) * W, y2 = (s.y2 ?? s.y1) * H;
    if (s.t === 'dim') {
      if (![s.x1, s.y1, s.x2, s.y2, s.value].every(n => Number.isFinite(+n))) continue;
      const text = labelFor(s) || '';
      g.font = `700 ${fs}px system-ui,sans-serif`;
      const geo = dimensionGeometry(s, W, H, { text, textWidth: text ? g.measureText(text).width : 0, fontSize: fs });
      g.lineCap = 'round'; g.beginPath(); g.moveTo(geo.x1, geo.y1); g.lineTo(geo.x2, geo.y2);
      g.strokeStyle = '#fff'; g.lineWidth = lw + 4; g.stroke();
      g.strokeStyle = c; g.lineWidth = lw; g.stroke();
      for (const head of geo.heads) {
        g.beginPath(); g.moveTo(head[0].x, head[0].y); g.lineTo(head[1].x, head[1].y); g.lineTo(head[2].x, head[2].y); g.closePath();
        g.lineWidth = Math.max(1, lw * 0.4); g.strokeStyle = '#fff'; g.stroke(); g.fillStyle = c; g.fill();
      }
      if (text) {
        const box = geo.label;
        g.fillStyle = 'rgba(0,0,0,.86)'; g.fillRect(box.x, box.y, box.w, box.h);
        g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(text, box.x + fs * 0.35, box.y + box.h / 2);
      }
    } else if (s.t === 'line' || s.t === 'arrow') {
      g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
      if (s.t === 'arrow') { const a = Math.atan2(y2 - y1, x2 - x1), L = lw * 5; g.beginPath(); g.moveTo(x2, y2); g.lineTo(x2 - L * Math.cos(a - 0.45), y2 - L * Math.sin(a - 0.45)); g.lineTo(x2 - L * Math.cos(a + 0.45), y2 - L * Math.sin(a + 0.45)); g.closePath(); g.fill(); }
    } else if (s.t === 'box') g.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
    else if (s.t === 'text' || s.t === 'pin') {
      const text = s.t === 'pin' ? labelFor(s) : s.text; if (!text) continue;
      g.font = `700 ${fs}px system-ui,sans-serif`; const tw = g.measureText(text).width, pad = fs * 0.3;
      if (s.t === 'pin') { g.beginPath(); g.arc(x1, y1, lw * 2.2, 0, Math.PI * 2); g.fill(); }
      const bx = s.t === 'pin' ? x1 + lw * 3 : x1, by = s.t === 'pin' ? y1 - fs * 0.6 : y1 - fs;
      g.fillStyle = 'rgba(0,0,0,.72)'; g.fillRect(bx - pad, by - pad / 2, tw + pad * 2, fs + pad); g.fillStyle = s.t === 'pin' ? '#3ddc63' : '#fff'; g.textBaseline = 'top'; g.fillText(text, bx, by);
    }
  }
}
function loadBitmap(blob) { return globalThis.createImageBitmap ? createImageBitmap(blob) : new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(blob); }); }
const pinLabel = ctx => id => { const m = ctx.db.measurements.find(x => x.id === id); return m ? `${m.label ? m.label + ': ' : ''}${ctx.fmt(m)}` : '(deleted reading)'; };
const shapeLabel = ctx => s => {
  if (!s) return '';
  if (s.t === 'pin') return pinLabel(ctx)(s.measId);
  if (s.t === 'dim') return dimensionCaption(s, m => ctx.fl(m));
  return s.text || '';
};
/** Full-resolution annotated canvas */
export async function renderAnnotated(ctx, rec) {
  const bmp = await loadBitmap(rec.blob); const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
  const g = c.getContext('2d'); g.drawImage(bmp, 0, 0); drawShapes(g, c.width, c.height, rec.annotations || [], shapeLabel(ctx)); return c;
}
export async function annotatedDataURL(ctx, rec, max = 1600) {
  const full = await renderAnnotated(ctx, rec); const k = Math.min(1, max / Math.max(full.width, full.height));
  if (k === 1) return full.toDataURL('image/png');
  const c = document.createElement('canvas'); c.width = Math.round(full.width * k); c.height = Math.round(full.height * k); c.getContext('2d').drawImage(full, 0, 0, c.width, c.height); return c.toDataURL('image/png');
}
async function pngBlob(canvas) { return new Promise(res => canvas.toBlob(res, 'image/png')); }

export async function openAnnotator(ctx, rec) {
  if (!rec) return; const { esc } = ctx;
  const ms = ctx.db.measurements.filter(m => m.projectId === rec.projectId && m.value != null);
  const shapes = structuredClone(rec.annotations || []);
  let tool = 'dim', color = '#ff2d2d', drag = null, selected = -1, draft = null, pendingEnds = null;
  let dragKind = '', dragOrigin = null, moved = false, shotGen = 0;
  const pointers = new Map();
  let gesture = '', pinch = null;
  const view = { x: 0, y: 0, s: 1 };
  let cssW = 1, cssH = 1;
  const ov = document.createElement('div'); ov.className = 'overlay';
  ov.innerHTML = `<div class="row tools">${[['dim', '↔ Dimension'], ['arrow', '↗ Arrow'], ['line', '／ Line'], ['box', '▭ Box'], ['text', 'T Text'], ['pin', '📍 Reading']].map(([t, l]) => `<button type="button" class="chip" data-tool="${t}">${l}</button>`).join('')}
    <select id="anPin" class="fix" style="max-width:14rem">${ms.map(m => `<option value="${m.id}">${esc(m.label || '(unlabeled)')} · ${esc(ctx.fmt(m))}</option>`).join('') || '<option value="">no readings</option>'}</select>
    <input type="color" id="anCol" value="${color}" class="fix" style="width:3rem;padding:2px" aria-label="Color">
    <button type="button" class="chip" id="anUndo">↶ Undo</button><button type="button" class="chip" id="anPng">Share PNG</button>
    <button type="button" class="chip" id="anEditBtn" hidden>Edit</button><button type="button" class="chip danger" id="anRemove" hidden>Remove line</button>
    <button type="button" class="chip danger" id="anDel">Delete photo</button>
    <button type="button" class="chip primary" id="anSave">Save</button><button type="button" class="chip" id="anClose">Close</button></div>
    <div class="stage" id="anStage"><div class="an-view" id="anView"><canvas id="anC"></canvas></div></div>
    <div class="an-edit" id="anEdit" hidden>
      <label>Label</label><input id="anLabel" maxlength="80" placeholder="Window">
      <label>Length</label><input id="anValue" placeholder="12' 6&quot; or 3.2 m" autocomplete="off">
      <label>Saved reading</label><select id="anPick"><option value="">Type a length, or take a shot</option>${ms.map(m => `<option value="${m.id}">${esc(m.label || '(unlabeled)')} · ${esc(ctx.fmt(m))}</option>`).join('')}</select>
      <div class="row"><button type="button" id="anShot">Use next S50 shot</button><button type="button" class="primary" id="anApply">Apply</button><button type="button" id="anCancel">Cancel</button></div>
      <p class="s" id="anWait" hidden>Press measure on the meter. That shot still goes to Live or the room.</p>
    </div>
    <p class="s" id="anHint" style="margin:.25rem"></p>`;
  document.body.append(ov);
  const cv = ov.querySelector('#anC'), g = cv.getContext('2d'), viewEl = ov.querySelector('#anView');
  const bmp = await loadBitmap(rec.blob);
  const hint = () => { ov.querySelector('#anHint').textContent = tool === 'dim' ? 'Tap two points for a dimension. Drag a line or its ends. Pinch to zoom.' : 'Drag to draw. Text and Reading: tap to place. Pinch to zoom.'; };
  const applyView = () => { viewEl.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.s})`; };
  const eventPoint = e => { const r = cv.getBoundingClientRect(); return { ...normalizePoint(e.clientX - r.left, e.clientY - r.top, r.width || 1, r.height || 1), w: r.width || cssW, h: r.height || cssH }; };
  const draw = () => {
    const dpr = cssW ? cv.width / cssW : 1;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, cssW, cssH);
    g.drawImage(bmp, 0, 0, cssW, cssH);
    drawShapes(g, cssW, cssH, drag ? [...shapes, drag] : shapes, shapeLabel(ctx));
    g.lineWidth = 2;
    if (pendingEnds) {
      g.strokeStyle = color; g.beginPath();
      g.moveTo(pendingEnds.x1 * cssW, pendingEnds.y1 * cssH); g.lineTo(pendingEnds.x2 * cssW, pendingEnds.y2 * cssH); g.stroke();
    }
    if (draft) { g.beginPath(); g.arc(draft.x * cssW, draft.y * cssH, 7, 0, Math.PI * 2); g.fillStyle = color; g.fill(); }
    const sel = shapes[selected];
    if (sel?.t === 'dim') {
      for (const [x, y] of [[sel.x1, sel.y1], [sel.x2, sel.y2]]) {
        g.beginPath(); g.arc(x * cssW, y * cssH, 8, 0, Math.PI * 2); g.fillStyle = '#fff'; g.fill(); g.strokeStyle = color; g.stroke();
      }
    }
    ov.querySelector('#anEditBtn').hidden = sel?.t !== 'dim';
    ov.querySelector('#anRemove').hidden = sel?.t !== 'dim';
  };
  const fit = () => {
    const st = ov.querySelector('.stage');
    const k = Math.min(st.clientWidth / bmp.width, (st.clientHeight || 240) / bmp.height, 1) || 1;
    cssW = Math.max(1, Math.round(bmp.width * k)); cssH = Math.max(1, Math.round(bmp.height * k));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.round(cssW * dpr); cv.height = Math.round(cssH * dpr);
    cv.style.width = cssW + 'px'; cv.style.height = cssH + 'px';
    draw();
  };
  const setTool = t => { tool = t; draft = null; ov.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('primary', b.dataset.tool === t)); hint(); draw(); };
  ov.querySelectorAll('[data-tool]').forEach(b => b.onclick = () => setTool(b.dataset.tool)); setTool('dim');
  ov.querySelector('#anCol').oninput = e => { color = e.target.value; };
  const pinchNow = () => {
    const pts = [...pointers.values()];
    const dx = pts[0].x - pts[1].x, dy = pts[0].y - pts[1].y;
    return { dist: Math.max(1, Math.hypot(dx, dy)), mx: (pts[0].x + pts[1].x) / 2, my: (pts[0].y + pts[1].y) / 2 };
  };
  const openEditor = (index, ends) => {
    pendingEnds = ends || null;
    ov.querySelector('#anEdit').hidden = false;
    ov.querySelector('#anEdit').dataset.index = index == null ? '' : String(index);
    const dim = index == null ? null : shapes[index];
    ov.querySelector('#anLabel').value = dim?.label || '';
    ov.querySelector('#anValue').value = dim ? ctx.fl(dim.value) : '';
    ov.querySelector('#anValue').dataset.meters = dim ? String(dim.value) : '';
    ov.querySelector('#anPick').value = dim?.measId || '';
    ov.querySelector('#anWait').hidden = true;
    shotGen++;
    draw();
  };
  cv.onpointerdown = e => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { cv.setPointerCapture(e.pointerId); } catch { /* a second finger may already be captured */ }
    if (pointers.size >= 2) {
      gesture = 'pinch'; const now = pinchNow(); pinch = { ...now, s: view.s, x: view.x, y: view.y }; drag = null; dragKind = ''; dragOrigin = null; moved = true; return;
    }
    gesture = 'one'; moved = false;
    const p = eventPoint(e);
    if (tool === 'dim') {
      dragKind = ''; dragOrigin = null;
      const order = [];
      if (selected >= 0 && shapes[selected]?.t === 'dim') order.push(selected);
      for (let i = shapes.length - 1; i >= 0; i--) if (!order.includes(i) && shapes[i].t === 'dim') order.push(i);
      for (const i of order) {
        const h = hitDimension(shapes[i], p.x, p.y, p.w, p.h, 22);
        if (!h) continue;
        draft = null; selected = i; dragKind = h; dragOrigin = { x: p.x, y: p.y, dim: { ...shapes[i] } }; draw(); return;
      }
      dragOrigin = { x: p.x, y: p.y };
      return;
    }
    const p0 = { x: p.x, y: p.y };
    if (tool === 'text') { const t = prompt('Text'); if (t) shapes.push({ t: 'text', x1: p0.x, y1: p0.y, text: t, color }); draw(); return; }
    if (tool === 'pin') { const id = ov.querySelector('#anPin').value; if (!id) return ctx.toast('No readings in this project'); shapes.push({ t: 'pin', x1: p0.x, y1: p0.y, measId: id, color }); draw(); return; }
    drag = { t: tool, x1: p0.x, y1: p0.y, x2: p0.x, y2: p0.y, color };
  };
  cv.onpointermove = e => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (gesture === 'pinch' && pointers.size >= 2 && pinch) {
      const now = pinchNow();
      view.s = Math.min(6, Math.max(1, pinch.s * (now.dist / pinch.dist)));
      view.x = pinch.x + (now.mx - pinch.mx); view.y = pinch.y + (now.my - pinch.my);
      if (view.s === 1) { view.x = 0; view.y = 0; }
      applyView(); return;
    }
    const p = eventPoint(e);
    if (dragKind && dragOrigin && selected >= 0) {
      moved = true;
      shapes[selected] = dragKind === 'line' ? moveDimension(dragOrigin.dim, p.x - dragOrigin.x, p.y - dragOrigin.y) : setDimensionEnd(dragOrigin.dim, dragKind, p.x, p.y);
      draw(); return;
    }
    if (dragOrigin && Math.hypot(p.x - dragOrigin.x, p.y - dragOrigin.y) > 0.01) moved = true;
    if (!drag) return;
    drag.x2 = p.x; drag.y2 = p.y; draw();
  };
  const endPointer = e => {
    pointers.delete(e.pointerId);
    if (gesture === 'pinch') { if (pointers.size < 2) { gesture = ''; pinch = null; } return; }
    gesture = '';
    if (tool === 'dim') {
      if (!dragKind && !moved && dragOrigin) {
        if (!draft) draft = { x: dragOrigin.x, y: dragOrigin.y };
        else { pendingEnds = { x1: draft.x, y1: draft.y, x2: dragOrigin.x, y2: dragOrigin.y }; draft = null; openEditor(null, pendingEnds); }
      }
      dragKind = ''; dragOrigin = null; draw(); return;
    }
    if (drag && Math.hypot(drag.x2 - drag.x1, drag.y2 - drag.y1) > 0.01) shapes.push(drag);
    drag = null; draw();
  };
  cv.onpointerup = endPointer; cv.onpointercancel = endPointer;
  ov.querySelector('#anUndo').onclick = () => { shapes.pop(); if (selected >= shapes.length) selected = -1; draft = null; draw(); };
  ov.querySelector('#anPick').onchange = () => {
    const m = ms.find(x => x.id === ov.querySelector('#anPick').value); if (!m) return;
    const input = ov.querySelector('#anValue'); input.value = ctx.fl(m.value); input.dataset.meters = String(m.value);
    const label = ov.querySelector('#anLabel'); if (!label.value) label.value = m.label || '';
  };
  ov.querySelector('#anShot').onclick = async () => {
    if (!ctx.nextReading) return ctx.toast('Open Live and connect the meter, then come back to this photo');
    const mine = ++shotGen; const wait = ov.querySelector('#anWait'); wait.hidden = false;
    const row = await ctx.nextReading();
    if (mine !== shotGen || !ov.isConnected) return;
    wait.hidden = true;
    if (!row || !Number.isFinite(+row.value)) return;
    const input = ov.querySelector('#anValue'); input.value = ctx.fl(row.value); input.dataset.meters = String(row.value);
  };
  ov.querySelector('#anApply').onclick = () => {
    shotGen++;
    const input = ov.querySelector('#anValue');
    let parsed = parseDimensionInput(input.value, ctx.unit());
    if (!parsed && input.dataset.meters && Number.isFinite(+input.dataset.meters)) parsed = { value: +input.dataset.meters, unit: 'm' };
    if (!parsed) return ctx.toast('Enter a length, pick a reading, or take a shot');
    const label = ov.querySelector('#anLabel').value;
    const index = ov.querySelector('#anEdit').dataset.index;
    const measId = ov.querySelector('#anPick').value;
    if (index !== '') {
      shapes[+index] = editDimension(shapes[+index], parsed, label);
      if (measId) shapes[+index].measId = measId; else delete shapes[+index].measId;
      selected = +index;
    } else {
      const dim = createDimension(pendingEnds.x1, pendingEnds.y1, pendingEnds.x2, pendingEnds.y2, parsed, label);
      if (!dim) return ctx.toast('Tap two different points');
      if (measId) dim.measId = measId;
      shapes.push(dim); selected = shapes.length - 1;
    }
    pendingEnds = null; ov.querySelector('#anEdit').hidden = true; draw();
  };
  ov.querySelector('#anCancel').onclick = () => { shotGen++; pendingEnds = null; ov.querySelector('#anEdit').hidden = true; ov.querySelector('#anWait').hidden = true; draw(); };
  ov.querySelector('#anEditBtn').onclick = () => { if (selected >= 0) openEditor(selected, null); };
  ov.querySelector('#anRemove').onclick = () => { if (selected < 0) return; shapes.splice(selected, 1); selected = -1; ov.querySelector('#anEdit').hidden = true; draw(); };
  const save = async () => { rec.annotations = shapes; await ctx.media.put(rec); ctx.log('update', 'photo', rec.id, `Annotated photo (${shapes.length} shapes)`, rec.projectId); ctx.persist(); };
  ov.querySelector('#anPng').onclick = async () => {
    await save();
    const c = await renderAnnotated(ctx, rec); const blob = await pngBlob(c); if (!blob) return ctx.toast('Could not build the PNG');
    const file = new File([blob], `photo_${rec.id}.png`, { type: 'image/png' });
    try { if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: rec.name || 'Photo' }); return; } }
    catch (e) { if (e.name === 'AbortError') return; }
    ctx.downloadBlob(`photo_${rec.id}.png`, blob);
  };
  window.addEventListener('resize', fit); fit();
  return new Promise(res => {
    const close = () => { shotGen++; window.removeEventListener('resize', fit); ov.remove(); res(); };
    ov.querySelector('#anSave').onclick = async () => { await save(); ctx.toast('Saved'); close(); };
    ov.querySelector('#anClose').onclick = close;
    ov.querySelector('#anDel').onclick = async () => { if (await ctx.confirmBox('Delete this photo?')) { await ctx.media.del(rec.id); ctx.log('delete', 'photo', rec.id, 'Deleted photo', rec.projectId); ctx.persist(); close(); } };
  });
}
