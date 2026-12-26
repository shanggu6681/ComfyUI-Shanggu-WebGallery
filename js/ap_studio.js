import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import {
  ensureCss, el, button, relabel, langBar, section, slider, number, select, text, toggle,
  showHelp, hideWidget, wget, wset, tr,
} from "./ap_common.js";

const NODE = "NeronAutoPrompterStudioV2";
const COL = { setup: "#2f5d8a", cam: "#6a4c93", exp: "#4a5568", model: "#3d6b5a", tune: "#7a5a2e" };
const AUTO = "Авто / Auto";
const MAIN_FIELDS = ["camera_angle", "shot_size", "camera_move", "camera_speed", "camera_extra"];
const TUNE_DEFAULTS = { max_tokens: 4096, temperature: 0.7, n_ctx: 20480, n_gpu_layers: -1, seconds: 10.0 };

const HELP_RU = `🎬 AutoPrompter + камера

Что делает: смотрит на ваше фото, читает ваш текст и пишет готовый промт для видео. Выбранная камера дописывается к запросу.

КАК НАЧАТЬ (для новичка)
1. Подключите картинку и текст.
2. Откройте граф. Нода сама проверит папки и докачает недостающее: программа-сервер, модель и «зрение». Прогресс виден в блоке «Установка». Это один раз.
3. Запускайте граф. Сервер модели включится сам.

КАДРЫ
Сначала виден только «Первый кадр». Подключили его: появляется «Промежуточный кадр 1», потом «Промежуточный кадр 2», потом «Последний кадр». Подключённые картинки выходят из ноды с другой стороны: тяните их дальше оттуда, второй провод от загрузки не нужен.

КАМЕРА
Ракурс, план, движение, скорость. «Авто» значит: модель решает сама. Свои пожелания можно вписать словами.

ЭКСПЕРТ
Установка и состояние сервера, объектив, текст запроса, выбор модели и системного промта, точные настройки. Новичку трогать не нужно.

КНОПКИ
🧹 Выгружать модель после работы (включено по умолчанию): как только промт готов, модель убирается из видеопамяти, и остальным нодам хватает места.
⏹ Выгрузить: убрать модель из памяти вручную.
Сброс: вернуть камеру и точные настройки к исходным. Модель и системный промт не трогает.`;

const HELP_EN = `🎬 AutoPrompter + camera

What it does: looks at your photo, reads your text and writes a finished video prompt. The chosen camera is appended to the request.

GETTING STARTED
1. Connect an image and a text.
2. Open the graph. The node checks the folders itself and downloads whatever is missing: the server program, the model and the vision file. Progress shows in the Setup section. Once only.
3. Run the graph. The model server starts by itself.

FRAMES
At first only "First frame" is visible. Connect it and "Middle frame 1" appears, then "Middle frame 2", then "Last frame". Connected pictures come out of the node on the other side: continue from there, no second wire from the loader is needed.

CAMERA
Angle, shot size, movement, speed. "Auto" lets the model decide. You can also type your own wishes.

EXPERT
Setup and server status, lens, prompt text, model and system prompt choice, fine settings. Beginners can leave these alone.

BUTTONS
🧹 Unload model when done (on by default): as soon as the prompt is ready, the model leaves VRAM so the other nodes have room.
⏹ Unload: remove the model from memory by hand.
Reset: return camera and fine settings to defaults. Model and system prompt are not touched.`;

const fmtGB = (b) => (b ? (b / 1e9).toFixed(1) + " " + tr(["ГБ", "GB"]) : "");

function build(node) {
  ensureCss();
  const wmap = {};
  (node.widgets || []).forEach((w) => { wmap[w.name] = w; });
  const names = Object.keys(wmap);
  const vals = (name) => (wmap[name]?.options?.values) || [];
  const get = (name) => wget(node, name)?.value;
  const set = (name, v) => { wset(node, name, v); refresh(); };
  const isExpert = () => !!node.properties?.neron_expert;
  const setExpert = (v) => { node.properties = node.properties || {}; node.properties.neron_expert = !!v; layout(); refresh(); };

  names.forEach((n) => hideWidget(wmap[n]));

  const root = el("div", "nf-root ap");
  const scroll = el("div", "nf-scroll");
  root.append(langBar(), scroll);

  // ---------- установка
  const secSetup = section(["⚙ УСТАНОВКА / ⚙ SETUP"], COL.setup);
  const stat = {};
  const mkStat = (k) => {
    const r = el("div", "ap-stat");
    const ic = el("span", "ic"), tx = el("span", "tx"), sz = el("span", "sz");
    r.append(ic, tx, sz); stat[k] = { r, ic, tx, sz };
    return r;
  };
  const bar = el("div", "ap-bar"); const barIn = el("div"); bar.appendChild(barIn);
  const progTx = el("div", "ap-note");
  const errTx = el("div", "ap-err");
  const note = el("div", "ap-note");
  note.dataset.t = JSON.stringify(["Ничего нажимать не нужно: при открытии графа нода сама ищет модели и докачивает недостающие, а сервер включается при запуске.",
    "Nothing to press: when the graph opens, the node looks for the models and downloads whatever is missing, and the server starts when you run."]);
  note.textContent = JSON.parse(note.dataset.t)[0];
  const btnStop = button(["⏹ Выгрузить / ⏹ Unload"], () => {
    api.fetchApi("/neron_ap/server", { method: "POST", body: JSON.stringify({ action: "stop" }) }).then(() => poll(true));
  }, "small");
  const rowBtns = el("div", "nf-btns"); rowBtns.append(btnStop);
  const tglUnload = toggle(["🧹 Выгружать модель после работы / 🧹 Unload model when done"], (v) => { wset(node, "unload_after", !!v); refresh(); });
  const warnTx = el("div", "ap-err");
  warnTx.dataset.t = JSON.stringify(["⚠ Не хватает файлов модели. Откройте режим эксперта: там видно, чего именно.",
    "⚠ Some model files are missing. Open expert mode to see which."]);
  warnTx.textContent = JSON.parse(warnTx.dataset.t)[0];
  warnTx.style.display = "none";
  // для новичка наверху видно только прогресс скачивания и ошибки; остальное (модели, сервер) в эксперте
  scroll.append(bar, progTx, errTx, warnTx);
  const expEls = [];
  const setupEls = [secSetup, mkStat("srv"), mkStat("model"), mkStat("vis"), mkStat("run"), tglUnload.row, rowBtns, note];

  // ---------- камера
  const secCam = section(["🎥 КАМЕРА / 🎥 CAMERA"], COL.cam);
  const ctl = {};
  ctl.camera_angle = select(["Ракурс / Angle"], vals("camera_angle"), (v) => set("camera_angle", v));
  ctl.shot_size = select(["План / Shot size"], vals("shot_size"), (v) => set("shot_size", v));
  ctl.camera_move = select(["Движение / Movement"], vals("camera_move"), (v) => set("camera_move", v));
  ctl.camera_speed = select(["Скорость / Speed"], vals("camera_speed"), (v) => set("camera_speed", v));
  ctl.camera_extra = text(["Своё пожелание / Your wish"], (v) => wset(node, "camera_extra", v), false,
    ["например: медленно, из-за шторы / e.g. slowly, from behind a curtain"]);
  if (wmap.seconds) ctl.seconds = slider(["⏱ Длительность видео, сек / Video length, sec"], 1, 15, 0.5, (v) => set("seconds", v), () => set("seconds", TUNE_DEFAULTS.seconds));
  scroll.append(secCam, ctl.camera_angle.row, ctl.shot_size.row, ctl.camera_move.row, ctl.camera_speed.row, ctl.camera_extra.row);
  if (ctl.seconds) scroll.append(ctl.seconds.row);

  // ---------- переключатель эксперта
  const tgl = toggle(["🔧 Режим эксперта / 🔧 Expert mode"], (v) => setExpert(v));
  scroll.append(tgl.row);

  // ---------- эксперт
  const addExp = (...els) => { els.forEach((e) => { scroll.appendChild(e); expEls.push(e); }); };
  addExp(...setupEls);
  ctl.lens = select(["Объектив / Lens"], vals("lens"), (v) => set("lens", v));
  ctl.prompt = text(["Текст запроса (если нет входа) / Prompt (if no input is wired)"], (v) => wset(node, "prompt", v), true);
  ctl.model = select(["Модель / Model"], vals("model"), (v) => set("model", v));
  ctl.mmproj = select(["Зрение (mmproj) / Vision (mmproj)"], vals("mmproj"), (v) => set("mmproj", v));
  ctl.system_prompt = select(["Системный промт / System prompt"], vals("system_prompt"), (v) => set("system_prompt", v));
  ctl.max_tokens = number(["Длина ответа / Max tokens"], 64, 32768, 64, (v) => set("max_tokens", v));
  ctl.temperature = slider(["Креативность / Temperature"], 0, 2, 0.05, (v) => set("temperature", v), () => set("temperature", TUNE_DEFAULTS.temperature));
  ctl.n_ctx = number(["Контекст / Context (n_ctx)"], 512, 131072, 512, (v) => set("n_ctx", v));
  ctl.n_gpu_layers = number(["Слои на GPU / GPU layers (-1 = все)"], -1, 200, 1, (v) => set("n_gpu_layers", v));
  addExp(section(["ОБЪЕКТИВ И ТЕКСТ / LENS AND TEXT"], COL.exp), ctl.lens.row, ctl.prompt.row,
    section(["МОДЕЛЬ / MODEL"], COL.model), ctl.model.row, ctl.mmproj.row, ctl.system_prompt.row,
    section(["ТОНКО / FINE SETTINGS"], COL.tune), ctl.max_tokens.row, ctl.temperature.row, ctl.n_ctx.row, ctl.n_gpu_layers.row);

  // ---------- низ
  const foot = el("div", "nf-btns");
  foot.append(
    button(["❓ Помощь / ❓ Help"], () => showHelp((getLang() === "zh" && window.NeronZH?.HELP?.ap ? window.NeronZH.HELP.ap : HELP_RU), HELP_EN)),
    button(["↺ Сброс / ↺ Reset"], () => {
      [...MAIN_FIELDS, "lens"].forEach((k) => { if (wmap[k]) wset(node, k, k === "camera_extra" ? "" : AUTO); });
      Object.entries(TUNE_DEFAULTS).forEach(([k, v]) => wset(node, k, v));
      refresh();
    }, "warn"),
  );
  root.appendChild(foot);

  // ---------- размеры
  // Высота блока: по умолчанию подгоняется под содержимое (нет пустого места),
  // но пользователь может тянуть ноду за угол как хочет: внутри блока включается прокрутка.
  // Правила: блок не растягивается больше своего содержимого (getMaxHeight) и сжимается до MIN_H (тогда внутри
  // появляется прокрутка). Когда содержимое меняется (эксперт, новый ряд, длинный текст), нода сдвигает свою
  // высоту на ту же разницу: пустого места не остаётся, а размер, выставленный пользователем, сохраняется.
  // АВТОВЫРАВНИВАНИЕ (v0.5): высота ноды ВСЕГДА равна высоте содержимого. Ширину можно менять свободно.
  // Блок сообщает рамке ноды свою точную высоту (min = max), рамка считает свою высоту сама (computeSize),
  // и нода каждый раз подгоняется под неё. Пустого места нет, лишней прокрутки нет.
  // v0.6: подгонка по ФАКТИЧЕСКИМ размерам на экране (замкнутый цикл), без расчётов «на глаз».
  // Блок заполняет всю отведённую ему высоту (height:100%). Сравниваем эту высоту с высотой содержимого:
  //   запас > 0  — внизу пустое место, ноду укорачиваем на запас;
  //   запас < 0  — содержимое не влезает, ноду удлиняем.
  // Повторяем по кадрам, пока запас не станет ~0. Вручную размер можно менять свободно и по высоте, и по ширине.
  // v0.7: БЕЗ циклов подгонки (они дёргали низ при растягивании).
  // Блок сообщает рамке ноды ТОЛЬКО минимальную высоту = высота содержимого (максимума нет).
  // Итог: ниже содержимого сжать нельзя (пустоты и прокрутки нет), выше можно тянуть свободно.
  // Сами высоту ноды мы меняем лишь при смене содержимого (эксперт, новый вход, язык) на ту же разницу,
  // один раз и никогда во время перетаскивания.
  const PAD = 10;          // запас на поля рамки вокруг блока
  const MAX_MIN_H = 1000;  // выше этого внутри блока включается прокрутка
  let natH = 0;            // высота содержимого
  let lastMin = 0;         // минимальная высота ноды при прошлой подгонке
  let raf = 0;
  let tries = 0;
  function contentH() {
    const kids = Array.from(root.children).filter((c) => c.style.display !== "none");
    let h = 0;
    kids.forEach((c) => { h += (c === scroll ? c.scrollHeight : c.offsetHeight); });
    const gap = parseFloat(getComputedStyle(root).rowGap) || 0;
    return Math.ceil(h + gap * Math.max(0, kids.length - 1));
  }
  const nodeMinH = () => { try { return Math.ceil(node.computeSize()[1]); } catch (e) { return 0; } };
  // пользователь тянет ноду: любой setSize не от нас (onResize) считаем его действием
  let ownSet = false;
  let lastUserResize = 0;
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
    const cur = node.size[1];
    let h = force ? need : cur + (need - prev);
    if (h < need) h = need;
    if (Math.abs(h - cur) < 1) return;
    ownSet = true;
    try { node.setSize([node.size[0], h]); } catch (e) { /* ignore */ } finally { ownSet = false; }
    node.graph?.setDirtyCanvas?.(true, true);
  }
  let pendingForce = false;   // «подогнать точно по содержимому» (только при создании ноды)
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
  const scheduleFit = () => settle(false);
  function layout() {
    expEls.forEach((e) => { e.style.display = isExpert() ? "" : "none"; });
    settle(false);
    node.graph?.setDirtyCanvas?.(true, true);
  }

  // ---------- входы и выходы: открываются по очереди, картинки идут «насквозь»
  const CHAIN = ["image_0", "image_1", "image_2", "last_frame"];
  const OUTS = ["first_frame", "mid_frame_1", "mid_frame_2", "last_frame"];
  const IN_LBL = {
    prompt_in: ["Промт", "Prompt"],
    image_0: ["Первый кадр", "First frame"],
    image_1: ["Промежуточный кадр 1", "Middle frame 1"],
    image_2: ["Промежуточный кадр 2", "Middle frame 2"],
    last_frame: ["Последний кадр", "Last frame"],
  };
  const OUT_LBL = {
    RESPONSE: ["Промт для видео (текст)", "Video prompt (text)"],
    first_frame: IN_LBL.image_0, mid_frame_1: IN_LBL.image_1, mid_frame_2: IN_LBL.image_2, last_frame: IN_LBL.last_frame,
    seconds: ["Секунды (длительность)", "Seconds (duration)"],
  };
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
      const linkedIn = (n) => inp().some((i) => i.name === n && i.link != null);
      let last = -1;
      CHAIN.forEach((n, i) => { if (linkedIn(n)) last = i; });
      // видно: подключённые + один следующий (первый кадр виден всегда)
      const kIn = Math.min(CHAIN.length, last + 2);
      for (let i = CHAIN.length - 1; i >= kIn; i--) {
        const idx = inp().findIndex((x) => x.name === CHAIN[i]);
        if (idx >= 0 && inp()[idx].link == null) node.removeInput(idx);
      }
      for (let i = 0; i < kIn; i++) {
        if (!inp().some((x) => x.name === CHAIN[i])) node.addInput(CHAIN[i], "IMAGE", { shape: 7 });
      }
      // выходы: 0 — RESPONSE, 1..4 — кадры «насквозь», 5 — секунды для синхронизации с движком.
      // Индексы должны совпадать с сервером, поэтому все шесть слотов всегда на месте.
      const outNames = ["RESPONSE", ...OUTS, "seconds"];
      const outTypes = ["STRING", "IMAGE", "IMAGE", "IMAGE", "IMAGE", "FLOAT"];
      for (let i = 0; i < outNames.length; i++) {
        const o = (node.outputs || [])[i];
        if (!o) node.addOutput(outNames[i], outTypes[i]);
        else if (!(o.links && o.links.length)) { o.name = outNames[i]; o.type = outTypes[i]; }
      }
      while ((node.outputs || []).length > outNames.length) node.removeOutput(node.outputs.length - 1);
      applyLabels();
      // строки входов/выходов считает сама рамка ноды (computeSize): просто подгоняем высоту
      scheduleFit();
    } finally { syncing = false; }
  }
  const later = () => setTimeout(syncSlots, 0);

  // ---------- обновление значений
  const cur = {};
  function refresh() {
    const touchedCam = (k) => get(k) !== AUTO && get(k) !== "" && get(k) != null;
    ["camera_angle", "shot_size", "camera_move", "camera_speed", "lens"].forEach((k) => ctl[k]?.set(get(k) ?? AUTO, touchedCam(k)));
    ctl.camera_extra.set(get("camera_extra") ?? "", !!get("camera_extra"));
    const mv = get("camera_move");
    ctl.camera_speed.row.style.display = (mv && mv !== AUTO && !String(mv).startsWith("Статичная")) ? "" : "none";
    ctl.prompt.set(get("prompt") ?? "");
    if (ctl.seconds) ctl.seconds.set(get("seconds") ?? TUNE_DEFAULTS.seconds, get("seconds") !== TUNE_DEFAULTS.seconds);
    ["model", "mmproj", "system_prompt"].forEach((k) => ctl[k].set(get(k) ?? ""));
    ctl.max_tokens.set(get("max_tokens"), get("max_tokens") !== TUNE_DEFAULTS.max_tokens);
    ctl.temperature.set(get("temperature"), get("temperature") !== TUNE_DEFAULTS.temperature);
    ctl.n_ctx.set(get("n_ctx"), get("n_ctx") !== TUNE_DEFAULTS.n_ctx);
    ctl.n_gpu_layers.set(get("n_gpu_layers"), get("n_gpu_layers") !== TUNE_DEFAULTS.n_gpu_layers);
    tglUnload.set(get("unload_after") !== false);
    tgl.set(isExpert());
    relabel(root);
    paintStatus();
  }

  // ---------- статус установки
  function paintStatus() {
    const s = cur.s;
    const put = (k, ic, t, sz) => { stat[k].ic.textContent = ic; stat[k].tx.textContent = t; stat[k].sz.textContent = sz || ""; };
    if (!s) { put("srv", "…", tr(["Проверяю…", "Checking…"])); return; }
    const inst = s.install || {};
    const busy = !!inst.running;
    if (!s.dialog_pack) {
      put("srv", "❌", tr(["Не найден встроенный модуль dialog_node (сервер модели)", "Built-in dialog_node module (model server) not found"]));
    } else {
      put("srv", s.server_present ? "✅" : "⬇", tr(["Программа-сервер (llama-server)", "Server program (llama-server)"]) + (s.server_present ? "" : " — " + tr(["скачается сама", "downloads itself"])));
    }
    const m = s.model, v = s.mmproj;
    const knownM = m.size > 0;
    put("model", m.ok ? "✅" : (knownM ? "⬇" : "❌"), tr(["Модель: ", "Model: "]) + m.name + (m.ok ? "" : (knownM ? "" : " — " + tr(["положите файл в models/LLM", "put the file in models/LLM"]))), m.ok ? "" : fmtGB(m.size));
    const knownV = v.size > 0;
    put("vis", v.ok ? "✅" : (knownV ? "⬇" : "❌"), tr(["Зрение: ", "Vision: "]) + v.name, v.ok ? "" : fmtGB(v.size));
    put("run", s.server_running ? "🟢" : "⚪", s.server_running ? tr(["Сервер запущен", "Server is running"]) : tr(["Сервер выключен (включится сам при запуске)", "Server is off (starts by itself on run)"]));
    const allOk = s.server_present && m.ok && v.ok;
    // автоустановка: один раз на пару (модель, mmproj) при открытии графа
    const key = (get("model") || "") + "|" + (get("mmproj") || "");
    const canFetch = (!s.server_present && s.dialog_pack) || (!m.ok && knownM) || (!v.ok && knownV);
    if (!allOk && canFetch && !busy && node._apAutoKey !== key) {
      node._apAutoKey = key;
      api.fetchApi("/neron_ap/install", { method: "POST", body: JSON.stringify({ model: get("model"), mmproj: get("mmproj") }) }).then(() => poll(true));
    }
    const op = s.server_op || {};
    btnStop.disabled = !!op.running || !s.server_running;
    const pct = inst.total ? Math.min(100, Math.round(inst.done * 100 / inst.total)) : 0;
    bar.style.display = busy && inst.stage === "model" ? "" : "none";
    barIn.style.width = pct + "%";
    if (busy) {
      progTx.textContent = inst.stage === "server"
        ? tr(["Скачиваю программу-сервер…", "Downloading the server program…"])
        : tr(["Скачиваю ", "Downloading "]) + (inst.file || "") + " · " + pct + "% · " + (inst.speed / 1e6).toFixed(1) + " " + tr(["МБ/с", "MB/s"]);
    } else if (op.running) {
      progTx.textContent = op.what === "stop" ? tr(["Выгружаю модель…", "Unloading the model…"]) : tr(["Запускаю сервер, это до минуты…", "Starting the server, up to a minute…"]);
    } else if (inst.stage === "done" && Date.now() / 1000 - inst.finished < 30) {
      progTx.textContent = tr(["Готово: всё установлено.", "Done: everything is installed."]);
    } else progTx.textContent = "";
    progTx.style.display = progTx.textContent ? "" : "none";
    const err = (!busy && inst.error) || (!op.running && op.error) || "";
    errTx.textContent = err ? "⚠ " + err : "";
    errTx.style.display = err ? "" : "none";
    // новичку: если чего-то нет и сама докачка не пойдёт, скажем об этом наверху
    warnTx.style.display = (!busy && !allOk && !canFetch && !err) ? "" : "none";
  }

  let timer = null;
  async function poll(fast) {
    try {
      const q = new URLSearchParams({ model: get("model") || "", mmproj: get("mmproj") || "" });
      const r = await api.fetchApi("/neron_ap/status?" + q.toString());
      cur.s = await r.json();
      paintStatus();
      const busy = cur.s.install?.running || cur.s.server_op?.running;
      schedule(busy || fast ? 1000 : 6000);
    } catch (e) { schedule(8000); }
  }
  function schedule(ms) { clearTimeout(timer); timer = setTimeout(() => { if (node.graph) poll(); }, ms); }

  const onLang = () => { relabel(root); ctl.camera_angle && refresh(); applyLabels(); node.graph?.setDirtyCanvas?.(true, true); };
  window.addEventListener("neron-cs-lang", onLang);

  node.addDOMWidget("ap_ui", "neron_ap_ui", root, {
    serialize: false, hideOnZoom: false,
    getMinHeight: () => Math.min(MAX_MIN_H, Math.max(60, natH + PAD)),
  });

  const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(scheduleFit) : null;
  if (ro) [root.firstElementChild, ...Array.from(scroll.children), foot].forEach((e) => e && ro.observe(e));

  const origCC = node.onConnectionsChange;
  node.onConnectionsChange = function () { const r = origCC?.apply(this, arguments); later(); return r; };
  const origConf = node.onConfigure;
  node.onConfigure = function () {
    const r = origConf?.apply(this, arguments);
    expEls.forEach((e) => { e.style.display = isExpert() ? "" : "none"; });
    refresh(); poll(true); later();
    pendingForce = false;   // размер из сохранённого графа не трогаем, только не даём ему стать меньше содержимого
    scheduleFit(); setTimeout(scheduleFit, 300); setTimeout(scheduleFit, 1200);
    return r;
  };
  const origRem = node.onRemoved;
  node.onRemoved = function () { clearTimeout(timer); cancelAnimationFrame(raf); ro?.disconnect(); window.removeEventListener("neron-cs-lang", onLang); return origRem?.apply(this, arguments); };

  layout(); refresh(); poll(true);
  settle(true);
  setTimeout(syncSlots, 50);
  setTimeout(scheduleFit, 300); setTimeout(scheduleFit, 1200);
}

app.registerExtension({
  name: "neron.autoprompter.studio",
  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData.name !== NODE) return;
    const orig = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function () {
      const r = orig?.apply(this, arguments);
      build(this);
      return r;
    };
  },
});
