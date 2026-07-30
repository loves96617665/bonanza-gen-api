import { handleVideo } from '../lib/handler.js';
import { getConfig } from '../lib/config.js';

export const config = {
  // Vercel Hobby free: max 60s — video usually needs local server
  maxDuration: 60,
};

async function readBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string' && req.body) {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }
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

export default async function handler(req, res) {
  const cfg = getConfig();
  const origin = cfg.corsOrigin;

  const setCors = () => {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, x-api-key');
  };

  if (req.method === 'OPTIONS') {
    setCors();
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'POST') {
    setCors();
    const body = {
      error: {
        message: 'Method not allowed. Use POST.',
        type: 'invalid_request_error',
        code: 'method_not_allowed',
      },
    };
    if (typeof res.status === 'function') return res.status(405).json(body);
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(body));
    return;
  }

  try {
    const url = new URL(req.url || '/api/videos', 'http://localhost');
    const body = await readBody(req);
    const result = await handleVideo({ req, url, body });
    setCors();
    res.setHeader('Cache-Control', 'no-store');
    if (typeof res.status === 'function') {
      return res.status(result.status).json(result.body);
    }
    res.statusCode = result.status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(result.body));
  } catch (e) {
    setCors();
    const err = {
      error: {
        message: String(e?.message || e),
        type: 'server_error',
        code: 'internal_error',
      },
    };
    if (typeof res.status === 'function') return res.status(500).json(err);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(err));
  }
}
