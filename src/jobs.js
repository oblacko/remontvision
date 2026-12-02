// Воркер: забирает рендеры со статусом queued и доводит до done.
// Два режима:
//   base — глубокое преображение по стилю + текстовые материалы под класс материалов;
//   edit — короткая правка одного объекта с референсом, без полного стилевого промта.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { q } from './db.js';
import { MOCK_MODE, buildEditPrompt, buildMoveRemovalPrompt, generateRender, generateCleanupRender, assessProductEdit, parseRender, assessArchitecture, snapAspect, log } from './openrouter.js';
import { buildFastPrompt } from './fastprompt.js';
import { conceptById } from './designdata.js';
import { imageSize, detectImageExt } from './imagesize.js';
import { fitAspect } from './media.js';
import { referenceImagesDetailed } from './curate.js';
import { buildAnalysis } from './analysis.js';
import { composeMove } from './moveobject.js';
import { normalizeTier } from './pricing.js';
import { getModelConfig } from './modelconfig.js';
import { parseAutoEnabled } from './renderconfig.js';
import { modelCaps } from './modelcaps.js';
import { getCleanupConfig, buildCleanupPrompt } from './cleanupconfig.js';
import { getStyleConfig } from './styleconfig.js';
import { getStyleSwatchDataUrl } from './styleswatch.js';
import { putBuffer, getBuffer, remove } from './storage.js';
import { restoreCreditForRender, enqueueRenderWithCredit } from './payments.js';
import { sendRenderDoneEmail, renderShareUrl } from './notify.js';
import { friendlyRenderError } from './rendererrors.js';
import { shouldMarkRoomError, roomStatusAfterFailure, isIterationRender, resolveRenderStyleConcept } from './variants.js';
import { workerConcurrency, workerTickMs, shellWaitTimeoutMs } from './workerknobs.js';
import { roomGcDays, shouldGcRoom } from './roomgc.js';

const MOCK_AFTER = path.join(process.cwd(), 'assets', 'kitchen_after.png');

const MIME_BY_EXT = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
async function bufferToDataUrl(buf) {
  const ext = detectImageExt(buf);
  return `data:${MIME_BY_EXT[ext] || 'image/jpeg'};base64,${buf.toString('base64')}`;
}

async function editReference(render) {
  if (render.ref_path) {
    try {
      const buf = await getBuffer(render.ref_path);
      return { b64: await bufferToDataUrl(buf), label: 'user reference', product: null };
    } catch (e) {
      log({ event: 'edit_ref_error', render_id: render.id, error: String(e.message || e).slice(0, 200) });
    }
  }
  if (render.ref_product_id) {
    try {
      const product = await q.getProduct(render.ref_product_id);
      if (product) {
        const refs = await referenceImagesDetailed([product], 1);
        if (refs[0]) return { b64: refs[0].b64, label: product.name, product };
      }
    } catch (e) {
      log({ event: 'edit_ref_product_error', render_id: render.id, product_id: render.ref_product_id, error: String(e.message || e).slice(0, 200) });
    }
  }
  return null;
}

async function styleReferenceBuffers(room, styleInfo, adminStyleRefs) {
  const refs = [];
  const add = async (stored, kind = 'upload', title = '') => {
    if (!stored || refs.length >= 2) return;
    try { refs.push({ buf: await getBuffer(stored), kind, title }); } catch { /* пропускаем битый референс */ }
  };
  for (const ref of adminStyleRefs) await add(ref.image_path, ref.kind || 'upload', ref.title || '');
  if (!refs.length && styleInfo) {
    if (styleInfo.preset_image_path) await add(styleInfo.preset_image_path, 'cover', 'style cover');
    else {
      const staticStylePath = path.join(process.cwd(), 'web', 'dist', 'images', `style-${styleInfo.key}.webp`);
      if (fs.existsSync(staticStylePath)) refs.push({ buf: fs.readFileSync(staticStylePath), kind: 'cover', title: 'style cover' });
    }
  }
  return { refs, user: false };
}

// Асинхронная очистка комнаты: запускается при первом enqueue, а не в processRender.
// Strict condition: только keep_furniture=false и только если shell ещё нет.
export function startRoomCleanup(roomId) {
  if (MOCK_MODE) return;
  if (!getCleanupConfig().enabled) return;
  void (async () => {
    let leaseTimer = null;
    try {
      const claimed = await q.claimRoomCleanup(roomId);
      if (!claimed) return;
      const room = await q.getRoom(roomId);
      if (!room) {
        await q.failRoomCleanup(roomId, 'Комната не найдена');
        return;
      }
      // Продлеваем cleanup_started_at, чтобы sweeper не запустил второй платный вызов.
      leaseTimer = setInterval(() => { q.touchRoomCleanup(room.id).catch(() => {}); }, 60_000);
      if (leaseTimer.unref) leaseTimer.unref();
      const cfg = getCleanupConfig();
      const sourceBuf = await getBuffer(room.photo_path);
      const { width, height } = imageSize(sourceBuf);
      const targetRatio = width / height;
      const cleanupPrompt = buildCleanupPrompt(room.room_type || 'Другое');
      const cleanupAspect = cfg.aspect_ratio === 'auto'
        ? snapAspect(width, height, modelCaps(cfg.model).aspects)
        : cfg.aspect_ratio;
      const out = await generateCleanupRender({
        slotUser: room.user_id || null,
        prompt: cleanupPrompt,
        sourceImageB64: await bufferToDataUrl(sourceBuf),
        aspectRatio: cleanupAspect,
        model: cfg.model,
        resolution: cfg.resolution,
        aspect: cfg.aspect_ratio,
      });
      let shellBytes = Buffer.from(out.b64, 'base64');
      shellBytes = await fitAspect(shellBytes, targetRatio);
      const shellExt = detectImageExt(shellBytes);
      const shellKey = `shells/room-${room.id}.${shellExt}`;
      await putBuffer(shellKey, shellBytes, MIME_BY_EXT[shellExt] || 'image/png');
      await q.finishRoomCleanup(room.id, shellKey, out.cost ?? null);
      log({
        event: 'room_cleanup_done',
        room_id: room.id,
        model: cfg.model,
        resolution: cfg.resolution,
        aspect_ratio: cleanupAspect,
        cost_usd: out.cost ?? null,
        shell_path: shellKey,
      });
    } catch (e) {
      const msg = String(e.message || e).slice(0, 500);
      await q.failRoomCleanup(roomId, msg).catch(() => {});
      log({ event: 'room_cleanup_error', room_id: roomId, error: msg });
    } finally {
      if (leaseTimer) clearInterval(leaseTimer);
    }
  })();
}

export async function processRender(renderId, claimedBy = null) {
  const t0 = Date.now();
  const render = await q.getRender(renderId);
  if (!render || render.status !== 'processing') return;
  const room = await q.getRoom(render.room_id);
  // Мульти-стиль: у рендера может быть свой стиль/концепт; у старых рендеров — из комнаты.
  const { style: styleName, concept: conceptId } = resolveRenderStyleConcept(render, room);
  const iteration = isIterationRender(render);
  const roomType = room.room_type || 'Другое';
  const priceTier = normalizeTier(room.price_tier || 'comfort');
  const keepFurniture = room.keep_furniture !== false;
  const useCatalog = room.use_catalog !== false;
  const roomDimensions = (room.room_width_m || room.room_length_m || room.room_height_m || room.bed_length_m)
    ? {
        width: room.room_width_m == null ? null : Number(room.room_width_m),
        length: room.room_length_m == null ? null : Number(room.room_length_m),
        height: room.room_height_m == null ? null : Number(room.room_height_m),
        bedLength: room.bed_length_m == null ? null : Number(room.bed_length_m),
        orientation: room.dimension_orientation || '',
      }
    : null;
  const cleanupCfg = getCleanupConfig();
  const cleanupRequested = !iteration && !keepFurniture && cleanupCfg.enabled;
  let precleanedShell = room.precleaned_shell_path || null;
  let waitingShell = false;
  let stage = 'start';

  // Lease: пока рендер жив, воркер продлевает аренду; при падении lease истечёт,
  // и задача вернётся в очередь, не отбираясь у живой реплики.
  // waiting_shell продлевает started_at, иначе 60-минутный свипер убьёт ожидание.
  const heartbeat = setInterval(() => { q.heartbeatRender(renderId, claimedBy, 300, waitingShell).catch(() => {}); }, 30_000);
  if (heartbeat.unref) heartbeat.unref();

  // Cleanup запускается при enqueue. Ждём готовый shell ограниченное время
  // (RENDER_SHELL_WAIT_MS, по умолчанию 30 с — раньше холостые 3 минуты), затем
  // честно идём по оригинальному фото, не блокируя рендер.
  if (cleanupRequested && !precleanedShell) {
    waitingShell = true;
    const deadline = Date.now() + shellWaitTimeoutMs();
    while (Date.now() < deadline) {
      const state = await q.roomCleanupState(room.id).catch(() => null);
      if (state?.precleaned_shell_path) {
        precleanedShell = state.precleaned_shell_path;
        room.precleaned_shell_path = precleanedShell;
        room.cleanup_cost_usd = state.cleanup_cost_usd;
        break;
      }
      if (state?.cleanup_status === 'error' || state?.cleanup_status === 'done') break;
      if (!state?.cleanup_status) startRoomCleanup(room.id);
      await sleep(2000);
    }
    waitingShell = false;
    if (precleanedShell) log({ event: 'room_cleanup_ready', room_id: room.id, render_id: renderId });
    else {
      const state = await q.roomCleanupState(room.id).catch(() => null);
      log({ event: 'room_cleanup_wait_timeout', room_id: room.id, render_id: renderId, status: state?.cleanup_status || null, waited_ms: shellWaitTimeoutMs() });
    }
  }

  // Себестоимость полной генерации: каждый внешний запрос пишется отдельно.
  const costBreakdown = {
    art_direction: null,
    layout: null,
    repair_scope: null,
    design: null,
    design_retry: null,
    architect_review: null,
    product_qa: null,
    architecture_qa: null,
    render_analysis: null,
    failed: null,
  };
  const addCost = (key, value) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) return;
    costBreakdown[key] = (costBreakdown[key] || 0) + value;
  };
  const sumCostBreakdown = () => {
    const total = Object.values(costBreakdown).reduce((sum, value) => sum + (typeof value === 'number' ? value : 0), 0);
    return total > 0 ? total : null;
  };

  try {
    stage = 'analyzing';
    await q.setRoomStatus('analyzing', room.id);
    log({ event: 'render_start', room_id: room.id, render_id: renderId, iteration, target: render.edit_target || null, price_tier: priceTier, keep_furniture: keepFurniture, use_catalog: useCatalog });

    let prompt;
    let artDirectionCost = 0;
    let styleInfo = null;
    let imageMap = [];
    let meta = {
      mode: iteration ? 'edit' : 'base',
      pipeline: iteration && render.ref_product_id ? 'design_product_binding_v1' : 'design_first_v1',
      render_session: `render:${renderId}`,
      room_type: roomType,
      dimensions: roomDimensions,
      price_tier: priceTier,
      keep_furniture: keepFurniture,
      use_catalog: useCatalog,
      cleanup_enabled: cleanupRequested,
      precleaned_shell_path: precleanedShell,
      source_used: precleanedShell ? 'precleaned' : 'original',
      style: styleName,
      target: render.edit_target || null,
      product_ids: [],
      refs: [],
      model_config: getModelConfig(),
    };
    let parentItems = [];
    let editProduct = null;
    let sourceStored = precleanedShell || room.photo_path;
    let referenceImagesB64 = [];

    if (iteration) {
      const parent = render.parent_render_id ? await q.getRender(render.parent_render_id) : null;
      if (parent?.image_path) sourceStored = parent.image_path;
      if (render.edit_source_path) {
        sourceStored = render.edit_source_path;
        meta.source_used = 'move_composite';
      } else {
        meta.source_used = 'parent';
      }
      if (parent) parentItems = await q.itemsForRender(parent.id);
      const manualRefs = Array.isArray(render.edit_refs) ? render.edit_refs.filter(r => r && r.path) : [];
      const editRefs = [];
      for (const ref of manualRefs) {
        try {
          const buf = await getBuffer(ref.path);
          editRefs.push({
            b64: await bufferToDataUrl(buf),
            label: String(ref.label || '').slice(0, 120),
            instruction: String(ref.instruction || '').slice(0, 300),
            product: null,
          });
        } catch (e) {
          log({ event: 'edit_ref_read_error', render_id: renderId, path: ref.path, error: String(e.message || e).slice(0, 200) });
        }
      }
      if (!manualRefs.length || render.ref_product_id) {
        const ref = await editReference(render);
        if (ref) editRefs.push({ b64: ref.b64, label: ref.label, instruction: '', product: ref.product || null });
      }
      editProduct = editRefs.find(r => r.product)?.product || null;
      if (render.ref_product_id && !editProduct) throw new Error('Не удалось загрузить изображение товара для привязки');
      referenceImagesB64 = editRefs.map(r => r.b64);
      imageMap = [
        { role: 'current interior render', label: 'edit only the target object' },
        ...editRefs.map(r => ({ role: 'reference image', label: r.instruction || r.label || '' })),
      ];
      const describeRefs = editRefs.length > 1 || editRefs.some(r => r.instruction);
      if (!render.ref_product_id && describeRefs) {
        prompt = buildEditPrompt({
          roomType,
          target: render.edit_target,
          instruction: render.request_text,
          references: editRefs.map(r => ({
            instruction: r.instruction,
            label: r.label,
            dimensions: r.product?.dimensions?.text || '',
          })),
        });
      } else {
        const primary = editRefs[0] || null;
        prompt = buildEditPrompt({
          roomType,
          target: render.edit_target,
          instruction: render.request_text,
          hasRef: Boolean(primary),
          refLabel: primary?.label || '',
          refDimensions: editProduct?.dimensions?.text || '',
        });
      }
      meta.refs = imageMap.map((m, i) => ({ index: i + 1, ...m }));
      meta.parent_render_id = render.parent_render_id || null;
    } else {
      styleInfo = await q.styleByName(styleName);
      const styleMode = getStyleConfig().mode;
      const styleRefUrls = [];
      imageMap = [{ role: precleanedShell ? 'source room or prepared empty shell' : 'source room', label: 'the only authority for architecture, camera and room proportions' }];
      if (styleMode === 'reference') {
        const adminStyleRefs = styleInfo ? await q.styleReferences(styleInfo.id, roomType) : [];
        const styleRefs = await styleReferenceBuffers(room, styleInfo, adminStyleRefs);
        for (const ref of styleRefs.refs.slice(0, 1)) styleRefUrls.push(await bufferToDataUrl(ref.buf));
        const styleRole = kind => kind === 'material_board'
          ? 'art reference: material board — finishes, colors, light and styling only; never copy objects, layout or composition'
          : kind === 'user'
            ? 'user art reference — mood, palette, materials, light and styling only; never copy objects, layout or composition'
            : kind === 'cover'
              ? 'art reference: style cover — mood, palette, materials and light only; never copy objects, layout or composition'
              : 'art reference — atmosphere, palette, material character, light and styling only; never copy furniture, layout or composition';
        imageMap.push(...styleRefs.refs.slice(0, 1).map(ref => ({ role: styleRole(ref.kind), label: ref.title || '' })));
      } else if (styleMode === 'swatches' && styleInfo) {
        try {
          styleRefUrls.push(await getStyleSwatchDataUrl(styleInfo));
          imageMap.push({ role: 'style material board — palette, finishes and light temperature only; never copy architecture, windows, doors, layout or composition', label: `${styleInfo.name} · swatches` });
        } catch (e) {
          log({ event: 'style_swatch_error', room_id: room.id, render_id: renderId, style: styleName, error: String(e.message || e).slice(0, 300) });
        }
      }

      prompt = buildFastPrompt({
        style: styleName,
        styleDescription: styleInfo?.prompt_description || '',
        roomType,
        keepFurniture,
        concept: conceptById(conceptId)?.description || '',
        styleRef: styleRefUrls.length > 0 && imageMap[1]?.role
          ? `IMAGE 2 — STYLE REFERENCE\n${imageMap[1].role}`
          : '',
        dimensions: roomDimensions,
      });

      referenceImagesB64 = [...styleRefUrls];
      meta.style_id = styleInfo?.id || null;
      meta.style_reference_mode = styleMode;
      meta.user_style_ref_ignored = Boolean(room.style_ref_path && styleMode !== 'reference');
      meta.budget = room.budget;
      meta.refs = imageMap.map((m, i) => ({ index: i + 1, ...m }));
    }

    if (iteration && render.edit_move) {
      prompt = buildMoveRemovalPrompt({
        roomType,
        instruction: render.request_text,
        label: render.edit_move.label,
        bbox: render.edit_move.bbox,
      });
    }
    await q.setRenderPrompt(renderId, prompt);
    await q.setRenderMeta(renderId, meta);

    let imageB64, cost = null, model = null, targetRatio = null;
    if (MOCK_MODE) {
      await sleep(1500);
      await q.setRoomStatus('rendering', room.id);
      await sleep(2500);
      imageB64 = fs.readFileSync(MOCK_AFTER).toString('base64');
    } else {
      stage = 'rendering';
      await q.setRoomStatus('rendering', room.id);
      const originalBuf = await getBuffer(sourceStored);
      const { width, height } = imageSize(originalBuf);
      targetRatio = width / height;
      const editModel = getModelConfig().edit || null;
      const activeModel = iteration && editModel ? editModel : getModelConfig().render;
      const aspectRatio = snapAspect(width, height, modelCaps(activeModel).aspects);
      const designBuf = originalBuf;
      if (!iteration && precleanedShell) {
        meta.source_used = 'precleaned';
        meta.cleanup = { async: true, shell_path: precleanedShell, cost_usd: room.cleanup_cost_usd ?? null };
      }

      const srcB64 = await bufferToDataUrl(designBuf);
      let out = null;
      if (iteration && render.edit_source_path && !render.edit_move) {
        // Старый клиент уже прислал готовый композит с перенесённым объектом:
        // отдаём его как результат, не позволяя модели вернуть объект назад.
        imageB64 = originalBuf.toString('base64');
        cost = artDirectionCost || 0;
        model = 'prepared-source';
        meta.source_used = 'prepared_source';
        log({ event: 'render_prepared_source', room_id: room.id, render_id: renderId });
      } else {
      out = await generateRender({
        slotUser: room.user_id || null,
        prompt,
        sourceImageB64: srcB64,
        referenceImagesB64,
        aspectRatio,
        resolution: render.resolution || null,
        ...(iteration ? { aspect: aspectRatio, model: editModel } : {}),
      });
      imageB64 = out.b64; cost = (artDirectionCost || 0) + (out.cost || 0); model = out.model || null;
      addCost('design', out.cost);
      if (render.edit_move) {
        try {
          const composed = await composeMove(originalBuf, Buffer.from(out.b64, 'base64'), render.edit_move, {
            onWarn: info => log({
              event: 'move_bbox_warning',
              room_id: room.id,
              render_id: renderId,
              label: info.label,
              ratio: Math.round(info.ratio * 100) / 100,
              changed_px: info.changed,
              bbox_px: info.bboxArea,
            }),
          });
          imageB64 = composed.toString('base64');
          meta.move = { ...render.edit_move, composed: true };
          log({ event: 'move_composed', room_id: room.id, render_id: renderId, label: render.edit_move.label || null });
        } catch (e) {
          meta.move = { ...render.edit_move, composed: false };
          log({ event: 'move_compose_error', room_id: room.id, render_id: renderId, error: String(e.message || e).slice(0, 300) });
        }
      }
      }
      log({ event: 'render_image_ok', room_id: room.id, render_id: renderId, model, aspect: aspectRatio, room_type: roomType, price_tier: priceTier, target: render.edit_target || null, refs: referenceImagesB64.length, cleanup: Boolean(precleanedShell), cleanup_shell: precleanedShell ? 'yes' : 'no', cost_usd: cost, ms: Date.now() - t0 });
    }

    const rawBytes = Buffer.from(imageB64, 'base64');
    const bytes = targetRatio ? await fitAspect(rawBytes, targetRatio) : rawBytes;
    const ext = detectImageExt(bytes);
    const renderKey = `renders/${render.id}.${ext}`;
    await putBuffer(renderKey, bytes, MIME_BY_EXT[ext] || 'image/png');
    const rawSize = imageSize(rawBytes);
    const outSize = imageSize(bytes);
    log({
      event: 'render_aspect',
      room_id: room.id,
      render_id: renderId,
      target_ratio: targetRatio ? Number(targetRatio.toFixed(3)) : null,
      raw_ratio: Number((rawSize.width / rawSize.height).toFixed(3)),
      out_ratio: Number((outSize.width / outSize.height).toFixed(3)),
      out_px: [outSize.width, outSize.height],
    });

    // Контроль архитектуры: рендер не должен менять окна, двери и пропорции комнаты.
    let architectureQa = null;
    const archQaEnabled = !/^(0|false|no|off)$/i.test(String(process.env.ARCHITECTURE_QA_ENABLED ?? 'false'));
    const archQaEnforce = !/^(0|false|no|off)$/i.test(String(process.env.ARCHITECTURE_QA_ENFORCE ?? 'false'));
    if (!MOCK_MODE && archQaEnabled) {
      try {
        const sourceBuf = await getBuffer(sourceStored);
        architectureQa = await assessArchitecture({
          sourceImageUrl: await bufferToDataUrl(sourceBuf),
          renderImageUrl: await bufferToDataUrl(bytes),
        });
        addCost('architecture_qa', architectureQa.cost);
        meta.architecture_qa = architectureQa;
        log({
          event: 'architecture_qa',
          room_id: room.id,
          render_id: renderId,
          accepted: architectureQa.accepted,
          checks: architectureQa.checks,
          issues: architectureQa.issues,
          cost_usd: architectureQa.cost ?? null,
        });
        if (!architectureQa.accepted) {
          const details = architectureQa.issues.slice(0, 3).join('; ') || 'изменились окна, двери или пропорции комнаты';
          const notice = `Архитектура комнаты изменилась: ${details}. ${archQaEnforce ? 'Кредит возвращён — попробуйте другое фото или ракурс.' : 'Проверьте перед реализацией.'}`;
          if (archQaEnforce) {
            const qaTotalCost = sumCostBreakdown();
            await q.setRenderMeta(renderId, { ...meta, model, cost_usd: qaTotalCost, cost_breakdown: costBreakdown, architecture_qa: architectureQa });
            const rejected = await q.setRenderRejected(notice, renderKey, qaTotalCost, model, render.id, 'architecture_qa', claimedBy);
            if (!rejected) {
              log({ event: 'render_lease_lost', room_id: room.id, render_id: renderId, stage: 'architecture_qa' });
              return;
            }
            await q.setRoomNotice(notice, room.id);
            const restored = await restoreCreditForRender(renderId, 'architecture_rejected');
            log({ event: 'architecture_rejected', room_id: room.id, render_id: renderId, checks: architectureQa.checks, issues: architectureQa.issues, cost_usd: qaTotalCost, credit_restored: restored, ms: Date.now() - t0 });
            return;
          }
          await q.setRoomNotice(notice, room.id);
        }
      } catch (e) {
        log({ event: 'architecture_qa_error', room_id: room.id, render_id: renderId, error: String(e.message || e).slice(0, 300) });
      }
    }

    let productQa = null;
    if (iteration && editProduct) {
      stage = 'product_qa';
      await q.setRoomStatus('matching', room.id);
      if (MOCK_MODE) {
        productQa = { status: 'skipped', accepted: false, checks: {}, issues: [], cost: null };
      } else {
        try {
          const parentBuf = await getBuffer(sourceStored);
          productQa = await assessProductEdit({
            parentImageUrl: await bufferToDataUrl(parentBuf),
            editedImageUrl: await bufferToDataUrl(bytes),
            productImageUrl: referenceImagesB64[0],
            productName: editProduct.name,
            target: render.edit_target || editProduct.category,
          });
        } catch (e) {
          productQa = { status: 'error', accepted: false, checks: {}, issues: [], cost: e.cost ?? null };
          log({ event: 'product_qa_error', room_id: room.id, render_id: renderId, product_id: editProduct.id, error: String(e.message || e).slice(0, 300) });
        }
      }
      meta.product_qa = productQa;
      addCost('product_qa', productQa?.cost);
      if (!productQa.accepted && !MOCK_MODE) {
        const reason = productQa.issues.join('; ').slice(0, 240);
        const notice = productQa.status === 'error'
          ? 'Не удалось проверить товарную правку. Прежняя версия сохранена, кредит возвращён.'
          : `Товарная правка не прошла проверку${reason ? `: ${reason}` : '.'} Прежняя версия сохранена, кредит возвращён.`;
        const qaTotalCost = sumCostBreakdown();
        await q.setRenderMeta(renderId, { ...meta, model, cost_usd: qaTotalCost, cost_breakdown: costBreakdown, product_qa: productQa });
        const rejected = await q.setRenderRejected(notice, renderKey, qaTotalCost, model, render.id, 'product_qa', claimedBy);
        if (!rejected) {
          log({ event: 'render_lease_lost', room_id: room.id, render_id: renderId, stage: 'product_qa' });
          return;
        }
        await q.setRoomNotice(notice, room.id);
        const restored = await restoreCreditForRender(renderId, 'product_qa_rejected');
        log({ event: 'product_qa_rejected', room_id: room.id, render_id: renderId, product_id: editProduct.id, status: productQa.status, checks: productQa.checks, cost_usd: qaTotalCost, credit_restored: restored, ms: Date.now() - t0 });
        return;
      }
      log({ event: 'product_qa_done', room_id: room.id, render_id: renderId, product_id: editProduct.id, status: productQa.status, checks: productQa.checks, cost_usd: productQa.cost ?? null });
    }

    // Картинку показываем сразу после QA: разбор «архитектора» не должен
    // задерживать первый результат. ANALYZE_BEFORE_DONE=1 возвращает старое поведение.
    const analyzeBeforeDone = /^(1|true|yes|on)$/i.test(String(process.env.ANALYZE_BEFORE_DONE || ''));
    let completedEarly = false;
    if (!analyzeBeforeDone) {
      await q.setRenderAnalysis(renderId, {
        ...(render.analysis || {}),
        visible: [],
        architect: { status: 'pending', render_id: renderId },
      });
      const earlyCost = sumCostBreakdown();
      const earlyDone = await q.setRenderDone(renderKey, earlyCost, model, render.id, claimedBy);
      if (!earlyDone) {
        log({ event: 'render_lease_lost', room_id: room.id, render_id: renderId, stage: 'early_done' });
        return;
      }
      completedEarly = true;
      await q.setRoomStatus('done', room.id);
      await q.setRenderMeta(renderId, { ...meta, model, cost_usd: earlyCost, cost_breakdown: costBreakdown });
      await q.setRenderCostFinalized(renderId, cost);
      log({ event: 'render_done_early', room_id: room.id, render_id: renderId, cost_usd: earlyCost, ms: Date.now() - t0 });
      if (room.user_id && !render.parent_render_id) notifyOwner(room, render);
    }

    // Один разбор архитектора вместо parseRender + matchCatalog + buildAnalysis + architecture QA.
    stage = 'matching';
    await q.setRoomStatus(completedEarly ? 'done' : 'matching', room.id);
    let parsed = { items: [], surfaces: [], visible: [], electrical: [] };
    let visionCost = null;
    // Разбор интерьера запускается кнопкой (POST /api/renders/:id/breakdown).
    const architectOnDemand = !/^(0|false|no|off)$/i.test(String(process.env.ARCHITECT_ON_DEMAND ?? 'true'));
    const parseAuto = parseAutoEnabled();
    if (!MOCK_MODE && parseAuto) {
      // PARSE_AUTO: разбор сразу после раннего done. Стоимость учитываем отдельной строкой.
      try {
        parsed = await parseRender(bytes.toString('base64'), MIME_BY_EXT[ext] || 'image/jpeg');
        visionCost = parsed.cost;
        addCost('render_analysis_auto', visionCost);
        // Ранний done уже записал стоимость без разбора — досчитываем её в renders.
        await q.setRenderCost(renderId, sumCostBreakdown())
          .catch(e => log({ event: 'render_cost_update_error', room_id: room.id, render_id: renderId, error: String(e.message || e).slice(0, 200) }));
        log({ event: 'render_analysis_auto', room_id: room.id, render_id: renderId, items: parsed.items.length, surfaces: parsed.surfaces.length, visible: parsed.visible.length, cost_usd: visionCost ?? null });
      } catch (e) {
        log({ event: 'render_analysis_auto_error', room_id: room.id, render_id: renderId, error: String(e.message || e).slice(0, 300) });
      }
    } else if (!MOCK_MODE && !architectOnDemand) {
      try {
        parsed = await parseRender(bytes.toString('base64'), MIME_BY_EXT[ext] || 'image/jpeg');
        visionCost = parsed.cost;
        addCost('render_analysis', visionCost);
        log({ event: 'render_analysis_fallback', room_id: room.id, render_id: renderId, items: parsed.items.length, surfaces: parsed.surfaces.length, visible: parsed.visible.length });
      } catch (e) {
        log({ event: 'render_analysis_error', room_id: room.id, render_id: renderId, error: String(e.message || e).slice(0, 300) });
      }
    }

    await q.clearItems(render.id);
    if (iteration) {
      const parent = render.parent_render_id ? await q.getRender(render.parent_render_id) : null;
      if (parent) await q.copyItems(parent.id, render.id);
      if (editProduct) {
        const categoryGroup = category => (category === 'paint' || category === 'wallpaper')
          ? ['paint', 'wallpaper']
          : [category];
        // Быстрая подсказка/товарный референс: фиксируем именно этот товар в смете.
        await q.replaceItemByCategories(render.id, categoryGroup(editProduct.category), editProduct.id, 1, productQa?.accepted ? 'verified' : 'curated');
      }
    }

    // Подсказки строим уже по финальной смете, чтобы не предлагать заменить то,
    // что только что поставили (например, новую люстру после правки).
    const finalItems = await q.itemsForRender(render.id);
    const analysis = buildAnalysis({
      roomType,
      parsed,
      products: [],
      currentProducts: finalItems,
      priceTier,
      style: styleName,
    });
    if (!MOCK_MODE) {
      // on-demand: разбор ещё не запускали, это не ошибка.
      analysis.architect = { status: architectOnDemand ? 'pending' : 'failed', render_id: renderId, changes: [], items: [], hints: [] };
    }
    await q.setRenderAnalysis(renderId, analysis);
    log({ event: 'render_analyzed', room_id: room.id, render_id: renderId, items: parsed.items.length, suggestions: analysis.suggestions.length });

    const totalCost = sumCostBreakdown();
    await q.setRenderMeta(renderId, {
      ...meta,
      model,
      cost_usd: totalCost,
      cost_breakdown: costBreakdown,
      product_qa_cost_usd: productQa?.cost ?? null,
      vision_cost_usd: visionCost ?? null,
      suggestion_targets: analysis.suggestions.map(s => s.target),
    });

    if (!completedEarly) {
      const done = await q.setRenderDone(renderKey, totalCost, model, render.id, claimedBy);
      if (!done) {
        log({ event: 'render_lease_lost', room_id: room.id, render_id: renderId, stage: 'done' });
        return;
      }
      await q.setRoomStatus('done', room.id);
      log({ event: 'render_done', room_id: room.id, render_id: renderId, cost_usd: totalCost, cost_breakdown: costBreakdown, cost_image_usd: cost ?? null, cost_product_qa_usd: productQa?.cost ?? null, cost_vision_usd: visionCost ?? null, ms: Date.now() - t0 });

      // Уведомление «Готово» по e-mail: только для базового рендера (не правок),
      // fire-and-forget, ошибки не влияют на результат рендера.
      if (room.user_id && !render.parent_render_id) notifyOwner(room, render);
    }
  } catch (e) {
    const rawMsg = String(e.message || e).slice(0, 500);
    const msg = friendlyRenderError(rawMsg);
    addCost('failed', e.cost);
    const errorCost = sumCostBreakdown();
    const marked = await q.setRenderError(msg, renderId, stage, errorCost, claimedBy);
    if (!marked) {
      log({ event: 'render_lease_lost', room_id: room.id, render_id: renderId, stage: 'error' });
      return;
    }
    const hasDoneSibling = await q.roomHasDoneRender(room.id);
    const roomNext = roomStatusAfterFailure({ roomStatus: room.status, hasDoneSibling, iteration });
    if (roomNext === 'error') await q.setRoomError(msg, room.id);
    else if (roomNext === 'done') await q.setRoomStatus('done', room.id);
    try {
      const restored = await restoreCreditForRender(renderId, `render_error:${stage}`);
      log({ event: 'render_error', room_id: room.id, render_id: renderId, stage, error: msg, raw_error: rawMsg, cost_usd: errorCost, cost_breakdown: costBreakdown, credit_restored: restored, ms: Date.now() - t0 });
    } catch (restoreError) {
      log({ event: 'render_error', room_id: room.id, render_id: renderId, stage, error: msg, raw_error: rawMsg, cost_usd: errorCost, cost_breakdown: costBreakdown, credit_restore_error: String(restoreError.message || restoreError).slice(0, 300), ms: Date.now() - t0 });
    }
  } finally {
    clearInterval(heartbeat);
  }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Уведомление «Готово»: ищем e-mail владельца комнаты и шлём письмо со ссылкой на результат.
// Fire-and-forget — не блокирует завершение рендера; ошибки только пишутся в лог.
// Для приватных рендеров (is_private) публичный share-токен не создаём — письмо без ссылки.
function notifyOwner(room, render) {
  void (async () => {
    try {
      const user = await q.getUserById(room.user_id);
      if (!user || !user.email) return;
      let shareUrl = null;
      if (!render.is_private) {
        try {
          const token = render.share_token || crypto.randomBytes(18).toString('base64url');
          if (!render.share_token) await q.setRenderShareToken(render.id, token);
          shareUrl = renderShareUrl(token);
        } catch { /* ссылка не критична — письмо уйдёт без неё */ }
      }
      await sendRenderDoneEmail(user.email, {
        roomType: room.room_type || null,
        style: render.style || room.style || null,
        shareUrl,
      }, { room_id: room.id, render_id: render.id });
    } catch (e) {
      log({ event: 'email_error', room_id: room.id, render_id: render.id, error: String(e.message || e).slice(0, 300) });
    }
  })();
}

let running = 0;
const MAX_RUNNING = workerConcurrency();

// GC осиротевших комнат: комнаты без единого рендера старше ROOM_GC_DAYS.
// Удаляем файлы (безопасно: remove логирует и не падает на отсутствующих) и строку.
export async function sweepOrphanRooms() {
  try {
    const days = roomGcDays();
    const rooms = await q.orphanRooms(days);
    let deleted = 0;
    for (const room of rooms) {
      if (!shouldGcRoom(room, { days })) continue;
      if (room.photo_path) await remove(room.photo_path);
      if (room.precleaned_shell_path) await remove(room.precleaned_shell_path);
      await q.deleteRoom(room.id);
      deleted++;
    }
    if (deleted) log({ event: 'room_gc_swept', deleted });
  } catch (e) {
    log({ event: 'room_gc_error', error: String(e.message || e).slice(0, 300) });
  }
}

export function startWorker() {
  q.requeueProcessing().then(n => { if (n) console.log(`[worker] вернул в очередь ${n} прерванных рендеров`); });
  q.requeueStaleRoomCleanup().then(n => { if (n) console.log(`[worker] вернул в очередь очистку ${n} комнат`); });
  q.pendingRoomCleanups(10).then(rows => rows.forEach(room => startRoomCleanup(room.id))).catch(() => {});

  setInterval(async () => {
    try {
      // Просроченные lease возвращаем в очередь; живые (вторая реплика) не трогаем.
      const requeued = await q.requeueProcessing();
      if (requeued) log({ event: 'render_lease_requeued', count: requeued });
      // Очистка комнат: подхватываем queued после рестарта и упавшие processing.
      const requeuedCleanup = await q.requeueStaleRoomCleanup();
      if (requeuedCleanup) log({ event: 'room_cleanup_requeued', count: requeuedCleanup });
      const pendingCleanup = await q.pendingRoomCleanups(3);
      for (const room of pendingCleanup) startRoomCleanup(room.id);
      const stale = await q.staleRenders(24 * 60);
      for (const r of stale) {
        const msg = 'Генерация не завершилась за 24 часа';
        const failed = await q.failStaleRender(r.id, msg, 'timeout');
        if (!failed) continue;
        await q.setRoomError(msg, r.room_id);
        const restored = await restoreCreditForRender(r.id, 'timeout');
        log({ event: 'render_timeout', room_id: r.room_id, render_id: r.id, credit_restored: restored });
      }
    } catch (e) {
      log({ event: 'stale_sweep_error', error: String(e.message || e).slice(0, 300) });
    }
  }, 5 * 60 * 1000);

  // GC осиротевших комнат: раз в сутки (плюс раз при старте, чтобы не ждать первый тик).
  void sweepOrphanRooms();
  setInterval(() => { void sweepOrphanRooms(); }, 24 * 60 * 60 * 1000);

  setInterval(async () => {
    if (running >= MAX_RUNNING) return;
    try {
      const row = await q.claimNextRender();
      if (!row) return;
      running++;
      try { await processRender(row.id, row.claimed_by); } finally { running--; }
    } catch (e) {
      log({ event: 'worker_error', error: String(e.message || e).slice(0, 300) });
    }
  }, workerTickMs());
  console.log(`[worker] запущен, режим: ${MOCK_MODE ? 'MOCK (без OPENROUTER_API_KEY)' : 'LIVE'}, concurrency: ${MAX_RUNNING}`);
}

export async function enqueueRender({ roomId, parentRenderId = null, requestText = null, chargedUserId = null, requestIp = null, editTarget = null, refPath = null, refProductId = null, editRefs = null, modelKey = null, modelCredits = 1, isPrivate = false, editSourcePath = null, editMove = null, style = null, concept = null, resolution = null, batchId = null }) {
  const id = crypto.randomUUID();
  const chargeUser = MOCK_MODE ? null : chargedUserId;
  await enqueueRenderWithCredit({
    id,
    roomId,
    parentRenderId,
    requestText,
    chargedUserId: chargeUser,
    requestIp,
    editTarget,
    refPath,
    refProductId,
    editRefs,
    modelKey,
    modelCredits,
    isPrivate,
    editSourcePath,
    editMove,
    style,
    concept,
    resolution,
    batchId,
  });
  return id;
}
