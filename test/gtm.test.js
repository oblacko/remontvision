import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GTM_ID, GTM_SNIPPET } from '../src/gtm.js';

test('gtm snippet loads container by id', () => {
  assert.equal(GTM_ID, 'GTM-N9MXD3RX');
  assert.match(GTM_SNIPPET, /async src="https:\/\/www\.googletagmanager\.com\/gtm\.js\?id=GTM-N9MXD3RX"/);
});

test('gtm snippet initializes dataLayer and gtag', () => {
  assert.match(GTM_SNIPPET, /window\.dataLayer = window\.dataLayer \|\| \[\]/);
  assert.match(GTM_SNIPPET, /function gtag\(\)\{dataLayer\.push\(arguments\);\}/);
  assert.match(GTM_SNIPPET, /gtag\('js', new Date\(\)\)/);
});
