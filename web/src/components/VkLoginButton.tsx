import { useEffect, useRef, useState } from 'react'

// Согласия — в той же форме, что уходит в /api/auth/yandex/start.
type VkConsents = { offer: boolean; privacy: boolean; cross_border: boolean }

type VkLoginButtonProps = {
  consents: VkConsents
  // Безопасный относительный путь возврата после OAuth (уходит в redirect_to).
  redirectTo: string
  disabled?: boolean
  onError: (message: string) => void
}

const START_ERROR = 'Не удалось войти через VK'

// Кнопка «Войти через VK»: POST /api/auth/vk/start → редирект на страницу VK ID.
// Пока конфиг не загружен или VK не настроен (или fetch упал) — не рендерится.
export function VkLoginButton({ consents, redirectTo, disabled = false, onError }: VkLoginButtonProps) {
  const [configured, setConfigured] = useState(false)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const aliveRef = useRef(true)
  const latestRef = useRef({ consents, redirectTo, onError })

  useEffect(() => {
    latestRef.current = { consents, redirectTo, onError }
  })

  // Ответы async-запросов могут прийти после unmount — setState на размонтированном
  // компоненте отсекаем по этому флагу.
  useEffect(() => {
    aliveRef.current = true
    return () => { aliveRef.current = false }
  }, [])

  // Конфиг публичный (client id не отдаётся); без него кнопку не показываем.
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const r = await fetch('/api/auth/vk/config')
        if (!r.ok) return
        const data: { configured?: boolean } = await r.json().catch(() => ({}))
        if (alive && data.configured) setConfigured(true)
      } catch { /* сеть/конфиг недоступны — кнопка скрыта */ }
    })()
    return () => { alive = false }
  }, [])

  // Повторный клик во время запроса игнорируем: редирект уже инициирован.
  const start = async () => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    const { consents: current, redirectTo: target, onError: failure } = latestRef.current
    try {
      const r = await fetch('/api/auth/vk/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ consents: current, redirect_to: target }),
      })
      const d: { url?: string; error?: string } = await r.json().catch(() => ({}))
      if (!r.ok || !d.url) throw new Error(d.error || START_ERROR)
      // Редирект уводит со страницы — busy не сбрасываем.
      window.location.href = d.url
    } catch (e) {
      busyRef.current = false
      if (!aliveRef.current) return
      setBusy(false)
      // TypeError — сетевой сбой fetch, его message на английском: показываем свой текст.
      failure(e instanceof TypeError ? START_ERROR : e instanceof Error ? e.message : START_ERROR)
    }
  }

  if (!configured) return null

  return (
    <button
      type="button"
      onClick={() => { void start() }}
      disabled={disabled || busy}
      className="k-btn k-btn--block k-btn--l"
    >
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-[#0077FF] text-white">
        <svg viewBox="0 5 23.2 14" fill="currentColor" aria-hidden="true" className="size-3.5">
          <path d="M18.22 16.85h-1.62c-.62 0-.81-.49-1.92-1.6-.92-.89-1.33-1.01-1.56-1.01-.32 0-.41.09-.41.54v1.46c0 .39-.12.62-1.16.62-1.72 0-3.63-1.04-4.97-2.98-2.02-2.86-2.57-5.01-2.57-5.45 0-.24.09-.46.54-.46h1.62c.4 0 .56.19.71.62.79 2.28 2.11 4.28 2.65 4.28.2 0 .29-.09.29-.58v-2.26c-.06-1.04-.61-1.1-.61-1.46 0-.19.16-.39.41-.39h2.55c.34 0 .46.19.46.58v3.03c0 .34.15.46.25.46.2 0 .37-.12.74-.49 1.13-1.27 1.94-3.23 2.15-3.78.12-.24.31-.34.71-.34h1.62c.48 0 .58.24.48.58-.21.97-2.2 3.35-2.2 3.35-.17.28-.23.41 0 .73.17.23.73.67 1.1 1.08.86.98 1.52 1.8 1.7 2.36.18.56-.1.85-.58.85z" />
        </svg>
      </span>
      {busy ? 'Переходим в VK…' : 'Войти через VK'}
    </button>
  )
}
