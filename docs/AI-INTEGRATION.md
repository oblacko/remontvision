# AI-интеграция

Провайдер генерации/vision изолирован в `src/openrouter.js`; base-промт собирает `src/fastprompt.js` (один image-вызов, без vision-стадий). Арт-директор (`src/artdirector.js`) и кэш `room_analysis` с 2026-12-02 генерацией не используются. Актуальный пайплайн — [GENERATION.md](GENERATION.md).

## Текущая конфигурация

| Роль | Модель (код-дефолт) | Где менять |
|---|---|---|
| Render | `black-forest-labs/flux-3-image` | `app_settings.model.render` / `RENDER_MODEL` / админка |
| Edit | пусто = render | `app_settings.model.edit` / `EDIT_MODEL` |
| Vision | `google/gemini-3.1-pro-preview` | `app_settings.model.vision` / `VISION_MODEL` |
| Art direction + direction | `deepseek/deepseek-v4.1-flash-1017` | `ART_DIRECTOR_MODEL` / админка моделей |
| Cleanup | `black-forest-labs/flux-3-image-klein` | `cleanup.config.v1` |
| Layout | DeepSeek Flash | `LAYOUT_MODEL` / `DIRECTION_MODEL` |

Прокси — `src/proxy.js`, применяется без рестарта. `MOCK_MODE` включается отсутствием `OPENROUTER_API_KEY`.

## Контракт модуля

```js
export const MOCK_MODE;
export function log(obj);
export async function assertConfig();
export async function listImageModels();
export function buildFastPrompt({ style, styleDescription, roomType, keepFurniture, concept, styleRef, dimensions }); // src/fastprompt.js
export function buildEditPrompt({ roomType, target, instruction, hasRef, refLabel, refDimensions });
export async function generateRender({ prompt, sourceImageB64, referenceImagesB64, aspectRatio, resolution, model });
export async function generateCleanupRender({ prompt, sourceImageB64, aspectRatio, model, resolution, aspect });
export async function visionJson({ system, user, images, model });
export async function buildArtDirection({ imageDataUrl, roomType, style, styleDescription, dimensions, keepFurniture, styleId, conceptId, usedDirections });
export function composeArtDirectionPrompt({ roomType, style, styleDescription, dimensions, keepFurniture, styleId, conceptId, usedDirections });
export function normalizeDirection(parsed, { styleId, conceptId, compatibility });
export async function analyzeRoomBrief({ imageDataUrl, roomType });
export async function parseRender(renderB64, mime);
export function snapAspect(width, height, allowed);
export const MAX_REFERENCES; // 4
```

## Direction и кэш (вне пайплайна)

- С 2026-12-02 базовая генерация direction и кэш не использует: воркер `room_analysis`/`generation_cache` не читает и не пишет.
- `buildArtDirection` (`src/artdirector.js`) вызывается только из `/api/estimate-room` (фронтендом не вызывается).
- Отдельного direction-агента и `DIRECTION_CACHE_*` больше нет.

## Арт-директор и repair scope (вне пайплайна)

- `buildArtDirection`, `buildRepairScope`, `buildLayoutPlan` базовой генерацией не вызываются; код остаётся в репо (`src/artdirector.js`, `src/layoutagent.js`).
- Стоимость design — в `renders.cost_breakdown`; стоимость cleanup — в `rooms.cleanup_cost_usd`; авто-разбор `PARSE_AUTO` — ключ `render_analysis_auto`.

## Возможности моделей

`src/modelcaps.js`:

- Seedream: resolution 1K/2K, aspect.
- FLUX 3 Image/Klein: 768/1K/1.5K/2K/4K, aspect.
- FLUX 2 Pro: **resolution не отправляется**; content moderation возможен.
- Gemini: resolution не отправляется; aspect из безопасного списка.
- Image-only модели (Seedream/FLUX) не используют chat-fallback.

## Провайдерские грабли

- `/images` 400 — смотреть тело; не маскировать chat-fallback.
- FLUX 2 Pro: без resolution; BFL может блокировать спальни/кровати.
- Формат выхода JPEG/WebP/PNG — определять по сигнатуре (`detectImageExt`).
- Стоимость — `usage.cost`.
- `withImageSlot` (семафор): не обходить слот и не повторять упавший вызов.
- 429: до 4 попыток 10/20/40 с + `Retry-After`.
- Прокси: OpenRouter WAF может блокировать IP VPS.
- `PARSE_AUTO=1` включает авто-разбор после раннего done; по умолчанию off, стоимость пишется отдельно.

## Добавить провайдера

1. Создать `src/provider-<name>.js` с контрактом выше.
2. Переключить импорты в `server.js`/`jobs.js` (или фабрику по env).
3. Добавить ключи в env.
4. Проверить `assertConfig`, `/api/models`, живой рендер, итерацию, вертикальное фото.
5. Обновить `modelcaps.js` и docs.

## Не входит в провайдера

- Эмбеддинг-матчинг товаров (catalog-service).
- Metric depth/размеры комнаты.
- Inpainting/маски.
- Стадийная оркестрация — `jobs.js`.

## Связанные документы

- [GENERATION.md](GENERATION.md)
- [ARCHITECTURE.md](ARCHITECTURE.md)
- [OPERATIONS.md](OPERATIONS.md)
