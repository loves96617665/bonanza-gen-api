/**
 * BonanzaGen WebSocket client (anonymous or cookie-authenticated).
 * Uses global WebSocket (Node 22+ / browsers) or optional `ws` package.
 */

import crypto from 'node:crypto';
import { getConfig, normalizeAspect, resolveModel, QUALITY_PRESETS, ASPECT_RATIOS } from './config.js';

let WsImpl = typeof WebSocket !== 'undefined' ? WebSocket : null;

async function getWebSocket() {
  if (WsImpl) return WsImpl;
  try {
    const mod = await import('ws');
    WsImpl = mod.default || mod.WebSocket || mod;
    return WsImpl;
  } catch {
    return null;
  }
}

function uuid() {
  return crypto.randomUUID();
}

function shrink(value, depth = 0) {
  if (value == null) return value;
  if (typeof value === 'string') {
    if (value.startsWith('data:')) return `[data-url len=${value.length}]`;
    if (value.length > 500 && /^https?:\/\//.test(value)) return value.slice(0, 200) + `…(len=${value.length})`;
    if (value.length > 4000) return value.slice(0, 600) + `…(len=${value.length})`;
    return value;
  }
  if (typeof value !== 'object') return value;
  if (depth > 8) return '[max-depth]';
  if (Array.isArray(value)) return value.map((v) => shrink(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = shrink(v, depth + 1);
  return out;
}

function mediaUrl(u, cdn) {
  if (!u || typeof u !== 'string') return null;
  if (u.startsWith('data:')) return u;
  if (/^https?:\/\//i.test(u)) return u;
  return new URL(u.replace(/^\//, ''), cdn + '/').href;
}

function extractImages(job, cdn) {
  const out = [];
  const pushImg = (img, index) => {
    if (!img || typeof img !== 'object') return;
    const candidates = [
      img.url,
      img.preview,
      img.path,
      img.src,
      img.imageUrl,
      img.fullUrl,
      img.thumbnail,
      img.previewUrl,
    ].filter(Boolean);
    const urls = candidates.map((c) => mediaUrl(c, cdn)).filter(Boolean);
    if (!urls.length && !img.metadata) return;
    out.push({
      index: img.batchIndex ?? index,
      url: urls[0] || null,
      urls,
      seed: img.seed ?? null,
      modelName: img.metadata?.modelName || img.metadata?.model || null,
      steps: img.metadata?.steps ?? null,
      cfgScale: img.metadata?.cfgScale ?? null,
      parameters: img.metadata?.parameters || null,
      metadata: img.metadata || null,
    });
  };

  (job?.images || []).forEach((img, i) => pushImg(img, i));
  for (const slot of job?.slots || []) {
    if (slot?.image) pushImg(slot.image, slot.index);
  }
  return out;
}

/**
 * Single generate over WebSocket.
 */
export function generateOnce(opts = {}) {
  const cfg = opts.config || getConfig();
  const prompt = String(opts.prompt || '').trim();
  const aspectRatio = normalizeAspect(opts.aspectRatio || opts.size || '1:1');
  let qualityPreset = String(opts.qualityPreset || opts.quality || 'normal').toLowerCase();
  if (!QUALITY_PRESETS.includes(qualityPreset)) qualityPreset = 'normal';
  const timeoutMs = Math.max(5000, Number(opts.timeoutMs || cfg.timeoutMs));

  return new Promise((resolve) => {
    if (!prompt) {
      resolve({
        ok: false,
        status: 'error',
        error: 'prompt is required',
        code: 'invalid_prompt',
      });
      return;
    }

    const sessionId = uuid();
    const requestId = uuid();
    const url = `${cfg.bonanzaWs}?sessionId=${encodeURIComponent(sessionId)}`;
    const started = Date.now();
    const events = [];
    const jobs = [];
    let lastStatus = null;
    let settled = false;
    let finishTimer = null;
    let ws;

    const finish = (reason) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (finishTimer) clearTimeout(finishTimer);
      try {
        ws?.close();
      } catch {
        /* */
      }

      const lastJob = jobs[jobs.length - 1] || null;
      const images = extractImages(lastJob, cfg.bonanzaCdn);
      const finalStatus = lastJob?.status || lastStatus || null;
      const ok = finalStatus === 'complete' && images.some((i) => i.url);

      resolve({
        ok,
        reason,
        status: finalStatus || reason,
        ms: Date.now() - started,
        sessionId,
        requestId,
        prompt,
        aspectRatio,
        qualityPreset,
        imageSize: lastJob?.imageSize || null,
        requestedImageCount: lastJob?.requestedImageCount ?? null,
        jobId: lastJob?.id || null,
        job: shrink(lastJob),
        images,
        timeline: jobs.map((j) => ({
          status: j.status,
          updatedAt: j.updatedAt,
          imageCount: j.images?.length ?? 0,
          slotStatuses: (j.slots || []).map((s) => s.status),
        })),
        errorMessages: events
          .filter((e) => e.type === 'error')
          .map((e) => e.parsed?.message || e.parsed?.error || 'error'),
        eventTypes: events.map((e) => e.type || e.kind).filter(Boolean),
        note:
          finalStatus === 'queued'
            ? 'Job accepted but still queued when timeout hit. Anonymous tier often has very low priority; set BONANZA_COOKIE after login for better odds.'
            : undefined,
      });
    };

    const timer = setTimeout(() => finish('timeout'), timeoutMs);

    const headers = {
      Origin: cfg.bonanzaOrigin,
      Referer: `${cfg.bonanzaOrigin}/generate`,
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    };
    if (cfg.bonanzaCookie) headers.Cookie = cfg.bonanzaCookie;

    (async () => {
      const WS = await getWebSocket();
      if (!WS) {
        resolve({
          ok: false,
          status: 'error',
          error: 'WebSocket is not available (need Node 22+ or dependency `ws`)',
          code: 'no_websocket',
        });
        return;
      }

      try {
        ws = new WS(url, { headers });
      } catch {
        try {
          ws = new WS(url);
        } catch (e) {
          resolve({
            ok: false,
            status: 'error',
            error: String(e?.message || e),
            code: 'ws_construct_failed',
          });
          return;
        }
      }

      const onOpen = () => {
        events.push({ kind: 'open', t: Date.now() - started });
        const payload = {
          type: 'generate',
          requestId,
          prompt,
          aspectRatio,
          qualityPreset,
        };
        ws.send(JSON.stringify(payload));
        events.push({ kind: 'sent', t: Date.now() - started, type: 'generate' });
      };

      const onMessage = (ev) => {
        const raw = typeof ev?.data === 'string' ? ev.data : String(ev?.data ?? ev);
        let parsed = null;
        try {
          parsed = JSON.parse(raw);
        } catch {
          /* */
        }
        const type = parsed?.type || null;
        events.push({ kind: 'message', t: Date.now() - started, type, parsed: shrink(parsed) });

        if (type === 'job' && parsed.job) {
          jobs.push(parsed.job);
          lastStatus = parsed.job.status;
          if (['complete', 'failed', 'interrupted'].includes(parsed.job.status)) {
            finishTimer = setTimeout(() => finish(`job-${parsed.job.status}`), 400);
          }
        }
        if (type === 'error') {
          finishTimer = setTimeout(() => finish('error-message'), 200);
        }
      };

      const onError = () => {
        events.push({ kind: 'socket-error', t: Date.now() - started });
      };

      const onClose = (ev) => {
        const code = ev?.code ?? ev;
        events.push({ kind: 'close', t: Date.now() - started, code });
        finish(settled ? 'close-after-done' : 'close');
      };

      if (typeof ws.addEventListener === 'function') {
        ws.addEventListener('open', onOpen);
        ws.addEventListener('message', onMessage);
        ws.addEventListener('error', onError);
        ws.addEventListener('close', onClose);
      } else {
        ws.on('open', onOpen);
        ws.on('message', (data) => onMessage({ data: data.toString() }));
        ws.on('error', onError);
        ws.on('close', onClose);
      }
    })();
  });
}

/**
 * Parallel multi-session generate (scheme A).
 */
export async function generateParallel(opts = {}) {
  const n = Math.min(12, Math.max(1, Number(opts.parallel || opts.n || 1)));
  const base = { ...opts };
  delete base.parallel;
  delete base.n;

  if (n === 1) {
    const one = await generateOnce(base);
    return { winner: one.ok ? one : null, results: [one], parallel: 1 };
  }

  const tasks = Array.from({ length: n }, () => generateOnce({ ...base }));
  const results = await Promise.all(tasks);
  const winner = results.find((r) => r.ok) || null;
  return { winner, results, parallel: n };
}

export async function fetchUpstreamHealth(cfg) {
  const c = cfg || getConfig();
  try {
    const res = await fetch(c.bonanzaApi + '/health', {
      headers: { Accept: 'application/json', Origin: c.bonanzaOrigin },
    });
    const data = await res.json();
    return { ok: res.ok, status: res.status, data };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}

export async function fetchPlans(cfg) {
  const c = cfg || getConfig();
  try {
    const res = await fetch(c.bonanzaApi + '/v1/plans', {
      headers: { Accept: 'application/json', Origin: c.bonanzaOrigin },
    });
    const data = await res.json();
    return { ok: res.ok, data };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}

export function toOpenAIImagesResponse(result, { model, created } = {}) {
  const ts = created || Math.floor(Date.now() / 1000);
  const data = (result.images || [])
    .filter((i) => i.url)
    .map((i) => ({
      url: i.url,
      revised_prompt: result.prompt,
      b64_json: i.url?.startsWith('data:') ? i.url.replace(/^data:[^;]+;base64,/, '') : undefined,
    }));

  for (const d of data) {
    if (!d.b64_json) delete d.b64_json;
  }

  return {
    created: ts,
    data,
    model: model || `bonanza-${result.qualityPreset}`,
    bonanza: {
      ok: result.ok,
      status: result.status,
      reason: result.reason,
      ms: result.ms,
      jobId: result.jobId,
      sessionId: result.sessionId,
      requestId: result.requestId,
      aspectRatio: result.aspectRatio,
      qualityPreset: result.qualityPreset,
      imageSize: result.imageSize,
      images: result.images,
      timeline: result.timeline,
      errorMessages: result.errorMessages,
      note: result.note,
      parallelResults: result.parallelResults,
    },
  };
}

export function parseGenerateBody(body = {}) {
  const prompt =
    body.prompt ||
    body.text ||
    body.input ||
    (Array.isArray(body.messages) ? body.messages.map((m) => m.content).filter(Boolean).join('\n') : '') ||
    '';

  const modelInfo = resolveModel(body.model || body.model_id || body.qualityPreset);
  const qualityPreset =
    (QUALITY_PRESETS.includes(String(body.qualityPreset || '').toLowerCase()) && String(body.qualityPreset).toLowerCase()) ||
    (QUALITY_PRESETS.includes(String(body.quality || '').toLowerCase()) && String(body.quality).toLowerCase()) ||
    modelInfo.qualityPreset;

  const aspectRatio = normalizeAspect(body.aspectRatio || body.aspect_ratio || body.size || body.ratio || '1:1');
  const parallel = Math.min(8, Math.max(1, Number(body.parallel || body.n_parallel || 1) || 1));
  const n = Math.min(4, Math.max(1, Number(body.n || 1) || 1));
  const responseFormat = body.response_format || body.responseFormat || 'url';
  const timeoutMs = body.timeout_ms || body.timeoutMs || undefined;

  return {
    prompt: String(prompt).trim(),
    model: modelInfo.id,
    qualityPreset: String(qualityPreset).toLowerCase(),
    aspectRatio,
    parallel: Math.max(parallel, n > 1 ? n : 1),
    responseFormat,
    timeoutMs,
    raw: body,
  };
}

export { QUALITY_PRESETS, ASPECT_RATIOS, resolveModel, normalizeAspect };
