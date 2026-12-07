# Capture Popup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Добавить попап захвата на страницы статей, галереи и стилей: показ после вовлечения, мини-демо «фото → генерация → готово», deep link в генератор с предвыбранными стилем/комнатой/бюджетом.

**Architecture:** SSR-шаблоны (`articles.js`, `gallery.js`, `stylepage.js`) получают общий HTML/скрипт из `src/capturepopup.js`; React-страницы стилей используют `CapturePopup.tsx`. CSS один — `web/public/capture-popup.css`, отдаётся маршрутом `/capture-popup.css`. `GenerationPanel` читает deep link и применяет параметры один раз.

**Tech Stack:** Node 20 ESM, Express SSR, React 19 + TypeScript + Vite, CSS keyframes, Yandex Metrika + `/api/events`.

**Spec:** `docs/superpowers/specs/2026-12-07-capture-popup-design.md`

## Global Constraints

- Показываем **всем посетителям**, без проверки авторизации (решение владельца 07.12.2026).
- Показ: 50% скролла **или** 25 секунд, что раньше; кулдаун 3 дня, общий ключ `rv_capture_seen`.
- Страницы: `/articles/:slug`, `/articles`, `/gallery`, `/gallery/:room`, `/styles`, `/styles/:key`.
- Нет сбора email/телефона, нет миграций, нет новых зависимостей.
- Deep link: `room`, `style`, `tier`, `from`, `slug`; удаляем только эти параметры, остальные query и `#upload` сохраняем.
- События: `capture_popup_show`, `capture_popup_click`, `capture_popup_landing`; в Метрику и `/api/events`.
- CSS scoped под `.rv-pop-overlay`; никаких глобальных `*`-ресетов из попапа.
- Мини-демо: 7-секундный CSS-цикл, запускается только под `.rv-pop-overlay.open`; `prefers-reduced-motion` показывает финальный кадр.
- Все строки из БД экранируются в HTML и JSON (`</script>` не должен закрыть скрипт).
- Backend: ESM, 2 пробела, одинарные кавычки, точка с запятой. Frontend: strict TS, без `any`, mobile-first 390×844.
- Definition of Done: `npm test`, `npm run test:integration`, `cd web && npm run lint && npm run build`, обновлены `docs/HISTORY.md`/`docs/STATUS.md`, `npm run docs:llms`. Деплой — только после явного разрешения.

## Review Focus

- **Экранирование данных из БД.** Название стиля/комнаты или slug с `<`, `&`, `"`, `</script>` не должен ломать HTML или скрипт. Тест: Task 1, `capturePopup` escaping.
- **localStorage недоступен.** Приватный режим/заблокированное хранилище: попап работает, исключений нет, кулдаун просто не сохраняется. Проверка: Task 6, ручной прогон + `try/catch` в компоненте.
- **`prefers-reduced-motion`.** Пользователь с reduced motion видит финальный кадр демо без движения. Тест: Task 1 читает CSS и проверяет блок; ручная проверка в Task 6.
- **Кривой deep link.** Неизвестная комната/стиль, кириллица, скобки, лишние query-параметры: генератор не падает, не теряет UTM/`buy`, не применяет параметры повторно. Проверка: Task 5, ручной прогон.
- **Повторный показ и StrictMode.** Кулдаун общий для SSR и React; двойной mount в dev не открывает два попапа и не ломает `body.overflow`. Проверка: Task 6, ручной прогон.

---

### Task 1: Ядро попапа и CSS

**Files:**
- Create: `src/capturepopup.js`
- Create: `web/public/capture-popup.css`
- Test: `test/capturepopup.test.js`

**Interfaces:**
- Consumes: ничего.
- Produces:
  - `roomPossessive(roomType: string): string`
  - `capturePopupHref({ room?, style?, tier?, source?, slug?, campaign? }): string`
  - `capturePopup({ source?, slug?, style?, room?, tier?, title?, lead?, after?, afterAlt?, ctaHref?, campaign? }, { enabled? }): { html: string, script: string }`
  - env-константы `CAPTURE_POPUP_ENABLED`, `CAPTURE_POPUP_SCROLL_PCT`, `CAPTURE_POPUP_DELAY_MS`, `CAPTURE_POPUP_COOLDOWN_DAYS`

- [ ] **Step 1: Написать падающий тест**

Создать `test/capturepopup.test.js`:

```js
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
```

- [ ] **Step 2: Убедиться, что тест падает**

Run: `node --test test/capturepopup.test.js`
Expected: FAIL — `Cannot find module '../src/capturepopup.js'`.

- [ ] **Step 3: Реализовать `src/capturepopup.js`**

Экспортировать константы и функции из Interfaces. Детали:

- Env-значения читать при импорте; числа проверять (`Number.isFinite`) и падать на дефолты 50 / 25000 / 3. `CAPTURE_POPUP_ENABLED` — `true`, кроме `0/false/no`.
- `roomPossessive`: masculine set `['Санузел', 'Кабинет', 'Балкон / лоджия']`; для пустой строки, `'Другое'`, `'Другие комнаты'` вернуть `'Ваша комната'`; иначе `Ваш/Ваша` + `room.toLowerCase()`.
- `capturePopupHref`: `URLSearchParams`; добавлять `room`, `style`, `tier` (только `start|comfort|premium|atelier`), `from`, `slug`, `utm_source`, `utm_medium=popup`, `utm_campaign` (default `slug || style || room || 'hub'`); вернуть `/?${params}#upload`.
- `capturePopup` defaults: title `'Дизайн вашей комнаты'`, lead `'Загрузите фото — нейросеть покажет комнату после ремонта и оценит материалы.'`, after `'/images/room-after.webp'`, afterAlt `'Комната после AI-дизайна'`; если `ctaHref` не передан — `capturePopupHref(config)`.
- HTML: структура из дизайна — `.rv-pop-overlay#rvPop[role=dialog][aria-modal=true][aria-labelledby=rvPopTitle][hidden]` → `.rv-pop-wrap` → `.rv-pop` с `button#rvPopClose`, kicker `'Бесплатно · 30–60 секунд'`, `h2#rvPopTitle`, `.rv-demo`, `.rv-pop-lead`, `a#rvPopCta` (`'Показать на моей комнате'`), `.rv-pop-note` (`'Первый рендер бесплатно · без карты · без установки'`). Демо: шаги `01 · Фото` / `02 · Рисуем` / `03 · Готово`, `img.rv-demo-before[src=/images/room-before.webp][alt=Комната до ремонта]`, `.rv-demo-drop`, `.rv-demo-scan`, `.rv-demo-bar > i`, `.rv-demo-status` с `.t1/.t2/.t3`, `img.rv-demo-after` (динамический `after`/`afterAlt`), `.rv-demo-wipe`, `.rv-demo-stamp` (`'Готово · 60 сек'`). У картинок `loading="lazy" width="640" height="360"`, alt непустой; демо `aria-hidden="true"`.
- Скрипт: IIFE, `SCROLL_PCT`/`DELAY`/`COOLDOWN` из env, ключ `rv_capture_seen`; `seen()`/`mark()` в `try/catch`; `open()` проверяет `opened || seen() || document.hidden`, ставит `hidden=false`, в `requestAnimationFrame` добавляет `.open`, блокирует body, фокусирует CTA, шлёт `capture_popup_show`; `close()` снимает `.open`, восстанавливает overflow, `mark()`, через 200 мс `hidden=true`, возвращает фокус; Esc, клик по фону, крестик; фокус-трап по Tab; клик CTA шлёт `capture_popup_click` + `mark()`; `track()` вызывает `window.ym(114132104, 'reachGoal', name, data)` и `fetch('/api/events', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({ name, props: data }), keepalive: true })`. Конфиг для скрипта — `{ source, slug, style, room }`, сериализовать с заменой `<` на `\u003c`.
- Скрипт должен вызывать `onScroll()` один раз при инициализации (если страница уже прокручена).

- [ ] **Step 4: Создать `web/public/capture-popup.css`**

Взять CSS попапа и мини-демо с `https://idxxyg73r6o4g.kimi.page/` (классы `.rv-pop-*`, `.rv-demo-*`, keyframes `rvStep1..3`, `rvBeforeOut`, `rvDrop`, `rvScan`, `rvBarWrap`, `rvBarFill`, `rvT1..3`, `rvWipe`, `rvWipeLine`, `rvStamp`). Обязательные изменения:

- Все переменные объявить на `.rv-pop-overlay`: `--rv-bg:#f9f7f0`, `--rv-page:#ece8de`, `--rv-ink:#130f0a`, `--rv-muted:#5a554c`, `--rv-orange:#f3680f`, `--rv-rust:#a23300`, `--rv-line:#c2bdb3`, `--rv-line2:#8a847a`, `--rv-fh`, `--rv-fb`, `--rv-fm`; заменить `var(--bg)` и т.п. на `var(--rv-*)`.
- Вместо глобального `*{box-sizing;border-radius:0}` — `.rv-pop-overlay,.rv-pop-overlay *,.rv-pop-overlay *::before,.rv-pop-overlay *::after{box-sizing:border-box;border-radius:0}`.
- Добавить `.rv-pop-overlay[hidden]{display:none}`.
- Сохранить 7s-цикл и `animation` только под `.rv-pop-overlay.open`.
- В `prefers-reduced-motion`: отключить анимации, показать `.rv-demo-after` без клипа, `.rv-demo-status .t3`, `.rv-demo-steps .s3` и `.rv-demo-stamp`; скрыть `.rv-demo-drop/.rv-demo-scan/.rv-demo-bar/.rv-demo-wipe`.
- Не переносить правила страницы (`h1`, `header`, `main`, `footer`, `.grid`, `.cta`) — только попап и демо.

- [ ] **Step 5: Прогнать тесты**

Run: `node --test test/capturepopup.test.js`
Expected: PASS.

- [ ] **Step 6: Коммит**

```bash
git add src/capturepopup.js web/public/capture-popup.css test/capturepopup.test.js
git commit -m "feat: add capture popup core and styles"
```

---

### Task 2: Статьи + маршрут CSS

**Files:**
- Modify: `src/server.js` (маршрут `/capture-popup.css`)
- Modify: `src/articles.js` (`articlePage`, `hubPage`)
- Test: `test/articles.test.js`
- Test: `test/integration/capturepopup.test.js`

**Interfaces:**
- Consumes: `capturePopup`, `capturePopupHref`, `roomPossessive` из Task 1; `web/public/capture-popup.css`.
- Produces: попап на `articlePage`/`hubPage`; публичный `/capture-popup.css` с `text/css` и кэшем.

- [ ] **Step 1: Добавить падающие тесты**

В `test/articles.test.js` добавить `tier: 'comfort'` в базовый `makeArticle` и тесты:

```js
test('articles: articlePage includes contextual capture popup with deep link', () => {
  const html = articlePage(makeArticle());
  assert.match(html, /<link rel="stylesheet" href="\/capture-popup\.css">/);
  assert.match(html, /id="rvPop"/);
  assert.match(html, /Ваша спальня в стиле «Скандинавский»/);
  const cta = html.match(/id="rvPopCta" href="([^"]+)"/);
  assert.ok(cta, 'ожидался CTA попапа');
  const url = new URL(cta[1].replace(/&amp;/g, '&'), 'https://www.remontvision.ru');
  assert.equal(url.searchParams.get('room'), 'Спальня');
  assert.equal(url.searchParams.get('style'), 'Скандинавский');
  assert.equal(url.searchParams.get('tier'), 'comfort');
  assert.equal(url.searchParams.get('from'), 'article');
  assert.equal(url.hash, '#upload');
  assert.match(html, /rv-demo-stamp/);
});

test('articles: hubPage includes generic capture popup', () => {
  const html = hubPage([
    { slug: 's', title: 'Тестовая', status: 'published', style: 'Лофт', room_type: 'Гостиная', cover_path: 'covers/s.png' },
  ]);
  const cta = html.match(/id="rvPopCta" href="([^"]+)"/);
  assert.ok(cta);
  const url = new URL(cta[1].replace(/&amp;/g, '&'), 'https://www.remontvision.ru');
  assert.equal(url.searchParams.get('from'), 'articles_hub');
  assert.equal(url.searchParams.get('style'), null);
  assert.equal(url.searchParams.get('room'), null);
});
```

Создать `test/integration/capturepopup.test.js`:

```js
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
```

- [ ] **Step 2: Убедиться, что тесты падают**

Run: `node --test test/articles.test.js`
Expected: FAIL — нет `id="rvPop"` / ссылки на CSS.

- [ ] **Step 3: Добавить маршрут CSS в `src/server.js`**

После статических маршрутов `web-assets` (до `sessionUser`/SPA):

```js
app.get('/capture-popup.css', (_req, res) => {
  const dist = path.join(WEB_DIST, 'capture-popup.css');
  const src = path.join(process.cwd(), 'web', 'public', 'capture-popup.css');
  res.set('Cache-Control', 'public, max-age=3600');
  res.type('css').sendFile(fs.existsSync(dist) ? dist : src);
});
```

`fs` и `path` уже импортированы; `WEB_DIST` объявлен ниже — перенести маршрут после объявления `WEB_DIST` или объявить константу раньше. Проверить, что маршрут стоит до SPA-fallback.

- [ ] **Step 4: Подключить попап в `articlePage` и `hubPage`**

Импорт сверху:

```js
import { capturePopup, capturePopupHref, roomPossessive } from './capturepopup.js';
```

В `articlePage`:

- `roomLabel` — `String(article.room_type || '').replace(/\s*\([^)]*\)\s*$/, '').trim()`.
- `popupTitle`: style+room → `${roomPossessive(roomLabel)} в стиле «${article.style}»`; только style → `Ваш интерьер в стиле «${article.style}»`; только room → `${roomPossessive(roomLabel)} после ремонта`; иначе дефолт.
- `popupLead`: style+room → текст из дизайна («Стиль и бюджет из статьи уже выбраны…»); только style → «Стиль уже выбран…»; иначе дефолт.
- `popup = capturePopup({ source:'article', slug:article.slug, style:article.style, room:article.room_type, tier:article.tier, title:popupTitle, lead:popupLead, after:cover || '/images/room-after.webp', afterAlt: article.style ? `Интерьер в стиле «${article.style}»` : 'Комната после AI-дизайна', campaign:article.slug })`. `tier` уже входит в контракт `capturePopup` из Task 1 — просто передать его.
- В `<head>` добавить `<link rel="stylesheet" href="/capture-popup.css">`.
- `${popup.html}` — перед `${METRIKA_COUNTER}`; `${popup.script}` — после `${METRIKA_COUNTER}` (Метрика уже объявила `ym`), до `${GTM_SNIPPET}`.

В `hubPage`:

- `popup = capturePopup({ source:'articles_hub', title:'Дизайн вашей комнаты', after: coverUrl(published[0]?.cover_path) || '/images/room-after.webp', afterAlt:'Пример дизайна интерьера', campaign:'hub' })`.
- Тот же `<link>`, `${popup.html}`, `${popup.script}`.

- [ ] **Step 5: Прогнать тесты**

Run: `node --test test/articles.test.js test/capturepopup.test.js`
Expected: PASS.

Run: `npm run test:integration -- --test-name-pattern "capture popup css"` (или весь `npm run test:integration`)
Expected: PASS.

- [ ] **Step 6: Коммит**

```bash
git add src/server.js src/articles.js test/articles.test.js test/integration/capturepopup.test.js
git commit -m "feat: add capture popup to articles"
```

---

### Task 3: Галерея

**Files:**
- Modify: `src/gallery.js`
- Test: `test/gallery.test.js`

**Interfaces:**
- Consumes: `capturePopup`, `capturePopupHref`, `roomPossessive` из Task 1; `roomSeo` уже импортирован.
- Produces: попап на `/gallery` и `/gallery/:room`; deep link с комнатой для раздела.

- [ ] **Step 1: Добавить падающие тесты**

В `test/gallery.test.js`:

```js
test('gallery: room page adds contextual capture popup with room deep link', () => {
  const html = galleryPage(ITEMS, { room: 'Кухня', roomSlug: 'kuhnya', page: 1, total: 78, rooms: ROOMS });
  assert.match(html, /<link rel="stylesheet" href="\/capture-popup\.css">/);
  assert.match(html, /Ваша кухня после ремонта/);
  const cta = html.match(/id="rvPopCta" href="([^"]+)"/);
  assert.ok(cta);
  const url = new URL(cta[1].replace(/&amp;/g, '&'), 'https://www.remontvision.ru');
  assert.equal(url.searchParams.get('room'), 'Кухня');
  assert.equal(url.searchParams.get('from'), 'gallery_room');
});

test('gallery: index gets generic popup, empty room falls back to room-after', () => {
  const index = galleryPage(ITEMS, { page: 1, total: 80, rooms: ROOMS });
  const cta = index.match(/id="rvPopCta" href="([^"]+)"/);
  const url = new URL(cta[1].replace(/&amp;/g, '&'), 'https://www.remontvision.ru');
  assert.equal(url.searchParams.get('from'), 'gallery');
  assert.equal(url.searchParams.get('room'), null);
  const empty = galleryPage([], { room: 'Гостиная (зал)', roomSlug: 'gostinaya-zal', page: 1, total: 0, rooms: [] });
  assert.match(empty, /Ваша гостиная после ремонта/);
  assert.match(empty, /src="\/images\/room-after\.webp"/);
});
```

- [ ] **Step 2: Убедиться, что тесты падают**

Run: `node --test test/gallery.test.js`
Expected: FAIL — нет попапа.

- [ ] **Step 3: Подключить попап в `galleryPage`**

Импорт:

```js
import { capturePopup, capturePopupHref, roomPossessive } from './capturepopup.js';
```

- `roomTitle = room ? roomSeo(room).title : ''`.
- `after = items[0]?.id ? '/gallery/img/' + encodeURIComponent(items[0].id) : '/images/room-after.webp'`.
- `popupTitle`: room → `${roomPossessive(roomTitle)} после ремонта`; иначе `'Дизайн вашей комнаты'`.
- `popupLead`: room → `'Сохраним планировку, окна и двери — вы увидите, как комната преобразится, и получите разбор материалов.'`; иначе дефолт.
- `afterAlt`: room → `'Пример дизайна: ' + roomTitle`; иначе `'Пример дизайна интерьера'`.
- `popup = capturePopup({ source: room ? 'gallery_room' : 'gallery', room, title: popupTitle, lead: popupLead, after, afterAlt, campaign: roomSlug || 'all' })`.
- `<link rel="stylesheet" href="/capture-popup.css">` в `<head>`; `${popup.html}` перед `${METRIKA_COUNTER}`; `${popup.script}` после `${METRIKA_COUNTER}`.

- [ ] **Step 4: Прогнать тесты**

Run: `node --test test/gallery.test.js`
Expected: PASS.

- [ ] **Step 5: Коммит**

```bash
git add src/gallery.js test/gallery.test.js
git commit -m "feat: add capture popup to gallery"
```

---

### Task 4: Страницы стилей (SSR)

**Files:**
- Modify: `src/stylepage.js` (`stylesHubPage`, `stylePage`)
- Test: `test/stylepage.test.js`

**Interfaces:**
- Consumes: `capturePopup`, `capturePopupHref` из Task 1.
- Produces: попап нахабе и карточке стиля; deep link со стилем.

- [ ] **Step 1: Добавить падающие тесты и починить счётчик lazy**

В `test/stylepage.test.js`:

```js
test('stylepage: detail page adds contextual capture popup', () => {
  const cards = STYLE_SEO.map(s => buildStyleCard(row(s.key, { description: 'лид' })));
  const card = cards.find(c => c.key === 'scandinavian');
  const html = stylePage(card, { allCards: cards });
  assert.match(html, /<link rel="stylesheet" href="\/capture-popup\.css">/);
  assert.match(html, /Ваш интерьер в стиле «Скандинавский»/);
  const cta = html.match(/id="rvPopCta" href="([^"]+)"/);
  assert.ok(cta);
  const url = new URL(cta[1].replace(/&amp;/g, '&'), 'https://www.remontvision.ru');
  assert.equal(url.searchParams.get('style'), 'Скандинавский');
  assert.equal(url.searchParams.get('from'), 'style');
});

test('stylepage: hub adds generic capture popup', () => {
  const cards = STYLE_SEO.map(s => buildStyleCard(row(s.key, { description: 'лид' })));
  const html = stylesHubPage(cards);
  const cta = html.match(/id="rvPopCta" href="([^"]+)"/);
  const url = new URL(cta[1].replace(/&amp;/g, '&'), 'https://www.remontvision.ru');
  assert.equal(url.searchParams.get('from'), 'styles_hub');
  assert.equal(url.searchParams.get('style'), null);
});
```

Заменить тест «hub loads only the first 6 cards eagerly»: считать `loading` только внутри `<a class="card">...</a>`, чтобы попап-картинки не попадали в счётчик:

```js
const cardsHtml = html.match(/<a class="card"[\s\S]*?<\/a>/g) || [];
const eager = cardsHtml.filter(c => c.includes('loading="eager"')).length;
const lazy = cardsHtml.filter(c => c.includes('loading="lazy"')).length;
assert.equal(eager, 6);
assert.equal(lazy, 26);
```

- [ ] **Step 2: Убедиться, что тесты падают**

Run: `node --test test/stylepage.test.js`
Expected: FAIL — нет попапа; счётчик lazy изменится после добавления картинок.

- [ ] **Step 3: Подключить попап**

Импорт:

```js
import { capturePopup, capturePopupHref } from './capturepopup.js';
```

`stylesHubPage`:
- `popup = capturePopup({ source:'styles_hub', title:'Дизайн вашей комнаты', after: cards[0]?.cover_url || '/images/room-after.webp', afterAlt:'Пример дизайна интерьера', campaign:'hub' })`.
- `<link rel="stylesheet" href="/capture-popup.css">` в `<head>`; `${popup.html}` перед `${METRIKA_COUNTER}`; `${popup.script}` после `${METRIKA_COUNTER}`.

`stylePage`:
- `popup = capturePopup({ source:'style', style:card.name, title:`Ваш интерьер в стиле «${card.name}»`, lead:'Стиль уже выбран. Останется одно — фото вашей комнаты: нейросеть покажет её после ремонта и оценит материалы.', after: card.cover_url || '/images/room-after.webp', afterAlt:`Интерьер в стиле «${card.name}»`, campaign:card.key })`.
- Те же три вставки.

- [ ] **Step 4: Прогнать тесты**

Run: `node --test test/stylepage.test.js test/stylecontent.test.js`
Expected: PASS.

- [ ] **Step 5: Коммит**

```bash
git add src/stylepage.js test/stylepage.test.js
git commit -m "feat: add capture popup to style pages"
```

---

### Task 5: Deep link в генераторе

**Files:**
- Modify: `web/src/components/GenerationPanel.tsx`

**Interfaces:**
- Consumes: URL `?room=&style=&tier=&from=&slug=#upload` из Tasks 2–4.
- Produces: предвыбор комнаты/стиля/бюджета; очистка только своих параметров; `capture_popup_landing`.

- [ ] **Step 1: Добавить состояние загрузки списков**

В `GenerationPanel`:

```ts
const [stylePresetsLoaded, setStylePresetsLoaded] = useState(false)
const [roomTypesLoaded, setRoomTypesLoaded] = useState(false)
```

В fetch `/api/styles` и `/api/room-types` добавить `.finally(() => setStylePresetsLoaded(true))` / `.finally(() => setRoomTypesLoaded(true))`.

- [ ] **Step 2: Добавить ref и эффекты deep link**

Рядом с другими ref:

```ts
const deepLinkRoomRef = useRef<string | null>(null)
const deepLinkParamsRef = useRef<{ room: string; style: string; tier: string; from: string; slug: string } | null>(null)
```

Первый эффект — прочитать параметры один раз:

```ts
useEffect(() => {
  if (inline || initialRoomId || deepLinkParamsRef.current) return
  const sp = new URLSearchParams(window.location.search)
  const params = {
    room: sp.get('room') || '',
    style: sp.get('style') || '',
    tier: sp.get('tier') || '',
    from: sp.get('from') || '',
    slug: sp.get('slug') || '',
  }
  if (!params.room && !params.style && !params.tier) return
  deepLinkParamsRef.current = params
}, [inline, initialRoomId])
```

Второй — применить, когда оба списка загрузились, и почистить URL:

```ts
useEffect(() => {
  const params = deepLinkParamsRef.current
  if (!params || !roomTypesLoaded || !stylePresetsLoaded) return
  if (params.room && roomTypes.includes(params.room)) {
    setRoomType(params.room)
    deepLinkRoomRef.current = params.room
  }
  if (params.style && stylePresets.some(p => p.name === params.style)) {
    setStylePicks(prev => prev.some(p => p.style === params.style) ? prev : [...prev, { style: params.style, concepts: [] }])
  }
  if (['start', 'comfort', 'premium', 'atelier'].includes(params.tier)) setPriceTier(params.tier)
  if (params.from) goal('capture_popup_landing', {
    source: params.from,
    style: params.style || undefined,
    room_type: params.room || undefined,
    slug: params.slug || undefined,
  })
  const next = new URLSearchParams(window.location.search)
  ;['room', 'style', 'tier', 'from', 'slug'].forEach(key => next.delete(key))
  const qs = next.toString()
  window.history.replaceState({}, '', window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash)
  deepLinkParamsRef.current = null
}, [roomTypesLoaded, stylePresetsLoaded, roomTypes, stylePresets])
```

- [ ] **Step 3: Сохранить комнату при первом фото**

В `acceptPhoto` заменить `setRoomType(null)` на:

```ts
setRoomType(deepLinkRoomRef.current)
deepLinkRoomRef.current = null
```

Комментарий: «Обычно новое фото — новый контекст; после deep link комнату уже выбрали кликом по CTA».

- [ ] **Step 4: Проверить сборку**

Run: `cd web && npm run lint && npm run build`
Expected: зелёно.

- [ ] **Step 5: Ручная проверка**

Собрать и запустить приложение; открыть:

`/?room=Спальня&style=Скандинавский&tier=comfort&from=article&slug=test&utm_source=test&buy=1#upload`

Проверить:
- после загрузки панели комната «Спальня», стиль «Скандинавский», бюджет «comfort»;
- в URL остались `utm_source=test`, `buy=1`, `#upload`, а `room/style/tier/from/slug` исчезли;
- в `/api/events` появилось `capture_popup_landing`;
- после загрузки фото комната не сбросилась;
- `?style=Неизвестный` не падает и не оставляет мусор в URL.

- [ ] **Step 6: Коммит**

```bash
git add web/src/components/GenerationPanel.tsx
git commit -m "feat: support capture popup deep links in generator"
```

---

### Task 6: React-попап на страницах стилей

**Files:**
- Create: `web/src/components/CapturePopup.tsx`
- Modify: `web/src/pages/Styles.tsx`
- Modify: `web/src/pages/StyleDetail.tsx`
- Modify: `web/index.html` (ссылка на CSS)

**Interfaces:**
- Consumes: CSS `/capture-popup.css`; контракт deep link из Task 5; `goal()` из `web/src/lib/analytics.ts`.
- Produces: `CapturePopup` с props:

```ts
type CapturePopupProps = {
  source: string
  title: string
  lead: string
  after: string
  afterAlt: string
  styleName?: string
  room?: string
  slug?: string
  campaign?: string
}
```

- [ ] **Step 1: Подключить CSS в `web/index.html`**

В `<head>` после `kit-fonts.css`:

```html
<link rel="stylesheet" href="/capture-popup.css" />
```

- [ ] **Step 2: Создать `CapturePopup.tsx`**

Требования:

- Константы `SCROLL_PCT=50`, `DELAY_MS=25_000`, `COOLDOWN_MS=3*86_400_000`, `KEY='rv_capture_seen'`; `seen()`/`mark()` в `try/catch`.
- `href` собирать через `URLSearchParams`: `room`, `style`, `from=source`, `slug`, `utm_source`, `utm_medium=popup`, `utm_campaign` (default `slug || styleName || room || 'hub'`), вернуть `/?...&#upload`.
- `useEffect` на mount: если `seen()` — выйти; таймер + scroll-listener; `onScroll()` вызвать сразу; cleanup снимает таймер и listener. Открывать только если `!document.hidden`.
- `open`: сохранить `document.activeElement`, `setMounted(true)`, `requestAnimationFrame(() => setOpen(true))`, `document.body.style.overflow='hidden'`, `goal('capture_popup_show', { source, slug, style: styleName, room })`, фокус на CTA.
- `close`: `setOpen(false)`, восстановить предыдущий `overflow`, `mark()`, через 200 мс `setMounted(false)`, вернуть фокус; на unmount тоже восстановить overflow.
- Esc, клик по фону, крестик; фокус-трап по Tab внутри `.rv-pop-overlay`.
- Разметка — те же классы/структура, что в SSR: `.rv-pop-overlay` (добавлять `.open`), `.rv-pop`, `.rv-demo` (то же демо, `aria-hidden="true"`, lazy-картинки, непустые alt), kicker, `h2` с `useId()` для `aria-labelledby`, lead, CTA, note.
- Клик CTA: `if (styleName) localStorage.setItem('rv_prefill_style', styleName)`; `goal('capture_popup_click', ...)`; `mark()`; не отменять переход.
- Никаких `any`.

- [ ] **Step 3: Подключить на `/styles`**

В `Styles.tsx` импортировать компонент и отрендерить после контента, когда `!loading`:

```tsx
<CapturePopup
  source="styles_hub"
  title="Дизайн вашей комнаты"
  lead="Загрузите фото — нейросеть покажет комнату после ремонта и оценит материалы."
  after={styles[0]?.image_url || '/images/room-after.webp'}
  afterAlt="Пример дизайна интерьера"
  campaign="hub"
/>
```

- [ ] **Step 4: Подключить на `/styles/:key`**

В `StyleDetail.tsx` после проверки `style`:

```tsx
<CapturePopup
  source="style"
  title={`Ваш интерьер в стиле «${style.name}»`}
  lead="Стиль уже выбран. Останется одно — фото вашей комнаты: нейросеть покажет её после ремонта и оценит материалы."
  after={style.image_url || '/images/room-after.webp'}
  afterAlt={`Интерьер в стиле «${style.name}»`}
  styleName={style.name}
  campaign={style.key}
/>
```

- [ ] **Step 5: Проверить lint и build**

Run: `cd web && npm run lint && npm run build`
Expected: зелёно.

- [ ] **Step 6: Ручная проверка**

- Прямой заход на `/styles/:key` (SSR) — попап с контекстным стилем.
- Клиентский переход на `/styles` (например, ссылка «Больше стилей» в генераторе) — React-попап с нейтральным заголовком.
- Повторный заход в течение 3 дней — попапа нет.
- Esc/фон/крестик; фокус возвращается; `body` не остаётся заблокированным.
- Reduced motion — финальный кадр демо без анимации.
- Приватный режим (localStorage заблокирован) — исключений нет.

- [ ] **Step 7: Коммит**

```bash
git add web/index.html web/src/components/CapturePopup.tsx web/src/pages/Styles.tsx web/src/pages/StyleDetail.tsx
git commit -m "feat: add capture popup React component"
```

---

### Task 7: Документация, env и полная проверка

**Files:**
- Modify: `.env.example`
- Modify: `docs/HISTORY.md`
- Modify: `docs/STATUS.md`
- Generated: `llms-full.txt` (через `npm run docs:llms`)

- [ ] **Step 1: Добавить env-переменные**

В `.env.example` рядом с feature-флагами:

```bash
# Попап захвата на статьях, в галерее и стилях.
# CAPTURE_POPUP_ENABLED=true
# CAPTURE_POPUP_SCROLL_PCT=50
# CAPTURE_POPUP_DELAY_MS=25000
# CAPTURE_POPUP_COOLDOWN_DAYS=3
```

- [ ] **Step 2: Обновить `docs/HISTORY.md`**

Добавить секцию сверху (после строки с датой):

```markdown
## 2026-12-07 — попап захвата на статьях, в галерее и стилях

- Показ: 50% скролла или 25 с, кулдаун 3 дня (`rv_capture_seen`), всем посетителям.
- `src/capturepopup.js` + `web/public/capture-popup.css`: SSR-статьи/галерея/стили, React-компонент `CapturePopup.tsx` на `/styles` и `/styles/:key`.
- Мини-демо «Фото → Генерация → Готово»: 7-секундный CSS-цикл, запускается при открытии, reduced motion — финальный кадр.
- Deep link `?room=&style=&tier=&from=&slug=#upload`: `GenerationPanel` применяет параметры, чистит только свои, сохраняет UTM/`buy`.
- События `capture_popup_show`, `capture_popup_click`, `capture_popup_landing` — Метрика + `/api/events`.
- Env: `CAPTURE_POPUP_ENABLED`, `CAPTURE_POPUP_SCROLL_PCT`, `CAPTURE_POPUP_DELAY_MS`, `CAPTURE_POPUP_COOLDOWN_DAYS`.
```

- [ ] **Step 3: Обновить `docs/STATUS.md`**

Добавить `### 2026-12-07` в начало раздела «Сделано за последние изменения» и обновить дату в шапке на 2026-12-07:

```markdown
### 2026-12-07
- **Попап захвата** на статьях, в галерее и стилях: 50% скролла/25 с, кулдаун 3 дня, контекстный deep link в генератор, события `capture_popup_*`. В прод не задеплоено.
```

- [ ] **Step 4: Пересобрать llms**

Run: `npm run docs:llms`
Expected: `llms-full.txt` обновлён без ошибок.

- [ ] **Step 5: Полная проверка**

Run:
```bash
npm test
npm run test:integration
cd web && npm run lint && npm run build
```
Expected: все зелёные.

- [ ] **Step 6: Коммит**

```bash
git add .env.example docs/HISTORY.md docs/STATUS.md llms-full.txt
git commit -m "docs: document capture popup"
```

---

## Self-Review

- **Spec coverage:** страницы/хабы, триггер, кулдаун, deep link, аналитика, a11y, reduced motion, CSS, тесты, docs — покрыты Tasks 1–7.
- **Типы:** `capturePopup` возвращает `{ html, script }`; `capturePopupHref` принимает `{ room, style, tier, source, slug, campaign }`; React props совпадают с вызовами в `Styles.tsx`/`StyleDetail.tsx`; deep link `from` совпадает с source.
- **Риски:** CSS-маршрут должен стоять до SPA-fallback; deep link не должен чистить URL до загрузки `/api/styles` и `/api/room-types`; тест lazy-картинок в стилях должен считать только `.card`.
- **Деплой:** не входит; после зелёных проверок ждать явного разрешения.
