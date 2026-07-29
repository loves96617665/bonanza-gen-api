/**
 * Ephemeral local media cache for Bonanza CDN URLs that expire / 404 quickly.
 * Images/videos are downloaded immediately after job complete and served from /media/:id.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', 'data', 'media');
const META = path.join(ROOT, 'index.json');
const MAX_ITEMS = 80;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function ensureDir() {
  fs.mkdirSync(ROOT, { recursive: true });
}

function loadIndex() {
  ensureDir();
  try {
    return JSON.parse(fs.readFileSync(META, 'utf8'));
  } catch {
    return { items: {} };
  }
}

function saveIndex(idx) {
  ensureDir();
  fs.writeFileSync(META, JSON.stringify(idx, null, 2));
}

function prune(idx) {
  const now = Date.now();
  const entries = Object.entries(idx.items || {});
  for (const [id, meta] of entries) {
    if (!meta || now - (meta.createdAt || 0) > MAX_AGE_MS) {
      try {
        if (meta?.file) fs.unlinkSync(path.join(ROOT, meta.file));
      } catch {
        /* */
      }
      delete idx.items[id];
    }
  }
  const rest = Object.entries(idx.items).sort(
    (a, b) => (b[1].createdAt || 0) - (a[1].createdAt || 0)
  );
  while (rest.length > MAX_ITEMS) {
    const [id, meta] = rest.pop();
    try {
      if (meta?.file) fs.unlinkSync(path.join(ROOT, meta.file));
    } catch {
      /* */
    }
    delete idx.items[id];
  }
  return idx;
}

export function putMediaBuffer(
  buf,
  {
    contentType = 'image/png',
    sourceUrl = null,
    jobId = null,
    batchIndex = null,
    width = null,
    height = null,
    extra = null,
  } = {}
) {
  if (!buf || !buf.length) return null;
  ensureDir();
  const id = crypto.randomUUID();
  const ct = contentType || 'application/octet-stream';
  const ext = /mp4|mpeg4/i.test(ct)
    ? 'mp4'
    : /webm/i.test(ct)
      ? 'webm'
      : /jpeg|jpg/i.test(ct)
        ? 'jpg'
        : /webp/i.test(ct)
          ? 'webp'
          : /gif/i.test(ct)
            ? 'gif'
            : /png/i.test(ct)
              ? 'png'
              : 'bin';
  const file = `${id}.${ext}`;
  fs.writeFileSync(path.join(ROOT, file), buf);
  const idx = prune(loadIndex());
  const item = {
    file,
    contentType: ct,
    bytes: buf.length,
    createdAt: Date.now(),
    sourceUrl: sourceUrl ? String(sourceUrl).slice(0, 300) : null,
  };
  // Upstream animate requires source.jobId from a prior generate job
  if (jobId) item.jobId = String(jobId);
  if (batchIndex != null && Number.isFinite(Number(batchIndex))) {
    item.batchIndex = Number(batchIndex);
  }
  if (width != null && Number.isFinite(Number(width))) item.width = Number(width);
  if (height != null && Number.isFinite(Number(height))) item.height = Number(height);
  if (extra && typeof extra === 'object') {
    try {
      item.extra = JSON.parse(JSON.stringify(extra));
    } catch {
      /* */
    }
  }
  idx.items[id] = item;
  saveIndex(idx);
  return {
    id,
    path: `/media/${id}`,
    contentType: idx.items[id].contentType,
    bytes: buf.length,
    jobId: idx.items[id].jobId || null,
    batchIndex: idx.items[id].batchIndex ?? null,
    width: idx.items[id].width ?? null,
    height: idx.items[id].height ?? null,
  };
}

/**
 * Patch metadata on an existing media entry (e.g. attach generate jobId after the fact).
 */
export function updateMediaMeta(id, patch = {}) {
  if (!id || /[^a-zA-Z0-9_-]/.test(id)) return null;
  const idx = loadIndex();
  const meta = idx.items?.[id];
  if (!meta) return null;
  if (patch.jobId) meta.jobId = String(patch.jobId);
  if (patch.batchIndex != null && Number.isFinite(Number(patch.batchIndex))) {
    meta.batchIndex = Number(patch.batchIndex);
  }
  if (patch.width != null && Number.isFinite(Number(patch.width))) meta.width = Number(patch.width);
  if (patch.height != null && Number.isFinite(Number(patch.height))) meta.height = Number(patch.height);
  if (patch.sourceUrl) meta.sourceUrl = String(patch.sourceUrl).slice(0, 300);
  if (patch.extra && typeof patch.extra === 'object') meta.extra = patch.extra;
  idx.items[id] = meta;
  saveIndex(idx);
  return { id, ...meta };
}

export function getMedia(id) {
  if (!id || /[^a-zA-Z0-9_-]/.test(id)) return null;
  const idx = loadIndex();
  const meta = idx.items?.[id];
  if (!meta?.file) return null;
  const full = path.join(ROOT, meta.file);
  if (!fs.existsSync(full)) return null;
  return {
    id,
    contentType: meta.contentType || 'application/octet-stream',
    bytes: meta.bytes,
    buffer: fs.readFileSync(full),
    sourceUrl: meta.sourceUrl || null,
    jobId: meta.jobId || null,
    batchIndex: meta.batchIndex ?? null,
    width: meta.width ?? null,
    height: meta.height ?? null,
    createdAt: meta.createdAt || null,
    extra: meta.extra || null,
  };
}

/**
 * Build candidate absolute URLs for a relative or absolute media path.
 */
export function expandMediaCandidates(u, { cdn, api } = {}) {
  if (!u || typeof u !== 'string') return [];
  if (u.startsWith('data:')) return [u];
  const out = [];
  const push = (x) => {
    if (x && !out.includes(x)) out.push(x);
  };
  if (/^https?:\/\//i.test(u)) {
    push(u);
    try {
      const url = new URL(u);
      // Same path on alternate hosts (CDN vs API)
      if (cdn && url.hostname !== new URL(cdn).hostname) {
        push(cdn.replace(/\/$/, '') + url.pathname + url.search);
      }
      if (api && url.hostname !== new URL(api).hostname) {
        push(api.replace(/\/$/, '') + url.pathname + url.search);
      }
    } catch {
      /* */
    }
    return out;
  }
  const pathPart = u.startsWith('/') ? u : '/' + u;
  if (api) push(api.replace(/\/$/, '') + pathPart);
  if (cdn) push(cdn.replace(/\/$/, '') + pathPart);
  return out;
}

/**
 * Prefer API host for /api/images|/api/media (CDN often 404); keep CDN as fallback.
 */
export function prioritizeMediaCandidates(urls = []) {
  const apiish = [];
  const rest = [];
  for (const u of urls) {
    if (!u) continue;
    if (/api\.bonanzagen\.com|\/api\/(images|media)\//i.test(u)) apiish.push(u);
    else rest.push(u);
  }
  return [...apiish, ...rest];
}

function looksLikeImage(buf, ct) {
  if (!buf || buf.length < 12) return false;
  if (/^image\//i.test(ct || '')) return true;
  if (buf[0] === 0xff && buf[1] === 0xd8) return true; // jpeg
  if (buf[0] === 0x89 && buf[1] === 0x50) return true; // png
  if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return true;
  if (buf.slice(0, 4).toString() === 'GIF8') return true;
  return false;
}

function looksLikeVideo(buf, ct) {
  if (!buf || buf.length < 12) return false;
  if (/^video\//i.test(ct || '')) return true;
  // ISO BMFF / MP4: size + 'ftyp' at offset 4
  if (buf.slice(4, 8).toString() === 'ftyp') return true;
  if (buf.slice(0, 4).toString() === 'RIFF') return true;
  // WebM / Matroska EBML
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return true;
  return false;
}

/**
 * Download remote image or video ASAP (CDN often 404s within minutes).
 * @param {string} url
 * @param {{ origin?: string, cookie?: string, acceptVideo?: boolean }} [opts]
 */
export async function fetchImageBytes(url, { origin, cookie, acceptVideo = false } = {}) {
  if (!url) return { ok: false, error: 'no-url' };
  if (url.startsWith('data:')) {
    const m = url.match(/^data:([^;]+);base64,(.+)$/);
    if (!m) return { ok: false, error: 'bad-data-url' };
    const ct = m[1] || 'image/png';
    const buffer = Buffer.from(m[2], 'base64');
    const ok =
      looksLikeImage(buffer, ct) ||
      (acceptVideo && (looksLikeVideo(buffer, ct) || /^video\//i.test(ct)));
    return {
      ok,
      buffer: ok ? buffer : null,
      contentType: ct,
      status: 200,
      url,
      error: ok ? undefined : 'bad-data-url-payload',
    };
  }
  const headers = {
    'User-Agent': UA,
    Accept: acceptVideo
      ? 'video/mp4,video/*,image/avif,image/webp,image/*,*/*;q=0.8'
      : 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
  };
  if (origin) {
    headers.Origin = origin;
    headers.Referer = origin.endsWith('/') ? origin : origin + '/';
  }
  if (cookie) headers.Cookie = cookie;
  try {
    const res = await fetch(url, { headers, redirect: 'follow' });
    const buf = Buffer.from(await res.arrayBuffer());
    const ct = res.headers.get('content-type') || '';
    const isImg = looksLikeImage(buf, ct);
    const isVid = acceptVideo && looksLikeVideo(buf, ct);
    const ok = res.ok && buf.length > 32 && (isImg || isVid);
    let contentType = ct;
    if (ok && !contentType) {
      contentType = isVid ? 'video/mp4' : 'image/png';
    }
    if (ok && isVid && !/^video\//i.test(contentType)) contentType = 'video/mp4';
    return {
      ok,
      status: res.status,
      buffer: ok ? buf : null,
      contentType: ok ? contentType || 'application/octet-stream' : ct,
      bytes: buf.length,
      url,
      error: ok ? undefined : `not-media status=${res.status} ct=${ct} bytes=${buf.length}`,
    };
  } catch (e) {
    return { ok: false, error: String(e?.message || e), url };
  }
}

/** Alias for video-capable download */
export async function fetchMediaBytes(url, opts = {}) {
  return fetchImageBytes(url, { ...opts, acceptVideo: true });
}

/**
 * Materialize one image/video: try candidates, store locally, return durable path + optional b64.
 * Optional meta (jobId/batchIndex/width/height) is stored so later I2V can rebuild source.jobId.
 */
export async function materializeOne(
  candidates,
  cfg = {},
  {
    includeB64 = true,
    maxB64 = 6_000_000,
    acceptVideo = false,
    jobId = null,
    batchIndex = null,
    width = null,
    height = null,
    extra = null,
  } = {}
) {
  const list = Array.isArray(candidates) ? candidates.filter(Boolean) : [candidates].filter(Boolean);
  const expanded = [];
  for (const c of list) {
    for (const x of expandMediaCandidates(c, { cdn: cfg.bonanzaCdn, api: cfg.bonanzaApi })) {
      if (!expanded.includes(x)) expanded.push(x);
    }
  }
  const ordered = prioritizeMediaCandidates(expanded);
  for (const u of ordered) {
    const dl = await fetchImageBytes(u, {
      origin: cfg.bonanzaOrigin,
      cookie: cfg.bonanzaCookie,
      acceptVideo,
    });
    if (!dl.ok || !dl.buffer) continue;
    const stored = putMediaBuffer(dl.buffer, {
      contentType: dl.contentType,
      sourceUrl: u,
      jobId,
      batchIndex,
      width,
      height,
      extra,
    });
    if (!stored) continue;
    const out = {
      ok: true,
      localPath: stored.path,
      localId: stored.id,
      contentType: stored.contentType,
      bytes: stored.bytes,
      upstreamUrl: u,
      tried: ordered.length,
      jobId: stored.jobId || jobId || null,
      batchIndex: stored.batchIndex ?? batchIndex ?? null,
      width: stored.width ?? width ?? null,
      height: stored.height ?? height ?? null,
    };
    const isVideo = /^video\//i.test(stored.contentType || '');
    if (includeB64 && !isVideo && dl.buffer.length <= maxB64) {
      out.b64_json = dl.buffer.toString('base64');
      out.dataUrl = `data:${stored.contentType};base64,${out.b64_json}`;
    }
    return out;
  }
  return { ok: false, tried: ordered, error: 'all-candidates-failed' };
}
