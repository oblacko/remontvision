import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { goal } from '@/lib/analytics'

// Попап захвата для React-страниц (/styles, /styles/:key). Разметка и поведение
// повторяют SSR-версию из src/capturepopup.js; CSS — единый /capture-popup.css.

const SCROLL_PCT = 50
const DELAY_MS = 25_000
// 0 — показывать один раз при каждом открытии страницы (решение владельца 07.12.2026).
const COOLDOWN_MS = 0
const KEY = 'rv_capture_seen'

// Показ не отмечаем: случайный reload не должен «съедать» показ.
function seen(): boolean {
  try {
    const t = Number(localStorage.getItem(KEY) || 0)
    return t > 0 && Date.now() - t < COOLDOWN_MS
  } catch {
    return false
  }
}

function mark(): void {
  try {
    localStorage.setItem(KEY, String(Date.now()))
  } catch {
    /* кулдаун не сохранится — попап всё равно работает */
  }
}

type CapturePopupProps = {
  source: string
  title: string
  lead: string
  after: string
  afterAlt: string
  styleName?: string
  room?: string
  slug?: string
  campaign?: string
}

export function CapturePopup({
  source,
  title,
  lead,
  after,
  afterAlt,
  styleName,
  room,
  slug,
  campaign,
}: CapturePopupProps) {
  const [mounted, setMounted] = useState(false)
  const [isOpen, setIsOpen] = useState(false)
  const overlayRef = useRef<HTMLDivElement>(null)
  const ctaRef = useRef<HTMLAnchorElement>(null)
  const lastFocusedRef = useRef<Element | null>(null)
  const prevOverflowRef = useRef('')
  const openedRef = useRef(false)
  const titleId = useId()

  const params = new URLSearchParams()
  if (room) params.set('room', room)
  if (styleName) params.set('style', styleName)
  params.set('from', source)
  if (slug) params.set('slug', slug)
  params.set('open', '1')
  params.set('utm_source', source)
  params.set('utm_medium', 'popup')
  params.set('utm_campaign', campaign || slug || styleName || room || 'hub')
  const href = `/?${params.toString()}#upload`

  const open = useCallback(() => {
    if (openedRef.current || seen() || document.hidden) return
    openedRef.current = true
    lastFocusedRef.current = document.activeElement
    prevOverflowRef.current = document.body.style.overflow
    setMounted(true)
    requestAnimationFrame(() => setIsOpen(true))
    document.body.style.overflow = 'hidden'
    goal('capture_popup_show', { source, slug, style: styleName, room })
  }, [source, slug, styleName, room])

  const close = useCallback(() => {
    setIsOpen(false)
    document.body.style.overflow = prevOverflowRef.current
    mark()
    window.setTimeout(() => setMounted(false), 200)
    const el = lastFocusedRef.current as HTMLElement | null
    if (el && typeof el.focus === 'function') el.focus()
  }, [])

  // Показ по первому из: 50% скролла или 25 секунд. Если вкладка скрыта — не показываем.
  useEffect(() => {
    if (seen()) return
    const timer = window.setTimeout(open, DELAY_MS)
    const onScroll = () => {
      const h = document.documentElement
      const max = h.scrollHeight - h.clientHeight
      if (max > 0 && (h.scrollTop / max) * 100 >= SCROLL_PCT) {
        window.clearTimeout(timer)
        window.removeEventListener('scroll', onScroll)
        open()
      }
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    onScroll()
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('scroll', onScroll)
    }
  }, [open])

  // Фокус на CTA сразу после открытия (элемент появляется только при mounted=true).
  useEffect(() => {
    if (isOpen) ctaRef.current?.focus()
  }, [isOpen])

  // Esc и фокус-трап по Tab внутри оверлея.
  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close()
        return
      }
      if (e.key !== 'Tab') return
      const el = overlayRef.current
      if (!el) return
      const focusables = Array.from(
        el.querySelectorAll<HTMLElement>('button, a[href], [tabindex]:not([tabindex="-1"])'),
      )
      if (focusables.length === 0) return
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [isOpen, close])

  // На размонтировании не оставляем body заблокированным.
  useEffect(() => {
    return () => {
      document.body.style.overflow = prevOverflowRef.current
    }
  }, [])

  const onCtaClick = () => {
    if (styleName) {
      try {
        localStorage.setItem('rv_prefill_style', styleName)
      } catch {
        /* localStorage недоступен — переход всё равно работает */
      }
    }
    goal('capture_popup_click', { source, slug, style: styleName, room })
    mark()
  }

  if (!mounted) return null

  return (
    <div
      ref={overlayRef}
      className={isOpen ? 'rv-pop-overlay open' : 'rv-pop-overlay'}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="rv-pop-wrap">
        <div className="rv-pop">
          <button type="button" className="rv-pop-close" aria-label="Закрыть окно" onClick={close}>
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <path d="M4 4l12 12M16 4L4 16" stroke="currentColor" strokeWidth="2"></path>
            </svg>
          </button>
          <p className="rv-pop-kicker">Бесплатно · 30–60 секунд</p>
          <h2 id={titleId}>{title}</h2>
          <div className="rv-demo" aria-hidden="true">
            <div className="rv-demo-steps">
              <span className="s1">01 · Фото</span>
              <span className="s2">02 · Рисуем</span>
              <span className="s3">03 · Готово</span>
            </div>
            <div className="rv-demo-stage">
              <img
                className="rv-demo-before"
                src="/images/room-before.webp"
                alt="Комната до ремонта"
                loading="lazy"
                width="640"
                height="360"
              />
              <div className="rv-demo-drop"></div>
              <div className="rv-demo-scan"></div>
              <div className="rv-demo-bar"><i></i></div>
              <div className="rv-demo-status">
                <span className="t1">Загрузка фото</span>
                <span className="t2">Нейросеть рисует</span>
                <span className="t3">Дизайн готов</span>
              </div>
              <img
                className="rv-demo-after"
                src={after}
                alt={afterAlt}
                loading="lazy"
                width="640"
                height="360"
              />
              <div className="rv-demo-wipe"></div>
              <div className="rv-demo-stamp">Готово · 60 сек</div>
            </div>
          </div>
          <p className="rv-pop-lead">{lead}</p>
          <a ref={ctaRef} className="rv-pop-cta" href={href} onClick={onCtaClick}>
            Показать на моей комнате
          </a>
          <p className="rv-pop-note">Первый рендер бесплатно · без карты · без установки</p>
        </div>
      </div>
    </div>
  )
}
