// Helpers for the Neron AutoPrompter block. Same look and the same language switch as the Neron Clarity blocks
// (shared localStorage key), but no dependency on that pack.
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
  if (!document.getElementById("neron-cs-css")) {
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
  if (!document.getElementById("neron-ap-css")) {
    const st = document.createElement("style");
    st.id = "neron-ap-css";
    st.textContent = `
.nf-row input[type=number]{flex:1;min-width:0;background:#1f2127;color:#eee;border:1px solid #555;border-radius:4px;padding:3px}
.nf-row input[type=text]{flex:1;min-width:0;background:#1f2127;color:#eee;border:1px solid #555;border-radius:4px;padding:4px}
.nf-row.col{flex-direction:column;align-items:stretch;gap:3px}
.nf-row.col label{flex:none}
.nf-row textarea{width:100%;min-height:54px;resize:vertical;background:#1f2127;color:#eee;border:1px solid #555;border-radius:4px;padding:4px;font:12px sans-serif}
.ap-stat{display:flex;gap:8px;align-items:center;min-height:20px;flex:none;color:#cfd3dc}
.ap-stat .ic{flex:0 0 18px;text-align:center}
.ap-stat .tx{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ap-stat .sz{color:#8a90a0;flex:none}
.ap-bar{height:8px;border-radius:4px;background:#23262d;overflow:hidden;flex:none}
.ap-bar>div{height:100%;width:0;background:#f0a030;transition:width .4s}
.ap-note{color:#9aa0b0;font-size:11px;flex:none;white-space:normal}
.ap-err{color:#ff8f7a;font-size:11px;flex:none;white-space:normal}
.nf-root.ap .nf-scroll{flex:0 1 auto}
.nf-btn.small{width:auto;flex:1;padding:6px 6px;font-weight:500}
.nf-btn:disabled{opacity:.5;cursor:default}
`;
    document.head.appendChild(st);
  }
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
  return button(["🌐  ● 中文    ○ English", "🌐  ○ 中文    ● English"], () => setLang(getLang() === "zh" ? "en" : "zh"), "nf-lang");
}

export function section(pair, color) {
  const s = el("div", "nf-sec");
  s.dataset.t = JSON.stringify(pair);
  s.textContent = tr(pair);
  if (color) s.style.background = color;
  return s;
}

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

export function number(labelPair, min, max, step, onChange) {
  const row = el("div", "nf-row");
  const lab = el("label"); lab.dataset.t = JSON.stringify(labelPair); lab.textContent = tr(labelPair);
  const n = el("input"); n.type = "number"; n.min = min; n.max = max; n.step = step;
  n.onchange = () => { let v = +n.value; if (isNaN(v)) v = +min; v = Math.min(+max, Math.max(+min, v)); n.value = v; onChange(v); };
  row.append(lab, n);
  return { row, set(v, touched) { n.value = v; row.classList.toggle("touched", !!touched); } };
}

// options: array of raw values; labels: optional map raw -> label ("ru / en"); raw values are what gets saved
export function select(labelPair, options, onChange, labels) {
  const row = el("div", "nf-row");
  const lab = el("label"); lab.dataset.t = JSON.stringify(labelPair); lab.textContent = tr(labelPair);
  const s = el("select");
  const fill = (opts) => {
    s.textContent = "";
    opts.forEach((o) => {
      const op = el("option"); op.value = o;
      const text = (labels && labels[o]) || o;
      op.dataset.t = JSON.stringify(text); op.textContent = tr(text);
      s.appendChild(op);
    });
  };
  fill(options);
  s.onchange = () => onChange(s.value);
  row.append(lab, s);
  return {
    row,
    fill,
    set(v, touched) {
      if (![...s.options].some((o) => o.value === v)) { const op = el("option"); op.value = v; op.textContent = v; s.appendChild(op); }
      s.value = v;
      row.classList.toggle("touched", !!touched);
    },
  };
}

export function text(labelPair, onChange, multiline = false, placeholderPair = "") {
  const row = el("div", "nf-row col");
  const lab = el("label"); lab.dataset.t = JSON.stringify(labelPair); lab.textContent = tr(labelPair);
  const t = multiline ? el("textarea") : el("input");
  if (!multiline) t.type = "text";
  if (placeholderPair) t.placeholder = tr(placeholderPair);
  t.oninput = () => onChange(t.value);
  ["keydown", "keyup", "keypress"].forEach((ev) => t.addEventListener(ev, (e) => e.stopPropagation()));
  row.append(lab, t);
  return { row, set(v, touched) { if (t.value !== v) t.value = v ?? ""; row.classList.toggle("touched", !!touched); } };
}

export function toggle(labelPair, onChange) {
  const row = el("div", "nf-row");
  const lab = el("label"); lab.dataset.t = JSON.stringify(labelPair); lab.textContent = tr(labelPair);
  const c = el("input"); c.type = "checkbox"; c.onchange = () => onChange(c.checked);
  row.append(lab, c);
  return { row, set(v) { c.checked = !!v; } };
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
