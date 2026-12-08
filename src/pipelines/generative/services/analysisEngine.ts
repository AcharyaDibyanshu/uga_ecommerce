import {
  BehaviorAnalysisProfile,
  GenerativeTelemetryEvent,
  IntentStage,
  ProductContext,
} from '../../../types/adSchemas';

const GEMINI_API_BASE =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';
const VALID_INTENT_STAGES: IntentStage[] = [
  'discovery',
  'consideration',
  'hesitation',
  'high-intent',
  'post-cart',
];

function getGeminiApiKey(): string {
  if (typeof window !== 'undefined' && window.localStorage) {
    const stored = window.localStorage.getItem('odu_gemini_api_key');
    if (stored && stored.trim()) {
      return stored.trim();
    }
  }
  return process.env.REACT_APP_GEMINI_API_KEY || '';
}

function inferAestheticFromColorAndCategory(
  color?: string,
  category?: string
): string {
  const c = (color || '').toLowerCase();
  if (c.indexOf('brown') !== -1 || c.indexOf('beige') !== -1) {
    return 'warm-earth-minimalist';
  }
  if (c.indexOf('black') !== -1 || c.indexOf('dark') !== -1) {
    return 'monochrome-editorial';
  }
  if (c.indexOf('white') !== -1 || c.indexOf('grey') !== -1) {
    return 'scandinavian-clean';
  }
  if (c.indexOf('gold') !== -1 || category === 'accessories') {
    return 'refined-luxury';
  }
  return 'modern-everyday';
}

function heuristicAnalyze(
  events: GenerativeTelemetryEvent[],
  productContext?: ProductContext
): BehaviorAnalysisProfile {
  let totalDwellMs = 0;
  let productViewCount = 0;
  let cartAddCount = 0;
  let cartViewCount = 0;
  let hoverCount = 0;
  let latestColor = productContext?.color;
  let latestCategory = productContext?.category;

  for (let i = 0; i < events.length; i += 1) {
    const evt = events[i];
    if (evt.type === 'dwell_time' && evt.dwellMs) {
      totalDwellMs += evt.dwellMs;
    } else if (evt.type === 'product_view') {
      productViewCount += 1;
    } else if (evt.type === 'cart_action') {
      if (evt.cartAction === 'add') {
        cartAddCount += 1;
      } else if (evt.cartAction === 'view_cart') {
        cartViewCount += 1;
      }
    } else if (evt.type === 'color_hover') {
      hoverCount += 1;
    }
    if (evt.hoveredColor) {
      latestColor = evt.hoveredColor;
    }
    if (evt.category) {
      latestCategory = evt.category;
    }
  }

  let intentStage: IntentStage = 'discovery';
  let detectedFriction = 'none-detected';
  let recommendedCreativeShift = 'editorial-collection-showcase';
  let emotionalTrigger = 'curiosity';

  if (cartAddCount > 0 && cartViewCount > 0) {
    intentStage = 'post-cart';
    detectedFriction = 'checkout-reassurance';
    recommendedCreativeShift = 'free-returns-and-quality-guarantee';
    emotionalTrigger = 'confidence';
  } else if (cartAddCount > 0 || productViewCount >= 3) {
    intentStage = 'high-intent';
    detectedFriction = 'fit-and-sizing-uncertainty';
    recommendedCreativeShift = 'fit-detail-social-proof';
    emotionalTrigger = 'urgency';
  } else if (totalDwellMs > 18000 || hoverCount >= 3) {
    intentStage = 'hesitation';
    detectedFriction = 'price-value-hesitation';
    recommendedCreativeShift = 'value-comparison-and-styling-versatility';
    emotionalTrigger = 'trust';
  } else if (productViewCount >= 1 || hoverCount >= 1) {
    intentStage = 'consideration';
    detectedFriction = 'style-pairing-uncertainty';
    recommendedCreativeShift = 'complete-the-look-styling';
    emotionalTrigger = 'aspiration';
  }

  return {
    intentStage,
    dominantAesthetic: inferAestheticFromColorAndCategory(latestColor, latestCategory),
    detectedFriction,
    recommendedCreativeShift,
    emotionalTrigger,
    confidence: events.length >= 3 ? 0.82 : 0.65,
    analysisSource: 'heuristic',
    analyzedAt: new Date().toISOString(),
  };
}

function sanitizeProfile(
  raw: Record<string, unknown>,
  fallback: BehaviorAnalysisProfile
): BehaviorAnalysisProfile {
  const stage = String(raw.intentStage || '').toLowerCase() as IntentStage;
  const intentStage = VALID_INTENT_STAGES.includes(stage) ? stage : fallback.intentStage;
  return {
    intentStage,
    dominantAesthetic: String(raw.dominantAesthetic || fallback.dominantAesthetic),
    detectedFriction: String(raw.detectedFriction || fallback.detectedFriction),
    recommendedCreativeShift: String(
      raw.recommendedCreativeShift || fallback.recommendedCreativeShift
    ),
    emotionalTrigger: String(raw.emotionalTrigger || fallback.emotionalTrigger),
    confidence:
      typeof raw.confidence === 'number'
        ? Math.min(1, Math.max(0, raw.confidence))
        : fallback.confidence,
    analysisSource: 'gemini',
    analyzedAt: new Date().toISOString(),
  };
}

export async function analyzeBehaviorPattern(
  events: GenerativeTelemetryEvent[],
  productContext?: ProductContext
): Promise<BehaviorAnalysisProfile> {
  const fallback = heuristicAnalyze(events, productContext);
  const apiKey = getGeminiApiKey();

  if (!apiKey || typeof fetch !== 'function') {
    return fallback;
  }

  const prompt = [
    'You are LLM #1 Behavior Pattern Analyzer for an ecommerce personalization engine.',
    'Analyze the last interaction telemetry events and active product context.',
    'Return ONLY strict JSON with exact keys:',
    'intentStage (one of: discovery, consideration, hesitation, high-intent, post-cart),',
    'dominantAesthetic (short descriptor),',
    'detectedFriction (short descriptor),',
    'recommendedCreativeShift (short descriptor),',
    'emotionalTrigger (short descriptor),',
    'confidence (number 0 to 1).',
    `ProductContext: ${JSON.stringify(productContext || {})}`,
    `TelemetryEvents: ${JSON.stringify(events.slice(-15))}`,
  ].join('\n');

  try {
    const response = await fetch(
      `${GEMINI_API_BASE}?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.2,
          },
        }),
      }
    );

    if (!response.ok) {
      return fallback;
    }

    const data = await response.json();
    const text =
      data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    if (!text) {
      return fallback;
    }

    const parsed = JSON.parse(text) as Record<string, unknown>;
    return sanitizeProfile(parsed, fallback);
  } catch {
    return fallback;
  }
}
