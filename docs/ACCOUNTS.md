# 多 Cookie Account Pool（本機）

本機 Node gateway 支援**多個 Bonanza 登入 Cookie 同時在線**，以 **least-busy**（最少進行中任務）分流生成；遇上游 `queue_full` 會自動換戶重試。

> **僅本機 `server.mjs`**。Vercel Serverless 無持久化與跨請求 inflight 狀態，`/api/accounts` 回 `403 local_only`。

## 資料存放

| 項目 | 路徑 |
|------|------|
| 持久化 | [`data/accounts.json`](../data/accounts.json)（已在 `.gitignore` 的 `data/`） |
| 核心 | [`lib/account-pool.js`](../lib/account-pool.js) |
| 規格 | [`plans/multi-cookie-account-pool.md`](../plans/multi-cookie-account-pool.md) |

啟動時若 pool 為空且 `.env` 有 `BONANZA_COOKIE`，會自動 seed 一筆 `label: env-default`。  
控制台「上游 Session」儲存／清除會同步 upsert／移除 `env-default`，**其他戶口保留**。

## 分流策略

1. **least-busy**：選 `enabled`、非 cooldown、`inflight` 最低的戶口。
2. **lease**：任務期間 `inflight++`，結束 `release`（成功／失敗／queue_full 更新 stats）。
3. **queue_full failover**：同一請求可換戶重試（預設最多 `ACCOUNT_MAX_RETRIES`，預設 3）。
4. **cooldown**：`queue_full` 約 45s（連擊更長）；auth 錯誤約 15 分鐘（可用環境變數調）。
5. **parallel 圖片**：各 worker 各自 `acquire`，可跨戶口並行。
6. **影片**：單次 attempt 內 T2I + animate **黏同一戶口**；失敗再 failover 換戶。

## API（需 API Key；GET 列表可免 Key 視實作，寫入需 Key）

| Method | Path | 說明 |
|--------|------|------|
| GET | `/api/accounts` | 列表 + pool 狀態（不含完整 cookie） |
| GET | `/api/accounts/status` | 僅 public status |
| GET | `/api/accounts/:id` | 單戶 |
| POST | `/api/accounts` | body `{ "label"?, "cookie", "enabled"? }` 新增 |
| PATCH/POST | `/api/accounts/:id` | 更新 label / cookie / enabled |
| POST | `/api/accounts/:id/enable` | 啟用 |
| POST | `/api/accounts/:id/disable` | 停用 |
| DELETE | `/api/accounts/:id` | 刪除 |

生成可選指定戶口：

```json
{
  "prompt": "…",
  "account_id": "acc_xxxxxxxxxxxx"
}
```

（亦接受 `accountId` / `account`。）

## 回應 meta

成功／失敗回應的 `bonanza` 可能含：

- `accountId` / `accountLabel`
- `accountsTried`
- `accountFailover`（重試次數等）

錯誤碼：

| code | 說明 |
|------|------|
| `queue_full` | 單一上游佇列滿（已盡量換戶） |
| `all_accounts_busy` / `all_accounts_failed` | 所有可用戶口皆滿或失敗 |

## 環境變數（可選）

| 變數 | 預設 | 說明 |
|------|------|------|
| `ACCOUNT_MAX_RETRIES` | `3` | 換戶重試上限 |
| `ACCOUNT_COOLDOWN_QUEUE_FULL_MS` | `45000` | queue_full cooldown |
| `ACCOUNT_COOLDOWN_QUEUE_STREAK_MS` | `180000` | 連續 queue_full 更長 cooldown |
| `ACCOUNT_COOLDOWN_AUTH_MS` | `900000` | 認證失敗 cooldown |

## 控制台 UI

本機首頁「**多戶口 Account Pool**」卡片：新增／啟用／停用／刪除；頂部 `acc n/m` pill；生成完成訊息會附「戶口 …」。

## curl 範例

```bat
curl -sS http://127.0.0.1:8790/api/accounts -H "Authorization: Bearer dev-secret"

curl -sS http://127.0.0.1:8790/api/accounts -H "Authorization: Bearer dev-secret" -H "Content-Type: application/json" -d "{\"label\":\"free-2\",\"cookie\":\"__Secure-better-auth.session_token=...\"}"

curl -sS http://127.0.0.1:8790/health
```

`GET /health` 的 `accounts` 欄位為 pool 摘要（enabled/count/inflight/strategy）。

## 與單 Cookie 相容

- 只設 `BONANZA_COOKIE`：行為與以往相同（seed 成唯一戶）。
- 多戶後仍可用 cookie-config 更新主 cookie（env-default）。
- 取得 Cookie 方式見 [`BONANZA_COOKIE.md`](./BONANZA_COOKIE.md)。
