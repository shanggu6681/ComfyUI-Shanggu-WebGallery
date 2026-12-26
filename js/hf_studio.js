// ⚡ Neron H3 Fast — оформление ноды в стиле Neron Clarity (тёмные панели, цветные секции,
// ползунки, переключатель языка RU/EN). Все настоящие виджеты остаются источником значений,
// панель лишь рисует их по имени и прячет нативные.
import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const NODE = "NeronH3Fast";
const LS = "neron_hf_lang";
const getLang = () => (localStorage.getItem(LS) === "en" ? "en" : "zh");  // Shanggu: 默认中文
const setLang = (l) => { localStorage.setItem(LS, l); window.dispatchEvent(new Event("neron-hf-lang")); };
// строка "ru / en" или пара [ru, en]
const tr = (s) => {
  if (getLang() === "zh" && window.NeronZH) return window.NeronZH.translate(s);
  const [ru, en] = Array.isArray(s) ? s : String(s).split(" / ");
  return getLang() === "en" ? (en ?? ru) : ru;
};

const HELP_RU = `⚡ Neron H3 Fast — быстрый движок MiniMax H3 (только генерация, без обвязки).

• Что происходит в ролике — опиши сцену словами (можно по-русски, английский надёжнее).
• Длительность, с — 0–15 (по умолчанию 5). Число кадров H3 подгоняет сам под сетку 17k+5.
• Размер кадра — «авто 576p по кадру» (короткая сторона 576 по пропорциям первого кадра; без кадра 1024×576). Варианты: 1024×576, 576×1024, 768×448 (ультра-быстро), 1344×768 (нативно H3).
• Режим — ⚡ Быстро 8 шагов (лучшее качество) или 🎯 Средне 6 (быстрее, чуть мягче). 4 шага убраны: модель галлюцинирует.
• Сид — номер варианта; 🎲 — случайный.
• Апскейл — отдельная нода «🔼 Neron H3 Fast — апскейл». Ставь её ПОСЛЕ Clarity (по сглаженным и грейдованным кадрам), перед Create Video. Для видео — 🔢 Ланцош (цифровой): 2–3 с на ролик. 🤖 Модель (нейросеть) даёт чуть больше деталей, но на видео очень медленно (4–12 минут на 5-сек ролик; один кадр 4–10 с) — только для фото/коротких клипов; не так всё просто. Так на слабом ПК можно сгенерировать 576p, обработать Clarity и увеличить ×1.5/×2.
• Входы (слева): image — первый кадр; last_image — последний; mid_frame_1 / mid_frame_2 — кадры-якоря раскадровки (~1/3 и ~2/3 ролика).
• Выходы (справа): video (кадры), audio (звук 32 кГц), last_frame (последний кадр). Дальше — Create Video (fps 24) → Save Video.
• Хочешь качество выше: подключи AutoPrompter (NeronAutoPrompterStudioV2) к prompt и/или наш Clarity (Main + Frames) на выход video/audio.
Модели ищутся по именам в models/diffusion_models, text_encoders, vae, loras.`;

const HELP_EN = `⚡ Neron H3 Fast — a fast MiniMax H3 engine (generation only).

• What happens in the video — describe the scene (any language; English is safer).
• Length, s — 0–15 (default 5). H3 snaps the frame count to its 17k+5 grid itself.
• Frame size — "auto 576p" (short side 576 following the first frame; 1024×576 without one). Options: 1024×576, 576×1024, 768×448 (ultra-fast), 1344×768 (native H3).
• Mode — ⚡ Fast 8 steps (best quality) or 🎯 Medium 6 (faster, slightly softer). 4 steps removed: the model hallucinates.
• Seed — variant number; 🎲 — random.
• Upscale is a separate node «🔼 Neron H3 Fast — апскейл». Place it AFTER Clarity (on smoothed, graded frames), before Create Video. For video use 🔢 Lanczos (digital): 2–3 s per clip. 🤖 Model (neural) adds slightly more detail but is very slow on video (4–12 min per 5-s clip; 4–10 s per frame) — photos and short clips only; it is not that simple. On slow PCs: generate 576p, grade in Clarity, then upscale ×1.5/×2.
• Inputs (left): image — first frame; last_image — last frame; mid_frame_1 / mid_frame_2 — storyboard anchors (~1/3 and ~2/3 of the video).
• Outputs (right): video, audio (32 kHz stereo), last_frame. Then Create Video (fps 24) → Save Video.
• For more quality: wire AutoPrompter (NeronAutoPrompterStudioV2) into prompt and/or our Clarity (Main + Frames) after video/audio.`;

function ensureCss() {
  if (document.getElementById("nhf-css")) return;
  const st = document.createElement("style");
  st.id = "nhf-css";
  st.textContent = `
.nhf-root{box-sizing:border-box;width:100%;color:#dde;font:12px sans-serif}
.nhf-root *{box-sizing:border-box}
.nhf-inner{display:flex;flex-direction:column;gap:6px;padding:2px}
.nhf-btn{width:100%;padding:7px 8px;border:1px solid #555;border-radius:6px;background:#2b2d33;color:#eee;cursor:pointer;font:600 12px sans-serif}
.nhf-btn:hover{background:#3a3d46}
.nhf-btn.lang{font-size:13px;padding:9px 8px;background:#26364f;border-color:#3d5a85;letter-spacing:.3px}
.nhf-btn.warn{background:#7a3b2e;border-color:#a5523f}
.nhf-btns{display:flex;gap:6px}
.nhf-sec{padding:4px 8px;border-radius:4px;font:700 11px sans-serif;letter-spacing:.8px;color:#fff;background:#3b4a63}
.nhf-row{display:flex;align-items:center;gap:8px;min-height:22px}
.nhf-row label{flex:0 0 38%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#bbc}
.nhf-row input[type=range]{flex:1;min-width:0;accent-color:#f0a030}
.nhf-row .v{flex:0 0 44px;text-align:right;color:#fff;font-variant-numeric:tabular-nums}
.nhf-row select{flex:1;min-width:0;background:#1f2127;color:#eee;border:1px solid #555;border-radius:4px;padding:3px}
.nhf-row input[type=checkbox]{accent-color:#40916c;width:15px;height:15px}
.nhf-lab{color:#bbc;font-size:12px}
.nhf-ta{width:100%;min-height:78px;resize:vertical;background:#101a2b;color:#e8f1ff;border:1px solid #334c72;border-radius:6px;padding:7px 9px;font:13px/1.45 sans-serif;outline:none}
.nhf-note{color:#93a2b4;font-size:11px;line-height:1.4}
.nhf-status{color:#9ab;font-size:11px;min-height:15px;flex:none}
.nhf-seedrow{display:flex;gap:8px;align-items:center;min-height:22px}
.nhf-seedrow label{flex:0 0 38%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#bbc}
.nhf-seedrow input[type=number]{flex:1;min-width:0;background:#1f2127;color:#eee;border:1px solid #555;border-radius:4px;padding:3px 6px;font:12px sans-serif}
.nhf-seedrow .nhf-btn{width:auto;padding:3px 10px;flex:none}
.nhf-modal{position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:99999;display:flex;align-items:center;justify-content:center}
.nhf-modal .box{background:#1b1d23;color:#dde;border:1px solid #555;border-radius:8px;max-width:640px;max-height:82vh;overflow:auto;padding:16px 20px;font:13px/1.55 sans-serif;white-space:pre-wrap}
`;
  document.head.appendChild(st);
}

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

function button(pair, onClick, cls = "") {
  const b = el("button", "nhf-btn " + cls);
  b.type = "button";
  b.dataset.t = JSON.stringify(pair);
  b.textContent = tr(pair);
  b.onclick = onClick;
  return b;
}

const relabel = (root) => root.querySelectorAll("[data-t]").forEach((n) => { n.textContent = tr(JSON.parse(n.dataset.t)); });

function section(pair, color) {
  const s = el("div", "nhf-sec");
  s.dataset.t = JSON.stringify(pair);
  s.textContent = tr(pair);
  if (color) s.style.background = color;
  return s;
}

function slider(pair, min, max, step, onInput) {
  const row = el("div", "nhf-row");
  const lab = el("label"); lab.dataset.t = JSON.stringify(pair); lab.textContent = tr(pair);
  const r = el("input"); r.type = "range"; r.min = min; r.max = max; r.step = step;
  const v = el("span", "v");
  const dec = String(step).includes(".") ? String(step).split(".")[1].length : 0;
  r.oninput = () => { v.textContent = (+r.value).toFixed(dec); onInput(+r.value); };
  row.append(lab, r, v);
  return { row, set(val) { r.value = val; v.textContent = (+val).toFixed(dec); } };
}

function toggle(pair, onChange) {
  const row = el("div", "nhf-row");
  const lab = el("label"); lab.dataset.t = JSON.stringify(pair); lab.textContent = tr(pair);
  const c = el("input"); c.type = "checkbox"; c.onchange = () => onChange(c.checked);
  row.append(lab, c);
  return { row, set(v) { c.checked = !!v; } };
}

function select(pair, options, onChange) {
  const row = el("div", "nhf-row");
  const lab = el("label"); lab.dataset.t = JSON.stringify(pair); lab.textContent = tr(pair);
  const s = el("select");
  options.forEach((o) => { const op = el("option"); op.value = o; op.dataset.t = JSON.stringify(o); op.textContent = tr(o); s.appendChild(op); });
  s.onchange = () => onChange(s.value);
  row.append(lab, s);
  return { row, set(v) { s.value = v; } };
}

function showHelp() {
  const m = el("div", "nhf-modal");
  const box = el("div", "box");
  box.textContent = getLang() === "zh" && window.NeronZH?.HELP?.hf ? window.NeronZH.HELP.hf : (getLang() === "en" ? HELP_EN : HELP_RU);
  const close = button(["Закрыть", "Close"], () => m.remove());
  close.style.marginTop = "12px";
  close.style.width = "auto";
  box.appendChild(close);
  m.onclick = (e) => { if (e.target === m) m.remove(); };
  m.appendChild(box);
  document.body.appendChild(m);
}

function hideWidget(w) {
  if (!w) return;
  w.type = "hidden"; w.hidden = true; w.computeSize = () => [0, -4];
  for (const e of [w.inputEl, w.element]) if (e && e.style) e.style.display = "none";
}

const wget = (node, name) => node.widgets?.find((w) => w.name === name) || null;
function wset(node, name, value) {
  const w = wget(node, name);
  if (!w) return;
  w.value = value;
  try { w.callback?.(value, app.canvas, node, [0, 0], null); } catch (_) {}
  try { app.graph?.setDirtyCanvas?.(true, true); } catch (_) {}
}

function mount(node, specs) {
  ensureCss();
  for (const w of node.widgets || []) hideWidget(w);

  const root = el("div", "nhf-root");
  const inner = el("div", "nhf-inner");
  root.appendChild(inner);
  for (const ev of ["pointerdown", "mousedown", "wheel", "keydown", "contextmenu"]) {
    root.addEventListener(ev, (e) => { if (e.target.closest("select,input,textarea,button")) e.stopPropagation(); }, { passive: true });
  }

  // язык — как в Clarity: одна кнопка на всю ширину
  const langBtn = button(["🌐  ● 中文    ○ English", "🌐  ○ 中文    ● English"], () => { setLang(getLang() === "zh" ? "en" : "zh"); sync(); }, "lang");
  inner.append(langBtn);

  // ГЛАВНОЕ
  inner.append(section("ГЛАВНОЕ / MAIN", "#2d6a4f"));
  const pLab = el("div", "nhf-lab");
  pLab.dataset.t = JSON.stringify(["Что происходит в ролике", "What happens in the video"]);
  pLab.textContent = tr(JSON.parse(pLab.dataset.t));
  const ta = el("textarea", "nhf-ta");
  ta.spellcheck = false;
  ta.dataset.ph = JSON.stringify(["Например: девушка в белом платье поворачивает голову к камере и улыбается, мягкий свет…",
                                   "For example: a woman in a white dress turns her head to the camera and smiles, soft light…"]);
  ta.oninput = () => wset(node, "prompt", ta.value);
  inner.append(pLab, ta);

  const secSlider = slider(["Длительность, с", "Length, s"], 0, 15, 0.5, (v) => wset(node, "seconds", v));
  inner.append(secSlider.row);

  const sizeSel = select(["Размер кадра", "Frame size"], specs.size?.[0] || [], (v) => wset(node, "size", v));
  inner.append(sizeSel.row);
  const modeSel = select(["Режим", "Mode"], specs.mode?.[0] || [], (v) => wset(node, "mode", v));
  inner.append(modeSel.row);

  // СИД
  inner.append(section("СИД / SEED", "#6b4a8a"));
  const seedRow = el("div", "nhf-seedrow");
  const seedLab = el("label"); seedLab.dataset.t = JSON.stringify(["Сид", "Seed"]); seedLab.textContent = tr(JSON.parse(seedLab.dataset.t));
  const seedInp = document.createElement("input"); seedInp.type = "number"; seedInp.min = "0"; seedInp.max = "4294967295"; seedInp.step = "1";
  seedInp.onchange = () => { const v = Number(seedInp.value); if (isFinite(v)) wset(node, "seed", Math.max(0, Math.trunc(v))); };
  const dice = button(["🎲", "🎲"], () => { wset(node, "seed", Math.floor(Math.random() * 0xFFFFFFFF)); sync(); });
  seedRow.append(seedLab, seedInp, dice);
  inner.append(seedRow);

  // Shanggu: 模型下拉（直接控制引擎加载的文件）
  inner.append(section("🧩 模型选择 / 🧩 Models", "#3d6b5a"));
  const modelSels = [];
  for (const [key, label] of [
    ["unet_model", "主模型 (UNET)"],
    ["clip_model", "文本编码器 (CLIP)"],
    ["vae_video_model", "视频 VAE"],
    ["vae_audio_model", "音频 VAE"],
    ["turbo_lora_model", "Turbo 加速 LoRA"],
  ]) {
    const opts = specs[key]?.[0] || [];
    if (!opts.length) continue;
    const sel = select([label, label], opts, (v) => wset(node, key, v));
    inner.append(sel.row);
    modelSels.push([key, sel]);
  }

  // статус + справка/сброс
  const status = el("div", "nhf-status");
  status.dataset.idle = JSON.stringify(["Ждёт запуска.", "Waiting for a run."]);
  status.textContent = tr(JSON.parse(status.dataset.idle));
  inner.append(status);
  const foot = el("div", "nhf-btns");
  const resetBtn = button(["↺ Сброс", "↺ Reset"], () => reset(), "warn");
  foot.append(button(["❓ Справка", "❓ Help"], () => showHelp()), resetBtn);
  inner.append(foot);

  function reset() {
    wset(node, "seconds", 5.0);
    wset(node, "size", (specs.size?.[0] || [""])[0]);
    wset(node, "mode", (specs.mode?.[0] || [""])[0]);
    wset(node, "seed", 1);
    sync();
  }

  // статус по событиям ComfyUI
  const busy = { on: false };
  const setIdle = () => { if (!busy.on) status.textContent = tr(JSON.parse(status.dataset.idle)); };
  const onExecuting = (e) => {
    const nid = e.detail?.node;
    if (nid != null && String(nid) === String(node.id)) {
      busy.on = true;
      status.textContent = tr(["⏳ Идёт генерация…", "⏳ Generating…"]);
    } else if (nid == null && busy.on) {
      busy.on = false;
      status.textContent = tr(["✅ Готово", "✅ Done"]);
    }
  };
  const onError = () => { busy.on = false; status.textContent = tr(["❌ Ошибка — подробности в консоли", "❌ Error — see the console"]); };
  const onInterrupt = () => { busy.on = false; status.textContent = tr(["Остановлено", "Interrupted"]); };
  api.addEventListener("executing", onExecuting);
  api.addEventListener("execution_error", onError);
  api.addEventListener("execution_interrupted", onInterrupt);

  // размер панели (как в Neron Image)
  const height = () => Math.ceil(inner.scrollHeight) + 8;
  let lastH = 0;
  function fit() {
    requestAnimationFrame(() => {
      const h = height();
      if (Math.abs(h - lastH) < 2) return;
      lastH = h;
      try { const sz = node.computeSize(); node.setSize([Math.max(node.size[0], 460), sz[1]]); } catch (_) {}
      try { app.graph?.setDirtyCanvas(true, true); } catch (_) {}
    });
  }

  function sync() {
    relabel(root);
    ta.placeholder = tr(JSON.parse(ta.dataset.ph));
    if (document.activeElement !== ta) ta.value = String(wget(node, "prompt")?.value ?? "");
    secSlider.set(Number(wget(node, "seconds")?.value ?? 5));
    sizeSel.set(wget(node, "size")?.value);
    modeSel.set(wget(node, "mode")?.value);
    for (const [key, sel] of modelSels) sel.set(wget(node, key)?.value);
    if (document.activeElement !== seedInp) seedInp.value = String(wget(node, "seed")?.value ?? 1);
    setIdle();
    fit();
  }
  const onLang = () => sync();
  window.addEventListener("neron-hf-lang", onLang);
  const rm = node.onRemoved;
  node.onRemoved = function () {
    window.removeEventListener("neron-hf-lang", onLang);
    api.removeEventListener("executing", onExecuting);
    api.removeEventListener("execution_error", onError);
    api.removeEventListener("execution_interrupted", onInterrupt);
    rm?.apply(this, arguments);
  };
  const conf = node.onConfigure;
  node.onConfigure = function () { conf?.apply(this, arguments); sync(); };

  const dw = node.addDOMWidget("nhf_ui", "nhf_ui", root, {
    serialize: false, hideOnZoom: false,
    getMinHeight: height, getHeight: height,
  });
  if (dw) { dw.serialize = false; dw.computeSize = () => [Math.max(node.size[0], 460), height()]; }
  setTimeout(() => { sync(); }, 60);
}

// ============================================================
//  АПСКЕЙЛ (отдельная нода ПОСЛЕ Clarity) — тот же стиль
// ============================================================
function mountUpscale(node, specs) {
  ensureCss();
  for (const w of node.widgets || []) hideWidget(w);
  const root = el("div", "nhf-root");
  const inner = el("div", "nhf-inner");
  root.appendChild(inner);
  for (const ev of ["pointerdown", "mousedown", "wheel", "keydown", "contextmenu"]) {
    root.addEventListener(ev, (e) => { if (e.target.closest("select,input,textarea,button")) e.stopPropagation(); }, { passive: true });
  }
  const langBtn = button(["🌐  ● 中文    ○ English", "🌐  ○ 中文    ● English"], () => { setLang(getLang() === "zh" ? "en" : "zh"); sync(); }, "lang");
  inner.append(langBtn);
  inner.append(section("АПСКЕЙЛ / UPSCALE", "#2f5f8a"));
  const methodSel = select(["Способ", "Method"], specs.method?.[0] || [], (v) => wset(node, "method", v));
  const modelSel = select(["Модель", "Model"], specs.model?.[0] || [], (v) => wset(node, "model", v));
  const scaleSel = select(["Во сколько раз", "Scale"], specs.scale?.[0] || ["×1.5", "×2"], (v) => wset(node, "scale", v));
  const sharpSl = slider(["Мягкая резкость", "Mild sharpening"], 0, 1.5, 0.05, (v) => wset(node, "sharpness", v));
  inner.append(methodSel.row, modelSel.row, scaleSel.row, sharpSl.row);
  const note = el("div", "nhf-note");
  note.dataset.t = JSON.stringify([
    "Ставь ПОСЛЕ Clarity (по сглаженным и грейдованным кадрам), перед Create Video.\n• 🔢 Ланцош (цифровой) — для видео: 2–3 секунды на 5-сек ролик.\n• 🤖 Модель (нейросеть) — детали чуть чище, но на видео ОЧЕНЬ медленно: один кадр 4–10 с, 5-сек ролик — 4–12 минут (UltraSharp быстрее, Nomos8kDAT медленнее). Нет выгоды на видео — бери для фото и коротких клипов.\n• Сверху — мягкая резкость (0 — выкл).",
    "Place AFTER Clarity (on smoothed, graded frames), before Create Video.\n• 🔢 Lanczos (digital) — for video: 2–3 s per 5-s clip.\n• 🤖 Model (neural) — slightly cleaner detail, but VERY slow on video: 4–10 s per frame, 4–12 min per 5-s clip (UltraSharp is faster, Nomos8kDAT slower). Not worth it for video — use for photos and short clips.\n• Mild sharpening on top (0 = off)."]);
  note.textContent = tr(JSON.parse(note.dataset.t));
  inner.append(note);
  const foot = el("div", "nhf-btns");
  foot.append(button(["↺ Сброс", "↺ Reset"], () => {
    wset(node, "method", (specs.method?.[0] || [""])[0]);
    wset(node, "model", (specs.model?.[0] || [""])[0]);
    wset(node, "scale", (specs.scale?.[0] || ["×2"])[specs.scale?.[0]?.length > 1 ? 1 : 0]);
    wset(node, "sharpness", 0.4);
    sync();
  }, "warn"));
  inner.append(foot);
  const height = () => Math.ceil(inner.scrollHeight) + 8;
  let lastH = 0;
  function fit() {
    requestAnimationFrame(() => {
      const h = height();
      if (Math.abs(h - lastH) < 2) return;
      lastH = h;
      try { const sz = node.computeSize(); node.setSize([Math.max(node.size[0], 380), sz[1]]); } catch (_) {}
      try { app.graph?.setDirtyCanvas(true, true); } catch (_) {}
    });
  }
  function sync() {
    relabel(root);
    const method = String(wget(node, "method")?.value || "");
    methodSel.set(method);
    modelSel.set(wget(node, "model")?.value);
    modelSel.row.style.display = method.startsWith("🤖") ? "" : "none";
    scaleSel.set(wget(node, "scale")?.value);
    sharpSl.set(Number(wget(node, "sharpness")?.value ?? 0.4));
    fit();
  }
  const onLang = () => sync();
  window.addEventListener("neron-hf-lang", onLang);
  const rm = node.onRemoved;
  node.onRemoved = function () { window.removeEventListener("neron-hf-lang", onLang); rm?.apply(this, arguments); };
  const conf = node.onConfigure;
  node.onConfigure = function () { conf?.apply(this, arguments); sync(); };
  const dw = node.addDOMWidget("nhf_up_ui", "nhf_up_ui", root, { serialize: false, hideOnZoom: false, getMinHeight: height, getHeight: height });
  if (dw) { dw.serialize = false; dw.computeSize = () => [Math.max(node.size[0], 380), height()]; }
  setTimeout(() => { sync(); }, 60);
}

app.registerExtension({
  name: "Neron.H3.Fast.UI",
  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData.name === "NeronH3Fast") {
      const orig = nodeType.prototype.onNodeCreated;
      nodeType.prototype.onNodeCreated = function () {
        orig?.apply(this, arguments);
        try { mount(this, nodeData.input?.required || {}); } catch (e) { console.error("[Neron H3 Fast UI]", e); }
      };
    } else if (nodeData.name === "NeronFastUpscale") {
      const orig = nodeType.prototype.onNodeCreated;
      nodeType.prototype.onNodeCreated = function () {
        orig?.apply(this, arguments);
        try { mountUpscale(this, nodeData.input?.required || {}); } catch (e) { console.error("[Neron H3 Fast Upscale UI]", e); }
      };
    }
  },
});
