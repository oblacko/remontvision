> **Chronological changelog.** Current state is in README/llms.txt; early sections may be outdated.

# История работ (что сделано)

Дата обновления: 2026-12-11. Статус: приложение работает локально и на VPS, автодеплой настроен; прод — `main`, деплой 2026-11-14, smoke PASS.

## 2026-12-11 — отдельная политика для Pinterest

- Добавлена страница `/privacy/pinterest` (EN) для Pinterest API: какие данные получаем, как используем, сроки хранения, отзыв доступа и удаление данных.
- Контакт для запросов на удаление и связи: `support@remontvision.ru`; effective date — 11 декабря 2026.

## 2026-12-07 — карусель стилей в генераторе

- Выбор стиля в генераторе — горизонтальная карусель с прокруткой; в ней все 32 стиля, а не только 10 featured.
- Кнопка «Больше стилей» и подпись «Полная библиотека: 32 стиля с примерами» убраны.
- При входе с предвыбранным стилем карусель автоматически прокручивается к его карточке.

## 2026-12-07 — нормальные названия стилей

- `display_name` = `name` в `src/designdata.js` и БД (миграция `071_styles_normal_display_names.sql`).
- UI (`/styles`, карточка стиля, слайдер на главной, плитки генератора) показывает `name`: «Современный», «Лофт», «Скандинавский» и т.д.; продающие названия вроде «Миланская нежность» убраны.
- Тест `designdata` обновлён; миграция применяется при старте контейнера.

## 2026-12-07 — попап захвата на статьях, в галерее и стилях

- Показ: 50% скролла или 25 с, один раз при каждом открытии страницы (кулдаун 0, `CAPTURE_POPUP_COOLDOWN_DAYS`), всем посетителям. CTA сразу открывает генератор (`open=1`), стиль/комната/бюджет подставляются deep-link'ом.
- `src/capturepopup.js` + `web/public/capture-popup.css`: SSR-статьи/галерея/стили, React-компонент `CapturePopup.tsx` на `/styles` и `/styles/:key`.
- Мини-демо «Фото → Генерация → Готово»: 7-секундный CSS-цикл, запускается при открытии, reduced motion — финальный кадр.
- Deep link `?room=&style=&tier=&from=&slug=#upload`: `GenerationPanel` применяет параметры, чистит только свои, сохраняет UTM/`buy`.
- События `capture_popup_show`, `capture_popup_click`, `capture_popup_landing` — Метрика + `/api/events`.
- Env: `CAPTURE_POPUP_ENABLED`, `CAPTURE_POPUP_SCROLL_PCT`, `CAPTURE_POPUP_DELAY_MS`, `CAPTURE_POPUP_COOLDOWN_DAYS`.

## 2026-12-04 — вход через VK ID (OAuth 2.1 + PKCE)

Четвёртый способ входа рядом с e-mail OTP, Яндексом и Telegram — VK ID по актуальной документации VK (`id.vk.ru`). Ветка `vk-auth`.

- **Как устроен:** фронт (`web/src/components/VkLoginButton.tsx`, redirect-flow) → `POST /api/auth/vk/start` (rate limit, проверка consents) → `{ url }` → редирект на `https://id.vk.ru/authorize` (`response_type=code`, `scope=email`, PKCE) → VK возвращает `code/state/device_id` на `GET /api/auth/vk/callback` → обмен кода (`POST https://id.vk.ru/oauth2/auth`, обязательные `device_id`/`state`) → профиль (`POST https://id.vk.ru/oauth2/user_info`; payload `id_token` — только fallback, подпись локально не проверяется) → find/create юзера → сессия `rv_sid` → redirect `/?auth=vk&new=0|1` / `?auth_error=vk` (тексты ошибок — `web/src/lib/autherror.ts`).
- **PKCE и state:** `code_verifier` (32 random bytes → base64url, 43 символа) хранится только на сервере в `oauth_states.code_verifier` (миграция `070_oauth_states_code_verifier.sql`); в authorize URL уходит только challenge — `BASE64URL(SHA256(verifier))`, метод `S256`. State — одноразовый (`used_at`, атомарный расход), сверяется с HttpOnly-cookie `rv_oauth_state` (login CSRF) и со `state` из token response.
- **Склейка аккаунтов:** по email (lowercase) — существующий пользователь переиспользуется, identity `provider='vk'`; профиль без email создаёт юзера с `email=NULL`. Signup-бонус 2 кредита; гонки первых входов (одинаковый email, NULL-email, смешанная первая привязка) закрыты перечитыванием пользователя/identity после конфликта — после любой первой попытки привязки сессия создаётся на владельце сохранённой identity.
- **Redirect URI в приложении VK:** `https://www.remontvision.ru/api/auth/vk/callback` (`${APP_URL}/api/auth/vk/callback`).
- **Env:** `VK_CLIENT_ID` (достаточно для config), `VK_CLIENT_SECRET` (optional; для конфиденциального приложения передаётся под документированным именем `service_token`). Креденшелы добавляются в прод `.env` отдельно; до их появления кнопка скрыта config-гейтом (`GET /api/auth/vk/config` → `{ configured: false }`, start → 503).
- **Секреты:** access/refresh/id-токены VK не сохраняются и не возвращаются клиенту; verifier не покидает сервер.
- **Тесты:** 11 unit (`test/vkauth.test.js`), 11 integration (`test/integration/vkauth.test.js`, сеть VK замокана, реальный Postgres: полный flow, email-merge, повторный вход, неверный state, replay callback, профиль без email, параллельные первые входы).

## 2026-12-03 — hotfix: api.telegram.org через рабочий IPv4

У хостера VPS недоступна часть IP Telegram (149.154.166.110) и битый IPv6, а DNS ротирует адреса — polling бота вис по таймауту (`telegram_polling_error: fetch failed`). Фикс: `extra_hosts: api.telegram.org → 149.154.167.220` в `docker-compose.yml` (app). После применения ошибок polling нет, API Telegram отвечает из контейнера.

## 2026-12-03 — вход через Telegram: deep-link через бота вместо Login Widget

Виджет Telegram Login заменён на deep-link вход через бота. Ветка `tg-deeplink`.

- **Почему заменили виджет:** виджет открывает подтверждение входа внутри Telegram Web/iframe и не выполнял ключевое требование — «кнопка входа должна открывать приложение Telegram». Плюс виджет требует `/setdomain` у @BotFather и грузит внешний `telegram-widget.js` на наших страницах.
- **Как устроен flow:** своя кнопка «Войти через Telegram» (`web/src/components/TelegramLoginButton.tsx`, визуально как кнопка Яндекса) → `POST /api/auth/telegram/link` с consents → `{ token, url, expires_in }`, где `url = https://t.me/<bot>?start=auth_<token>` → мобильный клиент уходит `location.href` (t.me сам открывает приложение), десктоп — `window.open` в новую вкладку (синхронно в клике ради Safari; при popup-blocked — кликабельная ссылка «Открыть Telegram», поллинг продолжает работать) → бот (`src/tgbot.js`, long polling `getUpdates` в том же app-процессе) видит `/start auth_<token>` и подтверждает токен → фронт поллит `GET /api/auth/telegram/link/:token` каждые 2 с до `expires_in` (600 с) → при `ok` сессия `rv_sid` уже создана тем же ответом.
- **Backend:** `src/tglogin.js` (генерация токена 24 байта base64url = 32 символа, TTL 600 с, confirm/consume через атомарные `UPDATE ... WHERE status=... RETURNING`), `src/tgbot.js` (`deleteWebhook` → цикл `getUpdates(timeout=30)`, offset коммитится после обработки, backoff 5 с при ошибках, `stopTelegramPolling` через `AbortController`, graceful stop по SIGTERM/SIGINT; рассчитан на один инстанс). Роуты в `src/server.js`: POST link (rate limit 10/мин/IP, проверка трёх consents до создания токена) и GET link/:token (pending → `{status:'pending'}`, confirmed → consume + login, consumed/unknown/expired → 410).
- **Безопасность:** токены одноразовые (pending → confirmed → consumed, повторный GET → 410, одна сессия/один бонус при параллельных GET); токен привязан к браузеру — независимый browser-secret в HttpOnly-cookie `rv_tg_browser` (`SameSite=Strict`, `Path=/api/auth/telegram`, TTL 600 с), в БД только SHA-256, сверка `timingSafeEqual` до consume (защита от login CSRF: чужой браузер получает 403 без consume, владелец может повторить); валидация sender в боте — только private chat, `from.id === chat.id`, `from.is_bot !== true`, без `from` update игнорируется (offset всё равно коммитится).
- **Миграция `069_telegram_login_tokens.sql`:** `token` PK, `telegram_user_id`, `username`, `browser_hash`, `consents JSONB`, `status`, `created_at/confirmed_at/consumed_at`.
- **Переиспользование логики входа:** find/create юзера, signup-бонус 2 кредита, гонка первого входа и `startSession` вынесены в общий `loginTelegramUser` (`src/telegramauth.js`) — deep-link путь делит его с HMAC-виджетом; consents берутся из сохранённых в токене, `recordAcceptances` + `applyReferral` как у Яндекса.
- **HMAC-путь сохранён:** `POST /api/auth/telegram/verify` остаётся рабочим запасным API, но фронт его больше не вызывает (виджет удалён из `TelegramLoginButton.tsx`).
- **Тесты:** 12 unit (`test/tglogin.test.js`: токены, polling, sender validation, идемпотентный confirm, rate limit), 6 integration (`test/integration/tglogin.test.js`: полный flow с реальным Postgres, browser-binding 403 без consume, параллельные GET → один 200/один 410, повторный вход без дубля бонуса, expired → 410).

## 2026-12-03 — вход через Telegram (Login Widget)

Третий способ входа рядом с e-mail OTP и Яндексом — официальный Telegram Login Widget. Ветка `telegram-auth`.

- **Как устроен:** виджет на фронте (`onauth`) → payload с `hash` → `POST /api/auth/telegram/verify` → проверка подписи → поиск/создание юзера → наша сессия (`rv_sid`). Redirect-flow и state-кука, как у Яндекса, не нужны: HMAC-подпись Telegram сама доказывает подлинность payload, replay ограничен свежестью `auth_date` (TTL 300 с, `TELEGRAM_AUTH_TTL_SEC`; «будущее» дальше 30 с отклоняется).
- **Backend (`src/telegramauth.js`):** чистая `verifyTelegramAuth` — data-check-string из всех полей кроме `hash` (нескалярные значения отклоняются, а не исключаются — защита от malleability), `secret = sha256(bot_token)`, сравнение через `timingSafeEqual`; `completeTelegramLogin` — verify → `findIdentity('telegram', sub)` → иначе `createUser(null)` + signup-бонус 2 кредита → `addIdentity` → `startSession`; гонка первого входа закрыта перечитыванием identity после `addIdentity` (проигравший логинится в победивший аккаунт). Роуты в `src/server.js`: `GET /api/auth/telegram/config` (`{configured, bot_name}`, токен наружу не отдаётся) и `POST /api/auth/telegram/verify` (503 без конфига, consents до создания юзера, `recordAcceptances` + `applyReferral` как у Яндекса).
- **Аккаунт без email:** виджет email не отдаёт, поэтому юзер создаётся с `users.email = NULL`, identity `provider='telegram'`; склейки с существующими аккаунтами по email нет — осознанное решение (отдельный аккаунт).
- **Frontend:** `web/src/components/TelegramLoginButton.tsx` — официальный виджет (`telegram-widget.js`), `onauth` → POST verify; встроен в `Cabinet.tsx` и `Home.tsx` рядом с кнопкой Яндекса.
- **Env:** `TELEGRAM_BOT_TOKEN` (секрет, в `.env.example` пустой), `TELEGRAM_BOT_NAME` (публичное имя бота для фронта), `TELEGRAM_AUTH_TTL_SEC=300`. Для прода: `TELEGRAM_BOT_TOKEN`/`TELEGRAM_BOT_NAME` в `.env` + `/setdomain` у @BotFather (без него виджет не отрисуется).
- **Миграций БД нет** — таблица `auth_identities` уже универсальная (provider/sub).
- **Тесты:** 13 unit (`test/telegramauth.test.js`: подпись, tampering, TTL, non-scalar, числовые id/auth_date, TTL-fallback), 6 integration (`test/integration/telegramauth.test.js`: config, создание юзера/identity/сессии, повторный вход, неверный hash → 401, без consents → 400, конкурентный первый вход → один аккаунт).

## 2026-12-03 — Google Tag Manager на всех страницах, кроме админки

- **SSR-страницы** (`/styles`, `/gallery`, `/prompts`, `/articles`): сниппет GTM-N9MXD3RX из общего модуля `src/gtm.js` (`GTM_SNIPPET`) вставлен рядом со счётчиком Метрики в `src/stylepage.js`, `src/gallery.js`, `src/prompts.js`, `src/articles.js`.
- **SPA** (`web/index.html`): тот же контейнер загружается с гардом `!location.pathname.startsWith('/admin')` — на страницах админки GTM не подключается (проверка при полной загрузке страницы).
- Тест `test/gtm.test.js` фиксирует id контейнера и инициализацию dataLayer/gtag.

## 2026-12-02 — однопроходная базовая генерация (fastprompt)

Базовый рендер переведён с многостадийного пайплайна на один проход. Ветка `fast-generation`, задеплоено в прод 2026-12-02 (merge `d0b8a10`, smoke PASS).

- **Новый модуль `src/fastprompt.js`:** `buildFastPrompt({ style, styleDescription, roomType, keepFurniture, concept, styleRef, dimensions })` собирает промт ~1,7К символов из блоков TASK / ARCHITECTURE LOCK / (IMAGE 2 — STYLE REFERENCE) / STYLE / (CONCEPT) / ROOM / FURNITURE / FINISHED INTERIOR / (DIMENSIONS) / OUTPUT. Правила — константы в коде; у типов комнат в `src/roomtypes.js` появилось поле `fast` (англ. однострочник).
- **Base-рендер = один image-вызов** (`src/jobs.js`). Удалены вызовы repair scope, арт-директора, layout-плана, openings/bbox, кэша `room_analysis` и variability из base-пути. Модули `artdirector`/`layoutagent`/`openings`/`variety`/`roomanalysis`/`bboxprompt`/`promptconfig` остаются в репо, но генерацией не вызываются (арт-директор — только `/api/estimate-room`).
- **Edit-ветка не изменена:** `buildEditPrompt`/`buildMoveRemovalPrompt`, product QA — как было.
- **Удалено:** `buildPrompt`, `src/scaleplan.js`, 7 экспериментальных скриптов. `scripts/regression-prompts.mjs` строит 20 кейсов через `buildFastPrompt`; baseline перегенерирован (промты 1651–1749 символов).
- **Метрики:** промт ~15,7К → ~1,7К символов; внешних вызовов на базовый рендер 5 → 1; ожидание результата p50 84 с → ~30–60 с ожидаемо (canary-замер отдельно).
- **Финальное ревью:** выбранная концепция теперь попадает в CONCEPT, art ref получает текстовую роль IMAGE 2; генератор стайл-референсов больше не отправляет product refs. В админке legacy-правила и арт-директор помечены и заблокированы, активное поле `fast` редактируется; legacy-конфиги комнат получают backfill `fast` из defaults. Breakdown и паспорт читают пользовательские `meta.dimensions` как fallback после `room_dimensions_estimate`.

## 2026-11-22 — блоки лендинга «Галерея» и «Стили» (REM-56)

Реализация по техспеке REM-55 (брифы Growth REM-53, SEO REM-54). Два блока на лендинге + читающий эндпоинт + фикс CTA стилей. Без миграций, платежей и `.env`.

- **Галерея (`#gallery`)** — заменяет `#examples`: курируемый слайдер «до/после» (`ExamplesCarousel`) + лента реальных рендеров (`GalleryRail`, только «после», бейдж «дизайн в ремонтвижн») + ссылка «Смотреть все примеры» → `/gallery` + ряд 6 ссылок на комнаты `/gallery/{slug}`.
- **Стили (`#styles`)** — новый блок: 10 featured в слайдере (`StylesRail`, scroll-snap, стрелки) + плитка «Все 32 стиля» → `/styles`. CTA «Примерить» ставит `rv_prefill_style` и открывает генератор с выбранным стилем.
- **`GET /api/gallery/featured`** (`src/galleryfeatured.js`, `src/server.js`) — курируемый список `FEATURED_RENDERS` (пуст до подтверждения G3), только `done` + `!is_private`; `rooms` — 6 комнат со slug с сервера. Без миграций.
- **Фикс CTA `?style=`** (`src/stylepage.js`) — CTA со страниц `/styles/:key` ставит `localStorage.rv_prefill_style` (по `name`) и ведёт на `/`, выбор стиля не теряется (G4).
- **Аналитика** — `block_view` (50%, 1/сессия), `style_click`, `style_apply`, `gallery_click {place,target,room,style,position}`, `generator_open {place, style_key?}`.
- **Доступность/производительность** — роли `region`/`carousel`, `aria-label`, `focus-visible`, `prefers-reduced-motion`, `width/height`+`aspect-ratio`, `loading="lazy"`.

**Остатки (решения за Директором/SEO/Growth):** (1) сырой-HTML SEO-оболочка (D3 — отдельное под-задание); (2) наполнение `FEATURED_RENDERS` 8 id с письменным разрешением — до этого лента галереи скрыта (G3); (3) вариант копирайта A/B (по умолчанию A, переключение флагом `copyVariant`).

**Проверка** — `npm test` 513 pass/1 skip; интеграционные `styles` + `gallery-featured` 7/7; `web` lint 0 ошибок, build OK; `check-copy` чист.

## 2026-11-22 — SSR-страницы стилей отдают сгенерированные обложки (фикс разводки)

После сжатия обложек в WebP (`41e6ff9`) SSR-страницы стилей всё ещё показывали старые/fallback-обложки: `src/stylepage.js` `styleCoverUrl` использовал только статическую карту `COVER_ALIASES` (11 ключей), поэтому 21 из 32 карточек на `/styles` отдавали `style-modern.webp`, а остальные — старые `style-minimal/scandi/neo/…`. При этом `/api/styles` (`src/server.js` `styleImageUrl` → `generatedStyleImage`) уже отдавал правильные `style-{key}.webp` (32/32).

- **Фикс:** `styleCoverUrl` теперь сначала проверяет сгенерированный `style-{key}.webp` (порядок `webp → png → jpg`, по аналогии с `generatedStyleImage()`), затем падает в `COVER_ALIASES`, затем в `style-modern.webp`.
- **Тест:** `test/stylepage.test.js` — канонический ключ отдаёт собственный `style-{key}.webp` (в т.ч. `provence`/`bauhaus` без записи в aliases), `unknown-key` → fallback. `npm test` 518 pass (1 skip).
- **Результат:** все 32 ключа `STYLE_SEO` резолвятся в собственный `style-{key}.webp` (0 fallback).

## 2026-11-22 — обложки 32 стилей переведены с PNG на WebP

Сгенерированные обложки стилей лежали как `style-*.png` (~1.7–2 МБ каждая, 32 файла в `web/public/images` и столько же в `web/dist/images`), из-за чего `generatedStyleImage()` отдавал тяжёлый PNG.

- **Сжатие:** новый `scripts/compress-style-images.mjs` конвертирует `style-*.png` → `style-*.webp` (quality 82). С флагом `--remove-png` удаляет исходные PNG, и `generatedStyleImage()` начинает отдавать WebP.
- **Результат:** 64 PNG удалены (public + dist), 64 WebP добавлены/обновлены; рабочий набор — 37 WebP на каталог, все файлы валидны (640×640 … 1248×832), ~0.1–0.2 МБ каждый.
- **Проверка:** `npm test` 518 pass (1 skip), `cd web && npm run lint && npm run build` — 0 ошибок (8 прежних warning), сборка зелёная; список ассетов `public` и `dist` совпадает.
- **Деплой:** коммит `41e6ff9` в `main`, workflow `deploy` зелёный. Прод-smoke: 32/32 `image_url` в `/api/styles` — WebP, HTTP 200, `image/webp`; PNG-URL — 404; `/styles` и `/styles/tropical_modern` — 200.

## 2026-11-22 — sitemap: self-canonical статьи не исключаются (REM-50)

Волна A импортировала статьи с `meta.canonical_slug`, равным собственному slug (self-canonical). `src/sitemap.js` отбрасывал **любую** статью с `canonical_slug`, поэтому статья 78 (`kuhnya-v-stile-provans`) корректно отдавала 200 и self-canonical, но отсутствовала в `/sitemap.xml`.

- **Фикс:** `buildSitemapXml` пропускает только реальный канонический дубль (`canonical_slug` задан **и** `canonical_slug !== slug`). Self-canonical попадает в sitemap. Правка текстов и backfill БД не потребовались — уже импортированные 6 строк подхватываются логикой на лету.
- **Тест:** unit в `test/sitemap.test.js` — статья с `canonical_slug === slug` включается, статья с чужим `canonical_slug` исключается.
- **Проверка:** `npm test` 518 pass (1 skip), `npm run test:integration` 82/82.
- **Деплой (REM-51):** коммит `cc085d9` в `main`, workflow `deploy` зелёный. Прод-smoke: `/sitemap.xml` содержит URL статьи 78, `<loc>` 120 → 121 (других изменений нет), `/articles/kuhnya-v-stile-provans` → 200, self-canonical на месте.

## 2026-11-22 — статьи волны A: импорт 6 текстов, гейт без товаров, блоки и FAQ (REM-47)

Подключение готовых текстов SEO-лида к механике `articles` без публикации (публикация 4 из 6 — REM-49). Тексты не менялись; массовых генераций и платных вызовов не было.

- **Гейт A (информационные статьи):** `validateArticleForPublish` пропускает статью без товаров, если `meta.content_type = 'informational'`. Коммерческие статьи сохраняют прежнюю проверку «от 3 товаров со ссылкой»; при импорте признак ставится автоматически (`informational` без `products`, `commercial` с ними).
- **Подсчёт слов:** `countArticleWords` теперь считает `sections` (h+p) и `faq` (q+a) — тексты волны A дают 602–670 слов и честно проходят порог `MIN_ARTICLE_WORDS = 600`.
- **Рендер:** `articlePage` выводит `sections` как H2 + абзац и `faq` как список вопрос-ответ; добавлен `FAQPage` JSON-LD (валидный, с `Question`/`Answer`). Тег стиля на `/styles/{key}` и подвал со стилями/статьями/галереей уже были в шаблоне (REM-45).
- **Импорт:** `normalizeImportedArticle` (чистая валидация/нормализация) + скрипт `scripts/import-articles.mjs` (флаг `--dry`): создаёт черновики, не публикует, проверяет уникальность slug, наличие стиля (`q.styleByName`) и комнаты (`roomTypeByName`). Данные — `scripts/articles/wave-a.json` (6 текстов, slug сверены с REM-11).
- **Тесты:** unit — гейт A, подсчёт с sections/faq, рендер FAQPage (парсится), нормализация импорта, прогон реальных 6 текстов; integration — импорт 6 черновиков + публикация + рендер. `npm test` 517 pass (1 skip), `npm run test:integration` 82/82.

## 2026-11-22 — pipeline-обложки 5 стилей, фикс кэша openings, деплой в прод

- **Деплой:** коммит `fc2553d` в `main`, CI и `deploy.yml` успешны. Прод `https://www.remontvision.ru` работает, smoke PASS.
- **Pipeline-обложки:** новый `scripts/generate-style-covers-pipeline.mjs` проходит через полный production-путь (`processRender`), а не через тестовый скрипт. Для одного исходного фото `assets/zal.jpg` сгенерированы и применены обложки 5 стилей: `tropical_modern`, `english`, `art_deco`, `dark_academia`, `chalet` → `web/public/images/` и `web/dist/images/` (тогда PNG; позже сжаты в WebP).
- **Фикс `room_analysis.openings`:** в `src/jobs.js` `cachedOpenings` теперь читается как `openingsRow.data?.openings`, потому что `upsertRoomAnalysis` сохраняет обёртку `{ openings }`. Это устраняло `Cannot read properties of undefined (reading 'length')` на повторных рендерах одной комнаты.
- **Тестовые брифы очищены:** из `scripts/style-briefs.mjs` и `scripts/generate-style-illustrations.mjs` убраны `floorOverride`, `FLOOR_BY_STYLE`, `FLOOR_ALT`, `LIGHT_FIXTURE`, `pickFloor`; смягчены `ROOM_PROGRAM`, `WALLS`, `PLACEMENT` и правила радиатора/света. Подписные движения для `tropical_modern`, `english`, `dark_academia`, `chalet` больше не нарушают `ARCH_LOCK`.
- **ARCH_LOCK_V2 усилен:** двери сохраняют тип, заполнение и глухарь; restyle ограничен материалом и цветом дверного полотна. Запрещены terrace/balcony/French/all-glass door leaves.
- **tropical_modern:** `prompt_description` и миграция `068` убрали terrace-ассоциации, вернули терракотовый акцент `#E07A5F`.
- **Генератор UI:** скрыт выбор модели/разрешения и кнопки «Подобрать 3/5 стилей»; дефолтная модель/разрешение выбираются автоматически.
- **Sitemap:** добавлена `/contacts`, стили и страницы галереи теперь с `lastmod`/`changefreq`/`priority`.
- **SEO:** на главную страницу добавлен мета-тег `google-site-verification`.
- **Регрессия промтов:** обновлён `docs/regression/baseline.json` под electrical lock и ARCH_LOCK_V2.
- **Тесты:** `npm test` 477/478 (1 skipped), `npm run test:integration` 75/75, web lint/build зелёные.

## 2026-11-22 — тексты 32 страниц стилей: волны 1–3, FAQ и перелинковка (REM-46)

Контент по шаблону REM-11 §6 поверх SSR-техники REM-45. Все 32 страницы `/styles/{key}` получили уникальные блоки; массовых генераций и платных вызовов не было.

- **`src/stylecontent.js`** — 32 записи (`intro`, `quick`, `paletteText` с 4 HEX и пропорцией 60-30-10, `light`, `rooms`, `pairs`, `faq`, `imageAlt`, `links`, `materials`, `palette`). Объём: T1 450–470 слов (14), T2 300–320 (10), T3 245–285 (8). Палитра/эпоха/материалы сверены с `styles.swatches` и `description` (32 активных стиля в проде на 22.11.2026) и `src/designdata.js`; брендов, цен и обещаний товаров/сметы нет.
- **`src/stylepage.js`** — карточка рендерит лид, «Узнать за 10 секунд», палитру с текстом, свет/архитектуру, «Где работает», блок сочетаний и «не путать», FAQ (`<details>` + `FAQPage` JSON-LD), 4–6 ссылок на стили, до 2 комнат галереи, два CTA (середина и конец) с `style_generate_click`. Alt — «{Название} в {комнате}: {деталь}», под обложкой — пометка об AI-визуализации. Без контента страница отдаёт `noindex, follow` (тонкая страница не индексируется).
- **Палитра вне `designdata.js`** — fallback из контента для 22 стилей, которых нет в `DESIGN_STYLES`; это позволяет странице быть полной до мержа миграций 32 стилей и в unit-тестах без БД.
- **Тесты** — `test/stylecontent.test.js` (11): 32 ключа = `STYLE_SEO`; непустые блоки, 4 HEX в тексте, FAQ по волнам, объём в границах, отсутствие повторяющихся предложений >20 слов, ссылки только на существующие стили и не на себя, запрет обещаний товаров/сметы/бюджета, рендер всех блоков и двух CTA, `noindex` без контента.
- **Проверка** — `npm test` 466 pass, 1 skip; `npm run test:integration` 80/80; `web` lint/build зелёные.

## 2026-11-22 — SEO-страницы стилей: SSR-хаб и карточки, метаданные, sitemap (REM-45, волна 0)

P0-техника под 32 страницы `/styles/{key}` (SEO-план REM-11, документ `styles-seo`). Контент волн 1–3 — отдельная задача REM-46; здесь только шаблон и техника.

- **`src/styleseo.js`** — единый источник SEO-метаданных 32 стилей (`STYLE_SEO`: `key`, `name`, `family`, `tier`, `h1`, `title`, `description`, `target_query`, `frequency` из `style-seo-32.json`), порядок 4 семейств, пары «часто путают» (`CONFUSIONS`), `styleSeoByKey`/`styleKeyByName`.
- **`src/stylepage.js`** — SSR-шаблоны `stylesHubPage` (H1, лид, карточки по 4 семействам, `ItemList` JSON-LD) и `stylePage` (H1, лид, палитра из `styles.swatches`, материалы из `designdata.js`, 4–6 похожих стилей, блок «не путать с», статьи, галерея, CTA, `BreadcrumbList`), обогащение `buildStyleCard`, обложки `styleCoverUrl`, события Метрики (`style_view`, `style_generate_click`, `style_related_click`, `style_article_click`, `style_gallery_click`).
- **Маршруты** (`src/server.js`): `GET /styles` (хаб), `GET /styles/:key` (карточка), 404 для неизвестного ключа, 301 для `/styles/` и `/styles/:key/`. Canonical/loc строятся из единого `APP_URL`.
- **Sitemap** (`src/sitemap.js`): стили из активных строк БД (`q.styles(true)`), `lastmod` из `styles.updated_at`; `loc` совпадает с canonical. `/styles` — статическая запись.
- **Перелинковка**: подвалы (Home.tsx, articles, gallery, stylepage) ведут на `/styles`, `/articles`, `/gallery`; хаб статей «Стили» и тег стиля в статье → `/styles/{key}`.
- **Картинки**: `width/height`, `loading` (первые 6 карточек eager, остальные lazy), hero `eager + fetchpriority=high`. Обложки уже WebP 640×640 ≤100 КБ (32 PNG из аудита в репозитории отсутствуют); `srcset` 480/720/1080 отложен до появления исходников.
- **Тесты**: `test/styleseo.test.js` (9), `test/stylepage.test.js` (8), `test/sitemap.test.js` +4, интеграционные `test/integration/styles.test.js` (5). `npm test` 455/455 (+1 skip), `npm run test:integration` 80/80, `web` lint/build зелёные.

Зависимость: 32 активных стиля в БД заводятся миграциями `065_styles_32`/`066_style_palettes_32` (задача REM-29 «ТЗ: 15 стилей в каталоге»); в текущем `main` этих миграций нет — до их мержа `/styles` отдаёт столько карточек, сколько активных стилей в БД.

## 2026-11-21 — REM-40 технический SEO: шаблон статей, alt, noindex, favicon

Правки по аудиту REM-36 (техническая часть; контентные тексты готовит SEO, REM-39). Публикаций и деплоя не было.

- **Meta статей без обрывов** (`src/articles.js`): `autoMetaDescription` режет по границе слова/предложения, `autoMetaTitle`/`normalizeSeoTitle` не заканчивают заголовок на союзе/предлоге. В схему `ARTICLE_RENDER_SYSTEM` добавлены поля `seo_title`/`seo_description` (50–60 и 140–160 симв. с терминальной точкой) — `generateArticleFromRender` сохраняет их в meta с фолбэком на авто-генерацию.
- **Порог публикации 600 слов** (`MIN_ARTICLE_WORDS` 500 → 600), совпадает с целевым объёмом генерации.
- **Публикация батчем под контролем** (`scripts/generate-articles-batch.mjs`): `--publish`/`--publish-drafts` требуют `--approved`; publish-гейт всегда `maxPerCluster=1` (независимо от `--per-cluster`); стили приведены к каноническим именам `DESIGN_STYLES`.
- **Sitemap** (`src/sitemap.js`): опубликованные статьи с `meta.indexable === false` или `meta.canonical_slug` не попадают в sitemap.
- **Галерея** (`src/gallery.js`, новый `src/roomseo.js`): `pluralRu` для «дизайн/дизайна/дизайнов», родительный падеж в описаниях, «Гостиная (зал)» → «Гостиная»; разделы «Другое» и «Кладовка» — noindex и убраны из room-nav и sitemap.
- **Alt обложки и og:image:alt** (`src/articles.js`): alt описательный (описание/стиль×комната), а не повтор H1.
- **Admin PATCH** (`src/server.js`): разрешены поля `meta.indexable` (bool) и `meta.canonical_slug` (string).
- **favicon** (`public/favicon.ico`, 16/32/48) и `<link rel="icon">` в шаблонах — `/favicon.ico` больше не 404. noindex для `/room/:id` и `/s/:token` в raw HTML/заголовках — внедрён ранее.
- **Тесты:** `articles.test.js`, `sitemap.test.js`, `gallery.test.js`; `npm test` 470 (469 pass, 1 skip), web lint (0 ошибок) и build зелёные.

## 2026-11-21 — каталог 32 стилей и библиотека стилей

- **Данные:** `src/designdata.js` расширен с 10 до 32 стилей. Добавлены `display_name` (продающее название), `family`, `era`, `is_featured`, `description`. Топ-10 featured: modern, loft, scandinavian, provence, minimalism, neoclassic, boho, baroque, japandi, classic.
- **Матрица:** 32 × 10 = 320 ячеек: 257 ok, 50 weaken, 13 conflict. `WEAKEN_PARAMS` — 50 записей.
- **Миграция `065_styles_32.sql`:** новые колонки `display_name`, `family`, `era`, `is_featured`, `seo_name`; upsert 32 стилей; переиспользованы существующие ключи modern/boho/country; все 32 активны.
- **API:** `/api/styles` отдаёт `display_name`, `family`, `is_featured`, `swatches`; `?featured=1` — только топ-10. `/api/design` — 32 стиля и 320 ячеек.
- **UI:** основной сценарий показывает 10 featured; кнопка «Больше стилей» ведёт в `/styles`. Библиотека `/styles` с фильтрами по семействам, страница `/styles/:id` с палитрой и кнопкой «Сгенерировать такой же» (через `rv_prefill_style`).
- **SEO:** `/styles` и 32 страницы стилей добавлены в sitemap; SPA-роуты отдают index.html.
- **Маркеры:** обновлены `STYLE_TAGS`, `STYLE_WORDS`, `STYLE_MARKERS` под 32 стиля.
- **Иллюстрации:** `scripts/generate-style-illustrations.mjs` — 32 генерации по одному стилю (1K, FLUX 3 Image, bbox lock), сохраняет в `web/dist/images/style-<id>.webp` и `web/public/images/style-<id>.webp`; `styleImageUrl` отдаёт сгенерированную обложку раньше алиаса.
- **Контраст и живость обложек:** палитры 32 стилей пересобраны по колористике (60-30-10, тёплый/холодный контраст, комплементарные пары), миграция `066`. Добавлены style-specific `COLOR LOCK`, `LIGHT LOCK`, `DESIGN CONTRAST`, `DESIGN BRIEF`; полотно двери можно менять, сохраняя проём; окно фиксируется bbox детектора и `WINDOW LOCK`, без хардкода числа створок. Добавлены lived-in стилинг, заполнение стен (комоды, консоли, стеллажи, полки) и 20 приёмов в `docs/STYLING-TECHNIQUES.md`.
- **QA и перегенерация:** `scripts/style-qa.mjs` проверяет архитектуру, окно, двери, радиаторы, стиль, контраст, живость и заполнение стен. `scripts/run-style-illustrations.mjs` генерирует по одному стилю, проверяет и делает повторную попытку при провале (лимит 100 генераций). Спальни генерируются из реального фото спальни, зал/кабинет/столовая — из фото зала с `keepFurniture=true`, чтобы не ломать окно.
- **Тесты:** `npm test` 477/478 (1 skipped), integration 75/75, web lint/build зелёные.

## 2026-11-21 — FLUX 3 quality-max: позитивная реформа промта + bbox-заморозка архитектуры

- **Цель:** повысить качество генерации по критериям: сохранение архитектуры, правильный масштаб, расстановка мебели, дизайн уровня бюро, вариативность.
- **Позитивная реформа промта** (`src/promptconfig.js`, `src/openrouter.js`, `src/roomtypes.js`, `src/scaleplan.js`): заменены десятки негативных формулировок «no X / do not X» на позитивные состояния по гайду FLUX 3 (final state, keep, preserve). У FLUX 3 нет negative prompt; запреты ведут модель к запрещённому.
- **Обновлённые блоки:** lighting, cleanup, window, pinterest, furnitureOn/Off, geometry lock, dimensions, scale plan, bed, radiators, room `forbid`/`keep`/`styling`, base prompt TASK/CHANGE/COMPOSITION/LIFE & STYLING.
- **Bbox-заморозка архитектуры:**
  - `src/openings.js` — vision-детекция окон/дверей/встроенных элементов с bbox 0–1000.
  - `src/bboxprompt.js` — построение FLUX 3 bbox JSON (Keep-строки) и конвертер координат.
  - `src/jobs.js` — вызов детекции параллельно repair/art/layout, кэш `room_analysis` artifact `openings`.
  - `src/openrouter.js` — вставка bbox JSON в конец промпта с `<id>`-ссылками в теле.
  - Фича-флаг `BBOX_LOCK_ENABLED` (default `false`); повторные рендеры используют кэш.
- **Layout bbox (phase 3):**
  - `src/layoutprompt.js` — схема плана получила `frame_bbox [top, left, bottom, right]` для каждого предмета.
  - `src/layoutagent.js` — `normalizeLayoutPlanV2` сохраняет `id`, нормализует и отбрасывает слишком мелкие/невалидные bbox.
  - `src/openrouter.js` — планировочные предметы с `frame_bbox` добавляются в bbox JSON как New-строки (`from: null`) рядом с Keep-строками архитектуры.
  - Тест: `test/layoutagent.test.js` (frame_bbox), `test/prompt.test.js` (New-строки в промте).
- **Тесты:** `test/openings.test.js`, `test/bboxprompt.test.js`, `test/layoutagent.test.js`, обновлён `test/prompt.test.js`.
- **Регрессия:** обновлён `docs/regression/baseline.json` (20 конфигураций), `npm test` 460/460.
- **Phase 2 — Bbox-заморозка архитектуры:**
  - `src/openings.js`, `src/bboxprompt.js`, кэш `room_analysis` artifact `openings`, wiring в `src/jobs.js` и `src/openrouter.js`.
  - Canary v1: 10 генераций FLUX 3 Image (`scripts/canary-bbox-10.mjs`, $0.53). Vision-QA: style 9.0, photo 8.2, arch 7.7, scale 7.3, authorial 8.4. Проблема — нестабильность детектора на балконных блоках.
  - Canary v2: детектор усилен few-shot примерами и явным правилом разделения двери/окна. 5 генераций (`scripts/canary-bbox-5.mjs`, $0.27). Vision-QA: style 8.8, photo 8.6, arch 8.4, scale 6.8, authorial 8.0. arch вырос с 7.7 до 8.4, scandi-kids arch — с 2 до 10.
  - `BBOX_LOCK_ENABLED` включён по умолчанию. Отключить: `BBOX_LOCK_ENABLED=false`.
- **Phase 3 — Layout bbox:** `frame_bbox` в `src/layoutprompt.js`, нормализация и `id` в `src/layoutagent.js`, New-строки в `src/bboxprompt.js`/`src/openrouter.js`, тесты.
- **Phase 4 — Designer signature move:** поле `signature_move` в `src/designerprompt.js` и `src/artdirector.js`, отдельный блок в `src/openrouter.js`, тест.
- **Phase 5 — Variability axes:** оси `styling` и `composition` добавлены во все стили `src/designdata.js`; `src/variety.js` теперь переводит оси в конкретные execution-инструкции; golden-тесты обновлены.
- **A/B-стенд:** создан `tmp/ab-flux3/score.mjs` для vision-скоринга рендеров по 6 метрикам (architecture_preserved, windows_doors_exact, scale_honesty, design_quality, layout_intelligence, overall).
## 2026-11-21 — ускорение генерации: параллельный layout/бриф, настраиваемые тики и таймауты

- **Layout всегда параллельно.** `jobs.js` запускает `buildLayoutPlan` одновременно с арт-директором независимо от `keep_furniture` — раньше при `keep_furniture=true` планировщик ждал арт-директора и шёл последовательно (+20–40 с на критическом пути). Комнаты `keep_furniture=true`, оказавшиеся меблированными, тратят один vision-вызов планировщика впустую (план не применяется) — осознанный обмен скорость/стоимость.
- **Fallback-бриф мебели параллельно.** `analyzeRoomBrief` при `existing_furniture === null` стартует как `briefPromise` и догоняется после `Promise.all` — больше не последовательный шаг арт-директора.
- **Новые кнобы `src/workerknobs.js`** (unit-тесты в `test/workerknobs.test.js`): `WORKER_TICK_MS` — тик воркера, default 500 мс (было 2 с), clamp 100–5000; `RENDER_SHELL_WAIT_MS` — ожидание cleaned-shell, default 30 с (было фиксированные 3 мин), clamp 0–300 с. Обе функции, как и `workerConcurrency`, пустую строку трактуют как «не задано».
- **Image-таймаут 150 с.** Дефолт `OPENROUTER_IMAGE_TIMEOUT_MS` снижен 300 → 150 с: зависший вызов до 5 минут держал image-слот и lease, удерживая очередь. Смена принята осознанно, несмотря на инцидент 2026-11-05 (на 150 с обрывался живой FLUX-рендер с 4 product refs, см. запись ниже): retry на таймаут есть (`render_timeout_retry`), но провайдер может засчитать первый вызов — следим за `render_timeout_retry` в логах.
- **Доки.** `GENERATION-QUEUE.md`/`GENERATION.md` приведены к новым значениям (тик 500 мс, shell-wait 30 с).

## 2026-11-21 — статьи-рендеры, галерея публичных генераций, перелинковка хаба

По команде владельца 21.11.2026 (пауза на публикации снята): статьи генерируются на имеющиеся рендеры, продвижение по запросам «промты для дизайна», галерея всех публичных генераций.

- **`generateArticleFromRender`** (`src/articles.js`): статья строится на готовом рендере из продукта — обложка = изображение рендера, в тело кладётся `prompt` рендера (блок «Промт дизайна» в шаблоне, `<details>`), текст DeepSeek пишется под ключевые запросы Wordstat (жёсткое требование ≥600 слов в системном промте). Мета автоматическая (`autoMetaTitle`: суффикс бренда в пределах 60 симв., description из intro) — пакетная генерация без редактора, решение владельца. Эндпоинт `POST /api/admin/articles/generate-from-render` (409 при дубле кластера).
- **`scripts/generate-articles-batch.mjs`**: пакетный прогон по wordstat-CSV (`--csv --limit --min-count --room --style --publish --dry`). Кластеры rooms/styles/tool мэппятся на «стиль × комната», для незанятого кластера берётся лучший публичный рендер; публикация только через гейты (`validateArticleForPublish`).
- **Галерея** (`src/gallery.js`): `GET /gallery` (пагинация по 24) и `/gallery/:room` (транслит-slug комнаты), `GET /gallery/img/:id` — публичная отдача изображения (только `done`, не `is_private`). Индексация по решению владельца: первая страница и фильтры — index, `?page=N` — noindex + canonical на базу. Карточки ведут на страницу шаринга `/s/:token`, если токен есть. Комнаты с пустым `room_type` отсекаются.
- **Хаб `/articles`**: секции «Комнаты» (→ фильтры галереи со счётчиками) и «Стили» (→ статьи кластера) — перелинковка по двум осям.
- **Sitemap**: `/gallery` + `/gallery/<комната>` подмешиваются в статические записи на лету.
- **Тесты**: `test/gallery.test.js` (5), `test/articles.test.js` +3 (хаб-секции, блок промта, autoMetaTitle). Итог `npm test` 438/438, `check-copy` чисто.

### Первая партия на проде (21.11, вечер)

- Опубликованы 5 статей-рендеров через гейты (680–766 слов, 3 товара Hoff, промт-блок, обложка-рендер): `/articles/skandinavskiy-kuhnya-a7c859`, `-sanuzel-229c72`, `-gostinaya-zal-f910da`, `-detskaya-897f63`, `-kabinet-1dbe23`. Плюс 2 ручные (владелец): `skandinavskiy-spalnya-c240e2`, `dzhapandi-kabinet-40f90c`. Итого 7 статей в индексной очереди.
- **OpenRouter блокирует chat/completions с IP VPS** (`403 Access denied by security policy`, рендеры при этом работают). Батч перенесён на раннер GitHub Actions: SSH-туннели к БД и catalog-service, генерация с egress раннера. Workflow `.github/workflows/articles-batch.yml` (`workflow_dispatch`: limit, publish, fix_meta).
- **Ловушка окружения:** `docker-compose.yml` переопределяет `RV_DATABASE_URL` из `.env` — для фоновых скриптов реальный env только из контейнера (`docker compose exec app env`), иначе «password authentication failed».
- `autoMetaTitle` фикс: на границе 60 символов срезал последнее слово; `--fix-meta` перезаписал meta_title у 3 статей.
- Публичная раздача обложек рендеров: `GET /article-cover/:file` (renders-dir; имена UUID).

### Волна 2 (21.11, вечер) — 43 статьи

- Планировщик батча перевёрнут: сначала кластеры «стиль × комната» из публичных рендеров, ключи подбираются под них. Флаг `--per-cluster N` — несколько статей на кластер по разным рендерам (у каждой своя обложка, гейт дублей с лимитом).
- Прогон `limit=100, per-cluster=3`: 24 новые опубликованы (662–784 слова), 4 не прошли по объёму (черновики 370–440 слов), на 4 кластерах рендеры кончились. **Итого в проде 43 статьи** (+2 ваши ручные из них).
- Реклама: РСЯ Autoplacement (block 20466972) в теле каждой статьи.
- Рутина: повторные волны — Actions → articles-batch (limit, per-cluster, publish, fix_meta).

### Волна 3 и инфраструктура промтов (21.11, день)

- Прогон `per-cluster=3`: +24 статьи (итого 43). Прогон `per-cluster=10`: +28 (итого 71 в sitemap).
- Лендинг промт-кластера `/promty/dizayn-interera` (`src/prompts.js`): сборник реальных промтов из опубликованных статей + FAQ/JSON-LD, UTM-CTA; в sitemap.
- Реклама: цель Метрики `gallery_click` на карточках галереи; `public/ads.txt` для РСЯ (block 20466972).
- `articlesWithPrompts` в db.js; `--publish-drafts` в батче (расширение текста + гейты) — дожал 1 черновик; 7 остались (пустые тела сбоев генерации — на удаление вручную).
- Техдолг сессии: TDZ-падение старта (маршрут промтов до объявления `h`), фикс в `661c2f5`.

## 2026-11-21 — SEO-волна 0 (остаток): хаб статей, гейты публикации, лендинг «дизайн по фото»

По SEO-аудиту от 09.11.2026 (ред. 6). Часть аудита уже была внедрена ранее (динамический sitemap, честные формулировки, `X-Robots-Tag` noindex для /admin, /cabinet, /room, /s). Этот блок закрывает остаток §5–§7: T-02, доработку шаблона статьи, гейты качества §6.3 P0 и лендинг L-01. Статьи не генерировались и не публиковались — пауза владельца в силе.

- **Хаб `/articles`** (`hubPage` в `src/articles.js`, роут `GET /articles`): SSR-страница с карточками опубликованных статей и ссылками на лендинг L-01. Пустое состояние (сейчас) отдаёт 200 + `noindex` — пустышку в индекс не отдаём; при ≥1 published — `index, follow`. В шапке/футере статей и хаба — взаимные ссылки.
- **Шаблон статьи** (`articlePage`): `og:url`, `BreadcrumbList` + `Article` с `dateModified`/`mainEntityOfPage` в JSON-LD (миграция `064_articles_updated_at.sql`, `updated_at` трогается при публикации и правке меты), блок «Читать ещё» (2–4 статьи того же стиля/комнаты), CTA с UTM (`utm_source=article`) и событием Метрики `article_cta_click{slug,position}`, `width/height` у обложки (1200×800) и товаров (600×600), строка «Цены и наличие указаны на <дата>», суффикс «— ремонтвижн» в title только если ≤60 символов, meta-поля редактора (`meta.meta_title`/`meta_description`) имеют приоритет над авто.
- **Гейты качества** (`countArticleWords`, `validateArticleForPublish`, `findPublishedDuplicate` в `src/articles.js`): публикация (`POST /api/admin/articles/:id/publish`) отдаёт 422 с причинами, если <500 слов, <3 товаров со ссылкой, не заполнены meta_title/meta_description, либо кластер style×room уже опубликован. Генерация отдаёт 409 при дубле кластера; принимает `target_query` (в `meta`), товары получают `price_date`. Новые эндпоинты: `GET /api/admin/articles/:id` (черновик + проверки + счётчик слов), `PATCH /api/admin/articles/:id` (мета через jsonb-merge).
- **Админка «Статьи»** (`Admin.tsx`): поле «целевой запрос» в форме генерации, кнопка «мета» у каждой статьи (редактирование target_query/meta_title/meta_description со счётчиками 60/160, счётчик слов и список причин блока; 422 при публикации показывает причины).
- **Лендинг L-01** `public/ai-dizayn-interera-po-foto.html` + роут: статическая страница под кластер «дизайн комнаты по фото / нейросеть для дизайна интерьера» (~700 слов, Service + FAQPage JSON-LD, честные ограничения, CTA на генератор). Прошла `check-copy` (без «сметы»/«генераций»/«правок»).
- **Sitemap**: статические записи `/articles` и `/ai-dizayn-interera-po-foto`.
- Тесты: `test/articles.test.js` (8 тестов: слова, дубль, гейты, hubPage, шаблон), `test/sitemap.test.js` +2. Итог `npm test` — зелёный.

## 2026-11-16 — инцидент: прод лежал после перезагрузки VPS (restart-политика БД)

- **Симптом.** Все маршруты `https://www.remontvision.ru` отдавали 502; `app` и `catalog` в crash-loop, `db` и `catalog-db` — `Exited (255)` 31 час.
- **Причина.** VPS перезагрузился 2026-11-15 05:09; у `db` и `catalog-db` в `docker-compose.yml` не было `restart`, поэтому контейнеры не поднялись. `app` не резолвил `db` (`EAI_AGAIN`) и падал. Данные целы, логи Postgres чистые, диск 30%, OOM не было.
- **Восстановление.** Подняты `db` и `catalog-db` (`docker compose up -d`), app и catalog восстановились сами; прод-смоук зелёный. На работающие контейнеры БД сразу навешена restart-политика `docker update --restart unless-stopped`.
- **Постоянный фикс.** `restart: unless-stopped` добавлен сервисам `db` и `catalog-db` в `docker-compose.yml` — после ребута VPS БД поднимаются сами.
- **Вывод.** Внешнего монитора/алертов нет; 31 час простоя заметили только вручную. Нужен `scripts/ops/daily-check.sh` по расписанию + алерт.

## 2026-11-13 — финальное ревью ветки: правки доков, re-fit layout на кэш-хите, равномерный hashIndex

- **Доки.** Синхронизированы с кодом после снятия потолков: `WORKER_CONCURRENCY` 1–500 (default 100), `IMAGE_CONCURRENCY*` 100/12 (макс 200/12), `IMAGE_MIN_GAP_MS=0`, `PG_POOL_MAX=150`, мультивыбор до 10, `POST /api/rooms` без rate limit — в AGENTS/STATUS/OPERATIONS/GENERATION/ADMIN/API/GENERATION-QUEUE/ARCHITECTURE/README/llms.
- **Layout на кэш-хите.** `jobs.js` пере-подгоняет закэшированный план через `fitLayoutPlan` под текущие `estimatedDimensions` (ключ `layoutKey` хранит сырые `roomDimensions`, часто null) — переоценка размеров не переиспользует устаревший масштаб.
- **hashIndex.** `src/variety.js` берёт 32-битный слот `readUInt32BE(0) % size` вместо `hash[0] % size` (равномерный выбор без смещения первого байта). Значения акцента/emphasis/осей изменились — перегенерированы золотые выходы `test/variety.test.js` и `docs/regression/baseline.json` (diff в `changes/2026-11-13-hashindex-32bit.diff`).
- **Комментарий.** `claimNextRender` документирует, что приоритет правок — best-effort под `SKIP LOCKED`, не строгая гарантия порядка.

## 2026-11-13 — оси вариативности стиля

- **Оси стиля.** В карточки стилей `designdata.js` добавлены `axes` (3–5 осей × 2–3 значения): `temperature`, `light`, `texture`, плюс `density`/`contrast`/`geometry` под идентичность каждого стиля — мягкие модификаторы без цветов. `pickVariety` выбирает значения детерминированно по seed (`hash(seed:axes:key)`): тот же seed → те же оси, разные seed → разные. Оси попадают в промт отдельным блоком `STYLE AXES — SOFT VARIATION` внутри `variabilityPrompt`; палитру, акцент, emphasis, avoid и `GEOMETRY LOCK` не перекрывают.
- **Регрессия.** `docs/regression/baseline.json` перегенерирован (20/20 промтов изменились только добавлением блока осей), diff в `changes/2026-11-13-style-axes.diff`.
- **Тесты.** `test/variety.test.js` — детерминизм осей по seed, вариативность между seed, оси без цветов палитры/акцента; `test/designdata.test.js` — валидация формы осей.

## 2026-11-13 — консолидация вариативности в `src/variety.js`

- **Единый интерфейс.** Новый модуль `src/variety.js` сводит вариативность комнаты в одну точку входа `pickVariety(room, style, seed, used)` → `{ accent, axes, emphasis, avoid, ... }`: акцент только из палитры стиля (seed-ротация `accent → support → dark`), композиционный emphasis по seed, avoid-список из последних 5 рендеров комнаты. Поле `axes` зарезервировано для стилевых осей (следующая задача), пока пусто.
- **Поведение идентично.** `src/variability.js` остался реэкспортом с прежней сигнатурой `buildRoomVariability(options)` (для регрессии и старых тестов), `jobs.js` переведён на `pickVariety`. В `meta.variability` поле `accentHex` переименовано в `accent`; чтение истории направления читает оба (`accent` у новых, `accentHex` у старых рендеров).
- **Тесты.** `test/variety.test.js` — детерминизм по seed и поведенческая регрессия на фиксированных входах (золотые выходы прежней реализации + текст промта). Промт-регрессия 20/20 без изменения baseline.

## 2026-11-13 — две очереди рендеров: правки первыми

- **Очередь.** Миграция `063` добавляет `renders.queue` (`'base'`/`'edit'`, дефолт `'base'`) и частичный индекс `idx_renders_queue_claim (queue, created_at) WHERE status = 'queued'`. Enqueue проставляет очередь: базовые рендеры — `'base'`, правки — `'edit'`. `claimNextRender` теперь забирает сначала старейшую правку (`queue = 'edit'`), затем старейшую базу (`queue = 'base'`), сохраняя lease/`claimed_by`/fencing. Правка юзера больше не ждёт за чужим базовым рендером.

## 2026-11-13 — лёгкий опрос TaskDock (один поллер, без N+1)

- **Бэкенд.** `userGenerations` больше не делает два коррелированных субзапроса `credit_txn` на каждую строку (до 201 запроса на опрос): `credits_spent` считается одним агрегатным запросом `WHERE render_id = ANY($1) GROUP BY render_id` и джойнится в JS. В ответ добавлено поле `room_status` (статус комнаты), чтобы фронт видел живой прогресс генерации. Индекс не понадобился — `idx_credit_txn_render` (003), `idx_rooms_user` и `idx_renders_room` (001) уже обслуживают запрос.
- **Фронт.** Один поллер: `TaskDock` владеет опросом. Период 3 с, пока есть активные задачи моложе 60 с; 15 с — если активные старше; при отсутствии активных опрос выключен, данные обновляются при открытии дока и возврате фокуса на вкладку. `Room` (5 с) и `GenerationPanel` (2 с) больше не опрашивают сами — подписываются на общий контекст (`allTasks`/`room_status`) и один раз забирают полный результат комнаты по завершении. Прогресс, версии, флаги breakdown/roadmap, тост возврата кредита и черновик сохранены.

## 2026-11-13 — пайплайн: layout параллельно арт-директору, кэш-ключи по артефактам

- **Кэш по артефактам.** `room_analysis` (миграция `062`) хранит три независимых артефакта с отдельными ключами: facts/repair — `hash(photo, shell, style, styleDescription)`, layout — `hash(roomId, dimensions, keepFurniture, briefHash)`, art direction — `hash(photo, shell, style, concept, keepFurniture, dimensions, briefHash)`. `briefHash` — производный хэш функционального брифа комнаты (`briefForRoom`), без новой колонки. Смена стиля даёт хит layout и промах repair/art direction. Кэшируется только полный layout-план (`proposed` + предметы), неполный не замораживается.
- **Параллельность.** Layout стартует параллельно с арт-директором, когда пустота известна заранее (`keep_furniture=false`); при `keep_furniture=true` пустоту определяет арт-директор, и layout догоняет его последовательно (качество не ломаем). Контракт `buildLayoutPlan` принимает `{ photoPath, dimensions, brief, keepFurniture, usedStrategies }` — всегда по исходному фото, без стиля/концепта и без data URL арт-директора.
- **Измерения.** События `room_analysis_cache_hit`, `layout_plan_cache_hit`, `ms` в `art_direction_ok`/`design_direction_ok`/`layout_plan_ok` сохранены.

## 2026-11-13 — снятие потолков конкурентности, мультивыбор до 10, GC комнат, метрики по моделям

- **Конкурентность.** `WORKER_CONCURRENCY` — дефолт 100 (было 6), диапазон 1–500; `IMAGE_CONCURRENCY`/`IMAGE_CONCURRENCY_PROVIDER` — дефолт 100, `IMAGE_CONCURRENCY_USER` — 12, максимумы подняты до 200/12; пул Postgres `PG_POOL_MAX` — дефолт 150 (было 10). Реальный лимит провайдера меряем на проде.
- **Мультивыбор до 10.** `MAX_VARIANTS=10`; фронт позволяет выбрать до 10 дизайнов, тост «Максимум 10 дизайнов».
- **Рейт-лимит.** Снят только с `POST /api/rooms`; auth/likes/comments/iterate/retry остаются под лимитом.
- **GC комнат.** Раз в сутки удаляются осиротевшие комнаты (без рендеров, старше `ROOM_GC_DAYS`=7, не в активной очистке): файлы `photo_path`/`precleaned_shell_path` и строка. Лог `room_gc_swept`.
- **Метрики.** `/api/admin/metrics` возвращает `model_latency` — p50/p95 `duration_ms` по моделям за период (`percentile_cont`).

## 2026-11-12 — ночной прогон: доки, черновик, промт-регрессия, room_analysis, слияние агентов, async cleanup

- **Доки и мёртвый код.** README/AGENTS/STATUS синхронизированы с кодом; удалены мёртвая `reviewDesign`-ветка в `jobs.js`, `spendCredit`, `estimateRoomDimensions`; ошибка возврата кредита при отмене логируется как `credit_restore_failed`.
- **Фронт.** «Паспорт ремонта (PDF)» открывает `?tab=passport`; «Найти товары» скрыта до оживления procurement; реферальный баннер по HttpOnly-куке `rv_ref` через `GET /api/referral/context`; черновик генерации в localStorage + IndexedDB (JPEG ≤1 МБ, `created_at/saved_at`, «Продолжить/Начать заново», защита от гонки вкладок); цена переноса/правки до подтверждения; глобальный тост возврата кредита по `credit_txn`; ETA по стадиям; 4 пресета правок.
- **Промт.** Добавлен `docs/regression` — 20 конфигураций (5 комнат × 4 стиля), скрипт `npm run test:regression`, baseline и diff-файлы, CI-гейт. Новая секция `GEOMETRY LOCK` с дословными метрами и запретами окон/дверей/высоты/перспективы. `src/variability.js` — новизна на уровне комнаты, акцент из hex-палитры стиля, seed-ротация, avoid последних 5 рендеров. `furnitureOff` теперь берётся из `promptconfig`.
- **Пайплайн.** `room_analysis` (миграция `059`) кэширует размеры/мебель/ремонт/арт-направление/layout по фото/shell/стилю/концепту/`keepFurniture`/размерам. Арт-директор и direction слиты в один vision-вызов: без концепции — `facts_only`, с концепцией — поле `direction` в том же JSON; `designeragent.js` удалён. BBox-перенос: label+bbox в промте удаления, дифф `bbox±50%`, warn при силуэте >120%. `PARSE_AUTO` (по умолчанию off) — авто-`parseRender` после раннего done с отдельной стоимостью. Очистка комнаты вынесена на первый enqueue (асинхронно), `processRender` ждёт shell ≤3 мин, heartbeat `waiting_shell` продлевает `started_at`; миграции `060`/`061`, retry до 3 попыток. Layout без `x_cm/y_cm`, кэш по комнате, ≤5 прошлых стратегий.
- **Ревью.** Исправлены: правки в пустой комнате больше не используют shell как source; null-openings не превращаются в «0 окон»; неполный анализ не кэшируется; стоимость `PARSE_AUTO` пишется в `renders.cost_usd`; черновик не перетирает более свежий из другой вкладки; cleanup получил lease/retry; direction-история снова общая по пользователю.
- **Проверка.** `npm test` — 393 pass/1 skip; `npm run test:integration` — 69/69; web lint 0 errors + build; регрессия промтов 20/20.

## 2026-11-11 — аудит, параллельная генерация, перенос, разбор по кнопке, паспорт

- **Аудит.** `docs/AUDIT-2026-11-11.md`: карта конвейера, проблемы с доказательствами, решения владельца, этапы. Внешние источники: OpenRouter (лимиты, ошибки, Image API, живые цены), Яндекс Search API/Wordstat, Shape of AI, политика Google. room-gpt.ru недоступен из среды агента.
- **Параллельные генерации.** Глобальный advisory-lock заменён семафором (`src/imageslot.js`) с настраиваемым лимитом (`render.product_refs.v1.image_concurrency`, по умолчанию 4, env `IMAGE_CONCURRENCY`). Пауза между стартами по умолчанию 0 (было 10 с). Варианты одного пакета стартуют одновременно до лимита.
- **Ошибки провайдера.** Повторы с джиттером для 429/502/503/504; 402 `in_flight_budget` пережидает по `Retry-After`; 402 по балансу и 400 image-ошибки не повторяются.
- **Пакеты генерации.** Миграция `054`: `generation_batches`, `renders.batch_id`, `reserved_credits`, `cost_final_usd`, `breakdown_stale`, `publish_consent`, `public_prompt`. `POST /api/rooms` принимает `Idempotency-Key` и возвращает `batch_id`; новый `GET /api/batches/:id` отдаёт статусы «готово N из M». Кабинет группирует карточки по пакету, а не по комнате.
- **Первый результат раньше.** Картинка помечается готовой сразу после архитектурного QA; обзорная vision-проверка больше не блокирует показ (`ANALYZE_BEFORE_DONE=1` возвращает старое поведение).
- **Разбор по кнопке.** `ARCHITECT_ON_DEMAND` по умолчанию включён: предметы и подсказки собираются при нажатии «Разобрать интерьер по предметам». Схема разбора расширена `objects` (категория, bbox 0..1, уверенность, ограничение) — карта объектов приходит из того же вызова и включает перенос.
- **Перенос объекта.** Предпросмотр и итог используют одну геометрию (bbox + сдвиг), мелкие области рисуются поверх крупных, в попапе видна цена/лимит правки, соотношение сторон берётся у загруженной картинки. В `composeMove` добавлена мягкая тень по силуэту со сдвигом.
- **Паспорт дизайна.** `src/passport.js`: документ из разбора без новых AI-вызовов; `POST /api/renders/:id/passport` и `GET /api/renders/:id/passport.pdf` (pdfkit, DejaVu в образе). Вкладка «Паспорт» со скачиванием PDF.
- **UX выбора.** Плитки стилей: 2/3/4/5 колонок по ширине экрана, пропорция 4:3. Кнопки «Подобрать 3/5 стилей». Уровни «Старт/Про/Студия» вместо названий моделей; в разрешениях только 1K/2K/4K. Итог запуска показывает число дизайнов, уровень, разрешение, цену и стили.
- **Товары.** Hoff добавлен к ссылкам поиска в подборе; в роадмапе у каждого пункта есть «Где купить» (Hoff, Ozon, WB, Я.Маркет, `rel="sponsored"`).
- **Метрики.** `GET /api/admin/metrics` — успех, ошибки, среднее время до готовности, средняя себестоимость за период.
- **Очистка комнаты убрана из сценария.** «Сохранить мебель» теперь всегда включено; «убрать мебель» станет действием в редакторе.
- **Живые замеры (LIVE).** Пакет из 3 дизайнов: 177 с при `WORKER_CONCURRENCY=2` (третий ждал 87 с),
  132 с при 6 (все стартовали за 6 с). Себестоимость дизайна $0.051–0.053. Разбор 18 с / $0.0025,
  12 объектов. Перенос 194 с / $0.009, `composed: true`, пиксельная проверка пройдена.
- **Найденные дефекты.** Неудачная правка оставляла комнату в `rendering` навсегда — исправлено
  (`roomStatusAfterFailure`); дефолт `WORKER_CONCURRENCY` поднят 2 → 6.
- **Уровни из админки.** Подпись уровня = `render_models.label`, порядок = `sort`;
  фронт больше не придумывает названия и не сортирует модели по цене. Миграция 055
  переименовывает стартовую модель в «Старт».
- **Повтор неудачного варианта.** `POST /api/renders/:id/retry` создаёт новый рендер
  в том же пакете и списывает кредиты; правки не повторяются этим путём.
  В кабинете — «готово N из M» и кнопка «Повторить неудачные».
- **Себестоимость.** `renders.cost_final_usd` заполняется фактической стоимостью
  завершённого рендера.
- **Лимиты и мониторинг.** Три уровня конкурентности (система 8, провайдер 6, пользователь 5),
  справедливая очередь, снимок баланса OpenRouter в `/api/admin/metrics`, алерт при остатке < $5.
- **Замер 5 вариантов.** Все стартовали за 9 с, пакет завершился за 165 с, первый дизайн на 74 с.
- **Роадмап.** Промпт просит уточнять «монтаж: мастер / можно самому / сначала замер»
  и не выдумывать количества и стоимость. `GET /api/rooms/:id/roadmap.pdf` и кнопка
  «Скачать PDF» — тот же план, что на публичной странице.
- **Паспорт.** В PDF добавлено изображение дизайна; разделы названы
  «Видно на изображении», «Рекомендуем сохранить», «Требует замера».
- **Кабинет.** Миниатюры вариантов пакета с открытием конкретного дизайна,
  «Готово N из M», отдельное пустое состояние фильтров, aria-label у баланса.
- **Другой стиль.** `POST /api/renders/:id/variant` создаёт отдельный пакет и дизайн
  в выбранном стиле; в комнате — панель стилей.
- **Сравнение с фото.** Кнопка «Сравнить с исходным фото» на `ImageComparison`.
- **Избранное.** Миграция 056, `POST /api/renders/:id/favorite`, звезда в карточке.
- **Мобильная проверка.** Headless Chrome 390×844 и 1440×900: найден и исправлен
  горизонтальный скролл 17 px в шапке кабинета; страницы кабинета и комнаты без переполнения.
- **Карта объектов на 3 дизайнах.** 12 объектов в каждом, категории и уверенность;
  дверь стабильно определяется как полоса у края кадра с уверенностью 0.55–0.7.
- **SEO-задел.** `POST /api/renders/:id/public-prompt` (безопасная версия промпта),
  `POST /api/renders/:id/publish` (приватный дизайн публиковать нельзя),
  правила и кластеры — в `docs/AUDIT-2026-11-11.md`, раздел 15.
- **Отмена.** `POST /api/renders/:id/cancel` отменяет задачу в очереди и возвращает кредит.
- **Метрики воронки.** Миграция 057 `usage_events`, `goal()` дублирует события на сервер,
  агрегат по событиям в `/api/admin/metrics`.
- **Разрешения.** `/api/models` сверяет список с `/images/models/{id}/endpoints` (кэш 24 ч).
- **Роадмап.** Миграция 058: у шага есть `priority` и `who` (сам / мастер / замер), бейджи в UI.
- **Товары.** В ответе `result_type` (карточка / ссылка поиска), `search_links`, `checked_at`.
- **Паспорт.** Отделка по поверхностям строится из объектов, если её нет в анализе.
- **Доступность.** Аудит 390 px: фокус виден, безымянных кнопок нет; у поля e-mail появился aria-label.
- **Нагрузка (mock).** 10 пользователей × 5 вариантов: 50/50 без ошибок, первый результат 6 с, всё 104 с.
- **Тесты.** Unit 375 (1 skip), интеграционные 63, web build и lint зелёные.

## 2026-11-11 — документация приведена к коду

- **Единый источник истины.** Добавлен `docs/STATUS.md`: что сделано, что работает, что нет, свежие проверки, отложенные пункты.
- **Переписаны под фактическое состояние:** `README.md`, `AGENTS.md`, `docs/ARCHITECTURE.md`, `docs/API.md`, `docs/GENERATION.md`, `docs/GENERATION-FLOW.md`, `docs/PROCUREMENT.md`, `docs/ADMIN.md`, `docs/OPERATIONS.md`, `docs/ROADMAP.md`, `docs/MEMORY.md`, `docs/DECISIONS.md`, `docs/CATALOG.md`, `docs/PROMPT-RULES.md`, `docs/AI-INTEGRATION.md`, `llms.txt`; `llms-full.txt` пересобран.
- **Зафиксированы реальные ограничения:** пустая смета новых рендеров, legacy procurement не подключён, `/app` — 301, style-ref/hero-референсы и очистка выключены по умолчанию, `furnitureOff`/`catalogOn`/`styling` не доходят до промта, диск 91% и бэкап 45 ч без `db_dump`.
- **Исторические документы помечены:** `AUDIT-2026-10-26.md`, `PLAN-3H.md`, `SEARCH-SERVICE-PLAN.md`, `DESIGN-SESSION.md`.
- **Проверки:** `npm run check:copy` — ok (90 файлов); `npm run docs:llms` — 22 файла; unit/integration зелёные.

## 2026-11-11 — тестовая сетка и инварианты очереди генерации

- **Интеграционные тесты.** `test/support/` (тестовая БД `<db>_test`, фабрика приложения без listen/воркеров, хелперы сессий и комнат), `npm run test:integration` — 37 тестов: кредиты и возвраты, очередь, auth, комнаты, админ-настройки, шаринг, платежи, файлы, глобальный image-слот. `src/server.js`: `initialize()`/`app` экспортируются, `main()` запускается только при прямом `node src/server.js`.
- **CI-гейт.** `.github/workflows/ci.yml`: unit + integration (Postgres service), web lint/build, catalog pytest. В `deploy.yml` добавлен job `test`, деплой зависит от него.
- **Очередь: аренда вместо blanket-requeue.** Миграция `051`: `renders.claimed_at`, `renders.lease_expires_at`, partial-индексы `(created_at) WHERE status='queued'` и `(lease_expires_at) WHERE status='processing'`. `claimNextRender` — `FOR UPDATE SKIP LOCKED` + lease 5 минут; воркер продлевает lease каждые 30 с; `requeueProcessing` и reaper трогают только истёкшие lease / queued старше 24 ч. Миграция `053` добавляет `claimed_by`: завершение и heartbeat проверяют владельца, поэтому воркер, потерявший lease, не перезаписывает результат. Зависший `processing` дольше 60 минут падает и возвращает кредит. Вторая реплика больше не крадёт in-flight задачи; восстановление после падения — ~10 минут (lease 5 мин + цикл раз в 5 мин).
- **Пропускная способность воркера.** `WORKER_CONCURRENCY` (1–8, по умолчанию 2) — сколько рендеров обрабатывать одновременно в процессе; image-вызовы остаются сериализованными глобальным слотом, а ожидание vision-этапов перекрывается. `repair_scope` запускается параллельно с арт-директором (оба читают одно фото и не зависят друг от друга).
- **Direction без двойного вызова.** Direction-агент теперь идёт одним шагом (`maxSteps: 1`); повтор — только если JSON не распарсился, а не при пустом `prompt_en`. Второй полный вызов удваивал задержку (p50 ~34 с). Добавлены замеры `design_direction_call` (`ms`, `retried`) и `design_direction_incomplete`; `meta.design_direction.call_ms`.
- **Кэш direction на 3 варианта.** Миграция `052` — `generation_cache` (kind/key/value, TTL). На промахе генерируются N вариантов (`DIRECTION_CACHE_VARIANTS`, по умолчанию 3) параллельно, с разными focal-zone подсказками, чтобы `main_move` отличался; выбор варианта — детерминированный хэш по `sessionId`, поэтому один рендер всегда получает одно и то же направление. Новизна («не повторяй прошлые ходы») применяется при выборе из кэша, а не в ключе. TTL — `DIRECTION_CACHE_TTL_DAYS` (30), выключатель — `DIRECTION_CACHE_ENABLED`; пустой `prompt_en` кэшируется негативным маркером на сутки. Попадание отдаёт направление мгновенно (`cached: true`, `cost: null`). Ключ: стиль | концепт | комната | точные размеры | версия кода промта и версия строки в БД.
- **Глобальный image-слот.** `src/imageslot.js`: advisory lock в Postgres вокруг image-вызовов, чтобы несколько воркеров не долбили провайдера параллельно; без БД (unit-тесты) — локальная сериализация.
- **Ревью-фиксы.** Lint-гейт зелёный (правила React 19 и сгенерированные `ui/*` разведены в `eslint.config.js`); image-слот не повторяет упавший вызов и имеет ограниченное ожидание; direction при пустом `prompt_en` падает на арт-директора с учётом его стоимости; тестовая БД не пишет в S3 и отказывается от нелокального хоста.
- **Тесты.** `npm test` 361/362 (1 skip); `npm run test:integration` 45/45.

## 2026-11-10 — мульти-стиль генерация

- **Выбор нескольких стилей и концепций.** Плитки стилей в генераторе — мультивыбор; у каждого выбранного стиля — свои концепции (тоже мультивыбор). Каждая пара «стиль × концепт» — отдельный рендер и отдельное списание; у стиля без концепций — вариант «Без концепции». Суммарный лимит — 8 вариантов.
- **Тост вместо счётчика.** При клике по стилю/концепту — тост кита «Спишется N кр. за N дизайнов»; под кнопкой — «N дизайнов · N кр.», кнопка «Создать N дизайнов». Счётчик «− 1 +» удалён; попапов и подтверждений нет.
- **Данные.** `renders.style`/`renders.concept` (миграция `050`); промт строится от стиля/концепта рендера, а не комнаты; шаринг старых рендеров фолбэчит на стиль комнаты (`COALESCE`).
- **API.** `POST /api/rooms` принимает `items: [{style, concept}]` (1–8); legacy `style`+`concept`+`variants` сохранён для старых клиентов; неизвестный концепт → null; битый список → 400 до списания.
- **Тесты.** `parseVariantItems` (+4 в `test/variants.test.js`); итог `npm test` 346/347 (1 skip).

## 2026-11-10 — батч исправлений по списку Олега

- **Ошибки генерации по-русски.** Новый `src/rendererrors.js` маппит 422 (маленькое фото), 400, 429 и модерацию в понятные сообщения; сырой ответ провайдера остаётся только в логе (`raw_error`). На ошибке в генераторе и на странице комнаты появилась кнопка «Повторить»: `POST /api/rooms/:id/retry` перезапускает базовый рендер с обычным списанием (упавший кредит уже вернулся).
- **Варианты и 2K/4K.** `POST /api/rooms` принимает `variants` (1–8) и `resolution`; баланс проверяется на N × цену, каждый вариант списывается отдельно, при нехватке — 402 с `can_afford`. Резолюция хранится в `renders.resolution`, цена — в `render_models.resolution_prices` (админка → Модели), поддерживаемые резолюции — из `modelcaps`; `GET /api/models` отдаёт `resolutions` и `resolution_prices`.
- **Рефералка за покупку.** При регистрации пара только запоминается; +2 кредита пригласившему начисляются при первой успешной оплате приглашённого (`referral_rewards.rewarded`), приглашённому — ничего. Миграция `048`.
- **Шаринг.** `/s/:token` отдаёт SPA с OG/`twitter:card`-мета (`og:image` — рендер), в диалоге шаринга — брендовые иконки TG/VK/WA и хэштеги в тексте.
- **Кабинет.** «Кредиты» → «Профиль» (баланс, история платежей, рефералка, выход), «Новый дизайн» — в шапку на место «Выйти», строка статистики удалена; фильтры и поиск спрятаны за «…»; статусы цветом (ошибка — красное подчёркивание, готово — зелёный, в очереди/в процессе — синий); чекбокс акцепта при покупке убран (согласие — текстом).
- **Редактор.** Новые версии в истории сверху; при выборе объекта виден заголовок «Редактирование объекта …», при перемещении — «Перемещаем …»; на «сканере» форма прокручивается в центр; на мобильном иконки действий уходят под фото.
- **Мелочи.** Непрозрачный фон строк «Мои задачи».
- **Тесты.** `test/rendererrors`, `test/sharepage`, `test/variants`, расширены `test/referral`, `test/models`. Итог `npm test` 340/341 (1 skip); `cd web && npm run build` — зелёный. Миграции `048` (referral) и `049` (resolutions).

## 2026-11-10 — UI-кит v2 применён ко всем страницам, кроме админки

- **Токены.** `web/src/index.css`: точные цвета кита (`#ece8de` страница, `#f9f7f0` бумага, `#130f0a` чернила, `#f3680f` оранж, `#a23300` rust, `#ede9df` beige, `#c2bdb3`/`#8a847a` линии, `#be241f` ошибка, `#fbe6d6` tint). Добавлен отдельный токен `--page` (фон страницы), `--background` остался бумагой — админка не меняется.
- **Шрифты self-hosted.** Raleway 300/400, Golos Text 400/500, IBM Plex Mono 400 (cyrillic + latin) в `web/public/fonts/kit` и `public/fonts/kit`; убраны ссылки на Google Fonts из `web/index.html` и статичных страниц.
- **Компоненты кита** в `index.css`: `k-btn` (44/48/56, primary/danger/icon/overlay, тени 4→6→0, disabled), `k-field`, `k-chk`/`k-radio`/`k-switch`, `k-tabs`/`k-tab`, `k-ut`, `k-tiles`/`k-tile`, `k-card`, `k-empty`, `k-ban`, `k-note`, `k-pb`/`k-steps`, `k-badge`, `k-dz`, `k-sheet` (шторка снизу на телефоне, центр на десктопе), `k-lb`, `k-table`, `k-pl`.
- **Иконки.** Новый `KitIcon` — строго 21 иконка кита (штрих 1.5, острые углы, 20 px). Все lucide-иконки на пользовательских страницах заменены; где аналога нет — иконка убрана, осталась текстовая метка. Админка сохранила lucide.
- **Логотип v2** (`Logo.tsx`, `Logo.css`, `favicon.svg`): симметричная рамка-видоискатель, точка-«глаз», «ремонт**вижн**» строчными; мигание точки при генерации.
- **Страницы.** Home, Cabinet, Room, Procurement, Share и общие компоненты (GenerationPanel, ProcurementPanel, TaskDock, ShareDialog, ExamplesCarousel, ImageComparison, ObjectLayer, RoomRoadmap, GuideIcon) переведены на kit-разметку: шторки, табы, плитки стиля, шаги процесса, поля, пустые состояния, панель действий, липкая панель, тосты. Модалки входа и шаринга — нативные `<dialog>` без затронутой shadcn-обвязки админки.
- **Статичные страницы.** `legal.css`, `offer/privacy/prices/contacts/delivery.html`: локальные шрифты, inline-логотип v2, фокус 3 px, кнопка с kit-тенью.
- **Проверка.** `cd web && npx tsc -b && npm run build` — зелёные. Браузерный прогон 390×844 и 1366×900 по Home, Cabinet (история/кредиты), Room (редактор/разбор/закупка), Procurement, Share, генератор (фото/результат): нет горизонтального скролла, битых картинок и ошибок консоли; шрифты Golos Text / Raleway. Админка визуально не менялась.

## 2026-11-09 — финальная волна ревью (дефолт модели, env-потолок, семантика покупок, устойчивость)

- **Подсветка модели не расходится со списываемой.** `GET /api/models` отдаёт `default_key = resolveDefaultModelKey(models, getModelConfig().render)` (предпочитает строку с `model_id` runtime-модели рендера, иначе первую по `sort`); генератор инициализирует `modelKey` из `default_key`, а `model` шлёт в `POST /api/rooms` только после явного выбора карточки (флаг `modelChosen`).
- **env-потолок арт-директора.** `isArtDirectionEnabled` теперь: `ART_DIRECTION_ENABLED=false` → `false` для всех моделей, даже если у строки `render_models` флаг `true`; иначе решает флаг строки (неизвестный ключ → `true`).
- **Семантика покупок разделена.** `GET /api/credits` отдаёт и `has_purchased` (`credit_txn` с `reason='purchase'`, как `/api/me`), и `has_succeeded_payment` (`payments.status='succeeded'`). Чекбокс «Приватный режим» в генераторе включает именно `has_succeeded_payment` (серверный 403-гейт не менялся).
- **Устойчивость.** `src/mailer.js` дренирует тело Resend-ответа перед `throw` (без логирования чувствительных данных); `validateModelInput` трактует `''` как `false` для булевых полей; `isValidRecord` (`utm.ts`) требует строковые значения; `convertHeicToJpeg` получил DI для тестов; `scripts/check-copy.mjs` не падает без `web/src`.
- **Документация.** Добавлен чек-лист после миграции: [docs/ops/DEPLOY-CHECKLIST-v2.md](ops/DEPLOY-CHECKLIST-v2.md).
- Тесты: `test/models.test.js` (+4: `resolveDefaultModelKey`, env-потолок, `bool('')`), `test/utm.test.js` (+1: нестроковые значения), `test/heic.test.js` (+2: успешная конвертация через DI и русская ошибка). Итог `npm test` 311/311 (1 skip).

## 2026-11-09 — конфигурируемая скорость и per-model арт-директор

- `src/renderconfig.js`: добавлена настройка `image_min_gap_ms` (дефолт 10000 мс, целое, clamp 0–120000) в дефолты/валидацию/сохранение; экспорт `getImageMinGapMs()` (читает кеш, без БД). Фолбэк на env `IMAGE_MIN_GAP_MS` сохранён, пока `app_settings` не задаёт поле.
- `src/openrouter.js`: убран модульный `IMAGE_MIN_GAP_MS`; `withImageSlot` теперь берёт паузу через `getImageMinGapMs()` на каждом вызове — настройку можно менять в админке без рестарта.
- `src/modelconfig.js`: кеш строк `render_models` (`setRenderModelsForTests`/`loadRenderModels`) и `isArtDirectionEnabled(modelKey)` — per-model флаг `render_models.art_direction_enabled`; env `ART_DIRECTION_ENABLED=false` — глобальный «потолок» (выключает арт-директора для всех моделей, в т.ч. с включённым per-model флагом), при невыставленном/включённом env решает флаг строки модели.
- `src/artdirector.js`: `buildArtDirection` принимает `modelKey` и пропускает арт-директора, если флаг модели выключен (вместо глобальной константы `ART_DIRECTION_ENABLED`).
- `src/jobs.js`: в `buildArtDirection` передаётся `render.model_key || getModelConfig().render`.
- `src/server.js`: `loadRenderModels()` при старте и после создания/переключения моделей в админке — смена флага действует на следующие генерации без рестарта.
- UI: в админке «Генерация → Скорость» добавлено числовое поле «Минимальный интервал между image-вызовами, мс» (min 0, step 1000, подсказка «0 — без паузы; меньше 10 000 может участить 429»). Заметка об ETA вынесена в единый футер этапа генерации «Обычно 1–4 минуты. Можно закрыть вкладку — пришлём письмо, когда дизайн будет готов» (из подписи этапа «Создание дизайна» дубль убран — см. следующую запись).
- Документация: `docs/ops/speed-2026-11.md` дополнен блоком «После изменений» (конфиг настраивается; after-baseline требует новых рендеров после деплоя; платные генерации не запускались).
- Тесты: `test/renderconfig.test.js` (+4: дефолт/кламп/валидация/getter паузы), `test/models.test.js` (+3: per-model флаг, unknown → env, env false). Итог `npm test` 303/303 (1 skip).

## 2026-11-09 — baseline-замер скорости пайплайна

- Новый чистый модуль `src/speedreport.js` (без БД): `percentile(values, p)` (линейная интерполяция, p ∈ [0,1], пустой вход → null), `summarizeStages(renders, { limit })` (p50/p90/mean по `meta.<stage>.ms`, средняя себестоимость по `renders.cost_usd` + `meta.cost_breakdown`), `formatReport(summary)` (Markdown-таблица).
- Скрипт `scripts/ops/speed-report.mjs`: read-only SELECT последних N успешных рендеров (`status='done'`), печатает и пишет отчёт в `docs/ops/speed-2026-11.md`; флаги `--limit N` / `--out path`; при отсутствии `RV_DATABASE_URL` или недоступной БД пишет методику с «н/д», не выдумывая цифры; секреты не печатает.
- Baseline на локальной БД (34 успешных рендера): время этапов фиксируют только `art_direction` (p50 8.5 с), `design_direction` (p50 34 с) и `cleanup`; полное wall-clock время лежит в `renders.duration_ms` и в этот отчёт не входит. Цифры для прода — перезапуск на VPS командой `node --env-file=.env scripts/ops/speed-report.mjs`.
- Тесты: `test/speedreport.test.js` (8 DB-free тестов: процентили, пропуск отсутствующих ms/cost, limit/порядок, пустой вход, формат отчёта).

## 2026-11-09 — реферальная программа «+2 кредита обоим»

- Миграция `migrations/044_referral.sql`: таблицы `referral_codes` (один уникальный код на пользователя, `code UNIQUE`) и `referral_rewards` (`PRIMARY KEY(invitee_id)` — вознаграждение однократно на приглашённого).
- Новый модуль `src/referral.js`: `generateCode()` (8 символов из алфавита без 0/O/1/I, crypto-random), `normalizeCode` (верхний регистр + trim), `getOrCreateCode(userId)` (с повтором при коллизии), `resolveCode(code)` (код → owner user_id или null), `rewardDecision({ ownerId, inviteeId, alreadyRewarded })` (чистое решение: `self`/`already`/`ok`), `rewardPair(ownerId, inviteeId)` (атомарно: вставка `referral_rewards` с `ON CONFLICT DO NOTHING`, при вставке — по +2 кредита обоим через `grantCredits(..., 'referral', client)`), хелперы куки `rv_ref` (`referralCookieValue`/`setReferralCookie`/`clearReferralCookie`).
- `src/payments.js`: `grantCredits` принимает необязательный `client` транзакции, чтобы начисление коммитилось вместе с reward-строкой (без клиента — как раньше, через pool).
- `src/db.js`: `referralCodeByUser`, `insertReferralCode` (`ON CONFLICT DO NOTHING`), `referralCodeByCode`, `referralInvitedCount`.
- `src/server.js`: `GET /r/:code` (валидный код → cookie `rv_ref` на 30 дней, редирект на `/`; невалидный — тоже на `/`); `GET /api/referral` (auth) → `{ code, link, invited }`; после регистрации по e-mail и по Яндекс OAuth (`isNew`) читается `rv_ref`, начисляется награда, кука стирается; ошибка начисления пишется в `referral_error` и не ломает регистрацию.
- UI `web/src/pages/Cabinet.tsx`: блок «Пригласите друга — +2 кредита обоим» во вкладке «Кредиты» со ссылкой и кнопкой копирования, toast «Ссылка скопирована»; подпись причины `referral` в истории кредитов. В админке (`web/src/pages/Admin.tsx`) добавлена метка причины `referral` → «реферальная программа».
- Тесты: `test/referral.test.js` (7 DB-free тестов: формат/длина/без похожих символов/уникальность `generateCode`, нормализация кода, решения `rewardDecision`). Итог `npm test` 283/283 (1 skip).

## 2026-11-09 — уведомление «Готово» по e-mail

- Новый модуль `src/mailer.js`: общий транспорт писем (Resend API → SMTP → dev-лог) с `sendEmail({ to, subject, text, html, template })`, возвращает `true`/`false`. Вынесен из `src/auth.js`, чтобы OTP-коды и уведомления не дублировали выбор транспорта. Поведение OTP сохранено: template id для Resend (переменные кода/ttl), dev-лог кода при отсутствии транспорта; SMTP теперь получает и HTML-часть (контент тот же).
- Новый модуль `src/notify.js`: чистый шаблон `renderDoneEmail({ roomType, style, shareUrl })` («Ваш дизайн готов — ремонтвижн», опускает отсутствующие поля), `renderShareUrl(token)` и `sendRenderDoneEmail(toEmail, data)` — никогда не бросает: без транспорта пишет `email_skipped`/`no_transport`, при ошибке отправки — `email_error`, в обоих случаях возвращает `false`. Email в логи не попадает.
- `src/db.js`: `getUserById(id)` (параметризованный `SELECT id, email FROM users WHERE id = $1`).
- `src/jobs.js`: после успешного рендера (`status='done'`) вызывается `notifyOwner` (fire-and-forget): ищет email владельца комнаты, при необходимости создаёт share-токен и шлёт письмо со ссылкой на результат; ошибки пишутся в лог (`email_error`, с `room_id`/`render_id`) и не влияют на рендер.
- UI: в `web/src/components/GenerationPanel.tsx` на этапе генерации добавлена заметка с иконкой `Info` «Можно закрыть вкладку — пришлём письмо, когда дизайн будет готов».
- Тесты: `test/notify.test.js` (5 DB-free тестов: шаблон письма, опускание отсутствующих полей, кабинет без ссылки, `renderShareUrl`, пропуск без транспорта). Итог `npm test` 273/273 (1 skip).

## 2026-11-09 — единый текст отклонения загрузки + Node-20-безопасные клиентские тесты

- `src/imageupload.js`: экспортирован `UPLOAD_REJECT_MESSAGE = 'Только JPG/PNG/WebP/HEIC'` — единый источник для multer-фильтра и обработчика ошибок в `src/server.js` (раньше обработчик сравнивал со старой строкой `'Только JPG/PNG/WebP'`, из-за чего неверный тип падал в 500 вместо 400).
- Клиентские тесты, импортирующие `.ts`-хелперы (`test/heic.test.js`, `test/utm.test.js`), стали Node-20-безопасными: импорт обёрнут в `try/catch`, при неудаче (Node < 23.6 без type stripping) тесты помечаются `test.skip` с пояснением, а не роняют весь `npm test`. Полноценные клиентские тесты требуют Node ≥ 24 (локально); на Node 20 (Docker) они пропускаются.
- Тесты: `test/uploadformats.test.js` дополнен проверкой `UPLOAD_REJECT_MESSAGE`. Итог `npm test` 268/268 (1 skip).

## 2026-11-09 — клиентская конвертация HEIC/HEIF в JPEG (lazy heic2any)

- Выяснено, что sharp на сервере собран без HEVC (`sharp.format.heif.input.fileSuffix` — только `['.avif']`), поэтому серверная конвертация HEIC не срабатывает для реальных фото с iPhone. Добавлена клиентская конвертация, чтобы пользователь не упирался в серверный фолбэк с ошибкой.
- Новая зависимость `heic2any` (browser WASM, MIT) в `web/package.json`; подгружается лениво динамическим `import('heic2any')`, поэтому WASM-бандл (`heic2any-*.js`, ~1.35 МБ / 341 КБ gzip) — отдельный lazy-chunk, а основной бандл вырос на ~2 КБ.
- Новый модуль `web/src/lib/heic.ts`: `shouldConvertHeic(file)` (true для `image/heic`/`image/heif` по MIME или по окончанию имени `.heic`/`.heif`, регистронезависимо) и `convertHeicToJpeg(file)` (heic2any → JPEG `quality 0.92`, имя `<basename>.jpg`, MIME `image/jpeg`; при ошибке — русское «Не удалось прочитать HEIC… „Наиболее совместимые“»).
- `web/src/components/GenerationPanel.tsx`: `acceptPhoto` стал async и конвертирует HEIC/HEIF в JPEG до проверки типа/превью (работает и для file input, и для drag&drop; вставка осталась как была). Имя файла после конвертации обновляется на `.jpg`.
- Серверный приём HEIC/HEIF и чистый 400-фолбэк из прошлого коммита сохранены (для прямых/crafted-загрузок в обход UI); подсказка «JPG, PNG, WebP или HEIC до 15 МБ» не менялась.
- Тесты: `test/heic.test.js` (6 тестов `shouldConvertHeic`: MIME, расширение, jpeg/png/webp false, null/undefined false, регистронезависимость, пустой объект). Node 24 импортирует `.ts`-хелпер нативно (type stripping); heic2any в тестах не импортируется. Итог `npm test` 267/267 (1 skip).

## 2026-11-09 — приём HEIC/HEIF на загрузке с серверной конвертацией в JPEG

- Новый модуль `src/imageupload.js`: `UPLOAD_MIME` (маппинг MIME → расширение, `image/heic`/`image/heif` → `.jpg`), `isHeic(mimetype)` и `convertHeicIfNeeded(buffer, mimetype, { convert })`. Для JPEG/PNG/WebP буфер возвращается без изменений; для HEIC/HEIF вызывается конвертер `sharp(buffer).rotate().jpeg({ quality: 92 }).toBuffer()`. При ошибке декодирования выбрасывается `Error` с `status=400` и сообщением «Не удалось прочитать HEIC. Сохраните фото как JPG или включите в настройках iPhone „Наиболее совместимые“».
- `src/server.js`: `IMG_EXT` теперь берётся из `UPLOAD_MIME`; multer-фильтр принимает `image/heic`/`image/heif`, текст ошибки «Только JPG/PNG/WebP/HEIC»; `saveUpload` конвертирует HEIC/HEIF в JPEG до `sanitizeImage` и сохраняет результат с расширением `.jpg` и MIME `image/jpeg`. Лимит 15 МБ и поведение `sanitizeImage` не менялись.
- UI-подсказки загрузки обновлены до «JPG, PNG, WebP или HEIC до 15 МБ»: `web/src/components/GenerationPanel.tsx` (проверка типа, текст ошибки, список требований, `accept` файлового поля, подсказка перетаскивания) и `web/src/pages/Home.tsx` (FAQ и шаг инструкции).
- Тесты: `test/uploadformats.test.js` (6 тестов: маппинг UPLOAD_MIME, `isHeic`, неизменный буфер для JPEG/PNG/WebP без вызова конвертера, вызов подставленного конвертера для HEIC/HEIF, русская 400-ошибка при отказе конвертера, реальный декод HEIC пропускается без поддержки HEVC в libheif). Итог `npm test` 261/261 (1 skip).
- Ограничение: локально sharp не может ни закодировать, ни декодировать HEIC (нет HEVC в libheif), поэтому реальный декод проверяется вручную на VPS/iPhone; при недоступном декодировании пользователь видит чистую русскую ошибку 400, а не 500.

## 2026-11-09 — UTM-персистентность + цели render_error и product_click

- Новый модуль `web/src/lib/utm.ts`: first-touch UTM-персистентность. Чистые функции `captureUtmOnce({ search, storage, now })` и `readUtm({ storage, now })` хранят `{ utm, ts }` в `localStorage` под ключом `rv_utm`, TTL 30 дней, распознают `utm_source/medium/campaign/term/content` и `yclid`; `readUtm` возвращает `null` для просроченной/отсутствующей/битой записи. Браузерные обёртки `captureUtm()` и `getUtm()` защищены от отсутствия `window`/`localStorage` (SSR/тесты) и не бросают исключений.
- `web/src/lib/analytics.ts`: `goal(name, params)` подмешивает UTM в `params.utm` для всех целей, кроме `share`; сигнатура не изменилась.
- `web/src/main.tsx`: `captureUtm()` вызывается один раз при старте приложения.
- Цель `render_error`: `web/src/components/TaskDock.tsx` шлёт `goal('render_error', { room_id, stage })` при переходе задачи в `status='error'` (один раз на задачу, через ref `seenError`); `stage` берётся из `error_stage` рендера (иначе `'unknown'`). Backend: `generationDto` (`src/server.js`) и `userGenerations` (`src/db.js`) теперь отдают `error_stage`.
- Цель `product_click`: клик по ссылке товара в `web/src/components/ProcurementPanel.tsx` шлёт `goal('product_click', { source: 'procurement', url })` (без блокировки перехода).
- Тесты: `test/utm.test.js` (6 тестов: first-touch не перезаписывается, просроченная запись заменяется, `readUtm` → null для missing/corrupt/expired, пустой поиск ничего не пишет, `yclid` фиксируется). Итог `npm test` 256/256.

## 2026-11-09 — оферта и политика по факту + динамический sitemap

- `public/offer.html` приведён в соответствие с продуктом: пакеты 10/20/60 кредитов за 399/599/1 499 ₽; оплата Robokassa (основной) и ЮKassa (резервный); время создания дизайна 1–4 минуты (пункт про восстановление кредита в течение 24 часов сохранён); «1 дизайн = 1 результат + 3 бесплатные правки, каждая следующая правка — 1 кредит»; «подбор товаров — 1 кредит»; стоимость модели в кредитах — в генераторе и на `/prices`. Убрано «формирование справочной сметы», добавлено явное «Сервис не составляет смету; подборка товаров и стоимость носят ориентировочный характер». Добавлено про приватный режим (после оплаты, без примеров/галереи) и что фотографии не удаляются автоматически.
- `public/privacy.html`: платёжные сервисы Robokassa + ЮKassa (ЮKassa — резервный), текст переведён с «генерации/сметы» на «дизайн/подборка товаров», добавлен раздел «12. Приватный режим и использование результатов» (приватность — без примеров/галереи; согласие на использование в примерах — отдельная отметка; фото не удаляются автоматически).
- Новый модуль `src/sitemap.js`: чистая функция `buildSitemapXml({ staticEntries, articles, baseUrl })` с XML-экранированием (`escapeXml`), статические страницы `/, /prices, /delivery, /privacy, /offer` + опубликованные статьи (`status='published'`, `lastmod` из `created_at` в формате `YYYY-MM-DD`, фолбэк — сегодня). Статический `public/sitemap.xml` удалён; маршрут `GET /sitemap.xml` (`src/server.js`) возвращает `application/xml`.
- `scripts/check-copy.mjs`: `public/offer.html` и `public/privacy.html` выведены из исключений (теперь проходят проверку); послабление «смета» на оферте сужено до явной фразы «Сервис не составляет смету». Тест `test/copycheck.test.js` дополнен кейсом про общее «не … смета».
- Правки по ревью: `/offer` переведён с `noindex` на `index, follow` (публичная юридическая страница индексируется, `<!--noindex-->` вокруг реквизитов сохранён); ссылка на «Услуги и цены» в оферте стала кликабельной (`<a href="/prices">`); статические записи sitemap получили фиксированный `lastmod` 2026-11-09 (файл не «дёргается» ежедневно), а у статей `lastmod` берётся из `published_at || created_at`.
- Тесты: `test/sitemap.test.js` (9 тестов: объявление/urlset, опубликованная статья, отсев неопубликованных, `/offer`, фиксированный lastmod статических записей, приоритет `published_at`, фолбэк lastmod, экранирование `&<>"'`). Итог `npm test` 250/250.

## 2026-11-09 — честные тексты «дизайны вместо генераций» + авто-проверка

- Новый скрипт `scripts/check-copy.mjs` (`npm run check:copy`) + тест `test/copycheck.test.js`: падает (exit 1) на слова «генераци…» и фразу «реальные товары» в пользовательских текстах (`web/src/**/*.{ts,tsx}`, `web/index.html`, `public/*.html`); слово «смета» запрещено, кроме `public/offer.html` в отрицательной формулировке и строк с пометками «демо-пример»/«демонстрационный пример». Для `.ts/.tsx` перед проверкой убираются `//` и `/* */`-комментарии (строки не трогаются); чистая функция `findCopyViolations(files)` тестируется без I/O. Исключены из проверки: `Admin.tsx` (админ-консоль), `public/app.html` (устаревший редактор `/app`, 301 на главную) и `offer.html`/`privacy.html` (Task 0.8 уберёт их из исключения).
- Пользовательские тексты переведены на «дизайн»: `web/index.html` (title/description/keywords/OG/twitter/JSON-LD — 10/20/60, «2 бесплатных дизайна», «3 бесплатные правки», «подбор товаров и ориентировочная стоимость»), `Home.tsx` (герой «Фото → дизайн → план ремонта», «10 дизайнов и до 30 правок — 399 ₽», «3 правки бесплатно», «Бюджет до генерации» → «Класс материалов», блок примера с бейджем «Демонстрационный пример · не оферта»), `prices.html` (пакеты 10/20/60, «1 дизайн = результат + 3 бесплатные правки», подбор товаров 1 кредит, цена модели в генераторе), `GenerationPanel.tsx` («Генерация кадра» → «Создание дизайна» и остальные «генераци…» → «дизайн»), `Cabinet.tsx`, `Room.tsx`, `TaskDock.tsx`, `delivery.html`.
- `README.md`, `llms.txt`: числа 10/20/60 и модель биллинга «1 дизайн = результат + 3 бесплатные правки».
- Проверка: `node --test test/copycheck.test.js` 7/7; `node scripts/check-copy.mjs` ok (81 файл); `npm test` 239/239; lint без новых ошибок; build OK.

## 2026-11-09 — подбор товаров в отдельной вкладке

- Новый маршрут `/room/:id/procurement` (`web/src/pages/Procurement.tsx` + роут в `web/src/App.tsx` + статический маппинг в `src/server.js`) открывает подбор товаров отдельной страницей, не блокируя вкладку генератора.
- Компонент `web/src/components/ProcurementPanel.tsx`: показывает рендер, кнопку «Запустить поиск» (если товаров ещё нет), честный прогресс «Обычно 10–60 секунд. Не закрывайте вкладку — иначе поиск прервётся» (шаги + индикатор `.rv-progress`) и список находок (название/цена/ссылка в магазин) с горизонтальным скроллом карточек на мобильном.
- Кнопка «Найти товары» в генераторе (`web/src/components/GenerationPanel.tsx`, вкладка «Товары») стала ссылкой `target="_blank" rel="noopener noreferrer"` на `/room/:id/procurement`; при `products_enabled=false` — неактивная кнопка «Подбор выключен». Inline-вывод уже найденных товаров в генераторе сохранён.
- Backend API без изменений: `POST /api/renders/:id/product-search` работает как раньше (синхронный вызов, ~10–60 с), страница выбирает последний готовый рендер через существующий `GET /api/rooms/:id`.
- Тесты: `npm test` 232/232; `npm run build` OK; lint — прежние 11 ошибок в `ui/*`/`Admin`, новых нет.

## 2026-11-09 — админка «Модели» и выбор модели в генераторе

- Админка (`web/src/pages/Admin.tsx`, секция «Модели») получила CRUD таблицы `render_models`: таблица (метка, `model_id`, кредиты, арт-директор, активность, порядок) и форма создания/редактирования с заметкой «1 кредит ≈ 40 ₽; если модель дороже ~15–20 ₽ за рендер — ставьте 2 кредита».
- Новые маршруты `GET/POST /api/admin/models` и `POST /api/admin/models/:id/toggle` (upsert по `id`, переключение `active`); валидация — чистый хелпер `validateModelInput` в `src/modelconfig.js` (id — латиница/slug, credits ≥ 1, булевы поля принимают строковые формы).
- `src/db.js`: `createOrUpdateRenderModel`, `toggleRenderModel` (параметризованный SQL).
- Генератор (`web/src/components/GenerationPanel.tsx`): карточки выбора модели из `GET /api/models` (цена «N кр.», выбор по умолчанию — первая); при правке карточки заблокированы с подписью «Модель — от родительского дизайна»; галочка «Приватный режим» активна только при `has_purchased` из `GET /api/credits` (иначе disabled с подписью «Только на платных пакетах»). `model` и `private` уходят в `POST /api/rooms` (только для новых дизайнов).
- `POST /api/rooms` корректно читает `private` из multipart/form-data (строки `'1'`/`'true'`) и проверяет право на приватность на сервере: если `private` запрошен, а `hasSucceededPayment` = false → `403 { error: 'Приватный режим доступен после покупки пакета' }` (чистый хелпер `privateAllowed` в `src/modelconfig.js`). Генератор шлёт `model` только если пользователь явно выбрал карточку (иначе работает серверный дефолт).
- Тесты: `npm test` 232/232 (юнит-тесты `validateModelInput` и `privateAllowed`).

## 2026-11-09 — списание по новым правилам (per-model цена + 3 бесплатные правки)

- `enqueueRenderWithCredit` (`src/payments.js`) списывает кредиты по новым правилам: корневой рендер — `modelCredits` по модели, правка — первые `FREE_EDITS = 3` бесплатны (`delta = 0`, без записи в `credit_txn`), четвёртая и далее — 1 кредит. Fail closed: некорректный счётчик правок трактуется как платная правка.
- `INSERT INTO renders` дополнен колонками `root_render_id, model_key, model_credits, is_private`: у корня `root_render_id` = собственный id, у правки — `root_render_id` родителя (у старых цепочек с NULL — id родителя). Приватность правки наследуется от родителя независимо от тела запроса.
- Чистые хелперы в `src/billing.js`: `chargeForEnqueue({ iteration, editCount, modelCredits, balance })` → `{ ok, delta | needed }`; `rootEditCountSql(rootRenderId)` — параметризованный SQL счёта правок корневого дизайна.
- `enqueueRender` (`src/jobs.js`) и вызовы в `src/server.js` (корень и правка) прокидывают `modelKey`/`modelCredits`/`isPrivate`; новая логика выбора модели в server.js не добавлялась. Причины транзакций не менялись (`'render'` / `'iterate'`), `restoreCreditForRender` работает без изменений.
- Тесты: `npm test` 222/222.

## 2026-11-09 — API моделей и приватность рендеров

- `GET /api/models` теперь отдаёт модели рендера из таблицы `render_models` (активные, по `sort`): `{ models: [{ key, label, credits }] }`, где `key` — короткий `id`.
- `POST /api/rooms` принимает `model` (опционально) и `private` (boolean). Явная неизвестная/неактивная модель → `400 { error: 'Модель недоступна' }`; дефолт — активная модель с `model_id` текущего render-движка, затем первая активная по `sort`, иначе `{ key: null, credits: 1 }`.
- `POST /api/rooms/:id/iterate` игнорирует клиентские `model`/`private`: правка наследует `model_key`/`model_credits`/`is_private` от родительского рендера.
- `GET /api/credits` добавляет `has_purchased` (успешный платёж в `payments` со статусом `succeeded`).
- Чистые хелперы в `src/modelconfig.js`: `resolveModelSelection`, `inheritPrivate`, `modelCreditsOrOne`; `src/db.js`: `listRenderModels`, `getRenderModel`, `hasSucceededPayment`.
- Тесты: `npm test` 217/217.

## 2026-11-09 — эксплуатационная готовность: бэкапы, restore, мониторинг, runbook

- Добавлены `scripts/ops/`: `backup.sh` (pg_dump + tar.gz + manifest + rclone + retention), `restore-verify.sh` (restore в чистую временную БД), `daily-check.sh` (health, диск, контейнеры, бэкапы, `render_error`, платежи, 429, TLS), `smoke.sh`.
- Добавлены `docs/ops/`: бэкап/restore, мониторинг, откат релиза, runbook инцидентов, чек-лист G4/G8.
- На проде снят дамп БД (1.3 MB) и архив файлов (254 MB, 952 записи); restore в чистую БД `postgres:16-alpine` — **PASS**: 42 таблицы, users=6, rooms=119, renders=156, payments=15, products=110, migrations=44. Протокол: `docs/ops/drills/2026-11-09.md`.
- Прод только читался: приложение, БД и `.env` не менялись, деплой не запускался. Обнаружено: cron/бэкапов нет, диск занят на 86%, внешнего монитора и алертов нет.
- G4 не закрыт: нужна копия вне VPS (таргет + ключи). G8 не закрыт: нужен внешний uptime-монитор и канал алертов. Включение cron/rclone и тестовая остановка health требуют разрешения владельца (см. `docs/ops/CHECKLIST-G4-G8.md`).
- Проверки: `bash -n` всех скриптов, локальный цикл backup → restore PASS, боевой restore PASS, `smoke.sh` на проде PASS. `npm test` не запускался: код приложения не менялся.

## 2026-11-09 — growth-аудит и план первого коммерческого теста

- Добавлен `docs/launch/GROWTH-TEST.md`: сегмент, конкуренты и альтернативы, 3 оффера, план тёплого и поискового теста, требования к лендингу, воронка и экономика, доступы и бюджет.
- Вывод: обещание «реальные товары и смета» нельзя использовать до P0-2/A-16; первый оффер — «дизайн + план ремонта» (RAL, розетки, что менять). Платный поиск для пакета 399 ₽ требует конверсии клик → покупка ≥13% при CPC 30 ₽, поэтому первый тест — тёплый, без медиабюджета.
- В `docs/launch/BACKLOG.md` добавлены GTM-1…GTM-6 (лендинг, оферта, аналитика, тёплый тест, поисковый тест, кейсы).
- Проверено: прод-оферта всё ещё содержит 99/229 ₽, «ЮKassa», «30–60 секунд»; лендинг обещает реальные товары; sitemap без статей. Код не менялся, реклама/платежи/генерации не запускались.
- Тесты не запускались: изменение только в документации.

## 2026-11-08 — новый логотип

- Логотип «Ремонтвижн» заменён на новый знак (разомкнутая рамка + словесный знак) из присланного SVG; рамка — акцентным оранжевым, как основная кнопка. Компонент `web/src/components/Logo.tsx` используется на главной, в кабинете, комнате, публичном шаринге и админке.
- Статические страницы (`public/*.html`, `/app`) и страница ошибки сервера показывают `/logo.svg`; обновлён `favicon.svg`.
- Логотип в шапке анимирован по референсу «сборка + мигающая точка»: уголки рамки защёлкиваются, буквы поднимаются, «вижн» загорается оранжевым, в центре рамки мигает точка. При `prefers-reduced-motion` анимация и точка отключаются.
- Собран `web/dist`.
- Проверка: `npm run build` OK. `npm run lint` по-прежнему падает на старых правилах в `components/ui/*`, `TaskDock` и `Admin`; новых ошибок нет.

## 2026-11-08 — Яндекс.Метрика

- Счётчик `114132104` (webvisor, clickmap, ecommerce) добавлен в оболочку SPA (`web/index.html`) и в старый редактор `/app` (`public/app.html`).
- Клиентские переходы React Router учитываются компонентом `Metrika` через `ym('hit')`; первый хит отправляет `init`.
- Ключевые цели (helper `web/src/lib/analytics.ts`): `signup`, `login`, `generator_open`, `render_start`, `render_done`, `edit_request`, `buy_click`, `purchase`, `share`. OAuth-редирект помечается `?auth=yandex&new=1|0`, фронт отправляет цель и чистит параметр.
- Политика конфиденциальности обновлена под Метрику (редакция `2026-11-08.1`): добавлены данные веб-аналитики, Webvisor, cookie и Яндекс как получатель данных; убрана фраза «аналитические cookie не используются».
- Тесты: `npm test` 194/194; build OK.

## 2026-11-08 — вход через Яндекс ID (OAuth)

- Серверный OAuth Яндекса: `POST /api/auth/yandex/start` (создаёт одноразовый `state` + HttpOnly-cookie, проверяет согласия и возвращает URL авторизации) и `GET /api/auth/yandex/callback` (обмен `code`, профиль через `login.yandex.ru` с заголовком `OAuth`, установка нашей сессии).
- Ключи — `YANDEX_CLIENT_ID`/`YANDEX_CLIENT_SECRET` в `.env`; redirect URI в приложении Яндекса должен точно совпадать с `${APP_URL}/api/auth/yandex/callback`.
- Склейка аккаунтов: сначала по `auth_identities(provider='yandex', provider_sub)`, затем по e-mail, иначе новый юзер с теми же 2 кредитами за регистрацию. Согласия пишутся в журнал теми же `recordAcceptances`.
- Миграция 042: таблица `oauth_states` (state, provider, consents, redirect_to, TTL). Повторный callback по тому же state отклоняется.
- В UI (главная и кабинет) единая форма входа по референсу: бейдж «2 бесплатные генерации», кнопка Яндекса, разделитель «или по почте», поле и «Получить код для входа». Три чекбокса заменены одной строкой-согласием (вариант A, трансграничная передача упомянута), флаги согласий уходят при клике. Ошибка входа возвращает на страницу с `?auth_error=yandex`.
- Заголовок формы адаптивный (`text-2xl/3xl` на мобильном), длинное слово переносится: на 320–390px нет горизонтального скролла.
- Тесты: `npm test` 194/194; build OK. Требуется секрет приложения Яндекса в `.env` для боевого запуска.

## 2026-11-07 — расчёт расстановки до промта

- **Новый планировщик v2** (`src/layoutagent.js` + промт `layout` v6): координатная расстановка по фото, размеры — рабочая оценка арт-директора, проёмы распознаются по фото, неподтверждённое — в `assumptions`/`validation.unverified`. Не требует обмерного плана.
- **Детерминированная проверка расстановки** (`src/layoutfit.js`) перед сборкой промта: считает глубины мебели по `size_cm`, проверяет сумму + проход 60 см по ширине комнаты.
- **Правило по ширине:** ≥4 м — поперёк можно до 3 предметов (два у стен + центральный); <4 м — только 2, сумма их глубин ≤1.3 м, центральный стол удаляется из плана до промта. Упоминания стола вычищаются из зон/циркуляции и из art direction.
- **Удаление бережное:** первыми убираются необязательные предметы (priority 2–3); обязательные priority 1 (диван, ТВ-тумба, хранение) не выкидываются.
- В промт добавляются **жёсткие ограничения мебели**, которые перекрывают art direction.
- Промты `designer` v4 и `layout` v4: правило 4 м / 1.3 м.
- **Пост-рендер Architecture QA выключен по умолчанию** (`ARCHITECTURE_QA_ENABLED/ENFORCE=false`) — по запросу; контроль теперь до промта.
- Тесты: `npm test` 191/191; build OK.

## 2026-11-07 — док задач на всех страницах и защита от зависаний

- **Док «Мои задачи» виден на всех страницах** приложения (не только `/` и `/cabinet`).
- **Клик по задаче скрывает её** и ведёт в комнату; крестик доступен и у активных задач.
- **Зависшие задачи не висят вечно:** `running` старше 10 минут скрывается в `/api/my/generations` (псевдо-задачи разбора/роадмапа).
- Тесты: `npm test` 184/184; build OK.

## 2026-11-07 — влезаемость мебели и сессия агентов

- **Планировщик теперь работает и для пустых комнат.** Пустота определяется по `existing_furniture` из арт-директора (при `keep_furniture=true`); если старый промт не вернул поле — уточняется через `analyzeRoomBrief`. Для пустой комнаты рендер-промт переключается в режим «обставить с нуля по LAYOUT PLAN».
- **Жёсткая проверка влезаемости** в `layoutprompt.js`: сумма габаритов вдоль стены + проход 60 см ≤ размер комнаты; обеденный стол добавляется только если влезает; иначе не добавляется.
- **`scaleplan.js` усилен**: для узкой гостиной запрещён полноценный обеденный стол, добавлена проверка суммы по ширине.
- **Сессия агентов:** `callAgentJson`/`callAgentWithTools` принимают `sessionId` и `previousResponseId`, возвращают `responseId`; `visionJson` принимает `session_id`. В `meta.render_session` пишется `render:<id>` и пробрасывается во все агенты.
- **Разбор и роадмап получают контекст** первого цикла (`design_direction`, `repair_scope`, `layout_plan`, размеры) + `sessionId`, чтобы не переизобретать решения.
- Промты `designer` v2 (поле `existing_furniture`) и `layout` v2 (правила влезаемости) активированы.
- Тесты: `npm test` 183/183; build OK.

## 2026-11-07 — роадмап ремонта

- **Таб «Закупка» (роадмап покупок)**: ИИ по кнопке собирает только то, что нужно купить, по этапам в порядке закупки (электрика → сантехника → стены/фартук → пол → потолок → освещение → окна/двери → техника → мебель и финиш). Без демонтажа и работ.
- Карточки с чекбоксом «куплено», комментарием и своими строками.
- **Деактивация «Не нужно»** вместо удаления у ИИ-позиций; жёсткое удаление — только для своих строк. Прогресс «Куплено N из M» по активным пунктам.
- **Гейтинг:** полный роадмап только у купивших кредиты (`has_purchased`); бесплатным — скелетон 60% + CTA на покупку.
- **Backend:** промт `roadmap`, `src/roadmapdata.js`, `src/roadmap.js`, `POST /api/renders/:id/roadmap`, таблица `roadmap_items`, эндпоинт правок; задача в доке; публичный шаринг read-only.
- Тесты: `npm test` 182/182; build OK.

## 2026-11-07 — разбор интерьера по кнопке

- **Вкладка «Разбор интерьера»**: сверху — **«Авторский бриф»** от архитектора (`rooms.design_direction`: концепция, настроение, акцент, материалы, фокус), ниже — **«Что подобрать»**.
- **5 карточек**: цвет-квадратик (если цвет очевиден), название, «Сохранить: …», «Уточнить: …» и строка **«Почему важно»** (контраст, повторение, свет, тепло).
- **«Световой дизайн»** — как применить общий/рабочий/акцентный свет в этой комнате, температура и «почему это работает»; рядом статические принципы (слои, 2700–3000K, CRI ≥ 90, диммеры).
- **«Цвета (RAL)»** — крупные свотчи с HEX/RAL и пояснением «Почему», **«Розетки и свет»** — список архитектора, как раньше.
- Убраны «Стиль», «Главное», «Что включить в расчёт», «До заказа», «С чего начать».
- **Backend:** промт `breakdown` v5 (подбор + свет), версия контракта 4; старый кэш пересобирается. `POST /api/renders/:id/breakdown` без кредита.
- Тесты: `npm test` 181/181; build OK.

## 2026-11-07 — фиксы редактора, версий и кабинета

- **Все версии в истории.** `GET /api/rooms/:id/versions` отдаёт базовую версию и все правки с анализом; `GenerationPanel` загружает их списком, а не только последний рендер.
- **Выбор версии меняет изображение** и данные вкладки «Дизайн»: клик по версии запрашивает `/api/rooms/:id?render_id=…`.
- **Таск-док скрыт на `/room/:id`**, чтобы задача не оставалась поверх открытой комнаты.
- **Блоки правок** собраны из существующего стиля панели (solid borders, segmented-кнопки, `action-primary`), максимум 3; кнопка «Добавить правку» со счётчиком «N из 3», запуск — «Применить»; удаление правки — крестик, при наведении оранжевый; быстрые правки показываются сразу все: на мобильном — горизонтальный слайдер, на десктопе — сетка; добавлены подписи «Прикрепить референс» и «Текст изменения», оранжевые иконки загрузки/буфера и короткая подпись «Из буфера» на мобильном; нумерация «1)» убрана из названия правки.
- **Кабинет:** у карточек добавлен `min-w-0` — на 390px колонка больше не распирается до 1919px, горизонтального скролла нет.
- **Редактор:** убран дисклеймер о том, что подборка товаров и стоимость ориентировочные.
- Тесты: `npm test` 167/167; build OK.

## 2026-11-07 — страница комнаты, табы «Редактор/Дизайн», публичный «Дизайн»

- **Новая страница `/room/:id`** для владельца: состояния «в процессе» (функции недоступны), «ошибка», «готово».
- **Два таба.** «Редактор»: изображение, скачать/во весь экран/поделиться, быстрые правки + своя правка, версии. «Дизайн»: направление, планировка, план ремонта, размеры/объектив, RAL, розетки, «что изменить», «что дальше».
- **Дубли убраны:** `final` показывается только как «что дальше»; палитра направления и RAL — раздельно.
- **Кабинет:** карточка ведёт на `/room/:id`, добавлена иконка «Поделиться»; старая модалка остаётся легаси-путём (`?room=`).
- **Таск-док** ведёт на `/room/:id`.
- **Публичная `/s/:token`:** добавлен блок «Дизайн» (направление + RAL), без правок и товаров.
- **Backend:** `layout_plan` в DTO комнаты, `design_direction`/`surfaces` в публичном DTO, маршрут `/room/:id`.
- Тесты: `npm test` 166/166; build OK.

## 2026-11-07 — исправления по продуктовому аудиту

- **F-01.** Себестоимость (`$` и breakdown) убрана из кабинета; `cost_usd`/`cost_breakdown` убраны из пользовательских DTO.
- **F-02.** На главной «30–60 секунд» → «1–4 минуты», синхронно с экраном генерации.
- **F-03.** Смета остаётся по кнопке, но CTA «Собрать смету» стал основным; текст на главной уточнён («товары и смета по кнопке»).
- **F-04.** Единая формулировка «2 кредита: два дизайна или дизайн + правка» (главная, /prices, meta/FAQ).
- **F-05.** Панель генератора открывается без входа; логин требуется на генерации, состояние панели сохраняется.
- **F-06.** `/api/me` для анонима — `200 null` без console error.
- **F-07.** Типы комнат видны до загрузки фото (disabled + подсказка).
- **F-08.** На шаге сметы добавлена подсказка при свёрнутых табах.
- **F-09.** Согласия не менялись — нужна юридическая проверка.
- **F-10.** Соцдоказательство — нужен реальный контент от владельца.
- **F-11 (новое).** Публичная оферта расходится с фактическими условиями (неактивные пакеты 2/99 и 5/229, ЮKassa вместо Robokassa, «30–60 секунд»). Не менялась без согласования.
- **Реквизиты скрыты из индексации.** Имя и ИНН убраны из футеров всех страниц (заменены ссылкой «Реквизиты»), из тела политики конфиденциальности и из SPA-бандла. Полные реквизиты остались только на `/contacts` и в `/offer`; обе страницы переведены в `noindex, nofollow` и обёрнуты `<!--noindex-->` + `data-nosnippet`; `/offer` и `/contacts` убраны из sitemap.
- Тесты: `npm test` 166/166; build OK.

## 2026-11-05 — архитектор-планировщик, пустая комната больше не «стол + стул + шкаф»

- **Причина повторов.** Для пустой комнаты промт буквально требовал «Keep the same functional zones as the source photo; do not change the room layout», а `ROOM RULES` кабинета разрешали только desk/office chair/shelving. Модель честно рисовала этот минимум каждый раз.
- **Планировщик.** Новый агент `layout` (`src/layoutagent.js`, версионируется в админке): по фото/пустому каркасу, размерам, стилю и концепции предлагает `strategy`, `zones`, `items` (5+), `circulation`, `focal_point`, `avoid`. Результат вставляется в промт блоком `LAYOUT PLAN`.
- **Пустая комната разморожена.** При `keep_furniture=false` промт больше не требует сохранять старую планировку: «The room is empty. Furnish it from scratch…», проходы 60–90 см, нельзя блокировать окна/двери/радиаторы и сводить комнату к одному столу+стулу+шкафу. Для комнат с мебелью поведение прежнее.
- **Админка.** Вкладка «Архитектор» → «Планировщик»; промт редактируется и версионируется.
- Тесты: `npm test` 166/166; build OK.

## 2026-11-05 — стиль × концепт, новый агент-дизайнер, отказ от товаров в кадре

- **Новые 10 стилей.** Каталог из `designer-agent-instruction-v1`: `minimalism, scandinavian, japandi, loft, neoclassic, eco, dark_contemporary, art_deco, mediterranean, memphis_accent` с палитрой base/support/dark/accent и материалами. Миграция `040_design_styles_concepts.sql` канонизирует ключи, вставляет 10 стилей и скрывает старые (`active=false`); старые комнаты и рендеры не ломаются.
- **10 концепций.** Таблица `concepts` — текстовые карточки (главный ход + спокойные зоны): `accent_block, monochrome_depth, heavy_light, light_sculpture, nature_focus, graphic_rhythm, asymmetric_balance, tactile_base, one_exception, horizontal_division`. Матрица совместимости: 83 ok / 10 weaken / 7 conflict (`src/designdata.js`).
- **Выбор пользователя.** Фото → стиль → концепция (✗ пары disabled, «~» помечены «ослабленная форма»). Кнопка «На усмотрение ИИ» — случайная ok-пара без повторов; реестр `design_registry` помнит пары по пользователю.
- **Новый агент-дизайнер.** `src/designeragent.js` + версионируемый кинд `direction` в админке. После выбора style×concept собирает `DesignDirection` без фото: main_move, palette_hex, focal_point/zone, quiet_areas, materials_story, prompt_en. Старый свободный арт-директор остаётся fallback-ом за `DESIGN_DIRECTION_ENABLED`; размеры и объектив по-прежнему оценивает фото-проход.
- **Товары в кадре убраны.** `product_refs`/`product_plan` и шаг «Товары в кадре» удалены из генерации, DTO и UI («Что вошло в дизайн»). Подбор товаров по рендеру для сметы сохранён.
- **UI результата.** Блок «Направление дизайна» показывает концепцию, главный ход, палитру, материалы и фокус.
- Тесты: `npm test` 159/159; build OK; миграция проверена на копии схемы (10 активных стилей, 10 концепций, `design_registry`).

## 2026-11-05 — строитель и рецензент, промты в админке, удаление style reference

- **Проход A — строитель.** `buildArtDirection`/`buildRepairScope` получает original_photo и cleaned_shell (если очистка включена), возвращает `repair_scope`: пол, потолок, стены, двери, окна, хранение, направление. Арт-директор при очистке читает пустую комнату, а не оригинал.
- **Проход B — рецензент.** `reviewDesign` возвращает `changes` по слоям `floor, walls, ceiling, doors, windows, light, furniture, storage, textile`; декор, арт, ковры и микроперестановки отфильтровываются. Быстрые правки в UI берутся из `changes`; полный список — на шаге «Что можно изменить».
- **REPAIR SCOPE в промте.** При наличии `repair_scope` промт разрешает менять пол/потолок/двери/окна по действию, а не сохранять старую отделку. При `keep` элемент сохраняется; `null` — работы не выдумываются.
- **Промты в админке.** Новая вкладка «Архитектор»: версии designer/builder/reviewer/criteria, активация, сброс к дефолту. Активные версии сидятся и кэшируются; JSON-контракт валидируется в коде.
- **`repair_scope` в UI.** На шаге «Что можно изменить» отдельный блок «План ремонта»: пол/потолок/стены/двери/окна с действием и объяснением, плюс список хранения.
- **Статус рецензии.** `analysis.architect.status = ready|failed`; при сбое рендер сохраняется, UI не выдаёт пустоту за «всё хорошо». Если у старого рендера нет `changes`, UI строит подсказки из `layers`.
- **«Оставить мебель» удалено.** Остался один чекбокс «Очистить». `keep_furniture` вычисляется из него: очистка включена → пустая комната, выключена → сохраняем мебель. Арт-директор при очистке получает cleaned shell и инструкцию проектировать с нуля.
- **Старый procurement удалён из пользовательского пути.** Удалены `ProcurementPanel`, маршруты `/api/renders/:id/procurement` и `/api/procurement/:id`, воркер procurement. Старые `/buy/:id` и таблицы оставлены для истории.
- **Style reference удалён из воркера.** Пользовательская ветка `room.style_ref_path` убрана; админские референсы стилей работают. Колонка/старые файлы — отдельная миграция позже.
- **Мёртвые модули удалены:** `designoffers.js`, `catalogseed.js`, `/vision-agent` в catalog-service (рабочий агент — Node в app).
- Тесты: `npm test` 148/148; build OK. Живой тест: строитель вернул `repair_scope` (стены/потолок/двери/хранение), рецензент — 4 крупных изменения без микродекора.

## 2026-11-05 — быстрые правки в форме, поиск через MCP, чистка демо-каталога

- **Поиск товаров — по кнопке через MCP-агента.** `POST /api/renders/:id/product-search` запускает агента в app-контейнере: он смотрит на сгенерированный рендер и вызывает инструменты каталога (`search_offers`, `resolve_category`, `list_categories`, `get_offer`), возвращая реальные `offer_id`. Агент работает в приложении, потому что catalog-контейнер не может ходить в OpenRouter напрямую (403), а app уже использует рабочий прокси. Отдельный кредит не списывается — входит в кредит генерации. Автоматический `matchDesignOffers` после рендера убран.
- **Быстрые правки перенесены в форму редактирования.** Хардкод `refinePresets` удалён. В «История правок → Быстрые правки» показываются первые 3 действия архитектора по `impact`, кнопка «Ещё N», на мобиле — горизонтальный скролл. Клик подставляет текст в «Что изменить» и раскрывает форму с файлом/вставкой/ссылкой, до 4 референсов.
- **Убрано лишнее из результата:** «Что видно на фото», большой блок «Разбор архитектора / Что влияет на интерьер», старый «Что улучшить» (`analysis.suggestions`).
- **Демо-каталог выключен из нового пути:** `seedCatalog()` больше не запускается при старте, мёртвый `matchCatalog` удалён. Таблица `products` остаётся только для старых рендеров.
- **Таймаут image-вызова увеличен до 300 с.** Живой рендер оборвался через 150 с (`The operation was aborted`) — FLUX с 4 product refs не успевал. Теперь лимит 300 с и один повтор при таймауте; UI ждёт до 20 минут.
- **OpenRouter Agent SDK.** Агент подбора товаров переведён на `@openrouter/agent`: `callModel` сам крутит tool-loop, тулы каталога типизированы Zod, параллельные вызовы, `stepCountIs` + `maxCost`; HTTP идёт через `proxyFetch` (иначе 403). Строитель и рецензент используют `callModel` с `json_object` + локальной Zod-валидацией (`agentcontracts.js`). Добавлены жёсткие проверки `visible` для дверей/окон.
- **SDK на проде:** подбор товаров — 16 предметов, 30 офферов, 96 с; строитель/рецензент — 57 с, двери/окна `null` при отсутствии явных признаков, 5 изменений, стоимость $0.0048. Понадобился фикс: `node-fetch` Response конвертируется в web `Response`, иначе SDK падал на SSE-ответе.
- **UI результата v2.** Очистка запускается автоматически при включённом чекбоксе; кнопка «Подготовить очищенную комнату» убрана. Этапы генерации динамические: «Очистка» и «Товары в кадре» показываются только если реально выполняются. После «Готово» — страница комнаты с горизонтальными табами (Ремонт / Что изменить / Товары / Палитра / Розетки / Итог), по умолчанию всё свёрнуто, открыт только один. В товарах — «Поиск товаров», карточки 160×160 с горизонтальной прокруткой и выбором в список без общей суммы. «Открыть в кабинете» и «Найти товары» из редактора убраны. Добавлен блок «Что вошло в дизайн» по `meta.product_refs`. Строка «Класс · подборка 0 ₽» скрыта, быстрые правки ограничены по ширине.
- Тесты: `npm test` 148/148; build OK.

## 2026-11-04 — архитектор сам определяет габариты и объектив, товары в админке

- **Габариты возвращены в генерацию, но их определяет архитектор.** `buildArtDirection` теперь возвращает `room_dimensions` (ширина/длина/высота + confidence) и `lens` (фокусное, wide/normal/tele, дисторсия, коррекция). Пользователь размеры не вводит: оценка уходит в `buildPrompt` и `renders.meta.room_dimensions_estimate`.
- **Учёт объектива.** В промт арт-директора добавлено: широкий угол растягивает ближний план и углы, нельзя принимать это за реальную длину; нормальный/теле объектив сжимает пространство; корректировать метры по вертикалям, двери 2.0–2.1 м, кровати 2.0 м, плитке. Живой тест на фото спальни: оценка 2.8 × 3.9 × 2.7 м при факте 3.0 × 4.2 × 2.6 м, объектив 16 мм wide, сильная дисторсия, стоимость $0.00377.
- **Товары — в админке, не у пользователя.** Пользовательский чекбокс убран. Новый админский выключатель `product_matching_enabled` (по умолчанию включён) управляет подбором после генерации. «Товары в базовом кадре» остаются отдельным выключателем и выключены: A/B показал риск для архитектуры.
- **Базовый промт сохраняет поведение A/B:** `products: []`, `useCatalog: false`. Каталог подключается только после рендера.
- **Подсказки архитектора — на русском** для всех пользовательских полей: strengths, issues, hints, layers, electrical, summary. Подсказки теперь приходят слоями (`walls`, `floor`, `furniture`, `light`, `ceiling`, `textile`, `decor`, `storage`, `appliances`, `art`) с `impact`, `effort`, `risk`, `preserve` и конкретными точечными действиями; UI сортирует их по влиянию. Живой тест: стены/мебель/свет/хранение/пол/текстиль/декор/потолок, действия на русском.
- **Таймаут ожидания увеличен до 20 минут.** Раньше UI сдавался через 3 минуты и писал «Генерация идёт слишком долго», хотя рендер завершался позже и появлялся в кабинете. Теперь ожидание до 20 минут, а после 3 минут показывается мягкое «идёт дольше обычного, результат сохранится в кабинете».
- **«Дополнительно» убрано.** Блок с классом материалов и «Оставить мебель» больше не прячется в аккордеон. Класс материалов убран из пользовательского выбора (в промте остаётся `comfort` по умолчанию; в промте блок MATERIAL CLASS продолжает работать), «Оставить мебель» вынесен в шаг фото рядом с очисткой.
- **Загрузка своего стиля убрана из UI.** Пользовательский референс сейчас не попадал в генерацию при глобальном режиме `text`, поэтому кнопка вводила в заблуждение. Остались 8 готовых стилей. Серверная поддержка `style_ref` сохранена для старых комнат и админских референсов.
- Тесты: `npm test` 143/143.

## 2026-11-04 — разбор рендера архитектором и реальные товары Hoff

- **Один разбор вместо четырёх.** После рендера `src/architect.js` вызывает vision-модель (`ARCHITECT_MODEL` → `SEARCH_VISION_MODEL` → DeepSeek V4.1 Flash, fallback на `VISION_MODEL`) и возвращает структуру: комната, палитра, поверхности, предметы с bbox, сильные стороны, проблемы, подсказки и рекомендации по свету/розеткам. `parseRender` остаётся только fallback при пустом ответе.
- **Реальные товары.** `src/designoffers.js` матчит предметы архитектора в `catalog-service /search-text` (Hoff, 37k офферов): цена, магазин, картинка, `affiliate_url`, `erid`. Нет категории — честное «нет в каталоге», без подстановки чужих товаров.
- **Демо-каталог убран из генерации.** `curateProducts`/`matchCatalog` больше не участвуют в базовом рендере.
- **Architecture QA удалён из базовой генерации.** Его роль забирает разбор архитектора; отдельный платный проход и ретрай с другой моделью больше не запускаются.
- **Очистка комнаты — чекбокс, по умолчанию выключен.** Включили → перед генерацией вызывается `/api/cleanup`, очищенный shell реально уходит в `/api/rooms` как `cleanup_photo` (раньше он только показывался, но не отправлялся). Состояния: выключено / очищаем / очищено / ошибка. При очистке мебель не сохраняется — промт не пытается её удержать.
- **«Готово · итог»:** `POST /api/renders/:id/final-review` просит архитектора посмотреть финальный рендер в режиме `final` и собрать резюме: концепция, палитра, материалы, свет/розетки, следующие шаги, плюс обновлённые реальные товары. Повторный вызов на той же версии отдаётся из кэша `renders.analysis.final` и не тратит vision-вызов.
- **Товары — в админке.** Пользовательский чекбокс убран; `product_matching_enabled` в админке управляет подбором после генерации. Прогресс генерации переименован: «Разбор и товары» вместо «Подбор товаров».
- **UI результата:** блок «Разбор архитектора» (палитра, что получилось, подсказки-кнопки, свет/розетки) и блок реальных товаров с ссылками. Подсказка запускает существующую правку через `/iterate`.
- **План:** `docs/superpowers/plans/2026-11-04-design-session-phase1.md`; продуктовая модель — `docs/DESIGN-SESSION.md`.
- Тесты: `npm test` 139/139; frontend build OK. Живой разбор на реальном фото спальни: 17 предметов, 6 подсказок, 6 цветов палитры, 5 поверхностей, 5 рекомендаций по электрике, итоговое резюме; стоимость vision-вызова $0.0058.

## 2026-11-04 — прокси только для OpenRouter, сохранение подбора товаров, честная демо-смета

- **Прокси больше не подменяет global fetch.** `src/proxy.js` теперь отдаёт `proxyFetch` (только OpenRouter) и `directFetch` (магазины, Yandex Search, картинки, Resend). Раньше `applyProxy` заменял `globalThis.fetch` на node-fetch + SOCKS5, из-за чего недоступный прокси на проде ломал импорт карточек (`Socks5 proxy rejected connection`), Yandex и отправку писем. `payments.js` уже ходил напрямую через undici `Agent` — теперь это действительно работает.
- **Подбор товаров не теряется.** `GET /api/renders/:id/procurement` возвращает последний run по рендеру; панель при открытии подхватывает его, при закрытии больше не сбрасывает состояние. `?products=1` в URL сохраняет открытую панель после перезагрузки. Панель стала боковой (drawer), а не центрированной модалкой.
- **Частичные результаты**: `no_candidates` логирует число позиций и ошибок; если найден хотя бы один товар, run завершается `done` и показывает найденное.
- **Честная смета**: если у всех позиций нет прямой ссылки на товар, в результате показывается «Демо-подборка: пример состава и цен, а не товары конкретного магазина», итог — «Демо-оценка, не оферта».
- Тесты: `npm test` 130/130 (добавлен `test/proxy.test.js`); `npm run build` собирается.

## 2026-11-04 — пакеты с приманкой, усиленный арт-директор и позитивный ARCHITECTURE LOCK

- **Автобриф убран**: на выбор фото больше не запускается `/api/estimate-room`; тип и размеры — вручную, по желанию — кнопкой «Определить по фото». Арт-директор (`buildArtDirection`) остаётся отдельным шагом в воркере генерации.
- **Пост-аудит правки**: `/prices` актуализирована (Комната/Квартира/Дом + Robokassa); брендированные 404 для SPA и статей (API — JSON); `immutable`-кэш `/web-assets` (1 год), картинки 7 дней, шрифты 30 дней; лог `art_direction_empty`, когда арт-директор вернул пусто; «Что видно на фото» — vision отдаёт `bbox`, сортировка по площади (крупное→мелкое), блок в результате; тест `test/analysis.test.js`.
- **Модели по слоям**: арт-директор/бриф — `ART_DIRECTOR_MODEL` (пусто → `VISION_MODEL`, сейчас gemini); отбор товаров Hoff — `PRODUCT_PICK_MODEL` (DeepSeek V4.1 Flash). Оба параметра задокументированы в `.env.example`.
- **Пакеты кредитов (миграция `036_packs_decoy.sql`)**: `Комната` 8/399 ₽ (приманка), `Квартира` 15/599 ₽ (цель), `Дом` 50/1 499 ₽ (якорь). Старые `pack2/pack5/pack15` деактивируются. Обновлены `Home.tsx` (`defaultPacks`, FAQ, бейдж «Выгодно» на «Квартире») и `Cabinet.tsx`.
- **Арт-директор** (`src/artdirector.js`): в JSON добавлены `material_contrasts`, структурный `lighting` (ambient/task/accent/temperature/direction), `ergonomics`, `design_recipe`; поле `prompt` обязано быть **позитивным** (без «no/without/avoid/do not»). Добавлен `lightingText()` для совместимости со строкой и объектом.
- **ARCHITECTURE LOCK V2** (`src/openrouter.js`): позитивная формулировка для FLUX 3 Image (у модели нет negative prompt). По умолчанию включён V2; `ARCH_LOCK_V2=0` возвращает V1. Добавлена позитивная фраза про направление укладки пола.
- **«Товары в рендере»** (Фаза 2): настройка в админке (`render.product_refs.v1`, вкладка «Генерация») — вкл/выкл референсы реальных товаров **Hoff** в базовый кадр, 2–4 товара, по умолчанию выключено (design-first). Арт-директор выдаёт `product_plan` (главный крупный предмет + свет + декор; для кухни/санузла — техника/сантехника), `src/productpicker.js` ищет через catalog-service `/search-text`, фильтрует по габаритам из `params` и отбирает второй LLM-проход (`deepseek/deepseek-v4.1-flash-1017`, env `PRODUCT_PICK_MODEL`), картинки качает SSRF-safe `fetchRemoteImage`. Требует `CATALOG_SERVICE_URL`/токен; без него рендер идёт без товаров.
- `catalogclient.js`: добавлен `searchCatalogText` (`/search-text`). Тест `test/productpicker.test.js` — парсер размеров (см/мм), фильтр по габаритам, LLM-выбор и fallback.
- **Catalog-service на проде**: данные перенесены из локальной БД (`pg_dump`/`pg_restore`): 37 010 офферов, 36 992 эмбеддинга, 909 категорий; схема выровнена (`003`/`004`). Из-за диска 9.8 ГБ включён `EMBEDDER=histogram` (образ без torch, 482 МБ) — подбор товаров идёт через `/search-text` (ключевые слова + атрибуты). DINOv2 image-search — после расширения диска и сборки с `INSTALL_ML=1`.
- **Контент-движок (статьи)**: миграция `037_articles.sql`, `src/articles.js` (обложка FLUX + палитра + реальные товары Hoff + текст DeepSeek), админ-вкладка «Статьи», API `GET/POST /api/admin/articles`, publish/delete, публичная SEO-страница `/articles/:slug` (JSON-LD, OG), раздача обложек `/covers/:file`. Модель текста — `ARTICLE_MODEL` (DeepSeek по умолчанию).
- **A/B «с товарами vs без» на 5 фото** (`scripts/ab-products.mjs`, `tmp/ab-products/`): подбор работает — арт-директор даёт план, Hoff отдаёт реальные офферы, DeepSeek V4.1 Flash выбирает с обоснованием и учётом габаритов. Но инъекция товаров в **базовый кадр** ухудшает сохранение архитектуры: кухня −3, санузел −2, кабинет −3, спальня 0 (гостиная — сбой QA baseline). Вывод: фичу держать выключенной по умолчанию; крупные товары безопаснее привязывать отдельными правками с QA, либо включать только вместе с architecture QA.
- **A/B на 5 фото** (`scripts/ab-archlock.mjs`, результаты в `tmp/ab-archlock/`): V2 лучше по `architecture_preserved` (8.40 → 9.20), `scale_honesty` (7.20 → 8.80), `authorial_quality` (7.80 → 8.80), `style_match` (9.40 → 9.60); чуть хуже `photorealism` (8.80 → 8.60). Регрессия на гостиной (−2) — из-за направления укладки пола, отдельная правка.
- Тесты: `npm test` 119/119; `npm run build` собирается.

## 2026-11-03 — отдельная модель правок и несколько референсов за запрос

- В админке «Модели» появилось поле **«Модель редактирования»** (`model.edit` в `app_settings`). Пустое значение — правки идут моделью генерации. Для правок по нескольким референсам подходит `black-forest-labs/flux-3-image-klein` (до 10 `input_references`).
- Правка (`POST /api/rooms/:id/iterate`) принимает несколько референсов: файлы `refs` (до 4) и/или `ref_meta` — JSON-массив `{ description, url? }` с описанием каждой правки. Старые `ref`/`ref_url` продолжают работать.
- `renders.edit_refs` (миграция `035`) хранит массив `{ path, instruction, label }`; worker подмешивает все референсы в `input_references`, а `buildEditPrompt` собирает пронумерованные изменения (Image 2…N).
- В панели правки — список референсов: «Добавить референс», у каждого явные варианты «Выбрать файл», «Вставить из буфера» (картинка или ссылка) и поле ссылки `https://`; drag&drop и вставка в поле описания тоже работают. Поле «Что изменить» (например, «замените шторы») идёт рядом с источником. Несколько изменений уходят одним запросом и списывают один кредит.
- Прогресс больше не имитирует проценты и не застревает на 94%: панель показывает реальные этапы из `rooms.status` (очередь → анализ → генерация → подбор → готово), текущий шаг, прошедшее время и подсказку, что можно не закрывать вкладку.
- Про «id генерации»: в OpenRouter Image API такого параметра нет, каждый запрос заново передаёт изображения. Экономия — в объединении правок в один запрос, а не в цепочке отдельных генераций.

## 2026-11-03 — отдельный каталог-сервис: импорт фидов + векторный поиск (DINOv2)

- Добавлен отдельный сервис `catalog-service/` (Python/FastAPI) со своей БД Postgres+pgvector: импорт CPA YML-фидов, нормализация офферов, векторизация картинок DINOv2 и поиск по сходству `/search`.
- Хранение: одна таблица `offers` (canonical + `raw`/`params` jsonb + `color_hist`) + `feeds` + `offer_embeddings` (`vector(768)`, HNSW cosine) + `sync_jobs`. Адаптер на источник, а не отдельная таблица.
- Импорт: SSRF-safe загрузка YML, `xml.etree`, маппинг категорий, `canonical_url` из `dl`, `affiliate_url` (trk.ppdu.ru) и `erid`; идемпотентный upsert по `(feed_id, external_id)`, эмбеддинг только для новых/изменённых картинок.
- Эмбеддеры: `FakeEmbedder` (тесты), `HistogramEmbedder` (цвет+композиция, без torch), `TorchEmbedder` — **DINOv2 ViT-B/14 через timm, 768d** (image→image; text→image через dino.txt — следующий шаг). Спайк: `catalog-service/scripts/spike_dino.py`.
- Локальный тест: сервис в `docker compose` (`catalog` + `catalog-db`), фид 789 загружен — **918/918 офферов с эмбеддингами и цветом**; поиск по картинке возвращает близкие офферы с ценой, CPA-ссылкой (`trk.ppdu.ru`) и `erid`. Для ручной проверки: `http://127.0.0.1:8000/` (страница поиска с выделением области) и CLI `python scripts/catalog_cli.py add-feed|sync|search`.
- Встраивание картинок распараллелено (`EMBED_CONCURRENCY`), запись эмбеддингов — последовательно (один pg-connection).
- Цветовой re-rank поверх DINOv2 (`COLOR_RERANK_WEIGHT`, по умолчанию 0.3): дескриптор считается по «обивочным» пикселям (цветные, средней яркости; белый фон, бельё/плед и нейтральные пиксели не доминируют), а не по всему кадру. На тесте «коричневая кровать» вариант «мокко» поднялся с 7-го на **1-е место** (без цвета первым был серый, разница по DINOv2 ~0.007).
- Атрибутный re-rank из vision (`ATTR_RERANK_WEIGHT`, по умолчанию 0.25): в `/search` передаётся объект с `label/description/color/material/size/category/product_type/search_query`; каталог сравнивает их с `name`/`description`/`params` оффера. На тесте `attr_score` у подходящих кроватей 0.93–0.97. Поля прокидываются из `processObjectSearch` → `catalogclient.searchCatalog(product=...)`.
- Тип и семейство цвета: vision отдаёт `product_type` (мягкая/деревянная/металл) и цвет **обивки/каркаса** (игнорируя бельё/декор). Каталог выводит `product_type` (из `Тип обивки`/`Материал каркаса`) и `color_family` (из `Цвет`: коричневый ↔ какао/капучино/мокко и т.п.). В поиске **тип — жёсткий фильтр** (мягкая кровать не показывает деревянные), **цвет — по семействам**. Проверено: мягкая коричневая кровать → 8/8 мягких, `attr_score=0.97`, деревянных нет.
- AI-сетка тоже отдаёт атрибуты: `/grid-ai` возвращает по каждой ячейке `product` (label/description/color/material/size/category/product_type из vision), и поиск по выбранной ячейке использует их в `attr_score`.
- Импорт фида с фильтром по поддереву категорий поставщика (`root_category_id`): фид 793 загружен только разделом «Спальня» (id 625) — **4 705 офферов** (из 36 098), все проэмбеддены.
- Дерево категорий поставщика в БД (`categories`: id, parent, path, internal_category) + `offers.supplier_category_id`. Категория определяется **по полному пути** (например, `Кухня > Обеденные группы > Кухонные столы` → `dining_table`, `Посуда > Тарелки` → `tableware`), с расширенной таксономией (мебель, текстиль, посуда, декор, сантехника, техника и т.д.). Импорт всего фида Hoff 793: **36 092 оффера, 0 без категории**; вектора не считались (0).
- Vision теперь обязан выбирать `category` из нашего списка (`ALLOWED_CATEGORIES` в `searchvision.js`), иначе `other` — вывод зрения совпадает с таксономией каталога.
- Разделены импорт и эмбеддинг: `POST /feeds/:id/import` (только в базу), `POST /feeds/:id/embed` и `POST /embed` (вектора по команде), `PATCH /feeds/:id` (фильтр/название).
- Скачанные картинки кэшируются на диск (`IMAGE_CACHE_DIR=/app/data/images`) — повторная обработка больше не качает их заново; картинки запросов сохраняются в `/app/data/queries` для разбора.
- Тест-страница `http://127.0.0.1:8000/`: загрузка фото → кнопки **«Маски (DINOv2)»** (`POST /segment`, DINOv2 patch-фичи + k-means + связные компоненты → миниатюры) и **«Сетка (ИИ)»** (`POST /grid-ai`: vision извлекает до 10 объектов, FLUX (`black-forest-labs/flux-3-image-klein`, 21:9, 1K) генерирует сетку 2×5, нарезка на 10 ячеек — как в приложении) → выбрать миниатюру → «Искать» (используется её кроп). Плюс ручное выделение области. Ограничение: DINOv2-кластеризация даёт крупные семантические зоны, а не чистые инстансы; AI-сетка — генерация (может не совпасть 1:1 с фото).
- **Контур по объекту (DINOv2 semantic head):** `POST /segment-head` — замороженный ViT-B + ADE20K linear head (`BNHead`: BN + 1×1 conv, `out_indices=[8,9,10,11]`, `in_index=[3]`, 150 классов), разметка-оверлей + компоненты с маппингом ADE20K→внутренняя категория. `POST /mask-at {x,y}` — клик по разметке → класс под точкой → связная компонента → вырезка **по контуру** на белом фоне → поиск (категория как жёсткий фильтр, затем вектор). На тесте кухни: шкафы, ковёр, мойка, свет, комод; вырезка шкафа на белом. Ограничение: ADE20K-классы (не вся наша таксономия), семантика ≠ инстансы, ~13 с/фото на CPU.
- **MCP + vision-агент:** `app/catalog_tools.py` (list_categories, search_offers, category_stats, get_offer, resolve_category), `mcp_server.py` (FastMCP, `mcp<2`), `scripts/vision_agent.py` (DeepSeek `deepseek/deepseek-v4.1-flash-1017`, tool-calling). Агент смотрит фото, вызывает инструменты каталога, сверяет категорию/цвет с реальной выдачей, помечает пустые категории, возвращает список предметов с `offer_ids`. На кухне: 16 предметов, room со стенами/полом/потолком, `tile=0` честно, кухонные шкафы без прикроватных тумб. MCP-сервер проверен клиентом (5 инструментов, реальные данные).
- Кухонные навесные шкафы исправлены: маппинг `wardrobe → cabinet` (259 офферов), добавлен русский стемминг в текстовый поиск; удаление пустых категорий из fallback (плитка).
- DINOv3: запланирован бенчмарк до массовой перевекторизации (см. `docs/superpowers/plans/2026-11-03-catalog-service.md`, Task 11); веса gated, нужен HF-токен.
- Remontvision: `src/catalogclient.js`, ключи `search.v1` (`catalog_enabled`, `catalog_top_k`, `catalog_min_score`), источник `catalog` в `processObjectSearch` (гибрид с Yandex), `mergeResults` с третьим источником, миграция `034` (`search_results.affiliate_url`, `erid`). Search Lab показывает бейдж «каталог» и «реклама · erid».
- Docker Compose: сервисы `catalog` + `catalog-db` (`pgvector/pgvector:pg16`), тома `catalogdata`/`catalogcache`/`catalogfiles`; `CATALOG_INSTALL_ML=1` ставит torch. Для локального теста `catalog` слушает `127.0.0.1:8000`.
- Тесты: `catalog-service` — 44 pytest (фид, категории, импорт/эмбеддинг, цвет, re-rank, API); remontvision — `node:test` + клиент/мердж. CI-агент не коммитит и не деплоит без команды.
- Известное ограничение: цвет считается по эвристической маске, без сегментации поверхности; для нейтральных тканей сигнал слабее.

## 2026-11-01 — Search Lab: тестовый стенд ИИ-поиска по фото

- Добавлена админская вкладка «Поиск (лаб)»: загрузка фото или выбор рендера → vision-разбор до 10 объектов с bbox → оверлей «что видит зрение» → режим A (кроп по bbox) или режим B (FLUX 3 Klein, сетка 21:9 2×5, нарезка, vision-проверка ячеек) → миниатюры 1024² на белом фоне с описанием из зрения.
- Поиск по объекту: текстовый Yandex Search API + `POST /v2/image/search_by_image`; слияние и дедуп по canonical URL; локальная фильтрация по заданным доменам (пусто = искать везде); фильтры цены, региона, периода, сортировки, источника; кэш 24 ч.
- Промты зрения/сетки/проверки ячейки хранятся версиями в `search_prompts`; job снапшотит активные версии. Артефакты шагов и стоимость — в `search-lab/...` и `search_steps`.
- Учёт стоимости по запросам: `search_steps.output.requests` хранит `{provider, kind, model, rate, count, unit_cost_usd, cost_usd}` и `requests_count`; vision/grid/ячейки — фактическая цена OpenRouter, Yandex — по тарифу Search API: web `$0.004` днём / `$0.003` ночью (00:00–07:59 UTC+3), image `$0.0075` за запрос, настраивается через `YANDEX_WEB_COST_USD`/`YANDEX_WEB_NIGHT_COST_USD`/`YANDEX_IMAGE_COST_USD`. Сумма поиска входит в `search_jobs.cost_usd`; UI показывает разбивку в журнале шагов и под результатами.
- Новые модули: `searchconfig`, `searchprompts`, `searchutil`, `searchvision`, `searchgrid`, `searchthumbs`, `searchservice`, `searchjobs`; миграция `031_search.sql`. Старый procurement и `/api/renders/:id/procurement` не тронуты.
- Mode A: bbox расширяется на 10% перед кропом, чтобы предмет не обрезался в край; карточки объектов в UI компактные, по 6 в ряд.
- Vision теперь обязательно добавляет отделку: стены (`wall_covering` — панорамные обои/фотообои/обои/краска) и пол (`floor_covering` — ламинат/инженерная доска/паркет/керамогранит/винил/ковролин), до 12 позиций. Новая версия промта — миграция `033`.
- Текстовый поиск дополняется ключом «купить» (`search.v1.buy_keyword`), иначе Яндекс отдаёт галереи вместо карточек.
- Парсер карточек `src/searchparse.js`: для топ-N товарных URL загружает HTML (SSRF-safe) и достаёт цену/наличие из JSON-LD, OpenGraph, микроразметки или текста; в `search_results` добавлены `availability` и `price_source` (миграция `032`), в UI — бейдж наличия.
- В результатах поиска строки с найденной ценой поднимаются наверх (после парсинга), порядок внутри групп сохраняется; сортировка закреплена и в SQL-выдаче.
- Ограничения v1: без удаления фона; visual search ищет без `site` и фильтруется локально; live-проверка `search_by_image` отложена до VPS (локально нет ключей).
- Тестов 108; `npm test`, `tsc -b`, `vite build` зелёные. `npm run lint` сохраняет прежние ошибки `ui/*`/`Admin.tsx`.

## 2026-10-30 — себестоимость генерации, полноэкранный кабинет и дедупликация стилей

- Введён полный учёт себестоимости: `renders.cost_usd` теперь сумма всех запросов, а `renders.meta.cost_breakdown` хранит разбивку `art_direction / cleanup / design / design_retry / architecture_qa / product_qa / render_analysis / failed`. Ошибки тоже учитываются через ключ `failed`.
- Кабинет: в истории комнаты показывается итоговая себестоимость и разбивка по запросам; в карточке комнаты — сумма по всем версиям.
- Кабинет: добавлен полноэкранный просмотр рендера (`Expand`, Escape закрывает), кнопка на изображении и в панели действий.
- Дедупликация стилей (`030_dedupe_styles.sql`): удалены неиспользуемые `minimal` и `neo`; референсы `neo` перенесены на `heritage`; `modern` сохранён, так как используется 8 комнатами. Активны 8 богатых стилей, всего 15.
- Добавлена схема `docs/GENERATION-FLOW.md`: пользовательский сценарий, полный пайплайн, источники данных и зависимости, разбивка себестоимости.

## 2026-10-30 — UI-тюнинг, FLUX 3 Image 1K и прогон 10 сценариев

- Генератор переведён на **FLUX 3 Image 1K** (`.env`, `app_settings`, код-дефолт `src/modelconfig.js`).
- UI: после загрузки фото показывается «Бриф комнаты» — тип, размеры, окна/двери, радиатор, рекомендованные стили и reasoning. Бриф запускается автоматически (401 молча игнорируется) и подставляет тип/размеры/первый стиль.
- Блок «Дополнительно» сворачивает класс материалов, режим мебели и каталог; главный экран стал чище.
- На результате появился «Авторский бриф»: палитра, акцент, стена, свет и настроение из `renders.meta.art_direction`.
- Scale plan исправлен: детская — кровать 90–140 см (не king), спальня 3.0 м — 160 см; проходы считаются от реального запаса по бокам.
- Прогон 10 сценариев на FLUX 1K с арт-директором: **10/10 ok, $0.5093, 573 с**. Vision-QA: style **9.20**, photo **8.70**, arch **9.80**, scale **8.80**, authorial **8.20**. Контрольный прогон детской после фикса: style 10, photo 9, arch 9, authorial 8; vision всё ещё занижает оценку масштаба.
- Тестов 56; `npm test`, `tsc -b`, `vite build` зелёные. Артефакты прогона: `tmp/flux-tests/` (не коммитятся).
- Миграция `029` фиксирует `model.render = black-forest-labs/flux-3-image`, `model.resolution = 1K` в `app_settings`, чтобы прод после деплоя работал на FLUX 1K; админка может переопределить позже.

## 2026-10-30 — арт-директор, авторский промт и кураторские стили

- Добавлен `src/artdirector.js`: vision-проход смотрит на реальное фото и пишет bespoke art direction под выбранный стиль (палитра с hex, focal point, feature wall, материалы, свет, текстиль, декор, avoid). Блок `ART DIRECTION` вставляется в `buildPrompt()` сразу после `ARCHITECTURE LOCK`; конфликт с архитектурой/масштабом решается в пользу архитектуры.
- `buildArtDirection()` вызывается в `jobs.js` для базового рендера; стоимость vision-вызова входит в `renders.cost_usd`, результат — в `renders.meta.art_direction`. Отключается `ART_DIRECTION_ENABLED=0`.
- `analyzeRoomBrief()` и `POST /api/estimate-room` теперь оценивают не только размеры, но и тип комнаты и 2–3 подходящих стиля. Бриф запускается автоматически при загрузке фото (401 молча игнорируется) и по кнопке «Определить по фото», подставляя тип, размеры и стиль в форму.
- Кураторский набор стилей (`028_curated_styles_art_direction.sql`): активны 8 — scandi, japandi, wabi-sabi, organic, warm-minimal, biophilic, heritage, mediterranean. Новые стили показывают ближайшую существующую обложку.
- Демо-смета скрыта по умолчанию: `use_catalog=false` во фронтенде, сервере, дефолте `rooms` и миграции. Из UI генератора убраны цветовая схема и акцент как малополезные рудименты.
- В `openrouter.js` добавлен общий `visionJson()` — единый JSON-ответ vision-модели для арт-директора.
- Тестов теперь 55; `npm test`, `tsc -b` и `vite build` зелёные. `npm run lint` по-прежнему падает на прежних ошибках `Admin.tsx`/react-refresh, не связанных с изменением.
- Не задеплоено: миграция `028` применится при старте контейнера после пуша.

## 2026-10-30 — scale planner и новые стили из Interior Prompt Generator 2026

- Сохранён внешний референс `docs/prompts/interior-prompt-generator-2026.md` (2321 строка): 7-блочный шаблон, таблицы масштаба, нормы проходов, режимы референсов, 10 стилей × 5 промтов, QA-чеклист.
- Добавлен детерминированный `src/scaleplan.js`: ширина кровати по ширине комнаты, проходы 60/80 см, кухня по площади, низкие потолки, узкие/длинные комнаты. План вставляется в `buildPrompt()` как `SCALE PLAN` при наличии размеров; обёртка редактируется в админке («Промт»).
- Добавлены 7 новых стилей неактивными (`027_trend_styles.sql`): Ваби-саби, Органик модерн, Тёплый минимализм, Биофильный, Современная классика, Новый максимализм, Средиземноморский модерн. Активируются в админке «Стили».
- Не внедрено: полный автоматический `analyze_room` (окна/двери/препятствия), product-reference режимы `must_use/preferred/inspiration` в base-генерации и QA-порог `scaleHonesty`. Оценка размеров по фото сделана эвристической, см. ниже.
- Задеплоено в прод: `d279c48`, GitHub Actions успешно, smoke зелёный. Миграции `026`–`027` применены; в БД 17 стилей, активны 2 (Скандинавский, Джапанди).

## 2026-10-30 — оценка размеров комнаты по фото

- Добавлен `POST /api/estimate-room`: vision-модель оценивает ширину/длину/высоту по фото и типовым ориентирам, возвращает `confidence`, `reasoning` и `bed_present`.
- В генераторе появилась кнопка «Определить по фото»: оценка подставляет значения в поля размеров, пользователь проверяет и правит вручную.
- Оценка приблизительная: при неуверенности `confidence=low`, UI явно просит проверить размеры. Автоматически в генерацию оценка не попадает без подтверждения.
- Эндпоинт требует авторизацию и использует `rateLimit`, как остальные vision-вызовы.
- Тестов теперь 53.
- Задеплоено в прод: `afe13ad`, GitHub Actions успешно, smoke зелёный; `/api/estimate-room` без авторизации отдаёт 401, новый бандл содержит кнопку.

## 2026-10-30 — размеры комнаты без кровати в не-спальнях

- Поле длины кровати убрано из генератора для всех комнат, кроме спальни и детской. Для них длина 2.0 м подставляется автоматически.
- Сервер игнорирует `bed_length_m` для гостиной, кухни, санузла и других комнат; блок `BED SIZE` в промт не попадает.
- Размеры комнаты (ширина/длина/высота) сделаны видимыми и общими для всех типов; они остаются необязательными, но заполняются только вместе.
- `SCALE PLAN` для не-спален больше не содержит кроватей и спальных сценариев.

## 2026-10-30 — промты подключены к генерации

- Style-driven скандинавский промт перенесён в `styles.prompt_description` миграцией `026_prompt_integration.sql`; `buildPrompt()` вставляет его в `STYLE BRIEF`.
- В `promptconfig` добавлены редактируемые блоки `dimensions`, `bed`, `radiators` (админка «Промт»). Они не дублируют architecture lock и включаются только когда есть данные.
- В генераторе появились необязательные поля ширины/длины/высоты комнаты, длины кровати и ориентации размеров. Размеры хранятся в `rooms` (`room_width_m`, `room_length_m`, `room_height_m`, `bed_length_m`, `dimension_orientation`) и передаются в `buildPrompt`.
- Радиаторные правила действуют всегда, но требуют экран только для видимых радиаторов; запрещено выдумывать радиаторы, закрывать вентиляцию и прятать терморегулятор.
- `POST /api/rooms` валидирует размеры: комната 1–30 м, высота 2–10 м, кровать 1–4 м; ширина/длина/высота заполняются только вместе.
- Тестов тогда стало 45.

## 2026-10-30 — сохранён style-driven промт Scandinavian

- Сохранён универсальный промт `docs/prompts/scandinavian-style-driven.txt`: тёплый скандинавский интерьер без фиксированных метров и обязательной кровати.
- Промт хорошо сочетается с текущим пайплайном: геометрию берёт из фото, стиль — из `styles.prompt_description`; отдельные блоки (палитра, стена, свет, текстиль, декор) можно переносить в description стиля или в `promptconfig.extra`.
- Ссылка и разбор отличий от 3×6-промта добавлены в `docs/PROMPT-RULES.md`.

## 2026-10-30 — сохранён эталонный промт Scandinavian 3×6

- Сохранён рабочий полный промт `docs/prompts/scandinavian-bedroom-3x6.txt`: скандинавский интерьер, размеры 3.0 × 6.0 × 2.5 м, кровать 2.0 м, вентилируемые экраны радиаторов, референсы только как цвета/материалы.
- Промт не меняет текущий `buildPrompt()`: это эталон для ручной генерации и сравнения. Плейсхолдеры — `{room}` и `{dimension_orientation}`.
- Ссылка и пояснение добавлены в `docs/PROMPT-RULES.md`.

## 2026-10-30 — управление типами комнат в админке

- В админке появилась вкладка «Комнаты»: список типов, активность, сортировка, prompt, категории, слоты сметы, keep/change/guidance/forbid, Pinterest-стайлинг и электрика.
- Справочник хранится в `app_settings.roomtypes.config.v1`; дефолты остались в `src/roomtypes.js`, сброс возвращает заводские 12 типов.
- Изменения применяются без деплоя: `/api/room-types` отдаёт только активные типы, генератор подгружает список с сервера, а старые комнаты продолжают находить свои правила по имени.
- Выключенный тип скрывается из выбора, но не ломает историю. Системный тип «Другое» защищён от удаления как fallback.
- Валидация не даёт сохранить дубликаты, неизвестные категории и слот с категорией вне категорий комнаты.
- Добавлены `test/roomtypes.test.js`; тестов теперь 43.

## 2026-10-29 — кнопка очистки комнаты

- После загрузки фото появилась кнопка «Очистить комнату»: `/api/cleanup` прогоняет cleanup-модель и возвращает пустую комнату.
- Пользователь видит переключатель «Оригинал / Очищенная»; если оставляет очищенную, `/api/rooms` сохраняет shell в `rooms.precleaned_shell_path`, а генерация использует его как source без повторной очистки.
- Если очистка не удалась, показывается ошибка; оригинал не подменяется молча.
- Shell не сохраняется на сервере до запуска генерации, чтобы не плодить мусор. Кредит за очистку отдельно не списывается.
- Миграция `025_precleaned_shell.sql`.

## 2026-10-29 — защита от 429 OpenRouter

- Вызовы image-модели сериализованы с минимальным интервалом `IMAGE_MIN_GAP_MS` (по умолчанию 10 секунд), чтобы не попадать в admission control.
- При 429 теперь до 4 попыток с паузами 10/20/40 секунд и учётом `Retry-After`, а не один ретрай.
- На тот момент остаток на OpenRouter был небольшим; позже баланс пополнен. При повторных 429 снижать частоту запусков.

## 2026-10-29 — architecture QA выключен

- QA не был отключён и при 429 от OpenRouter блокировал рендер. Теперь `ARCHITECTURE_QA_ENABLED` по умолчанию `0`: проверки и retry нет.
- Кредит за упавший рендер `47b652ba...` возвращён автоматически.
- Код QA оставлен на случай включения через env.

## 2026-10-29 — источник стиля: текст / референс / свотчи

- В админке → «Стили» появился переключатель источника стиля: **Текст**, **Референс**, **Свотчи**. По умолчанию — текст.
- В режиме «Текст» на генерацию уходит только исходное фото комнаты + текстовый style brief; фото-референс не отправляется.
- В режиме «Свотчи» генерируется material board с палитрой и подписями, без архитектуры; он идёт вместо фото-референса.
- В режиме «Референс» остаётся старое поведение с фото style reference.
- Описаны два стиля: «Скандинавский» и «Джапанди». Остальные стили деактивированы; миграция `024_style_briefs.sql` также добавляет палитры свотчей.
- Пользовательские фото-референсы в режимах «Текст»/«Свотчи» не отправляются; это фиксируется в `meta.user_style_ref_ignored`.

## 2026-10-29 — настройки поиска товаров в админке

- В админке появился раздел «Поиск»: включение поиска, слои (мебель/свет/декор, отделка, техника/сантехника, текстиль, комплектующие), регион, домены магазинов, пороги score, лимиты кандидатов и стоимость запуска.
- По умолчанию включены только `hero` и `textile`. Отделка, техника и комплектующие выключены, чтобы не искать крепёж, карниз и случайные карточки; включаются галочками.
- Выключенный слой не создаёт позиции и не тратит поисковые запросы.
- Исправлены дубликаты: перед созданием позиций run очищается от старых items, поэтому повторная обработка после рестарта больше не удваивает список.
- Кредит за провальный запуск с дублями возвращён.

## 2026-10-29 — архитектурный lock в промте

- Сравнены 3 генерации одной и той же спальни на FLUX 3 Image, Seedream 5 Flash и Gemini 3 Pro Image. Очистка (shell) сохраняла геометрию, но design pass на всех трёх моделях добавлял новые окна/двери, расширял комнату и менял потолок.
- Найдены причины в промте: разрешённое перемещение мебели, `cove/wall wash`, скрытие карниза, новые полки/ниши, свободная трактовка радиатора и утечка архитектуры из art reference. Дополнительно design pass получал только shell без мебели, поэтому модель не знала исходных зон.
- Добавлен жёсткий `ARCHITECTURE LOCK`: камера, размеры, окна, двери, потолок, розетки и встроенные элементы зафиксированы; встроенные шкафы/стеллажи/кухни названы архитектурой, а не мебелью. Запрещены новые окна, двери, ниши, балки, колонны, ковры-потолки и вторые световые точки. Art reference теперь влияет только на палитру/материалы/свет.
- Очистка отключена по умолчанию: дизайн идёт по исходному фото, чтобы сохранить планировку. FLUX 3 Image выбран основной моделью: тест с новым промтом сохранил узкую комнату, одно окно, зеркальный шкаф и дверь. Seedream/Gemini всё ещё могут добавлять архитектуру — следующий шаг architecture QA.
- Добавлена architecture QA: после генерации сильная vision-модель сравнивает исходник и результат; при изменении камеры/окон/дверей/пропорций/потолка запускается один retry, затем ошибка и возврат кредита. GPT Image 2 выбран основной моделью: на тесте сохранил узкую комнату, окно, зеркальный шкаф и дверь.
- QA переведён в fail-closed: если проверку не удалось выполнить из-за 429/сети, рендер не отдаётся пользователю, а кредит возвращается. Модель в админке снова переключена на GPT Image 2; рендер на Seedream без QA возвращён клиенту как кредит.
- Обновлены `src/promptconfig.js`, `src/openrouter.js`, `src/cleanupconfig.js`, `src/modelconfig.js`, `src/jobs.js`, UI-текст режима мебели, тесты и документация; тестов теперь 37.

## 2026-10-29 — план «Воплотить дизайн»

- Сохранён `docs/PROCUREMENT.md`: полный будущий пайплайн поиска товаров и пилот с ограниченным охватом.
- После уточнения требований исправлена ошибка первоначального плана: пилот не заменяет поиск бесплатными ссылками и не сводится к одному проходу. Обязательны атрибутные карточки, 2–3 последовательных раунда, проверка реальных товаров, visual score и повторный поиск с учётом причин неудачи.
- Расходы ограничиваются hero-предметами, ранним выходом при 80+, кэшем, лимитами и выбором discovery provider через benchmark. Рефералка не участвует в поиске; canonical URL и независимые providers позволяют добавить партнёров позже.
- Реализована Phase 2 — список товаров по рендеру: detail vision, room templates, Yandex Search API, allowlist магазинов, проверка карточек, визуальная оценка для hero-предметов, API и `ProcurementPanel`.
- Один запуск стоит 1 кредит; повторное открытие бесплатно; при ошибке или нуле проверенных товаров кредит возвращается.
- Яндекс Маркет исключён из allowlist: серверные запросы получают SmartCaptcha. Discovery идёт обычной выдачей, карточки проверяются в `divan.ru`, `stoolgroup.ru`, `divanboss.ru` и других магазинах из allowlist.
- Смета, количества и площади не считаются: следующий этап. В таблицах оставлены nullable-поля `quantity`, `unit`, `measurement_status`.
- Добавлены `src/yandexsearch.js`, `src/procurement*.js`, миграция `023_procurement.sql`, `scripts/procurement-spike.mjs`; тестов теперь 35.
- Live spike на существующих рендерах: 5 из 16 позиций получили товары, 7 кандидатов, ~100 сек. Маркет/DIY-магазины с капчей и 403 пока покрыты через fallback-ссылку «Найти похожее в Маркете»; hero-предметы и пол находятся, отделку стен/потолка/плинтус и часть текстиля нужно расширять отдельными адаптерами.

## 2026-10-28 — Robokassa

- Добавлен провайдер Robokassa: создание платежа через `Merchant/Index.aspx`, `InvId` = локальный `payments.id`, `PAYMENT_PROVIDER=robokassa` (или автовыбор при заданных `ROBOKASSA_*`).
- Реализованы ResultURL с проверкой подписи `Password#2` и ответом `OK{InvId}`, возврат пользователя прямо на страницы `/cabinet/paid` / `/cabinet/fail` без query-параметров (GET-параметры Robokassa не конфликтуют), синхронизация через `OpStateExt` (кроме тестового режима).
- Начисление кредитов идемпотентно, как у ЮKassa: повторный ResultURL не дублирует `credit_txn`; `provider_payment_id` заполняется в той же транзакции.
- Добавлены возвраты Robokassa через Refund API (JWT HS256, `ROBOKASSA_PASSWORD_3`, `OpKey` из `OpStateExt`); без них остаётся ручной способ. Возвраты по-прежнему выключены флагом.
- Добавлены `src/robokassa.js` и 8 unit-тестов подписей/URL/XML/refund JWT/receipt (`npm test` — 29 тестов). Тестовый платёж на проде прошёл: ResultURL начислил кредиты; боевой платёж ещё не проверялся.
- Добавлен `Receipt` для фискализации: услуга «Доступ к онлайн-сервису генерации дизайна интерьера — пакет на N генераций», `tax=none`, `payment_object=service`, `payment_method=full_payment`. Подпись и URL повторяют официальный SDK: одиночное URL-кодирование в подписи, двойное — в query. Включается `ROBOKASSA_RECEIPT_ENABLED` (по умолчанию).
- `/api/payments/robokassa/` и `/success` оставлены как fallback-редиректы; кабинет показывает успех, если ResultURL уже начислил кредиты до возврата пользователя.
- Документация: `.env.example`, `docs/OPERATIONS.md` (настройка кабинетов), `docs/API.md`, `docs/ARCHITECTURE.md`, README/llms.

## Инфраструктура

- **Репозиторий**: https://github.com/oblacko/remontvision (private), автор коммитов `Oblacko`.
- **VPS**: `root@77.222.38.7` (Ubuntu 24.04, Docker 29.9 + compose v5.6). Проект: `/root/remontvision`. Доступ по ключу `~/.ssh/rv_vps` (локально у разработчика и в секретах GitHub Actions), git pull — read-only deploy-key `rv_deploy`.
- **Автодеплой**: пуш в `main` → GitHub Actions (`.github/workflows/deploy.yml`) → SSH → `git pull` + `docker compose up -d --build` + `docker image prune -f`. Секреты репо: `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY`. `.env` на сервере деплоем не трогается.
- **Postgres 16** в compose (том `pgdata`), миграции из `migrations/*.sql` накатываются при старте app-контейнера (учёт в `_migrations`). Файлы (загрузки/рендеры/фото товаров) — в томе `appdata`, есть слой S3 (`src/storage.js`, reg.cloud `https://s3.regru.cloud`), включается переменными `S3_BUCKET/S3_ACCESS_KEY/S3_SECRET_KEY` в `.env`.
- **Важно про окружение**: переменная БД называется `RV_DATABASE_URL`, не `DATABASE_URL` — стандартное имя глобально экспортировано в `~/.bashrc` другим проектом (paperclip) и перебивает `--env-file`. На машине разработчика чужой `DATABASE_URL` указывает на Postgres проекта paperclip — никогда не использовать.
- **Прокси**: OpenRouter WAF блокирует диапазон IP хостера VPS (`403 Access denied by security policy`). На сервере в `.env` задан `HTTPS_PROXY=http://<user>:<pass>@95.164.203.249:9367` (тот же хост принимает и socks5). Код читает его в `src/openrouter.js` через undici ProxyAgent (undici v6 — v7 требует Node 22+).
- **Прод-доступ**: `https://www.remontvision.ru` — nginx (HTTP/2, gzip, HSTS, security-заголовки) проксирует на `127.0.0.1:3000`; TLS — Let's Encrypt, автопродление `certbot.timer` (дважды в сутки, dry-run проверен). `APP_URL` на сервере — `https://www.remontvision.ru`. Порт приложения наружу закрыт (`127.0.0.1:3000` в compose).
- **SEO**: title/description/keywords, canonical, Open Graph/Twitter, JSON-LD (`WebSite`, `Organization`, `WebApplication`, `FAQPage`), видимый блок «О сервисе» с FAQ, `robots.txt`, `sitemap.xml`, SVG-favicon.
- **Юридические страницы для ЮKassa**: `/prices`, `/offer`, `/delivery`, `/contacts`, `/privacy`; цены и описания услуг, цифровое получение заказа, оферта с AI-дисклеймерами и возвратами по закону, контакты и реквизиты самозанятого. Ссылки — в футере и окнах входа/оплаты.
- **Версии и акцепты**: `legal_docs` + `legal_acceptances` (пользователь, документ, редакция, время, IP, контекст регистрации/входа/оплаты). Текущая редакция — `2026-10-26.3`.
- **Кредиты и возвраты**: списание привязано к рендеру, при сбое/таймауте 24 часа кредит восстанавливается; история в `credit_txn`; API возвратов (`/api/admin/refunds*`) с расчётом неиспользованной части и ручным способом при недоступности ЮKassa.
- **Почта**: Resend API (домен `remontvision.ru`, шаблон Resend) с фолбэком на SMTP/dev-лог. **Файлы**: EXIF/GPS удаляются через sharp при загрузке. **Логи**: ротация Docker 10 МБ × 3.

## Функциональность (сделано)

- Рендер ремонта по фото через OpenRouter: основной `/images` с исходником в `input_references`, chat-фолбэк; максимум 2 внешних вызова, без retry-каскада и fallback-модели, с суммированием известных `usage.cost`.
- Валидация slug'ов моделей при старте (`assertConfig`) — падение до приёма трафика при неверном `RENDER_MODEL`; `input_references` отправляются только при поддержке модели.
- **Каталог и подборка**: товары отбираются до генерации (`src/curate.js`, бюджет × стиль), до 4 фото товаров — референсы; после рендера vision-разбор + матчинг по ключевым словам/цвету. Если vision пуст/упал — fallback на curated (первый рендер) или смету родителя (итерация).
- Aspect ratio рендера = реальные пропорции фото; `fitAspect` доводит выход модели до точной пропорции исходника.
- Полное логирование себестоимости: `cost_image_usd` + `cost_vision_usd` = `cost_usd` в json-логе и в `renders`; ошибки сохраняют известную стоимость.
- Аутентификация по e-mail (OTP 6 цифр, 10 мин, 5 попыток, атомарное списание попытки). Отправка через Resend (домен `remontvision.ru`, шаблон), фолбэк SMTP; в production dev-лог запрещён. Сессии httpOnly, 365 дней.
- Оплата ЮKassa: пакеты `2×99₽ / 5×229₽ / 15×599₽`, кредиты-ledger, атомарное списание, идемпотентный webhook, локальные `pack_id/credits` не перезаписываются remote-payload. Регистрация даёт 2 кредита. Любая генерация — 1 кредит; при сбое возвращается.
- Админка: каталог товаров; аккаунты с балансом, начислением/списанием кредитов, кредитным ledger и историей генераций.
- UI: вход/регистрация, баланс, история генераций с превью, честная «подборка товаров», ссылки «в магазин/поиск», пример до/после WebP. Покупка кредитов включена; возвраты отключены.
- **Редизайн**: новый React/Vite-лендинг на `/` и генератор-панель Kimi Agent: 10 стилей с превью, загрузка референса стиля, цветовая схема/акцент, бюджет, реальная генерация/правки через API, история версий, реальные товары и стоимость; RAL и разметка розеток — ориентировочные рекомендации. Старый полнофункциональный кабинет — `/app` (`?room=…`, `?buy=1`, история/админка). Сборка — `web/`, статика — `web/dist`; бюджет до 1000 тыс. ₽; SEO/OG нового лендинга.
- **Backend под новый генератор**: `rooms.palette/accent/style_ref_path` (миграция 007), style_ref уходит в `input_references`, схема/акцент влияют на промпт, 10+ стилей разрешены на `/api/rooms`.
- **Админка `/admin`** (React, стиль сайта): пользователи с балансом, корректировкой кредитов, историей генераций и ledger пополнений/списаний; пакеты кредитов (CRUD, активность, цены); стили (CRUD, обложка, prompt description, несколько референсов общего дизайна, привязка избранных товаров). Пакеты и стили теперь из БД (миграция 008); стиль-референсы и товары участвуют в генерации, `/api/packs` и панель стилей читают БД.
- **Кабинет пользователя `/cabinet`** (React, стиль сайта): история комнат с версиями, фильтры/поиск, карточки с превью, детальный просмотр версии (визуализация, товары, смета, дата цен), скачивание, переход в редактор `/app?room=…`, удаление комнаты; кредиты, ledger пополнений/списаний, покупка пакетов с возвратом на `/cabinet?paid=…`, OTP-вход/выход. Сервер: `DELETE /api/rooms/:id` с owner-check и очисткой файлов, `return_path` для платежа.

- **Тип комнаты и промты**: 12 типов (гостиная/зал, спальня, детская, кухня, санузел, кладовка, прихожая, столовая, кабинет, балкон/лоджия, гардеробная, другое) в миграции 009 и UI генератора; тип ограничивает категории товаров и явно запрещает чужие предметы в промпте (например, умывальник в спальне). Промт хранится в `renders.prompt`; в админке вкладка «Промты» и промт в истории пользователя показывают тип, стиль, бюджет, товары, модель и стоимость. Бюджет теперь задаёт целевую сумму в промпте, влияет на подбор в рамках типа и показывается в результате как «в бюджете/выше». Стиль подтягивает референсы (БД + статическая обложка) и избранные товары; до 2 референсов стиля и 2 товарных референса.
- **Настройки моделей**: `app_settings` (миграция 010) и вкладка «Модели» в `/admin`: выбор render-модели из image-моделей OpenRouter, vision-модель текстом, проверка `input_refs`, применение к новым генерациям без рестарта. Текущая по умолчанию — Gemini 3.1 Flash Image; Seedream 5.0 Flash (`bytedance-seed/seedream-5-0-flash`) доступен в списке и поддерживает референсы. Логи промтов показывают, какая модель использовалась.
- Rate limit in-memory: 300 запросов/час/IP, `trust proxy=1`; OTP resend 10 с, 100 кодов/сутки; `support@`/`366079@` без OTP-cooldown.

## Стабилизация 2026-10-26 (пилот)

- Rollback point: `d3d8d08`.
- P0: исходное фото в основном `/images`; owner checks на комнату и `/files`/`/renders`; атомарная транзакция render+кредит+queued; параллельная итерация → `409`; максимум два render-вызова.
- P1: mock без списания, пустой vision сохраняет curated/родителя, реальный MIME в vision, refs только при поддержке, атомарный OTP, advisory lock миграций, webhook 5xx, локальные credits/payload.
- UX: retry/новая комната, polling timeout, in-flight guard правок, OTP autocomplete/focus, видимая ссылка, `цена × qty`, CTA `/prices`, контраст, заголовок/OG.
- По решению владельца платежи оставлены включёнными (`PAYMENTS_ENABLED=true`), возвраты — выключены (`REFUNDS_ENABLED=false`) до полной state machine.
- Тесты: `npm test` (5 contract-тестов), post-deploy smoke в GitHub Actions.

### Live-canary 2026-10-26

- Комната `61c48ba8-f2fa-4104-a485-ad44de8b50dc`, пользователь `support@remontvision.ru`; исходник `583×1280` (0.455), результат `627×1376` (0.456) — пропорции совпадают.
- Основной `/images`, attempt 1, `aspect_ratio=9:16`, refs=5 (исходник + 4 товара), без chat-фолбэка: один render-вызов.
- Время 18.1 с; стоимость `$0.0723625` (image `$0.0699325` + vision `$0.00243`); списан 1 кредит, баланс `support@` стал 1.
- Подборка: 6 товаров, ориентировочно `114 600 ₽`; vision распознал 8 позиций, сматчил 6. Отдельная vision-проверка подтвердила сохранение ракурса, стен, окна и основной геометрии.
- Первый canary с `9:21` получил 400 `invalid_value`; исправлено ограничением поддерживаемых провайдером пропорций, кредит восстановлен, неудачная комната удалена.
- Не проверено живым платежом: создание/вебхук/`/api/payments/sync` ЮKassa. Backup/restore, apex-домен и чеки — по-прежнему в очереди.

## 2026-10-27 — качество генерации: классы материалов, каталог, base/edit-промты

- **Класс материалов вместо суммы бюджета**: `start/comfort/premium/atelier` («Старт/Комфорт/Премиум/Ателье») на комнате и товаре (миграции 012). Сумма больше не управляет подбором; смета собирается из фактически выбранных товаров. Старый `budget` оставлен для совместимости.
- **Каталог 54 позиции с картинками**: `catalog/seed.json` + `public/catalog/*.webp`, идемпотентный сид при старте (`src/catalogseed.js`). Категории: floor, paint, wallpaper, tile, skirting, countertop, cabinet, faucet, sink, toilet, shower, bathtub, light, outlets, appliance, textile; `price_tier`, `room_types`, `surface`, `style_tags`, `seed_key`, `active`.
- **Профили комнат**: у каждого типа комнаты появились слоты материалов, `keep`/`change`, запреты и рекомендации по электрике (`src/roomtypes.js`). Спальня больше не может получить керамогранит на пол: в её слотах только wood/laminate/vinyl, плюс в промте явное «если пол не передан — сохрани существующий».
- **Промт первого рендера переписан**: карта изображений (комната → стиль → товары), `KEEP EXACTLY`/`CHANGE / DEEP TRANSFORMATION`, материал-палитра, класс материалов, negative-ограничения. Товары — палитра, а не «нарисуй все шесть»; для крупных поверхностей точное совпадение, для мелких — форма/финиш, если видно.
- **Правки стали точечными**: отдельный `buildEditPrompt` (без полного стилевого промта), target + референс, «не меняй всё остальное». В итерации теперь передаются референсы: товар из быстрой подсказки, загруженный файл или картинка по URL (SSRF-защита в `src/remoteimage.js`). Можно править выбранную версию (`parent_id`), а не только последнюю.
- **Быстрые подсказки после рендера**: vision возвращает `surfaces` (hex), `visible`, `electrical`; сервер строит 4 подсказки по слотам комнаты и альтернативным товарам, UI показывает кнопки с превью товара. Кнопка прикрепляет референс и меняет только target.
- **RAL и электрика больше не фейковые**: убраны захардкоженные RAL/розетки/точки на фото. RAL считается по hex только для окрашиваемых поверхностей (стены/потолок/фасады), плитка/дерево не переводятся в RAL; электрика — vision + шаблон комнаты, без разметки поверх картинки.
- **Смета устойчивее**: для первого рендера curated-товары — источник истины, vision только добавляет недостающие группы и не подменяет выбранный товар (иначе в спальне появлялся «ламинат» вместо инженерной доски). Правка копирует смету родителя и заменяет только target; товар из быстрой подсказки фиксируется в смете. Для стен paint/wallpaper считаются одной группой.
- **Модель/aspect**: при `aspect_ratio=auto` в настройках теперь отправляется пропорция исходника, чтобы `fitAspect` не резал края.
- Тесты: 9 (`npm test`), включая структуру base/edit-промта, RAL и наличие всех картинок каталога.

## 2026-10-27 — мебель, свои hero-референсы стилей, approve в админке

- **Мебель в каталоге**: +39 позиций (кровати, шкафы, диваны, кресла, журнальные/обеденные столы, стулья, комоды, столы, офисные кресла, стеллажи, банкетки, ковры) и 7 премиальных нейтральных материалов. Всего 100 товаров, у всех есть AI-референс, `price_tier`, `room_types`, `style_tags`.
- **Слоты комнат** дополнены мебелью: спальня — кровать/шкаф/ковёр, гостиная — диван/кресло/журнальный стол/ковёр, столовая — стол/стулья/комод/ковёр, кабинет — стол/кресло/стеллаж/ковёр, прихожая — хранение/банкетка, гардеробная — шкаф. Промт сохраняет габариты и положение мебели, но разрешает заменить/переобить её по списку.
- **Свои референсы стилей**: `scripts/generate-style-references.mjs` генерирует нейтральные room shells, hero-сцены из наших товаров (3 варианта), vision-скор и material boards. Результат — `public/style-refs/*.webp` + `style-refs/seed.json`; миграция 015 и `src/stylerefseed.js` идемпотентно раскладывают их в storage.
- **Пилот 5 стилей × 6 комнат**: 90 hero + 30 board + 6 shells. Авто-approve только при `total ≥ 7.5` и `style_score ≥ 7`; слабые варианты остаются в админке как альтернативы. В генерацию уходит один approved hero (не два), чтобы осталось 3 слота под товары/мебель.
- **Админка**: референсы стиля показывают комнату, тип (hero/board/фото), score, статус; можно одобрить/скрыть/удалить, есть фильтр по комнате. В генерацию идут только approved.
- **Скоринг**: `scoreStyleReference` оценивает стиль, комнату, красоту и материалы; одновременно служит «не пускать хлам» в референсы.
- **Точный стиль важнее синонимов**: `styleScore` теперь даёт 1 за точный тег стиля и 0.6 за синоним — премиальная спальня в джапанди больше не получает графитовый шкаф вместо дуба.
## 2026-10-27 — кабинет → новый редактор, шаринг, paste/URL референсов, прокси в админке

- **Редактирование из кабинета** теперь ведёт на `/?panel=1&room=...` (новый генератор), а не на старый `/app`. Генератор подгружает комнату, фото, стиль, класс, последнюю версию и смету; «Изменить стиль» создаёт новую базовую генерацию.
- **Публичные ссылки на дизайн**: `POST /api/renders/:id/share`, страница `/s/:token`, публичная картинка `/s/:token/image`. На странице только визуализация, лайки и комментарии; `noindex`. Токен 144-бит, лайк — по IP+UA, комментарии до 500 символов. В генераторе и кабинете — кнопка «Поделиться» с Telegram/VK/WhatsApp/копированием.
- **Референс из буфера или ссылки**: в блоке стиля можно вставить файл из clipboard, выбрать файл или вставить URL (`style_ref_url`). В правке — прикрепить файл или ссылку (`ref_url`); сервер скачивает картинку с SSRF-защитой и прикрепляет как reference.
- **Прокси в админке**: вкладка «Прокси», URL хранится в `app_settings` и применяется без рестарта, есть проверка `POST /api/admin/settings/proxy/test` (HTTP-статус, мс, ошибка) и отображение статуса. Пустое значение отключает env-прокси.
## 2026-10-27 — импорт товаров по ссылке в админке

- Новая вкладка **«Каталог»**: вставить URL товара → разобрать → проверить quality score и дубли → добавить черновиком → включить в каталог.
- `src/productimport.js`: JSON-LD/OpenGraph/HTML-фолбэки, цена, бренд, артикул, рейтинг/отзывы, картинка; скачивание картинки с SSRF-защитой, EXIF-очисткой и проверкой размера; категория/класс/комнаты/стили по ключевым словам.
- Allowlist доменов (`PRODUCT_IMPORT_DOMAINS`, по умолчанию 10 магазинов), quality checks: домен, цена, картинка, б/у/уценка, рейтинг, дубли по названию. Импорт не попадает в каталог автоматически — только черновик + ручное включение.
- В таблице каталога: поиск, цена, класс, комнаты, статус, включение/выключение, удаление. `POST /api/admin/products/import` возвращает превью, `POST /api/admin/products` сохраняет черновик.
- Тесты парсера JSON-LD/OG и категорий — 12/12.
## 2026-10-27 — габариты товаров в импорте и промте

- Добавлено поле `products.dimensions` (JSONB): `width_cm`, `depth_cm`, `height_cm`, `diameter_cm`, `text`, `raw`.
- Импорт по ссылке извлекает габариты из JSON-LD (`width`/`depth`/`height`), `additionalProperty`, описания и карточки: мм/см/м/дюймы → см. В админке их можно поправить перед добавлением.
- Для мебели без габаритов импорт даёт предупреждение и снижает quality score; аномальные ширина/высота тоже помечаются.
- Габариты уходят в промт: `[dimensions: 180×200×120 см]`, плюс инструкция держать реальный масштаб — не превращать диван 220 см в кресло и не делать мозаику из плитки 60×120.
- В правке с товарным референсом габариты передаются в `buildEditPrompt` (`refDimensions`).
- Для существующей мебели каталога добавлены реальные габариты (миграция 018).
- Тесты: 13/13, включая извлечение габаритов из JSON-LD/additionalProperty/описания.
## 2026-10-27 — заказ товаров, генератор комплекта, массовый импорт

- **Заказ товара**: ссылки из сметы теперь идут через `GET /go/:productId?r=renderId`. Сервер логирует клик в `product_clicks`, затем 302 на реальный URL товара или на поиск, если URL нет. Для товаров с URL кнопка называется «Заказать», для демо — «Найти похожие» (`direct_url`).
- **Генератор комплекта в админке**: «Стили → Генератор комплекта» — выбираешь комнату и класс, система собирает по слотам только товары с реальным URL, показывает недостающие слоты и позволяет добавить весь комплект в `style_products`. Это и есть упрощённый style kit.
- **Массовый импорт**: в «Каталоге» можно вставить до 20 URL, разобрать каждый, увидеть score/категорию/цену/allowlist и добавить нужные черновиками.
- **Каталог**: клики по товарам и URL-статус видны в админке; URL можно поправить.
- **Схема системы**: `docs/architecture.svg` + `docs/architecture.png` — карта клиента, сервера, внешних сервисов и путь генерации.
## 2026-10-27 — режимы «мебель / каталог», стиль по референсу, единая зона референса

- **Стиль по референсу без выбора стиля**: если стиль не выбран, но загружен файл/ссылка референса, комната создаётся со стилем «Референс пользователя», промт строится от референса. Если нет ни стиля, ни референса — API возвращает 400, UI не даёт запустить.
- **Оставить мебель**: переключатель в шаге стиля. Вкл — сохраняем существующую мебель, можно двигать/переобивать. Выкл — AI может убрать/заменить свободно стоящую мебель; встроенное, сантехника и электрика остаются. Флаг `rooms.keep_furniture`, влияет на `KEEP` и добавляет `FURNITURE MODE`.
- **Использовать каталог**: переключатель в шаге стиля. Вкл — подбор товаров, референсы, смета. Выкл — свободный дизайн без товаров и сметы (`rooms.use_catalog`), в промте `CATALOG DISABLED`, `render_items` не заполняется.
- **Единая зона референса при правке**: вместо кнопки + отдельного URL-поля — dropzone. Можно кликнуть и выбрать файл, перетащить файл/ссылку, вставить из буфера файл или URL. Поддерживаются JPG/PNG/WebP и http(s)-ссылки; после выбора показывается превью или URL-chip с удалением.
- **Смета без каталога**: в результате и кабинете показывается, что каталог был отключён и смета не формировалась.
- Тесты: 14/14, включая режим без мебели и без каталога.
## 2026-10-28 — редактируемые правила промта в админке

- Новый раздел **Админка → Промт**: редактируются свет, уборка/техника, окна, Pinterest-стайлинг, правила мебели, каталога, дополнительный art direction и запреты.
- Правила хранятся в `app_settings` (`prompt.rules.v1`), применяются к новым генерациям без деплоя. Есть сброс к заводским значениям.
- `src/promptconfig.js` — дефолты и валидация; `buildPrompt` берёт art direction из конфига, а комнаты/стили/товары остаются в коде и БД.
- В логах промтов по-прежнему видно фактический промт каждого рендера.
- Добавлено поле «Фотография» (камера/свет/плёнка/grading, запрет CGI) и усилен режим «мебель не учитываем»: удалить мебель, зеркало, ТВ, люстру, шторы, декор и полностью обставить комнату с нуля.
- Тесты: 14/14.
## 2026-10-28 — FLUX.2 Pro: убран неподдерживаемый resolution

- OpenRouter FLUX.2 Pro принимает aspect_ratio/input_references, но **не принимает `resolution`**. Мы отправляли `resolution: 2K` всем advanced-моделям → `/images` 400, затем бесполезный chat-fallback 404.
- `supportsResolution()` теперь true только для Seedream; FLUX и Gemini resolution не получают.
- Для Seedream/FLUX отключён chat-fallback: это image-only модели, fallback только прятал реальную ошибку `/images` 404-кой.
- Ошибки `/images` теперь логируются с телом ответа; в админке для FLUX поле разрешения показывает «Задаётся моделью».
- Тесты: 15/15.
## 2026-10-28 — документация для людей и LLM

- Добавлены `llms.txt` (карта проекта для LLM), `llms-full.txt` (полный контекст), `AGENTS.md` (правила для агентов).
- Новые документы: `ARCHITECTURE.md`, `GENERATION.md`, `PROMPT-RULES.md`, `CATALOG.md`, `ADMIN.md`, `API.md`, `OPERATIONS.md`, `ROADMAP.md`, `DECISIONS.md`.
- README переписан под текущее состояние; в docs зафиксировано главное ограничение: 100 демо-товаров, 0 реальных URL.
- `npm run docs:llms` собирает `llms-full.txt` из README/AGENTS/docs.
- Исторические `PLAN-3H.md` и `AUDIT-2026-10-26.md` помечены как архив.
## 2026-10-28 — очистка комнаты (empty shell) с настройками в админке

- Добавлена очистка комнаты перед дизайном. Работает только когда `keep_furniture=false`; если мебель сохраняется — очистка не применяется.
- Отдельная модель/промт/разрешение/aspect: `cleanup.config.v1` в `app_settings`, вкладка «Очистка» в админке. Дефолт — FLUX 3 Image Klein, 1K, auto.
- Промт очистки с плейсхолдерами `{room}`, `{keep}`, `{remove}`; для кухни/санузла сохраняются встроенные элементы, сантехника и электрика, удаляется только свободное.
- Пустой каркас сохраняется в `renders.shell_path` (storage `shells/`), удаляется вместе с комнатой.
- Два вызова модели (cleanup + design), но пока списывается 1 кредит; себестоимость выше. При ошибке очистки генерация продолжается с исходного фото, ошибка в `renders.meta.cleanup.error`.
- FLUX 3 Image Klein принимает `resolution`; FLUX 2 Pro — нет. `modelcaps` теперь учитывает это по модели, не по семейству.
- Тесты: 18/18.

## 2026-10-28 — design-first и проверяемая привязка товаров

- Базовый рендер больше не получает product refs: исходник + максимум один art ref. Каталог передаёт только текстовые ограничения отделки; hero-товары не управляют композицией.
- Art ref ограничен светом, палитрой, материалами и стайлингом; product ref в правке описывает только товар, фон и свет карточки игнорируются. При `keep_furniture=true` убраны инструкции замены сохраняемой мебели.
- В генераторе появились карточки 1–3 hero-товаров с последовательной привязкой через существующий `/iterate` за 1 кредит.
- `assessProductEdit` сравнивает родителя, новый кадр и товар: архитектура, сходство, дефекты, визуальное качество. При любом отказе или ошибке QA render получает `rejected`, прежняя версия сохраняется, кредит возвращается, rejected скрыт из пользовательской истории.
- Миграция 022: `render_items.presentation_status` (`curated|matched|verified`) и `rooms.notice`. Генератор и кабинет показывают честные статусы вместо обещания точного совпадения всей сметы.
- Добавлен `src/productpipeline.js` для ролей товаров, target и ограничений keep mode. Тесты: 21/21.
- Автоматические 2–4 базовых варианта не включены: им нужен отдельный выбор и биллинг. Live image/vision QA в этом изменении не запускался.

## Исправленные баги (важно помнить)

- **Двойная генерация**: воркер не менял статус queued при старте — два слота брали одну задачу, каждый рендер оплачивался дважды. Лечится атомарным `UPDATE ... RETURNING` в `claimNextRender`.
- Модель возвращала JPEG, сохранялся как `.png` — теперь расширение определяется по сигнатуре байтов (`detectImageExt`).
- `npm start` игнорировал `.env` (нет dotenv) — исправлено через `--env-file` (Node ≥ 20.6).
- `spendCredit`: `FOR UPDATE` с агрегатом невалиден в Postgres — блокируем строку `users`.

## Не сделано (очередь)

- Вотермарка на бесплатных рендерах (sharp, вшивать в файл на сервере).
- Импорт каталога с сайтов поставщиков (таблица `suppliers` готова; LLM-нормализация; правило свежести цен: ответ LLM > сайт > старое, с датой и источником; фильтр по сайтам в матчинге).
- Матчинг на эмбеддингах (SigLIP/CLIP) вместо пересечения ключевых слов.
- Оценка размеров комнаты (metric depth — отдельный GPU-сервис).
- PDF-смета (pdfkit/puppeteer), переключатель версий рендера в UI (`parent_render_id` уже пишется), TTL-чистка `data/`, аналитика воронки, рефералка.
- Прод-конфиг VPS: `YUKASSA_SHOP_ID/SECRET` заданы, `PAYMENTS_ENABLED=true`, `REFUNDS_ENABLED=false`; осталось `RECEIPTS_WEBHOOK_URL` (чеки самозанятого), HTTP-уведомления ЮKassa, live-canary, backup/restore, apex-домен, опционально отключить SSH по паролю.
