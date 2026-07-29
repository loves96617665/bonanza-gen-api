/**
 * Smoke test against local or remote base URL.
 *   set API_KEY=dev-secret
 *   node scripts/smoke.mjs
 *   node scripts/smoke.mjs http://127.0.0.1:8790
 */
const base = (process.argv[2] || `http://127.0.0.1:${process.env.PORT || 8790}`).replace(/\/$/, '');
const key = process.env.API_KEY || process.env.API_KEYS?.split(/[\s,]/)[0] || 'dev-secret';

function authHeaders() {
  return {
    Authorization: `Bearer ${key}`,
    'x-api-key': key,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
}

async function main() {
  const report = { base, keySuffix: key.slice(-4), steps: [] };
  const add = (name, ok, detail) => {
    report.steps.push({ name, ok, detail });
    console.log(`${ok ? '✓' : '✗'} ${name}`, typeof detail === 'string' ? detail : JSON.stringify(detail));
  };

  // health
  {
    const res = await fetch(base + '/health');
    const data = await res.json();
    add('health', res.ok && data.status === 'ok', {
      status: res.status,
      runtime: data.runtime,
      timeoutMs: data.timeoutMs,
      upstream: data.upstream?.health?.status || data.upstream?.health?.data?.status,
    });
  }

  // models
  {
    const res = await fetch(base + '/v1/models');
    const data = await res.json();
    add('models', res.ok && Array.isArray(data.data), {
      status: res.status,
      count: data.data?.length,
      ids: data.data?.map((m) => m.id),
    });
  }

  // auth fail
  {
    const res = await fetch(base + '/api/auth-check');
    const data = await res.json();
    // if server has no keys in dev, may be 200 — accept either locked or open
    add('auth-check-no-key', res.status === 401 || res.status === 200, { status: res.status, body: data });
  }

  // auth ok
  {
    const res = await fetch(base + '/api/auth-check', { headers: authHeaders() });
    const data = await res.json();
    add('auth-check-with-key', res.ok && data.ok, { status: res.status, body: data });
  }

  // generate short timeout probe (expect queued_timeout or complete)
  {
    const res = await fetch(base + '/v1/images/generations', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        prompt: 'smoke test simple blue circle icon, white background, no text',
        model: 'bonanza-draft',
        aspectRatio: '1:1',
        timeout_ms: 20000,
        parallel: 1,
      }),
    });
    const data = await res.json();
    const acceptable = res.status === 200 || res.status === 504 || res.status === 502;
    add('generate-draft-20s', acceptable, {
      status: res.status,
      code: data.error?.code,
      bonanzaStatus: data.bonanza?.status,
      reason: data.bonanza?.reason,
      imageSize: data.bonanza?.imageSize,
      hasUrl: Boolean(data.data?.[0]?.url),
      ms: data.bonanza?.ms,
    });
  }

  const failed = report.steps.filter((s) => !s.ok);
  console.log('\nSummary:', failed.length ? `FAIL ${failed.length}` : 'PASS');
  if (failed.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
