import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { runGenerativePipeline } from '../pipelines/generative/orchestrator/generativeOrchestrator';
import {
  recordBannerClick,
  recordBannerIgnore,
  recordBannerImpression,
  runUgcPipeline,
} from '../pipelines/ugc/orchestrator/ugcOrchestrator';
import { OrchestratedBannerAd, ProductContext } from '../types/adSchemas';
import PRODUCTS from './Data';
import './DynamicAdBanner.css';

interface DynamicAdBannerProps {
  productContext?: ProductContext;
}

function pickCatalogProduct(
  explicit?: ProductContext,
  excludeProductId?: string
): ProductContext {
  if (explicit) {
    return explicit;
  }
  const list = PRODUCTS as ProductContext[];
  const candidates = excludeProductId
    ? list.filter((p) => String(p.id) !== String(excludeProductId))
    : list;
  const pool = candidates.length ? candidates : list;
  const idx = Math.floor(Math.random() * pool.length);
  return pool[idx];
}

const DynamicAdBanner: React.FC<DynamicAdBannerProps> = ({ productContext }) => {
  const [ad, setAd] = useState<OrchestratedBannerAd | null>(null);
  const [dismissed, setDismissed] = useState<boolean>(false);
  const [mediaFailed, setMediaFailed] = useState<boolean>(false);
  const [showXai, setShowXai] = useState<boolean>(false);
  const lastProductIdRef = useRef<string | undefined>(undefined);
  const trackedImpressionId = useRef<string | null>(null);

  const loadRecommendation = useCallback(
    async (rotateDifferent = false) => {
      setMediaFailed(false);
      try {
        const chosen = pickCatalogProduct(
          productContext,
          rotateDifferent ? lastProductIdRef.current : undefined
        );
        lastProductIdRef.current =
          chosen.id !== undefined ? String(chosen.id) : undefined;

        // Generate a real-time catalog-adapted ad variation when rotating or on storefront
        if (rotateDifferent) {
          const gen = await runGenerativePipeline(chosen, new Date());
          setAd({
            adId: `rt-${gen.asset.assetId}-${Date.now().toString(36)}`,
            pipeline: 'generative',
            decision: gen.decision,
            similarityScore: gen.similarityScore,
            mediaType: 'image',
            mediaUrl: gen.asset.creative.imageUrl,
            thumbnailUrl: chosen.img,
            headline: gen.asset.creative.headline,
            bodyCopy: gen.asset.creative.subheadline,
            ctaLabel: gen.asset.creative.ctaLabel,
            targetPath: chosen.id ? `/products/${chosen.id}` : '/women',
            profile: gen.profile,
            matchedTags: gen.tagOutput.tagIndex,
            tagIndex: gen.tagOutput.tagIndex,
            assetId: gen.asset.assetId,
            metrics: gen.asset.metrics,
          });
          return;
        }

        const result = await runUgcPipeline(chosen);
        if (result) {
          setAd({
            ...result,
            thumbnailUrl: result.thumbnailUrl || chosen.img,
          });
        }
      } catch {
        // Keep clean silent fallback if offline storage unavailable
      }
    },
    [productContext]
  );

  useEffect(() => {
    setDismissed(false);
    trackedImpressionId.current = null;
    loadRecommendation(false);
  }, [loadRecommendation]);

  useEffect(() => {
    if (ad && trackedImpressionId.current !== ad.adId) {
      trackedImpressionId.current = ad.adId;
      recordBannerImpression(ad).catch(() => {});
    }
  }, [ad]);

  if (dismissed || !ad) {
    return null;
  }

  const imageSrc = mediaFailed
    ? ad.thumbnailUrl || (PRODUCTS[0] && PRODUCTS[0].img) || ''
    : ad.mediaUrl;

  return (
    <aside className="bottom-ad-slot" aria-label="Recommended product advertisement">
      <div className="bottom-ad-card">
        <div className="bottom-ad-left">
          <div className="bottom-ad-thumb">
            {ad.mediaType === 'video' && !mediaFailed ? (
              <video
                src={ad.mediaUrl}
                poster={ad.thumbnailUrl}
                muted
                playsInline
                onError={() => setMediaFailed(true)}
              />
            ) : (
              <img
                src={imageSrc}
                alt={ad.headline}
                onError={() => setMediaFailed(true)}
              />
            )}
          </div>

          <div className="bottom-ad-content">
            <div className="bottom-ad-topline">
              <span className="bottom-ad-badge">Ad</span>
              <span>{ad.pipeline === 'generative' ? 'Real-Time Adapted' : 'Catalog Match'}</span>
              <span>•</span>
              <span>{Math.round(ad.similarityScore * 100)}% fit</span>
            </div>
            <h4 className="bottom-ad-title">{ad.headline}</h4>
            <p className="bottom-ad-desc">{ad.bodyCopy}</p>
          </div>
        </div>

        <div className="bottom-ad-actions">
          <Link
            to={ad.targetPath}
            className="bottom-ad-cta"
            onClick={() => {
              recordBannerClick(ad).catch(() => {});
            }}
          >
            {ad.ctaLabel}
          </Link>
          <button
            type="button"
            className="bottom-ad-icon-btn"
            onClick={() => setShowXai((prev) => !prev)}
          >
            {showXai ? 'Hide XAI' : 'Why this ad?'}
          </button>
          <button
            type="button"
            className="bottom-ad-icon-btn"
            onClick={() => {
              trackedImpressionId.current = null;
              loadRecommendation(true);
            }}
          >
            Next Ad
          </button>
          <button
            type="button"
            className="bottom-ad-icon-btn"
            aria-label="Close ad"
            onClick={() => {
              setDismissed(true);
              recordBannerIgnore(ad).catch(() => {});
            }}
          >
            ✕
          </button>
        </div>
      </div>

      {showXai && (
        <div className="bottom-ad-xai">
          <strong>XAI Ad &amp; Tag Explanation:</strong>
          <ul>
            <li>
              <code>intent:{ad.profile.intentStage}</code> — Inferred from live browsing &amp; cart behavior ({Math.round(ad.profile.confidence * 100)}% confidence).
            </li>
            <li>
              <code>aesthetic:{ad.profile.dominantAesthetic}</code> — Adapted to match active catalog color &amp; visual style.
            </li>
            <li>
              <code>friction:{ad.profile.detectedFriction}</code> — Addressed via {ad.profile.recommendedCreativeShift.replace(/-/g, ' ')}.
            </li>
          </ul>
        </div>
      )}
    </aside>
  );
};

export default DynamicAdBanner;
