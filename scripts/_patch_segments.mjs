/**
 * Patch handler, UI, docs for multi-segment video workaround.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rn = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const wn = (p, s) => {
  fs.writeFileSync(path.join(root, p), s);
  console.log('wrote', p, s.length);
};

function mustReplace(src, from, to, label) {
  if (!src.includes(from)) {
    // try LF-only normalized match by collapsing \r
    const srcN = src.replace(/\r\n/g, '\n');
    const fromN = from.replace(/\r\n/g, '\n');
    if (!srcN.includes(fromN)) {
      console.error('MISSING block:', label);
      console.error('--- looking for first 120 chars ---');
      console.error(JSON.stringify(from.slice(0, 120)));
      process.exit(1);
    }
    const outN = srcN.replace(fromN, to.replace(/\r\n/g, '\n'));
    // restore CRLF if original had it
    if (src.includes('\r\n')) return outN.replace(/\n/g, '\r\n');
    return outN;
  }
  return src.replace(from, to);
}

// ---- handler.js models catalog ----
{
  let s = rn('lib/handler.js');
  const oldVideoParams = `          withSavedImageId: 'bool; default true',
          note: 'No client duration/fps/model selection. Free 4s / Plus 6s server-side. Upload I2V often needs Plus.',
        },`;
  const newVideoParams = `          withSavedImageId: 'bool; default true',
          segments: '1-4 sequential clips on same source (duration workaround; default 1)',
          seconds: 'optional target seconds → ceil(seconds/4) segments (Free ~4s/clip; max 4)',
          duration: 'alias of seconds (NOT true upstream duration)',
          stitch: 'bool; default true — ffmpeg concat if available, else multi-clip response',
          note: 'Upstream has no duration/fps/model. Free ~4s / Plus ~6s per clip. segments/seconds = multi-clip workaround (N queues). Upload I2V often needs Plus. Install system ffmpeg to auto-stitch.',
        },`;
  s = mustReplace(s, oldVideoParams, newVideoParams, 'handler models video params');

  const oldErrParams = `            timeout_ms: 'default VIDEO_TIMEOUT_MS (~25min local)',
            generate_timeout_ms: 'T2I phase timeout',
          },`;
  const newErrParams = `            timeout_ms: 'default VIDEO_TIMEOUT_MS (~25min local)',
            generate_timeout_ms: 'T2I phase timeout',
            segments: '1-4 sequential clips (duration workaround)',
            seconds: 'target seconds → segments via Free~4s (max 4 clips)',
            stitch: 'default true; needs system ffmpeg to concat',
          },`;
  s = mustReplace(s, oldErrParams, newErrParams, 'handler error params');

  const oldCall = `  const result = await generateThenAnimate({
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
  });`;
  const newCall = `  const result = await generateThenAnimate({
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
  });`;
  s = mustReplace(s, oldCall, newCall, 'handler generateThenAnimate call');
  wn('lib/handler.js', s);
}

// ---- index.html ----
{
  let s = rn('public/index.html');
  const oldHint = `      <p class="hint">
        需 <code>BONANZA_COOKIE</code>。Free 約 4 秒 clip；佇列常 10–20+ 分鐘。
        可只填圖片 prompt（先出圖再 animate），或貼 <code>/media/…</code>／上載圖／data URL 直接 I2V。
        動態句預設 <code>things are heating up</code>（Plus 才建議自訂）。
        <strong>無</strong>客戶端 duration/fps/model 選擇（方案決定）。
      </p>`;
  const newHint = `      <p class="hint">
        需 <code>BONANZA_COOKIE</code>。Free 約 4 秒／段；佇列常 10–20+ 分鐘。
        可只填圖片 prompt（先出圖再 animate），或貼 <code>/media/…</code>／上載圖／data URL 直接 I2V。
        動態句預設 <code>things are heating up</code>（Plus 才建議自訂）。
        上游<strong>無</strong>真 duration/fps；可用「段數／目標秒數」多段依序 animate，有系統 <code>ffmpeg</code> 時自動拼接。
      </p>`;
  s = mustReplace(s, oldHint, newHint, 'index video hint');

  const oldRow = `      <div class="row-3">
        <label class="field">
          <span>source.jobId（可選）</span>
          <input id="videoJobId" type="text" placeholder="來自 generate 的 job_id" spellcheck="false" />
        </label>
        <label class="field">
          <span>batchIndex</span>
          <input id="videoBatchIndex" type="number" min="0" max="16" value="0" />
        </label>
        <label class="field check-field">
          <span>標記</span>
          <label class="check-inline"><input id="videoIsUploaded" type="checkbox" /> isUploaded（上載圖）</label>
        </label>
      </div>
      <div class="row">
        <button type="button" id="btnVideo" class="btn primary">Generate Video</button>`;
  const newRow = `      <div class="row-3">
        <label class="field">
          <span>source.jobId（可選）</span>
          <input id="videoJobId" type="text" placeholder="來自 generate 的 job_id" spellcheck="false" />
        </label>
        <label class="field">
          <span>batchIndex</span>
          <input id="videoBatchIndex" type="number" min="0" max="16" value="0" />
        </label>
        <label class="field check-field">
          <span>標記</span>
          <label class="check-inline"><input id="videoIsUploaded" type="checkbox" /> isUploaded（上載圖）</label>
        </label>
      </div>
      <div class="row-3">
        <label class="field">
          <span>段數 segments（多段拼接）</span>
          <select id="videoSegments">
            <option value="1" selected>1（~4s Free）</option>
            <option value="2">2（~8s）</option>
            <option value="3">3（~12s）</option>
            <option value="4">4（~16s max）</option>
          </select>
        </label>
        <label class="field">
          <span>目標秒數（可選，覆寫段數）</span>
          <input id="videoSeconds" type="number" min="1" max="16" step="1" placeholder="例 8 → 2 段" />
        </label>
        <label class="field check-field">
          <span>拼接</span>
          <label class="check-inline"><input id="videoStitch" type="checkbox" checked /> stitch（需 ffmpeg）</label>
        </label>
      </div>
      <p class="hint" style="margin-top:0">
        多段 = 同一來源圖連續跑 N 次 animate（各吃一次 Free 佇列）。非上游真 duration。無 ffmpeg 時回傳多段 <code>/media</code>。
      </p>
      <div class="row">
        <button type="button" id="btnVideo" class="btn primary">Generate Video</button>`;
  s = mustReplace(s, oldRow, newRow, 'index segments UI');
  wn('public/index.html', s);
}

// ---- app.js buildVideoBody ----
{
  let s = rn('public/app.js');
  const oldFn = `function buildVideoBody() {
  const image = ($('videoImage')?.value || '').trim();
  const imagePrompt =
    ($('videoImagePrompt')?.value || '').trim() || ($('prompt')?.value || '').trim();
  const clipPrompt = ($('videoClipPrompt')?.value || '').trim() || 'things are heating up';
  const negative = ($('videoNegative')?.value || '').trim();
  const w = Number($('videoWidth')?.value);
  const h = Number($('videoHeight')?.value);
  const timeoutMs = Number($('videoTimeoutMs')?.value);
  const jobId = ($('videoJobId')?.value || '').trim();
  const batchRaw = ($('videoBatchIndex')?.value || '').trim();
  const batchIndex = batchRaw === '' ? null : Number(batchRaw);
  const isUploaded = Boolean($('videoIsUploaded')?.checked);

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
  if (negative) body.negative_prompt = negative;
  if (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0) {
    body.imageSize = { width: Math.round(w), height: Math.round(h) };
    body.width = Math.round(w);
    body.height = Math.round(h);
  }
  if (Number.isFinite(timeoutMs) && timeoutMs >= 10000) {
    body.timeout_ms = Math.round(timeoutMs);
  }
  if (jobId) body.jobId = jobId;
  if (batchIndex != null && Number.isFinite(batchIndex) && batchIndex >= 0) {
    body.batchIndex = Math.round(batchIndex);
  }
  if (isUploaded) body.isUploaded = true;
  return body;
}`;
  const newFn = `function buildVideoBody() {
  const image = ($('videoImage')?.value || '').trim();
  const imagePrompt =
    ($('videoImagePrompt')?.value || '').trim() || ($('prompt')?.value || '').trim();
  const clipPrompt = ($('videoClipPrompt')?.value || '').trim() || 'things are heating up';
  const negative = ($('videoNegative')?.value || '').trim();
  const w = Number($('videoWidth')?.value);
  const h = Number($('videoHeight')?.value);
  const timeoutMs = Number($('videoTimeoutMs')?.value);
  const jobId = ($('videoJobId')?.value || '').trim();
  const batchRaw = ($('videoBatchIndex')?.value || '').trim();
  const batchIndex = batchRaw === '' ? null : Number(batchRaw);
  const isUploaded = Boolean($('videoIsUploaded')?.checked);
  const segments = Number($('videoSegments')?.value || 1);
  const secondsRaw = ($('videoSeconds')?.value || '').trim();
  const seconds = secondsRaw === '' ? null : Number(secondsRaw);
  const stitch = $('videoStitch') ? Boolean($('videoStitch').checked) : true;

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
  if (negative) body.negative_prompt = negative;
  if (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0) {
    body.imageSize = { width: Math.round(w), height: Math.round(h) };
    body.width = Math.round(w);
    body.height = Math.round(h);
  }
  if (Number.isFinite(timeoutMs) && timeoutMs >= 10000) {
    body.timeout_ms = Math.round(timeoutMs);
  }
  if (jobId) body.jobId = jobId;
  if (batchIndex != null && Number.isFinite(batchIndex) && batchIndex >= 0) {
    body.batchIndex = Math.round(batchIndex);
  }
  if (isUploaded) body.isUploaded = true;
  // Multi-segment duration workaround (not true upstream duration)
  if (Number.isFinite(seconds) && seconds > 0) {
    body.seconds = Math.round(seconds);
  } else if (Number.isFinite(segments) && segments >= 1) {
    body.segments = Math.min(4, Math.max(1, Math.round(segments)));
  }
  body.stitch = stitch;
  return body;
}`;
  s = mustReplace(s, oldFn, newFn, 'app buildVideoBody');

  // Improve waiting message when multi-segment
  if (s.includes("'影片生成中（Free 佇列常 10–20+ 分鐘，請勿關閉頁面）…'")) {
    s = s.replace(
      "'影片生成中（Free 佇列常 10–20+ 分鐘，請勿關閉頁面）…'",
      "(() => { const seg = Number(body.segments || (body.seconds ? Math.ceil(body.seconds/4) : 1)) || 1; return seg > 1 ? `多段影片生成中（${seg}× Free 佇列，可能 ${seg * 10}–${seg * 20}+ 分鐘）…` : '影片生成中（Free 佇列常 10–20+ 分鐘，請勿關閉頁面）…'; })()"
    );
    console.log('patched video wait message');
  }
  wn('public/app.js', s);
}

// ---- docs MODELS_AND_PARAMS.md ----
{
  let s = rn('docs/MODELS_AND_PARAMS.md');
  const old = `| \`withSavedImageId\` | \`source.savedImageId\` | 預設 true（閘道自產 uuid） |

**不支援（勿做假 API）：** \`duration\` / \`fps\` / 影片 model id。`;
  const neu = `| \`withSavedImageId\` | \`source.savedImageId\` | 預設 true（閘道自產 uuid） |
| \`segments\` / \`clip_count\` | — | **1–4** 段依序 animate（同來源圖）；預設 1 |
| \`seconds\` / \`duration\` | — | **workaround**：\`ceil(seconds/4)\` → segments（Free ~4s/段，上限 4）。**非**上游真 duration |
| \`stitch\` | — | 預設 true；系統有 \`ffmpeg\` 時 concat 成單一 mp4，否則回多段 \`/media\` |

**上游不支援（勿假裝單一 clip duration）：** 真 \`duration\` / \`fps\` / 影片 model id。  
**閘道 workaround：** \`segments\` / \`seconds\` = 多段序列 + 可選 ffmpeg 拼接（每段仍吃一次佇列／額度）。`;
  s = mustReplace(s, old, neu, 'MODELS table');

  // summary line near end if present
  if (s.includes('| **影片模型** | 單一 **I2V clip**；閘道暴露 negative / imageSize / source.* / timeout；無 duration/fps |')) {
    s = s.replace(
      '| **影片模型** | 單一 **I2V clip**；閘道暴露 negative / imageSize / source.* / timeout；無 duration/fps |',
      '| **影片模型** | 單一 **I2V clip**；閘道暴露 negative / imageSize / source.* / timeout / **segments·seconds 多段拼接 workaround**；上游無 duration/fps |'
    );
  }
  wn('docs/MODELS_AND_PARAMS.md', s);
}

// ---- public/docs.html ----
{
  let s = rn('public/docs.html');
  const oldRow = `      <tr><td>timeout_ms</td><td>預設 VIDEO_TIMEOUT_MS（~25min）</td></tr>
      <tr><td>duration / video model</td><td><strong>不支援</strong>（伺服器固定 LTX）</td></tr>
    </table>`;
  const newRow = `      <tr><td>timeout_ms</td><td>預設 VIDEO_TIMEOUT_MS（~25min）</td></tr>
      <tr><td>segments</td><td>1–4 段依序 animate（同圖；duration workaround）</td></tr>
      <tr><td>seconds / duration</td><td>目標秒數 → ceil(s/4) 段（Free~4s；max 4）。<strong>非</strong>上游真 duration</td></tr>
      <tr><td>stitch</td><td>預設 true；需系統 ffmpeg 才拼成單一 mp4</td></tr>
      <tr><td>video model / fps</td><td><strong>不支援</strong>（伺服器固定 LTX）</td></tr>
    </table>`;
  s = mustReplace(s, oldRow, newRow, 'docs.html video table');

  const oldP = `    <p>Image-to-Video clip（WS <code>type:animate</code>）。<strong>需要</strong> <code>BONANZA_COOKIE</code>。Free ~4s；佇列常 10–20+ 分 → <strong>請用本機</strong> <code>npm start</code>（非 Vercel 60s）。</p>`;
  const newP = `    <p>Image-to-Video clip（WS <code>type:animate</code>）。<strong>需要</strong> <code>BONANZA_COOKIE</code>。Free ~4s／段；佇列常 10–20+ 分 → <strong>請用本機</strong> <code>npm start</code>（非 Vercel 60s）。可用 <code>segments</code>/<code>seconds</code> 多段拼接（需 ffmpeg 才自動 concat）。</p>`;
  s = mustReplace(s, oldP, newP, 'docs.html video intro');
  wn('public/docs.html', s);
}

// ---- README brief note if video section exists ----
{
  let s = rn('README.md');
  if (s.includes('POST /v1/videos') && !s.includes('segments')) {
    // light touch: append near video mention if any
    const marker = 'Free clip';
    // skip if hard to find; optional
  }
  // Add a short bullet if Models section mentions video
  if (s.includes('bonanza-video') && !s.includes('segments/seconds')) {
    s = s.replace(
      /bonanza-video[^\n]*/,
      (m) => (m.includes('segments') ? m : m + '（支援 segments/seconds 多段拼接 workaround）')
    );
    wn('README.md', s);
  } else {
    console.log('README skip or already patched');
  }
}

console.log('OK _patch_segments');
