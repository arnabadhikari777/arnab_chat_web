/* Android bundled entry point. Fail visibly instead of leaving the user on the Goppo splash forever. */
(function () {
  "use strict";

  var splash = document.getElementById("s");
  var watchdog;
  function showError(message) {
    if (watchdog) clearTimeout(watchdog);
    if (!splash) return;
    splash.textContent = "Goppo খুলতে সমস্যা হচ্ছে";
    var old = document.getElementById("goppo-startup-error");
    if (old) return;
    var panel = document.createElement("div");
    panel.id = "goppo-startup-error";
    panel.setAttribute("role", "alert");
    panel.style.cssText = "position:fixed;left:20px;right:20px;top:58%;max-width:460px;margin:auto;padding:16px;border-radius:12px;background:#fff;color:#263238;font:14px/1.5 system-ui;box-shadow:0 4px 24px #0003";
    var p = document.createElement("p");
    p.textContent = message || "অ্যাপ চালু করা যায়নি। আবার চেষ্টা করুন।";
    var b = document.createElement("button");
    b.type = "button"; b.textContent = "আবার চেষ্টা করুন";
    b.style.cssText = "padding:10px 16px;border:0;border-radius:8px;background:#0b6e78;color:white;font-weight:600";
    b.addEventListener("click", function () { location.reload(); });
    panel.appendChild(p); panel.appendChild(b); document.body.appendChild(panel);
  }
  window.addEventListener("error", function (e) {
    if (e && e.target && (e.target.tagName === "SCRIPT" || e.target.tagName === "LINK")) {
      showError("অ্যাপের প্রয়োজনীয় ফাইল লোড হয়নি: " + (e.target.src || e.target.href || "unknown"));
    }
  }, true);
  window.addEventListener("unhandledrejection", function (e) {
    console.error("Goppo startup rejected:", e.reason);
  });

  function go(page) {
    if (watchdog) clearTimeout(watchdog);
    var lang = window.GOPPO_LANG === "bn" ? ".bn" : "";
    location.replace("/" + page + lang + ".html");
  }
  function plugin() {
    var cap = window.Capacitor;
    return cap && cap.Plugins && cap.Plugins.GoppoLocal;
  }
  function waitForBridge(ms) {
    return new Promise(function (resolve) {
      var started = Date.now();
      (function tick() {
        var p = plugin();
        if (p && typeof p.sessionInfo === "function") return resolve(p);
        if (Date.now() - started >= ms) return resolve(null);
        setTimeout(tick, 50);
      })();
    });
  }

  watchdog = setTimeout(function () {
    showError("অ্যাপ চালু হতে বেশি সময় লাগছে। WebView বা প্রয়োজনীয় JavaScript ফাইল পরীক্ষা করুন।");
  }, 10000);

  (async function start() {
    try {
      var L = await waitForBridge(5000);
      if (!L) {
        console.error("GoppoLocal bridge unavailable; opening bundled login page.");
        return go("login");
      }
      var info = null;
      try { info = await L.sessionInfo(); } catch (e) { console.warn("sessionInfo failed:", e); }
      var res = null;
      try { res = await L.http({ method: "GET", path: "/api/auth/me" }); }
      catch (e) { console.warn("auth check failed:", e); }

      if (res && res.code === 200) {
        try {
          var payload = JSON.parse(res.body || "{}");
          var user = payload.user;
          if (user && Number(user.id) > 0) {
            await L.sessionBegin({ userId: Number(user.id) });
            return go("messages");
          }
        } catch (e) { console.warn("Could not restore server session:", e); }
      }
      if (res && res.code === 0 && info && Number(info.userId) > 0) return go("messages");
      return go("login");
    } catch (e) {
      console.error("Goppo startup failed:", e);
      showError("অ্যাপ চালু করার সময় একটি সমস্যা হয়েছে। আবার চেষ্টা করুন।");
    }
  })();
})();
