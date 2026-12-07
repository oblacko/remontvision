// Попап захвата для SEO-страниц (статьи, галерея, стили).
// Один модуль собирает разметку и клиентский скрипт; CSS — отдельный файл
// web/public/capture-popup.css (подключают и SSR-шаблоны, и React-приложение).
// Без JS попап не появляется: overlay стартует с [hidden], скрипт снимает его.

const MASCULINE_ROOMS = new Set(['Санузел', 'Кабинет', 'Балкон / лоджия']);
const GENERIC_ROOMS = new Set(['Другое', 'Другие комнаты']);
const TIERS = new Set(['start', 'comfort', 'premium', 'atelier']);

// Env-конфиг читается при импорте. Числа проверяются через Number.isFinite
// и падают на дефолты; enabled — true, кроме 0/false/no.
function envBool(raw) {
  return !/^(0|false|no)$/i.test(String(raw ?? '').trim());
}

function envNumber(raw, fallback) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return value;
}

export const CAPTURE_POPUP_ENABLED = envBool(process.env.CAPTURE_POPUP_ENABLED);
export const CAPTURE_POPUP_SCROLL_PCT = envNumber(process.env.CAPTURE_POPUP_SCROLL_PCT, 50);
export const CAPTURE_POPUP_DELAY_MS = envNumber(process.env.CAPTURE_POPUP_DELAY_MS, 25000);
// 0 — показывать один раз при каждом открытии страницы (решение владельца 07.12.2026).
export const CAPTURE_POPUP_COOLDOWN_DAYS = envNumber(process.env.CAPTURE_POPUP_COOLDOWN_DAYS, 0);

export function roomPossessive(roomType) {
  const room = String(roomType ?? '').trim();
  if (!room || GENERIC_ROOMS.has(room)) return 'Ваша комната';
  const prefix = MASCULINE_ROOMS.has(room) ? 'Ваш' : 'Ваша';
  return `${prefix} ${room.toLowerCase()}`;
}

export function capturePopupHref({ room, style, tier, source, slug, campaign } = {}) {
  const params = new URLSearchParams();
  if (room) params.set('room', room);
  if (style) params.set('style', style);
  if (TIERS.has(tier)) params.set('tier', tier);
  if (source) params.set('from', source);
  if (slug) params.set('slug', slug);
  params.set('open', '1');
  if (source) params.set('utm_source', source);
  params.set('utm_medium', 'popup');
  params.set('utm_campaign', campaign || slug || style || room || 'hub');
  return `/?${params.toString()}#upload`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function capturePopupHtml(config, ctaHref) {
  const {
    title = 'Дизайн вашей комнаты',
    lead = 'Загрузите фото — нейросеть покажет комнату после ремонта и оценит материалы.',
    after = '/images/room-after.webp',
    afterAlt = 'Комната после AI-дизайна',
  } = config;

  return [
    '<div class="rv-pop-overlay" id="rvPop" role="dialog" aria-modal="true" aria-labelledby="rvPopTitle" hidden>',
    '  <div class="rv-pop-wrap">',
    '    <div class="rv-pop">',
    '      <button type="button" class="rv-pop-close" id="rvPopClose" aria-label="Закрыть окно">',
    '        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M4 4l12 12M16 4L4 16" stroke="currentColor" stroke-width="2"></path></svg>',
    '      </button>',
    '      <p class="rv-pop-kicker">Бесплатно · 30–60 секунд</p>',
    `      <h2 id="rvPopTitle">${escapeHtml(title)}</h2>`,
    '      <div class="rv-demo" aria-hidden="true">',
    '        <div class="rv-demo-steps"><span class="s1">01 · Фото</span><span class="s2">02 · Рисуем</span><span class="s3">03 · Готово</span></div>',
    '        <div class="rv-demo-stage">',
    '          <img class="rv-demo-before" src="/images/room-before.webp" alt="Комната до ремонта" loading="lazy" width="640" height="360">',
    '          <div class="rv-demo-drop"></div>',
    '          <div class="rv-demo-scan"></div>',
    '          <div class="rv-demo-bar"><i></i></div>',
    '          <div class="rv-demo-status"><span class="t1">Загрузка фото</span><span class="t2">Нейросеть рисует</span><span class="t3">Дизайн готов</span></div>',
    `          <img class="rv-demo-after" src="${escapeHtml(after)}" alt="${escapeHtml(afterAlt)}" loading="lazy" width="640" height="360">`,
    '          <div class="rv-demo-wipe"></div>',
    '          <div class="rv-demo-stamp">Готово · 60 сек</div>',
    '        </div>',
    '      </div>',
    `      <p class="rv-pop-lead">${escapeHtml(lead)}</p>`,
    `      <a class="rv-pop-cta" href="${escapeHtml(ctaHref)}" id="rvPopCta">Показать на моей комнате</a>`,
    '      <p class="rv-pop-note">Первый рендер бесплатно · без карты · без установки</p>',
    '    </div>',
    '  </div>',
    '</div>',
  ].join('\n');
}

function capturePopupScript(config) {
  const { source, slug, style, room } = config;
  // Конфиг для клиентского скрипта. < заменяется на \u003c, чтобы содержимое
  // не могло закрыть тег </script> при инъекции через заголовок/комнату.
  const CONFIG_JSON = JSON.stringify({ source, slug, style, room }).replace(/</g, '\\u003c');
  const SCROLL_PCT = CAPTURE_POPUP_SCROLL_PCT;
  const DELAY = CAPTURE_POPUP_DELAY_MS;
  const COOLDOWN = CAPTURE_POPUP_COOLDOWN_DAYS * 86400000;

  return [
    '<script>',
    '(function () {',
    `  var CONFIG = ${CONFIG_JSON};`,
    `  var SCROLL_PCT = ${SCROLL_PCT};`,
    `  var DELAY = ${DELAY};`,
    `  var COOLDOWN = ${COOLDOWN};`,
    "  var KEY = 'rv_capture_seen';",
    "  var overlay = document.getElementById('rvPop');",
    '  if (!overlay) return;',
    '  var opened = false;',
    '  var lastFocused = null;',
    '',
    '  function track(name, data) {',
    "    if (typeof window.ym === 'function') {",
    '      try { window.ym(114132104, \'reachGoal\', name, data); } catch (e) {}',
    '    }',
    '    try {',
    "      fetch('/api/events', {",
    "        method: 'POST',",
    "        headers: { 'content-type': 'application/json' },",
    '        body: JSON.stringify({ name: name, props: data }),',
    '        keepalive: true,',
    '      });',
    '    } catch (e) {}',
    '  }',
    '',
    '  function seen() {',
    '    try {',
    "      var t = Number(localStorage.getItem(KEY) || 0);",
    '      return t > 0 && Date.now() - t < COOLDOWN;',
    '    } catch (e) { return false; }',
    '  }',
    '',
    '  function mark() {',
    "    try { localStorage.setItem(KEY, String(Date.now())); } catch (e) {}",
    '  }',
    '',
    '  function open() {',
    '    if (opened || seen() || document.hidden) return;',
    '    opened = true;',
    '    lastFocused = document.activeElement;',
    '    overlay.hidden = false;',
    "    requestAnimationFrame(function () { overlay.classList.add('open'); });",
    "    document.body.style.overflow = 'hidden';",
    "    var cta = document.getElementById('rvPopCta');",
    '    if (cta) cta.focus();',
    "    track('capture_popup_show', CONFIG);",
    '  }',
    '',
    '  function close() {',
    "    overlay.classList.remove('open');",
    "    document.body.style.overflow = '';",
    '    mark();',
    '    setTimeout(function () { overlay.hidden = true; }, 200);',
    "    if (lastFocused && typeof lastFocused.focus === 'function') lastFocused.focus();",
    '  }',
    '',
    '  if (seen()) return;',
    '  var timer = setTimeout(open, DELAY);',
    '',
    '  function onScroll() {',
    '    var h = document.documentElement;',
    '    var max = h.scrollHeight - h.clientHeight;',
    '    if (max > 0 && (h.scrollTop / max) * 100 >= SCROLL_PCT) {',
    '      clearTimeout(timer);',
    "      window.removeEventListener('scroll', onScroll);",
    '      open();',
    '    }',
    '  }',
    "  window.addEventListener('scroll', onScroll, { passive: true });",
    '  onScroll();',
    '',
    "  var closeBtn = document.getElementById('rvPopClose');",
    "  if (closeBtn) closeBtn.addEventListener('click', close);",
    "  overlay.addEventListener('click', function (e) { if (e.target === overlay) close(); });",
    "  document.addEventListener('keydown', function (e) {",
    "    if (e.key === 'Escape' && !overlay.hidden) close();",
    "    if (e.key === 'Tab' && !overlay.hidden) {",
    "      var focusables = overlay.querySelectorAll('button, a[href], [tabindex]:not([tabindex=\"-1\"])');",
    '      if (!focusables.length) return;',
    '      var first = focusables[0];',
    '      var last = focusables[focusables.length - 1];',
    '      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }',
    '      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }',
    '    }',
    '  });',
    "  var cta = document.getElementById('rvPopCta');",
    "  if (cta) cta.addEventListener('click', function () { track('capture_popup_click', CONFIG); mark(); });",
    '})();',
    '</script>',
  ].join('\n');
}

export function capturePopup(config = {}, options = {}) {
  const enabled = options.enabled ?? CAPTURE_POPUP_ENABLED;
  if (!enabled) return { html: '', script: '' };
  const ctaHref = config.ctaHref || capturePopupHref(config);
  return {
    html: capturePopupHtml(config, ctaHref),
    script: capturePopupScript(config),
  };
}
