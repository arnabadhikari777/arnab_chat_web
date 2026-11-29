/* Android bundled entry point. Offline-first, hang-proof, with step diagnostics.
 * Critical path uses only top-level setTimeout + synchronous checks so a broken
 * Promise / async-await / Proxy path can never leave the splash forever.
 */
(function () {
  "use strict";

  var splash = document.getElementById("s");
  var watchdog = null;
  var forceLoginTimer = null;
  var decided = false;
  var diag = {
    t0: Date.now(),
    steps: [],
    cap: false,
    plugins: false,
    goppoLocal: false,
    goppoNative: false,
    sessionInfoType: null,
    lastError: null,
    platform: null,
    isNative: null,
    headers: []
  };

  function step(name, detail) {
    var entry = { t: Date.now() - diag.t0, name: name };
    if (detail !== undefined) entry.detail = detail;
    diag.steps.push(entry);
    try { console.log("[GoppoStartup]", entry.t + "ms", name, detail !== undefined ? detail : ""); } catch (e) {}
  }

  function snapshotBridge() {
    try {
      var cap = window.Capacitor;
      diag.cap = !!cap;
      diag.plugins = !!(cap && cap.Plugins);
      diag.goppoLocal = !!(cap && cap.Plugins && cap.Plugins.GoppoLocal);
      diag.goppoNative = !!(cap && cap.Plugins && cap.Plugins.GoppoNative);
      var L = cap && cap.Plugins && cap.Plugins.GoppoLocal;
      diag.sessionInfoType = L ? typeof L.sessionInfo : "missing";
      diag.platform = cap && typeof cap.getPlatform === "function" ? cap.getPlatform() : null;
      diag.isNative = cap && typeof cap.isNativePlatform === "function" ? cap.isNativePlatform() : null;
      diag.headers = cap && cap.PluginHeaders ? cap.PluginHeaders.map(function (h) { return h && h.name; }) : [];
    } catch (e) {
      diag.lastError = "snapshot: " + (e && e.message ? e.message : String(e));
    }
  }

  function showError(message, code) {
    if (watchdog) { clearTimeout(watchdog); watchdog = null; }
    if (forceLoginTimer) { clearTimeout(forceLoginTimer); forceLoginTimer = null; }
    if (!splash || decided) return;
    decided = true;
    snapshotBridge();
    step("error", code || message);
    splash.textContent = "Goppo খুলতে সমস্যা হচ্ছে";
    var old = document.getElementById("goppo-startup-error");
    if (old) old.remove();
    var panel = document.createElement("div");
    panel.id = "goppo-startup-error";
    panel.setAttribute("role", "alert");
    panel.style.cssText = "position:fixed;left:16px;right:16px;top:52%;max-width:480px;margin:auto;padding:16px;border-radius:12px;background:#fff;color:#263238;font:14px/1.45 system-ui;box-shadow:0 4px 24px #0003;z-index:9999";
    var p = document.createElement("p");
    p.textContent = message || "অ্যাপ চালু করা যায়নি। আবার চেষ্টা করুন।";
    panel.appendChild(p);
    var d = document.createElement("pre");
    d.style.cssText = "font:11px/1.35 ui-monospace,monospace;color:#546e7a;margin:10px 0 0;white-space:pre-wrap;word-break:break-word;max-height:140px;overflow:auto;background:#f5f7f8;padding:8px;border-radius:8px";
    d.textContent = [
      "code=" + (code || "unknown"),
      "t=" + (Date.now() - diag.t0) + "ms",
      "cap=" + diag.cap + " plugins=" + diag.plugins,
      "GoppoLocal=" + diag.goppoLocal + " sessionInfo=" + diag.sessionInfoType,
      "GoppoNative=" + diag.goppoNative,
      "platform=" + diag.platform + " native=" + diag.isNative,
      "headers=" + JSON.stringify(diag.headers || []),
      "steps=" + diag.steps.map(function (s) { return s.t + ":" + s.name; }).join(","),
      diag.lastError ? "err=" + diag.lastError : ""
    ].filter(Boolean).join("\n");
    panel.appendChild(d);
    var b = document.createElement("button");
    b.type = "button";
    b.textContent = "আবার চেষ্টা করুন";
    b.style.cssText = "margin-top:12px;padding:10px 16px;border:0;border-radius:8px;background:#0b6e78;color:#fff;font-weight:600";
    b.addEventListener("click", function () { location.reload(); });
    panel.appendChild(b);
    document.body.appendChild(panel);
    try { console.error("[GoppoStartup] FAIL", code, diag); } catch (e) {}
  }

  window.addEventListener("error", function (e) {
    if (e && e.target && (e.target.tagName === "SCRIPT" || e.target.tagName === "LINK")) {
      showError("অ্যাপের প্রয়োজনীয় ফাইল লোড হয়নি: " + (e.target.src || e.target.href || "unknown"), "asset-load");
    } else if (e && e.message) {
      diag.lastError = e.message;
      step("window-error", e.message);
    }
  }, true);
  window.addEventListener("unhandledrejection", function (e) {
    var reason = e && e.reason;
    var msg = reason && (reason.message || String(reason));
    diag.lastError = msg || "rejection";
    step("unhandledrejection", msg);
    try { console.error("Goppo startup rejected:", reason); } catch (x) {}
  });

  function go(page) {
    if (decided) return;
    decided = true;
    if (watchdog) { clearTimeout(watchdog); watchdog = null; }
    if (forceLoginTimer) { clearTimeout(forceLoginTimer); forceLoginTimer = null; }
    step("navigate", page);
    var lang = window.GOPPO_LANG === "bn" ? ".bn" : "";
    try {
      location.replace("/" + page + lang + ".html");
    } catch (e) {
      decided = false;
      showError("পেজ খোলা যায়নি: " + page, "navigate-failed");
    }
  }

  /** Synchronous, never throws, never calls native. */
  function safePlugin() {
    try {
      var cap = window.Capacitor;
      if (!cap || !cap.Plugins) return null;
      var p = cap.Plugins.GoppoLocal;
      if (!p) return null;
      if (typeof p.sessionInfo !== "function") return null;
      return p;
    } catch (e) {
      diag.lastError = "plugin: " + (e && e.message ? e.message : String(e));
      return null;
    }
  }

  /**
   * Call a plugin method with a hard wall-clock deadline.
   * Uses only callbacks + setTimeout so a stuck nativePromise cannot hang us.
   * Returns via onDone(result | null). Never rejects.
   */
  function callWithDeadline(methodFn, args, ms, onDone) {
    var finished = false;
    function finish(v) {
      if (finished) return;
      finished = true;
      try { onDone(v); } catch (e) {
        diag.lastError = "call-done: " + (e && e.message ? e.message : String(e));
        try { onDone(null); } catch (x) {}
      }
    }
    setTimeout(function () { finish(null); }, ms);
    try {
      var ret = methodFn.apply(null, args || []);
      // Capacitor methods return a Promise
      if (ret && typeof ret.then === "function") {
        ret.then(
          function (v) { finish(v); },
          function (e) {
            diag.lastError = "native: " + (e && e.message ? e.message : String(e));
            finish(null);
          }
        );
      } else {
        finish(ret);
      }
    } catch (e) {
      diag.lastError = "call: " + (e && e.message ? e.message : String(e));
      finish(null);
    }
  }

  // Catastrophic only
  watchdog = setTimeout(function () {
    snapshotBridge();
    showError(
      "অ্যাপ চালু হতে বেশি সময় লাগছে। WebView বা প্রয়োজনীয় JavaScript ফাইল পরীক্ষা করুন।",
      "startup-watchdog"
    );
  }, 8000);

  // Absolute last-resort: always open login. Top-level timer, independent of any Promise.
  forceLoginTimer = setTimeout(function () {
    if (decided) return;
    step("force-login", "hard-deadline");
    snapshotBridge();
    go("login");
  }, 2500);

  step("boot");
  snapshotBridge();
  step("bridge-snapshot", {
    cap: diag.cap,
    local: diag.goppoLocal,
    sessionInfo: diag.sessionInfoType,
    headers: (diag.headers || []).length
  });

  // ---- Decision path (no async/await, no long-lived Promises) ----
  function decideWithPlugin(L) {
    step("sessionInfo-begin");
    callWithDeadline(
      function () { return L.sessionInfo(); },
      [],
      1500,
      function (info) {
        step("sessionInfo-end", info && info.userId != null ? String(info.userId) : "null");
        var localUserId = info && Number(info.userId) > 0 ? Number(info.userId) : 0;
        if (localUserId > 0) {
          // Optional background auth; never block UI
          try {
            callWithDeadline(
              function () { return L.http({ method: "GET", path: "/api/auth/me" }); },
              [],
              3000,
              function () {}
            );
          } catch (e) {}
          return go("messages");
        }
        // No local session → try a short network probe, then login
        step("auth-me-begin");
        callWithDeadline(
          function () { return L.http({ method: "GET", path: "/api/auth/me" }); },
          [],
          2500,
          function (res) {
            step("auth-me-end", res ? ("code=" + res.code) : "timeout-or-fail");
            if (res && res.code === 200) {
              try {
                var payload = JSON.parse(res.body || "{}");
                var user = payload.user;
                if (user && Number(user.id) > 0) {
                  callWithDeadline(
                    function () { return L.sessionBegin({ userId: Number(user.id) }); },
                    [],
                    1500,
                    function () { go("messages"); }
                  );
                  // If sessionBegin hangs, the forceLoginTimer or the call deadline will still land us somewhere.
                  // Prefer messages only on success; otherwise fall through to login below.
                  return;
                }
              } catch (e) {
                step("session-restore-fail", e && e.message);
              }
            }
            go("login");
          }
        );
      }
    );
  }

  function tryBridge(attempt) {
    if (decided) return;
    var L = safePlugin();
    if (L) {
      step("bridge-ready", "attempt=" + attempt);
      decideWithPlugin(L);
      return;
    }
    if (attempt >= 25) { // ~1 s of polling
      step("fallback-login", "no-bridge-after-poll");
      go("login");
      return;
    }
    setTimeout(function () { tryBridge(attempt + 1); }, 40);
  }

  // Immediate synchronous check first — most common happy path on a healthy device
  var immediate = safePlugin();
  if (immediate) {
    step("bridge-ready", "immediate");
    decideWithPlugin(immediate);
  } else {
    step("wait-bridge-begin");
    tryBridge(0);
  }
})();
