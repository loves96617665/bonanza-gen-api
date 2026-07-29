/* Paste alone on https://www.bonanzagen.com Console — defines __buildBonanzaCookie */
window.__buildBonanzaCookie = function (token, data) {
  const parts = [];
  const t = String(token || "").trim();
  const d = String(data || "").trim();
  if (!t) {
    console.error("請傳入 session_token 的 Value（第一個參數）");
    return null;
  }
  parts.push("__Secure-better-auth.session_token=" + t);
  if (d) parts.push("__Secure-better-auth.session_data=" + d);
  const line = "BONANZA_COOKIE=" + parts.join("; ");
  console.log(line);
  try {
    navigator.clipboard.writeText(line);
    console.log("已複製 → 貼到 http://127.0.0.1:8790/ 後按「從 Cookie 登入」");
  } catch (e) {
    console.log("請手動複製上一行");
  }
  return line;
};
console.log("OK: 已定義 __buildBonanzaCookie(token, data)");
console.log('下一步: __buildBonanzaCookie("你的token Value", "你的data Value")');
