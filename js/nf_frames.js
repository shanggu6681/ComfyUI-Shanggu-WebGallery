import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { ensureCss, el, button, slider, hideWidget, wget, tr } from "./nf_common.js";

// Frames block: no help and no language button of its own — it follows the single button in the main block.
const KEYS = [
  ["brightness", ["яркость", "brightness"], 0.5, 1.5, 0.01, 1.0],
  ["saturation", ["насыщенность", "saturation"], 0, 2, 0.01, 1.0],
  ["highlights", ["света", "highlights"], 0, 1, 0.05, 0.0],
  ["skin", ["кожа", "skin"], 0, 1, 0.05, 0.0],
  ["sharpen", ["резкость", "sharpness"], 0, 1, 0.05, 0.0],
  ["contrast", ["объём", "volume"], 0, 1, 0.05, 0.0],
  ["details", ["детализация", "detail"], 0, 1, 0.05, 0.0],
  ["edge", ["огранка (контуры)", "edge (contours)"], 0, 1.5, 0.05, 0.0],
];
const NEUTRAL = Object.fromEntries(KEYS.map((k) => [k[0], k[5]]));
const DEFAULT = () => ({ cards: [
  { f: 0, p: { brightness: 1.1, sharpen: 0.7, contrast: 0.05, details: 0.3, edge: 0.4 } } ] });

function viewUrl(f) {
  return api.apiURL(`/view?filename=${encodeURIComponent(f.filename)}&type=${f.type}&subfolder=${encodeURIComponent(f.subfolder || "")}&rand=${Math.random()}`);
}

// ---- "What changed" view: before / after / difference heat map / split slider -------------------------
const SZ = 960; // long side of the compare views; the short side follows the video's own proportions
const VIEWS = [
  ["live", ["◐ Показ: живой", "◐ View: live"]],
  ["diff", ["◐ Показ: разница", "◐ View: difference"]],
  ["after", ["◐ Показ: после", "◐ View: after"]],
  ["before", ["◐ Показ: до", "◐ View: before"]],
  ["split", ["◐ Показ: шторка", "◐ View: slider"]],
];
function loadImg(url) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
}
function drawCover(ctx, img, W, H) {
  const s = Math.max(W / img.naturalWidth, H / img.naturalHeight);
  const w = img.naturalWidth * s, h = img.naturalHeight * s;
  ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
}
// Loads the before/after pair of one card once and measures the difference per pixel.
function getPair(it) {
  if (!it._pair) {
    it._pair = Promise.all([loadImg(viewUrl(it.before)), loadImg(viewUrl(it.after))]).then(([b, a]) => {
      // Keep the real proportions of the video frame: the long side is SZ, the other follows the frame.
      const k = SZ / Math.max(b.naturalWidth, b.naturalHeight);
      const W = Math.max(16, Math.round(b.naturalWidth * k)), H = Math.max(16, Math.round(b.naturalHeight * k));
      const mk = (im) => {
        const c = document.createElement("canvas"); c.width = W; c.height = H;
        drawCover(c.getContext("2d", { willReadFrequently: true }), im, W, H); return c;
      };
      const cb = mk(b), ca = mk(a), N = W * H;
      const db = cb.getContext("2d").getImageData(0, 0, W, H).data;
      const da = ca.getContext("2d").getImageData(0, 0, W, H).data;
      const diff = new Uint8Array(N);
      let sum = 0, cnt = 0;
      for (let i = 0, p = 0; p < N; i += 4, p++) {
        const d = Math.max(Math.abs(db[i] - da[i]), Math.abs(db[i + 1] - da[i + 1]), Math.abs(db[i + 2] - da[i + 2]));
        diff[p] = d; sum += d; if (d > 6) cnt++;
      }
      return { W, H, cb, ca, da, diff, mean: sum / N / 255 * 100, frac: cnt / N * 100 };
    });
  }
  return it._pair;
}
// Dimmed grey "after" frame with the changed places painted on top: blue = slight, red = clear, yellow = strong.
function renderDiff(canvas, P, gain) {
  const ctx = canvas.getContext("2d");
  const out = ctx.createImageData(P.W, P.H), o = out.data;
  for (let p = 0, i = 0; p < P.W * P.H; p++, i += 4) {
    const g = (P.da[i] * 0.3 + P.da[i + 1] * 0.59 + P.da[i + 2] * 0.11) * 0.35;
    const t = Math.min(1, P.diff[p] / 255 * gain), a = Math.min(1, t * 3);
    const r = Math.min(255, t * 2 * 255), gg = Math.max(0, (t - 0.5) * 2 * 255), bb = Math.max(0, 255 * (1 - t * 3));
    o[i] = g * (1 - a) + r * a; o[i + 1] = g * (1 - a) + gg * a; o[i + 2] = g * (1 - a) + bb * a; o[i + 3] = 255;
  }
  ctx.putImageData(out, 0, 0);
}
function renderSplit(canvas, P, x) {
  const ctx = canvas.getContext("2d");
  const W = P.W, H = P.H;
  ctx.drawImage(P.cb, 0, 0);
  if (x < W) ctx.drawImage(P.ca, x, 0, W - x, H, x, 0, W - x, H);
  ctx.fillStyle = "#fff"; ctx.fillRect(x - 1, 0, 2, H);
  const k = Math.max(W, H) / 480;
  ctx.font = `bold ${Math.round(22 * k)}px sans-serif`; ctx.fillStyle = "rgba(0,0,0,.6)";
  ctx.fillRect(4 * k, 4 * k, 70 * k, 30 * k); ctx.fillRect(W - 96 * k, 4 * k, 92 * k, 30 * k);
  ctx.fillStyle = "#fff"; ctx.fillText(tr(["до", "before"]), 10 * k, 27 * k); ctx.fillText(tr(["после", "after"]), W - 90 * k, 27 * k);
}

// ---- LIVE view: the same grade the server applies, approximated in the browser on the ORIGINAL frame ------
// Moving a slider repaints the frame right away. Not included (needs the whole video / a mask): stabilize,
// deflicker and a people mask. The exact result is still the "after" view of the last run.
const LIVE_PX = 518400; // ~960x540: sharp on large cards, still fast for live sliders
let _tA = null, _tB = null;
function tmps(n) { if (!_tA || _tA.length !== n) { _tA = new Float32Array(n); _tB = new Float32Array(n); } return [_tA, _tB]; }
const cl = (i, n) => (i < 0 ? 0 : i >= n ? n - 1 : i);
function gaussKernel(sig) {
  const r = Math.max(1, Math.ceil(sig * 3)), k = new Float32Array(2 * r + 1); let s = 0;
  for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sig * sig)); s += k[i + r]; }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  return k;
}
function convH(s, d, w, h, k) {
  const r = (k.length - 1) >> 1;
  for (let y = 0; y < h; y++) { const o = y * w;
    for (let x = 0; x < w; x++) { let a = 0; for (let j = -r; j <= r; j++) a += s[o + cl(x + j, w)] * k[j + r]; d[o + x] = a; } }
}
function convV(s, d, w, h, k) {
  const r = (k.length - 1) >> 1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let a = 0; for (let j = -r; j <= r; j++) a += s[cl(y + j, h) * w + x] * k[j + r]; d[y * w + x] = a; }
}
function boxH(s, d, w, h, r) {
  const inv = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) { const o = y * w; let sum = 0;
    for (let j = -r; j <= r; j++) sum += s[o + cl(j, w)];
    for (let x = 0; x < w; x++) { d[o + x] = sum * inv; sum += s[o + cl(x + r + 1, w)] - s[o + cl(x - r, w)]; } }
}
function boxV(s, d, w, h, r) {
  const inv = 1 / (2 * r + 1);
  for (let x = 0; x < w; x++) { let sum = 0;
    for (let j = -r; j <= r; j++) sum += s[cl(j, h) * w + x];
    for (let y = 0; y < h; y++) { d[y * w + x] = sum * inv; sum += s[cl(y + r + 1, h) * w + x] - s[cl(y - r, h) * w + x]; } }
}
function blurPlane(src, w, h, sigma) {
  const out = new Float32Array(w * h), [A, B] = tmps(w * h);
  if (sigma < 1.5) { const k = gaussKernel(sigma); convH(src, A, w, h, k); convV(A, out, w, h, k); return out; }
  const r = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));
  boxH(src, A, w, h, r); boxV(A, B, w, h, r); boxH(B, A, w, h, r); boxV(A, B, w, h, r); boxH(B, A, w, h, r); boxV(A, out, w, h, r);
  return out;
}
const sgm = (x) => 1 / (1 + Math.exp(-x));
function makeBase(img) {
  const sc = Math.min(1, Math.sqrt(LIVE_PX / (img.naturalWidth * img.naturalHeight)));
  const w = Math.max(16, Math.round(img.naturalWidth * sc)), h = Math.max(16, Math.round(img.naturalHeight * sc));
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const cx = c.getContext("2d", { willReadFrequently: true });
  cx.drawImage(img, 0, 0, w, h);
  const data = cx.getImageData(0, 0, w, h), d = data.data, n = w * h;
  const R = new Float32Array(n), G = new Float32Array(n), B = new Float32Array(n), m = new Float32Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
    R[p] = r; G[p] = g; B[p] = b;
    const y = 0.299 * r + 0.587 * g + 0.114 * b, cb = 0.5 + (b - y) * 0.564, cr = 0.5 + (r - y) * 0.713;
    m[p] = sgm((cb - 0.30) * 60) * sgm((0.50 - cb) * 60) * sgm((cr - 0.52) * 60) * sgm((0.68 - cr) * 60) * sgm((y - 0.12) * 30) * sgm((0.97 - y) * 30);
  }
  return { w, h, n, sc, R, G, B, data, skin: blurPlane(m, w, h, Math.max(0.5, 2 * sc)), reg: null };
}
function regionOf(base, box) {
  const key = box.join(",");
  if (base.reg && base.reg.key === key) return base.reg.m;
  const { w, h } = base, m = new Float32Array(w * h);
  const [bx, by, bw, bh] = box.map((v) => Math.max(0, Math.min(100, v)) / 100);
  const x0 = Math.floor(bx * w), x1 = Math.floor(Math.min(1, bx + bw) * w), y0 = Math.floor(by * h), y1 = Math.floor(Math.min(1, by + bh) * h);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * w + x] = 1;
  base.reg = { key, m: blurPlane(m, w, h, Math.max(0.5, 0.02 * Math.max(w, h))) };
  return base.reg.m;
}
// «Огранка» live: same maths as relay.edge_sharpen on the server (RCAS on luma, contours only, skin spared).
function rcasLive(y, w, h, sharp) {
  const out = new Float32Array(w * h), lim = 0.25 - 1 / 16, k = Math.pow(2, -2 * (1 - sharp));
  for (let yy = 0; yy < h; yy++) for (let x = 0; x < w; x++) {
    const i = yy * w + x, e = y[i];
    const bq = y[cl(yy - 1, h) * w + x], d = y[yy * w + cl(x - 1, w)], f = y[yy * w + cl(x + 1, w)], hh = y[cl(yy + 1, h) * w + x];
    const mn = Math.min(bq, d, f, hh), mx = Math.max(bq, d, f, hh);
    let lobe = Math.max(-(mn / (4 * mx + 1e-5)), (1 - mx) / (4 * mn - 4 - 1e-5));
    lobe = Math.min(0, Math.max(-lim, lobe)) * k;
    const nz = Math.min(1, Math.abs(0.25 * (bq + d + f + hh) - e) / (mx - mn + 1e-4));
    lobe *= 1 - 0.5 * nz;
    const v = (lobe * (bq + d + f + hh) + e) / (4 * lobe + 1);
    out[i] = v < 0 ? 0 : v > 1 ? 1 : v;
  }
  return out;
}
function edgeLive(r, g, b, w, h, amount, prot, skin, reg) {
  const n = w * h, y = new Float32Array(n);
  for (let i = 0; i < n; i++) y[i] = 0.299 * r[i] + 0.587 * g[i] + 0.114 * b[i];
  let ys = rcasLive(y, w, h, Math.min(1, amount));
  if (amount > 1) ys = rcasLive(ys, w, h, amount - 1);
  const gb = blurPlane(y, w, h, 1.0);
  for (let yy = 0; yy < h; yy++) for (let x = 0; x < w; x++) {
    const i = yy * w + x;
    const gx = gb[yy * w + cl(x + 1, w)] - gb[yy * w + cl(x - 1, w)], gy = gb[cl(yy + 1, h) * w + x] - gb[cl(yy - 1, h) * w + x];
    let e = Math.min(1, Math.max(0, (Math.sqrt(gx * gx + gy * gy) - 0.02) / 0.06));
    e = e * e * (3 - 2 * e) * (1 - prot * skin[i]) * (reg ? reg[i] : 1);
    const dl = e * (ys[i] - y[i]);
    r[i] += dl; g[i] += dl; b[i] += dl;
  }
}
function gradeLive(base, p, prot, box) {
  const { w, h, n, sc, skin } = base;
  const sig = (s) => Math.max(0.5, s * sc);
  const reg = box ? regionOf(base, box) : null;
  let r = Float32Array.from(base.R), g = Float32Array.from(base.G), b = Float32Array.from(base.B);
  const c01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  if (Math.abs(p.brightness - 1) > 1e-4) for (let i = 0; i < n; i++) { r[i] = c01(r[i] * p.brightness); g[i] = c01(g[i] * p.brightness); b[i] = c01(b[i] * p.brightness); }
  if (Math.abs(p.saturation - 1) > 1e-4) for (let i = 0; i < n; i++) {
    const y = 0.299 * r[i] + 0.587 * g[i] + 0.114 * b[i];
    r[i] = c01(y + (r[i] - y) * p.saturation); g[i] = c01(y + (g[i] - y) * p.saturation); b[i] = c01(y + (b[i] - y) * p.saturation);
  }
  if (p.highlights > 0) for (let i = 0; i < n; i++) {
    const y = 0.299 * r[i] + 0.587 * g[i] + 0.114 * b[i], ov = Math.max(0, y - 0.72) / 0.28, sq = 1 - p.highlights * 0.55 * ov * ov;
    const k = reg ? 1 - reg[i] + sq * reg[i] : sq; r[i] *= k; g[i] *= k; b[i] *= k;
  }
  if (p.skin > 0) {
    const s2 = sig(2.2), lr = blurPlane(r, w, h, s2), lg = blurPlane(g, w, h, s2), lb = blurPlane(b, w, h, s2);
    for (let i = 0; i < n; i++) {
      const a = c01(p.skin * 0.6 * skin[i] * (reg ? reg[i] : 1));
      r[i] = r[i] * (1 - a) + lr[i] * a; g[i] = g[i] * (1 - a) + lg[i] * a; b[i] = b[i] * (1 - a) + lb[i] * a;
    }
  }
  if (p.sharpen > 0 || p.contrast > 0 || p.details > 0) {
    let er = Float32Array.from(r), eg = Float32Array.from(g), eb = Float32Array.from(b);
    const pass = (s, amt) => {
      const sr = blurPlane(er, w, h, s), sg2 = blurPlane(eg, w, h, s), sb = blurPlane(eb, w, h, s);
      for (let i = 0; i < n; i++) { er[i] += (er[i] - sr[i]) * amt; eg[i] += (eg[i] - sg2[i]) * amt; eb[i] += (eb[i] - sb[i]) * amt; }
    };
    if (p.sharpen > 0) pass(sig(1.2), p.sharpen * 1.2);
    if (p.contrast > 0) pass(sig(12), p.contrast * 0.8);
    if (p.details > 0) pass(sig(2.5), p.details * 0.9);
    for (let i = 0; i < n; i++) {
      const wt = (reg ? reg[i] : 1) * (1 - prot * skin[i]);
      r[i] = r[i] * (1 - wt) + c01(er[i]) * wt; g[i] = g[i] * (1 - wt) + c01(eg[i]) * wt; b[i] = b[i] * (1 - wt) + c01(eb[i]) * wt;
    }
  }
  if (p.edge > 0) edgeLive(r, g, b, w, h, p.edge, prot, skin, reg);
  const out = new ImageData(w, h), o = out.data;
  for (let p2 = 0, i = 0; p2 < n; p2++, i += 4) { o[i] = c01(r[p2]) * 255; o[i + 1] = c01(g[p2]) * 255; o[i + 2] = c01(b[p2]) * 255; o[i + 3] = 255; }
  return out;
}
function getBase(it) {
  if (!it._base) it._base = loadImg(viewUrl(it.before)).then(makeBase);
  return it._base;
}

function mount(node) {
  ensureCss();
  const w = wget(node, "cards_json");
  hideWidget(w);
  let state; try { state = JSON.parse(w.value); if (!Array.isArray(state.cards)) throw 0; } catch { state = DEFAULT(); }
  const store = { items: [], n: null, view: "live", ar: "16/9" };
  let diffJobs = [];
  let liveCards = [], liveGen = 0;
  const save = () => { w.value = JSON.stringify(state); node.graph?.setDirtyCanvas?.(true, true); };

  const root = el("div", "nf-root");
  const tools = el("div", "nf-btns");
  const baBtn = button(VIEWS[0][1], () => {
    const i = VIEWS.findIndex((v) => v[0] === store.view);
    store.view = VIEWS[(i + 1) % VIEWS.length][0]; build();
  });
  const resetBtn = button(["↺ Сброс правок", "↺ Reset edits"], () => {
    if (confirm(tr(["Сбросить все правки кадров?", "Reset all frame edits?"]))) { state = DEFAULT(); save(); build(); }
  }, "warn");
  tools.append(baBtn, resetBtn);
  // Thumbnail size: drag to make the cards smaller or larger (display only, not saved in the workflow).
  const sizeRow = el("div");
  sizeRow.style.cssText = "display:flex;align-items:center;gap:8px;flex:none;color:#9ab;font-size:11px";
  const sizeLab = el("span");
  const sizeIn = document.createElement("input");
  sizeIn.type = "range"; sizeIn.min = "110"; sizeIn.max = "640"; sizeIn.step = "10"; sizeIn.value = "220";
  sizeIn.style.cssText = "flex:1;min-width:0";
  sizeRow.append(sizeLab, sizeIn);
  const applySize = () => {
    grid.style.gridTemplateColumns = `repeat(auto-fill,minmax(${sizeIn.value}px,1fr))`;
    sizeLab.textContent = tr(["размер карточек", "card size"]);
  };
  sizeIn.addEventListener("input", applySize);
  // Difference strength: only used in the "difference" view (display only, not saved).
  const gainRow = el("div");
  gainRow.style.cssText = "display:flex;align-items:center;gap:8px;flex:none;color:#9ab;font-size:11px";
  const gainLab = el("span");
  const gainIn = document.createElement("input");
  gainIn.type = "range"; gainIn.min = "1"; gainIn.max = "30"; gainIn.step = "1"; gainIn.value = "8";
  gainIn.style.cssText = "flex:1;min-width:0";
  gainRow.append(gainLab, gainIn);
  gainIn.addEventListener("input", () => diffJobs.forEach((j) => j()));
  const legend = el("div"); legend.style.cssText = "color:#9ab;font-size:11px;flex:none";
  const info = el("div"); info.style.cssText = "color:#9ab;font-size:11px;flex:none";
  const grid = el("div");
  grid.style.cssText = "flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:8px;align-content:start;padding-right:4px";
  root.append(tools, sizeRow, gainRow, legend, info, grid);

  const cardAt = (f) => state.cards.find((c) => c.f === f);
  function effAt(i) {
    const cur = { ...NEUTRAL };
    state.cards.filter((c) => c.f <= i).sort((a, b) => a.f - b.f).forEach((c) => Object.assign(cur, c.p));
    return cur;
  }

  // Settings of the main block that change the look of the grade (skin protection, "frame" area).
  function mainParams() {
    const outs = node.outputs?.[0]?.links || [];
    for (const l of outs) {
      const lk = node.graph?.links?.[l];
      const t = lk && node.graph.getNodeById?.(lk.target_id);
      if (!t || !t.widgets) continue;
      const g = (nm) => t.widgets.find((x) => x.name === nm)?.value;
      const prot = Number(g("skin_protect")); const area = String(g("area") ?? "");
      const box = ["box_x", "box_y", "box_w", "box_h"].map((nm) => Number(g(nm)));
      return { prot: Number.isFinite(prot) ? prot : 0.7, box: area.startsWith("Рамка") && box.every(Number.isFinite) ? box : null };
    }
    return { prot: 0.7, box: null };
  }
  function renderLive(c) {
    if (!c.base || !c.ctx) return;
    const mp = mainParams(), p = effAt(c.idx);
    const key = JSON.stringify([p, mp.prot, mp.box]);
    if (key === c.key) return;
    c.key = key;
    c.out = gradeLive(c.base, p, mp.prot, mp.box);
    if (!c.hold) c.ctx.putImageData(c.out, 0, 0);
  }
  // Repaint the edited frame at once, then the frames after it (an edit carries on to the following frames).
  function scheduleLive(first) {
    const gen = ++liveGen;
    const list = liveCards.filter((c) => first == null || c.idx >= first);
    let i = 0;
    const step = () => {
      if (gen !== liveGen) return;
      const t0 = performance.now();
      while (i < list.length && performance.now() - t0 < 12) renderLive(list[i++]);
      if (i < list.length) setTimeout(step, 0);
    };
    step();
  }

  let sliders = [];
  function refresh() {
    sliders.forEach(({ idx, k, s }) => {
      const touched = !!cardAt(idx) && k in cardAt(idx).p;
      s.set(effAt(idx)[k], touched);
      s.row.classList.toggle("off", !touched);
    });
  }

  function build() {
    baBtn.dataset.t = JSON.stringify(VIEWS.find((v) => v[0] === store.view)[1]);
    baBtn.textContent = tr(JSON.parse(baBtn.dataset.t));
    gainRow.style.display = store.view === "diff" ? "flex" : "none";
    gainLab.textContent = tr(["усиление разницы", "difference gain"]);
    legend.textContent = {
      live: tr(["Живой просмотр: двигаете ползунок — кадр меняется сразу. Зажмите кадр мышью — виден исходный. Это приближённый показ без стабилизации и мерцания; точный результат — «после» после запуска.",
                "Live view: move a slider and the frame changes at once. Hold the mouse on a frame to see the original. This is an approximation without stabilize/deflicker; the exact result is the \"after\" view after a run."]),
      diff: tr(["Разница: серый — не изменилось; синий — чуть; красный — заметно; жёлтый — сильно. Ползунок усиливает слабые отличия.",
                "Difference: grey = unchanged; blue = slight; red = clear; yellow = strong. The slider boosts weak changes."]),
      after: tr(["Показан кадр после обработки.", "Showing the frame after processing."]),
      before: tr(["Показан исходный кадр.", "Showing the original frame."]),
      split: tr(["Шторка: проведите мышью по кадру — слева «до», справа «после».", "Slider: move the mouse over the frame — left is before, right is after."]),
    }[store.view];
    diffJobs = [];
    liveCards = []; liveGen++;
    resetBtn.textContent = tr(JSON.parse(resetBtn.dataset.t));
    applySize();
    info.textContent = store.items.length
      ? tr([`Кадров показано: ${store.items.length} из ${store.n}. Правка на кадре действует на него и на все следующие.`,
            `Frames shown: ${store.items.length} of ${store.n}. An edit on a frame applies to it and all following frames.`])
      : tr(["Кадры появятся после запуска основного блока («▶ Показать кадры»).", "Frames appear after the main block runs (\"▶ Show frames\")."]);
    grid.replaceChildren();
    sliders = [];
    store.items.forEach((it) => {
      const idx = it.index;
      const card = el("div");
      card.style.cssText = "background:#23252b;border:1px solid #444;border-radius:8px;padding:6px;display:flex;flex-direction:column;gap:5px";
      const head = el("div", "", tr([`кадр ${idx + 1}`, `frame ${idx + 1}`]));
      head.style.cssText = "font:700 12px sans-serif;color:#fff";
      const sq = el("div");
      // The frame window has the proportions of the generated video (16:9, 9:16, 1:1 ...), never a forced square.
      sq.style.cssText = `width:100%;aspect-ratio:${store.ar};background:#111;border:1px solid #333;border-radius:6px;overflow:hidden`;
      card.append(head, sq);
      if (store.view === "after" || store.view === "before") {
        const im = el("img"); im.style.cssText = "width:100%;height:100%;object-fit:contain;display:block";
        im.src = viewUrl(store.view === "after" ? it.after : it.before);
        sq.appendChild(im);
      } else if (store.view === "live") {
        const cv = document.createElement("canvas");
        cv.style.cssText = "width:100%;height:100%;object-fit:contain;display:block;cursor:pointer";
        sq.appendChild(cv);
        const stat = el("div"); stat.style.cssText = "font-size:11px;color:#9ab;min-height:14px";
        stat.textContent = tr(["живой просмотр · зажмите кадр — исходный", "live · hold the frame — original"]);
        card.appendChild(stat);
        const lc = { idx, cv, base: null, ctx: null, key: "", out: null, hold: false };
        liveCards.push(lc);
        getBase(it).then((b) => {
          lc.base = b; cv.width = b.w; cv.height = b.h; lc.ctx = cv.getContext("2d");
          lc.ctx.putImageData(b.data, 0, 0); renderLive(lc);
        }).catch(() => { stat.textContent = tr(["не удалось загрузить кадр", "could not load the frame"]); });
        cv.addEventListener("pointerdown", (e) => {
          lc.hold = true; cv.setPointerCapture?.(e.pointerId);
          if (lc.base) lc.ctx.putImageData(lc.base.data, 0, 0);
        });
        const release = () => { lc.hold = false; if (lc.out) lc.ctx.putImageData(lc.out, 0, 0); };
        cv.addEventListener("pointerup", release);
        cv.addEventListener("pointercancel", release);
      } else {
        const cv = document.createElement("canvas"); cv.width = cv.height = 16;
        cv.style.cssText = "width:100%;height:100%;object-fit:contain;display:block";
        sq.appendChild(cv);
        const stat = el("div"); stat.style.cssText = "font-size:11px;color:#fc6;min-height:14px";
        card.appendChild(stat);
        const view = store.view;
        getPair(it).then((P) => {
          cv.width = P.W; cv.height = P.H;
          stat.textContent = tr([`изменено ${P.frac.toFixed(1)}% кадра · среднее отличие ${P.mean.toFixed(1)}%`,
                                 `changed ${P.frac.toFixed(1)}% of frame · mean difference ${P.mean.toFixed(1)}%`]);
          if (view === "diff") {
            const job = () => renderDiff(cv, P, Number(gainIn.value));
            diffJobs.push(job); job();
          } else {
            let x = Math.round(P.W / 2);
            renderSplit(cv, P, x);
            cv.style.cursor = "ew-resize";
            cv.addEventListener("pointermove", (e) => {
              const r = cv.getBoundingClientRect();
              x = Math.max(0, Math.min(P.W, Math.round((e.clientX - r.left) / r.width * P.W)));
              renderSplit(cv, P, x);
            });
          }
        }).catch(() => { stat.textContent = tr(["не удалось загрузить кадры для сравнения", "could not load the frames to compare"]); });
      }
      KEYS.forEach(([k, lab, lo, hi, st]) => {
        const s = slider(lab, lo, hi, st, (v) => {
          let c = cardAt(idx);
          if (!c) { c = { f: idx, p: {} }; state.cards.push(c); }
          c.p[k] = v; save(); refresh(); scheduleLive(idx);
        }, () => {
          const c = cardAt(idx);
          if (c) { delete c.p[k]; if (!Object.keys(c.p).length) state.cards.splice(state.cards.indexOf(c), 1); save(); refresh(); scheduleLive(idx); }
        });
        sliders.push({ idx, k, s });
        card.appendChild(s.row);
      });
      grid.appendChild(card);
    });
    refresh();
  }

  const onExec = (e) => {
    const out = e.detail?.output?.neron_frames?.[0]; if (!out) return;
    const id = String(e.detail.display_node || e.detail.node);
    const links = node.outputs?.[0]?.links || [];
    const hit = links.some((l) => String(node.graph.links[l]?.target_id) === id.split(":").pop());
    if (!hit) return;
    store.items = [...out.items].sort((a, b) => a.index - b.index);
    store.n = out.frames;
    store.ar = out.w > 0 && out.h > 0 ? `${out.w}/${out.h}` : "16/9";
    build();
  };
  api.addEventListener("executed", onExec);
  const onLang = () => build();
  window.addEventListener("neron-cs-lang", onLang);
  const rm = node.onRemoved;
  node.onRemoved = function () {
    api.removeEventListener("executed", onExec);
    window.removeEventListener("neron-cs-lang", onLang);
    rm?.apply(this, arguments);
  };

  const dw = node.addDOMWidget("nf_frames_ui", "nf_frames", root, {
    serialize: false, hideOnZoom: false,
    getMinHeight: () => 160, getMaxHeight: () => 1000000,
  });
  // Small minimum, so the node can be freely resized; the widget takes ALL the free height of the node
  // and the grid inside it fills that height and scrolls.
  dw.computeLayoutSize = () => ({ minHeight: 160, maxHeight: 1000000, minWidth: 240 });
  root.style.height = "100%";
  build();
  node.setSize([480, 460]);
}

app.registerExtension({
  name: "agent.neron_clarity_studio.frames",
  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData.name !== "NeronFrameGrade") return;
    const orig = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function () { orig?.apply(this, arguments); mount(this); };
  },
});
