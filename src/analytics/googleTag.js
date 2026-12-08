export function initGoogleTag() {
  const gtmId = process.env.REACT_APP_GTM_ID;
  if (!gtmId || typeof document === 'undefined') {
    return;
  }

  if (document.querySelector('script[data-gtm-id="' + gtmId + '"]')) {
    return;
  }

  window.dataLayer = window.dataLayer || [];
  window.gtag = function gtag() {
    window.dataLayer.push(arguments);
  };
  window.gtag('js', new Date());
  window.gtag('config', gtmId);

  const script = document.createElement('script');
  script.async = true;
  script.src = 'https://www.googletagmanager.com/gtm.js?id=' + encodeURIComponent(gtmId);
  script.setAttribute('data-gtm-id', gtmId);
  document.head.appendChild(script);
}

export function trackGoogleTagPageView(path) {
  const gtmId = process.env.REACT_APP_GTM_ID;
  if (!gtmId || typeof window === 'undefined') {
    return;
  }
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push({
    event: 'page_view',
    page_path: path,
  });
}
