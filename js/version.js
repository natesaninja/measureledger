/** Single source for the app version. The service worker cache name is derived from this. */
export const APP_VERSION = '0.2.18';
export const CACHE_NAME = `measureledger-v${APP_VERSION}`;
export const appVersionLabel = (version = APP_VERSION) => `MeasureLedger v${version}`;

/** If a previously installed cache is not this version, the page should ask for a reload. */
export function updateHint(appVersion, cacheNames) {
  const current = `measureledger-v${appVersion}`;
  const stale = (cacheNames || []).filter(k => /^measureledger-v\d+\.\d+\.\d+$/.test(k) && k !== current);
  if (!stale.length) return '';
  const vers = stale.map(k => k.slice('measureledger-v'.length)).join(', ');
  return `Update available (cached v${vers}). Reload to use v${appVersion}.`;
}
