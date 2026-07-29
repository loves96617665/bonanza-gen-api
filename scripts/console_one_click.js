/* ═══════════════════════════════════════════════════════════
 * BonanzaGen 一鍵腳本 — 在 https://www.bonanzagen.com 的 Console 貼上整段 Enter
 * 會：檢查登入、定義 __buildBonanzaCookie、嘗試讀 cookie、印出下一步
 * ═══════════════════════════════════════════════════════════ */
(async function bonanzaOneClick() {
  const API = "https://api.bonanzagen.com";
  const SITE = "https://www.bonanzagen.com";
  const GW = "http://127.0.0.1:8790/";

  // —— 1) 組裝函式（先定義，避免 ReferenceError）——
  window.__buildBonanzaCookie = function (token, data) {
    const parts = [];
    const t = String(token || "").trim();
    const d = String(data || "").trim();
    if (!t) {
      console.error('❌ 請傳入 session_token 的 Value（第一個參數）');
      console.log('範例: __buildBonanzaCookie("eyJ...或一長串", "可選的data")');
      return null;
    }
    // 若使用者貼了 name=value 整段，直接用
    if (/session_token\s*=/.test(t) || t.includes("__Secure-better-auth")) {
      parts.push(t.replace(/^BONANZA_COOKIE\s*=\s*/i, "").trim());
    } else {
      parts.push("__Secure-better-auth.session_token=" + t);
    }
    if (d) {
      if (/session_data\s*=/.test(d) || d.includes("__Secure-better-auth")) {
        parts.push(d.replace(/^BONANZA_COOKIE\s*=\s*/i, "").trim());
      } else {
        parts.push("__Secure-better-auth.session_data=" + d);
      }
    }
    const line = "BONANZA_COOKIE=" + parts.join("; ");
    console.log("%c" + line, "color:#7ee787;font-weight:bold");
    try {
      navigator.clipboard.writeText(line);
      console.log("✅ 已複製 → 貼到 " + GW + " 大框或兩欄，按「從 Cookie 登入」");
    } catch (_) {
      console.log("⚠️ 無法寫剪貼簿，請手動複製上一行");
    }
    return line;
  };

  // 別名（較短）
  window.buildCookie = window.__buildBonanzaCookie;
  window.bc = window.__buildBonanzaCookie;

  // —— 2) 嘗試 document.cookie（HttpOnly 通常為空）——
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
    .map((k) => k + "=" + all[k])
    .join("; ");

  // —— 3) get-session（credentials 可帶 HttpOnly）——
  let session = null;
  try {
    const res = await fetch(API + "/api/auth/get-session", {
      credentials: "include",
      headers: {
        Accept: "application/json",
        Origin: SITE,
        Referer: SITE + "/",
      },
    });
    session = await res.json();
  } catch (e) {
    session = { error: String(e) };
  }

  const user = session && session.user;
  const loggedIn = !!(user && (user.id || user.email));
  const envLine = cookieHeader ? "BONANZA_COOKIE=" + cookieHeader : null;

  console.log("%c[BonanzaGen 一鍵] 狀態", "font-weight:bold;font-size:14px");
  console.table({
    loggedIn,
    email: user?.email || "(無)",
    userId: user?.id || "(無)",
    hasReadableCookie: !!cookieHeader,
    cookieNames: keys.join(", ") || "(空 — HttpOnly 正常)",
  });

  window.__BONANZA_COOKIE_EXPORT__ = { cookieHeader, envLine, session };

  if (envLine) {
    console.log("%c" + envLine, "color:#7ee787;font-weight:bold");
    try {
      await navigator.clipboard.writeText(envLine);
      console.log("✅ 已複製 BONANZA_COOKIE → 貼到 " + GW + " 儲存");
    } catch (_) {
      console.log("請手動複製上面 BONANZA_COOKIE= 那一行");
    }
    return window.__BONANZA_COOKIE_EXPORT__;
  }

  if (loggedIn) {
    console.warn(
      "%c[HttpOnly] 已登入，但 JS 讀不到 cookie — 這是正常的",
      "color:#ffc14d;font-weight:bold;font-size:13px"
    );
    console.log(
      `%c下一步（二選一）:

【A 推薦 · 不用函式】
  1. F12 → Application → Cookies → ${SITE}
  2. 複製 Value：
       __Secure-better-auth.session_token
       __Secure-better-auth.session_data
  3. 貼到 ${GW} 兩欄 → 按「從 Cookie 登入」

【B 用本腳本組裝】
  1. 同上 Application 複製兩個 Value
  2. 在本 Console 執行（已定義，不會 ReferenceError）：
       __buildBonanzaCookie("貼token的Value", "貼data的Value")
     或短寫：
       bc("貼token", "貼data")
  3. 把印出的 BONANZA_COOKIE=... 貼到 gateway 儲存

【C Network】
  Network → get-session → Request Headers → Cookie: 整段貼 gateway 大框
`,
      "white-space:pre-wrap;line-height:1.45"
    );
    console.log(
      "%c✅ 已定義: __buildBonanzaCookie / buildCookie / bc",
      "color:#7ee787;font-weight:bold"
    );
  } else {
    console.warn(
      "%c尚未登入 — 請先在本頁用 Google / Magic Link 登入，再重新貼本腳本",
      "color:#ff7b72;font-weight:bold"
    );
  }

  return window.__BONANZA_COOKIE_EXPORT__;
})();
