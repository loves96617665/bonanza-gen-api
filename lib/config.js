/**
 * Runtime config from env (Vercel / local).
 */

export const DEFAULTS = {
  BONANZA_API: 'https://api.bonanzagen.com',
  BONANZA_WS: 'wss://api.bonanzagen.com/api/generations/ws',
  BONANZA_ORIGIN: 'https://www.bonanzagen.com',
  BONANZA_CDN: 'https://imagen.completionshub.com',
  GENERATE_TIMEOUT_MS: 180_000,
  /** Free clip queue can exceed 15 min; local default for video */
  VIDEO_TIMEOUT_MS: 1_500_000,
  /** Vercel hobby soft cap used when VERCEL=1 */
  VERCEL_TIMEOUT_MS: 55_000,
};

/** Free-tier default motion prompt (Plus can customize) */
export const DEFAULT_CLIP_PROMPT = 'things are heating up';

export function env(name, fallback = '') {
  const v = process.env[name];
  if (v == null || v === '') return fallback;
  return v;
}

export function getApiKeys() {
  return String(env('API_KEYS', '') || env('API_KEY', ''))
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function getConfig() {
  const onVercel = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
  const timeoutRaw = Number(env('GENERATE_TIMEOUT_MS', String(DEFAULTS.GENERATE_TIMEOUT_MS)));
  let timeoutMs = Number.isFinite(timeoutRaw) && timeoutRaw > 0 ? timeoutRaw : DEFAULTS.GENERATE_TIMEOUT_MS;
  const videoTimeoutRaw = Number(env('VIDEO_TIMEOUT_MS', String(DEFAULTS.VIDEO_TIMEOUT_MS)));
  let videoTimeoutMs =
    Number.isFinite(videoTimeoutRaw) && videoTimeoutRaw > 0
      ? videoTimeoutRaw
      : DEFAULTS.VIDEO_TIMEOUT_MS;
  if (onVercel) {
    timeoutMs = Math.min(timeoutMs, DEFAULTS.VERCEL_TIMEOUT_MS);
    videoTimeoutMs = Math.min(videoTimeoutMs, DEFAULTS.VERCEL_TIMEOUT_MS);
  }
  return {
    onVercel,
    apiKeys: getApiKeys(),
    bonanzaApi: env('BONANZA_API', DEFAULTS.BONANZA_API).replace(/\/$/, ''),
    bonanzaWs: env('BONANZA_WS', DEFAULTS.BONANZA_WS),
    bonanzaOrigin: env('BONANZA_ORIGIN', DEFAULTS.BONANZA_ORIGIN),
    bonanzaCdn: env('BONANZA_CDN', DEFAULTS.BONANZA_CDN).replace(/\/$/, ''),
    bonanzaCookie: env('BONANZA_COOKIE', ''),
    timeoutMs,
    videoTimeoutMs,
    corsOrigin: env('CORS_ORIGIN', '*'),
    port: Number(env('PORT', '8790')) || 8790,
  };
}

/** qualityPreset + aspectRatio catalog (from reverse engineering) */
export const QUALITY_PRESETS = ['normal', 'draft'];
export const ASPECT_RATIOS = ['1:1', '2:3', '3:2', '9:16', '16:9'];

/** Logical models exposed by this gateway */
export const MODELS = [
  {
    id: 'bonanza-normal',
    name: 'Bonanza Normal',
    qualityPreset: 'normal',
    description: 'Default quality preset (typical 1024-class sizes)',
    owned_by: 'bonanzagen',
    modality: 'image',
  },
  {
    id: 'bonanza-draft',
    name: 'Bonanza Draft',
    qualityPreset: 'draft',
    description: 'Faster / smaller draft preset',
    owned_by: 'bonanzagen',
    modality: 'image',
  },
  {
    id: 'bonanza',
    name: 'Bonanza (alias → normal)',
    qualityPreset: 'normal',
    description: 'Alias for bonanza-normal',
    owned_by: 'bonanzagen',
    modality: 'image',
  },
  {
    id: 'bonanza-video',
    name: 'Bonanza Video Clip (I2V)',
    qualityPreset: 'video',
    description:
      'Image-to-Video clip via WS animate. Free ~4s (97 frames). Requires BONANZA_COOKIE. Model fixed server-side (LTX 2-3).',
    owned_by: 'bonanzagen',
    modality: 'video',
  },
  {
    id: 'bonanza-clip',
    name: 'Bonanza Clip (alias → video)',
    qualityPreset: 'video',
    description: 'Alias for bonanza-video',
    owned_by: 'bonanzagen',
    modality: 'video',
  },
];

export function resolveModel(modelId) {
  const id = String(modelId || 'bonanza-normal').trim().toLowerCase();
  const hit =
    MODELS.find((m) => m.id === id) ||
    MODELS.find((m) => m.qualityPreset === id) ||
    null;
  return hit || MODELS[0];
}

export function normalizeAspect(input) {
  if (!input) return '1:1';
  const s = String(input).trim().replace(/\s+/g, '');
  // OpenAI-style sizes → aspect
  const sizeMap = {
    '1024x1024': '1:1',
    '1024×1024': '1:1',
    '512x512': '1:1',
    '1792x1024': '16:9',
    '1024x1792': '9:16',
    '768x1344': '9:16',
    '1344x768': '16:9',
    '768x512': '3:2',
    '512x768': '2:3',
  };
  if (sizeMap[s.toLowerCase()]) return sizeMap[s.toLowerCase()];
  if (ASPECT_RATIOS.includes(s)) return s;
  // 16/9 or 16x9
  const m = s.match(/^(\d+)[/x×:](\d+)$/i);
  if (m) {
    const a = `${m[1]}:${m[2]}`;
    if (ASPECT_RATIOS.includes(a)) return a;
  }
  return '1:1';
}
