const VISITOR_STORAGE_KEY = 'odu_visitor_id';
const VISITOR_COOKIE_NAME = 'odu_visitor_id';
const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365 * 2; // 2 years

function generateUuidV4() {
  if (typeof window !== 'undefined' && window.crypto) {
    if (typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    if (typeof window.crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      window.crypto.getRandomValues(bytes);
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.prototype.map
        .call(bytes, function (b) {
          return ('00' + b.toString(16)).slice(-2);
        })
        .join('');
      return (
        hex.slice(0, 8) +
        '-' +
        hex.slice(8, 12) +
        '-' +
        hex.slice(12, 16) +
        '-' +
        hex.slice(16, 20) +
        '-' +
        hex.slice(20)
      );
    }
  }

  return 'vis-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

function readCookie(name) {
  if (typeof document === 'undefined') {
    return null;
  }
  const parts = document.cookie ? document.cookie.split('; ') : [];
  for (let i = 0; i < parts.length; i += 1) {
    const eqIdx = parts[i].indexOf('=');
    if (eqIdx > -1) {
      const key = decodeURIComponent(parts[i].slice(0, eqIdx));
      if (key === name) {
        return decodeURIComponent(parts[i].slice(eqIdx + 1));
      }
    }
  }
  return null;
}

function writeCookie(name, value, maxAgeSeconds) {
  if (typeof document === 'undefined') {
    return;
  }
  document.cookie =
    encodeURIComponent(name) +
    '=' +
    encodeURIComponent(value) +
    '; path=/; max-age=' +
    maxAgeSeconds +
    '; SameSite=Lax';
}

export function getOrCreateVisitorId() {
  let visitorId = null;

  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      visitorId = window.localStorage.getItem(VISITOR_STORAGE_KEY);
    }
  } catch (err) {
    visitorId = null;
  }

  if (!visitorId) {
    visitorId = readCookie(VISITOR_COOKIE_NAME);
  }

  if (!visitorId) {
    visitorId = generateUuidV4();
  }

  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(VISITOR_STORAGE_KEY, visitorId);
    }
  } catch (err) {
    // Ignore storage quota or private mode restrictions
  }

  writeCookie(VISITOR_COOKIE_NAME, visitorId, COOKIE_MAX_AGE_SECONDS);
  return visitorId;
}

export function getOrCreateSessionId() {
  const SESSION_KEY = 'odu_session_id';
  let sessionId = null;

  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      sessionId = window.sessionStorage.getItem(SESSION_KEY);
      if (!sessionId) {
        sessionId = 'sess-' + generateUuidV4();
        window.sessionStorage.setItem(SESSION_KEY, sessionId);
      }
      return sessionId;
    }
  } catch (err) {
    // Fallback if sessionStorage is unavailable
  }

  return 'sess-' + generateUuidV4();
}
