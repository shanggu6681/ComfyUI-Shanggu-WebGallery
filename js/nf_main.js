import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { ensureCss, el, button, relabel, langBar, section, slider, toggle, select, showHelp, hideWidget, wget, wset, tr } from "./nf_common.js";

const MODE_PREVIEW = "Кадры (превью) / Frames (preview)";
const MODE_FULL = "Всё видео / Whole video";
const AREA_BOX = "Рамка героев / Hero box";

const HELP_RU = `ОСНОВНОЙ БЛОК
Вход: видео (image) и звук (audio). Выход: обработанное видео, звук и последний кадр.
1. Соедините выход «bus» блока «Кадры» со входом «frame_bus» этого блока (один провод).
2. «▶ Показать кадры» — из видео достаётся заданное число кадров (поровну по всей длине), они обрабатываются и появляются в блоке «Кадры». Видео дальше по цепочке не идёт, кадры появляются в квадратах блока «Кадры».
3. Правка кадра действует с этого кадра и на все следующие (или плавно между карточками — переключатель «Как действует правка»).
4. «✅ Применить ко всему видео» — берёт УЖЕ сгенерированное видео из памяти блока, обрабатывает его целиком вместе со звуком и отдаёт на сохранение. Новой генерации не будет. Обычный Run всегда останавливается на кадрах.
5. ВИДЕО: стабилизация, убирание мерцания, защита кожи, область (всё кадр или рамка героев).
   Судья сравнивает кадр с соседями по движению и гасит дрожь текстур, настоящее движение не трогает.
   Виден в режимах «после» и «шторка». Огранка (резкость контуров) теперь правится по кадрам в блоке «Кадры».
6. ЗВУК: усиление в дБ, нормализация пика, срез низких частот, плавное нарастание и затухание. Звук обрабатывается только кнопкой «Применить ко всему видео».
«↺ Сброс» возвращает значения по умолчанию.`;
const HELP_EN = `MAIN BLOCK
Inputs: video (image) and sound (audio). Outputs: processed video, audio and the last frame.
1. Wire the "bus" output of the Frames block to this block's "frame_bus" input (one wire).
2. "▶ Show frames" pulls the chosen number of frames out of the video (evenly spaced), processes them and shows them in the Frames block. Nothing continues down the chain; the frames appear in the squares of the Frames block.
3. A change on a frame applies from that frame to all following ones (or smoothly between cards — see "How edits apply").
4. "✅ Apply to whole video" takes the ALREADY generated video from the block's memory, processes all of it with the sound and sends it to saving. No new generation. A normal Run always stops at the frames.
5. VIDEO: stabilization, deflicker, skin protection, area (whole frame or hero box).
   Judge compares each frame with its neighbours along the motion and calms texture shimmer.
   Shows in "after" and "split" views. Edge sharpen (contours) is now set per frame in the Frames block.
6. AUDIO: gain in dB, peak normalize, low cut, fade in and out. Audio is processed only by "Apply to whole video".
"↺ Reset" restores the defaults.`;

const SLIDERS = {
  video: [["stab_strength", ["сила стабилизации", "stabilize strength"]], ["deflick_strength", ["сила дефлика", "deflicker strength"]], ["skin_protect", ["защита кожи", "skin protection"]]],
  box: [["box_x", ["рамка X %", "box X %"]], ["box_y", ["рамка Y %", "box Y %"]], ["box_w", ["рамка ширина %", "box width %"]], ["box_h", ["рамка высота %", "box height %"]]],
  audio: [["audio_gain_db", ["усиление, дБ", "gain, dB"]], ["audio_low_cut", ["срез низов, Гц (0 — выкл.)", "low cut, Hz (0 = off)"]], ["audio_fade_in", ["нарастание, с", "fade in, s"]], ["audio_fade_out", ["затухание, с", "fade out, s"]]],
};

// Both buttons take the stuck video from this block's memory: the generator and the LLM are never re-run.
// mode = preview queues only this block (frames for editing); mode = full also queues everything downstream (save nodes).
async function queueFromMemory(node, mode) {
  wset(node, "run_nonce", Date.now().toString(36) + "-" + Math.random().toString(36).slice(2));
  const { output, workflow } = await app.graphToPrompt();
  const id = String(node.id);
  const me = output[id];
  if (!me) throw new Error(tr(["блок не найден в графе (отключён?)", "block not in the graph (muted?)"]));
  // Drop the links that lead back to the generator: the block takes the video from its memory.
  delete me.inputs.image; delete me.inputs.audio; delete me.inputs.people_mask;
  me.inputs.mode = mode;
  // This block, and for the whole-video run everything downstream of it (Video Combine, save nodes...).
  const down = new Set([id]);
  if (mode === MODE_FULL) {
    for (let grew = true; grew;) {
      grew = false;
      for (const [nid, n] of Object.entries(output)) {
        if (down.has(nid)) continue;
        if (Object.values(n.inputs || {}).some((v) => Array.isArray(v) && down.has(String(v[0])))) { down.add(nid); grew = true; }
      }
    }
  }
  const pid = (crypto?.randomUUID?.() || (Date.now().toString(16) + "-" + Math.random().toString(16).slice(2)));
  const body = {
    client_id: api.clientId ?? api.initialClientId,
    prompt_id: pid,
    prompt: output,
    extra_data: { extra_pnginfo: { workflow } },
    partial_execution_targets: [...down],
  };
  // Listen BEFORE sending, so a fast run cannot slip past us.
  const stop = watchRun(pid, id, node.__nfStatus, mode);
  const r = await api.fetchApi("/prompt", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) {
    stop();
    let msg = await r.text();
    try { const j = JSON.parse(msg); msg = j?.error?.message || msg; } catch (_) {}
    throw new Error(msg);
  }
}

// The editor only draws results for runs it queued itself. "Apply" is sent by the block,
// so its results (Video Combine, Save Image) are handed to those nodes here.
function pushOutput(nodeId, output) {
  const g = app.graph;
  const n = g?.getNodeById?.(Number(nodeId)) ?? g?.getNodeById?.(nodeId);
  if (!n || !output) return;
  try { const cur = app.nodeOutputs || {}; app.nodeOutputs = { ...cur, [String(nodeId)]: output }; } catch (_) {}
  try { n.onExecuted?.(output); } catch (_) {}
  if (Array.isArray(output.images) && output.images.length) {
    try {
      n.imgs = output.images.map((im) => {
        const img = new Image();
        img.src = api.apiURL(`/view?filename=${encodeURIComponent(im.filename)}&subfolder=${encodeURIComponent(im.subfolder || "")}&type=${im.type || "output"}&rand=${Math.random()}`);
        return img;
      });
    } catch (_) {}
  }
  try { n.setDirtyCanvas?.(true, true); g?.setDirtyCanvas?.(true, true); } catch (_) {}
}

function watchRun(pid, selfId, statusEl, mode) {
  const evs = {};
  const stop = () => { for (const [k, f] of Object.entries(evs)) api.removeEventListener(k, f); };
  const say = (t) => { if (statusEl) statusEl.textContent = t; };
  evs.executed = (e) => {
    const d = e.detail || {};
    if (d.prompt_id !== pid) return;
    const nid = String(d.display_node || d.node);
    if (nid !== selfId) pushOutput(nid, d.output);
  };
  evs.execution_success = (e) => {
    if (e.detail?.prompt_id !== pid) return;
    stop();
    say(mode === MODE_FULL
      ? tr(["✅ Готово: видео — в Video Combine, последний кадр — в Save Image", "✅ Done: video in Video Combine, last frame in Save Image"])
      : tr(["✅ Кадры обновлены — смотрите блок «Кадры»", "✅ Frames updated — see the Frames block"]));
  };
  evs.execution_error = (e) => { if (e.detail?.prompt_id !== pid) return; stop(); say(tr(["Ошибка: ", "Error: "]) + (e.detail?.exception_message || "")); };
  evs.execution_interrupted = (e) => { if (e.detail?.prompt_id !== pid) return; stop(); say(tr(["Остановлено", "Interrupted"])); };
  for (const [k, f] of Object.entries(evs)) api.addEventListener(k, f);
  return stop;
}

function mount(node, specs) {
  ensureCss();
  const names = Object.keys(specs).filter((n) => n !== "image");
  let boxH = 760;
  const isExpert = () => !!node.properties?.neron_expert;
  names.forEach((n) => hideWidget(wget(node, n)));
  const ctl = {};
  const root = el("div", "nf-root");
  const scroll = el("div", "nf-scroll");
  const bind = (name, c) => { ctl[name] = c; };
  const sliderFor = (name, lab) => {
    const sp = (specs[name] && specs[name][1]) || {};
    const s = slider(lab, sp.min ?? 0, sp.max ?? 1, sp.step ?? 0.05, (v) => wset(node, name, v));
    bind(name, s); return s.row;
  };
  const toggleFor = (name, lab) => { const t = toggle(lab, (v) => { wset(node, name, v); }); bind(name, t); return t.row; };
  const selectFor = (name, lab, onChange) => { const s = select(lab, specs[name][0], (v) => { wset(node, name, v); onChange?.(); }); bind(name, s); return s.row; };

  const status = el("div"); status.style.cssText = "color:#9ab;font-size:11px;flex:none";
  node.__nfStatus = status;
  const prevBtn = button(["▶ Показать кадры", "▶ Show frames"], async () => {
    // Re-edit from the video kept in this block's memory: never queues the generator again.
    status.textContent = tr(["Готовлю кадры из уже сгенерированного видео…", "Preparing frames from the already generated video…"]);
    try { await queueFromMemory(node, MODE_PREVIEW); }
    catch (e) { status.textContent = tr(["Ошибка: ", "Error: "]) + (e?.message || e); }
  });
  const fullBtn = button(["✅ Применить ко всему видео", "✅ Apply to whole video"], async () => {
    // Keep the widget on "preview" so an ordinary Run always stops at the frames.
    // Apply queues ONLY this block + what hangs after it (save), using the video kept in the block's memory.
    status.textContent = tr(["Применяю ко всему видео…", "Applying to whole video…"]);
    try { await queueFromMemory(node, MODE_FULL); }
    catch (e) { status.textContent = tr(["Ошибка: ", "Error: "]) + (e?.message || e); }
  }, "main");
  const two = el("div", "nf-btns"); two.append(prevBtn, fullBtn);
  const boxRows = el("div"); boxRows.style.cssText = "display:flex;flex-direction:column;gap:6px";
  SLIDERS.box.forEach(([n, l]) => boxRows.appendChild(sliderFor(n, l)));

  // Expert switch: stored on the node (saved with the workflow), not a graph input.
  const expertT = toggle(["⚙ эксперт (все настройки)", "⚙ expert (all settings)"], (v) => {
    node.properties = node.properties || {};
    node.properties.neron_expert = !!v;
    node.setSize([node.size[0], v ? 900 : 560]);
    sync();
  });
  // Explicit frame numbers (expert): "1, 5, 12" instead of even spacing. Empty = even spacing.
  const framesWidget = wget(node, "frames_list");
  hideWidget(framesWidget);
  const framesRow = el("div", "nf-row");
  const framesLab = el("label"); framesLab.dataset.t = JSON.stringify(["номера кадров (пусто — поровну)", "frame numbers (empty = even)"]);
  const framesIn = el("input"); framesIn.type = "text"; framesIn.placeholder = "1, 5, 12";
  framesIn.style.cssText = "flex:1;min-width:0;background:#1f2127;color:#eee;border:1px solid #555;border-radius:4px;padding:3px";
  framesIn.onchange = () => wset(node, "frames_list", framesIn.value);
  framesRow.append(framesLab, framesIn);
  const expertRows = el("div"); expertRows.style.cssText = "display:flex;flex-direction:column;gap:6px";
  const expertBox = el("div"); expertBox.style.cssText = "display:flex;flex-direction:column;gap:6px";
  expertBox.append(
    section(["КАДРЫ", "FRAMES"], "#2d6a4f"),
    selectFor("carry", ["Как действует правка", "How edits apply"]),
    sliderFor("preview_count", ["сколько кадров достать", "frames to pull out"]),
    framesRow,
    section(["ВИДЕО (тонко)", "VIDEO (fine)"]),
    sliderFor(...SLIDERS.video[0]), sliderFor(...SLIDERS.video[1]), sliderFor(...SLIDERS.video[2]),
    selectFor("area", ["Где применять", "Where to apply"], () => sync()),
    boxRows,
    section(["ЗВУК (тонко)", "AUDIO (fine)"], "#6b4a8a"),
    sliderFor(...SLIDERS.audio[1]), sliderFor(...SLIDERS.audio[2]), sliderFor(...SLIDERS.audio[3]));
  expertRows.appendChild(expertBox);

  scroll.append(
    section(["ГЛАВНОЕ", "MAIN"], "#2d6a4f"),
    expertT.row,
    two, status,
    section(["ВИДЕО", "VIDEO"]),
    toggleFor("stabilize", ["стабилизация", "stabilize"]),
    toggleFor("deflicker", ["убрать мерцание", "deflicker"]),
    toggleFor("judge", ["судья: убрать дрожь текстур", "judge: calm texture shimmer"]),
    section(["ЗВУК", "AUDIO"], "#6b4a8a"),
    sliderFor(...SLIDERS.audio[0]), toggleFor("audio_normalize", ["нормализовать пик", "normalize peak"]),
    expertRows);

  const foot = el("div", "nf-btns");
  foot.append(
    button(["❓ Справка", "❓ Help"], () => showHelp((getLang() === "zh" && window.NeronZH?.HELP?.nf ? window.NeronZH.HELP.nf : HELP_RU), HELP_EN)),
    button(["↺ Сброс", "↺ Reset"], () => {
      if (!confirm(tr(["Сбросить значения этого блока?", "Reset this block's values?"]))) return;
      names.forEach((n) => { const sp = specs[n]; let d = sp[1]?.default; if (d === undefined && Array.isArray(sp[0])) d = sp[0][0]; if (d !== undefined) wset(node, n, d); });
      sync();
    }, "warn"));
  root.append(langBar(), scroll, foot);

  function sync() {
    // Run always stops at the frames; the whole video goes to saving only through the Apply button.
    const mw = wget(node, "mode");
    if (mw && mw.value !== MODE_PREVIEW) wset(node, "mode", MODE_PREVIEW);
    relabel(root);
    names.forEach((n) => { const c = ctl[n]; const w = wget(node, n); if (c && w) c.set(w.value); });
    boxRows.style.display = wget(node, "area")?.value === AREA_BOX ? "flex" : "none";
    expertT.set(isExpert());
    expertRows.style.display = isExpert() ? "flex" : "none";
    framesIn.value = wget(node, "frames_list")?.value || "";
    root.querySelectorAll("option").forEach((o) => { o.textContent = tr(JSON.parse(o.dataset.t)); });
  }
  const onLang = () => sync();
  window.addEventListener("neron-cs-lang", onLang);
  const rm = node.onRemoved;
  node.onRemoved = function () { window.removeEventListener("neron-cs-lang", onLang); rm?.apply(this, arguments); };
  const exe = node.onExecuted;
  node.onExecuted = function (msg) {
    exe?.apply(this, arguments);
    const g = msg?.neron_frames?.[0]; if (!g) return;
    const base = g.mode === "full" ? ["Готово: обработано всё видео", "Done: whole video processed"] : ["Показаны кадры — смотрите блок «Кадры»", "Frames shown — see the Frames block"];
    status.textContent = tr(base) + (g.skipped?.length ? tr([` · кадры вне видео: ${g.skipped.join(", ")}`, ` · frames beyond video: ${g.skipped.join(", ")}`]) : "");
  };
  const conf = node.onConfigure;
  node.onConfigure = function () { conf?.apply(this, arguments); sync(); };

  const dw = node.addDOMWidget("nf_main_ui", "nf_main", root, { serialize: false, hideOnZoom: false });
  dw.computeSize = (width) => [width, isExpert() ? 840 : 500];
  sync();
  node.setSize([Math.max(node.size[0], 460), isExpert() ? 960 : 620]);
}

app.registerExtension({
  name: "agent.neron_clarity_studio.main",
  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData.name !== "NeronClarityMain") return;
    const specs = { ...(nodeData.input?.required || {}) };
    // Optional widgets the UI draws itself (frames list, judge) need their specs too.
    for (const k of ["frames_list", "judge", "run_nonce"]) {
      if (nodeData.input?.optional?.[k]) specs[k] = nodeData.input.optional[k];
    }
    const orig = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function () { orig?.apply(this, arguments); mount(this, specs); };
  },
});
