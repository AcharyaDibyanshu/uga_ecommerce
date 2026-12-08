import {
  BehaviorAnalysisProfile,
  NormalizedTagStructure,
  ProductContext,
  TaggedProfileOutput,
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

export function buildFlatTagIndex(structured: NormalizedTagStructure): string[] {
  const pairs: Array<[string, string]> = [
    ['intent', structured.intentStage],
    ['aesthetic', structured.dominantAesthetic],
    ['friction', structured.detectedFriction],
    ['shift', structured.recommendedCreativeShift],
    ['trigger', structured.emotionalTrigger],
    ['category', structured.productCategory],
    ['gender', structured.gender],
    ['color', structured.color],
    ['time-of-day', structured.timeOfDay],
    ['product', structured.productId],
  ];

  const unique: Record<string, boolean> = {};
  const index: string[] = [];

  for (let i = 0; i < pairs.length; i += 1) {
    const [dim, val] = pairs[i];
    if (!val || val === 'unspecified') {
      continue;
    }
    const entry = `${dim}:${val}`;
    if (!unique[entry]) {
      unique[entry] = true;
      index.push(entry);
    }
  }

  return index;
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
    productCategory: toKebabCase(productData?.category || 'apparel'),
    gender: toKebabCase(productData?.gender || 'unisex'),
    color: toKebabCase(productData?.color || 'neutral'),
    timeOfDay: toKebabCase(resolveTimeOfDay(localTime)),
    productId: productData?.id !== undefined ? toKebabCase(productData.id) : 'unspecified',
  };

  return {
    structured,
    tagIndex: buildFlatTagIndex(structured),
  };
}
