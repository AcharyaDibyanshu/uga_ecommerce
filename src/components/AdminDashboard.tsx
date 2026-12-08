import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { runGenerativePipeline } from '../pipelines/generative/orchestrator/generativeOrchestrator';
import { behaviorTracker } from '../pipelines/generative/services/behaviorTracker';
import { imageRepository } from '../pipelines/generative/storage/imageRepository';
import { runUgcPipeline } from '../pipelines/ugc/orchestrator/ugcOrchestrator';
import { interactionTracker } from '../pipelines/ugc/services/interactionTracker';
import { normalizeUgcMetadataTags } from '../pipelines/ugc/services/metadataTagger';
import { ingestUgcMediaFile } from '../pipelines/ugc/services/ugcIngestionService';
import { assetDatabase } from '../pipelines/ugc/storage/assetDatabase';
import {
  CampaignConfigRecord,
  CatalogSkuRecord,
  GenerativeAdAssetRecord,
  IntentStage,
  PipelinePreference,
  UgcAssetRecord,
  UgcIngestionPreview,
} from '../types/adSchemas';
import './AdminDashboard.css';

type DashboardTab = 'studio' | 'catalog' | 'campaigns' | 'matrix';

const INTENT_STAGES: IntentStage[] = [
  'discovery',
  'consideration',
  'hesitation',
  'high-intent',
  'post-cart',
];

const CATEGORIES = ['clothes', 'accessories'];

const SAMPLE_BULK_CSV = [
  'sku,name,description,price,gender,category,type,color,img,stock',
  'SKU-101,Linen Tailored Overshirt,Relaxed warm oat overshirt for layering,48.00,men,clothes,shirt,beige,https://images.unsplash.com/photo-1612541122840-bf7071c968a2?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=NHwxMjA3fDA&ixlib=rb-4.1.0&q=80&w=600,18',
  'SKU-102,Minimalist Leather Belt,Matte black calfskin belt with brushed buckle,32.00,women,accessories,belt,black,https://images.pexels.com/photos/221550/pexels-photo-221550.jpeg?w=1260&h=750&auto=compress&cs=tinysrgb,40',
].join('\n');

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function parseBulkCatalogInput(rawText: string): Array<Omit<CatalogSkuRecord, 'id' | 'updatedAt'>> {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return [];
  }

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list.map((item, idx) => ({
      sku: String(item.sku || `SKU-JSON-${idx + 1}`),
      productId: item.productId ? Number(item.productId) : undefined,
      name: String(item.name || 'Unnamed Product'),
      description: String(item.description || ''),
      price: Math.max(0, Number(item.price) || 0),
      gender: String(item.gender || 'unisex'),
      category: String(item.category || 'clothes'),
      type: String(item.type || 'apparel'),
      color: String(item.color || 'neutral'),
      img: String(item.img || ''),
      stock: Math.max(0, Math.floor(Number(item.stock) || 0)),
    }));
  }

  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return [];
  }

  const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const rows: Array<Omit<CatalogSkuRecord, 'id' | 'updatedAt'>> = [];

  for (let i = 1; i < lines.length; i += 1) {
    const cols = parseCsvLine(lines[i]);
    const rowMap: Record<string, string> = {};
    for (let j = 0; j < headers.length; j += 1) {
      rowMap[headers[j]] = cols[j] || '';
    }
    if (!rowMap.sku && !rowMap.name) {
      continue;
    }
    rows.push({
      sku: rowMap.sku || `SKU-CSV-${i}`,
      productId: rowMap.productid ? Number(rowMap.productid) : undefined,
      name: rowMap.name || 'Untitled SKU',
      description: rowMap.description || '',
      price: Math.max(0, Number(rowMap.price) || 0),
      gender: rowMap.gender || 'unisex',
      category: rowMap.category || 'clothes',
      type: rowMap.type || 'shirt',
      color: rowMap.color || 'neutral',
      img: rowMap.img || '',
      stock: Math.max(0, Math.floor(Number(rowMap.stock) || 0)),
    });
  }

  return rows;
}

const AdminDashboard: React.FC = () => {
  const [activeTab, setActiveTab] = useState<DashboardTab>('studio');
  const [notice, setNotice] = useState<string>('');
  const [geminiKey, setGeminiKey] = useState<string>(() => {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem('odu_gemini_api_key') || '';
    }
    return '';
  });

  // Stored state from Dexie
  const [ugcAssets, setUgcAssets] = useState<UgcAssetRecord[]>([]);
  const [genAssets, setGenAssets] = useState<GenerativeAdAssetRecord[]>([]);
  const [catalogSkus, setCatalogSkus] = useState<CatalogSkuRecord[]>([]);
  const [campaigns, setCampaigns] = useState<CampaignConfigRecord[]>([]);

  // UGC Asset Studio ingestion state
  const [isDragging, setIsDragging] = useState(false);
  const [ingesting, setIngesting] = useState(false);
  const [subtitleFile, setSubtitleFile] = useState<File | null>(null);
  const [manualTranscript, setManualTranscript] = useState('');
  const [draft, setDraft] = useState<UgcIngestionPreview | null>(null);
  const [draftStatus, setDraftStatus] = useState<'approved' | 'draft'>('approved');
  const [draftLinkedSkus, setDraftLinkedSkus] = useState('SKU-001');
  const mediaInputRef = useRef<HTMLInputElement | null>(null);

  // Catalog Manager state
  const [bulkText, setBulkText] = useState(SAMPLE_BULK_CSV);

  // Campaign Configurator state
  const [campId, setCampId] = useState('camp-default-hybrid');
  const [campName, setCampName] = useState('Default Dual-Pipeline Retargeting');
  const [campMode, setCampMode] = useState<PipelinePreference>(
    'ugc-with-generative-fallback'
  );
  const [campIntents, setCampIntents] = useState<IntentStage[]>([
    'discovery',
    'consideration',
    'hesitation',
    'high-intent',
    'post-cart',
  ]);
  const [campAesthetics, setCampAesthetics] = useState(
    'warm-earth-minimalist, monochrome-editorial, scandinavian-clean, refined-luxury'
  );
  const [campCategories, setCampCategories] = useState('clothes, accessories');
  const [campCap, setCampCap] = useState(5000);
  const [campActive, setCampActive] = useState(true);

  // Simulator diagnostic state
  const [simOutput, setSimOutput] = useState<string>('');

  const refreshAllData = useCallback(async () => {
    await assetDatabase.ensureSeeded();
    const [uList, gList, sList, cList] = await Promise.all([
      assetDatabase.listAssets(),
      imageRepository.listAssets(),
      assetDatabase.listCatalogSkus(),
      assetDatabase.listCampaigns(),
    ]);
    setUgcAssets(uList);
    setGenAssets(gList);
    setCatalogSkus(sList);
    setCampaigns(cList);

    const active = cList.find((c) => c.active) || cList[0];
    if (active) {
      setCampId(active.campaignId);
      setCampName(active.name);
      setCampMode(active.pipelineMode);
      setCampIntents(active.targetIntentStages);
      setCampAesthetics(active.targetAesthetics.join(', '));
      setCampCategories(active.targetCategories.join(', '));
      setCampCap(active.impressionCap);
      setCampActive(active.active);
    }
  }, []);

  useEffect(() => {
    refreshAllData();
  }, [refreshAllData]);

  const handleSaveGeminiKey = () => {
    if (typeof window !== 'undefined' && window.localStorage) {
      if (geminiKey.trim()) {
        window.localStorage.setItem('odu_gemini_api_key', geminiKey.trim());
        setNotice('Gemini API key saved locally in browser storage.');
      } else {
        window.localStorage.removeItem('odu_gemini_api_key');
        setNotice('Gemini API key cleared. Using deterministic local analyzer.');
      }
    }
  };

  const processMediaFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) {
      return;
    }
    const file = files[0];
    setIngesting(true);
    setNotice('');
    try {
      const preview = await ingestUgcMediaFile({
        file,
        subtitleFile,
        manualTranscript,
      });
      setDraft(preview);
      setNotice(
        `Processed "${file.name}" (${preview.keyframes.length} keyframe(s), analyzer: ${preview.analysisSource}). Review and save tags below.`
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Failed to ingest media file.');
    } finally {
      setIngesting(false);
    }
  };

  const handleSaveDraftAsset = async () => {
    if (!draft) {
      return;
    }
    const normalized = normalizeUgcMetadataTags(draft.tags);
    const linkedSkus = draftLinkedSkus
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    await assetDatabase.saveAsset({
      assetId: `ugc-${Date.now().toString(36)}`,
      title: draft.title || 'Uploaded UGC Asset',
      payload: {
        mediaType: draft.mediaType,
        mediaUrl: draft.mediaUrl,
        thumbnailUrl: draft.thumbnailUrl,
        headline: draft.headline,
        caption: draft.caption,
        ctaLabel: draft.ctaLabel,
        transcript: draft.transcript,
        subtitles: draft.subtitles,
        keyframes: draft.keyframes,
        durationSeconds: draft.durationSeconds,
        linkedSkus,
      },
      tags: normalized.tags,
      tagIndex: normalized.tagIndex,
      status: draftStatus,
      source: 'ai-ingested',
    });

    setDraft(null);
    setManualTranscript('');
    setSubtitleFile(null);
    await refreshAllData();
    setNotice('UGC asset saved with normalized multi-entry tag index.');
  };

  const handleBulkSkuUpload = async () => {
    try {
      const parsed = parseBulkCatalogInput(bulkText);
      if (!parsed.length) {
        setNotice('No valid SKUs found in CSV/JSON input.');
        return;
      }
      const count = await assetDatabase.bulkUpsertSkus(parsed);
      await refreshAllData();
      setNotice(`Upserted ${count} SKU(s) into Product Catalog.`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Bulk SKU parse failed.');
    }
  };

  const handleSaveCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    const idToSave = campId.trim() || `camp-${Date.now().toString(36)}`;
    const existing = campaigns.find((c) => c.campaignId === idToSave);
    await assetDatabase.saveCampaign({
      campaignId: idToSave,
      name: campName.trim() || 'Untitled Campaign',
      pipelineMode: campMode,
      targetIntentStages: campIntents.length ? campIntents : ['consideration'],
      targetAesthetics: campAesthetics
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      targetCategories: campCategories
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      impressionCap: Math.max(0, Number(campCap || 0)),
      impressionsServed: existing?.impressionsServed || 0,
      active: campActive,
    });
    await refreshAllData();
    setNotice(`Campaign "${campName}" saved.`);
  };

  const leaderboard = useMemo(() => {
    const ugcRows = ugcAssets.map((a) => ({
      assetId: a.assetId,
      pipeline: 'UGC',
      title: a.title,
      status: a.status,
      impressions: a.metrics.impressions,
      clicks: a.metrics.clicks,
      ignores: a.metrics.ignores,
      ctr: a.metrics.ctr,
      tags: a.tagIndex,
    }));
    const genRows = genAssets.map((a) => ({
      assetId: a.assetId,
      pipeline: 'Generative',
      title: a.creative.headline,
      status: 'active',
      impressions: a.metrics.impressions,
      clicks: a.metrics.clicks,
      ignores: a.metrics.ignores,
      ctr: a.metrics.ctr,
      tags: a.tagIndex,
    }));
    return [...ugcRows, ...genRows].sort((a, b) => b.ctr - a.ctr);
  }, [ugcAssets, genAssets]);

  const coverageMatrix = useMemo(() => {
    const counts: Record<string, Record<string, number>> = {};
    let gapCount = 0;

    for (let i = 0; i < INTENT_STAGES.length; i += 1) {
      const stage = INTENT_STAGES[i];
      counts[stage] = {};
      for (let j = 0; j < CATEGORIES.length; j += 1) {
        const cat = CATEGORIES[j];
        const matching = ugcAssets.filter(
          (asset) =>
            asset.status === 'approved' &&
            asset.tags.intentStage === stage &&
            asset.tags.productCategory === cat
        ).length;
        counts[stage][cat] = matching;
        if (matching === 0) {
          gapCount += 1;
        }
      }
    }

    return { counts, gapCount };
  }, [ugcAssets]);

  const totalImpressions = leaderboard.reduce((sum, r) => sum + r.impressions, 0);
  const totalClicks = leaderboard.reduce((sum, r) => sum + r.clicks, 0);
  const blendedCtr =
    totalImpressions > 0 ? ((totalClicks / totalImpressions) * 100).toFixed(2) : '0.00';

  return (
    <div className="seller-studio">
      <div className="seller-studio-inner">
        <header className="seller-studio-header">
          <div>
            <p className="seller-studio-eyebrow">Dual-Pipeline Ad Operations</p>
            <h1 className="seller-studio-title">Seller Studio</h1>
          </div>

          <div className="seller-studio-key-box">
            {process.env.REACT_APP_PIPELINE_API_URL && (
              <a
                href={process.env.REACT_APP_PIPELINE_API_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="seller-btn seller-btn--secondary seller-btn--small"
                style={{ textDecoration: 'none' }}
              >
                Master IT Console
              </a>
            )}
            <input
              type="password"
              aria-label="Optional Gemini API Key"
              placeholder="Gemini API Key (optional)"
              value={geminiKey}
              onChange={(e) => setGeminiKey(e.target.value)}
              style={{ width: '240px' }}
            />
            <button
              type="button"
              className="seller-btn seller-btn--secondary seller-btn--small"
              onClick={handleSaveGeminiKey}
            >
              Save Key
            </button>
          </div>
        </header>

        <nav className="seller-studio-tabs" aria-label="Seller Dashboard Sections">
          <button
            type="button"
            className={`seller-studio-tab ${activeTab === 'studio' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('studio')}
          >
            UGC Asset Studio
          </button>
          <button
            type="button"
            className={`seller-studio-tab ${activeTab === 'catalog' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('catalog')}
          >
            Product Catalog ({catalogSkus.length})
          </button>
          <button
            type="button"
            className={`seller-studio-tab ${activeTab === 'campaigns' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('campaigns')}
          >
            Campaign Configurator
          </button>
          <button
            type="button"
            className={`seller-studio-tab ${activeTab === 'matrix' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('matrix')}
          >
            Performance Matrix
          </button>
        </nav>

        {notice && (
          <div className="seller-notice" role="status">
            {notice}
          </div>
        )}

        {activeTab === 'studio' && (
          <div>
            <section className="seller-panel">
              <div className="seller-panel-header">
                <h2 className="seller-panel-title">Upload & Auto-Tag UGC Media</h2>
                <p className="seller-panel-subtitle">
                  Extracts video keyframes & subtitles, analyzes with Gemini Multimodal, and normalizes flat tags
                </p>
              </div>

              <div
                className={`seller-dropzone ${isDragging ? 'is-dragging' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  processMediaFiles(e.dataTransfer.files);
                }}
                onClick={() => mediaInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    mediaInputRef.current?.click();
                  }
                }}
              >
                <p className="seller-dropzone-title">
                  {ingesting
                    ? 'Extracting keyframes & analyzing media...'
                    : 'Drop UGC video or image here, or click to select file'}
                </p>
                <p className="seller-dropzone-hint">
                  Supports MP4, MOV, WebM, JPG, PNG, WebP
                </p>
                <input
                  ref={mediaInputRef}
                  type="file"
                  accept="video/*,image/*"
                  style={{ display: 'none' }}
                  onChange={(e) => processMediaFiles(e.target.files)}
                />
              </div>

              <div className="seller-form-grid" style={{ marginTop: '14px' }}>
                <div className="seller-field">
                  <label htmlFor="ugc-subtitle-input">Optional Subtitles (.vtt / .srt)</label>
                  <input
                    id="ugc-subtitle-input"
                    type="file"
                    accept=".vtt,.srt,.txt"
                    onChange={(e) =>
                      setSubtitleFile(e.target.files ? e.target.files[0] : null)
                    }
                  />
                </div>
                <div className="seller-field">
                  <label htmlFor="ugc-transcript-input">Manual Transcript / Context Notes</label>
                  <input
                    id="ugc-transcript-input"
                    type="text"
                    placeholder="Optional spoken copy or fit notes before upload"
                    value={manualTranscript}
                    onChange={(e) => setManualTranscript(e.target.value)}
                  />
                </div>
              </div>

              {draft && (
                <div style={{ marginTop: '20px', paddingTop: '18px', borderTop: '1px solid #e5e4e0' }}>
                  <div className="seller-panel-header">
                    <h3 className="seller-panel-title">Review & Override AI-Generated Metadata</h3>
                    <span className="seller-status-badge">
                      Source: {draft.analysisSource}
                    </span>
                  </div>

                  {draft.keyframes.length > 0 && (
                    <div className="seller-keyframes-strip">
                      {draft.keyframes.map((kf, idx) => (
                        <img key={idx} src={kf} alt={`Extracted keyframe ${idx + 1}`} />
                      ))}
                    </div>
                  )}

                  <div className="seller-form-grid">
                    <div className="seller-field">
                      <label htmlFor="draft-title">Asset Title</label>
                      <input
                        id="draft-title"
                        type="text"
                        value={draft.title}
                        onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                      />
                    </div>
                    <div className="seller-field">
                      <label htmlFor="draft-headline">Headline Copy</label>
                      <input
                        id="draft-headline"
                        type="text"
                        value={draft.headline}
                        onChange={(e) => setDraft({ ...draft, headline: e.target.value })}
                      />
                    </div>
                    <div className="seller-field">
                      <label htmlFor="draft-cta">CTA Label</label>
                      <input
                        id="draft-cta"
                        type="text"
                        value={draft.ctaLabel}
                        onChange={(e) => setDraft({ ...draft, ctaLabel: e.target.value })}
                      />
                    </div>
                    <div className="seller-field">
                      <label htmlFor="draft-skus">Linked SKUs (comma-separated)</label>
                      <input
                        id="draft-skus"
                        type="text"
                        value={draftLinkedSkus}
                        onChange={(e) => setDraftLinkedSkus(e.target.value)}
                      />
                    </div>
                    <div className="seller-field">
                      <label htmlFor="draft-intent">Intent Stage</label>
                      <select
                        id="draft-intent"
                        value={draft.tags.intentStage}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            tags: { ...draft.tags, intentStage: e.target.value },
                          })
                        }
                      >
                        {INTENT_STAGES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="seller-field">
                      <label htmlFor="draft-aesthetic">Dominant Aesthetic</label>
                      <input
                        id="draft-aesthetic"
                        type="text"
                        value={draft.tags.dominantAesthetic}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            tags: { ...draft.tags, dominantAesthetic: e.target.value },
                          })
                        }
                      />
                    </div>
                    <div className="seller-field">
                      <label htmlFor="draft-friction">Detected Friction</label>
                      <input
                        id="draft-friction"
                        type="text"
                        value={draft.tags.detectedFriction}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            tags: { ...draft.tags, detectedFriction: e.target.value },
                          })
                        }
                      />
                    </div>
                    <div className="seller-field">
                      <label htmlFor="draft-trigger">Emotional Trigger</label>
                      <input
                        id="draft-trigger"
                        type="text"
                        value={draft.tags.emotionalTrigger}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            tags: { ...draft.tags, emotionalTrigger: e.target.value },
                          })
                        }
                      />
                    </div>
                    <div className="seller-field">
                      <label htmlFor="draft-category">Product Category</label>
                      <select
                        id="draft-category"
                        value={draft.tags.productCategory}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            tags: { ...draft.tags, productCategory: e.target.value },
                          })
                        }
                      >
                        <option value="clothes">clothes</option>
                        <option value="accessories">accessories</option>
                      </select>
                    </div>
                    <div className="seller-field">
                      <label htmlFor="draft-gender">Target Gender</label>
                      <select
                        id="draft-gender"
                        value={draft.tags.gender}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            tags: { ...draft.tags, gender: e.target.value },
                          })
                        }
                      >
                        <option value="women">women</option>
                        <option value="men">men</option>
                        <option value="unisex">unisex</option>
                      </select>
                    </div>
                    <div className="seller-field">
                      <label htmlFor="draft-color">Primary Color</label>
                      <input
                        id="draft-color"
                        type="text"
                        value={draft.tags.color}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            tags: { ...draft.tags, color: e.target.value },
                          })
                        }
                      />
                    </div>
                    <div className="seller-field">
                      <label htmlFor="draft-setting">Setting Context</label>
                      <input
                        id="draft-setting"
                        type="text"
                        value={draft.tags.settingContext}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            tags: { ...draft.tags, settingContext: e.target.value },
                          })
                        }
                      />
                    </div>
                    <div className="seller-field">
                      <label htmlFor="draft-shift">Creative Shift</label>
                      <input
                        id="draft-shift"
                        type="text"
                        value={draft.tags.recommendedCreativeShift}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            tags: { ...draft.tags, recommendedCreativeShift: e.target.value },
                          })
                        }
                      />
                    </div>
                    <div className="seller-field">
                      <label htmlFor="draft-status">Publish Status</label>
                      <select
                        id="draft-status"
                        value={draftStatus}
                        onChange={(e) =>
                          setDraftStatus(e.target.value as 'approved' | 'draft')
                        }
                      >
                        <option value="approved">approved (eligible for serving)</option>
                        <option value="draft">draft</option>
                      </select>
                    </div>
                  </div>

                  <div className="seller-field" style={{ marginTop: '12px' }}>
                    <label htmlFor="draft-caption">Caption / Transcript</label>
                    <textarea
                      id="draft-caption"
                      value={draft.caption}
                      onChange={(e) => setDraft({ ...draft, caption: e.target.value })}
                    />
                  </div>

                  <div style={{ display: 'flex', gap: '10px', marginTop: '14px' }}>
                    <button type="button" className="seller-btn" onClick={handleSaveDraftAsset}>
                      Save UGC Asset
                    </button>
                    <button
                      type="button"
                      className="seller-btn seller-btn--secondary"
                      onClick={() => setDraft(null)}
                    >
                      Discard Draft
                    </button>
                  </div>
                </div>
              )}
            </section>

            <section className="seller-panel">
              <div className="seller-panel-header">
                <h2 className="seller-panel-title">UGC Asset Library ({ugcAssets.length})</h2>
                <p className="seller-panel-subtitle">Multi-entry normalized tag index stored in Dexie.js</p>
              </div>

              <div className="seller-table-wrap">
                <table className="seller-table">
                  <thead>
                    <tr>
                      <th>Asset</th>
                      <th>Status</th>
                      <th>Flat Tag Index</th>
                      <th className="is-num">CTR</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ugcAssets.map((asset) => (
                      <tr key={asset.assetId}>
                        <td>
                          <strong>{asset.title}</strong>
                          <div style={{ fontSize: '12px', color: '#666662' }}>
                            {asset.payload.headline}
                          </div>
                        </td>
                        <td>
                          <span className="seller-status-badge">{asset.status}</span>
                        </td>
                        <td>
                          <div className="seller-tag-list">
                            {asset.tagIndex.slice(0, 5).map((tag) => (
                              <span key={tag} className="seller-tag-chip">
                                {tag}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="is-num">{asset.metrics.ctr.toFixed(2)}%</td>
                        <td>
                          <div style={{ display: 'flex', gap: '6px' }}>
                            <button
                              type="button"
                              className="seller-btn seller-btn--secondary seller-btn--small"
                              onClick={async () => {
                                await assetDatabase.saveAsset({
                                  ...asset,
                                  status: asset.status === 'approved' ? 'paused' : 'approved',
                                });
                                refreshAllData();
                              }}
                            >
                              {asset.status === 'approved' ? 'Pause' : 'Approve'}
                            </button>
                            <button
                              type="button"
                              className="seller-btn seller-btn--secondary seller-btn--small"
                              onClick={async () => {
                                await assetDatabase.deleteAsset(asset.assetId);
                                refreshAllData();
                              }}
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}

        {activeTab === 'catalog' && (
          <div>
            <section className="seller-panel">
              <div className="seller-panel-header">
                <h2 className="seller-panel-title">Bulk SKU Upload (CSV or JSON)</h2>
                <p className="seller-panel-subtitle">Keep linked inventory synchronized for ad targeting</p>
              </div>

              <div className="seller-field">
                <label htmlFor="bulk-sku-text">CSV or JSON SKU Payload</label>
                <textarea
                  id="bulk-sku-text"
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  style={{ minHeight: '115px', fontFamily: 'monospace' }}
                />
              </div>

              <div style={{ display: 'flex', gap: '10px', marginTop: '12px', alignItems: 'center' }}>
                <button type="button" className="seller-btn" onClick={handleBulkSkuUpload}>
                  Import SKUs
                </button>
                <input
                  type="file"
                  accept=".csv,.json"
                  aria-label="Upload CSV or JSON SKU file"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      setBulkText(await f.text());
                    }
                  }}
                />
              </div>
            </section>

            <section className="seller-panel">
              <div className="seller-panel-header">
                <h2 className="seller-panel-title">Catalog Inventory ({catalogSkus.length})</h2>
              </div>

              <div className="seller-table-wrap">
                <table className="seller-table">
                  <thead>
                    <tr>
                      <th>SKU</th>
                      <th>Name</th>
                      <th>Category</th>
                      <th>Color</th>
                      <th className="is-num">Price</th>
                      <th className="is-num">Stock</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {catalogSkus.map((sku) => (
                      <tr key={sku.sku}>
                        <td>
                          <code>{sku.sku}</code>
                        </td>
                        <td>{sku.name}</td>
                        <td>
                          {sku.gender} / {sku.category}
                        </td>
                        <td>{sku.color}</td>
                        <td className="is-num">${sku.price.toFixed(2)}</td>
                        <td className="is-num">{sku.stock}</td>
                        <td>
                          <button
                            type="button"
                            className="seller-btn seller-btn--secondary seller-btn--small"
                            onClick={async () => {
                              await assetDatabase.deleteSku(sku.sku);
                              refreshAllData();
                            }}
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}

        {activeTab === 'campaigns' && (
          <div>
            <section className="seller-panel">
              <div className="seller-panel-header">
                <h2 className="seller-panel-title">Campaign Configurator</h2>
                <p className="seller-panel-subtitle">
                  Control pipeline routing mode, target cohorts, and impression caps
                </p>
              </div>

              <form onSubmit={handleSaveCampaign}>
                <div className="seller-form-grid">
                  <div className="seller-field">
                    <label htmlFor="camp-id">Campaign ID</label>
                    <input
                      id="camp-id"
                      type="text"
                      value={campId}
                      onChange={(e) => setCampId(e.target.value)}
                    />
                  </div>
                  <div className="seller-field">
                    <label htmlFor="camp-name">Campaign Name</label>
                    <input
                      id="camp-name"
                      type="text"
                      value={campName}
                      onChange={(e) => setCampName(e.target.value)}
                    />
                  </div>
                  <div className="seller-field">
                    <label htmlFor="camp-mode">Preferred Pipeline</label>
                    <select
                      id="camp-mode"
                      value={campMode}
                      onChange={(e) => setCampMode(e.target.value as PipelinePreference)}
                    >
                      <option value="ugc-with-generative-fallback">
                        UGC + Generative Fallback (Cost-Optimized)
                      </option>
                      <option value="ugc-only">UGC Only (Zero Generation Cost)</option>
                      <option value="generative-only">Generative Pipeline Only</option>
                    </select>
                  </div>
                  <div className="seller-field">
                    <label htmlFor="camp-cap">Impression Cap</label>
                    <input
                      id="camp-cap"
                      type="number"
                      min={0}
                      value={campCap}
                      onChange={(e) => setCampCap(Number(e.target.value))}
                    />
                  </div>
                  <div className="seller-field">
                    <label htmlFor="camp-aesthetics">Target Aesthetics</label>
                    <input
                      id="camp-aesthetics"
                      type="text"
                      value={campAesthetics}
                      onChange={(e) => setCampAesthetics(e.target.value)}
                    />
                  </div>
                  <div className="seller-field">
                    <label htmlFor="camp-categories">Target Categories</label>
                    <input
                      id="camp-categories"
                      type="text"
                      value={campCategories}
                      onChange={(e) => setCampCategories(e.target.value)}
                    />
                  </div>
                </div>

                <div className="seller-field" style={{ marginTop: '14px' }}>
                  <label>Target Intent Stages</label>
                  <div className="seller-checkbox-row">
                    {INTENT_STAGES.map((stage) => {
                      const checked = campIntents.includes(stage);
                      return (
                        <label key={stage} className="seller-checkbox-item">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              setCampIntents(
                                checked
                                  ? campIntents.filter((s) => s !== stage)
                                  : [...campIntents, stage]
                              );
                            }}
                          />
                          <span>{stage}</span>
                        </label>
                      );
                    })}
                    <label className="seller-checkbox-item" style={{ marginLeft: '16px' }}>
                      <input
                        type="checkbox"
                        checked={campActive}
                        onChange={(e) => setCampActive(e.target.checked)}
                      />
                      <span>Active Campaign</span>
                    </label>
                  </div>
                </div>

                <div style={{ marginTop: '18px' }}>
                  <button type="submit" className="seller-btn">
                    Save Campaign Configuration
                  </button>
                </div>
              </form>
            </section>

            <section className="seller-panel">
              <div className="seller-panel-header">
                <h2 className="seller-panel-title">Configured Campaigns</h2>
              </div>

              <div className="seller-table-wrap">
                <table className="seller-table">
                  <thead>
                    <tr>
                      <th>Campaign</th>
                      <th>Pipeline Mode</th>
                      <th>Targets</th>
                      <th>Impression Cap Progress</th>
                      <th>State</th>
                    </tr>
                  </thead>
                  <tbody>
                    {campaigns.map((c) => {
                      const pct =
                        c.impressionCap > 0
                          ? Math.min(100, Math.round((c.impressionsServed / c.impressionCap) * 100))
                          : 0;
                      return (
                        <tr key={c.campaignId}>
                          <td>
                            <strong>{c.name}</strong>
                            <div style={{ fontSize: '11px', color: '#666662' }}>{c.campaignId}</div>
                          </td>
                          <td>{c.pipelineMode}</td>
                          <td>{c.targetIntentStages.join(', ')}</td>
                          <td>
                            {c.impressionsServed} / {c.impressionCap} ({pct}%)
                            <div className="seller-progress-track">
                              <div
                                className="seller-progress-fill"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </td>
                          <td>
                            <span className="seller-status-badge">
                              {c.active ? 'active' : 'inactive'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}

        {activeTab === 'matrix' && (
          <div>
            <div className="seller-kpi-grid">
              <div className="seller-kpi-card">
                <div className="seller-kpi-label">Total Impressions</div>
                <div className="seller-kpi-value">{totalImpressions}</div>
              </div>
              <div className="seller-kpi-card">
                <div className="seller-kpi-label">Blended CTR</div>
                <div className="seller-kpi-value">{blendedCtr}%</div>
              </div>
              <div className="seller-kpi-card">
                <div className="seller-kpi-label">UGC Library Assets</div>
                <div className="seller-kpi-value">{ugcAssets.length}</div>
              </div>
              <div className="seller-kpi-card">
                <div className="seller-kpi-label">Generative Cache Assets</div>
                <div className="seller-kpi-value">{genAssets.length}</div>
              </div>
              <div className="seller-kpi-card">
                <div className="seller-kpi-label">UGC Coverage Gaps</div>
                <div className="seller-kpi-value">{coverageMatrix.gapCount}</div>
              </div>
            </div>

            <section className="seller-panel">
              <div className="seller-panel-header">
                <h2 className="seller-panel-title">Asset Leaderboard (Sorted by CTR)</h2>
                <p className="seller-panel-subtitle">Combined telemetry across UGC and Generative creatives</p>
              </div>

              <div className="seller-table-wrap">
                <table className="seller-table">
                  <thead>
                    <tr>
                      <th>Pipeline</th>
                      <th>Creative Title / Headline</th>
                      <th className="is-num">Impressions</th>
                      <th className="is-num">Clicks</th>
                      <th className="is-num">Ignores</th>
                      <th className="is-num">CTR</th>
                    </tr>
                  </thead>
                  <tbody>
                    {leaderboard.map((row) => (
                      <tr key={`${row.pipeline}-${row.assetId}`}>
                        <td>
                          <span className="seller-status-badge">{row.pipeline}</span>
                        </td>
                        <td>
                          <strong>{row.title}</strong>
                          <div className="seller-tag-list">
                            {row.tags.slice(0, 4).map((t) => (
                              <span key={t} className="seller-tag-chip">
                                {t}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="is-num">{row.impressions}</td>
                        <td className="is-num">{row.clicks}</td>
                        <td className="is-num">{row.ignores}</td>
                        <td className="is-num">
                          <strong>{row.ctr.toFixed(2)}%</strong>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="seller-panel">
              <div className="seller-panel-header">
                <h2 className="seller-panel-title">UGC Coverage Gap Matrix</h2>
                <p className="seller-panel-subtitle">
                  Approved UGC counts by Intent Stage × Category (0 indicates fallback to Generative pipeline)
                </p>
              </div>

              <div className="seller-table-wrap">
                <table className="seller-table">
                  <thead>
                    <tr>
                      <th>Intent Stage</th>
                      {CATEGORIES.map((cat) => (
                        <th key={cat} className="is-num">
                          {cat}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {INTENT_STAGES.map((stage) => (
                      <tr key={stage}>
                        <td>
                          <strong>{stage}</strong>
                        </td>
                        {CATEGORIES.map((cat) => {
                          const count = coverageMatrix.counts[stage]?.[cat] || 0;
                          return (
                            <td key={cat} className="is-num">
                              <span
                                className={`seller-status-badge ${count === 0 ? 'is-gap' : ''}`}
                              >
                                {count === 0 ? '0 (Gap)' : `${count} asset${count > 1 ? 's' : ''}`}
                              </span>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="seller-panel">
              <div className="seller-panel-header">
                <h2 className="seller-panel-title">Live Pipeline Diagnostic Runner</h2>
                <p className="seller-panel-subtitle">
                  Generative Telemetry: {behaviorTracker.getRecentEvents().length}/15 events • UGC Telemetry:{' '}
                  {interactionTracker.getRecentEvents().length}/15 events
                </p>
              </div>

              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="seller-btn seller-btn--small"
                  onClick={async () => {
                    const res = await runUgcPipeline();
                    setSimOutput(JSON.stringify(res, null, 2));
                    refreshAllData();
                  }}
                >
                  Test UGC Orchestrator
                </button>
                <button
                  type="button"
                  className="seller-btn seller-btn--secondary seller-btn--small"
                  onClick={async () => {
                    const res = await runGenerativePipeline();
                    setSimOutput(JSON.stringify(res, null, 2));
                    refreshAllData();
                  }}
                >
                  Test Generative Orchestrator
                </button>
              </div>

              {simOutput && (
                <pre
                  style={{
                    marginTop: '14px',
                    padding: '12px',
                    background: '#faf9f7',
                    border: '1px solid #e5e4e0',
                    fontSize: '12px',
                    overflowX: 'auto',
                    maxHeight: '280px',
                  }}
                >
                  {simOutput}
                </pre>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
};

export default AdminDashboard;
