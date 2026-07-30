/**
 * Local long-timeout server (recommended for real generation).
 *
 *   set API_KEY=dev-secret
 *   npm start
 *   http://127.0.0.1:8790
 *
 * Same routes as Vercel + static public/
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Load .env if present (no dotenv dependency)
(() => {
  try {
    const envPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '.env');
    if (!fs.existsSync(envPath)) return;
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const s = line.trim();
      if (!s || s.startsWith('#')) continue;
      const i = s.indexOf('=');
      if (i <= 0) continue;
      const k = s.slice(0, i).trim();
      let v = s.slice(i + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      if (process.env[k] == null || process.env[k] === '') process.env[k] = v;
    }
  } catch {
    /* */
  }
})();

import { getConfig } from './lib/config.js';
import { corsHeaders } from './lib/http.js';
import { getMedia } from './lib/media-store.js';
import {
  handleHealth,
  handleModels,
  handleGenerate,
  handleVideo,
  handleAuthCheck,
  handleCookieConfig,
  handleAccounts,
  handleApiKeyConfig,
  handleMediaUpload,
  handleMediaMeta,
} from './lib/handler.js';
import { seedFromEnvIfEmpty, getPublicStatus } from './lib/account-pool.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, 'public');
const cfg = getConfig();
const PORT = cfg.port;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.md': 'text/markdown; charset=utf-8',
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...corsHeaders(cfg.corsOrigin), ...headers });
  res.end(body);
}

function sendJson(res, status, obj) {
  send(res, status, JSON.stringify(obj), {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function safePublicPath(urlPath) {
  let rel = decodeURIComponent(String(urlPath || '/').split('?')[0] || '/');
  // strip leading slashes so path.join does not drop PUBLIC on Windows edge cases
  rel = rel.replace(/^[/\\]+/, '');
  if (!rel || rel === '.') rel = 'index.html';
  const normalized = path.normalize(rel);
  if (normalized.startsWith('..') || path.isAbsolute(normalized)) return null;
  const full = path.resolve(PUBLIC, normalized);
  const rootResolved = path.resolve(PUBLIC);
  const rootWithSep = rootResolved.endsWith(path.sep) ? rootResolved : rootResolved + path.sep;
  if (full !== rootResolved && !full.toLowerCase().startsWith(rootWithSep.toLowerCase())) {
    return null;
  }
  return full;
}

function wantsHtml(req) {
  const accept = String(req.headers.accept || '');
  return accept.includes('text/html') || accept === '' || accept === '*/*';
}

function serveIndex(res) {
  const full = path.join(PUBLIC, 'index.html');
  const data = fs.readFileSync(full);
  send(res, 200, data, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
  });
}

function serveStatic(req, res, url) {
  let p = url.pathname || '/';
  // UI entry aliases
  if (
    p === '/' ||
    p === '/index' ||
    p === '/index.html' ||
    p === '/ui' ||
    p === '/console' ||
    p === '/app'
  ) {
    return serveIndex(res);
  }
  if (p === '/favicon.ico') {
    p = '/favicon.svg';
  }

  const full = safePublicPath(p);
  if (!full || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    // Browser navigation → friendly HTML (not bare JSON)
    if (req.method === 'GET' && wantsHtml(req) && !p.startsWith('/api') && !p.startsWith('/v1')) {
      const safePath = String(p).replace(/</g, "<");
      const html =
        '<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="UTF-8"/>' +
        '<meta name="viewport" content="width=device-width, initial-scale=1"/>' +
        '<title>Not found · Bonanza Gen API</title>' +
        '<link rel="stylesheet" href="/styles.css"/></head><body>' +
        '<main class="grid" style="padding:2rem">' +
        '<section class="card"><h2>找不到頁面</h2>' +
        '<p class="hint">路徑 <code>' +
        safePath +
        '</code> 不存在。</p>' +
        '<p><a class="link" href="/">← 回到控制台介面</a> · ' +
        '<a class="link" href="/ui">/ui</a> · ' +
        '<a class="link" href="/docs.html">API Docs</a></p>' +
        '<p class="hint mono-hint">正確入口：<code>http://127.0.0.1:8790/</code></p>' +
        '</section></main></body></html>';
      return send(res, 404, html, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
    }
    sendJson(res, 404, {
      error: {
        message: 'Not found. UI is at / or /ui — API routes under /api/*',
        code: 'not_found',
        ui: '/',
      },
    });
    return;
  }
  const ext = path.extname(full).toLowerCase();
  const data = fs.readFileSync(full);
  const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
  if (ext === '.html' || ext === '.js' || ext === '.css') {
    headers['Cache-Control'] = 'no-store';
  }
  send(res, 200, data, headers);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);

  if (req.method === 'OPTIONS') {
    send(res, 204, '');
    return;
  }

  try {
    if (url.pathname === '/health' || url.pathname === '/api/health') {
      const r = await handleHealth();
      return sendJson(res, r.status, r.body);
    }

    if (
      url.pathname === '/models' ||
      url.pathname === '/api/models' ||
      url.pathname === '/v1/models' ||
      url.pathname === '/api/v1/models'
    ) {
      const r = await handleModels();
      return sendJson(res, r.status, r.body);
    }

    if (url.pathname === '/api/auth-check' || url.pathname === '/auth-check') {
      const r = handleAuthCheck(req, url);
      return sendJson(res, r.status, r.body);
    }

    if (
      url.pathname === '/api/cookie-config' ||
      url.pathname === '/cookie-config' ||
      url.pathname === '/api/bonanza-cookie'
    ) {
      const body =
        req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH'
          ? await readBody(req)
          : {};
      const r = await handleCookieConfig({ req, url, body, method: req.method });
      return sendJson(res, r.status, r.body);
    }

    if (
      url.pathname === '/api/accounts' ||
      url.pathname === '/accounts' ||
      url.pathname.startsWith('/api/accounts/') ||
      url.pathname.startsWith('/accounts/')
    ) {
      const body =
        req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH'
          ? await readBody(req)
          : {};
      const r = await handleAccounts({ req, url, body, method: req.method });
      return sendJson(res, r.status, r.body);
    }

    if (
      url.pathname === '/api/api-key-config' ||
      url.pathname === '/api-key-config' ||
      url.pathname === '/api/gateway-key'
    ) {
      const body =
        req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH'
          ? await readBody(req)
          : {};
      const r = await handleApiKeyConfig({ req, url, body, method: req.method });
      return sendJson(res, r.status, r.body);
    }

    if (
      url.pathname === '/api/generate' ||
      url.pathname === '/generate' ||
      url.pathname === '/v1/images/generations' ||
      url.pathname === '/api/v1/images/generations'
    ) {
      if (req.method !== 'POST') {
        return sendJson(res, 405, {
          error: { message: 'POST only', type: 'invalid_request_error', code: 'method_not_allowed' },
        });
      }
      const body = await readBody(req);
      const r = await handleGenerate({ req, url, body });
      return sendJson(res, r.status, r.body);
    }

    if (
      url.pathname === '/api/videos' ||
      url.pathname === '/api/animate' ||
      url.pathname === '/videos' ||
      url.pathname === '/animate' ||
      url.pathname === '/v1/videos' ||
      url.pathname === '/v1/videos/generations' ||
      url.pathname === '/api/v1/videos' ||
      url.pathname === '/api/v1/videos/generations'
    ) {
      if (req.method !== 'POST') {
        return sendJson(res, 405, {
          error: { message: 'POST only', type: 'invalid_request_error', code: 'method_not_allowed' },
        });
      }
      const body = await readBody(req);
      const r = await handleVideo({ req, url, body });
      return sendJson(res, r.status, r.body);
    }

    // Upload image → local /media (for I2V source)
    if (
      url.pathname === '/api/media/upload' ||
      url.pathname === '/media/upload' ||
      url.pathname === '/v1/media/upload'
    ) {
      if (req.method !== 'POST') {
        return sendJson(res, 405, {
          error: { message: 'POST only', type: 'invalid_request_error', code: 'method_not_allowed' },
        });
      }
      const body = await readBody(req);
      const r = await handleMediaUpload({ req, url, body });
      return sendJson(res, r.status, r.body);
    }

    // Local materialized media (downloaded from CDN right after job complete)
    const mediaMatch = url.pathname.match(/^\/(?:api\/)?media\/([a-zA-Z0-9_-]+)$/);
    if (mediaMatch) {
      const mediaId = mediaMatch[1];
      if (req.method === 'GET' && url.searchParams.get('meta') === '1') {
        const r = handleMediaMeta({ req, url, id: mediaId });
        return sendJson(res, r.status, r.body);
      }
      if (req.method === 'GET') {
        const media = getMedia(mediaId);
        if (!media) {
          return sendJson(res, 404, {
            error: { message: 'Media not found or expired', code: 'media_not_found' },
          });
        }
        return send(res, 200, media.buffer, {
          'Content-Type': media.contentType || 'image/png',
          'Content-Length': String(media.buffer.length),
          'Cache-Control': 'public, max-age=3600',
        });
      }
    }

    return serveStatic(req, res, url);
  } catch (e) {
    console.error(e);
    sendJson(res, 500, {
      error: { message: String(e?.message || e), type: 'server_error', code: 'internal_error' },
    });
  }
});

seedFromEnvIfEmpty();

server.listen(PORT, '0.0.0.0', () => {
  const pool = getPublicStatus();
  console.log(`[bonanza-gen-api] http://127.0.0.1:${PORT}`);
  console.log(`  Open UI: http://127.0.0.1:${PORT}/  (or /ui)`);
  console.log(`  API_KEY set: ${cfg.apiKeys.length > 0}`);
  console.log(`  timeoutMs: ${cfg.timeoutMs}  videoTimeoutMs: ${cfg.videoTimeoutMs}`);
  console.log(`  cookie: ${cfg.bonanzaCookie ? 'yes' : 'no'}  accounts: ${pool.enabled}/${pool.count} (${pool.strategy})`);
  console.log(`  POST /v1/images/generations  |  POST /api/generate`);
  console.log(`  POST /v1/videos  |  POST /api/videos  |  POST /api/animate`);
  console.log(`  POST /api/media/upload  |  GET /media/:id  |  GET /media/:id?meta=1`);
  console.log(`  GET  /health  /models  /api/auth-check`);
  console.log(`  GET|POST|DELETE /api/cookie-config  (local BONANZA_COOKIE)`);
  console.log(`  GET|POST|PATCH|DELETE /api/accounts  (multi-cookie pool)`);
  console.log(`  GET|POST|DELETE /api/api-key-config  (local API_KEY)`);
});
