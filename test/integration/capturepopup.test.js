import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestApp, closeTestApp } from '../support/app.js';

after(closeTestApp);

test('capture popup css is served with a cache header', async () => {
  const app = await createTestApp();
  const res = await fetch(`${app.url}/capture-popup.css`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /text\/css/);
  assert.match(res.headers.get('cache-control') || '', /max-age=3600/);
  assert.match(await res.text(), /@keyframes rvScan/);
});
