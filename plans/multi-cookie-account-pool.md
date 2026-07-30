# 方案 A：多 Cookie 戶口 Account Pool（首版）

> 目標：本機閘道同時持有多個 BonanzaGen 登入 Cookie，**least-busy 自動分流**，遇 **queue_full 換戶重試**。  
> 範圍：**本機 Node server**（`npm start`）。Vercel Hobby 仍以單一 env cookie 為輔，不作為多戶主戰場。  
> 狀態：架構規格（待核准後實作）

---

## 1. 現況與痛點

| 現況 | 限制 |
|------|------|
| 單一 `BONANZA_COOKIE`（`.env` + `process.env`） | 一戶 Free `queueLimit` 約 1–2，易 `queue_full` |
| [`generateOnce`](lib/bonanza.js) / [`animateOnce`](lib/bonanza.js) 讀 `cfg.bonanzaCookie` | 無法 per-request 換戶 |
| [`handleCookieConfig`](lib/handler.js) 覆寫單一 cookie | 加第二戶會蓋掉第一戶 |
| `parallel` 多開 WS | **同一 cookie** 仍共享上游佇列，加速有限 |
| 多段 `segments` | 同一戶連續佔 N 個名額，更容易塞滿 |

**要解決的：** 多帳號 = 多份獨立上游佇列；閘道負責選戶、佔用計數、失敗換戶。

---

## 2. 設計原則

1. **向後相容**：未建 pool 時行為 = 今日單 `BONANZA_COOKIE`。
2. **Cookie 不進 response body 明文**；API/UI 只回 `id` / `label` / `meta`（names、hasSessionToken、length）。
3. **選路在閘道內**，上游 WS 仍一次一 cookie（Bonanza 協定不變）。
4. **本機 JSON 持久化**（`data/accounts.json`），不強制改 `.env` 多行（可選同步 primary）。
5. **queue_full 可重試換戶**；auth/cookie 失效標記 cooldown，不盲重試同一戶。
6. **首版不做**：跨戶 parallel 扇出、segments 每段強制換戶、加密 at-rest、Vercel 多戶 KV。

---

## 3. 架構總覽

```mermaid
flowchart TB
  Client[Client UI or API]
  Handler[handler generate or video]
  Pool[AccountPool]
  Store[data/accounts.json]
  Gen[generateOnce / animateOnce]
  Up[BonanzaGen WS]

  Client --> Handler
  Handler --> Pool
  Pool --> Store
  Handler -->|"withAccount lease"| Gen
  Gen -->|"Cookie header"| Up
  Up -->|"complete / queue_full / error"| Gen
  Gen -->|"release + mark outcome"| Pool
  Pool -->|"on queue_full try next"| Handler
```

**Lease 生命週期**

```mermaid
sequenceDiagram
  participant H as Handler
  participant P as AccountPool
  participant B as bonanza.js
  participant U as Upstream

  H->>P: acquire leastBusy enabled
  P-->>H: account id cookie inflight++
  H->>B: generateOnce config with cookie override
  B->>U: WS Cookie
  alt ok
    U-->>B: complete
    B-->>H: ok
    H->>P: release success
  else queue_full
    U-->>B: queue is full
    B-->>H: failed queue_full
    H->>P: release queue_full cooldown optional
    H->>P: acquire exclude failed ids
    Note over H,P: retry up to maxAccountRetries
  else auth or other hard fail
    H->>P: release disable or long cooldown
  end
```

---

## 4. 資料模型

### 4.1 檔案：`data/accounts.json`

```json
{
  "version": 1,
  "updatedAt": "2026-07-29T12:00:00.000Z",
  "strategy": "least_busy",
  "maxAccountRetries": 3,
  "accounts": [
    {
      "id": "acc_01HXYZ",
      "label": "free-main",
      "cookie": "session_token=...; other=...",
      "enabled": true,
      "weight": 1,
      "createdAt": "...",
      "updatedAt": "...",
      "stats": {
        "success": 0,
        "fail": 0,
        "queueFull": 0,
        "lastUsedAt": null,
        "lastSuccessAt": null,
        "lastErrorAt": null,
        "lastErrorCode": null
      },
      "cooldownUntil": null
    }
  ]
}
```

- `id`：穩定短 id（`acc_` +  entropycut 或 nanoid）。
- `cookie`：完整 Cookie header 字串（與現有 `normalizeCookieInput` 相同規則）。
- `enabled`：手動停用。
- `weight`：首版可忽略或僅 tie-break；預留 weighted least-busy。
- `cooldownUntil`：ISO 時間；在此之前不選此戶（queue_full 短冷卻 / auth 長冷卻）。
- **runtime-only（不寫檔或可選寫）**：`inflight` 記憶體計數。

### 4.2 記憶體狀態（process 內）

```text
Map<accountId, { inflight: number, leaseIds: Set }>
```

重啟後 `inflight=0`；持久化 stats / cooldown 可從 JSON 恢復。

### 4.3 與舊 `BONANZA_COOKIE` 的關係

啟動 / 讀 pool 時：

1. 若 `accounts.json` 有 ≥1 enabled → **以 pool 為準**。
2. 若 pool 空且 env 有 `BONANZA_COOKIE` → **自動 seed 一筆** `label=env-default`（不刪 `.env`）。
3. 舊 `POST /api/cookie-config`：  
   - **相容模式**：寫入/更新 pool 中 `label=env-default`（或 `primary`）+ 仍寫 `.env`（給文件與單戶習慣）。  
   - GET 回傳：`configured` = pool 任一 enabled 或 env。

---

## 5. 核心模組

### 5.1 新檔 `lib/account-pool.js`

| API | 說明 |
|-----|------|
| `loadPool()` / `savePool()` | 讀寫 `data/accounts.json`（atomic write tmp+rename） |
| `listAccounts({ includeCookie? })` | 預設不含 cookie 明文 |
| `addAccount({ label, cookie })` | normalize + meta 檢查 session_token 警告 |
| `updateAccount(id, patch)` | label/enabled/cookie/weight |
| `removeAccount(id)` | |
| `acquire(opts)` | least-busy 選戶；`excludeIds`；回傳 `{ account, leaseId, cookie }` 且 `inflight++` |
| `release(leaseId, outcome)` | `inflight--`；更新 stats；queue_full → cooldown |
| `withAccount(fn, opts)` | acquire → fn(account) → release；可內建 retry |
| `getPublicStatus()` | health / UI 用摘要 |

**least-busy 排序鍵（升序）：**

1. 不在 cooldown、`enabled`
2. `inflight` 最小
3. `weight` 較大優先（可選）
4. `lastUsedAt` 最舊（或 null 優先）
5. 穩定 `id`

**cooldown 建議（首版常數，可 env 覆寫）：**

| 事件 | cooldown |
|------|----------|
| `queue_full` | 30–60s |
| 連續 queue_full ≥3 | 2–5 min |
| cookie/auth 類錯誤 | 15–30 min 或 `enabled=false` 需手動 |
| success | 清短 cooldown |

### 5.2 改 `lib/config.js`

- `getConfig()` 仍回 `bonanzaCookie`（**primary / 相容欄位** = env 或 pool 第一戶），避免全庫一次改爆。
- 新增 `getConfigForAccount(account | cookie)` → `{ ...base, bonanzaCookie: account.cookie, accountId, accountLabel }`。
- 或生成路徑一律：`const cfg = { ...getConfig(), bonanzaCookie: lease.cookie }`。

### 5.3 改 `lib/bonanza.js`

- `generateOnce` / `animateOnce` / `generateThenAnimate` / `animateSegments`：**已支援** `opts.config` 覆寫 → 呼叫端傳入 per-account config 即可。
- 回傳附加：`accountId` / `accountLabel`（方便 raw JSON 除錯）。
- **不在 bonanza 內選戶**（單一職責）；選戶在 handler 或 thin wrapper。

### 5.4 新 wrapper（建議放 handler 或 `lib/run-with-account.js`）

```text
async function runWithAccountFailover(taskFn, { maxRetries, modality }) {
  const tried = []
  for (let i = 0; i < maxRetries; i++) {
    const lease = acquire({ excludeIds: tried })
    if (!lease) break
    tried.push(lease.account.id)
    const cfg = configFor(lease)
    try {
      const result = await taskFn(cfg, lease)
      if (isQueueFull(result)) {
        release(lease, 'queue_full')
        continue
      }
      release(lease, result.ok ? 'success' : 'fail')
      return { ...result, accountId, accountLabel, accountsTried: tried }
    } catch (e) {
      release(lease, 'error')
      throw e
    }
  }
  return { ok:false, code:'all_accounts_busy', errorMessages:[...] }
}
```

- `maxAccountRetries` 預設 `min(3, enabledCount)`。
- **影片 generate-then-animate**：同一請求 **T2I + animate 綁同一戶**（避免圖在 A、片在 B 的權限/配額怪問題）。  
  - 整段 `taskFn` 包一次 lease；segments 多段也同戶（首版）。  
  - 若 T2I queue_full → 換戶重跑整段（或僅重跑 T2I+animate）。
- **圖片 parallel**：首版 **每個 parallel worker 各自 acquire**（自然跨戶）— 這是 least-busy 的紅利，實作成本低。若只要同戶 parallel，可加 flag `stickyAccount=true`（次優先）。

### 5.5 改 `lib/handler.js`

| 端點 | 行為 |
|------|------|
| `handleGenerate` | `runWithAccountFailover` 包 `generateOnce` / parallel workers |
| `handleVideo` | 整段 `generateThenAnimate` 一 lease；queue_full 換戶 |
| `handleHealth` | `accounts: { count, enabled, inflightTotal, strategy }`（無 cookie） |
| `handleCookieConfig` | 相容：單 cookie → upsert primary；GET 含 `poolSummary` |
| **新** `handleAccounts` | 見下節 CRUD |

錯誤碼延伸：

- 既有 `queue_full`：單戶仍 429；若 failover 後成功 → 200 + `bonanza.accountFailover: { tried, used }`。
- 全戶失敗：`code: 'all_accounts_busy'` 或 `all_accounts_failed`，429/502。

OpenAI 形 response 的 `bonanza` 附加：

```json
"account": { "id": "acc_…", "label": "free-main" },
"accountFailover": { "tried": ["acc_1","acc_2"], "retries": 1 }
```

---

## 6. HTTP API（本機 only，比照 cookie-config）

| Method | Path | 說明 |
|--------|------|------|
| GET | `/api/accounts` | 列表（無 cookie 明文）；query `?reveal=1` + API key 可選回 preview only |
| POST | `/api/accounts` | body: `{ label?, cookie }` 新增 |
| PATCH | `/api/accounts/:id` | `{ label?, cookie?, enabled?, weight? }` |
| DELETE | `/api/accounts/:id` | 刪除 |
| POST | `/api/accounts/:id/enable` / `disable` | 快捷 |
| GET | `/api/accounts/status` | inflight / cooldown 摘要 |

- 寫操作：`requireApiKey`。
- GET 列表：可與 cookie-config 相同（open 或 key）；**永不回完整 cookie**，最多 meta preview。
- Vercel：`403 local_only`（與 cookie-config 一致）。

**請求層可選覆寫（次優先，首版可做簡單版）：**

- body `account` / `account_id` / `accountId`：強制指定戶（跳過 least-busy，仍做 inflight++）。
- header `x-bonanza-account: acc_xxx`。

---

## 7. UI（首版最小）

在現有 Cookie 區塊旁或下方：

1. **戶口列表**：label、enabled、inflight、lastError、cooldown 剩餘。
2. **新增**：label + cookie 文字框 + 儲存（呼叫 `POST /api/accounts`）。
3. **啟用/停用/刪除**。
4. 保留舊「單一 Cookie 寫入 .env」入口，註明「會成為 pool 的 env-default 戶」。
5. 生成成功/失敗訊息顯示：`使用戶口: free-2`；failover 時 `acc_1→acc_2 (queue_full)`。

不做：每戶登入 OAuth、自動從瀏覽器抓多 profile。

---

## 8. 與既有功能互動

| 功能 | 首版策略 |
|------|----------|
| `parallel` N | N 個 worker **各自 acquire** → 跨戶並行（推薦） |
| `n` 截取 | 不變 |
| `segments` 多段影片 | **同戶**跑完 N 段；queue_full 則整段換戶重來或中斷後換戶（建議：段失敗 queue_full → release、換戶、**從該段重試** 較省；實作可先「整段重試」較簡單） |
| `stitch` | 不變 |
| `queue_full` UI | 已有；加上「已嘗試 K 戶」 |
| 單 `BONANZA_COOKIE` | seed + 相容寫入 |
| Vercel | 單 env cookie；health 註明 multi-account local-only |

---

## 9. 安全與營運

- `data/accounts.json` 已在 [`.gitignore`](.gitignore) 的 `data/` 下 → **勿提交 Git**。
- 檔案權限：本機使用者可讀即可；不做複雜加密（可於文件警告）。
- 日誌：只打 `accountId` / label，不打 cookie。
- 多帳號可能違反上游 ToS — 文件簡短免責；技術方案不繞過付費條款以外的防護。

---

## 10. 實作步驟（核准後 Code 模式）

1. **`lib/account-pool.js`**：CRUD、load/save、acquire/release、least-busy、cooldown。  
2. **`lib/run-with-account.js`**（或 handler 內）：failover 迴圈。  
3. **接線** `handleGenerate` / `handleVideo` / parallel。  
4. **`handleAccounts` + `server.mjs` 路由**。  
5. **相容** `handleCookieConfig` + 啟動 seed。  
6. **health / bonanza response meta**。  
7. **UI 最小戶口管理 + 訊息顯示 account**。  
8. **文件**：`MODELS_AND_PARAMS` 或 `docs/ACCOUNTS.md` + README 一小段。  
9. **驗證**：2 假 cookie 單元測選路；1 真 + 1 廢料測 exclude；手動 queue_full 換戶（若可複現）。

---

## 11. 明確不在首版

- 加權複雜調度、全劇列優先級佇列服務化  
- 跨機器共享 pool（Redis）  
- 影片每 segment 強制換戶  
- Cookie 加密錢包  
- Vercel 多戶  
- 自動刷新 session / headless 登入  

---

## 12. 成功標準

- 加入 ≥2 個 enabled 戶口後，連續兩次生成傾向打到不同戶或 inflight 較低戶。  
- 戶 A 回 queue_full 時，同一次 API 請求自動改戶 B，成功則 200 且 raw 可見 `accountFailover`。  
- 兩戶皆滿 → `all_accounts_busy` + 中文 UI 提示。  
- 無 pool 僅 env cookie → 與改前行為一致。  
- response / UI **無完整 cookie 外洩**。

---

## 13. 關鍵檔案對照

| 檔案 | 變更 |
|------|------|
| `lib/account-pool.js` | **新建** |
| `lib/run-with-account.js` | **新建**（可選，邏輯也可在 handler） |
| `lib/handler.js` | generate/video/health/accounts/cookie 相容 |
| `lib/bonanza.js` | result 附 accountId；盡量少改 |
| `lib/config.js` | `configWithCookie` helper |
| `lib/envfile.js` | 可複用 `normalizeCookieInput` / `cookieMeta` |
| `server.mjs` | 路由 `/api/accounts` |
| `public/app.js` + `index.html` | 戶口 UI |
| `data/accounts.json` | runtime（gitignore） |
| `plans/…` / `docs/…` | 本規格 + 使用說明 |
