/**
 * Shared request handlers used by Vercel functions and local server.
 */

import { requireApiKey } from './auth.js';
import {
  getConfig,
  MODELS,
  QUALITY_PRESETS,
  ASPECT_RATIOS,
} from './config.js';
import {
  generateOnce,
  generateParallel,
  fetchUpstreamHealth,
  fetchPlans,
  parseGenerateBody,
  toOpenAIImagesResponse,
} from './bonanza.js';

export async function handleHealth() {
  const cfg = getConfig();
  const [up, plans] = await Promise.all([fetchUpstreamHealth(cfg), fetchPlans(cfg)]);
  return {
    status: 200,
    body: {
      status: 'ok',
      service: 'bonanza-gen-api',
      version: '1.0.0',
      time: new Date().toISOString(),
      runtime: cfg.onVercel ? 'vercel' : 'node',
      timeoutMs: cfg.timeoutMs,
      authRequired: cfg.apiKeys.length > 0 || cfg.onVercel,
      cookieConfigured: Boolean(cfg.bonanzaCookie),
      upstream: {
        api: cfg.bonanzaApi,
        ws: cfg.bonanzaWs,
        health: up.ok ? up.data : { error: up.error || up },
        plans: plans.ok ? plans.data : { error: plans.error },
      },
      limits: {
        qualityPresets: QUALITY_PRESETS,
        aspectRatios: ASPECT_RATIOS,
        note:
          'Vercel Hobby maxDuration≈60s. Anonymous Bonanza jobs often stay queued longer — use local server or BONANZA_COOKIE.',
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
      })),
      qualityPresets: QUALITY_PRESETS,
      aspectRatios: ASPECT_RATIOS,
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

  const openai = toOpenAIImagesResponse(result, { model: parsed.model });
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

/** Auth-only probe */
export function handleAuthCheck(req, url) {
  const auth = requireApiKey(req, url);
  if (!auth.ok) return { status: auth.status, body: auth.error };
  return {
    status: 200,
    body: { ok: true, message: 'API key valid', keySuffix: auth.key.slice(-4) },
  };
}
