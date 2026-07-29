import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function patchModelsDoc() {
  const p = path.join(root, 'docs', 'MODELS_AND_PARAMS.md');
  let s = fs.readFileSync(p, 'utf8');

  const archOld =
    '                         ├─ 圖像：WS type:generate  (已實作)\n' +
    '                         ├─ 再出：WS type:more      (上游有；閘道未暴露)\n' +
    '                         ├─ 放大：WS type:upscale   (上游有；閘道未暴露)\n' +
    '                         └─ 影片：WS type:animate   (上游有；閘道未暴露，需登入)';
  const archNew =
    '                         ├─ 圖像：WS type:generate  (已實作)\n' +
    '                         ├─ 影片：WS type:animate   (已實作；需 BONANZA_COOKIE)\n' +
    '                         ├─ 上載：POST /api/media/upload → /media/:id\n' +
    '                         ├─ 再出：WS type:more      (上游有；閘道未暴露)\n' +
    '                         └─ 放大：WS type:upscale   (上游有；閘道未暴露)';
  if (s.includes(archOld)) {
    s = s.replace(archOld, archNew);
    console.log('arch diagram patched');
  } else if (s.includes('POST /api/media/upload → /media/:id')) {
    console.log('arch already patched');
  } else {
    console.log('arch block not found');
  }

  const new36 = `### 3.6 閘道現況（已實作）

\`bonanza-gen-api\` 已代理圖像 **generate** 與影片 **animate**。

| 閘道欄位 | 對應上游 | 說明 |
|----------|----------|------|
| \`image\` | \`imageDataUrl\` | data URL、\`/media/:id\`、https |
| \`clip_prompt\` / \`prompt\` | \`prompt\` | 動態句；預設 \`things are heating up\` |
| \`negative_prompt\` | \`negativePrompt\` | 可選透傳 |
| \`imageSize\` / \`width\`+\`height\` | \`imageSize\` | 可選 |
| \`jobId\` / \`batchIndex\` | \`source.jobId\` / \`batchIndex\` | generate 溯源；上載圖常無真實 jobId |
| \`isUploaded\` | \`source.isUploaded\` | 上載來源標記；Free 常拒純上載 I2V |
| \`timeout_ms\` | — | 本機等待；預設 \`VIDEO_TIMEOUT_MS\` |
| \`withSavedImageId\` | \`source.savedImageId\` | 預設 true（閘道自產 uuid） |

**不支援（勿做假 API）：** \`duration\` / \`fps\` / 影片 model id。

### 3.7 圖片上載（本機 media）

\`\`\`http
POST /api/media/upload
Authorization: Bearer <API_KEY>
Content-Type: application/json

{ "image": "data:image/png;base64,…", "filename": "a.png" }
\`\`\`

回傳 \`{ id, path: "/media/…", bytes, contentType, isUploaded: true }\`。  
UI：控制台「圖片上載」→ 可「填入影片來源」並勾 \`isUploaded\`。  
**建議：** Free 優先用 Generate 產出的 \`/media\`（含 \`jobId\`）；純上載 I2V 多需 Plus。

---

## 4. 閘道 API 對照

| Method | Path | Auth | 說明 |
|--------|------|------|------|
| GET | \`/health\` · \`/api/health\` | 否 | 含 \`cookieConfigured\`、limits |
| GET | \`/v1/models\` | 否 | 含 image/video params catalog |
| POST | \`/v1/images/generations\` | API Key | OpenAI 相容出圖；\`n\` 截取張數 |
| POST | \`/api/generate\` | API Key | 同上 |
| POST | \`/v1/videos\` · \`/api/videos\` · \`/api/animate\` | API Key | I2V clip |
| POST | \`/api/media/upload\` | API Key | base64 → \`/media/:id\` |
| GET | \`/media/:id\` | 否 | 二進位 |
| GET | \`/media/:id?meta=1\` | API Key | 僅 meta（jobId 等） |
| GET/POST/DELETE | \`/api/cookie-config\` | API Key · 僅本機 | 永久 cookie |

**圖像 Body 範例：**

\`\`\`json
{
  "prompt": "a red apple on white table, photorealistic",
  "model": "bonanza-draft",
  "aspectRatio": "1:1",
  "n": 1,
  "parallel": 1,
  "timeout_ms": 180000
}
\`\`\`

**影片 Body 範例（I2V + 擴充參數）：**

\`\`\`json
{
  "image": "/media/xxxx",
  "clip_prompt": "things are heating up",
  "negative_prompt": "blurry, watermark",
  "model": "bonanza-video",
  "aspectRatio": "1:1",
  "imageSize": { "width": 640, "height": 640 },
  "jobId": "optional-from-generate",
  "batchIndex": 0,
  "isUploaded": false,
  "timeout_ms": 1500000
}
\`\`\`

控制台：生成中顯示 **等待 Xs**（\`genWait\` / \`videoWait\`）。

---

## 5. 一句話結論

| 領域 | 結論 |
|------|------|
| **永久登入** | \`BONANZA_COOKIE\` 已在 \`.env\` + 行程內生效；session 驗證為 \`kines966176@gmail.com\` |
| **圖片模型** | 使用者只選 **\`normal\`/\`draft\` + 比例**；\`n\`＝回傳上限、\`parallel\`＝併發；真實 checkpoint 由 worker 輪換 |
| **影片模型** | 單一 **I2V clip**；閘道暴露 negative / imageSize / source.* / timeout；無 duration/fps |
| **上載** | \`POST /api/media/upload\` → \`/media\`；Free 常拒純上載 I2V |
| **閘道** | 圖像 + 影片 + 上載 + 等待時間 UI；影片建議本機長超時 |`;

  const a = s.indexOf('### 3.6');
  const b = s.indexOf('## 6. 詳細報告索引');
  if (a >= 0 && b > a) {
    s = s.slice(0, a) + new36 + '\n\n---\n\n' + s.slice(b);
    console.log('MODELS 3.6-5 patched');
  } else {
    console.log('MODELS slice failed', a, b);
  }

  if (!s.includes('影片 + 上載 + 等待時間')) {
    s = s.replace(/\*\*更新：\*\*[^\n]+/, '**更新：** 2026-07-29（UTC+8）· 影片 + 上載 + 等待時間 + n 截取');
  }

  fs.writeFileSync(p, s);
}

function patchDocsHtml() {
  const p = path.join(root, 'public', 'docs.html');
  let s = fs.readFileSync(p, 'utf8');

  if (!s.includes('negative_prompt')) {
    s = s.replace(
      '<tr><td>image_prompt</td><td>明確 T2I prompt</td></tr>\n      <tr><td>model</td><td>bonanza-video | bonanza-clip</td></tr>',
      '<tr><td>image_prompt</td><td>明確 T2I prompt</td></tr>\n      <tr><td>negative_prompt</td><td>可選；轉 negativePrompt</td></tr>\n      <tr><td>model</td><td>bonanza-video | bonanza-clip</td></tr>'
    );
    s = s.replace(
      '<tr><td>aspectRatio</td><td>同圖像</td></tr>\n      <tr><td>timeout_ms</td><td>預設 VIDEO_TIMEOUT_MS（~25min）</td></tr>\n      <tr><td>duration / video model</td><td><strong>不支援</strong>（伺服器固定 LTX）</td></tr>',
      '<tr><td>aspectRatio</td><td>同圖像</td></tr>\n      <tr><td>imageSize / width+height</td><td>可選來源尺寸</td></tr>\n      <tr><td>jobId / batchIndex</td><td>source 溯源（generate 的 job）</td></tr>\n      <tr><td>isUploaded</td><td>上載圖標記；Free 常拒純上載 I2V</td></tr>\n      <tr><td>timeout_ms</td><td>預設 VIDEO_TIMEOUT_MS（~25min）</td></tr>\n      <tr><td>duration / fps / video model</td><td><strong>不支援</strong>（方案決定 4s/6s）</td></tr>'
    );
    console.log('docs.html video params expanded');
  } else {
    console.log('docs.html video params already expanded');
  }

  if (!s.includes('POST /api/media/upload')) {
    const insert =
      '    <h2>POST /api/media/upload</h2>\n' +
      '    <p>別名：<code>/media/upload</code> · <code>/v1/media/upload</code>。JSON base64／data URL → 本機 <code>/media/:id</code>（I2V 來源）。</p>\n' +
      '    <pre>curl -sS http://127.0.0.1:8790/api/media/upload \\\n' +
      '  -H "Authorization: Bearer YOUR_API_KEY" \\\n' +
      '  -H "Content-Type: application/json" \\\n' +
      '  -d \'{"image":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==","filename":"1x1.png"}\'</pre>\n' +
      '    <table>\n' +
      '      <tr><th>欄位</th><th>說明</th></tr>\n' +
      '      <tr><td>image / data / b64_json</td><td>必填。data URL 或 raw base64</td></tr>\n' +
      '      <tr><td>content_type</td><td>可選；可由 magic bytes 推斷</td></tr>\n' +
      '      <tr><td>filename / width / height / jobId</td><td>可選 meta</td></tr>\n' +
      '    </table>\n' +
      '    <p>回傳 <code>{ ok, id, path, bytes, contentType, isUploaded }</code>。控制台有「圖片上載」與生成中<strong>等待時間</strong>顯示。</p>\n\n';
    s = s.replace('    <h2>其他端點</h2>', insert + '    <h2>其他端點</h2>');
    s = s.replace(
      '<tr><td>GET</td><td>/api/auth-check</td><td>驗證 API Key</td></tr>\n    </table>',
      '<tr><td>GET</td><td>/api/auth-check</td><td>驗證 API Key</td></tr>\n' +
        '      <tr><td>GET</td><td>/media/:id</td><td>本機媒體二進位</td></tr>\n' +
        '      <tr><td>GET</td><td>/media/:id?meta=1</td><td>媒體 meta（需 API Key）</td></tr>\n' +
        '      <tr><td>POST</td><td>/api/media/upload</td><td>上載圖片到 /media</td></tr>\n' +
        '    </table>'
    );
    console.log('docs.html upload section added');
  } else {
    console.log('docs.html upload already present');
  }

  fs.writeFileSync(p, s);
}

function patchReadme() {
  const p = path.join(root, 'README.md');
  if (!fs.existsSync(p)) {
    console.log('README missing');
    return;
  }
  let s = fs.readFileSync(p, 'utf8');
  if (s.includes('/api/media/upload')) {
    console.log('README already mentions upload');
    return;
  }
  s +=
    '\n\n## 上載與影片擴充參數\n\n' +
    '- `POST /api/media/upload`：JSON base64／data URL → `/media/:id`\n' +
    '- 影片：`negative_prompt`、`imageSize`、`jobId`、`batchIndex`、`isUploaded`、`timeout_ms`\n' +
    '- UI：生成中顯示等待時間；圖片上載可填入 I2V 來源\n' +
    '- 詳見 `docs/MODELS_AND_PARAMS.md` 與 `/docs.html`\n';
  fs.writeFileSync(p, s);
  console.log('README append patched');
}

patchModelsDoc();
patchDocsHtml();
patchReadme();
console.log('done');
