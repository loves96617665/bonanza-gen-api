# BonanzaGen 永久登入 + 圖片／影片模型與參數彙整

**更新：** 2026-07-29（UTC+8）· 閘道影片端點已上線  
**Gateway：** `bonanza-gen-api` @ `http://127.0.0.1:8790`  
**逆向來源：** `bonanzagen_api_analysis/reports/*`

---

## 0. 永久登入狀態（本機）

| 項目 | 狀態 |
|------|------|
| `.env` `BONANZA_COOKIE` | ✅ 已寫入（`session_token`） |
| health `cookieConfigured` | ✅ **true**（cookie ON） |
| 上游 `get-session` | ✅ `kines966176@gmail.com` |
| 重啟後是否保留 | ✅ 是（讀 `.env`；UI 儲存亦寫入 `.env`） |
| Vercel | 需在 Dashboard 設 `BONANZA_COOKIE`（本機 cookie-config API 在 Vercel 會拒寫） |

### 永久登入機制

```text
Application 複製 session_token
        ↓
POST /api/cookie-config  或  UI「從 Cookie 登入」
        ↓
process.env.BONANZA_COOKIE  （立即生效，免重啟）
        +
.env  BONANZA_COOKIE=...    （重啟後仍在）
        ↓
WS 連線 headers.Cookie → 上游以登入身分排隊
```

- Cookie 名：`__Secure-better-auth.session_token`（必要）  
  可選：`__Secure-better-auth.session_data`
- 過期／登出後需重新貼 Value；**不要**把 token 貼到公開聊天。
- 文件：[`docs/BONANZA_COOKIE.md`](BONANZA_COOKIE.md)

---

## 1. 架構總覽

```text
Client  --API_KEY-->  bonanza-gen-api
                         │
                         ├─ 圖像：WS type:generate  (已實作)
                         ├─ 影片：WS type:animate   (已實作；需 BONANZA_COOKIE)
                         ├─ 上載：POST /api/media/upload → /media/:id
                         ├─ 再出：WS type:more      (上游有；閘道未暴露)
                         └─ 放大：WS type:upscale   (上游有；閘道未暴露)
                                      ↓
                         api.bonanzagen.com  +  imagen.completionshub.com
```

| 通道 | URL |
|------|-----|
| REST API | `https://api.bonanzagen.com` |
| 生成 WS | `wss://api.bonanzagen.com/api/generations/ws?sessionId=<uuid>` |
| 媒體 CDN | `https://imagen.completionshub.com` |
| 公開 models catalog | **無**（`/v1/models` 上游 404；閘道自建邏輯模型） |

---

## 2. 圖片（Image）— 模型與參數

### 2.1 客戶端可調（唯一「模型面」）

上游 **不讓選 checkpoint id**。使用者／閘道只選：

| 參數 | 允許值 | 預設 | 說明 |
|------|--------|------|------|
| `prompt` | 非空字串 | — | 必填 |
| `qualityPreset` | `normal` \| `draft` | `normal` | 品質／速度檔 |
| `aspectRatio` | `1:1` `2:3` `3:2` `9:16` `16:9` | UI 常 `2:3`；閘道常 `1:1` | 決定輸出比例 |
| `requestId` | uuid | 客戶端 | 追蹤 |
| `sessionId` | uuid | query | WS 連線 |

**非法 preset**（如 `ultra`）→ 錯誤：`qualityPreset must be a configured preset name.`  
**缺 qualityPreset** → 伺服器預設 `normal`。

### 2.2 閘道邏輯模型（OpenAI 形狀）

| Gateway model id | 對應 qualityPreset | 說明 |
|------------------|-------------------|------|
| `bonanza-normal` | `normal` | 預設品質 |
| `bonanza-draft` | `draft` | 較快／較小 |
| `bonanza` | `normal` | 別名 |
| `bonanza-video` | `video` (I2V) | Image-to-Video clip |
| `bonanza-clip` | `video` | 別名 → bonanza-video |

另支援：
- `n` / `max_images`：回傳張數上限（1–8，預設 **1**）。上游 Free 登入常一次給 **3** 候選，gateway 以 `n` 截取 `data[]`。
- `parallel`：多 session **併發**（非張數），提高撞上空閒 worker 機率。
- `size`（如 `1024x1024` → aspect）、`timeout_ms`。

### 2.3 WS 文生圖 payload

```json
{
  "type": "generate",
  "requestId": "<uuid>",
  "prompt": "…",
  "aspectRatio": "1:1",
  "qualityPreset": "normal"
}
```

### 2.4 伺服器推導解析度（觀測）

| quality × aspect | imageSize（觀測） |
|------------------|-------------------|
| normal × 1:1 | **1024×1024** |
| draft × 1:1 | **640×640**（完成樣本） |
| draft × 2:3 | **528×768** |

實際尺寸以 job 回傳 `imageSize` 為準；可能隨後端調整。

### 2.5 方案 tier（圖像張數／佇列）

`GET /v1/plans`：

| Tier | 推斷 | images/次 | candidates | queueLimit |
|------|------|-----------|------------|------------|
| 0 | 匿名下限 | 1 | 1 | — |
| 1 | Free 登入 | 3 | 3 | 2 |
| 2 | Plus | 8 | 8～10 | 5 |

登入 cookie 可提高優先權與每輪張數；匿名常長時間 `queued`。

### 2.6 完成後 metadata（伺服器寫入，客戶端不可選）

完成圖常見欄位：

| 欄位 | 意義 |
|------|------|
| `metadata.model` / `modelName` | 實際 checkpoint（會輪換） |
| `metadata.modelHash` | 權重 hash |
| `metadata.steps` | 步數 |
| `metadata.cfgScale` | CFG |
| `seed` | 種子 |
| `metadata.parameters` | SwarmUI 扁平參數袋（**upscale 必回傳**） |
| `metadata.width` / `height` | 像素 |
| `swarm_version` | 觀測 **0.9.8.1** |

**實測 draft 完成樣本（2026-07-28）：**

| 欄位 | 值 |
|------|-----|
| model | `Muse_By_Stable_Yogi_Krea2_-_v2-5_NVFP4_Turbo` |
| modelName | `…Turbo.safetensors` |
| steps | 6 |
| cfgScale | 1 |
| swarm | 0.9.8.1 |
| generationTime | ~5.5s |

其他時段 draft 曾見 `PornMaster_…Krea2…FP8` 等 → **後端輪換 turbo 權重**，不是穩定可選 model id。  
堆疊指向 **SwarmUI 圖像 worker**，非多模型超市。

### 2.7 相關模式（圖像周邊）

| type | 參數 | 閘道 |
|------|------|------|
| `more` | `jobId` | 未暴露 |
| `upscale` | `source` + 非空 `parameters` | 未暴露（需 Plus） |
| `interrupt` | `jobId` | 未暴露 |

---

## 3. 影片（Video / Clip）— 模型與參數

### 3.1 產品形態

| 項目 | 結論 |
|------|------|
| 形態 | **Image-to-Video Clip**，**不是**純 T2V |
| 通道 | 僅 WS `type: "animate"` |
| REST 影片 API | **不存在**（404） |
| 可選影片 model id | **無** |
| 可選 duration / fps / motion | **無**（客戶端不送） |
| 匿名 | **禁止** → `Sign in to create clips.` |
| 上傳圖做 clip | **Plus** → `Upgrade to Plus to upload images.` |

### 3.2 客戶端 animate payload（完整）

```json
{
  "type": "animate",
  "requestId": "<uuid>",
  "source": {
    "jobId": "<來源 generate job>",
    "batchIndex": 0,
    "savedImageId": "<Collection id>"
  },
  "prompt": "<圖 prompt 或自訂或預設>",
  "negativePrompt": "<可選，透傳>",
  "imageDataUrl": "data:image/…;base64,…",
  "aspectRatio": "1:1|2:3|3:2|9:16|16:9",
  "imageSize": { "width": 1024, "height": 1024 }
}
```

### 3.3 客戶端「有／沒有」

| 有 | 沒有（伺服器／方案決定） |
|----|--------------------------|
| `imageDataUrl`（必填像素） | `model` / video checkpoint |
| `prompt` / `negativePrompt` | `duration` / `seconds` / frames |
| `aspectRatio` / `imageSize` | `fps` / motion / cfg / steps / seed |
| `source.*` 溯源 | `qualityPreset`（評分 clip 時字面 `"video"`） |

### 3.4 時長與方案（產品文案，非 WS 欄位）

| 功能 | Guest | Free | Plus |
|------|-------|------|------|
| Clip 時長 | No | **4 秒** | **6 秒** |
| 自訂 clip prompt | No | No | Yes |
| 上傳圖做 clip | No | No | Yes |
| 每圖 clips（Collection） | 0 | 5 | Unlimited |
| 圖像 upscale | No | No | Yes |

預設動態句（空白時）：**`things are heating up`**

### 3.5 結果形狀

- `job.mode === "animate"`
- 結果在 **`job.videos[]`**（不是 `images`）
- 狀態：`queued` → `generating` → `complete|failed|interrupted`
- **影片 checkpoint 名稱**：先前匿名無法建立 animate job → **未觀測**；需登入跑通後看 `videos[].metadata`（若有）

### 3.6 閘道現況（已實作）

`bonanza-gen-api` 已代理圖像 **generate** 與影片 **animate**。

| 閘道欄位 | 對應上游 | 說明 |
|----------|----------|------|
| `image` | `imageDataUrl` | data URL、`/media/:id`、https |
| `clip_prompt` / `prompt` | `prompt` | 動態句；預設 `things are heating up` |
| `negative_prompt` | `negativePrompt` | 可選透傳 |
| `imageSize` / `width`+`height` | `imageSize` | 可選 |
| `jobId` / `batchIndex` | `source.jobId` / `batchIndex` | generate 溯源；上載圖常無真實 jobId |
| `isUploaded` | `source.isUploaded` | 上載來源標記；Free 常拒純上載 I2V |
| `timeout_ms` | — | 本機等待；預設 `VIDEO_TIMEOUT_MS` |
| `withSavedImageId` | `source.savedImageId` | 預設 true（閘道自產 uuid） |
| `segments` / `clip_count` | — | **1–4** 段依序 animate（同來源圖）；預設 1 |
| `seconds` / `duration` | — | **workaround**：`ceil(seconds/4)` → segments（Free ~4s/段，上限 4）。**非**上游真 duration |
| `stitch` | — | 預設 true；系統有 `ffmpeg` 時 concat 成單一 mp4，否則回多段 `/media` |

**上游不支援（勿假裝單一 clip duration）：** 真 `duration` / `fps` / 影片 model id。  
**閘道 workaround：** `segments` / `seconds` = 多段序列 + 可選 ffmpeg 拼接（每段仍吃一次佇列／額度）。

### 3.7 圖片上載（本機 media）

```http
POST /api/media/upload
Authorization: Bearer <API_KEY>
Content-Type: application/json

{ "image": "data:image/png;base64,…", "filename": "a.png" }
```

回傳 `{ id, path: "/media/…", bytes, contentType, isUploaded: true }`。  
UI：控制台「圖片上載」→ 可「填入影片來源」並勾 `isUploaded`。  
**建議：** Free 優先用 Generate 產出的 `/media`（含 `jobId`）；純上載 I2V 多需 Plus。

---

## 4. 閘道 API 對照

| Method | Path | Auth | 說明 |
|--------|------|------|------|
| GET | `/health` · `/api/health` | 否 | 含 `cookieConfigured`、limits |
| GET | `/v1/models` | 否 | 含 image/video params catalog |
| POST | `/v1/images/generations` | API Key | OpenAI 相容出圖；`n` 截取張數 |
| POST | `/api/generate` | API Key | 同上 |
| POST | `/v1/videos` · `/api/videos` · `/api/animate` | API Key | I2V clip |
| POST | `/api/media/upload` | API Key | base64 → `/media/:id` |
| GET | `/media/:id` | 否 | 二進位 |
| GET | `/media/:id?meta=1` | API Key | 僅 meta（jobId 等） |
| GET/POST/DELETE | `/api/cookie-config` | API Key · 僅本機 | 永久 cookie |

**圖像 Body 範例：**

```json
{
  "prompt": "a red apple on white table, photorealistic",
  "model": "bonanza-draft",
  "aspectRatio": "1:1",
  "n": 1,
  "parallel": 1,
  "timeout_ms": 180000
}
```

**影片 Body 範例（I2V + 擴充參數）：**

```json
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
```

控制台：生成中顯示 **等待 Xs**（`genWait` / `videoWait`）。

---

## 5. 一句話結論

| 領域 | 結論 |
|------|------|
| **永久登入** | `BONANZA_COOKIE` 已在 `.env` + 行程內生效；session 驗證為 `kines966176@gmail.com` |
| **圖片模型** | 使用者只選 **`normal`/`draft` + 比例**；`n`＝回傳上限、`parallel`＝併發；真實 checkpoint 由 worker 輪換 |
| **影片模型** | 單一 **I2V clip**；閘道暴露 negative / imageSize / source.* / timeout / **segments·seconds 多段拼接 workaround**；上游無 duration/fps |
| **上載** | `POST /api/media/upload` → `/media`；Free 常拒純上載 I2V |
| **閘道** | 圖像 + 影片 + 上載 + 等待時間 UI；影片建議本機長超時 |

---

## 6. 詳細報告索引

| 路徑 | 內容 |
|------|------|
| [`bonanzagen_api_analysis/reports/bonanzagen_api_逆向分析報告.md`](../../bonanzagen_api_analysis/reports/bonanzagen_api_逆向分析報告.md) | 總逆向（圖像協議為主） |
| [`bonanzagen_api_analysis/reports/bonanzagen_video_模型與參數分析.md`](../../bonanzagen_api_analysis/reports/bonanzagen_video_模型與參數分析.md) | 影片專題 |
| [`bonanzagen_api_analysis/output/video/video_models_params.json`](../../bonanzagen_api_analysis/output/video/video_models_params.json) | 影片結構化 JSON |
| [`lib/config.js`](../lib/config.js) | 閘道 MODELS / ASPECT / QUALITY |
| [`lib/bonanza.js`](../lib/bonanza.js) | WS generate + animate 客戶端 |
| [`docs/BONANZA_COOKIE.md`](BONANZA_COOKIE.md) | Cookie 永久存放 |
