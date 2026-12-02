# Правила промта

Base-промт = **код** (`src/fastprompt.js`). Редактируемые правила `promptconfig` с 2026-12-02 в генерацию не подключены.

- Код: `src/fastprompt.js` (base-промт, правила — константы), `src/openrouter.js` (edit/move-промты), `src/roomtypes.js` (комнаты, поле `fast`).
- Правила: `src/promptconfig.js` (дефолты) + `app_settings.prompt.rules.v1` (админка «Промт») — сохраняются, но в base-генерацию не попадают.

## Поля (legacy, в base-генерацию не попадают)

| Ключ | Что задаёт | Применяется |
|---|---|---|
| `lighting` | тёплый многослойный свет, cove, лампы, запрет плоского света | нет |
| `cleanup` | убрать/спрятать ТВ, провода, радиатор, старые зеркала/люстры | нет |
| `window` | шторы, тюль, римские/рулонные, скрытый карниз | нет |
| `pinterest` | арт, полки, мелочи, техника, плюш, сцены | нет |
| `photo` | 24–35 мм, golden hour, film grain, grading, не CGI | нет |
| `dimensions` | блок размеров комнаты | нет |
| `geometryLock` | нерушимая геометрия: метры + запреты проёмов/высоты/перспективы | нет |
| `scalePlan` | план мебели/проходов | нет |
| `bed` | длина кровати (спальня/детская) | нет |
| `radiators` | вентилируемые экраны | нет |
| `furnitureOn` | «оставить мебель» | нет |
| `furnitureOff` | «мебель не учитывать» | нет |
| `catalogOn` / `catalogOff` | товары/смета | нет |
| `styling` (room) | Pinterest-стайлинг комнаты | нет |
| `extra` | свободный текст | нет |
| `avoid` | негативный список | нет |

Регрессия промтов — `npm run test:regression` (фиксирует вывод `buildFastPrompt`).

## Структура base-промта

Собирается `buildFastPrompt` (`src/fastprompt.js`), ~1,7К символов:

1. `TASK` — тот же room с той же камеры; finished interior, готовый к заселению.
2. `ARCHITECTURE LOCK` — камера, объём, окна/двери, встроенное, розетки/радиаторы (позитивные формулировки: PRESERVE EXACTLY).
3. `STYLE` — `styles.prompt_description` или словарь `STYLES`.
4. `ROOM` — однострочник типа комнаты (поле `fast` в `src/roomtypes.js`).
5. `FURNITURE` — сохранить существующую или обставить с нуля (`keepFurniture`).
6. `FINISHED INTERIOR` — жилой, законченный интерьер, не шоурум.
7. `DIMENSIONS` — при наличии размеров комнаты.
8. `OUTPUT` — фотореалистичное editorial-фото, не CGI.

## Direction (вне пайплайна)

- С 2026-12-02 арт-директор и variability в базовой генерации не вызываются; `buildArtDirection` остался только для `/api/estimate-room`. См. [GENERATION.md](GENERATION.md#5-direction-и-кэш).

## Позитивные формулировки вместо negative prompt

FLUX 3 не имеет negative prompt. Фразы «no new windows», «do not add a door» и аналоги модель воспринимает как цели, а не запреты. Поэтому в промте используется:
- `FINAL STATE` — позитивное описание итогового кадра;
- `PRESERVE EXACTLY` / `KEEP EXACTLY` — что сохраняем;
- `keep ... unchanged`, `leave ... clear`, `ignore ...` вместо `do not ...`.

Исключения — технические контексты, где модель не путает отсутствие с действием: `no text` → `clean, unmarked surfaces`, `no watermark` → `the frame contains only the room`.

## Очистка комнаты

Отдельный промт/модель (`cleanup.config.v1`, админка «Очистка»), не часть base. Только при `keep_furniture=false`, запускается асинхронно при первом enqueue; shell хранится на комнате. Плейсхолдеры `{room}`, `{keep}`, `{remove}`. Выключена по умолчанию.

## Правки

Edit-промт короткий: «Image 1 — current render, Image 2 — reference, change only target». Правила `lighting/cleanup/...` к нему не применяются. У товарной карточки игнорируются фон, свет, ракурс, стейджинг. После правки — vision QA.

## Как менять

1. Base-промт — в `src/fastprompt.js` (блоки-константы) и `src/roomtypes.js` (поле `fast`); админка «Промт» на генерацию не влияет.
2. Не дублировать текст правил в нескольких местах.
3. После изменения — `npm test`, `npm run test:regression`, canary, `docs/HISTORY.md`.

## Связанные документы

- [GENERATION.md](GENERATION.md)
- [ADMIN.md](ADMIN.md)
- [HISTORY.md](HISTORY.md)
