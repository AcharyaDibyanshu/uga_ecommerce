import PRODUCTS from '../../../components/Data';
import {
  ProductContext,
  UgcTelemetryEvent,
  UgcTelemetryType,
} from '../../../types/adSchemas';

const STORAGE_KEY = 'odu_ugc_telemetry_events';
const MAX_EVENTS = 15;
const KNOWN_COLORS = [
  'brown',
  'light brown',
  'dark grey',
  'grey',
  'white',
  'black',
  'red',
  'gold',
  'blue',
  'beige',
];
const SCROLL_MILESTONES = [25, 50, 75, 100];

function extractColorFromText(text?: string): string | undefined {
  if (!text) {
    return undefined;
  }
  const lower = text.toLowerCase();
  for (let i = 0; i < KNOWN_COLORS.length; i += 1) {
    if (lower.indexOf(KNOWN_COLORS[i]) !== -1) {
      return KNOWN_COLORS[i];
    }
  }
  return undefined;
}

function readStoredEvents(): UgcTelemetryEvent[] {
  if (typeof window === 'undefined' || !window.localStorage) {
    return [];
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(-MAX_EVENTS) : [];
  } catch {
    return [];
  }
}

function writeStoredEvents(events: UgcTelemetryEvent[]): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(events.slice(-MAX_EVENTS)));
  } catch {
    // Ignore storage errors
  }
}

class UgcInteractionTracker {
  private attached = false;
  private scrollMilestonesHit: Record<number, boolean> = {};
  private lastHoverColorKey = '';
  private lastHoverAt = 0;

  getRecentEvents(): UgcTelemetryEvent[] {
    return readStoredEvents();
  }

  clearEvents(): void {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  }

  pushEvent(
    type: UgcTelemetryType,
    details: Omit<UgcTelemetryEvent, 'eventId' | 'type' | 'timestamp' | 'path'> & {
      path?: string;
    } = {}
  ): UgcTelemetryEvent {
    const path =
      details.path ||
      (typeof window !== 'undefined' ? window.location.pathname : '/');
    const event: UgcTelemetryEvent = {
      eventId: `ugc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      type,
      timestamp: new Date().toISOString(),
      path,
      ...details,
    };

    const existing = readStoredEvents();
    existing.push(event);
    writeStoredEvents(existing.slice(-MAX_EVENTS));
    return event;
  }

  recordKeystroke(key: string, field?: string): UgcTelemetryEvent {
    return this.pushEvent('keystroke', { key, field });
  }

  recordColorInteraction(
    color: string,
    interactionKind: 'hover' | 'click',
    productId?: string
  ): UgcTelemetryEvent {
    return this.pushEvent('color_interaction', {
      color,
      interactionKind,
      productId,
    });
  }

  recordClickPath(
    targetLabel: string,
    targetSelector: string,
    product?: ProductContext
  ): UgcTelemetryEvent {
    return this.pushEvent('click_path', {
      targetLabel,
      targetSelector,
      productId: product?.id !== undefined ? String(product.id) : undefined,
      category: product?.category,
      gender: product?.gender,
      color: product?.color,
    });
  }

  recordScrollDepth(scrollDepthPct: number): UgcTelemetryEvent {
    return this.pushEvent('scroll_depth', { scrollDepthPct });
  }

  resetScrollMilestones(): void {
    this.scrollMilestonesHit = {};
  }

  getActiveProductContext(): ProductContext | undefined {
    const events = this.getRecentEvents();
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const evt = events[i];
      if (evt.productId) {
        const match = (PRODUCTS as ProductContext[]).find(
          (p) => String(p.id) === String(evt.productId)
        );
        if (match) {
          return {
            ...match,
            color:
              evt.color ||
              extractColorFromText(`${match.name || ''} ${match.description || ''}`),
          };
        }
      }
      if (evt.category || evt.gender || evt.color) {
        return {
          category: evt.category,
          gender: evt.gender,
          color: evt.color,
        };
      }
    }
    return undefined;
  }

  private handleKeyDown = (event: KeyboardEvent): void => {
    const target = event.target as HTMLInputElement | null;
    const isPassword = target && target.type === 'password';
    const key = isPassword ? '[REDACTED]' : event.key;
    const field = target?.name || target?.id || target?.tagName?.toLowerCase();
    this.recordKeystroke(key, field);
  };

  private handleMouseOver = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    if (!target) {
      return;
    }
    const card = target.closest('.item, [data-product-color]') as HTMLElement | null;
    if (!card) {
      return;
    }
    const title = card.querySelector('#product-name')?.textContent || '';
    const desc = card.querySelector('#product-description')?.textContent || '';
    const color =
      card.getAttribute('data-product-color') ||
      extractColorFromText(`${title} ${desc}`);
    if (!color) {
      return;
    }

    const link = card.querySelector('a[href*="/products/"]') as HTMLAnchorElement | null;
    const productId = link?.getAttribute('href')?.match(/\/products\/(\d+)/)?.[1];
    const key = `${productId || 'none'}:${color}`;
    const now = Date.now();
    if (key === this.lastHoverColorKey && now - this.lastHoverAt < 2500) {
      return;
    }
    this.lastHoverColorKey = key;
    this.lastHoverAt = now;
    this.recordColorInteraction(color, 'hover', productId);
  };

  private handleClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    if (!target) {
      return;
    }
    const interactive = target.closest(
      'a, button, .item, #add-icon, [data-track]'
    ) as HTMLElement | null;
    if (!interactive) {
      return;
    }

    const label = (
      interactive.getAttribute('data-track') ||
      interactive.querySelector('#product-name')?.textContent ||
      interactive.textContent ||
      interactive.tagName
    )
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 80);

    const selector =
      interactive.id
        ? `#${interactive.id}`
        : interactive.className && typeof interactive.className === 'string'
        ? `.${interactive.className.trim().split(/\s+/)[0]}`
        : interactive.tagName.toLowerCase();

    const href = interactive.getAttribute('href') || '';
    const productIdMatch = href.match(/\/products\/(\d+)/);
    const product = productIdMatch
      ? (PRODUCTS as ProductContext[]).find(
          (p) => String(p.id) === productIdMatch[1]
        )
      : undefined;

    const color = extractColorFromText(
      `${product?.name || ''} ${product?.description || ''} ${label}`
    );
    if (color) {
      this.recordColorInteraction(
        color,
        'click',
        product?.id !== undefined ? String(product.id) : undefined
      );
    }

    this.recordClickPath(label, selector, product ? { ...product, color } : undefined);
  };

  private handleScroll = (): void => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }
    const docEl = document.documentElement;
    const scrollTop = window.pageYOffset || docEl.scrollTop || 0;
    const maxScroll = Math.max(
      docEl.scrollHeight - (window.innerHeight || docEl.clientHeight),
      0
    );
    if (maxScroll <= 0) {
      return;
    }
    const pct = Math.min(100, Math.round((scrollTop / maxScroll) * 100));
    for (let i = 0; i < SCROLL_MILESTONES.length; i += 1) {
      const m = SCROLL_MILESTONES[i];
      if (pct >= m && !this.scrollMilestonesHit[m]) {
        this.scrollMilestonesHit[m] = true;
        this.recordScrollDepth(m);
      }
    }
  };

  attachListeners(): void {
    if (this.attached || typeof document === 'undefined' || typeof window === 'undefined') {
      return;
    }
    document.addEventListener('keydown', this.handleKeyDown, true);
    document.addEventListener('mouseover', this.handleMouseOver, true);
    document.addEventListener('click', this.handleClick, true);
    window.addEventListener('scroll', this.handleScroll, { passive: true });
    this.attached = true;
  }

  detachListeners(): void {
    if (!this.attached || typeof document === 'undefined' || typeof window === 'undefined') {
      return;
    }
    document.removeEventListener('keydown', this.handleKeyDown, true);
    document.removeEventListener('mouseover', this.handleMouseOver, true);
    document.removeEventListener('click', this.handleClick, true);
    window.removeEventListener('scroll', this.handleScroll);
    this.attached = false;
  }
}

export const interactionTracker = new UgcInteractionTracker();
export default interactionTracker;
