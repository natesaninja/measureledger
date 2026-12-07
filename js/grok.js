/**
 * Optional Ask Grok. The key lives only in localStorage on this device.
 * It is never written into the project database, backups, logs, or this file.
 * api.x.ai answers browser CORS (Access-Control-Allow-Origin: *), so no proxy is required.
 */
export const GROK_MODEL = 'grok-4.20-non-reasoning';
export const GROK_URL = 'https://api.x.ai/v1/chat/completions';
export const GROK_KEY = 'measureledger.grokKey';

export function loadGrokKey(storage = globalThis.localStorage) {
  try { return storage?.getItem?.(GROK_KEY) || ''; } catch { return ''; }
}
export function saveGrokKey(key, storage = globalThis.localStorage) {
  const v = String(key || '').trim();
  if (!v) storage?.removeItem?.(GROK_KEY);
  else storage?.setItem?.(GROK_KEY, v);
}
export function clearGrokKey(storage = globalThis.localStorage) { storage?.removeItem?.(GROK_KEY); }

/** Only the room size, the estimate, and the question. No photos and no other project fields. */
export function grokPayload(brief, question) {
  return {
    model: GROK_MODEL,
    messages: [
      { role: 'system', content: 'You help buy materials for one room. Use only the numbers in the user message. Be concise. Do not invent dimensions.' },
      { role: 'user', content: JSON.stringify({ room: brief?.room || null, estimate: brief?.estimate || null, question: String(question || '').trim() }) },
    ],
  };
}

export function grokBrief(est) {
  const g = est?.geometry || {};
  return {
    room: {
      lengthM: g.lengthM, widthM: g.widthM, heightM: g.heightM,
      doors: g.doors, windows: g.windows,
    },
    estimate: {
      paintGallons: est?.paint?.gallons,
      drywallSheets: est?.drywall?.sheets,
      tapeFt: est?.drywall?.tapeFt,
      screws: est?.drywall?.screws,
      mudGallons: est?.drywall?.mudGallons,
      flooringWithWasteSqFt: est?.flooring?.withWasteSqFt,
      flooringBoxes: est?.flooring?.boxes,
      trimLinearFt: est?.trim?.linearFt,
      coats: est?.paint?.coats,
      coverageSqFtPerGal: est?.paint?.coverageSqFtPerGal,
      paintCeiling: est?.paint?.ceiling,
      drywallSheet: est?.drywall?.sheet,
      drywallWaste: est?.drywall?.waste,
      flooringWaste: est?.flooring?.waste,
    },
  };
}

export async function askGrok({ key, brief, question, fetchImpl = globalThis.fetch } = {}) {
  if (!key) return { ok: false, error: 'Add your xAI key in Settings.' };
  let res;
  try {
    res = await fetchImpl(GROK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify(grokPayload(brief, question)),
    });
  } catch {
    return { ok: false, error: 'Could not reach xAI. Check the network and try again.' };
  }
  if (res.status === 401) return { ok: false, error: 'xAI rejected the key (401). Check it in Settings.' };
  if (res.status === 429) return { ok: false, error: 'xAI rate limit (429). Wait a moment and try again.' };
  if (!res.ok) return { ok: false, error: `xAI returned ${res.status}.` };
  let data;
  try { data = await res.json(); } catch { return { ok: false, error: 'xAI returned a reply that was not JSON.' }; }
  const text = data?.choices?.[0]?.message?.content || '';
  if (!text) return { ok: false, error: 'xAI returned an empty reply.' };
  return { ok: true, text };
}
