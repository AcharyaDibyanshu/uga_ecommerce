import {
  BehaviorAnalysisProfile,
  GenerativeCreativePayload,
  ProductContext,
  TaggedProfileOutput,
} from '../../../types/adSchemas';

const COPY_BY_SHIFT: Record<string, { headline: string; ctaLabel: string }> = {
  'free-returns-and-quality-guarantee': {
    headline: 'Tailored to last. 30-day effortless returns.',
    ctaLabel: 'Complete Order',
  },
  'fit-detail-social-proof': {
    headline: 'Rated 4.9/5 for everyday drape and true-to-size fit.',
    ctaLabel: 'View Fit Details',
  },
  'value-comparison-and-styling-versatility': {
    headline: 'Three effortless pairings from one essential piece.',
    ctaLabel: 'Explore Styling',
  },
  'complete-the-look-styling': {
    headline: 'Build a refined capsule around your current pick.',
    ctaLabel: 'Shop the Look',
  },
  'editorial-collection-showcase': {
    headline: 'Curated seasonal essentials in calm tones.',
    ctaLabel: 'Browse Collection',
  },
};

export function buildGenerativePromptPayload(
  profile: BehaviorAnalysisProfile,
  tags: TaggedProfileOutput,
  product?: ProductContext
): Omit<GenerativeCreativePayload, 'imageUrl'> {
  const productName = product?.name || 'Signature Apparel Piece';
  const color = tags.structured.color !== 'neutral' ? tags.structured.color : 'neutral';
  const aesthetic = tags.structured.dominantAesthetic.replace(/-/g, ' ');
  const shift = tags.structured.recommendedCreativeShift;
  const copyTemplate =
    COPY_BY_SHIFT[shift] || COPY_BY_SHIFT['editorial-collection-showcase'];

  const imagePrompt = [
    `Editorial ecommerce campaign photography featuring ${productName}`,
    `in ${color} palette`,
    `${aesthetic} styling`,
    `${tags.structured.timeOfDay.replace(/-/g, ' ')} studio natural lighting`,
    'clean architectural backdrop, tactile fabric detail, no overlaid text, 35mm film grain',
  ].join(', ');

  const priceNote =
    typeof product?.price === 'number' ? ` — $${product.price.toFixed(2)}` : '';

  return {
    headline: `${productName}: ${copyTemplate.headline}`,
    subheadline: `Selected for ${profile.intentStage.replace(/-/g, ' ')} intent • ${profile.detectedFriction.replace(/-/g, ' ')}${priceNote}`,
    ctaLabel: copyTemplate.ctaLabel,
    imagePrompt,
    productId: product?.id !== undefined ? String(product.id) : undefined,
    productName,
  };
}

export function adaptCreativeCopy(
  existingCreative: GenerativeCreativePayload,
  profile: BehaviorAnalysisProfile,
  tags: TaggedProfileOutput,
  product?: ProductContext
): GenerativeCreativePayload {
  const adapted = buildGenerativePromptPayload(profile, tags, product);
  return {
    ...existingCreative,
    headline: adapted.headline,
    subheadline: adapted.subheadline,
    ctaLabel: adapted.ctaLabel,
    productId: adapted.productId || existingCreative.productId,
    productName: adapted.productName || existingCreative.productName,
  };
}
