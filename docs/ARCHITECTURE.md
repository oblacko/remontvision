# Архитектура

Карта системы: [architecture.png](architecture.png) · [architecture.svg](architecture.svg).

## Верхнеуровневая схема

```mermaid
flowchart LR
  U["Пользователь"] --> N["Nginx + TLS"]
  A["Админ"] --> N
  N --> E["Express API"]
  E --> P[("Postgres")]
  E --> F[("Storage: диск / S3")]
  E --> Q["Очередь renders"]
  Q --> W["Worker (в процессе API)"]
  W --> P
  W --> F
  W --> O["OpenRouter"]
  O --> S["Image: FLUX 3 Image / Klein"]
  O --> G["Vision: Gemini 3.1 Pro"]
  O --> D["Art direction + direction: DeepSeek Flash"]
  E --> R["Resend"]
  E --> Y["Robokassa / ЮKassa"]
  E --> X["Прокси (опционально)"]
  E --> C["catalog-service (FastAPI + pgvector + MCP)"]
```

## Компоненты

| Компонент | Ответственность | Код |
|---|---|---|
| Nginx | TLS, HSTS, проксирование на `127.0.0.1:3000`, apex → www | конфиг на VPS |
| Express API | auth, комнаты, рендеры, админка, шаринг, платежи, статика | `src/server.js` |
| Worker | claim/lease, `processRender`, стадии, refund | `src/jobs.js` |
| Очередь | `renders` + lease/`claimed_by`, `WORKER_CONCURRENCY` | `src/db.js`, `src/jobs.js` |
| Image-слот | семафор image-вызовов: система/провайдер/пользователь | `src/imageslot.js` |
| Direction | вне пайплайна с 2026-12-02 (base-рендер — один image-вызов) | `src/artdirector.js`, `src/roomanalysis.js`, `src/variability.js` |
| Postgres | пользователи, комнаты, рендеры, товары, стили, кредиты, платежи | `src/db.js`, `migrations/` |
| Storage | фото, рендеры, картинки товаров/референсов | `src/storage.js` |
| OpenRouter | image + vision | `src/openrouter.js`, `src/openrouteragent.js` |
| Resend/SMTP | OTP и письма | `src/auth.js`, `src/mailer.js` |
| Платежи | Robokassa/ЮKassa, вебхуки, возвраты | `src/payments.js`, `src/robokassa.js` |
| Подбор товаров | MCP/catalog-service (текущий путь) | `src/visionagent.js`, `src/catalogclient.js`, `catalog-service/` |
| Legacy procurement | Yandex-путь, **не подключён** | `src/procurement*.js` |
| Search Lab | внутренний R&D-стенд | `src/search*.js`, `web/src/components/Search*.tsx` |
| React | лендинг, генератор, кабинет, админка, шаринг | `web/src/` |

## Потоки

### Создание генерации

1. `POST /api/rooms` (multipart): фото, до 10 пар `{style, concept}`, тип комнаты, класс, флаги.
2. Проверяются auth и кредиты; модель/разрешение. (`POST /api/rooms` — без rate limit; прочие мутирующие роуты под лимитом.)
3. В одной транзакции: `rooms` + N × `renders(status=queued)`, списание за каждый вариант.
4. Воркер забирает рендер через `FOR UPDATE SKIP LOCKED`, ставит lease 5 минут и `claimed_by`.
5. При первом enqueue запускается асинхронная очистка (если нужно). `processRender` ждёт shell до 30 с (`RENDER_SHELL_WAIT_MS`), собирает base-промт (`buildFastPrompt`) и вызывает OpenRouter одним image-вызовом.
6. Результат — в Storage, анализ — в `renders.analysis`, стоимость — в `cost_usd`; стоимость очистки — в `rooms.cleanup_cost_usd`.
7. UI поллит `GET /api/rooms/:id` до `done`/`error`; прогресс «N из 8» по рендерам.

### Аренда и восстановление

- Heartbeat продлевает lease каждые 30 секунд; при ожидании shell (`waiting_shell`) продлевается и `started_at`.
- `requeueProcessing` возвращает в очередь только истёкшие lease.
- Reaper раз в 5 минут: queued старше 24 часов **или** processing дольше 60 минут → error + refund.
- Завершение/heartbeat проверяют `claimed_by`: воркер, потерявший lease, не перезаписывает результат.

### Правка

`POST /api/rooms/:id/iterate` создаёт дочерний render с `parent_render_id`, коротким edit-промтом и референсом (товар/файл/URL). Первые 3 правки бесплатны, 4-я и далее — 1 кредит. Товарная правка проходит vision QA; при отказе — `rejected`, родитель остаётся активным, кредит возвращается.

### Публичный шаринг

`POST /api/renders/:id/share` создаёт/возвращает `share_token`. `/s/:token` отдаёт картинку, стиль, комнату, лайки и комментарии; смета и фото комнаты не публикуются.

## Данные

| Таблица | Назначение |
|---|---|
| `users`, `sessions`, `auth_identities` | аккаунты и вход |
| `rooms` | фото, стиль, тип, tier, флаги, размеры, precleaned shell, статус/стоимость async cleanup |
| `renders` | версия: style/concept, prompt, model, cost, image, analysis, share_token, edit refs, **lease/claimed_by** |
| `render_items` | смета конкретного рендера (у новых базовых рендеров пусто) |
| `products`, `style_products` | каталог и избранные товары стиля |
| `styles`, `style_references`, `concepts` | стили, референсы, концепции |
| `credit_txn`, `payments`, `refunds`, `receipts` | кредиты и платежи |
| `room_analysis` | кэш анализа комнаты: размеры/мебель/ремонт/art direction/layout (с 2026-12-02 воркером не используется) |
| `generation_cache` | кэш layout-плана (kind/key/value, TTL; вне пайплайна) |
| `render_likes`, `render_comments` | шаринг |
| `product_clicks` | клики из сметы через `/go/:id` |
| `app_settings` | модели, прокси, правила промта, настройки |
| `search_*`, `articles`, `roadmap_items`, `design_registry` | Search Lab, статьи, роадмап, история direction |
| `legal_docs`, `legal_acceptances` | оферта/ПДн/акцепты |
| `_migrations` | применённые SQL-миграции |

## Деплой

```mermaid
flowchart LR
  Dev["git push main"] --> CI["GitHub Actions: test"]
  CI -->|green| Deploy["SSH на VPS: git pull + docker compose up -d --build"]
  Deploy --> Migr["migrations при старте"]
  Migr --> Smoke["smoke: /api/health, /, /app, /offer"]
```

- VPS: Docker Compose, Postgres 16, app, catalog (FastAPI), catalog-db (pgvector).
- Nginx и Let's Encrypt — на хосте.
- `.env` на VPS не перезаписывается деплоем.
- S3 включается переменными; иначе диск.
- CI: backend unit + integration, web lint/build, catalog pytest; деплой без зелёного `test` не запускается.

## Безопасность

- httpOnly cookie `rv_sid`, OTP, сессии.
- Owner-check на комнаты, файлы, рендеры.
- Админка по `X-Admin-Key` (`ADMIN_KEY`).
- SSRF-защита при загрузке картинок по URL (`fetchRemoteImage`).
- Санитайз изображений (EXIF/GPS) через sharp.
- Секреты только в env; прокси-пароль маскируется.

## Текущие ограничения

- Один основной провайдер (OpenRouter).
- Inpainting люстр/розеток отсутствует.
- Каталог демонстрационный, 0 URL; заказы невозможны.
- Новая смета не заполняется; старый procurement не подключён.
- Бэкап/restore-скрипты есть, но расписание/off-site/алерты не настроены; диск прода 91%.
- Style-ref/hero-референсы выключены по умолчанию.
- Direction и акцент для кастомных admin-стилей без статической палитры ограничены `facts_only`/общим акцентом.
- Старый `/app` — 301.

## Связанные документы

- [STATUS.md](STATUS.md) — что реально работает
- [GENERATION.md](GENERATION.md)
- [GENERATION-QUEUE.md](GENERATION-QUEUE.md)
- [API.md](API.md)
- [OPERATIONS.md](OPERATIONS.md)
