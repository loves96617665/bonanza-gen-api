/**
 * BonanzaGen gateway — 瀏覽器 Console 匯出 BONANZA_COOKIE
 * HttpOnly 時 document.cookie 為空屬正常；用 Application / __buildBonanzaCookie。
 *
 * 步驟：登入 https://www.bonanzagen.com → F12 Console → 貼上本檔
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
  const loggedIn = Boolean(user?.id || user?.email);

  console.log("[bonanza-gen-api] cookie export", {
    names: keys,
    loggedIn,
    user: user ? { id: user.id, email: user.email } : null,
    hasReadableCookie: Boolean(cookieHeader),
  });

  window.__buildBonanzaCookie = function (token, data) {
    const parts = [];
    const t = String(token || "").trim();
    const d = String(data || "").trim();
    if (t) parts.push("__Secure-better-auth.session_token=" + t);
    if (d) parts.push("__Secure-better-auth.session_data=" + d);
    const line = parts.length ? "BONANZA_COOKIE=" + parts.join("; ") : null;
    if (line) {
      console.log(line);
      try {
        navigator.clipboard.writeText(line);
        console.log("已複製 → 貼到 http://127.0.0.1:8790/ 儲存");
      } catch {
        /* */
      }
    }
    return line;
  };

  if (envLine) {
    console.log(envLine);
    try {
      await navigator.clipboard.writeText(envLine);
      console.log("已複製到剪貼簿 → gateway 控制台「從 Cookie 登入」");
    } catch {
      /* */
    }
  } else if (loggedIn) {
    console.warn(
      "%c[HttpOnly 正常] session 存在但 document.cookie 讀不到",
      "color:#ffc14d;font-weight:bold"
    );
    console.log(`步驟：
1) F12 → Application → Cookies → https://www.bonanzagen.com
2) 複製 __Secure-better-auth.session_token 的 Value
3) 複製 __Secure-better-auth.session_data 的 Value
4) 本 Console：__buildBonanzaCookie("貼token", "貼data")
   或貼到 gateway http://127.0.0.1:8790/ 兩欄
5) 替代：Network → get-session → Request Headers → Cookie 整段`);
  } else {
    console.warn("尚未登入 — 請先 Google / Magic Link 登入");
  }

  window.__BONANZA_COOKIE_EXPORT__ = { cookieHeader, envLine, session };
  return window.__BONANZA_COOKIE_EXPORT__;
})();
