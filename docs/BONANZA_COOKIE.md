# BONANZA_COOKIE — Console 匯出與永久存放

上游 BonanzaGen 使用 **better-auth** session cookie。Gateway 讀取環境變數 `BONANZA_COOKIE`，在連線 `wss://api.bonanzagen.com` 時帶上 `Cookie` header，以提升佇列優先權並解鎖需登入能力（如 clips）。

## 永久存放位置

| 項目 | 路徑 |
|------|------|
| **正式永久設定** | [`bonanza-gen-api/.env`](../.env)（已 gitignore，勿提交） |
| 範本 | [`.env.example`](../.env.example) |
| Console 腳本（分析庫） | `bonanzagen_api_analysis/scripts/console_export_bonanza_cookie.js` |
| Console 腳本（本專案） | [`scripts/console_export_cookie.js`](../scripts/console_export_cookie.js) |

`.env` 範例：

```env
API_KEY=dev-secret
PORT=8790
GENERATE_TIMEOUT_MS=180000
CORS_ORIGIN=*
BONANZA_COOKIE=__Secure-better-auth.session_token=替換; __Secure-better-auth.session_data=替換
```

### 建議：控制台 UI 貼上（本機）

1. 開啟 `http://127.0.0.1:8790/`（需 `npm start`）
2. 填入 API Key（預設 `dev-secret`）
3. 在「上游 Session」文字框貼上 cookie 或 `BONANZA_COOKIE=...`
4. 按 **儲存到 .env** → 即時寫入 `process.env` + `.env`，**不必重啟**
5. 頂部 pill 應變 **cookie ON**；`GET /health` 的 `cookieConfigured: true`

API（僅本機 Node server，需 API Key）：

| Method | Path | 說明 |
|--------|------|------|
| GET | `/api/cookie-config` | 狀態（names / preview，不含完整 secret） |
| POST | `/api/cookie-config` | body `{ "cookie": "..." }` 儲存 |
| DELETE | `/api/cookie-config` | 清除 |

手動編輯 `.env` 後仍需重啟；經 UI/API 寫入則即時生效。

---

## 方法 A：Console 一鍵（優先試）

1. 瀏覽器開啟 [https://www.bonanzagen.com](https://www.bonanzagen.com) 並**登入**（Google 或 Magic Link + Turnstile）。
2. `F12` → **Console**。
3. 開啟本機腳本，**全選複製**後貼上 Enter：
   - `I:\新增資料夾 (3)\新增資料夾\bonanza-gen-api\scripts\console_export_cookie.js`
   - 或 `I:\新增資料夾 (3)\新增資料夾\bonanzagen_api_analysis\scripts\console_export_bonanza_cookie.js`
4. 若印出 `BONANZA_COOKIE=...`：
   - 已嘗試寫入剪貼簿；貼到 `.env` 存檔。
5. 若提示 **HttpOnly**（常見）：改用方法 B。

驗證登入狀態：腳本會 `fetch` `GET /api/auth/get-session`（`credentials: include`）。已登入會顯示 `user.email` / `id`。

---

## 方法 B：Application Cookies（HttpOnly 必用）

`__Secure-better-auth.session_token` 通常 **HttpOnly**，`document.cookie` 讀不到。

1. `F12` → **Application**（應用程式）→ **Cookies**
2. 選 `https://www.bonanzagen.com`（必要時也看 `https://api.bonanzagen.com`）
3. 複製：
   - `__Secure-better-auth.session_token`（必要）
   - `__Secure-better-auth.session_data`（建議）
4. 組成（名稱=值，多個用 `; ` 分隔）：

```env
BONANZA_COOKIE=__Secure-better-auth.session_token=eyJ...; __Secure-better-auth.session_data=...
```

5. 寫入 `bonanza-gen-api/.env` → 重啟 gateway。

---

## 方法 C：Network 請求頭

1. `F12` → **Network**
2. 過濾 `api.bonanzagen.com`，點任一已登入請求（如 `get-session`）
3. **Request Headers** → `Cookie:` 整段值  
4. 設為 `BONANZA_COOKIE=<整段 Cookie 值>`（可含其他非 auth cookie，一般無妨）

---

## 寫入後驗證

```bat
cd /d "I:\新增資料夾 (3)\新增資料夾\bonanza-gen-api"
:: 確認 .env 有 BONANZA_COOKIE=...
npm start
```

另開終端：

```bat
curl -sS http://127.0.0.1:8790/health
curl -sS http://127.0.0.1:8790/v1/images/generations ^
  -H "Authorization: Bearer dev-secret" ^
  -H "Content-Type: application/json" ^
  -d "{\"prompt\":\"cookie check red cube\",\"model\":\"bonanza-draft\",\"aspectRatio\":\"1:1\"}"
```

或重跑分析庫試驗（會讀環境變數）：

```bat
cd /d "I:\新增資料夾 (3)\新增資料夾\bonanzagen_api_analysis"
:: 可先 set BONANZA_COOKIE=... 或在系統/使用者環境永久設定
node scripts/trial_auth_login.mjs
```

預期：`2_get_session` 出現 user；不再是匿名 null。

---

## Cookie 名稱速查

| Name | 用途 |
|------|------|
| `__Secure-better-auth.session_token` | 主 session（sign-out 會清） |
| `__Secure-better-auth.session_data` | session 資料 |
| `__Secure-better-auth.dont_remember` | 記住我相關 |

Gateway 實作：[`lib/config.js`](../lib/config.js) `bonanzaCookie` ← `BONANZA_COOKIE`；[`lib/bonanza.js`](../lib/bonanza.js) WS `headers.Cookie`。

---

## 安全

- `.env` 已在 [`.gitignore`](../.gitignore)，**不要**把真實 cookie 寫進 README 或 commit。
- Cookie 等同登入態，外洩可被冒用；過期後重新 Console/Application 匯出即可。
- 僅供你自己的 gateway / 試驗腳本使用。

---

## 與登入試驗報告

完整閘門與錯誤碼見：

`bonanzagen_api_analysis/reports/bonanzagen_上游登入方式試驗報告.md`

---

## 多戶口（本機）

若要**同時使用多個 Cookie 分流**（least-busy + queue_full 自動換戶），見 [`ACCOUNTS.md`](./ACCOUNTS.md) 與控制台「多戶口 Account Pool」。單 Cookie 仍用本頁流程即可。
