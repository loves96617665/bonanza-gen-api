/**
 * BonanzaGen gateway — 瀏覽器 Console 匯出 BONANZA_COOKIE（永久腳本副本）
 *
 * 同源說明見：
 *   bonanzagen_api_analysis/scripts/console_export_bonanza_cookie.js
 *   docs/BONANZA_COOKIE.md
 *
 * 步驟：登入 https://www.bonanzagen.com → F12 Console → 貼上本檔 → 寫入 .env
 */
(async function exportBonanzaCookie() {
  const API = "https://api.bonanzagen.com";
  const SITE = "https://www.bonanzagen.com";
  const PREFERRED = [
    "__Secure-better-auth.session_token",
    "__Secure-better-auth.session_data",
    "__Secure-better-auth.dont_remember",
    "better-auth.session_token",
    "better-auth.session_data",
  ];

  const all = Object.fromEntries(
    document.cookie
      .split(";")
      .map((p) => p.trim())
      .filter(Boolean)
      .map((s) => {
        const i = s.indexOf("=");
        return i < 0 ? [s, ""] : [s.slice(0, i).trim(), s.slice(i + 1)];
      })
  );
  const authKeys = Object.keys(all).filter((k) =>
    /better-auth|session_token|session_data/i.test(k)
  );
  const keys = [
    ...PREFERRED.filter((k) => all[k] != null),
    ...authKeys.filter((k) => !PREFERRED.includes(k)),
  ];
  const cookieHeader = [...new Set(keys)]
    .filter((k) => all[k] != null)
    .map((k) => `${k}=${all[k]}`)
    .join("; ");

  let session = null;
  try {
    const res = await fetch(`${API}/api/auth/get-session`, {
      credentials: "include",
      headers: { Accept: "application/json", Origin: SITE, Referer: `${SITE}/` },
    });
    session = await res.json();
  } catch (e) {
    session = { error: String(e) };
  }

  const envLine = cookieHeader ? `BONANZA_COOKIE=${cookieHeader}` : null;
  const user = session?.user || null;

  console.log("[bonanza-gen-api] cookie export", {
    names: keys,
    loggedIn: Boolean(user?.id || user?.email),
    user: user ? { id: user.id, email: user.email } : null,
    hasReadableCookie: Boolean(cookieHeader),
  });

  if (envLine) {
    console.log(envLine);
    try {
      await navigator.clipboard.writeText(envLine);
      console.log("已複製到剪貼簿 → 貼到 bonanza-gen-api/.env 後重啟 npm start");
    } catch {
      /* */
    }
  } else {
    console.warn(`HttpOnly：請到 Application → Cookies 複製
__Secure-better-auth.session_token 與 session_data
寫成：
BONANZA_COOKIE=__Secure-better-auth.session_token=...; __Secure-better-auth.session_data=...
永久存：bonanza-gen-api/.env （已在 .gitignore）`);
  }

  window.__BONANZA_COOKIE_EXPORT__ = { cookieHeader, envLine, session };
  return window.__BONANZA_COOKIE_EXPORT__;
})();
