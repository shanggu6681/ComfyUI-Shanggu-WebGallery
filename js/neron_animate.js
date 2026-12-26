// 🎬 Neron Animate — панель ноды в стиле Neron (LTX Engine / H3 Fast): тёмная панель, цветные секции,
// переключатель языка 🌐 RU/EN, «⚙ Эксперт» для тонких настроек, часы прогона, прогресс, окно моделей 📥 и справка.
// Все значения хранятся в настоящих виджетах (панель их рисует и прячет нативные).
import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const NODE = "NeronAnimate";
const LS_LANG = "neron_animate_lang";
const getLang = () => (localStorage.getItem(LS_LANG) === "en" ? "en" : "zh");  // Shanggu: 默认中文
const setLang = (l) => { localStorage.setItem(LS_LANG, l); window.dispatchEvent(new Event("neron-animate-lang")); };
const asPair = (s) => (Array.isArray(s) ? s : (String(s).includes(" / ") ? String(s).split(" / ") : [String(s), String(s)]));
const tr = (pair) => {
    if (getLang() === "zh" && window.NeronZH) return window.NeronZH.translate(pair);
    const [ru, en] = asPair(pair);
    return getLang() === "en" ? (en ?? ru) : ru;
};

// Перевод строк, которые движок пишет в статус (стадии приходят парой «RU / EN»).
const S = {
    idle: ["Ждёт запуска.", "Waiting for a run."],
    busy: ["⏳ Идёт генерация…", "⏳ Generating…"],
    ok: ["✅ Готово", "✅ Done"],
    err: ["❌ Ошибка — подробности в логе/консоли", "❌ Error — see log/console"],
    stop: ["Остановлено", "Interrupted"],
    gen: ["Генерация / Generating", "Generating"],
};

function ensureCss() {
    if (document.getElementById("na-css")) return;
    const st = document.createElement("style");
    st.id = "na-css";
    st.textContent = `
.na-root{box-sizing:border-box;width:100%;height:auto;color:#dde;font:12px sans-serif;padding:2px;display:block}
.na-root *{box-sizing:border-box}
.na-panel{display:flex;flex-direction:column;gap:6px;background:linear-gradient(180deg,#1f1b14,#16130e);border:1px solid #4f4333;border-radius:10px;padding:8px}
.na-head{display:flex;align-items:center;justify-content:space-between;gap:6px;font:700 11px sans-serif;letter-spacing:.8px;color:#f0b46a;min-width:0}
.na-head-r{display:flex;align-items:center;gap:5px;flex:none}
.na-clock{font:700 11px ui-monospace,Consolas,monospace;letter-spacing:.2px;color:#f0a030;background:#1b1a14;border:1px solid #4a3b1b;border-radius:999px;padding:1px 7px;min-width:56px;text-align:center;white-space:nowrap}
.na-clock.run{color:#ffd28a;border-color:#8a6a2a}
.na-clock.done{color:#8fd694;border-color:#2e5a3a;background:#13201a}
.na-clock.err{color:#ff8b7b;border-color:#5a2e2a;background:#211414}
.na-lang{flex:none;padding:2px 7px;font-size:10px;min-width:0;border-radius:999px;letter-spacing:0}
.na-expert-btn{flex:none;padding:2px 7px;font-size:10px;min-width:0;border-radius:999px;letter-spacing:0;opacity:.85}
.na-expert-btn.on{background:#5a3b15;border-color:#c98a2b;color:#ffd28a;opacity:1}
.na-simple .na-exp{display:none !important}
.na-ctl{display:flex;flex-direction:column;gap:5px}
.na-sec{padding:3px 8px;border-radius:4px;font:700 10px sans-serif;letter-spacing:.7px;color:#fff;background:#3b4a63}
.na-row{display:flex;align-items:center;gap:7px;min-height:22px}
.na-row label{flex:0 0 42%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#cdbfae;font-size:12px}
.na-row input[type=range]{flex:1;min-width:0;accent-color:#f0a030}
.na-row .na-v{flex:0 0 44px;text-align:right;color:#fff;font-variant-numeric:tabular-nums;font-size:12px}
.na-row select{flex:1;min-width:0;background:#241f18;color:#eee;border:1px solid #5a5040;border-radius:4px;padding:3px;font-size:12px}
.na-row input[type=number]{flex:1;min-width:0;background:#241f18;color:#eee;border:1px solid #5a5040;border-radius:4px;padding:3px 6px;font:12px sans-serif}
.na-row .na-x{flex:none;color:#cdbfae;font-size:12px}
.na-row input[type=checkbox]{accent-color:#f0a030;width:15px;height:15px}
.na-area{display:flex;flex-direction:column;gap:3px}
.na-lab{color:#cdbfae;font-size:11px}
.na-ta{width:100%;min-height:44px;background:#12151b;color:#e8f1ff;border:1px solid #3a4a5e;border-radius:6px;padding:6px 8px;font:12px/1.4 sans-serif;outline:none;resize:vertical}
.na-ta:focus{border-color:#c98a2b}
.na-note{color:#93a2b4;font-size:11px;line-height:1.4}
.na-note.blue{color:#8fb3d9}
.na-note.warn{color:#e0b26a}
.na-caprow{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.na-caprow .na-btn{flex:none;width:auto;padding:3px 9px;font-size:11px}
.na-capst{color:#93a2b4;font-size:11px;line-height:1.35;white-space:pre-wrap;flex:1 1 140px}
.na-capst.busy{color:#f0c674}
.na-capst.ok{color:#8fd694}
.na-capst.err{color:#ff8b7b}
.na-seedrow{display:flex;gap:7px;align-items:center;min-height:22px}
.na-seedrow label{flex:0 0 42%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#cdbfae;font-size:12px}
.na-seedrow input[type=number]{flex:1;min-width:0;background:#241f18;color:#eee;border:1px solid #5a5040;border-radius:4px;padding:3px 6px;font:12px sans-serif}
.na-seedrow .na-btn{width:auto;padding:3px 10px;flex:none}
.na-btns{display:flex;gap:6px;flex-wrap:wrap}
.na-btns .na-btn{flex:1 1 30%;width:auto}
.na-btn{flex:none;min-width:34px;padding:5px 9px;border:1px solid #5a5040;border-radius:6px;background:#2e2820;color:#f3ead9;cursor:pointer;font:600 12px sans-serif}
.na-btn:hover{background:#3d3529}
.na-btn.warn{background:#4a2c22;border-color:#8a4a38}
.na-btn.go{background:#22543d;border-color:#2f855a}
.na-status{color:#9ab;font-size:11px;min-height:14px}
.na-status.busy{color:#f0c674}
.na-status.ok{color:#8fd694}
.na-status.err{color:#ff8b7b}
.na-bar{height:4px;background:#222a35;border-radius:3px;overflow:hidden}
.na-bar>i{display:block;height:100%;width:0%;background:linear-gradient(90deg,#2d8a5e,#f0a030);transition:width .25s linear}
.na-modal{position:fixed;inset:0;background:rgba(0,0,0,.62);z-index:99999;display:flex;align-items:center;justify-content:center}
.na-box{background:#1b1d23;color:#dde;border:1px solid #555;border-radius:8px;max-width:680px;max-height:84vh;overflow:auto;padding:16px 20px;font:13px/1.55 sans-serif;white-space:pre-wrap}
`;
    document.head.appendChild(st);
}

// ---------- tiny DOM helpers ----------
const mkEl = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const setT = (el, pair) => { el.dataset.t = JSON.stringify(pair); el.textContent = tr(pair); return el; };
const setPair = (el, pair) => { setT(el, pair); };
const relabelTree = (root) => {
    root.querySelectorAll("[data-t]").forEach((n) => { try { n.textContent = tr(JSON.parse(n.dataset.t)); } catch (_) {} });
    root.querySelectorAll("[data-ph]").forEach((n) => { try { n.placeholder = tr(JSON.parse(n.dataset.ph)); } catch (_) {} });
};
const domVisible = (el) => !!(el && el.isConnected && el.getClientRects().length > 0);
const isExpert = (node) => !!(node && node.properties && node.properties.neron_animate_expert);
const wget = (node, name) => (node?.widgets || []).find((w) => w.name === name) || null;
function wset(node, name, value) {
    const w = wget(node, name);
    if (!w) return;
    w.value = value;
    try { w.callback?.(value, app.canvas, node, [0, 0], null); } catch (_) {}
    try { app.graph?.setDirtyCanvas?.(true, true); } catch (_) {}
}
function hideWidget(w) {
    if (!w) return;
    w.type = "hidden"; w.hidden = true; w.computeSize = () => [0, -4];
    for (const e of [w.inputEl, w.element]) if (e && e.style) e.style.display = "none";
}
function uiSection(pair, color) { const s = setT(mkEl("div", "na-sec"), pair); if (color) s.style.background = color; return s; }
function uiButton(pair, onClick, cls = "") {
    const b = setT(mkEl("button", "na-btn " + cls), pair); b.type = "button"; b.onclick = onClick; return b;
}
function uiNote(pair, cls = "") { return setT(mkEl("div", "na-note " + cls), pair); }
function uiSlider(node, name, pair, min, max, step, onChange, cls = "") {
    const row = mkEl("div", "na-row " + cls);
    const lab = setT(mkEl("label"), pair);
    const r = mkEl("input"); r.type = "range"; r.min = min; r.max = max; r.step = step;
    const v = mkEl("span", "na-v");
    const dec = String(step).includes(".") ? String(step).split(".")[1].length : 0;
    r.oninput = () => { v.textContent = (+r.value).toFixed(dec); wset(node, name, (step < 1 || dec > 0) ? +r.value : parseInt(r.value, 10)); onChange?.(+r.value); };
    row.append(lab, r, v);
    return { row, set(val) { if (val == null) return; r.value = val; v.textContent = (+val).toFixed(dec); } };
}
function uiSelect(node, name, pair, options, onChange, cls = "") {
    const row = mkEl("div", "na-row " + cls);
    const lab = setT(mkEl("label"), pair);
    const s = mkEl("select");
    (options || []).forEach((o) => { const op = mkEl("option"); op.value = o; op.dataset.t = JSON.stringify(asPair(o)); op.textContent = tr(o); s.appendChild(op); });
    s.onchange = () => { wset(node, name, s.value); onChange?.(s.value); };
    row.append(lab, s);
    return { row, set(v) { if (v != null) s.value = v; }, el: s };
}
function uiToggle(node, name, pair, onChange, cls = "") {
    const row = mkEl("div", "na-row " + cls);
    const lab = setT(mkEl("label"), pair);
    const c = mkEl("input"); c.type = "checkbox";
    c.onchange = () => { wset(node, name, c.checked); onChange?.(c.checked); };
    row.append(lab, c);
    return { row, set(v) { c.checked = !!v; } };
}
function uiArea(node, name, pair, rows = 3, placeholder = null) {
    const wrap = mkEl("div", "na-area");
    const lab = setT(mkEl("label", "na-lab"), pair);
    const ta = mkEl("textarea", "na-ta");
    ta.spellcheck = false; ta.rows = rows;
    if (placeholder) { ta.dataset.ph = JSON.stringify(placeholder); ta.placeholder = tr(placeholder); }
    ta.oninput = () => wset(node, name, ta.value);
    wrap.append(lab, ta);
    return { row: wrap, el: ta, set(v) { if (document.activeElement !== ta) ta.value = String(v ?? ""); } };
}

// Кусочки для длинного ролика — та же математика, что в plan_chunks (animate_engine.py) и официальном шаблоне.
function planChunksJS(total) {
    const t = Math.max(0, Math.round(total));
    if (t < 5) return [];
    if (t <= 81) return [4 * Math.ceil((t - 1) / 4) + 1];
    const b = 81, k = Math.floor((t - 2) / (b - 1));
    const len0 = 4 * Math.ceil((t - b * k + k - 1) / 4) + 1;
    return [len0, ...Array(k).fill(b)];
}

// Файл фото из LoadImage, подключённого к входу photo (для кнопки «👁 Опиши фото»).
function photoSource(node) {
    try {
        const inp = (node?.inputs || []).find((i) => i.name === "photo");
        if (!inp || inp.link == null) return null;
        let l = inp.link;
        const g = app.graph;
        let originId = null;
        if (l && typeof l === "object") {
            if (l.origin_id != null) originId = l.origin_id;
            else if (l.originId != null) originId = l.originId;
        }
        if (originId == null) {
            const lid = (l && typeof l === "object") ? (l.id ?? l.link_id ?? null) : l;
            if (lid == null) return null;
            const links = g?.links;
            let lk = null;
            if (links && typeof links.get === "function") lk = links.get(lid);
            if (!lk && links && !Array.isArray(links)) lk = links[lid];
            if (!lk && Array.isArray(links)) lk = links.find((x) => x && x.id === lid);
            originId = lk?.origin_id ?? lk?.originId ?? null;
        }
        if (originId == null) return null;
        const src = g.getNodeById(originId);
        if (!src) return null;
        const w = (src.widgets || []).find((x) => x && x.name === "image");
        if (w && typeof w.value === "string" && w.value) return w.value;
        return null;
    } catch (_) { return null; }
}
function fillSelect(sel, options) {
    sel.innerHTML = "";
    (options || []).forEach((o) => {
        const op = mkEl("option");
        op.value = o;
        op.dataset.t = JSON.stringify(asPair(o));
        op.textContent = tr(o);
        sel.appendChild(op);
    });
}

// ---------- часы и статус ----------
const CLOCK = { start: null, end: null, running: false, result: "", stage: "", i: 0, total: 0,
                current: null, timer: null, approx: false, hooked: false, nodes: new Set() };
function fmt(ms) {
    const t = Math.max(0, Math.round(ms / 1000));
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    const p = (x) => String(x).padStart(2, "0");
    return h ? `${h}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
}
function clockRedraw() {
    for (const node of CLOCK.nodes) { try { node.__naClock?.(); } catch (_) {} }
}
function clockFinish(r) {
    if (!CLOCK.running) return;
    CLOCK.running = false; CLOCK.end = Date.now(); CLOCK.result = r; CLOCK.current = null;
    clearInterval(CLOCK.timer); CLOCK.timer = null;
    for (const node of CLOCK.nodes) { try { node.__naDone?.(r); } catch (_) {} }
    clockRedraw();
}
function clockStart(approx) {
    Object.assign(CLOCK, { start: Date.now(), end: null, running: true, result: "", stage: "", i: 0, total: 0,
                           current: null, approx });
    clearInterval(CLOCK.timer); CLOCK.timer = setInterval(clockRedraw, 500); clockRedraw();
}
function hookClock() {
    if (CLOCK.hooked) return;
    CLOCK.hooked = true;
    api.addEventListener("execution_start", () => {
        clockStart(false);
        for (const n of CLOCK.nodes) { try { n.__naStart?.(); } catch (_) {} }
    });
    api.addEventListener("executing", (e) => {
        const d = e.detail;
        const id = (d && typeof d === "object") ? (d.display_node ?? d.node) : d;
        if (id == null) { clockFinish("ok"); return; }
        if (!CLOCK.running) clockStart(true);
        CLOCK.current = id;
    });
    api.addEventListener("execution_success", () => clockFinish("ok"));
    api.addEventListener("execution_error", () => clockFinish("error"));
    api.addEventListener("execution_interrupted", () => clockFinish("stop"));
    api.addEventListener("neron_animate.progress", (e) => {
        const d = e.detail || {};
        if (d.stage !== CLOCK.stage) { CLOCK.stage = d.stage || ""; }
        CLOCK.i = d.i || 0; CLOCK.total = d.total || 0;
        for (const node of CLOCK.nodes) { try { node.__naStage?.(d); } catch (_) {} }
    });
    api.addEventListener("progress", (e) => {
        const d = e.detail || {};
        if (!d.max) return;
        const n = app.graph?.getNodeById?.(d.node);
        if (n?.type !== NODE) return;
        CLOCK.i = d.value; CLOCK.total = d.max;
        for (const node of CLOCK.nodes) { try { node.__naStep?.(d.value, d.max); } catch (_) {} }
    });
}

// ---------- 📥 модели ----------
const DL = { status: null, hooked: false, dialog: null, autoShown: false, nodes: new Set() };
function gb(b) { return (b / 1024 ** 3).toFixed(1); }
function packOfQuality(q) { return String(q || "").startsWith("⚡") ? "distill" : "standard"; }
function statusForQuality(s, q) {
    if (!s) return null;
    const pid = packOfQuality(q);
    if (pid === s.pack_id) return s;
    const x = s.extra_packs && s.extra_packs[pid];
    if (!x) return s;
    return Object.assign({}, s, { pack_id: pid, pack_title: x.title, pack_description: x.description,
                                  size_note: x.size_note, files: x.files, all_present: x.all_present });
}
function modelsLabel(s) {
    let pair = ["📥 Модели", "📥 Models"];
    if (s) {
        const miss = s.files.filter((f) => !f.present).length;
        const d = s.download || {};
        const busy = (d.state === "downloading" || d.state === "probing") && (!d.pack || d.pack === s.pack_id);
        if (busy) pair = ["⏬ Качаю модели…", "⏬ Downloading…"];
        else if (miss === 0) pair = ["✅ Модели на месте", "✅ Models OK"];
        else pair = [`📥 Скачать модели (нет ${miss})`, `📥 Download models (missing ${miss})`];
    }
    return pair;
}
async function fetchStatus(packId) {
    try {
        const url = packId ? `/neron_animate/status?pack=${encodeURIComponent(packId)}` : "/neron_animate/status";
        const r = await api.fetchApi(url);
        DL.status = await r.json();
    } catch (_) { DL.status = null; }
    refreshButtons();
    return DL.status;
}
function refreshButtons() {
    for (const node of DL.nodes) { try { node.__naModelsLabel?.(); } catch (_) {} }
}
function hookDownload() {
    if (DL.hooked) return;
    DL.hooked = true;
    api.addEventListener("neron_animate.download", (e) => {
        const d = e.detail || {};
        if (DL.status) DL.status.download = d;
        if (d.state === "done") {
            try { app.refreshComboInNodes?.(); } catch (_) {}
            fetchStatus().then(() => DL.dialog?.render());
        } else {
            refreshButtons();
            DL.dialog?.render();
        }
    });
}
function modalEl(text, okBtn) {
    const m = mkEl("div", "na-modal");
    const box = mkEl("div", "na-box"); box.textContent = text;
    if (okBtn) { const b = uiButton(["Закрыть", "Close"], () => m.remove()); b.style.marginTop = "12px"; box.appendChild(b); }
    m.onclick = (e) => { if (e.target === m) m.remove(); };
    m.appendChild(box); document.body.appendChild(m);
    return { m, box };
}

function packBlock(s, pid, title, desc, files, greeting, state, tokenInput) {
    const wrap = mkEl("div", "");
    wrap.style.cssText = "border:1px solid #3f4a5a;border-radius:8px;padding:10px 12px;margin:8px 0;background:#161a21;";
    const h = mkEl("div", "", title);
    h.style.cssText = "font:bold 14px sans-serif;color:#ffe0b0;margin-bottom:2px;";
    wrap.append(h);
    if (desc) { const t = mkEl("div", "", desc); t.style.cssText = "color:#b0bec5;white-space:pre-wrap;margin:4px 0 6px;"; wrap.append(t); }
    const list = mkEl("div", "");
    list.style.cssText = "background:#0c1118;border-radius:6px;padding:8px 10px;margin:6px 0;font:12px monospace;";
    let miss = 0;
    for (const f of files) {
        if (!f.present) miss++;
        const line = mkEl("div", "", `${f.present ? "✅" : "⬜"} ${f.name}` + ((!f.present && f.partial_bytes) ? `  —  ${gb(f.partial_bytes)} ГБ скачано, докачаю / resumed` : ""));
        line.style.cssText = "word-break:break-all;" + (f.present ? "color:#9be7a0;" : "color:#ffcc80;");
        list.append(line);
        if (f.note) { const n = mkEl("div", "", "    " + tr(f.note)); n.style.cssText = "color:#7f8fa3;font-size:11px;margin-bottom:3px;"; list.append(n); }
    }
    wrap.append(list);
    const d = state || {};
    const mine = !d.pack || d.pack === pid;
    const busy = (d.state === "downloading" || d.state === "probing") && mine;
    if (greeting && miss > 0) {
        const g = mkEl("div", "", tr(["👋 Моделей для этого режима пока нет. Не беда — нода скачает всё сама и разложит по папкам.",
                                       "👋 You don't have the models for this mode yet. The node downloads everything into the right folders."]));
        g.style.cssText = "background:#1f3a2a;border:1px solid #3f7a52;border-radius:6px;padding:8px 10px;margin:6px 0;white-space:pre-wrap;color:#cfe9d1;";
        wrap.append(g);
    }
    if (busy) {
        const p = mkEl("div", ""); p.style.margin = "6px 0";
        const pct = d.total ? Math.min(100, d.done / d.total * 100) : 0;
        p.append(mkEl("div", "", d.state === "probing" ? "Проверяю файлы… / Checking files…" : `Файл ${d.file_i} из ${d.files_n}: ${d.file}`));
        const bar = mkEl("div", ""); bar.style.cssText = "height:14px;background:#0d171e;border-radius:7px;overflow:hidden;margin:6px 0;";
        const fill = mkEl("i"); fill.style.cssText = `display:block;height:100%;width:${pct.toFixed(1)}%;background:linear-gradient(90deg,#2a8fc4,#5fd0ff);`; bar.append(fill); p.append(bar);
        if (d.total) {
            const l2 = mkEl("div", "", `${gb(d.done)} / ${gb(d.total)} ГБ · ${pct.toFixed(1)}% · ${(d.speed || 0).toFixed(1)} МБ/с` + (d.speed > 0 ? ` · ≈ ещё ${fmt((d.total - d.done) / (d.speed * 1024 * 1024) * 1000)}` : ""));
            l2.style.cssText = "color:#90a4ae;font:12px monospace;"; p.append(l2);
        }
        const l3 = mkEl("div", "", tr(["Окно можно закрыть — скачивание продолжится.", "You can close this window, the download continues."]));
        l3.style.cssText = "color:#78909c;font-size:12px;margin-top:4px;"; p.append(l3);
        const bs = mkEl("button", "na-btn warn", tr(["⏹ Остановить", "⏹ Stop"]));
        bs.style.marginTop = "6px";
        bs.onclick = async () => { await api.fetchApi("/neron_animate/cancel", { method: "POST", body: "{}" }); };
        p.append(bs);
        wrap.append(p);
    } else {
        if (mine && (d.state === "error" || d.state === "cancelled") && d.message) {
            const er = mkEl("div", "", d.message);
            er.style.cssText = "color:" + (d.state === "error" ? "#ff8a80" : "#ffd28a") + ";white-space:pre-wrap;background:#22161a;border-radius:6px;padding:8px 10px;margin:6px 0;";
            wrap.append(er);
        }
        if (miss > 0) {
            const resume = files.some((f) => !f.present && f.partial_bytes);
            const bd = mkEl("button", "na-btn go", resume ? tr(["⏬ Докачать", "⏬ Resume"]) : tr([`⏬ Скачать (${miss})`, `⏬ Download (${miss})`]));
            bd.onclick = async () => {
                const tok = tokenInput && tokenInput.value.trim();
                if (tok && !s.token_set) await api.fetchApi("/neron_animate/token", { method: "POST", body: JSON.stringify({ token: tok }) });
                await api.fetchApi("/neron_animate/download", { method: "POST", body: JSON.stringify({ pack: pid }) });
                await fetchStatus(DL.dialog?.packId || pid);
                DL.dialog?.render();
            };
            wrap.append(bd);
        } else {
            const ok = mkEl("div", "", tr(["✅ всё на месте", "✅ all present"]));
            ok.style.cssText = "color:#9be7a0;font:600 12px sans-serif;";
            wrap.append(ok);
        }
    }
    return wrap;
}

function openModelsDialog(packId, greeting) {
    ensureCss();
    if (DL.dialog && DL.dialog.overlay) { try { DL.dialog.overlay.remove(); } catch (_) {} DL.dialog = null; }
    const overlay = mkEl("div", "na-modal");
    const box = mkEl("div", "na-box");
    box.style.cssText = "max-width:720px;white-space:normal;";
    overlay.append(box);
    const close = () => { overlay.remove(); if (DL.dialog && DL.dialog.overlay === overlay) DL.dialog = null; };
    overlay.onclick = (e) => { if (e.target === overlay) close(); };
    let tokenInput = null;
    const render = () => {
        const s = DL.status;
        box.innerHTML = "";
        const h = mkEl("div", "", tr(["📥 Модели Wan Animate 2", "📥 Wan Animate 2 models"]));
        h.style.cssText = "font:bold 17px sans-serif;margin-bottom:6px;color:#ffd9a6;";
        box.append(h);
        if (!s) {
            const e = mkEl("div", "", "Не удалось узнать состояние моделей. Перезапусти ComfyUI.\nEN: Could not read model status. Restart ComfyUI.");
            e.style.cssText = "color:#ff8a80;margin:10px 0;white-space:pre-wrap;"; box.append(e);
            const b = mkEl("button", "na-btn", "Закрыть / Close"); b.onclick = close; box.append(b);
            return;
        }
        const greetingOn = !!(greeting && s.files.some((f) => !f.present));
        box.append(packBlock(s, s.pack_id, s.pack_title, s.pack_description, s.files, greetingOn, s.download, null));
        const extra = s.extra_packs || {};
        if (Object.keys(extra).length) {
            const eh = mkEl("div", "", tr(["Другой режим — та же нода, другие файлы:", "Other mode — same node, different files:"]));
            eh.style.cssText = "color:#93a2b4;font-size:12px;margin-top:10px;"; box.append(eh);
            for (const [xid, x] of Object.entries(extra)) {
                box.append(packBlock(s, xid, x.title, x.description, x.files, false, s.download, null));
            }
        }
        const info = [];
        if (s.size_note) info.push(tr(["Объём пакета: ", "Pack size: "]) + s.size_note);
        if (s.free_gb != null) info.push(tr(["Свободно на диске моделей: ", "Free disk: "]) + s.free_gb.toFixed(0) + " ГБ / GB");
        if (s.vram_gb) info.push(tr(["Видеокарта: ", "GPU: "]) + s.vram_gb.toFixed(0) + " ГБ / GB" + (s.ram_gb ? tr([", оперативка: ", ", RAM: "]) + s.ram_gb.toFixed(0) + " ГБ / GB" : ""));
        const inf = mkEl("div", "", info.join("\n")); inf.style.cssText = "color:#90a4ae;white-space:pre-wrap;margin:8px 0 4px;font-size:12px;"; box.append(inf);
        // токен — только если какой-то недостающий файл закрыт (gated)
        const gatedMissing = [...s.files, ...Object.values(extra).flatMap((x) => x.files || [])].some((f) => !f.present && f.gated);
        if (gatedMissing) {
            const t = mkEl("div", ""); t.style.cssText = "border:1px solid #3d6273;border-radius:6px;padding:10px 12px;margin:8px 0;";
            const tt = mkEl("div", "", s.token_set ? tr(["🔑 Доступ к Hugging Face: токен сохранён ✅", "🔑 Hugging Face access: token saved ✅"]) : tr(["🔑 Доступ к Hugging Face — один раз", "🔑 Hugging Face access — one time only"]));
            tt.style.cssText = "font:bold 13px sans-serif;margin-bottom:4px;"; t.append(tt);
            const tx = mkEl("div", "", tr(["Авторы закрыли модель регистрацией. Это бесплатно:\n1) Открой страницу модели, войди и нажми «Agree and access».\n2) Создай Read-токен и скопируй.\n3) Вставь токен сюда и сохрани.",
                                            "Gated model: accept the license on the model page, create a Read token, paste it here and save."]));
            tx.style.cssText = "color:#b0bec5;white-space:pre-wrap;"; t.append(tx);
            const row = mkEl("div", ""); row.style.marginTop = "6px";
            const b1 = mkEl("button", "na-btn", tr(["1. Страница модели", "1. Model page"])); b1.onclick = () => window.open(s.license_url, "_blank"); row.append(b1);
            const b2 = mkEl("button", "na-btn", tr(["2. Токены", "2. Tokens"])); b2.onclick = () => window.open(s.token_url, "_blank"); row.append(b2);
            t.append(row);
            if (!s.token_from_env) {
                const r2 = mkEl("div", ""); r2.style.cssText = "display:flex;gap:6px;align-items:center;margin-top:4px;";
                tokenInput = mkEl("input"); tokenInput.type = "password";
                tokenInput.style.cssText = "flex:1;padding:7px;background:#0d171e;color:#e0e0e0;border:1px solid #3d6273;border-radius:4px;font:12px monospace;";
                tokenInput.placeholder = s.token_set ? "токен уже сохранён — можно заменить / saved" : "hf_…";
                r2.append(tokenInput);
                const bs = mkEl("button", "na-btn go", tr(["3. Сохранить", "3. Save"]));
                bs.onclick = async () => { const v = tokenInput.value.trim(); if (!v) return; await api.fetchApi("/neron_animate/token", { method: "POST", body: JSON.stringify({ token: v }) }); await fetchStatus(DL.dialog?.packId); DL.dialog?.render(); };
                r2.append(bs); t.append(r2);
            }
            box.append(t);
        }
        const row = mkEl("div", ""); row.style.cssText = "margin-top:10px;display:flex;gap:6px;flex-wrap:wrap;";
        const bc = mkEl("button", "na-btn", "Закрыть / Close"); bc.onclick = close; row.append(bc);
        box.append(row);
    };
    DL.dialog = { overlay, packId, render, close };
    document.body.append(overlay);
    fetchStatus(packId).then(render);
    render();
}

// ---------- справка ----------
const HELP_RU = `🎬 Neron Animate — оживление фото на Wan Animate 2 (движок в ядре ComfyUI 0.49+).

• ЧТО ЭТО. Фото персонажа + видео-донор → персонаж с фото повторяет движение из видео. Модель end-to-end (Wan Animate 2 от Wan-Video / Alibaba): без скелета и извлечения поз — берутся сырые кадры донора. Лицо, причёска и одежда остаются с фото.
• КАК ПОЛЬЗОВАТЬСЯ.
  1) LoadImage → photo: фото персонажа. План должен совпадать с донором (полный рост → полный рост, по грудь → по грудь).
  2) LoadVideo → video: видео-донор с движением. Любой длины — берётся кусок под длительность (с «начать с секунды» в ⚙ Эксперте).
  3) prompt: ПУСТО — сцена, фон, свет и одежда остаются как на фото (проверено: лучший результат). Непустой текст перезаписывает сцену/образ по описанию: две строки Character Description (кто в кадре) и Background description (фон и свет), по-английски. pose_prompt: что происходит (танец, шаги, жесты, камера).
  4) Длительность 1–30 с: до 3.4 с (81 кадр при 24 к/с) — один проход, длиннее — кусками по 81 кадр с продолжением движения (как в официальном шаблоне). ▶ Запустить → Студия → Сохранить видео → SaveVideo.
• 👁 ОПИШИ ФОТО — кнопка под полем prompt: локальная vision-модель Qwen3.5-9B (GGUF + mmproj в models/LLM, llama-server из пакета Neron H3 Full Pipeline / ComfyUI-LLM-text-processor) смотрит фото из LoadImage → photo и заполняет prompt двумя строками (только видимое: кто в кадре и фон, без позы и домыслов). Поле заполняется — можно поправить. Обычно ≈ 7–10 с; повтор того же фото — мгновенно из кэша. На время описания модели ComfyUI выгружаются из VRAM, поэтому следующая генерация стартует холодной (~+10–15 с). Нет модели/сервера — кнопка подскажет; можно описать фото вручную.
• ВЫХОДЫ: video (VIDEO — после подтверждения в Save Video), frames (IMAGE), fps (как у донора).
• РЕЖИМЫ. 🎯 Стандарт — база Wan Animate 2 (int8) + LoRA lightx2v: 6 шагов, cfg 1.0, sampler lcm, ≈ 2:24 на 81 кадр 480×848 (RTX 5070 Ti 16 ГБ). ⚡ Дистилл — одна дистиллированная модель: 10 шагов, без LoRA, ≈ 3:30–3:45. По качеству на тесте одинаково, стандарт быстрее и детали чуть чётче. Файлы у режимов разные — «📥 Модели» качает только нужные (модель 15.5 ГБ + общие файлы ≈ 8 ГБ: энкодер текста 6.3, CLIP vision 1.2, VAE 0.25; у стандарта ещё LoRA 0.7).
• ДЛИННЫЕ РОЛИКИ. Каждый следующий кусок продолжает прошлый (continue_motion — последний кадр, сдвиг по донору, выкидывается 1 кадр перекрытия), в конце склейка и точное число кадров; звук донора — на всю длину; сид кусков = seed + номер куска. Замеры на 480×848, стандарт: 5 с (121 кадр) = 2 куска ≈ 4 мин, 10 с (241) = 3 куска ≈ 7–8 мин, 15 с (362) = 5 кусков ≈ 11–12 мин, 20 с ≈ 15 мин; дистилл ≈ в 1.4–1.5 раза дольше. VRAM не растёт. Донор короче — берётся вся его длина после «начать с секунды».
• ⚙ ЭКСПЕРТ: сид и 🎲; шаги (0 = авто: 6 / 10); cfg; shift; сила движения; окно движения pose_start / pose_end (доля шагов); сила привязки к фото; «начать с секунды» донора; звук донора в результат; негатив; кэш поз.
• КЭШ ПОЗ — это память ветки движения: на 480×848/81 кадр в bf16 ≈ 12.5 ГБ, int8 вдвое меньше (≈ 6 ГБ). cpu + int8 — безопасно для 16 ГБ VRAM (проверено). gpu — быстрее, если влезает в видеопамять.
• ГРАБЛИ: разный план фото и донора — персонаж «плывёт»; активная камера в доноре — лучше статичная; с пустым prompt фон и одежда берутся с фото (цвет/фасон деталей может чуть отличаться — это нормально); в тексте описывай фон словами, а не «как на фото»; на стыках кусков возможны мелкие различия мимики/деталей; больше пикселей или кусков — дольше и риск нехватки памяти.
• ✨ СТУДИЯ — весь ролик до/после со звуком во временном просмотре. Колесо или ± — масштаб, перетаскивание — перемещение, Пробел — оригинал, Esc — назад. «Плавно между правками» меняет значение на каждом кадре между двумя правками одного ползунка. Нажми ◇, чтобы закрепить начальное значение. Выключи плавность для смены сразу на выбранном кадре. «Сохранить видео» запускает выходы графа без повторной генерации. Новый запуск или перезапуск сервера сбрасывает ролик. Цвет по фото корректирует каждый блок перед продолжением. Мимика обновляет анализ движения и при наличии YuNet выделяет глаза и рот донора.
• МОДЕЛИ: официальные файлы Comfy-Org/Wan-Animate-2 на Hugging Face (кнопка «📥 Модели»). Лицензия — на странице авторов модели.`;

const HELP_EN = `🎬 Neron Animate — photo animation with Wan Animate 2 (ComfyUI 0.49+ kernel).

• WHAT IT IS. Character photo + driving video → your character performs the motion from the video. An end-to-end model (Wan Animate 2 by Wan-Video / Alibaba): no skeleton or pose extraction — raw driving frames are used. Identity, hair and outfit come from the photo.
• HOW TO USE.
  1) LoadImage → photo: character photo. Match the framing of the driving video (full body → full body, chest-up → chest-up).
  2) LoadVideo → video: driving video with motion. Any length — a piece for the clip length is taken from the start (or from "start at second" in ⚙ Expert).
  3) prompt: EMPTY — scene, background, light and outfit stay as in the photo (tested: best result). Non-empty text overrides the scene/look with your description: two lines, Character Description (who is in the frame) and Background description (background and light), best in English. pose_prompt: what happens (dance, steps, gestures, camera).
  4) Length 1–30 s: up to 3.4 s (81 frames at 24 fps) — one pass; longer — chunks of 81 frames continuing the motion (same as the official template). ▶ Run → Studio → Save video → SaveVideo.
• 👁 DESCRIBE PHOTO — button under the prompt field: a local vision model Qwen3.5-9B (GGUF + mmproj in models/LLM, llama-server from Neron H3 Full Pipeline / ComfyUI-LLM-text-processor) looks at the LoadImage → photo and fills prompt with two lines (only what is visible: who is in the frame and the background, no pose, no guessing). The field is filled — you can edit it. Usually ≈ 7–10 s; the same photo again — instantly from cache. While describing, ComfyUI models are unloaded from VRAM, so the next run starts cold (~+10–15 s). No model/server — the button tells you what is missing; you can describe the photo by hand.
• OUTPUTS: video (VIDEO — after approval into Save Video), frames (IMAGE), fps (same as the donor).
• MODES. 🎯 Standard — Wan Animate 2 base (int8) + lightx2v LoRA: 6 steps, cfg 1.0, lcm sampler, ≈ 2:24 per 81 frames at 480×848 (RTX 5070 Ti 16 GB). ⚡ Distill — one distilled model: 10 steps, no LoRA, ≈ 3:30–3:45. Quality is on par in tests; standard is faster with slightly crisper details. The modes use different files — «📥 Models» downloads only what is needed (model 15.5 GB + shared files ≈ 8 GB; plus LoRA 0.7 for standard).
• LONG CLIPS. Every next chunk continues the previous one (continue_motion — its last frame, donor offset, one overlap frame dropped), then frames are stitched to the exact count; donor audio spans the whole clip; chunk seeds = seed + chunk index. Measured at 480×848, standard: 5 s (121 frames) = 2 chunks ≈ 4 min, 10 s (241) = 3 chunks ≈ 7–8 min, 15 s (362) = 5 chunks ≈ 11–12 min, 20 s ≈ 15 min; distill is ≈ 1.4–1.5× slower. VRAM does not grow. A shorter donor is used up to its full length after "start at second".
• ⚙ EXPERT: seed and 🎲; steps (0 = auto: 6 / 10); cfg; shift; pose strength; pose window pose_start / pose_end (share of steps); reference strength; "start at second" of the donor; mux the donor audio; negative prompt; pose cache.
• POSE CACHE is the motion branch memory: at 480×848 / 81 frames it is ≈ 12.5 GB in bf16, int8 halves it (≈ 6 GB). cpu + int8 is safe for 16 GB VRAM (tested). gpu is faster if it fits.
• GOTCHAS: different framing of photo and donor — the character drifts; moving camera in the donor — prefer static; with an empty prompt the background and outfit come from the photo (small colour/detail drift is normal); describe the background in words, not "like the photo"; chunk seams may show slight detail changes; more pixels or chunks — slower and risk of running out of memory.
• ✨ STUDIO — preview the entire Before / After clip with audio. Wheel or ± to zoom, drag to pan, Space for original, Esc to go back. Blend between edits interpolates every frame between changes to the same slider. Pin the starting value with ◇. Switch blending off for a step change. Save video runs downstream nodes without re-rendering. A new run or restart drops the clip. Reference colour corrects each block. Expression refreshes motion guidance and enhances eyes and mouth with local YuNet when available.
• MODELS: official Comfy-Org/Wan-Animate-2 files on Hugging Face (the «📥 Models» button). License — on the model authors' page.`;

function showHelp() { ensureCss(); modalEl(getLang() === "zh" && window.NeronZH?.HELP?.animate ? window.NeronZH.HELP.animate : (getLang() === "en" ? HELP_EN : HELP_RU), true); }

// ---------- панель ноды ----------
function mountPanel(node, specs) {
    ensureCss();
    for (const w of (node.widgets || [])) hideWidget(w);
    const root = mkEl("div", "na-root" + (isExpert(node) ? "" : " na-simple"));
    node.__naRoot = root;
    const panel = mkEl("div", "na-panel"); root.appendChild(panel);
    for (const ev of ["pointerdown", "mousedown", "wheel", "keydown", "contextmenu"]) {
        root.addEventListener(ev, (e) => { if (e.target.closest("select,input,textarea,button")) e.stopPropagation(); }, { passive: true });
    }
    const head = mkEl("div", "na-head");
    const title = mkEl("span", "", "🎬 Neron Animate");
    title.style.cssText = "white-space:nowrap;overflow:hidden;text-overflow:ellipsis";
    const headR = mkEl("span", "na-head-r");
    const studioBtn = mkEl("button", "na-btn na-studio-btn"); studioBtn.type = "button";
    setT(studioBtn, ["✨ Студия", "✨ Studio"]);
    studioBtn.title = tr(["Студия: правь кадры готового ролика и сохраняй без перегенерации", "Studio: edit the rendered clip's frames and save without re-rendering"]);
    studioBtn.onclick = () => openStudio(node);
    const clockEl = mkEl("span", "na-clock", "⏱ --:--"); clockEl.title = tr(["время генерации", "run time"]);
    const expertBtn = mkEl("button", "na-btn na-expert-btn"); expertBtn.type = "button";
    expertBtn.onclick = () => { node.properties = node.properties || {}; node.properties.neron_animate_expert = !isExpert(node); applyLang(); };
    const langBtn = mkEl("button", "na-btn na-lang"); langBtn.type = "button";
    langBtn.onclick = () => setLang(getLang() === "zh" ? "en" : "zh");
    headR.append(studioBtn, clockEl, expertBtn, langBtn);
    head.append(title, headR); panel.appendChild(head);

    // лента кадров в панели ноды: появляется, когда ролик лёг в память студии
    const strip = mkEl("div", "na-strip");
    const stripH = mkEl("div", "na-strip-h");
    const stripTitle = setT(mkEl("span"), ["✨ Студия · кадры в памяти — правь и сохраняй без перегенерации", "✨ Studio · clip in memory — edit & save without re-rendering"]);
    const stripOpen = mkEl("button"); stripOpen.type = "button"; setT(stripOpen, ["Открыть ✨", "Open ✨"]);
    stripOpen.onclick = () => openStudio(node);
    stripH.append(stripTitle, stripOpen);
    const stripRow = mkEl("div", "na-strip-row");
    strip.append(stripH, stripRow);
    node.__naRender = (meta) => {
        if (meta?.token !== node.__naLastRender?.token) {
            node.__naApproved = null;
            node.__naStale = false;
            node.__naMovies = {};
            node.__naTime = 0;
            node.__naDraft();
        }
        if (meta?.token && meta.token === node.__naLastRender?.token && node.__naLastRender.sampleCache && !meta.sampleCache) {
            meta.sampleCache = node.__naLastRender.sampleCache;
            meta.thumbs = node.__naLastRender.thumbs;
        }
        node.__naLastRender = meta || null;
        stripRow.innerHTML = "";
        const thumbs = (meta && meta.thumbs) || [];
        if (!thumbs.length) { strip.classList.remove("on"); stripRow.innerHTML = ""; fit(); return; }
        for (const t of thumbs) {
            const im = mkEl("img"); im.src = t.url; im.loading = "lazy"; im.draggable = false;
            im.title = tr([`Кадр ${t.index + 1} · ${(+t.seconds).toFixed(2)} с — открыть в студии`, `Frame ${t.index + 1} · ${(+t.seconds).toFixed(2)} s — open in studio`]);
            im.onclick = () => openStudio(node, t.index);
            stripRow.append(im);
        }
        strip.classList.add("on");
        fit(true);
    };
    node.__naRestore = () => { try { studioRestore(node); } catch (_) {} };

    const box = mkEl("div", "na-ctl"); panel.appendChild(box);
    const statusEl = mkEl("div", "na-status"); panel.appendChild(statusEl);
    panel.insertBefore(strip, statusEl);
    const savedEl = mkEl("div", "na-saved"); savedEl.style.display = "none";
    node.__naDraft = () => {
        setT(stripTitle, ["Исходные кадры · черновик", "Original frames · draft, output on hold"]);
        savedEl.style.display = "none";
        const graph = node.graph;
        for (const link of node.outputs?.[0]?.links || []) {
            const target = graph?.getNodeById(graph.links[link]?.target_id);
            if (target?.type !== "SaveVideo") continue;
            const player = target.widgets?.find(w => w.name === "video-preview")?.element?.querySelector("video");
            if (player?.getAttribute("src")) {
                player.pause(); player.removeAttribute("src"); player.load();
            }
            if (!app.nodeOutputs?.[target.id]) continue;
            const outputs = {...app.nodeOutputs};
            delete outputs[target.id];
            app.nodeOutputs = outputs;
            target.setDirtyCanvas(true, true);
        }
    };
    panel.insertBefore(savedEl, statusEl);
    node.__naSaved = (r) => {
        setT(stripTitle, ["Исходные кадры · обработка завершена ✓", "Original frames · edits sent to graph ✓"]);
        if (!r?.file) return;
        const a = mkEl("a", "na-st-link"); a.href = r.url; a.target = "_blank"; a.rel = "noopener";
        a.textContent = `💾 ${tr(["Сохранено графом", "Saved by graph"])}: output/${r.file}` +
            (r.size_mb != null ? ` (${r.size_mb} ${tr(["МБ", "MB"])})` : "");
        savedEl.innerHTML = ""; savedEl.append(a); savedEl.style.display = "";
        try { fit(true); } catch (_) {}
    };
    const barEl = mkEl("div", "na-bar"); barEl.innerHTML = "<i></i>"; panel.appendChild(barEl);
    const barFill = barEl.querySelector("i");

    // ---------- статус ----------
    let lastStatus = { pair: S.idle, cls: "", suffix: "" };
    function renderStatus() {
        statusEl.textContent = tr(lastStatus.pair) + (lastStatus.suffix || "");
        statusEl.className = "na-status " + (lastStatus.cls || "");
    }
    function setStatus(pair, cls = "", suffix = "") {
        lastStatus = { pair: asPair(pair), cls, suffix };
        renderStatus();
        fit();
    }
    node.__naStart = () => { barFill.style.width = "0%"; setStatus(S.busy, "busy"); };
    node.__naStage = (d) => {
        if (!d || !d.stage) return;
        const sfx = d.total > 1 ? ` · ${d.i}/${d.total}` : "";
        if (d.total > 1) barFill.style.width = Math.min(100, (d.i / d.total) * 100).toFixed(1) + "%";
        setStatus(asPair(d.stage), "busy", sfx);
    };
    node.__naStep = (value, max) => {
        const pct = max ? Math.min(100, (value / max) * 100) : 0;
        barFill.style.width = pct.toFixed(1) + "%";
        setStatus(asPair(CLOCK.stage || S.gen), "busy", max ? ` · ${value}/${max}` : "");
    };
    node.__naDone = (r) => {
        if (r === "ok") {
            barFill.style.width = "100%";
            setStatus(node.__naSending ? S.ok : ["Черновик готов · открой Студию", "Draft ready · open Studio"], "ok");
        }
        else if (r === "error") setStatus(S.err, "err");
        else setStatus(S.stop, "");
    };
    node.__naClock = () => {
        const c = CLOCK;
        let big = "⏱ --:--", cls = "";
        if (c.running) { big = (c.approx ? "⏱ ≥" : "⏱ ") + fmt(Date.now() - c.start); cls = "run"; }
        else if (c.start) { big = "⏱ " + fmt(c.end - c.start); cls = c.result === "ok" ? "done" : "err"; }
        clockEl.textContent = big; clockEl.className = "na-clock " + cls;
    };
    node.__naState = () => ({ statusPair: lastStatus.pair, statusCls: lastStatus.cls, suffix: lastStatus.suffix, running: CLOCK.running });

    // ===== ГЛАВНОЕ =====
    box.append(uiSection(["ГЛАВНОЕ / MAIN", "ГЛАВНОЕ / MAIN"], "#2d6a4f"));
    box.append(uiNote(["Запустить → черновик в Студии. Проверь кадры и нажми «Сохранить видео». Видео сохранит подключённая нода Save Video. Новый запуск заменит черновик.",
                       "Run → Studio draft. Review frames and click Save video. Connect Save Video to save the result. A new run replaces the draft."], "blue"));
    const PROMPT_PH = ["Пусто — сцена, фон, свет и одежда как на фото (так лучше всего). Или опиши фон и образ, чтобы их изменить: Character Description … / Background description …",
                       "Empty — scene, background, light and outfit stay as in the photo (best result). Or describe the background and look to change them: Character Description … / Background description …"];
    const promptArea = uiArea(node, "prompt", ["Кто в кадре и фон — пусто = как на фото (Character / Background description)",
                                               "Character & background — empty = as in the photo (Character / Background description)"], 3, PROMPT_PH);
    box.append(promptArea.row);

    // 👁 описание фото (Qwen3.5-9B через llama-server; необязательно)
    const CAP = { busy: false };
    const capRow = mkEl("div", "na-caprow");
    const capBtn = uiButton(["👁 Опиши фото", "👁 Describe photo"], () => captionPhoto(), "");
    const capSt = mkEl("span", "na-capst", "");
    capRow.append(capBtn, capSt);
    promptArea.row.append(capRow);
    function setCap(pair, cls = "") { capSt.dataset.t = JSON.stringify(asPair(pair)); capSt.textContent = tr(pair); capSt.className = "na-capst " + cls; }
    function capHint() {
        capBtn.title = tr(["Заполнит поле prompt по фото из LoadImage → photo: кто в кадре и фон (Qwen3.5-9B). Нужны llama-server и модель в models/LLM (есть в пакете Neron H3 Full Pipeline). Обычно ~7–10 с.",
                           "Fills prompt from the LoadImage → photo: character and background (Qwen3.5-9B). Needs llama-server and the model in models/LLM (from Neron H3 Full Pipeline). Usually ~7–10 s."]);
    }
    async function captionPhoto() {
        if (CAP.busy) return;
        const src = photoSource(node);
        if (!src) { setCap(["⚠ Подключи фото к входу photo (LoadImage → photo) — опишу его.", "⚠ Connect a photo to the photo input (LoadImage → photo) — I'll describe it."], "err"); try { fit(); } catch (_) {} return; }
        CAP.busy = true; capBtn.disabled = true;
        const t0 = Date.now();
        const tick = setInterval(() => setCap([`👁 Смотрю фото… ${((Date.now() - t0) / 1000).toFixed(0)} с`, `👁 Looking at the photo… ${((Date.now() - t0) / 1000).toFixed(0)} s`], "busy"), 500);
        setCap(["👁 Смотрю фото… (Qwen3.5-9B, обычно ~7–10 с)", "👁 Looking at the photo… (Qwen3.5-9B, usually ~7–10 s)"], "busy");
        try {
            const r = await api.fetchApi("/neron_animate/caption", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ image: src }) });
            let d = {};
            try { d = await r.json(); } catch (_) {}
            if (!r.ok || !d.ok) throw new Error(d.error || ("HTTP " + r.status));
            wset(node, "prompt", d.prompt || "");
            sync();
            const okTxt = d.cached ? ["✅ prompt заполнен (из кэша)", "✅ prompt filled (cached)"]
                                   : [`✅ prompt заполнен · ${Number(d.seconds || 0).toFixed(0)} с`, `✅ prompt filled · ${Number(d.seconds || 0).toFixed(0)} s`];
            setCap(okTxt, "ok");
        } catch (e) {
            const m = String((e && e.message) || e);
            setCap(["❌ " + m, "❌ " + m], "err");
            console.warn("[Neron Animate] caption:", m);
        } finally {
            clearInterval(tick); CAP.busy = false; capBtn.disabled = false;
            try { fit(); } catch (_) {}
        }
    }

    const poseArea = uiArea(node, "pose_prompt", ["Что происходит: движение донора (pose prompt)", "What happens: the driving motion (pose prompt)"], 2);
    box.append(poseArea.row);
    const colour = uiSlider(node, "color_lock", ["Цвет по фото · 0 = выкл", "Reference colour · 0 = off"], 0, 1, .05);
    const expression = uiToggle(node, "expression", ["Мимика · эксперимент", "Expression · experimental"]);
    box.append(colour.row, expression.row);
    const secSl = uiSlider(node, "seconds", ["Длительность, с", "Length, s"], 1, 30, 0.1, () => sync());
    box.append(secSl.row);
    const secNote = uiNote(["", ""], "blue");
    box.append(secNote);
    function updateSecNote() {
        const sec = Number(wget(node, "seconds")?.value ?? 5);
        const q = String(wget(node, "quality")?.value || "");
        const qp = q.startsWith("⚡");
        const F = Math.min(Math.max(1, Math.round(sec * 24)), 30 * 24);
        const plan = planChunksJS(F);
        const n = plan.length || 1;
        const gen = plan.reduce((a, b) => a + b, 0) || F;
        const est = Math.max(1, Math.round(n * 6 + gen * (qp ? 2.65 : 1.82)));
        const mm = Math.floor(est / 60), ss = est % 60;
        const fRu = mm ? `≈ ${mm} мин ${String(ss).padStart(2, "0")} с` : `≈ ${ss} с`;
        const fEn = mm ? `≈ ${mm} min ${String(ss).padStart(2, "0")} s` : `≈ ${ss} s`;
        if (n <= 1) {
            setT(secNote, [`≈ ${F} кадров (донор 24 к/с) · один проход · ${fRu}`, `≈ ${F} frames (24 fps donor) · one pass · ${fEn}`]);
        } else {
            setT(secNote, [`≈ ${F} кадров (донор 24 к/с) · кусков ${n}: ${plan.join(" + ")} · ${fRu}`, `≈ ${F} frames (24 fps donor) · ${n} chunks: ${plan.join(" + ")} · ${fEn}`]);
        }
    }
    const sizeSel = uiSelect(node, "size", ["Размер кадра", "Frame size"], specs.size?.options, () => sync());
    box.append(sizeSel.row);
    // «🔧 свой размер»: поля ширины и высоты прямо под выбором размера (не нужно искать в «⚙ Эксперт»)
    const manualSize = (specs.size?.options || []).find((o) => String(o).includes("🔧")) || "🔧 свой размер / 🔧 custom size";
    const customRow = mkEl("div", "na-row");
    customRow.append(setT(mkEl("label"), ["Ширина × Высота, пикс", "Width × Height, px"]));
    const wInp = mkEl("input"); wInp.type = "number"; wInp.min = "128"; wInp.max = "1280"; wInp.step = "16"; wInp.value = "480";
    const hInp = mkEl("input"); hInp.type = "number"; hInp.min = "128"; hInp.max = "1280"; hInp.step = "16"; hInp.value = "848";
    wInp.title = tr(["От 128 до 1280 пикселей, кратно 16", "128 to 1280 px, multiple of 16"]);
    hInp.title = wInp.title;
    const clampDim = (v, dflt) => {
        let x = Number(v);
        if (!isFinite(x) || x <= 0) x = dflt;
        x = Math.round(x / 16) * 16;
        return Math.max(128, Math.min(1280, x));
    };
    const commitDim = () => {
        const curW = Number(wget(node, "width")?.value ?? 480), curH = Number(wget(node, "height")?.value ?? 848);
        const nw = clampDim(wInp.value, curW), nh = clampDim(hInp.value, curH);
        wInp.value = String(nw); hInp.value = String(nh);
        if (nw !== curW) wset(node, "width", nw);
        if (nh !== curH) wset(node, "height", nh);
        sync();
    };
    for (const inp of [wInp, hInp]) {
        inp.onchange = commitDim;
        inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); commitDim(); inp.blur(); } };
    }
    customRow.append(wInp, mkEl("span", "na-x", "×"), hInp);
    customRow.style.display = "none";
    box.append(customRow);
    const qSel = uiSelect(node, "quality", ["Режим", "Mode"], specs.quality?.options, () => sync());
    box.append(qSel.row);
    const qNote = uiNote(["", ""], "blue");
    box.append(qNote);

    // ===== ⚙ ЭКСПЕРТ =====
    const expSeed = mkEl("div", "na-exp na-ctl");
    expSeed.append(uiSection(["СИД / SEED", "СИД / SEED"], "#6b4a8a"));
    const seedRow = mkEl("div", "na-seedrow");
    const seedLab = setT(mkEl("label"), ["Сид", "Seed"]);
    const seedInp = mkEl("input"); seedInp.type = "number"; seedInp.min = "0"; seedInp.step = "1";
    seedInp.onchange = () => { const v = Number(seedInp.value); if (isFinite(v)) wset(node, "seed", Math.max(0, Math.trunc(v))); };
    const dice = uiButton(["🎲", "🎲"], () => { wset(node, "seed", Math.floor(Math.random() * 0xFFFFFFFF)); sync(); });
    seedRow.append(seedLab, seedInp, dice); expSeed.append(seedRow);
    box.append(expSeed);

    const expMotion = mkEl("div", "na-exp na-ctl");
    expMotion.append(uiSection(["ДВИЖЕНИЕ И ПОХОЖЕСТЬ / MOTION & LIKENESS", "ДВИЖЕНИЕ И ПОХОЖЕСТЬ / MOTION & LIKENESS"], "#2e6f5e"));
    const poseStrSl = uiSlider(node, "pose_strength", ["Сила движения", "Pose strength"], 0, 2, 0.05, () => sync()); expMotion.append(poseStrSl.row);
    const poseStartSl = uiSlider(node, "pose_start", ["Окно движения · с шага", "Pose window · start"], 0, 1, 0.05, () => sync()); expMotion.append(poseStartSl.row);
    const poseEndSl = uiSlider(node, "pose_end", ["Окно движения · до шага", "Pose window · end"], 0, 1, 0.05, () => sync()); expMotion.append(poseEndSl.row);
    const refStrSl = uiSlider(node, "ref_strength", ["Привязка к фото", "Likeness to photo"], 0, 2, 0.05, () => sync()); expMotion.append(refStrSl.row);
    const skipSl = uiSlider(node, "skip_sec", ["Начать с секунды донора", "Start at donor second"], 0, 30, 0.1, () => sync()); expMotion.append(skipSl.row);
    expMotion.append(uiNote(["1.0 — как обучено. Окно движения: доля шагов, на которых работает ветка поз (0 → 1 = все шаги). «Начать с секунды» — выбрать лучший кусок длинного донора.",
                              "1.0 is the trained behaviour. Pose window: share of sampling steps where the pose branch runs (0 → 1 = all steps). Start at second: pick the best piece of a long donor."]));
    box.append(expMotion);

    const expGen = mkEl("div", "na-exp na-ctl");
    expGen.append(uiSection(["ГЕНЕРАЦИЯ / GENERATION", "ГЕНЕРАЦИЯ / GENERATION"], "#2f5f8a"));
    const stepsSl = uiSlider(node, "steps", ["Шаги (0 = авто: 6 / 10)", "Steps (0 = auto: 6 / 10)"], 0, 50, 1, () => sync()); expGen.append(stepsSl.row);
    const cfgSl = uiSlider(node, "cfg", ["CFG (в шаблоне 1.0)", "CFG (template 1.0)"], 0, 10, 0.1, () => sync()); expGen.append(cfgSl.row);
    const shiftSl = uiSlider(node, "shift", ["Shift (в шаблоне 5.0)", "Shift (template 5.0)"], 0, 20, 0.5, () => sync()); expGen.append(shiftSl.row);
    const cdevSel = uiSelect(node, "cache_device", ["Кэш поз · где", "Pose cache · where"], specs.cache_device?.options, () => sync()); expGen.append(cdevSel.row);
    const cdtypeSel = uiSelect(node, "cache_dtype", ["Кэш поз · точность", "Pose cache · precision"], specs.cache_dtype?.options, () => sync()); expGen.append(cdtypeSel.row);
    const keepAudioT = uiToggle(node, "keep_audio", ["Звук донора в результат", "Mux donor audio"], () => sync()); expGen.append(keepAudioT.row);
    expGen.append(uiNote(["Кэш поз: cpu + int8 — безопасно для 16 ГБ VRAM (≈ 6 ГБ RAM на 480×848/81 кадр). gpu — быстрее, если влезает в видеопамять. Звук: модель его не генерирует — прикладывается дорожка донора, обрезанная под длину ролика.",
                          "Pose cache: cpu + int8 is safe for 16 GB VRAM (≈ 6 GB RAM at 480×848/81 frames). gpu is faster if it fits. Audio: the model generates no sound — the donor track is muxed, trimmed to the clip length."], "blue"));
    box.append(expGen);

    const expNeg = mkEl("div", "na-exp na-ctl");
    expNeg.append(uiSection(["НЕГАТИВ / NEGATIVE", "НЕГАТИВ / NEGATIVE"], "#7a3f3f"));
    const negArea = uiArea(node, "negative", ["Негативный промпт (стандартный негатив Wan)", "Negative prompt (Wan's standard negative)"], 2);
    expNeg.append(negArea.row);
    expNeg.append(uiNote(["Обычно не трогают. По умолчанию — стандартный негатив Wan из официального шаблона.", "Usually left as is — Wan's standard negative from the official template."]));
    box.append(expNeg);

    // Shanggu: 模型下拉（始终可见，选择真实模型文件）
    const expModels = mkEl("div", "na-ctl");
    expModels.append(uiSection(["🧩 模型选择 / 🧩 Models", "🧩 模型选择 / 🧩 Models"], "#3d6b5a"));
    const modelSelectRefs = [];
    for (const [key, label] of [
        ["unet_model", "主动画模型 (UNET)"],
        ["clip_model", "文本编码器 (CLIP)"],
        ["clip_vision_model", "视觉编码器 (CLIP Vision)"],
        ["vae_model", "视频 VAE"],
        ["lora_model", "加速 LoRA"],
    ]) {
        if (!specs[key]) continue;
        const sel = uiSelect(node, key, [label, label], specs[key].options, () => sync());
        expModels.append(sel.row);
        modelSelectRefs.push([sel.el, key]);
    }
    box.append(expModels);

    // КНОПКИ
    const foot = mkEl("div", "na-btns");
    const modelsBtn = uiButton(["📥 Модели", "📥 Models"], () => openModelsDialog(packOfQuality(wget(node, "quality")?.value), false), "");
    node.__naModelsLabel = () => {
        const s = statusForQuality(DL.status, wget(node, "quality")?.value);
        const pair = modelsLabel(s);
        modelsBtn.dataset.t = JSON.stringify(pair); modelsBtn.textContent = tr(pair);
    };
    foot.append(modelsBtn);
    foot.append(uiButton(["↺ Сброс", "↺ Reset"], () => resetAll(node, specs)));
    foot.append(uiButton(["❓ Справка", "❓ Help"], () => showHelp()));
    box.append(foot);

    // ---------- синхронизация ----------
    const selectRefs = [
        [sizeSel.el, "size"], [qSel.el, "quality"], [cdevSel.el, "cache_device"], [cdtypeSel.el, "cache_dtype"],
        ...modelSelectRefs,
    ];
    function applyLang() {
        root.classList.toggle("na-simple", !isExpert(node));
        relabelTree(root);
        expertBtn.classList.toggle("on", isExpert(node));
        expertBtn.textContent = tr(["⚙ Эксперт", "⚙ Expert"]);
        expertBtn.title = tr(["Показать все настройки (для опытных)", "Show all settings (expert mode)"]);
        const dimTip = tr(["От 128 до 1280 пикселей, кратно 16", "128 to 1280 px, multiple of 16"]);
        wInp.title = hInp.title = dimTip;
        langBtn.textContent = getLang() === "en" ? "🌐 EN" : "🌐 中文";
        langBtn.title = tr(["切换语言（中文/English）", "Switch language (中文/English)"]);
        for (const [sel, name] of selectRefs) {
            const cur = sel.value;
            fillSelect(sel, specs[name]?.options || []);
            if (cur) sel.value = cur;
        }
        try { capHint(); } catch (_) {}
        sync();
        fit(true);
    }
    function sync() {
        relabelTree(root);
        const g = (n, d) => { const w = wget(node, n); return w ? w.value : d; };
        promptArea.set(g("prompt", ""));
        poseArea.set(g("pose_prompt", ""));
        colour.set(g("color_lock", .85)); expression.set(g("expression", true));
        secSl.set(Number(g("seconds", 5)));
        sizeSel.set(g("size", specs.size?.options?.[0]));
        qSel.set(g("quality", specs.quality?.options?.[0]));
        const q = String(g("quality", ""));
        setPair(qNote, q.startsWith("⚡")
            ? ["⚡ Дистилл: одна модель, 10 шагов — ≈ 3:30–3:45 на 81 кадр, качество на уровне стандарта.",
               "⚡ Distill: one model, 10 steps — ≈ 3:30–3:45 per 81 frames, quality on par with standard."]
            : ["🎯 Стандарт: 6 шагов + LoRA — ≈ 2:24 на 81 кадр, детали чуть чётче.",
               "🎯 Standard: 6 steps + LoRA — ≈ 2:24 per 81 frames, slightly crisper details."]);
        if (document.activeElement !== seedInp) seedInp.value = String(g("seed", 42));
        const szVal = String(g("size", ""));
        const isCustomSize = szVal === manualSize || szVal.includes("🔧");
        customRow.style.display = isCustomSize ? "" : "none";
        if (isCustomSize) {
            if (document.activeElement !== wInp) wInp.value = clampDim(g("width", 480), 480);
            if (document.activeElement !== hInp) hInp.value = clampDim(g("height", 848), 848);
        }
        stepsSl.set(Number(g("steps", 0))); cfgSl.set(Number(g("cfg", 1.0))); shiftSl.set(Number(g("shift", 5.0)));
        poseStrSl.set(Number(g("pose_strength", 1.0))); poseStartSl.set(Number(g("pose_start", 0.0)));
        poseEndSl.set(Number(g("pose_end", 1.0))); refStrSl.set(Number(g("ref_strength", 1.0)));
        skipSl.set(Number(g("skip_sec", 0.0)));
        keepAudioT.set(!!g("keep_audio", true));
        cdevSel.set(g("cache_device", "cpu")); cdtypeSel.set(g("cache_dtype", "int8"));
        negArea.set(g("negative", ""));
        updateSecNote();
        capHint();
        node.__naModelsLabel?.();
        for (const f of (node.__naHooks || [])) { try { f(); } catch (_) {} }
        renderStatus();
        fit();
    }
    node.__naSync = () => { try { sync(); } catch (_) {} };
    node.__naApplyLang = applyLang;
    node.__naSpecs = specs;

    // размер ноды
    let raf = 0, fittedAttached = false;
    const height = () => Math.ceil(panel.scrollHeight) + 12;
    const fit = (force) => {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => {
            if (!domVisible(root)) { fittedAttached = false; return; }
            fittedAttached = true;
            try {
                const w = Math.max(node.size?.[0] || 440, 440);
                const sz = node.computeSize();
                if (force || Math.abs((node.size?.[1] || 0) - sz[1]) > 1) node.setSize([w, sz[1]]);
            } catch (_) {}
            try { app.graph?.setDirtyCanvas?.(true, true); } catch (_) {}
        });
    };
    const dw = node.addDOMWidget("na_ui", "na_ui", root, {
        serialize: false, hideOnZoom: false, getMinHeight: height, getHeight: height,
    });
    if (dw) { dw.serialize = false; dw.computeSize = () => [Math.max(node.size?.[0] || 440, 440), height()]; }
    const odf = node.onDrawForeground;
    node.onDrawForeground = function () { if (!fittedAttached && domVisible(root)) fit(false); return odf?.apply(this, arguments); };
    const visTmr = setInterval(() => {
        if (!(app.graph?._nodes || []).includes(node)) { clearInterval(visTmr); return; }
        if (!fittedAttached && domVisible(root)) fit(false);
    }, 450);
    window.addEventListener("neron-animate-lang", applyLang);

    node.__naFit = fit;
    node.__naClock();
    sync();
    applyLang();
    setTimeout(() => fit(true), 60);
    setTimeout(() => fit(true), 350);
    setTimeout(() => node.__naRestore?.(), 500);
}

function resetAll(node, specs) {
    for (const w of node.widgets || []) {
        const o = specs[w.name];
        if (!o || !("default" in o)) continue;
        w.value = o.default;
        try { w.callback?.(w.value, app.canvas, node, [0, 0], null); } catch (_) {}
    }
    try { node.__naSync?.(); node.__naFit?.(true); } catch (_) {}
}


// CSS студии (инжектится один раз при первом узле)
function ensureStudioCss() {
    if (document.getElementById("na-st-css")) return;
    const st = document.createElement("style");
    st.id = "na-st-css";
    st.textContent = `
/* ——— лента кадров в панели ноды ——— */
.na-studio-btn{background:#3b2a12;border-color:#c98a2b;color:#ffd9a6}
.na-strip{display:none;flex-direction:column;gap:4px;background:#141a16;border:1px solid #2e4a3a;border-radius:7px;padding:5px 6px}
.na-strip.on{display:flex}
.na-strip-h{display:flex;align-items:center;justify-content:space-between;gap:6px;color:#9fd9b4;font-size:10px}
.na-strip-h button{flex:none;background:#1f3a2c;border:1px solid #2f855a;border-radius:999px;color:#d8ffe9;font-size:10px;padding:1px 8px;cursor:pointer}
.na-strip-h button:hover{background:#28503c}
.na-strip-row{display:flex;gap:4px;overflow-x:auto;padding-bottom:2px}
.na-strip-row img{height:56px;flex:0 0 auto;border-radius:4px;border:1px solid #3a4a40;cursor:pointer;display:block;transition:transform .12s,border-color .12s}
.na-strip-row img:hover{transform:scale(1.06);border-color:#f0a030}
/* ——— оверлей студии ——— */
.na-st{position:fixed;inset:0;z-index:99980;overflow:auto;padding:16px;color:#e9e2d6;font:13px/1.4 sans-serif;background:radial-gradient(1100px 620px at 78% -8%,rgba(240,160,48,.16),transparent 62%),radial-gradient(800px 500px at 0% 100%,rgba(70,130,200,.10),transparent 60%),rgba(7,9,13,.9);backdrop-filter:blur(9px);animation:na-st-fade .18s ease-out}
.na-st *{box-sizing:border-box}
.na-st-in{width:min(1480px,100%);min-height:calc(100vh - 32px);display:flex;flex-direction:column;gap:12px;margin:0 auto;animation:na-st-rise .22s ease-out}
.na-st-top{display:flex;align-items:center;gap:10px;flex-wrap:wrap;min-height:34px}
.na-st-title{font:800 18px sans-serif;letter-spacing:.4px;background:linear-gradient(90deg,#ffe2b8,#f0a030 58%,#ff8a5c);-webkit-background-clip:text;background-clip:text;color:transparent;white-space:nowrap}
.na-st-meta{color:#97a5b6;font-size:12px;flex:1 1 180px;min-width:0}
.na-st-banner{border:1px solid #7a5a24;background:#2a2112;color:#f0c680;border-radius:9px;padding:8px 12px;font-size:12px}
.na-st-body{display:flex;gap:14px;align-items:flex-start;flex:1;min-height:0}
.na-st-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:10px}
.na-st-side{flex:0 0 324px;display:flex;flex-direction:column;gap:10px}
@media (max-width:1020px){.na-st-body{flex-direction:column}.na-st-main,.na-st-side{flex:none;width:100%}}
.na-st-tools{display:flex;flex-wrap:wrap;align-items:center;gap:5px}
.na-st-tools .na-st-btn[aria-pressed=true]{color:#ffd693;border-color:#ed9c34;background:#48331d}
.na-st-tools output{min-width:48px;text-align:center;font-variant-numeric:tabular-nums}
.na-st-main .na-st-view{height:clamp(175px,calc(100dvh - 245px),1000px);min-height:0;padding:0;flex:none}
.na-st-view .na-st-cmp{flex:none;transform-origin:center}
.na-st-view .na-st-cmp img.na-st-fafter{width:100%;height:100%;max-height:none}
.na-st-main:fullscreen{background:#101116;padding:10px;overflow:auto}
.na-st-main:fullscreen .na-st-view{flex:1;min-height:140px}
@media(min-width:1021px){.na-st-main:not(:fullscreen) .na-st-view{resize:vertical;min-height:160px;max-height:95dvh}}
@media(max-width:620px){.na-st{padding:6px}.na-st-title{font-size:15px;white-space:normal}.na-st-tools .na-st-btn{padding:5px 7px}.na-st-main .na-st-stat{white-space:normal}.na-st-top{gap:4px}}
@media(max-width:1020px){.na-st-main .na-st-view{height:45dvh}.na-st-body:has(.na-st-view) .na-st-main{position:sticky;top:0;z-index:8;background:#101116}.na-st-main:has(.na-st-view) .na-st-foot{display:none}}
@media(max-height:540px){.na-st-body:has(.na-st-view) .na-st-main{position:static}}
.na-st-box{background:linear-gradient(180deg,rgba(34,32,30,.92),rgba(20,20,24,.92));border:1px solid #3d3a38;border-radius:12px;padding:10px 12px;display:flex;flex-direction:column;gap:7px;box-shadow:0 8px 24px rgba(0,0,0,.28)}
.na-st-h{font:700 11px sans-serif;letter-spacing:.8px;text-transform:uppercase;color:#f0b46a}
.na-st-note{color:#93a2b4;font-size:11px;line-height:1.45}
.na-st-stat{color:#a4b2c2;font-size:11px;margin-left:auto;white-space:nowrap}
.na-st-stat.busy{color:#f0c674}
.na-st-stat.err{color:#ff8b7b;white-space:pre-wrap;white-space-collapse:preserve-breaks}
.na-st-tabs{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.na-st-tab{border:1px solid #4a4338;background:#1d1c1a;color:#cfc3b0;border-radius:999px;padding:6px 15px;font:700 12px sans-serif;cursor:pointer;transition:all .15s}
.na-st-tab:hover{border-color:#c98a2b;color:#ffe0b0}
.na-st-tab.on{background:linear-gradient(180deg,#6a4a17,#3f2c0e);border-color:#f0a030;color:#fff2d6;box-shadow:0 0 14px rgba(240,160,48,.22)}
.na-st-tabbody{min-height:160px}
.na-st-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(215px,1fr));gap:10px}
.na-st-grid.th{grid-template-columns:repeat(auto-fill,minmax(120px,1fr))}
.na-st-pv{position:relative;border-radius:11px;overflow:hidden;border:1px solid #3a3840;background:#0e1014;cursor:pointer;transition:transform .15s,border-color .15s,box-shadow .15s;box-shadow:0 4px 16px rgba(0,0,0,.35)}
.na-st-pv:hover{transform:translateY(-2px);border-color:#f0a030;box-shadow:0 10px 26px rgba(0,0,0,.5),0 0 0 1px rgba(240,160,48,.35)}
.na-st-pv img.na-st-after{display:block;width:100%;height:auto;user-select:none;-webkit-user-drag:none}
.na-st-pv img.na-st-before{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;clip-path:inset(0 calc(100% - var(--p,50%)) 0 0);pointer-events:none;user-select:none}
.na-st-line{position:absolute;top:0;bottom:0;left:var(--p,50%);width:2px;margin-left:-1px;background:linear-gradient(#ffe0b0,#f0a030);box-shadow:0 0 8px rgba(0,0,0,.8);pointer-events:none;z-index:3}
.na-st-badge{position:absolute;left:8px;top:8px;z-index:4;background:rgba(8,10,14,.72);border:1px solid rgba(240,160,48,.35);color:#ffe0b0;border-radius:999px;padding:1px 8px;font:700 11px ui-monospace,Consolas,monospace;pointer-events:none}
.na-st-badge.r{left:auto;right:8px;border-color:#4a5566;color:#c9d6e6;font:600 10px sans-serif;opacity:0;transition:opacity .15s}
.na-st-pv:hover .na-st-badge.r{opacity:1}
.na-st-pv-rng{position:absolute;left:8px;right:8px;bottom:8px;width:calc(100% - 16px);z-index:5;accent-color:#f0a030;opacity:0;transition:opacity .15s;cursor:ew-resize}
.na-st-pv:hover .na-st-pv-rng,.na-st-pv-rng:active{opacity:.95}
.na-st-load{display:flex;align-items:center;justify-content:center;gap:10px;min-height:180px;color:#c9b89a;font-size:12px}
.na-st-spin{display:inline-block;width:18px;height:18px;border:2px solid rgba(240,160,48,.25);border-top-color:#f0a030;border-radius:50%;animation:na-st-spin .8s linear infinite;flex:none}
.na-st-err{border:1px solid #6a322c;background:#2a1716;color:#ffb0a4;border-radius:9px;padding:9px 12px;font-size:12px;white-space:pre-wrap}
@keyframes na-st-spin{to{transform:rotate(360deg)}}
@keyframes na-st-fade{from{opacity:0}to{opacity:1}}
@keyframes na-st-rise{from{opacity:0;transform:translateY(8px) scale(.995)}to{opacity:1;transform:none}}
.na-st-btn{flex:none;border:1px solid #55483a;background:linear-gradient(180deg,#332c24,#241f1a);color:#f3ead9;border-radius:8px;padding:6px 11px;font:600 12px sans-serif;cursor:pointer;transition:all .15s;white-space:nowrap}
.na-st-btn:hover{border-color:#f0a030;color:#fff}
.na-st-btn:disabled{opacity:.45;cursor:not-allowed}
.na-st-btn.go{background:linear-gradient(180deg,#8a5d1a,#5a3a0e);border-color:#e6a23c;color:#fff4dc;font-weight:700}
.na-st-btn.go:hover{background:linear-gradient(180deg,#a06c1e,#6a4512);box-shadow:0 0 16px rgba(240,160,48,.3)}
.na-st-btn.ghost{background:transparent;border-style:dashed;color:#a8b4c2;font-weight:500}
.na-st-btn.sq{padding:6px 9px;font-size:11px}
.na-st-btn.danger{background:#3a1f1a;border-color:#7a4034;color:#ffc9bd}
.na-st-plist{display:flex;flex-direction:column;gap:5px}
.na-st-pitem{display:flex;align-items:center;gap:6px}
.na-st-pitem>button.na-st-pbtn{flex:1;text-align:left;border:1px solid #47423a;background:#211f1c;color:#e6dccb;border-radius:7px;padding:5px 9px;font:600 12px sans-serif;cursor:pointer}
.na-st-pitem>button.na-st-pbtn:hover{border-color:#c98a2b;color:#ffe0b0}
.na-st-pitem.on>button.na-st-pbtn{border-color:#f0a030;background:#382a14;color:#fff2d6}
.na-st-px{flex:none;width:24px;height:24px;border-radius:6px;border:1px solid #4a3a34;background:#231b19;color:#d99;cursor:pointer;font-size:11px;padding:0}
.na-st-px:hover{background:#4a2420;border-color:#c96a55;color:#fff}
.na-st-prow{display:flex;gap:6px;align-items:center}
.na-st-jump{display:flex;gap:8px;align-items:center;font-size:13px}
.na-st-jump input.na-st-inp{flex:0 0 70px;width:70px;font-size:14px}
.na-st-jump input:focus{border-color:#ed9c34}
.na-st-srow button.na-st-revert{background:transparent;color:#ffd693;border:0;cursor:pointer;font-size:16px;padding:0 2px}
.na-st-srow button.na-st-revert:disabled{opacity:.25;cursor:default}
.na-st-inp{flex:1;min-width:0;width:100%;background:#12151b;color:#e8f1ff;border:1px solid #3a4a5e;border-radius:7px;padding:5px 8px;font:12px sans-serif;outline:none}
.na-st-inp:focus{border-color:#f0a030}
.na-st-chk{display:flex;align-items:flex-start;gap:7px;color:#dbd2c4;font-size:12px;cursor:pointer;line-height:1.35;user-select:none}
.na-st-chk input{margin:2px 0 0;accent-color:#f0a030;width:14px;height:14px;flex:none}
.na-st-chk.off{opacity:.5;cursor:not-allowed}
.na-st-srow{display:flex;align-items:center;gap:7px;min-height:22px}
.na-st-srow label{flex:0 0 123px;color:#b9ad9c;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.na-st-srow input[type=range]{flex:1;min-width:0;accent-color:#f0a030;height:16px}
.na-st-sv{flex:0 0 38px;text-align:right;color:#fff;font:600 11px ui-monospace,Consolas,monospace}
.na-st-srow.dis{opacity:.45}
.na-st-res{display:flex;flex-direction:column;gap:7px}
.na-st-ok{color:#9fe0b0;font-size:12px;word-break:break-all}
.na-st-video{width:100%;max-height:300px;border-radius:9px;background:#000;border:1px solid #3d3a38;display:block}
.na-st-resbtns{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.na-st-resbtns .na-st-btn{width:auto;padding:4px 9px;font-size:11px}
.na-saved{margin:2px 0 2px;line-height:1.35;word-break:break-all;font-size:11px}
.na-st-link{color:#f0b46a;font-size:11px;text-decoration:none;word-break:break-all}
.na-st-link:hover{text-decoration:underline;color:#ffd9a6}
.na-st-cardsum{display:flex;flex-direction:column;gap:5px;margin-bottom:10px}
.na-st-crow{display:flex;align-items:center;gap:8px;flex-wrap:wrap;text-align:left;border:1px solid #3a3a42;background:#171a20;color:#d9d2c6;border-radius:9px;padding:6px 10px;cursor:pointer;font:12px sans-serif}
.na-st-crow:hover{border-color:#f0a030;background:#201d18}
.na-st-ctag{font:700 11px ui-monospace,Consolas,monospace;color:#ffd9a6;white-space:nowrap}
.na-st-cvals{color:#93a2b4;font-size:11px}
.na-st-th{position:relative;border-radius:9px;overflow:hidden;border:1px solid #3a3840;background:#0e1014;cursor:pointer;line-height:0}
.na-st-th:hover{border-color:#f0a030}
.na-st-th img{width:100%;height:auto;display:block;user-select:none;-webkit-user-drag:none}
.na-st-th .na-st-badge{font-size:10px;left:6px;top:6px;padding:0 6px}
.na-st-view{position:relative;display:flex;align-items:center;justify-content:center;min-height:260px;background:radial-gradient(600px 400px at 50% 40%,rgba(50,50,62,.5),rgba(10,11,15,.85));border:1px solid #34343e;border-radius:14px;padding:12px;overflow:hidden}
.na-st-cmp{position:relative;display:inline-block;max-width:100%;line-height:0;border-radius:12px;overflow:hidden;cursor:ew-resize;touch-action:none;user-select:none;background:#000;box-shadow:0 14px 40px rgba(0,0,0,.55)}
.na-st-cmp img{display:block;user-select:none;-webkit-user-drag:none;pointer-events:none}
.na-st-cmp img.na-st-fafter{max-width:100%;max-height:calc(100vh - 265px);width:auto;height:auto}
.na-st-cmp img.na-st-fbefore{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;clip-path:inset(0 calc(100% - var(--p,50%)) 0 0)}
.na-st-cmp .na-st-line{left:var(--p,50%)}
.na-st-cmp .na-st-line::after{content:"⇆";position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:34px;height:34px;border-radius:50%;background:rgba(18,15,12,.88);border:1px solid #f0a030;color:#ffd9a6;font:700 15px sans-serif;line-height:32px;text-align:center;box-shadow:0 0 0 4px rgba(240,160,48,.16),0 4px 14px rgba(0,0,0,.5)}
.na-st-cmp.before .na-st-line{display:none}
.na-st-cmp.busy::after{content:"";position:absolute;right:10px;top:10px;width:18px;height:18px;border:2px solid rgba(255,210,150,.25);border-top-color:#f0a030;border-radius:50%;animation:na-st-spin .8s linear infinite;z-index:6}
.na-st-vbadge{position:absolute;left:10px;top:10px;z-index:5;background:rgba(8,10,14,.72);border:1px solid rgba(240,160,48,.4);color:#ffe0b0;border-radius:999px;padding:2px 10px;font:700 11px ui-monospace,Consolas,monospace;pointer-events:none}
.na-st-scrub{display:flex;align-items:center;gap:8px}
.na-st-range{flex:1;min-width:0;accent-color:#f0a030;height:18px}
.na-st-foot{color:#8794a4;font-size:11px}
.na-st-chips{display:flex;flex-wrap:wrap;gap:5px}
.na-st-chip{border:1px solid #45484f;background:#1b1e25;color:#c9d4e0;border-radius:999px;padding:3px 10px;font:700 11px ui-monospace,Consolas,monospace;cursor:pointer;position:relative}
.na-st-chip:hover{border-color:#f0a030;color:#ffe0b0}
.na-st-chip.on{border-color:#f0a030;background:#3d2c12;color:#fff2d6}
.na-st-chip.gov::after{content:"";position:absolute;right:-1px;top:-1px;width:7px;height:7px;border-radius:50%;background:#6fe09a;box-shadow:0 0 0 2px #14161a}
.na-st-cmeta{border-left:2px solid #c98a2b;padding:2px 0 2px 8px;color:#d9cfbe;font-size:11px;line-height:1.5}
.na-st-cmeta b{color:#ffd9a6}
.na-st-cbtns{display:flex;gap:6px;flex-wrap:wrap}
.na-st-cbtns .na-st-btn{flex:1 1 auto;text-align:center;padding:6px 8px;font-size:11px}
.na-st-empty{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;text-align:center;padding:38px 18px;border:1px dashed #45423c;border-radius:16px;background:rgba(18,19,23,.6);margin:auto 0}
.na-st-empty-h{font:800 17px sans-serif;color:#ffd9a6}
.na-st-empty .na-st-note{max-width:620px;font-size:12px}
.na-st-erow{display:flex;gap:8px;flex-wrap:wrap;justify-content:center}
.na-st-wait{display:flex;align-items:center;gap:9px;color:#f0c674;font-size:12px;max-width:620px;text-align:left}
`;
    document.head.appendChild(st);
}

// ==================== ✨ СТУДИЯ ====================
// Оверлей поверх окна ComfyUI: «стена» (сцена / кадры + пресеты + глобальные настройки) и «экран кадра»
// (до/после со шторкой, карточки настроек с кадра N, «Сохранить видео» без перегенерации Wan).
// Кадры последнего рендера держит сервер (studio.py); здесь только состояние, запросы и UI.
const ST_LS_PRESETS = "neron_animate_studio_presets_v1";
const ST_NEUTRAL = { brightness: 1.0, saturation: 1.0, highlights: 0.0, skin: 0.0, sharpen: 0.0, contrast: 0.0, details: 0.0, edge: 0.0 };
const ST_PKEYS = [
    ["brightness", ["Яркость", "Brightness"], 0.5, 1.6, 0.01],
    ["saturation", ["Насыщенность", "Saturation"], 0.0, 2.0, 0.01],
    ["highlights", ["Света", "Highlights"], 0.0, 1.0, 0.01],
    ["skin", ["Кожа (сглаж.)", "Skin (smooth)"], 0.0, 1.0, 0.01],
    ["sharpen", ["Резкость", "Sharpen"], 0.0, 2.0, 0.01],
    ["contrast", ["Контраст", "Contrast"], 0.0, 1.0, 0.01],
    ["details", ["Детали", "Details"], 0.0, 2.0, 0.01],
    ["edge", ["Огранка (контуры)", "Edge (contours)"], 0.0, 1.0, 0.01],
];
const ST_SHORT = { brightness: ["ярк", "bri"], saturation: ["нас", "sat"], highlights: ["света", "hi"], skin: ["кожа", "skin"],
                   sharpen: ["резк", "sharp"], contrast: ["контр", "contr"], details: ["дет", "det"], edge: ["огр", "edge"] };
const ST_DEFG = { stabilize: true, stab_strength: 0.35, deflicker: true, deflick_strength: 0.5, skin_protect: 0.7,
                  judge: true, smooth: false, blend: true };
const ST = {
    overlay: null, node: null, state: null, srv: null, render: null, clarity: true, tab: "scene", mode: "wall",
    frame: 0, split: 50, showBefore: false, preview: null, frameData: null,
    busyPv: false, busyFr: false, busyApply: false, pvErr: "", frErr: "", applyErr: "", result: null,
    presets: {}, refs: {}, hooked: false, nodes: new Set(),
    pvTimer: 0, frTimer: 0, pvSeq: 0, frSeq: 0, applyTimer: 0, applyT0: 0, saveTimer: 0, applySeq: 0,
    frBusy: false, frAgain: "", frFullTimer: 0,
    pvDirty: true, wallScroll: 0, waitRender: false, bound: false, basePreset: "",
};

function stDeep(x) { try { return JSON.parse(JSON.stringify(x)); } catch (_) { return null; } }
function stSec(f, fps) { return ((+f || 0) / (fps || 24)).toFixed(2); }
function stCardsNorm(cards) {
    const out = [];
    for (const c of (Array.isArray(cards) ? cards : [])) {
        if (!c || typeof c !== "object") continue;
        const f = Math.max(0, Math.round(+c.f || 0));
        const p = {};
        for (const k of Object.keys(ST_NEUTRAL)) {
            if (c.p && c.p[k] != null && Number.isFinite(+c.p[k])) p[k] = +c.p[k];
        }
        out.push({ f, p });
    }
    out.sort((a, b) => a.f - b.f);
    if (!out.length || out[0].f > 0) out.unshift({ f: 0, p: {} });
    return out;
}
// те же правила, что в ядре Clarity: карточка меняет только указанные параметры, действуя «с кадра N и дальше»
function stRows(cards) {
    const cur = { ...ST_NEUTRAL }, rows = [];
    for (const c of stCardsNorm(cards)) { Object.assign(cur, c.p); rows.push([c.f, { ...cur }]); }
    return rows;
}
function stGov(i, rows) {
    let k = -1;
    for (let j = 0; j < rows.length; j++) if (rows[j][0] <= i) k = j;
    return k;
}
// Clarity interpolates complete rows. Fill each slider's curve independently
// so a sharpness edit in the middle of a brightness ramp cannot interrupt it.
function stGradeKeys(cards, params, n) {
    if (!params.blend) return { cards, params };
    const keys = cards.filter(c => c.f < n);
    const times = new Set(keys.map(c => c.f));
    const tracks = [];
    for (const [key] of ST_PKEYS) {
        const points = keys.filter(c => c.p[key] != null);
        if (!points.length) continue;
        if (points[0].f > 0) times.add(points[0].f - 1);
        tracks.push({ key, points, cursor: 0 });
    }
    const compiled = [...times].sort((a,b) => a-b).map(f => {
        const p = { ...ST_NEUTRAL };
        for (const track of tracks) {
            const {key, points} = track;
            if (f < points[0].f) continue;
            while (points[track.cursor + 1]?.f <= f) track.cursor++;
            const a = points[track.cursor], b = points[track.cursor + 1];
            p[key] = b ? a.p[key] + (b.p[key] - a.p[key]) * ((f - a.f) / (b.f - a.f)) : a.p[key];
        }
        return {f, p};
    });
    return {cards: compiled, params: {...params, smooth: true}};
}
function stLookAt(i, rows, smooth) {
    const k = stGov(i, rows);
    if (k < 0) return { ...ST_NEUTRAL };
    const [start, values] = rows[k], next = rows[k + 1];
    const look = { ...values };
    if (smooth && next && i > start) {
        const t = (i - start) / (next[0] - start);
        for (const key of Object.keys(look)) look[key] += (next[1][key] - values[key]) * t;
    }
    return look;
}
// Older versions saved all eight sliders together. Keep only the values that changed.
function stIndependentCards(cards, params, n) {
    if (!params.smooth && cards.every(c => Object.keys(c.p).length < ST_PKEYS.length)) return stDeep(cards);
    const rows = stRows(cards);
    const out = [];
    let previous = ST_NEUTRAL;
    function add(f, values) {
        const p = {};
        for (const key of Object.keys(values)) {
            if (values[key] !== previous[key]) p[key] = values[key];
        }
        if (!f || Object.keys(p).length) out.push({ f, p });
        previous = values;
    }
    rows.forEach(([f, values], i) => {
        add(f, values);
        const next = rows[i + 1];
        if (!params.smooth || !next) return;
        // Preserve an existing smooth grade when switching to independent, forward-only edits.
        for (let j = f + 1; j < Math.min(next[0], Math.max(n, 1800)); j++) {
            const t = (j - f) / (next[0] - f);
            const mixed = {};
            for (const key of Object.keys(values)) mixed[key] = values[key] + (next[1][key] - values[key]) * t;
            add(j, mixed);
        }
    });
    params.smooth = false;
    return out;
}
function stFps() { return +(ST.render?.fps || 24); }
function stLookText(eff) {
    const parts = [];
    for (const [k] of ST_PKEYS) {
        const v = eff && eff[k] != null ? +eff[k] : ST_NEUTRAL[k];
        if (Math.abs(v - ST_NEUTRAL[k]) > 0.004) parts.push(`${tr(ST_SHORT[k])} ${v.toFixed(2)}`);
    }
    return parts.length ? parts.join(" · ") : tr(["нейтрально", "neutral"]);
}
function stBanner(pair) { return setT(mkEl("div", "na-st-banner"), pair); }

// ---------- пресеты (localStorage) ----------
function stLoadPresets() {
    try {
        const d = JSON.parse(localStorage.getItem(ST_LS_PRESETS) || "{}");
        const out = {};
        if (d && typeof d === "object") for (const name of Object.keys(d)) {
            const v = d[name];
            if (v && Array.isArray(v.cards)) out[name] = { cards: stCardsNorm(v.cards), params: { ...v.params } };
        }
        return out;
    } catch (_) { return {}; }
}
function stSavePresets() { try { localStorage.setItem(ST_LS_PRESETS, JSON.stringify(ST.presets)); } catch (_) {} }
function stBuiltinPresets() {
    const defCards = stCardsNorm(ST.srv?.default_cards?.cards || [{ f: 0, p: {} }]);
    return [
        { id: "h3", name: "look H3", cards: stDeep(defCards), params: { ...ST_DEFG, ...(ST.srv?.globals || {}) } },
        { id: "neutral", pair: ["Нейтрально (без полировки)", "Neutral (no polish)"], cards: [{ f: 0, p: {} }],
          params: { ...ST_DEFG, stabilize: false, deflicker: false, judge: false, smooth: false } },
    ];
}
function stPresetName(b) { return b.name || tr(b.pair); }

// ---------- состояние ноды (node.properties) ----------
function stEnsureState(node, srv) {
    const saved = node?.properties?.neron_animate_studio;
    let cards = null, params = null;
    if (saved && typeof saved === "object") {
        if (Array.isArray(saved.cards)) cards = stCardsNorm(saved.cards);
        if (saved.params && typeof saved.params === "object") params = saved.params;
    }
    if (!cards) cards = stCardsNorm([{f:0,p:{}}]);
    const g = { ...ST_DEFG, ...(srv?.globals || {}), ...(params || {stabilize:false, deflicker:false, judge:false}) };
    const out = {};
    for (const k of Object.keys(ST_DEFG)) {
        if (typeof ST_DEFG[k] === "boolean") out[k] = !!g[k];
        else out[k] = Number.isFinite(+g[k]) ? +g[k] : ST_DEFG[k];
    }
    ST.state = { cards: params?.blend != null ? cards : stIndependentCards(cards, out, srv?.render?.n ?? 0), params: out };
    ST.clarity = !!srv?.clarity;
    ST.srv = srv || null;
}
function stSaveNodeStateNow() {
    clearTimeout(ST.saveTimer); ST.saveTimer = 0;
    const node = ST.node; if (!node || !ST.state) return;
    node.properties = node.properties || {};
    node.properties.neron_animate_studio = { cards: stDeep(ST.state.cards), params: { ...ST.state.params } };
    try { app.graph?.setDirtyCanvas?.(true, true); } catch (_) {}
}
function stSaveNodeStateSoon() { clearTimeout(ST.saveTimer); ST.saveTimer = setTimeout(stSaveNodeStateNow, 350); }

async function stPost(url, body) {
    const r = await api.fetchApi(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
    let data = null;
    try { data = await r.json(); } catch (_) {}
    if (!r.ok || !data || data.ok === false) throw new Error((data && data.error) || `HTTP ${r.status}`);
    return data;
}
// ---------- запросы: превью всей ленты ----------
function stPvStat() {
    const el = ST.refs?.pvStat; if (!el) return;
    if (ST.busyPv) { el.className = "na-st-stat busy"; el.textContent = tr(["обновляю превью…", "updating preview…"]); }
    else if (ST.preview && ST.render) {
        el.className = "na-st-stat";
        el.textContent = tr([`Шаг 20 · показано ${ST.preview.items.length} из ${ST.render.n} кадров`, `Every 20 frames · showing ${ST.preview.items.length} of ${ST.render.n}`]);
    }
    else { el.className = "na-st-stat"; el.textContent = ""; }
}
function stSchedulePreview(delay = 240) {
    clearTimeout(ST.pvTimer);
    ST.pvDirty = true;
    if (ST.mode !== "wall") return;
    ST.pvTimer = setTimeout(() => { ST.pvTimer = 0; stRefreshPreview(); }, delay);
}
// A running server still holds the user's clip in RAM. Until it restarts,
// use its single-frame API and keep the JPEGs before the next request removes them.
async function stReadPreviewImage(url) {
    const response = await api.fetchApi(url);
    if (!response.ok) throw Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
}
async function stPreviewCurrentSession(request, seq) {
    const render = ST.render;
    const cache = render.sampleCache ??= new Map();
    const rows = stRows(request.cards);
    const items = [];
    const indices = [];
    for (let i = 0; i < render.n; i += 20) indices.push(i);
    if (indices.at(-1) !== render.n - 1) indices.push(render.n - 1);
    const active = () => seq === ST.pvSeq && ST.mode === "wall" && !ST.pvDirty;
    for (const i of indices) {
        if (!active()) return null;
        const key = JSON.stringify([request.params, stLookAt(i, rows, request.params.smooth)]);
        if (cache.get(i)?.key !== key) {
            const r = await stPost("/neron_animate/studio/frame", {...request, i, fast:false});
            if (!active()) return null;
            const [before, after] = await Promise.all([r.before, r.after].map(stReadPreviewImage));
            cache.set(i, {key, item:{index:i, seconds:r.seconds, before, after}});
        }
        items.push(cache.get(i).item);
        if (active() && ST.refs.pvStat) ST.refs.pvStat.textContent = `${items.length} / ${indices.length}`;
    }
    if (!active()) return null;
    if (render.thumbs?.length !== items.length || render.thumbs.some((t,i) => t.index !== items[i].index)) {
        render.thumbs = items.map(({index, seconds, before}) => ({index, seconds, url:before}));
        ST.node.__naRender?.(render);
        if (ST.tab === "frames") stRenderTabBody();
    }
    return {items};
}
async function stRefreshPreview() {
    if (!ST.render || !ST.overlay) return;
    // один запрос за раз: если превью уже считается, по завершении пересчитаем по свежим настройкам
    if (ST.busyPv) { ST.pvDirty = true; return; }
    const seq = ++ST.pvSeq;
    ST.busyPv = true; ST.pvDirty = false; ST.pvErr = "";
    // старые файлы превью сервер удалит при сборке новых — не показываем битые ссылки
    ST.preview = null;
    stPvStat();
    if (ST.mode === "wall" && ST.tab === "scene") stRenderTabBody();
    let ok = false;
    try {
        const request = stRequest();
        const r = ST.render.preview_step ? await stPost("/neron_animate/studio/preview", request) :
            await stPreviewCurrentSession(request, seq);
        if (seq !== ST.pvSeq) return;
        ok = true;
        if (!r) ST.pvDirty = true;
        if (!ST.pvDirty) ST.preview = r;
    } catch (e) {
        if (seq !== ST.pvSeq) return;
        ST.pvErr = e.message || String(e); ST.pvDirty = true;
    }
    if (seq !== ST.pvSeq) return;
    const again = ok && ST.pvDirty;
    ST.busyPv = false; stPvStat();
    if (ST.mode === "wall" && ST.tab === "scene") stRenderTabBody();
    if (again && ST.render && ST.overlay && ST.mode === "wall") stRefreshPreview();
}

function stRetryRow(pair, fn) {
    const row = mkEl("div", "na-st-erow"); row.style.marginTop = "8px";
    const b = setT(mkEl("button", "na-st-btn"), pair); b.type = "button"; b.onclick = fn;
    row.append(b); return row;
}

// ---------- стена: сцена (каждый 20-й кадр и последний) ----------
function stRenderScene(el) {
    if (!ST.preview) {
        if (ST.busyPv) {
            const l = mkEl("div", "na-st-note"); l.append(mkEl("i", "na-st-spin"), setT(mkEl("span"), ["Готовлю превью через каждые 20 кадров…", "Preparing previews every 20 frames…"]));
            el.append(l);
            const placeholders = mkEl("div", "na-st-grid");
            for (const t of ST.render.thumbs || []) {
                const cell = mkEl("div", "na-st-pv");
                cell.style.aspectRatio = `${ST.render.w}/${ST.render.h}`;
                const img = mkEl("img", "na-st-after");
                img.loading = "lazy"; img.src = t.url; img.style.opacity = ".5";
                cell.append(img, mkEl("span", "na-st-badge", `#${t.index + 1}`));
                cell.onclick = () => stOpenFrame(t.index);
                placeholders.append(cell);
            }
            el.append(placeholders);
        } else if (ST.pvErr) {
            el.append(mkEl("div", "na-st-err", ST.pvErr)); el.append(stRetryRow(["↻ Повторить", "↻ Retry"], () => stRefreshPreview()));
        } else {
            el.append(setT(mkEl("div", "na-st-load"), ["Превью пока нет.", "No previews yet."]));
        }
        return;
    }
    const grid = mkEl("div", "na-st-grid");
    el.append(setT(mkEl("div", "na-st-note"), [
        "Кадры через каждые 20 и последний. Нажми на миниатюру и листай по одному кадру стрелками ← →.",
        "Every 20 frames plus the last frame. Click a thumbnail, then use ← → to step one frame at a time."]));
    for (const it of ST.preview.items) {
        const card = mkEl("div", "na-st-pv"); card.style.setProperty("--p", "50%");
        card.style.aspectRatio = `${ST.render.w}/${ST.render.h}`;
        const after = new Image(); after.loading = "lazy"; after.src = it.after; after.draggable = false; after.className = "na-st-after"; after.alt = "";
        const before = new Image(); before.loading = "lazy"; before.src = it.before; before.draggable = false; before.className = "na-st-before"; before.alt = "";
        const line = mkEl("div", "na-st-line");
        const badge = mkEl("span", "na-st-badge", `#${it.index + 1} · ${(+it.seconds).toFixed(2)} с`);
        const hint = setT(mkEl("span", "na-st-badge r"), ["⇆ шторка · клик — открыть кадр", "⇆ curtain · click to open"]);
        const rng = mkEl("input", "na-st-pv-rng"); rng.type = "range"; rng.min = 0; rng.max = 100; rng.step = 1; rng.value = 50;
        rng.title = tr(["Потяни, чтобы сравнить «до/после»", "Drag to compare before/after"]);
        rng.oninput = (e) => { e.stopPropagation(); card.style.setProperty("--p", rng.value + "%"); };
        rng.onclick = (e) => e.stopPropagation();
        rng.onpointerdown = (e) => e.stopPropagation();
        card.onclick = () => stOpenFrame(it.index);
        card.append(after, before, line, badge, rng, hint);
        grid.append(card);
    }
    el.append(grid);
    if (ST.pvErr) { el.append(mkEl("div", "na-st-err", ST.pvErr)); el.append(stRetryRow(["↻ Повторить", "↻ Retry"], () => stRefreshPreview())); }
}

// ---------- стена: кадры (сводка карточек + миниатюры) ----------
function stRenderFrames(el) {
    const R = ST.render; if (!R) return;
    if (ST.clarity && ST.state) {
        const grade = stRequest();
        const rows = stRows(grade.cards);
        const sum = mkEl("div", "na-st-cardsum");
        sum.append(setT(mkEl("div", "na-st-h"), ["Кадры с правками · нажми номер для перехода", "Edited frames · click a number to jump"]));
        ST.state.cards.forEach(({f}) => {
            if (f >= R.n) return;
            const b = mkEl("button", "na-st-crow"); b.type = "button";
            const tag = setT(mkEl("span", "na-st-ctag"), [`#${f + 1} · ${stSec(f, stFps())} с`, `#${f + 1} · ${stSec(f, stFps())} s`]);
            b.append(tag, mkEl("span", "na-st-cvals", stLookText(stLookAt(f, rows, grade.params.smooth))));
            b.onclick = () => stOpenFrame(f);
            sum.append(b);
        });
        el.append(sum);
    }
    const h = setT(mkEl("div", "na-st-h"), [`Каждые 20 кадров и последний · всего кадров: ${R.n}`, `Every 20 frames plus the last · ${R.n} frames total`]);
    h.style.marginBottom = "8px"; el.append(h);
    const grid = mkEl("div", "na-st-grid th");
    for (const t of (R.thumbs || [])) {
        const c = mkEl("div", "na-st-th");
        const im = new Image(); im.src = t.url; im.draggable = false; im.loading = "lazy"; im.alt = "";
        const bd = mkEl("span", "na-st-badge", `#${t.index + 1} · ${(+t.seconds).toFixed(2)} с`);
        c.append(im, bd);
        c.onclick = () => stOpenFrame(t.index);
        grid.append(c);
    }
    if (!(R.thumbs || []).length) grid.append(setT(mkEl("div", "na-st-note"), ["Миниатюр нет.", "No thumbnails."]));
    el.append(grid);
}

// ---------- результат «Сохранить видео» ----------
function stRenderResult() {
    const R = ST.refs || {};
    if (R.applyBtn) {
        R.applyBtn.disabled = ST.busyApply || ST.node?.__naSending || !ST.render;
        const pair = ST.clarity ? ["💾 Сохранить видео", "💾 Save video"] : ["Сохранить оригинал", "Save original video"];
        R.applyBtn.dataset.t = JSON.stringify(pair); R.applyBtn.textContent = tr(pair);
    }
    if (R.applyStat) {
        if (ST.busyApply || ST.node?.__naSending) { R.applyStat.className = "na-st-stat busy"; R.applyStat.textContent = tr(["Сохраняю видео…","Saving video…"]); }
        else if (ST.applyErr && !ST.result) { R.applyStat.className = "na-st-stat err"; R.applyStat.textContent = ST.applyErr; }
        else if (ST.result) {
            R.applyStat.className = "na-st-stat";
            R.applyStat.textContent = ST.result.file ? tr(["✓ Видео сохранено", "✓ Video saved"]) : tr(["Файл не найден. Проверь выход Save Video.", "File not reported. Check Save Video."]);
        } else { R.applyStat.className = "na-st-stat"; R.applyStat.textContent = tr(["Черновик · видео ещё не сохранено", "Draft · output on hold"]); }
    }
    if (R.resultBox) {
        R.resultBox.innerHTML = "";
        if (ST.busyApply) {
            const d = mkEl("div", "na-st-wait");
            d.append(mkEl("i", "na-st-spin"), setT(mkEl("span"), ["Жду завершения графа…", "Waiting for graph…"]));
            R.resultBox.append(d);
        } else if (ST.applyErr && !ST.result) {
            R.resultBox.append(mkEl("div", "na-st-err", ST.applyErr));
        } else if (ST.result?.file) {
            const r = ST.result;
            const rel = "output/" + r.file;
            const size = r.size_mb != null ? ` (${r.size_mb} ${tr(["МБ", "MB"])})` : "";
            const ok = setT(mkEl("div", "na-st-ok"), [`✅ Сохранено: ${rel}${size}`, `✅ Saved: ${rel}${size}`]);
            const v = mkEl("video", "na-st-video"); v.controls = true; v.loop = true; v.playsInline = true; v.src = r.url;
            const row = mkEl("div", "na-st-resbtns");
            const a = setT(mkEl("a", "na-st-btn"), ["▶ Открыть видео ↗", "▶ Open video ↗"]); a.href = r.url; a.target = "_blank"; a.rel = "noopener";
            a.style.cssText = "text-decoration:none;display:inline-block";
            const cp = setT(mkEl("button", "na-st-btn"), ["📋 Скопировать путь", "📋 Copy path"]); cp.type = "button";
            cp.onclick = async () => {
                const txt = rel;
                let okCopy = false;
                try { await navigator.clipboard.writeText(txt); okCopy = true; } catch (_) {}
                if (!okCopy) { try { const ta = mkEl("textarea"); ta.value = txt; ta.style.cssText = "position:fixed;left:-9999px;top:0"; document.body.append(ta); ta.select(); okCopy = document.execCommand("copy"); ta.remove(); } catch (_) {} }
                cp.textContent = okCopy ? tr(["✓ Путь скопирован", "✓ Path copied"]) : tr(["Путь: " + txt, "Path: " + txt]);
                setTimeout(() => { try { cp.textContent = tr(["📋 Скопировать путь", "📋 Copy path"]); } catch (_) {} }, 1600);
            };
            const tail = setT(mkEl("button", "na-st-btn"), ["▶ Конец сохранённого файла", "▶ Review saved ending"]);
            tail.type = "button";
            tail.onclick = () => {
                R.movie?.querySelector("video")?.pause();
                const play = () => {
                    v.loop = false;
                    v.currentTime = Math.max(0, v.duration - 4);
                    v.play().catch(() => {});
                };
                if (v.readyState >= 1) play();
                else v.addEventListener("loadedmetadata", play, {once:true});
            };
            row.append(tail, a, cp);
            if (r.file) {
                const rev = setT(mkEl("button", "na-st-btn"), ["📂 Показать в проводнике", "📂 Show in folder"]); rev.type = "button"; rev.onclick = () => stReveal(r);
                row.append(rev);
            }
            R.resultBox.append(ok, v, row);
        }
    }
}
async function stReveal(r) {
    try {
        const res = await stPost("/neron_animate/studio/reveal", { filename: r.filename, subfolder: r.subfolder || "" });
        if (ST.refs?.applyStat) {
            ST.refs.applyStat.className = "na-st-stat";
            ST.refs.applyStat.textContent = tr([`📂 Открыто в проводнике: ${res.path}`, `📂 Shown in file manager: ${res.path}`]);
        }
    } catch (e) {
        if (ST.refs?.applyStat) { ST.refs.applyStat.className = "na-st-stat err"; ST.refs.applyStat.textContent = e.message || String(e); }
    }
}
// ---------- пресеты и сайдбар стены ----------
function stApplyPreset(p) {
    const pr = { ...ST_DEFG, ...(stDeep(p.params) || {}) };
    const out = {};
    for (const k of Object.keys(ST_DEFG)) out[k] = typeof ST_DEFG[k] === "boolean" ? !!pr[k] : (Number.isFinite(+pr[k]) ? +pr[k] : ST_DEFG[k]);
    ST.state.cards = p.params?.blend != null ? stDeep(p.cards) : stIndependentCards(p.cards, out, ST.render.n);
    ST.state.params = out;
    stAfterChange(true);
}
function stRenderPresets() {
    const list = ST.refs.plist; if (!list) return;
    list.innerHTML = "";
    const items = [];
    for (const b of stBuiltinPresets()) items.push({ id: b.id, name: stPresetName(b), p: b });
    for (const name of Object.keys(ST.presets)) items.push({ id: "u:" + name, name, p: ST.presets[name], user: true });
    for (const it of items) {
        const row = mkEl("div", "na-st-pitem" + (ST.basePreset === it.id ? " on" : ""));
        const b = mkEl("button", "na-st-pbtn", it.name); b.type = "button";
        b.title = tr(["Применить пресет (карточки + глобальные)", "Apply preset (cards + globals)"]);
        b.onclick = () => { ST.basePreset = it.id; stApplyPreset(it.p); };
        row.append(b);
        if (it.user) {
            const x = mkEl("button", "na-st-px", "✕"); x.type = "button"; x.title = tr(["Удалить пресет", "Delete preset"]);
            x.onclick = () => { delete ST.presets[it.id.slice(2)]; stSavePresets(); if (ST.basePreset === it.id) ST.basePreset = ""; stRenderPresets(); };
            row.append(x);
        }
        list.append(row);
    }
}
function stChk(pair, key, hint) {
    const row = mkEl("label", "na-st-chk" + (ST.clarity ? "" : " off"));
    const inp = mkEl("input"); inp.type = "checkbox"; inp.checked = !!ST.state.params[key]; inp.disabled = !ST.clarity;
    inp.onchange = () => { ST.state.params[key] = inp.checked; stAfterChange(key === "blend"); };
    row.append(inp, setT(mkEl("span"), pair));
    if (hint) row.title = tr(hint);
    return row;
}
function stSld(pair, key, min, max, step) {
    const row = mkEl("div", "na-st-srow" + (ST.clarity ? "" : " dis"));
    const lab = setT(mkEl("label"), pair);
    const inp = mkEl("input"); inp.type = "range"; inp.min = min; inp.max = max; inp.step = step; inp.value = ST.state.params[key]; inp.disabled = !ST.clarity;
    const val = mkEl("span", "na-st-sv", (+inp.value).toFixed(2));
    inp.oninput = () => { ST.state.params[key] = +inp.value; val.textContent = (+inp.value).toFixed(2); stAfterChange(false); };
    row.append(lab, inp, val);
    return row;
}
function stBuildSide() {
    const side = mkEl("div", "na-st-side");
    // 1) сохранение
    const sbox = mkEl("div", "na-st-box");
    sbox.append(setT(mkEl("div", "na-st-h"), ["Готовый ролик", "Final video"]));
    const applyBtn = mkEl("button", "na-st-btn go"); applyBtn.type = "button";
    applyBtn.style.padding = "9px 12px"; applyBtn.onclick = stApplyAndSend;
    const stat = mkEl("div", "na-st-stat"); stat.style.marginLeft = "0"; stat.style.whiteSpace = "normal";
    const res = mkEl("div", "na-st-res");
    ST.refs.applyBtn = applyBtn; ST.refs.applyStat = stat; ST.refs.resultBox = res;
    sbox.append(stat, applyBtn, setT(mkEl("div","na-st-note"), ["Проверь «Весь ролик · после». Кнопка сохранит весь ролик через Save Video в папку output. Закрытие окна оставит черновик.", "Review Full clip · after. Save video writes the entire clip to output via Save Video. Closing keeps the draft."]), res);
    side.append(sbox);
    stRenderResult();
    // 2) пресеты
    const pbox = mkEl("div", "na-st-box");
    pbox.append(setT(mkEl("div", "na-st-h"), ["🎛 Пресеты", "🎛 Presets"]));
    const plist = mkEl("div", "na-st-plist"); ST.refs.plist = plist; pbox.append(plist);
    const prow = mkEl("div", "na-st-prow");
    const pInp = mkEl("input", "na-st-inp"); pInp.dataset.ph = JSON.stringify(["название пресета…", "preset name…"]); pInp.placeholder = tr(JSON.parse(pInp.dataset.ph));
    const pSave = setT(mkEl("button", "na-st-btn"), ["Запомнить настройки", "Remember settings"]); pSave.type = "button";
    pSave.onclick = () => {
        const n = Object.keys(ST.presets).length + 1;
        const name = (pInp.value || "").trim() || tr([`Пресет ${n}`, `Preset ${n}`]);
        ST.presets[name] = { cards: stDeep(ST.state.cards), params: { ...ST.state.params } };
        stSavePresets(); ST.basePreset = "u:" + name; pInp.value = ""; stRenderPresets();
    };
    prow.append(pInp, pSave); pbox.append(prow);
    pbox.append(setT(mkEl("div", "na-st-note"), ["Для других роликов: запомнить настройки в этом браузере. Видеофайл не создаётся.", "Reuse these settings in this browser. No video file is created."]));
    side.append(pbox);
    stRenderPresets();
    // 3) глобальные настройки Clarity
    const gbox = mkEl("div", "na-st-box");
    gbox.append(setT(mkEl("div", "na-st-h"), ["🎚 Полировка Clarity — глобально", "🎚 Clarity polish — global"]));
    if (!ST.clarity) gbox.append(setT(mkEl("div", "na-st-note"), ["Clarity не найден — глобальные настройки недоступны.", "Clarity not found — global settings are unavailable."]));
    gbox.append(stChk(["Плавно между правками", "Blend between edits"], "blend",
        ["Плавно менять каждый параметр между его правками, включая кадры между миниатюрами.", "Blend each slider independently, including frames between thumbnails."]));
    gbox.append(stChk(["Стабилизация кадра", "Frame stabilisation"], "stabilize"));
    gbox.append(stSld(["Сила стабилизации", "Stabilise strength"], "stab_strength", 0, 1, 0.01));
    gbox.append(stChk(["Антимерцание", "Anti-flicker"], "deflicker"));
    gbox.append(stSld(["Сила антимерцания", "Anti-flicker strength"], "deflick_strength", 0, 1, 0.01));
    gbox.append(stChk(["Судья по движению (RAFT)", "Motion judge (RAFT)"], "judge",
                      ["Умная стабилизация с оценкой движения — точнее на движении, но медленнее.", "Motion-aware stabilisation — better on motion, a bit slower."]));
    gbox.append(stSld(["Защита кожи", "Skin protection"], "skin_protect", 0, 1, 0.01));
    side.append(gbox);
    // 4) выгрузка кадров из RAM
    const rbox = mkEl("div", "na-st-box"); rbox.style.padding = "8px 12px";
    const rel = setT(mkEl("button", "na-st-btn ghost"), ["🧹 Выгрузить кадры из памяти", "🧹 Drop frames from RAM"]); rel.type = "button";
    if (ST.render) {
        const mb = Math.round(ST.render.n * ST.render.w * ST.render.h * 3 * 4 / 1048576);
        rel.textContent = tr([`🧹 Выгрузить кадры из памяти (~${mb} МБ)`, `🧹 Drop frames from RAM (~${mb} MB)`]);
    }
    rel.title = tr(["Кадры лежат в RAM сервера до перезапуска ComfyUI или следующего рендера (освободи их, когда студия не нужна).", "Frames stay in server RAM until ComfyUI restarts or the next render (drop them when you no longer need the studio)."]);
    rel.onclick = stRelease;
    rbox.append(rel);
    side.append(rbox);
    return side;
}
function stRequest() {
    return {token: ST.render.token, ...stGradeKeys(ST.state.cards, ST.state.params, ST.render.n), clarity: ST.clarity};
}

async function stWatchMovie(original, ending = false) {
    const node = ST.node, request = stRequest(), key = JSON.stringify(request);
    const box = ST.refs.movie;
    const old = box.querySelector("video"), time = old?.currentTime ?? node.__naTime ?? 0;
    old?.pause();
    ST.refs.resultBox?.querySelector("video")?.pause();
    const movies = node.__naMovies ??= {};
    const kind = original ? "original" : "edited";
    box.textContent = tr(["Готовлю временный просмотр со звуком…", "Preparing temporary preview with audio…"]);
    const seq = ST.movieSeq = (ST.movieSeq || 0) + 1;
    const buttons = ST.refs.movieButtons;
    buttons.forEach(b => b.disabled = true);
    try {
        const cached = movies[kind];
        const r = cached && (original || cached.key === key) ? cached :
            await stPost("/neron_animate/studio/movie", {...request, original});
        if (seq !== ST.movieSeq || ST.node !== node || !box.isConnected) return;
        if (!original && key !== JSON.stringify(stRequest())) return;
        if (!original) node.__naStale = false;
        movies[kind] = {url:r.url,key};
        buttons.forEach((b,i) => b.setAttribute("aria-pressed",String(i === (ending ? 2 : original ? 0 : 1))));
        const video = mkEl("video", "na-st-video");
        video.style.maxHeight = "65dvh";
        video.controls = true; video.loop = !ending; video.playsInline = true;
        video.onloadedmetadata = () => {
            if (ending) video.currentTime = Math.max(0, video.duration - 4);
            else if (time < video.duration) video.currentTime = time;
        };
        video.ontimeupdate = () => { if (video.isConnected) node.__naTime = video.currentTime; };
        video.onerror = () => {
            if (!video.isConnected) return;
            delete movies[kind];
            box.textContent = tr(["Просмотр недоступен. Нажми ещё раз.", "Preview unavailable. Try again."]);
        };
        video.src = api.apiURL(r.url);
        const edit = setT(mkEl("button","na-st-btn"), ["Править этот кадр", "Edit this frame"]);
        edit.type = "button";
        edit.onclick = () => {
            video.pause(); node.__naTime = video.currentTime;
            stOpenFrame(Math.min(ST.render.n - 1, Math.floor(video.currentTime * ST.render.fps)));
        };
        box.replaceChildren(setT(mkEl("strong"), ending ? ["Концовка с правками · останови на первом кадре, где меняется цвет", "Edited ending · pause where the color starts to change"] :
            original ? ["До · оригинал рендера", "Before · raw render"] :
            ["После · черновик со всеми правками", "After · draft with all edits"]), video, edit);
        video.play().catch(() => {});
    } catch (e) { if (seq === ST.movieSeq) box.textContent = e.message; }
    finally { buttons.forEach(b => b.disabled = false); }
}

async function stSendGraph(node, request) {
    const id = String(node.id);
    const {output, workflow} = await app.graphToPrompt();
    const me = output[id];
    if (me?.class_type !== "NeronAnimate") throw Error(tr(["Проверь ноду в графе", "Check the node in the graph"]));
    delete me.inputs.photo;
    delete me.inputs.video;
    me.inputs.studio_request = request;
    const down = new Set([id]);
    for (const source of down) {
        for (const [nid, n] of Object.entries(output)) {
            if (Object.values(n.inputs).some(v => Array.isArray(v) && String(v[0]) === source)) down.add(nid);
        }
    }
    down.delete(id);
    if (!down.size) throw Error(tr(["Подключи выход к Save Video", "Connect output to Save Video"]));
    const pid = crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`;
    const body = {prompt_id: pid, client_id: api.clientId ?? api.initialClientId, prompt: output,
        partial_execution_targets: [...down], extra_data: {extra_pnginfo: {workflow}}};
    return new Promise((resolve, reject) => {
        const result = {};
        const events = ["executed", "execution_success", "execution_error", "execution_interrupted"];
        const finish = err => {
            clearTimeout(timer);
            events.forEach(k => api.removeEventListener(k, listen));
            if (err) reject(err); else resolve(result);
        };
        const listen = e => {
            const d = e.detail;
            if (d?.prompt_id !== pid) return;
            if (e.type === "execution_success") return finish();
            if (e.type !== "executed") return finish(Error(d.exception_message || e.type));
            if (!down.has(String(d.node)) || !d.output) return;
            const item = d.output.images?.find(f => f.type === "output" && /\.(mp4|webm|mkv|mov)$/i.test(f.filename));
            if (item) {
                result.filename = item.filename;
                result.subfolder = item.subfolder || "";
                result.file = [item.subfolder, item.filename].filter(Boolean).join("/");
                result.url = api.apiURL("/view?" + new URLSearchParams({filename:item.filename, subfolder:item.subfolder || "", type:"output"}));
            }
            if (app.graph === node.graph) {
                app.nodeOutputs = {...app.nodeOutputs, [d.node]:d.output};
                app.graph.getNodeById(d.node)?.onExecuted?.(d.output);
            }
        };
        const timer = setTimeout(() => finish(Error(tr(["Проверь очередь ComfyUI: нет ответа", "Check ComfyUI queue: no response"]))), 900000);
        events.forEach(k => api.addEventListener(k, listen));
        api.fetchApi("/prompt", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body)})
            .then(async res => {
                const j = await res.json();
                if (!res.ok) finish(Error(j.error?.message || JSON.stringify(j.error)));
            }).catch(finish);
    });
}
async function stApplyAndSend() {
    if (ST.busyApply || !ST.render || !ST.state || ST.node.__naSending) return;
    const seq = ++ST.applySeq, node = ST.node, request = JSON.stringify(stRequest());
    ST.refs.movie?.querySelector("video")?.pause();
    stSaveNodeStateNow();
    ST.busyApply = true; ST.applyErr = ""; ST.result = null; ST.applyT0 = Date.now();
    clearInterval(ST.applyTimer);
    const tick = () => {
        const el = ST.refs?.applyStat;
        if (el && ST.busyApply) el.textContent = tr(["⏳ Сохраняю видео…", "⏳ Saving video…"]) + " " + ((Date.now() - ST.applyT0) / 1000).toFixed(1) + tr([" с", " s"]);
    };
    ST.applyTimer = setInterval(tick, 200);
    stRenderResult(); tick();
    let r = null, err = "";
    node.__naSending = true;
    try {
        r = await stSendGraph(node, request);
    } catch (e) { err = e.message || String(e); }
    finally { node.__naSending = false; }
    if (seq !== ST.applySeq) {
        const saved = node.properties?.neron_animate_studio;
        const sent = JSON.parse(request);
        if (!saved || node.__naLastRender?.token !== sent.token) return;
        const grade = stGradeKeys(saved.cards, saved.params, node.__naLastRender.n);
        if (JSON.stringify(grade) !== JSON.stringify({cards:sent.cards, params:sent.params})) return;
        if (r) { node.__naApproved = {request,result:r}; node.__naSaved?.(r); }
        else node.__naDraft?.();
        if (node === ST.node && ST.render && JSON.stringify(stRequest()) === request) {
            ST.result = r; ST.applyErr = err; stRenderResult();
        }
        return;
    }
    if (!ST.render || request !== JSON.stringify(stRequest())) {
        r = null; err = tr(["Передана предыдущая версия. Новые правки в черновике.", "Previous version sent. New edits are a draft."]);
    }
    ST.result = r; ST.applyErr = err;
    ST.busyApply = false; clearInterval(ST.applyTimer); ST.applyTimer = 0;
    stRenderResult(); stSaveNodeStateSoon();
    if (ST.result) { node.__naApproved = {request, result:r}; node.__naSaved?.(r); }
    if (ST.mode !== "wall") stRebuild();
}
async function stRelease() {
    if (!ST.render || ST.busyApply) return;
    try {
        const r = await stPost("/neron_animate/studio/release", { token: ST.render.token });
        const node = ST.node;
        ST.render = r.render && node && String(r.render.node) === String(node.id) ? r.render : null;
        if (node) node.__naRender?.(ST.render || { thumbs: [] });
        ST.preview = null; ST.frameData = null; ST.pvDirty = true; ST.pvErr = ""; ST.frAgain = ""; ST.result = null; ST.applyErr = "";
        clearTimeout(ST.frFullTimer); ST.frFullTimer = 0;
        ST.mode = "wall"; ST.waitRender = false;
        stRebuild();
    } catch (e) { ST.applyErr = e.message || String(e); stRenderResult(); }
}
// ---------- стена: каркас, вкладки, общие части ----------
function stMetaText() {
    const el = ST.refs?.meta, R = ST.render; if (!el || !R) return;
    el.textContent = tr([
        `${R.n} кадр. · ${(+R.seconds).toFixed(2)} с · ${(+R.fps || 24).toFixed(1)} fps · ${R.w}×${R.h} · ${R.has_audio ? "звук ✓" : "без звука"} · Clarity ${ST.clarity ? "✓" : "—"}`,
        `${R.n} frames · ${(+R.seconds).toFixed(2)} s · ${(+R.fps || 24).toFixed(1)} fps · ${R.w}×${R.h} · ${R.has_audio ? "audio ✓" : "no audio"} · Clarity ${ST.clarity ? "✓" : "—"}`]);
}
function stTopBar(titleEl, metaEl, backPair) {
    const top = mkEl("div", "na-st-top");
    if (backPair) { const b = setT(mkEl("button", "na-st-btn"), backPair); b.type = "button"; b.onclick = stBackToWall; top.append(b); }
    top.append(titleEl);
    if (metaEl) top.append(metaEl);
    const x = setT(mkEl("button", "na-st-btn"), ["Закрыть ✕", "Close ✕"]);
    x.type = "button"; x.style.marginLeft = "auto";
    x.title = tr(["Закрыть и оставить черновик", "Close without sending (Esc)"]); x.onclick = closeStudio;
    top.append(x);
    return top;
}
function stBuildWall() {
    const inner = mkEl("div", "na-st-in");
    const meta = mkEl("div", "na-st-meta"); ST.refs.meta = meta; stMetaText();
    inner.append(stTopBar(mkEl("div", "na-st-title", tr(["✨ Студия Neron Animate", "✨ Neron Animate Studio"])), meta));
    if (!ST.clarity) inner.append(stBanner([
        "⚠ Clarity не найден: рядом нет пакета neron-h3-full-pipeline (neron_clarity_studio). Полировка и карточки кадров недоступны — можно смотреть кадры и сохранить ролик как есть.",
        "⚠ Clarity not found: the neron-h3-full-pipeline (neron_clarity_studio) package is not installed next to Neron_Animate. Polishing and frame cards are unavailable — you can still browse frames and save the clip as is."]));
    const body = mkEl("div", "na-st-body");
    const main = mkEl("div", "na-st-main");
    const tabs = mkEl("div", "na-st-tabs");
    const tScene = setT(mkEl("button", "na-st-tab"), ["🎬 Сцена", "🎬 Scene"]); tScene.type = "button"; tScene.onclick = () => { ST.tab = "scene"; stSyncTabs(); };
    const tFrames = setT(mkEl("button", "na-st-tab"), ["🎞 Кадры", "🎞 Frames"]); tFrames.type = "button"; tFrames.onclick = () => { ST.tab = "frames"; stSyncTabs(); };
    const pvStat = mkEl("span", "na-st-stat"); ST.refs.pvStat = pvStat;
    ST.refs.tScene = tScene; ST.refs.tFrames = tFrames;
    tabs.append(tScene, tFrames, pvStat);
    const tabBody = mkEl("div", "na-st-tabbody"); ST.refs.tabBody = tabBody;
    const tools = mkEl("div", "na-st-tools");
    const movie = mkEl("div", "na-st-note"); ST.refs.movie = movie;
    if (ST.node.__naStale) movie.textContent = tr(["Есть правки. Обнови просмотр «После».","Edits pending. Refresh After."]);
    ST.refs.movieButtons = [["▶ Весь ролик · до", "▶ Full clip · before"], ["▶ Весь ролик · после", "▶ Full clip · after"], ["▶ Проверить концовку", "▶ Review ending"]].map((pair,i) => {
        const b = setT(mkEl("button","na-st-btn"), pair); b.type = "button";
        if (i === 2) b.title = tr(["Последние 4 секунды с правками. Видео остановится на последнем кадре.", "Watch the last 4 edited seconds and stop on the final frame."]);
        b.onclick = () => stWatchMovie(i === 0, i === 2); tools.append(b); return b;
    });
    tools.append(setT(mkEl("span","na-st-note"), ["Просмотр без сохранения", "Preview only"]));
    main.append(tools, movie, tabs, tabBody);
    body.append(main, stBuildSide());
    inner.append(body);
    stSyncTabs();
    return inner;
}
function stSyncTabs() {
    const R = ST.refs;
    if (R.tScene) R.tScene.classList.toggle("on", ST.tab === "scene");
    if (R.tFrames) R.tFrames.classList.toggle("on", ST.tab === "frames");
    stRenderTabBody(); stPvStat();
}
function stRenderTabBody() {
    const el = ST.refs.tabBody; if (!el) return;
    el.innerHTML = "";
    if (ST.tab === "frames") stRenderFrames(el); else stRenderScene(el);
}
function stRebuild() {
    ST.refs.resize?.disconnect();
    const ov = ST.overlay; if (!ov) return;
    const sc = ov.scrollTop;
    ov.innerHTML = ""; ST.refs = {};
    if (!ST.render) { ov.append(stBuildEmpty()); return; }
    if (ST.mode === "frame") { ov.append(stBuildFrame()); ov.scrollTop = 0; }
    else { ov.append(stBuildWall()); ov.scrollTop = ST.wallScroll || 0; }
}
function stAfterChange(struct) {
    ST.result = null; ST.applyErr = "";
    if (ST.node.__naApproved || !ST.node.__naStale) ST.node.__naDraft?.();
    ST.node.__naApproved = null;
    ST.node.__naStale = true;
    if (ST.refs.movie) ST.refs.movie.textContent = tr(["Правки изменились. Обнови просмотр «После».", "Edits changed. Refresh After."]);
    ST.refs.movieButtons?.forEach(b => b.setAttribute("aria-pressed","false"));
    stRenderResult();
    stSaveNodeStateSoon();
    ST.pvDirty = true;
    if (ST.mode === "frame") {
        if (struct && ST.overlay) stRenderCardPanel();
        stLiveColor();
        stScheduleFrame();
    } else if (ST.mode === "wall") {
        if (ST.tab === "frames" && ST.overlay) stRenderTabBody();
        stSchedulePreview(struct ? 60 : 240);
    }
    if (struct && ST.overlay && ST.mode === "wall") stRenderPresets();
}

// ---------- открыть / закрыть / назад на стену ----------
async function openStudio(node, frameIndex) {
    if (!node) return;
    ensureStudioCss(); hookStudioOnce(); ST.nodes.add(node);
    if (ST.overlay && ST.node === node) { if (frameIndex != null && ST.render) stOpenFrame(frameIndex); return; }
    if (ST.overlay) closeStudio();
    const ov = mkEl("div", "na-st"); ov.tabIndex = -1;
    ov.addEventListener("pointerdown", (e) => e.stopPropagation(), { passive: true });
    ov.addEventListener("mousedown", (e) => e.stopPropagation(), { passive: true });
    ov.addEventListener("wheel", (e) => e.stopPropagation(), { passive: true });
    ov.addEventListener("contextmenu", (e) => e.stopPropagation(), { passive: true });
    ov.addEventListener("keydown", (e) => { if (e.key !== "Escape") e.stopPropagation(); });
    document.body.append(ov);
    ST.overlay = ov; ST.node = node; ST.mode = "wall"; ST.tab = "scene"; ST.frame = 0; ST.showBefore = false; ST.split = 50;
    ST.render = null; ST.preview = null; ST.frameData = null; ST.result = null; ST.pvErr = ""; ST.frErr = ""; ST.applyErr = "";
    ST.pvDirty = true; ST.wallScroll = 0; ST.waitRender = false; ST.state = null; ST.basePreset = "";
    ST.presets = stLoadPresets();
    const loading = mkEl("div", "na-st-load"); loading.style.minHeight = "50vh";
    loading.append(mkEl("i", "na-st-spin"), setT(mkEl("span"), ["Заглядываю в память студии…", "Checking the studio memory…"]));
    ov.append(loading);
    let srv = null;
    try { srv = await stPost("/neron_animate/studio/state", {}); }
    catch (e) {
        if (ST.overlay !== ov) return;
        ov.innerHTML = "";
        const inn = mkEl("div", "na-st-in");
        inn.append(stTopBar(mkEl("div", "na-st-title", tr(["✨ Студия Neron Animate", "✨ Neron Animate Studio"]))));
        inn.append(mkEl("div", "na-st-err", e.message || String(e)));
        inn.append(stRetryRow(["↻ Повторить", "↻ Retry"], () => { closeStudio(); openStudio(node, frameIndex); }));
        ov.append(inn); return;
    }
    if (ST.overlay !== ov) return;
    stEnsureState(node, srv);
    const sr = srv.render;
    const mine = sr && String(sr.node) === String(node.id) ? sr : null;
    ST.render = mine;
    if (mine && node.__naApproved?.request === JSON.stringify(stRequest())) ST.result = node.__naApproved.result;
    if (node.__naRender) node.__naRender(mine || { thumbs: [] });
    try { ov.focus({ preventScroll: true }); } catch (_) {}
    if (frameIndex != null && ST.render) {
        ST.mode = "frame"; ST.frame = Math.max(0, Math.min(ST.render.n - 1, +frameIndex || 0));
    }
    stRebuild();
    if (ST.render && ST.mode === "wall") stRefreshPreview();
    if (ST.render && ST.mode === "frame") { stRefreshFrame(); ST.pvDirty = true; }
    if (!ST.render) setTimeout(() => { if (ST.overlay === ov && !ST.render) studioRestore(node, false); }, 0);
}
function closeStudio() {
    ST.refs.resize?.disconnect();
    const ov = ST.overlay;
    clearTimeout(ST.pvTimer); clearTimeout(ST.frTimer); clearTimeout(ST.frFullTimer); clearInterval(ST.applyTimer);
    ST.pvTimer = 0; ST.frTimer = 0; ST.frFullTimer = 0; ST.frAgain = ""; ST.applyTimer = 0;
    if (ST.state) stSaveNodeStateNow();
    ST.overlay = null; ST.node = null; ST.render = null; ST.preview = null; ST.frameData = null; ST.result = null;
    ST.busyPv = false; ST.busyFr = false; ST.busyApply = false; ST.waitRender = false; ST.mode = "wall"; ST.refs = {};
    ST.pvSeq++; ST.frSeq++; ST.applySeq++;
    if (ov) { try { ov.remove(); } catch (_) {} }
}
function stBackToWall() {
    if (!ST.overlay || ST.mode !== "frame") return;
    if (ST.render) ST.node.__naTime = ST.frame / ST.render.fps;
    ST.mode = "wall"; ST.tab = "scene"; ST.showBefore = false;
    ST.frSeq++; ST.busyFr = false; ST.frAgain = ""; clearTimeout(ST.frTimer); ST.frTimer = 0;
    clearTimeout(ST.frFullTimer); ST.frFullTimer = 0;
    const stale = ST.pvDirty || !ST.preview;
    if (stale) ST.preview = null; // иначе стена пересоздаст <img> на файлы, которые сервер уже готовится удалить
    stRebuild();
    ST.overlay.scrollTop = ST.wallScroll || 0;
    if (ST.render && stale && !ST.busyPv) stRefreshPreview();
}
function stOpenFrame(i) {
    if (!ST.render || !ST.overlay) return;
    if (ST.mode !== "frame") ST.wallScroll = ST.overlay.scrollTop || 0;
    clearTimeout(ST.pvTimer); ST.pvTimer = 0; clearTimeout(ST.frTimer); ST.frTimer = 0;
    clearTimeout(ST.frFullTimer); ST.frFullTimer = 0; ST.frAgain = "";
    ST.mode = "frame"; ST.frame = Math.max(0, Math.min(ST.render.n - 1, i | 0));
    ST.showBefore = false; ST.split = 50; ST.frameData = null; ST.frErr = ""; ST.busyFr = false;
    stRebuild();
    stRefreshFrame();
}
function stStepFrame(d) {
    if (!ST.render || ST.mode !== "frame") return;
    const n = ST.render.n; if (n <= 1) return;
    stFrameMove((ST.frame + d + n) % n);
}
function stToggleBefore() {
    if (ST.mode !== "frame") return;
    ST.showBefore = !ST.showBefore;
    stApplySplit();
}
// ---------- экран кадра: большой просмотр «до/после» со шторкой ----------
function stApplySplit() {
    const cmp = ST.refs?.cmp; if (!cmp) return;
    cmp.classList.toggle("before", !!ST.showBefore || ST.split === 0);
    cmp.style.setProperty("--p", (ST.showBefore ? 100 : ST.split).toFixed(1) + "%");
    const mode = ST.showBefore ? 0 : ST.split === 0 ? 2 : 1;
    ST.refs.compare?.forEach((b,i) => b.setAttribute("aria-pressed", String(i === mode)));
    if (ST.refs.badge) ST.refs.badge.textContent = tr([["ОРИГИНАЛ", "ДО / ПОСЛЕ", "РЕЗУЛЬТАТ"][mode], ["ORIGINAL","BEFORE / AFTER","RESULT"][mode]]);
}
function stFrameHeader() {
    const R = ST.render; if (!R) return;
    const rf = ST.refs || {};
    const fps = +R.fps || 24, fpsT = fps.toFixed(1), sec = (ST.frame / fps).toFixed(2);
    if (rf.title) rf.title.textContent = tr([`Кадр ${ST.frame + 1} / ${R.n}`, `Frame ${ST.frame + 1} / ${R.n}`]);
    if (rf.fmeta) rf.fmeta.textContent = tr([`${sec} с · ${fpsT} fps · ${R.w}×${R.h}`, `${sec} s · ${fpsT} fps · ${R.w}×${R.h}`]);
    if (rf.scrubLab) rf.scrubLab.textContent = `${ST.frame + 1} / ${R.n} · ${sec} ${tr(["с", "s"])}`;
}
function stBindCmp(cmp, viewer, main) {
    const tools = mkEl("div","na-st-tools");
    const button = (pair, fn, hint) => {
        const b = setT(mkEl("button","na-st-btn"),pair);
        b.title = tr(hint);
        b.type = "button"; b.onclick = fn; tools.append(b); return b;
    };
    let zoom = 1, x = 0, y = 0, drag = null;
    const pct = mkEl("output");
    const {w,h} = ST.render;
    const fit = () => Math.min(viewer.clientWidth / w, viewer.clientHeight / h);
    const draw = () => {
        const scale = fit() * zoom;
        const dx = Math.max(0,(w * scale - viewer.clientWidth)/2);
        const dy = Math.max(0,(h * scale - viewer.clientHeight)/2);
        x = Math.max(-dx,Math.min(dx,x)); y = Math.max(-dy,Math.min(dy,y));
        Object.assign(cmp.style,{width:`${w*scale}px`,height:`${h*scale}px`,maxWidth:"none",
            transform:`translate(${x}px,${y}px)`,cursor:zoom > 1 ? "grab" : "ew-resize"});
        pct.textContent = Math.round(scale*100) + "%";
    };
    function magnify(to, px=0, py=0) {
        const next = Math.max(Math.min(.25,1/fit()),Math.min(Math.max(12,1/fit()),to));
        x = px + (x-px)*next/zoom; y = py + (y-py)*next/zoom;
        zoom = next; draw();
    }
    button(["−","−"],()=>magnify(zoom/1.25),["Отдалить кадр","Zoom out"]); tools.append(pct);
    button(["+","+"],()=>magnify(zoom*1.25),["Приблизить кадр","Zoom in"]);
    button(["Показать целиком","Show full frame"],()=>{x=y=0; magnify(1);},
        ["Вернуть весь кадр в центр окна. Размер видео не изменится.","Center the entire frame without resizing the video."]);
    button(["Исходный размер","Actual size"],()=>magnify(1/fit()),
        ["Масштаб 100%. Если видна только часть кадра, перетащи его мышью.","View at 100%. Drag to see other parts of the frame."]);
    const hints = [
        ["Кадр до цветокоррекции. Правки сохранятся.","Show the unedited render without losing edits."],
        ["Перетащи линию: слева оригинал, справа результат.","Drag the line: original on the left, result on the right."],
        ["Показать весь кадр с правками.","Show the edited frame."]
    ];
    ST.refs.compare = [["Оригинал","Original"],["Сравнить до и после","Compare before and after"],["Результат","Result"]].map((pair,i) =>
        button(pair,()=>{ ST.showBefore=i===0; ST.split=i===2 ? 0 : 50; stApplySplit(); }, hints[i]));
    button(["⛶ На весь экран","⛶ Full screen"],async()=>{
        if (document.fullscreenElement === main) await document.exitFullscreen();
        else await main.requestFullscreen();
    },["Развернуть просмотр. Esc — выйти из полноэкранного режима.","Expand the viewer. Press Esc to exit full screen."]);
    main.append(tools);
    const ro = new ResizeObserver(draw); ro.observe(viewer); ST.refs.resize = ro;
    viewer.addEventListener("wheel",e=>{
        e.preventDefault(); e.stopPropagation();
        const r=viewer.getBoundingClientRect();
        magnify(zoom*(e.deltaY<0?1.15:1/1.15),e.clientX-r.left-r.width/2,e.clientY-r.top-r.height/2);
    },{passive:false});
    const setP = (x) => {
        const r = cmp.getBoundingClientRect(); if (!r.width) return;
        ST.split = Math.max(0, Math.min(100, ((x - r.left) / r.width) * 100));
        ST.showBefore = false; stApplySplit();
    };
    cmp.addEventListener("pointerdown", (e) => {
        if (e.button != null && e.button !== 0) return;
        const r = cmp.getBoundingClientRect();
        const divider = !ST.showBefore && ST.split > 0 && ST.split < 100;
        const pan = zoom > 1 && (!divider || Math.abs(e.clientX-r.left-r.width*ST.split/100)>20);
        if (!pan && !divider) return;
        drag = {pan, dx:e.clientX-x,dy:e.clientY-y};
        cmp.setPointerCapture(e.pointerId);
        if (!pan) setP(e.clientX);
        e.preventDefault();
    });
    cmp.addEventListener("pointermove", (e) => {
        if (!drag) return;
        if (drag.pan) {x=e.clientX-drag.dx;y=e.clientY-drag.dy;draw();}
        else setP(e.clientX);
    });
    const up = (e) => { if (!drag) return; drag = false; try { cmp.releasePointerCapture(e.pointerId); } catch (_) {} };
    cmp.addEventListener("pointerup", up); cmp.addEventListener("pointercancel", up);
    cmp.ondblclick = () => stToggleBefore();
}
function stBuildFrame() {
    const inner = mkEl("div", "na-st-in");
    const title = mkEl("div", "na-st-title"); ST.refs.title = title;
    const meta = mkEl("div", "na-st-meta"); ST.refs.fmeta = meta;
    inner.append(stTopBar(title, meta, ["← К обзору", "← Overview"]));
    const body = mkEl("div", "na-st-body");
    const main = mkEl("div", "na-st-main");
    const viewer = mkEl("div", "na-st-view");
    const cmp = mkEl("div", "na-st-cmp");
    const after = mkEl("img", "na-st-fafter"); after.alt = ""; after.draggable = false;
    const before = mkEl("img", "na-st-fbefore"); before.alt = ""; before.draggable = false;
    const line = mkEl("div", "na-st-line");
    const badge = mkEl("span", "na-st-vbadge");
    cmp.append(after, before, line, badge);
    viewer.append(cmp);
    ST.refs.cmp = cmp; ST.refs.before = before; ST.refs.after = after; ST.refs.badge = badge;
    stBindCmp(cmp,viewer,main);
    const scrubRow = mkEl("div", "na-st-scrub");
    const prev = mkEl("button", "na-st-btn sq", "◀"); prev.type = "button"; prev.title = tr(["Предыдущий кадр (←)", "Previous frame (←)"]); prev.onclick = () => stStepFrame(-1);
    const next = mkEl("button", "na-st-btn sq", "▶"); next.type = "button"; next.title = tr(["Следующий кадр (→)", "Next frame (→)"]); next.onclick = () => stStepFrame(1);
    const scrub = mkEl("input", "na-st-range"); scrub.type = "range"; scrub.min = 0; scrub.max = Math.max(0, ST.render.n - 1); scrub.step = 1; scrub.value = String(ST.frame);
    scrub.title = tr(["Перетащи, чтобы перелистнуть кадры", "Drag to scrub frames"]);
    const lab = mkEl("span", "na-st-meta"); lab.style.cssText = "flex:none;white-space:nowrap;min-width:118px;text-align:right;font-variant-numeric:tabular-nums";
    ST.refs.scrubLab = lab; ST.refs.scrub = scrub;
    scrub.oninput = () => {
        if (!ST.render) return;
        ST.frame = Math.max(0, Math.min(ST.render.n - 1, +scrub.value || 0));
        ST.frSeq++;
        ST.frameData = null;
        stFrameHeader();
        stRenderCardPanel();
        if (ST.refs.cmp) ST.refs.cmp.classList.add("busy");
        stScheduleFrame();
    };
    scrubRow.append(prev, scrub, next, lab);
    const stat = mkEl("div", "na-st-stat"); stat.style.marginLeft = "0"; stat.style.minHeight = "14px"; ST.refs.stat = stat;
    const foot = setT(mkEl("div", "na-st-foot"), ["← → — перелистывать кадры · Пробел — «до/после» · тяни шторку мышкой · Esc — назад к студии",
        "← → — step frames · Space — before/after · drag the curtain · Esc — back to the studio"]);
    main.append(viewer, scrubRow, stat, foot);
    body.append(main, stBuildFrameSide());
    inner.append(body);
    stFrameHeader();
    if (ST.frameData) stApplyFrameData(); else { cmp.classList.toggle("busy", !!ST.busyFr); stApplySplit(); }
    return inner;
}
// Estimate only the change since the displayed image. The decoded server image
// replaces this temporary filter, including when a slider returns to neutral.
function stLiveColor() {
    const { after, look } = ST.refs;
    const base = ST.frameData?.look;
    if (!after) return;
    let filter = "";
    if (base && look && ST.frameData.index === ST.frame) {
        if (look.brightness !== base.brightness) filter = `brightness(${look.brightness / base.brightness})`;
        if (look.saturation !== base.saturation && base.saturation > 0) {
            filter += ` saturate(${Math.min(4, look.saturation / base.saturation)})`;
        }
    }
    after.style.filter = filter;
}
async function stRefreshFrame(fast = false) {
    if (!ST.render || ST.mode !== "frame" || !ST.overlay) return;
    if (ST.frBusy) {
        ST.frAgain = fast ? "fast" : "full";
        return;
    }
    clearTimeout(ST.frFullTimer); ST.frFullTimer = 0;
    const seq = ++ST.frSeq;
    ST.refs.lastFrameStart = performance.now();
    ST.frBusy = true; ST.busyFr = true; ST.frErr = "";
    if (!ST.frameData) ST.refs.cmp?.classList.add("busy");
    const want = ST.frame;
    const look = { ...ST.refs.look };
    const polish = ST.state.params.stabilize || ST.state.params.deflicker;
    let r = null, err = "";
    try {
        r = await stPost("/neron_animate/studio/frame", { ...stRequest(), i: want, fast: !!fast });
        if (seq === ST.frSeq && r.index === ST.frame) {
            // The server removes the previous JPEGs on the next request.
            await Promise.all([r.before, r.after].map(src => {
                const image = new Image();
                image.src = src;
                return image.decode();
            }));
            r.look = look;
            r.fast = !!r.fast && polish;
        }
    } catch (e) { r = null; err = e.message || String(e); }
    ST.frBusy = false;
    const alive = seq === ST.frSeq && ST.mode === "frame" && !!ST.overlay;
    if (alive) {
        if (err && !ST.frAgain && !ST.frTimer) {
            ST.busyFr = false;
            if (ST.refs.after) ST.refs.after.style.filter = "";
            if (ST.refs.cmp) ST.refs.cmp.classList.remove("busy");
            if (ST.refs.stat) { ST.refs.stat.className = "na-st-stat err"; ST.refs.stat.textContent = err; }
            return;
        }
        if (r && r.index === ST.frame && (fast || (!ST.frAgain && !ST.frTimer))) {
            ST.frameData = r;
            stApplyFrameData();
        }
    }
    const again = ST.frAgain; ST.frAgain = "";
    if (again && ST.render && ST.mode === "frame" && ST.overlay) {
        if (again === "fast") stScheduleFrame();
        else stRefreshFrame(false);
        return;
    }
    if (alive) {
        ST.busyFr = false;
        if (ST.refs.cmp) ST.refs.cmp.classList.remove("busy");
        // быстрый кадр показан сразу; через мгновение досчитаем полное качество (stabilize/deflicker/RAFT)
        if (fast && r?.fast && !ST.frTimer) stScheduleFrameFull(260);
    } else if (!ST.overlay || ST.mode !== "frame") {
        ST.busyFr = false;
    }
}
function stApplyFrameData() {
    const r = ST.frameData, R = ST.refs || {};
    if (!r || ST.mode !== "frame") return;
    if (R.before && r.before && R.before.getAttribute("src") !== r.before) R.before.src = r.before;
    if (R.after && r.after && R.after.getAttribute("src") !== r.after) R.after.src = r.after;
    stLiveColor();
    stApplySplit(); stFrameHeader();
    if (R.stat) {
        R.stat.className = "na-st-stat";
        R.stat.textContent = r.fast
            ? tr([`⚡ ${r.ms} мс · кадр ${r.index + 1} (быстрый просмотр, полировка досчитывается)`, `⚡ ${r.ms} ms · frame ${r.index + 1} (quick look, polish finishing)`])
            : tr([`обновлено за ${r.ms} мс · кадр ${r.index + 1}`, `updated in ${r.ms} ms · frame ${r.index + 1}`]);
    }
    if (R.cmp) R.cmp.classList.remove("busy");
}
function stScheduleFrame() {
    clearTimeout(ST.frFullTimer); ST.frFullTimer = 0;
    if (ST.frBusy) { ST.frAgain = "fast"; return; }
    if (ST.frTimer) return;
    // Limit request starts without postponing the next update on every input.
    const delay = 32 - (performance.now() - (ST.refs.lastFrameStart ?? -Infinity));
    if (delay <= 0) stRefreshFrame(true);
    else ST.frTimer = setTimeout(() => { ST.frTimer = 0; stRefreshFrame(true); }, delay);
}
function stScheduleFrameFull(delay) {
    clearTimeout(ST.frFullTimer);
    ST.frFullTimer = setTimeout(() => { ST.frFullTimer = 0; if (ST.mode === "frame" && ST.render) stRefreshFrame(false); }, delay);
}
function stFrameMove(i) {
    if (!ST.render) return;
    const n = ST.render.n;
    ST.frame = Math.max(0, Math.min(n - 1, i | 0));
    ST.frameData = null; ST.frErr = ""; ST.busyFr = false;
    ST.frSeq++; ST.frAgain = ""; clearTimeout(ST.frTimer); ST.frTimer = 0;
    clearTimeout(ST.frFullTimer); ST.frFullTimer = 0;
    if (ST.refs.scrub) ST.refs.scrub.value = String(ST.frame);
    stFrameHeader();
    stRenderCardPanel();
    stRefreshFrame();
}
// ---------- экран кадра: карточки настроек (как в Clarity, «с кадра N и дальше») ----------
function stBuildFrameSide() {
    const side = mkEl("div", "na-st-side");
    const box = mkEl("div", "na-st-box na-st-cards"); box.style.gap = "8px";
    ST.refs.cardsBox = box;
    side.append(box);
    stRenderCardPanel();
    return side;
}
function stRenderCardPanel() {
    const box = ST.refs?.cardsBox; if (!box) return;
    box.innerHTML = "";
    const R = ST.render; if (!R || !ST.state) return;
    if (!ST.clarity) {
        box.append(setT(mkEl("div", "na-st-h"), ["🎴 Карточки кадров", "🎴 Frame cards"]));
        box.append(setT(mkEl("div", "na-st-note"), [
            "Clarity не установлен (нет пакета neron-h3-full-pipeline) — карточки и полировка недоступны. Можно листать кадры и сохранить ролик как есть.",
            "Clarity is not installed (no neron-h3-full-pipeline package) — frame cards and polishing are unavailable. You can still browse frames and save the clip as is."]));
        return;
    }
    const cards = ST.state.cards;
    const frame = ST.frame;
    const rows = stRows(cards);
    const gov = stGov(frame, rows);
    let card = cards[gov]?.f === frame ? cards[gov] : null;
    const blend = ST.state.params.blend;
    const grade = stGradeKeys(cards, ST.state.params, R.n);
    const eff = stLookAt(frame, stRows(grade.cards), grade.params.smooth);
    ST.refs.look = eff;
    const jump = mkEl("label", "na-st-jump");
    const number = mkEl("input", "na-st-inp");
    number.type = "number"; number.min = 1; number.max = R.n; number.step = 1;
    number.value = String(frame + 1);
    number.title = tr(["Введи номер кадра и нажми Enter", "Enter a frame number and press Enter"]);
    number.onchange = () => {
        const target = +number.value;
        if (!Number.isInteger(target) || target < 1 || target > R.n) number.value = String(frame + 1);
        else if (target !== frame + 1) stFrameMove(target - 1);
    };
    number.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); number.blur(); } };
    jump.append(tr(["Кадр", "Frame"]), number, tr([`из ${R.n}`, `of ${R.n}`]));
    box.append(jump, stChk(["Плавно между правками", "Blend between edits"], "blend",
        ["Для всего ролика. Каждый ползунок меняется независимо.", "Applies to the whole clip, independently for each slider."]),
        setT(mkEl("div", "na-st-note"), blend ? [
        "Задай значение на двух кадрах. Все кадры между ними изменятся плавно. ◇ закрепляет текущее значение без движения ползунка.",
        "Set a value on two frames to blend every frame in between. ◇ pins the current value without moving the slider."] : [
        "Выбери кадр и двигай ползунок. Значение действует с этого кадра и дальше, пока ты снова не изменишь этот же ползунок.",
        "Pick a frame and move a slider. Its value applies from this frame forward until the next change to that slider."]));
    const chips = mkEl("div", "na-st-chips");
    chips.style.maxHeight = "78px"; chips.style.overflowY = "auto";
    const status = mkEl("div", "na-st-note"); status.style.color = "#ffd693";
    const clear = setT(mkEl("button", "na-st-btn"), ["Убрать правки этого кадра", "Remove edits made here"]);
    clear.type = "button";
    clear.title = tr(["Убрать настройки только этой точки и пересчитать переходы.", "Remove this edit point and recalculate transitions."]);
    box.append(chips, status);
    function point(c) {
        const b = mkEl("button", "na-st-chip" + (c === card ? " on gov" : ""), `#${c.f + 1}`);
        b.type = "button";
        b.onclick = () => stFrameMove(c.f);
        b.onmouseenter = () => {
            b.title = ST_PKEYS.filter(([key]) => key in c.p).map(([key, pair]) => `${tr(pair)}: ${c.p[key].toFixed(2)}`).join(" · ") || tr(["Начало видео", "Start of video"]);
        };
        return b;
    }
    function revert(key) {
        if (!card || frame !== ST.frame || cards !== ST.state.cards) return;
        if (key) delete card.p[key]; else card.p = {};
        if (frame && !Object.keys(card.p).length) cards.splice(cards.indexOf(card), 1);
        stAfterChange(true);
    }
    clear.onclick = () => revert();
    for (const c of cards) if (c.f < R.n) chips.append(point(c));
    clear.disabled = !card || !Object.keys(card.p).length;
    const lastFrame = frame === R.n - 1;
    const singleFrame = tr([`Только кадр ${frame + 1} (${Math.round(1000 / R.fps)} мс). Чтобы изменить концовку, перейди назад к началу изменения цвета.`,
        `Only frame ${frame + 1} (${Math.round(1000 / R.fps)} ms). Step back to where the color shift starts to edit the ending.`]);
    status.textContent = blend ? tr(["Пример: задай яркость на кадрах 1 и 21. На кадре 11 будет среднее значение.", "Set brightness on frames 1 and 21. Frame 11 will have the midpoint value."]) :
        lastFrame ? singleFrame : tr([`Правки с кадра ${frame + 1}. Предыдущие кадры сохранят свой вид.`, `Editing from frame ${frame + 1}. Earlier frames stay unchanged.`]);
    const tips = {
        brightness: ["Осветлить или затемнить кадр.", "Lighten or darken the frame."],
        saturation: ["Изменить насыщенность цвета. На нуле кадр чёрно-белый.", "Adjust color intensity. Zero gives a monochrome frame."],
        highlights: ["Изменить самые светлые участки кадра.", "Adjust the brightest areas."],
        skin: ["Смягчить текстуру кожи.", "Soften skin texture."],
        sharpen: ["Сделать изображение чётче.", "Sharpen the image."],
        contrast: ["Усилить разницу между светлыми и тёмными участками.", "Increase the difference between lights and shadows."],
        details: ["Подчеркнуть мелкие детали и текстуру.", "Emphasize fine textures."],
        edge: ["Выделить контуры предметов.", "Enhance outlines."]
    };
    for (const [key, pair, min, max, step] of ST_PKEYS) {
        const row = mkEl("div", "na-st-srow");
        const lab = setT(mkEl("label"), pair); lab.title = tr(tips[key]);
        const inp = mkEl("input"); inp.type = "range"; inp.min = min; inp.max = max; inp.step = step;
        inp.value = String(eff[key]); inp.setAttribute("aria-label", tr(pair));
        const v = mkEl("span", "na-st-sv", eff[key].toFixed(2));
        const undo = mkEl("button", "na-st-revert", "↶");
        undo.type = "button";
        function updateButton() {
            const pinned = card?.p[key] != null;
            undo.disabled = !blend && !pinned;
            undo.textContent = pinned || !blend ? "↶" : "◇";
            undo.title = pinned ? tr([`Убрать правку «${pair[0]}» на этом кадре`, `Remove ${pair[1]} at this frame`]) :
                tr([`Закрепить «${pair[0]}» на этом кадре`, `Pin ${pair[1]} at this frame`]);
            undo.setAttribute("aria-label", undo.title);
        }
        updateButton();
        undo.onclick = () => card?.p[key] != null ? revert(key) : setValue(eff[key]);
        const prev = cards.findLast(c => c.f < frame && c.p[key] != null);
        const next = cards.find(c => c.f > frame && c.f < R.n && c.p[key] != null);
        const last = Math.min(next?.f ?? R.n, R.n);
        const path = [prev?.f, frame, next?.f].filter(f => f != null).map(f => f + 1).join(" → ");
        const scope = blend && (prev || next) ? tr([`${pair[0]}: плавно ${path}`, `${pair[1]}: blend ${path}`]) :
            lastFrame ? singleFrame : tr([`${pair[0]}: с кадра ${frame + 1} по ${last} (${stSec(last - frame, R.fps)} с)`, `${pair[1]}: frames ${frame + 1} through ${last} (${stSec(last - frame, R.fps)} s)`]);
        inp.title = `${lab.title} ${scope}`;
        inp.oninput = () => setValue(+inp.value);
        function setValue(value) {
            if (frame !== ST.frame || cards !== ST.state.cards) return;
            if (!card) {
                card = { f: frame, p: {} };
                cards.splice(gov + 1, 0, card);
                chips.insertBefore(point(card), chips.children[gov + 1] || null);
            }
            card.p[key] = value;
            eff[key] = card.p[key];
            v.textContent = card.p[key].toFixed(2);
            updateButton();
            status.textContent = scope;
            clear.disabled = false;
            if (ST.showBefore || ST.split === 100) {
                ST.showBefore = false; ST.split = 0; stApplySplit();
            }
            stAfterChange(false);
        }
        row.append(lab, inp, v, undo);
        box.append(row);
    }
    box.append(clear, setT(mkEl("div", "na-st-note"), [
        "Например, яркость с кадра 1 останется на всём видео. Добавь резкость на кадре 6 — она появится с шестого. ↶ убирает правку одного ползунка. «К обзору» → «Сохранить видео».",
        "Brightness set on frame 1 stays throughout. Sharpen on frame 6 to add sharpness from there. ↶ removes one slider edit. Overview → Save video."]));
}
// ---------- пустое состояние / запуск рендера из студии ----------
function stBuildEmpty() {
    const inner = mkEl("div", "na-st-in");
    const title = mkEl("div", "na-st-title", tr(["✨ Студия Neron Animate", "✨ Neron Animate Studio"]));
    inner.append(stTopBar(title));
    const box = mkEl("div", "na-st-empty");
    box.append(setT(mkEl("div", "na-st-empty-h"), ["В памяти пока нет готового ролика", "No finished clip in memory yet"]));
    box.append(setT(mkEl("div", "na-st-note"), [
        "Студия работает с последним рендером этой ноды. Сгенерируй ролик — кадры останутся в RAM, и здесь появятся превью «до/после», карточки кадров и «Сохранить видео» без повторного запуска Wan Animate 2. Кадры живут до перезапуска ComfyUI или следующего рендера.",
        "The studio works with this node's latest render. Generate a clip — its frames stay in RAM and you'll get before/after previews, frame cards and Save video without re-running Wan Animate 2. Frames live until ComfyUI restarts or the next render."]));
    if (ST.waitRender === true) {
        const w = mkEl("div", "na-st-wait");
        w.append(mkEl("i", "na-st-spin"), setT(mkEl("span"), [
            "Идёт генерация… ролик подхватится сам, как только будет готов. Можно закрыть студию — лента кадров появится в ноде.",
            "Generating… the clip will be picked up automatically once ready. You can close the studio — the frame strip will appear in the node."]));
        box.append(w);
    } else if (ST.waitRender === "err") {
        box.append(setT(mkEl("div", "na-st-err"), [
            "Не удалось поставить ролик в очередь из студии. Нажми ▶ Run в ComfyUI, затем «↻ Проверить».",
            "Could not queue the clip from the studio. Press ▶ Run in ComfyUI, then “↻ Check”."]));
    }
    const row = mkEl("div", "na-st-erow");
    const gen = setT(mkEl("button", "na-st-btn go"), ["▶ Сгенерировать ролик", "▶ Generate clip"]); gen.type = "button"; gen.disabled = ST.waitRender === true; gen.onclick = stStartGenerate;
    const chk = setT(mkEl("button", "na-st-btn"), ["↻ Проверить", "↻ Check"]); chk.type = "button";
    chk.onclick = async () => { chk.disabled = true; await studioRestore(ST.node, true); chk.disabled = false; };
    const x = setT(mkEl("button", "na-st-btn"), ["✕ Закрыть", "✕ Close"]); x.type = "button"; x.onclick = closeStudio;
    row.append(gen, chk, x);
    box.append(row);
    inner.append(box);
    return inner;
}
function stStartGenerate() {
    try {
        if (typeof app.queuePrompt !== "function") throw new Error("queuePrompt is unavailable");
        const p = app.queuePrompt(0, 1);
        if (p && p.catch) p.catch((e) => { console.warn("[Neron Animate Studio] queuePrompt:", e); ST.waitRender = "err"; if (ST.mode === "wall" && !ST.render) stRebuild(); });
        ST.waitRender = true;
    } catch (e) { console.warn("[Neron Animate Studio] queuePrompt:", e); ST.waitRender = "err"; }
    if (ST.mode === "wall" && !ST.render) stRebuild();
}

// ---------- события: новый рендер, восстановление ленты, язык, клавиши ----------
function studioOnRender(meta) {
    if (!ST.overlay || !ST.node || !meta || !ST.state) return;
    if (String(meta.node) !== String(ST.node.id)) return;
    clearTimeout(ST.pvTimer); ST.pvTimer = 0; clearTimeout(ST.frTimer); ST.frTimer = 0;
    clearTimeout(ST.frFullTimer); ST.frFullTimer = 0; ST.frAgain = "";
    ST.render = meta; ST.waitRender = false;
    ST.preview = null; ST.pvDirty = true; ST.frameData = null; ST.result = null; ST.applyErr = ""; ST.pvErr = ""; ST.frErr = "";
    ST.wallScroll = 0; ST.busyPv = false; ST.busyFr = false; ST.pvSeq++; ST.frSeq++;
    if (ST.frame >= meta.n) ST.frame = 0;
    ST.mode = "wall"; ST.tab = "scene";
    stRebuild();
    stRefreshPreview();
}
async function studioRestore(node, force) {
    if (!node) return;
    try {
        const srv = await stPost("/neron_animate/studio/state", {});
        if (!srv || !srv.ok) return;
        if (ST.node === node) ST.srv = srv;
        const sr = srv.render;
        const mine = sr && String(sr.node) === String(node.id) ? sr : null;
        if (mine) {
            node.__naRender?.(mine);
            if (ST.overlay && ST.node === node && ST.render?.token !== mine.token) studioOnRender(mine);
        } else if (node.__naLastRender && node.__naLastRender.token) {
            node.__naRender?.({ thumbs: [] });
        }
        if (force && ST.overlay && ST.node === node && !mine && ST.waitRender) { ST.waitRender = false; stRebuild(); }
    } catch (_) {}
}
function studioApplyLang() {
    if (!ST.overlay) return;
    try { stSaveNodeStateNow(); } catch (_) {}
    stRebuild();
    if (ST.render && ST.mode === "wall" && ST.preview && !ST.busyPv) stRenderTabBody();
    stPvStat();
}
function stGlobalKey(e) {
    if (!ST.overlay) return;
    const k = e.key, t = e.target;
    const textField = !!(t && t.matches && t.matches("input:not([type=range]),textarea,select,[contenteditable='true']"));
    if (k === "Escape") {
        if (document.fullscreenElement) return;
        e.preventDefault(); e.stopPropagation();
        if (textField) { try { t.blur(); } catch (_) {} return; }
        if (ST.mode === "frame") stBackToWall(); else closeStudio();
        return;
    }
    if (textField || t?.matches?.("input[type=range]")) return;
    if (!ST.render || ST.mode !== "frame") return;
    if (k === "ArrowLeft") { e.preventDefault(); e.stopPropagation(); stStepFrame(-1); }
    else if (k === "ArrowRight") { e.preventDefault(); e.stopPropagation(); stStepFrame(1); }
    else if (k === " " || k === "Spacebar" || e.code === "Space") { e.preventDefault(); e.stopPropagation(); stToggleBefore(); }
}
function hookStudioOnce() {
    if (ST.hooked) return;
    ST.hooked = true;
    try { ensureStudioCss(); } catch (_) {}
    try { window.addEventListener("keydown", stGlobalKey, true); } catch (_) {}
    window.addEventListener("neron-animate-lang", () => { try { studioApplyLang(); } catch (e) { console.warn("[Neron Animate Studio]", e); } });
    try {
        api.addEventListener("execution_error", () => {
            if (ST.overlay && ST.node && !ST.render && ST.waitRender) {
                ST.waitRender = false;
                if (ST.mode === "wall") stRebuild();
            }
        });
    } catch (_) {}
    try {
        api.addEventListener("neron_animate.render", (e) => {
            const meta = e.detail || {};
            for (const n of ST.nodes) {
                try {
                    if (String(n.id) === String(meta.node)) n.__naRender?.(meta);
                    else if (n.__naLastRender && n.__naLastRender.token) n.__naRender?.({ thumbs: [] });
                } catch (_) {}
            }
            if (ST.overlay && ST.node) {
                if (String(ST.node.id) === String(meta.node)) {
                    try { studioOnRender(meta); } catch (err) { console.warn("[Neron Animate Studio]", err); }
                } else if (ST.render) {
                    // сервер хранит только последний рендер — кадры другой ноды вытеснены
                    ST.render = null; ST.preview = null; ST.frameData = null; ST.result = null; ST.mode = "wall"; ST.tab = "scene";
                    ST.busyPv = false; ST.busyFr = false; ST.pvSeq++; ST.frSeq++;
                    try { stRebuild(); } catch (_) {}
                }
            }
        });
    } catch (_) {}
}

app.registerExtension({
    name: "Neron.Animate",
    async beforeRegisterNodeDef(nodeType, nodeData) {
        if (nodeData.name !== NODE) return;
        const specs = {};
        for (const grp of ["required", "optional"])
            for (const [k, s] of Object.entries(nodeData.input?.[grp] || {})) {
                if (Array.isArray(s) && s[1] && typeof s[1] === "object") {
                    specs[k] = Object.assign({}, s[1]);
                    if (Array.isArray(s[0])) {
                        specs[k].options = s[0];
                        if (!("default" in specs[k])) specs[k].default = s[0][0];
                    }
                } else {
                    specs[k] = {};
                }
            }
        const origCreated = nodeType.prototype.onNodeCreated;
        nodeType.prototype.onNodeCreated = function () {
            const r = origCreated?.apply(this, arguments);
            const node = this;
            node.color = "#4a3418"; node.bgcolor = "#241a0c"; node.resizable = true;
            hookClock(); hookDownload(); DL.nodes.add(node); CLOCK.nodes.add(node);
            try { ST.nodes.add(node); hookStudioOnce(); } catch (_) {}
            try { mountPanel(node, specs); } catch (e) { console.error("[Neron Animate UI]", e); }
            const origRem = node.onRemoved;
            node.onRemoved = function () {
                DL.nodes.delete(this); CLOCK.nodes.delete(this);
                try { ST.nodes.delete(this); if (ST.node === this) closeStudio(); } catch (_) {}
                window.removeEventListener("neron-animate-lang", this.__naApplyLang);
                return origRem?.apply(this, arguments);
            };
            const origCfg = node.onConfigure;
            node.onConfigure = function () { const rr = origCfg?.apply(this, arguments); setTimeout(() => { this.__naSync?.(); this.__naApplyLang?.(); this.__naFit?.(true); this.__naRestore?.(); }, 60); return rr; };
            const origCC = node.onConnectionsChange;
            node.onConnectionsChange = function () { const rr = origCC?.apply(this, arguments); setTimeout(() => this.__naSync?.(), 30); return rr; };
            fetchStatus().then((s) => {
                if (s && !s.all_present && !DL.autoShown) {
                    DL.autoShown = true;
                    openModelsDialog(packOfQuality(wget(node, "quality")?.value), true);
                }
            });
            return r;
        };
        const origConfigure = nodeType.prototype.onConfigure;
        nodeType.prototype.onConfigure = function () {
            const r = origConfigure?.apply(this, arguments);
            setTimeout(() => { this.__naSync?.(); this.__naApplyLang?.(); this.__naFit?.(true); this.__naRestore?.(); }, 80);
            return r;
        };
    },
});
