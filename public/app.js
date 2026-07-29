const $ = (id) => document.getElementById(id);
const KEY = 'bonanza_gen_api_key';

function headers() {
  const h = { 'Content-Type': 'application/json', Accept: 'application/json' };
  const key = $('apiKey').value.trim();
  if (key) {
    h.Authorization = `Bearer ${key}`;
    h['x-api-key'] = key;
  }
  return h;
}

async function refreshHealth() {
  const pill = $('healthPill');
  try {
    const res = await fetch('/health');
    const data = await res.json();
    const up = data?.upstream?.health?.status || data?.upstream?.health?.data?.status;
    const ok = data.status === 'ok';
    pill.textContent = ok
      ? `OK · timeout ${Math.round((data.timeoutMs || 0) / 1000)}s · upstream ${up || '?'}`
      : 'degraded';
    pill.className = 'pill ' + (ok ? 'ok' : 'bad');
  } catch {
    pill.textContent = 'offline';
    pill.className = 'pill bad';
  }
}

$('apiKey').value = localStorage.getItem(KEY) || '';

$('btnSaveKey').onclick = () => {
  localStorage.setItem(KEY, $('apiKey').value.trim());
  $('keyMsg').textContent = '已儲存';
  $('keyMsg').className = 'msg ok';
};

$('btnCheckKey').onclick = async () => {
  $('keyMsg').textContent = '檢查中…';
  $('keyMsg').className = 'msg';
  try {
    const res = await fetch('/api/auth-check', { headers: headers() });
    const data = await res.json();
    if (res.ok) {
      $('keyMsg').textContent = `有效 · …${data.keySuffix || ''}`;
      $('keyMsg').className = 'msg ok';
    } else {
      $('keyMsg').textContent = data?.error?.message || '無效';
      $('keyMsg').className = 'msg bad';
    }
  } catch (e) {
    $('keyMsg').textContent = String(e.message || e);
    $('keyMsg').className = 'msg bad';
  }
};

function buildBody() {
  return {
    prompt: $('prompt').value.trim(),
    model: $('model').value,
    aspectRatio: $('aspect').value,
    parallel: Number($('parallel').value) || 1,
  };
}

$('btnCurl').onclick = async () => {
  const body = buildBody();
  const key = $('apiKey').value.trim() || 'YOUR_API_KEY';
  const origin = location.origin;
  const curl = `curl -sS ${origin}/v1/images/generations \\
  -H "Authorization: Bearer ${key}" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify(body)}'`;
  try {
    await navigator.clipboard.writeText(curl);
    $('genMsg').textContent = 'cURL 已複製';
    $('genMsg').className = 'msg ok';
  } catch {
    $('genMsg').textContent = curl;
    $('genMsg').className = 'msg';
  }
};

$('btnGen').onclick = async () => {
  const body = buildBody();
  if (!body.prompt) {
    $('genMsg').textContent = '請輸入 prompt';
    $('genMsg').className = 'msg bad';
    return;
  }
  $('btnGen').disabled = true;
  $('genMsg').textContent = '生成中（可能需數十秒；Vercel≈60s 上限）…';
  $('genMsg').className = 'msg warn';
  $('preview').className = 'preview empty';
  $('preview').textContent = '等待上游…';
  $('rawOut').textContent = '';

  const t0 = Date.now();
  try {
    const res = await fetch('/v1/images/generations', {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify(body),
    });
    const data = await res.json();
    const ms = Date.now() - t0;
    $('rawOut').textContent = JSON.stringify(data, null, 2);

    const url = data?.data?.[0]?.url || data?.bonanza?.images?.[0]?.url;
    if (url) {
      $('preview').className = 'preview';
      $('preview').innerHTML = `<img alt="result" src="${url.replace(/"/g, '')}" />`;
      $('genMsg').textContent = `完成 ${res.status} · ${ms}ms`;
      $('genMsg').className = 'msg ok';
    } else {
      $('preview').className = 'preview empty';
      $('preview').textContent = data?.error?.code || data?.bonanza?.status || '無圖片';
      const msg = data?.error?.message || data?.bonanza?.note || `HTTP ${res.status}`;
      $('genMsg').textContent = `${msg} · ${ms}ms`;
      $('genMsg').className = 'msg ' + (res.status === 504 ? 'warn' : 'bad');
    }
  } catch (e) {
    $('genMsg').textContent = String(e.message || e);
    $('genMsg').className = 'msg bad';
    $('preview').textContent = '錯誤';
  } finally {
    $('btnGen').disabled = false;
  }
};

// defaults
if (!$('prompt').value) {
  $('prompt').value =
    'a single red apple on a clean white table, soft studio lighting, photorealistic, no text';
}

refreshHealth();
setInterval(refreshHealth, 60000);
