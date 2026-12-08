import {
  BehaviorAnalysisProfile,
  IntentStage,
  ProductContext,
  UgcTelemetryEvent,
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

function inferAestheticFromColor(color?: string, category?: string): string {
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

function heuristicAnalyzeUgcEvents(
  events: UgcTelemetryEvent[],
  productContext?: ProductContext
): BehaviorAnalysisProfile {
  let maxScroll = 0;
  let colorClicks = 0;
  let colorHovers = 0;
  let keystrokeCount = 0;
  let clickCount = 0;
  let latestColor = productContext?.color;
  let latestCategory = productContext?.category;
  let hasCartIntent = false;

  for (let i = 0; i < events.length; i += 1) {
    const evt = events[i];
    if (evt.type === 'scroll_depth' && evt.scrollDepthPct && evt.scrollDepthPct > maxScroll) {
      maxScroll = evt.scrollDepthPct;
    } else if (evt.type === 'color_interaction') {
      if (evt.interactionKind === 'click') {
        colorClicks += 1;
      } else {
        colorHovers += 1;
      }
    } else if (evt.type === 'keystroke') {
      keystrokeCount += 1;
    } else if (evt.type === 'click_path') {
      clickCount += 1;
      if (evt.path.indexOf('/cart') !== -1 || (evt.targetSelector || '').indexOf('add-icon') !== -1) {
        hasCartIntent = true;
      }
    }
    if (evt.color) {
      latestColor = evt.color;
    }
    if (evt.category) {
      latestCategory = evt.category;
    }
  }

  let intentStage: IntentStage = 'discovery';
  let detectedFriction = 'none-detected';
  let recommendedCreativeShift = 'creator-styling-overview';
  let emotionalTrigger = 'curiosity';

  if (hasCartIntent) {
    intentStage = 'post-cart';
    detectedFriction = 'checkout-reassurance';
    recommendedCreativeShift = 'unboxing-and-fabric-quality-proof';
    emotionalTrigger = 'confidence';
  } else if (colorClicks >= 2 || (clickCount >= 3 && maxScroll >= 50)) {
    intentStage = 'high-intent';
    detectedFriction = 'fit-and-sizing-uncertainty';
    recommendedCreativeShift = 'try-on-fit-review-ugc';
    emotionalTrigger = 'social-proof';
  } else if (maxScroll >= 75 || colorHovers >= 3 || keystrokeCount >= 5) {
    intentStage = 'hesitation';
    detectedFriction = 'price-value-hesitation';
    recommendedCreativeShift = 'real-wear-versatility-clip';
    emotionalTrigger = 'trust';
  } else if (clickCount >= 1 || colorHovers >= 1 || maxScroll >= 25) {
    intentStage = 'consideration';
    detectedFriction = 'style-pairing-uncertainty';
    recommendedCreativeShift = 'day-to-night-lookbook-ugc';
    emotionalTrigger = 'aspiration';
  }

  return {
    intentStage,
    dominantAesthetic: inferAestheticFromColor(latestColor, latestCategory),
    detectedFriction,
    recommendedCreativeShift,
    emotionalTrigger,
    confidence: events.length >= 4 ? 0.84 : 0.66,
    analysisSource: 'heuristic',
    analyzedAt: new Date().toISOString(),
  };
}

export async function analyzeBehaviorPattern(
  events: UgcTelemetryEvent[],
  productContext?: ProductContext
): Promise<BehaviorAnalysisProfile> {
  const fallback = heuristicAnalyzeUgcEvents(events, productContext);
  const apiKey = getGeminiApiKey();

  if (!apiKey || typeof fetch !== 'function') {
    return fallback;
  }

  const prompt = [
    'You are LLM #1 Behavior Pattern Analyzer for a UGC asset matching pipeline.',
    'Analyze keystrokes, color interactions (hover/click), click paths, and scroll depth.',
    'Return ONLY strict JSON with keys:',
    'intentStage (discovery | consideration | hesitation | high-intent | post-cart),',
    'dominantAesthetic, detectedFriction, recommendedCreativeShift, emotionalTrigger, confidence.',
    `ProductContext: ${JSON.stringify(productContext || {})}`,
    `Events: ${JSON.stringify(events.slice(-15))}`,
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
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    if (!rawText) {
      return fallback;
    }
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    const stage = String(parsed.intentStage || '').toLowerCase() as IntentStage;
    return {
      intentStage: VALID_INTENT_STAGES.includes(stage) ? stage : fallback.intentStage,
      dominantAesthetic: String(parsed.dominantAesthetic || fallback.dominantAesthetic),
      detectedFriction: String(parsed.detectedFriction || fallback.detectedFriction),
      recommendedCreativeShift: String(
        parsed.recommendedCreativeShift || fallback.recommendedCreativeShift
      ),
      emotionalTrigger: String(parsed.emotionalTrigger || fallback.emotionalTrigger),
      confidence:
        typeof parsed.confidence === 'number'
          ? Math.min(1, Math.max(0, parsed.confidence))
          : fallback.confidence,
      analysisSource: 'gemini',
      analyzedAt: new Date().toISOString(),
    };
  } catch {
    return fallback;
  }
}
