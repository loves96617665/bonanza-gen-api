import { handleModels } from '../lib/handler.js';
import { getConfig } from '../lib/config.js';
import { requireApiKey } from '../lib/auth.js';

export const config = {
  maxDuration: 10,
};

export default async function handler(req, res) {
  const cfg = getConfig();
  const origin = cfg.corsOrigin;

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, x-api-key');
    res.end();
    return;
  }

  // Models list: allow without key for discoverability, but mark if locked
  try {
    const url = new URL(req.url || '/api/models', 'http://localhost');
    const { status, body } = await handleModels();
    body.auth = requireApiKey(req, url).ok ? 'ok' : 'key_required_for_generate';
    if (typeof res.status === 'function') {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Cache-Control', 'no-store');
      return res.status(status).json(body);
    }
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.end(JSON.stringify(body));
  } catch (e) {
    const err = { error: { message: String(e?.message || e), type: 'server_error' } };
    if (typeof res.status === 'function') return res.status(500).json(err);
    res.statusCode = 500;
    res.end(JSON.stringify(err));
  }
}
