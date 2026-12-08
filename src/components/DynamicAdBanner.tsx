import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  recordBannerClick,
  recordBannerIgnore,
  recordBannerImpression,
  runUgcPipeline,
} from '../pipelines/ugc/orchestrator/ugcOrchestrator';
import { OrchestratedBannerAd, ProductContext } from '../types/adSchemas';
import './DynamicAdBanner.css';

interface DynamicAdBannerProps {
  productContext?: ProductContext;
  fallbackImageUrl?: string;
}

const DEFAULT_FALLBACK_IMG = 'https://image.ibb.co/kOhL6k/img1.jpg';

const DECISION_LABELS: Record<string, string> = {
  'ugc-matched': 'UGC MATCHED',
  'ugc-fallback-generative': 'GENERATIVE FALLBACK',
  'exact-reuse': 'GENERATIVE REUSE',
  'copy-adaptation': 'COPY ADAPTATION',
  'full-generation': 'REAL-TIME GENERATED',
};

const DynamicAdBanner: React.FC<DynamicAdBannerProps> = ({
  productContext,
  fallbackImageUrl = DEFAULT_FALLBACK_IMG,
}) => {
  const [ad, setAd] = useState<OrchestratedBannerAd | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [dismissed, setDismissed] = useState<boolean>(false);
  const [mediaFailed, setMediaFailed] = useState<boolean>(false);
  const [showXai, setShowXai] = useState<boolean>(false);
  const trackedImpressionId = useRef<string | null>(null);

  const loadRecommendation = useCallback(async () => {
    setLoading(true);
    setMediaFailed(false);
    try {
      const result = await runUgcPipeline(productContext);
      setAd(result);
    } catch {
      setAd(null);
    } finally {
      setLoading(false);
    }
  }, [productContext]);

  useEffect(() => {
    setDismissed(false);
    trackedImpressionId.current = null;
    loadRecommendation();
  }, [loadRecommendation]);

  useEffect(() => {
    if (ad && trackedImpressionId.current !== ad.adId) {
      trackedImpressionId.current = ad.adId;
      recordBannerImpression(ad).catch(() => {});
    }
  }, [ad]);

  if (dismissed) {
    return null;
  }

  if (loading && !ad) {
    return (
      <aside className="dynamic-ad-banner dynamic-ad-banner--loading" aria-live="polite">
        <span>Selecting tailored storefront highlight...</span>
      </aside>
    );
  }

  if (!ad) {
    return null;
  }

  const resolvedImageSrc = mediaFailed
    ? productContext?.img || fallbackImageUrl
    : ad.mediaUrl;
  const matchPercent = Math.round(ad.similarityScore * 100);
  const decisionLabel = DECISION_LABELS[ad.decision] || ad.pipeline.toUpperCase();

  return (
    <aside className="dynamic-ad-banner" data-ad-id={ad.adId} data-pipeline={ad.pipeline}>
      <div className="dynamic-ad-media">
        {ad.mediaType === 'video' && !mediaFailed ? (
          <video
            src={ad.mediaUrl}
            poster={ad.thumbnailUrl}
            controls
            muted
            playsInline
            onError={() => setMediaFailed(true)}
          />
        ) : (
          <img
            src={resolvedImageSrc}
            alt={ad.headline}
            onError={() => setMediaFailed(true)}
          />
        )}
      </div>

      <div className="dynamic-ad-body">
        <div>
          <div className="dynamic-ad-meta">
            <div className="dynamic-ad-meta-left">
              <span className="dynamic-ad-pill">{decisionLabel}</span>
              <span>Match {matchPercent}%</span>
              <span>Intent: {ad.profile.intentStage}</span>
            </div>
            <button
              type="button"
              className="dynamic-ad-text-btn"
              onClick={() => {
                setDismissed(true);
                recordBannerIgnore(ad).catch(() => {});
              }}
            >
              Dismiss
            </button>
          </div>

          <h3 className="dynamic-ad-headline">{ad.headline}</h3>
          <p className="dynamic-ad-copy">{ad.bodyCopy}</p>
        </div>

        <div>
          <div className="dynamic-ad-tags" aria-label="Matched targeting dimensions">
            {ad.matchedTags.slice(0, 4).map((tag) => (
              <span key={tag} className="dynamic-ad-tag">
                {tag}
              </span>
            ))}
          </div>

          <div className="dynamic-ad-actions">
            <Link
              to={ad.targetPath}
              className="dynamic-ad-cta"
              onClick={() => {
                recordBannerClick(ad).catch(() => {});
              }}
            >
              {ad.ctaLabel}
            </Link>

            <div className="dynamic-ad-secondary-actions">
              <button
                type="button"
                className="dynamic-ad-text-btn"
                onClick={() => setShowXai((prev) => !prev)}
              >
                {showXai ? 'Hide XAI' : 'Why this ad?'}
              </button>
              <button
                type="button"
                className="dynamic-ad-text-btn"
                onClick={() => {
                  trackedImpressionId.current = null;
                  loadRecommendation();
                }}
              >
                Refresh Match
              </button>
            </div>
          </div>

          {showXai && (
            <div className="dynamic-ad-xai">
              <strong>XAI Tag Explanation ({decisionLabel}):</strong>
              <ul>
                <li>
                  <code>intent:{ad.profile.intentStage}</code> — Inferred from recent browsing &amp; cart signals ({Math.round(ad.profile.confidence * 100)}% confidence).
                </li>
                <li>
                  <code>aesthetic:{ad.profile.dominantAesthetic}</code> — Matched to active product &amp; color palette.
                </li>
                <li>
                  <code>friction:{ad.profile.detectedFriction}</code> — Addressed via {ad.profile.recommendedCreativeShift.replace(/-/g, ' ')}.
                </li>
              </ul>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
};

export default DynamicAdBanner;
