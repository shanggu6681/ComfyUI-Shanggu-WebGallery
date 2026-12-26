// Shanggu —— 点击「运行」到真正入队之间的两个小工具（sg_fast_queue.js）
//
// 【1】Google 鉴权域名「快速失败」（默认开启）
//   新版 ComfyUI 前端（1.62.x）在排队前会依次取「工作区 token」和「partner-node token」；
//   本机处于已登录账号、但网络直连不到 Google（identitytoolkit / securetoken 等）的环境时，
//   Firebase 取 ID token 会一直僵在 TCP 超时上（Firebase 自身网络超时 30s，失败后还会再试），
//   于是界面显示「作业排队中」却一分多钟才开始跑。既然后端最终总是用「已缓存的工作区 token」
//   来排队（Firebase 那条路本来也永远拿不到新 token），这里只给这几个 Google 鉴权域名加
//   2.5s 超时：连得上就照常走，连不上就立刻失败，前端马上回落到缓存 token，运行瞬间开始。
//   关闭：localStorage.setItem("sg_auth_failfast", "off") 后刷新页面
//
// 【2】慢运行取证（默认开启，开销≈0）
//   一次「点击运行 → 真正入队」超过 1.5 秒时，把这段时间里的网络请求耗时、主线程卡顿、
//   控制台告警整理成一条 JSON，POST 到后端 /sg_qwen_forge/diag，落到 user/sg_run_diag.log；
//   浏览器里也可 GET /sg_qwen_forge/diag 看最近记录。正常速度的运行不上报。
//   关闭：localStorage.setItem("sg_queue_diag", "off") 后刷新页面
import { app } from "/scripts/app.js";
import { api } from "/scripts/api.js";

const AUTH_OFF_KEY = "sg_auth_failfast";
const DIAG_OFF_KEY = "sg_queue_diag";
const AUTH_HOST_RE =
  /^https?:\/\/(identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com|www\.googleapis\.com|firebaseinstallations\.googleapis\.com)(\/|$)/i;
const AUTH_TIMEOUT_MS = 2500;
const REPORT_GAP_MS = 1500;
const DIAG_ENDPOINT = "/sg_qwen_forge/diag";

function flagOff(key) {
  try {
    return localStorage.getItem(key) === "off";
  } catch (e) {
    return false;
  }
}

function shortUrl(u) {
  try {
    const x = new URL(u, location.href);
    return x.pathname + (x.search ? x.search.slice(0, 80) : "");
  } catch (e) {
    return String(u).slice(0, 120);
  }
}

/* ============================ 1) 鉴权域名快速失败 ============================ */

function installAuthFailFast() {
  if (window.__sgAuthFailFast || flagOff(AUTH_OFF_KEY)) return;
  const orig = window.fetch;
  if (typeof orig !== "function") return;
  window.fetch = function (input, init) {
    const url = typeof input === "string" ? input : (input && input.url) || "";
    const hasSignal = !!(init && init.signal);
    if (hasSignal || !AUTH_HOST_RE.test(url)) return orig.call(this, input, init);
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      try {
        ctrl.abort();
      } catch (e) {
        /* ignore */
      }
    }, AUTH_TIMEOUT_MS);
    const nextInit = Object.assign({}, init || {}, { signal: ctrl.signal });
    let p;
    try {
      p = orig.call(this, input, nextInit);
    } catch (e) {
      clearTimeout(timer);
      throw e;
    }
    return p.finally(() => clearTimeout(timer));
  };
  window.__sgAuthFailFast = true;
}

/* ============================ 2) 慢运行取证 ============================ */

const FETCH_RING = [];
const FETCH_RING_MAX = 160;
const CONSOLE_RING = [];
const CONSOLE_RING_MAX = 80;
const LONG_TASKS = [];
const LONG_TASKS_MAX = 80;

function installRecorder() {
  if (window.__sgFetchRecorder) return;
  const inner = window.fetch;
  if (typeof inner !== "function") return;
  window.fetch = function (input, init) {
    const url = typeof input === "string" ? input : (input && input.url) || "";
    if (url.indexOf(DIAG_ENDPOINT) >= 0) return inner.apply(this, arguments);
    const rec = {
      u: shortUrl(url),
      m: (init && init.method) || (input && input.method) || "GET",
      t0: performance.now(),
      t1: 0,
      s: 0,
      e: "",
    };
    FETCH_RING.push(rec);
    if (FETCH_RING.length > FETCH_RING_MAX) FETCH_RING.shift();
    let p;
    try {
      p = inner.apply(this, arguments);
    } catch (err) {
      rec.t1 = performance.now();
      rec.e = String((err && err.message) || err).slice(0, 120);
      throw err;
    }
    if (p && typeof p.then === "function") {
      p.then(
        (res) => {
          rec.t1 = performance.now();
          rec.s = (res && res.status) || 0;
        },
        (err) => {
          rec.t1 = performance.now();
          rec.e = String((err && err.name) || err).slice(0, 120);
        }
      );
    }
    return p;
  };
  window.__sgFetchRecorder = true;
}

function installConsoleTap() {
  if (window.__sgConsoleTap) return;
  for (const lvl of ["warn", "error"]) {
    const orig = console[lvl].bind(console);
    console[lvl] = function () {
      try {
        const msg = Array.prototype.map
          .call(arguments, (a) => (a && a.message) || String(a))
          .join(" ")
          .slice(0, 400);
        if (msg) {
          CONSOLE_RING.push({ at: performance.now(), lvl, msg });
          if (CONSOLE_RING.length > CONSOLE_RING_MAX) CONSOLE_RING.shift();
        }
      } catch (e) {
        /* ignore */
      }
      return orig.apply(null, arguments);
    };
  }
  window.__sgConsoleTap = true;
}

function installLongTaskTap() {
  if (window.__sgLongTaskTap) return;
  try {
    if (typeof PerformanceObserver === "function") {
      const po = new PerformanceObserver((list) => {
        for (const en of list.getEntries()) {
          LONG_TASKS.push({
            at: en.startTime,
            ms: Math.round(en.duration),
          });
        }
        while (LONG_TASKS.length > LONG_TASKS_MAX) LONG_TASKS.shift();
      });
      po.observe({ entryTypes: ["longtask"] });
    }
  } catch (e) {
    /* 老内核没有 longtask，忽略 */
  }
  window.__sgLongTaskTap = true;
}

let active = null; // 一次排队窗口：{ t0, batch, hbMax, apiAt, snapshots }
let hbTimer = 0;
let hbLast = 0;

function startHeartbeat(win) {
  if (hbTimer) return;
  hbLast = performance.now();
  hbTimer = setInterval(() => {
    const now = performance.now();
    const lag = now - hbLast;
    hbLast = now;
    if (active && lag > active.hbMax) active.hbMax = Math.round(lag);
  }, 100);
}

function stopHeartbeat() {
  if (!hbTimer) return;
  clearInterval(hbTimer);
  hbTimer = 0;
}

function collectWindow(t0, t1) {
  const out = {};
  const fetches = [];
  for (const r of FETCH_RING) {
    if (r.t0 >= t0 - 100 && r.t0 <= t1 + 100) {
      const end = r.t1 || performance.now();
      fetches.push({
        m: r.m,
        u: r.u,
        at: Math.round(r.t0 - t0),
        ms: Math.round(end - r.t0),
        s: r.s || undefined,
        e: r.e || undefined,
      });
    }
  }
  fetches.sort((a, b) => a.at - b.at);
  out.fetch = fetches.slice(0, 40);

  const res = [];
  try {
    for (const en of performance.getEntriesByType("resource")) {
      if (en.startTime >= t0 - 100 && en.startTime <= t1 + 100 && en.duration >= 120) {
        res.push({
          u: shortUrl(en.name),
          at: Math.round(en.startTime - t0),
          ms: Math.round(en.duration),
        });
      }
    }
  } catch (e) {
    /* ignore */
  }
  res.sort((a, b) => a.at - b.at);
  out.res = res.slice(0, 30);

  out.longtask = LONG_TASKS.filter(
    (x) => x.at >= t0 - 50 && x.at <= t1 + 50 && x.ms >= 120
  ).slice(0, 20);
  out.console = CONSOLE_RING.filter(
    (x) => x.at >= t0 - 1500 && x.at <= t1 + 1500
  )
    .slice(0, 12)
    .map((x) => ({ at: Math.round(x.at - t0), l: x.lvl, m: x.msg }));

  // 把务必上报的项放前面
  const ordered = {
    gap: out.gap,
    pending: out.pending,
    batch: out.batch,
    apiAt: out.apiAt,
    hbMax: out.hbMax,
    ua_online: navigator.onLine,
    vis: document.visibilityState,
    authFailFast: !!window.__sgAuthFailFast,
    longtask: out.longtask,
    fetch: out.fetch,
    res: out.res,
    console: out.console,
    t: new Date().toISOString(),
  };
  return ordered;
}

function report(win, pending) {
  const t1 = performance.now();
  const payload = collectWindow(win.t0, t1);
  payload.gap = Math.round(t1 - win.t0);
  payload.pending = !!pending;
  payload.batch = win.batch;
  payload.apiAt = win.apiAt ? Math.round(win.apiAt - win.t0) : null;
  payload.hbMax = win.hbMax;
  try {
    window
      .fetch(DIAG_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        keepalive: true,
      })
      .catch(() => {});
  } catch (e) {
    /* ignore */
  }
  console.info(
    "[Shanggu] 慢运行取证已上报：gap=" +
      payload.gap +
      "ms apiAt=" +
      payload.apiAt +
      "ms hbMax=" +
      payload.hbMax +
      "ms"
  );
}

function onQueueing(ev) {
  if (flagOff(DIAG_OFF_KEY)) return;
  const win = {
    t0: performance.now(),
    batch: (ev && ev.detail && ev.detail.batchCount) || 0,
    hbMax: 0,
    apiAt: 0,
  };
  active = win;
  startHeartbeat(win);
  // 20s 仍没入队就先存一份现场（之后若入队还会再报一次最终耗时）
  setTimeout(() => {
    if (active === win) report(win, true);
  }, 20000);
}

function onQueued() {
  const win = active;
  if (!win) return;
  active = null;
  stopHeartbeat();
  const gap = performance.now() - win.t0;
  if (gap >= REPORT_GAP_MS) report(win, false);
}

function installQueueHooks() {
  try {
    api.addEventListener("promptQueueing", onQueueing);
    api.addEventListener("promptQueued", onQueued);
  } catch (e) {
    /* ignore */
  }
  try {
    const orig = api.queuePrompt;
    if (typeof orig === "function" && !orig.__sgWrapped) {
      const wrapped = function () {
        if (active && !active.apiAt) active.apiAt = performance.now();
        return orig.apply(this, arguments);
      };
      wrapped.__sgWrapped = true;
      api.queuePrompt = wrapped;
    }
  } catch (e) {
    /* ignore */
  }
}

installAuthFailFast();
installRecorder();
installConsoleTap();
installLongTaskTap();
installQueueHooks();

app.registerExtension({
  name: "Shanggu.FastQueue",
  async setup() {
    // 已经装好；setup 里再检查一次，防止极少数情况下脚本被提前求值时 fetch 尚未就位
    installAuthFailFast();
    installRecorder();
    installQueueHooks();
    console.info(
      "[Shanggu] 运行加速已启用（Google 鉴权域名 2.5s 快速失败 + 慢运行取证；" +
        "关闭：localStorage.setItem('sg_auth_failfast','off') / sg_queue_diag）"
    );
  },
});
