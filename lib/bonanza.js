/**
 * BonanzaGen WebSocket client (anonymous or cookie-authenticated).
 * Uses global WebSocket (Node 22+ / browsers) or optional `ws` package.
 */

import crypto from 'node:crypto';
import {
  getConfig,
  normalizeAspect,
  resolveModel,
  QUALITY_PRESETS,
  ASPECT_RATIOS,
  DEFAULT_CLIP_PROMPT,
} from './config.js';
import { materializeOne, getMedia, updateMediaMeta } from './media-store.js';
import {
  resolveSegmentCount,
  stitchVideos,
  CLIP_SECONDS_FREE,
  MAX_SEGMENTS,
} from './video-stitch.js';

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

function mediaUrl(u, cdn, api) {
  if (!u || typeof u !== 'string') return null;
  if (u.startsWith('data:')) return u;
  if (/^https?:\/\//i.test(u)) return u;
  const pathPart = u.startsWith('/') ? u : '/' + u;
  // Prefer CDN for absolute display URL; keep raw path for alternate host tries
  if (cdn) {
    try {
      return new URL(pathPart.replace(/^\//, ''), cdn.endsWith('/') ? cdn : cdn + '/').href;
    } catch {
      return (cdn.replace(/\/$/, '') + pathPart);
    }
  }
  if (api) return api.replace(/\/$/, '') + pathPart;
  return pathPart;
}

function imageDedupeKey(img) {
  if (!img) return '';
  const u = img.url || img.urls?.[0] || '';
  const seed = img.seed ?? '';
  const model = img.modelName || img.metadata?.modelName || img.metadata?.model || '';
  const idx = img.index ?? '';
  return `${u}|${seed}|${model}|${idx}`;
}

/**
 * Extract unique images from job. Prefer job.images; fall back to slots only
 * when images[] is empty (slots often mirror the same objects → duplicates).
 */
function extractImages(job, cdn, api) {
  const out = [];
  const seen = new Set();
  const pushImg = (img, index, from) => {
    if (!img || typeof img !== 'object') return;
    const rawCandidates = [
      img.url,
      img.preview,
      img.path,
      img.src,
      img.imageUrl,
      img.fullUrl,
      img.thumbnail,
      img.previewUrl,
    ].filter(Boolean);
    const urls = [];
    for (const c of rawCandidates) {
      const abs = mediaUrl(c, cdn, api);
      if (abs && !urls.includes(abs)) urls.push(abs);
      // Also keep API-host variant for /api/images paths
      if (typeof c === 'string' && c.includes('/api/images') && api) {
        const pathPart = c.startsWith('http')
          ? (() => {
              try {
                const x = new URL(c);
                return x.pathname + x.search;
              } catch {
                return null;
              }
            })()
          : c.startsWith('/')
            ? c
            : '/' + c;
        if (pathPart) {
          const apiUrl = api.replace(/\/$/, '') + pathPart;
          if (!urls.includes(apiUrl)) urls.push(apiUrl);
        }
      }
    }
    if (!urls.length && !img.metadata) return;
    const entry = {
      index: img.batchIndex ?? index,
      url: urls[0] || null,
      urls,
      rawPaths: rawCandidates,
      seed: img.seed ?? null,
      modelName: img.metadata?.modelName || img.metadata?.model || null,
      steps: img.metadata?.steps ?? null,
      cfgScale: img.metadata?.cfgScale ?? null,
      parameters: img.metadata?.parameters || null,
      metadata: img.metadata || null,
      from: from || 'images',
    };
    const key = imageDedupeKey(entry);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(entry);
  };

  const list = job?.images || [];
  if (list.length) {
    list.forEach((img, i) => pushImg(img, i, 'images'));
  } else {
    for (const slot of job?.slots || []) {
      if (slot?.image) pushImg(slot.image, slot.index, 'slot');
    }
  }
  return out;
}

/**
 * Download each image ASAP into local /media cache (CDN URLs expire quickly).
 * Pass jobId so later I2V can rebuild source.jobId from /media/:id.
 */
export async function materializeImages(images, cfg, { includeB64 = true, jobId = null } = {}) {
  if (!Array.isArray(images) || !images.length) return images || [];
  const out = [];
  for (const img of images) {
    const candidates = [...(img.urls || []), img.url, ...(img.rawPaths || [])].filter(Boolean);
    const batchIndex = img.index ?? img.batchIndex ?? null;
    const width = img.metadata?.width ?? img.width ?? null;
    const height = img.metadata?.height ?? img.height ?? null;
    try {
      const mat = await materializeOne(candidates, cfg, {
        includeB64,
        jobId: jobId || img.jobId || null,
        batchIndex,
        width,
        height,
      });
      if (mat.ok) {
        out.push({
          ...img,
          // Prefer durable same-origin path for UI / OpenAI url field
          url: mat.localPath || mat.dataUrl || img.url,
          localPath: mat.localPath || null,
          localId: mat.localId || null,
          dataUrl: mat.dataUrl || null,
          b64_json: mat.b64_json || null,
          contentType: mat.contentType || null,
          bytes: mat.bytes ?? null,
          upstreamUrl: mat.upstreamUrl || img.url || null,
          materialized: true,
          jobId: mat.jobId || jobId || img.jobId || null,
          batchIndex: mat.batchIndex ?? batchIndex,
        });
      } else {
        out.push({
          ...img,
          materialized: false,
          materializeError: mat.error || 'all-candidates-failed',
          tried: mat.tried || candidates,
        });
      }
    } catch (e) {
      out.push({
        ...img,
        materialized: false,
        materializeError: String(e?.message || e),
      });
    }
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
      // Prefer CDN display URL + API host variants for immediate download
      const rawImages = extractImages(lastJob, cfg.bonanzaCdn, cfg.bonanzaApi);
      const finalStatus = lastJob?.status || lastStatus || null;

      const settle = (images, materializeMeta) => {
        const ok =
          finalStatus === 'complete' &&
          images.some((i) => i.localPath || i.dataUrl || i.b64_json || i.url);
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
          materialize: materializeMeta,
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

      // Download CDN bytes immediately — tokens/objects often 404 within minutes
      if (finalStatus === 'complete' && rawImages.length) {
        materializeImages(rawImages, cfg, {
          includeB64: true,
          jobId: lastJob?.id || null,
        })
          .then((images) => {
            const okCount = images.filter((i) => i.materialized).length;
            settle(images, {
              attempted: rawImages.length,
              ok: okCount,
              failed: rawImages.length - okCount,
            });
          })
          .catch((e) => {
            settle(rawImages, {
              attempted: rawImages.length,
              ok: 0,
              failed: rawImages.length,
              error: String(e?.message || e),
            });
          });
        return;
      }

      settle(rawImages, null);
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

export function toOpenAIImagesResponse(result, { model, created, responseFormat, maxImages } = {}) {
  const ts = created || Math.floor(Date.now() / 1000);
  const wantB64 = String(responseFormat || 'url').toLowerCase() === 'b64_json';
  const limit =
    maxImages != null && Number.isFinite(Number(maxImages))
      ? Math.min(8, Math.max(1, Math.floor(Number(maxImages))))
      : null;
  const sourceImages =
    limit != null ? (result.images || []).slice(0, limit) : result.images || [];

  const data = sourceImages
    .filter((i) => i.localPath || i.dataUrl || i.b64_json || i.url)
    .map((i) => {
      // Prefer durable local /media path; avoid multi-MB b64 unless requested
      let url = i.localPath || null;
      if (!url && i.url && (i.url.startsWith('/media/') || i.url.startsWith('data:'))) url = i.url;
      if (!url && i.dataUrl && wantB64) url = i.dataUrl;
      if (!url && i.url) url = i.url;

      let b64 = null;
      if (wantB64) {
        b64 = i.b64_json || null;
        if (!b64 && typeof i.dataUrl === 'string' && i.dataUrl.startsWith('data:')) {
          b64 = i.dataUrl.replace(/^data:[^;]+;base64,/, '');
        }
        if (!b64 && typeof i.url === 'string' && i.url.startsWith('data:')) {
          b64 = i.url.replace(/^data:[^;]+;base64,/, '');
        }
      }

      const item = {
        url,
        revised_prompt: result.prompt,
      };
      if (b64) item.b64_json = b64;
      if (i.modelName) item.modelName = i.modelName;
      if (i.localId) item.local_id = i.localId;
      if (i.jobId) item.job_id = i.jobId;
      if (i.batchIndex != null) item.batch_index = i.batchIndex;
      if (i.upstreamUrl) item.upstream_url = i.upstreamUrl;
      if (i.materialized === true) item.materialized = true;
      if (i.materialized === false && i.materializeError) {
        item.materialize_error = i.materializeError;
      }
      if (wantB64 && item.b64_json && !i.localPath && item.url?.startsWith('data:')) {
        delete item.url;
      }
      if (!item.url) delete item.url;
      if (!item.b64_json) delete item.b64_json;
      return item;
    })

  // Shrink bonanza.images for JSON (drop huge b64 duplicates; keep localPath)
  const slimImages = sourceImages.map((i) => {
    const copy = { ...i };
    if (copy.b64_json && copy.b64_json.length > 120) {
      copy.b64_json = `[base64 len=${copy.b64_json.length}]`;
    }
    if (copy.dataUrl && copy.dataUrl.length > 120) {
      copy.dataUrl = `[data-url len=${copy.dataUrl.length}]`;
    }
    return copy;
  });

  const upstreamCount = Array.isArray(result.images) ? result.images.length : 0;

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
      images: slimImages,
      n: limit != null ? limit : upstreamCount || null,
      upstreamImageCount: upstreamCount,
      materialize: result.materialize || null,
      timeline: result.timeline,
      errorMessages: result.errorMessages,
      note: result.note,
      parallelResults: result.parallelResults,
      accountId: result.accountId || null,
      accountLabel: result.accountLabel || null,
      accountsTried: result.accountsTried || null,
      accountFailover: result.accountFailover || null,
      mediaNote:
        'CDN imagen URLs often 404 quickly. Gateway materializes to /media/:id (and optional b64) right after job complete. Upstream may return multiple tier candidates per job; gateway n limits returned images.',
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
  // parallel = concurrent WS generate sessions (race / redundancy). NOT image count.
  const parallel = Math.min(8, Math.max(1, Number(body.parallel || body.n_parallel || 1) || 1));
  // n = max images returned (OpenAI-compatible). Upstream may emit more tier candidates per job.
  const nRaw = body.n ?? body.max_images ?? body.maxImages ?? body.count ?? 1;
  const n = Math.min(8, Math.max(1, Number(nRaw) || 1));
  const responseFormat = body.response_format || body.responseFormat || 'url';
  const timeoutMs = body.timeout_ms || body.timeoutMs || undefined;

  return {
    prompt: String(prompt).trim(),
    model: modelInfo.id,
    qualityPreset: String(qualityPreset).toLowerCase(),
    aspectRatio,
    parallel,
    n,
    responseFormat,
    timeoutMs,
    raw: body,
  };
}

/**
 * Extract unique videos from animate job. Prefer job.videos[].
 */
function extractVideos(job, cdn, api) {
  const out = [];
  const seen = new Set();
  const pushVid = (vid, index, from) => {
    if (!vid || typeof vid !== 'object') return;
    const rawCandidates = [
      vid.url,
      vid.preview,
      vid.path,
      vid.src,
      vid.videoUrl,
      vid.fullUrl,
      vid.thumbnail,
    ].filter(Boolean);
    const urls = [];
    for (const c of rawCandidates) {
      const abs = mediaUrl(c, cdn, api);
      if (abs && !urls.includes(abs)) urls.push(abs);
      if (typeof c === 'string' && /\/api\/(media|videos|clips|images)/i.test(c) && api) {
        const pathPart = c.startsWith('http')
          ? (() => {
              try {
                const x = new URL(c);
                return x.pathname + x.search;
              } catch {
                return null;
              }
            })()
          : c.startsWith('/')
            ? c
            : '/' + c;
        if (pathPart) {
          const apiUrl = api.replace(/\/$/, '') + pathPart;
          if (!urls.includes(apiUrl)) urls.push(apiUrl);
        }
      }
    }
    if (!urls.length && !vid.metadata) return;
    const entry = {
      index: vid.batchIndex ?? index,
      url: urls[0] || null,
      urls,
      rawPaths: rawCandidates,
      modelName:
        vid.model ||
        vid.metadata?.modelName ||
        vid.metadata?.model ||
        null,
      metadata: vid.metadata || null,
      from: from || 'videos',
    };
    const key = `${entry.url}|${entry.modelName}|${entry.index}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(entry);
  };

  const list = job?.videos || [];
  if (list.length) {
    list.forEach((v, i) => pushVid(v, i, 'videos'));
  } else {
    for (const slot of job?.slots || []) {
      if (slot?.video) pushVid(slot.video, slot.index, 'slot');
    }
  }
  return out;
}

/**
 * Download each video ASAP into local /media cache.
 */
export async function materializeVideos(videos, cfg) {
  if (!Array.isArray(videos) || !videos.length) return videos || [];
  const out = [];
  for (const vid of videos) {
    const candidates = [...(vid.urls || []), vid.url, ...(vid.rawPaths || [])].filter(Boolean);
    try {
      const mat = await materializeOne(candidates, cfg, {
        includeB64: false,
        acceptVideo: true,
      });
      if (mat.ok) {
        out.push({
          ...vid,
          url: mat.localPath || vid.url,
          localPath: mat.localPath || null,
          localId: mat.localId || null,
          contentType: mat.contentType || 'video/mp4',
          bytes: mat.bytes ?? null,
          upstreamUrl: mat.upstreamUrl || vid.url || null,
          materialized: true,
        });
      } else {
        out.push({
          ...vid,
          materialized: false,
          materializeError: mat.error || 'all-candidates-failed',
          tried: mat.tried || candidates,
        });
      }
    } catch (e) {
      out.push({
        ...vid,
        materialized: false,
        materializeError: String(e?.message || e),
      });
    }
  }
  return out;
}

function bufferToDataUrl(buf, contentType = 'image/png') {
  return `data:${contentType};base64,${Buffer.from(buf).toString('base64')}`;
}

/**
 * Resolve imageDataUrl from various gateway inputs:
 * - data: URL
 * - /media/:id local cache
 * - http(s) remote URL (downloaded)
 * - raw base64
 */
export async function resolveImageDataUrl(input, cfg) {
  if (!input) return { ok: false, error: 'no-image-input' };
  const s = String(input).trim();

  if (s.startsWith('data:image/') || s.startsWith('data:application/octet-stream')) {
    return { ok: true, imageDataUrl: s, source: 'data-url' };
  }
  if (s.startsWith('data:') && s.includes(';base64,')) {
    return { ok: true, imageDataUrl: s, source: 'data-url' };
  }

  const mediaMatch = s.match(/^\/?(?:api\/)?media\/([a-zA-Z0-9_-]+)$/i);
  if (mediaMatch) {
    const media = getMedia(mediaMatch[1]);
    if (!media?.buffer) return { ok: false, error: 'local-media-not-found', id: mediaMatch[1] };
    const ct = media.contentType || 'image/png';
    if (!/^image\//i.test(ct)) {
      return { ok: false, error: 'local-media-not-image', contentType: ct };
    }
    const uploaded = Boolean(
      media.extra?.uploaded || media.extra?.isUploaded || String(media.sourceUrl || '').startsWith('upload:')
    );
    return {
      ok: true,
      imageDataUrl: bufferToDataUrl(media.buffer, ct),
      source: uploaded ? 'upload' : 'local-media',
      localId: mediaMatch[1],
      bytes: media.buffer.length,
      jobId: media.jobId || null,
      batchIndex: media.batchIndex ?? null,
      width: media.width ?? null,
      height: media.height ?? null,
      isUploaded: uploaded,
    };
  }

  // bare base64 (no data: prefix)
  if (/^[A-Za-z0-9+/=\s]+$/.test(s) && s.replace(/\s/g, '').length > 200) {
    const b64 = s.replace(/\s/g, '');
    return {
      ok: true,
      imageDataUrl: `data:image/png;base64,${b64}`,
      source: 'raw-b64',
    };
  }

  if (/^https?:\/\//i.test(s) || s.startsWith('/')) {
    const mat = await materializeOne([s], cfg, { includeB64: true, acceptVideo: false });
    if (!mat.ok || !mat.dataUrl) {
      return { ok: false, error: mat.error || 'image-download-failed', tried: mat.tried };
    }
    return {
      ok: true,
      imageDataUrl: mat.dataUrl,
      source: 'remote',
      localPath: mat.localPath,
      localId: mat.localId,
      bytes: mat.bytes,
      upstreamUrl: mat.upstreamUrl,
    };
  }

  return { ok: false, error: 'unsupported-image-input' };
}

/**
 * Image-to-Video via WS type:animate.
 * Requires BONANZA_COOKIE. Holds socket while generating (no reconnect mid-gen).
 */
export function animateOnce(opts = {}) {
  const cfg = opts.config || getConfig();
  const clipPrompt = String(opts.prompt || opts.clipPrompt || DEFAULT_CLIP_PROMPT).trim() || DEFAULT_CLIP_PROMPT;
  const negativePrompt = opts.negativePrompt || opts.negative_prompt || undefined;
  const aspectRatio = normalizeAspect(opts.aspectRatio || opts.size || '1:1');
  const imageSize = opts.imageSize || opts.image_size || null;
  const imageDataUrl = opts.imageDataUrl || opts.image_data_url || null;
  const source = opts.source || {};
  const timeoutMs = Math.max(
    10_000,
    Number(opts.timeoutMs || opts.timeout_ms || cfg.videoTimeoutMs || 1_500_000)
  );
  const withSavedImageId = opts.withSavedImageId !== false;

  return new Promise((resolve) => {
    if (!cfg.bonanzaCookie) {
      resolve({
        ok: false,
        status: 'error',
        error: 'BONANZA_COOKIE required for video/clip (Sign in to create clips)',
        code: 'cookie_required',
      });
      return;
    }
    if (!imageDataUrl || typeof imageDataUrl !== 'string' || !imageDataUrl.startsWith('data:')) {
      resolve({
        ok: false,
        status: 'error',
        error: 'imageDataUrl (data:image/…;base64,…) is required for animate',
        code: 'missing_image',
      });
      return;
    }

    const sessionId = opts.sessionId || uuid();
    const requestId = uuid();
    const savedImageId = withSavedImageId ? uuid() : null;
    const url = `${cfg.bonanzaWs}?sessionId=${encodeURIComponent(sessionId)}`;
    const started = Date.now();
    const events = [];
    const jobs = [];
    let lastStatus = null;
    let settled = false;
    let finishTimer = null;
    let ws;
    let animateJob = null;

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

      const lastJob =
        animateJob ||
        [...jobs].reverse().find((j) => j?.mode === 'animate') ||
        jobs[jobs.length - 1] ||
        null;
      const rawVideos = extractVideos(lastJob, cfg.bonanzaCdn, cfg.bonanzaApi);
      const finalStatus = lastJob?.status || lastStatus || null;

      const settle = (videos, materializeMeta) => {
        const ok =
          finalStatus === 'complete' &&
          videos.some((v) => v.localPath || v.url);
        resolve({
          ok,
          reason,
          status: finalStatus || reason,
          ms: Date.now() - started,
          sessionId,
          requestId,
          prompt: clipPrompt,
          negativePrompt: negativePrompt || null,
          aspectRatio,
          imageSize: lastJob?.imageSize || imageSize || null,
          qualityPreset: 'video',
          modality: 'video',
          jobId: lastJob?.id || null,
          sourceJobId: source.jobId || null,
          savedImageId,
          job: shrink(lastJob),
          videos,
          materialize: materializeMeta,
          timeline: jobs.map((j) => ({
            mode: j.mode,
            status: j.status,
            updatedAt: j.updatedAt,
            videoCount: j.videos?.length ?? 0,
            imageCount: j.images?.length ?? 0,
          })),
          errorMessages: events
            .filter((e) => e.type === 'error')
            .map((e) => e.parsed?.message || e.parsed?.error || 'error'),
          eventTypes: events.map((e) => e.type || e.kind).filter(Boolean),
          note:
            finalStatus === 'queued'
              ? 'Animate job still queued when timeout hit. Free clip queue can exceed 15 min — raise VIDEO_TIMEOUT_MS.'
              : undefined,
        });
      };

      if (finalStatus === 'complete' && rawVideos.length) {
        materializeVideos(rawVideos, cfg)
          .then((videos) => {
            const okCount = videos.filter((v) => v.materialized).length;
            settle(videos, {
              attempted: rawVideos.length,
              ok: okCount,
              failed: rawVideos.length - okCount,
            });
          })
          .catch((e) => {
            settle(rawVideos, {
              attempted: rawVideos.length,
              ok: 0,
              failed: rawVideos.length,
              error: String(e?.message || e),
            });
          });
        return;
      }

      settle(rawVideos, null);
    };

    const timer = setTimeout(() => finish('timeout'), timeoutMs);

    const headers = {
      Origin: cfg.bonanzaOrigin,
      Referer: `${cfg.bonanzaOrigin}/clip`,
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
        // Upstream requires source.jobId. Prefer caller/media meta; else synthesize UUID.
        const resolvedJobId =
          source.jobId ||
          source.job_id ||
          opts.jobId ||
          opts.job_id ||
          null;
        const src = {
          jobId: resolvedJobId || uuid(),
          batchIndex:
            source.batchIndex != null
              ? Number(source.batchIndex)
              : source.batch_index != null
                ? Number(source.batch_index)
                : 0,
          isUploaded: source.isUploaded === true,
        };
        if (savedImageId) src.savedImageId = savedImageId;
        if (!resolvedJobId) {
          events.push({
            kind: 'info',
            t: Date.now() - started,
            name: 'synthetic_source_jobId',
            jobId: src.jobId,
          });
        }

        const width =
          Number(imageSize?.width) ||
          Number(opts.width) ||
          Number(source.width) ||
          640;
        const height =
          Number(imageSize?.height) ||
          Number(opts.height) ||
          Number(source.height) ||
          640;

        const payload = {
          type: 'animate',
          requestId,
          source: src,
          prompt: clipPrompt,
          imageDataUrl,
          aspectRatio,
          imageSize: { width, height },
        };
        if (negativePrompt) payload.negativePrompt = negativePrompt;

        ws.send(JSON.stringify(payload));
        events.push({
          kind: 'sent',
          t: Date.now() - started,
          type: 'animate',
          imageDataUrlLen: imageDataUrl.length,
          sourceJobId: src.jobId,
          syntheticSourceJobId: !resolvedJobId,
        });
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
          if (parsed.job.mode === 'animate' || parsed.job.videos) {
            animateJob = parsed.job;
          }
          // Hold connection while generating — do not reconnect
          if (['complete', 'failed', 'interrupted'].includes(parsed.job.status)) {
            // Only finish on animate terminal, or any terminal if no mode set
            if (
              parsed.job.mode === 'animate' ||
              parsed.job.videos ||
              !parsed.job.mode
            ) {
              finishTimer = setTimeout(() => finish(`job-${parsed.job.status}`), 400);
            }
          }
        }
        if (type === 'hello' && Array.isArray(parsed.jobs)) {
          for (const j of parsed.jobs) {
            if (!j) continue;
            jobs.push(j);
            if (j.mode === 'animate') {
              animateJob = j;
              lastStatus = j.status;
              if (['complete', 'failed', 'interrupted'].includes(j.status)) {
                finishTimer = setTimeout(() => finish(`hello-job-${j.status}`), 400);
              }
            }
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
        // Critical: if still generating, do not treat close as success path —
        // but we must settle; caller may retry. Prefer timeout if mid-gen.
        if (!settled && animateJob?.status === 'generating') {
          events.push({ kind: 'info', name: 'close_while_generating' });
        }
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
 * Run N sequential animateOnce on the same source image, then optional ffmpeg stitch.
 * Upstream has no duration — this is a multi-clip workaround (Free ~4s × N).
 */
async function animateSegments(baseOpts, { segments = 1, stitch = true, phase, extra = {} } = {}) {
  const n = resolveSegmentCount({ segments });
  const started = Date.now();
  const segmentResults = [];
  const allVideos = [];
  const timelines = [];
  const errorMessages = [];

  for (let i = 0; i < n; i++) {
    const anim = await animateOnce({
      ...baseOpts,
      // fresh session each segment
      sessionId: undefined,
    });
    segmentResults.push({
      index: i,
      ok: anim.ok,
      status: anim.status,
      reason: anim.reason,
      ms: anim.ms,
      jobId: anim.jobId,
      videoCount: (anim.videos || []).length,
      errorMessages: anim.errorMessages || [],
      note: anim.note,
    });
    if (Array.isArray(anim.timeline)) timelines.push(...anim.timeline);
    if (Array.isArray(anim.errorMessages)) errorMessages.push(...anim.errorMessages);

    const vids = (anim.videos || []).filter((v) => v.localPath || v.url || v.localId);
    for (const v of vids) {
      allVideos.push({
        ...v,
        segmentIndex: i,
        segmentJobId: anim.jobId || null,
      });
    }

    // Stop early if a segment hard-fails with no video (avoid burning N free queues)
    if (!anim.ok && !vids.length) {
      break;
    }
  }

  const okSegments = segmentResults.filter((s) => s.ok).length;
  const localClips = allVideos.filter((v) => v.localId || (v.localPath && String(v.localPath).startsWith('/media/')));

  let stitchMeta = null;
  let videosOut = allVideos;

  if (n > 1 && stitch !== false && localClips.length >= 2) {
    stitchMeta = await stitchVideos(localClips, {});
    if (stitchMeta?.ok && stitchMeta.video) {
      // Prefer stitched as primary; keep segments for reference
      videosOut = [
        stitchMeta.video,
        ...allVideos.map((v) => ({ ...v, segmentOnly: true })),
      ];
    }
  } else if (n > 1 && stitch !== false && localClips.length < 2) {
    stitchMeta = {
      ok: false,
      code: localClips.length ? 'need_two_clips' : 'no_local_clips',
      error:
        localClips.length < 2
          ? 'Not enough materialized local clips to stitch (need ≥2 /media files)'
          : 'stitch skipped',
    };
  } else if (n > 1 && stitch === false) {
    stitchMeta = { ok: false, code: 'stitch_disabled', error: 'stitch=false; returning separate clips' };
  }

  const last = segmentResults[segmentResults.length - 1] || {};
  const anyOk = okSegments > 0;
  const stitchedOk = Boolean(stitchMeta?.ok && stitchMeta.video);
  const approxSeconds = n * CLIP_SECONDS_FREE;

  let note;
  if (n > 1) {
    note = stitchedOk
      ? `Multi-segment workaround: ${okSegments}/${n} clips (~${approxSeconds}s Free estimate) stitched via ffmpeg → single /media. NOT true single-clip duration.`
      : `Multi-segment workaround: ${okSegments}/${n} clips (~${approxSeconds}s Free estimate). ` +
        (stitchMeta?.code === 'ffmpeg_missing'
          ? 'ffmpeg not in PATH — returned separate clips. Install ffmpeg to auto-concat.'
          : stitchMeta?.error
            ? `Stitch: ${stitchMeta.error}`
            : 'Returned separate clips.') +
        ' NOT true single-clip duration (upstream has none).';
  } else if (last.note) {
    note = last.note;
  }

  return {
    ok: anyOk,
    status: stitchedOk ? 'complete' : last.status || (anyOk ? 'complete' : 'error'),
    reason: last.reason,
    ms: Date.now() - started,
    sessionId: null,
    requestId: null,
    prompt: baseOpts.prompt,
    negativePrompt: baseOpts.negativePrompt || null,
    aspectRatio: baseOpts.aspectRatio,
    imageSize: baseOpts.imageSize || null,
    qualityPreset: 'video',
    modality: 'video',
    jobId: last.jobId || null,
    sourceJobId: baseOpts.source?.jobId || null,
    videos: videosOut,
    materialize: {
      segments: n,
      okSegments,
      clips: allVideos.length,
      stitched: stitchedOk,
    },
    timeline: timelines,
    errorMessages,
    note,
    phase,
    clipPrompt: baseOpts.prompt,
    segments: n,
    segmentResults,
    stitch: stitchMeta,
    approxSeconds,
    ...extra,
  };
}

/**
 * Generate image then animate (I2V end-to-end) on one or more WS sessions.
 * Default: generateOnce → materialize → animateOnce.
 * segments>1: sequential animate on same source + optional ffmpeg concat (duration workaround).
 */
export async function generateThenAnimate(opts = {}) {
  const cfg = opts.config || getConfig();
  const prompt = String(opts.prompt || '').trim();
  const clipPrompt =
    String(opts.clipPrompt || opts.clip_prompt || opts.motionPrompt || DEFAULT_CLIP_PROMPT).trim() ||
    DEFAULT_CLIP_PROMPT;
  const aspectRatio = normalizeAspect(opts.aspectRatio || opts.size || '1:1');
  let qualityPreset = String(opts.qualityPreset || opts.quality || 'draft').toLowerCase();
  if (!QUALITY_PRESETS.includes(qualityPreset)) qualityPreset = 'draft';
  const genTimeout = Math.max(5000, Number(opts.generateTimeoutMs || cfg.timeoutMs));
  const videoTimeout = Math.max(
    10_000,
    Number(opts.timeoutMs || opts.videoTimeoutMs || cfg.videoTimeoutMs || 1_500_000)
  );
  const segments = resolveSegmentCount(opts);
  const stitch = opts.stitch === false || opts.no_stitch === true || opts.noStitch === true ? false : true;

  if (!cfg.bonanzaCookie) {
    return {
      ok: false,
      status: 'error',
      error: 'BONANZA_COOKIE required for video/clip',
      code: 'cookie_required',
      modality: 'video',
      segments,
    };
  }

  // Path A: caller already has image
  if (opts.imageDataUrl || opts.image || opts.image_url || opts.imageUrl) {
    const resolved = await resolveImageDataUrl(
      opts.imageDataUrl || opts.image || opts.image_url || opts.imageUrl,
      cfg
    );
    if (!resolved.ok) {
      return {
        ok: false,
        status: 'error',
        error: resolved.error || 'image resolve failed',
        code: 'missing_image',
        modality: 'video',
        resolve: resolved,
        segments,
      };
    }
    const mergedSource = {
      ...(opts.source || {}),
    };
    if (!mergedSource.jobId && resolved.jobId) mergedSource.jobId = resolved.jobId;
    if (mergedSource.batchIndex == null && resolved.batchIndex != null) {
      mergedSource.batchIndex = resolved.batchIndex;
    }
    if (mergedSource.isUploaded == null && (resolved.isUploaded || resolved.source === 'upload')) {
      mergedSource.isUploaded = true;
    }
    const mergedImageSize =
      opts.imageSize ||
      (resolved.width && resolved.height
        ? { width: Number(resolved.width), height: Number(resolved.height) }
        : null);

    if (resolved.localId && mergedSource.jobId) {
      try {
        updateMediaMeta(resolved.localId, {
          jobId: mergedSource.jobId,
          batchIndex: mergedSource.batchIndex,
          width: mergedImageSize?.width,
          height: mergedImageSize?.height,
        });
      } catch {
        /* */
      }
    }

    const baseOpts = {
      config: cfg,
      prompt: clipPrompt,
      negativePrompt: opts.negativePrompt,
      imageDataUrl: resolved.imageDataUrl,
      aspectRatio,
      imageSize: mergedImageSize,
      source: mergedSource,
      withSavedImageId: opts.withSavedImageId,
      timeoutMs: videoTimeout,
    };

    const multi = await animateSegments(baseOpts, {
      segments,
      stitch,
      phase: segments > 1 ? 'animate_only_multi' : 'animate_only',
      extra: {
        imageSource: resolved.source,
        sourceJobId: mergedSource.jobId || null,
      },
    });
    return multi;
  }

  if (!prompt) {
    return {
      ok: false,
      status: 'error',
      error: 'prompt is required to generate source image (or pass imageDataUrl / image)',
      code: 'invalid_prompt',
      modality: 'video',
      segments,
    };
  }

  const gen = await generateOnce({
    config: cfg,
    prompt,
    qualityPreset,
    aspectRatio,
    timeoutMs: genTimeout,
  });

  if (!gen.ok) {
    return {
      ...gen,
      ok: false,
      modality: 'video',
      phase: 'generate_failed',
      segments,
      generate: {
        status: gen.status,
        reason: gen.reason,
        jobId: gen.jobId,
        errorMessages: gen.errorMessages,
      },
    };
  }

  const img = (gen.images || []).find((i) => i.localPath || i.dataUrl || i.b64_json || i.url);
  if (!img) {
    return {
      ok: false,
      status: 'error',
      error: 'generate complete but no image to animate',
      code: 'no_source_image',
      modality: 'video',
      phase: 'generate_no_image',
      segments,
      generate: { jobId: gen.jobId, status: gen.status },
    };
  }

  let imageDataUrl = img.dataUrl || null;
  if (!imageDataUrl && img.b64_json && !String(img.b64_json).startsWith('[')) {
    imageDataUrl = `data:${img.contentType || 'image/png'};base64,${img.b64_json}`;
  }
  if (!imageDataUrl && img.localPath) {
    const resolved = await resolveImageDataUrl(img.localPath, cfg);
    if (resolved.ok) imageDataUrl = resolved.imageDataUrl;
  }
  if (!imageDataUrl && img.url) {
    const resolved = await resolveImageDataUrl(img.url, cfg);
    if (resolved.ok) imageDataUrl = resolved.imageDataUrl;
  }
  if (!imageDataUrl) {
    return {
      ok: false,
      status: 'error',
      error: 'could not build imageDataUrl from generated image',
      code: 'image_prepare_failed',
      modality: 'video',
      phase: 'image_prepare_failed',
      segments,
      generate: { jobId: gen.jobId, image: shrink(img) },
    };
  }

  const width = gen.imageSize?.width || img.metadata?.width || 640;
  const height = gen.imageSize?.height || img.metadata?.height || 640;

  const baseOpts = {
    config: cfg,
    prompt: clipPrompt,
    negativePrompt: opts.negativePrompt || img.metadata?.negativePrompt,
    imageDataUrl,
    aspectRatio: gen.aspectRatio || aspectRatio,
    imageSize: opts.imageSize || { width, height },
    source: {
      jobId: gen.jobId,
      batchIndex: img.index ?? img.batchIndex ?? 0,
    },
    withSavedImageId: opts.withSavedImageId,
    timeoutMs: videoTimeout,
  };

  const generateMeta = {
    ok: gen.ok,
    status: gen.status,
    jobId: gen.jobId,
    ms: gen.ms,
    imageSize: gen.imageSize,
    qualityPreset: gen.qualityPreset,
    image: {
      localPath: img.localPath,
      modelName: img.modelName,
      seed: img.seed,
    },
  };

  const multi = await animateSegments(baseOpts, {
    segments,
    stitch,
    phase: segments > 1 ? 'generate_then_animate_multi' : 'generate_then_animate',
    extra: { generate: generateMeta },
  });
  return multi;
}

export function toOpenAIVideosResponse(result, { model, created } = {}) {
  const ts = created || Math.floor(Date.now() / 1000);
  // Prefer stitched primary; hide segmentOnly duplicates from data[] unless no primary
  const rawVideos = result.videos || [];
  const primary = rawVideos.filter((v) => v.localPath || v.url).filter((v) => !v.segmentOnly);
  const fallback = rawVideos.filter((v) => v.localPath || v.url);
  const forData = primary.length ? primary : fallback;

  const data = forData.map((v) => {
    const item = {
      url: v.localPath || v.url,
      revised_prompt: result.prompt,
    };
    if (v.modelName) item.modelName = v.modelName;
    if (v.localId) item.local_id = v.localId;
    if (v.upstreamUrl) item.upstream_url = v.upstreamUrl;
    if (v.contentType) item.content_type = v.contentType;
    if (v.bytes != null) item.bytes = v.bytes;
    if (v.materialized === true) item.materialized = true;
    if (v.materialized === false && v.materializeError) {
      item.materialize_error = v.materializeError;
    }
    if (v.stitched) item.stitched = true;
    if (v.segmentCount != null) item.segment_count = v.segmentCount;
    if (v.segmentIndex != null) item.segment_index = v.segmentIndex;
    return item;
  });

  const slimVideos = rawVideos.map((v) => {
    const copy = { ...v };
    return copy;
  });

  const seg = result.segments != null ? result.segments : 1;
  const mediaNote =
    seg > 1
      ? `Multi-segment workaround: ${seg}× Free~${CLIP_SECONDS_FREE}s clips (≈${result.approxSeconds || seg * CLIP_SECONDS_FREE}s). ` +
        (result.stitch?.ok
          ? 'Stitched with ffmpeg into one /media mp4. '
          : 'Separate clips in bonanza.videos (install ffmpeg to auto-concat). ') +
        'NOT true upstream duration/fps control.'
      : 'Videos materialize to /media/:id (mp4). Free clip ~4s; Plus ~6s. Model fixed server-side (LTX).';

  return {
    created: ts,
    data,
    model: model || 'bonanza-video',
    bonanza: {
      ok: result.ok,
      status: result.status,
      reason: result.reason,
      ms: result.ms,
      modality: 'video',
      phase: result.phase || null,
      jobId: result.jobId,
      sessionId: result.sessionId,
      requestId: result.requestId,
      aspectRatio: result.aspectRatio,
      qualityPreset: 'video',
      imageSize: result.imageSize,
      prompt: result.prompt,
      clipPrompt: result.clipPrompt || result.prompt,
      videos: slimVideos,
      materialize: result.materialize || null,
      timeline: result.timeline,
      errorMessages: result.errorMessages,
      note: result.note,
      generate: result.generate || null,
      segments: seg,
      segmentResults: result.segmentResults || null,
      stitch: result.stitch
        ? {
            ok: result.stitch.ok,
            code: result.stitch.code || null,
            error: result.stitch.error || null,
            mode: result.stitch.mode || null,
            ffmpeg: result.stitch.ffmpeg || null,
            segments: result.stitch.segments || null,
          }
        : null,
      approxSeconds: result.approxSeconds || (seg > 1 ? seg * CLIP_SECONDS_FREE : CLIP_SECONDS_FREE),
      mediaNote,
      accountId: result.accountId || null,
      accountLabel: result.accountLabel || null,
      accountsTried: result.accountsTried || null,
      accountFailover: result.accountFailover || null,
    },
  };
}

export function parseVideoBody(body = {}) {
  const image =
    body.image ||
    body.imageDataUrl ||
    body.image_data_url ||
    body.image_url ||
    body.imageUrl ||
    body.source_image ||
    null;
  const hasImage = Boolean(image);

  const clipExplicit =
    body.clipPrompt ||
    body.clip_prompt ||
    body.motion_prompt ||
    body.motionPrompt ||
    body.video_prompt ||
    body.videoPrompt ||
    '';

  let imagePrompt =
    body.image_prompt || body.imagePrompt || body.generate_prompt || body.generatePrompt || '';
  let clipPrompt = String(clipExplicit || '').trim();

  if (hasImage) {
    // With source image: prompt means motion/clip prompt
    clipPrompt = clipPrompt || String(body.prompt || body.text || '').trim() || DEFAULT_CLIP_PROMPT;
  } else {
    // No image: prompt means T2I source prompt; clip defaults unless clip_* set
    imagePrompt = String(imagePrompt || body.prompt || body.text || '').trim();
    clipPrompt = clipPrompt || DEFAULT_CLIP_PROMPT;
  }

  const modelInfo = resolveModel(body.model || body.model_id || 'bonanza-video');
  const aspectRatio = normalizeAspect(
    body.aspectRatio || body.aspect_ratio || body.size || body.ratio || '1:1'
  );

  let qualityPreset = String(body.qualityPreset || body.quality || 'draft').toLowerCase();
  if (!QUALITY_PRESETS.includes(qualityPreset)) qualityPreset = 'draft';

  let imageSize =
    body.imageSize ||
    body.image_size ||
    (body.width && body.height ? { width: Number(body.width), height: Number(body.height) } : null);
  if (imageSize && typeof imageSize === 'object') {
    const w = Number(imageSize.width);
    const h = Number(imageSize.height);
    imageSize =
      Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0
        ? { width: Math.round(w), height: Math.round(h) }
        : null;
  } else {
    imageSize = null;
  }

  const source = body.source && typeof body.source === 'object' ? { ...body.source } : {};
  if (body.jobId || body.job_id) source.jobId = body.jobId || body.job_id;
  if (body.batchIndex != null || body.batch_index != null) {
    source.batchIndex = Number(body.batchIndex ?? body.batch_index);
  }
  if (body.isUploaded === true || body.is_uploaded === true || body.uploaded === true) {
    source.isUploaded = true;
  }
  if (body.savedImageId || body.saved_image_id) {
    source.savedImageId = body.savedImageId || body.saved_image_id;
  }
  if (source.width == null && imageSize?.width) source.width = imageSize.width;
  if (source.height == null && imageSize?.height) source.height = imageSize.height;

  const timeoutMs = body.timeout_ms || body.timeoutMs || body.video_timeout_ms || undefined;
  const generateTimeoutMs = body.generate_timeout_ms || body.generateTimeoutMs || undefined;
  const negativePrompt = body.negativePrompt || body.negative_prompt || undefined;
  const withSavedImageId =
    body.withSavedImageId === false || body.with_saved_image_id === false ? false : true;
  const mode = body.mode || (hasImage ? 'animate' : 'generate_then_animate');

  // Multi-segment duration workaround (NOT true upstream duration)
  const segments = resolveSegmentCount(body);
  const stitch =
    body.stitch === false ||
    body.no_stitch === true ||
    body.noStitch === true ||
    body.concat === false
      ? false
      : true;
  const secondsRaw =
    body.seconds ?? body.duration ?? body.target_seconds ?? body.targetSeconds ?? null;
  const targetSeconds =
    secondsRaw != null && Number.isFinite(Number(secondsRaw)) ? Number(secondsRaw) : null;

  return {
    /** Motion / clip prompt sent to type:animate */
    prompt: clipPrompt || DEFAULT_CLIP_PROMPT,
    /** T2I prompt when generating source image first */
    imagePrompt,
    model: modelInfo.id,
    qualityPreset,
    aspectRatio,
    image,
    imageSize,
    source,
    timeoutMs,
    generateTimeoutMs,
    negativePrompt,
    withSavedImageId,
    mode,
    hasImage,
    /** 1–4 sequential clips; seconds/duration map via Free~4s */
    segments,
    stitch,
    targetSeconds,
    raw: body,
  };
}

export { QUALITY_PRESETS, ASPECT_RATIOS, resolveModel, normalizeAspect, DEFAULT_CLIP_PROMPT };
export { resolveSegmentCount, CLIP_SECONDS_FREE, MAX_SEGMENTS } from './video-stitch.js';
