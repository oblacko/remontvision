// Клиент OpenRouter: рендер через Image API, разбор рендера через chat/completions (vision).
// Документация: https://openrouter.ai/docs/guides/overview/multimodal/image-generation
// Если задан прокси — гоним через него только запросы OpenRouter (см. src/proxy.js).

import { roomTypeByName } from './roomtypes.js';
import { getModelConfig } from './modelconfig.js';
import { supportsAdvancedOptions, modelFamily, supportsResolution } from './modelcaps.js';
import { SLOT_LABELS } from './pricing.js';
import { proxyFetch } from './proxy.js';
import { withImageSlot as acquireImageSlot } from './imageslot.js';

const BASE = 'https://openrouter.ai/api/v1';

export const MOCK_MODE = !process.env.OPENROUTER_API_KEY;

const HTTP_REFERER = process.env.APP_URL || 'http://localhost:3000';
const TIMEOUT_MS = Number(process.env.OPENROUTER_TIMEOUT_MS || 120_000);
// Дефолт снижен со 150 с: BFL почти всегда отвечает < 60 с; зависший вызов 300 с
// блокировал image-слот и lease, удерживая очередь. Один retry уже есть, так что
// редкий медленный ответ всё равно получает шанс, но не 10 минут подряд.
const IMAGE_TIMEOUT_MS = Number(process.env.OPENROUTER_IMAGE_TIMEOUT_MS || 150_000);
export const MAX_REFERENCES = 4; // сколько референсов уходит в генерацию (проверяй supported_parameters модели)

// --- логирование: json-строки для юнит-экономики и отладки ---
export function log(obj) {
  console.log(JSON.stringify({ ts: new Date().toISOString(), ...obj }));
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
// Один вызов = один слот семафора (см. src/imageslot.js). Ошибки не повторяем:
// повтор здесь удваивал бы платный вызов, повторы живут в retry-цикле ниже.
export function withImageSlot(fn, options = {}) {
  return acquireImageSlot(fn, options);
}


function headers() {
  return {
    Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
    'Content-Type': 'application/json',
    'HTTP-Referer': HTTP_REFERER,
    'X-Title': 'remontvision',
  };
}

// fetch с таймаутом и экспоненциальным бэкоффом. 4xx (кроме 429) не повторяем.
async function fetchWithRetry(url, options = {}, { retries = 2, timeoutMs = TIMEOUT_MS } = {}) {
  let attempt = 0;
  let lastErr;
  while (attempt <= retries) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await proxyFetch(url, { ...options, signal: ctrl.signal });
      if (r.ok) return r;
      const body = (await r.text()).slice(0, 300);
      lastErr = new Error(`${url}: ${r.status} ${body}`);
      // 402 in-flight budget транзиентен: OpenRouter просит подождать (Retry-After).
      // 402 по балансу/лимиту ключа повторять бессмысленно.
      const inFlight402 = r.status === 402 && body.includes('in_flight_budget');
      const waitBody = inFlight402 ? body : '';
      if (r.status !== 429 && r.status !== 402 && r.status < 500) break;
      if (r.status === 402 && !inFlight402) break;
      const retryAfter = Number(r.headers.get('retry-after') || 0);
      if (r.status === 429 || inFlight402) {
        // Джиттер, чтобы параллельные вызовы не били провайдера синхронно.
        const base = retryAfter > 0 ? Math.min(20_000, retryAfter * 1000) : 1000 * 2 ** attempt;
        await sleep(base + Math.floor(Math.random() * 750));
        log({ event: 'llm_retry_wait', status: r.status, url: url.replace(/^https?:\/\/[^/]+/, ''), wait_ms: base, in_flight: Boolean(waitBody) });
      }
    } catch (e) {
      lastErr = e.name === 'AbortError' ? new Error(`${url}: timeout ${timeoutMs}ms`) : e;
    } finally {
      clearTimeout(timer);
    }
    if (attempt < retries) await sleep(1000 * 2 ** attempt + Math.floor(Math.random() * 500));
    attempt++;
  }
  throw lastErr;
}

let INPUT_REFS_OK = true;
const INPUT_REFS_BY_MODEL = new Map();
export const supportsInputRefs = () => INPUT_REFS_OK;

// Баланс и дневной расход ключа: GET /api/v1/key. Нужен мониторингу, чтобы
// параллельные вызовы не упирались в лимиты незаметно для владельца.
// Разрешённые значения resolution по эндпоинтам модели (кэш 24 ч).
// Нужны, чтобы UI не показывал 4K там, где провайдер его не принимает.
const RESOLUTIONS_CACHE = new Map();
export async function modelResolutions(modelId) {
  if (!modelId || MOCK_MODE) return null;
  const hit = RESOLUTIONS_CACHE.get(modelId);
  if (hit && Date.now() - hit.at < 24 * 60 * 60 * 1000) return hit.values;
  try {
    const r = await proxyFetch(`${BASE}/images/models/${modelId}/endpoints`, {
      headers: headers(), signal: AbortSignal.timeout(15_000),
    });
    if (!r.ok) return null;
    const data = await r.json().catch(() => ({}));
    const values = new Set();
    for (const endpoint of data.endpoints || []) {
      const list = endpoint?.supported_parameters?.resolution?.values;
      if (Array.isArray(list)) list.forEach(value => values.add(String(value)));
    }
    const result = values.size ? [...values] : null;
    if (result) RESOLUTIONS_CACHE.set(modelId, { at: Date.now(), values: result });
    return result;
  } catch {
    return null;
  }
}

export async function fetchKeyInfo() {
  if (MOCK_MODE) return { mock: true };
  const r = await proxyFetch(`${BASE}/key`, { headers: headers(), signal: AbortSignal.timeout(15_000) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`key ${r.status}: ${JSON.stringify(data).slice(0, 200)}`);
  return data.data || data;
}

export async function listImageModels() {
  if (MOCK_MODE) return { mock: true, models: [] };
  const r = await proxyFetch(`${BASE}/images/models`, { headers: headers() });
  if (!r.ok) throw new Error(`models: ${r.status} ${await r.text()}`);
  const data = await r.json();
  const models = (data.data || data.models || []).map(m => ({
    id: m.id,
    input_refs: Boolean(m.supported_parameters?.input_references),
  }));
  for (const model of models) INPUT_REFS_BY_MODEL.set(model.id, model.input_refs);
  return models;
}

// Проверка конфига при старте: неверный slug рендер-модели = каждый рендер жжёт 502.
export async function assertConfig() {
  if (MOCK_MODE) return;
  const { render: renderModel, vision: visionModel } = getModelConfig();
  const models = await listImageModels();
  const render = models.find(m => m.id === renderModel);
  if (!render) {
    throw new Error(
      `RENDER_MODEL="${renderModel}" нет в списке image-моделей OpenRouter (получено ${models.length} шт.). ` +
      `Проверьте slug: curl https://openrouter.ai/api/v1/images/models -H "Authorization: Bearer $OPENROUTER_API_KEY" ` +
      `либо откройте GET /api/models у приложения.`
    );
  }
  INPUT_REFS_OK = Boolean(render.input_refs);
  if (!INPUT_REFS_OK) {
    log({ event: 'config_warning', msg: `модель ${renderModel} не поддерживает input_references — референсы товаров в генерацию не уйдут` });
  }
  try {
    const r = await fetchWithRetry(`${BASE}/models`, { headers: headers() }, { retries: 1, timeoutMs: 15_000 });
    const data = await r.json();
    const ids = (data.data || []).map(m => m.id);
    if (!ids.includes(visionModel)) {
      log({ event: 'config_warning', msg: `VISION_MODEL="${visionModel}" не найдена среди chat-моделей — этап разбора рендера будет падать` });
    }
  } catch (e) {
    log({ event: 'config_warning', msg: `не удалось сверить VISION_MODEL: ${String(e.message || e).slice(0, 200)}` });
  }
  log({ event: 'config_ok', render_model: renderModel, vision_model: visionModel });
}

// Единый vision-запрос с JSON-ответом. Используется арт-директором и другими
// вспомогательными анализами, чтобы не дублировать парсинг/заголовки.
export async function visionJson({ system = '', user = '', images = [], model = null, sessionId = null } = {}) {
  if (MOCK_MODE) return { parsed: {}, cost: null };
  const r = await fetchWithRetry(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({
      model: model || getModelConfig().vision,
      ...(sessionId ? { session_id: sessionId } : {}),
      messages: [
        ...(system ? [{ role: 'system', content: system }] : []),
        {
          role: 'user',
          content: [
            { type: 'text', text: user },
            ...images.filter(Boolean).map(url => ({ type: 'image_url', image_url: { url } })),
          ],
        },
      ],
      response_format: { type: 'json_object' },
    }),
  });
  const data = await r.json();
  const txt = data.choices?.[0]?.message?.content || '{}';
  let parsed = {};
  try { parsed = JSON.parse(txt.match(/\{[\s\S]*\}/)?.[0] || '{}'); } catch { parsed = {}; }
  return { parsed, cost: data.usage?.cost ?? null };
}

// Короткий промт для правки: один или несколько target'ов с референсами, без полного стилевого промта.
const EDIT_INVARIANTS = `LOCKED INVARIANTS — HIGHEST PRIORITY:
- The same physical room, camera position, eye height, focal length, perspective, framing and aspect ratio.
- Preserve room layout, ceiling height, window placement and size, wall positions, doorways, plinth, floor plane, built-ins, niches, columns and beams.
- Built-in shelving, wardrobe, kitchen cabinets, niches and wall panels are architecture, not furniture: preserve footprint, depth, height, bay divisions, shelf spacing and vertical dividers. Do not remove shelves or add niches.
- Preserve existing electrical points: outlets, switches and ceiling light positions. Do not add new light points, coves, tracks or recesses.
- If a design idea conflicts with a locked invariant, keep the architecture and change only the target object.
Keep everything else exactly as in Image 1: camera, geometry, walls, floor, furniture, decor and lighting. Do not restyle the room. Do not move objects. Do not add extra furniture or fixtures.
Photorealistic result, no text, no watermarks, no people.`;

// Промт для переноса: модель должна именно УДАЛИТЬ объект и восстановить фон.
// Общие инварианты редактирования здесь не подходят: они запрещают трогать
// встроенные панели и «двигать объекты», что конфликтует с задачей.
// Промт для ВСТАВКИ: модель рисует объект заново в целевой области по референсу,
// а не вставляет вырезанный прямоугольник.
export function buildMoveInsertPrompt({ roomType = 'Другое', instruction = '', label = '' } = {}) {
  const room = roomTypeByName(roomType);
  const roomName = room?.prompt || 'room';
  const name = label || 'object';
  return `IMAGE ROLES:
Image 1 — current interior render with the target object already removed. This is the background to edit.
Image 2 — reference of the ${name} to place: its shape, color, material and finish. Ignore Image 2's background, framing, studio lighting and any other objects.

This is a ${roomName}.
TASK: draw the ${name} from Image 2 into Image 1 at the specified region, as a real object physically present in the room. Match the wall/furniture perspective, scale, lighting, shadows and edges. Do not paste a rectangular cut-out.
${instruction}

RULES:
- Change only the target region. Keep everything else in Image 1 exactly as it is: camera, geometry, walls, floor, furniture, decor and lighting.
- The result must look like a real ${name} in this room, not a sticker.
- No text, no watermarks, no people.
Photorealistic result.`;
}

export function buildMoveRemovalPrompt({ roomType = 'Другое', instruction = '', label = '', bbox = null } = {}) {
  const room = roomTypeByName(roomType);
  const roomName = room?.prompt || 'room';
  const region = Array.isArray(bbox) && bbox.length === 4 && bbox.every(value => Number.isFinite(Number(value)))
    ? bbox.map(value => Math.round(Number(value) * 1000) / 1000)
    : null;
  const target = region
    ? `Target object: ${label || 'the selected object'}.
Region in Image 1 (normalized x, y, w, h): [${region.join(', ')}].
Remove only the object inside this region. Do not touch objects outside it, even similar ones.`
    : '';
  return `IMAGE ROLES:
Image 1 — current interior render.

This is a ${roomName}.
TASK: remove the object specified below completely and reconstruct the background behind it. This is an object-level edit, not a room redesign.

${target}
${instruction}

RULES:
- The target object is NOT architecture and NOT a protected built-in for this edit. Remove only that object, even if a general rule would preserve built-ins or wall panels.
- Reconstruct the wall/floor/ceiling behind the removed object with matching texture, color, lighting, shadows and perspective. No remnants, no outline, no patch.
- Keep everything else exactly as in Image 1: camera, geometry, proportions, framing, furniture, decor and lighting.
- Do not move or restyle anything else. No text, no watermarks, no people.
Photorealistic result.`;
}

export function buildEditPrompt({ roomType = 'Другое', target = null, instruction = '', hasRef = false, refLabel = '', refDimensions = '', references = null }) {
  const room = roomTypeByName(roomType);
  const roomName = room?.prompt || 'room';
  const multi = Array.isArray(references) ? references.filter(r => r && (r.instruction || r.label)) : [];
  if (multi.length) {
    const roles = multi.map((ref, i) => {
      const label = ref.label ? ` — ${ref.label}` : '';
      const dims = ref.dimensions ? `, dimensions ${ref.dimensions}` : '';
      return `Image ${i + 2} — reference for this change: ${ref.instruction || 'the requested change'}${label}${dims}.`;
    });
    const changes = multi.map((ref, i) => {
      const dims = ref.dimensions ? ` and its real dimensions (${ref.dimensions})` : '';
      return `${i + 1}. ${ref.instruction || 'Apply the change from the reference'}. Match the reference's shape, color, material and finish${dims}. Keep a size and position realistic for the room.`;
    });
    return `IMAGE ROLES:
Image 1 — current interior render. Edit only the objects listed below.
${roles.join('\n')}

This is a ${roomName}.
Apply ONLY these changes, each using its matching reference image:
${changes.join('\n')}${instruction ? `\nAlso follow this note: ${instruction}` : ''}
The reference images describe only their products. Ignore their backgrounds, studio lighting, camera angles, staging and photographic style; preserve the interior's own light and composition.
${EDIT_INVARIANTS}`;
  }
  const targetLabel = SLOT_LABELS[target] || null;
  const roles = hasRef
    ? `IMAGE ROLES:\nImage 1 — current interior render. Edit only the object described below.\nImage 2 — reference for the new ${targetLabel || 'object'}${refLabel ? ` — ${refLabel}` : ''}${refDimensions ? `, dimensions ${refDimensions}` : ''}.`
    : 'IMAGE ROLES:\nImage 1 — current interior render.';
  const instructionText = instruction || 'Apply the requested change.';
  if (hasRef) {
    return `${roles}

This is a ${roomName}.
Change only the ${targetLabel || 'object shown in the reference image'}. ${instructionText}
Match the reference's shape, color, material and finish${refDimensions ? ` and its real dimensions (${refDimensions})` : ''}. Keep the size and realistic position appropriate for the room.
The reference image describes only the object. Ignore its background, studio lighting, camera angle, staging and photographic style; preserve the interior's own light and composition.
${EDIT_INVARIANTS}`;
  }
  return `${roles}

This is a ${roomName}.
Apply only this change: ${instructionText}
Keep the rest of the room exactly as in Image 1.
${EDIT_INVARIANTS}`;
}

// OpenRouter принимает только фиксированные пропорции — подбираем ближайшую к реальному фото.
const ASPECTS = [
  [1, 1], [2, 3], [3, 2], [3, 4], [4, 3],
  [4, 5], [5, 4], [9, 16], [16, 9],
];
export function snapAspect(width, height, allowed = null) {
  if (!width || !height) return '3:2';
  const list = Array.isArray(allowed) && allowed.length
    ? allowed.filter(a => a && a !== 'auto').map(a => String(a).split(':').map(Number)).filter(([w, h]) => w > 0 && h > 0)
    : ASPECTS;
  if (!list.length) return '3:2';
  const r = Math.log(width / height);
  let best = '3:2', bestD = Infinity;
  for (const [w, h] of list) {
    const d = Math.abs(r - Math.log(w / h));
    if (d < bestD) { bestD = d; best = `${w}:${h}`; }
  }
  return best;
}

export async function generateRender({ prompt, sourceImageB64, referenceImagesB64 = [], aspectRatio, model = null, aspect = null, resolution = null, slotUser = null }) {
  return generateWithModel(model || getModelConfig().render, { prompt, sourceImageB64, referenceImagesB64, aspectRatio, aspectOverride: aspect, resolutionOverride: resolution, slotUser });
}

// Пустой каркас: отдельная модель/промт/разрешение из админки, только исходник, без style/product refs.
export async function generateCleanupRender({ prompt, sourceImageB64, aspectRatio, model, resolution, aspect, slotUser = null }) {
  return generateWithModel(model, {
    prompt,
    sourceImageB64,
    referenceImagesB64: [],
    aspectRatio,
    resolutionOverride: resolution,
    aspectOverride: aspect,
    allowChatFallback: false,
    slotUser,
  });
}

async function generateWithModel(model, { prompt, sourceImageB64, referenceImagesB64, aspectRatio, resolutionOverride = null, aspectOverride = null, allowChatFallback = null, slotUser = null }) {
  const refsOk = INPUT_REFS_BY_MODEL.has(model) ? INPUT_REFS_BY_MODEL.get(model) : INPUT_REFS_OK;
  const productRefs = refsOk ? referenceImagesB64 : [];
  const refs = [
    { type: 'image_url', image_url: { url: sourceImageB64 } },
    ...productRefs.map(b => ({ type: 'image_url', image_url: { url: b } })),
  ];
  const cfg = getModelConfig();
  const advanced = supportsAdvancedOptions(model);
  const configAspect = aspectOverride || cfg.aspectRatio;
  // auto из настроек — это «подстройся под источник»; конкретную пропорцию всё равно
  // считаем по исходнику, чтобы не потерять края при финальном fitAspect.
  const aspect = advanced ? (configAspect === 'auto' ? (aspectRatio || 'auto') : configAspect) : (aspectRatio || '3:2');
  // resolution поддерживают Seedream и FLUX 3 Image Klein; FLUX 2 Pro — нет.
  const resolution = advanced && supportsResolution(model) ? (resolutionOverride || cfg.resolution || '1K') : null;
  const body = {
    model,
    prompt,
    aspect_ratio: aspect,
    input_references: refs,
    ...(resolution ? { resolution } : {}),
  };

  const chatBody = {
    model,
    messages: [
      { role: 'user', content: [
        { type: 'text', text: prompt },
        ...refs.map(r => ({ type: 'image_url', image_url: r.image_url })),
      ]},
    ],
    modalities: ['image', 'text'],
    image_config: { aspect_ratio: aspect },
  };

  let lastErr, spent = 0;
  const attempts = [[`${BASE}/images`, body]];
  // chat-completions как fallback имеет смысл только для моделей с image-output в чате.
  // Seedream/FLUX — image-only, их fallback всегда даёт 404 и прячет реальную ошибку /images.
  const allowChat = allowChatFallback === null
    ? !/^(?:bytedance-seed\/seedream|black-forest-labs\/flux|openai\/gpt-image|krea\/)/.test(model)
    : allowChatFallback;
  if (allowChat) attempts.push([`${BASE}/chat/completions`, chatBody]);
  for (const [attempt, [endpoint, payload]] of attempts.entries()) {
    try {
      let r;
      for (let tryNo = 0; tryNo < 4; tryNo++) {
        const doFetch = () => proxyFetch(endpoint, {
          method: 'POST',
          headers: headers(),
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
        });
        try {
          r = endpoint.endsWith('/images') ? await withImageSlot(doFetch, { userKey: slotUser }) : await doFetch();
        } catch (e) {
          if ((e.name === 'AbortError' || /aborted|timeout/i.test(String(e.message || ''))) && tryNo < 1) {
            log({ event: 'render_timeout_retry', model, endpoint, attempt: tryNo + 1, timeout_ms: IMAGE_TIMEOUT_MS });
            continue;
          }
          throw e;
        }
        if (r.status === 429 && tryNo < 3) {
          const retryAfter = Number(r.headers.get('retry-after') || 0);
          const wait = Math.max(5, Math.min(60, retryAfter || (5 * 2 ** tryNo)));
          log({ event: 'render_rate_limited', model, endpoint, attempt: tryNo + 1, wait_s: wait });
          await sleep(wait * 1000 + Math.floor(Math.random() * 1000));
          continue;
        }
        // Провайдер перегружен или упал: повтор с паузой и джиттером.
        if ((r.status === 502 || r.status === 503 || r.status === 504) && tryNo < 2) {
          const wait = Math.min(30, 3 * 2 ** tryNo);
          log({ event: 'render_provider_unavailable', model, endpoint, status: r.status, attempt: tryNo + 1, wait_s: wait });
          await sleep(wait * 1000 + Math.floor(Math.random() * 750));
          continue;
        }
        // 402 in-flight budget: баланс есть, но резерв занят параллельными запросами.
        // Ждём по Retry-After и продолжаем: это не ошибка конфигурации.
        if (r.status === 402 && tryNo < 3) {
          const peek = await r.clone().json().catch(() => ({}));
          const inFlight = peek?.error?.metadata?.limit_source === 'openrouter_in_flight_budget';
          if (inFlight) {
            const retryAfter = Number(r.headers.get('retry-after') || 0);
            const wait = Math.max(5, Math.min(60, retryAfter || 5 * 2 ** tryNo));
            log({ event: 'render_in_flight_budget', model, endpoint, attempt: tryNo + 1, wait_s: wait });
            await sleep(wait * 1000);
            continue;
          }
        }
        break;
      }
      const data = await r.json().catch(() => ({}));
      const cost = typeof data.usage?.cost === 'number' ? data.usage.cost : 0;
      spent += cost;
      if (!r.ok) {
        lastErr = new Error(`${endpoint} ${r.status}: ${JSON.stringify(data).slice(0, 500)}`);
        lastErr.cost = cost;
        log({ event: 'render_attempt_error', model, endpoint, attempt: attempt + 1, status: r.status, cost_usd: cost || null, error: String(lastErr.message).slice(0, 500) });
        continue;
      }
      const b64out =
        data.choices?.[0]?.message?.images?.[0]?.image_url?.url?.match(/base64,(.+)$/)?.[1] ||
        data.data?.[0]?.b64_json;
      if (!b64out) {
        lastErr = new Error(`${endpoint}: нет картинки в ответе`);
        lastErr.cost = cost;
        log({ event: 'render_no_image', model, endpoint, attempt: attempt + 1, cost_usd: cost || null });
        continue;
      }
      log({
        event: 'render_endpoint',
        model,
        endpoint,
        attempt: attempt + 1,
        aspect_ratio: aspect,
        resolution,
        refs: refs.length,
        cost_usd: spent || null,
      });
      return { b64: b64out, cost: spent || null, model, endpoint, refs: refs.length, attempts: attempt + 1 };
    } catch (e) {
      lastErr = e;
      log({ event: 'render_attempt_error', model, endpoint, attempt: attempt + 1, error: String(e.message || e).slice(0, 300) });
    }
  }
  if (lastErr) lastErr.cost = spent || lastErr.cost;
  throw lastErr || new Error('generation failed');
}


// Генерация изображения только по тексту (для нейтральных room shells под стилевые референсы).
export async function generateFromText({ prompt, aspectRatio = '3:2' }) {
  const model = getModelConfig().render;
  const cfg = getModelConfig();
  const advanced = supportsAdvancedOptions(model);
  const resolution = advanced && supportsResolution(model) ? (cfg.resolution || '1K') : null;
  const body = {
    model,
    prompt,
    aspect_ratio: advanced ? (cfg.aspectRatio === 'auto' ? aspectRatio : cfg.aspectRatio) : aspectRatio,
    ...(resolution ? { resolution } : {}),
  };
  let lastErr, spent = 0;
  const attempts = [[`${BASE}/images`, body]];
  if (!['seedream', 'flux'].includes(modelFamily(model))) attempts.push([`${BASE}/chat/completions`, {
    model,
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
    modalities: ['image', 'text'],
    image_config: { aspect_ratio: body.aspect_ratio },
  }]);
  for (const [attempt, [endpoint, payload]] of attempts.entries()) {
    try {
      const r = await proxyFetch(endpoint, { method: 'POST', headers: headers(), body: JSON.stringify(payload), signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS) });
      const data = await r.json().catch(() => ({}));
      const cost = typeof data.usage?.cost === 'number' ? data.usage.cost : 0;
      spent += cost;
      if (!r.ok) { lastErr = new Error(`${endpoint} ${r.status}: ${JSON.stringify(data).slice(0, 500)}`); lastErr.cost = cost; continue; }
      const b64 = data.choices?.[0]?.message?.images?.[0]?.image_url?.url?.match(/base64,(.+)$/)?.[1] || data.data?.[0]?.b64_json;
      if (!b64) { lastErr = new Error(`${endpoint}: нет картинки`); lastErr.cost = cost; continue; }
      log({ event: 'text_image_endpoint', model, endpoint, attempt: attempt + 1, aspect_ratio: body.aspect_ratio, cost_usd: spent || null });
      return { b64, cost: spent || null, model, endpoint };
    } catch (e) { lastErr = e; }
  }
  if (lastErr) lastErr.cost = spent || lastErr.cost;
  throw lastErr || new Error('text image generation failed');
}

// Генерация по тексту с явной моделью и разрешением; делит глобальный image-slot с рендером.
export async function generateTextImage({ prompt, aspectRatio = '21:9', model, resolution = null, slotUser = null }) {
  if (!model) throw new Error('generateTextImage: нужна модель');
  if (!prompt) throw new Error('generateTextImage: пустой промпт');
  const body = {
    model,
    prompt,
    aspect_ratio: aspectRatio,
    ...(resolution ? { resolution } : {}),
  };
  const r = await withImageSlot(() => proxyFetch(`${BASE}/images`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
  }), { userKey: slotUser });
  const data = await r.json().catch(() => ({}));
  const cost = typeof data.usage?.cost === 'number' ? data.usage.cost : 0;
  if (!r.ok) {
    const err = new Error(`/images ${r.status}: ${JSON.stringify(data).slice(0, 500)}`);
    err.cost = cost;
    throw err;
  }
  const b64 =
    data.choices?.[0]?.message?.images?.[0]?.image_url?.url?.match(/base64,(.+)$/)?.[1] ||
    data.data?.[0]?.b64_json;
  if (!b64) {
    const err = new Error('/images: нет картинки в ответе');
    err.cost = cost;
    throw err;
  }
  log({ event: 'text_image_endpoint', model, endpoint: '/images', aspect_ratio: aspectRatio, resolution, cost_usd: cost || null });
  return { b64, cost: cost || null, model, endpoint: `${BASE}/images` };
}

// Оценка стилевого референса: стиль, комната, красота, наличие материалов.
export async function scoreStyleReference(imageB64, mime, { style, roomType } = {}) {
  const sys = `Ты арт-директор интерьерного сервиса. Оцени изображение как референс стиля.
Верни строго JSON:
{"style_score":0-10,"room_score":0-10,"beauty_score":0-10,"product_score":0-10,"total":0-10,"issues":["..."],"verdict":"approve|reject"}
style_score — насколько это заявленный стиль; room_score — совпадает ли тип комнаты; beauty_score — редакционное качество, свет, композиция, материалы; product_score — видны ли качественные материалы/мебель/свет, пригодные для дизайна; total — итоговая оценка. issues — только реальные проблемы. Без текста вокруг JSON.`;
  const user = `Стиль: ${style || 'не указан'}. Тип комнаты: ${roomType || 'не указан'}. Оцени этот референс.`;
  const r = await fetchWithRetry(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({
      model: getModelConfig().vision,
      messages: [
        { role: 'system', content: sys },
        { role: 'user', content: [
          { type: 'text', text: user },
          { type: 'image_url', image_url: { url: `data:${mime};base64,${imageB64}` } },
        ]},
      ],
      response_format: { type: 'json_object' },
    }),
  });
  const data = await r.json();
  const txt = data.choices?.[0]?.message?.content || '{}';
  let parsed = {};
  try { parsed = JSON.parse(txt.match(/\{[\s\S]*\}/)?.[0] || '{}'); } catch { parsed = {}; }
  const num = v => Math.max(0, Math.min(10, Number(v) || 0));
  const out = {
    style_score: num(parsed.style_score),
    room_score: num(parsed.room_score),
    beauty_score: num(parsed.beauty_score),
    product_score: num(parsed.product_score),
    total: num(parsed.total || ((num(parsed.style_score) + num(parsed.room_score) + num(parsed.beauty_score) + num(parsed.product_score)) / 4)),
    issues: Array.isArray(parsed.issues) ? parsed.issues.slice(0, 6) : [],
    verdict: parsed.verdict === 'approve' ? 'approve' : 'reject',
    cost: data.usage?.cost ?? null,
  };
  return out;
}

export async function assessProductEdit({ parentImageUrl, editedImageUrl, productImageUrl, productName = '', target = '' }) {
  const sys = `Ты проверяешь точечную замену товара в интерьерном рендере. Сравни три изображения в порядке передачи: 1 — исходный рендер, 2 — рендер после замены, 3 — карточка товара.
Верни строго JSON без текста вокруг:
{"architecture_preserved":boolean,"product_match":boolean,"no_artifacts":boolean,"quality_not_worse":boolean,"issues":["кратко по-русски"]}
architecture_preserved — камера, архитектура, окна, двери и все объекты кроме целевого сохранены.
product_match — целевой объект виден и узнаваемо совпадает с товаром по форме, цвету, материалу и пропорциям; фон карточки не важен.
no_artifacts — нет дублей, деформаций, плавающих объектов и новых посторонних предметов.
quality_not_worse — свет, композиция, фотографичность и общий визуальный уровень не стали хуже.
Все проверки обязательны. Не угадывай: при сомнении ставь false и объясняй в issues.`;
  const r = await fetchWithRetry(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({
      model: getModelConfig().vision,
      messages: [
        { role: 'system', content: sys },
        { role: 'user', content: [
          { type: 'text', text: `Проверь замену «${target || 'объект'}» на товар «${productName || 'без названия'}».` },
          { type: 'image_url', image_url: { url: parentImageUrl } },
          { type: 'image_url', image_url: { url: editedImageUrl } },
          { type: 'image_url', image_url: { url: productImageUrl } },
        ] },
      ],
      response_format: { type: 'json_object' },
    }),
  });
  const data = await r.json();
  const txt = data.choices?.[0]?.message?.content || '{}';
  let parsed = {};
  try { parsed = JSON.parse(txt.match(/\{[\s\S]*\}/)?.[0] || '{}'); } catch { parsed = {}; }
  const checks = {
    architecture_preserved: parsed.architecture_preserved === true,
    product_match: parsed.product_match === true,
    no_artifacts: parsed.no_artifacts === true,
    quality_not_worse: parsed.quality_not_worse === true,
  };
  const accepted = Object.values(checks).every(Boolean);
  return {
    status: accepted ? 'accepted' : 'rejected',
    accepted,
    checks,
    issues: Array.isArray(parsed.issues) ? parsed.issues.map(String).slice(0, 6) : [],
    cost: data.usage?.cost ?? null,
  };
}

// Vision: читаем готовый рендер и достаём материалы, поверхности, электрику и подсказки.
export async function parseRender(renderB64, mime = 'image/png') {
  const sys = `Ты — анализатор интерьерных рендеров. Верни строго JSON-объект без текста вокруг:
{
  "items": [{"category": "bed|wardrobe|sofa|armchair|coffee_table|dining_table|dining_chair|sideboard|desk|office_chair|storage|bench|rug|floor|paint|wallpaper|tile|skirting|countertop|cabinet|faucet|sink|toilet|shower|bathtub|light|outlets|appliance|textile", "description": "кратко по-русски", "keywords": ["3-5 ключевых слов"]}],
  "surfaces": [{"surface": "walls|floor|ceiling|cabinets|countertop|backsplash|textile|trim", "description": "кратко по-русски", "hex": "#RRGGBB"}],
  "visible": [{"label":"bed","bbox":[0.1,0.3,0.5,0.4]}],
  "electrical": [{"title": "кратко по-русски", "text": "рекомендация по розеткам/свету для этой комнаты"}]
}
Правила:
- items — только реальные отделочные материалы, сантехника, свет, электрика и текстиль. Без декора и растений.
- surfaces — 3-6 главных поверхностей; hex — приблизительный цвет на картинке, без RAL-кодов.
- visible — крупные объекты, которые реально видно. bbox — нормализованные [x,y,w,h] 0..1 относительно кадра; отсортируй массив по убыванию площади bbox (самый крупный объект первым).
- electrical — 3-5 практичных рекомендаций с учётом планировки на картинке.
Только JSON.`;
  const r = await fetchWithRetry(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({
      model: getModelConfig().vision,
      messages: [
        { role: 'system', content: sys },
        { role: 'user', content: [
          { type: 'text', text: 'Разбери этот интерьер:' },
          { type: 'image_url', image_url: { url: `data:${mime};base64,${renderB64}` } },
        ]},
      ],
      response_format: { type: 'json_object' },
    }),
  });
  const data = await r.json();
  const txt = data.choices?.[0]?.message?.content || '{}';
  let parsed = {};
  try {
    parsed = JSON.parse(txt.match(/\{[\s\S]*\}|\[[\s\S]*\]/)?.[0] || '{}');
  } catch {
    parsed = {};
  }
  const items = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.items) ? parsed.items : []);
  const clamp01 = n => { const v = Number(n); return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0; };
  const visible = (Array.isArray(parsed.visible) ? parsed.visible : [])
    .map(v => {
      if (typeof v === 'string') return { label: v.trim(), bbox: null, area: 0 };
      if (!v || typeof v !== 'object') return null;
      const label = String(v.label || v.name || '').trim();
      if (!label) return null;
      const bbox = Array.isArray(v.bbox) && v.bbox.length === 4 ? v.bbox.map(clamp01) : null;
      return { label, bbox, area: bbox ? bbox[2] * bbox[3] : 0 };
    })
    .filter(Boolean)
    .sort((a, b) => b.area - a.area)
    .slice(0, 20);
  return {
    items,
    surfaces: Array.isArray(parsed.surfaces) ? parsed.surfaces : [],
    visible,
    electrical: Array.isArray(parsed.electrical) ? parsed.electrical : [],
    cost: data.usage?.cost ?? null,
  };
}

// Vision для «Найти товары»: подробная карточка видимых предметов и поверхностей.
export async function parseProcurementImage(renderB64, mime = 'image/png', { roomType = '' } = {}) {
  const sys = `Ты — аналитик интерьерного рендера для подбора товаров. Верни строго JSON без текста вокруг:
{
  "room_type": "тип комнаты по-русски",
  "style": "кратко стиль",
  "items": [{
    "key": "bed|nightstand|wardrobe|sofa|armchair|coffee_table|dining_table|dining_chair|sideboard|desk|office_chair|storage|bench|rug|light|decor|floor|walls|ceiling|skirting|tile|paint|wallpaper|countertop|cabinet|faucet|sink|toilet|shower|bathtub|appliance|mirror|curtains|bedding|textile",
    "label": "название предмета по-русски",
    "subtype": "подтип: например прямой диван, подвесной светильник, ламинат",
    "description": "краткое описание",
    "color": "цвет",
    "material": "материал/фактура",
    "shape": "форма/силуэт",
    "keywords": ["3-6 поисковых слов"],
    "bbox": [x, y, w, h],
    "confidence": 0.0,
    "visibility": "seen|hidden|not_seen"
  }],
  "surfaces": [{"surface": "floor|walls|ceiling|backsplash|countertop|textile", "description": "кратко", "color": "цвет", "material": "материал", "hex": "#RRGGBB"}]
}
Правила:
- bbox — нормализованные координаты [x,y,w,h] от 0 до 1 относительно всего кадра; если предмет не видно, null.
- items — только предметы и отделка, которые реально помогут купить аналог. Без брендов, цен и выдуманных артикулов.
- Не добавляй личные вещи, провода, скрытые коммуникации.
- Для сантехники, техники и отделки указывай видимые признаки.
- Для кровати описывай каркас, изголовье и ножки. Не описывай цвет постельного белья как цвет кровати.
- Для светильника описывай форму плафона, материал, цвет и подвес. Не путай светильник с окном.
- bbox — координаты всего предмета включая изголовье/ножки; не обрезай предмет.
- visibility=seen для видимых, hidden для очевидно нужных, но скрытых (матрас, подложка), not_seen если не применимо.
Только JSON.`;
  const r = await fetchWithRetry(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({
      model: process.env.PROCUREMENT_VISION_MODEL || 'google/gemini-3.1-pro-preview',
      messages: [
        { role: 'system', content: sys },
        { role: 'user', content: [
          { type: 'text', text: `Разбери рендер для подбора товаров. Тип комнаты: ${roomType || 'определи сам'}.` },
          { type: 'image_url', image_url: { url: `data:${mime};base64,${renderB64}` } },
        ] },
      ],
      response_format: { type: 'json_object' },
    }),
  });
  const data = await r.json();
  const txt = data.choices?.[0]?.message?.content || '{}';
  let parsed = {};
  try { parsed = JSON.parse(txt.match(/\{[\s\S]*\}/)?.[0] || '{}'); } catch { parsed = {}; }
  const num = v => (Number.isFinite(Number(v)) ? Number(v) : null);
  const clamp = v => (v === null ? null : Math.max(0, Math.min(1, v)));
  const items = Array.isArray(parsed.items) ? parsed.items.map(item => {
    const bbox = Array.isArray(item?.bbox) && item.bbox.length === 4
      ? item.bbox.map(clamp)
      : null;
    return {
      key: String(item?.key || '').toLowerCase().slice(0, 40),
      label: String(item?.label || '').slice(0, 160),
      subtype: String(item?.subtype || '').slice(0, 160),
      description: String(item?.description || '').slice(0, 300),
      color: String(item?.color || '').slice(0, 80),
      material: String(item?.material || '').slice(0, 80),
      shape: String(item?.shape || '').slice(0, 80),
      keywords: Array.isArray(item?.keywords) ? item.keywords.map(String).slice(0, 6) : [],
      bbox,
      confidence: num(item?.confidence),
      visibility: ['seen', 'hidden', 'not_seen'].includes(item?.visibility) ? item.visibility : 'seen',
    };
  }).filter(item => item.key && item.label).slice(0, 30) : [];
  const surfaces = Array.isArray(parsed.surfaces) ? parsed.surfaces.map(s => ({
    surface: String(s?.surface || '').toLowerCase().slice(0, 40),
    description: String(s?.description || '').slice(0, 300),
    color: String(s?.color || '').slice(0, 80),
    material: String(s?.material || '').slice(0, 80),
    hex: /^#[0-9a-f]{6}$/i.test(String(s?.hex || '')) ? String(s.hex) : null,
  })).slice(0, 8) : [];
  return {
    room_type: String(parsed.room_type || roomType || '').slice(0, 80),
    style: String(parsed.style || '').slice(0, 120),
    items,
    surfaces,
    cost: data.usage?.cost ?? null,
  };
}

// Сравнение фрагмента рендера с фото товара. Возвращает 0-100 и объяснение.
export async function scoreProductMatch({ referenceImageUrl, candidateImageUrl, itemDescription = '', candidateName = '' }) {
  const sys = `Ты сравниваешь предмет на интерьерном рендере с фото товара из магазина.
Верни строго JSON: {"score":0-100,"color":0-100,"material":0-100,"shape":0-100,"size":0-100,"reasons":["кратко по-русски"],"next_query":"если score<70 — короткий запрос на русском, который поможет найти более близкий товар"}
score — общее визуальное сходство именно тип/форма/цвет/материал, не цена и не бренд.
80+ — очень похожий товар; 70-79 — допустимая альтернатива; ниже — не тот товар.
Карточка товара часто на белом фоне: не снижай оценку за фон, ракурс и освещение, сравнивай сам предмет.
При сомнении снижай score. Только JSON.`;
  const r = await fetchWithRetry(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({
      model: process.env.PROCUREMENT_VISION_MODEL || 'google/gemini-3.1-pro-preview',
      messages: [
        { role: 'system', content: sys },
        { role: 'user', content: [
          { type: 'text', text: `Предмет на рендере: ${itemDescription || 'без описания'}. Товар: ${candidateName || 'без названия'}.` },
          { type: 'image_url', image_url: { url: referenceImageUrl } },
          { type: 'image_url', image_url: { url: candidateImageUrl } },
        ] },
      ],
      response_format: { type: 'json_object' },
    }),
  });
  const data = await r.json();
  const txt = data.choices?.[0]?.message?.content || '{}';
  let parsed = {};
  try { parsed = JSON.parse(txt.match(/\{[\s\S]*\}/)?.[0] || '{}'); } catch { parsed = {}; }
  const score = Math.max(0, Math.min(100, Number(parsed.score) || 0));
  return {
    score,
    breakdown: {
      color: Math.max(0, Math.min(100, Number(parsed.color) || 0)),
      material: Math.max(0, Math.min(100, Number(parsed.material) || 0)),
      shape: Math.max(0, Math.min(100, Number(parsed.shape) || 0)),
      size: Math.max(0, Math.min(100, Number(parsed.size) || 0)),
    },
    reasons: Array.isArray(parsed.reasons) ? parsed.reasons.map(String).slice(0, 5) : [],
    next_query: typeof parsed.next_query === 'string' ? parsed.next_query.slice(0, 160) : null,
    cost: data.usage?.cost ?? null,
  };
}

// Architecture QA: сравниваем исходное фото и результат, чтобы не отдавать "другую комнату".
export async function assessArchitecture({ sourceImageUrl, renderImageUrl }) {
  const sys = `Ты проверяешь, сохранил ли сгенерированный интерьер архитектуру исходной комнаты.
Image 1 — исходное фото. Image 2 — сгенерированный рендер.
Верни строго JSON:
{"architecture_preserved":true|false,"camera_preserved":true|false,"windows_preserved":true|false,"doors_preserved":true|false,"room_proportions_preserved":true|false,"builtins_preserved":true|false,"ceiling_preserved":true|false,"issues":["..."]}
Проверяй ТОЛЬКО архитектуру, не мебель, не отделку, не декор, не свет и не цвет.
- camera_preserved: та же камера, ракурс, высота глаз, фокусное расстояние, кадрирование.
- windows_preserved: то же количество, размер и положение окон.
- doors_preserved: то же количество, размер и положение дверей/проёмов.
- room_proportions_preserved: та же ширина, глубина, высота потолка и пропорции комнаты; комната не расширена и не сужена.
- builtins_preserved: те же встроенные шкафы, стеллажи, ниши, зеркальные панели, радиаторы и розетки.
- ceiling_preserved: плоскость потолка не изменена; допускаются существующие швы, стыки панелей и отражения света.
Если добавлено/убрано/перемещено окно, дверь, проём, мансардное окно, ниша, балка, колонна, или изменены пропорции комнаты/ракурс — architecture_preserved=false.
Игнорируй новые швы на потолке, отражения, покраску, мебель, шторы, декор и освещение. Только JSON.`;
  const r = await fetchWithRetry(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({
      model: process.env.ARCHITECTURE_QA_MODEL || 'google/gemini-3.1-pro-preview',
      messages: [
        { role: 'system', content: sys },
        { role: 'user', content: [
          { type: 'text', text: 'Проверь архитектуру комнаты.' },
          { type: 'image_url', image_url: { url: sourceImageUrl } },
          { type: 'image_url', image_url: { url: renderImageUrl } },
        ] },
      ],
      response_format: { type: 'json_object' },
      temperature: 0,
    }),
  });
  const data = await r.json();
  const txt = data.choices?.[0]?.message?.content || '{}';
  let parsed = {};
  try { parsed = JSON.parse(txt.match(/\{[\s\S]*\}/)?.[0] || '{}'); } catch { parsed = {}; }
  const checks = {
    architecture_preserved: parsed.architecture_preserved === true,
    camera_preserved: parsed.camera_preserved === true,
    windows_preserved: parsed.windows_preserved === true,
    doors_preserved: parsed.doors_preserved === true,
    room_proportions_preserved: parsed.room_proportions_preserved === true,
    builtins_preserved: parsed.builtins_preserved === true,
    ceiling_preserved: parsed.ceiling_preserved === true,
  };
  const accepted = checks.camera_preserved &&
    checks.windows_preserved &&
    checks.doors_preserved &&
    checks.room_proportions_preserved &&
    checks.ceiling_preserved;
  return {
    accepted,
    checks,
    issues: Array.isArray(parsed.issues) ? parsed.issues.map(String).slice(0, 8) : [],
    cost: data.usage?.cost ?? null,
  };
}
