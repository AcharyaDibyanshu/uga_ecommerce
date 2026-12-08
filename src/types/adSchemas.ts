export type IntentStage =
  | 'discovery'
  | 'consideration'
  | 'hesitation'
  | 'high-intent'
  | 'post-cart';

export type PipelineMode = 'generative' | 'ugc';

export type PipelinePreference =
  | 'ugc-only'
  | 'ugc-with-generative-fallback'
  | 'generative-only';

export type RoutingDecisionType =
  | 'exact-reuse'
  | 'copy-adaptation'
  | 'full-generation'
  | 'ugc-matched'
  | 'ugc-fallback-generative'
  | 'no-eligible-asset';

export interface AdPerformanceMetrics {
  impressions: number;
  clicks: number;
  ignores: number;
  ctr: number;
}

export interface ProductContext {
  id?: number | string;
  sku?: string;
  name?: string;
  description?: string;
  price?: number;
  gender?: string;
  type?: string;
  category?: string;
  color?: string;
  img?: string;
}

export interface BehaviorAnalysisProfile {
  intentStage: IntentStage;
  dominantAesthetic: string;
  detectedFriction: string;
  recommendedCreativeShift: string;
  emotionalTrigger: string;
  confidence: number;
  analysisSource: 'gemini' | 'heuristic';
  analyzedAt: string;
}

export interface NormalizedTagStructure {
  intentStage: string;
  dominantAesthetic: string;
  detectedFriction: string;
  recommendedCreativeShift: string;
  emotionalTrigger: string;
  productCategory: string;
  gender: string;
  color: string;
  timeOfDay: string;
  productId: string;
}

export interface TaggedProfileOutput {
  structured: NormalizedTagStructure;
  tagIndex: string[];
}

/* ---------------- Generative Pipeline Types ---------------- */

export type GenerativeTelemetryType =
  | 'product_view'
  | 'dwell_time'
  | 'cart_action'
  | 'color_hover';

export interface GenerativeTelemetryEvent {
  eventId: string;
  type: GenerativeTelemetryType;
  timestamp: string;
  path: string;
  productId?: number | string;
  productName?: string;
  category?: string;
  gender?: string;
  price?: number;
  dwellMs?: number;
  cartAction?: 'add' | 'remove' | 'view_cart';
  hoveredColor?: string;
}

export interface GenerativeCreativePayload {
  headline: string;
  subheadline: string;
  ctaLabel: string;
  imagePrompt: string;
  imageUrl: string;
  productId?: string;
  productName?: string;
}

export interface GenerativeAdAssetRecord {
  id?: number;
  assetId: string;
  creative: GenerativeCreativePayload;
  tags: NormalizedTagStructure;
  tagIndex: string[];
  metrics: AdPerformanceMetrics;
  createdAt: string;
  updatedAt: string;
}

export interface GenerativeOrchestrationResult {
  pipeline: 'generative';
  decision: 'exact-reuse' | 'copy-adaptation' | 'full-generation';
  similarityScore: number;
  asset: GenerativeAdAssetRecord;
  profile: BehaviorAnalysisProfile;
  tagOutput: TaggedProfileOutput;
  latencyMs: number;
}

/* ---------------- UGC Pipeline & Ingestion Types ---------------- */

export type UgcTelemetryType =
  | 'keystroke'
  | 'color_interaction'
  | 'click_path'
  | 'scroll_depth';

export interface UgcTelemetryEvent {
  eventId: string;
  type: UgcTelemetryType;
  timestamp: string;
  path: string;
  key?: string;
  field?: string;
  color?: string;
  interactionKind?: 'hover' | 'click';
  targetLabel?: string;
  targetSelector?: string;
  scrollDepthPct?: number;
  productId?: string;
  category?: string;
  gender?: string;
}

export type UgcMediaType = 'video' | 'image';

export interface UgcVideoPayload {
  mediaType: UgcMediaType;
  mediaUrl: string;
  thumbnailUrl?: string;
  headline: string;
  caption: string;
  ctaLabel: string;
  transcript?: string;
  subtitles?: string;
  keyframes?: string[];
  durationSeconds?: number;
  creatorHandle?: string;
  linkedSkus: string[];
}

export interface UgcMetadataTags {
  intentStage: string;
  dominantAesthetic: string;
  detectedFriction: string;
  recommendedCreativeShift: string;
  emotionalTrigger: string;
  settingContext: string;
  productCategory: string;
  gender: string;
  color: string;
  timeOfDay: string;
}

export interface UgcAssetRecord {
  id?: number;
  assetId: string;
  title: string;
  payload: UgcVideoPayload;
  tags: UgcMetadataTags;
  tagIndex: string[];
  metrics: AdPerformanceMetrics;
  status: 'draft' | 'approved' | 'paused';
  source: 'ai-ingested' | 'manual' | 'seeded';
  createdAt: string;
  updatedAt: string;
}

export interface UgcAssetMatch {
  asset: UgcAssetRecord;
  score: number;
  matchedTags: string[];
  dimensionScores: Record<string, number>;
}

export interface UgcIngestionPreview {
  title: string;
  mediaType: UgcMediaType;
  mediaUrl: string;
  thumbnailUrl?: string;
  keyframes: string[];
  transcript: string;
  subtitles: string;
  headline: string;
  caption: string;
  ctaLabel: string;
  tags: UgcMetadataTags;
  tagIndex: string[];
  analysisSource: 'gemini' | 'heuristic';
  durationSeconds?: number;
}

/* ---------------- Catalog, Campaign & Banner Types ---------------- */

export interface CatalogSkuRecord {
  id?: number;
  sku: string;
  productId?: number;
  name: string;
  description: string;
  price: number;
  gender: string;
  category: string;
  type: string;
  color: string;
  img: string;
  stock: number;
  updatedAt: string;
}

export interface CampaignConfigRecord {
  id?: number;
  campaignId: string;
  name: string;
  pipelineMode: PipelinePreference;
  targetIntentStages: IntentStage[];
  targetAesthetics: string[];
  targetCategories: string[];
  impressionCap: number;
  impressionsServed: number;
  active: boolean;
  updatedAt: string;
}

export interface OrchestratedBannerAd {
  adId: string;
  pipeline: PipelineMode;
  decision: RoutingDecisionType;
  similarityScore: number;
  mediaType: 'image' | 'video';
  mediaUrl: string;
  thumbnailUrl?: string;
  headline: string;
  bodyCopy: string;
  ctaLabel: string;
  targetPath: string;
  profile: BehaviorAnalysisProfile;
  matchedTags: string[];
  tagIndex: string[];
  campaignId?: string;
  assetId: string;
  metrics: AdPerformanceMetrics;
}
