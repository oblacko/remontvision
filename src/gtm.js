// Google Tag Manager (GTM-N9MXD3RX) — общий сниппет для SSR-страниц
// (/styles, /gallery, /prompts, /articles). Эти страницы всегда публичные,
// админка — SPA-маршрут /admin, поэтому здесь без гарда.
// В SPA (web/index.html) тот же код вставлен с проверкой location.pathname.
export const GTM_ID = 'GTM-N9MXD3RX';

export const GTM_SNIPPET = `<!-- Google Tag Manager -->
<script async src="https://www.googletagmanager.com/gtm.js?id=${GTM_ID}"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());
</script>
<!-- /Google Tag Manager -->`;
