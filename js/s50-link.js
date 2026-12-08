/** One S50 connection for the whole app. Screens read this state; they do not open a second GATT link. */

export function statusLabel(state) {
  if (!state || state.phase === 'disconnected') return 'Disconnected';
  if (state.phase === 'connecting') return 'Connecting…';
  return `Connected to ${state.name || 'meter'}`;
}

/** A decoded shot goes to the open room capture, or to Live history when no capture is running. */
export function routeMeterReading(row, { captureActive = false, history, push, onCapture } = {}) {
  if (!row || row.value == null || !Number.isFinite(row.value)) return { dest: 'drop', history };
  if (captureActive) {
    onCapture?.(row);
    return { dest: 'capture', history };
  }
  return { dest: 'history', history: push ? push(history, row) : history };
}

export function createS50Link({ scan, open, explain = e => ({ message: e?.message || 'Could not connect.', code: e?.code }) } = {}) {
  if (typeof scan !== 'function') throw new Error('createS50Link needs a scan function');
  let session = null;
  let phase = 'disconnected';
  let name = '';
  let id = '';
  let error = '';
  let battery = null;
  let generation = 0;
  const subscribers = new Set();

  function state() {
    return { phase, name, id, error, battery, connected: phase === 'connected' };
  }
  function emit(event) {
    const snap = state();
    for (const fn of [...subscribers]) fn(event, snap);
  }
  function subscribe(fn) {
    subscribers.add(fn);
    return () => subscribers.delete(fn);
  }

  async function connect(mode = 's50') {
    const mine = ++generation;
    phase = 'connecting';
    error = '';
    emit({ t: 'state' });
    try { session?.disconnect(); } catch { /* already gone */ }
    session = null;
    let picked = false;
    const onEvent = e => {
      if (mine !== generation) return;
      if (e?.t === 'device') { picked = true; name = e.name || name; id = e.id || id; }
      if (e?.battery != null) battery = e.battery;
      if (e?.t === 'disconnected') { phase = 'disconnected'; session = null; error = ''; }
      emit(e);
    };
    try {
      const sess = await scan(onEvent, mode);
      if (mine !== generation) {
        try { sess?.disconnect(); } catch { /* replaced */ }
        return state();
      }
      session = sess;
      phase = 'connected';
      name = sess?.device?.name || name || 'meter';
      id = sess?.device?.id || id;
      error = '';
    } catch (e) {
      if (mine !== generation) return state();
      session = null;
      phase = 'disconnected';
      const info = explain(e) || {};
      if (mode === 's50' && !picked && (info.code === 'cancelled' || e?.code === 2)) error = 'No S50 in the short list. Show all devices to pick it by hand.';
      else error = info.message || 'Could not connect.';
    }
    emit({ t: 'state' });
    return state();
  }

  async function reconnect(device, { quiet = false } = {}) {
    if (!device || typeof open !== 'function') return state();
    const mine = ++generation;
    phase = 'connecting';
    error = '';
    emit({ t: 'state' });
    try { session?.disconnect(); } catch { /* already gone */ }
    session = null;
    const onEvent = e => {
      if (mine !== generation) return;
      if (e?.t === 'device') { name = e.name || name; id = e.id || id; }
      if (e?.battery != null) battery = e.battery;
      if (e?.t === 'disconnected') { phase = 'disconnected'; session = null; error = ''; }
      emit(e);
    };
    try {
      const sess = await open(onEvent, device);
      if (mine !== generation) {
        try { sess?.disconnect(); } catch { /* replaced */ }
        return state();
      }
      session = sess;
      phase = 'connected';
      name = sess?.device?.name || device.name || name || 'meter';
      id = sess?.device?.id || device.id || id;
      error = '';
    } catch (e) {
      if (mine !== generation) return state();
      session = null;
      phase = 'disconnected';
      if (!quiet) {
        const info = explain(e) || {};
        error = info.message || 'Could not reconnect.';
      } else error = '';
    }
    emit({ t: 'state' });
    return state();
  }

  function disconnect() {
    generation++;
    const prev = session;
    session = null;
    phase = 'disconnected';
    error = '';
    try { prev?.disconnect(); } catch { /* already gone */ }
    emit({ t: 'disconnected', step: 'gatt.disconnect', msg: 'Disconnected.' });
  }

  return { connect, reconnect, disconnect, subscribe, state, subscriberCount: () => subscribers.size };
}
