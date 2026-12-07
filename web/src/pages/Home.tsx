import { useEffect, useState } from 'react'
import '../App.css'
import { KitIcon } from '@/components/KitIcon'
import { KitSheet } from '@/components/KitSheet'
import { GallerySection } from '@/components/GallerySection'
import { StylesSection } from '@/components/StylesSection'
import { SectionMarker } from '@/components/SectionMarker'
import { GenerationPanel } from '@/components/GenerationPanel'
import { Logo } from '@/components/Logo'
import { TelegramLoginButton } from '@/components/TelegramLoginButton'
import { VkLoginButton } from '@/components/VkLoginButton'
import { useTasks } from '@/components/TaskDock'
import { goal, type GeneratorPlace } from '@/lib/analytics'
import { authErrorMessage } from '@/lib/autherror'

const site = 'https://www.remontvision.ru'
const navItems = [['Галерея', '#gallery', 'gallery'], ['Стили', '#styles', 'styles'], ['Что вы получите', '#result', 'result'], ['Как работает', '#how', 'how'], ['Цены', '#prices', 'prices']] as const

type Me = { email: string | null; balance: number }
type PublicPack = { id: string; title: string; credits: number; price_kopecks: number }
const defaultPacks: PublicPack[] = [
  { id: 'room', title: 'Одна комната', credits: 10, price_kopecks: 39900 },
  { id: 'flat', title: 'Вся квартира', credits: 20, price_kopecks: 59900 },
  { id: 'house', title: 'Весь дом', credits: 60, price_kopecks: 149900 },
]
// Согласие действием (вариант A): чекбоксов нет, флаги уходят при клике по кнопке.
const CONSENTS = { offer: true, privacy: true, cross_border: true }

const faq = [
  { q: 'Сколько стоит дизайн по фото?', a: 'После регистрации доступны 2 бесплатных дизайна. Дальше: 10 дизайнов за 399 ₽, 20 за 599 ₽ или 60 за 1 499 ₽. Каждый дизайн включает 3 бесплатных редактирования; каждое следующее — 1 кредит. Подписка не нужна.' },
  { q: 'Какое фото подойдёт?', a: 'Чёткое фото комнаты при дневном свете: JPG, PNG, WebP или HEIC до 15 МБ. Подойдут портретные, квадратные и альбомные кадры. Чем лучше видно стены, пол и мебель, тем полезнее результат.' },
  { q: 'Что я получу, кроме картинки?', a: 'Разбор интерьера: палитру отделки в RAL, рекомендации по розеткам и выключателям и подсказки, что изменить — всё для выбранного интерьера.' },
  { q: 'Можно изменить готовый дизайн?', a: 'Да, результат можно уточнять текстовыми запросами: например, изменить цвет пола, заменить текстиль или сделать интерьер светлее. Каждая версия сохраняется в истории правок.' },
  { q: 'Это заменяет дизайнера?', a: 'Нет. Это AI-визуализация, которая помогает увидеть направление и подготовиться к разговору с дизайнером или бригадой, но не является проектной документацией.' },
]

function ShiftLabel({ children }: { children: string }) {
  return <span className="shift-label" aria-hidden="true"><span>{children}</span><span>{children}</span></span>
}

export default function Home() {
  const [menuOpen, setMenuOpen] = useState(false)
  const [activeSection, setActiveSection] = useState('')
  const [loginOpen, setLoginOpen] = useState(false)
  const [loginStep, setLoginStep] = useState<'email' | 'code'>('email')
  const [loginEmail, setLoginEmail] = useState('')
  const [loginCode, setLoginCode] = useState('')
  const [loginError, setLoginError] = useState('')
  const [loginBusy, setLoginBusy] = useState(false)
  const [me, setMe] = useState<Me | null>(null)
  const [pendingPanel, setPendingPanel] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)
  const [panelRoomId, setPanelRoomId] = useState('')
  const [prefillStyle, setPrefillStyle] = useState('')
  const [packs, setPacks] = useState<PublicPack[]>(defaultPacks)
  const [referralInvited, setReferralInvited] = useState(false)
  const { refresh: refreshTasks, setPanelOpen: setTasksPanelOpen } = useTasks()

  useEffect(() => {
    setTasksPanelOpen(panelOpen)
  }, [panelOpen, setTasksPanelOpen])
  useEffect(() => () => setTasksPanelOpen(false), [setTasksPanelOpen])
  // Переход из библиотеки стилей: открываем панель с предвыбранным стилем.
  useEffect(() => {
    const style = localStorage.getItem('rv_prefill_style')
    if (!style) return
    localStorage.removeItem('rv_prefill_style')
    setPrefillStyle(style)
    setPanelOpen(true)
  }, [])

  async function loadMe() {
    try {
      const r = await fetch('/api/me')
      setMe(r.ok ? await r.json() : null)
    } catch { setMe(null) }
  }

  useEffect(() => { void loadMe() }, [])
  // Реферальная кука HttpOnly: спрашиваем бэкенд, пришёл ли пользователь по ссылке.
  useEffect(() => {
    let alive = true
    fetch('/api/referral/context')
      .then(r => r.ok ? r.json() : null)
      .then(data => { if (alive && data?.invited) setReferralInvited(true) })
      .catch(() => {})
    return () => { alive = false }
  }, [])
  // Возврат с неудачного OAuth: открываем вход и объясняем, что пошло не так.
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const authError = params.get('auth_error')
    if (!authError) return
    params.delete('auth_error')
    history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params.toString() : '') + location.hash)
    setLoginStep('email')
    setLoginEmail(localStorage.getItem('rv_last_email') || '')
    setLoginError(authErrorMessage(authError))
    setLoginOpen(true)
  }, [])
  // Возврат после успешного OAuth: бэкенд добавляет ?auth=yandex&new=1|0.
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    if (!params.get('auth')) return
    goal(params.get('new') === '1' ? 'signup' : 'login')
    params.delete('auth')
    params.delete('new')
    history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params.toString() : '') + location.hash)
  }, [])
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    if (params.get('panel') !== '1') return
    const room = params.get('room') || ''
    params.delete('panel')
    history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params.toString() : '') + location.hash)
    setPanelRoomId(room)
    setPanelOpen(true)
  }, [me])
  // CTA попапа со статей/галереи/стилей: сразу открываем генератор.
  // Комнату, стиль и бюджет подхватывает deep-link в GenerationPanel.
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    if (params.get('open') !== '1') return
    params.delete('open')
    history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params.toString() : '') + location.hash)
    setPanelOpen(true)
  }, [])
  useEffect(() => {
    fetch('/api/packs').then(r => r.ok ? r.json() : null).then(list => {
      if (Array.isArray(list) && list.length) setPacks(list)
    }).catch(() => {})
  }, [])

  useEffect(() => {
    const sections = navItems.map(([, , id]) => document.getElementById(id)).filter((section): section is HTMLElement => Boolean(section))
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.find((entry) => entry.isIntersecting)
      if (visible) setActiveSection(visible.target.id)
    }, { rootMargin: '-20% 0px -65% 0px' })
    sections.forEach((section) => observer.observe(section))
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!menuOpen) return
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenuOpen(false) }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [menuOpen])

  const openLogin = () => {
    setLoginStep('email')
    setLoginEmail(localStorage.getItem('rv_last_email') || '')
    setLoginCode(''); setLoginError('')
    setLoginOpen(true)
  }

  const closeLogin = (open: boolean) => {
    setLoginOpen(open)
    if (!open) {
      setLoginStep('email'); setLoginCode(''); setLoginError(''); setLoginBusy(false)
      setPendingPanel(false)
    }
  }

  const requestLogin = async () => {
    const email = loginEmail.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { setLoginError('Проверьте e-mail'); return }
    setLoginBusy(true); setLoginError('')
    try {
      const r = await fetch('/api/auth/request-code', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || String(r.status))
      localStorage.setItem('rv_last_email', email)
      setLoginEmail(email); setLoginCode(''); setLoginStep('code')
    } catch (e) { setLoginError(e instanceof Error ? e.message : 'Не удалось отправить код') }
    finally { setLoginBusy(false) }
  }

  const verifyLogin = async () => {
    if (!/^\d{6}$/.test(loginCode)) { setLoginError('Код — 6 цифр'); return }
    const openAfter = pendingPanel
    setLoginBusy(true); setLoginError('')
    try {
      const r = await fetch('/api/auth/verify', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: loginEmail, code: loginCode, consents: CONSENTS }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || String(r.status))
      goal(d.is_new ? 'signup' : 'login')
      localStorage.setItem('rv_last_email', loginEmail)
      await loadMe()
      void refreshTasks()
      setPendingPanel(false)
      setLoginOpen(false)
      if (openAfter) setPanelOpen(true)
    } catch (e) { setLoginError(e instanceof Error ? e.message : 'Не удалось войти') }
    finally { setLoginBusy(false) }
  }

  const yandexLogin = async () => {
    setLoginBusy(true); setLoginError('')
    try {
      const r = await fetch('/api/auth/yandex/start', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ consents: CONSENTS, redirect_to: location.pathname }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || String(r.status))
      window.location.href = d.url
    } catch (e) {
      setLoginError(e instanceof Error ? e.message : 'Не удалось войти через Яндекс')
      setLoginBusy(false)
    }
  }

  const telegramLogin = async (isNew: boolean) => {
    const openAfter = pendingPanel
    goal(isNew ? 'signup' : 'login')
    await loadMe()
    void refreshTasks()
    setPendingPanel(false)
    setLoginOpen(false)
    if (openAfter) setPanelOpen(true)
  }

  const openPanel = (place: GeneratorPlace = 'hero', styleKey?: string) => {
    goal('generator_open', styleKey ? { place, style_key: styleKey } : { place })
    setMenuOpen(false)
    setPanelOpen(true)
  }

  // «Примерить» из блока стилей: prefill уже в localStorage (ставит StylesSection),
  // поднимаем его в state и открываем генератор с местом и ключом стиля.
  const openStylesGenerator = (place: 'styles_rail', styleKey?: string) => {
    const style = localStorage.getItem('rv_prefill_style')
    if (style) setPrefillStyle(style)
    openPanel(place, styleKey)
  }

  return (
    <div id="top" className="min-h-dvh overflow-x-hidden bg-page text-foreground">
      <a href="#main" className="fixed left-4 top-4 z-50 -translate-y-24 bg-foreground px-4 py-2 text-sm text-background transition-transform focus-visible:translate-y-0">К содержанию</a>

      <header className="sticky top-0 z-40 border-b bg-page">
        <div className="page-shell flex min-h-16 items-center justify-between gap-4">
          <Logo href="#top" animated />
          <nav className="hidden items-center gap-8 text-sm lg:flex" aria-label="Основная навигация">
            {navItems.map(([label, href, id]) => <a key={id} className={`nav-link ${activeSection === id ? 'nav-link-active' : ''}`} href={href} aria-current={activeSection === id ? 'location' : undefined}>{label}</a>)}
          </nav>
          <div className="flex items-center gap-2">
            {me ? (
              <a href="/cabinet" className="hidden min-h-11 items-center gap-2 px-3 text-sm transition-opacity hover:opacity-50 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring sm:flex">
                Кабинет · {me.balance} кр. <KitIcon name="ur" className="size-4" />
              </a>
            ) : (
              <button type="button" onClick={openLogin} className="hidden min-h-11 items-center gap-2 px-3 text-sm transition-opacity hover:opacity-50 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring sm:flex">Войти <KitIcon name="ur" className="size-4" /></button>
            )}
            <button type="button" onClick={() => openPanel('hero')} className="k-btn k-btn--primary k-btn--s hidden sm:inline-flex">Попробовать <KitIcon name="ur" /></button>
            <button type="button" className="k-btn k-btn--s lg:hidden" aria-label={menuOpen ? 'Закрыть меню' : 'Открыть меню'} aria-expanded={menuOpen} onClick={() => setMenuOpen((value) => !value)}>
              {menuOpen ? <KitIcon name="x" /> : 'Меню'}
            </button>
          </div>
        </div>
        {menuOpen && (
          <nav className="page-shell grid border-t py-3 lg:hidden" aria-label="Мобильная навигация">
            {navItems.map(([label, href]) => (
              <a key={label} href={href} onClick={() => setMenuOpen(false)} className="flex min-h-12 items-center justify-between border-b text-sm last:border-0 hover:opacity-50 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring">{label}<KitIcon name="ur" className="size-4" /></a>
            ))}
            {me ? (
              <a href="/cabinet" className="flex min-h-12 items-center justify-between border-b text-sm hover:opacity-50">Кабинет · {me.balance} кр.<KitIcon name="ur" className="size-4" /></a>
            ) : (
              <button type="button" onClick={() => { setMenuOpen(false); openLogin() }} className="flex min-h-12 items-center justify-between border-b text-left text-sm hover:opacity-50">Войти<KitIcon name="ur" className="size-4" /></button>
            )}
            <button type="button" onClick={() => openPanel('hero')} className="k-btn k-btn--primary k-btn--block mt-3">Попробовать бесплатно</button>
          </nav>
        )}
      </header>

      <KitSheet open={loginOpen} onClose={() => closeLogin(false)} title={loginStep === 'email' ? 'Войдите или зарегистрируйтесь' : 'Код из письма'}>
        {loginStep === 'email' ? (
          <>
            <p className="k-hint" style={{ margin: 0 }}>Пришлём код на почту. Без паролей.</p>
            <div className="k-note"><KitIcon name="bolt" /><span><b>2 бесплатных дизайна</b> при регистрации</span></div>
            <button type="button" onClick={yandexLogin} disabled={loginBusy} className="k-btn k-btn--block k-btn--l">
              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-[#FC3F1D] text-sm font-bold text-white">Я</span>
              Войти через Яндекс
            </button>
            <VkLoginButton consents={CONSENTS} redirectTo={location.pathname} disabled={loginBusy} onError={setLoginError} />
            <TelegramLoginButton consents={CONSENTS} disabled={loginBusy} onSuccess={telegramLogin} onError={setLoginError} />
            <div className="flex items-center gap-3 text-xs uppercase tracking-widest text-muted-foreground"><span className="h-px flex-1 bg-border" />или по почте<span className="h-px flex-1 bg-border" /></div>
            <div>
              <label htmlFor="login-email" className="k-label">E-mail</label>
              <input id="login-email" type="email" autoComplete="email" autoFocus aria-label="E-mail для входа" placeholder="you@example.ru" value={loginEmail} onChange={(event) => setLoginEmail(event.target.value)} className="k-field" />
            </div>
            {loginError && <p className="k-er" role="alert"><KitIcon name="warn" className="mt-0.5" /><span>{loginError}</span></p>}
            <button type="button" disabled={loginBusy} onClick={requestLogin} className="k-btn k-btn--primary k-btn--l k-btn--block">{loginBusy ? 'Отправляем…' : 'Получить код для входа'}</button>
            <p className="text-center text-xs leading-5 text-muted-foreground">
              Продолжая, вы соглашаетесь на <a className="underline underline-offset-2" href={`${site}/privacy`}>обработку персональных данных</a>, включая <a className="underline underline-offset-2" href={`${site}/privacy#cross-border`}>трансграничную передачу</a>, и принимаете <a className="underline underline-offset-2" href={`${site}/offer`}>Условия использования</a> и <a className="underline underline-offset-2" href={`${site}/privacy`}>Политику конфиденциальности</a>.
            </p>
          </>
        ) : (
          <>
            <p className="k-hint" style={{ margin: 0 }}>Отправили на {loginEmail}</p>
            <div>
              <label htmlFor="login-code" className="k-label">Код</label>
              <input id="login-code" type="text" inputMode="numeric" maxLength={6} autoComplete="one-time-code" autoFocus value={loginCode} onChange={(event) => setLoginCode(event.target.value.replace(/\D/g, '').slice(0, 6))} className="k-field text-center font-mono text-xl tracking-[0.35em]" />
            </div>
            {loginError && <p className="k-er" role="alert"><KitIcon name="warn" className="mt-0.5" /><span>{loginError}</span></p>}
            <button type="button" disabled={loginBusy} onClick={verifyLogin} className="k-btn k-btn--primary k-btn--l k-btn--block">{loginBusy ? 'Проверяем…' : 'Войти'}</button>
            <div className="flex items-center justify-between gap-3 text-sm">
              <button type="button" className="underline underline-offset-4" onClick={() => { setLoginStep('email'); setLoginError('') }}>Изменить e-mail</button>
              <button type="button" className="underline underline-offset-4" onClick={requestLogin} disabled={loginBusy}>Отправить ещё раз</button>
            </div>
          </>
        )}
      </KitSheet>

      <main id="main">
        <section className="hero-scene" aria-labelledby="hero-title">
          <img src="/images/hero-editorial.webp" alt="Светлая гостиная с дубовой мебелью, льняным диваном и мягким естественным светом" className="hero-backdrop" fetchPriority="high" />
          <div className="hero-shade" aria-hidden="true" />
          <div className="hero-grid-lines" aria-hidden="true" />
          <HeroBlueprint />

          <div className="page-shell hero-content">
            <div className="hero-enter hero-delay-1 flex items-center justify-between gap-4 border-t border-background/35 pt-3 font-mono text-xs uppercase tracking-widest text-background/80">
              <span>[ 01 ] / AI INTERIOR STUDIO</span>
              <span className="hidden sm:block">Фото → дизайн → план ремонта</span>
            </div>

            <div className="mt-auto pt-16 sm:pt-24">
              <h1 id="hero-title" className="display-title hero-title hero-enter hero-delay-2">
                <span className="block">Примерьте ремонт</span>
                <span className="block text-primary">до покупок</span>
              </h1>

              <div className="hero-enter hero-delay-3 mt-8 grid gap-8 border-t border-background/35 pt-6 lg:grid-cols-12 lg:items-start">
                <p className="max-w-xl text-lg font-light leading-7 text-background sm:text-xl lg:col-span-5">
                  По вашему фото — дизайн комнаты с сохранением планировки и разбор: палитра RAL, розетки, что изменить. <strong className="font-medium text-primary">Сначала увидьте результат, потом тратьте деньги.</strong>
                </p>
                <div className="lg:col-span-7 lg:pl-8">
                  <div className="flex flex-col gap-4 sm:flex-row">
                    <button type="button" onClick={() => openPanel('hero')} className="k-btn k-btn--primary k-btn--l k-btn--on-dark button-shift flex-1">
                      <span className="sr-only">Создать мой дизайн</span><ShiftLabel>Создать мой дизайн</ShiftLabel><KitIcon name="ur" className="size-5" />
                    </button>
                    <a href="#how" className="k-btn k-btn--l k-btn--on-dark button-shift flex-1">
                      <span className="sr-only">Как это работает</span><ShiftLabel>Как это работает</ShiftLabel><KitIcon name="r" className="size-5" />
                    </a>
                  </div>
                  <p className="mt-5 flex flex-wrap gap-x-6 gap-y-2 font-mono text-xs uppercase tracking-wider text-background/80">
                    <span>2 дизайна — 0 ₽</span><span>Без подписки</span><span>1–4 минуты</span>
                  </p>
                  <p className="mt-3 flex flex-wrap gap-x-6 gap-y-2 font-mono text-xs uppercase tracking-wider text-background/90">
                    <span className="text-primary">10 дизайнов + 30 редактирований — 399 ₽</span><span>3 бесплатных редактирования в каждом дизайне</span>
                  </p>
                </div>
              </div>
            </div>

            <div className="hero-enter hero-delay-4 mt-8 flex items-end justify-between gap-4 border-t border-background/35 pt-3 font-mono text-xs uppercase tracking-widest text-background/70">
              <span>Гостиная / тёплый минимализм</span>
              <span className="hidden items-center gap-2 sm:flex">Ваш интерьер начинается здесь <KitIcon name="r" className="hero-caption-arrow size-4" /></span>
            </div>
          </div>
        </section>

        {referralInvited && !me && (
          <section className="border-b border-foreground/15 bg-secondary" aria-label="Приглашение по ссылке">
            <div className="page-shell flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="min-w-0 text-sm leading-6"><span className="font-medium">Вас пригласили в Ремонтвижн.</span> Начните с бесплатных дизайнов — пригласивший получит 2 кредита после вашей первой покупки.</p>
              <button type="button" onClick={() => openPanel('hero')} className="k-btn k-btn--primary k-btn--s shrink-0">Создать дизайн</button>
            </div>
          </section>
        )}

        <section className="mt-8 bg-foreground text-background" aria-label="Главные преимущества">
          <div className="page-shell grid md:grid-cols-3">
            {[
              ['[ 01 ]', 'Дизайн по фото', 'Загрузите снимок — получите визуализацию в выбранном стиле, с сохранением планировки вашей комнаты.'],
              ['[ 02 ]', 'Класс материалов', 'Старт, комфорт, премиум или ателье — выберите уровень, и сервис подстроит интерьер под него.'],
              ['[ 03 ]', 'Без подписки', 'Начните с двух бесплатных кредитов. Дальше платите только за нужные кредиты.'],
            ].map(([index, title, text]) => (
              <div key={index} className="border-b border-background/20 py-8 md:border-b-0 md:border-r md:px-8 md:py-10 md:first:pl-0 md:last:border-r-0 md:last:pr-0">
                <span className="font-mono text-xs text-primary">{index}</span>
                <h2 className="mt-6 text-xl font-light uppercase tracking-wide">{title}</h2>
                <p className="mt-3 max-w-sm text-sm leading-6 text-background/65">{text}</p>
              </div>
            ))}
          </div>
        </section>

        <GallerySection onOpenGenerator={() => openPanel('gallery')} />

        <StylesSection onOpenGenerator={openStylesGenerator} />

        <section id="upload" className="scroll-mt-20 border-y bg-card" aria-labelledby="upload-title">
          <div className="page-shell grid lg:grid-cols-12">
            <div className="border-b py-12 lg:col-span-5 lg:border-b-0 lg:border-r lg:py-16 lg:pr-12">
              <SectionMarker index="04">Генератор</SectionMarker>
              <h2 id="upload-title" className="display-title mt-8 text-4xl sm:text-5xl">Четыре шага<br />до результата</h2>
              <p className="mt-6 max-w-md text-base leading-7 text-muted-foreground">Фото комнаты, пресет стиля или ваш референс, редактирование текстом — а в финале разбор: цвета RAL, разметка розеток и подсказки, что изменить.</p>
              <ol className="mt-8 space-y-3 border-t pt-6 text-sm">
                {['Загрузите фото комнаты', 'Выберите пресет стиля или референс', 'Правьте результат текстом', 'Получите разбор: RAL, розетки и подсказки'].map((item, index) => (
                  <li key={item} className="flex gap-3"><span className="font-mono text-xs text-primary-text">0{index + 1}</span>{item}</li>
                ))}
              </ol>
              <button type="button" onClick={() => openPanel('upload')} className="k-btn k-btn--primary k-btn--l button-shift mt-8">
                <span className="sr-only">Открыть генератор</span><ShiftLabel>Открыть генератор</ShiftLabel><KitIcon name="ur" className="size-5" />
              </button>
              <p className="mt-4 text-xs text-muted-foreground">2 кредита бесплатно после регистрации · без подписки</p>
            </div>
            <div className="relative min-h-80 overflow-hidden bg-foreground lg:col-span-7 lg:min-h-full">
              <img src="/images/living-after.webp" alt="Готовая гостиная в современной классике — результат редизайна" className="absolute inset-0 h-full w-full object-cover" loading="lazy" decoding="async" />
              <div className="absolute inset-0 bg-foreground/35" aria-hidden="true" />
              <button type="button" onClick={() => openPanel('upload')} className="k-btn k-btn--primary k-btn--l k-btn--on-dark absolute inset-x-6 bottom-6 sm:inset-x-auto sm:bottom-10 sm:left-1/2 sm:w-80 sm:-translate-x-1/2">
                Собрать мой дизайн <KitIcon name="ur" className="size-5" />
              </button>
            </div>
          </div>
        </section>

        <section id="result" className="scroll-mt-20 py-16 lg:py-24" aria-labelledby="result-title">
          <div className="page-shell">
            <SectionMarker index="05">Не только картинка</SectionMarker>
            <div className="mt-6 grid gap-8 lg:grid-cols-12">
              <div className="lg:col-span-5">
                <h2 id="result-title" className="display-title section-title">От идеи<br />к решению</h2>
                <p className="mt-6 max-w-md text-base leading-7 text-muted-foreground">После рендера сервис разбирает результат: покажет палитру в RAL, отметит розетки и подскажет, что изменить, — чтобы вы пришли к дизайнеру или бригаде уже с готовым направлением.</p>
                <div className="mt-8 divide-y border-y">
                  {['Палитра отделки в RAL', 'Розетки и выключатели', 'Подсказки, что изменить'].map((item, index) => <div key={item} className="flex items-center gap-4 py-4 text-sm"><span className="font-mono text-xs text-primary-text">0{index + 1}</span>{item}</div>)}
                </div>
              </div>
              <div className="lg:col-span-7">
                <div className="bg-foreground p-6 text-background sm:p-8">
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-background/20 pb-6">
                    <div><p className="font-mono text-xs uppercase tracking-widest text-background/60">Пример разбора</p><h3 className="mt-2 text-xl font-light uppercase">Спальня / пример</h3></div>
                    <span className="border border-background/25 px-3 py-2 font-mono text-xs">разбор</span>
                  </div>
                  <p className="mt-4 border border-primary-text px-3 py-2 font-mono text-xs uppercase tracking-widest text-primary">Демонстрационный пример · не оферта</p>
                  <div className="divide-y divide-background/15">
                    {[
                      ['Палитра отделки', 'RAL 9010 · белый тёплый'],
                      ['Стены', 'краска, матовое покрытие'],
                      ['Розетки', '2 у изголовья, 1 у окна'],
                      ['Что изменить', 'убрать ковёр, добавить свет над кроватью'],
                    ].map(([label, text]) => <div key={label} className="grid gap-x-4 gap-y-1 py-4 text-sm"><span>{label}</span><span className="text-xs text-background/55">{text}</span></div>)}
                  </div>
                </div>
                <p className="mt-3 text-xs leading-5 text-muted-foreground">Состав и детали — демонстрационный пример разбора, не оферта и не проект.</p>
              </div>
            </div>
            <figure className="mt-12">
              <div className="material-image overflow-hidden bg-muted">
                <img src="/images/materials-editorial.webp" alt="Материалы для интерьера: дуб, травертин, лён, керамика и тёплые оттенки краски" className="h-full w-full object-cover" loading="lazy" decoding="async" />
              </div>
              <figcaption className="mt-3 flex items-center justify-between gap-4 font-mono text-xs uppercase tracking-widest text-muted-foreground"><span>Материалы / палитра</span><span>Реальные текстуры</span></figcaption>
            </figure>
          </div>
        </section>

        <section id="how" className="scroll-mt-20 border-y bg-foreground text-background" aria-labelledby="how-title">
          <div className="page-shell grid lg:grid-cols-12">
            <div className="py-12 lg:col-span-5 lg:py-16 lg:pr-12">
              <p className="font-mono text-xs uppercase tracking-widest text-background/60">[ 06 ] / Процесс</p>
              <h2 id="how-title" className="display-title mt-8 text-4xl sm:text-5xl">От фото<br />до решения</h2>
              <p className="mt-6 max-w-sm text-sm leading-6 text-background/60">Без установки программ и освоения 3D-редактора. Всё происходит в браузере.</p>
            </div>
            <div className="lg:col-span-7 lg:pl-12">
              {[
                ['Сфотографируйте комнату', 'Подойдёт чёткий кадр при дневном свете. Загрузите JPG, PNG, WebP или HEIC до 15 МБ.'],
                ['Выберите стиль и палитру', 'Задайте направление интерьера, цветовую схему или загрузите свой референс.'],
                ['Получите дизайн и редактируйте текстом', 'Каждая версия сохраняется в истории — можно вернуться к любой.'],
                ['Получите разбор', 'Палитра RAL, розетки и подсказки, что изменить, — по вашему готовому дизайну.'],
              ].map(([title, text], index) => <div key={title} className="step-row grid gap-4 border-t border-background/20 py-6"><span className="font-mono text-xs text-primary">0{index + 1}</span><div><h3 className="text-lg font-light uppercase tracking-wide">{title}</h3><p className="mt-2 max-w-xl text-sm leading-6 text-background/60">{text}</p></div></div>)}
            </div>
          </div>
        </section>

        <section id="prices" className="scroll-mt-20 py-16 lg:py-24" aria-labelledby="prices-title">
          <div className="page-shell">
            <SectionMarker index="07">Прозрачная оплата</SectionMarker>
            <div className="mt-6 grid gap-8 md:grid-cols-12 md:items-end">
              <h2 id="prices-title" className="display-title section-title md:col-span-8">Без подписки.<br />Без сюрпризов.</h2>
              <p className="max-w-sm text-sm leading-6 text-muted-foreground md:col-span-4">Одна комната целиком — от 399 ₽. Каждый дизайн включает 3 бесплатных редактирования. Покупайте только то, что нужно сейчас.</p>
            </div>
            <div className="mt-12 grid gap-4 md:grid-cols-3">
              {packs.map((pack, index) => {
                const unit = 'дизайнов'
                const price = new Intl.NumberFormat('ru-RU').format(pack.price_kopecks / 100) + ' ₽'
                const isTarget = pack.id === 'flat'
                return <div key={pack.id} className={`k-pl${isTarget ? ' on' : ''}`}><div className="flex items-start justify-between gap-4"><span className="display-title text-6xl">{String(pack.credits).padStart(2, '0')}</span><span className="k-caption">{unit}</span></div><p className="mt-6 text-2xl font-light">{price}</p><p className="mt-1 text-sm text-muted-foreground">{pack.title}</p>{isTarget && <p className="k-badge k-badge--hot mt-1 self-start">Выгодно</p>}{index === 0 && <p className="mt-2 text-xs text-primary-text">До этого — 2 дизайна бесплатно</p>}</div>
              })}
            </div>
            <div className="mt-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-col gap-3 sm:flex-row">
                <button type="button" onClick={() => openPanel('prices')} className="k-btn k-btn--primary">Начать бесплатно <KitIcon name="ur" /></button>
                <a href="/styles" className="k-btn">Библиотека стилей <KitIcon name="ur" /></a>
                <a href="/cabinet#credits" className="k-btn">Купить кредиты <KitIcon name="ur" /></a>
              </div>
              <a href={`${site}/prices`} className="inline-flex min-h-11 items-center gap-2 text-sm underline decoration-border underline-offset-4 hover:decoration-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring">Все условия и цены <KitIcon name="ur" /></a>
            </div>
          </div>
        </section>

        <section id="limits" className="scroll-mt-20 border-t py-16 lg:py-24" aria-labelledby="limits-title">
          <div className="page-shell grid gap-8 lg:grid-cols-12">
            <div className="lg:col-span-4">
              <SectionMarker index="08">Ограничения</SectionMarker>
              <h2 id="limits-title" className="display-title mt-6 text-4xl sm:text-5xl">Что это<br />и чего здесь нет</h2>
            </div>
            <div className="lg:col-span-8">
              <ul className="grid gap-3">
                {[
                  ['Это AI-визуализация, а не дизайн-проект', 'Мы не заменяем дизайнера и не выпускаем чертежи. Это черновик направления, с которым можно идти к дизайнеру или бригаде.'],
                  ['Планировка сохраняется, детали — нет', 'Окна, двери и пропорции остаются на месте. Мебель, свет и декор могут отличаться от кадра — проверяйте размеры.'],
                  ['Сервис не подбирает материалы и не считает стоимость', 'Это визуализация и разбор: палитра RAL, розетки и подсказки. Размеры и материалы проверяйте у специалистов перед началом работ.'],
                  ['При технической ошибке кредит возвращается', 'Если дизайн не создался, списанный кредит возвращается автоматически.'],
                ].map(([title, text]) => (
                  <li key={title} className="border bg-card p-4">
                    <p className="text-sm font-medium">{title}</p>
                    <p className="mt-2 text-sm leading-6 text-muted-foreground">{text}</p>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section id="faq" className="scroll-mt-20 border-t bg-card" aria-labelledby="faq-title">
          <div className="page-shell grid gap-10 py-16 lg:grid-cols-12 lg:py-24">
            <div className="lg:col-span-4"><SectionMarker index="09">Вопросы</SectionMarker><h2 id="faq-title" className="display-title mt-6 text-4xl sm:text-5xl">Перед<br />началом</h2><p className="mt-6 text-sm leading-6 text-muted-foreground">Остался вопрос?<br /><a className="mt-2 inline-block text-foreground underline decoration-border underline-offset-4" href="mailto:support@remontvision.ru">support@remontvision.ru</a></p></div>
            <div className="border-t border-foreground/20 lg:col-span-8">
              {faq.map((item, index) => (
                <details key={item.q} className="group border-b border-foreground/20" open={index === 0}>
                  <summary className="flex min-h-16 cursor-pointer list-none items-center justify-between gap-4 py-5 text-lg font-light [&::-webkit-details-marker]:hidden">
                    {item.q}<KitIcon name="cd" className="size-5 shrink-0 transition-transform group-open:rotate-180" />
                  </summary>
                  <p className="max-w-2xl pb-6 text-sm leading-6 text-muted-foreground">{item.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="bg-primary text-primary-foreground" aria-labelledby="final-cta-title">
          <div className="mx-auto grid max-w-screen-2xl lg:grid-cols-12">
            <div className="px-4 py-12 sm:px-6 lg:col-span-8 lg:px-8 lg:py-16">
              <div className="flex items-center justify-between gap-4 border-t border-foreground/30 pt-3 font-mono text-xs uppercase tracking-widest"><span>Ваш интерьер начинается с фото</span><KitIcon name="ur" /></div>
              <h2 id="final-cta-title" className="display-title section-title mt-8">Посмотрите,<br />что возможно</h2>
              <div className="mt-8 flex flex-col gap-6 border-t border-foreground/30 pt-6 sm:flex-row sm:items-center sm:justify-between">
                <p className="max-w-lg text-sm leading-6">Два дизайна бесплатно после регистрации — каждый с тремя бесплатными редактированиями. Дизайн и разбор — палитра RAL, розетки и подсказки — в одном результате.</p>
                <button type="button" onClick={() => openPanel('final')} className="k-btn k-btn--primary k-btn--l k-btn--on-orange button-shift"><span className="sr-only">Загрузить комнату</span><ShiftLabel>Загрузить комнату</ShiftLabel><KitIcon name="r" /></button>
              </div>
            </div>
            <div className="relative min-h-80 overflow-hidden lg:col-span-4 lg:min-h-full">
              <img src="/images/bedroom-editorial.webp" alt="Спокойная спальня в тёплых натуральных оттенках с льняным постельным бельём" className="absolute inset-0 h-full w-full object-cover" loading="lazy" decoding="async" />
              <span className="absolute bottom-4 left-4 bg-background px-3 py-2 font-mono text-xs uppercase tracking-widest text-foreground">Спальня / вдохновение</span>
            </div>
          </div>
        </section>
      </main>

      <footer className="page-shell py-8">
        <div className="grid gap-8 border-t pt-8 md:grid-cols-12">
          <div className="md:col-span-5"><Logo href="#top" /><p className="mt-4 max-w-md text-xs leading-5 text-muted-foreground"><a href="/contacts" className="underline underline-offset-2">Реквизиты</a></p></div>
          <nav className="flex flex-wrap content-start gap-x-6 gap-y-3 text-xs text-muted-foreground md:col-span-7 md:justify-end" aria-label="Навигация по сайту">
            <a className="footer-link" href="/styles">Стили интерьера</a><a className="footer-link" href="/articles">Статьи</a><a className="footer-link" href="/gallery">Галерея</a><a className="footer-link" href={`${site}/prices`}>Услуги и цены</a><a className="footer-link" href={`${site}/offer`}>Оферта</a><a className="footer-link" href={`${site}/delivery`}>Получение</a><a className="footer-link" href={`${site}/contacts`}>Контакты</a><a className="footer-link" href={`${site}/privacy`}>Конфиденциальность</a>
          </nav>
        </div>
      </footer>

      <GenerationPanel
        open={panelOpen}
        initialRoomId={panelRoomId}
        initialStyle={prefillStyle}
        onClose={() => { setPanelOpen(false); setPanelRoomId(''); setPrefillStyle('') }}
        onRequireLogin={() => { setPendingPanel(true); openLogin() }}
        onRefreshUser={loadMe}
        isAuthed={Boolean(me)}
      />
    </div>
  )
}

function HeroBlueprint() {
  return (
    <svg className="hero-blueprint" viewBox="0 0 560 400" fill="none" aria-hidden="true">
      <g className="hero-blueprint-room" stroke="currentColor" strokeWidth="1.2" vectorEffect="non-scaling-stroke">
        <path d="M72 306V126L264 48L488 132V306H72Z" />
        <path d="M264 48V226M72 126L264 226L488 132M264 226V306" />
        <path d="M110 270V186L176 160V240L110 270ZM342 264V190L430 162V238L342 264Z" />
        <path d="M308 306V250L402 224L450 242V306M308 250L350 272L450 242M350 272V306" />
        <path d="M42 334H516M42 324V344M516 324V344M42 334L58 328M42 334L58 340M516 334L500 328M516 334L500 340" />
        <path d="M42 126H22V306H42M16 126H28M16 306H28" />
        <circle cx="264" cy="226" r="5" />
        <circle cx="72" cy="306" r="3" />
        <circle cx="488" cy="306" r="3" />
      </g>
      <g className="hero-blueprint-accent" stroke="currentColor" strokeWidth="2">
        <path d="M176 160L264 126L342 154" />
        <path d="M238 346H290" />
      </g>
      <g className="hero-blueprint-labels" fill="currentColor">
        <text x="248" y="366">4 200 MM</text>
        <text x="4" y="222" transform="rotate(-90 4 222)">2 800 MM</text>
        <text x="300" y="116">01 / ПЛАН КОМНАТЫ</text>
      </g>
      <g className="hero-blueprint-compass" stroke="currentColor" strokeWidth="1.2">
        <circle cx="488" cy="62" r="28" />
        <path d="M488 26V98M452 62H524M488 38L496 62L488 86L480 62L488 38Z" />
        <circle cx="488" cy="62" r="3" fill="currentColor" />
      </g>
    </svg>
  )
}
