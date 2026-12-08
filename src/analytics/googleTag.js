function ensureGtagSetup() {
  if (typeof window === 'undefined') {
    return;
  }
  window.dataLayer = window.dataLayer || [];
  if (typeof window.gtag !== 'function') {
    window.gtag = function gtag() {
      window.dataLayer.push(arguments);
    };
  }
}

function injectScriptOnce(idAttr, attrValue, src) {
  if (typeof document === 'undefined') {
    return;
  }
  if (document.querySelector('script[' + idAttr + '="' + attrValue + '"]')) {
    return;
  }
  const script = document.createElement('script');
  script.async = true;
  script.src = src;
  script.setAttribute(idAttr, attrValue);
  document.head.appendChild(script);
}

function getTagIds() {
  const rawGtmId = process.env.REACT_APP_GTM_ID || '';
  const rawGaId =
    process.env.REACT_APP_GA_MEASUREMENT_ID ||
    process.env.REACT_APP_MEASUREMENT_ID ||
    '';

  let gtmId = '';
  let gaMeasurementId = rawGaId;

  if (rawGtmId) {
    if (rawGtmId.indexOf('G-') === 0 && !gaMeasurementId) {
      gaMeasurementId = rawGtmId;
    } else {
      gtmId = rawGtmId;
    }
  }

  return {
    gtmId: gtmId,
    gaMeasurementId: gaMeasurementId,
  };
}

export function initGoogleTag() {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }

  const ids = getTagIds();
  if (!ids.gtmId && !ids.gaMeasurementId) {
    return;
  }

  ensureGtagSetup();
  window.gtag('js', new Date());

  if (ids.gaMeasurementId) {
    window.gtag('config', ids.gaMeasurementId, {
      send_page_view: false,
    });
    injectScriptOnce(
      'data-ga-id',
      ids.gaMeasurementId,
      'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(ids.gaMeasurementId)
    );
  }

  if (ids.gtmId) {
    window.dataLayer.push({
      'gtm.start': new Date().getTime(),
      event: 'gtm.js',
    });
    window.gtag('config', ids.gtmId);
    injectScriptOnce(
      'data-gtm-id',
      ids.gtmId,
      'https://www.googletagmanager.com/gtm.js?id=' + encodeURIComponent(ids.gtmId)
    );
  }
}

export function setGoogleAnalyticsUser(context) {
  const ids = getTagIds();
  if ((!ids.gtmId && !ids.gaMeasurementId) || typeof window === 'undefined') {
    return;
  }

  ensureGtagSetup();
  const isAuthenticated = Boolean(context && context.isAuthenticated);
  const user = (context && context.user) || null;
  const visitorId = (context && context.visitorId) || null;
  const userId = isAuthenticated && user && user.sub ? user.sub : null;

  if (ids.gaMeasurementId) {
    window.gtag('set', 'user_properties', {
      visitor_id: visitorId,
      user_type: isAuthenticated ? 'authenticated' : 'guest',
    });
    if (userId) {
      window.gtag('config', ids.gaMeasurementId, {
        user_id: userId,
        send_page_view: false,
      });
    }
  }

  window.dataLayer.push({
    event: 'user_context',
    visitor_id: visitorId,
    user_type: isAuthenticated ? 'authenticated' : 'guest',
    user_id: userId,
  });
}

export function trackGoogleTagPageView(path) {
  const ids = getTagIds();
  if ((!ids.gtmId && !ids.gaMeasurementId) || typeof window === 'undefined') {
    return;
  }

  ensureGtagSetup();
  const pageTitle = typeof document !== 'undefined' ? document.title : '';
  const pageLocation = window.location ? window.location.href : path;

  if (ids.gaMeasurementId) {
    window.gtag('event', 'page_view', {
      page_path: path,
      page_location: pageLocation,
      page_title: pageTitle,
    });
  }

  if (ids.gtmId) {
    window.dataLayer.push({
      event: 'page_view',
      page_path: path,
      page_location: pageLocation,
      page_title: pageTitle,
    });
  }
}

export function trackGoogleAnalyticsEvent(eventName, params) {
  const ids = getTagIds();
  if ((!ids.gtmId && !ids.gaMeasurementId) || typeof window === 'undefined') {
    return;
  }

  ensureGtagSetup();
  const eventParams = params || {};

  if (ids.gaMeasurementId) {
    window.gtag('event', eventName, eventParams);
  }

  if (ids.gtmId) {
    window.dataLayer.push(
      Object.assign({ event: eventName }, eventParams)
    );
  }
}
