import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { APP_VERSION } from '../js/version.js';

test('the stylesheet keeps the phone tokens and motion guard', () => {
  const css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
  assert.equal(APP_VERSION, '0.2.23');
  assert.match(css, /\.tabbar/);
  for (const token of ['--bg:', '--acc:', '--r:', '--sh2:', 'tabular-nums', 'env(safe-area-inset-top)', 'backdrop-filter', 'prefers-reduced-motion']) {
    assert.match(css, new RegExp(token.replace(/[()]/g, '\\$&')));
  }
  assert.match(css, /-apple-system/);
  assert.match(css, /\.conn\.connected/);
  assert.match(css, /@keyframes liveflash/);
});
