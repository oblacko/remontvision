import { useEffect, useRef, useState } from 'react'

// Согласия — в той же форме, что уходит в /api/auth/yandex/start и /api/auth/telegram/link.
type TelegramConsents = { offer: boolean; privacy: boolean; cross_border: boolean }

type TelegramLoginButtonProps = {
  // null — согласия не получены: клик покажет подсказку через onError.
  consents: TelegramConsents | null
  disabled?: boolean
  onSuccess: (isNew: boolean) => void
  onError: (message: string) => void
}

// Активная deep-link ссылка: по её токену идёт поллинг до подтверждения в Telegram.
// blocked — браузер заблокировал window.open: текущую вкладку не уводим,
// в состоянии ожидания показываем кликабельную ссылку «Открыть Telegram».
type ActiveLink = { token: string; url: string; expiresInSec: number; blocked: boolean }

type LinkResponse = { token?: string; url?: string; expires_in?: number; error?: string }
type StatusResponse = { status?: string; is_new?: boolean }

const POLL_INTERVAL_MS = 2000
const DEFAULT_TTL_SEC = 600
const LINK_ERROR = 'Не удалось войти через Telegram'
const EXPIRED_ERROR = 'Ссылка входа истекла — попробуйте ещё раз'
const BROWSER_ERROR = 'Откройте сайт в том же браузере'

// Мобильность — по coarse-указателю (тач-экран): на телефоне t.me сам открывает
// приложение Telegram из текущей вкладки, на десктопе открываем новую вкладку,
// чтобы не уводить со страницы форму входа.
function isMobileDevice(): boolean {
  return window.matchMedia('(pointer: coarse)').matches
}

// Кнопка «Войти через Telegram»: deep-link на бота + поллинг статуса ссылки.
// Пока конфиг не загружен или бот не настроен — не рендерится.
export function TelegramLoginButton({ consents, disabled = false, onSuccess, onError }: TelegramLoginButtonProps) {
  const [configured, setConfigured] = useState(false)
  const [busy, setBusy] = useState(false)
  const [active, setActive] = useState<ActiveLink | null>(null)
  const busyRef = useRef(false)
  const aliveRef = useRef(true)
  const latestRef = useRef({ consents, onSuccess, onError })

  useEffect(() => {
    latestRef.current = { consents, onSuccess, onError }
  })

  // Ответы async-запросов могут прийти после unmount — setState на размонтированном
  // компоненте отсекаем по этому флагу.
  useEffect(() => {
    aliveRef.current = true
    return () => { aliveRef.current = false }
  }, [])

  // Конфиг публичный (имя бота, токен не отдаётся); без него кнопку не показываем.
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const r = await fetch('/api/auth/telegram/config')
        if (!r.ok) return
        const data: { configured?: boolean } = await r.json().catch(() => ({}))
        if (alive && data.configured) setConfigured(true)
      } catch { /* сеть/конфиг недоступны — кнопка скрыта */ }
    })()
    return () => { alive = false }
  }, [])

  // Поллинг статуса ссылки: раз в 2 с, максимум expires_in секунд. Сетевые ошибки
  // ожидание не сбрасывают — подтверждение могло уже случиться, следующий тик повторит.
  useEffect(() => {
    if (!active) return
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const startedAt = Date.now()
    const timeoutMs = active.expiresInSec * 1000

    const finish = (error?: string, isNew?: boolean) => {
      if (!alive) return
      alive = false
      setActive(null)
      if (error) latestRef.current.onError(error)
      else latestRef.current.onSuccess(Boolean(isNew))
    }

    const tick = async () => {
      if (Date.now() - startedAt >= timeoutMs) { finish(EXPIRED_ERROR); return }
      try {
        const r = await fetch(`/api/auth/telegram/link/${active.token}`)
        if (r.status === 410) { finish(EXPIRED_ERROR); return }
        if (r.status === 403) { finish(BROWSER_ERROR); return }
        if (!r.ok) return // 5xx и прочее — повторим следующим тиком
        const d: StatusResponse = await r.json().catch(() => ({}))
        if (d.status === 'ok') finish(undefined, d.is_new)
      } catch { /* сеть недоступна — продолжаем до таймаута */ }
    }

    // Single-flight: следующий тик планируем только после завершения предыдущего.
    // Иначе при ответе дольше 2 с запросы перекрываются и гонятся за consume токена:
    // один получает ok, второй — 410 и перетирает успех ошибкой «ссылка истекла».
    const loop = async () => {
      await tick()
      // finish (ok/ошибка/таймаут) снимает alive — новый тик не планируем.
      if (alive) timer = setTimeout(() => { void loop() }, POLL_INTERVAL_MS)
    }
    timer = setTimeout(() => { void loop() }, POLL_INTERVAL_MS)
    return () => { alive = false; clearTimeout(timer) }
  }, [active])

  // Повторный клик во время запроса/ожидания игнорируем: ссылка уже создана, опрос идёт.
  const start = async () => {
    const { consents: current, onError: failure } = latestRef.current
    if (!current) { failure('Отметьте согласия'); return }
    if (busyRef.current || active) return
    busyRef.current = true
    setBusy(true)
    // Новую вкладку открываем синхронно в обработчике клика: Safari блокирует
    // window.open после await. URL подставим после ответа API, при ошибке закроем.
    const mobile = isMobileDevice()
    const popup = mobile ? null : window.open('', '_blank')
    try {
      const r = await fetch('/api/auth/telegram/link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ consents: current }),
      })
      const d: LinkResponse = await r.json().catch(() => ({}))
      if (!r.ok || !d.token || !d.url) throw new Error(d.error || LINK_ERROR)
      // Компонент размонтирован, пока шёл запрос, — state не трогаем, вкладку закрываем.
      if (!aliveRef.current) { popup?.close(); return }
      // Popup blocked на десктопе: текущую вкладку не уводим (потеряем форму и поллинг) —
      // ссылку «Открыть Telegram» покажем в состоянии ожидания.
      const blocked = !mobile && (!popup || popup.closed)
      if (mobile) window.location.href = d.url
      else if (popup && !popup.closed) popup.location.href = d.url
      setActive({ token: d.token, url: d.url, expiresInSec: d.expires_in ?? DEFAULT_TTL_SEC, blocked })
    } catch (e) {
      popup?.close()
      // TypeError — сетевой сбой fetch, его message на английском: показываем свой текст.
      if (aliveRef.current) failure(e instanceof TypeError ? LINK_ERROR : e instanceof Error ? e.message : LINK_ERROR)
    } finally {
      busyRef.current = false
      if (aliveRef.current) setBusy(false)
    }
  }

  if (!configured) return null

  if (active) {
    return (
      <div className="space-y-3">
        <p className="k-hint text-center" role="status">Подтвердите вход в Telegram…</p>
        {active.blocked && (
          <a href={active.url} target="_blank" rel="noopener noreferrer" className="k-btn k-btn--block k-btn--l">Открыть Telegram</a>
        )}
        <button type="button" onClick={() => setActive(null)} className="k-btn k-btn--block k-btn--l">Отмена</button>
      </div>
    )
  }

  return (
    <button
      type="button"
      onClick={() => { void start() }}
      disabled={disabled || busy}
      className="k-btn k-btn--block k-btn--l"
    >
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="size-6 shrink-0 text-[#229ED9]">
        <path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z" />
      </svg>
      {busy ? 'Открываем Telegram…' : 'Войти через Telegram'}
    </button>
  )
}
