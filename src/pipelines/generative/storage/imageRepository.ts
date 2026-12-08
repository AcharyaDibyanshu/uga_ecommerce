import Dexie, { Table } from 'dexie';
import {
  AdPerformanceMetrics,
  GenerativeAdAssetRecord,
} from '../../../types/adSchemas';

const DIMENSION_WEIGHTS: Record<string, number> = {
  intent: 0.24,
  aesthetic: 0.2,
  friction: 0.16,
  shift: 0.12,
  category: 0.12,
  gender: 0.06,
  color: 0.06,
  'time-of-day': 0.04,
};

export interface GenerativeAssetMatch {
  asset: GenerativeAdAssetRecord;
  score: number;
  matchedTags: string[];
}

export class GenerativeAdDatabase extends Dexie {
  generativeAssets!: Table<GenerativeAdAssetRecord, number>;

  constructor(dbName = 'OduGenerativeAdDb') {
    super(dbName);
    this.version(1).stores({
      generativeAssets: '++id, &assetId, *tagIndex, updatedAt',
    });
  }
}

function computeCtr(impressions: number, clicks: number): number {
  if (impressions <= 0) {
    return 0;
  }
  return Number(((clicks / impressions) * 100).toFixed(2));
}

export function scoreTagOverlap(
  queryTags: string[],
  candidateTags: string[]
): { score: number; matchedTags: string[] } {
  if (!queryTags.length || !candidateTags.length) {
    return { score: 0, matchedTags: [] };
  }

  const candidateSet = new Set(candidateTags);
  const matchedTags: string[] = [];
  let earnedWeight = 0;
  let totalWeight = 0;

  for (let i = 0; i < queryTags.length; i += 1) {
    const tag = queryTags[i];
    const dim = tag.split(':')[0];
    const weight = DIMENSION_WEIGHTS[dim] || 0.04;
    totalWeight += weight;
    if (candidateSet.has(tag)) {
      earnedWeight += weight;
      matchedTags.push(tag);
    }
  }

  const score = totalWeight > 0 ? Number((earnedWeight / totalWeight).toFixed(4)) : 0;
  return { score, matchedTags };
}

export class GenerativeImageRepository {
  private db: GenerativeAdDatabase;

  constructor(dbName = 'OduGenerativeAdDb') {
    this.db = new GenerativeAdDatabase(dbName);
  }

  async saveAsset(
    record: Omit<GenerativeAdAssetRecord, 'id' | 'createdAt' | 'updatedAt' | 'metrics'> & {
      metrics?: AdPerformanceMetrics;
    }
  ): Promise<GenerativeAdAssetRecord> {
    const now = new Date().toISOString();
    const existing = await this.db.generativeAssets
      .where('assetId')
      .equals(record.assetId)
      .first();

    const fullRecord: GenerativeAdAssetRecord = {
      ...record,
      id: existing?.id,
      metrics: record.metrics || existing?.metrics || {
        impressions: 0,
        clicks: 0,
        ignores: 0,
        ctr: 0,
      },
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    const id = await this.db.generativeAssets.put(fullRecord);
    return { ...fullRecord, id };
  }

  async listAssets(): Promise<GenerativeAdAssetRecord[]> {
    return this.db.generativeAssets.orderBy('updatedAt').reverse().toArray();
  }

  async getAssetById(assetId: string): Promise<GenerativeAdAssetRecord | undefined> {
    return this.db.generativeAssets.where('assetId').equals(assetId).first();
  }

  async deleteAsset(assetId: string): Promise<void> {
    await this.db.generativeAssets.where('assetId').equals(assetId).delete();
  }

  async findBestMatchingAsset(
    queryTagIndex: string[]
  ): Promise<GenerativeAssetMatch | null> {
    if (!queryTagIndex.length) {
      return null;
    }

    const candidates = await this.db.generativeAssets
      .where('tagIndex')
      .anyOf(queryTagIndex)
      .distinct()
      .toArray();

    if (!candidates.length) {
      return null;
    }

    let best: GenerativeAssetMatch | null = null;
    for (let i = 0; i < candidates.length; i += 1) {
      const candidate = candidates[i];
      const { score, matchedTags } = scoreTagOverlap(queryTagIndex, candidate.tagIndex);
      if (!best || score > best.score) {
        best = { asset: candidate, score, matchedTags };
      }
    }

    return best;
  }

  async recordImpression(assetId: string): Promise<GenerativeAdAssetRecord | undefined> {
    const record = await this.getAssetById(assetId);
    if (!record || record.id === undefined) {
      return undefined;
    }
    const impressions = record.metrics.impressions + 1;
    const metrics: AdPerformanceMetrics = {
      ...record.metrics,
      impressions,
      ctr: computeCtr(impressions, record.metrics.clicks),
    };
    await this.db.generativeAssets.update(record.id, {
      metrics,
      updatedAt: new Date().toISOString(),
    });
    return { ...record, metrics };
  }

  async recordClick(assetId: string): Promise<GenerativeAdAssetRecord | undefined> {
    const record = await this.getAssetById(assetId);
    if (!record || record.id === undefined) {
      return undefined;
    }
    const clicks = record.metrics.clicks + 1;
    const impressions = Math.max(record.metrics.impressions, clicks);
    const metrics: AdPerformanceMetrics = {
      ...record.metrics,
      impressions,
      clicks,
      ctr: computeCtr(impressions, clicks),
    };
    await this.db.generativeAssets.update(record.id, {
      metrics,
      updatedAt: new Date().toISOString(),
    });
    return { ...record, metrics };
  }

  async recordIgnore(assetId: string): Promise<GenerativeAdAssetRecord | undefined> {
    const record = await this.getAssetById(assetId);
    if (!record || record.id === undefined) {
      return undefined;
    }
    const metrics: AdPerformanceMetrics = {
      ...record.metrics,
      ignores: record.metrics.ignores + 1,
    };
    await this.db.generativeAssets.update(record.id, {
      metrics,
      updatedAt: new Date().toISOString(),
    });
    return { ...record, metrics };
  }

  async clearAll(): Promise<void> {
    await this.db.generativeAssets.clear();
  }
}

export const imageRepository = new GenerativeImageRepository();
export default imageRepository;
