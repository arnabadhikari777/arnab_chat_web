// The Messages page (chatlist.js + app.js) against a scripted fake server.
// Regression for: every failed /api/chats was shown as "No internet connection. Please try again." with skeletons that never
// went away, whether the cause was a 500 (database behind the code), a 503 (maintenance), an expired session or a real outage.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM } = require("jsdom");

const JS = (f) => fs.readFileSync(path.join(__dirname, "../../app/static/js", f), "utf8");
const EN = JSON.parse(fs.readFileSync(path.join(__dirname, "../../app/i18n/en.json"), "utf8"));
const HTML = `<!doctype html><html><head><meta name="csrf-token" content="tok"></head>
<body data-poll-active="600000" data-poll-list="600000" data-poll-idle="600000" data-poll-timeout="150">
<div id="toasts"></div>
<div id="chatlist" class="list"><div class="list-item"><span class="skeleton"></span></div></div>
<div id="chatlist-empty" class="empty hidden"></div>
<div id="chatlist-error" class="banner banner--error hidden">${EN["toast.network_error"]}</div></body></html>`;

const CHATS = { chats: [{ id: 5, peer_id: 9, unread: 2, last: { type: "text", body: "hi there", mine: false, deleted: false, status: "sent", at: "2026-11-28T10:00:00Z" },
  user: { name: "Bob", username: "bob", avatar: null, online: false, seed: 4 } }], total_unread: 2 };

// handler(url, init) -> {status, body} | Error (network failure) | "hang" (never answers; resolves only when aborted)
async function env(handler) {
  const dom = new JSDOM(HTML, { url: "https://chat.example/messages", runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window, calls = [];
  w.fetch = (url, init = {}) => {
    const u = String(url);
    calls.push(u);
    if (u === "/i18n/bundle.json") return Promise.resolve({ ok: true, status: 200, json: async () => ({ messages: EN }) });
    const r = handler(u, init);
    if (r instanceof Error) return Promise.reject(r);
    if (r === "hang") return new Promise((_, rej) => init.signal && init.signal.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" }))));
    const status = r.status;
    return Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => { if (r.raw) throw new SyntaxError("not json"); return r.body; } });
  };
  w.eval(JS("app.js"));
  w.eval(JS("chatlist.js"));
  const doc = w.document;
  const settle = async (ms = 60) => { await new Promise((r) => setTimeout(r, ms)); };
  return {
    w, calls, doc, settle,
    banner: () => doc.getElementById("chatlist-error"),
    list: () => doc.getElementById("chatlist"),
    shown: (el) => !el.classList.contains("hidden"),
    chatCalls: () => calls.filter((c) => c.startsWith("/api/chats")).length,
  };
}

test("HTTP 500 is a server problem: real message, retry button, skeletons removed, NOT 'No internet'", async () => {
  const e = await env(() => ({ status: 500, body: { ok: false, error: { code: 500, message: "We had a problem on our side." } } }));
  await e.settle();
  assert.ok(e.shown(e.banner()));
  assert.equal(e.banner().textContent.includes(EN["error.500.message"]), true);
  assert.equal(e.banner().textContent.includes(EN["toast.network_error"]), false);
  assert.equal(e.banner().dataset.kind, "server");
  assert.ok(e.banner().querySelector("button"), "a retry button is offered");
  assert.ok(!e.shown(e.list()), "loading skeletons are not left on screen");
  e.w.close();
});

test("HTML error page from the host (non-JSON 502) is still a server error, not a network error", async () => {
  const e = await env(() => ({ status: 502, raw: true }));
  await e.settle();
  assert.equal(e.banner().dataset.kind, "server");
  assert.equal(e.banner().textContent.includes(EN["toast.network_error"]), false);
  e.w.close();
});

test("HTTP 503 maintenance shows the server's own message (old clients get the same JSON contract)", async () => {
  const e = await env(() => ({ status: 503, body: { ok: false, error: { code: "maintenance", message: "We are making improvements. Please come back soon." } } }));
  await e.settle();
  assert.equal(e.banner().dataset.kind, "unavailable");
  assert.ok(e.banner().textContent.includes("We are making improvements"));
  e.w.close();
});

test("HTTP 401 (session ended) says so, offers Log in, and stops polling", async () => {
  const e = await env(() => ({ status: 401, body: { ok: false, error: { code: 401, message: "x" } } }));
  await e.settle();
  assert.equal(e.banner().dataset.kind, "auth");
  assert.ok(e.banner().textContent.includes(EN["error.401.message"]));
  assert.equal(e.banner().querySelector("a").getAttribute("href"), "/login");
  const before = e.chatCalls();
  await e.settle(120);
  assert.equal(e.chatCalls(), before, "no retry storm after 401");
  e.w.close();
});

test("HTTP 403 and 429 show their own reasons", async () => {
  let status = 403;
  const e = await env(() => ({ status, body: { ok: false, error: { code: status, message: status === 403 ? "No permission." : "x" } } }));
  await e.settle();
  assert.equal(e.banner().dataset.kind, "forbidden");
  assert.ok(e.banner().textContent.includes("No permission."));
  status = 429;
  e.banner().querySelector("button").click();
  await e.settle();
  assert.equal(e.banner().dataset.kind, "rate");
  assert.ok(e.banner().textContent.includes(EN["error.429.message"]));
  e.w.close();
});

test("a genuine network failure (fetch rejects) IS reported as no internet", async () => {
  const e = await env(() => new TypeError("Failed to fetch"));
  await e.settle();
  assert.equal(e.banner().dataset.kind, "network");
  assert.ok(e.banner().textContent.includes(EN["toast.network_error"]));
  e.w.close();
});

test("a request that never answers ends in an error instead of endless skeletons", async () => {
  const e = await env(() => "hang");
  await e.settle(400);                              // data-poll-timeout is 150 ms in this test page
  assert.ok(e.shown(e.banner()));
  assert.equal(e.banner().dataset.kind, "network");
  assert.ok(!e.shown(e.list()));
  e.w.close();
});

test("Try again recovers: list drawn, banner hidden; old response shape {chats,total_unread} is enough", async () => {
  let ok = false;
  const e = await env(() => (ok ? { status: 200, body: CHATS } : { status: 500, body: { ok: false, error: { code: 500, message: "x" } } }));
  await e.settle();
  assert.ok(e.shown(e.banner()));
  ok = true;
  e.banner().querySelector("button").click();
  await e.settle();
  assert.ok(!e.shown(e.banner()));
  assert.ok(e.shown(e.list()));
  assert.equal(e.list().querySelectorAll("a.list-item").length, 1);
  assert.equal(e.list().querySelector(".list-item__name").textContent, "Bob");
  assert.equal(e.list().querySelector(".badge").textContent, "2");
  e.w.close();
});

test("an already drawn list is kept (not blanked) when a later refresh fails", async () => {
  let ok = true;
  const e = await env(() => (ok ? { status: 200, body: CHATS } : { status: 500, body: { ok: false, error: { code: 500, message: "x" } } }));
  await e.settle();
  assert.equal(e.list().querySelectorAll("a.list-item").length, 1);
  ok = false;
  e.w.dispatchEvent(new e.w.Event("online"));       // triggers an immediate refresh
  await e.settle();
  assert.ok(e.shown(e.banner()));
  assert.equal(e.list().querySelectorAll("a.list-item").length, 1, "stale but real data stays visible beside the error");
  assert.ok(e.shown(e.list()));
  e.w.close();
});

test("describeError maps every status class", async () => {
  const e = await env(() => ({ status: 200, body: { chats: [], total_unread: 0 } }));
  await e.settle();
  const d = e.w.app.describeError;
  assert.equal(d({ status: 0 }).kind, "network");
  assert.equal(d({ status: 401 }).kind, "auth");
  assert.equal(d({ status: 404 }).kind, "notfound");
  assert.equal(d({ status: 500 }).kind, "server");
  assert.equal(d({ status: 504 }).kind, "server");
  assert.equal(d({ status: 503, error: { message: "m" } }).message, "m");
  assert.equal(d({ status: 400, error: { message: "bad" } }).message, "bad");
  e.w.close();
});
