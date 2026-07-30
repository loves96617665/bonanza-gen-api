/**
 * Wire Account Pool into handler, bonanza responses, server routes.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function read(p) {
  return fs.readFileSync(p, 'utf8');
}
function write(p, s) {
  fs.writeFileSync(p, s);
}
function norm(s) {
  return s.replace(/\r\n/g, '\n');
}
function apply(rel, mutator) {
  const p = path.join(root, rel);
  const raw = read(p);
  const crlf = raw.includes('\r\n');
  let s = norm(raw);
  s = mutator(s);
  if (crlf) s = s.replace(/\n/g, '\r\n');
  write(p, s);
  console.log('patched', rel);
}
function must(s, needle, label) {
  if (!s.includes(needle)) throw new Error(`missing ${label}: ${JSON.stringify(needle).slice(0, 100)}`);
}
function rep(s, old, neu, label) {
  must(s, old, label);
  return s.replace(old, neu);
}

// ── bonanza.js: attach account meta on responses ────────────
apply('lib/bonanza.js', (s) => {
  if (!s.includes('accountId: result.accountId')) {
    s = rep(
      s,
      `      note: result.note,
      parallelResults: result.parallelResults,
      mediaNote:
        'CDN imagen URLs often 404 quickly. Gateway materializes to /media/:id (and optional b64) right after job complete. Upstream may return multiple tier candidates per job; gateway n limits returned images.',
    },
  };
}`,
      `      note: result.note,
      parallelResults: result.parallelResults,
      accountId: result.accountId || null,
      accountLabel: result.accountLabel || null,
      accountsTried: result.accountsTried || null,
      accountFailover: result.accountFailover || null,
      mediaNote:
        'CDN imagen URLs often 404 quickly. Gateway materializes to /media/:id (and optional b64) right after job complete. Upstream may return multiple tier candidates per job; gateway n limits returned images.',
    },
  };
}`,
      'images bonanza meta'
    );
  }

  if (!s.includes('accountId: result.accountId || null') || (s.match(/accountId: result.accountId/g) || []).length < 2) {
    s = rep(
      s,
      `      approxSeconds: result.approxSeconds || (seg > 1 ? seg * CLIP_SECONDS_FREE : CLIP_SECONDS_FREE),
      mediaNote,
    },
  };
}`,
      `      approxSeconds: result.approxSeconds || (seg > 1 ? seg * CLIP_SECONDS_FREE : CLIP_SECONDS_FREE),
      mediaNote,
      accountId: result.accountId || null,
      accountLabel: result.accountLabel || null,
      accountsTried: result.accountsTried || null,
      accountFailover: result.accountFailover || null,
    },
  };
}`,
      'videos bonanza meta'
    );
  }
  return s;
});

// ── handler.js ──────────────────────────────────────────────
apply('lib/handler.js', (s) => {
  // imports
  if (!s.includes("from './account-pool.js'")) {
    s = rep(
      s,
      `import { putMediaBuffer, getMedia } from './media-store.js';
`,
      `import { putMediaBuffer, getMedia } from './media-store.js';
import {
  listAccounts,
  addAccount,
  updateAccount,
  removeAccount,
  getAccount,
  getPublicStatus,
  hasAnyCookie,
  getEffectiveCookie,
  seedFromEnvIfEmpty,
  upsertPrimaryCookie,
  runWithAccountFailover,
  runOnAcquiredAccount,
  detectQueueFullFromResult,
} from './account-pool.js';
`,
      'account-pool import'
    );
  }

  // health
  if (!s.includes('accounts: getPublicStatus()')) {
    s = rep(
      s,
      `      cookieConfigured: Boolean(cfg.bonanzaCookie),
      apiKeyConfigured: cfg.apiKeys.length > 0,
      apiKeyCount: cfg.apiKeys.length,
      features: {
        image: true,
        video: true,
        videoRequiresCookie: true,
      },`,
      `      cookieConfigured: hasAnyCookie() || Boolean(cfg.bonanzaCookie),
      apiKeyConfigured: cfg.apiKeys.length > 0,
      apiKeyCount: cfg.apiKeys.length,
      accounts: cfg.onVercel ? { localOnly: true, note: 'multi-account pool is local Node only' } : getPublicStatus(),
      features: {
        image: true,
        video: true,
        videoRequiresCookie: true,
        multiAccount: !cfg.onVercel,
      },`,
      'health accounts'
    );
  }

  // handleGenerate core generation block
  const genOld = `  const genOpts = {
    prompt: parsed.prompt,
    qualityPreset: parsed.qualityPreset,
    aspectRatio: parsed.aspectRatio,
    timeoutMs,
    config: cfg,
  };

  let result;
  let parallelMeta = null;

  if (parsed.parallel > 1) {
    const batch = await generateParallel({ ...genOpts, parallel: parsed.parallel });
    parallelMeta = {
      parallel: batch.parallel,
      completed: batch.results.filter((r) => r.ok).length,
      statuses: batch.results.map((r) => r.status),
    };
    result = batch.winner || batch.results[0];
    // attach all if no winner
    if (!batch.winner) {
      result = {
        ...result,
        parallelResults: batch.results.map((r) => ({
          status: r.status,
          reason: r.reason,
          ms: r.ms,
          jobId: r.jobId,
          imageSize: r.imageSize,
          errorMessages: r.errorMessages,
        })),
      };
    }
  } else {
    result = await generateOnce(genOpts);
  }`;

  const genNew = `  const preferAccount =
    body?.account_id || body?.accountId || body?.account || url.searchParams.get('account') || null;

  const genOptsBase = {
    prompt: parsed.prompt,
    qualityPreset: parsed.qualityPreset,
    aspectRatio: parsed.aspectRatio,
    timeoutMs,
  };

  let result;
  let parallelMeta = null;

  if (parsed.parallel > 1) {
    // Each worker acquires its own account (cross-account parallel)
    const n = Math.min(12, Math.max(1, Number(parsed.parallel)));
    const results = await Promise.all(
      Array.from({ length: n }, () =>
        runOnAcquiredAccount(
          (accountCfg) =>
            generateOnce({
              ...genOptsBase,
              config: accountCfg,
            }),
          { baseConfig: cfg, preferId: preferAccount }
        )
      )
    );
    const winner = results.find((r) => r.ok) || null;
    parallelMeta = {
      parallel: n,
      completed: results.filter((r) => r.ok).length,
      statuses: results.map((r) => r.status),
      accounts: results.map((r) => r.accountId || null),
    };
    result = winner || results[0];
    if (!winner) {
      result = {
        ...result,
        parallelResults: results.map((r) => ({
          status: r.status,
          reason: r.reason,
          ms: r.ms,
          jobId: r.jobId,
          imageSize: r.imageSize,
          errorMessages: r.errorMessages,
          accountId: r.accountId,
        })),
      };
    } else if (winner) {
      result = { ...winner };
    }
  } else {
    result = await runWithAccountFailover(
      (accountCfg) =>
        generateOnce({
          ...genOptsBase,
          config: accountCfg,
        }),
      { baseConfig: cfg, preferId: preferAccount, requireCookie: false }
    );
  }`;

  if (!s.includes('runWithAccountFailover(') || !s.includes('genOptsBase')) {
    s = rep(s, genOld, genNew, 'handleGenerate pool');
  }

  // all_accounts_busy after queue full checks in generate — insert before generation_failed is ok via final
  if (!s.includes("code: 'all_accounts_busy'") || !s.includes('modality: \'image\'')) {
    // add dedicated branch after first isQueueFull in generate
    const mark = `  if (isQueueFull(result)) {
    return queueFullPayload(result, { openai, modality: 'image' });
  }

  if (result.status === 'failed' || result.reason === 'error-message') {`;
    const withAll = `  if (result.code === 'all_accounts_busy' || result.code === 'all_accounts_failed') {
    return {
      status: 429,
      body: {
        ...openai,
        error: {
          message:
            result.error ||
            'All account queues are full or failed. Add cookies via /api/accounts or wait for cooldown.',
          type: 'upstream_error',
          code: result.code,
          accountFailover: result.accountFailover || null,
        },
      },
    };
  }

  if (isQueueFull(result)) {
    return queueFullPayload(result, { openai, modality: 'image' });
  }

  if (result.status === 'failed' || result.reason === 'error-message') {`;
    if (s.includes(mark) && !s.includes("result.code === 'all_accounts_busy'")) {
      s = rep(s, mark, withAll, 'generate all_accounts');
    }
  }

  // handleVideo cookie check + generateThenAnimate wrap
  const vidCookieOld = `  const cfg = getConfig();
  if (!cfg.bonanzaCookie) {
    return {
      status: 401,
      body: {
        error: {
          message:
            'BONANZA_COOKIE required for video clips (upstream: Sign in to create clips). Save cookie via POST /api/cookie-config or .env.',
          type: 'auth_error',
          code: 'cookie_required',
        },
      },
    };
  }`;

  const vidCookieNew = `  const cfg = getConfig();
  seedFromEnvIfEmpty();
  if (!hasAnyCookie()) {
    return {
      status: 401,
      body: {
        error: {
          message:
            'BONANZA_COOKIE / account pool required for video clips. Add via POST /api/accounts or POST /api/cookie-config (or .env).',
          type: 'auth_error',
          code: 'cookie_required',
        },
      },
    };
  }`;

  if (s.includes(vidCookieOld)) {
    s = rep(s, vidCookieOld, vidCookieNew, 'video cookie check');
  }

  const vidCallOld = `  const result = await generateThenAnimate({
    config: cfg,
    // T2I source prompt (ignored when image provided)
    prompt: hasImage ? undefined : imagePrompt,
    clipPrompt,
    image: parsed.image || undefined,
    imageDataUrl: parsed.image || undefined,
    qualityPreset: parsed.qualityPreset,
    aspectRatio: parsed.aspectRatio,
    imageSize: parsed.imageSize,
    source: parsed.source,
    negativePrompt: parsed.negativePrompt,
    withSavedImageId: parsed.withSavedImageId,
    timeoutMs: videoTimeoutMs,
    generateTimeoutMs: genTimeoutMs,
    videoTimeoutMs,
    segments: parsed.segments,
    stitch: parsed.stitch,
    seconds: parsed.targetSeconds,
  });

  const openai = toOpenAIVideosResponse(result, { model: parsed.model });`;

  const vidCallNew = `  const preferAccount =
    body?.account_id || body?.accountId || body?.account || url.searchParams.get('account') || null;

  // Entire T2I+animate (+segments) sticks to one account; queue_full → failover whole job
  const result = await runWithAccountFailover(
    (accountCfg) =>
      generateThenAnimate({
        config: accountCfg,
        prompt: hasImage ? undefined : imagePrompt,
        clipPrompt,
        image: parsed.image || undefined,
        imageDataUrl: parsed.image || undefined,
        qualityPreset: parsed.qualityPreset,
        aspectRatio: parsed.aspectRatio,
        imageSize: parsed.imageSize,
        source: parsed.source,
        negativePrompt: parsed.negativePrompt,
        withSavedImageId: parsed.withSavedImageId,
        timeoutMs: videoTimeoutMs,
        generateTimeoutMs: genTimeoutMs,
        videoTimeoutMs,
        segments: parsed.segments,
        stitch: parsed.stitch,
        seconds: parsed.targetSeconds,
      }),
    { baseConfig: cfg, preferId: preferAccount, requireCookie: true }
  );

  const openai = toOpenAIVideosResponse(result, { model: parsed.model });`;

  if (!s.includes('Entire T2I+animate')) {
    s = rep(s, vidCallOld, vidCallNew, 'video failover');
  }

  // video all_accounts before queue full
  if (!s.includes("result.code === 'all_accounts_busy'") || (s.match(/all_accounts_busy/g) || []).length < 2) {
    const vmark = `  if (isQueueFull(result)) {
    return queueFullPayload(result, { openai, modality: 'video' });
  }

  if (result.status === 'failed' || result.reason === 'error-message') {
    return {
      status: 502,
      body: {
        ...openai,
        error: {
          message: result.errorMessages?.[0] || result.error || 'upstream animate failed',
          type: 'upstream_error',
          code: 'video_failed',
        },
      },
    };
  }`;
    const vwith = `  if (result.code === 'all_accounts_busy' || result.code === 'all_accounts_failed') {
    return {
      status: 429,
      body: {
        ...openai,
        error: {
          message:
            result.error ||
            'All account queues are full or failed. Add cookies via /api/accounts or wait for cooldown.',
          type: 'upstream_error',
          code: result.code,
          accountFailover: result.accountFailover || null,
        },
      },
    };
  }

  if (isQueueFull(result)) {
    return queueFullPayload(result, { openai, modality: 'video' });
  }

  if (result.status === 'failed' || result.reason === 'error-message') {
    return {
      status: 502,
      body: {
        ...openai,
        error: {
          message: result.errorMessages?.[0] || result.error || 'upstream animate failed',
          type: 'upstream_error',
          code: 'video_failed',
        },
      },
    };
  }`;
    if (s.includes(vmark)) s = rep(s, vmark, vwith, 'video all_accounts');
  }

  // cookie-config GET/POST compatibility
  const cookieGetOld = `  if (m === 'GET') {
    const meta = cookieMeta(cfg.bonanzaCookie);
    return {
      status: 200,
      body: {
        ok: true,
        ...meta,
        envFile: '.env',
        note: meta.configured
          ? 'BONANZA_COOKIE is active for upstream WS requests'
          : 'Paste cookie from bonanzagen.com Console export, then POST to save',
      },
    };
  }`;

  const cookieGetNew = `  if (m === 'GET') {
    seedFromEnvIfEmpty();
    const effective = getEffectiveCookie();
    const meta = cookieMeta(effective || cfg.bonanzaCookie);
    const pool = getPublicStatus();
    return {
      status: 200,
      body: {
        ok: true,
        ...meta,
        envFile: '.env',
        pool,
        note: pool.enabled
          ? \`Account pool active: \${pool.enabled} enabled / \${pool.count} total (least_busy). Legacy single cookie still supported.\`
          : meta.configured
            ? 'BONANZA_COOKIE is active for upstream WS requests'
            : 'Paste cookie, or use POST /api/accounts for multi-account pool',
      },
    };
  }`;

  if (!s.includes('pool,')) {
    s = rep(s, cookieGetOld, cookieGetNew, 'cookie GET pool');
  }

  const cookiePostOld = `  if (m === 'POST') {
    const raw =
      body?.cookie ?? body?.BONANZA_COOKIE ?? body?.value ?? body?.bonanzaCookie ?? '';
    const value = applyCookieEnv(raw);
    if (!value) {
      return {
        status: 400,
        body: {
          error: {
            message:
              'cookie is empty. Paste full Cookie header or BONANZA_COOKIE=... line from Console export.',
            type: 'invalid_request_error',
            code: 'empty_cookie',
          },
        },
      };
    }
    const persisted = persistCookieToEnvFile(value);
    return {
      status: 200,
      body: {
        ok: true,
        applied: true,
        persisted: true,
        ...persisted.meta,
        message: 'BONANZA_COOKIE applied to process.env and written to .env (no restart needed)',
      },
    };
  }`;

  const cookiePostNew = `  if (m === 'POST') {
    const raw =
      body?.cookie ?? body?.BONANZA_COOKIE ?? body?.value ?? body?.bonanzaCookie ?? '';
    const value = applyCookieEnv(raw);
    if (!value) {
      return {
        status: 400,
        body: {
          error: {
            message:
              'cookie is empty. Paste full Cookie header or BONANZA_COOKIE=... line from Console export.',
            type: 'invalid_request_error',
            code: 'empty_cookie',
          },
        },
      };
    }
    const persisted = persistCookieToEnvFile(value);
    const up = upsertPrimaryCookie(value, { label: 'env-default' });
    return {
      status: 200,
      body: {
        ok: true,
        applied: true,
        persisted: true,
        ...persisted.meta,
        poolAccount: up.account || null,
        message:
          'BONANZA_COOKIE applied to process.env + .env, and upserted account pool label=env-default',
      },
    };
  }`;

  if (!s.includes('upsertPrimaryCookie(value')) {
    s = rep(s, cookiePostOld, cookiePostNew, 'cookie POST pool');
  }

  const cookieDelOld = `  if (m === 'DELETE') {
    applyCookieEnv('');
    persistCookieToEnvFile('');
    return {
      status: 200,
      body: {
        ok: true,
        applied: true,
        cleared: true,
        configured: false,
        length: 0,
        names: [],
        preview: null,
        message: 'BONANZA_COOKIE cleared from process.env and .env',
      },
    };
  }`;

  const cookieDelNew = `  if (m === 'DELETE') {
    applyCookieEnv('');
    persistCookieToEnvFile('');
    // clear env-default pool entry only (other accounts kept)
    const pool = getPublicStatus();
    const envAcc = (pool.accounts || []).find((a) => a.label === 'env-default');
    if (envAcc) removeAccount(envAcc.id);
    return {
      status: 200,
      body: {
        ok: true,
        applied: true,
        cleared: true,
        configured: hasAnyCookie(),
        length: 0,
        names: [],
        preview: null,
        message:
          'BONANZA_COOKIE cleared from process.env/.env and env-default pool entry removed (other accounts kept)',
        pool: getPublicStatus(),
      },
    };
  }`;

  if (!s.includes('env-default pool entry')) {
    s = rep(s, cookieDelOld, cookieDelNew, 'cookie DELETE pool');
  }

  // Append handleAccounts before end of file if missing
  if (!s.includes('export async function handleAccounts')) {
    s =
      s.trimEnd() +
      `

/**
 * Multi-account pool CRUD (local Node only).
 * GET /api/accounts | POST | PATCH/DELETE /api/accounts/:id
 */
export async function handleAccounts({ req, url, body, method }) {
  const cfg = getConfig();
  const m0 = String(method || req.method || 'GET').toUpperCase();
  if (m0 !== 'GET') {
    const auth = requireApiKey(req, url);
    if (!auth.ok) return { status: auth.status, body: auth.error };
  }
  if (cfg.onVercel) {
    return {
      status: 403,
      body: {
        error: {
          message: 'Account pool is only available on the local Node server.',
          type: 'invalid_request_error',
          code: 'local_only',
        },
      },
    };
  }

  seedFromEnvIfEmpty();
  const m = m0;
  const parts = String(url.pathname || '')
    .replace(/\\/+$/, '')
    .split('/')
    .filter(Boolean);
  // paths: api/accounts, api/accounts/:id, api/accounts/:id/enable|disable, api/accounts/status
  const accIdx = parts.findIndex((p) => p === 'accounts');
  const id = accIdx >= 0 ? parts[accIdx + 1] : null;
  const action = accIdx >= 0 ? parts[accIdx + 2] : null;

  if (m === 'GET' && (id === 'status' || url.searchParams.get('status') === '1')) {
    return { status: 200, body: { ok: true, ...getPublicStatus() } };
  }

  if (m === 'GET' && !id) {
    return {
      status: 200,
      body: {
        ok: true,
        ...getPublicStatus(),
        accounts: listAccounts({ includeCookie: false }),
      },
    };
  }

  if (m === 'GET' && id && id !== 'status') {
    const acc = getAccount(id, { includeCookie: false });
    if (!acc) {
      return {
        status: 404,
        body: { error: { message: 'account not found', code: 'not_found' } },
      };
    }
    return { status: 200, body: { ok: true, account: acc } };
  }

  if (m === 'POST' && !id) {
    const r = addAccount({
      label: body?.label,
      cookie: body?.cookie ?? body?.BONANZA_COOKIE ?? body?.value,
      enabled: body?.enabled !== false,
      weight: body?.weight,
    });
    if (!r.ok) {
      return {
        status: 400,
        body: { error: { message: r.error, code: r.code || 'bad_request' } },
      };
    }
    return { status: 200, body: { ok: true, account: r.account, pool: getPublicStatus() } };
  }

  if ((m === 'POST' || m === 'PATCH') && id && (action === 'enable' || action === 'disable')) {
    const r = updateAccount(id, { enabled: action === 'enable' });
    if (!r.ok) {
      return {
        status: 404,
        body: { error: { message: r.error, code: r.code } },
      };
    }
    return { status: 200, body: { ok: true, account: r.account } };
  }

  if ((m === 'PATCH' || m === 'PUT' || m === 'POST') && id && !action) {
    const r = updateAccount(id, {
      label: body?.label,
      cookie: body?.cookie ?? body?.BONANZA_COOKIE ?? body?.value,
      enabled: body?.enabled,
      weight: body?.weight,
    });
    if (!r.ok) {
      return {
        status: r.code === 'not_found' ? 404 : 400,
        body: { error: { message: r.error, code: r.code } },
      };
    }
    return { status: 200, body: { ok: true, account: r.account } };
  }

  if (m === 'DELETE' && id) {
    const r = removeAccount(id);
    if (!r.ok) {
      return {
        status: 404,
        body: { error: { message: r.error, code: r.code } },
      };
    }
    return { status: 200, body: { ok: true, removed: id, pool: getPublicStatus() } };
  }

  return {
    status: 405,
    body: {
      error: {
        message: 'Use GET/POST /api/accounts, PATCH/DELETE /api/accounts/:id',
        code: 'method_not_allowed',
      },
    },
  };
}
`;
  }

  return s;
});

// ── server.mjs ──────────────────────────────────────────────
apply('server.mjs', (s) => {
  if (!s.includes('handleAccounts')) {
    s = rep(
      s,
      `  handleCookieConfig,
  handleApiKeyConfig,
  handleMediaUpload,
  handleMediaMeta,
} from './lib/handler.js';
`,
      `  handleCookieConfig,
  handleAccounts,
  handleApiKeyConfig,
  handleMediaUpload,
  handleMediaMeta,
} from './lib/handler.js';
import { seedFromEnvIfEmpty, getPublicStatus } from './lib/account-pool.js';
`,
      'server import accounts'
    );
  }

  if (!s.includes('/api/accounts')) {
    s = rep(
      s,
      `    if (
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
`,
      `    if (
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
`,
      'server accounts route'
    );
  }

  if (!s.includes('seedFromEnvIfEmpty()')) {
    s = rep(
      s,
      `server.listen(PORT, '0.0.0.0', () => {
  console.log(\`[bonanza-gen-api] http://127.0.0.1:\${PORT}\`);
  console.log(\`  Open UI: http://127.0.0.1:\${PORT}/  (or /ui)\`);
  console.log(\`  API_KEY set: \${cfg.apiKeys.length > 0}\`);
  console.log(\`  timeoutMs: \${cfg.timeoutMs}  videoTimeoutMs: \${cfg.videoTimeoutMs}\`);
  console.log(\`  cookie: \${cfg.bonanzaCookie ? 'yes' : 'no'}\`);
`,
      `seedFromEnvIfEmpty();

server.listen(PORT, '0.0.0.0', () => {
  const pool = getPublicStatus();
  console.log(\`[bonanza-gen-api] http://127.0.0.1:\${PORT}\`);
  console.log(\`  Open UI: http://127.0.0.1:\${PORT}/  (or /ui)\`);
  console.log(\`  API_KEY set: \${cfg.apiKeys.length > 0}\`);
  console.log(\`  timeoutMs: \${cfg.timeoutMs}  videoTimeoutMs: \${cfg.videoTimeoutMs}\`);
  console.log(\`  cookie: \${cfg.bonanzaCookie ? 'yes' : 'no'}  accounts: \${pool.enabled}/\${pool.count} (\${pool.strategy})\`);
`,
      'server listen seed'
    );
  }

  if (!s.includes('/api/accounts')) {
    // already added route
  } else if (!s.includes('GET|POST /api/accounts')) {
    s = rep(
      s,
      `  console.log(\`  GET|POST|DELETE /api/cookie-config  (local BONANZA_COOKIE)\`);
  console.log(\`  GET|POST|DELETE /api/api-key-config  (local API_KEY)\`);
});
`,
      `  console.log(\`  GET|POST|DELETE /api/cookie-config  (local BONANZA_COOKIE)\`);
  console.log(\`  GET|POST|PATCH|DELETE /api/accounts  (multi-cookie pool)\`);
  console.log(\`  GET|POST|DELETE /api/api-key-config  (local API_KEY)\`);
});
`,
      'server log accounts'
    );
  }

  return s;
});

console.log('OK wire account pool');
