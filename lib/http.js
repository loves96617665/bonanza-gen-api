/**
 * Shared HTTP helpers for Node server + Vercel handlers.
 */

export function corsHeaders(origin = '*') {
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, x-api-key',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Max-Age': '86400',
  };
}

export function json(res, status, obj, extraHeaders = {}) {
  const body = JSON.stringify(obj);
  if (typeof res.status === 'function' && typeof res.setHeader === 'function' && !res.writeHead) {
    // Vercel / Express-like
    res.statusCode = status;
    for (const [k, v] of Object.entries({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    })) {
      res.setHeader(k, v);
    }
    res.end(body);
    return;
  }
  if (typeof res.writeHead === 'function') {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    });
    res.end(body);
    return;
  }
  // Fallback assign
  res.statusCode = status;
  res.end(body);
}

export function handleOptions(req, res, origin = '*') {
  const h = corsHeaders(origin);
  if (typeof res.writeHead === 'function') {
    res.writeHead(204, h);
    res.end();
  } else {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(h)) res.setHeader(k, v);
    res.end();
  }
}

export async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body;
  }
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

/** Vercel-style response helper returning Web Response when needed */
export function vercelJson(status, obj, origin = '*') {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(origin),
    },
  });
}
