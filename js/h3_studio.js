// Интерфейс нод Neron H3 Models v2 и Neron H3 Engine v2 в том же стиле, что «AutoPrompter + камера»:
// русский/английский, режим эксперта, помощь, сброс. Модели и тонкие настройки спрятаны в эксперте.
// Безопасность сохранённых значений: настоящие виджеты остаются и хранят значения, служебный блок
// добавляется В КОНЕЦ и не сохраняется (serialize:false). Значения читаются и пишутся только по ИМЕНИ виджета.
import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import {
  ensureCss, el, button, relabel, langBar, section, slider, number, select, toggle,
  showHelp, hideWidget, wget, wset, tr,
} from "./h3_common.js";

const NODE_MODELS = "NeronH3ModelsV2";
const NODE_ENGINE = "NeronH3EngineV2";
const COL = { main: "#2f5d8a", size: "#6a4c93", steps: "#7a5a2e", mem: "#4a5568", model: "#3d6b5a", setup: "#2f5d8a" };
const fmtGB = (b) => (b ? (b / 1e9).toFixed(1) + " " + tr(["ГБ", "GB"]) : "");

// ---------------------------------------------------------------------------------------------
// Подгонка высоты ноды под содержимое (та же схема, что у «AutoPrompter + камера» v0.7):
// блок сообщает рамке ноды только МИНИМАЛЬНУЮ высоту = высота содержимого, выше тянуть можно свободно.
// Высоту ноды мы меняем лишь при смене содержимого (эксперт, новый вход, язык), один раз и никогда
// во время перетаскивания.
function makeFit(node, root, scroll) {
  const PAD = 10;
  const MAX_MIN_H = 1000;
  let natH = 0;
  let lastMin = 0;
  let raf = 0;
  let tries = 0;
  let ownSet = false;
  let lastUserResize = 0;
  let pendingForce = false;
  const contentH = () => {
    const kids = Array.from(root.children).filter((c) => c.style.display !== "none");
    let h = 0;
    kids.forEach((c) => { h += (c === scroll ? c.scrollHeight : c.offsetHeight); });
    const gap = parseFloat(getComputedStyle(root).rowGap) || 0;
    return Math.ceil(h + gap * Math.max(0, kids.length - 1));
  };
  const nodeMinH = () => { try { return Math.ceil(node.computeSize()[1]); } catch (e) { return 0; } };
  const origResize = node.onResize;
  node.onResize = function () {
    if (!ownSet) lastUserResize = performance.now();
    return origResize?.apply(this, arguments);
  };
  const userResizing = () => performance.now() - lastUserResize < 250;
  function fitNode(force) {
    if (!node.graph) return;
    const need = nodeMinH();
    if (!need) return;
    const prev = lastMin || need;
    lastMin = need;
    const curH = node.size[1];
    let h = force ? need : curH + (need - prev);
    if (h < need) h = need;
    if (Math.abs(h - curH) < 1) return;
    ownSet = true;
    try { node.setSize([node.size[0], h]); } catch (e) { /* ignore */ } finally { ownSet = false; }
    node.graph?.setDirtyCanvas?.(true, true);
  }
  function settle(force) {
    if (force) pendingForce = true;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      if (!node.graph) return;
      if (!root.isConnected || !root.clientWidth) { if (tries++ < 40) settle(false); return; }
      tries = 0;
      if (!pendingForce && userResizing()) { setTimeout(() => settle(false), 150); return; }
      natH = contentH();
      const f = pendingForce;
      pendingForce = false;
      fitNode(f);
    });
  }
  return {
    settle,
    scheduleFit: () => settle(false),
    minHeight: () => Math.min(MAX_MIN_H, Math.max(60, natH + PAD)),
    keepSavedSize: () => { pendingForce = false; },
    dispose: () => cancelAnimationFrame(raf),
  };
}

// Общий каркас: скрыть настоящие виджеты, собрать корень, подключить жизненный цикл ноды.
function hideAll(node) {
  const wmap = {};
  (node.widgets || []).forEach((w) => { wmap[w.name] = w; });
  Object.keys(wmap).forEach((n) => hideWidget(wmap[n]));
  return wmap;
}

// ---------------------------------------------------------------------------------------------
// Neron H3 Models v2
const HELP_MODELS_RU = `🧩 Neron H3 Models v2

Что делает: говорит движку H3, с какими файлами работать (основная модель, текстовый кодировщик, два VAE, турбо-LoRA).

КАК НАЧАТЬ (для новичка)
Ничего настраивать не нужно. При открытии графа нода сама проверяет файлы. Если чего-то не хватает и файл есть в каталоге Comfy-Org/MiniMax-H3, он докачивается сам. Прогресс виден в блоке сверху. Если связь оборвётся, начатое сохраняется и докачка продолжится с того же места.

ЭКСПЕРТ
Видно, какие именно файлы выбраны и есть ли они на диске, можно выбрать другие. Выбор любого файла из списка, которого нет на диске, запустит его докачку, если он есть в каталоге.

КНОПКИ
⬇ Докачать: запустить докачку вручную (например, после ошибки сети).
Сброс: вернуть стандартный набор файлов H3.

ВАЖНО
Файлы, которых нет в каталоге (например, ваши собственные), сами не скачиваются: нода только скажет, что файла нет и в какую папку его положить.`;

const HELP_MODELS_EN = `🧩 Neron H3 Models v2

What it does: tells the H3 engine which files to use (main model, text encoder, two VAEs, turbo LoRA).

GETTING STARTED
Nothing to set up. When the graph opens, the node checks the files. If something is missing and it exists in the Comfy-Org/MiniMax-H3 catalog, it downloads by itself. Progress shows at the top. If the connection drops, the partial file is kept and the download resumes from the same place.

EXPERT
Shows exactly which files are chosen and whether they are on disk, and lets you pick others. Choosing a file from the list that is not on disk starts its download if it is in the catalog.

BUTTONS
⬇ Download: start the download by hand (for example after a network error).
Reset: return to the standard H3 file set.

NOTE
Files that are not in the catalog (for example your own) are never downloaded: the node only tells you the file is missing and which folder it belongs in.`;

const ROLES = [
  { k: "unet", w: "unet_model", name: ["Основная модель", "Main model"] },
  { k: "clip", w: "clip_model", name: ["Текст (CLIP)", "Text encoder (CLIP)"] },
  { k: "vae_video", w: "vae_video_model", name: ["Видео-VAE", "Video VAE"] },
  { k: "vae_audio", w: "vae_audio_model", name: ["Аудио-VAE", "Audio VAE"] },
  { k: "turbo_lora", w: "turbo_lora_model", name: ["Турбо-LoRA", "Turbo LoRA"] },
];

function buildModels(node) {
  ensureCss();
  const wmap = hideAll(node);
  const vals = (name) => (wmap[name]?.options?.values) || [];
  const get = (name) => wget(node, name)?.value;
  const set = (name, v) => { wset(node, name, v); refresh(); poll(true); };
  const isExpert = () => node.properties?.neron_expert !== false;  // Shanggu: 模型选择默认展开
  const setExpert = (v) => { node.properties = node.properties || {}; node.properties.neron_expert = !!v; layout(); refresh(); };

  const root = el("div", "nf-root ap");
  const scroll = el("div", "nf-scroll");
  root.append(langBar(), scroll);
  const fit = makeFit(node, root, scroll);
  const expEls = [];

  // ---------- для всех: короткий итог и прогресс
  const sum = el("div", "ap-stat");
  const sumIc = el("span", "ic"), sumTx = el("span", "tx");
  sum.append(sumIc, sumTx);
  const bar = el("div", "ap-bar"); const barIn = el("div"); bar.appendChild(barIn);
  const progTx = el("div", "ap-note");
  const errTx = el("div", "ap-err");
  scroll.append(sum, bar, progTx, errTx);

  // ---------- переключатель эксперта
  const tgl = toggle(["🔧 Режим эксперта / 🔧 Expert mode"], (v) => setExpert(v));
  scroll.append(tgl.row);

  // ---------- эксперт: файлы, состояние и выбор
  const addExp = (...els) => { els.forEach((e) => { scroll.appendChild(e); expEls.push(e); }); };
  const stat = {};
  const ctl = {};
  const mkStat = (k) => {
    const r = el("div", "ap-stat");
    const ic = el("span", "ic"), tx = el("span", "tx"), sz = el("span", "sz");
    r.append(ic, tx, sz); stat[k] = { r, ic, tx, sz };
    return r;
  };
  const rows = [section(["МОДЕЛИ H3 / H3 MODELS"], COL.model)];
  ROLES.forEach((r) => {
    ctl[r.k] = select(r.name, vals(r.w), (v) => set(r.w, v));
    rows.push(mkStat(r.k), ctl[r.k].row);
  });
  const btnGet = button(["⬇ Докачать недостающее / ⬇ Download what is missing"], () => startInstall(), "small");
  const rowBtns = el("div", "nf-btns"); rowBtns.append(btnGet);
  const note = el("div", "ap-note");
  note.dataset.t = JSON.stringify(["Недостающие файлы из каталога Comfy-Org/MiniMax-H3 докачиваются сами при открытии графа и перед запуском. Начатое при обрыве не теряется.",
    "Missing files from the Comfy-Org/MiniMax-H3 catalog download by themselves when the graph opens and before a run. A partial download is kept if the connection drops."]);
  note.textContent = JSON.parse(note.dataset.t)[0];
  addExp(...rows, rowBtns, note);

  // ---------- низ
  const foot = el("div", "nf-btns");
  foot.append(
    button(["❓ Помощь / ❓ Help"], () => showHelp((getLang() === "zh" && window.NeronZH?.HELP?.models ? window.NeronZH.HELP.models : HELP_MODELS_RU), HELP_MODELS_EN)),
    button(["↺ Сброс / ↺ Reset"], () => {
      const d = cur.s?.defaults;
      if (d) ROLES.forEach((r) => { if (d[r.k] && wmap[r.w]) wset(node, r.w, d[r.k]); });
      refresh(); poll(true);
    }, "warn"),
  );
  root.appendChild(foot);

  function layout() {
    expEls.forEach((e) => { e.style.display = isExpert() ? "" : "none"; });
    fit.settle(false);
    node.graph?.setDirtyCanvas?.(true, true);
  }

  // ---------- значения и состояние
  const cur = {};
  function refresh() {
    ROLES.forEach((r) => ctl[r.k].set(get(r.w) ?? ""));
    tgl.set(isExpert());
    relabel(root);
    paintStatus();
  }

  function startInstall() {
    const body = {};
    ROLES.forEach((r) => { body[r.k] = get(r.w) || ""; });
    api.fetchApi("/neron_h3/install", { method: "POST", body: JSON.stringify(body) }).then(() => poll(true));
  }

  function paintStatus() {
    const s = cur.s;
    const put = (k, ic, t, sz) => { stat[k].ic.textContent = ic; stat[k].tx.textContent = t; stat[k].sz.textContent = sz || ""; };
    if (!s) { sumIc.textContent = "…"; sumTx.textContent = tr(["Проверяю файлы H3…", "Checking H3 files…"]); return; }
    const inst = s.install || {};
    const busy = !!inst.running;
    let allOk = true, canFetch = false, unknownMissing = false;
    ROLES.forEach((r) => {
      const f = s.files?.[r.k];
      if (!f) return;
      if (!f.ok) { allOk = false; if (f.known) canFetch = true; else unknownMissing = true; }
      const hint = f.ok ? "" : (f.known ? "" : " — " + tr(["положите файл в models/", "put the file in models/"]) + f.kind);
      const szTxt = f.ok ? "" : (fmtGB(f.size) + (f.part ? " · " + tr(["докачка", "resume"]) : ""));
      put(r.k, f.ok ? "✅" : (f.known ? "⬇" : "❌"), tr(r.name) + ": " + f.name + hint, szTxt);
    });
    // автодокачка: один раз на набор выбранных файлов при открытии графа
    const key = ROLES.map((r) => get(r.w) || "").join("|");
    if (!allOk && canFetch && !busy && node._h3AutoKey !== key) {
      node._h3AutoKey = key;
      startInstall();
    }
    if (busy) { sumIc.textContent = "⬇"; sumTx.textContent = tr(["Докачиваю файлы H3…", "Downloading H3 files…"]); }
    else if (allOk) { sumIc.textContent = "✅"; sumTx.textContent = tr(["Все модели H3 на месте", "All H3 models are in place"]); }
    else if (canFetch) { sumIc.textContent = "⬇"; sumTx.textContent = tr(["Не хватает файлов, докачаю сама", "Some files are missing, downloading by itself"]); }
    else if (unknownMissing) { sumIc.textContent = "❌"; sumTx.textContent = tr(["Не хватает файлов. Откройте режим эксперта", "Some files are missing. Open expert mode"]); }
    btnGet.disabled = busy || !canFetch;
    const pct = inst.total ? Math.min(100, Math.round(inst.done * 100 / inst.total)) : 0;
    bar.style.display = busy ? "" : "none";
    barIn.style.width = pct + "%";
    if (busy) {
      progTx.textContent = tr(["Скачиваю ", "Downloading "]) + (inst.file || "") + " · " + (inst.count > 1 ? inst.index + "/" + inst.count + " · " : "")
        + pct + "% · " + (inst.speed / 1e6).toFixed(1) + " " + tr(["МБ/с", "MB/s"]);
    } else if (inst.stage === "done" && Date.now() / 1000 - inst.finished < 30) {
      progTx.textContent = tr(["Готово: всё скачано.", "Done: everything is downloaded."]);
    } else progTx.textContent = "";
    progTx.style.display = progTx.textContent ? "" : "none";
    const err = (!busy && inst.error) || "";
    errTx.textContent = err ? "⚠ " + err : "";
    errTx.style.display = err ? "" : "none";
  }

  let timer = null;
  async function poll(fast) {
    try {
      const q = new URLSearchParams();
      ROLES.forEach((r) => q.set(r.k, get(r.w) || ""));
      const r = await api.fetchApi("/neron_h3/status?" + q.toString());
      cur.s = await r.json();
      paintStatus();
      schedule(cur.s.install?.running || fast ? 1000 : 6000);
    } catch (e) { schedule(8000); }
  }
  function schedule(ms) { clearTimeout(timer); timer = setTimeout(() => { if (node.graph) poll(); }, ms); }

  const onLang = () => { relabel(root); refresh(); node.graph?.setDirtyCanvas?.(true, true); };
  window.addEventListener("neron-cs-lang", onLang);

  node.addDOMWidget("h3_ui", "neron_h3_ui", root, {
    serialize: false, hideOnZoom: false,
    getMinHeight: () => fit.minHeight(),
  });
  if (node.size[0] < 340) node.size[0] = 340;

  const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit.scheduleFit) : null;
  if (ro) [root.firstElementChild, ...Array.from(scroll.children), foot].forEach((e) => e && ro.observe(e));

  const origConf = node.onConfigure;
  node.onConfigure = function () {
    const r = origConf?.apply(this, arguments);
    expEls.forEach((e) => { e.style.display = isExpert() ? "" : "none"; });
    refresh(); poll(true);
    fit.settle(true);   // при открытии графа высота = содержимое
    fit.scheduleFit(); setTimeout(fit.scheduleFit, 300); setTimeout(fit.scheduleFit, 1200);
    return r;
  };
  const origRem = node.onRemoved;
  node.onRemoved = function () { clearTimeout(timer); fit.dispose(); ro?.disconnect(); window.removeEventListener("neron-cs-lang", onLang); return origRem?.apply(this, arguments); };

  layout(); refresh(); poll(true);
  fit.settle(true);
  setTimeout(fit.scheduleFit, 300); setTimeout(fit.scheduleFit, 1200);
}

// ---------------------------------------------------------------------------------------------
// Neron H3 Engine v2
const HELP_ENGINE_RU = `🎥 Neron H3 Engine v2

Что делает: по вашему тексту (и картинкам, если подключены) делает видео со звуком на модели MiniMax H3.

КАК НАЧАТЬ (для новичка)
1. Подключите текст ко входу «Промт». Первый кадр можно подключить к «Кадр-референс 1»: тогда видео пойдёт от этой картинки.
2. Выберите режим (Турбо быстрее, Обычный качественнее), длительность и размер кадра.
3. Запускайте. Если какого-то файла моделей нет и он есть в каталоге, он докачается сам перед стартом.

КАДРЫ
Сначала виден только «Кадр-референс 1». Подключили его: появляется «Кадр-референс 2», и так до четырёх.

ЗЕРНО
Одно и то же зерно даёт один и тот же результат. «Случайное каждый раз» меняет его после каждого запуска.

ЭКСПЕРТ
Способ задания размера (пресет или вручную), кратность, число шагов, очистка памяти, плитка декодирования, а также дополнительные входы: видео-референс, звук и размер/длина со стороны. Модели теперь тоже здесь, в эксперте: пять файлов (основная модель, текстовый кодировщик, два VAE, турбо-LoRA) и их состояние. Недостающие файлы из каталога докачиваются сами при открытии графа и перед запуском; ход загрузки виден и без эксперта. Отдельная нода «Neron H3 Models v2» больше не нужна (вход «Модели» оставлен для старых графов и главнее выбора здесь).

КНОПКИ
Сброс: вернуть размер, шаги и память к исходным. Режим, длительность и зерно не трогает.`;

const HELP_ENGINE_EN = `🎥 Neron H3 Engine v2

What it does: makes a video with sound from your text (and pictures, if connected) using the MiniMax H3 model.

GETTING STARTED
1. Connect the text to the "Prompt" input. A first frame can go to "Reference image 1": the video then starts from that picture.
2. Pick a mode (Turbo is faster, Normal is higher quality), a length and a frame size.
3. Run. If a model file is missing and it is in the catalog, it downloads by itself before the start.

IMAGES
At first only "Reference image 1" is visible. Connect it and "Reference image 2" appears, and so on up to four.

SEED
The same seed gives the same result. "Random each run" changes it after every run.

EXPERT
How the size is set (preset or manual), divisibility, step counts, memory cleanup, decode tile, and the extra inputs: reference video, audio, and size/length from outside. The models are here too, in expert mode: five files (main model, text encoder, two VAEs, turbo LoRA) and their status. Missing files from the catalog download by themselves when the graph opens and before a run; progress is visible without expert mode. The separate "Neron H3 Models v2" node is no longer needed (the "Models" input is kept for old graphs and overrides the choice here).

BUTTONS
Reset: return size, steps and memory to defaults. Mode, length and seed are not touched.`;

// Блок моделей внутри ноды движка: итог и прогресс видны всем, выбор файлов и их состояние только в эксперте.
// Докачка самостоятельная: при открытии графа и при смене файла, один раз на набор файлов.
function modelsBlock(node, wmap, get, set) {
  const vals = (name) => (wmap[name]?.options?.values) || [];
  const sum = el("div", "ap-stat");
  const sumIc = el("span", "ic"), sumTx = el("span", "tx");
  sum.append(sumIc, sumTx);
  const bar = el("div", "ap-bar"); const barIn = el("div"); bar.appendChild(barIn);
  const progTx = el("div", "ap-note");
  const errTx = el("div", "ap-err");
  const stat = {}, ctl = {}, cur = {};
  const mkStat = (k) => {
    const r = el("div", "ap-stat");
    const ic = el("span", "ic"), tx = el("span", "tx"), sz = el("span", "sz");
    r.append(ic, tx, sz); stat[k] = { r, ic, tx, sz };
    return r;
  };
  const exp = [section(["МОДЕЛИ H3 / H3 MODELS"], COL.model)];
  const linkNote = el("div", "ap-note");
  linkNote.dataset.t = JSON.stringify(["Вход «Модели» подключён: файлы берутся из него, выбор ниже не действует.",
    "The \"Models\" input is connected: files come from it, the choice below is not used."]);
  linkNote.textContent = JSON.parse(linkNote.dataset.t)[0];
  exp.push(linkNote);
  ROLES.forEach((r) => {
    ctl[r.k] = select(r.name, vals(r.w), (v) => { set(r.w, v); poll(true); });
    exp.push(mkStat(r.k), ctl[r.k].row);
  });
  const btnGet = button(["⬇ Докачать недостающее / ⬇ Download what is missing"], () => startInstall(), "small");
  const rowBtns = el("div", "nf-btns"); rowBtns.append(btnGet);
  const note = el("div", "ap-note");
  note.dataset.t = JSON.stringify(["Недостающие файлы из каталога Comfy-Org/MiniMax-H3 докачиваются сами при открытии графа и перед запуском. Начатое при обрыве не теряется.",
    "Missing files from the Comfy-Org/MiniMax-H3 catalog download by themselves when the graph opens and before a run. A partial download is kept if the connection drops."]);
  note.textContent = JSON.parse(note.dataset.t)[0];
  exp.push(rowBtns, note);

  const linked = () => (node.inputs || []).some((i) => i.name === "models" && i.link != null);

  function startInstall() {
    const body = {};
    ROLES.forEach((r) => { body[r.k] = get(r.w) || ""; });
    api.fetchApi("/neron_h3/install", { method: "POST", body: JSON.stringify(body) }).then(() => poll(true));
  }

  function paint() {
    linkNote.style.display = linked() ? "" : "none";
    ROLES.forEach((r) => ctl[r.k].set(get(r.w) ?? ""));
    const s = cur.s;
    const put = (k, ic, t, sz) => { stat[k].ic.textContent = ic; stat[k].tx.textContent = t; stat[k].sz.textContent = sz || ""; };
    if (!s) { sumIc.textContent = "…"; sumTx.textContent = tr(["Проверяю файлы H3…", "Checking H3 files…"]); return; }
    const inst = s.install || {};
    const busy = !!inst.running;
    let allOk = true, canFetch = false, unknownMissing = false;
    ROLES.forEach((r) => {
      const f = s.files?.[r.k];
      if (!f) return;
      if (!f.ok) { allOk = false; if (f.known) canFetch = true; else unknownMissing = true; }
      const hint = f.ok ? "" : (f.known ? "" : " — " + tr(["положите файл в models/", "put the file in models/"]) + f.kind);
      const szTxt = f.ok ? "" : (fmtGB(f.size) + (f.part ? " · " + tr(["докачка", "resume"]) : ""));
      put(r.k, f.ok ? "✅" : (f.known ? "⬇" : "❌"), tr(r.name) + ": " + f.name + hint, szTxt);
    });
    const key = ROLES.map((r) => get(r.w) || "").join("|");
    if (!allOk && canFetch && !busy && node._h3AutoKey !== key) {
      node._h3AutoKey = key;
      startInstall();
    }
    if (busy) { sumIc.textContent = "⬇"; sumTx.textContent = tr(["Докачиваю файлы H3…", "Downloading H3 files…"]); }
    else if (allOk) { sumIc.textContent = "✅"; sumTx.textContent = tr(["Все модели H3 на месте", "All H3 models are in place"]); }
    else if (canFetch) { sumIc.textContent = "⬇"; sumTx.textContent = tr(["Не хватает файлов, докачаю сама", "Some files are missing, downloading by itself"]); }
    else if (unknownMissing) { sumIc.textContent = "❌"; sumTx.textContent = tr(["Не хватает файлов. Откройте режим эксперта", "Some files are missing. Open expert mode"]); }
    btnGet.disabled = busy || !canFetch;
    const pct = inst.total ? Math.min(100, Math.round(inst.done * 100 / inst.total)) : 0;
    bar.style.display = busy ? "" : "none";
    barIn.style.width = pct + "%";
    if (busy) {
      progTx.textContent = tr(["Скачиваю ", "Downloading "]) + (inst.file || "") + " · " + (inst.count > 1 ? inst.index + "/" + inst.count + " · " : "")
        + pct + "% · " + (inst.speed / 1e6).toFixed(1) + " " + tr(["МБ/с", "MB/s"]);
    } else if (inst.stage === "done" && Date.now() / 1000 - inst.finished < 30) {
      progTx.textContent = tr(["Готово: всё скачано.", "Done: everything is downloaded."]);
    } else progTx.textContent = "";
    progTx.style.display = progTx.textContent ? "" : "none";
    const err = (!busy && inst.error) || "";
    errTx.textContent = err ? "⚠ " + err : "";
    errTx.style.display = err ? "" : "none";
  }

  let timer = null;
  async function poll(fast) {
    try {
      const q = new URLSearchParams();
      ROLES.forEach((r) => q.set(r.k, get(r.w) || ""));
      const r = await api.fetchApi("/neron_h3/status?" + q.toString());
      cur.s = await r.json();
      paint();
      schedule(cur.s.install?.running || fast ? 1000 : 6000);
    } catch (e) { schedule(8000); }
  }
  function schedule(ms) { clearTimeout(timer); timer = setTimeout(() => { if (node.graph) poll(); }, ms); }

  return {
    top: [sum, bar, progTx, errTx],
    exp,
    paint,
    poll,
    dispose: () => clearTimeout(timer),
    resetDefaults: () => {
      const d = cur.s?.defaults;
      if (d) ROLES.forEach((r) => { if (d[r.k] && wmap[r.w]) wset(node, r.w, d[r.k]); });
      paint(); poll(true);
    },
  };
}

const MODE_LBL = {
  "Turbo / Турбо": ["Турбо (быстро)", "Turbo (fast)"],
  "Normal / Обычный": ["Обычный (качество)", "Normal (quality)"],
};
const PRESET_EN = {
  "Кино 16:9 (1344x768)": "Cinema 16:9 (1344x768)",
  "Телефон 9:16 (768x1344)": "Phone 9:16 (768x1344)",
  "Квадрат 1:1 (1024x1024)": "Square 1:1 (1024x1024)",
  "Классика 4:3 (1024x768)": "Classic 4:3 (1024x768)",
  "Широкий 21:9 (1536x640)": "Wide 21:9 (1536x640)",
  "Вертикаль 3:4 (768x1024)": "Portrait 3:4 (768x1024)",
};
const SEED_LBL = {
  fixed: ["Не менять", "Keep"],
  increment: ["+1 после запуска", "+1 after run"],
  decrement: ["−1 после запуска", "−1 after run"],
  randomize: ["Случайное каждый раз", "Random each run"],
};
const RES_PRESETS = "Пресеты / Presets";
const ENGINE_DEFAULTS = {
  resolution_mode: RES_PRESETS, resolution_preset: "Кино 16:9 (1344x768)", manual_width: 1344, manual_height: 768,
  divisible_by: 32, turbo_steps: 8, normal_steps: 20, free_after_run: true, decode_tile_size: 0,
};

const CHAIN = ["ref_image_0", "ref_image_1", "ref_image_2", "ref_image_3"];
const EXTRA = [["models", "H3_MODELS"], ["ref_video", "IMAGE"], ["ref_video_audio", "AUDIO"], ["ref_audio", "AUDIO"],
  ["width", "INT"], ["height", "INT"], ["length_in", "INT"], ["seconds_in", "FLOAT"]];
const IN_LBL = {
  prompt: ["Промт", "Prompt"],
  models: ["Модели", "Models"],
  loras: ["LoRA-стек", "LoRA stack"],
  ref_image_0: ["Кадр-референс 1", "Reference image 1"],
  ref_image_1: ["Кадр-референс 2", "Reference image 2"],
  ref_image_2: ["Кадр-референс 3", "Reference image 3"],
  ref_image_3: ["Кадр-референс 4", "Reference image 4"],
  ref_video: ["Видео-референс", "Reference video"],
  ref_video_audio: ["Звук видео-референса", "Reference video audio"],
  ref_audio: ["Звук-референс (голос)", "Reference audio (voice)"],
  width: ["Ширина (вход)", "Width (input)"],
  height: ["Высота (вход)", "Height (input)"],
  length_in: ["Длина в кадрах (вход)", "Length, frames (input)"],
  seconds_in: ["Секунды из Автопромтера", "Seconds from AutoPrompter"],
};
const OUT_LBL = {
  video: ["Видео (кадры)", "Video (frames)"],
  audio: ["Звук", "Audio"],
  last_frame: ["Последний кадр", "Last frame"],
  frames_count: ["Число кадров", "Frame count"],
};

function buildEngine(node) {
  ensureCss();
  const wmap = hideAll(node);
  const vals = (name) => (wmap[name]?.options?.values) || [];
  const get = (name) => wget(node, name)?.value;
  const set = (name, v) => { wset(node, name, v); refresh(); };
  const isExpert = () => !!node.properties?.neron_expert;
  const setExpert = (v) => { node.properties = node.properties || {}; node.properties.neron_expert = !!v; layout(); refresh(); later(); };

  const root = el("div", "nf-root ap");
  const scroll = el("div", "nf-scroll");
  root.append(langBar(), scroll);
  const fit = makeFit(node, root, scroll);
  const expEls = [];
  const ctl = {};
  const mb = modelsBlock(node, wmap, get, set);

  // ---------- главное (видно всем)
  const modeLbl = {};
  vals("mode").forEach((o) => { modeLbl[o] = MODE_LBL[o] || [o, o]; });
  const presetLbl = {};
  vals("resolution_preset").forEach((o) => { presetLbl[o] = [o, PRESET_EN[o] || o]; });
  ctl.mode = select(["Режим / Mode"], vals("mode"), (v) => set("mode", v), modeLbl);
  ctl.seconds = slider(["Длительность, сек / Length, sec"], 1, 15, 0.5, (v) => set("seconds", v), () => {});
  ctl.resolution_preset = select(["Размер кадра / Frame size"], vals("resolution_preset"), (v) => set("resolution_preset", v), presetLbl);
  const sizeNote = el("div", "ap-note");
  sizeNote.dataset.t = JSON.stringify(["Размер задан вручную (см. режим эксперта).", "Size is set manually (see expert mode)."]);
  sizeNote.textContent = JSON.parse(sizeNote.dataset.t)[0];
  ctl.seed = number(["Зерно / Seed"], 0, 9007199254740991, 1, (v) => set("seed", v));
  const seedOpts = vals("control_after_generate").length ? vals("control_after_generate") : ["fixed", "increment", "decrement", "randomize"];
  const seedLbl = {};
  seedOpts.forEach((o) => { seedLbl[o] = SEED_LBL[o] || [o, o]; });
  ctl.seedctl = select(["После запуска / After run"], seedOpts, (v) => set("control_after_generate", v), seedLbl);
  scroll.append(section(["🎥 ВИДЕО / 🎥 VIDEO"], COL.main), ctl.mode.row, ctl.seconds.row, ctl.resolution_preset.row, sizeNote, ctl.seed.row);
  if (wmap.control_after_generate) scroll.append(ctl.seedctl.row);
  scroll.append(...mb.top);   // короткий итог по моделям и прогресс докачки (видно всем)
  // Shanggu: 五个模型下拉直接显示，无需先打开专家模式
  scroll.append(...mb.exp);

  // ---------- переключатель эксперта
  const tgl = toggle(["🔧 Режим эксперта / 🔧 Expert mode"], (v) => setExpert(v));
  scroll.append(tgl.row);

  // ---------- эксперт
  const addExp = (...els) => { els.forEach((e) => { scroll.appendChild(e); expEls.push(e); }); };
  const resModeOpts = vals("resolution_mode");
  ctl.resolution_mode = select(["Размер задаётся / Size is set by"], resModeOpts, (v) => set("resolution_mode", v));
  ctl.manual_width = number(["Ширина / Width"], 64, 4096, 32, (v) => set("manual_width", v));
  ctl.manual_height = number(["Высота / Height"], 64, 4096, 32, (v) => set("manual_height", v));
  ctl.divisible_by = select(["Кратность размера / Size multiple of"], vals("divisible_by").map(String), (v) => set("divisible_by", Number(v)));
  ctl.turbo_steps = number(["Шагов в Турбо / Turbo steps"], 1, 50, 1, (v) => set("turbo_steps", v));
  ctl.normal_steps = number(["Шагов в Обычном / Normal steps"], 1, 100, 1, (v) => set("normal_steps", v));
  ctl.free_after_run = toggle(["🧹 Чистить память после работы / 🧹 Free memory when done"], (v) => set("free_after_run", !!v));
  ctl.decode_tile_size = number(["Плитка декодирования (0 = авто) / Decode tile (0 = auto)"], 0, 2048, 128, (v) => set("decode_tile_size", v));
  addExp(section(["РАЗМЕР / SIZE"], COL.size), ctl.resolution_mode.row, ctl.manual_width.row, ctl.manual_height.row, ctl.divisible_by.row,
    section(["ШАГИ / STEPS"], COL.steps), ctl.turbo_steps.row, ctl.normal_steps.row,
    section(["ПАМЯТЬ / MEMORY"], COL.mem), ctl.free_after_run.row, ctl.decode_tile_size.row);

  // ---------- низ
  const foot = el("div", "nf-btns");
  foot.append(
    button(["❓ Помощь / ❓ Help"], () => showHelp((getLang() === "zh" && window.NeronZH?.HELP?.engine ? window.NeronZH.HELP.engine : HELP_ENGINE_RU), HELP_ENGINE_EN)),
    button(["↺ Сброс / ↺ Reset"], () => {
      Object.entries(ENGINE_DEFAULTS).forEach(([k, v]) => { if (wmap[k]) wset(node, k, v); });
      mb.resetDefaults();
      refresh();
    }, "warn"),
  );
  root.appendChild(foot);

  function layout() {
    expEls.forEach((e) => { e.style.display = isExpert() ? "" : "none"; });
    fit.settle(false);
    node.graph?.setDirtyCanvas?.(true, true);
  }

  // ---------- входы: кадры открываются по очереди, редкие входы только в эксперте или если подключены
  const applyLabels = () => {
    (node.inputs || []).forEach((i) => { if (IN_LBL[i.name]) i.label = tr(IN_LBL[i.name]); });
    (node.outputs || []).forEach((o) => { if (OUT_LBL[o.name]) o.label = tr(OUT_LBL[o.name]); });
  };
  let syncing = false;
  function syncSlots() {
    if (syncing || !node.graph) return;
    syncing = true;
    try {
      const inp = () => node.inputs || [];
      const idxOf = (n) => inp().findIndex((x) => x.name === n);
      const linkedIn = (n) => inp().some((i) => i.name === n && i.link != null);
      let last = -1;
      CHAIN.forEach((n, i) => { if (linkedIn(n)) last = i; });
      const kIn = Math.min(CHAIN.length, last + 2);
      for (let i = CHAIN.length - 1; i >= kIn; i--) {
        const idx = idxOf(CHAIN[i]);
        if (idx >= 0 && inp()[idx].link == null) node.removeInput(idx);
      }
      for (let i = 0; i < kIn; i++) {
        if (idxOf(CHAIN[i]) < 0) node.addInput(CHAIN[i], "IMAGE", { shape: 7 });
      }
      EXTRA.forEach(([n, t]) => {
        const idx = idxOf(n);
        const linked = idx >= 0 && inp()[idx].link != null;
        if (isExpert() || linked) { if (idx < 0) node.addInput(n, t, { shape: 7 }); }
        else if (idx >= 0) node.removeInput(idx);
      });
      applyLabels();
      mb.paint();
      fit.scheduleFit();
    } finally { syncing = false; }
  }
  const later = () => setTimeout(syncSlots, 0);

  // ---------- обновление значений
  // Если вход «Секунды из Автопромтера» подключён — берём живое значение с виджета seconds источника.
  function linkedSecondsValue() {
    const inp = (node.inputs || []).find((i) => i.name === "seconds_in");
    if (!inp || inp.link == null || !node.graph) return null;
    const links = node.graph.links;
    const lk = typeof links?.get === "function" ? links.get(inp.link) : links?.[inp.link];
    const src = lk && node.graph.getNodeById?.(lk.origin_id);
    const w = src && (src.widgets || []).find((x) => x.name === "seconds");
    const v = w ? Number(w.value) : NaN;
    return Number.isFinite(v) && v > 0 ? v : null;
  }
  function refresh() {
    const presets = String(get("resolution_mode")) === RES_PRESETS;
    ctl.mode.set(get("mode") ?? "");
    const secLinked = (node.inputs || []).some((i) => i.name === "seconds_in" && i.link != null);
    const secExt = secLinked ? linkedSecondsValue() : null;
    if (secExt != null) {
      const w = wget(node, "seconds");
      if (w && Number(w.value) !== secExt) w.value = secExt;
      ctl.seconds.set(secExt, false);
    } else {
      ctl.seconds.set(get("seconds") ?? 5, false);
    }
    ctl.seconds.row.style.opacity = secLinked ? "0.55" : "";
    ctl.seconds.row.title = secLinked ? tr(["Длительность берётся из входа «Секунды из Автопромтера»", "Duration comes from the 'Seconds from AutoPrompter' input"]) : "";
    ctl.resolution_preset.set(get("resolution_preset") ?? "", get("resolution_preset") !== ENGINE_DEFAULTS.resolution_preset);
    ctl.resolution_preset.row.style.display = presets ? "" : "none";
    sizeNote.style.display = presets ? "none" : "";
    ctl.seed.set(get("seed") ?? 0);
    if (wmap.control_after_generate) ctl.seedctl.set(get("control_after_generate") ?? "fixed");
    ctl.resolution_mode.set(get("resolution_mode") ?? "", !presets);
    ctl.manual_width.set(get("manual_width"), get("manual_width") !== ENGINE_DEFAULTS.manual_width);
    ctl.manual_height.set(get("manual_height"), get("manual_height") !== ENGINE_DEFAULTS.manual_height);
    const showManual = isExpert() && !presets;
    ctl.manual_width.row.style.display = showManual ? "" : "none";
    ctl.manual_height.row.style.display = showManual ? "" : "none";
    ctl.divisible_by.set(String(get("divisible_by")), get("divisible_by") !== ENGINE_DEFAULTS.divisible_by);
    ctl.turbo_steps.set(get("turbo_steps"), get("turbo_steps") !== ENGINE_DEFAULTS.turbo_steps);
    ctl.normal_steps.set(get("normal_steps"), get("normal_steps") !== ENGINE_DEFAULTS.normal_steps);
    ctl.free_after_run.set(get("free_after_run") !== false);
    ctl.decode_tile_size.set(get("decode_tile_size"), get("decode_tile_size") !== ENGINE_DEFAULTS.decode_tile_size);
    tgl.set(isExpert());
    mb.paint();
    relabel(root);
    fit.scheduleFit();
  }

  const onLang = () => { relabel(root); refresh(); applyLabels(); node.graph?.setDirtyCanvas?.(true, true); };
  window.addEventListener("neron-cs-lang", onLang);

  node.addDOMWidget("h3_ui", "neron_h3_ui", root, {
    serialize: false, hideOnZoom: false,
    getMinHeight: () => fit.minHeight(),
  });
  if (node.size[0] < 340) node.size[0] = 340;

  const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit.scheduleFit) : null;
  if (ro) [root.firstElementChild, ...Array.from(scroll.children), foot].forEach((e) => e && ro.observe(e));

  const origCC = node.onConnectionsChange;
  node.onConnectionsChange = function () { const r = origCC?.apply(this, arguments); later(); return r; };
  const origConf = node.onConfigure;
  node.onConfigure = function () {
    const r = origConf?.apply(this, arguments);
    expEls.forEach((e) => { e.style.display = isExpert() ? "" : "none"; });
    refresh(); later(); mb.poll(true);
    fit.settle(true);   // при открытии графа высота = содержимое (старые сохранённые большие размеры не оставляют пустоту)
    setTimeout(fit.scheduleFit, 300); setTimeout(fit.scheduleFit, 1200);
    return r;
  };
  // Живая слежка за подключёнными секундами: подвинули ползунок в Автопромтере — ползунок движка едет следом.
  let lastSecKey = null;
  node.__h3SecTimer = setInterval(() => {
    if (!node.graph) return;
    const linked = (node.inputs || []).some((i) => i.name === "seconds_in" && i.link != null);
    const v = linked ? linkedSecondsValue() : null;
    const key = linked ? "L:" + v : "U";
    if (key !== lastSecKey) {
      lastSecKey = key;
      if (linked && v != null) refresh();
      else if (!linked) refresh();
    }
  }, 300);

  const origRem = node.onRemoved;
  node.onRemoved = function () { clearInterval(node.__h3SecTimer); mb.dispose(); fit.dispose(); ro?.disconnect(); window.removeEventListener("neron-cs-lang", onLang); return origRem?.apply(this, arguments); };

  layout(); refresh(); mb.poll(true);
  fit.settle(true);
  setTimeout(syncSlots, 50);
  setTimeout(fit.scheduleFit, 300); setTimeout(fit.scheduleFit, 1200);
}

app.registerExtension({
  name: "agent.neron_h3_engine_v2.studio",
  async beforeRegisterNodeDef(nodeType, nodeData) {
    const builder = nodeData.name === NODE_MODELS ? buildModels : nodeData.name === NODE_ENGINE ? buildEngine : null;
    if (!builder) return;
    const orig = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function () {
      const r = orig?.apply(this, arguments);
      builder(this);
      return r;
    };
  },
});
