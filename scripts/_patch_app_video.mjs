import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const p = path.join(root, 'public', 'app.js');
let t = fs.readFileSync(p, 'utf8');

if (!t.includes('let lastLocalMediaPath')) {
  t = t.replace(
    "const KEY = 'bonanza_gen_api_key';",
    "const KEY = 'bonanza_gen_api_key';\nlet lastLocalMediaPath = null;"
  );
}

if (!t.includes('videoTimeoutMs')) {
  t = t.replace(
    'const timeoutS = Math.round((data.timeoutMs || 0) / 1000);',
    `const timeoutS = Math.round((data.timeoutMs || 0) / 1000);
    const videoTimeoutS = Math.round((data.videoTimeoutMs || 0) / 1000);`
  );
  t = t.replace(
    "pill.textContent = ok\n      ? `OK · ${timeoutS}s · ${runtime}`\n      : 'degraded';",
    "pill.textContent = ok\n      ? `OK · img ${timeoutS}s · vid ${videoTimeoutS || '—'}s · ${runtime}`\n      : 'degraded';"
  );
  t = t.replace(
    "setText('statTimeout', `${timeoutS}s (${data.timeoutMs || 0} ms)`, 'stat-value');",
    "setText('statTimeout', `img ${timeoutS}s / vid ${videoTimeoutS || '—'}s`, 'stat-value');"
  );
}

if (!t.includes('lastLocalMediaPath = localHit')) {
  t = t.replace(
    'const items = collectPreviewItems(data);\n    if (items.length) {',
    `const items = collectPreviewItems(data);
    const localHit = items.find((it) => it.src && String(it.src).startsWith('/media/'));
    if (localHit) lastLocalMediaPath = localHit.src;
    if (items.length) {`
  );
}

if (!t.includes("id === 'btnVideo'") && !t.includes("$('btnVideo')")) {
  const videoJs = `

function buildVideoBody() {
  const image = ($('videoImage')?.value || '').trim();
  const imagePrompt =
    ($('videoImagePrompt')?.value || '').trim() || ($('prompt')?.value || '').trim();
  const clipPrompt = ($('videoClipPrompt')?.value || '').trim() || 'things are heating up';
  const body = {
    model: $('videoModel')?.value || 'bonanza-video',
    aspectRatio: $('videoAspect')?.value || $('aspect')?.value || '1:1',
    qualityPreset: $('videoQuality')?.value || 'draft',
    clip_prompt: clipPrompt,
  };
  if (image) {
    body.image = image;
    body.prompt = clipPrompt;
  } else {
    body.prompt = imagePrompt;
    body.clip_prompt = clipPrompt;
  }
  return body;
}

function collectVideoItems(data) {
  const items = [];
  const seen = new Set();
  const push = (src, meta = {}) => {
    if (!src || typeof src !== 'string') return;
    if (seen.has(src)) return;
    seen.add(src);
    items.push({ src, kind: 'video', ...meta });
  };
  for (const d of data?.data || []) {
    if (d?.url) push(d.url, { modelName: d.modelName, local: String(d.url).startsWith('/media/') });
  }
  for (const v of data?.bonanza?.videos || []) {
    if (v?.localPath) push(v.localPath, { modelName: v.modelName, local: true });
    else if (v?.url) push(v.url, { modelName: v.modelName, local: false });
  }
  return items;
}

function renderPreviewMixed(items) {
  const el = $('preview');
  if (!items.length) {
    el.className = 'preview empty';
    el.textContent = '無媒體';
    return;
  }
  el.className = 'preview gallery';
  el.innerHTML = items
    .map((it, idx) => {
      const isVid =
        it.kind === 'video' ||
        /\\.mp4($|\\?)|video\\//i.test(it.src) ||
        (it.contentType && String(it.contentType).startsWith('video'));
      const label = it.modelName
        ? \`<figcaption class="cap">\${escAttr(it.modelName)}\${it.local ? ' · local' : ''}</figcaption>\`
        : it.local
          ? '<figcaption class="cap">local cache</figcaption>'
          : '<figcaption class="cap">upstream</figcaption>';
      if (isVid) {
        return \`<figure class="shot" data-i="\${idx}">
  <video controls playsinline src="\${escAttr(it.src)}" style="max-width:100%;border-radius:8px"></video>
  \${label}
</figure>\`;
      }
      return \`<figure class="shot" data-i="\${idx}">
  <img alt="result \${idx + 1}" src="\${escAttr(it.src)}" loading="lazy"
    onerror="this.classList.add('broken');this.alt='載入失敗';" />
  \${label}
</figure>\`;
    })
    .join('');
}

if ($('btnUseLastImage')) {
  $('btnUseLastImage').onclick = () => {
    if (!lastLocalMediaPath) {
      $('videoMsg').textContent = '尚無上次 /media 圖片，請先 Generate Image';
      $('videoMsg').className = 'msg warn';
      return;
    }
    if ($('videoImage')) $('videoImage').value = lastLocalMediaPath;
    $('videoMsg').textContent = '已填入 ' + lastLocalMediaPath;
    $('videoMsg').className = 'msg ok';
  };
}

if ($('btnVideoCurl')) {
  $('btnVideoCurl').onclick = async () => {
    const body = buildVideoBody();
    const key = $('apiKey').value.trim() || 'YOUR_API_KEY';
    const origin = location.origin;
    const curl = \`curl -sS \${origin}/v1/videos \\\\
  -H "Authorization: Bearer \${key}" \\\\
  -H "Content-Type: application/json" \\\\
  -d '\${JSON.stringify(body)}'\`;
    try {
      await navigator.clipboard.writeText(curl);
      $('videoMsg').textContent = 'Video cURL 已複製';
      $('videoMsg').className = 'msg ok';
    } catch {
      $('videoMsg').textContent = curl;
      $('videoMsg').className = 'msg';
    }
  };
}

if ($('btnVideo')) {
  $('btnVideo').onclick = async () => {
    const body = buildVideoBody();
    if (!body.image && !body.prompt) {
      $('videoMsg').textContent = '請填 image prompt 或來源圖';
      $('videoMsg').className = 'msg bad';
      return;
    }
    const cookieOn = ($('cookiePill')?.textContent || '').includes('ON');
    if (!cookieOn) {
      $('videoMsg').textContent = '影片需要 BONANZA_COOKIE（cookie ON）';
      $('videoMsg').className = 'msg bad';
      return;
    }
    $('btnVideo').disabled = true;
    $('videoMsg').textContent =
      '影片生成中（Free 佇列常 10–20+ 分鐘，請勿關閉頁面）…';
    $('videoMsg').className = 'msg warn';
    $('preview').className = 'preview empty';
    $('preview').textContent = '等待 animate…';
    $('rawOut').textContent = '';
    const t0 = Date.now();
    try {
      const res = await fetch('/v1/videos', {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify(body),
      });
      const data = await res.json();
      const ms = Date.now() - t0;
      const rawView = JSON.parse(
        JSON.stringify(data, (k, v) => {
          if (
            typeof v === 'string' &&
            v.length > 400 &&
            (k === 'b64_json' || k === 'dataUrl' || k === 'imageDataUrl' || v.startsWith('data:'))
          ) {
            return \`[omitted len=\${v.length}]\`;
          }
          return v;
        })
      );
      $('rawOut').textContent = JSON.stringify(rawView, null, 2);
      const items = collectVideoItems(data);
      if (items.length) {
        renderPreviewMixed(items);
        const mat = data?.bonanza?.materialize;
        const modelName =
          data?.bonanza?.videos?.[0]?.modelName || data?.data?.[0]?.modelName || data?.model || '';
        $('videoMsg').textContent =
          \`完成 \${res.status} · \${Math.round(ms / 1000)}s · \${items.length} clip\` +
          (modelName ? ' · ' + modelName : '') +
          (mat ? \` · media \${mat.ok || 0}/\${mat.attempted || 0}\` : '');
        $('videoMsg').className = 'msg ok';
      } else {
        $('preview').className = 'preview empty';
        $('preview').textContent = data?.error?.code || data?.bonanza?.status || '無影片';
        let msg =
          res.status === 401 || data?.error?.code === 'invalid_api_key'
            ? authErrorMessage(res.status, data)
            : data?.error?.message || data?.bonanza?.note || \`HTTP \${res.status}\`;
        if (res.status === 504 || data?.error?.code === 'video_timeout') {
          msg += ' — 可加大 VIDEO_TIMEOUT_MS';
        }
        $('videoMsg').textContent = \`\${msg} · \${Math.round(ms / 1000)}s\`;
        $('videoMsg').className = 'msg ' + (res.status === 504 ? 'warn' : 'bad');
      }
    } catch (e) {
      $('videoMsg').textContent = String(e.message || e);
      $('videoMsg').className = 'msg bad';
      $('preview').className = 'preview empty';
      $('preview').textContent = '錯誤';
    } finally {
      $('btnVideo').disabled = false;
    }
  };
}
`;
  const idx = t.lastIndexOf('setInterval(refreshHealth');
  if (idx > 0) t = t.slice(0, idx) + videoJs + '\n' + t.slice(idx);
  else t += videoJs;
}

fs.writeFileSync(p, t);
console.log('app.js patched', t.length);
