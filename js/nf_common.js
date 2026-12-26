// Shared helpers for the two Neron Clarity blocks (frames + main). All UI is DOM inside one widget per node.
const LS = "neron_cs_lang";
export const getLang = () => (localStorage.getItem(LS) === "en" ? "en" : "zh");  // Shanggu: 默认中文
export const setLang = (l) => { localStorage.setItem(LS, l); window.dispatchEvent(new Event("neron-cs-lang")); };
// text may be "ru / en" or an array [ru, en]
export const tr = (s) => {
  if (getLang() === "zh" && window.NeronZH) return window.NeronZH.translate(s);
  const [ru, en] = Array.isArray(s) ? s : String(s).split(" / ");
  return getLang() === "en" ? (en ?? ru) : ru;
};

export function ensureCss() {
  if (document.getElementById("neron-cs-css")) return;
  const st = document.createElement("style");
  st.id = "neron-cs-css";
  st.textContent = `
.nf-root{box-sizing:border-box;width:100%;height:100%;display:flex;flex-direction:column;gap:6px;color:#dde;font:12px sans-serif;overflow:hidden}
.nf-root *{box-sizing:border-box}
.nf-btn{width:100%;padding:7px 8px;border:1px solid #555;border-radius:6px;background:#2b2d33;color:#eee;cursor:pointer;font:600 12px sans-serif}
.nf-btn:hover{background:#3a3d46}
.nf-btn.main{background:#2d6a4f;border-color:#40916c}
.nf-btn.main:hover{background:#40916c}
.nf-btn.warn{background:#7a3b2e;border-color:#a5523f}
.nf-lang{font-size:13px;padding:9px 8px;background:#26364f;border-color:#3d5a85;letter-spacing:.3px}
.nf-sec{padding:4px 8px;border-radius:4px;font:700 11px sans-serif;letter-spacing:.8px;color:#fff;background:#3b4a63;flex:none}
.nf-row{display:flex;align-items:center;gap:8px;min-height:22px;flex:none}
.nf-row label{flex:0 0 38%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#bbc}
.nf-row input[type=range]{flex:1;min-width:0;accent-color:#f0a030}
.nf-row .v{flex:0 0 44px;text-align:right;color:#fff;font-variant-numeric:tabular-nums}
.nf-row select{flex:1;min-width:0;background:#1f2127;color:#eee;border:1px solid #555;border-radius:4px;padding:3px}
.nf-row.off label,.nf-row.off .v{color:#778}
.nf-row.touched label{color:#f0b050}
.nf-scroll{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:6px;padding-right:2px}
.nf-btns{display:flex;gap:6px;flex:none}
.nf-modal{position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:99999;display:flex;align-items:center;justify-content:center}
.nf-modal .box{background:#1b1d23;color:#dde;border:1px solid #555;border-radius:8px;max-width:620px;max-height:80vh;overflow:auto;padding:16px 20px;font:13px/1.5 sans-serif;white-space:pre-wrap}
`;
  document.head.appendChild(st);
}

export function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

export function button(labelPair, onClick, cls = "") {
  const b = el("button", "nf-btn " + cls);
  b.type = "button";
  b.dataset.t = JSON.stringify(labelPair);
  b.textContent = tr(labelPair);
  b.onclick = onClick;
  return b;
}

export function relabel(root) {
  root.querySelectorAll("[data-t]").forEach((n) => { n.textContent = tr(JSON.parse(n.dataset.t)); });
}

export function langBar() {
  const b = button(["🌐  ● 中文    ○ English", "🌐  ○ 中文    ● English"], () => setLang(getLang() === "zh" ? "en" : "zh"), "nf-lang");
  return b;
}

export function section(pair, color) {
  const s = el("div", "nf-sec");
  s.dataset.t = JSON.stringify(pair);
  s.textContent = tr(pair);
  if (color) s.style.background = color;
  return s;
}

// A labelled range slider. get/set are used by the caller; returns {row, set(value, touched)}.
export function slider(labelPair, min, max, step, onInput, onReset) {
  const row = el("div", "nf-row");
  const lab = el("label"); lab.dataset.t = JSON.stringify(labelPair); lab.textContent = tr(labelPair);
  const r = el("input"); r.type = "range"; r.min = min; r.max = max; r.step = step;
  const v = el("span", "v");
  const dec = String(step).includes(".") ? String(step).split(".")[1].length : 0;
  r.oninput = () => { v.textContent = (+r.value).toFixed(dec); onInput(+r.value); };
  if (onReset) r.ondblclick = () => onReset();
  row.append(lab, r, v);
  return {
    row,
    set(val, touched) {
      r.value = val; v.textContent = (+val).toFixed(dec);
      row.classList.toggle("touched", !!touched);
    },
  };
}

export function toggle(labelPair, onChange) {
  const row = el("div", "nf-row");
  const lab = el("label"); lab.dataset.t = JSON.stringify(labelPair); lab.textContent = tr(labelPair);
  const c = el("input"); c.type = "checkbox"; c.onchange = () => onChange(c.checked);
  row.append(lab, c);
  return { row, set(v) { c.checked = !!v; } };
}

export function select(labelPair, options, onChange) {
  const row = el("div", "nf-row");
  const lab = el("label"); lab.dataset.t = JSON.stringify(labelPair); lab.textContent = tr(labelPair);
  const s = el("select");
  options.forEach((o) => { const op = el("option"); op.value = o; op.dataset.t = JSON.stringify(o); op.textContent = tr(o); s.appendChild(op); });
  s.onchange = () => onChange(s.value);
  row.append(lab, s);
  return { row, set(v) { s.value = v; } };
}

export function showHelp(textRu, textEn) {
  const m = el("div", "nf-modal");
  const box = el("div", "box");
  box.textContent = getLang() === "en" ? textEn : (window.NeronZH ? translate(textRu) : textRu);
  const close = button(["Закрыть", "Close"], () => m.remove());
  close.style.marginTop = "12px";
  box.appendChild(close);
  m.onclick = (e) => { if (e.target === m) m.remove(); };
  m.appendChild(box);
  document.body.appendChild(m);
}

// Hide a real widget (it stays the saved source of truth).
export function hideWidget(w) {
  if (!w) return;
  w.type = "hidden"; w.hidden = true; w.computeSize = () => [0, -4];
  for (const e of [w.inputEl, w.element]) if (e && e.style) e.style.display = "none";
}

export const wget = (node, name) => node.widgets.find((w) => w.name === name);
export function wset(node, name, value) {
  const w = wget(node, name);
  if (!w) return;
  w.value = value;
  if (w.callback) try { w.callback(value); } catch (e) { /* ignore */ }
  node.graph?.setDirtyCanvas?.(true, true);
}
