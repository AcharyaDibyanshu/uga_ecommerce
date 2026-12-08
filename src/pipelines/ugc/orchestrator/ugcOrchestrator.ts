import {
  OrchestratedBannerAd,
  ProductContext,
} from '../../../types/adSchemas';
import { syncToExternalControlPlane } from '../../externalBridge';
import { runGenerativePipeline } from '../../generative/orchestrator/generativeOrchestrator';
import { imageRepository } from '../../generative/storage/imageRepository';
import { analyzeBehaviorPattern } from '../services/intentAnalyzer';
import { interactionTracker } from '../services/interactionTracker';
import { generateNormalizedTags } from '../services/metadataTagger';
import { assetDatabase } from '../storage/assetDatabase';

export const UGC_MATCH_THRESHOLD = 0.35;

function isCampaignEligible(
  campaign: Awaited<ReturnType<typeof assetDatabase.getActiveCampaign>>,
  intentStage: string,
  productCategory: string,
  dominantAesthetic: string
): boolean {
  if (!campaign) {
    return true;
  }
  if (campaign.impressionCap > 0 && campaign.impressionsServed >= campaign.impressionCap) {
    return false;
  }
  if (
    campaign.targetIntentStages.length > 0 &&
    !campaign.targetIntentStages.includes(intentStage as any)
  ) {
    return false;
  }
  if (
    campaign.targetCategories.length > 0 &&
    !campaign.targetCategories.includes(productCategory)
  ) {
    return false;
  }
  if (
    campaign.targetAesthetics.length > 0 &&
    dominantAesthetic !== 'modern-everyday' &&
    !campaign.targetAesthetics.includes(dominantAesthetic)
  ) {
    return false;
  }
  return true;
}

export async function runUgcPipeline(
  explicitProduct?: ProductContext,
  localTime: Date = new Date()
): Promise<OrchestratedBannerAd | null> {
  await assetDatabase.ensureSeeded();

  const campaign = await assetDatabase.getActiveCampaign();
  if (campaign && campaign.impressionCap > 0 && campaign.impressionsServed >= campaign.impressionCap) {
    return null;
  }

  const events = interactionTracker.getRecentEvents();
  const productData = explicitProduct || interactionTracker.getActiveProductContext();

  // 1. LLM #1 Intent Analysis from UGC telemetry
  const profile = await analyzeBehaviorPattern(events, productData);

  // 2. Normalize profile + product + timeOfDay into kebab-case & flat tagIndex
  const tagOutput = generateNormalizedTags(profile, productData, localTime);

  if (
    !isCampaignEligible(
      campaign,
      profile.intentStage,
      tagOutput.structured.productCategory,
      tagOutput.structured.dominantAesthetic
    )
  ) {
    return null;
  }

  const pipelineMode = campaign?.pipelineMode || 'ugc-with-generative-fallback';

  // If seller configured generative-only mode, delegate straight to Generative pipeline
  if (pipelineMode === 'generative-only') {
    const genResult = await runGenerativePipeline(productData, localTime);
    return {
      adId: `banner-${genResult.asset.assetId}`,
      pipeline: 'generative',
      decision: genResult.decision,
      similarityScore: genResult.similarityScore,
      mediaType: 'image',
      mediaUrl: genResult.asset.creative.imageUrl,
      headline: genResult.asset.creative.headline,
      bodyCopy: genResult.asset.creative.subheadline,
      ctaLabel: genResult.asset.creative.ctaLabel,
      targetPath: genResult.asset.creative.productId
        ? `/products/${genResult.asset.creative.productId}`
        : '/women',
      profile: genResult.profile,
      matchedTags: genResult.tagOutput.tagIndex,
      tagIndex: genResult.tagOutput.tagIndex,
      campaignId: campaign?.campaignId,
      assetId: genResult.asset.assetId,
      metrics: genResult.asset.metrics,
    };
  }

  // 3. Query UGC Repository using weighted multi-tag similarity
  const bestMatch = await assetDatabase.findBestMatchingAsset(tagOutput.tagIndex, {
    approvedOnly: true,
  });

  if (bestMatch && (bestMatch.score >= UGC_MATCH_THRESHOLD || pipelineMode === 'ugc-only')) {
    const linkedSku = bestMatch.asset.payload.linkedSkus[0];
    let targetPath = '/women';
    if (linkedSku) {
      const numericId = Number(linkedSku.replace(/[^0-9]/g, ''));
      if (numericId > 0) {
        targetPath = `/products/${numericId}`;
      }
    } else if (bestMatch.asset.tags.gender === 'men') {
      targetPath = '/men';
    } else if (bestMatch.asset.tags.productCategory === 'accessories') {
      targetPath = '/accessories';
    }

    return {
      adId: `banner-${bestMatch.asset.assetId}`,
      pipeline: 'ugc',
      decision: 'ugc-matched',
      similarityScore: bestMatch.score,
      mediaType: bestMatch.asset.payload.mediaType,
      mediaUrl: bestMatch.asset.payload.mediaUrl,
      thumbnailUrl: bestMatch.asset.payload.thumbnailUrl,
      headline: bestMatch.asset.payload.headline,
      bodyCopy: bestMatch.asset.payload.caption,
      ctaLabel: bestMatch.asset.payload.ctaLabel,
      targetPath,
      profile,
      matchedTags: bestMatch.matchedTags,
      tagIndex: bestMatch.asset.tagIndex,
      campaignId: campaign?.campaignId,
      assetId: bestMatch.asset.assetId,
      metrics: bestMatch.asset.metrics,
    };
  }

  // 4. Generative fallback when UGC score is below threshold
  if (pipelineMode === 'ugc-with-generative-fallback') {
    const genResult = await runGenerativePipeline(productData, localTime);
    return {
      adId: `banner-${genResult.asset.assetId}`,
      pipeline: 'generative',
      decision: 'ugc-fallback-generative',
      similarityScore: genResult.similarityScore,
      mediaType: 'image',
      mediaUrl: genResult.asset.creative.imageUrl,
      headline: genResult.asset.creative.headline,
      bodyCopy: genResult.asset.creative.subheadline,
      ctaLabel: genResult.asset.creative.ctaLabel,
      targetPath: genResult.asset.creative.productId
        ? `/products/${genResult.asset.creative.productId}`
        : '/women',
      profile: genResult.profile,
      matchedTags: genResult.tagOutput.tagIndex,
      tagIndex: genResult.tagOutput.tagIndex,
      campaignId: campaign?.campaignId,
      assetId: genResult.asset.assetId,
      metrics: genResult.asset.metrics,
    };
  }

  return null;
}

export async function recordBannerImpression(ad: OrchestratedBannerAd): Promise<void> {
  if (ad.pipeline === 'ugc') {
    await assetDatabase.recordImpression(ad.assetId);
  } else {
    await imageRepository.recordImpression(ad.assetId);
  }
  if (ad.campaignId) {
    await assetDatabase.incrementCampaignImpression(ad.campaignId);
  }
  syncToExternalControlPlane('/api/pipelines/metrics', {
    pipeline: ad.pipeline,
    assetId: ad.assetId,
    metricType: 'impression',
  });
}

export async function recordBannerClick(ad: OrchestratedBannerAd): Promise<void> {
  if (ad.pipeline === 'ugc') {
    await assetDatabase.recordClick(ad.assetId);
  } else {
    await imageRepository.recordClick(ad.assetId);
  }
  syncToExternalControlPlane('/api/pipelines/metrics', {
    pipeline: ad.pipeline,
    assetId: ad.assetId,
    metricType: 'click',
  });
}

export async function recordBannerIgnore(ad: OrchestratedBannerAd): Promise<void> {
  if (ad.pipeline === 'ugc') {
    await assetDatabase.recordIgnore(ad.assetId);
  } else {
    await imageRepository.recordIgnore(ad.assetId);
  }
  syncToExternalControlPlane('/api/pipelines/metrics', {
    pipeline: ad.pipeline,
    assetId: ad.assetId,
    metricType: 'ignore',
  });
}
