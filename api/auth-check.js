import { handleAuthCheck } from '../lib/handler.js';
import { getConfig } from '../lib/config.js';

export const config = { maxDuration: 10 };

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
  const url = new URL(req.url || '/api/auth-check', 'http://localhost');
  const result = handleAuthCheck(req, url);
  res.setHeader('Access-Control-Allow-Origin', cfg.corsOrigin);
  if (typeof res.status === 'function') return res.status(result.status).json(result.body);
  res.statusCode = result.status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(result.body));
}
