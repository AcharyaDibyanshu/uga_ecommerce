import {
  UgcIngestionPreview,
  UgcMediaType,
  UgcMetadataTags,
} from '../../../types/adSchemas';
import { normalizeUgcMetadataTags } from './metadataTagger';

const GEMINI_MULTIMODAL_URL =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';

function getGeminiApiKey(): string {
  if (typeof window !== 'undefined' && window.localStorage) {
    const stored = window.localStorage.getItem('odu_gemini_api_key');
    if (stored && stored.trim()) {
      return stored.trim();
    }
  }
  return process.env.REACT_APP_GEMINI_API_KEY || '';
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read media file'));
    reader.readAsDataURL(file);
  });
}

export function parseSubtitleText(rawText: string): string {
  if (!rawText) {
    return '';
  }
  const lines = rawText
    .replace(/\r/g, '')
    .split('\n')
    .filter((line) => {
      const trimmed = line.trim();
      if (!trimmed) {
        return false;
      }
      if (/^WEBVTT/i.test(trimmed) || /^\d+$/.test(trimmed)) {
        return false;
      }
      if (/^\d{2}:\d{2}(:\d{2})?[.,]\d{3}\s*-->/.test(trimmed)) {
        return false;
      }
      return true;
    });
  return lines.join(' ').replace(/\s+/g, ' ').trim();
}

export async function extractVideoKeyframesAndDuration(
  mediaUrl: string
): Promise<{ keyframes: string[]; durationSeconds?: number; trackText: string }> {
  if (typeof document === 'undefined') {
    return { keyframes: [], trackText: '' };
  }

  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';

    let settled = false;
    const finish = (result: {
      keyframes: string[];
      durationSeconds?: number;
      trackText: string;
    }) => {
      if (settled) {
        return;
      }
      settled = true;
      video.src = '';
      resolve(result);
    };

    const timeout = setTimeout(() => {
      finish({ keyframes: [], trackText: '' });
    }, 6000);

    video.onerror = () => {
      clearTimeout(timeout);
      finish({ keyframes: [], trackText: '' });
    };

    video.onloadedmetadata = async () => {
      const duration =
        Number.isFinite(video.duration) && video.duration > 0
          ? Math.round(video.duration)
          : undefined;

      // Capture embedded textTrack cues if available
      const cueTexts: string[] = [];
      try {
        for (let t = 0; t < video.textTracks.length; t += 1) {
          const track = video.textTracks[t];
          if (track.cues) {
            for (let c = 0; c < track.cues.length; c += 1) {
              const cue = track.cues[c] as VTTCue;
              if (cue && cue.text) {
                cueTexts.push(cue.text);
              }
            }
          }
        }
      } catch {
        // Ignore unavailable textTrack cues
      }

      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx || !video.videoWidth || !video.videoHeight) {
        clearTimeout(timeout);
        finish({
          keyframes: [],
          durationSeconds: duration,
          trackText: cueTexts.join(' ').trim(),
        });
        return;
      }

      const targetWidth = Math.min(video.videoWidth, 640);
      const targetHeight = Math.round((video.videoHeight / video.videoWidth) * targetWidth);
      canvas.width = targetWidth;
      canvas.height = targetHeight;

      const fractions = [0.15, 0.5, 0.85];
      const keyframes: string[] = [];

      const captureAt = (fraction: number): Promise<string | null> =>
        new Promise((resSeek) => {
          const targetTime = duration ? Math.max(0.1, duration * fraction) : 0.1;
          const onSeeked = () => {
            video.removeEventListener('seeked', onSeeked);
            try {
              ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
              resSeek(canvas.toDataURL('image/jpeg', 0.75));
            } catch {
              resSeek(null);
            }
          };
          video.addEventListener('seeked', onSeeked);
          try {
            video.currentTime = targetTime;
          } catch {
            video.removeEventListener('seeked', onSeeked);
            resSeek(null);
          }
        });

      for (let i = 0; i < fractions.length; i += 1) {
        const frame = await captureAt(fractions[i]);
        if (frame) {
          keyframes.push(frame);
        }
      }

      clearTimeout(timeout);
      finish({
        keyframes,
        durationSeconds: duration,
        trackText: cueTexts.join(' ').trim(),
      });
    };

    video.src = mediaUrl;
  });
}

function heuristicAnalyzeUgcMedia(params: {
  fileName: string;
  mediaType: UgcMediaType;
  transcript: string;
  subtitles: string;
}): {
  headline: string;
  caption: string;
  ctaLabel: string;
  tags: Partial<UgcMetadataTags>;
} {
  const combined = `${params.fileName} ${params.transcript} ${params.subtitles}`.toLowerCase();

  let dominantAesthetic = 'modern-everyday';
  if (combined.includes('minimal') || combined.includes('beige') || combined.includes('brown')) {
    dominantAesthetic = 'warm-earth-minimalist';
  } else if (combined.includes('black') || combined.includes('night') || combined.includes('studio')) {
    dominantAesthetic = 'monochrome-editorial';
  } else if (combined.includes('white') || combined.includes('clean')) {
    dominantAesthetic = 'scandinavian-clean';
  } else if (combined.includes('watch') || combined.includes('gold') || combined.includes('necklace')) {
    dominantAesthetic = 'refined-luxury';
  }

  let detectedFriction = 'style-pairing-uncertainty';
  if (combined.includes('fit') || combined.includes('size') || combined.includes('try')) {
    detectedFriction = 'fit-and-sizing-uncertainty';
  } else if (combined.includes('price') || combined.includes('worth') || combined.includes('value')) {
    detectedFriction = 'price-value-hesitation';
  } else if (combined.includes('return') || combined.includes('quality') || combined.includes('fabric')) {
    detectedFriction = 'checkout-reassurance';
  }

  let emotionalTrigger = 'trust';
  if (combined.includes('review') || combined.includes('love') || combined.includes('wear')) {
    emotionalTrigger = 'social-proof';
  } else if (combined.includes('look') || combined.includes('outfit') || combined.includes('style')) {
    emotionalTrigger = 'aspiration';
  } else if (combined.includes('limited') || combined.includes('last')) {
    emotionalTrigger = 'urgency';
  }

  const productCategory =
    combined.includes('watch') || combined.includes('necklace') || combined.includes('tie')
      ? 'accessories'
      : 'clothes';
  const gender = combined.includes('women')
    ? 'women'
    : combined.includes('men')
    ? 'men'
    : 'unisex';

  let color = 'neutral';
  const palette = ['brown', 'black', 'white', 'grey', 'gold', 'red', 'blue'];
  for (let i = 0; i < palette.length; i += 1) {
    if (combined.includes(palette[i])) {
      color = palette[i];
      break;
    }
  }

  const baseTitle = params.fileName
    .replace(/\.[^.]+$/, '')
    .replace(/[-_]+/g, ' ')
    .trim();

  return {
    headline: baseTitle ? `${baseTitle} — Real Wear Check` : 'Verified Customer Fit & Fabric Review',
    caption:
      params.transcript ||
      params.subtitles ||
      'Captured in natural daylight showing drape, stitching, and everyday styling.',
    ctaLabel: productCategory === 'accessories' ? 'View Piece' : 'Inspect Fit',
    tags: {
      intentStage:
        detectedFriction === 'fit-and-sizing-uncertainty' ? 'high-intent' : 'consideration',
      dominantAesthetic,
      detectedFriction,
      recommendedCreativeShift:
        detectedFriction === 'fit-and-sizing-uncertainty'
          ? 'try-on-fit-review-ugc'
          : 'real-wear-versatility-clip',
      emotionalTrigger,
      settingContext: combined.includes('outdoor') ? 'outdoor-street-light' : 'studio-natural-light',
      productCategory,
      gender,
      color,
    },
  };
}

function dataUrlToInlinePart(dataUrl: string): { inlineData: { mimeType: string; data: string } } | null {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) {
    return null;
  }
  return {
    inlineData: {
      mimeType: match[1],
      data: match[2],
    },
  };
}

export async function analyzeUgcMediaWithGemini(params: {
  fileName: string;
  mediaType: UgcMediaType;
  keyframes: string[];
  transcript: string;
  subtitles: string;
}): Promise<{
  headline: string;
  caption: string;
  ctaLabel: string;
  tags: Partial<UgcMetadataTags>;
  analysisSource: 'gemini' | 'heuristic';
}> {
  const fallback = heuristicAnalyzeUgcMedia(params);
  const apiKey = getGeminiApiKey();

  if (!apiKey || typeof fetch !== 'function') {
    return { ...fallback, analysisSource: 'heuristic' };
  }

  const parts: Array<Record<string, unknown>> = [
    {
      text: [
        'Analyze this ecommerce UGC media asset (keyframes + transcript/subtitles) and return ONLY strict JSON.',
        'JSON keys: headline, caption, ctaLabel, intentStage (discovery|consideration|hesitation|high-intent|post-cart),',
        'dominantAesthetic, detectedFriction, recommendedCreativeShift, emotionalTrigger, settingContext,',
        'productCategory (clothes|accessories), gender (women|men|unisex), color.',
        `Filename: ${params.fileName}`,
        `MediaType: ${params.mediaType}`,
        `Transcript: ${params.transcript || 'none'}`,
        `Subtitles: ${params.subtitles || 'none'}`,
      ].join('\n'),
    },
  ];

  for (let i = 0; i < Math.min(params.keyframes.length, 3); i += 1) {
    const inlinePart = dataUrlToInlinePart(params.keyframes[i]);
    if (inlinePart) {
      parts.push(inlinePart);
    }
  }

  try {
    const res = await fetch(
      `${GEMINI_MULTIMODAL_URL}?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.2,
          },
        }),
      }
    );

    if (!res.ok) {
      return { ...fallback, analysisSource: 'heuristic' };
    }

    const json = await res.json();
    const text = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    if (!text) {
      return { ...fallback, analysisSource: 'heuristic' };
    }

    const parsed = JSON.parse(text) as Record<string, unknown>;
    return {
      headline: String(parsed.headline || fallback.headline),
      caption: String(parsed.caption || fallback.caption),
      ctaLabel: String(parsed.ctaLabel || fallback.ctaLabel),
      tags: {
        intentStage: String(parsed.intentStage || fallback.tags.intentStage),
        dominantAesthetic: String(parsed.dominantAesthetic || fallback.tags.dominantAesthetic),
        detectedFriction: String(parsed.detectedFriction || fallback.tags.detectedFriction),
        recommendedCreativeShift: String(
          parsed.recommendedCreativeShift || fallback.tags.recommendedCreativeShift
        ),
        emotionalTrigger: String(parsed.emotionalTrigger || fallback.tags.emotionalTrigger),
        settingContext: String(parsed.settingContext || fallback.tags.settingContext),
        productCategory: String(parsed.productCategory || fallback.tags.productCategory),
        gender: String(parsed.gender || fallback.tags.gender),
        color: String(parsed.color || fallback.tags.color),
      },
      analysisSource: 'gemini',
    };
  } catch {
    return { ...fallback, analysisSource: 'heuristic' };
  }
}

export async function ingestUgcMediaFile(options: {
  file: File;
  subtitleFile?: File | null;
  manualTranscript?: string;
}): Promise<UgcIngestionPreview> {
  const { file, subtitleFile, manualTranscript } = options;
  const mediaType: UgcMediaType = file.type.startsWith('video/') ? 'video' : 'image';
  const mediaUrl = await readFileAsDataUrl(file);

  let subtitleText = '';
  if (subtitleFile) {
    const rawSub = await subtitleFile.text();
    subtitleText = parseSubtitleText(rawSub);
  }

  let keyframes: string[] = [];
  let durationSeconds: number | undefined;
  let trackText = '';

  if (mediaType === 'video') {
    const extracted = await extractVideoKeyframesAndDuration(mediaUrl);
    keyframes = extracted.keyframes;
    durationSeconds = extracted.durationSeconds;
    trackText = extracted.trackText;
  } else {
    keyframes = [mediaUrl];
  }

  const transcript = (manualTranscript || trackText || subtitleText || '').trim();
  const analyzed = await analyzeUgcMediaWithGemini({
    fileName: file.name,
    mediaType,
    keyframes,
    transcript,
    subtitles: subtitleText,
  });

  const { tags, tagIndex } = normalizeUgcMetadataTags(analyzed.tags);

  return {
    title: file.name.replace(/\.[^.]+$/, ''),
    mediaType,
    mediaUrl,
    thumbnailUrl: keyframes[0] || mediaUrl,
    keyframes,
    transcript,
    subtitles: subtitleText,
    headline: analyzed.headline,
    caption: analyzed.caption,
    ctaLabel: analyzed.ctaLabel,
    tags,
    tagIndex,
    analysisSource: analyzed.analysisSource,
    durationSeconds,
  };
}
