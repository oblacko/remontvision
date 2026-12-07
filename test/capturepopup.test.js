import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { roomPossessive, capturePopupHref, capturePopup } from '../src/capturepopup.js';

test('capturepopup: roomPossessive handles gender and generic rooms', () => {
  assert.equal(roomPossessive('Спальня'), 'Ваша спальня');
  assert.equal(roomPossessive('Санузел'), 'Ваш санузел');
  assert.equal(roomPossessive('Гостиная (зал)'), 'Ваша гостиная (зал)');
  assert.equal(roomPossessive('Другое'), 'Ваша комната');
  assert.equal(roomPossessive('Другие комнаты'), 'Ваша комната');
  assert.equal(roomPossessive(''), 'Ваша комната');
});

test('capturepopup: href carries context, UTM and upload hash', () => {
  const href = capturePopupHref({
    room: 'Спальня', style: 'Скандинавский', tier: 'comfort',
    source: 'article', slug: 'skandi-spalnya', campaign: 'skandi-spalnya',
  });
  const url = new URL(href, 'https://www.remontvision.ru');
  assert.equal(url.pathname, '/');
  assert.equal(url.hash, '#upload');
  assert.equal(url.searchParams.get('room'), 'Спальня');
  assert.equal(url.searchParams.get('style'), 'Скандинавский');
  assert.equal(url.searchParams.get('tier'), 'comfort');
  assert.equal(url.searchParams.get('from'), 'article');
  assert.equal(url.searchParams.get('slug'), 'skandi-spalnya');
  assert.equal(url.searchParams.get('open'), '1');
  assert.equal(url.searchParams.get('utm_source'), 'article');
  assert.equal(url.searchParams.get('utm_medium'), 'popup');
  assert.equal(url.searchParams.get('utm_campaign'), 'skandi-spalnya');
  assert.equal(capturePopupHref({ tier: 'vip' }).includes('tier='), false);
});

test('capturepopup: html and script escape data and include the demo', () => {
  const popup = capturePopup({
    source: 'article', slug: 's', style: 'Стиль', room: 'Спальня',
    title: '<script>alert(1)</script>', lead: 'a & b',
    after: '/covers/x.webp', afterAlt: 'после',
  });
  assert.match(popup.html, /id="rvPop"/);
  assert.match(popup.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.ok(!popup.html.includes('<script>alert(1)</script>'));
  assert.match(popup.html, /a &amp; b/);
  assert.match(popup.html, /rv-demo-scan/);
  assert.match(popup.script, /capture_popup_show/);
  assert.match(popup.script, /capture_popup_click/);
  assert.match(popup.script, /rv_capture_seen/);
  assert.match(popup.script, /\/api\/events/);
  assert.match(popup.script, /"source":"article"/);
});

test('capturepopup: disabled returns empty markup', () => {
  assert.deepEqual(capturePopup({ source: 'article' }, { enabled: false }), { html: '', script: '' });
});

test('capturepopup: css contains the 7s demo and reduced-motion fallback', () => {
  const css = fs.readFileSync(new URL('../web/public/capture-popup.css', import.meta.url), 'utf8');
  assert.match(css, /@keyframes rvScan/);
  assert.match(css, /@keyframes rvWipe/);
  assert.match(css, /@keyframes rvStamp/);
  assert.match(css, /\.rv-pop-overlay\.open \.rv-demo/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /\.rv-pop-overlay\[hidden\][^{]*\{[^}]*display:\s*none/);
});
