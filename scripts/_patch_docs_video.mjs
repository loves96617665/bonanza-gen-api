import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// MODELS_AND_PARAMS.md — update gateway video section
{
  const p = path.join(root, 'docs', 'MODELS_AND_PARAMS.md');
  let t = fs.readFileSync(p, 'utf8');
  t = t.replace(
    /├─ 影片：WS type:animate   \(上游有；閘道未暴露，需登入\)/,
    '├─ 影片：WS type:animate   (閘道已暴露 POST /v1/videos，需登入)'
  );
  t = t.replace(
    /\| `bonanza` \| `normal` \| 別名 \|/,
    `| \`bonanza\` | \`normal\` | 別名 |
| \`bonanza-video\` | \`video\` (I2V) | Image-to-Video clip |
| \`bonanza-clip\` | \`video\` | 別名 → bonanza-video |`
  );

  // Replace section 3.6 and section 4/5 gateway status
  const sec36 = `### 3.6 閘道現況（已實作）

\`bonanza-gen-api\` **已代理**圖像 generate 與影片 animate。

| 端點 | 說明 |
|------|------|
| \`POST /v1/videos\` | 主端點（別名 \`/api/videos\` \`/api/animate\` \`/v1/videos/generations\`） |
| 需 \`BONANZA_COOKIE\` | 否則 401 \`cookie_required\` |
| 本機長超時 | \`VIDEO_TIMEOUT_MS\` 預設 **1500000**（~25 分）；Vercel 不適合 Free 佇列 |
| 結果 | \`data[].url\` → 本機 \`/media/:id\`（mp4） |

**Body 範例（先出圖再 clip）：**

\`\`\`json
{
  "prompt": "a red apple on white table, photorealistic",
  "clip_prompt": "things are heating up",
  "model": "bonanza-video",
  "aspectRatio": "1:1",
  "qualityPreset": "draft",
  "timeout_ms": 1500000
}
\`\`\`

**Body 範例（既有圖 I2V）：**

\`\`\`json
{
  "image": "/media/<id>",
  "prompt": "things are heating up",
  "model": "bonanza-video",
  "aspectRatio": "1:1"
}
\`\`\`

\`image\` 可為 data URL、\`/media/:id\`、https URL。無 \`duration\` / 影片 model 客戶欄位（伺服器固定 LTX 2-3）。

---
`;

  t = t.replace(/### 3\.6 閘道現況[\s\S]*?(?=\n---\n\n## 4\.)/, sec36);

  const sec4 = `## 4. 閘道 API 對照

| Method | Path | Auth | 說明 |
|--------|------|------|------|
| GET | \`/health\` · \`/api/health\` | 否 | \`cookieConfigured\`、\`timeoutMs\`、\`videoTimeoutMs\`、features |
| GET | \`/v1/models\` | 否 | 圖像 + 影片邏輯模型與 params 說明 |
| POST | \`/v1/images/generations\` | API Key | OpenAI 相容出圖 |
| POST | \`/api/generate\` | API Key | 同上 |
| POST | \`/v1/videos\` | API Key + Cookie | I2V / generate-then-animate |
| POST | \`/api/videos\` · \`/api/animate\` | 同上 | 別名 |
| GET | \`/media/:id\` | 否 | 本機 materialize 的圖／mp4 |
| GET/POST/DELETE | \`/api/cookie-config\` | API Key · 僅本機 | 永久 cookie |

### 4.1 圖片支援參數

| 欄位 | 說明 |
|------|------|
| \`prompt\` | 必填 |
| \`model\` | \`bonanza-normal\` \| \`bonanza-draft\` \| \`bonanza\` |
| \`qualityPreset\` / \`quality\` | \`normal\` \| \`draft\` |
| \`aspectRatio\` / \`size\` | \`1:1\` \`2:3\` \`3:2\` \`9:16\` \`16:9\` 或 \`1024x1024\` |
| \`parallel\` / \`n\` | 1–8 多 session |
| \`response_format\` | \`url\`（預設，走 /media）\| \`b64_json\` |
| \`timeout_ms\` | 本機可加長 |

### 4.2 影片支援參數

| 欄位 | 說明 |
|------|------|
| \`image\` | data URL / \`/media/id\` / https（有則純 I2V） |
| \`prompt\` | 無 image 時＝T2I prompt；有 image 時＝clip prompt |
| \`clip_prompt\` | 明確動態句（預設 \`things are heating up\`） |
| \`image_prompt\` | 明確 T2I prompt（可與 clip_prompt 並用） |
| \`model\` | \`bonanza-video\` \| \`bonanza-clip\` |
| \`qualityPreset\` | 僅影響來源圖 \`draft\`/\`normal\` |
| \`aspectRatio\` | 同圖像 |
| \`negativePrompt\` | 可選透傳 |
| \`timeout_ms\` | 影片等待；預設 \`VIDEO_TIMEOUT_MS\` |
| ~~duration / fps / video model~~ | **不支援**（伺服器固定） |

**圖像 Body 範例：**

\`\`\`json
{
  "prompt": "a red apple on white table, photorealistic",
  "model": "bonanza-draft",
  "aspectRatio": "1:1",
  "parallel": 1,
  "response_format": "url",
  "timeout_ms": 180000
}
\`\`\`

---
`;

  t = t.replace(/## 4\. 閘道 API 對照[\s\S]*?(?=\n---\n\n## 5\.)/, sec4);

  t = t.replace(
    /\| \*\*閘道\*\* \| 圖像已通；影片協議已逆向，\*\*尚未\*\*做成 gateway 端點 \|/,
    '| **閘道** | 圖像 + 影片（`/v1/videos`）已通；需 cookie；影片建議本機長超時 |'
  );
  t = t.replace(
    /\| \[`lib\/bonanza\.js`\]\(\.\.\/lib\/bonanza\.js\) \| WS generate 客戶端 \|/,
    '| [`lib/bonanza.js`](../lib/bonanza.js) | WS generate + animate 客戶端 |'
  );

  // header date note
  if (!t.includes('閘道影片端點已上線')) {
    t = t.replace(
      '**更新：** 2026-07-29（UTC+8）',
      '**更新：** 2026-07-29（UTC+8）· 閘道影片端點已上線'
    );
  }

  fs.writeFileSync(p, t);
  console.log('patched MODELS_AND_PARAMS.md');
}

// docs.html
{
  const p = path.join(root, 'public', 'docs.html');
  let t = fs.readFileSync(p, 'utf8');
  if (!t.includes('/v1/videos')) {
    const videoSection = `
    <h2>POST /v1/videos</h2>
    <p>別名：<code>POST /api/videos</code> · <code>POST /api/animate</code> · <code>/v1/videos/generations</code></p>
    <p>Image-to-Video clip（WS <code>type:animate</code>）。<strong>需要</strong> <code>BONANZA_COOKIE</code>。Free ~4s；佇列常 10–20+ 分 → <strong>請用本機</strong> <code>npm start</code>（非 Vercel 60s）。</p>
    <pre>curl -sS http://127.0.0.1:8790/v1/videos \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "prompt": "a red apple on a white table, photorealistic",
    "clip_prompt": "things are heating up",
    "model": "bonanza-video",
    "aspectRatio": "1:1",
    "qualityPreset": "draft"
  }'</pre>
    <h3>影片 Body 參數</h3>
    <table>
      <tr><th>欄位</th><th>說明</th></tr>
      <tr><td>image</td><td>可選。data URL / /media/id / https。有則純 I2V</td></tr>
      <tr><td>prompt</td><td>無 image＝T2I 來源 prompt；有 image＝clip 動態句</td></tr>
      <tr><td>clip_prompt</td><td>明確動態句（預設 things are heating up）</td></tr>
      <tr><td>image_prompt</td><td>明確 T2I prompt</td></tr>
      <tr><td>model</td><td>bonanza-video | bonanza-clip</td></tr>
      <tr><td>qualityPreset</td><td>draft | normal（僅來源圖）</td></tr>
      <tr><td>aspectRatio</td><td>同圖像</td></tr>
      <tr><td>timeout_ms</td><td>預設 VIDEO_TIMEOUT_MS（~25min）</td></tr>
      <tr><td>duration / video model</td><td><strong>不支援</strong>（伺服器固定 LTX）</td></tr>
    </table>
    <h3>成功回應（摘要）</h3>
    <pre>{
  "created": 1710000000,
  "data": [{ "url": "/media/....", "content_type": "video/mp4" }],
  "model": "bonanza-video",
  "bonanza": { "ok": true, "modality": "video", "videos": [...] }
}</pre>
`;
    t = t.replace('<h2>其他端點</h2>', videoSection + '\n    <h2>其他端點</h2>');
    t = t.replace(
      '<tr><td>model</td><td>bonanza-normal | bonanza-draft | bonanza</td></tr>',
      '<tr><td>model</td><td>bonanza-normal | bonanza-draft | bonanza</td></tr>\n      <tr><td>response_format</td><td>url（預設，/media）| b64_json</td></tr>'
    );
    t = t.replace(
      '<tr><td>GET</td><td>/v1/models</td><td>模型列表</td></tr>\n      <tr><td>GET</td><td>/api/auth-check</td><td>驗證 API Key</td></tr>',
      `<tr><td>GET</td><td>/v1/models</td><td>圖像+影片模型與 params</td></tr>
      <tr><td>GET</td><td>/api/auth-check</td><td>驗證 API Key</td></tr>
      <tr><td>POST</td><td>/v1/videos</td><td>I2V clip（需 cookie）</td></tr>
      <tr><td>GET</td><td>/media/:id</td><td>本機圖／mp4 快取</td></tr>`
    );
    t = t.replace(
      '<tr><td>GENERATE_TIMEOUT_MS</td><td>預設 180000；Vercel 自動 cap ~55s</td></tr>',
      `<tr><td>GENERATE_TIMEOUT_MS</td><td>預設 180000；Vercel 自動 cap ~55s</td></tr>
      <tr><td>VIDEO_TIMEOUT_MS</td><td>預設 1500000（~25min）；影片 Free 佇列用</td></tr>`
    );
    t = t.replace(
      'OpenAI-compatible image generations gateway with API Key auth.',
      'OpenAI-compatible image + video (I2V) gateway with API Key auth.'
    );
  }
  fs.writeFileSync(p, t);
  console.log('patched docs.html');
}

console.log('docs ok');
