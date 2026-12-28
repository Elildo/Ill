import test from 'node:test';
import assert from 'node:assert/strict';

import {
  bytesToBase64Pure,
  checkStorageAvailable,
  createSafeAbortController,
  getDiagnosticsReport,
  getWebViewCapabilities,
  getWebViewEnvironment,
  probeWebGpuAdapterSafe,
  recordDiagnosticEvent,
  safeReleasePointerCapture,
  safeSetPointerCapture,
  setElementChildren,
} from './WebViewCompatibility.js';
import {
  compressSvgToSvgzBytes,
  decompressSvgzBuffer,
} from '../import/svgXmlStore.js';

test('WebViewCompatibility reports environment, capabilities, and diagnostics cleanly', async () => {
  const env = getWebViewEnvironment();
  assert.equal(typeof env.isAndroid, 'boolean');
  assert.equal(typeof env.isWebView, 'boolean');
  assert.equal(typeof env.isMobile, 'boolean');

  const caps = getWebViewCapabilities();
  assert.equal(typeof caps.webgl2.available, 'boolean');
  assert.equal(typeof caps.indexedDB, 'boolean');
  assert.equal(typeof caps.localStorage, 'boolean');

  const ls = checkStorageAvailable('localStorage');
  assert.equal(typeof ls.available, 'boolean');

  const gpu = await probeWebGpuAdapterSafe();
  assert.equal(gpu.probed, true);
  assert.equal(typeof gpu.available, 'boolean');

  recordDiagnosticEvent('info', 'Teste diagnostico');
  const report = getDiagnosticsReport();
  assert.ok(report.timestamp);
  assert.ok(report.events.some((e) => e.message === 'Teste diagnostico'));
});

test('WebViewCompatibility helpers work without browser-only APIs', () => {
  const flakyEl = {
    setPointerCapture() { throw new Error('boom'); },
    hasPointerCapture() { return false; },
    releasePointerCapture() { throw new Error('boom'); },
  };
  assert.doesNotThrow(() => safeSetPointerCapture(flakyEl, 1));
  assert.doesNotThrow(() => safeReleasePointerCapture(flakyEl, 1));

  const children = ['stale'];
  const parent = {
    get firstChild() { return children[0] ?? null; },
    removeChild() { children.shift(); },
    appendChild(n) { children.push(n); },
  };
  const nodeA = { tag: 'div' };
  const nodeB = { tag: 'span' };
  setElementChildren(parent, nodeA, null, false, nodeB);
  assert.deepEqual(children, [nodeA, nodeB]);

  const ac = createSafeAbortController();
  let aborted = false;
  ac.signal.addEventListener('abort', () => { aborted = true; });
  ac.abort();
  assert.equal(ac.signal.aborted, true);
  assert.equal(aborted, true);

  assert.equal(bytesToBase64Pure(new Uint8Array([72, 101, 108, 108, 111])), 'SGVsbG8=');
});

test('svgXmlStore SVGZ roundtrip works via pure-JS fflate even without CompressionStream/DecompressionStream', async () => {
  const origCS = globalThis.CompressionStream;
  const origDS = globalThis.DecompressionStream;
  globalThis.CompressionStream = undefined;
  globalThis.DecompressionStream = undefined;
  try {
    const sampleSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="#2563eb"/></svg>';
    const compressed = await compressSvgToSvgzBytes(sampleSvg);
    assert.ok(compressed instanceof Uint8Array);
    assert.equal(compressed[0], 0x1f);
    assert.equal(compressed[1], 0x8b);
    const out = await decompressSvgzBuffer(compressed);
    assert.equal(out.wasGzipped, true);
    assert.equal(out.svgText, sampleSvg);
  } finally {
    globalThis.CompressionStream = origCS;
    globalThis.DecompressionStream = origDS;
  }
});
