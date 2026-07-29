/**
 * API key authentication helpers.
 * Accepts: Authorization: Bearer <key> | x-api-key | ?api_key=
 */

import { getApiKeys } from './config.js';

export function extractApiKey(req, url) {
  const headers = req.headers || {};
  const auth = headers.authorization || headers.Authorization || '';
  const bearer = typeof auth === 'string' ? auth.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() : null;
  const xKey = headers['x-api-key'] || headers['X-Api-Key'];
  let q = null;
  try {
    if (url?.searchParams) q = url.searchParams.get('api_key');
    else if (typeof req.url === 'string') {
      const u = new URL(req.url, 'http://localhost');
      q = u.searchParams.get('api_key');
    }
  } catch {
    /* */
  }
  return String(bearer || xKey || q || '').trim();
}

/**
 * @returns {{ ok: true, key: string } | { ok: false, status: number, error: object }}
 */
export function requireApiKey(req, url) {
  const keys = getApiKeys();
  // If no keys configured: allow in non-production for local DX; block on Vercel/production
  const isProd = process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production';
  if (!keys.length) {
    if (isProd || process.env.VERCEL) {
      return {
        ok: false,
        status: 503,
        error: {
          error: {
            message: 'Server misconfigured: set API_KEY or API_KEYS environment variable',
            type: 'server_error',
            code: 'api_key_not_configured',
          },
        },
      };
    }
    return { ok: true, key: 'dev-open' };
  }

  const provided = extractApiKey(req, url);
  if (!provided || !keys.includes(provided)) {
    return {
      ok: false,
      status: 401,
      error: {
        error: {
          message: 'Invalid or missing API key. Use Authorization: Bearer <key> or x-api-key header.',
          type: 'invalid_request_error',
          code: 'invalid_api_key',
        },
      },
    };
  }
  return { ok: true, key: provided };
}
