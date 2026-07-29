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
import {
  handleHealth,
  handleModels,
  handleGenerate,
  handleAuthCheck,
} from './lib/handler.js';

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
  const rel = decodeURIComponent(urlPath.split('?')[0]);
  const cleaned = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
  const full = path.join(PUBLIC, cleaned);
  if (!full.startsWith(PUBLIC)) return null;
  return full;
}

function serveStatic(req, res, url) {
  let p = url.pathname === '/' ? '/index.html' : url.pathname;
  const full = safePublicPath(p);
  if (!full || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    sendJson(res, 404, { error: { message: 'Not found', code: 'not_found' } });
    return;
  }
  const ext = path.extname(full).toLowerCase();
  const data = fs.readFileSync(full);
  send(res, 200, data, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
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

    return serveStatic(req, res, url);
  } catch (e) {
    console.error(e);
    sendJson(res, 500, {
      error: { message: String(e?.message || e), type: 'server_error', code: 'internal_error' },
    });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[bonanza-gen-api] http://127.0.0.1:${PORT}`);
  console.log(`  API_KEY set: ${cfg.apiKeys.length > 0}`);
  console.log(`  timeoutMs: ${cfg.timeoutMs}`);
  console.log(`  cookie: ${cfg.bonanzaCookie ? 'yes' : 'no'}`);
  console.log(`  POST /v1/images/generations  |  POST /api/generate`);
  console.log(`  GET  /health  /models  /api/auth-check`);
});
