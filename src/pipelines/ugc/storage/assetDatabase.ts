import Dexie, { Table } from 'dexie';
import PRODUCTS from '../../../components/Data';
import {
  AdPerformanceMetrics,
  CampaignConfigRecord,
  CatalogSkuRecord,
  ProductContext,
  UgcAssetMatch,
  UgcAssetRecord,
} from '../../../types/adSchemas';
import { normalizeUgcMetadataTags } from '../services/metadataTagger';

const DIMENSION_WEIGHTS: Record<string, number> = {
  intent: 0.24,
  aesthetic: 0.22,
  friction: 0.16,
  trigger: 0.12,
  shift: 0.1,
  category: 0.08,
  gender: 0.04,
  color: 0.04,
};

export class UgcAssetDatabase extends Dexie {
  ugcAssets!: Table<UgcAssetRecord, number>;
  catalogSkus!: Table<CatalogSkuRecord, number>;
  campaigns!: Table<CampaignConfigRecord, number>;

  constructor(dbName = 'OduUgcAssetDb') {
    super(dbName);
    this.version(1).stores({
      ugcAssets: '++id, &assetId, status, *tagIndex, updatedAt',
      catalogSkus: '++id, &sku, productId, category, gender, updatedAt',
      campaigns: '++id, &campaignId, active, pipelineMode, updatedAt',
    });
  }
}

function computeCtr(impressions: number, clicks: number): number {
  if (impressions <= 0) {
    return 0;
  }
  return Number(((clicks / impressions) * 100).toFixed(2));
}

export function scoreUgcTagOverlap(
  queryTags: string[],
  candidateTags: string[]
): {
  score: number;
  matchedTags: string[];
  dimensionScores: Record<string, number>;
} {
  if (!queryTags.length || !candidateTags.length) {
    return { score: 0, matchedTags: [], dimensionScores: {} };
  }

  const candidateSet = new Set(candidateTags);
  const matchedTags: string[] = [];
  const dimensionScores: Record<string, number> = {};
  let earnedWeight = 0;
  let totalWeight = 0;

  for (let i = 0; i < queryTags.length; i += 1) {
    const tag = queryTags[i];
    const dim = tag.split(':')[0];
    const weight = DIMENSION_WEIGHTS[dim] || 0.03;
    totalWeight += weight;

    if (candidateSet.has(tag)) {
      earnedWeight += weight;
      matchedTags.push(tag);
      dimensionScores[dim] = weight;
    } else {
      dimensionScores[dim] = 0;
    }
  }

  const score = totalWeight > 0 ? Number((earnedWeight / totalWeight).toFixed(4)) : 0;
  return { score, matchedTags, dimensionScores };
}

function extractColorFromProduct(p: ProductContext): string {
  const txt = `${p.name || ''} ${p.description || ''}`.toLowerCase();
  const colors = ['brown', 'grey', 'black', 'white', 'red', 'gold'];
  for (let i = 0; i < colors.length; i += 1) {
    if (txt.includes(colors[i])) {
      return colors[i];
    }
  }
  return 'neutral';
}

export class UgcAssetRepository {
  private db: UgcAssetDatabase;
  private seeded = false;

  constructor(dbName = 'OduUgcAssetDb') {
    this.db = new UgcAssetDatabase(dbName);
  }

  async ensureSeeded(): Promise<void> {
    if (this.seeded) {
      return;
    }
    this.seeded = true;

    const skuCount = await this.db.catalogSkus.count();
    if (skuCount === 0) {
      const now = new Date().toISOString();
      const initialSkus: CatalogSkuRecord[] = (PRODUCTS as ProductContext[]).map((p) => ({
        sku: `SKU-${String(p.id).padStart(3, '0')}`,
        productId: Number(p.id),
        name: p.name || 'Apparel Item',
        description: p.description || '',
        price: Number(p.price || 0),
        gender: p.gender || 'unisex',
        category: p.category || 'clothes',
        type: p.type || 'shirt',
        color: extractColorFromProduct(p),
        img: p.img || '',
        stock: 25,
        updatedAt: now,
      }));
      await this.db.catalogSkus.bulkPut(initialSkus);
    }

    const assetCount = await this.db.ugcAssets.count();
    if (assetCount === 0) {
      const seededAssets = this.buildDefaultSeedAssets();
      for (let i = 0; i < seededAssets.length; i += 1) {
        await this.saveAsset(seededAssets[i]);
      }
    }

    const campaignCount = await this.db.campaigns.count();
    if (campaignCount === 0) {
      await this.saveCampaign({
        campaignId: 'camp-default-hybrid',
        name: 'Default Dual-Pipeline Retargeting',
        pipelineMode: 'ugc-with-generative-fallback',
        targetIntentStages: ['discovery', 'consideration', 'hesitation', 'high-intent', 'post-cart'],
        targetAesthetics: [
          'warm-earth-minimalist',
          'monochrome-editorial',
          'scandinavian-clean',
          'refined-luxury',
        ],
        targetCategories: ['clothes', 'accessories'],
        impressionCap: 5000,
        impressionsServed: 0,
        active: true,
      });
    }
  }

  private buildDefaultSeedAssets(): Array<
    Omit<UgcAssetRecord, 'id' | 'createdAt' | 'updatedAt' | 'tagIndex'>
  > {
    const specs: Array<{
      assetId: string;
      title: string;
      mediaUrl: string;
      headline: string;
      caption: string;
      ctaLabel: string;
      transcript: string;
      linkedSkus: string[];
      meta: Parameters<typeof normalizeUgcMetadataTags>[0];
      metrics: AdPerformanceMetrics;
    }> = [
      {
        assetId: 'ugc-seed-warm-shirt-fit',
        title: 'Studio Fit Check — Warm Earth Tops',
        mediaUrl: 'https://image.ibb.co/kOhL6k/img1.jpg',
        headline: 'Real fit check: breathable drape across sizes XS–XL',
        caption: 'Natural studio daylight lookbook verifying sleeve length and true-to-size cut.',
        ctaLabel: 'See Sizing & Fit',
        transcript: 'Tried the brown shirt in medium—soft cotton weave and relaxed shoulder seam.',
        linkedSkus: ['SKU-001', 'SKU-002'],
        meta: {
          intentStage: 'high-intent',
          dominantAesthetic: 'warm-earth-minimalist',
          detectedFriction: 'fit-and-sizing-uncertainty',
          recommendedCreativeShift: 'try-on-fit-review-ugc',
          emotionalTrigger: 'social-proof',
          settingContext: 'studio-natural-light',
          productCategory: 'clothes',
          gender: 'women',
          color: 'brown',
        },
        metrics: { impressions: 420, clicks: 31, ignores: 42, ctr: 7.38 },
      },
      {
        assetId: 'ugc-seed-monochrome-mens',
        title: 'Creator Capsule — Monochrome Essentials',
        mediaUrl:
          'https://images.unsplash.com/photo-1571455786673-9d9d6c194f90?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=NHwxMjA3fDA&ixlib=rb-4.1.0&q=80&w=600',
        headline: 'Three daily outfits built from one heavyweight tee',
        caption: 'Monochrome lookbook showing layering under structured jackets and casual trousers.',
        ctaLabel: 'Explore Capsule',
        transcript: 'Holds collar shape after ten washes—easy daily base layer.',
        linkedSkus: ['SKU-013', 'SKU-018'],
        meta: {
          intentStage: 'hesitation',
          dominantAesthetic: 'monochrome-editorial',
          detectedFriction: 'price-value-hesitation',
          recommendedCreativeShift: 'real-wear-versatility-clip',
          emotionalTrigger: 'trust',
          settingContext: 'urban-daylight',
          productCategory: 'clothes',
          gender: 'men',
          color: 'black',
        },
        metrics: { impressions: 380, clicks: 24, ignores: 39, ctr: 6.32 },
      },
      {
        assetId: 'ugc-seed-accessories-detail',
        title: 'Macro Detail — Gold Watch & Pearl Finish',
        mediaUrl:
          'https://images.pexels.com/photos/69046/watch-wrist-watch-packshot-time-69046.jpeg?w=1260&h=750&auto=compress&cs=tinysrgb',
        headline: 'Up-close clasp and brushed gold case inspection',
        caption: 'Customer macro reel verifying hardware weight, clasp security, and box packaging.',
        ctaLabel: 'Inspect Piece',
        transcript: 'Subtle brushed finish without glare—easy 30-day return coverage included.',
        linkedSkus: ['SKU-011', 'SKU-012'],
        meta: {
          intentStage: 'post-cart',
          dominantAesthetic: 'refined-luxury',
          detectedFriction: 'checkout-reassurance',
          recommendedCreativeShift: 'unboxing-and-fabric-quality-proof',
          emotionalTrigger: 'confidence',
          settingContext: 'macro-tabletop',
          productCategory: 'accessories',
          gender: 'women',
          color: 'gold',
        },
        metrics: { impressions: 290, clicks: 25, ignores: 19, ctr: 8.62 },
      },
    ];

    return specs.map((spec) => ({
      assetId: spec.assetId,
      title: spec.title,
      payload: {
        mediaType: 'image',
        mediaUrl: spec.mediaUrl,
        thumbnailUrl: spec.mediaUrl,
        headline: spec.headline,
        caption: spec.caption,
        ctaLabel: spec.ctaLabel,
        transcript: spec.transcript,
        linkedSkus: spec.linkedSkus,
      },
      tags: normalizeUgcMetadataTags(spec.meta).tags,
      metrics: spec.metrics,
      status: 'approved',
      source: 'seeded',
    }));
  }

  /* ---------------- UGC Asset CRUD & Matching ---------------- */

  async saveAsset(
    record: Omit<UgcAssetRecord, 'id' | 'createdAt' | 'updatedAt' | 'tagIndex' | 'metrics'> & {
      metrics?: AdPerformanceMetrics;
      tagIndex?: string[];
    }
  ): Promise<UgcAssetRecord> {
    const now = new Date().toISOString();
    const existing = await this.db.ugcAssets
      .where('assetId')
      .equals(record.assetId)
      .first();

    const normalized = normalizeUgcMetadataTags(record.tags);
    const fullRecord: UgcAssetRecord = {
      ...record,
      id: existing?.id,
      tags: normalized.tags,
      tagIndex:
        record.tagIndex && record.tagIndex.length > 0
          ? record.tagIndex
          : normalized.tagIndex,
      metrics: record.metrics || existing?.metrics || {
        impressions: 0,
        clicks: 0,
        ignores: 0,
        ctr: 0,
      },
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    const id = await this.db.ugcAssets.put(fullRecord);
    return { ...fullRecord, id };
  }

  async listAssets(statusFilter?: UgcAssetRecord['status']): Promise<UgcAssetRecord[]> {
    const all = await this.db.ugcAssets.orderBy('updatedAt').reverse().toArray();
    if (!statusFilter) {
      return all;
    }
    return all.filter((item) => item.status === statusFilter);
  }

  async getAssetById(assetId: string): Promise<UgcAssetRecord | undefined> {
    return this.db.ugcAssets.where('assetId').equals(assetId).first();
  }

  async deleteAsset(assetId: string): Promise<void> {
    await this.db.ugcAssets.where('assetId').equals(assetId).delete();
  }

  async findBestMatchingAsset(
    queryTagIndex: string[],
    options: { approvedOnly?: boolean } = { approvedOnly: true }
  ): Promise<UgcAssetMatch | null> {
    if (!queryTagIndex.length) {
      return null;
    }

    let candidates = await this.db.ugcAssets
      .where('tagIndex')
      .anyOf(queryTagIndex)
      .distinct()
      .toArray();

    if (options.approvedOnly !== false) {
      candidates = candidates.filter((c) => c.status === 'approved');
    }

    if (!candidates.length) {
      return null;
    }

    let best: UgcAssetMatch | null = null;
    for (let i = 0; i < candidates.length; i += 1) {
      const candidate = candidates[i];
      const { score, matchedTags, dimensionScores } = scoreUgcTagOverlap(
        queryTagIndex,
        candidate.tagIndex
      );
      if (!best || score > best.score) {
        best = { asset: candidate, score, matchedTags, dimensionScores };
      }
    }

    return best;
  }

  async recordImpression(assetId: string): Promise<UgcAssetRecord | undefined> {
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
    await this.db.ugcAssets.update(record.id, {
      metrics,
      updatedAt: new Date().toISOString(),
    });
    return { ...record, metrics };
  }

  async recordClick(assetId: string): Promise<UgcAssetRecord | undefined> {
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
    await this.db.ugcAssets.update(record.id, {
      metrics,
      updatedAt: new Date().toISOString(),
    });
    return { ...record, metrics };
  }

  async recordIgnore(assetId: string): Promise<UgcAssetRecord | undefined> {
    const record = await this.getAssetById(assetId);
    if (!record || record.id === undefined) {
      return undefined;
    }
    const metrics: AdPerformanceMetrics = {
      ...record.metrics,
      ignores: record.metrics.ignores + 1,
    };
    await this.db.ugcAssets.update(record.id, {
      metrics,
      updatedAt: new Date().toISOString(),
    });
    return { ...record, metrics };
  }

  /* ---------------- Product Catalog SKU Manager ---------------- */

  async listCatalogSkus(): Promise<CatalogSkuRecord[]> {
    return this.db.catalogSkus.orderBy('sku').toArray();
  }

  async bulkUpsertSkus(
    skus: Array<Omit<CatalogSkuRecord, 'id' | 'updatedAt'>>
  ): Promise<number> {
    const now = new Date().toISOString();
    const existingList = await this.db.catalogSkus.toArray();
    const idBySku: Record<string, number | undefined> = {};
    for (let i = 0; i < existingList.length; i += 1) {
      idBySku[existingList[i].sku] = existingList[i].id;
    }

    const records: CatalogSkuRecord[] = skus.map((item) => ({
      ...item,
      id: idBySku[item.sku],
      updatedAt: now,
    }));

    await this.db.catalogSkus.bulkPut(records);
    return records.length;
  }

  async deleteSku(sku: string): Promise<void> {
    await this.db.catalogSkus.where('sku').equals(sku).delete();
  }

  /* ---------------- Campaign Configurator ---------------- */

  async listCampaigns(): Promise<CampaignConfigRecord[]> {
    return this.db.campaigns.orderBy('updatedAt').reverse().toArray();
  }

  async getActiveCampaign(): Promise<CampaignConfigRecord | undefined> {
    const all = await this.db.campaigns.toArray();
    return all.find((c) => c.active);
  }

  async saveCampaign(
    config: Omit<CampaignConfigRecord, 'id' | 'updatedAt'>
  ): Promise<CampaignConfigRecord> {
    const now = new Date().toISOString();
    const existing = await this.db.campaigns
      .where('campaignId')
      .equals(config.campaignId)
      .first();

    if (config.active) {
      const others = await this.db.campaigns.toArray();
      for (let i = 0; i < others.length; i += 1) {
        if (others[i].campaignId !== config.campaignId && others[i].active && others[i].id !== undefined) {
          await this.db.campaigns.update(others[i].id as number, { active: false });
        }
      }
    }

    const fullRecord: CampaignConfigRecord = {
      ...config,
      id: existing?.id,
      updatedAt: now,
    };
    const id = await this.db.campaigns.put(fullRecord);
    return { ...fullRecord, id };
  }

  async incrementCampaignImpression(campaignId: string): Promise<void> {
    const existing = await this.db.campaigns
      .where('campaignId')
      .equals(campaignId)
      .first();
    if (!existing || existing.id === undefined) {
      return;
    }
    await this.db.campaigns.update(existing.id, {
      impressionsServed: existing.impressionsServed + 1,
      updatedAt: new Date().toISOString(),
    });
  }

  async clearAll(): Promise<void> {
    await this.db.ugcAssets.clear();
    await this.db.catalogSkus.clear();
    await this.db.campaigns.clear();
    this.seeded = false;
  }
}

export const assetDatabase = new UgcAssetRepository();
export default assetDatabase;
