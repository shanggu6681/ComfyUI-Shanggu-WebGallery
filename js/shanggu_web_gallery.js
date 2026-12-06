// ComfyUI-Shanggu-WebGallery — 前端扩展
// 面板：网址抓取 / 导入图片 / 导入文件夹；滚动加载；点选即等价于 LoadImage。
// 运行次数只由「单图 / 多图」一个开关决定：
//   单图 → 1 张图，运行 1 次；多图 → 每张图各提交 1 个独立 prompt，运行 N 次。
import { app } from "/scripts/app.js";
import { api } from "/scripts/api.js";

const NODE_TYPE = "ShangguWebImageGallery";
const SEL_SINGLE = "单图(点选替换)";
const SEL_MULTI = "多图(累加)";
const BASE = api.api_base || "";
// api.fetchApi 会自己补 api_base + "/api"，所以传纯路径；<img src> 走不带 /api 的直连路径
const EP = (p) => "/sg_gallery/" + p;
const FULL = (p) => BASE + "/sg_gallery/" + p;
const PRESET = "https://civitai.red/api/v1/images?limit=20";
// 检索页现在是「一个作品一张封面」，每页 60 张，这个上限约等于 25 页。
// 以前把同系列图片全部摊平，每页 200 张，两页就撞满 400 导致滚动停摆。
// MAX_TILES 只是「自动滚动」的软上限：到点先暂停，避免后台越滚越卡；
// 用户手动点「加载更多」即解除它，改为不限量继续加载，直到 SAFETY_TILES
// 这个纯防浏览器卡死的兜底值（正常浏览根本到不了）。
const MAX_TILES = 1500;
const SAFETY_TILES = 20000;
const SAVE_TILES = 3000;   // 写进 workflow 的条目上限，避免 JSON 过大

/* 面板注册表：全局 Run 拦截器用它找到画布上处于「多图 + 多选」的图库节点 */
const PANELS = new Map();

/* ------------------------------------------------------------------ 样式 */
/* 卡片风格与保存图像卡片（sg_save_image）统一：深色底 + 青绿描边 + 品牌色强调 */
const CSS = `
.sg-root{box-sizing:border-box;display:flex;flex-direction:column;gap:6px;width:100%;height:100%;
  padding:8px 9px;font:12px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#c9d6d6;
  background:rgba(0,0,0,.28);border:1px solid rgba(14,165,164,.22);border-radius:8px;}
.sg-root *{box-sizing:border-box}
.sg-root button,.sg-root input,.sg-root textarea,.sg-root select{
  font:inherit;color:#dfe9e8;background:#111617;border:1px solid #333d40;border-radius:6px;}
.sg-root button{cursor:pointer;background:#1a2123;border-color:#3a4448;color:#c9d6d6;white-space:nowrap}
.sg-root button:hover{border-color:#0ea5a4;color:#fff}
.sg-root button.sg-primary{background:#0ea5a4;border-color:#0ea5a4;color:#04201d;font-weight:600}
.sg-root button.sg-go{background:#18804a;border-color:#18804a;color:#fff;font-weight:600}
.sg-root button.sg-on{border-color:#0ea5a4;color:#7ce0dc;background:rgba(14,165,164,.14)}
.sg-root button:disabled{opacity:.45;cursor:default}
.sg-root input:focus,.sg-root textarea:focus{border-color:#0ea5a4}
.sg-tabs{display:flex;gap:4px;flex:none}
.sg-tabs button{flex:1;padding:4px 2px;font-size:11px;opacity:.75}
.sg-tabs button.sg-on{opacity:1;border-color:#0ea5a4;color:#7ce0dc}
.sg-pane{display:flex;flex-direction:column;gap:5px;flex:none}
.sg-pane[hidden]{display:none}
.sg-row{display:flex;gap:5px;align-items:center}
.sg-row input{flex:1;min-width:0}
.sg-root textarea{width:100%;height:64px;resize:vertical;font-size:11px}
.sg-quick{display:flex;gap:4px;align-items:center;font-size:10px;opacity:.8;flex-wrap:wrap}
.sg-quick button{font-size:10px;padding:2px 5px}
.sg-quick label{display:inline-flex;align-items:center;gap:3px;cursor:pointer;opacity:1;white-space:nowrap}
.sg-modes{display:flex;gap:4px;align-items:center;flex:none;flex-wrap:wrap;font-size:10px}
.sg-modes>span{opacity:.65;margin-left:3px}
.sg-modes button{font-size:10px;padding:3px 7px}
.sg-status{flex:none;min-height:16px;font-size:10.5px;opacity:.85;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sg-status.sg-err{color:#ff8a80;opacity:1}
.sg-status.sg-run{color:#7fe3a5;opacity:1;font-weight:600}
/* 关键：显式固定行高。依赖 aspect-ratio 的隐式行高在溢出 100+ 格时会被
   浏览器压缩成十几 px 的横条（图片挤在一起），这里由 JS 按实际列宽设定。 */
.sg-grid{flex:1 1 auto;min-height:120px;min-width:0;overflow-y:auto;overflow-x:hidden;display:grid;
  grid-template-columns:repeat(auto-fill,minmax(88px,1fr));
  grid-auto-rows:96px;grid-auto-flow:row;align-content:start;gap:5px;
  background:rgba(0,0,0,.18);border:1px solid var(--border-color,#444);border-radius:4px;padding:5px}
.sg-tile{position:relative;width:100%;height:100%;min-width:0;min-height:0;
  border:2px solid transparent;border-radius:4px;overflow:hidden;
  background:#111;cursor:pointer;display:flex;align-items:center;justify-content:center}
.sg-tile img{width:100%;height:100%;object-fit:cover;display:block}
.sg-tile.sg-sel{border-color:#3ea6ff;box-shadow:0 0 0 1px #3ea6ff inset}
.sg-tile.sg-broken{background:#3a2020;color:#ffb4a8;font-size:10px;text-align:center;padding:4px}
.sg-badge{position:absolute;top:2px;right:2px;min-width:17px;height:17px;line-height:17px;text-align:center;
  border-radius:9px;background:#3ea6ff;color:#fff;font-size:10px;font-weight:700;padding:0 3px}
.sg-info{position:absolute;left:0;right:0;bottom:0;background:rgba(0,0,0,.62);color:#ddd;
  font-size:9px;padding:1px 3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;opacity:0}
.sg-tile:hover .sg-info{opacity:1}
/* 检索页封面 + 点开后紧挨着的同系列图片 */
.sg-tile.sg-cover{cursor:zoom-in}
.sg-group-count{position:absolute;left:2px;top:2px;max-width:calc(100% - 4px);
  background:rgba(0,0,0,.72);color:#ffd479;font-size:9px;font-weight:700;
  padding:0 4px;border-radius:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sg-tile.sg-expanded .sg-group-count{background:#0ea5a4;color:#04201d}
.sg-tile.sg-child{box-shadow:inset 3px 0 0 #e0a44a}
.sg-collapse{position:absolute;right:2px;bottom:2px;z-index:2;cursor:pointer;
  background:rgba(0,0,0,.78);color:#fff;font-size:9px;padding:1px 4px;border-radius:3px}
.sg-collapse:hover{background:#c0392b}
.sg-footer{display:flex;gap:4px;flex:none}
.sg-footer button{flex:1;font-size:10.5px;padding:4px 2px}
.sg-adv{flex:none;font-size:10.5px;max-height:150px;overflow:auto}
.sg-adv summary{cursor:pointer;opacity:.8;padding:2px 0}
.sg-adv-grid{display:grid;grid-template-columns:78px 1fr;gap:3px 5px;padding:4px 0;align-items:center}
.sg-adv-grid label{opacity:.8;white-space:nowrap}
.sg-adv-grid input,.sg-adv-grid select{width:100%;font-size:10.5px;padding:2px 4px}
.sg-hint{font-size:10px;opacity:.75;line-height:1.5}
.sg-hint code{color:#7ce0dc}
.sg-bookmark{display:inline-block;margin-top:2px;color:#7ce0dc;text-decoration:underline;cursor:grab}
/* 「加载内容」榜单选择 */
.sg-rank{display:flex;gap:5px;align-items:center;font-size:10.5px;flex:1 1 320px;min-width:0}
.sg-rank[hidden]{display:none}
.sg-rank label{opacity:.75;white-space:nowrap;font-size:10px}
.sg-load-options[hidden]{display:none}
.sg-rank.sg-only{flex-basis:100%}
/* 网站设置（右下角齿轮打开） */
.sg-sites{flex:none;border:1px solid var(--border-color,#4a4a4a);border-radius:4px;
  padding:5px;background:rgba(0,0,0,.16);font-size:10.5px}
.sg-sites[hidden]{display:none}
.sg-sites-title{display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;font-weight:600}
.sg-sites-title span{opacity:.85}
.sg-sites-list{display:flex;flex-direction:column;gap:3px;max-height:150px;overflow:auto;margin-bottom:4px}
.sg-site-row{display:flex;gap:3px;align-items:center}
.sg-site-row input{min-width:0;flex:1;font-size:10.5px;padding:2px 4px}
.sg-site-row input.sg-site-name{flex:0 0 80px;font-weight:600}
.sg-site-row button{flex:none;font-size:10px;padding:2px 5px}
.sg-site-row button.sg-del:hover{border-color:#e05a5a;color:#ff9a9a}
.sg-sites-add{display:flex;gap:3px;align-items:center}
.sg-sites-add input{min-width:0;flex:1;font-size:10.5px;padding:2px 4px}
.sg-sites-add input.sg-add-name{flex:0 0 80px}
.sg-sites-msg{min-height:13px;font-size:10px;opacity:.7;margin-top:2px}
`;

function injectCSS() {
  if (document.getElementById("sg-gallery-css")) return;
  const s = document.createElement("style");
  s.id = "sg-gallery-css";
  s.textContent = CSS;
  document.head.appendChild(s);
}

/* ------------------------------------------------------------------ 工具 */
async function postJSON(path, body) {
  const r = await api.fetchApi(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    timeoutMs: 120000,
  });
  return await r.json();
}

function parseFiles(raw) {
  try {
    const v = JSON.parse(raw || "[]");
    return Array.isArray(v) ? v : [];
  } catch (e) {
    return [];
  }
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

/* --------------------------------------------- 循环执行：一次 Run => N 次
 * ComfyUI 单次 prompt 是一张静态 DAG，节点本身没法「回头」重跑下游。
 * 真正跑 N 遍的唯一稳妥办法是提交 N 个独立 prompt。
 *
 * 触发条件只看「单图 / 多图」：单图天然就是 1 次，不拦截；多图且选中
 * 2 张以上才扇出。以前还有一个「逐张 / 批量」开关，那是重复且自相矛盾的
 * ——「批量一次」把 N 张塞进一个 IMAGE 批次里，工作流其实只跑 1 次。
 *
 * 拦截点在 app.queuePrompt（不是 api.queuePrompt）：每轮临时把
 * selected_files 改成单张，再串行调用原始 queuePrompt(…, 1, …)。
 * 每一轮都是完整的一次提交（graphToPrompt、beforeQueued、job 记录、
 * processingQueue 复位全部走原生流程），所以不会卡在进度状态机里。
 */
let fanoutBusy = false;

function findLoopTarget() {
  const graph = app.graph;
  const nodes = graph && (graph._nodes || graph.nodes);
  const alive = Array.isArray(nodes) ? nodes : null;
  for (const p of PANELS.values()) {
    if (!p) continue;
    if (alive && !alive.includes(p.node)) continue;
    // 单图 = 1 次运行（不拦截）；多图 + 2 张以上才拆成 N 次
    if (p.getSelectMode() === SEL_MULTI && p.getState().selected.length > 1) return p;
  }
  return null;
}

/** 运行提交成功后自动取消所有已点选的图片。
 *  本次提交经过的图库节点全部清空（工作流里放多个节点时也不会漏），
 *  但图库网格本身保留，用户可以接着点下一批，不用重新搜索。 */
function clearSubmittedSelections() {
  for (const p of PANELS.values()) {
    if (!p || typeof p.clearSelection !== "function") continue;
    if (p.getState().selected.length === 0) continue;
    try {
      p.clearSelection("已提交运行 · 选区已自动清空，可继续点选新图");
    } catch (e) {
      console.warn("[ShangguWebGallery] 清空选区失败:", e);
    }
  }
}

function installRunLoop() {
  if (app.__sgGalleryRunLoop) return;
  if (typeof app.queuePrompt !== "function") {
    console.warn("[ShangguWebGallery] app.queuePrompt 不可用，多图逐张执行不可用；请用单图模式或检查前端版本");
    return;
  }
  app.__sgGalleryRunLoop = true;
  const original = app.queuePrompt.bind(app);

  app.queuePrompt = async function (number, batchCount = 1, options = {}) {
    if (fanoutBusy) return original(number, batchCount, options);
    const target = findLoopTarget();
    let result = null;
    let submitted = false;

    if (!target) {
      // 单图（或只选了 1 张）：走原生提交，成功后照样清空选区
      result = await original(number, batchCount, options);
      submitted = true;
    } else {
      const files = target.getState().selected.slice();
      const n = files.length;
      // 插队(-1)要倒序提交，队列里的实际执行顺序才等于点选顺序
      const order = number === -1 ? files.slice().reverse() : files;
      let last = null, done = 0;
      fanoutBusy = true;
      try {
        target.progress(0, n);
        for (const one of order) {
          target.setOverride(JSON.stringify([one]));
          last = await original(number, 1, options);
          done += 1;
          target.progress(done, n);
        }
        result = last;
        submitted = true;
      } catch (err) {
        console.error("[ShangguWebGallery] 循环执行失败:", err);
        if (done === 0) {
          result = await original(number, batchCount, options);
          submitted = true;
        } else {
          // 已经提交了一部分，也算跑过，选区一样清空
          result = last;
          submitted = true;
        }
      } finally {
        target.setOverride(null);
        fanoutBusy = false;
        setTimeout(() => target.progress(0, 0), 2500);
      }
    }

    // 必须放在扇出的 finally 之后：override 已复位，这里写 "[]" 才不会被恢复覆盖
    if (submitted) clearSubmittedSelections();
    return result;
  };
}

/* ------------------------------------------------------------------ 面板 */
function buildPanel(node) {
  const root = el("div", "sg-root");

  // 阻止事件冒泡到画布，否则拖节点/缩放画布/快捷键会抢走输入
  ["pointerdown", "mousedown", "mouseup", "click", "dblclick", "contextmenu", "wheel", "keydown"].forEach((ev) => {
    root.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });
  });

  const tabs = el("div", "sg-tabs");
  const tabDefs = [["url", "网址抓取"], ["import", "导入图片"], ["folder", "导入文件夹"]];
  const tabBtns = {};
  const panes = {};
  tabDefs.forEach(([key, label]) => {
    const b = el("button", key === "url" ? "sg-on" : "", label);
    b.onclick = () => {
      Object.entries(tabBtns).forEach(([k, v]) => v.classList.toggle("sg-on", k === key));
      Object.entries(panes).forEach(([k, v]) => (v.hidden = k !== key));
      // 「导入图片 / 导入文件夹」：点页签本身就直接弹文件/文件夹选择框，
      // 不再叠加额外的按钮；fileInput/dirInput 在下方定义，点击时已初始化
      if (key === "import") setTimeout(() => fileInput.click(), 0);
      if (key === "folder") setTimeout(() => dirInput.click(), 0);
    };
    tabBtns[key] = b;
    tabs.appendChild(b);
  });
  root.appendChild(tabs);

  /* --- 网址抓取 --- */
  const paneUrl = el("div", "sg-pane");
  const rowUrl = el("div", "sg-row");
  const urlInput = el("input");
  urlInput.type = "text";
  urlInput.placeholder = "https://… 页面或 JSON API 地址";
  const btnSearch = el("button", "sg-primary", "搜索");
  rowUrl.append(urlInput, btnSearch);
  const quick = el("div", "sg-quick");
  quick.appendChild(el("span", "", "快捷:"));
  // 快捷按钮来自网站设置；默认只提供 civitai 和 prompthero。
  // 网站列表只存本机浏览器 localStorage，不写进工作流 JSON。
  const quickBtns = el("span", "sg-quick");
  quickBtns.style.display = "inline-flex";
  quick.appendChild(quickBtns);
  paneUrl.append(rowUrl, quick);

  /* --- 加载内容1（榜单/排序）与加载内容2（分类/模型）--- */
  const rankRow = el("div", "sg-rank");
  rankRow.appendChild(el("label", "", "加载内容1:"));
  const rankSel = el("select");
  rankRow.appendChild(rankSel);
  const topicRow = el("div", "sg-rank");
  topicRow.appendChild(el("label", "", "加载内容2:"));
  const topicSel = el("select");
  topicRow.appendChild(topicSel);
  const loadOptionsRow = el("div", "sg-row sg-load-options");
  loadOptionsRow.append(rankRow, topicRow);
  paneUrl.appendChild(loadOptionsRow);

  const RANK_OPTIONS = {
    civitai: [
      ["newest", "最新上传"], ["week", "周榜 · 最多赞"],
      ["month", "月榜 · 最多赞"], ["year", "年榜 · 最多赞"],
      ["all", "总榜 · 最多赞"], ["reactions", "最多点赞(全部)"],
      ["comments", "最多评论"], ["collected", "最多收藏"],
    ],
    prompthero: [
      ["newest", "最新作品"],
      ["favorites", "最多收藏"], ["views", "最多浏览"],
    ],
    aitag: [
      ["newest", "最新作品"], ["month", "本月榜"],
      ["month_real", "当月实时榜"], ["month_prev", "上月榜"],
      ["month_old", "往期榜"],
    ],
  };
  const TOPIC_OPTIONS = {
    civitai: [
      ["tag:111768", "动物"], ["tag:4", "动漫"],
      ["tag:5998", "海滩"], ["tag:5186", "卡通"],
      ["tag:5132", "猫"], ["tag:2397", "漫画"],
      ["tag:334", "角色扮演"], ["tag:499", "赛博朋克"],
      ["tag:2539", "狗"], ["tag:5499", "龙"],
      ["tag:2040", "精灵"], ["tag:5207", "奇幻"],
      ["tag:5140", "兽人"], ["tag:6976", "女仆"],
      ["tag:413", "日本漫画"], ["tag:482", "机甲"],
      ["tag:5668", "怪物"], ["tag:1441", "肖像"],
      ["tag:5248", "写实"], ["tag:6594", "机器人"],
      ["tag:1949", "自拍"], ["tag:1776", "蒸汽朋克"],
    ],
    prompthero: [
      ["cat:portraits", "分类 · 人像"],
      ["cat:photography", "分类 · 摄影"],
      ["cat:anime", "分类 · 动漫"],
      ["cat:fashion", "分类 · 时尚"],
      ["cat:concept-art", "分类 · 概念艺术"],
      ["cat:architecture", "分类 · 建筑"],
      ["cat:landscapes", "分类 · 风景"],
      ["cat:logo-icon-design", "分类 · 标志 / 图标 / 设计"],
      ["cat:interior-design", "分类 · 室内设计"],
      ["cat:3d-renders", "分类 · 3D / 渲染"],
      ["cat:character-design", "分类 · 角色设计"],
      ["model:ChatGPT Image", "提供商 · GPT / ChatGPT Image"],
      ["model:Midjourney", "提供商 · Midjourney"],
      ["model:Stable Diffusion", "提供商 · Stable Diffusion"],
      ["model:DALL-E", "提供商 · DALL·E"],
      ["model:Flux", "提供商 · FLUX"],
      ["model:Ideogram", "提供商 · Ideogram"],
      ["model:Nano Banana", "提供商 · Nano Banana"],
      ["model:Seedream", "提供商 · Seedream"],
      ["model:Grok Image", "提供商 · Grok Image"],
    ],
  };
  const PH_PATHS = {
    newest: "/search", favorites: "/search", views: "/search",
  };
  function promptHeroRankFromUrl(value) {
    try {
      const u = new URL(value);
      const sort = u.searchParams.get("sort");
      if (sort === "favorites" || sort === "views") return sort;
    } catch (e) {}
    return "";
  }
  function promptHeroTopicFromUrl(value) {
    try {
      const u = new URL(value);
      const category = u.searchParams.get("category");
      if (category) return "cat:" + category;
      const model = u.searchParams.get("model");
      if (model) return "model:" + model;
    } catch (e) {}
    return "";
  }
  function applyPromptHeroRank(value) {
    const path = PH_PATHS[value] || "/search";
    const sort = value === "favorites" || value === "views" ? value : "";
    try {
      const u = new URL(urlInput.value || "https://prompthero.com/search");
      u.pathname = path;
      u.searchParams.delete("sort");
      u.searchParams.delete("page");
      if (sort) u.searchParams.set("sort", sort);
      urlInput.value = u.toString();
      rememberUrl(urlInput.value);
    } catch (e) {}
  }
  function civitaiTopicFromUrl(value) {
    try {
      const u = new URL(value);
      const tags = u.searchParams.get("tags") || u.searchParams.get("tag");
      if (tags) return "tag:" + tags.split(",")[0];
    } catch (e) {}
    return "";
  }
  function applySiteTopic(value) {
    try {
      const u = new URL(urlInput.value);
      u.searchParams.delete("page");
      if (state.siteKind === "prompthero") {
        u.searchParams.delete("category");
        u.searchParams.delete("model");
        if (value.startsWith("cat:")) u.searchParams.set("category", value.slice(4));
        if (value.startsWith("model:")) u.searchParams.set("model", value.slice(6));
      } else if (state.siteKind === "civitai") {
        u.searchParams.delete("tags");
        u.searchParams.delete("tag");
        if (value.startsWith("tag:")) u.searchParams.set("tags", value.slice(4));
      }
      urlInput.value = u.toString();
      rememberUrl(urlInput.value);
    } catch (e) {}
  }
  function syncLoadOptionsRow() {
    loadOptionsRow.hidden = rankRow.hidden && topicRow.hidden;
    rankRow.classList.toggle("sg-only", topicRow.hidden);
    topicRow.classList.toggle("sg-only", rankRow.hidden);
  }
  function fillRankOptions(kind) {
    const opts = RANK_OPTIONS[kind] || [];
    rankSel.innerHTML = "";
    opts.forEach(([v, t]) => {
      const o = el("option", "", t);
      o.value = v;
      rankSel.appendChild(o);
    });
    rankRow.hidden = opts.length === 0;
    syncLoadOptionsRow();
    const saved = (state && state.rankByKind && state.rankByKind[kind]) || "";
    if (saved && opts.some((x) => x[0] === saved)) rankSel.value = saved;
  }
  function fillTopicOptions(kind) {
    const opts = TOPIC_OPTIONS[kind] || [];
    topicSel.innerHTML = "";
    const all = el("option", "", kind === "prompthero" ? "全部（不限分类 / 提供商）" : "全部（不限内容分类）");
    all.value = "";
    topicSel.appendChild(all);
    opts.forEach(([v, t]) => {
      const o = el("option", "", t);
      o.value = v;
      topicSel.appendChild(o);
    });
    topicRow.hidden = opts.length === 0;
    syncLoadOptionsRow();
    const saved = (state && state.topicByKind && state.topicByKind[kind]) || "";
    if (saved && opts.some((x) => x[0] === saved)) topicSel.value = saved;
  }

  /* --- 网站设置（右下角齿轮打开） --- */
  const sitesBox = el("div", "sg-sites");
  sitesBox.hidden = true;
  const sitesTitle = el("div", "sg-sites-title");
  sitesTitle.appendChild(el("span", "", "网站设置（名称会显示在快捷栏）"));
  const btnSitesClose = el("button", "", "收起");
  sitesTitle.appendChild(btnSitesClose);
  sitesBox.appendChild(sitesTitle);
  const sitesList = el("div", "sg-sites-list");
  sitesBox.appendChild(sitesList);
  const sitesAdd = el("div", "sg-sites-add");
  const addName = el("input"); addName.placeholder = "名称"; addName.className = "sg-add-name";
  const addUrl = el("input"); addUrl.placeholder = "https://… 网址";
  const btnAddSite = el("button", "", "添加");
  sitesAdd.append(addName, addUrl, btnAddSite);
  sitesBox.appendChild(sitesAdd);
  const sitesMsg = el("div", "sg-sites-msg", "");
  sitesBox.appendChild(sitesMsg);
  paneUrl.appendChild(sitesBox);

  panes.url = paneUrl;

  /* --- 导入图片：点页签即弹选择框，选完直接进下方图库网格并默认选中 --- */
  const paneImport = el("div", "sg-pane");
  const fileInput = el("input");
  fileInput.type = "file";
  fileInput.accept = "image/jpeg,image/png,image/webp,image/bmp,image/gif";
  fileInput.multiple = true;
  fileInput.hidden = true;
  paneImport.append(fileInput);
  paneImport.appendChild(el("div", "sg-hint",
    "点「导入图片」选择文件（可多选）；图片会出现在下方图库并处于选中状态，点「▶ 运行」即可。"));
  paneImport.hidden = true;
  panes.import = paneImport;

  /* --- 导入文件夹：点页签即弹文件夹选择框，整包进图库、默认全选 --- */
  const paneFolder = el("div", "sg-pane");
  const dirInput = el("input");
  dirInput.type = "file";
  dirInput.setAttribute("webkitdirectory", "");
  dirInput.hidden = true;
  paneFolder.append(dirInput);
  paneFolder.appendChild(el("div", "sg-hint",
    "点「导入文件夹」选择文件夹；里面所有图片会出现在下方图库并全部选中，点「▶ 运行」逐张循环。"));
  paneFolder.hidden = true;
  panes.folder = paneFolder;

  root.append(paneUrl, paneImport, paneFolder);

  /* --- 导入的上传与选图逻辑 --- */
  async function uploadFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) =>
      /\.(jpe?g|png|webp|bmp|gif)$/i.test(f.name));
    if (!files.length) { setStatus("没有可导入的图片（支持 jpg / png / webp / bmp / gif）", true); return []; }
    const out = [];
    for (let i = 0; i < files.length; i++) {
      setStatus(`正在导入 ${i + 1}/${files.length}: ${files[i].name}`);
      const fd = new FormData();
      fd.append("files", files[i], files[i].name);
      try {
        const resp = await api.fetchApi(EP("import"), { method: "POST", body: fd });
        if (!resp.ok) {
          setStatus(`导入失败 (HTTP ${resp.status})` +
            (resp.status === 404 ? "：后端导入接口不存在，请重启 ComfyUI 后再试" : ""), true);
          continue;
        }
        const j = await resp.json();
        if (j.ok && j.items && j.items.length) {
          out.push(...j.items.map((x) => ({
            filename: x.filename, url: "file:" + x.filename, local: true,
            prompt: "", id: "", name: x.name || x.filename,
            title: x.name || x.filename, width: x.width || 0, height: x.height || 0,
          })));
        } else if (j.error) {
          setStatus("导入失败: " + j.error, true);
        }
      } catch (e) {
        setStatus("导入失败: " + e, true);
      }
    }
    return out;
  }

  function adoptImported(entries) {
    if (!entries.length) return 0;
    // 先进下方图库网格（和网页抓到的图同一个区域，插到最前），local 项走 /view 缩略图
    appendItems(entries.map((e) => ({ ...e })), { ignoreLimit: true, prepend: true });
    syncRowHeight();
    if (entries.length > 1 && selectMode() === SEL_SINGLE) setSelectMode(SEL_MULTI);
    if (selectMode() === SEL_SINGLE) {
      const e = entries[entries.length - 1];   // 单图语义：最后一张替换当前选图
      state.selected = [e];
      state.selectedByUrl = new Map([[e.url, e]]);
    } else {
      for (const e of entries) {               // 多图/文件夹：默认全部选中
        if (!state.selectedByUrl.has(e.url)) {
          state.selected.push(e);
          state.selectedByUrl.set(e.url, e);
        }
      }
    }
    syncWidget();
    refreshBadges();
    return state.selected.length;
  }

  fileInput.onchange = async () => {
    const entries = await uploadFiles(fileInput.files);
    if (entries.length) {
      const n = adoptImported(entries);
      setStatus(`已导入 ${entries.length} 张图片（下方图库已全部选中）` +
        (n > 1 ? `，点「▶ 运行」逐张循环 ${n} 次` : "，点「▶ 运行」开始"), false);
    }
    // 回到「网址抓取」页签，网格是共享的，导入结果不会被切走
    fileInput.value = "";
  };
  dirInput.onchange = async () => {
    const entries = await uploadFiles(dirInput.files);
    if (entries.length) {
      const n = adoptImported(entries);
      setStatus(`已导入文件夹里 ${entries.length} 张图片（下方图库已全部选中）` +
        (n > 1 ? `，点「▶ 运行」逐张循环 ${n} 次` : "，点「▶ 运行」开始"), false);
    }
    dirInput.value = "";
  };

  /* --- 唯一的开关：单图 / 多图，同时决定运行次数 --- */
  const modeBar = el("div", "sg-modes");
  modeBar.appendChild(el("span", "", "选图"));
  const btnSingle = el("button", "", "单图");
  const btnMulti = el("button", "", "多图");
  modeBar.append(btnSingle, btnMulti);
  modeBar.appendChild(el("span", "", "单图=运行 1 次 · 多图=每张各跑 1 次"));
  root.appendChild(modeBar);

  const status = el("div", "sg-status", "就绪：填写网址后点「搜索」");
  const grid = el("div", "sg-grid");
  const footer = el("div", "sg-footer");
  const btnRun = el("button", "sg-go", "▶ 运行");
  const btnMore = el("button", "", "加载更多");
  const btnAll = el("button", "", "全选可见");
  const btnClear = el("button", "", "清空选择");
  const btnSites = el("button", "", "⚙ 网站");
  btnSites.title = "管理常用网站（名称 + 网址），名称会显示在上方快捷栏；列表只存本机浏览器，不写进工作流";
  footer.append(btnRun, btnMore, btnAll, btnClear, btnSites);
  root.append(status, grid, footer);

  /* --- 高级设置 --- */
  const adv = el("details", "sg-adv");
  adv.appendChild(el("summary", "", "高级设置（Cookie / 代理 / 分页 / 正则）"));
  const advGrid = el("div", "sg-adv-grid");
  const fields = {};
  const defs = [
    ["cookie", "Cookie", "留空；被 Cloudflare/登录拦截时，从浏览器 DevTools 复制整条 Cookie"],
    ["ua", "User-Agent", "留空用默认 Chrome UA；填 Cookie 时 UA 要和浏览器一致"],
    ["referer", "Referer", "留空自动用站点根地址"],
    ["proxy", "代理", "http://127.0.0.1:10808 或 socks5://127.0.0.1:10808"],
    ["page_template", "分页模板", "静态站翻页用，如 ?page={page}；JSON API 一般留空自动用 nextPage"],
    ["url_regex", "URL 正则", "可选。特殊站点自定义提取规则，第一个捕获组是图片地址"],
    ["per_page", "每页上限", "200"],
    ["content_filter", "内容过滤", "sfw"],
  ];
  defs.forEach(([k, label, ph]) => {
    advGrid.appendChild(el("label", "", label));
    let inp;
    if (k === "content_filter") {
      inp = el("select");
      inp.innerHTML = '<option value="sfw">不显示 NSFW</option><option value="all">全显示</option><option value="nsfw">仅有 NSFW</option>';
      inp.title = "Civitai / PromptHero 按站点标记过滤；其他网站只能识别响应中明确提供的 NSFW 标记";
      inp.dataset.kind = "select";
    } else {
      inp = el("input");
      inp.type = "text";
      inp.placeholder = ph;
      if (k === "per_page") inp.value = "200";
    }
    inp.dataset.key = k;
    fields[k] = inp;
    advGrid.appendChild(inp);
  });
  adv.appendChild(advGrid);
  const advHint = el("div", "sg-hint",
    "提示：aitag / PromptHero / civitai 会自动切到同站 JSON 接口；检索页若按作品聚合，每个作品只显示 1 张封面，" +
    "点封面才在它后面紧挨着展开同系列图片（仅 aitag 会展开，且每张内容不同）。" +
    "PromptHero 每个作品只显示 1 张（同图的多个尺寸变体已忽略）；aitag 固定 18+。" +
    "要抓其他网站，在网址框粘贴网址，" +
    "或用右下角「⚙ 网站」按钮把它加入快捷栏（列表只存本机浏览器，不写进工作流）。" +
    "滚动到 1500 格会自动暂停，此时点「加载更多」即可无视上限继续加载；重新搜索会恢复软上限。" +
    "运行次数只看「单图 / 多图」：单图一次只跑 1 张；多图按点选顺序，每张图各提交一次独立运行，" +
    "队列里会依次出现 N 个任务，属正常现象。运行提交成功后会自动清空已选图片，可直接点下一批。");
  adv.appendChild(advHint);
  root.appendChild(adv);

  const setStatus = (msg, isErr = false, running = false) => {
    status.textContent = msg;
    status.classList.toggle("sg-err", !!isErr);
    status.classList.toggle("sg-run", !!running);
  };

  const w = (name) => (node.widgets || []).find((x) => x.name === name);

  const state = {
    sid: (node.properties.sg_session || ("sg" + Math.random().toString(36).slice(2, 10))),
    items: (node.properties.sg_items || []).slice(0, SAVE_TILES),
    childItems: [],      // 已点开的同系列图片（只显示在封面后面，不算检索页条目）
    selected: [],
    selectedByUrl: new Map(),
    hasMore: false,
    loading: false,
    page: 0,
    autoChained: 0,      // 滚动没被撑开时自动续拉的次数
    rewriteHint: "",
    truncated: false,
    unlimited: false,    // 手动点过「加载更多」后解除软上限，本次搜索内一直有效
    override: null,      // 循环执行期间临时写入 prompt 的单张 JSON
    runTotal: 0,
    runDone: 0,
    rankByKind: {},      // 每个站点上次选的加载内容，切换站点时保留
    topicByKind: {},
    siteKind: "",        // civitai / prompthero / 空
  };
  // 用 Set 去重：解除上限后可能上万条，数组的 some() 会退化成 O(n²)
  state.seenUrls = new Set(state.items.map((x) => x && x.url).filter(Boolean));
  node.properties.sg_session = state.sid;

  function collectSettings() {
    const s = {};
    Object.entries(fields).forEach(([k, inp]) => { s[k] = inp.value; });
    s.content_filter = fields.content_filter.value;
    s.safe_only = s.content_filter === "sfw";
    s.r18 = true;
    s.rank = rankSel.value || "newest";
    s.topic = topicSel.value || "";
    try { s.per_page = Math.max(1, Math.min(400, parseInt(s.per_page || "200", 10))); }
    catch (e) { s.per_page = 200; }
    node.properties.sg_settings = s;
    return s;
  }

  function restoreSettings() {
    const s = node.properties.sg_settings || {};
    Object.entries(fields).forEach(([k, inp]) => {
      if (k === "content_filter") {
        const saved = ["sfw", "all", "nsfw"].includes(s.content_filter) ? s.content_filter : "";
        inp.value = saved || (s.safe_only === false ? "all" : "sfw");
      } else if (s[k] !== undefined && s[k] !== null) {
        inp.value = String(s[k]);
      }
    });
  }

  const SITES_KEY = "sg_gallery_sites_v4";
  const PINNED_SITES = [
    { name: "prompthero", url: "https://prompthero.com/search", kind: "prompthero", pinned: true },
    { name: "aitag", url: "https://aitag.win/", kind: "aitag", pinned: true },
  ];
  const DEFAULT_SITES = [
    { name: "civitai", url: "https://civitai.com/images", kind: "civitai" },
    ...PINNED_SITES,
  ];
  let sites = [];
  function loadSites() {
    let arr = null;
    try { arr = JSON.parse(localStorage.getItem(SITES_KEY) || "null"); } catch (e) {}
    if (!Array.isArray(arr)) {
      for (const key of ["sg_gallery_sites_v3", "sg_gallery_sites_v2", "sg_gallery_sites_v1"]) {
        try { arr = JSON.parse(localStorage.getItem(key) || "null"); } catch (e) {}
        if (Array.isArray(arr) && arr.length) break;
      }
      if (Array.isArray(arr)) {
        arr = arr.filter((x) => x && {
          civitai: 1, prompthero: 1, aitag: 1,
        }[kindOfUrl(x.url)]);
      }
    }
    if (!Array.isArray(arr) || !arr.length) arr = DEFAULT_SITES;
    sites = arr.filter((x) => x && /^https?:\/\//i.test(x.url))
      .map((x) => {
        const url = String(x.url);
        return {
          name: String(x.name || "网站").slice(0, 24), url,
          kind: kindOfUrl(url), pinned: !!x.pinned,
        };
      });
    for (const p of PINNED_SITES) {
      const found = sites.find((s) => s.kind === p.kind);
      if (found) found.pinned = true;
      else sites.push({ ...p });
    }
    sites.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
    saveSites();
  }
  function saveSites() {
    // 只写 localStorage：绝不写 node.properties，网站列表不进工作流
    try { localStorage.setItem(SITES_KEY, JSON.stringify(sites)); } catch (e) {}
  }
  function kindOfUrl(u) {
    try {
      const host = new URL(u).hostname.toLowerCase().replace(/^www\./, "");
      if (host === "civitai.com" || host === "civitai.red") return "civitai";
      if (host === "prompthero.com") return "prompthero";
      if (host === "aitag.win") return "aitag";
    } catch (e) {}
    return "";
  }
  function detectSiteKind() {
    const k = kindOfUrl(urlInput.value);
    if (k === state.siteKind && rankSel.options.length && k !== "prompthero") return;
    state.siteKind = k;
    const savedRank = state.rankByKind[k] || "";
    const savedTopic = state.topicByKind[k] || "";
    fillRankOptions(k);
    fillTopicOptions(k);
    if (k === "prompthero") {
      const urlRank = promptHeroRankFromUrl(urlInput.value);
      if (urlRank && rankSel.querySelector('option[value="' + urlRank + '"]')) rankSel.value = urlRank;
      else if (savedRank) rankSel.value = savedRank;
      const urlTopic = promptHeroTopicFromUrl(urlInput.value);
      if (urlTopic && topicSel.querySelector('option[value="' + urlTopic + '"]')) topicSel.value = urlTopic;
      else if (savedTopic) topicSel.value = savedTopic;
    } else {
      const urlTopic = civitaiTopicFromUrl(urlInput.value);
      if (urlTopic && topicSel.querySelector('option[value="' + urlTopic + '"]')) topicSel.value = urlTopic;
      else if (savedTopic) topicSel.value = savedTopic;
      if (savedRank) rankSel.value = savedRank;
    }
  }
  function renderQuickButtons() {
    quickBtns.innerHTML = "";
    sites.forEach((site) => {
      const b = el("button", "", site.name);
      b.title = site.url;
      b.onclick = () => {
        urlInput.value = site.url;
        rememberUrl(site.url);
        detectSiteKind();
        if (state.siteKind === "prompthero") {
          applyPromptHeroRank(rankSel.value);
          applySiteTopic(topicSel.value);
        }
        doFetch(true);
      };
      quickBtns.appendChild(b);
    });
  }
  function renderSitesList() {
    sitesList.innerHTML = "";
    sites.forEach((site, idx) => {
      const rowEl = el("div", "sg-site-row");
      const nameInp = el("input", "sg-site-name");
      nameInp.value = site.name;
      nameInp.placeholder = "名称";
      const urlInp = el("input");
      urlInp.value = site.url;
      urlInp.placeholder = "https://…";
      const btnSave = el("button", "", "保存");
      btnSave.onclick = () => {
        const nm = nameInp.value.trim() || ("网站" + (idx + 1));
        const uu = urlInp.value.trim();
        if (!/^https?:\/\//i.test(uu)) { sitesMsg.textContent = "网址需以 http:// 或 https:// 开头"; return; }
        sites[idx] = { name: nm, url: uu, kind: kindOfUrl(uu), pinned: !!site.pinned };
        saveSites(); renderQuickButtons(); renderSitesList();
        sitesMsg.textContent = "已保存 " + nm + "（只存本机浏览器）";
      };
      const btnDel = el("button", "sg-del", "×");
      btnDel.title = site.pinned ? "内置站点，不能删除（网址可改）" : "删除这个网站";
      btnDel.onclick = () => {
        if (site.pinned) { sitesMsg.textContent = "内置快捷站点（PromptHero / aitag）不能删除，网址可改"; return; }
        sites.splice(idx, 1);
        saveSites(); renderQuickButtons(); renderSitesList();
        sitesMsg.textContent = "已删除";
      };
      rowEl.append(nameInp, urlInp, btnSave, btnDel);
      sitesList.appendChild(rowEl);
    });
  }
  btnAddSite.onclick = () => {
    const nm = addName.value.trim() || ("网站" + (sites.length + 1));
    const uu = addUrl.value.trim();
    if (!/^https?:\/\//i.test(uu)) { sitesMsg.textContent = "网址需以 http:// 或 https:// 开头"; return; }
    sites.push({ name: nm, url: uu, kind: kindOfUrl(uu) });
    addName.value = ""; addUrl.value = "";
    saveSites(); renderQuickButtons(); renderSitesList();
    sitesMsg.textContent = "已添加 " + nm + "，点上方快捷按钮即可打开（只存本机浏览器）";
  };
  btnSites.onclick = () => {
    const show = sitesBox.hidden;
    sitesBox.hidden = !show;
    if (show) { renderSitesList(); sitesMsg.textContent = ""; }
  };
  btnSitesClose.onclick = () => { sitesBox.hidden = true; };
  rankSel.onchange = () => {
    state.rankByKind[state.siteKind] = rankSel.value;
    if (state.siteKind === "prompthero") applyPromptHeroRank(rankSel.value);
    rememberUrl(urlInput.value.trim());
    doFetch(true);
  };
  topicSel.onchange = () => {
    state.topicByKind[state.siteKind] = topicSel.value;
    applySiteTopic(topicSel.value);
    rememberUrl(urlInput.value.trim());
    doFetch(true);
  };

  const currentSerialized = () =>
    state.override != null ? state.override : JSON.stringify(state.selected);

  function syncWidget() {
    const ww = w("selected_files");
    if (ww && state.override == null) ww.value = JSON.stringify(state.selected);
    node.properties.sg_selected = state.selected;
    node.properties.sg_items = state.items.slice(0, SAVE_TILES);
    node.setDirtyCanvas(true, true);
    updateStatus();
  }

  function selectMode() {
    const sm = w("select_mode");
    return (sm && sm.value) || node.properties.sg_select_mode || SEL_SINGLE;
  }

  function syncModeButtons() {
    const single = selectMode() === SEL_SINGLE;
    btnSingle.classList.toggle("sg-on", single);
    btnMulti.classList.toggle("sg-on", !single);
    const n = Math.max(1, state.selected.length);
    btnRun.textContent = single ? "▶ 运行(1 次)" : "▶ 运行(" + n + " 次)";
    btnRun.title = single
      ? "把当前选中的这一张图当作 LoadImage，完整工作流运行 1 次"
      : "按点选顺序，每张图各提交 1 个独立 prompt，完整工作流运行 N 次";
  }

  function updateStatus() {
    if (state.runTotal > 0) {
      setStatus(`多图执行中 ${state.runDone}/${state.runTotal} · 每张图各跑一次完整工作流`, false, true);
      // 进度状态期间也要刷新按钮，否则此时切换单/多图会让运行次数文案过期
      syncModeButtons();
      return;
    }
    const single = selectMode() === SEL_SINGLE;
    const sm = single ? "单图(点哪个换哪个)" : "多图(可累加)";
    const run = single
      ? "运行 1 次"
      : `每张各运行 1 次(共 ${Math.max(1, state.selected.length)} 次)`;
    const capNote = state.truncated
      ? (state.items.length >= SAFETY_TILES
          ? ` · 已达浏览器安全上限 ${SAFETY_TILES} 张，重新搜索可重置`
          : " · 已达自动滚动上限，点「加载更多」可无视上限继续")
      : (state.unlimited ? " · 已解除上限(不限量)" : "");
    setStatus(
      `已加载 ${state.items.length} 张 · 已选 ${state.selected.length} 张 · ${sm} · ${run}` +
      (state.childItems.length ? " · 已展开 " + state.childItems.length + " 张同系列" : "") +
      (state.hasMore ? " · 向下滚动继续加载" : "") +
      capNote + state.rewriteHint
    );
    if (btnMore) {
      btnMore.textContent = state.items.length >= SAFETY_TILES ? "已达安全上限"
        : state.truncated ? "加载更多(解除上限)"
        : (state.unlimited ? "加载更多(不限)" : "加载更多");
      btnMore.title = state.truncated
        ? "已到自动滚动的软上限，点这里解除上限并继续加载下一页"
        : "手动加载下一页（无视 1500 格软上限）";
    }
    syncModeButtons();
  }

  /* 按实际列宽固定 grid 行高，保证每格都是正方形，绝不被压成横条 */
  function syncRowHeight() {
    let cw = 0;
    const first = grid.querySelector(".sg-tile");
    if (first) cw = first.offsetWidth || first.clientWidth || 0;
    if (!cw) {
      const inner = grid.clientWidth - 10;
      cw = Math.max(64, Math.min(140, Math.floor(inner / 4)));
    }
    const row = Math.max(64, Math.round(cw));
    if (grid.__sgRow !== row) {
      grid.__sgRow = row;
      grid.style.gridAutoRows = row + "px";
    }
    return row;
  }

  function refreshBadges() {
    [...grid.children].forEach((tile) => {
      const u = tile.dataset.url;
      const entry = state.selectedByUrl.get(u);
      const idx = entry ? state.selected.indexOf(entry) : -1;
      tile.classList.toggle("sg-sel", idx >= 0);
      let b = tile.querySelector(".sg-badge");
      if (idx >= 0) {
        if (!b) { b = el("div", "sg-badge"); tile.appendChild(b); }
        b.textContent = String(idx + 1);
      } else if (b) b.remove();
    });
  }

  /** 造一个缩略图格子。
   *  it.group_id 存在时是检索页封面（点击 = 展开同系列）；
   *  opts.child 时是展开出来的同系列图片（点击 = 正常点选）。 */
  function makeTile(it, opts = {}) {
    const tile = el("div", "sg-tile");
    tile.dataset.url = it.url;
    const gid = opts.child ? "" : (it.group_id || "");
    const total = Number(it.group_total || 0);
    tile.title = (it.title || "") + (it.prompt ? "\n" + it.prompt.slice(0, 200) : "") +
      (gid && total > 1 ? "\n▸ 点击展开这个作品的其余 " + (total - 1) + " 张图" : "");
    const img = el("img");
    img.loading = "lazy";
    if (it.local) {
      // 本机导入的图片：已在 input 目录，直接用 ComfyUI 原生 /view 出缩略图
      img.src = "/view?filename=" + encodeURIComponent(it.filename || "") +
        "&type=input&subfolder=";
    } else {
      const ref = it.referer ? "&referer=" + encodeURIComponent(it.referer) : "";
      img.src = FULL("thumb?session_id=" + encodeURIComponent(state.sid) +
                     "&w=320&url=" + encodeURIComponent(it.thumb || it.url)) + ref;
    }
    img.onerror = () => {
      img.remove();
      tile.classList.add("sg-broken");
      tile.textContent = "缩略图加载失败\n(原图仍可点选)";
    };
    tile.appendChild(img);
    if (it.title || it.width) {
      tile.appendChild(el("div", "sg-info",
        (it.title ? it.title + "  " : "") + (it.width ? it.width + "×" + it.height : "")));
    }
    if (gid) {
      tile.classList.add("sg-cover");
      tile.dataset.group = gid;
      tile.dataset.total = String(total);
      if (total > 1) tile.appendChild(el("div", "sg-group-count", "1/" + total + " 张"));
      tile.onclick = () => onCoverClick(it, tile);
    } else {
      if (opts.child) {
        tile.classList.add("sg-child");
        tile.dataset.groupChild = opts.groupId || "";
      }
      tile.onclick = () => toggleSelect(it);
    }
    return tile;
  }

  function appendItems(items, opts = {}) {
    // 自动滚动守软上限；手动点「加载更多」(ignoreLimit) 或已解除上限时只看安全兜底
    const cap = (opts.ignoreLimit || state.unlimited) ? SAFETY_TILES : MAX_TILES;
    for (const it of items) {
      if (!it || !it.url) continue;
      if (!opts.fromRestore && state.seenUrls.has(it.url)) continue;
      if (state.items.length >= cap) { state.truncated = true; break; }
      state.seenUrls.add(it.url);
      if (opts.prepend) {
        // 导入的图片永远插到最前面，刷新即可见，不用往下翻
        state.items.unshift(it);
        grid.insertBefore(makeTile(it), grid.firstChild);
      } else {
        state.items.push(it);
        grid.appendChild(makeTile(it));
      }
    }
    syncRowHeight();
    refreshBadges();
    updateStatus();
  }

  /** 点检索页封面：把该作品其余图片紧挨着插到封面后面，未点开的作品保持折叠。 */
  async function onCoverClick(it, tile) {
    if (tile.dataset.expanded === "1" || !it.group_id || Number(it.group_total || 0) <= 1) {
      // 已展开 / 普通图 / 单图作品：就是普通的点选，不必请求展开
      await toggleSelect(it);
      return;
    }
    if (tile.dataset.expanding === "1") return;
    const gid = String(it.group_id);
    tile.dataset.expanding = "1";
    setStatus("正在展开这个作品的全部图片…");
    let children = Array.isArray(it.children) ? it.children : [];
    if (!children.length) {
      try {
        const r = await postJSON(EP("expand"), {
          work_id: gid, session_id: state.sid,
          settings: collectSettings(), origin: (urlInput.value || "").trim(),
        });
        if (!r.ok) {
          setStatus(r.error || "展开失败", true);
          tile.dataset.expanding = "";
          return;
        }
        children = r.items || [];
      } catch (e) {
        setStatus("展开失败: " + e, true);
        tile.dataset.expanding = "";
        return;
      }
    }
    tile.dataset.expanding = "";
    const rest = children.filter((c) => c && c.url && c.url !== it.url);
    if (rest.length) {
      const anchor = tile.nextSibling;   // 一直插到同一个锚点前 => 顺序与作品页一致
      const childCap = state.unlimited ? SAFETY_TILES : MAX_TILES + 600;
      for (const c of rest) {
        if (grid.children.length >= childCap) break;
        grid.insertBefore(makeTile(c, { child: true, groupId: gid }), anchor);
        state.childItems.push(c);
      }
      tile.dataset.expanded = "1";
      tile.classList.add("sg-expanded");
      const badge = tile.querySelector(".sg-group-count");
      if (badge) badge.textContent = "共 " + children.length + " 张";
      const btn = el("div", "sg-collapse", "× 收起");
      btn.onclick = (e) => { e.stopPropagation(); collapseGroup(tile, gid); };
      tile.appendChild(btn);
    }
    syncRowHeight();
    refreshBadges();
    // 保留原来的习惯：点一下就把这张封面载入工作流，同时展开同系列供挑选
    await toggleSelect(it);
  }

  function collapseGroup(tile, gid) {
    [...grid.children].forEach((n) => {
      if (n.dataset && n.dataset.groupChild === gid) {
        state.childItems = state.childItems.filter((x) => x.url !== n.dataset.url);
        n.remove();
      }
    });
    tile.dataset.expanded = "";
    tile.classList.remove("sg-expanded");
    const badge = tile.querySelector(".sg-group-count");
    if (badge) badge.textContent = "1/" + (tile.dataset.total || "?") + " 张";
    const btn = tile.querySelector(".sg-collapse");
    if (btn) btn.remove();
    syncRowHeight();
    refreshBadges();
    updateStatus();
  }

  async function toggleSelect(it) {
    if (state.selectedByUrl.has(it.url)) {
      const entry = state.selectedByUrl.get(it.url);
      state.selectedByUrl.delete(it.url);
      state.selected = state.selected.filter((x) => x !== entry);
      syncWidget();
      refreshBadges();
      return;
    }
    // 本机导入的图片已在 input 目录，不需要走 /select 下载，直接登记选区
    if (it.local) {
      const entry = { filename: it.filename, url: it.url,
                      prompt: it.prompt || "", id: it.id || "" };
      if (selectMode() === SEL_SINGLE) {
        state.selected = [entry];
        state.selectedByUrl = new Map([[it.url, entry]]);
      } else {
        state.selected.push(entry);
        state.selectedByUrl.set(it.url, entry);
      }
      syncWidget();
      refreshBadges();
      return;
    }
    setStatus("正在下载选中图片到 input 目录…");
    try {
      const r = await postJSON(EP("select"), {
        url: it.url, session_id: state.sid, settings: collectSettings(),
        referer: it.referer || "",
      });
      if (!r.ok) { setStatus("下载失败: " + (r.error || "未知错误"), true); return; }
      const entry = {
        filename: r.filename, url: it.url,
        prompt: it.prompt || "", id: it.id || "",
      };
      if (selectMode() === SEL_SINGLE) {
        // 单图开关：点哪个换哪个，永远只保留最后点的这一张
        state.selected = [entry];
        state.selectedByUrl = new Map([[it.url, entry]]);
      } else {
        state.selected.push(entry);
        state.selectedByUrl.set(it.url, entry);
      }
      syncWidget();
      refreshBadges();
    } catch (e) {
      setStatus("下载失败: " + e, true);
    }
  }

  function nearGridBottom() {
    return grid.scrollTop + grid.clientHeight >= grid.scrollHeight - 160;
  }

  async function doFetch(reset, opts = {}) {
    const ignoreLimit = !!opts.ignoreLimit;
    if (state.loading) return;
    // 手动点「加载更多」时，即便软上限把 hasMore 置成 false 也照样继续拉一页
    if (!reset && !ignoreLimit && (!state.hasMore || state.truncated)) return;
    if (ignoreLimit && state.items.length >= SAFETY_TILES) {
      setStatus(`已达浏览器安全上限 ${SAFETY_TILES} 张，请重新搜索`, true);
      return;
    }
    if (ignoreLimit) {
      state.unlimited = true;     // 用户明确要继续，本次搜索内不再受 1500 格约束
      state.truncated = false;
      state.hasMore = true;       // 之前可能正好因为撞上限被置 false
    }
    state.loading = true;
    btnMore.disabled = true;
    if (reset) {
      grid.innerHTML = "";
      state.items = [];
      state.childItems = [];
      state.seenUrls.clear();
      state.hasMore = true;
      state.page = 0;
      state.autoChained = 0;
      state.truncated = false;
      state.unlimited = false;    // 重新搜索恢复默认的软上限
    }
    setStatus("正在抓取网页…");
    try {
      const r = await postJSON(EP("fetch"), {
        session_id: state.sid,
        url: urlInput.value.trim(),
        reset: !!reset,
        settings: collectSettings(),
      });
      if (!r.ok) {
        // 后端分页游标只存在内存里，ComfyUI 重启后会丢；点「加载更多」时给个明确指引
        const stale = !reset && /请先填写网址/.test(r.error || "");
        setStatus(stale ? "后端分页会话已失效（通常是 ComfyUI 重启过），请重新点「搜索」"
                        : (r.error || "抓取失败"), true);
        state.hasMore = false;
      } else {
        state.rewriteHint = r.rewritten ? " · 已自动改用该站的 JSON 接口" : "";
        appendItems(r.items || [], { ignoreLimit });
        state.hasMore = !!r.has_more && !state.truncated;
        state.page = r.page || 0;
        if (r.message && !(r.items || []).length) setStatus(r.message, false);
        else updateStatus();
        state.autoChained = 0;
      }
    } catch (e) {
      setStatus("请求失败: " + e, true);
      state.hasMore = false;
    } finally {
      state.loading = false;
      btnMore.disabled = false;
    }
    // 搜索页不足一屏或没有新图时，浏览器不会发滚动事件，需主动续拉。
    // 先检查下一页的上限，避免抓取后才被截断。
    if (
      (!reset || grid.scrollHeight > 0) && state.hasMore && !state.truncated &&
      (nearGridBottom() || grid.scrollHeight <= grid.clientHeight)
    ) {
      state.autoChained += 1;
      if (state.autoChained <= 12) setTimeout(() => doFetch(false), 80);
    } else {
      state.autoChained = 0;
    }
  }

  grid.addEventListener("scroll", () => {
    state.autoChained = 0;         // 用户真的滚动了，续拉计数重新开始
    if (!state.loading && state.hasMore && !state.truncated && nearGridBottom()) {
      doFetch(false);
    }
  }, { passive: true });
  const gridObserver = new ResizeObserver(() => {
    state.autoChained = 0;
    if (nearGridBottom() || grid.scrollHeight <= grid.clientHeight) doFetch(false);
  });
  gridObserver.observe(grid);

  function rememberUrl(value) {
    const ww = w("site_url");
    if (ww) ww.value = value;
    node.properties.sg_url = value;
  }
  btnSearch.onclick = () => { rememberUrl(urlInput.value.trim()); detectSiteKind(); doFetch(true); };
  urlInput.onchange = () => { rememberUrl(urlInput.value.trim()); detectSiteKind(); };
  // 手动点「加载更多」永远无视 1500 格软上限，哪怕状态栏已经提示到顶
  btnMore.onclick = () => doFetch(false, { ignoreLimit: true });

  /* --- 模式开关 --- */
  function setSelectMode(v) {
    const sm = w("select_mode");
    if (sm) sm.value = v;
    node.properties.sg_select_mode = v;
    if (v === SEL_SINGLE && state.selected.length > 1) {
      const keep = state.selected[0];
      state.selected = [keep];
      state.selectedByUrl = new Map(keep.url ? [[keep.url, keep]] : []);
      syncWidget();
      refreshBadges();
    }
    updateStatus();
  }
  btnSingle.onclick = () => setSelectMode(SEL_SINGLE);
  btnMulti.onclick = () => setSelectMode(SEL_MULTI);

  /* --- 运行按钮：与 ComfyUI 的 Run 走同一条链路，多图时自动扇出 --- */
  btnRun.onclick = async () => {
    if (!state.selected.length) {
      setStatus("没有已选图片：请在下方图库点选，或用「导入图片 / 导入文件夹」导入", true);
      return;
    }
    if (state.runTotal > 0) { setStatus("本轮执行尚未结束，请稍候", true); return; }
    console.log("[ShangguWebGallery] 运行:", selectMode(),
      state.selected.map((x) => x.filename || x.url));
    try {
      await app.queuePrompt(0, 1, {});
    } catch (e) {
      console.error("[ShangguWebGallery] 运行失败:", e);
      setStatus("执行失败: " + e, true);
    }
  };

  btnAll.onclick = async () => {
    // 「全选可见」隐含多选意图，自动切到多图模式
    if (selectMode() === SEL_SINGLE) setSelectMode(SEL_MULTI);
    for (const it of state.items.concat(state.childItems)) {
      if (state.selected.length >= SAFETY_TILES) break;   // 只防极端情况，不再按软上限截断
      if (!state.selectedByUrl.has(it.url)) await toggleSelect(it);
    }
  };
  /** 清空选区（保留图库网格）。note 只在「运行后自动清空」时传，手动清空不弹提示。 */
  function clearSelection(note) {
    if (state.override != null) return;   // 扇出进行中，别动选区
    state.selected = [];
    state.selectedByUrl.clear();
    const sw = w("selected_files");
    if (sw) sw.value = "[]";
    node.properties.sg_selected = [];
    syncWidget();          // 同步 widget 值 / properties / 状态栏
    refreshBadges();       // 去掉每个格子上的序号和选中框
    if (note) setStatus(note, false);
  }
  btnClear.onclick = () => clearSelection();

  // 从工作流恢复：widget 值与 properties 双保险
  function restore() {
    const ww = w("selected_files");
    const saved = parseFiles(ww ? ww.value : "[]");
    const props = Array.isArray(node.properties.sg_selected) ? node.properties.sg_selected : [];
    const chosen = saved.length ? saved : props;
    state.selected = chosen.filter((x) => x && (x.filename || x.url));
    state.selectedByUrl = new Map(state.selected.filter((x) => x.url).map((x) => [x.url, x]));
    const sw = w("site_url");
    urlInput.value = (sw && sw.value) || node.properties.sg_url || PRESET;
    restoreSettings();
    // 站点列表 + 快捷按钮 + 榜单联动（站点只从 localStorage 读，不进工作流）
    loadSites();
    renderQuickButtons();
    const savedSettings = node.properties.sg_settings || {};
    const restoredKind = kindOfUrl(urlInput.value);
    const savedRank = String(savedSettings.rank || "");
    const savedTopic = String(savedSettings.topic || "");
    if (restoredKind === "prompthero" && savedRank.startsWith("cat:")) {
      state.topicByKind.prompthero = savedRank;
      state.rankByKind.prompthero = "newest";
    } else {
      if (savedRank) state.rankByKind[restoredKind] = savedRank;
      if (savedTopic) state.topicByKind[restoredKind] = savedTopic;
    }
    state.siteKind = "";
    detectSiteKind();
    if (node.properties.sg_select_mode) {
      const sm = w("select_mode");
      if (sm) sm.value = node.properties.sg_select_mode;
    }
    // 单图模式下旧工作流可能残留多张选中图，恢复时收敛到 1 张
    if (selectMode() === SEL_SINGLE && state.selected.length > 1) {
      state.selected = state.selected.slice(0, 1);
      state.selectedByUrl = new Map(
        state.selected.filter((x) => x.url).map((x) => [x.url, x])
      );
      const sw0 = w("selected_files");
      if (sw0) sw0.value = JSON.stringify(state.selected);
    }
    // 从工作流恢复时先清空 items，否则 appendItems 的去重会把它们全跳过，
    // 网格会变成空白；封面只存 group_id，点开时由 /expand 现场取回同系列。
    const savedItems = (node.properties.sg_items || []).slice(0, SAVE_TILES);
    state.items = [];
    state.childItems = [];
    state.seenUrls.clear();
    grid.innerHTML = "";
    // 存了 3000 张就全部还原，别再被 1500 软上限砍掉一半
    state.unlimited = savedItems.length > MAX_TILES;
    appendItems(savedItems, { fromRestore: true, ignoreLimit: state.unlimited });
    syncModeButtons();
    updateStatus();
  }

  const origConfigure = node.onConfigure;
  node.onConfigure = function () {
    const r = origConfigure ? origConfigure.apply(this, arguments) : undefined;
    try { restore(); } catch (e) { console.warn("[ShangguWebGallery] restore:", e); }
    return r;
  };

  // 隐藏只给程序用的 widget（值仍会随工作流保存并进入 prompt）
  // multi_mode 是旧版「逐张 / 批量」留下的占位参数，值已完全不被读取，
  // 保留它只为了让老工作流的 widgets_values 顺序不错位。
  ["selected_files", "site_url", "multi_mode"].forEach((name) => {
    const ww = w(name);
    if (ww) ww.hidden = true;
  });
  // graphToPrompt 优先读 serializeValue；循环执行期间必须让它读到单张覆盖值
  const selWidget = w("selected_files");
  if (selWidget) {
    selWidget.serializeValue = () => currentSerialized();
    selWidget.beforeQueued = () => { selWidget.value = currentSerialized(); };
  }

  // 节点上的原始 combo 也保持双向同步
  const selModeWidget = w("select_mode");
  if (selModeWidget) {
    const origCb = selModeWidget.callback;
    selModeWidget.callback = function () {
      if (origCb) origCb.apply(this, arguments);
      setSelectMode(selModeWidget.value);
    };
  }

  /* 供全局 Run 拦截器使用的接口 */
  const panelApi = {
    node,
    grid,                 // 容器尺寸变化时可手动校准
    syncRowHeight,
    getState: () => state,
    getSelectMode: selectMode,
    clearSelection: (note) => clearSelection(note),
    setOverride(v) {
      state.override = v;
      const sw = w("selected_files");
      if (sw) sw.value = currentSerialized();
    },
    progress(done, total) {
      state.runDone = done;
      state.runTotal = total;
      if (total > 0) {
        setStatus(`多图执行中 ${done}/${total} · 每张图各跑一次完整工作流`, false, true);
      } else {
        updateStatus();
      }
    },
  };
  const key = node.id != null ? String(node.id) : "sg" + Math.random().toString(36).slice(2);
  PANELS.set(key, panelApi);
  const origRemoved = node.onRemoved;
  node.onRemoved = function () {
    PANELS.delete(key);
    if (node.__sgRO) { try { node.__sgRO.disconnect(); } catch (e) {} }
    return origRemoved ? origRemoved.apply(this, arguments) : undefined;
  };

  // 容器宽度变化时（列数变化）重新计算行高
  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(() => syncRowHeight());
    ro.observe(root);
    node.__sgRO = ro;
  }

  restore();
  return root;
}

/* ---------------------------------------------- 修复 DOM 覆盖层「半宽」
 * ComfyUI 新版前端把 DOM widget 画在独立 HTML 覆盖层上，覆盖层宽度由
 *   (widget.width ?? node.width) - margin*2
 * 决定，而 widget.width 常常在 widget 创建时按节点当时的默认宽度（约 210）
 * 缓存下来。之后节点被 setSize 拉宽、从工作流恢复尺寸、或面板内容重排触发
 * 重新布局，这个值都不会跟着更新 —— 面板就停在半宽，右边留一大块空白。
 * 对策：让 widget.width 始终跟随节点真实宽度，并在启动初期校验覆盖层实际
 * 宽度，前端若仍算错就直接把容器撑开。
 */
function installWidthGuard(node, dw, root) {
  const targetWidth = () => {
    const a = node.size && node.size[0];
    if (typeof a === "number" && a > 0) return a;
    const b = node.width;
    return typeof b === "number" && b > 0 ? b : 0;
  };
  const sync = () => {
    const nw = targetWidth();
    if (!nw) return;
    try { if (dw.width !== nw) dw.width = nw; } catch (e) { /* 只读属性则走兜底 */ }
    const mns = dw.options && dw.options.minNodeSize;
    if (Array.isArray(mns) && mns[0] !== nw) {
      dw.options.minNodeSize = [nw, mns[1] || 560];
    }
  };
  sync();

  const prevDraw = node.onDrawForeground;
  node.onDrawForeground = function () {
    sync();
    return prevDraw ? prevDraw.apply(this, arguments) : undefined;
  };
  const prevResize = node.onResize;
  node.onResize = function () {
    const r = prevResize ? prevResize.apply(this, arguments) : undefined;
    sync();
    return r;
  };

  let ticks = 0;
  const timer = setInterval(() => {
    sync();
    const host = root.parentElement;
    const nw = targetWidth();
    if (host && nw > 0) {
      const scale = (app.canvas && app.canvas.ds && app.canvas.ds.scale) || 1;
      const expectCss = (nw - 20) * scale;
      const actual = host.getBoundingClientRect().width;
      if (expectCss > 0 && actual > 0 && actual < expectCss * 0.8) {
        host.style.width = nw - 20 + "px";
        host.style.maxWidth = "none";
      }
    }
    if (++ticks >= 40) clearInterval(timer);
  }, 150);
}

/** 前端 queuePrompt 会读 graphToPrompt() 结果的 .output；cg-use-everywhere 的
 *  call_function_with_modified_graph 把真实序列化异常吞掉后返回 undefined，
 *  于是用户看到的是误导性的 "Cannot read properties of undefined (reading 'output')"。
 *  这里在扩展 setup 之后（setTimeout，保证包在其他插件最外层）再包一道，
 *  把空结果翻译成明确的提示。 */
function guardGraphToPrompt() {
  if (typeof app.graphToPrompt !== "function" || app.__sgGtpGuard) return;
  app.__sgGtpGuard = true;
  const gtp = app.graphToPrompt.bind(app);
  app.graphToPrompt = async function (...args) {
    const r = await gtp(...args);
    if (r == null) {
      console.error("[ShangguWebGallery] graphToPrompt 返回了空值：真实的序列化异常" +
        "已被 cg-use-everywhere 插件吞掉。请按 F12 打开控制台，把红色的错误日志" +
        "（Logger 输出）发出来即可定位。");
      throw new Error(
        "工作流序列化失败：真实报错被 cg-use-everywhere 插件吞掉了。" +
        "请按 F12 打开浏览器控制台，把红色的错误日志（Logger 输出）发出来即可定位。"
      );
    }
    return r;
  };
}

/* ------------------------------------------------------------------ 注册 */
app.registerExtension({
  name: "Shanggu.WebImageGallery",
  async setup() {
    injectCSS();
    installRunLoop();
    // 延后到所有扩展 setup 完成，确保我们包在其他插件（尤其 cg-use-everywhere）最外层
    setTimeout(guardGraphToPrompt, 0);
  },
  async nodeCreated(node) {
    const cls = node.comfyClass || (node.constructor && node.constructor.comfyClass) || node.type;
    if (cls !== NODE_TYPE) return;
    injectCSS();
    // 先定好最终尺寸，再创建 DOM widget，让覆盖层按 460 而不是默认 210 初始化
    node.setSize([460, 720]);
    const root = buildPanel(node);
    const dw = node.addDOMWidget("gallery_panel", "sg_gallery", root, {
      serialize: false,
      hideOnZoom: false,
      getMinHeight: () => 520,
    });
    dw.serialize = false;
    dw.computeLayoutSize = () => ({ minHeight: 520, minWidth: 420 });
    dw.options = dw.options || {};
    dw.options.minNodeSize = [420, 600];
    installWidthGuard(node, dw, root);
    node.setDirtyCanvas(true, true);
  },
});
