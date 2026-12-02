# Полный сценарий генерации: данные, источники и зависимости

Как фото превращается в дизайн: запросы, данные, себестоимость. Код: `src/server.js`, `src/jobs.js`, `src/fastprompt.js`, `src/openrouter.js`, `src/designdata.js`.

## 1. Пользовательский сценарий

```mermaid
flowchart TD
  U["Пользователь"] -->|"JPG/PNG/WebP/HEIC ≤15 МБ"| UP["Загрузка фото"]
  UP --> GEN["Выбор комнаты, до 10 пар стиль×концепт, tier"]
  GEN --> API["POST /api/rooms"]
  API --> Q["Очередь: rooms + N×renders(queued) + кредиты"]
  Q --> W["Worker: claim + lease"]
  W --> DONE["renders.done + rooms.done"]
  DONE --> RESULT["Кадр, разбор по кнопке, правки"]
  RESULT -.->|"UI скрыт до оживления"| PROC["Найти товары (MCP)"]
```

## 2. Пайплайн рендера

```mermaid
flowchart TD
  START["processRender(render, claim)"] --> LOAD["room, render, style, concept, tier"]
  LOAD --> MODE{"iteration?"}
  MODE -->|"да"| EDIT["parent render + buildEditPrompt"]
  MODE -->|"нет"| CLEAN{"cleanup включён и keep_furniture=false?"}
  CLEAN -->|"да"| SHELL["FLUX 3 Klein → shell (async при enqueue)"]
  CLEAN -->|"нет"| PROMPT["buildFastPrompt"]
  SHELL --> WAIT["wait shell ≤30 с по умолчанию"]
  WAIT --> PROMPT
  PROMPT --> REF{"reference / swatches?"}
  REF -->|"да"| ROLE["IMAGE 2 — STYLE REFERENCE + роль изображения"]
  REF -->|"нет"| DESIGN["generateRender: один image-вызов"]
  ROLE --> DESIGN
  EDIT --> DESIGN
  DESIGN --> STORE["fitAspect + putBuffer"]
  STORE --> QA{"ARCHITECTURE_QA_ENABLED=1?"}
  QA -->|"да"| ARCH["opt-in vision QA: observe / enforce"]
  QA -->|"нет"| DONE["ранний done"]
  ARCH --> DONE
  DONE --> ANALYZE["разбор по кнопке / PARSE_AUTO"]
  ANALYZE --> SAVE["renders.analysis + cost_breakdown"]
```

Для базового рендера `buildFastPrompt` собирает блоки `TASK`, `ARCHITECTURE LOCK`, `STYLE`, `ROOM`, `FURNITURE`, `FINISHED INTERIOR`, `OUTPUT`; при наличии данных добавляются `IMAGE 2 — STYLE REFERENCE` после architecture lock, `CONCEPT` после style и `DIMENSIONS` перед output. Описание концепции берётся из `conceptById`, строка комнаты — из `roomtypes.fast`. Vision-стадий repair scope, art direction и layout в base-пути нет.

## 3. Что откуда берётся

| Данные | Источник | Куда попадает |
|---|---|---|
| Фото комнаты | `rooms.photo_path` | Image 1 для design; opt-in architecture QA |
| Пустой каркас | `rooms.precleaned_shell_path` | source для design вместо исходного фото |
| Родительский рендер | `renders.parent_render_id` | source и смета для правок |
| Тип комнаты | `rooms.room_type`; `app_settings.roomtypes.config.v1` | `prompt` в TASK, `fast` в ROOM, слоты и электрика |
| Стиль | `styles` (`name`, `key`, `prompt_description`) | STYLE |
| Концепция | `designdata.js`, `renders.concept` / `rooms.concept_key` | описание `conceptById` в CONCEPT |
| Фото-референсы | `style_references` (approved) | 1 art ref + блок его роли в режиме `reference` |
| Режим стиля | `style.reference.mode.v1` | text/reference/swatches |
| Класс материалов | `rooms.price_tier` | meta и последующий разбор; в fast prompt не подставляется |
| Размеры | `rooms.room_width_m/...` | DIMENSIONS, `meta.dimensions`, breakdown и паспорт |
| Промт-правила (legacy) | `app_settings.prompt.rules.v1` | базовой генерацией не читаются |
| Модель | `app_settings.model.render` > env | `generateRender` |
| Модель правок | `app_settings.model.edit` > env; пусто = render | iterate |
| Vision | `app_settings.model.vision` > env | opt-in QA и разбор |
| Очистка | `cleanup.config.v1` | `generateCleanupRender` |
| Каталог | `products`, `style_products` | старые рендеры/правки; product refs в base не уходят |
| Товары по рендеру | catalog-service (MCP) | `render.analysis.products` |
| Прокси | `app_settings`/env | все OpenRouter-запросы |
| Кредиты | `credit_txn` | списание/возврат |
| Себестоимость | `usage.cost` | `renders.cost_usd` / `meta.cost_breakdown` |

## 4. Себестоимость

| Ключ | Запрос | Когда |
|---|---|---|
| `cleanup` (async) | FLUX 3 Klein | первый enqueue комнаты, `keep_furniture=false`; стоимость в `rooms.cleanup_cost_usd`, не в `cost_breakdown` рендера |
| `design` | image generation | базовый рендер и правка; у base это единственный обязательный вызов |
| `architecture_qa` | vision-QA | только opt-in `ARCHITECTURE_QA_ENABLED=1`; observe или enforce |
| `product_qa` | vision-QA товара | правка с product ref, обязательная проверка |
| `render_analysis_auto` | vision-разбор | `PARSE_AUTO=1`, после раннего done |
| `render_analysis` | fallback-разбор | `ARCHITECT_ON_DEMAND=false` |
| `failed` | стоимость упавшего запроса | ошибка |

В базовом `cost_breakdown` больше нет расходов `art_direction`, `repair_scope`, `layout`, `architect_review` и `design_retry`: эти стадии из base-пути удалены. Дополнительный vision-разбор по кнопке тарифицируется отдельно в breakdown-пути.

Смотреть: кабинет → «Себестоимость», `GET /api/rooms/:id` → `render.cost_usd/cost_breakdown`, админка «Логи», логи `render_done`/`render_error`.

## 5. Режимы

| Флаг | Влияет на |
|---|---|
| `keep_furniture=true` | один проход, мебель сохраняется |
| `keep_furniture=false` | очистка (если включена) → дизайн |
| `style.reference.mode.v1: mode=text` | только текст, без Image 2 и блока его роли (default) |
| `style.reference.mode.v1: mode=reference` | 1 approved art ref + `IMAGE 2 — STYLE REFERENCE` |
| `style.reference.mode.v1: mode=swatches` | material board + текстовая роль «только палитра/отделка/свет» |
| `render_models.art_direction_enabled` | legacy-настройка; base-рендер не читает |
| `ARCHITECTURE_QA_ENABLED=1` | opt-in QA архитектуры после image-вызова (default off) |
| `PARSE_AUTO=1` | авто-разбор после раннего done (default off) |
| `WORKER_CONCURRENCY` | параллелизм рендеров (1–500, default 100) |

## 6. Ошибки и кредиты

- Ошибка запроса → `renders.error`, `rooms.error`; кредит возвращается.
- Товарный QA rejected → `rejected`, кредит возвращается, родитель активен.
- Зависание: lease/requeue; processing > 60 мин → error + refund.
- Себестоимость в USD не возвращается: провайдер уже списал.
- 402 → пополнение; 401 → вход; 409 → рендер идёт.

## 7. Связанные документы

- [GENERATION.md](GENERATION.md)
- [GENERATION-QUEUE.md](GENERATION-QUEUE.md)
- [STATUS.md](STATUS.md)
- [PROCUREMENT.md](PROCUREMENT.md)
