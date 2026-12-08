import { getOrCreateSessionId, getOrCreateVisitorId } from './visitorId';
import { trackGoogleAnalyticsEvent } from './googleTag';

const QUEUE_STORAGE_KEY = 'odu_analytics_queue';
const DEFAULT_ENDPOINT =
  process.env.REACT_APP_ANALYTICS_ENDPOINT || 'http://localhost:4000/api/analytics/events';
const MAX_BATCH_SIZE = 10;
const FLUSH_INTERVAL_MS = 10000;
const INPUT_DEBOUNCE_MS = 400;
const SCROLL_MILESTONES = [25, 50, 75, 100];
const SENSITIVE_FIELD_RE = /pass|pwd|secret|token|card|cvv|cvc|ssn|pin/i;

function isSensitiveElement(el) {
  if (!el) {
    return false;
  }
  const type = (el.type || '').toLowerCase();
  if (type === 'password' || type === 'hidden') {
    return true;
  }
  const descriptor = [el.name || '', el.id || '', el.getAttribute('autocomplete') || ''].join(' ');
  return SENSITIVE_FIELD_RE.test(descriptor);
}

function getElementMetadata(el) {
  if (!el || !el.tagName) {
    return {};
  }
  const tag = el.tagName.toLowerCase();
  const rawText = (el.innerText || el.textContent || el.value || '').trim().replace(/\s+/g, ' ');
  const label = isSensitiveElement(el) ? '[REDACTED]' : rawText.slice(0, 80);

  return {
    tag: tag,
    id: el.id || null,
    name: el.name || null,
    className: typeof el.className === 'string' ? el.className.trim().slice(0, 100) : null,
    href: el.getAttribute('href') || null,
    role: el.getAttribute('role') || null,
    trackId: el.getAttribute('data-track') || null,
    label: label || null,
  };
}

function findInteractiveTarget(target) {
  let node = target;
  while (node && node !== document.body && node !== document.documentElement) {
    if (node.tagName) {
      const tag = node.tagName.toLowerCase();
      if (
        tag === 'a' ||
        tag === 'button' ||
        tag === 'input' ||
        tag === 'select' ||
        tag === 'textarea' ||
        node.getAttribute('role') === 'button' ||
        node.getAttribute('data-track') ||
        (typeof node.className === 'string' &&
          (node.className.indexOf('nav-link') !== -1 ||
            node.className.indexOf('item') !== -1)) ||
        node.id === 'add-icon'
      ) {
        return node;
      }
    }
    node = node.parentNode;
  }
  return target && target.tagName ? target : null;
}

class ActivityTracker {
  constructor() {
    this.endpoint = DEFAULT_ENDPOINT;
    this.visitorId = getOrCreateVisitorId();
    this.sessionId = getOrCreateSessionId();
    this.userContext = {
      userType: 'guest',
      userId: null,
      email: null,
      name: null,
    };

    this.queue = this.loadPersistedQueue();
    this.flushTimer = null;
    this.isFlushing = false;
    this.isAttached = false;

    this.currentPage = null;
    this.pageEnteredAt = null;
    this.activeSegmentStart = null;
    this.accumulatedActiveMs = 0;
    this.scrollMilestonesHit = {};
    this.inputTimers = {};

    this.handleClick = this.handleClick.bind(this);
    this.handleKeyDown = this.handleKeyDown.bind(this);
    this.handleInputEvent = this.handleInputEvent.bind(this);
    this.handleChangeEvent = this.handleChangeEvent.bind(this);
    this.handleScroll = this.handleScroll.bind(this);
    this.handleVisibilityChange = this.handleVisibilityChange.bind(this);
    this.handlePageUnload = this.handlePageUnload.bind(this);
  }

  loadPersistedQueue() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(QUEUE_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            return parsed.slice(-100);
          }
        }
      }
    } catch (err) {
      // Ignore corrupt storage
    }
    return [];
  }

  persistQueue() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        if (this.queue.length === 0) {
          window.localStorage.removeItem(QUEUE_STORAGE_KEY);
        } else {
          window.localStorage.setItem(
            QUEUE_STORAGE_KEY,
            JSON.stringify(this.queue.slice(-100))
          );
        }
      }
    } catch (err) {
      // Ignore quota errors
    }
  }

  setUserContext(authState) {
    const isAuthenticated = Boolean(authState && authState.isAuthenticated);
    const user = (authState && authState.user) || null;
    const nextUserId = isAuthenticated && user && user.sub ? user.sub : null;
    const prevUserId = this.userContext.userId;

    this.userContext = {
      userType: isAuthenticated ? 'authenticated' : 'guest',
      userId: nextUserId,
      email: isAuthenticated && user && user.email ? user.email : null,
      name: isAuthenticated && user && user.name ? user.name : null,
    };

    if (nextUserId && nextUserId !== prevUserId) {
      this.track('identity_linked', {
        previousUserType: prevUserId ? 'authenticated' : 'guest',
        authUserId: nextUserId,
      });
    }
  }

  track(eventType, payload) {
    const event = {
      eventId:
        'evt-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      eventType: eventType,
      timestamp: new Date().toISOString(),
      visitorId: this.visitorId,
      sessionId: this.sessionId,
      user: {
        userType: this.userContext.userType,
        userId: this.userContext.userId,
        email: this.userContext.email,
        name: this.userContext.name,
      },
      page: {
        path:
          this.currentPage ||
          (typeof window !== 'undefined' ? window.location.pathname + window.location.search : '/'),
        title: typeof document !== 'undefined' ? document.title : '',
        referrer: typeof document !== 'undefined' ? document.referrer || null : null,
      },
      payload: payload || {},
    };

    this.queue.push(event);
    this.persistQueue();

    if (eventType === 'interaction_click') {
      const target = (payload && payload.target) || {};
      trackGoogleAnalyticsEvent('ui_interaction', {
        element_tag: target.tag || null,
        element_id: target.id || null,
        element_label: target.label || null,
        page_path: event.page.path,
        visitor_id: this.visitorId,
        user_type: this.userContext.userType,
      });
    } else if (eventType === 'page_dwell') {
      trackGoogleAnalyticsEvent('page_dwell', {
        page_path: event.page.path,
        active_dwell_ms: payload && payload.activeDwellMs,
        total_time_ms: payload && payload.totalTimeMs,
        max_scroll_depth_pct: payload && payload.maxScrollDepthPct,
        visitor_id: this.visitorId,
        user_type: this.userContext.userType,
      });
    }

    if (this.queue.length >= MAX_BATCH_SIZE) {
      this.flush(false);
    }

    return event;
  }

  startPageTracking(path) {
    const now = Date.now();

    if (this.currentPage !== null && this.currentPage !== path) {
      this.recordDwellTime('route_change');
    }

    this.currentPage = path;
    this.pageEnteredAt = now;
    this.accumulatedActiveMs = 0;
    this.activeSegmentStart =
      typeof document !== 'undefined' && document.visibilityState === 'hidden' ? null : now;
    this.scrollMilestonesHit = {};

    this.track('page_view', {
      path: path,
      viewport:
        typeof window !== 'undefined'
          ? { width: window.innerWidth, height: window.innerHeight }
          : null,
    });
  }

  recordDwellTime(reason) {
    if (!this.currentPage || this.pageEnteredAt === null) {
      return;
    }

    const now = Date.now();
    let activeMs = this.accumulatedActiveMs;
    if (this.activeSegmentStart !== null) {
      activeMs += now - this.activeSegmentStart;
      this.activeSegmentStart =
        typeof document !== 'undefined' && document.visibilityState === 'hidden' ? null : now;
    }
    this.accumulatedActiveMs = 0;

    const totalMs = now - this.pageEnteredAt;
    if (reason === 'visibility_hidden' || reason === 'unload') {
      // Reset active clock for subsequent visibility segments on the same page
      this.pageEnteredAt = now;
    }

    if (activeMs < 50 && totalMs < 50) {
      return;
    }

    this.track('page_dwell', {
      path: this.currentPage,
      reason: reason,
      activeDwellMs: activeMs,
      totalTimeMs: totalMs,
      maxScrollDepthPct: this.getMaxScrollMilestone(),
    });
  }

  getMaxScrollMilestone() {
    let max = 0;
    for (let i = 0; i < SCROLL_MILESTONES.length; i += 1) {
      const m = SCROLL_MILESTONES[i];
      if (this.scrollMilestonesHit[m]) {
        max = m;
      }
    }
    return max;
  }

  handleClick(event) {
    const interactive = findInteractiveTarget(event.target);
    if (!interactive) {
      return;
    }

    this.track('interaction_click', {
      target: getElementMetadata(interactive),
      coordinates: {
        x: Math.round(event.clientX || 0),
        y: Math.round(event.clientY || 0),
      },
    });
  }

  handleKeyDown(event) {
    const key = event.key;
    const isCommandShortcut = Boolean(event.metaKey || event.ctrlKey);
    const isTrackedKey =
      key === 'Enter' ||
      key === 'Escape' ||
      key === 'Tab' ||
      key === 'ArrowUp' ||
      key === 'ArrowDown' ||
      isCommandShortcut;

    if (!isTrackedKey) {
      return;
    }

    const target = event.target;
    this.track('interaction_key', {
      key: key,
      ctrlKey: Boolean(event.ctrlKey),
      metaKey: Boolean(event.metaKey),
      altKey: Boolean(event.altKey),
      shiftKey: Boolean(event.shiftKey),
      target: getElementMetadata(target),
    });
  }

  handleInputEvent(event) {
    this.scheduleInputTrack(event.target, 'input_change');
  }

  handleChangeEvent(event) {
    this.scheduleInputTrack(event.target, 'input_commit', true);
  }

  scheduleInputTrack(target, eventType, immediate) {
    if (!target || !target.tagName) {
      return;
    }
    const tag = target.tagName.toLowerCase();
    if (tag !== 'input' && tag !== 'textarea' && tag !== 'select') {
      return;
    }

    const fieldKey = target.name || target.id || tag + ':' + (target.type || 'text');
    if (this.inputTimers[fieldKey]) {
      clearTimeout(this.inputTimers[fieldKey]);
    }

    const self = this;
    const emit = function () {
      const sensitive = isSensitiveElement(target);
      const rawValue =
        target.type === 'checkbox' || target.type === 'radio'
          ? String(Boolean(target.checked))
          : String(target.value || '');

      self.track(eventType, {
        field: fieldKey,
        inputType: target.type || tag,
        valueLength: rawValue.length,
        value: sensitive ? '[REDACTED]' : rawValue.slice(0, 120),
        redacted: sensitive,
      });
    };

    if (immediate) {
      emit();
    } else {
      this.inputTimers[fieldKey] = setTimeout(emit, INPUT_DEBOUNCE_MS);
    }
  }

  handleScroll() {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }
    const docEl = document.documentElement;
    const body = document.body;
    const scrollTop = window.pageYOffset || (docEl && docEl.scrollTop) || 0;
    const scrollHeight = Math.max(
      docEl ? docEl.scrollHeight : 0,
      body ? body.scrollHeight : 0
    );
    const clientHeight = window.innerHeight || (docEl ? docEl.clientHeight : 0);
    const maxScrollable = scrollHeight - clientHeight;

    if (maxScrollable <= 0) {
      return;
    }

    const pct = Math.min(100, Math.round((scrollTop / maxScrollable) * 100));
    for (let i = 0; i < SCROLL_MILESTONES.length; i += 1) {
      const milestone = SCROLL_MILESTONES[i];
      if (pct >= milestone && !this.scrollMilestonesHit[milestone]) {
        this.scrollMilestonesHit[milestone] = true;
        this.track('scroll_depth', {
          depthPct: milestone,
        });
      }
    }
  }

  handleVisibilityChange() {
    if (typeof document === 'undefined') {
      return;
    }
    const now = Date.now();
    if (document.visibilityState === 'hidden') {
      if (this.activeSegmentStart !== null) {
        this.accumulatedActiveMs += now - this.activeSegmentStart;
        this.activeSegmentStart = null;
      }
      this.recordDwellTime('visibility_hidden');
      this.flush(true);
    } else if (document.visibilityState === 'visible') {
      this.activeSegmentStart = now;
    }
  }

  handlePageUnload() {
    this.recordDwellTime('unload');
    this.flush(true);
  }

  attach() {
    if (this.isAttached || typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }

    document.addEventListener('click', this.handleClick, true);
    document.addEventListener('keydown', this.handleKeyDown, true);
    document.addEventListener('input', this.handleInputEvent, true);
    document.addEventListener('change', this.handleChangeEvent, true);
    window.addEventListener('scroll', this.handleScroll, { passive: true });
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    window.addEventListener('pagehide', this.handlePageUnload);
    window.addEventListener('beforeunload', this.handlePageUnload);

    const self = this;
    this.flushTimer = setInterval(function () {
      self.flush(false);
    }, FLUSH_INTERVAL_MS);

    this.isAttached = true;

    if (this.queue.length > 0) {
      this.flush(false);
    }
  }

  detach() {
    if (!this.isAttached || typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }

    document.removeEventListener('click', this.handleClick, true);
    document.removeEventListener('keydown', this.handleKeyDown, true);
    document.removeEventListener('input', this.handleInputEvent, true);
    document.removeEventListener('change', this.handleChangeEvent, true);
    window.removeEventListener('scroll', this.handleScroll);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    window.removeEventListener('pagehide', this.handlePageUnload);
    window.removeEventListener('beforeunload', this.handlePageUnload);

    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }

    const timerKeys = Object.keys(this.inputTimers);
    for (let i = 0; i < timerKeys.length; i += 1) {
      clearTimeout(this.inputTimers[timerKeys[i]]);
    }
    this.inputTimers = {};
    this.isAttached = false;
  }

  flush(useBeacon) {
    if (this.queue.length === 0) {
      return Promise.resolve();
    }
    if (this.isFlushing && !useBeacon) {
      return Promise.resolve();
    }

    const batch = this.queue.splice(0, this.queue.length);
    this.persistQueue();

    const payload = JSON.stringify({
      batchId: 'batch-' + Date.now().toString(36),
      sentAt: new Date().toISOString(),
      visitorId: this.visitorId,
      sessionId: this.sessionId,
      events: batch,
    });

    if (
      useBeacon &&
      typeof navigator !== 'undefined' &&
      typeof navigator.sendBeacon === 'function'
    ) {
      try {
        const blob = new Blob([payload], { type: 'text/plain;charset=UTF-8' });
        const queued = navigator.sendBeacon(this.endpoint, blob);
        if (queued) {
          return Promise.resolve();
        }
      } catch (err) {
        // Fall through to fetch keepalive
      }
    }

    if (typeof fetch !== 'function') {
      this.queue = batch.concat(this.queue).slice(-100);
      this.persistQueue();
      return Promise.resolve();
    }

    const self = this;
    this.isFlushing = true;

    return fetch(this.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: payload,
      keepalive: Boolean(useBeacon),
    })
      .then(function (response) {
        self.isFlushing = false;
        if (!response.ok) {
          throw new Error('Analytics endpoint returned status ' + response.status);
        }
      })
      .catch(function () {
        self.isFlushing = false;
        self.queue = batch.concat(self.queue).slice(-100);
        self.persistQueue();
      });
  }
}

const activityTracker = new ActivityTracker();

export default activityTracker;
