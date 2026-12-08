import {
  GenerativeOrchestrationResult,
  ProductContext,
} from '../../../types/adSchemas';
import { analyzeBehaviorPattern } from '../services/analysisEngine';
import { behaviorTracker } from '../services/behaviorTracker';
import { generateAdImage } from '../services/imageGenerator';
import {
  adaptCreativeCopy,
  buildGenerativePromptPayload,
} from '../services/promptEngine';
import { generateNormalizedTags } from '../services/taggingEngine';
import { imageRepository } from '../storage/imageRepository';

export const EXACT_REUSE_THRESHOLD = 0.85;
export const COPY_ADAPTATION_THRESHOLD = 0.6;

export async function runGenerativePipeline(
  explicitProduct?: ProductContext,
  localTime: Date = new Date()
): Promise<GenerativeOrchestrationResult> {
  const startedAt = Date.now();
  const recentEvents = behaviorTracker.getRecentEvents();
  const productData = explicitProduct || behaviorTracker.getActiveProductContext();

  // 1. LLM #1 Behavioral Pattern Analysis
  const profile = await analyzeBehaviorPattern(recentEvents, productData);

  // 2. Normalized Kebab-Case Tagging & Flat Multi-Entry Index
  const tagOutput = generateNormalizedTags(profile, productData, localTime);

  // 3. Candidate Evaluation in Dexie IndexedDB
  const candidate = await imageRepository.findBestMatchingAsset(tagOutput.tagIndex);

  if (candidate && candidate.score >= EXACT_REUSE_THRESHOLD) {
    return {
      pipeline: 'generative',
      decision: 'exact-reuse',
      similarityScore: candidate.score,
      asset: candidate.asset,
      profile,
      tagOutput,
      latencyMs: Date.now() - startedAt,
    };
  }

  if (candidate && candidate.score >= COPY_ADAPTATION_THRESHOLD) {
    const adaptedCreative = adaptCreativeCopy(
      candidate.asset.creative,
      profile,
      tagOutput,
      productData
    );
    const adaptedAssetId = `gen-adapt-${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 6)}`;

    const saved = await imageRepository.saveAsset({
      assetId: adaptedAssetId,
      creative: adaptedCreative,
      tags: tagOutput.structured,
      tagIndex: tagOutput.tagIndex,
    });

    return {
      pipeline: 'generative',
      decision: 'copy-adaptation',
      similarityScore: candidate.score,
      asset: saved,
      profile,
      tagOutput,
      latencyMs: Date.now() - startedAt,
    };
  }

  // 4. Full Generative Pipeline Execution (Prompt + Image Generation + Dexie Persistence)
  const promptDraft = buildGenerativePromptPayload(profile, tagOutput, productData);
  const generated = await generateAdImage(promptDraft.imagePrompt);
  const newAssetId = `gen-full-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;

  const saved = await imageRepository.saveAsset({
    assetId: newAssetId,
    creative: {
      ...promptDraft,
      imageUrl: generated.imageUrl,
    },
    tags: tagOutput.structured,
    tagIndex: tagOutput.tagIndex,
  });

  return {
    pipeline: 'generative',
    decision: 'full-generation',
    similarityScore: candidate ? candidate.score : 0,
    asset: saved,
    profile,
    tagOutput,
    latencyMs: Date.now() - startedAt,
  };
}
