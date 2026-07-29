# 部署到 Vercel 免費版（Hobby）

## 前置

1. 註冊 https://vercel.com
2. 安裝 CLI：`npm i -g vercel`（專案已含 devDependency，也可用 `npx vercel`）

## 一鍵流程

```bat
cd /d "I:\新增資料夾 (3)\新增資料夾\bonanza-gen-api"

:: 登入（瀏覽器）
npx vercel login

:: 首次連結專案（依提示）
npx vercel

:: 設定 Production 環境變數
npx vercel env add API_KEY production
:: 貼上你的長隨機金鑰，例如：bnz_live_xxxxxxxx

:: 可選
npx vercel env add GENERATE_TIMEOUT_MS production
:: 值：55000

npx vercel env add BONANZA_COOKIE production
:: （可選）登入 bonanzagen 後的 cookie

:: 正式部署
npx vercel --prod
```

## Dashboard 手動設定

1. 匯入 Git repo 或直接 CLI deploy
2. **Framework Preset:** Other
3. **Root Directory:** `.`
4. **Build Command:** 留空
5. **Output Directory:** `public`
6. **Install Command:** `npm install`
7. **Environment Variables:**

| Key | Value | Environments |
|-----|-------|--------------|
| `API_KEY` | 你的密鑰 | Production, Preview |
| `GENERATE_TIMEOUT_MS` | `55000` | Production |
| `CORS_ORIGIN` | `*` 或前端網域 | Production |
| `BONANZA_COOKIE` | 可選 | Production |

## 驗證

```bat
curl https://YOUR_PROJECT.vercel.app/health
curl https://YOUR_PROJECT.vercel.app/api/auth-check -H "Authorization: Bearer YOUR_KEY"
curl -X POST https://YOUR_PROJECT.vercel.app/v1/images/generations ^
  -H "Authorization: Bearer YOUR_KEY" ^
  -H "Content-Type: application/json" ^
  -d "{\"prompt\":\"blue circle icon\",\"model\":\"bonanza-draft\",\"aspectRatio\":\"1:1\"}"
```

## 免費版限制

| 項目 | 說明 |
|------|------|
| `maxDuration` | Hobby **60 秒**（`vercel.json` 已設） |
| 冷啟動 | 首次請求可能較慢 |
| 匿名上游 | 常 queued > 60s → **504 queued_timeout** |
| 解法 | 本機 `npm start` 長超時；或 `BONANZA_COOKIE`；或 `parallel` |

## 本機對照

```bat
set API_KEY=dev-secret
set GENERATE_TIMEOUT_MS=180000
npm start
:: http://127.0.0.1:8790
```
