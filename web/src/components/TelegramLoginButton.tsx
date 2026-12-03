import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'

// Согласия — в той же форме, что уходит в /api/auth/yandex/start и /api/auth/verify.
type TelegramConsents = { offer: boolean; privacy: boolean; cross_border: boolean }

// Объект, который Telegram Login Widget передаёт в window.onTelegramAuth(user):
// https://core.telegram.org/widgets/login — id и auth_date приходят числами.
type TelegramAuthPayload = {
  id: number
  first_name: string
  last_name?: string
  username?: string
  photo_url?: string
  auth_date: number
  hash: string
}

declare global {
  interface Window {
    onTelegramAuth?: (user: TelegramAuthPayload) => void
  }
}

const WIDGET_SRC = 'https://telegram.org/js/telegram-widget.js?22'
const VERIFY_ERROR = 'Не удалось войти через Telegram'

type TelegramLoginButtonProps = {
  // null — согласия не получены: клик по iframe нам недоступен, поэтому виджет
  // накрывается оверлеем, а клик по нему показывает подсказку через onError.
  consents: TelegramConsents | null
  disabled?: boolean
  onSuccess: (isNew: boolean) => void
  onError: (message: string) => void
}

// Кнопка «Войти через Telegram»: официальный виджет (iframe) + verify подписанного
// payload на бэкенде. Пока конфиг не загружен или бот не настроен — не рендерится.
export function TelegramLoginButton({ consents, disabled = false, onSuccess, onError }: TelegramLoginButtonProps) {
  const [botName, setBotName] = useState('')
  const containerRef = useRef<HTMLDivElement>(null)
  const busyRef = useRef(false)
  const latestRef = useRef({ consents, onSuccess, onError })

  useEffect(() => {
    latestRef.current = { consents, onSuccess, onError }
  })

  // Конфиг публичный (имя бота, токен не отдаётся); без него кнопку не показываем.
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const r = await fetch('/api/auth/telegram/config')
        if (!r.ok) return
        const data: { configured?: boolean; bot_name?: string } = await r.json().catch(() => ({}))
        if (alive && data.configured && data.bot_name) setBotName(data.bot_name)
      } catch { /* сеть/конфиг недоступны — виджет скрыт */ }
    })()
    return () => { alive = false }
  }, [])

  // Виджет вызывает глобальный колбэк; свежие пропсы читаем через latestRef, поэтому
  // регистрация одна на mount, cleanup снимает колбэк при размонтировании.
  useEffect(() => {
    const verify = async (user: TelegramAuthPayload) => {
      const { consents: current, onSuccess: success, onError: failure } = latestRef.current
      if (!current || busyRef.current) return
      busyRef.current = true
      try {
        const r = await fetch('/api/auth/telegram/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ payload: user, consents: current }),
        })
        const d: { is_new?: boolean; error?: string } = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(d.error || VERIFY_ERROR)
        success(Boolean(d.is_new))
      } catch (e) {
        failure(e instanceof Error ? e.message : VERIFY_ERROR)
      } finally {
        busyRef.current = false
      }
    }
    window.onTelegramAuth = (user) => { void verify(user) }
    return () => { delete window.onTelegramAuth }
  }, [])

  // Скрипт виджета сам заменяет свой <script> на iframe; вставляем один раз на контейнер
  // (StrictMode прогоняет эффект дважды, при ремононте в контейнере уже iframe).
  useEffect(() => {
    const container = containerRef.current
    if (!botName || !container) return
    if (container.querySelector('script[data-telegram-login], iframe')) return
    const script = document.createElement('script')
    script.async = true
    script.src = WIDGET_SRC
    script.dataset.telegramLogin = botName
    script.dataset.size = 'large'
    script.dataset.onauth = 'onTelegramAuth(user)'
    script.dataset.requestAccess = 'write'
    container.appendChild(script)
  }, [botName])

  if (!botName) return null
  const blocked = disabled || !consents

  return (
    <div className="relative flex max-w-full justify-center overflow-hidden">
      <div ref={containerRef} className={cn('min-h-10', blocked && 'pointer-events-none opacity-60')} />
      {blocked && (
        <button
          type="button"
          aria-label={consents ? 'Вход через Telegram временно недоступен' : 'Чтобы войти через Telegram, отметьте согласия'}
          onClick={() => { if (!consents) onError('Отметьте согласия') }}
          className="absolute inset-0 cursor-not-allowed"
        />
      )}
    </div>
  )
}
