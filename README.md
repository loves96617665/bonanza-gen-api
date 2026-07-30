# Bonanza Gen API

專業 **BonanzaGen 圖像生成 API 閘道**：API Key 驗證、OpenAI 相容輸出、可部署 **Vercel 免費版**，並附本機長超時伺服器。

```
Client  --API_KEY-->  bonanza-gen-api  --WS-->  api.bonanzagen.com
                         |  REST JSON
                         +-- static console UI
```

## 功能

| 功能 | 說明 |
|------|------|
| API Key | `Authorization: Bearer` / `x-api-key` / `?api_key=` |
| 多 Key | `API_KEYS=key1,key2` |
| OpenAI 風格 | `POST /v1/images/generations` |
| 原生細節 | 回應內 `bonanza.*`（jobId、timeline、modelName…） |
| 模型 | `bonanza-normal` / `bonanza-draft` |
| 多線 | `parallel` 多 session 並行搶佇列 |
| Health | 上游 `/health` + `/v1/plans` |
| 控制台 | `/` 測試 UI、`/docs.html` 文件 |
| Vercel | Serverless `api/*`，Hobby `maxDuration=60` |
| 本機 | `server.mjs` 可設 180s+ 超時 |
| 多 Cookie 戶口 | 本機 Account Pool least-busy + queue_full 換戶 · [`docs/ACCOUNTS.md`](docs/ACCOUNTS.md) |

## 快速開始（本機）

```bat
cd /d "I:\新增資料夾 (3)\新增資料夾\bonanza-gen-api"
copy .env.example .env
:: 編輯 .env 設定 API_KEY=dev-secret

set API_KEY=dev-secret
npm start
```

開啟 http://127.0.0.1:8790

### 呼叫範例

```bat
curl -sS http://127.0.0.1:8790/health

curl -sS http://127.0.0.1:8790/v1/models

curl -sS http://127.0.0.1:8790/v1/images/generations ^
  -H "Authorization: Bearer dev-secret" ^
  -H "Content-Type: application/json" ^
  -d "{\"prompt\":\"a red apple on white table, photorealistic\",\"model\":\"bonanza-draft\",\"aspectRatio\":\"1:1\"}"
```

### 多線

```json
{
  "prompt": "minimal line cat",
  "model": "bonanza-draft",
  "aspectRatio": "2:3",
  "parallel": 4
}
```

## 部署 Vercel 免費版

### 1. 安裝 CLI 並登入

```bat
npm i -g vercel
vercel login
```

### 2. 部署

```bat
cd /d "I:\新增資料夾 (3)\新增資料夾\bonanza-gen-api"
vercel
```

依提示連結專案。首次可選：

- Framework Preset: **Other**
- Root Directory: `.`
- Build Command: （空白）
- Output Directory: `public`

### 3. 環境變數（必做）

Vercel Dashboard → Project → **Settings → Environment Variables**：

| Name | Value | 環境 |
|------|-------|------|
| `API_KEY` | 長隨機字串 | Production / Preview |
| `GENERATE_TIMEOUT_MS` | `55000`（可選） | Production |
| `BONANZA_COOKIE` | （可選）登入 cookie | Production |
| `CORS_ORIGIN` | `*` 或你的前端網域 | Production |

或 CLI：

```bat
vercel env add API_KEY
vercel --prod
```

### 4. 驗證

```bat
curl https://YOUR_PROJECT.vercel.app/health
curl https://YOUR_PROJECT.vercel.app/api/auth-check -H "Authorization: Bearer YOUR_KEY"
```

### Vercel 限制（重要）

| 項目 | Hobby 免費 |
|------|------------|
| Serverless 時長 | **最多 ~60 秒**（本專案 `maxDuration: 60`） |
| 匿名 Bonanza | 常 **queued > 60s** → 回 **504 queued_timeout** |
| 建議 | 本機長跑；或設定 `BONANZA_COOKIE`；或 `parallel` 提高命中率 |

正式長任務請用：

```bat
set API_KEY=...
set GENERATE_TIMEOUT_MS=300000
npm start
```

## API 一覽

| Method | Path | Auth | 說明 |
|--------|------|------|------|
| GET | `/health` | 否 | 服務與上游狀態 |
| GET | `/v1/models` · `/api/models` | 否 | 模型列表 |
| GET | `/api/auth-check` | 是 | 驗證 Key |
| POST | `/v1/images/generations` | 是 | 生成（OpenAI 相容） |
| POST | `/api/generate` | 是 | 同上 |

### 請求 Body

```json
{
  "prompt": "string (required)",
  "model": "bonanza-normal | bonanza-draft | bonanza",
  "qualityPreset": "normal | draft",
  "aspectRatio": "1:1 | 2:3 | 3:2 | 9:16 | 16:9",
  "size": "1024x1024",
  "n": 1,
  "parallel": 1,
  "timeout_ms": 120000
}
```

- `n`：回傳張數上限（預設 1；上游可能一次給多張候選）
- `parallel`：併發 generate session（非張數）

### 回應

- **200**：`data[].url` 有圖；`bonanza.ok=true`；`bonanza.upstreamImageCount` 為上游候選數
- **401**：API Key 無效
- **504**：上游仍 `queued`（`error.code=queued_timeout`）
- **502**：上游 failed / 連線錯誤

完整欄位見 [`public/docs.html`](public/docs.html)。

## 專案結構

```
bonanza-gen-api/
  api/           # Vercel Serverless
    generate.js
    health.js
    models.js
    auth-check.js
  lib/           # 共用核心
    auth.js
    bonanza.js   # WS 客戶端 + 多線
    config.js
    handler.js
    http.js
  public/        # 靜態 UI + docs
  server.mjs     # 本機長超時
  vercel.json
  package.json
  .env.example
```

## 環境變數

見 [`.env.example`](.env.example)。

| 變數 | 預設 | 說明 |
|------|------|------|
| `API_KEY` / `API_KEYS` | — | 閘道金鑰 |
| `PORT` | `8790` | 本機埠 |
| `GENERATE_TIMEOUT_MS` | `180000` | 本機等待；Vercel 自動 cap ~55s |
| `BONANZA_COOKIE` | — | 登入後優先權（**永久寫入 `.env`**） |
| `BONANZA_WS` | 官方 WS | 可覆寫 |
| `CORS_ORIGIN` | `*` | CORS |

## BONANZA_COOKIE（Console → 永久 .env）

完整步驟：[docs/BONANZA_COOKIE.md](docs/BONANZA_COOKIE.md)

1. 瀏覽器登入 https://www.bonanzagen.com
2. F12 Console 貼上 [`scripts/console_export_cookie.js`](scripts/console_export_cookie.js)
3. 若 HttpOnly 讀不到：Application → Cookies 複製 `__Secure-better-auth.session_token`（+ `session_data`）
4. 寫入 **`.env`**（永久、已 gitignore）：

```env
BONANZA_COOKIE=__Secure-better-auth.session_token=...; __Secure-better-auth.session_data=...
```

5. 重啟 `npm start`

## 與逆向結論的關係

- 上游生成通道為 **WebSocket only**
- 使用者「模型」= `qualityPreset`（normal/draft）
- 匿名 **可入列**，但忙碌時可能長時間不 dequeue
- 本閘道把協議包成穩定 REST + API Key，方便產品整合

## License

Private / 自用研究閘道。請遵守 BonanzaGen 服務條款；勿濫用。


## 上載與影片擴充參數

- `POST /api/media/upload`：JSON base64／data URL → `/media/:id`
- 影片：`negative_prompt`、`imageSize`、`jobId`、`batchIndex`、`isUploaded`、`timeout_ms`
- UI：生成中顯示等待時間；圖片上載可填入 I2V 來源
- 詳見 `docs/MODELS_AND_PARAMS.md` 與 `/docs.html`
