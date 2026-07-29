/**
 * Shared request handlers used by Vercel functions and local server.
 */

import { requireApiKey } from './auth.js';
import {
  getConfig,
  MODELS,
  QUALITY_PRESETS,
  ASPECT_RATIOS,
  DEFAULT_CLIP_PROMPT,
} from './config.js';
import {
  generateOnce,
  generateParallel,
  fetchUpstreamHealth,
  fetchPlans,
  parseGenerateBody,
  toOpenAIImagesResponse,
  parseVideoBody,
  generateThenAnimate,
  toOpenAIVideosResponse,
} from './bonanza.js';
import {
  cookieMeta,
  applyCookieEnv,
  persistCookieToEnvFile,
  apiKeyMetaFromEnv,
  applyApiKeyEnv,
  persistApiKeyToEnvFile,
  normalizeApiKeyInput,
} from './envfile.js';
import { putMediaBuffer, getMedia } from './media-store.js';

export async function handleHealth() {
  const cfg = getConfig();
  const [up, plans] = await Promise.all([fetchUpstreamHealth(cfg), fetchPlans(cfg)]);
  return {
    status: 200,
    body: {
      status: 'ok',
      service: 'bonanza-gen-api',
      version: '1.4.0',
      time: new Date().toISOString(),
      runtime: cfg.onVercel ? 'vercel' : 'node',
      timeoutMs: cfg.timeoutMs,
      videoTimeoutMs: cfg.videoTimeoutMs,
      authRequired: cfg.apiKeys.length > 0 || cfg.onVercel,
      cookieConfigured: Boolean(cfg.bonanzaCookie),
      apiKeyConfigured: cfg.apiKeys.length > 0,
      apiKeyCount: cfg.apiKeys.length,
      features: {
        image: true,
        video: true,
        videoRequiresCookie: true,
      },
      upstream: {
        api: cfg.bonanzaApi,
        ws: cfg.bonanzaWs,
        health: up.ok ? up.data : { error: up.error || up },
        plans: plans.ok ? plans.data : { error: plans.error },
      },
      limits: {
        qualityPresets: QUALITY_PRESETS,
        aspectRatios: ASPECT_RATIOS,
        defaultClipPrompt: DEFAULT_CLIP_PROMPT,
        videoNote:
          'I2V only via WS animate. Free ~4s clip. Requires BONANZA_COOKIE. Local VIDEO_TIMEOUT_MS default 1500000 (~25min).',
        note:
          'Vercel Hobby maxDuration≈60s — video almost always needs local long-timeout server + BONANZA_COOKIE.',
      },
    },
  };
}

export async function handleModels() {
  const created = Math.floor(Date.now() / 1000);
  return {
    status: 200,
    body: {
      object: 'list',
      data: MODELS.map((m) => ({
        id: m.id,
        object: 'model',
        created,
        owned_by: m.owned_by,
        name: m.name,
        description: m.description,
        qualityPreset: m.qualityPreset,
        modality: m.modality || 'image',
      })),
      qualityPresets: QUALITY_PRESETS,
      aspectRatios: ASPECT_RATIOS,
      defaultClipPrompt: DEFAULT_CLIP_PROMPT,
      params: {
        image: {
          prompt: 'required string',
          model: 'bonanza-normal | bonanza-draft | bonanza',
          qualityPreset: 'normal | draft',
          aspectRatio: ASPECT_RATIOS.join(' | '),
          n: '1-8 max images returned (default 1; upstream may emit more candidates)',
          parallel: '1-8 concurrent generate sessions (not image count)',
          response_format: 'url | b64_json',
          timeout_ms: 'number (local)',
        },
        video: {
          prompt: 'clip/motion prompt (default: things are heating up)',
          image_prompt: 'optional; used when generating source image first',
          image: 'data URL | /media/id | https URL | raw b64 (I2V source)',
          model: 'bonanza-video | bonanza-clip',
          aspectRatio: ASPECT_RATIOS.join(' | '),
          qualityPreset: 'draft | normal (source image only)',
          timeout_ms: 'video wait; default VIDEO_TIMEOUT_MS',
          generate_timeout_ms: 'T2I wait when generate-then-animate',
          negativePrompt: 'optional; forwarded to animate',
          imageSize: '{ width, height } or width+height',
          jobId: 'source.jobId from prior generate (or media meta)',
          batchIndex: 'source.batchIndex (default 0)',
          isUploaded: 'source.isUploaded true for user uploads',
          withSavedImageId: 'bool; default true',
          segments: '1-4 sequential clips on same source (duration workaround; default 1)',
          seconds: 'optional target seconds → ceil(seconds/4) segments (Free ~4s/clip; max 4)',
          duration: 'alias of seconds (NOT true upstream duration)',
          stitch: 'bool; default true — ffmpeg concat if available, else multi-clip response',
          note: 'Upstream has no duration/fps/model. Free ~4s / Plus ~6s per clip. segments/seconds = multi-clip workaround (N queues). Upload I2V often needs Plus. Install system ffmpeg to auto-stitch.',
        },
        upload: {
          endpoint: 'POST /api/media/upload',
          body: 'image | data | b64_json (data URL or raw base64); optional content_type, width, height, jobId, batchIndex',
          returns: '{ id, path: /media/:id, bytes, contentType }',
        },
      },
    },
  };
}

/**
 * @param {object} args
 * @param {import('http').IncomingMessage | Request} args.req
 * @param {URL} args.url
 * @param {object} args.body
 */
export async function handleGenerate({ req, url, body }) {
  const auth = requireApiKey(req, url);
  if (!auth.ok) {
    return { status: auth.status, body: auth.error };
  }

  const cfg = getConfig();
  const parsed = parseGenerateBody(body || {});

  if (!parsed.prompt) {
    return {
      status: 400,
      body: {
        error: {
          message: 'prompt is required (or messages[].content)',
          type: 'invalid_request_error',
          code: 'missing_prompt',
        },
      },
    };
  }

  if (parsed.prompt.length > 4000) {
    return {
      status: 400,
      body: {
        error: {
          message: 'prompt too long (max 4000 chars)',
          type: 'invalid_request_error',
          code: 'prompt_too_long',
        },
      },
    };
  }

  const timeoutMs = parsed.timeoutMs
    ? Math.min(Number(parsed.timeoutMs), cfg.onVercel ? cfg.timeoutMs : Math.max(cfg.timeoutMs, Number(parsed.timeoutMs)))
    : cfg.timeoutMs;

  const genOpts = {
    prompt: parsed.prompt,
    qualityPreset: parsed.qualityPreset,
    aspectRatio: parsed.aspectRatio,
    timeoutMs,
    config: cfg,
  };

  let result;
  let parallelMeta = null;

  if (parsed.parallel > 1) {
    const batch = await generateParallel({ ...genOpts, parallel: parsed.parallel });
    parallelMeta = {
      parallel: batch.parallel,
      completed: batch.results.filter((r) => r.ok).length,
      statuses: batch.results.map((r) => r.status),
    };
    result = batch.winner || batch.results[0];
    // attach all if no winner
    if (!batch.winner) {
      result = {
        ...result,
        parallelResults: batch.results.map((r) => ({
          status: r.status,
          reason: r.reason,
          ms: r.ms,
          jobId: r.jobId,
          imageSize: r.imageSize,
          errorMessages: r.errorMessages,
        })),
      };
    }
  } else {
    result = await generateOnce(genOpts);
  }

  const openai = toOpenAIImagesResponse(result, {
    model: parsed.model,
    responseFormat: parsed.responseFormat,
    maxImages: parsed.n,
  });
  if (parallelMeta) openai.bonanza.parallel = parallelMeta;

  // HTTP status mapping
  if (result.ok) {
    return { status: 200, body: openai };
  }

  if (result.status === 'failed' || result.reason === 'error-message') {
    return {
      status: 502,
      body: {
        ...openai,
        error: {
          message: result.errorMessages?.[0] || result.error || 'upstream generation failed',
          type: 'upstream_error',
          code: 'generation_failed',
        },
      },
    };
  }

  if (result.status === 'queued' || result.reason === 'timeout') {
    // 202-like semantics but many clients prefer 200 with ok:false — use 504 for gateway timeout
    return {
      status: 504,
      body: {
        ...openai,
        error: {
          message:
            result.note ||
            'Upstream job still queued when gateway timeout elapsed. Try local long-timeout server, parallel>1, or BONANZA_COOKIE.',
          type: 'upstream_timeout',
          code: 'queued_timeout',
          status: result.status,
          reason: result.reason,
        },
      },
    };
  }

  return {
    status: 502,
    body: {
      ...openai,
      error: {
        message: result.error || result.reason || 'generation unsuccessful',
        type: 'upstream_error',
        code: 'generation_unsuccessful',
      },
    },
  };
}

/**
 * Image-to-Video (and optional generate-then-animate).
 * POST body: prompt / image / image_prompt / aspectRatio / timeout_ms / model
 */
export async function handleVideo({ req, url, body }) {
  const auth = requireApiKey(req, url);
  if (!auth.ok) {
    return { status: auth.status, body: auth.error };
  }

  const cfg = getConfig();
  if (!cfg.bonanzaCookie) {
    return {
      status: 401,
      body: {
        error: {
          message:
            'BONANZA_COOKIE required for video clips (upstream: Sign in to create clips). Save cookie via POST /api/cookie-config or .env.',
          type: 'auth_error',
          code: 'cookie_required',
        },
      },
    };
  }

  if (cfg.onVercel) {
    return {
      status: 503,
      body: {
        error: {
          message:
            'Video generation needs long Free-queue waits (often 10–20+ min). Use the local Node server (npm start), not Vercel Hobby (60s cap).',
          type: 'invalid_request_error',
          code: 'local_only_video',
        },
      },
    };
  }

  const parsed = parseVideoBody(body || {});
  const hasImage = Boolean(parsed.image || parsed.hasImage);
  const imagePrompt = String(parsed.imagePrompt || '').trim();
  const clipPrompt = String(parsed.prompt || DEFAULT_CLIP_PROMPT).trim() || DEFAULT_CLIP_PROMPT;

  if (!hasImage && !imagePrompt) {
    return {
      status: 400,
      body: {
        error: {
          message:
            'Provide image (data URL, /media/id, or https) for I2V, or prompt to generate a source image then animate. Clip/motion prompt defaults to "things are heating up" (override with clip_prompt).',
          type: 'invalid_request_error',
          code: 'missing_image_or_prompt',
          params: {
            image: 'data:image/…;base64,… | /media/:id | https://…',
            prompt:
              'without image → T2I source prompt; with image → clip motion prompt',
            clip_prompt: 'motion prompt (default: things are heating up)',
            image_prompt: 'explicit T2I prompt when also sending clip_prompt',
            aspectRatio: ASPECT_RATIOS,
            model: 'bonanza-video | bonanza-clip',
            qualityPreset: 'draft | normal (source image only)',
            negativePrompt: 'optional',
            imageSize: '{width,height}',
            jobId: 'source generate jobId',
            batchIndex: 0,
            isUploaded: false,
            timeout_ms: 'default VIDEO_TIMEOUT_MS (~25min local)',
            generate_timeout_ms: 'T2I phase timeout',
            segments: '1-4 sequential clips (duration workaround)',
            seconds: 'target seconds → segments via Free~4s (max 4 clips)',
            stitch: 'default true; needs system ffmpeg to concat',
          },
        },
      },
    };
  }

  const videoTimeoutMs = parsed.timeoutMs
    ? Math.min(
        Number(parsed.timeoutMs),
        cfg.onVercel ? cfg.videoTimeoutMs : Math.max(cfg.videoTimeoutMs, Number(parsed.timeoutMs))
      )
    : cfg.videoTimeoutMs;

  const genTimeoutMs = parsed.generateTimeoutMs
    ? Number(parsed.generateTimeoutMs)
    : cfg.timeoutMs;

  const result = await generateThenAnimate({
    config: cfg,
    // T2I source prompt (ignored when image provided)
    prompt: hasImage ? undefined : imagePrompt,
    clipPrompt,
    image: parsed.image || undefined,
    imageDataUrl: parsed.image || undefined,
    qualityPreset: parsed.qualityPreset,
    aspectRatio: parsed.aspectRatio,
    imageSize: parsed.imageSize,
    source: parsed.source,
    negativePrompt: parsed.negativePrompt,
    withSavedImageId: parsed.withSavedImageId,
    timeoutMs: videoTimeoutMs,
    generateTimeoutMs: genTimeoutMs,
    videoTimeoutMs,
    segments: parsed.segments,
    stitch: parsed.stitch,
    seconds: parsed.targetSeconds,
  });

  const openai = toOpenAIVideosResponse(result, { model: parsed.model });

  if (result.ok) {
    return { status: 200, body: openai };
  }

  if (result.code === 'cookie_required') {
    return {
      status: 401,
      body: {
        ...openai,
        error: {
          message: result.error,
          type: 'auth_error',
          code: 'cookie_required',
        },
      },
    };
  }

  if (result.status === 'failed' || result.reason === 'error-message') {
    return {
      status: 502,
      body: {
        ...openai,
        error: {
          message: result.errorMessages?.[0] || result.error || 'upstream animate failed',
          type: 'upstream_error',
          code: 'video_failed',
        },
      },
    };
  }

  if (result.status === 'queued' || result.reason === 'timeout' || result.reason === 'animate_wait_timeout') {
    return {
      status: 504,
      body: {
        ...openai,
        error: {
          message:
            result.note ||
            'Video job still queued/generating when gateway timeout elapsed. Raise VIDEO_TIMEOUT_MS (Free queue often 10–20 min).',
          type: 'upstream_timeout',
          code: 'video_timeout',
          status: result.status,
          reason: result.reason,
        },
      },
    };
  }

  return {
    status: 502,
    body: {
      ...openai,
      error: {
        message: result.error || result.reason || 'video generation unsuccessful',
        type: 'upstream_error',
        code: result.code || 'video_unsuccessful',
      },
    },
  };
}

/** Auth-only probe */
export function handleAuthCheck(req, url) {
  const auth = requireApiKey(req, url);
  if (!auth.ok) return { status: auth.status, body: auth.error };
  return {
    status: 200,
    body: { ok: true, message: 'API key valid', keySuffix: auth.key.slice(-4) },
  };
}

/**
 * Local-only BONANZA_COOKIE config (GET status / POST set / DELETE clear).
 * Applies to process.env immediately and persists to .env.
 * @param {object} args
 * @param {import('http').IncomingMessage | Request} args.req
 * @param {URL} args.url
 * @param {object} [args.body]
 * @param {string} [args.method]
 */
export async function handleCookieConfig({ req, url, body, method }) {
  const cfg = getConfig();
  const m0 = String(method || req.method || 'GET').toUpperCase();
  // GET status is open (no secrets returned beyond cookie names/preview).
  // Mutations still require a valid gateway API key.
  if (m0 !== 'GET') {
    const auth = requireApiKey(req, url);
    if (!auth.ok) return { status: auth.status, body: auth.error };
  }
  if (cfg.onVercel) {
    return {
      status: 403,
      body: {
        error: {
          message:
            'Cookie config is only available on the local Node server (not Vercel). Set BONANZA_COOKIE in the deployment env instead.',
          type: 'invalid_request_error',
          code: 'local_only',
        },
      },
    };
  }

  const m = String(method || req.method || 'GET').toUpperCase();

  if (m === 'GET') {
    const meta = cookieMeta(cfg.bonanzaCookie);
    return {
      status: 200,
      body: {
        ok: true,
        ...meta,
        envFile: '.env',
        note: meta.configured
          ? 'BONANZA_COOKIE is active for upstream WS requests'
          : 'Paste cookie from bonanzagen.com Console export, then POST to save',
      },
    };
  }

  if (m === 'POST') {
    const raw =
      body?.cookie ?? body?.BONANZA_COOKIE ?? body?.value ?? body?.bonanzaCookie ?? '';
    const value = applyCookieEnv(raw);
    if (!value) {
      return {
        status: 400,
        body: {
          error: {
            message:
              'cookie is empty. Paste full Cookie header or BONANZA_COOKIE=... line from Console export.',
            type: 'invalid_request_error',
            code: 'empty_cookie',
          },
        },
      };
    }
    const persisted = persistCookieToEnvFile(value);
    return {
      status: 200,
      body: {
        ok: true,
        applied: true,
        persisted: true,
        ...persisted.meta,
        message: 'BONANZA_COOKIE applied to process.env and written to .env (no restart needed)',
      },
    };
  }

  if (m === 'DELETE') {
    applyCookieEnv('');
    persistCookieToEnvFile('');
    return {
      status: 200,
      body: {
        ok: true,
        applied: true,
        cleared: true,
        configured: false,
        length: 0,
        names: [],
        preview: null,
        message: 'BONANZA_COOKIE cleared from process.env and .env',
      },
    };
  }

  return {
    status: 405,
    body: {
      error: {
        message: 'Use GET, POST, or DELETE',
        type: 'invalid_request_error',
        code: 'method_not_allowed',
      },
    },
  };
}

/**
 * Local-only gateway API_KEY config (GET status / POST set / DELETE clear).
 * - No keys yet: POST allowed without auth (bootstrap on local).
 * - Keys exist: require valid current API key to change/clear.
 */
export async function handleApiKeyConfig({ req, url, body, method }) {
  const cfg = getConfig();
  if (cfg.onVercel) {
    return {
      status: 403,
      body: {
        error: {
          message:
            'API key config is only available on the local Node server (not Vercel). Set API_KEY in the deployment env instead.',
          type: 'invalid_request_error',
          code: 'local_only',
        },
      },
    };
  }

  const m = String(method || req.method || 'GET').toUpperCase();
  const hasKeys = getConfig().apiKeys.length > 0;

  // Protect mutations (and detailed GET) when keys already configured
  if (hasKeys && m !== 'GET') {
    const auth = requireApiKey(req, url);
    if (!auth.ok) return { status: auth.status, body: auth.error };
  }

  if (m === 'GET') {
    const meta = apiKeyMetaFromEnv();
    return {
      status: 200,
      body: {
        ok: true,
        ...meta,
        envFile: '.env',
        localOnly: true,
        note: meta.configured
          ? 'Gateway API_KEY is active (use Authorization: Bearer)'
          : 'No API_KEY yet — enter a key in the console and save to server',
      },
    };
  }

  if (m === 'POST') {
    const raw =
      body?.apiKey ??
      body?.API_KEY ??
      body?.api_key ??
      body?.key ??
      body?.value ??
      body?.apiKeys ??
      body?.API_KEYS ??
      '';
    const normalized = normalizeApiKeyInput(raw);
    if (!normalized) {
      return {
        status: 400,
        body: {
          error: {
            message: 'apiKey is empty',
            type: 'invalid_request_error',
            code: 'empty_api_key',
          },
        },
      };
    }
    applyApiKeyEnv(normalized);
    const persisted = persistApiKeyToEnvFile(normalized);
    return {
      status: 200,
      body: {
        ok: true,
        applied: true,
        persisted: true,
        ...persisted.meta,
        message:
          'API_KEY applied to process.env and written to .env (no restart needed). Also save the same key in the browser field for console calls.',
      },
    };
  }

  if (m === 'DELETE') {
    applyApiKeyEnv('');
    persistApiKeyToEnvFile('');
    return {
      status: 200,
      body: {
        ok: true,
        applied: true,
        cleared: true,
        configured: false,
        keyCount: 0,
        keySuffix: null,
        preview: null,
        message: 'API_KEY cleared from process.env and .env (local open mode until you set a new key)',
      },
    };
  }

  return {
    status: 405,
    body: {
      error: {
        message: 'Use GET, POST, or DELETE',
        type: 'invalid_request_error',
        code: 'method_not_allowed',
      },
    },
  };
}

/**
 * Upload image to local /media cache for I2V or reuse.
 * Body JSON:
 *   { image|data|b64_json: dataURL|rawBase64, content_type?, width?, height?, jobId?, batchIndex?, filename? }
 * Max ~12MB decoded.
 */
export async function handleMediaUpload({ req, url, body }) {
  const auth = requireApiKey(req, url);
  if (!auth.ok) {
    return { status: auth.status, body: auth.error };
  }

  const raw =
    body?.image ||
    body?.data ||
    body?.b64_json ||
    body?.b64 ||
    body?.file ||
    body?.content ||
    '';
  if (!raw || typeof raw !== 'string') {
    return {
      status: 400,
      body: {
        error: {
          message:
            'Provide image as data URL (data:image/…;base64,…) or raw base64 in field image / data / b64_json',
          type: 'invalid_request_error',
          code: 'missing_image',
        },
      },
    };
  }

  let contentType =
    body?.content_type || body?.contentType || body?.mime || body?.type || null;
  let b64 = String(raw).trim();
  const dataUrlMatch = b64.match(/^data:([^;]+);base64,(.+)$/i);
  if (dataUrlMatch) {
    contentType = contentType || dataUrlMatch[1];
    b64 = dataUrlMatch[2];
  }
  b64 = b64.replace(/\s/g, '');
  if (!contentType) contentType = 'image/png';
  if (!/^image\//i.test(contentType)) {
    return {
      status: 400,
      body: {
        error: {
          message: 'Only image/* uploads are supported (got ' + contentType + ')',
          type: 'invalid_request_error',
          code: 'unsupported_media_type',
        },
      },
    };
  }

  let buffer;
  try {
    buffer = Buffer.from(b64, 'base64');
  } catch {
    return {
      status: 400,
      body: {
        error: {
          message: 'Invalid base64 payload',
          type: 'invalid_request_error',
          code: 'invalid_base64',
        },
      },
    };
  }
  if (!buffer.length || buffer.length < 32) {
    return {
      status: 400,
      body: {
        error: {
          message: 'Decoded image too small or empty',
          type: 'invalid_request_error',
          code: 'invalid_image',
        },
      },
    };
  }
  const maxBytes = 12 * 1024 * 1024;
  if (buffer.length > maxBytes) {
    return {
      status: 413,
      body: {
        error: {
          message: `Image too large (max ${maxBytes} bytes decoded)`,
          type: 'invalid_request_error',
          code: 'payload_too_large',
        },
      },
    };
  }

  // Basic magic-byte sniff
  const isPng = buffer[0] === 0x89 && buffer[1] === 0x50;
  const isJpg = buffer[0] === 0xff && buffer[1] === 0xd8;
  const isGif = buffer[0] === 0x47 && buffer[1] === 0x49;
  const isWebp = buffer.length > 12 && buffer.toString('ascii', 0, 4) === 'RIFF';
  if (!isPng && !isJpg && !isGif && !isWebp) {
    return {
      status: 400,
      body: {
        error: {
          message: 'Payload does not look like PNG/JPEG/GIF/WebP',
          type: 'invalid_request_error',
          code: 'invalid_image',
        },
      },
    };
  }
  if (isPng) contentType = 'image/png';
  else if (isJpg) contentType = 'image/jpeg';
  else if (isGif) contentType = 'image/gif';
  else if (isWebp) contentType = 'image/webp';

  const width =
    body?.width != null && Number.isFinite(Number(body.width)) ? Number(body.width) : null;
  const height =
    body?.height != null && Number.isFinite(Number(body.height)) ? Number(body.height) : null;
  const jobId = body?.jobId || body?.job_id || null;
  const batchIndex =
    body?.batchIndex != null || body?.batch_index != null
      ? Number(body.batchIndex ?? body.batch_index)
      : null;

  const stored = putMediaBuffer(buffer, {
    contentType,
    sourceUrl: body?.filename ? `upload:${body.filename}` : 'upload:local',
    jobId,
    batchIndex,
    width,
    height,
    extra: {
      uploaded: true,
      isUploaded: true,
      filename: body?.filename || null,
    },
  });

  if (!stored) {
    return {
      status: 500,
      body: {
        error: {
          message: 'Failed to store media',
          type: 'server_error',
          code: 'store_failed',
        },
      },
    };
  }

  return {
    status: 200,
    body: {
      ok: true,
      id: stored.id,
      path: stored.path,
      url: stored.path,
      contentType: stored.contentType,
      bytes: stored.bytes,
      jobId: stored.jobId,
      batchIndex: stored.batchIndex,
      width: stored.width,
      height: stored.height,
      isUploaded: true,
      note: 'Use path as video image source. Upstream Free may reject pure uploads (Plus). Prefer generate job /media with jobId.',
    },
  };
}

/** GET /api/media/:id meta (no binary) */
export function handleMediaMeta({ req, url, id }) {
  const auth = requireApiKey(req, url);
  if (!auth.ok) {
    return { status: auth.status, body: auth.error };
  }
  const media = getMedia(id);
  if (!media) {
    return {
      status: 404,
      body: { error: { message: 'Media not found', code: 'media_not_found' } },
    };
  }
  return {
    status: 200,
    body: {
      ok: true,
      id: media.id,
      path: `/media/${media.id}`,
      contentType: media.contentType,
      bytes: media.bytes,
      jobId: media.jobId || null,
      batchIndex: media.batchIndex ?? null,
      width: media.width ?? null,
      height: media.height ?? null,
      createdAt: media.createdAt || null,
      sourceUrl: media.sourceUrl || null,
    },
  };
}
