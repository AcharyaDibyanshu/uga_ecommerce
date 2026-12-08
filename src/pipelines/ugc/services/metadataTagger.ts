import {
  BehaviorAnalysisProfile,
  NormalizedTagStructure,
  ProductContext,
  TaggedProfileOutput,
  UgcMetadataTags,
} from '../../../types/adSchemas';

export function toKebabCase(value: unknown): string {
  const str = String(value === undefined || value === null ? '' : value)
    .trim()
    .toLowerCase();
  if (!str) {
    return 'unspecified';
  }
  const normalized = str
    .replace(/['"]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return normalized || 'unspecified';
}

export function resolveTimeOfDay(localTime: Date | string | number): string {
  const date = localTime instanceof Date ? localTime : new Date(localTime);
  const hour = Number.isNaN(date.getTime()) ? new Date().getHours() : date.getHours();

  if (hour >= 5 && hour < 12) {
    return 'morning';
  }
  if (hour >= 12 && hour < 17) {
    return 'afternoon';
  }
  if (hour >= 17 && hour < 21) {
    return 'evening';
  }
  return 'late-night';
}

export function buildUgcTagIndex(tags: Partial<UgcMetadataTags>): string[] {
  const pairs: Array<[string, string | undefined]> = [
    ['intent', tags.intentStage],
    ['aesthetic', tags.dominantAesthetic],
    ['friction', tags.detectedFriction],
    ['shift', tags.recommendedCreativeShift],
    ['trigger', tags.emotionalTrigger],
    ['setting', tags.settingContext],
    ['category', tags.productCategory],
    ['gender', tags.gender],
    ['color', tags.color],
    ['time-of-day', tags.timeOfDay],
  ];

  const seen: Record<string, boolean> = {};
  const result: string[] = [];

  for (let i = 0; i < pairs.length; i += 1) {
    const [dim, rawVal] = pairs[i];
    const val = toKebabCase(rawVal);
    if (!val || val === 'unspecified') {
      continue;
    }
    const entry = `${dim}:${val}`;
    if (!seen[entry]) {
      seen[entry] = true;
      result.push(entry);
    }
  }

  return result;
}

export function normalizeUgcMetadataTags(
  metadata: Partial<UgcMetadataTags>,
  localTime: Date | string | number = new Date()
): { tags: UgcMetadataTags; tagIndex: string[] } {
  const tags: UgcMetadataTags = {
    intentStage: toKebabCase(metadata.intentStage || 'consideration'),
    dominantAesthetic: toKebabCase(metadata.dominantAesthetic || 'modern-everyday'),
    detectedFriction: toKebabCase(metadata.detectedFriction || 'style-pairing-uncertainty'),
    recommendedCreativeShift: toKebabCase(
      metadata.recommendedCreativeShift || 'creator-styling-overview'
    ),
    emotionalTrigger: toKebabCase(metadata.emotionalTrigger || 'trust'),
    settingContext: toKebabCase(metadata.settingContext || 'studio-natural-light'),
    productCategory: toKebabCase(metadata.productCategory || 'clothes'),
    gender: toKebabCase(metadata.gender || 'unisex'),
    color: toKebabCase(metadata.color || 'neutral'),
    timeOfDay: toKebabCase(metadata.timeOfDay || resolveTimeOfDay(localTime)),
  };

  return {
    tags,
    tagIndex: buildUgcTagIndex(tags),
  };
}

export function generateNormalizedTags(
  profile: BehaviorAnalysisProfile,
  productData?: ProductContext,
  localTime: Date | string | number = new Date()
): TaggedProfileOutput {
  const structured: NormalizedTagStructure = {
    intentStage: toKebabCase(profile.intentStage),
    dominantAesthetic: toKebabCase(profile.dominantAesthetic),
    detectedFriction: toKebabCase(profile.detectedFriction),
    recommendedCreativeShift: toKebabCase(profile.recommendedCreativeShift),
    emotionalTrigger: toKebabCase(profile.emotionalTrigger),
    productCategory: toKebabCase(productData?.category || 'clothes'),
    gender: toKebabCase(productData?.gender || 'unisex'),
    color: toKebabCase(productData?.color || 'neutral'),
    timeOfDay: toKebabCase(resolveTimeOfDay(localTime)),
    productId: productData?.id !== undefined ? toKebabCase(productData.id) : 'unspecified',
  };

  const tagIndex = buildUgcTagIndex({
    intentStage: structured.intentStage,
    dominantAesthetic: structured.dominantAesthetic,
    detectedFriction: structured.detectedFriction,
    recommendedCreativeShift: structured.recommendedCreativeShift,
    emotionalTrigger: structured.emotionalTrigger,
    productCategory: structured.productCategory,
    gender: structured.gender,
    color: structured.color,
    timeOfDay: structured.timeOfDay,
  });

  if (structured.productId !== 'unspecified') {
    tagIndex.push(`product:${structured.productId}`);
  }

  return { structured, tagIndex };
}
