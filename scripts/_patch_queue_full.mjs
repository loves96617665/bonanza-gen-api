/**
 * Patch queue_full detection in handler + friendly UI tips in app.js
 * Handles CRLF sources.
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
/** Apply LF patch then restore original EOL if file was CRLF */
function apply(p, mutator) {
  const raw = read(p);
  const crlf = raw.includes('\r\n');
  let s = norm(raw);
  s = mutator(s);
  if (crlf) s = s.replace(/\n/g, '\r\n');
  write(p, s);
  return s;
}
function must(hay, needle, label) {
  if (!hay.includes(needle)) throw new Error(`missing (${label}): ${JSON.stringify(needle).slice(0, 100)}`);
}
function replaceOnce(s, old, neu, label) {
  must(s, old, label);
  return s.replace(old, neu);
}

const HELPER = `
/** Detect Free-tier concurrent queue rejection from upstream WS error text. */
function collectErrorText(result) {
  const parts = [];
  if (result?.error) parts.push(String(result.error));
  if (result?.note) parts.push(String(result.note));
  if (Array.isArray(result?.errorMessages)) {
    for (const m of result.errorMessages) parts.push(String(m));
  }
  if (Array.isArray(result?.generate?.errorMessages)) {
    for (const m of result.generate.errorMessages) parts.push(String(m));
  }
  if (Array.isArray(result?.segmentResults)) {
    for (const seg of result.segmentResults) {
      if (Array.isArray(seg?.errorMessages)) {
        for (const m of seg.errorMessages) parts.push(String(m));
      }
      if (seg?.error) parts.push(String(seg.error));
    }
  }
  return parts.join(' | ');
}

function isQueueFull(result) {
  const t = collectErrorText(result);
  return /queue is full/i.test(t) || /wait until a current generation finishes/i.test(t);
}

function queueFullPayload(result, { openai, modality = 'image' } = {}) {
  const raw =
    result?.errorMessages?.[0] ||
    result?.generate?.errorMessages?.[0] ||
    result?.error ||
    'Your queue is full. Please wait until a current generation finishes before starting another.';
  const tip =
    modality === 'video'
      ? ' Upstream Free queue is full (often limit 1–2 concurrent). Wait for jobs on bonanzagen.com to finish, avoid multi-segment while full, then retry. Not a gateway crash.'
      : ' Upstream Free queue is full (often limit 1–2 concurrent). Wait for current generations to finish on bonanzagen.com, lower parallel, then retry.';
  return {
    status: 429,
    body: {
      ...(openai || {}),
      error: {
        message: String(raw) + tip,
        type: 'upstream_error',
        code: 'queue_full',
        phase: result?.phase || null,
        status: result?.status || null,
        reason: result?.reason || null,
      },
    },
  };
}

`;

// ── handler.js ──────────────────────────────────────────────
{
  apply(path.join(root, 'lib', 'handler.js'), (s) => {
    if (!s.includes('function isQueueFull(')) {
      s = replaceOnce(
        s,
        'export async function handleGenerate({ req, url, body }) {',
        HELPER + 'export async function handleGenerate({ req, url, body }) {',
        'handleGenerate export'
      );
    }

    const genFailedOld = `  if (result.status === 'failed' || result.reason === 'error-message') {
    return {
      status: 502,
      body: {
        ...openai,
        error: {
          message: result.errorMessages?.[0] || result.error || 'upstream generation failed',
          type: 'upstream_error',
          code: 'generation_failed',
        },
      },
    };
  }`;

    const genFailedNew = `  if (isQueueFull(result)) {
    return queueFullPayload(result, { openai, modality: 'image' });
  }

  if (result.status === 'failed' || result.reason === 'error-message') {
    return {
      status: 502,
      body: {
        ...openai,
        error: {
          message: result.errorMessages?.[0] || result.error || 'upstream generation failed',
          type: 'upstream_error',
          code: 'generation_failed',
        },
      },
    };
  }`;

    if (!s.includes("return queueFullPayload(result, { openai, modality: 'image' })")) {
      s = replaceOnce(s, genFailedOld, genFailedNew, 'gen failed branch');
    }

    const vidFailedOld = `  if (result.status === 'failed' || result.reason === 'error-message') {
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

    const vidFailedNew = `  if (isQueueFull(result)) {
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

    if (!s.includes("return queueFullPayload(result, { openai, modality: 'video' })")) {
      s = replaceOnce(s, vidFailedOld, vidFailedNew, 'vid failed branch');
    }

    // Final fallbacks (status error with queue text)
    if ((s.match(/modality: 'image'/g) || []).length < 2) {
      const genFinalOld = `  return {
    status: 502,
    body: {
      ...openai,
      error: {
        message: result.error || result.reason || 'generation unsuccessful',
        type: 'upstream_error',
        code: 'generation_unsuccessful',
      },
    },
  };
}`;
      const genFinalNew = `  if (isQueueFull(result)) {
    return queueFullPayload(result, { openai, modality: 'image' });
  }

  return {
    status: 502,
    body: {
      ...openai,
      error: {
        message: result.error || result.reason || 'generation unsuccessful',
        type: 'upstream_error',
        code: 'generation_unsuccessful',
      },
    },
  };
}`;
      s = replaceOnce(s, genFinalOld, genFinalNew, 'gen final');
    }

    if ((s.match(/modality: 'video'/g) || []).length < 2) {
      const vidFinalOld = `  return {
    status: 502,
    body: {
      ...openai,
      error: {
        message: result.error || result.reason || 'video generation unsuccessful',
        type: 'upstream_error',
        code: result.code || 'video_unsuccessful',
      },
    },
  };
}

/** Auth-only probe */`;
      const vidFinalNew = `  if (isQueueFull(result)) {
    return queueFullPayload(result, { openai, modality: 'video' });
  }

  return {
    status: 502,
    body: {
      ...openai,
      error: {
        message: result.error || result.reason || 'video generation unsuccessful',
        type: 'upstream_error',
        code: result.code || 'video_unsuccessful',
      },
    },
  };
}

/** Auth-only probe */`;
      s = replaceOnce(s, vidFinalOld, vidFinalNew, 'vid final');
    }

    console.log(
      'handler: isQueueFull=',
      s.includes('function isQueueFull('),
      'image=',
      (s.match(/modality: 'image'/g) || []).length,
      'video=',
      (s.match(/modality: 'video'/g) || []).length
    );
    return s;
  });
}

// ── public/app.js ───────────────────────────────────────────
{
  apply(path.join(root, 'public', 'app.js'), (s) => {
    const helper = `
/** Map gateway error codes to clearer Traditional Chinese tips */
function formatUpstreamError(status, data, kind) {
  const code = data?.error?.code || '';
  const raw = data?.error?.message || data?.bonanza?.note || data?.message || '';
  if (status === 401 || code === 'invalid_api_key') {
    return authErrorMessage(status, data);
  }
  if (code === 'queue_full' || /queue is full/i.test(raw)) {
    const base =
      '上游佇列已滿（Free 通常同時只能跑 1–2 個生成）。請到 bonanzagen.com 等目前任務完成後再試；勿連續連點，多段影片會佔多個名額。';
    const short = String(raw).split('Upstream Free')[0].trim();
    return base + (short ? ' — ' + short : '');
  }
  if (status === 504 || code === 'queued_timeout' || code === 'video_timeout') {
    const tip =
      kind === 'video'
        ? ' — 可加大 VIDEO_TIMEOUT_MS（Free 影片佇列常要 10–20 分鐘）'
        : ' — 可設 BONANZA_COOKIE 或加大 parallel / GENERATE_TIMEOUT_MS';
    return (raw || '閘道逾時') + tip;
  }
  return raw || 'HTTP ' + status;
}

`;

    if (!s.includes('function formatUpstreamError(')) {
      s = replaceOnce(
        s,
        'function setText(id, text, className) {',
        helper + 'function setText(id, text, className) {',
        'setText'
      );
    }

    const genErrOld = `      let msg =
        res.status === 401 || data?.error?.code === 'invalid_api_key'
          ? authErrorMessage(res.status, data)
          : data?.error?.message || data?.bonanza?.note || \`HTTP \${res.status}\`;
      if (res.status === 504 || data?.error?.code === 'queued_timeout') {
        msg += ' — 可設 BONANZA_COOKIE 或加大 parallel / GENERATE_TIMEOUT_MS';
      }
      $('genMsg').textContent = \`\${msg} · \${formatElapsed(ms)}\`;
      $('genMsg').className = 'msg ' + (res.status === 504 ? 'warn' : 'bad');`;

    const genErrNew = `      const msg = formatUpstreamError(res.status, data, 'image');
      const soft = res.status === 504 || data?.error?.code === 'queue_full' || data?.error?.code === 'queued_timeout';
      $('genMsg').textContent = \`\${msg} · \${formatElapsed(ms)}\`;
      $('genMsg').className = 'msg ' + (soft ? 'warn' : 'bad');
      if (data?.error?.code === 'queue_full') {
        $('preview').textContent = 'queue_full · 上游佇列已滿';
      }`;

    if (!s.includes("formatUpstreamError(res.status, data, 'image')")) {
      s = replaceOnce(s, genErrOld, genErrNew, 'gen err UI');
    }

    const vidErrOld = `        let msg =
          res.status === 401 || data?.error?.code === 'invalid_api_key'
            ? authErrorMessage(res.status, data)
            : data?.error?.message || data?.bonanza?.note || \`HTTP \${res.status}\`;
        if (res.status === 504 || data?.error?.code === 'video_timeout') {
          msg += ' — 可加大 VIDEO_TIMEOUT_MS';
        }
        $('videoMsg').textContent = \`\${msg} · \${formatElapsed(ms)}\`;
        $('videoMsg').className = 'msg ' + (res.status === 504 ? 'warn' : 'bad');`;

    const vidErrNew = `        const msg = formatUpstreamError(res.status, data, 'video');
        const soft =
          res.status === 504 ||
          data?.error?.code === 'queue_full' ||
          data?.error?.code === 'video_timeout';
        $('videoMsg').textContent = \`\${msg} · \${formatElapsed(ms)}\`;
        $('videoMsg').className = 'msg ' + (soft ? 'warn' : 'bad');
        if (data?.error?.code === 'queue_full') {
          $('preview').textContent = 'queue_full · 上游佇列已滿';
        }`;

    if (!s.includes("formatUpstreamError(res.status, data, 'video')")) {
      s = replaceOnce(s, vidErrOld, vidErrNew, 'vid err UI');
    }

    console.log('app: formatUpstreamError=', s.includes('function formatUpstreamError('));
    return s;
  });
}

console.log('OK queue_full patch');
