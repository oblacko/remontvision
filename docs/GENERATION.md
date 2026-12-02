# Генерация

Как фото превращается в дизайн, правки и разбор. Актуальное состояние — [STATUS.md](STATUS.md).

## Режимы

| Режим | Что делает | Флаги комнаты |
|---|---|---|
| Обычный редизайн | меняет отделку, свет, текстиль; мебель сохраняется/двигается | `keep_furniture=true` |
| Свободный дизайн | очищает комнату до пустого каркаса, затем обставляет | `keep_furniture=false` + очистка включена |
| Мульти-стиль | до 10 пар «стиль × концепция», каждая — отдельный рендер | `items: [{style, concept}]` |

Очистка **выключена по умолчанию** (`cleanupconfig.js`). При `keep_furniture=false` и включённой очистке shell строится асинхронно при первом enqueue комнаты; `processRender` ждёт его до 30 с по умолчанию (`RENDER_SHELL_WAIT_MS`, максимум 300 с; heartbeat `waiting_shell`), затем рисует дизайн по оригинальному фото.

## Путь базового рендера

```mermaid
flowchart LR
  A["Фото + items + тип + tier"] --> B["POST /api/rooms"]
  B --> C["N × renders(queued) + кредиты"]
  C --> CL["cleanup при первом enqueue (async, если включён)"]
  C --> W["Worker: claim + lease"]
  CL --> W
  W --> P["buildFastPrompt"]
  P --> I["design: один image-вызов (FLUX 3 Image)"]
  I --> S["fitAspect + storage"]
  S --> QA["architecture QA (env, default off)"]
  QA --> DONE["render done"]
```

### 1. Ввод

`POST /api/rooms` (multipart): фото, `items` (1–10 `{style, concept}`), тип комнаты, tier, флаги, размеры, разрешение, модель. Валидация: нет фото → 400, нет стиля/items → 400, размеры 1–30 м, высота 2–10 м, кровать 1–4 м.

### 2. Очередь и аренда

- В одной транзакции создаются `rooms` и N `renders(status=queued)`; кредит списывается за каждый вариант.
- `claimNextRender` — `FOR UPDATE SKIP LOCKED` + lease 5 минут + `claimed_by`.
- Heartbeat каждые 30 с; requeue/reaper — только истёкшие lease; processing старше 60 минут → error + refund.
- `WORKER_CONCURRENCY` (env, 1–500, по умолчанию 100) — сколько рендеров в работе; image-вызовы идут параллельно в пределах семафора (`IMAGE_CONCURRENCY*`: система/провайдер/пользователь).

### 3. Стиль и референсы

Режим стиля (`style.config.v1`): `text` (по умолчанию), `reference`, `swatches`.

- `reference`: approved `style_references` для комнаты; в базовый кадр — **один** art ref.
- `swatches`: material board из стиля.
- Пользовательский style-ref и hero-референсы по умолчанию не используются (режим `text`).
- Product refs в базовый кадр не попадают: только в точечную правку.

### 4. Vision-этапы

С 2026-12-02 в базовом рендере их нет: один image-вызов, без `repair_scope`, арт-директора и layout-плана. Vision остаётся в правках (товарный QA) и в разборе интерьера по кнопке.

### 5. Direction и кэш

- Direction, кэш `room_analysis` и `generation_cache` базовой генерацией не используются: воркер их не читает и не пишет.
- Модули `src/artdirector.js`, `src/roomanalysis.js`, `src/variability.js`/`variety.js`, `src/layoutagent.js`, `src/openings.js`, `src/bboxprompt.js` остаются в репо; арт-директор вызывается только из `/api/estimate-room`.

### 6. Промт

Базовый промт собирает `buildFastPrompt` (`src/fastprompt.js`), ~1,7К символов:

- карта изображений: исходник + необязательный art ref; product refs нет; при наличии art ref его роль добавляется блоком `IMAGE 2 — STYLE REFERENCE`;
- блоки `TASK`, `ARCHITECTURE LOCK`, `STYLE`, `ROOM`, `FURNITURE`, `FINISHED INTERIOR`, `OUTPUT`; условно — `CONCEPT` после STYLE и `DIMENSIONS` перед OUTPUT;
- правила — константы в коде; у типов комнат — поле `fast` в `src/roomtypes.js`; описание стиля — `styles.prompt_description` или словарь `STYLES`; описание концепции — `conceptById` из `src/designdata.js`.

Правила админки (`app_settings.prompt.rules.v1`, `src/promptconfig.js`) base-генерацией не используются. Edit/move-промты — `buildEditPrompt`/`buildMoveRemovalPrompt` в `src/openrouter.js`. Регрессия промтов — `npm run test:regression`.

### 7. Очистка и image generation

- При `keep_furniture=false` + включённой очистке: FLUX 3 Klein запускается асинхронно при первом enqueue, shell хранится в `rooms.precleaned_shell_path`; `processRender` ждёт его до 30 с (`RENDER_SHELL_WAIT_MS`), затем рисует по shell.
- Основной вызов — FLUX 3 Image (модель/разрешение из админки), 1K/auto по умолчанию.
- `resolution` не отправляется для моделей, которые его не поддерживают (FLUX 2 Pro).
- Выход прогоняется через `fitAspect` к пропорции исходника; стоимость (`usage.cost`) — в `renders.cost_usd`. Стоимость cleanup — в `rooms.cleanup_cost_usd`.
- Без `OPENROUTER_API_KEY` — mock-режим: демо-картинка, расходов нет.

### 8. Анализ

Разбор интерьера запускается кнопкой (`ARCHITECT_ON_DEMAND`) или автоматически при `PARSE_AUTO=1` (по умолчанию off) после раннего done. `parseRender` возвращает items, surfaces, visible, electrical; стоимость авто-разбора — отдельный ключ `render_analysis_auto`. RAL считается только для окрашиваемых поверхностей. Анализ — в `renders.analysis`.

### 9. Смета

**Важно:** для новых базовых рендеров `render_items` пуст (design-first). Смета заполняется у старых рендеров и при правках (копируется у родителя). Подбор товаров — отдельный MCP-путь, см. [PROCUREMENT.md](PROCUREMENT.md).

## Правки

`POST /api/rooms/:id/iterate`:

- `text`, `target`, `product_id`, `refs`/`ref_meta`, `ref`/`ref_url`, `parent_id`, `move`.
- Первые 3 правки бесплатны, 4-я и далее — 1 кредит.
- Edit-промт короткий: «Image 1 — current render; Image 2 — reference; change only X».
- Товарная правка: vision QA проверяет архитектуру, соответствие товару, артефакты, качество; все четыре `true` — иначе `rejected` + refund.

## Ошибки и кредиты

- Ошибка generation/vision → `render.error`, `room.error`, кредит возвращается.
- Таймаут/зависание → error + refund.
- 402 → пополнение; 401 → вход; 409 → комната ещё генерируется.

## Логи и метрики

- `render_start`, `room_cleanup_done`, `room_cleanup_wait_timeout`, `render_analysis_auto`, `render_image_ok`, `render_done`, `render_error`, `render_lease_lost`.
- `renders.prompt`, `renders.meta`, `renders.cost_breakdown`.
- Замеры ёмкости: [ops/QUEUE-CAPACITY.md](ops/QUEUE-CAPACITY.md).

## BBOX-заморозка архитектуры (вне пайплайна)

С 2026-12-02 базовый рендер bbox-заморозку не использует: `src/openings.js` и `src/bboxprompt.js` остаются в репо, но воркером не вызываются, `BBOX_LOCK_ENABLED` ни на что не влияет.

## Каталог 32 стилей

`src/designdata.js` содержит 32 стиля. В основном сценарии показываются 10 featured (топ спроса), остальные доступны в библиотеке `/styles`. У каждого стиля есть:
- `name` — академическое название для URL/SEO;
- `display_name` — продающее название для UI;
- `family` — семейство для фильтров;
- `palette`, `materials`, `axes`, `prompt_en`, `description`.

Матрица совместимости — 32 × 10 (320 ячеек). `prompt_en` пишется по гайду FLUX 3: полный сцен-капшн, свет с направлением, hex+имя цвета, камера, позитивные формулировки.

## Designer signature move (вне пайплайна)

С 2026-12-02 арт-директор в базовой генерации не вызывается, блок `DESIGNER SIGNATURE MOVE` в промт не попадает. Код (`src/artdirector.js`, `src/designerprompt.js`) остаётся в репо.

## Вариативность (variability axes, вне пайплайна)

С 2026-12-02 базовая генерация variability не использует: `src/variety.js`/`src/variability.js` остаются в репо, но воркером не вызываются. Повторные рендеры с одинаковыми стилем и концепцией отличаются только за счёт самой модели; разные концепции дают разные блоки CONCEPT.

## Architecture QA

`ARCHITECTURE_QA_ENABLED=true` + `ARCHITECTURE_QA_ENFORCE=false` — режим observe: vision сравнивает исходник и рендер, логирует дрейф окон/дверей/пропорций и показывает notice пользователю. По умолчанию выключено.

## Ограничения

- Смета новых рендеров пуста; старый procurement не подключён.
- Нет inpainting люстр/розеток.
- Один провайдер — OpenRouter.
- Style-ref/hero-референсы выключены по умолчанию.
- Правила админки (`promptconfig`: `catalogOn`, `styling` и др.) base-генерацией не применяются — промт собирается из констант `src/fastprompt.js`.
- Direction/акцент/variability/bbox-заморозка в base-генерации не используются (см. выше).

## Связанные документы

- [GENERATION-FLOW.md](GENERATION-FLOW.md)
- [GENERATION-QUEUE.md](GENERATION-QUEUE.md)
- [PROMPT-RULES.md](PROMPT-RULES.md)
- [API.md](API.md)
