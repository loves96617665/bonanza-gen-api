import { handleHealth } from '../lib/handler.js';
import { getConfig } from '../lib/config.js';
import { vercelJson } from '../lib/http.js';

export const config = {
  maxDuration: 10,
};

export default async function handler(req, res) {
  const cfg = getConfig();
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Origin', cfg.corsOrigin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, x-api-key');
    res.end();
    return;
  }

  // Support both NodeServerResponse (vercel node) and fetch-style
  try {
    const { status, body } = await handleHealth();
    if (typeof res.status === 'function') {
      res.setHeader('Access-Control-Allow-Origin', cfg.corsOrigin);
      res.setHeader('Cache-Control', 'no-store');
      return res.status(status).json(body);
    }
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Access-Control-Allow-Origin', cfg.corsOrigin);
    res.end(JSON.stringify(body));
  } catch (e) {
    const err = { error: { message: String(e?.message || e), type: 'server_error' } };
    if (typeof res.status === 'function') return res.status(500).json(err);
    res.statusCode = 500;
    res.end(JSON.stringify(err));
  }
}
