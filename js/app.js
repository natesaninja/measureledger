import { parseLength, formatLength, formatValue, formatArea, formatVolume, M_PER, parseArea, parseVolume, parseAngle, formatPitch, pitchFromDeg } from './units.js';
import * as calc from './calc.js';
import { newProject, newMeasurement, MODES, KINDS, migrate, validateBackup, uid, SCHEMA_VERSION } from './model.js';
import { newRoom, solveRoom } from './sketch-geom.js';
import { load, save, log, backup, filterMeasurements, compareByLabel, comparableLabels, backupDue } from './store.js';
import { openMedia, memoryMedia, exportMedia, importMedia } from './media.js';
import { FORMS, fillForm } from './forms.js';
import { anchorDownloadWorks, bleAvailability, bleLogDocument, bleSupported, copyLogText, explainBleError, formatLogLines, openMeter, pickReconnectTarget, S50_FIND_TIPS, scan, shareLogText } from './ble.js';
import { agoText, clearLive, formatLiveReading, loadLive, pushReading, readingFromDecoded, saveLive } from './live.js';
import { createS50Link, routeMeterReading, statusLabel } from './s50-link.js';
import { applyAreaFrame, applyReading, backStep, gotoStep, loadCapture, measurementDrafts, planFromCapture, redoLast, roomMath, saveCapture, skipStep, startSession } from './room-capture.js';
import { checkPlausible, checkReshoot, crossCheck, readingWarnings, roomWarnings } from './sanity.js';
import { dropOutlier, isRepeatableDistance, liveSpotWarning, pushDistance, pushRunning, settleShots, shotsSetting, shotValues, spreadWarning } from './repeat.js';
import { APP_VERSION, appVersionLabel, updateHint } from './version.js';
import { icon } from './icons.js';
import { finishOnboarding, loadLastMeter, markModeSeen, matchesMode, modeById, modeNeedsIntro, MODES as METER_MODES, onboardingDone, rememberMeter, tabFor } from './guide.js';
import { acceptShot, createJob, JOBS, jobById, jobResult, jobSentences, jobStep, redoShot } from './jobs.js';
import { beginWalk, createTrim, formatSixteenth, trimChoose, trimEdit, trimMapSvg, trimPlan, trimPrompt, trimRedo, trimShot, trimWaiting } from './trim.js';
import { toCSV, parseImport } from './csv.js';
import { estimateRoom, DOOR_W_M, DOOR_H_M, WINDOW_W_M, WINDOW_H_M, DEFAULT_COATS, DEFAULT_COVERAGE_SQFT, DEFAULT_WASTE, TILE_WASTE } from './estimate.js';
import { askGrok, clearGrokKey, grokBrief, loadGrokKey, saveGrokKey } from './grok.js';
import { TEMPLATES } from './templates.js';

let db = load();
const $ = (s, r = document) => r.querySelector(s);
const app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const UNITS = [['ftin', 'ft-in'], ['ft', 'dec ft'], ['in', 'in'], ['m', 'm'], ['cm', 'cm'], ['mm', 'mm']];
const unit = () => db.settings.unit;
const ftDigits = () => db.settings.ftDigits ?? 3;
const disp = () => ({ denom: db.settings.denom, ftDigits: ftDigits() });
const fmt = m => (m.value == null ? '—' : formatValue(m, unit(), disp()));
const fl = v => formatLength(v, unit(), disp());
const now = () => new Date().toISOString();
const proj = id => db.projects.find(p => p.id === id);
const measOf = pid => db.measurements.filter(m => m.projectId === pid);
const media = (() => { try { return globalThis.indexedDB ? openMedia() : memoryMedia(); } catch { return memoryMedia(); } })();
const dimWaiters = [];
const lengthWatchers = new Set();
const ctx = {
  get db() { return db; }, media, persist: () => persist(), toast: m => toast(m), modal: (...a) => modal(...a), confirmBox: (...a) => confirmBox(...a), esc: s => esc(s),
  fl: v => fl(v), fmt: m => fmt(m), unit: () => unit(), fmtArea: v => formatArea(v, unit(), disp()), fmtVol: v => formatVolume(v, unit(), disp()),
  download: (...a) => download(...a), downloadBlob: (n, b) => downloadBlob(n, b), log: (...a) => log(db, ...a), render: () => render(), proj: id => proj(id), measOf: id => measOf(id), touch: id => touch(id),
  nextReading: () => new Promise(resolve => { dimWaiters.push(resolve); }),
  watchLengths: fn => { lengthWatchers.add(fn); return () => lengthWatchers.delete(fn); },
  shotsPer: () => shotsPer(),
  shotOpts: () => shotOpts(),
};

function persist() {
  try { save(db); } catch (e) { toast('Save failed: storage full?'); console.error(e); }
}
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2200); }
function applySettings() {
  document.documentElement.dataset.theme = db.settings.theme;
  $('#unitBtn').textContent = UNITS.find(u => u[0] === unit())?.[1] || unit();
  const meta = document.querySelector('meta[name="theme-color"]');
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  if (meta && bg) meta.setAttribute('content', bg);
}
function markNav() {
  const tab = tabFor(location.hash || '#/');
  document.querySelectorAll('#tabbar a').forEach(a => a.classList.toggle('on', a.dataset.tab === tab));
  paintBleChip();
}
function paintBleChip() {
  const el = $('#bleChip'); if (!el) return;
  const s = meter.state();
  el.className = `conn chip-link ${s.phase || 'disconnected'}`;
  const known = s.name || loadLastMeter(localStorage)?.name || '';
  el.textContent = s.phase === 'connected' ? (known || 'Connected') : s.phase === 'connecting' ? 'Connecting' : (known || 'Bluetooth');
}
function isMeasureHash(h = location.hash || '#/') {
  const path = h.split('?')[0];
  return path === '#/' || path === '#' || path === '#/measure' || path === '#/live';
}
function download(name, text, type = 'text/plain') { downloadBlob(name, new Blob([text], { type })); }
function downloadBlob(name, blob) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
const slug = s => (s || 'project').replace(/[^\w-]+/g, '_').slice(0, 40);
const stamp = () => new Date().toISOString().slice(0, 10);

/** Modal: returns Promise<FormData|null>. html contains fields; buttons [{v,label,cls}] */
function modal(title, html, buttons = [{ v: 'ok', label: 'Save', cls: 'primary' }], onOpen) {
  const dlg = $('#dlg'), form = $('#dlgForm');
  form.innerHTML = `<h1>${esc(title)}</h1>${html}<div class="row" style="margin-top:1rem"><button value="cancel" formnovalidate>Cancel</button>${buttons.map(b => `<button value="${b.v}" class="${b.cls || ''}">${esc(b.label)}</button>`).join('')}</div>`;
  onOpen?.(form);
  dlg.showModal();
  return new Promise(res => dlg.addEventListener('close', () => {
    const v = dlg.returnValue; res(v && v !== 'cancel' ? { action: v, data: new FormData(form), form } : null);
  }, { once: true }));
}
async function confirmBox(msg, label = 'Delete') { return !!(await modal('Confirm', `<p>${esc(msg)}</p>`, [{ v: 'ok', label, cls: 'danger' }])); }

// ---------- Router ----------
const routes = [
  [/^#?\/?$/, viewLive], [/^#\/measure$/, viewLive], [/^#\/live$/, viewLive], [/^#\/projects$/, viewProjects],
  [/^#\/p\/([\w-]+)$/, viewProject], [/^#\/report\/([\w-]+)(?:\/(detailed))?$/, viewReport],
  [/^#\/plan\/([\w-]+)$/, id => import('./sketch.js').then(m => m.viewPlan(ctx, app, id))], [/^#\/compare(?:\?(.*))?$/, viewCompare], [/^#\/ble$/, viewBLE],
  [/^#\/search$/, viewSearch], [/^#\/calc$/, viewCalc], [/^#\/settings$/, viewSettings], [/^#\/audit$/, viewAudit], [/^#\/capture(?:\?(.*))?$/, viewCapture], [/^#\/estimate\/([\w-]+)$/, viewEstimate],
  [/^#\/tools$/, viewTools], [/^#\/more$/, viewMore],
];
function render() {
  applySettings();
  markNav();
  const h = location.hash || '#/';
  for (const [re, fn] of routes) { const m = h.match(re); if (m) { fn(...m.slice(1)); window.scrollTo?.(0, 0); maybeOnboarding(); return; } }
  app.innerHTML = `<p class="empty">That page is not here. <a href="#/measure">Back to Measure</a></p>`;
  maybeOnboarding();
}
window.addEventListener('hashchange', render);

// ---------- Projects ----------
function projectItem(p) {
  const ms = measOf(p.id); const last = ms.reduce((a, m) => (m.updatedAt > a ? m.updatedAt : a), p.updatedAt);
  return `<li class="item"><button class="star ${p.favorite ? 'on' : ''}" data-fav="${p.id}" aria-label="Favorite">${icon.star}</button>
  <a class="main" href="#/p/${p.id}"><div class="t">${esc(p.name)}${p.archived ? ' <span class="tag">archived</span>' : ''}</div>
  <div class="s">${ms.length} measurement${ms.length === 1 ? '' : 's'} · ${last.slice(0, 10)}</div></a>
  <button class="chip fix" data-quick="${p.id}" aria-label="Quick add">${icon.plus}</button></li>`;
}
function viewProjects() {
  const showArch = sessionStorage.getItem('ml.arch') === '1';
  const act = db.projects.filter(p => !p.archived).sort((a, b) => (b.favorite - a.favorite) || b.updatedAt.localeCompare(a.updatedAt));
  const arch = db.projects.filter(p => p.archived);
  const due = backupDue(db);
  const ble = bleAvailability();
  const bleHide = sessionStorage.getItem('ml.blehide') === '1';
  app.innerHTML = `${due ? `<div class="card warnbar no-print">${db.settings.lastBackupAt ? `Last backup ${Math.floor((Date.now() - Date.parse(db.settings.lastBackupAt)) / 864e5)} days ago` : 'No backup yet'} — data lives only on this device. <a href="#/settings">Back up now</a></div>` : ''}
  ${!ble.supported && !bleHide ? `<div class="card notice no-print" role="status"><b>${esc(ble.title)}</b><p>${esc(ble.summary)}</p><p><a href="#/ble">What to do</a> <button class="chip" id="bleHide">Dismiss</button></p></div>` : ''}
  <div class="row"><h1>Projects</h1><button class="primary fix" id="newP">New project</button></div>
  <p class="help">A project holds the shots, the plan, and the materials for one job.</p>
  <input id="projFind" type="search" placeholder="Find a project or a reading" value="">
  ${act.length ? `<ul class="list" id="projList">${act.map(projectItem).join('')}</ul>` : `<p class="empty">No projects yet. On Measure, tap Wall or length, take a shot, then tap Save to project.</p>`}
  ${arch.length ? `<button class="chip" id="togArch">${showArch ? 'Hide' : 'Show'} archived (${arch.length})</button>${showArch ? `<ul class="list">${arch.map(projectItem).join('')}</ul>` : ''}` : ''}`;
  $('#newP').onclick = newProjectDlg;
  $('#projFind')?.addEventListener('input', e => {
    const q = e.target.value.trim().toLowerCase();
    app.querySelectorAll('#projList .item').forEach(li => { li.hidden = q ? !li.textContent.toLowerCase().includes(q) : false; });
  });
  $('#projFind')?.addEventListener('keydown', e => { if (e.key === 'Enter') location.hash = '#/search'; });
  $('#bleHide')?.addEventListener('click', () => { sessionStorage.setItem('ml.blehide', '1'); render(); });
  $('#togArch')?.addEventListener('click', () => { sessionStorage.setItem('ml.arch', showArch ? '0' : '1'); render(); });
  bindProjectList();
}
function bindProjectList() {
  app.querySelectorAll('[data-fav]').forEach(b => b.onclick = () => { const p = proj(b.dataset.fav); p.favorite = !p.favorite; p.updatedAt = now(); persist(); render(); });
  app.querySelectorAll('[data-quick]').forEach(b => b.onclick = () => editMeasurement(null, b.dataset.quick));
}
async function newProjectDlg() {
  const r = await modal('New project', `<label>Name</label><input name="name" required placeholder="e.g. Bathroom Remodel" autofocus>
    <label>Template</label><select name="tpl"><option value="">Blank</option>${TEMPLATES.map(t => `<option value="${t.id}">${esc(t.name)} (${t.items.length} items)</option>`).join('')}</select>
    <label>Description</label><input name="description">`, [{ v: 'ok', label: 'Create', cls: 'primary' }]);
  if (!r) return;
  const tpl = TEMPLATES.find(t => t.id === r.data.get('tpl'));
  const p = newProject({ name: r.data.get('name').trim() || 'Untitled', description: r.data.get('description'), template: tpl?.id, tags: tpl?.tags || [] });
  db.projects.push(p);
  if (tpl) tpl.items.forEach(it => db.measurements.push(newMeasurement({ ...it, projectId: p.id, value: null, source: 'template', tags: [...tpl.tags] })));
  log(db, 'create', 'project', p.id, `Created project "${p.name}"${tpl ? ` from template ${tpl.name}` : ''}`, p.id);
  persist(); location.hash = `#/p/${p.id}`;
}

// ---------- Project detail ----------
const filters = {};
function filterBar(f, tags) {
  return `<div class="card no-print"><div class="row"><input id="fq" placeholder="Search label, notes, tags…" value="${esc(f.q || '')}" type="search"></div>
  <div class="grid2"><select id="ftag"><option value="">All tags</option>${tags.map(t => `<option ${t === f.tag ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>
  <select id="fmode"><option value="">All modes</option>${MODES.map(m => `<option ${m === f.mode ? 'selected' : ''}>${m}</option>`).join('')}</select>
  <input type="date" id="ffrom" value="${f.from || ''}" aria-label="From"><input type="date" id="fto" value="${f.to || ''}" aria-label="To"></div></div>`;
}
function bindFilter(f, rerender) {
  const set = (id, k) => $(id).addEventListener(id === '#fq' ? 'input' : 'change', e => { f[k] = e.target.value; rerender(); });
  set('#fq', 'q'); set('#ftag', 'tag'); set('#fmode', 'mode'); set('#ffrom', 'from'); set('#fto', 'to');
}
function measItem(m, showProject) {
  const p = showProject ? proj(m.projectId) : null;
  return `<li class="item"><button class="star ${m.favorite ? 'on' : ''}" data-mfav="${m.id}" aria-label="Favorite">${icon.star}</button>
  <div class="main" data-edit="${m.id}" role="button" tabindex="0"><div class="t">${esc(m.label || '(unlabeled)')}</div>
  <div class="s">${p ? `<a href="#/p/${p.id}">${esc(p.name)}</a> · ` : ''}${m.mode}${m.reference ? ` · ref ${esc(m.reference)}` : ''}${m.group ? ` · ${esc(m.group)}` : ''} · ${m.measuredAt.slice(0, 10)}
  ${(m.tags || []).map(t => `<span class="tag">${esc(t)}</span>`).join('')}${m.notes ? `<br>${esc(m.notes)}` : ''}${m.shots?.length > 1 ? `<br>${m.shots.length} shots · spread ${esc(fl(m.spread))}` : ''}</div></div>
  <div class="val">${esc(fmt(m))}</div></li>`;
}
function bindMeasList(rerender) {
  app.querySelectorAll('[data-mfav]').forEach(b => b.onclick = () => { const m = db.measurements.find(x => x.id === b.dataset.mfav); m.favorite = !m.favorite; persist(); rerender(); });
  app.querySelectorAll('[data-edit]').forEach(b => { const go = () => editMeasurement(b.dataset.edit); b.onclick = go; b.onkeydown = e => e.key === 'Enter' && go(); });
}
function viewProject(id) {
  const p = proj(id); if (!p) { app.innerHTML = `<p class="empty">Project not found. <a href="#/">Back</a></p>`; return; }
  const f = filters[id] ||= {};
  const all = measOf(id); const tags = [...new Set(all.flatMap(m => m.tags || []))].sort();
  const tab = sessionStorage.getItem('ml.tab.' + id) || 'm';
  const nRooms = db.rooms.filter(r => r.projectId === id).length;
  app.innerHTML = `<div class="row"><h1>${esc(p.name)}</h1><button class="star fix ${p.favorite ? 'on' : ''}" id="pfav" aria-label="Favorite">${icon.star}</button></div>
  ${p.description ? `<p class="s">${esc(p.description)}</p>` : ''}
  <div class="row no-print"><button class="primary" id="add">${icon.plus} Add</button><button id="imp">Paste / CSV</button><button id="roomCap">Measure a room</button><button id="est">Materials</button><button id="pdf">PDF report</button><button id="more">More</button></div>
  ${trimCards(id)}
  ${db.rooms.some(r => r.projectId === id && r.capture) ? `<p class="s">Captured rooms: ${db.rooms.filter(r => r.projectId === id && r.capture).map(r => `<a href="#/capture?room=${r.id}">${esc(r.name)}</a>`).join(' · ')}</p>` : ''}
  <nav class="tabs no-print">${[['m', `Readings (${all.length})`], ['plan', `Plan (${nRooms})`], ['ph', 'Photos & voice'], ['form', 'Form'], ['calc', 'Calcs']].map(([k, l]) => `<button class="chip ${k === tab ? 'primary' : ''}" data-tab="${k}">${l}</button>`).join('')}</nav>
  <div id="tabBody">${tab === 'm' ? `${filterBar(f, tags)}<div id="mlist"></div>` : ''}</div><button class="primary fab" id="fab" aria-label="Add measurement">${icon.plus}</button>`;
  app.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { if (b.dataset.tab === 'plan') { location.hash = `#/plan/${id}`; return; } sessionStorage.setItem('ml.tab.' + id, b.dataset.tab); render(); });
  $('#add').onclick = $('#fab').onclick = () => editMeasurement(null, id);
  $('#roomCap').onclick = () => { location.hash = `#/capture?project=${id}`; };
  $('#est').onclick = () => { location.hash = `#/estimate/${id}`; };
  $('#pdf').onclick = () => exportPdf(p);
  $('#imp').onclick = () => importDlg(id);
  $('#pfav').onclick = () => { p.favorite = !p.favorite; persist(); render(); };
  $('#more').onclick = () => projectMenu(p);
  app.querySelectorAll('[data-open-trim]').forEach(b => b.onclick = () => openTrim(b.dataset.openTrim));
  const body = $('#tabBody');
  if (tab === 'ph') { import('./photos.js').then(m => m.mediaSection(ctx, body, { projectId: id })); return; }
  if (tab === 'form') return formTab(p, body);
  if (tab === 'calc') {
    const cs = db.calcs.filter(c => c.projectId === id);
    body.innerHTML = cs.length ? `<ul class="list">${cs.map(c => `<li class="item"><div class="main"><div class="t">${esc(c.title)}</div><div class="s">${esc(Object.entries(c.inputs || {}).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join(' · '))} · ${c.at.slice(0, 10)}</div></div><div class="val" style="font-size:1rem;white-space:normal">${esc(c.result)}</div>${c.type === 'trim' ? `<button class="chip" data-open-trim="${c.id}">Open</button>` : ''}<button class="chip danger fix" data-delc="${c.id}">✕</button></li>`).join('')}</ul>` : '<p class="empty">No saved calculations. Use Calc → “Save to project”.</p>';
    body.querySelectorAll('[data-delc]').forEach(b => b.onclick = () => { db.calcs = db.calcs.filter(c => c.id !== b.dataset.delc); persist(); render(); });
    body.querySelectorAll('[data-open-trim]').forEach(b => b.onclick = () => openTrim(b.dataset.openTrim));
    return;
  }
  const list = () => {
    const ms = filterMeasurements(all, f).sort((a, b) => (b.favorite - a.favorite) || (a.value == null) - (b.value == null) || b.measuredAt.localeCompare(a.measuredAt));
    $('#mlist').innerHTML = ms.length ? `<p class="s">${ms.length} of ${all.length}</p><ul class="list">${ms.map(m => measItem(m)).join('')}</ul>` : `<p class="empty">${all.length ? 'No matches.' : 'No measurements yet. Tap Add.'}</p>`;
    bindMeasList(() => viewProject(id));
  };
  list(); bindFilter(f, list);
}
function formTab(p, body) {
  const tids = Object.keys(FORMS);
  const tid = p.template && FORMS[p.template] ? p.template : null;
  if (!tid) {
    body.innerHTML = `<div class="card"><p>Attach a job form to this project. Fields fill automatically from readings with matching labels.</p><select id="pickForm">${tids.map(t => `<option value="${t}">${esc(FORMS[t].title)}</option>`).join('')}</select><button class="primary" id="useForm" style="margin-top:.5rem">Use form (adds missing reading labels)</button></div>`;
    $('#useForm').onclick = () => { p.template = $('#pickForm').value; seedFormLabels(p); persist(); render(); };
    return;
  }
  const rows = fillForm(tid, measOf(p.id), p.form || {});
  body.innerHTML = `<div class="card"><h2 style="margin-top:0">${esc(FORMS[tid].title)}</h2><table class="form">${rows.map(f => `<tr><td>${esc(f.label)}</td><td><b>${esc(formVal(f))}</b> <span class="s">${f.source || ''}</span></td><td class="no-print">${f.source === 'calc' ? '' : `<button class="chip" data-ff="${f.key}">✎</button>`}</td></tr>`).join('')}</table>
   <p class="s">Values come from readings whose label matches the field name; ✎ to override manually. Included in reports.</p><button class="chip" id="chgForm">Change form</button></div>`;
  $('#chgForm').onclick = () => { p.template = null; persist(); render(); };
  body.querySelectorAll('[data-ff]').forEach(b => b.onclick = async () => {
    const f = rows.find(x => x.key === b.dataset.ff); const cur = p.form?.[f.key];
    const r = await modal(f.label, `<label>Value${f.kind === 'length' ? ' (any unit)' : ''} — empty = use reading</label><input name="v" value="${esc(cur == null ? '' : (['length'].includes(f.kind) ? fl(cur) : cur))}">`);
    if (!r) return; const raw = r.data.get('v').trim(); p.form ||= {};
    if (!raw) delete p.form[f.key];
    else if (f.kind === 'text') p.form[f.key] = raw;
    else { const v = readValue(raw, f.kind === 'number' ? 'number' : f.kind); if (!v) return toast('Cannot parse'); p.form[f.key] = v.meters; }
    log(db, 'update', 'project', p.id, `Form "${f.label}" = ${raw || '(reading)'}`, p.id); persist(); render();
  });
}
function formVal(f) { if (f.value == null) return '—'; if (typeof f.value === 'string' || f.kind === 'text') return String(f.value); if (f.kind === 'number') return String(+(+f.value).toFixed(2)); return formatValue({ kind: f.kind, value: f.value }, unit(), disp()); }
function seedFormLabels(p) {
  const have = new Set(measOf(p.id).map(m => m.label.trim().toLowerCase()));
  for (const fd of FORMS[p.template].fields) if (fd.from && !have.has(fd.from[0].toLowerCase())) db.measurements.push(newMeasurement({ projectId: p.id, label: fd.from[0], value: null, source: 'template' }));
}
async function projectMenu(p) {
  const r = await modal(p.name, `<div class="list" style="display:grid;gap:.5rem">
   <button value="pdf">PDF report</button><button value="csv">Export CSV</button><button value="xlsx">Export Excel (.xlsx)</button><button value="report">Print report (standard)</button><button value="reportd">Print report (detailed)</button>
   <button value="plan">Room plan / floor plan</button><button value="share">Share / save project file (.json)</button>
   <button value="rename">Rename / edit</button><button value="arch">${p.archived ? 'Unarchive' : 'Archive'}</button><button value="del" class="danger">Delete project</button></div>`, []);
  if (!r) return; const a = r.action;
  if (a === 'csv') {
    const estimates = db.calcs.filter(c => c.projectId === p.id && c.type === 'estimate').map(c => ({ room: c.title, result: c.result }));
    const { floorData } = await import('./sketch.js');
    const plan = floorData(ctx, p.id, null);
    const walls = plan.rooms.flatMap((r, i) => plan.solved[i].wallInfo.map(w => ({ room: r.name, wall: w.label, length: +w.length.toFixed(4), source: w.derived ? 'derived' : (w.assigned ? 'measured' : 'drawn') })));
    download(`${slug(p.name)}_${stamp()}.csv`, toCSV(measOf(p.id), unit(), true, ftDigits(), estimates, walls), 'text/csv;charset=utf-8');
    log(db, 'export', 'project', p.id, 'Exported CSV', p.id); persist();
  }
  if (a === 'pdf') exportPdf(p);
  if (a === 'report') location.hash = `#/report/${p.id}`;
  if (a === 'reportd') location.hash = `#/report/${p.id}/detailed`;
  if (a === 'plan') location.hash = `#/plan/${p.id}`;
  if (a === 'xlsx') exportXLSX(p);
  if (a === 'share') shareProject(p);
  if (a === 'rename') {
    const e = await modal('Edit project', `<label>Name</label><input name="name" value="${esc(p.name)}" required><label>Description</label><input name="description" value="${esc(p.description)}"><label>Tags (comma)</label><input name="tags" value="${esc(p.tags.join(', '))}">`);
    if (e) { const old = p.name; p.name = e.data.get('name').trim() || old; p.description = e.data.get('description'); p.tags = splitTags(e.data.get('tags')); p.updatedAt = now(); log(db, 'update', 'project', p.id, old !== p.name ? `Renamed "${old}" → "${p.name}"` : `Edited project "${p.name}"`, p.id); persist(); render(); }
  }
  if (a === 'arch') { p.archived = !p.archived; p.updatedAt = now(); log(db, p.archived ? 'archive' : 'unarchive', 'project', p.id, `${p.archived ? 'Archived' : 'Unarchived'} "${p.name}"`, p.id); persist(); render(); }
  if (a === 'del') {
    const n = measOf(p.id).length;
    if (await confirmBox(`Delete "${p.name}" and its ${n} measurement(s)? This cannot be undone (export a backup first if unsure).`)) {
      db.measurements = db.measurements.filter(m => m.projectId !== p.id); db.projects = db.projects.filter(x => x !== p);
      db.rooms = db.rooms.filter(r => r.projectId !== p.id); db.calcs = db.calcs.filter(c => c.projectId !== p.id);
      for (const r of await media.byProject(p.id).catch(() => [])) await media.del(r.id);
      log(db, 'delete', 'project', p.id, `Deleted project "${p.name}" (${n} measurements)`); persist(); location.hash = '#/';
    }
  }
}
async function exportXLSX(p) {
  const [{ buildXLSX }, { floorData }] = await Promise.all([import('./xlsx.js'), import('./sketch.js')]);
  const ms = measOf(p.id); const dual = ['m', 'cm', 'mm'].includes(unit()) ? 'ftin' : 'm';
  const sheets = [{ name: 'Measurements', rows: [['Group', 'Label', 'Value', `Value (${dual})`, 'Canonical (m / m² / m³ / °)', 'Kind', 'Mode', 'Reference', 'Tags', 'Notes', 'Measured at', 'Source', 'Shots', 'Spread (m)'],
    ...ms.map(m => [m.group, m.label, m.value == null ? '' : formatValue(m, unit(), disp()), m.value == null ? '' : formatValue(m, dual, disp()), m.value ?? '', m.kind, m.mode, m.reference, (m.tags || []).join('; '), m.notes, m.measuredAt.replace('T', ' ').slice(0, 19), m.source, m.shots?.length > 1 ? m.shots.map(s => s.value ?? s).join(';') : '', m.shots?.length > 1 && m.spread != null ? m.spread : ''])] }];
  const { rooms, solved } = floorData(ctx, p.id, null);
  if (rooms.length) {
    sheets.push({ name: 'Rooms', rows: [['Floor', 'Room', 'Floor area m²', 'Perimeter m', 'Height m', 'Gross wall m²', 'Openings m²', 'Net wall m²', 'Volume m³', 'Closure gap m'], ...rooms.map((r, i) => { const s = solved[i]; return [r.floor, r.name, +s.area.toFixed(4), +s.perimeter.toFixed(4), r.height, +s.grossWall.toFixed(4), +s.openingArea.toFixed(4), +s.netWall.toFixed(4), +s.volume.toFixed(4), +s.closure.toFixed(4)]; })] });
    sheets.push({ name: 'Walls', rows: [['Floor', 'Room', 'Wall', 'Length m', 'Length', 'Source', 'Gross m²', 'Openings m²', 'Net m²'], ...rooms.flatMap((r, i) => solved[i].wallInfo.map(w => [r.floor, r.name, w.label, +w.length.toFixed(4), fl(w.length), w.derived ? 'derived' : (w.assigned ? 'reading' : 'drawn'), +w.gross.toFixed(4), +w.openings.toFixed(4), +w.net.toFixed(4)]))] });
  }
  if (p.template && FORMS[p.template]) sheets.push({ name: 'Form', rows: [['Field', 'Value', 'Source'], ...fillForm(p.template, ms, p.form || {}).map(f => [f.label, formVal(f), f.source || ''])] });
  const cs = db.calcs.filter(c => c.projectId === p.id); if (cs.length) sheets.push({ name: 'Calculations', rows: [['Calculator', 'Inputs', 'Result', 'Date'], ...cs.map(c => [c.title, Object.entries(c.inputs).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join(', '), c.result, c.at.slice(0, 10)])] });
  const photos = (await media.byProject(p.id).catch(() => [])).filter(r => r.kind === 'photo');
  const { dimensionExportRows } = await import('./annotate.js');
  const dimRows = dimensionExportRows(photos, m => formatLength(m, unit(), disp()));
  const images = [];
  if (dimRows.length > 1) {
    sheets.push({ name: 'Photo dimensions', rows: dimRows });
    const { renderAnnotated } = await import('./photos.js');
    for (const ph of photos) {
      if (!ph.annotations?.some(s => s?.t === 'dim') || !ph.blob) continue;
      try {
        const canvas = await renderAnnotated(ctx, ph);
        const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
        if (blob) images.push({ data: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height });
      } catch (e) { console.warn(e); }
    }
  }
  downloadBlob(`${slug(p.name)}_${stamp()}.xlsx`, new Blob([buildXLSX(sheets, { images })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  log(db, 'export', 'project', p.id, 'Exported XLSX', p.id); persist();
}
async function exportPdf(p) {
  toast('Building the PDF…');
  try {
    const { exportProjectPdf } = await import('./pdf-report.js');
    const res = await exportProjectPdf(ctx, p.id);
    if (res.error === 'cancelled') return toast('Share cancelled.');
    if (res.via === 'download' && res.blob) { downloadBlob(`${slug(p.name)}.pdf`, res.blob); toast('Download started. If no file appears, use the share sheet.'); }
    else if (res.via === 'share') toast('Share sheet opened with the PDF.');
    else if (res.via === 'tab') toast('Opened the PDF. Save it from there.');
    else toast('Could not share the PDF.');
    log(db, 'export', 'project', p.id, 'Exported PDF report', p.id); persist();
  } catch (e) { console.error(e); toast('Could not build the PDF'); }
}
async function shareProject(p) {
  const data = { app: 'MeasureLedger', kind: 'project', exportedAt: now(), schemaVersion: SCHEMA_VERSION, project: p, measurements: measOf(p.id), rooms: db.rooms.filter(r => r.projectId === p.id), calcs: db.calcs.filter(c => c.projectId === p.id) };
  const name = `${slug(p.name)}.measureledger.json`; const text = JSON.stringify(data, null, 2);
  try {
    const file = new File([text], name, { type: 'application/json' });
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: p.name }); return; }
  } catch (e) { if (e.name === 'AbortError') return; }
  download(name, text, 'application/json');
}
const splitTags = s => [...new Set(String(s || '').split(/[,;#]/).map(t => t.trim()).filter(Boolean))];

// ---------- Measurement edit ----------
async function editMeasurement(mid, pid) {
  const m = mid ? db.measurements.find(x => x.id === mid) : null;
  const projectId = m?.projectId || pid;
  const recent = [...new Set(db.measurements.filter(x => x.projectId === projectId && x.label).map(x => x.label))].slice(0, 30);
  const valStr = m?.value != null ? (m.original || (m.kind === 'length' ? fl(m.value) : formatValue(m, unit()).split(' · ')[0])) : '';
  const local = (m?.measuredAt ? new Date(m.measuredAt) : new Date()); local.setMinutes(local.getMinutes() - local.getTimezoneOffset());
  const r = await modal(m ? 'Edit measurement' : 'Add measurement', `
   <label>Label</label><input name="label" list="labels" value="${esc(m?.label)}" placeholder="e.g. North wall"><datalist id="labels">${recent.map(l => `<option value="${esc(l)}">`).join('')}</datalist>
   <label>Value <span id="pv"></span></label><input name="value" value="${esc(valStr)}" inputmode="text" autocomplete="off" placeholder="12' 6 1/2&quot; · 3.82 m · 120 sq ft · 6/12 · 30°">
   <p id="sanity" class="warn-inline" hidden></p>
   <div class="grid2"><div><label>Kind</label><select name="kind">${KINDS.map(k => `<option ${k === (m?.kind || 'length') ? 'selected' : ''}>${k}</option>`).join('')}</select></div>
   <div><label>Mode</label><select name="mode">${MODES.map(k => `<option ${k === (m?.mode || 'distance') ? 'selected' : ''}>${k}</option>`).join('')}</select></div>
   <div><label>Reference point</label><select name="reference">${['rear', 'front', 'tripod', 'pin', ''].map(k => `<option ${k === (m?.reference ?? 'rear') ? 'selected' : ''} value="${k}">${k || '—'}</option>`).join('')}</select></div>
   <div><label>Room / group</label><input name="group" value="${esc(m?.group)}"></div></div>
   <label>Tags (comma)</label><input name="tags" value="${esc((m?.tags || []).join(', '))}">
   <label>Notes</label><input name="notes" value="${esc(m?.notes)}">
   <label>Measured at</label><input type="datetime-local" name="at" value="${local.toISOString().slice(0, 16)}">
   ${m ? `<p class="s">Source: ${esc(m.source)} · created ${m.createdAt.slice(0, 16).replace('T', ' ')}</p><label>Photos & voice</label><div id="mMedia"></div>` : '<p class="s">Save first to attach photos / voice notes.</p>'}`,
  [...(m ? [{ v: 'del', label: 'Delete', cls: 'danger' }] : []), ...(!m ? [{ v: 'again', label: 'Save + next' }] : []), { v: 'ok', label: 'Save', cls: 'primary' }],
  form => {
    const v = form.elements.value, k = form.elements.kind, pv = $('#pv', form);
    const upd = () => {
      const x = readValue(v.value, k.value);
      pv.textContent = v.value.trim() ? (x ? `= ${formatValue({ kind: k.value, value: x.meters }, unit(), disp())}` : '⚠ cannot parse') : '';
      pv.className = x ? 'ok' : 'bad';
      const box = form.querySelector('#sanity');
      const ws = k.value === 'length' && x && !m?.checked ? checkPlausible(x.meters) : [];
      if (!box) return;
      box.replaceChildren();
      if (!ws.length) { box.hidden = true; return; }
      box.hidden = false;
      box.append(document.createTextNode(ws[0].message + ' '));
      const edit = document.createElement('button'); edit.type = 'button'; edit.textContent = 'Edit'; edit.onclick = () => v.focus();
      const keep = document.createElement('button'); keep.type = 'button'; keep.textContent = 'Keep';
      keep.onclick = () => { form.dataset.checked = '1'; form.querySelector('button[value="ok"], button[value="again"]')?.click(); };
      box.append(edit, keep);
    };
    v.oninput = k.onchange = upd; upd(); setTimeout(() => (m ? v : form.elements.label).focus(), 50);
    form.elements.mode.onchange = e => { if (e.target.value === 'pitch') { k.value = 'slope'; upd(); } };
    if (m) import('./photos.js').then(x => x.mediaSection(ctx, $('#mMedia', form), { projectId: m.projectId, measurementId: m.id, compact: true }));
  });
  if (!r) return;
  if (r.action === 'del') {
    if (await confirmBox(`Delete "${m.label || 'measurement'}"? Its photos stay in the project.`)) { for (const r of (await media.byProject(m.projectId)).filter(r => r.measurementId === m.id)) await media.put({ ...r, measurementId: null }); db.measurements = db.measurements.filter(x => x !== m); log(db, 'delete', 'measurement', m.id, `Deleted "${m.label}" (${fmt(m)})`, m.projectId); touch(m.projectId); persist(); render(); }
    return;
  }
  const d = r.data, raw = d.get('value').trim(), kind = d.get('kind');
  const parsed = raw ? readValue(raw, kind) : null;
  if (raw && !parsed) { toast('Could not parse value — not saved'); return editMeasurement(mid, pid); }
  const fields = { label: d.get('label').trim(), kind, mode: d.get('mode'), reference: d.get('reference'), group: d.get('group').trim(), tags: splitTags(d.get('tags')), notes: d.get('notes').trim(),
    value: parsed ? parsed.meters : null, unit: parsed?.unit || (m?.unit ?? db.settings.unit), original: raw, measuredAt: d.get('at') ? new Date(d.get('at')).toISOString() : now() };
  if (r.form?.dataset?.checked === '1') fields.checked = true;
  else if (m?.checked && parsed?.meters === m.value) fields.checked = true;
  if (m) {
    const before = fmt(m); Object.assign(m, fields, { updatedAt: now() });
    log(db, 'update', 'measurement', m.id, `Edited "${m.label}"${before !== fmt(m) ? `: ${before} → ${fmt(m)}` : ''}`, m.projectId);
  } else {
    const n = newMeasurement({ ...fields, projectId, source: 'manual' }); if (fields.checked) n.checked = true; db.measurements.push(n);
    log(db, 'create', 'measurement', n.id, `Added "${n.label}" ${fmt(n)}`, projectId);
  }
  touch(projectId); persist(); toast('Saved'); render();
  if (r.action === 'again') editMeasurement(null, projectId);
}
function readValue(raw, kind) {
  const du = unit() === 'ftin' ? 'ft' : unit();
  if (kind === 'length') return parseLength(raw, du);
  const wrap = r => (r ? { meters: r.value, unit: r.unit } : null);
  if (kind === 'area') return wrap(parseArea(raw, du));
  if (kind === 'volume') return wrap(parseVolume(raw, du));
  if (kind === 'angle' || kind === 'slope') return wrap(parseAngle(raw));
  const n = parseFloat(String(raw).replace(',', '.')); return isFinite(n) ? { meters: n, unit: '' } : null;
}
function touch(pid) { const p = proj(pid); if (p) p.updatedAt = now(); }

// ---------- Import ----------
async function importDlg(pid) {
  let parsed = null;
  const r = await modal('Import measurements', `<p class="s">Paste notes (one per line, e.g. <code>North wall: 12' 6 1/2" #kitchen</code>) or CSV with a header row (label,value,…). Or pick a .csv/.txt file.</p>
   <input type="file" name="file" accept=".csv,.txt,text/*"><textarea name="text" placeholder="Length: 12' 6&quot;&#10;Width = 3.82 m"></textarea>
   <label>Bare numbers are in</label><select name="du">${UNITS.filter(u => u[0] !== 'ftin').map(u => `<option value="${u[0]}" ${u[0] === (unit() === 'ftin' ? 'ft' : unit()) ? 'selected' : ''}>${u[1]}</option>`).join('')}</select>
   <div id="prev"></div>`, [{ v: 'ok', label: 'Import', cls: 'primary' }], form => {
    const ta = form.elements.text, prev = $('#prev', form);
    const run = () => {
      parsed = parseImport(ta.value, { defaultUnit: form.elements.du.value });
      prev.innerHTML = !ta.value.trim() ? '' : `<p class="s">${parsed.format.toUpperCase()}: <b class="ok">${parsed.items.length} ok</b>${parsed.errors.length ? `, <b class="bad">${parsed.errors.length} skipped</b>` : ''}</p>
       <table><tr><th>Label</th><th>Value</th><th>Tags</th></tr>${parsed.items.slice(0, 50).map(m => `<tr><td>${esc(m.label)}</td><td>${esc(fmt(m))}</td><td>${esc(m.tags.join(', '))}</td></tr>`).join('')}
       ${parsed.errors.map(e => `<tr class="bad"><td colspan=3>Line ${e.line}: ${esc(e.text)} — ${e.error}</td></tr>`).join('')}</table>`;
    };
    ta.oninput = form.elements.du.onchange = run;
    form.elements.file.onchange = async e => { const f = e.target.files[0]; if (f) { ta.value = await f.text(); run(); } };
  });
  if (!r || !parsed?.items.length) return;
  parsed.items.forEach(m => { m.projectId = pid; db.measurements.push(m); });
  log(db, 'import', 'project', pid, `Imported ${parsed.items.length} measurement(s) via ${parsed.format}`, pid);
  touch(pid); persist(); toast(`Imported ${parsed.items.length}`); render();
}

function viewTools() {
  const projects = db.projects.filter(p => !p.archived);
  const job = (p, hash, label, blurb) => `<li class="item"><a class="main" href="${hash}"><div class="t">${esc(label)}</div><div class="s">${esc(p.name)} · ${esc(blurb)}</div></a></li>`;
  app.innerHTML = `<h1>Tools</h1><p class="help">The jobs that are not a single laser shot. Open one when you already have a project.</p>
   <ul class="list">
    <li class="item"><a class="main" href="#/calc"><div class="t">Calculators</div><div class="s">Pitch, area, volume, and a cut list, without the meter.</div></a></li>
    <li class="item"><a class="main" href="#/compare"><div class="t">Compare</div><div class="s">How one label changed across rooms and days.</div></a></li>
    <li class="item"><a class="main" href="#/search"><div class="t">Search readings</div><div class="s">Find a label, a note, or a tag in any project.</div></a></li>
    <li class="item"><a class="main" href="#/capture"><div class="t">Measure a room</div><div class="s">Walk length, width, height, and a diagonal, one step at a time.</div></a></li>
   </ul>
   ${projects.length ? `<h2>In a project</h2><ul class="list">${projects.flatMap(p => [
     job(p, `#/plan/${p.id}`, 'Floor plan', 'Sketch or import a Polycam scan, then check each wall.'),
     job(p, `#/estimate/${p.id}`, 'Materials', 'Paint, drywall, flooring, and trim from the room.'),
     `<li class="item"><button type="button" class="main" data-photos="${p.id}" style="background:none;border:0;box-shadow:none;text-align:left;padding:0;min-height:44px"><div class="t">Photos</div><div class="s">${esc(p.name)} · Dimensions stay on the picture.</div></button></li>`,
   ]).join('')}</ul>` : '<p class="empty">Create a project first. The plan, the estimate, and photos live on it.</p>'}`;
  app.querySelectorAll('[data-photos]').forEach(b => b.onclick = () => { sessionStorage.setItem('ml.tab.' + b.dataset.photos, 'ph'); location.hash = `#/p/${b.dataset.photos}`; });
}
function viewMore() {
  app.innerHTML = `<h1>More</h1><p class="help">Settings for this phone. The extra tools are under Advanced.</p>
   <ul class="list">
    <li class="item"><a class="main" href="#/settings"><div class="t">Settings</div><div class="s">Units, how reports look, and the backup that stays on this phone.</div></a></li>
    <li class="item"><a class="main" href="#/search"><div class="t">Search</div><div class="s">Find a reading in any project.</div></a></li>
   </ul>
   <h2>Advanced</h2>
   <ul class="list">
    <li class="item"><a class="main" href="#/measure?advanced=1"><div class="t">Meter modes and recent shots</div><div class="s">Distance, area, volume, Pythagoras, repeat-and-average, and the shot list.</div></a></li>
    <li class="item"><button type="button" class="main" id="moreQuick" style="background:none;border:0;box-shadow:none;text-align:left;padding:0;min-height:44px"><div class="t">Quick measure</div><div class="s">One plain distance shot.</div></button></li>
    <li class="item"><a class="main" href="#/compare"><div class="t">Compare</div><div class="s">How one label changed over time.</div></a></li>
    <li class="item"><a class="main" href="#/ble"><div class="t">Bluetooth lab</div><div class="s">Why the meter did or did not connect. Nothing here is written to the meter.</div></a></li>
    <li class="item"><a class="main" href="#/audit"><div class="t">History</div><div class="s">What changed on this phone.</div></a></li>
    <li class="item"><a class="main" href="#/settings"><div class="t">Shots per reading</div><div class="s">Average 2 or 3 presses. It is in Settings.</div></a></li>
   </ul>`;
  $('#moreQuick').onclick = () => { activeJob = createJob('quick'); location.hash = '#/measure'; };
}
const ONBOARD_STEPS = [
  { title: 'Connect your S50', body: 'Turn the meter on. Tap Connect and pick it from the list. The name and status stay at the top of Measure.', action: 'connect', actionLabel: 'Connect' },
  { title: 'Pick Wall or length', body: 'That is the easiest first job. Aim at the far end of a wall and press the button on the meter. The app tells you the next step.', action: null },
  { title: 'Save it to a project', body: 'Tap Save to project and pick the job, or make a new one. Flooring, paint, and concrete are other choices on the same screen.', action: null },
];
let onboardStep = 0;
function maybeOnboarding() {
  const host = $('#onboard'); if (!host) return;
  if (onboardingDone(localStorage)) { host.hidden = true; host.innerHTML = ''; return; }
  const step = ONBOARD_STEPS[onboardStep] || ONBOARD_STEPS[0];
  host.hidden = false;
  host.innerHTML = `<div class="card"><p class="s">Step ${onboardStep + 1} of ${ONBOARD_STEPS.length}</p><h2 style="margin-top:0;text-transform:none;letter-spacing:-.02em;font-size:1.35rem;color:var(--fg)">${esc(step.title)}</h2><p>${esc(step.body)}</p>
   <div class="row">${step.action === 'connect' ? `<button type="button" class="primary" id="onConnect">Connect</button>` : ''}<button type="button" class="primary" id="onNext">${onboardStep === ONBOARD_STEPS.length - 1 ? 'Done' : 'Next'}</button><button type="button" id="onSkip">Skip</button></div></div>`;
  $('#onSkip').onclick = () => { finishOnboarding(localStorage); host.hidden = true; host.innerHTML = ''; };
  $('#onNext').onclick = () => {
    if (onboardStep >= ONBOARD_STEPS.length - 1) { finishOnboarding(localStorage); host.hidden = true; host.innerHTML = ''; return; }
    onboardStep += 1; maybeOnboarding();
  };
  $('#onConnect')?.addEventListener('click', () => { if (!isMeasureHash()) location.hash = '#/measure'; meter.connect('s50'); });
}

// ---------- Search (global) ----------
const gf = {};
function viewSearch() {
  const tags = [...new Set(db.measurements.flatMap(m => m.tags || []))].sort();
  app.innerHTML = `<h1>Search</h1><p class="help">Find a reading by its label, note, or tag, in any project.</p><select id="fproj" class="no-print"><option value="">All projects</option>${db.projects.map(p => `<option value="${p.id}" ${p.id === gf.projectId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
   <label class="no-print"><input type="checkbox" id="favOnly" ${gf.fav ? 'checked' : ''} style="width:auto;min-height:0"> Favorites only</label>
   ${filterBar(gf, tags)}<div id="mlist"></div>`;
  const list = () => {
    let ms = filterMeasurements(db.measurements, gf); if (gf.fav) ms = ms.filter(m => m.favorite);
    ms.sort((a, b) => b.measuredAt.localeCompare(a.measuredAt));
    $('#mlist').innerHTML = ms.length ? `<p class="s">${ms.length} result(s)</p><ul class="list">${ms.slice(0, 300).map(m => measItem(m, true)).join('')}</ul>` : `<p class="empty">${gf.q ? 'Nothing matches. Try a shorter label.' : 'Type a label, a note, or a tag.'}</p>`;
    bindMeasList(list);
  };
  bindFilter(gf, list); $('#fproj').onchange = e => { gf.projectId = e.target.value; list(); };
  $('#favOnly').onchange = e => { gf.fav = e.target.checked; list(); }; list();
}

// ---------- Calculators ----------
function lenInput(name, label, ph = '') {
  const opts = db.measurements.filter(m => m.kind === 'length' && m.value != null).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 60);
  return `<div><label>${label}</label><input name="${name}" data-len placeholder="${esc(ph)}" list="mlist-${name}" autocomplete="off">
   <datalist id="mlist-${name}">${opts.map(m => `<option value="${esc(fl(m.value))}">${esc((proj(m.projectId)?.name || '') + ' · ' + m.label)}</option>`).join('')}</datalist></div>`;
}
const CALCS = [
  ['pitch', 'Roof pitch / slope', () => `<div><label>Pitch (6/12, 26.6°, 50%, 4' / 12')</label><input name="pitch" data-raw value="6/12"></div>` + lenInput('run', 'Horizontal run (optional)') + lenInput('oh', 'Overhang (optional)'),
    (v, n, f) => { const a = parseAngle(f.get('pitch')); if (!a) return f.get('pitch') ? '<span class="bad">Cannot parse pitch</span>' : ''; let out = formatPitch(a.value); if (v.run) { const r = calc.rafter(v.run, a.value, v.oh || 0); out += `<br>Rise ${fl(r.rise)} · rafter ${fl(r.rafter)} · factor ${r.factor.toFixed(4)}`; } return out; }],
  ['earth', 'Earthworks / excavation volume', () => `<div style="grid-column:1/-1"><label>Depths per grid row (commas between values; any unit). One row + area = average method.</label><textarea name="depths" style="min-height:5rem" placeholder="1.0, 1.2, 1.5&#10;1' 2&quot;, 1', 1' 4&quot;"></textarea></div>` + lenInput('dx', 'Grid spacing X') + lenInput('dy', 'Grid spacing Y') + `<div><label>…or area (for average method)</label><input name="area" data-raw placeholder="400 sq ft"></div><div><label>Swell %</label><input name="swell" type="number" value="25"></div>`,
    (v, n, f) => { const du = unit() === 'ftin' ? 'ft' : unit(); const rows = f.get('depths').split('\n').map(l => l.trim()).filter(Boolean).map(l => (/[,;\t]/.test(l) ? l.split(/\s*[,;\t]\s*/) : l.split(/\s+/)).filter(Boolean).map(t => parseLength(t, du)?.meters));
      if (!rows.length) return ''; if (rows.some(r => r.some(x => x == null))) return '<span class="bad">Cannot parse a depth</span>';
      const sw = n.swell || 0; const ar = f.get('area') ? parseArea(f.get('area'), du) : null;
      try { if (rows.length >= 2 && v.dx && v.dy) { const g = calc.earthworksGrid(rows, v.dx, v.dy); return `${formatVolume(g.volume, unit(), disp())} bank · ${formatVolume(g.volume * (1 + sw / 100), unit(), disp())} loose (+${sw}%)<br>${g.cells} cells · area ${formatArea(g.area, unit(), disp())} · avg depth ${fl(g.avgDepth)}${['ftin', 'ft', 'in'].includes(unit()) ? ` · ${(g.volume / 0.764554858).toFixed(2)} yd³` : ''}`; }
        if (ar) { const a = calc.earthworksAvg(ar.value, rows.flat(), sw); return `${formatVolume(a.volume, unit(), disp())} bank · ${formatVolume(a.loose, unit(), disp())} loose · avg depth ${fl(a.avgDepth)}${['ftin', 'ft', 'in'].includes(unit()) ? ` · ${(a.loose / 0.764554858).toFixed(2)} yd³ loose` : ''}`; }
        return '<span class="s">Enter grid spacing X/Y (≥2 rows) or an area.</span>'; } catch (e) { return `<span class="bad">${esc(e.message)}</span>`; } }],
  ['area', 'Area (L × W)', () => lenInput('l', 'Length') + lenInput('w', 'Width'), v => v.l && v.w && `${formatArea(calc.area(v.l, v.w), unit(), disp())}`],
  ['vol', 'Volume (L × W × H)', () => lenInput('l', 'Length') + lenInput('w', 'Width') + lenInput('h', 'Height'), v => v.l && v.w && v.h && formatVolume(calc.volume(v.l, v.w, v.h), unit(), disp())],
  ['pyth', 'Pythagorean / diagonal', () => lenInput('a', 'Side A') + lenInput('b', 'Side B'), v => v.a && v.b && `Diagonal ${fl(calc.hypot(v.a, v.b))}`],
  ['sq', 'Squareness check', () => lenInput('l', 'Length') + lenInput('w', 'Width') + lenInput('d1', 'Diagonal 1') + lenInput('d2', 'Diagonal 2 (optional)') + `<div><label>Tolerance</label><input name="tol" data-len value="1/8&quot;"></div>`,
    v => { if (!v.l || !v.w) return ''; const ideal = fl(calc.hypot(v.l, v.w)); if (!v.d1) return `Ideal diagonal ${ideal}`; const s = calc.squareness(v.l, v.w, v.d1, v.d2 ?? null, v.tol ?? 0.003175); return `<span class="${s.square ? 'ok' : 'bad'}">${s.square ? '✔ Square' : '✘ Out of square'}</span> · ideal ${ideal} · Δ ${fl(s.diff)}`; }],
  ['slope', 'Slope / angle', () => lenInput('rise', 'Rise') + lenInput('run', 'Run'), v => { if (!v.rise || !v.run) return ''; const s = calc.slope(v.rise, v.run); return `${s.pct.toFixed(2)}% · ${s.deg.toFixed(2)}° · ${s.inPerFt.toFixed(3)} in/ft`; }],
  ['floor', 'Flooring boxes', () => lenInput('l', 'Room length') + lenInput('w', 'Room width') + `<div><label>ft² per box</label><input name="box" type="number" step="any" value="20"></div><div><label>Waste %</label><input name="waste" type="number" value="10"></div>`,
    (v, n) => v.l && v.w && n.box > 0 && (r => `${r.boxes} boxes (${r.needFt2.toFixed(1)} ft² incl. waste)`)(calc.flooringBoxes(calc.area(v.l, v.w), n.box, n.waste || 0))],
  ['dry', 'Drywall sheets', () => lenInput('l', 'Wall run (total)') + lenInput('h', 'Wall height') + `<div><label>Openings ft² (subtract)</label><input name="open" type="number" step="any" value="0"></div><div><label>Sheet</label><select name="sheet"><option>4x8</option><option>4x10</option><option>4x12</option></select></div><div><label>Waste %</label><input name="waste" type="number" value="10"></div>`,
    (v, n, f) => { if (!v.l || !v.h) return ''; const a = Math.max(0, calc.area(v.l, v.h) - (n.open || 0) * M_PER.ft ** 2); const [w, h] = f.get('sheet').split('x').map(Number); const r = calc.drywallSheets(a, w, h, n.waste || 0); return `${r.sheets} sheets ${w}×${h} (${r.needFt2.toFixed(1)} ft²)`; }],
  ['posts', 'Fence / deck posts', () => lenInput('run', 'Run length') + lenInput('max', 'Max spacing', `8'`), v => v.run && v.max && (r => `${r.posts} posts · ${r.spans} spans @ ${fl(r.spacing)}`)(calc.posts(v.run, v.max))],
  ['cut', 'Cut list', () => `<div><label>Pieces (one per line, “qty x length” ok)</label><textarea name="pieces" style="min-height:5rem" placeholder="4 x 3' 2&quot;&#10;2 x 5' 6&quot;"></textarea></div>` + lenInput('stock', 'Stock length', `8'`) + `<div><label>Kerf</label><input name="kerf" data-len value="1/8&quot;"></div>`,
    (v, n, f) => { if (!v.stock) return ''; const pcs = []; for (const line of f.get('pieces').split('\n')) { if (!line.trim()) continue; const mm = line.match(/^\s*(\d+)\s*[x×]\s*(.+)$/i); const p = parseLength(mm ? mm[2] : line); if (!p) return `<span class="bad">Can't parse: ${esc(line)}</span>`; for (let i = 0; i < (mm ? +mm[1] : 1); i++) pcs.push(p.meters); }
      if (!pcs.length) return ''; try { const b = calc.cutList(pcs, v.stock, v.kerf ?? 0.003175); return `${b.length} stock piece(s)<br>` + b.map((x, i) => `#${i + 1}: ${x.cuts.map(fl).join(' + ')} <span class="s">(offcut ${fl(x.left)})</span>`).join('<br>'); } catch (e) { return `<span class="bad">${esc(e.message)}</span>`; } }],
];
function viewCalc() {
  app.innerHTML = `<h1>Calculators</h1><p class="help">Pitch, area, volume, and a cut list. Use these when you are not shooting the S50.</p><p class="s">Type any unit (12' 6", 3.82 m…) or pick a saved measurement from the suggestions.</p>
   ${CALCS.map(([id, t, f]) => `<details class="card" ${sessionStorage.getItem('ml.calc') === id ? 'open' : ''} data-c="${id}"><summary><b>${t}</b></summary><form class="grid2">${f()}</form><div class="out"></div><div class="row no-print"><select class="savep">${db.projects.filter(p => !p.archived).map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select><button class="chip fix savec">Save to project</button></div></details>`).join('')}`;
  app.querySelectorAll('details').forEach(d => {
    const c = CALCS.find(x => x[0] === d.dataset.c), form = $('form', d), out = $('.out', d);
    d.ontoggle = () => d.open && sessionStorage.setItem('ml.calc', c[0]);
    form.oninput = form.onchange = () => {
      const fd = new FormData(form), v = {}, n = {};
      form.querySelectorAll('[data-len]').forEach(i => { const p = parseLength(i.value, unit() === 'ftin' ? 'ft' : unit()); if (p && p.meters > 0) v[i.name] = p.meters; });
      form.querySelectorAll('input[type=number]').forEach(i => n[i.name] = parseFloat(i.value));
      try { out.innerHTML = c[3](v, n, fd) || ''; } catch (e) { out.textContent = ''; console.warn(e); }
    };
    form.onsubmit = e => e.preventDefault();
    $('.savec', d).onclick = () => {
      const pid = $('.savep', d).value, txt = out.textContent.trim(); if (!pid) return toast('Create a project first'); if (!txt) return toast('Nothing to save yet');
      const inputs = {}; for (const [k, v] of new FormData(form)) if (typeof v === 'string' && v.trim()) inputs[k] = v.trim();
      db.calcs.push({ id: uid('c'), projectId: pid, type: c[0], title: c[1], inputs, result: txt, at: now() });
      log(db, 'create', 'calc', '', `Saved ${c[1]}: ${txt.slice(0, 80)}`, pid); touch(pid); persist(); toast('Saved to project');
    };
  });
}

// ---------- Report (lazy) ----------
function viewReport(id, variant) { import('./report.js').then(m => m.viewReport(ctx, app, id, variant || 'standard')).catch(e => { console.error(e); app.innerHTML = '<p class="empty">Report failed to load</p>'; }); }

// ---------- Compare ----------
function viewCompare(q) {
  const label = new URLSearchParams(q || '').get('label') || '';
  const labels = comparableLabels(db.measurements);
  if (!label) {
    app.innerHTML = `<h1>Compare</h1><p class="help">See how one label changed across rooms, projects, and days.</p><input id="cq" type="search" placeholder="Filter labels…">
     <ul class="list" id="cl">${labels.map(l => `<li class="item"><a class="main" href="#/compare?label=${encodeURIComponent(l.label)}"><div class="t">${esc(l.label)}</div><div class="s">${l.n} reading(s) · ${l.projects} project(s)</div></a></li>`).join('') || '<p class="empty">Save a labelled reading first. Then it shows up here.</p>'}</ul>`;
    $('#cq').oninput = e => app.querySelectorAll('#cl .item').forEach(li => (li.hidden = !li.textContent.toLowerCase().includes(e.target.value.toLowerCase())));
    return;
  }
  const rows = compareByLabel(db.measurements, label, db.projects);
  const d = (x, k) => (x == null ? '' : `<span class="${x > 0 ? 'ok' : x < 0 ? 'bad' : ''}">${x > 0 ? '+' : ''}${esc(k === 'length' ? fl(x) : formatValue({ kind: k, value: x }, unit(), disp()))}</span>`);
  const vals = rows.map(r => r.value); const mn = Math.min(...vals), mx = Math.max(...vals);
  app.innerHTML = `<a href="#/compare">← All labels</a><h1>${esc(label)}</h1>
   ${rows.length ? `<p class="s">${rows.length} reading(s) · range ${esc(formatValue({ kind: rows[0].kind, value: mn }, unit(), disp()))} – ${esc(formatValue({ kind: rows[0].kind, value: mx }, unit(), disp()))} · spread ${esc(formatValue({ kind: rows[0].kind, value: mx - mn }, unit(), disp()))}</p>
   <table><tr><th>Date</th><th>Project</th><th>Group</th><th>Value</th><th>Δ prev</th><th>Δ first</th></tr>${rows.map(r => `<tr><td>${r.measuredAt.slice(0, 10)}</td><td><a href="#/p/${r.projectId}">${esc(r.project)}</a></td><td>${esc(r.group)}</td><td><b>${esc(formatValue({ kind: r.kind, value: r.value }, unit(), disp()))}</b></td><td>${d(r.dPrev, r.kind)}</td><td>${d(r.dFirst, r.kind)}</td></tr>`).join('')}</table>` : '<p class="empty">No readings with that label.</p>'}`;
}

function bleHelp(avail) {
  const steps = (avail.steps || []).map(s => `<li>${esc(s)}</li>`).join('');
  const store = avail.reason === 'unavailable' ? `<p><a href="https://apps.apple.com/us/app/bluefy-web-ble-browser/id1492822055" rel="noopener">Bluefy — Web BLE Browser on the App Store</a></p>` : '';
  return `<div class="card notice" role="status"><h2>${esc(avail.title)}</h2><p>${esc(avail.summary)}</p>${avail.details ? `<p>${esc(avail.details)}</p>` : ''}${steps ? `<ol>${steps}</ol>` : ''}${store}<p>${esc(avail.manual)}</p><p><a href="#/">Back to projects</a> — hand entry, paste, and CSV import stay available.</p></div>`;
}
function showBleBanner(text, tone) {
  const el = $('#bBanner'); if (!el) return;
  el.hidden = !text; el.className = `card banner ${tone || 'info'}`; el.textContent = text || '';
}

// ---------- Live S50 ----------
const loadedLive = loadLive();
let liveHist = { readings: loadedLive.readings || [] };
let liveRepeat = loadedLive.repeat || { on: false, shots: [], checked: false };
let liveGroup = loadedLive.group || { shots: [] };
let capture = loadCapture();
function savePacked() { saveLive({ readings: liveHist.readings, repeat: liveRepeat, group: liveGroup }); }
const shotsPer = () => shotsSetting(db.settings.shots);
let capturePending = null;
let captureFlash = false;
let liveFlash = false;
let liveProgress = null;
let liveAgoTimer = 0;
let measureMode = 'distance';
let forceGuide = false;
let activeJob = null;
let activeTrim = null;
let jobAfterSave = null;
const bleLog = [];
let lastLabReading = null;
let labCompact = true;
const meter = createS50Link({
  scan: (onEvent, mode) => scan(onEvent, undefined, mode),
  open: (onEvent, device) => openMeter(device, onEvent),
  explain: e => explainBleError(e, e?.step || 'requestDevice'),
});

function onLiveHash() {
  if (!isMeasureHash()) { clearInterval(liveAgoTimer); liveAgoTimer = 0; }
}
window.addEventListener('hashchange', onLiveHash);

function paintOpenScreen() {
  const h = location.hash || '#/';
  if (h.startsWith('#/capture')) {
    if (capture) captureRun();
    else if (!$('#cStart')) viewCapture(h.split('?')[1] || '');
  } else if (isMeasureHash(h)) viewLive();
  else if (h.split('?')[0] === '#/ble') refreshLab();
}

function shotLine(shots) { return (shots || []).map(s => esc(fl(s.value ?? s))).join(' · '); }
function shotOpts() { return { unit: unit(), denom: db.settings.denom, ftDigits: ftDigits() }; }
function averagedRow(reading) {
  const row = readingFromDecoded({
    value: reading.value, kind: 'length', counts: reading.counts, mode: 0, modeName: 'distance', final: true, checksumOk: true, text: '',
  }, { at: reading.at, hex: reading.hex || '', deviceName: meter.state().name, deviceId: meter.state().id });
  if (!row) return null;
  if (reading.shots?.length > 1) { row.shots = reading.shots; row.spread = reading.spread ?? null; }
  return row;
}
function trimCards(projectId) {
  const rows = db.calcs.filter(c => c.projectId === projectId && c.type === 'trim');
  if (!rows.length) return '';
  return `<div class="card">${rows.map(c => `<p><b>${esc(c.title)}</b></p><p class="s">${esc(c.result)}</p><button type="button" data-open-trim="${c.id}">Open trim plan</button>`).join('')}</div>`;
}
function openTrim(id) {
  const calc = db.calcs.find(c => c.id === id);
  const state = calc?.detail?.state;
  if (!state) return;
  activeJob = null;
  activeTrim = { ...state, history: [], calcId: calc.id, projectId: calc.projectId };
  if (isMeasureHash()) viewLive();
  else location.hash = '#/measure';
}
function wallBlurb(w, i) {
  const name = w.jog ? 'Jog, step, or return' : `Wall ${i + 1}`;
  const corner = w.corner === 'stop' ? 'stops at tub or shower' : `${w.corner} corner`;
  const open = w.opening ? `, ${w.opening.kind} ${formatSixteenth(w.opening.widthM)}` : '';
  return `${name}: ${formatSixteenth(w.lengthM)}, ${corner}${open}`;
}
function trimBody(trim) {
  if (trim.phase === 'setup') {
    return `<h1>Trim</h1>
      <p class="help">Walk the room once, clockwise from the door. You will get every cut and a map.</p>
      <label>Room name</label><input id="trimName" value="${esc(trim.roomName)}">
      <label><input type="checkbox" id="trimBase" checked> Baseboard</label>
      <label><input type="checkbox" id="trimDoor"> Door casing</label>
      <label><input type="checkbox" id="trimWindow"> Window casing</label>
      <label><input type="checkbox" id="trimShoe"> Shoe or quarter-round</label>
      <label><input type="checkbox" id="trimCrown"> Crown</label>
      <label>Board length</label><select id="trimStock"><option value="8">8 ft</option><option value="12">12 ft</option><option value="16" selected>16 ft</option></select>
      <label><input type="checkbox" id="trimWaste" checked> Add 10% for cuts and mistakes</label>
      <label>Reveal</label><input id="trimReveal" value="3/16 in">
      <label>Casing width</label><input id="trimCasing" value="2.25 in">
      <button type="button" class="primary" id="trimStart" style="width:100%;min-height:56px">Start at the door</button>
      <button type="button" id="trimCancel">Choose something else</button>`;
  }
  if (trim.phase === 'done') return trimResult(trim);
  const step = trimPrompt(trim);
  const choices = (step.choices || []).map((c, i) => `<button type="button" class="${i === 0 ? 'primary' : ''}" data-trim-choice="${c.id}" style="width:100%;min-height:48px">${esc(c.label)}</button>`).join('');
  const entry = step.waiting ? `<button type="button" id="trimType">Type the number</button><div id="trimEntry" hidden><label>Type what you measured</label><input id="trimLen" inputmode="decimal" placeholder="12 ft or 4 in"><button type="button" class="primary" id="trimUse">Use this number</button></div>` : '';
  const soFar = trim.walls.length ? `<ul class="list">${trim.walls.map((w, i) => `<li class="item"><div class="main"><div class="t">${esc(wallBlurb(w, i))}</div></div></li>`).join('')}</ul>` : '';
  return `<p class="step-kicker">${esc(step.kicker)}</p><h1>Trim</h1><p class="step-prompt">${esc(step.prompt)}</p><p class="help">${esc(step.hint)}</p><div class="trim-choices">${choices}</div>${entry}${soFar}<div class="row"><button type="button" id="trimRedo">Redo</button><button type="button" id="trimCancel">Choose something else</button></div>`;
}
function trimResult(trim) {
  const plan = trimPlan(trim);
  const names = { base: 'Baseboard', shoe: 'Shoe', crown: 'Crown', casing: 'Casing' };
  const lines = Object.entries(plan.profiles).map(([k, p]) => {
    const waste = plan.wasteOn ? ` With 10% waste, ${formatSixteenth(p.withWasteM)}.` : '';
    const extra = p.extraForWaste ? ` Buy ${p.extraForWaste} extra so the waste is covered.` : '';
    return `${names[k]} is ${formatSixteenth(p.netM)}.${waste} Buy ${p.sticks} board${p.sticks === 1 ? '' : 's'} of ${plan.stockFt} ft.${extra}`;
  });
  if (!lines.length) lines.push('No trim was selected. Go back and check baseboard or casing.');
  const cuts = plan.pieces.map(p => `<li class="item"><div class="main"><div class="t">${esc(p.id)} · ${esc(p.lengthText)}</div><div class="s">${esc(p.typeLabel)}${p.jog ? ' · short piece' : ''} · ${esc(p.start.label)} to ${esc(p.end.label)}</div></div></li>`).join('');
  const boards = Object.entries(plan.profiles).flatMap(([k, p]) => p.packed.map((s, i) => {
    const left = s.over ? 'longer than one board' : `left over ${formatSixteenth(Math.max(0, s.leftoverM))}`;
    return `<li class="item"><div class="main"><div class="t">${esc(names[k])} board ${i + 1}</div><div class="s">${esc(s.cuts.map(c => c.id).join(', '))} · ${esc(left)}</div></div></li>`;
  })).join('');
  const cope = plan.pieces.some(p => p.start.kind === 'miter-in' || p.end.kind === 'miter-in');
  return `<h1>${esc(trim.roomName)}</h1>${lines.map(l => `<p class="result-line">${esc(l)}</p>`).join('')}${trimMapSvg(plan)}${cope ? '<p class="help">Inside corners are 45° miters. You can cope one piece and leave the other square.</p>' : ''}<h2>Every cut</h2>${cuts ? `<ul class="list">${cuts}</ul>` : ''}<h2>Boards</h2>${boards ? `<ul class="list">${boards}</ul>` : ''}<button type="button" class="primary" id="trimSave" style="width:100%;min-height:56px">Save to project</button><button type="button" id="trimEdit" style="width:100%">Change these walls</button><button type="button" id="trimCancel">Measure something else</button>`;
}
function bindTrim() {
  app.querySelectorAll('[data-open-trim]').forEach(b => b.onclick = () => openTrim(b.dataset.openTrim));
  $('#jobTrim')?.addEventListener('click', () => { activeJob = null; activeTrim = createTrim(); viewLive(); });
  $('#trimCancel')?.addEventListener('click', () => { activeTrim = null; viewLive(); });
  $('#trimStart')?.addEventListener('click', () => {
    const reveal = parseLength($('#trimReveal')?.value || '', 'in');
    const casing = parseLength($('#trimCasing')?.value || '', 'in');
    activeTrim = beginWalk(activeTrim, {
      roomName: $('#trimName')?.value.trim() || 'Basement bathroom',
      types: {
        base: !!$('#trimBase')?.checked,
        door: !!$('#trimDoor')?.checked,
        window: !!$('#trimWindow')?.checked,
        shoe: !!$('#trimShoe')?.checked,
        crown: !!$('#trimCrown')?.checked,
      },
      stockFt: Number($('#trimStock')?.value) || 16,
      wasteOn: !!$('#trimWaste')?.checked,
      revealM: reveal?.meters || undefined,
      casingM: casing?.meters || undefined,
    });
    viewLive();
  });
  app.querySelectorAll('[data-trim-choice]').forEach(b => b.onclick = () => { activeTrim = trimChoose(activeTrim, b.dataset.trimChoice); viewLive(); });
  $('#trimType')?.addEventListener('click', () => { const box = $('#trimEntry'); if (box) box.hidden = false; $('#trimLen')?.focus(); });
  $('#trimUse')?.addEventListener('click', () => {
    const parsed = parseLength($('#trimLen')?.value || '', unit() === 'ftin' ? 'ft' : unit());
    if (!parsed?.meters) return toast('Type a length like 12 ft or 4 in');
    activeTrim = trimShot(activeTrim, parsed.meters);
    viewLive();
  });
  $('#trimRedo')?.addEventListener('click', () => { activeTrim = trimRedo(activeTrim); viewLive(); });
  $('#trimEdit')?.addEventListener('click', () => { activeTrim = trimEdit(activeTrim); viewLive(); });
  $('#trimSave')?.addEventListener('click', () => saveTrim());
}
async function saveTrim() {
  const plan = activeTrim ? trimPlan(activeTrim) : null;
  if (!plan) return;
  const projects = db.projects.filter(p => !p.archived);
  const res = await modal('Save trim plan', `<p>${esc(plan.roomName)}</p>
    <label>Project</label><select name="pid"><option value="">New project…</option>${projects.map(p => `<option value="${p.id}" ${p.id === activeTrim.projectId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
    <label>New project name</label><input name="pname" value="${esc(plan.roomName)}">`, [{ v: 'ok', label: 'Save', cls: 'primary' }]);
  if (!res || res.action !== 'ok') return;
  let pid = res.data.get('pid');
  if (!pid) {
    const p = newProject({ name: res.data.get('pname').trim() || plan.roomName });
    db.projects.push(p); pid = p.id;
    log(db, 'create', 'project', p.id, `Created project "${p.name}"`, p.id);
  }
  const { history, calcId, ...state } = activeTrim;
  state.projectId = pid;
  const names = { base: 'Baseboard', shoe: 'Shoe', crown: 'Crown', casing: 'Casing' };
  const result = Object.entries(plan.profiles).map(([k, p]) => `${names[k]} ${formatSixteenth(p.netM)}, ${p.sticks}×${plan.stockFt} ft`).join(' · ') || 'Trim plan';
  const detail = { state, plan };
  const existing = calcId && db.calcs.find(c => c.id === calcId);
  if (existing) {
    existing.title = `${state.roomName} trim`;
    existing.projectId = pid;
    existing.result = result;
    existing.detail = detail;
    existing.at = now();
  } else {
    const row = { id: uid(), type: 'trim', title: `${state.roomName} trim`, projectId: pid, inputs: {}, result, detail, at: now() };
    db.calcs.push(row);
    activeTrim = { ...activeTrim, calcId: row.id };
  }
  activeTrim.projectId = pid;
  log(db, 'create', 'calc', activeTrim.calcId || '', `Trim plan "${state.roomName}"`, pid);
  touch(pid); persist(); toast('Trim plan saved');
}
function viewLive() {
  const latest = liveHist.readings[0];
  const link = meter.state();
  const status = statusLabel(link);
  const repeatSettled = liveRepeat.on && liveRepeat.shots?.length ? settleShots(liveRepeat.shots, shotOpts()) : null;
  const partial = !liveRepeat.on && liveGroup.shots?.length ? liveGroup.shots : null;
  const heldShown = liveGroup.held && liveGroup.settled ? formatLiveReading({ value: liveGroup.settled.value, kind: 'length', shots: liveGroup.settled.shots, spread: liveGroup.settled.spread }, unit(), db.settings.denom, ftDigits()) : null;
  const repeatShown = repeatSettled?.value != null ? formatLiveReading({ value: repeatSettled.value, kind: 'length', shots: repeatSettled.shots, spread: repeatSettled.spread }, unit(), db.settings.denom, ftDigits()) : null;
  const partialShown = partial ? formatLiveReading({ value: partial[partial.length - 1].value, kind: 'length' }, unit(), db.settings.denom, ftDigits()) : null;
  const shown = liveProgress ? formatLiveReading(liveProgress, unit(), db.settings.denom, ftDigits()) : (repeatShown || heldShown || partialShown || (latest ? formatLiveReading(latest, unit(), db.settings.denom, ftDigits()) : { hero: '—', detail: '', line: '—' }));
  const hero = shown.hero;
  const rows = liveHist.readings.map(r => {
    const line = formatLiveReading(r, unit(), db.settings.denom, ftDigits()).line;
    const sw = !r.checked && r.shots?.length > 1 ? spreadWarning(shotValues(r.shots), unit(), disp()) : null;
    const note = [...(!r.checked ? readingWarnings(r).map(w => w.message) : []), sw?.message].filter(Boolean).join(' ');
    const drop = sw?.code === 'shot-outlier' ? `<button type="button" data-drop-live="${esc(r.id)}">Drop</button>` : '';
    const warn = note ? `<p class="warn-inline">${esc(note)} <button type="button" data-keep-live="${esc(r.id)}">Keep</button> <button type="button" data-reshoot-live="${esc(r.id)}">Reshoot</button> ${drop}</p>` : '';
    return `<li class="item live-row"><div class="main"><div class="t">${esc(line)}</div><div class="when">${esc(new Date(r.at).toLocaleString())}${r.deviceName ? ` · ${esc(r.deviceName)}` : ''}</div>${warn}</div><button class="chip fix" data-save="${esc(r.id)}">Save</button></li>`;
  }).join('');
  const lastMeter = loadLastMeter(localStorage);
  const knownName = link.name || lastMeter?.name || '';
  const connectLabel = link.phase === 'connecting' ? 'Connecting…' : link.phase === 'connected' ? 'Disconnect' : (knownName ? 'Reconnect' : 'Connect');
  const modeInfo = modeById(measureMode);
  const modeReading = liveHist.readings.find(r => matchesMode(r, measureMode));
  const showGuide = forceGuide || modeNeedsIntro(measureMode, localStorage);
  const roomBtn = capture ? `Resume ${capture.roomName}` : 'Measure a room';
  const sw = repeatSettled && !liveRepeat.checked ? repeatSettled.warning : null;
  const spot = liveRepeat.on && !liveRepeat.checked ? liveSpotWarning(liveRepeat.shots) : null;
  const repeatWarn = [sw?.message, spot?.message].filter(Boolean).join(' ');
  const repeatCard = `<div class="card"><label><input type="checkbox" id="bRepeat" ${liveRepeat.on ? 'checked' : ''}> Repeat / average</label>
   ${liveRepeat.on ? `<p>${repeatSettled ? `Mean ${esc(fl(repeatSettled.value))} · ${liveRepeat.shots.length} shots · spread ${esc(fl(repeatSettled.spread))}` : 'Press measure. Each distance shot joins the average.'}</p>
    ${liveRepeat.shots?.length ? `<p class="s">${shotLine(liveRepeat.shots)}</p>` : ''}
    ${repeatWarn ? `<p class="warn-inline">${esc(repeatWarn)} <button type="button" id="bRepKeep">Keep</button> <button type="button" id="bRepReshoot">Reshoot</button>${sw?.code === 'shot-outlier' ? ' <button type="button" id="bRepDrop">Drop</button>' : ''}</p>` : ''}
    <div class="row"><button type="button" id="bRepReset">Reset</button><button type="button" id="bRepSave" ${liveRepeat.shots?.length ? '' : 'disabled'}>Save mean</button></div>` : `<p class="s">A running mean, count, and spread of consecutive distance shots.${shotsPer() > 1 ? ` With this off, each reading is ${shotsPer()} shots.` : ''}</p>`}</div>`;
  const groupCard = !liveRepeat.on && shotsPer() > 1 ? `<div class="card"><p>${liveGroup.held ? 'Shots ready' : `Shot ${liveGroup.shots?.length || 0} of ${shotsPer()}`}</p>
    ${partial ? `<p class="s">${shotLine(partial)}</p>` : '<p class="s">Distance shots wait for the set, then the mean is saved. Area, volume, and Pythagoras stay one shot.</p>'}
    ${liveGroup.held ? `<p class="warn-inline">${esc(liveGroup.warning?.message || 'Shots differ')} <button type="button" id="bGrpKeep">Keep</button> <button type="button" id="bGrpReshoot">Reshoot</button>${liveGroup.warning?.code === 'shot-outlier' ? ' <button type="button" id="bGrpDrop">Drop</button>' : ''}</p>` : ''}</div>` : '';
  const heroText = modeReading ? formatLiveReading(modeReading, unit(), db.settings.denom, ftDigits()).hero : (measureMode === 'distance' ? hero : '—');
  const heroDetail = modeReading ? formatLiveReading(modeReading, unit(), db.settings.denom, ftDigits()).detail : '';
  const advanced = /(?:^|&)advanced=1(?:&|$)/.test((location.hash.split('?')[1] || ''));
  const jobSentence = (result) => jobSentences(result, {
    length: m => fl(m),
    area: m2 => formatArea(m2, unit(), disp()),
    volume: m3 => formatVolume(m3, unit(), disp()),
  }).join(' ');
  const trimTile = `<button type="button" class="job" id="jobTrim"><svg class="diagram" viewBox="0 0 240 88" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><path d="M36 64 H128 V36 H200"/><path d="M128 64 V50 H152 V64"/></svg><span class="job-title">Trim / baseboard</span><span class="s">Every cut, and a map of the room.</span></button>`;
  const chooser = `<h2 style="text-transform:none;letter-spacing:-.02em;font-size:1.25rem;color:var(--fg)">What are you measuring?</h2>
   <div class="job-grid">${JOBS.filter(j => j.id !== 'quick').map(j => `<button type="button" class="job" data-job="${j.id}">${j.diagram}<span class="job-title">${esc(j.title)}</span><span class="s">${esc(j.blurb)}</span></button>`).join('')}${trimTile}</div>
   <button type="button" id="jobQuick">Quick measure</button>
   <p class="s"><a href="#/measure?advanced=1">Advanced measure</a></p>`;
  const step = activeJob && jobStep(activeJob);
  const spec = activeJob && jobById(activeJob.id);
  const stepCard = step ? `<p class="step-kicker">Step ${step.number} of ${step.total}</p><h1>${esc(spec.title)}</h1><p class="step-prompt">${esc(step.prompt)}</p>${spec.diagram}<p class="help">${esc(step.hint)}</p><button type="button" id="jobType">Type the number</button><div id="jobEntry" hidden><label>Type what you measured</label><input id="jobLen" inputmode="decimal" placeholder="12 ft or 3.6 m"><button type="button" class="primary" id="jobUse">Use this number</button></div><div class="row"><button type="button" id="jobRedo">Redo</button><button type="button" id="jobBack">Choose something else</button></div>` : '';
  const doneResult = activeJob?.done ? jobResult(activeJob) : null;
  const resultCard = doneResult ? `<h1>${esc(doneResult.title)}</h1><p class="result-line">${esc(jobSentence(doneResult))}</p>${spec?.diagram || ''}<button type="button" class="primary" id="jobSave" style="width:100%;min-height:56px">Save to project</button>${doneResult.materials ? '<button type="button" id="jobMaterials" style="width:100%;min-height:56px">Get materials list</button>' : ''}<button type="button" id="jobBack">Measure something else</button><button type="button" id="jobRedo">Redo last shot</button>` : '';
  const advancedBody = `<div class="modes" role="tablist">${METER_MODES.map(m => `<button type="button" class="chip ${m.id === measureMode ? 'primary' : ''}" data-mode="${m.id}">${esc(m.label)}</button>`).join('')}<button type="button" class="chip fix" id="modeInfo" aria-label="What this mode is for">${icon.info}</button></div>
   ${showGuide ? `<div class="card guide"><h2 style="margin-top:0;text-transform:none;letter-spacing:-.02em;font-size:1.15rem;color:var(--fg)">${esc(modeInfo.label)}</h2>${modeInfo.diagram}<p>${esc(modeInfo.what)}</p><p>${esc(modeInfo.when)}</p><p class="s">${esc(modeInfo.shots)}</p><button type="button" class="primary" id="guideDismiss">Got it</button></div>` : ''}
   <div class="live-hero${liveFlash ? ' flash' : ''}" id="liveHero">${esc(heroText)}</div>
   ${heroDetail ? `<p class="live-ago">${esc(heroDetail)}</p>` : `<p class="help">${esc(modeInfo.shots)}</p>`}
   <p class="live-ago" id="liveAgo">${liveProgress ? '' : (measureMode === 'distance' && (repeatSettled || partial || heldShown)) ? '' : modeReading ? esc(agoText(modeReading.at)) : 'Press the button on your meter'}</p>
   <button class="primary" id="saveHero" ${modeReading ? '' : 'disabled'} style="width:100%;min-height:56px">Save to project</button>
   ${repeatCard}
   ${groupCard}
   <button id="bRoom" style="width:100%;min-height:56px;margin:.6rem 0">${esc(roomBtn)}</button>
   <p class="s"><a href="#/measure">Back to What are you measuring?</a></p>
   <h2>Recent</h2>
   ${rows ? `<ul class="list">${rows}</ul>` : '<p class="empty">No shots yet. Pick Wall or length, connect the meter, and press its button.</p>'}
   ${rows ? '<button class="danger" id="bLiveClear">Clear history</button>' : ''}`;
  const guidedBody = activeTrim ? trimBody(activeTrim) : activeJob?.done ? resultCard : activeJob ? stepCard : chooser;
  app.innerHTML = `${capture ? `<p class="card banner info">A room walk-through is still open. <a href="#/capture">Resume</a></p>` : ''}
   <section class="card ble-hero" id="bleTop">
    <p class="s">Bluetooth</p>
    <p class="ble-name">${esc(knownName || 'No meter yet')}</p>
    <span class="conn ${link.phase}" id="liveStatus">${esc(status)}</span>
    ${link.battery != null ? `<p class="s">Battery ${link.battery}%</p>` : ''}
    ${link.error ? `<p class="s bad">${esc(link.error)}</p>` : ''}
    <button class="${link.phase === 'connected' || activeJob?.done || activeTrim?.phase === 'done' ? '' : 'primary'} ble-go" id="bLiveGo" ${link.phase === 'connecting' ? 'disabled' : ''}>${esc(connectLabel)}</button>
    ${link.phase === 'disconnected' && link.error ? '<button id="bLiveAll">Show all devices</button>' : ''}
    <p class="help">${link.phase === 'connected' ? 'Press the button on your meter. The number shows up below.' : 'Turn on your S50 and tap Connect.'}</p>
    ${link.phase === 'disconnected' && link.error ? '<p class="help">Stand close to the meter. If another phone app is connected to it, close that app, then tap Connect again.</p>' : ''}
   </section>
   ${advanced ? advancedBody : guidedBody}`;
  liveFlash = false;
  $('#bLiveGo').onclick = () => { if (meter.state().phase === 'connected') meter.disconnect(); else meter.connect('s50'); };
  app.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { measureMode = b.dataset.mode; forceGuide = false; viewLive(); });
  $('#modeInfo')?.addEventListener('click', () => { forceGuide = true; viewLive(); });
  $('#guideDismiss')?.addEventListener('click', () => { markModeSeen(measureMode, localStorage); forceGuide = false; viewLive(); });
  $('#saveHero')?.addEventListener('click', () => { if (modeReading) saveLiveRow(modeReading.id); });
  app.querySelectorAll('[data-job]').forEach(b => b.onclick = () => { activeTrim = null; activeJob = createJob(b.dataset.job); viewLive(); });
  bindTrim();
  $('#jobQuick')?.addEventListener('click', () => { activeJob = createJob('quick'); viewLive(); });
  $('#jobBack')?.addEventListener('click', () => { activeJob = null; viewLive(); });
  $('#jobRedo')?.addEventListener('click', () => { activeJob = redoShot(activeJob); viewLive(); });
  $('#jobType')?.addEventListener('click', () => { const box = $('#jobEntry'); if (box) box.hidden = false; $('#jobLen')?.focus(); });
  $('#jobUse')?.addEventListener('click', () => {
    const parsed = parseLength($('#jobLen')?.value || '', unit() === 'ftin' ? 'ft' : unit());
    if (!parsed?.meters) return toast('Type a length like 12 ft or 3.6 m');
    activeJob = acceptShot(activeJob, parsed.meters);
    viewLive();
  });
  $('#jobSave')?.addEventListener('click', () => saveJob(false));
  $('#jobMaterials')?.addEventListener('click', () => saveJob(true));
  $('#bRoom')?.addEventListener('click', () => { location.hash = '#/capture'; });
  $('#bLiveAll')?.addEventListener('click', () => meter.connect('all'));
  $('#bRepeat')?.addEventListener('change', e => { liveRepeat = { ...liveRepeat, on: e.target.checked }; savePacked(); viewLive(); });
  $('#bRepReset')?.addEventListener('click', () => { liveRepeat = { ...liveRepeat, shots: [], checked: false }; savePacked(); viewLive(); });
  $('#bRepKeep')?.addEventListener('click', () => { liveRepeat = { ...liveRepeat, checked: true }; savePacked(); viewLive(); });
  $('#bRepReshoot')?.addEventListener('click', () => { liveRepeat = { ...liveRepeat, shots: [], checked: false }; savePacked(); viewLive(); });
  $('#bRepDrop')?.addEventListener('click', () => {
    const next = dropOutlier(liveRepeat.shots, shotOpts());
    if (!next) return;
    liveRepeat = { ...liveRepeat, shots: next.shots, checked: false };
    savePacked(); viewLive();
  });
  $('#bRepSave')?.addEventListener('click', () => {
    const settled = settleShots(liveRepeat.shots, shotOpts());
    const row = settled.reading && averagedRow(settled.reading);
    if (!row) return;
    liveHist = pushReading(liveHist, row);
    savePacked(); viewLive();
    saveLiveRow(row.id);
  });
  $('#bGrpKeep')?.addEventListener('click', () => {
    const row = liveGroup.settled && averagedRow(liveGroup.settled);
    if (!row) return;
    row.checked = true;
    liveHist = pushReading(liveHist, row);
    liveGroup = { shots: [] };
    savePacked(); viewLive();
  });
  $('#bGrpReshoot')?.addEventListener('click', () => { liveGroup = { shots: [] }; savePacked(); viewLive(); });
  $('#bGrpDrop')?.addEventListener('click', () => {
    const next = dropOutlier(liveGroup.shots, shotOpts());
    if (!next) return;
    if (next.warning) liveGroup = { shots: next.shots, held: true, warning: next.warning, settled: next.reading };
    else {
      const row = averagedRow(next.reading);
      if (row) liveHist = pushReading(liveHist, row);
      liveGroup = { shots: [] };
    }
    savePacked(); viewLive();
  });
  app.querySelectorAll('[data-save]').forEach(b => b.onclick = () => saveLiveRow(b.dataset.save));
  app.querySelectorAll('[data-keep-live]').forEach(b => b.onclick = () => { const r = liveHist.readings.find(x => x.id === b.dataset.keepLive); if (r) { r.checked = true; savePacked(); viewLive(); } });
  app.querySelectorAll('[data-reshoot-live]').forEach(b => b.onclick = () => { liveHist = { readings: liveHist.readings.filter(x => x.id !== b.dataset.reshootLive) }; savePacked(); viewLive(); });
  app.querySelectorAll('[data-drop-live]').forEach(b => b.onclick = () => {
    const r = liveHist.readings.find(x => x.id === b.dataset.dropLive);
    const next = r && dropOutlier(r.shots, shotOpts());
    if (!next?.reading) return;
    r.value = next.value; r.shots = next.shots; r.spread = next.spread; r.checked = !next.warning;
    savePacked(); viewLive();
  });
  $('#bLiveClear')?.addEventListener('click', async () => {
    if (await confirmBox('Clear the recent S50 readings on this phone?', 'Clear history')) {
      liveHist = clearLive(); liveRepeat = { on: false, shots: [], checked: false }; liveGroup = { shots: [] }; savePacked(); viewLive();
    }
  });
  clearInterval(liveAgoTimer);
  liveAgoTimer = setInterval(() => {
    const el = $('#liveAgo'); const top = liveHist.readings[0];
    if (!el || !top || !isMeasureHash()) return;
    el.textContent = agoText(top.at);
  }, 1000);
}

async function saveLiveRow(id) {
  const r = liveHist.readings.find(x => x.id === id); if (!r) return;
  const projects = db.projects.filter(p => !p.archived);
  const sw = !r.checked && r.shots?.length > 1 ? spreadWarning(shotValues(r.shots), unit(), disp()) : null;
  const warns = [...readingWarnings(r), ...(sw ? [sw] : [])];
  const res = await modal('Save reading', `<p>${esc(formatLiveReading(r, unit(), db.settings.denom, ftDigits()).line)} · ${esc(new Date(r.at).toLocaleString())}</p>
    ${warns.length ? `<p class="warn-inline">${esc(warns.map(w => w.message).join(' '))}</p>` : ''}
    <label>Project</label><select name="pid"><option value="">New project…</option>${projects.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>
    <label>New project name</label><input name="pname" placeholder="Bathroom">
    <label>Label</label><input name="label" placeholder="Wall A">`, warns.length ? [{ v: 'keep', label: 'Keep', cls: 'primary' }, { v: 'reshoot', label: 'Reshoot' }] : [{ v: 'ok', label: 'Save', cls: 'primary' }]);
  if (!res) return;
  if (res.action === 'reshoot') { liveHist = { readings: liveHist.readings.filter(x => x.id !== r.id) }; savePacked(); viewLive(); return; }
  let pid = res.data.get('pid');
  if (!pid) {
    const p = newProject({ name: res.data.get('pname').trim() || 'Live readings' });
    db.projects.push(p); pid = p.id;
    log(db, 'create', 'project', p.id, `Created project "${p.name}"`, p.id);
  }
  const label = res.data.get('label').trim() || 'S50';
  const kind = r.kind || 'length';
  const measUnit = kind === 'area' ? 'm2' : kind === 'volume' ? 'm3' : 'm';
  const mode = kind === 'area' ? 'area' : kind === 'volume' ? 'volume' : r.modeName === 'pythagoras' ? 'pythagorean' : 'distance';
  const notes = [
    r.side1 != null ? `side 1 ${r.side1} m` : '', r.side2 != null ? `side 2 ${r.side2} m` : '', r.side3 != null ? `side 3 ${r.side3} m` : '',
    r.perimeter != null ? `perimeter ${r.perimeter} m` : '',
    r.hyp != null ? `hyp ${r.hyp} m` : '', r.leg != null ? `leg ${r.leg} m` : '',
  ].filter(Boolean).join('; ');
  const line = formatLiveReading(r, unit(), db.settings.denom, ftDigits()).line;
  const n = newMeasurement({ projectId: pid, label, value: r.value, kind, unit: measUnit, original: line, source: 'ble', mode, notes, measuredAt: r.at, device: { model: 'S50', name: r.deviceName, id: r.deviceId, raw: r.hex } });
  if (r.shots?.length > 1) { n.shots = r.shots; n.spread = r.spread ?? null; }
  if (warns.length || r.checked) n.checked = true;
  r.checked = !!n.checked; savePacked();
  db.measurements.push(n);
  log(db, 'create', 'measurement', n.id, `S50 "${label}" ${line}`, pid);
  touch(pid); persist(); toast('Saved to project');
  if (jobAfterSave) {
    const hand = jobAfterSave;
    jobAfterSave = null;
    activeJob = null;
    sessionStorage.setItem('ml.jobSize', JSON.stringify(hand));
    location.hash = `#/estimate/${pid}`;
  }
}
function offerJobShot(meters) {
  if (!(meters > 0) || /advanced=1/.test(location.hash)) return;
  if (activeTrim && trimWaiting(activeTrim)) { activeTrim = trimShot(activeTrim, meters); return; }
  if (!activeJob || activeJob.done) return;
  activeJob = acceptShot(activeJob, meters);
}
function saveJob(toMaterials) {
  const result = activeJob?.done ? jobResult(activeJob) : null;
  if (!result || result.error || !(result.value > 0)) return;
  const row = {
    id: `job_${Date.now().toString(36)}`, at: new Date().toISOString(), value: result.value, kind: result.kind,
    checksumOk: true, final: true, modeName: result.id === 'height' ? 'pythagoras' : (result.kind === 'length' ? 'distance' : result.kind),
    deviceName: meter.state().name, deviceId: meter.state().id, side1: result.lengthM, side2: result.widthM, side3: result.heightM,
  };
  liveHist = pushReading(liveHist, row);
  savePacked();
  jobAfterSave = toMaterials ? { lengthM: result.lengthM || null, widthM: result.widthM || null, heightM: result.heightM || null } : null;
  saveLiveRow(row.id);
}

function commitCaptureShot(reading, now) {
  const hit = applyReading({ ...capture, group: null }, reading, now, { force: true });
  if (hit.action !== 'filled') return false;
  capture = noteCross(hit.session, { value: reading.value, kind: 'length', modeName: 'distance' });
  capturePending = null;
  captureFlash = true;
  saveCapture(capture);
  if (!(location.hash || '').startsWith('#/capture')) {
    const label = capture.steps[capture.lastFilled]?.label || 'Step';
    toast(`${label} · ${fl(reading.value)}`);
  }
  return true;
}
function feedGroup(row) {
  const now = Date.parse(row.at) || Date.now();
  const hit = pushDistance(capture.group || { shots: [] }, row, { ...shotOpts(), now, shotsPer: shotsPer() });
  if (hit.action === 'echo' || hit.action === 'drop') return hit.action;
  if (hit.action === 'partial' || hit.action === 'warn') {
    capture = { ...capture, group: hit.group };
    captureFlash = true;
    saveCapture(capture);
    if (!(location.hash || '').startsWith('#/capture')) {
      const label = capture.steps[capture.index]?.label || 'Shot';
      toast(`${label} · ${hit.group.shots.length} of ${shotsPer()} · ${fl(row.value)}`);
    }
    return hit.action;
  }
  commitCaptureShot(hit.reading, now);
  return 'filled';
}
function feedCapture(row) {
  if (!capture) return 'idle';
  if (capture.group?.held) return 'held';
  if (isRepeatableDistance(row) && shotsPer() > 1) return feedGroup(row);
  if (capture.group?.shots?.length) capture = { ...capture, group: null };
  const now = Date.parse(row.at) || Date.now();
  if (row.kind === 'area' && row.side1 != null && row.side2 != null) {
    const areaHit = applyAreaFrame(capture, row, now);
    if (!areaHit) return 'idle';
    if (areaHit.action === 'duplicate') {
      capturePending = row;
      toast(`Same reading again (${formatLiveReading(row, unit(), db.settings.denom, ftDigits()).line}). Tap Use it if you meant this step.`);
      return 'duplicate';
    }
    capture = noteCross(areaHit.session, row);
    capturePending = null;
    captureFlash = true;
    saveCapture(capture);
    if (!(location.hash || '').startsWith('#/capture')) toast(`${capture.roomName}: length and width`);
    return 'filled';
  }
  const step = capture.steps[capture.index];
  if (step && step.value != null && !step.checked) {
    const jump = checkReshoot(step.value, row.value);
    if (jump) {
      capture = { ...capture, choice: { index: capture.index, previous: step.value, next: row.value, at: row.at, counts: row.counts ?? null } };
      saveCapture(capture);
      return 'choose';
    }
  }
  const hit = applyReading(capture, { value: row.value, counts: row.counts, at: row.at }, now);
  if (hit.action === 'duplicate') {
    capturePending = row;
    toast(`Same reading again (${fl(row.value)}). Tap Use it if you meant this step.`);
    return 'duplicate';
  }
  if (hit.action === 'filled') {
    capture = noteCross(hit.session, row);
    capturePending = null;
    captureFlash = true;
    saveCapture(capture);
    if (!(location.hash || '').startsWith('#/capture')) {
      const i = capture.lastFilled;
      const label = hit.session.steps[i]?.label || 'Step';
      toast(`${label} · ${fl(row.value)}`);
    }
    return 'filled';
  }
  return 'idle';
}
function noteCross(session, frame) {
  const found = crossCheck(frame);
  if (!found.length || session.checked) return { ...session, cross: null };
  const key = session.steps?.[session.lastFilled]?.key;
  return { ...session, cross: found.map(w => ({ ...w, keys: key ? [key] : [] })) };
}
function lenBoth(m) {
  if (m == null) return '—';
  const main = fl(m);
  if (unit() === 'ftin') return main;
  return `${main} · ${formatLength(m, 'ftin', { denom: db.settings.denom })}`;
}
function areaBoth(m) {
  const main = formatArea(m, unit(), disp());
  if (unit() === 'ftin' || unit() === 'ft') return main;
  return `${main} · ${formatArea(m, 'ftin', disp())}`;
}
function volBoth(m) {
  const main = formatVolume(m, unit(), disp());
  if (unit() === 'ftin' || unit() === 'ft') return main;
  return `${main} · ${formatVolume(m, 'ftin', disp())}`;
}
function viewCapture(qs) {
  const q = new URLSearchParams(qs || '');
  const editId = q.get('room');
  if (editId) {
    const room = db.rooms.find(r => r.id === editId && r.capture);
    if (room && capture?.savedRoomId !== room.id) {
      capture = { lastAt: 0, lastValue: null, lastCounts: null, ...structuredClone(room.capture), savedRoomId: room.id, projectId: room.projectId };
      capturePending = null;
      saveCapture(capture);
    }
  }
  if (!capture) captureSetup(q.get('project'));
  else captureRun();
}
function captureSetup(projectId) {
  const projects = db.projects.filter(p => !p.archived);
  const picked = projectId || capture?.projectId || '';
  app.innerHTML = `<h1>Measure a room</h1>
   <label>Room name</label><input id="cName" placeholder="Kitchen">
   <label>Template</label><select id="cTpl"><option value="rectangle">Rectangle room</option><option value="custom">Custom list</option></select>
   <div id="cRect"><p class="s">Length, width, height, and a diagonal check. Doors and windows are optional. Each one is width, then height.</p>
    <div class="grid2"><div><label>Doors</label><input id="cDoors" type="number" min="0" max="12" value="0"></div>
    <div><label>Windows</label><input id="cWins" type="number" min="0" max="12" value="0"></div></div></div>
   <p id="cOppWrap"><label><input id="cOpp" type="checkbox"> Also measure the opposite walls</label></p>
   <div id="cCustom" hidden><label>Dimension names, one per line</label><textarea id="cNames" placeholder="Niche width&#10;Niche depth"></textarea></div>
   <label>Project</label><select id="cProj"><option value="">Choose when saving…</option>${projects.map(p => `<option value="${p.id}" ${p.id === picked ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
   <div class="live-dock"><button class="primary" id="cStart">Start</button></div>`;
  $('#cTpl').onchange = () => { const custom = $('#cTpl').value === 'custom'; $('#cCustom').hidden = !custom; $('#cRect').hidden = custom; $('#cOppWrap').hidden = custom; };
  $('#cStart').onclick = () => {
    const template = $('#cTpl').value;
    const session = startSession({ roomName: $('#cName').value, template, doors: $('#cDoors')?.value, windows: $('#cWins')?.value, names: $('#cNames')?.value, opposite: $('#cOpp')?.checked, projectId: $('#cProj').value || null });
    if (!session) { toast('Type at least one dimension name.'); return; }
    capture = session; capturePending = null; saveCapture(capture);
    if ((location.hash || '').includes('?')) history.replaceState(null, '', '#/capture');
    captureRun();
  };
}
function captureRun() {
  if (!capture) return captureSetup();
  const s = capture;
  const cur = s.steps[s.index];
  const link = meter.state();
  const status = statusLabel(link);
  const held = s.group?.held ? s.group : null;
  const partialShots = s.group?.shots?.length && !held ? s.group.shots : null;
  const hero = held?.settled ? fl(held.settled.value) : cur?.value != null ? fl(cur.value) : partialShots ? fl(partialShots[partialShots.length - 1].value) : (s.status === 'review' ? 'Done' : '—');
  const math = roomMath(s);
  const rows = s.steps.map((st, i) => `<li><button type="button" class="cap-step${i === s.index ? ' on' : ''}" data-step="${i}"><span>${esc(st.label)}</span><b>${st.value != null ? `${esc(fl(st.value))}${st.shots?.length > 1 ? ` · ${st.shots.length} shots · spread ${esc(fl(st.spread))}` : ''}` : (st.skipped ? 'skipped' : '—')}</b></button></li>`).join('');
  const dup = capturePending ? `<div class="card banner warn">Same reading again (${esc(formatLiveReading(capturePending, unit(), db.settings.denom, ftDigits()).line)}). <button type="button" id="bUseDup">Use it</button></div>` : '';
  const choice = s.choice;
  const jump = choice ? checkReshoot(choice.previous, choice.next) : null;
  const choiceHtml = choice ? `<p class="warn-inline">${esc(jump?.message || 'Pick a shot')} <button type="button" id="pickPrev">${esc(fl(choice.previous))}</button> <button type="button" id="pickNext">${esc(fl(choice.next))}</button></p>` : '';
  const warns = roomWarnings(s, { unit: unit(), denom: db.settings.denom, ftDigits: ftDigits() });
  const warnHtml = warns.map((w, i) => `<p class="warn-inline">${esc(w.message)} <button type="button" data-keep="${i}">Keep</button> <button type="button" data-reshoot="${i}">Reshoot</button></p>`).join('');
  const shotHtml = shotsPer() > 1 && s.status !== 'review' ? `<p class="s">${partialShots ? `Shot ${partialShots.length} of ${shotsPer()}: ${shotLine(partialShots)}` : held ? `Shots: ${shotLine(held.shots)}` : `This distance step takes ${shotsPer()} shots, then saves the mean.`}</p>` : '';
  const heldHtml = held ? `<p class="warn-inline">${esc(held.warning?.message || 'Shots differ')} <button type="button" id="shotKeep">Keep</button> <button type="button" id="shotReshoot">Reshoot</button>${held.warning?.code === 'shot-outlier' ? ' <button type="button" id="shotDrop">Drop</button>' : ''}</p>` : '';
  const square = !math?.square ? '' : math.square.square
    ? `<p class="s">Square. Diagonal matches ${esc(lenBoth(math.square.ideal))}.</p>`
    : `<p class="banner warn">Out of square by ${esc(lenBoth(Math.abs(math.square.diff)))} (over 1/2"). Expected ${esc(lenBoth(math.square.ideal))}.</p>`;
  const results = math ? `<div class="card"><h2 style="margin-top:0">Results</h2><table class="kv">
    <tr><td>Floor area</td><td><b>${esc(areaBoth(math.floor))}</b></td></tr>
    <tr><td>Perimeter</td><td><b>${esc(lenBoth(math.perimeter))}</b></td></tr>
    ${math.wall != null ? `<tr><td>Wall area</td><td><b>${esc(areaBoth(math.wall))}</b></td></tr>` : ''}
    ${math.volume != null ? `<tr><td>Volume</td><td><b>${esc(volBoth(math.volume))}</b></td></tr>` : ''}
    </table>${square}</div>` : '';
  app.innerHTML = `<p class="live-status"><span class="conn ${link.phase}">${esc(status)}</span></p>
   ${link.error ? `<p class="s bad">${esc(link.error)}</p>` : ''}
   ${dup}
   ${choiceHtml}
   ${shotHtml}
   ${heldHtml}
   ${warnHtml}
   <h1 class="cap-prompt${captureFlash ? ' flash' : ''}">${esc(s.status === 'review' ? `${s.roomName} complete` : (cur?.prompt || 'Measure'))}</h1>
   <div class="live-hero${captureFlash ? ' flash' : ''}">${esc(hero)}</div>
   <p class="live-ago">Step ${s.index + 1} of ${s.steps.length} · ${esc(s.roomName)}</p>
   ${link.phase === 'connected' ? `<p class="s">Press measure on the meter. The shot fills this step.</p><button id="bCapStop" style="width:100%;min-height:56px">Disconnect</button>` : `<div class="live-dock"><button class="primary" id="bCapGo" ${link.phase === 'connecting' ? 'disabled' : ''}>${link.phase === 'connecting' ? 'Connecting…' : (link.name ? 'Reconnect' : 'Connect')}</button>${link.phase === 'disconnected' && link.error ? '<button id="bCapAll">Show all devices</button>' : ''}</div>`}
   <div class="cap-actions"><button type="button" id="cBack">Back</button><button type="button" id="cRedo">Redo</button><button type="button" id="cSkip">Skip</button></div>
   <ul class="list">${rows}</ul>
   ${results}
   <div class="row"><button class="primary" id="cSave">Save to project</button><button id="cReset">Start over</button></div>`;
  captureFlash = false;
  $('#bCapGo')?.addEventListener('click', () => meter.connect('s50'));
  $('#bCapAll')?.addEventListener('click', () => meter.connect('all'));
  $('#bCapStop')?.addEventListener('click', () => meter.disconnect());
  $('#cBack').onclick = () => { capture = backStep(capture); saveCapture(capture); captureRun(); };
  $('#cRedo').onclick = () => { capture = redoLast(capture); capturePending = null; saveCapture(capture); captureRun(); };
  $('#cSkip').onclick = () => { capture = skipStep(capture); saveCapture(capture); captureRun(); };
  $('#pickPrev')?.addEventListener('click', () => {
    const i = capture.choice?.index;
    const steps = capture.steps.map((st, n) => n === i ? { ...st, checked: true } : st);
    capture = { ...capture, steps, choice: null }; saveCapture(capture); captureRun();
  });
  $('#pickNext')?.addEventListener('click', () => {
    const c = capture.choice; if (!c) return;
    capture = gotoStep(capture, c.index);
    const hit = applyReading(capture, { value: c.next, at: c.at, counts: c.counts }, Date.now(), { force: true });
    const steps = (hit.session || capture).steps.map((st, n) => n === c.index ? { ...st, checked: true } : st);
    capture = { ...(hit.session || capture), steps, choice: null }; saveCapture(capture); captureRun();
  });
  $('#shotKeep')?.addEventListener('click', () => {
    const settled = capture.group?.settled;
    if (!settled || !commitCaptureShot(settled, Date.now())) return;
    const i = capture.lastFilled;
    capture = { ...capture, steps: capture.steps.map((st, n) => n === i ? { ...st, checked: true } : st), group: null };
    saveCapture(capture); captureRun();
  });
  $('#shotReshoot')?.addEventListener('click', () => { capture = { ...capture, group: null }; saveCapture(capture); captureRun(); });
  $('#shotDrop')?.addEventListener('click', () => {
    const next = dropOutlier(capture.group?.shots || [], shotOpts());
    if (!next) return;
    if (next.warning) { capture = { ...capture, group: { shots: next.shots, held: true, warning: next.warning, settled: next.reading } }; saveCapture(capture); }
    else commitCaptureShot(next.reading, Date.now());
    captureRun();
  });
  app.querySelectorAll('[data-keep]').forEach(b => b.onclick = () => {
    const w = warns[+b.dataset.keep]; if (!w) return;
    if (!w.keys?.length) capture = { ...capture, checked: true };
    else capture = { ...capture, steps: capture.steps.map(st => w.keys.includes(st.key) ? { ...st, checked: true } : st) };
    saveCapture(capture); captureRun();
  });
  app.querySelectorAll('[data-reshoot]').forEach(b => b.onclick = () => {
    const w = warns[+b.dataset.reshoot]; const key = w?.keys?.[w.keys.length - 1];
    if (!key) { capture = { ...capture, checked: false, cross: null }; saveCapture(capture); captureRun(); return; }
    const idx = capture.steps.findIndex(st => st.key === key);
    const steps = capture.steps.map((st, n) => n === idx ? { ...st, value: null, at: null, counts: null, checked: false } : st);
    capture = { ...capture, steps, index: Math.max(0, idx), status: 'active', choice: null }; saveCapture(capture); captureRun();
  });
  $('#bUseDup')?.addEventListener('click', () => {
    if (!capturePending || !capture) return;
    const now = Date.parse(capturePending.at) || Date.now();
    const hit = capturePending.kind === 'area'
      ? applyAreaFrame(capture, capturePending, now, { force: true })
      : applyReading(capture, { value: capturePending.value, counts: capturePending.counts, at: capturePending.at }, now, { force: true });
    capturePending = null;
    if (hit.action === 'filled') { capture = hit.session; captureFlash = true; saveCapture(capture); }
    captureRun();
  });
  app.querySelectorAll('[data-step]').forEach(b => b.onclick = () => { capture = gotoStep(capture, +b.dataset.step); saveCapture(capture); captureRun(); });
  $('#cSave').onclick = () => saveRoomCapture();
  $('#cReset').onclick = async () => {
    if (await confirmBox('Discard this room and start over?', 'Start over')) {
      capture = null; capturePending = null; saveCapture(null); captureSetup();
    }
  };
}
async function saveRoomCapture() {
  if (!capture) return;
  let pid = capture.projectId && proj(capture.projectId) ? capture.projectId : '';
  if (!pid) {
    const projects = db.projects.filter(p => !p.archived);
    const res = await modal('Save room', `<label>Project</label><select name="pid"><option value="">New project…</option>${projects.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>
     <label>New project name</label><input name="pname" value="${esc(capture.roomName)}">`);
    if (!res) return;
    pid = res.data.get('pid');
    if (!pid) {
      const p = newProject({ name: res.data.get('pname').trim() || capture.roomName });
      db.projects.push(p); pid = p.id;
      log(db, 'create', 'project', p.id, `Created project "${p.name}"`, p.id);
    }
  }
  const steps = capture.steps.map(s => ({ ...s }));
  for (const d of measurementDrafts({ ...capture, steps })) {
    const step = steps.find(s => s.key === d.key);
    const existing = d.measId && db.measurements.find(m => m.id === d.measId);
    if (existing) {
      existing.value = d.value; existing.label = d.label; existing.group = d.group; existing.mode = d.mode; existing.updatedAt = now();
      if (d.measuredAt) existing.measuredAt = d.measuredAt;
      if (d.shots?.length > 1) { existing.shots = d.shots; existing.spread = d.spread ?? null; }
      else { delete existing.shots; delete existing.spread; }
    } else {
      const n = newMeasurement({ projectId: pid, label: d.label, value: d.value, kind: 'length', unit: 'm', original: d.shots?.length > 1 ? `${fl(d.value)} (${d.shots.length} shots)` : (d.counts != null ? `${d.counts} × 0.1 mm` : fl(d.value)), source: 'ble', mode: d.mode, group: d.group, tags: ['room'], measuredAt: d.measuredAt || now(), device: { model: 'S50', name: meter.state().name, id: meter.state().id } });
      if (d.shots?.length > 1) { n.shots = d.shots; n.spread = d.spread ?? null; }
      if (step?.checked) n.checked = true;
      db.measurements.push(n);
      if (step) step.measId = n.id;
      log(db, 'create', 'measurement', n.id, `${capture.roomName} "${d.label}" ${fl(d.value)}`, pid);
    }
  }
  capture = { ...capture, steps, projectId: pid };
  let room = capture.savedRoomId && db.rooms.find(r => r.id === capture.savedRoomId);
  if (!room) {
    room = newRoom({ ...planFromCapture(capture), projectId: pid });
    db.rooms.push(room);
    log(db, 'create', 'project', room.id, `Captured room "${capture.roomName}"`, pid);
  }
  capture = { ...capture, savedRoomId: room.id };
  const math = roomMath(capture);
  const result = math
    ? [`Floor ${areaBoth(math.floor)}`, `Perimeter ${lenBoth(math.perimeter)}`, math.wall != null ? `Wall ${areaBoth(math.wall)}` : '', math.volume != null ? `Volume ${volBoth(math.volume)}` : '', math.square ? (math.square.square ? 'Square' : `Out of square by ${lenBoth(Math.abs(math.square.diff))}`) : ''].filter(Boolean).join(' · ')
    : `${steps.filter(st => st.value != null).length} readings`;
  let calc = capture.calcId && db.calcs.find(c => c.id === capture.calcId);
  if (calc) { calc.result = result; calc.title = `${capture.roomName} room`; calc.at = now(); }
  else {
    calc = { id: uid('c'), projectId: pid, type: 'room', title: `${capture.roomName} room`, inputs: Object.fromEntries(measurementDrafts(capture).map(d => [d.label, fl(d.value)])), result, at: now() };
    db.calcs.push(calc);
    capture = { ...capture, calcId: calc.id };
  }
  const plan = planFromCapture(capture);
  Object.assign(room, plan, { id: room.id, projectId: pid, createdAt: room.createdAt, offset: room.offset || { x: 0, y: 0 }, updatedAt: now() });
  touch(pid); persist();
  const name = capture.roomName;
  capture = null; capturePending = null; saveCapture(null);
  toast(`Saved ${name}`);
  location.hash = `#/p/${pid}`;
}

// ---------- Bluetooth lab ----------
function viewBLE() {
  const avail = bleAvailability();
  if (!avail.supported) { app.innerHTML = `<p class="s">${esc(appVersionLabel())}</p><h1>Bluetooth</h1>${bleHelp(avail)}`; return; }
  const link = meter.state();
  app.innerHTML = `<p class="s">${esc(appVersionLabel())}</p><h1>Bluetooth lab</h1>
   <p class="live-status"><span class="conn ${link.phase}" id="bStatus">${esc(statusLabel(link))}</span></p>
   <div class="card"><p>The Mileseey S50 is a serial Bluetooth meter. It advertises as S50_…, notifies measurements on FFF1, and a read of FFF2 returns the firmware version. The other service, F000FFC0, is Texas Instruments firmware update and is never written. This page does not send a start command on its own. The same connection is what Live and Measure a room use.</p>
   <ol>${S50_FIND_TIPS.map(t => `<li>${esc(t)}</li>`).join('')}</ol>
   <p class="s">Press the measure button on the meter. A decoded reading can be saved into a project. Unknown frames stay in the log. <a href="#/live">Live</a> shows the same connection. <a href="#/">Enter readings by hand</a> anytime.</p></div>
   <div id="bBanner" class="card banner" hidden role="alert"></div>
   <div id="bLive" class="card" hidden>
    <p class="s">Latest decoded FFF1 reading</p>
    <p id="bLiveText" class="out"></p>
    <label>Project</label><select id="bProj">${db.projects.filter(p => !p.archived).map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('') || '<option value="">No project yet</option>'}</select>
    <label>Label</label><input id="bLabel" value="S50">
    <button class="primary" id="bKeep">Save to project</button>
   </div>
   <div class="row"><button class="primary" id="bFind" ${link.phase === 'connecting' ? 'disabled' : ''}>Find my S50…</button><button id="bAll" ${link.phase === 'connecting' ? 'disabled' : ''}>Show all devices…</button><button id="bStop" ${link.phase === 'connected' ? '' : 'disabled'}>Disconnect</button></div>
   <div class="row"><button id="bCopy">Copy log</button><button id="bShare">Share log</button><button id="bSave">Download log</button><button class="chip" id="bCompact" aria-pressed="${labCompact ? 'true' : 'false'}">${labCompact ? 'Compact' : 'Full'}</button></div>
   <pre id="bLog" class="log" aria-live="polite"></pre>
   <textarea id="bDump" class="log" readonly hidden aria-label="Bluetooth log"></textarea>`;
  const revealLog = message => {
    const ta = $('#bDump'); ta.hidden = false; ta.value = bleLogDocument(bleLog); ta.focus(); ta.select(); toast(message);
  };
  $('#bKeep').onclick = () => {
    const pid = $('#bProj').value;
    if (!pid) { toast('Create a project first.'); return; }
    const d = lastLabReading?.decoded;
    if (!d) { toast('No decoded reading yet. Press measure on the meter.'); return; }
    const n = newMeasurement({ projectId: pid, label: $('#bLabel').value.trim() || 'S50', value: d.value, kind: d.kind, unit: d.kind === 'length' ? 'm' : d.unit, original: d.text, source: 'ble', mode: d.kind === 'length' ? 'distance' : d.kind, device: { model: 'S50', name: meter.state().name, id: meter.state().id, raw: lastLabReading.hex } });
    db.measurements.push(n);
    log(db, 'create', 'measurement', n.id, `S50 "${n.label}" ${d.text}`, pid);
    touch(pid); persist(); toast('Saved to project');
  };
  $('#bFind').onclick = () => meter.connect('s50');
  $('#bAll').onclick = () => meter.connect('all');
  $('#bStop').onclick = () => meter.disconnect();
  $('#bCompact').onclick = () => {
    labCompact = !labCompact;
    $('#bCompact').setAttribute('aria-pressed', labCompact ? 'true' : 'false');
    $('#bCompact').textContent = labCompact ? 'Compact' : 'Full';
    refreshLab();
  };
  const logName = () => `ble-log_${stamp()}`;
  $('#bCopy').onclick = async () => {
    const text = bleLogDocument(bleLog);
    const res = await copyLogText(text);
    if (res.ok) toast('Log copied.');
    else revealLog("Couldn't copy. The log is in the box below — select it and copy.");
  };
  $('#bShare').onclick = async () => {
    const text = bleLogDocument(bleLog);
    const res = await shareLogText(text, `${logName()}.txt`);
    if (res.ok) toast(res.via === 'file' ? 'Share sheet opened with a .txt file.' : 'Share sheet opened with the log text.');
    else if (res.error === 'cancelled') toast('Share cancelled.');
    else if (res.error === 'share-unavailable') revealLog("This browser can't share. The log is in the box below — select it and copy.");
    else revealLog("Couldn't share. The log is in the box below — select it and copy.");
  };
  $('#bSave').onclick = () => {
    const text = bleLogDocument(bleLog);
    if (!anchorDownloadWorks(navigator.userAgent || '')) {
      revealLog("This browser doesn't save downloads. The log is selected below — use Copy or Share.");
      return;
    }
    download(`${logName()}.json`, text, 'application/json');
    toast('Download started. If no file appears, use Copy or Share.');
  };
  refreshLab();
}
function refreshLab() {
  const pre = $('#bLog'); if (!pre) return;
  const link = meter.state();
  const status = $('#bStatus'); if (status) { status.textContent = statusLabel(link); status.className = `conn ${link.phase || 'disconnected'}`; }
  const stop = $('#bStop'); if (stop) stop.disabled = link.phase !== 'connected';
  const find = $('#bFind'); if (find) find.disabled = link.phase === 'connecting';
  const all = $('#bAll'); if (all) all.disabled = link.phase === 'connecting';
  pre.textContent = formatLogLines(bleLog, { compact: labCompact });
  pre.scrollTop = pre.scrollHeight;
  if (lastLabReading?.decoded?.value != null && $('#bLive')) {
    $('#bLive').hidden = false;
    const d = lastLabReading.decoded;
    const shown = formatLiveReading(d, unit(), db.settings.denom, ftDigits()).line;
    const check = d.checksum ? (d.checksumOk ? '' : ' · checksum mismatch') : '';
    $('#bLiveText').textContent = `${shown}${check}`;
  }
  if (link.phase === 'connected') showBleBanner(`Connected to ${link.name || 'the meter'}. Press measure. Opening Live keeps this connection.`, 'info');
  else if (link.error) showBleBanner(link.error, 'warn');
  else if (link.phase === 'disconnected') showBleBanner('', 'info');
}
function takeLiveDistance(row) {
  const now = Date.now();
  if (liveRepeat.on) {
    const hit = pushRunning(liveRepeat.shots, row, { now });
    if (hit.action !== 'took') return;
    liveRepeat = { ...liveRepeat, shots: hit.shots, checked: false };
    liveFlash = true;
    savePacked();
    return;
  }
  if (liveGroup.held) return;
  const hit = pushDistance(liveGroup, row, { ...shotOpts(), now, shotsPer: shotsPer() });
  if (hit.action === 'echo' || hit.action === 'drop') return;
  if (hit.action === 'partial' || hit.action === 'warn') {
    liveGroup = hit.group;
    liveFlash = true;
    savePacked();
    return;
  }
  const averaged = hit.reading && averagedRow(hit.reading);
  if (averaged) { liveHist = pushReading(liveHist, averaged); offerJobShot(averaged.value); }
  liveGroup = { shots: [] };
  liveFlash = true;
  savePacked();
}
function handleMeterEvent(e) {
  if (meter.state().connected) rememberMeter(meter.state(), localStorage);
  paintBleChip();
  if (e.t !== 'state') {
    bleLog.push({ at: now(), ...e });
    if (bleLog.length > 800) bleLog.splice(0, bleLog.length - 800);
  }
  if (e.t === 'notify' && e.decoded && !e.decoded.unknown && e.decoded.checksumOk !== false && !e.decoded.rejected && e.decoded.value != null) {
    lastLabReading = e;
    if (e.decoded.progress) { liveProgress = e.decoded; liveFlash = true; }
    else {
      const row = readingFromDecoded(e.decoded, { hex: e.hex || '', deviceName: e.name || meter.state().name, deviceId: e.id || meter.state().id });
      if (row) {
        liveProgress = null;
        if (row.kind === 'length' || !row.kind) {
          if (dimWaiters.length) {
            const waiters = dimWaiters.splice(0);
            for (const fn of waiters) fn(row);
          }
          for (const fn of [...lengthWatchers]) { try { fn(row); } catch (err) { console.error(err); } }
        }
        if (!capture && isRepeatableDistance(row) && (shotsPer() > 1 || (liveRepeat.on && !activeJob && !activeTrim))) takeLiveDistance(row);
        else {
          const routed = routeMeterReading(row, { captureActive: !!capture && row.kind !== 'volume', history: liveHist, push: pushReading, onCapture: feedCapture });
          if (routed.dest === 'history') { liveHist = routed.history; savePacked(); liveFlash = true; if (row.kind === 'length' || !row.kind) offerJobShot(row.value); }
        }
      }
    }
  }
  paintOpenScreen();
}

// ---------- Materials estimate ----------
function openingsFromRoom(room) {
  const steps = room?.capture?.steps || [];
  const grouped = new Map();
  for (const s of steps) {
    if (!s.opening || s.value == null) continue;
    const id = `${s.opening}:${s.n}`;
    const row = grouped.get(id) || { type: s.opening };
    if (s.role === 'opening-width') row.widthM = s.value;
    if (s.role === 'opening-height') row.heightM = s.value;
    grouped.set(id, row);
  }
  const doors = [], windows = [];
  for (const o of grouped.values()) {
    if (!(o.widthM > 0) || !(o.heightM > 0)) continue;
    (o.type === 'window' ? windows : doors).push({ widthM: o.widthM, heightM: o.heightM });
  }
  if (!doors.length && !windows.length && room?.openings?.length) {
    for (const o of room.openings) {
      if (!(o.width > 0) || !(o.height > 0)) continue;
      (o.type === 'window' ? windows : doors).push({ widthM: o.width, heightM: o.height });
    }
  }
  return { doors, windows };
}
function viewEstimate(projectId) {
  const p = proj(projectId); if (!p) { app.innerHTML = `<p class="empty">Project not found. <a href="#/">Back</a></p>`; return; }
  const rooms = db.rooms.filter(r => r.projectId === projectId);
  const lenField = (id, label, meters) => `<div><label>${label}</label><input id="${id}" value="${esc(meters ? fl(meters) : '')}" inputmode="decimal"></div>`;
  app.innerHTML = `<p class="s"><a href="#/p/${projectId}">← ${esc(p.name)}</a></p><h1>Materials</h1>
   <p class="help">Paint, drywall, flooring, and trim from a room you already measured.</p>
   <p class="s">Works offline. Ask Grok is optional and sends only this estimate.</p>
   <label>Room</label><select id="estRoom"><option value="">Type the size</option>${rooms.map(r => `<option value="${r.id}">${esc(r.name)}</option>`).join('')}</select>
   <div class="grid2">${lenField('eL', 'Length', null)}${lenField('eW', 'Width', null)}${lenField('eH', 'Height', null)}</div>
   <div class="grid2"><div><label>Doors</label><input id="eDoors" type="number" min="0" value="0"></div><div><label>Windows</label><input id="eWins" type="number" min="0" value="0"></div>
    ${lenField('eDW', 'Door width', DOOR_W_M)}${lenField('eDH', 'Door height', DOOR_H_M)}${lenField('eWW', 'Window width', WINDOW_W_M)}${lenField('eWH', 'Window height', WINDOW_H_M)}</div>
   <p class="s" id="eOpenNote"></p>
   <div class="grid2"><div><label>Paint coats</label><input id="eCoats" type="number" min="1" value="${DEFAULT_COATS}"></div>
    <div><label>Coverage (sq ft / gallon)</label><input id="eCover" type="number" min="1" value="${DEFAULT_COVERAGE_SQFT}"></div>
    <div><label>Round paint up to</label><select id="eRound"><option value="quart">Quart</option><option value="gallon">Gallon</option></select></div>
    <div><label>Drywall sheet</label><select id="eSheet"><option value="4x8">4×8</option><option value="4x12">4×12</option></select></div>
    <div><label>Drywall waste %</label><input id="eWaste" type="number" min="0" value="${DEFAULT_WASTE * 100}"></div>
    <div><label>Flooring waste</label><select id="eFlWaste"><option value="${DEFAULT_WASTE}">10% straight</option><option value="${TILE_WASTE}">15% diagonal or tile</option></select></div>
    <div><label>Box coverage (sq ft, optional)</label><input id="eBox" type="number" min="0" placeholder="20"></div></div>
   <p><label><input id="eCeil" type="checkbox"> Paint the ceiling</label></p>
   <p><label><input id="eDwCeil" type="checkbox"> Drywall the ceiling</label></p>
   <div id="estOut"></div>
   <label><input id="eSaveGrok" type="checkbox"> Save the Grok reply with this estimate</label>
   <button class="primary" id="estSave">Save to project</button>
   <h2>Ask Grok</h2>
   <label>Question (optional)</label><textarea id="eQ" placeholder="What else do I need to tile this bathroom?"></textarea>
   <button id="eAsk" ${loadGrokKey() ? '' : 'disabled'}>Ask Grok</button>
   <p class="s" id="eAskHint">${loadGrokKey() ? '' : 'Add an xAI key in Settings to ask Grok.'}</p>
   <div id="eReply"></div>`;
  const measured = new Map();
  const lenOf = id => { const p = parseLength($('#' + id).value, unit() === 'ftin' ? 'ft' : unit()); return p ? p.meters : 0; };
  const numOf = (id, fallback) => { const n = +$('#' + id).value; return Number.isFinite(n) ? n : fallback; };
  const current = () => {
    const id = $('#estRoom').value;
    const known = measured.get(id) || { doors: [], windows: [] };
    const shaped = rooms.find(r => r.id === id && r.closed && r.pts?.length >= 3);
    const plan = shaped ? solveRoom(shaped, () => null) : null;
    return estimateRoom({
      lengthM: lenOf('eL'), widthM: lenOf('eW'), heightM: plan ? shaped.height : lenOf('eH'),
      useShape: !!plan, floorM2: plan?.area, perimeterM: plan?.perimeter,
      doorCount: numOf('eDoors', 0), windowCount: numOf('eWins', 0),
      doors: known.doors, windows: known.windows,
      doorWidthM: lenOf('eDW'), doorHeightM: lenOf('eDH'), windowWidthM: lenOf('eWW'), windowHeightM: lenOf('eWH'),
      coats: numOf('eCoats', DEFAULT_COATS), coverageSqFtPerGal: numOf('eCover', DEFAULT_COVERAGE_SQFT),
      ceiling: $('#eCeil').checked, roundTo: $('#eRound').value,
      sheet: $('#eSheet').value, waste: numOf('eWaste', 10) / 100, drywallCeiling: $('#eDwCeil').checked,
      flooringWaste: +$('#eFlWaste').value, boxSqFt: numOf('eBox', 0) || null,
    });
  };
  const draw = () => {
    const est = current();
    const area = m2 => formatArea(m2, unit(), disp());
    $('#estOut').innerHTML = `<div class="card"><p>Net walls ${area(est.geometry.netWallM2)} · floor ${area(est.geometry.floorM2)} · openings ${area(est.geometry.openingM2)}</p>
     <p><b>Paint</b> ${est.paint.gallons.toFixed(3)} gal (${est.paint.exactGallons.toFixed(3)} before rounding, ${est.paint.coats} coats${est.paint.ceiling ? ', with ceiling' : ''})</p>
     <p><b>Drywall</b> ${est.drywall.sheets} sheets of ${est.drywall.sheet} · tape ${est.drywall.tapeFt} ft · screws ${est.drywall.screws} · mud ${est.drywall.mudGallons} gal</p>
     <p><b>Flooring</b> ${area(est.flooring.withWasteM2)} with waste${est.flooring.boxes != null ? ` · ${est.flooring.boxes} boxes` : ''}</p>
     <p><b>Trim</b> ${fl(est.trim.linearM)} · ${est.trim.pieces.map(p => `${p.pieces}×${p.stockFt} ft`).join(', ')}</p>
     <p class="s">Door default ${fl(DOOR_W_M)}×${fl(DOOR_H_M)}, window ${fl(WINDOW_W_M)}×${fl(WINDOW_H_M)}, unless a measured opening is used. Tape is ${16} ft and screws ${32} per sheet. Mud is 1 gal per 100 sq ft.</p></div>`;
    return est;
  };
  const applyRoom = () => {
    const room = rooms.find(r => r.id === $('#estRoom').value);
    const steps = room?.capture?.steps || [];
    const val = k => steps.find(s => s.key === k)?.value;
    if (val('length') != null) $('#eL').value = fl(val('length'));
    if (val('width') != null) $('#eW').value = fl(val('width'));
    if (val('height') != null) $('#eH').value = fl(val('height'));
    const ops = openingsFromRoom(room);
    measured.set(room?.id || '', ops);
    $('#eDoors').value = ops.doors.length;
    $('#eWins').value = ops.windows.length;
    $('#eOpenNote').textContent = (ops.doors.length || ops.windows.length) ? 'Measured openings are used first. Extra doors and windows use the sizes below.' : 'No measured openings. Counts use the sizes below.';
    draw();
  };
  $('#estRoom').onchange = applyRoom;
  app.querySelectorAll('input, select').forEach(el => { if (el.id !== 'estRoom') el.addEventListener('input', draw); el.addEventListener('change', draw); });
  try {
    const preset = JSON.parse(sessionStorage.getItem('ml.jobSize') || 'null');
    if (preset) {
      sessionStorage.removeItem('ml.jobSize');
      if (preset.lengthM) $('#eL').value = fl(preset.lengthM);
      if (preset.widthM) $('#eW').value = fl(preset.widthM);
      if (preset.heightM) $('#eH').value = fl(preset.heightM);
    }
  } catch { /* ignore a bad handoff */ }
  draw();
  let lastGrok = '';
  $('#estSave').onclick = async () => {
    const est = draw();
    const name = rooms.find(r => r.id === $('#estRoom').value)?.name || 'Room';
    const result = `Paint ${est.paint.gallons.toFixed(3)} gal · Drywall ${est.drywall.sheets} sheets · Flooring ${formatArea(est.flooring.withWasteM2, unit(), disp())} · Trim ${fl(est.trim.linearM)}`;
    const { estimateDetail } = await import('./pdf-report.js');
    const keepGrok = $('#eSaveGrok')?.checked && lastGrok;
    db.calcs.push({
      id: uid('c'), projectId, type: 'estimate', title: `Materials · ${name}`, roomId: $('#estRoom').value || null,
      inputs: { size: `${fl(est.geometry.lengthM)} × ${fl(est.geometry.widthM)} × ${fl(est.geometry.heightM)}`, doors: String(est.geometry.doors.length), windows: String(est.geometry.windows.length), coats: String(est.paint.coats), coverage: String(est.paint.coverageSqFtPerGal) },
      detail: estimateDetail(est), ...(keepGrok ? { grok: lastGrok } : {}),
      result, at: now(),
    });
    log(db, 'create', 'project', projectId, `Saved materials estimate for ${name}`, projectId);
    touch(projectId); persist(); toast('Estimate saved');
  };
  $('#eAsk').onclick = async () => {
    const btn = $('#eAsk'); btn.disabled = true;
    const reply = $('#eReply');
    reply.innerHTML = '<p class="s">Asking…</p>';
    const res = await askGrok({ key: loadGrokKey(), brief: grokBrief(draw()), question: $('#eQ').value });
    btn.disabled = !loadGrokKey();
    if (res.ok) lastGrok = res.text;
    reply.innerHTML = res.ok
      ? `<div class="card"><p>${esc(res.text).replace(/\n/g, '<br>')}</p><p class="s">Grok's suggestion, check before buying. It is left off the PDF unless you save it with the estimate.</p></div>`
      : `<p class="s bad">${esc(res.error)}</p>`;
  };
}
// ---------- Settings / data ----------
function viewSettings() {
  const s = db.settings; const bytes = (localStorage.getItem('measureledger.v1') || '').length;
  app.innerHTML = `<h1>Settings & data</h1><p class="help">Units, how the PDF looks, and the backup that stays on this phone.</p><p class="s">${esc(appVersionLabel())}</p>
  <div class="card"><label>Theme</label><select id="theme">${[['dark', 'Dark'], ['light', 'Light'], ['contrast', 'High contrast (outdoor)']].map(([v, l]) => `<option value="${v}" ${v === s.theme ? 'selected' : ''}>${l}</option>`).join('')}</select>
   <label>Display units</label><select id="unit">${UNITS.map(([v, l]) => `<option value="${v}" ${v === s.unit ? 'selected' : ''}>${l}</option>`).join('')}</select>
   <label>Fraction precision (ft-in)</label><select id="denom">${[2, 4, 8, 16, 32].map(d => `<option ${d === s.denom ? 'selected' : ''}>${d}</option>`).join('')}</select>
   <label>Decimal feet</label><select id="ftDigits">${[1, 2, 3, 4].map(d => `<option value="${d}" ${d === (s.ftDigits ?? 3) ? 'selected' : ''}>${d} places</option>`).join('')}</select>
   <label>Shots per reading</label><select id="shots">${[1, 2, 3].map(n => `<option value="${n}" ${n === shotsPer() ? 'selected' : ''}>${n}</option>`).join('')}</select>
   <p class="s">2 or 3 plain distance shots are averaged. Three shots with one apart save the median, and you can drop that shot. A spread wider than 0.5% or 1/4 in (6 mm) warns first. Area, volume, and Pythagoras stay one shot.</p></div>
  <h2>Report branding</h2><div class="card">
   <label>Name</label><input id="brName" value="${esc(s.report?.name || '')}">
   <label>Company</label><input id="brCo" value="${esc(s.report?.company || '')}">
   <label>Phone</label><input id="brPhone" value="${esc(s.report?.phone || '')}">
   <label>PDF page size</label><select id="brPage"><option value="letter" ${(s.report?.page || 'letter') === 'letter' ? 'selected' : ''}>Letter</option><option value="a4" ${s.report?.page === 'a4' ? 'selected' : ''}>A4</option></select>
   <div class="row"><label class="btn" style="margin:0;color:var(--fg)">Logo<input id="brLogo" type="file" accept="image/*" hidden></label><button type="button" id="brLogoClear">Remove logo</button></div>
   <p class="s">Shown on the PDF cover. Stored on this device only. The logo is downscaled.</p></div>
  <h2>Backup</h2><div class="card row"><button id="bk" class="primary">Export full backup (.json)</button><label class="btn" style="margin:0;color:var(--fg)">Restore / import file…<input type="file" id="rs" accept=".json,application/json" hidden></label></div>
  <p class="s">Restore accepts a full backup (replaces all data, after confirm) or a shared project file (added as a new project). Data lives only in this browser (${(bytes / 1024).toFixed(1)} KB) — export backups regularly.</p>
  <p class="s">Last backup: ${s.lastBackupAt ? new Date(s.lastBackupAt).toLocaleString() : 'never'} · backups include photos and voice notes.</p>
  <h2>History</h2><div class="card"><a href="#/audit">Audit trail (${db.audit.length} entries)</a> · <a href="#/compare">Compare readings</a></div>
  <h2>Bluetooth</h2>${bleSupported() ? `<div class="card"><a href="#/ble">Bluetooth lab</a><p class="s">Connect a Mileseey S50 on Chrome or Edge (or Bluefy on iOS) and log its GATT traffic. Live distances are not saved from the encrypted Smart Life frames. Hand entry does not need this.</p></div>` : bleHelp(bleAvailability())}
  <h2>Grok</h2><div class="card"><p class="s">Optional. The key stays in this browser only. It is not included in backups or logs, and it is sent only to api.x.ai. Use a spend-capped key.</p>
   <p class="s">${loadGrokKey() ? 'A key is saved on this device.' : 'No key saved.'}</p>
   <label>xAI API key</label><input id="grokKey" type="password" autocomplete="off" placeholder="xai-…">
   <div class="row"><button id="grokSave" class="primary">Save key</button><button id="grokClear">Clear key</button></div></div>
  <h2>Danger</h2><button class="danger" id="wipe">Erase all data</button>
  <p class="s">${esc(appVersionLabel())} · schema v${SCHEMA_VERSION}</p>`;
  const setS = (k, v) => { s[k] = v; persist(); applySettings(); };
  $('#theme').onchange = e => setS('theme', e.target.value);
  $('#unit').onchange = e => setS('unit', e.target.value);
  $('#denom').onchange = e => setS('denom', +e.target.value);
  $('#ftDigits').onchange = e => setS('ftDigits', +e.target.value);
  $('#shots').onchange = e => setS('shots', shotsSetting(e.target.value));
  const setReport = (k, v) => { s.report = { ...(s.report || {}), [k]: v }; persist(); };
  $('#brName').onchange = e => setReport('name', e.target.value.trim());
  $('#brCo').onchange = e => setReport('company', e.target.value.trim());
  $('#brPhone').onchange = e => setReport('phone', e.target.value.trim());
  $('#brPage').onchange = e => setReport('page', e.target.value === 'a4' ? 'a4' : 'letter');
  $('#brLogoClear').onclick = () => { setReport('logo', null); toast('Logo removed'); };
  $('#brLogo').onchange = async e => {
    const file = e.target.files?.[0]; e.target.value = ''; if (!file) return;
    try {
      const { downscaleImage } = await import('./media.js');
      const shot = await downscaleImage(file, 480, 0.8);
      if (!shot?.blob || shot.blob.size > 120000) return toast('Use a smaller logo');
      const dataUrl = await new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(shot.blob); });
      setReport('logo', dataUrl); toast('Logo saved on this device');
    } catch { toast('Could not read that logo'); }
  };
  $('#grokSave').onclick = () => { saveGrokKey($('#grokKey').value); $('#grokKey').value = ''; toast('Key saved on this device'); render(); };
  $('#grokClear').onclick = () => { clearGrokKey(); toast('Key cleared'); render(); };
  $('#bk').onclick = async () => {
    let med = []; try { med = await exportMedia(media); } catch (e) { console.error(e); toast('Media export failed — data only'); }
    db.settings.lastBackupAt = now(); persist();
    download(`measureledger-backup_${stamp()}.json`, JSON.stringify(backup(db, med)), 'application/json'); toast(`Backup: ${db.projects.length} projects, ${med.length} media`); render();
  };
  $('#rs').onchange = async e => { const f = e.target.files[0]; if (f) await restoreFile(await f.text()); e.target.value = ''; };
  $('#wipe').onclick = async () => { if (await confirmBox('Erase ALL projects, measurements and history from this device?', 'Erase everything')) { localStorage.removeItem('measureledger.v1'); clearGrokKey(); await media.clear().catch(() => {}); db = load(); render(); } };
}
async function restoreFile(text) {
  let obj; try { obj = JSON.parse(text); } catch { return toast('Not valid JSON'); }
  if (obj?.kind === 'project' && obj.project) {
    const p = { ...obj.project, id: uid('p'), updatedAt: now() }; if (db.projects.some(x => x.name === p.name)) p.name += ' (imported)';
    db.projects.push(p); const idMap = {};
    (obj.measurements || []).forEach(m => { const nm = migrate({ schemaVersion: obj.schemaVersion, projects: [], measurements: [{ ...m, id: uid('m'), projectId: p.id }] }).measurements[0]; idMap[m.id] = nm.id; db.measurements.push(nm); });
    (obj.rooms || []).forEach(r => db.rooms.push({ ...r, id: uid('r'), projectId: p.id, walls: (r.walls || []).map(w => ({ ...w, measId: w.measId ? idMap[w.measId] || null : null })), diagonals: (r.diagonals || []).map(d => ({ ...d, measId: d.measId ? idMap[d.measId] || null : null })) }));
    (obj.calcs || []).forEach(c => db.calcs.push({ ...c, id: uid('c'), projectId: p.id }));
    log(db, 'import', 'project', p.id, `Imported project file "${p.name}"`, p.id); persist(); toast('Project imported'); location.hash = `#/p/${p.id}`; return;
  }
  const err = validateBackup(obj); if (err) return toast(err);
  if (!(await confirmBox('Replace ALL current data with this backup?', 'Replace'))) return;
  db = migrate(obj.data || obj); let nm = 0;
  if (Array.isArray(obj.media)) { try { nm = await importMedia(media, obj.media, { replace: true }); } catch (e) { console.error(e); toast('Media restore failed'); } }
  log(db, 'restore', 'db', '', `Restored backup (${db.projects.length} projects, ${db.measurements.length} measurements, ${nm} media)`); persist(); toast('Restored'); location.hash = '#/projects'; render();
}
function viewAudit() {
  app.innerHTML = `<h1>Audit trail</h1><a href="#/settings">← Settings</a>${db.audit.length ? `<table><tr><th>When</th><th>Project</th><th>Change</th></tr>${db.audit.slice(0, 500).map(a => `<tr><td>${new Date(a.at).toLocaleString()}</td><td>${esc(proj(a.projectId)?.name || '')}</td><td>${esc(a.summary)}</td></tr>`).join('')}</table>` : '<p class="empty">No changes yet.</p>'}`;
}

// ---------- boot ----------
meter.subscribe(handleMeterEvent);
$('#bleChip')?.addEventListener('click', e => {
  if (isMeasureHash() && $('#bleTop')) { e.preventDefault(); $('#bleTop').scrollIntoView({ behavior: 'smooth' }); }
});
async function tryAutoReconnect() {
  if (meter.state().phase !== 'disconnected') return;
  const last = loadLastMeter(localStorage);
  if (!last) return;
  const api = globalThis.navigator?.bluetooth;
  if (typeof api?.getDevices !== 'function') return;
  let devices = [];
  try { devices = await api.getDevices(); } catch { return; }
  const dev = pickReconnectTarget(devices, last);
  if (!dev) return;
  meter.reconnect(dev, { quiet: true });
}
tryAutoReconnect();
$('#unitBtn').onclick = () => { const i = UNITS.findIndex(u => u[0] === unit()); db.settings.unit = UNITS[(i + 1) % UNITS.length][0]; persist(); render(); };
window.addEventListener('storage', e => { if (e.key === 'measureledger.v1') { db = load(); render(); } });
render();
const verEl = document.querySelector('#appVer');
if (verEl) verEl.textContent = appVersionLabel();
if (globalThis.caches?.keys) caches.keys().then(keys => {
  const hint = updateHint(APP_VERSION, keys);
  if (hint && verEl) verEl.textContent = `${appVersionLabel()} — ${hint}`;
}).catch(() => {});
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('./sw.js', { type: 'module' }).catch(e => console.warn('SW', e));
