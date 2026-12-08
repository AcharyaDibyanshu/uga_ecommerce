import PRODUCTS from '../../../components/Data';
import {
  GenerativeTelemetryEvent,
  GenerativeTelemetryType,
  ProductContext,
} from '../../../types/adSchemas';

const STORAGE_KEY = 'odu_gen_telemetry_events';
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

function findProductById(productId?: number | string): ProductContext | undefined {
  if (productId === undefined || productId === null) {
    return undefined;
  }
  const numeric = Number(productId);
  const match = (PRODUCTS as ProductContext[]).find(
    (item) => Number(item.id) === numeric || String(item.id) === String(productId)
  );
  if (!match) {
    return undefined;
  }
  return {
    ...match,
    color: match.color || extractColorFromText(`${match.name || ''} ${match.description || ''}`),
  };
}

function readStoredEvents(): GenerativeTelemetryEvent[] {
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

function writeStoredEvents(events: GenerativeTelemetryEvent[]): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(events.slice(-MAX_EVENTS)));
  } catch {
    // Ignore storage quota errors
  }
}

class GenerativeBehaviorTracker {
  private attached = false;
  private currentPath = '/';
  private enteredAt = Date.now();
  private lastHoverKey = '';
  private lastHoverAt = 0;

  getRecentEvents(): GenerativeTelemetryEvent[] {
    return readStoredEvents();
  }

  clearEvents(): void {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  }

  pushEvent(
    type: GenerativeTelemetryType,
    details: Omit<GenerativeTelemetryEvent, 'eventId' | 'type' | 'timestamp' | 'path'> & {
      path?: string;
    } = {}
  ): GenerativeTelemetryEvent {
    const path =
      details.path ||
      (typeof window !== 'undefined' ? window.location.pathname : this.currentPath);
    const event: GenerativeTelemetryEvent = {
      eventId: `gen-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      type,
      timestamp: new Date().toISOString(),
      path,
      ...details,
    };

    const existing = readStoredEvents();
    existing.push(event);
    const trimmed = existing.slice(-MAX_EVENTS);
    writeStoredEvents(trimmed);
    return event;
  }

  recordProductView(product: ProductContext): GenerativeTelemetryEvent {
    const color =
      product.color || extractColorFromText(`${product.name || ''} ${product.description || ''}`);
    return this.pushEvent('product_view', {
      productId: product.id,
      productName: product.name,
      category: product.category,
      gender: product.gender,
      price: product.price,
      hoveredColor: color,
    });
  }

  recordDwellTime(path: string, dwellMs: number): GenerativeTelemetryEvent {
    return this.pushEvent('dwell_time', {
      path,
      dwellMs: Math.max(0, Math.round(dwellMs)),
    });
  }

  recordCartAction(
    cartAction: 'add' | 'remove' | 'view_cart',
    product?: ProductContext
  ): GenerativeTelemetryEvent {
    return this.pushEvent('cart_action', {
      cartAction,
      productId: product?.id,
      productName: product?.name,
      category: product?.category,
      gender: product?.gender,
      price: product?.price,
    });
  }

  recordColorHover(color: string, product?: ProductContext): GenerativeTelemetryEvent {
    return this.pushEvent('color_hover', {
      hoveredColor: color,
      productId: product?.id,
      productName: product?.name,
      category: product?.category,
      gender: product?.gender,
    });
  }

  getActiveProductContext(): ProductContext | undefined {
    const events = this.getRecentEvents();
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const evt = events[i];
      if (evt.productId !== undefined) {
        const found = findProductById(evt.productId);
        if (found) {
          return found;
        }
        return {
          id: evt.productId,
          name: evt.productName,
          category: evt.category,
          gender: evt.gender,
          price: evt.price,
          color: evt.hoveredColor,
        };
      }
    }
    const first = (PRODUCTS as ProductContext[])[0];
    return first ? findProductById(first.id) : undefined;
  }

  notifyRouteChange(nextPath: string): void {
    const now = Date.now();
    if (this.currentPath && this.currentPath !== nextPath) {
      this.recordDwellTime(this.currentPath, now - this.enteredAt);
    }
    this.currentPath = nextPath;
    this.enteredAt = now;

    const productMatch = nextPath.match(/\/products\/(\d+)/);
    if (productMatch) {
      const product = findProductById(productMatch[1]);
      if (product) {
        this.recordProductView(product);
      }
    } else if (nextPath.indexOf('/cart') !== -1) {
      this.recordCartAction('view_cart');
    }
  }

  private handleMouseOver = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    if (!target) {
      return;
    }
    const card = target.closest('.item, [data-product-id]') as HTMLElement | null;
    if (!card) {
      return;
    }

    const explicitColor = card.getAttribute('data-product-color') || undefined;
    const explicitId = card.getAttribute('data-product-id') || undefined;
    const titleEl = card.querySelector('#product-name');
    const descEl = card.querySelector('#product-description');
    const linkEl = card.querySelector('a[href*="/products/"]') as HTMLAnchorElement | null;

    let productId = explicitId;
    if (!productId && linkEl) {
      const match = linkEl.getAttribute('href')?.match(/\/products\/(\d+)/);
      if (match) {
        productId = match[1];
      }
    }

    const product = findProductById(productId);
    const color =
      explicitColor ||
      product?.color ||
      extractColorFromText(
        `${titleEl?.textContent || ''} ${descEl?.textContent || ''}`
      );

    if (!color) {
      return;
    }

    const hoverKey = `${productId || 'none'}:${color}`;
    const now = Date.now();
    if (hoverKey === this.lastHoverKey && now - this.lastHoverAt < 2500) {
      return;
    }
    this.lastHoverKey = hoverKey;
    this.lastHoverAt = now;
    this.recordColorHover(color, product);
  };

  private handleClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    if (!target) {
      return;
    }
    const addIcon = target.closest('#add-icon, [data-cart-action]');
    if (!addIcon) {
      return;
    }
    const card = target.closest('.item, .show-product, [data-product-id]') as HTMLElement | null;
    const explicitId = card?.getAttribute('data-product-id') || undefined;
    const linkEl = card?.querySelector('a[href*="/products/"]') as HTMLAnchorElement | null;
    let productId = explicitId;
    if (!productId && linkEl) {
      const m = linkEl.getAttribute('href')?.match(/\/products\/(\d+)/);
      if (m) {
        productId = m[1];
      }
    }
    if (!productId && typeof window !== 'undefined') {
      const m = window.location.pathname.match(/\/products\/(\d+)/);
      if (m) {
        productId = m[1];
      }
    }
    const product = findProductById(productId);
    this.recordCartAction('add', product);
  };

  attachListeners(): void {
    if (this.attached || typeof document === 'undefined') {
      return;
    }
    this.enteredAt = Date.now();
    this.currentPath = typeof window !== 'undefined' ? window.location.pathname : '/';
    document.addEventListener('mouseover', this.handleMouseOver, true);
    document.addEventListener('click', this.handleClick, true);
    this.attached = true;
  }

  detachListeners(): void {
    if (!this.attached || typeof document === 'undefined') {
      return;
    }
    document.removeEventListener('mouseover', this.handleMouseOver, true);
    document.removeEventListener('click', this.handleClick, true);
    this.attached = false;
  }
}

export const behaviorTracker = new GenerativeBehaviorTracker();
export default behaviorTracker;
