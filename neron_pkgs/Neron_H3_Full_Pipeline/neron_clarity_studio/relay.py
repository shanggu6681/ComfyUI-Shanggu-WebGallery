"""Perception Relay stages inside Clarity: "Поток" (optical flow), "Судья" (motion judge) and "Огранка"
(edge sharpening). Ported from the user's ComfyUI-PerceptionRelay and reworked for in-memory frames.

Frames here are channel-last float [S,H,W,3] in 0..1, like the rest of Clarity.
The flow model (torchvision RAFT large, ~20 MB) downloads itself on first use into models/neron_clarity.
If it cannot be loaded (no internet, old torchvision), every caller falls back to the simple path and
the run never fails because of it.
"""
import math
import os

import torch
import torch.nn.functional as F

_MODEL = {"net": None, "failed": None}
_CACHE = {"key": None, "pairs": {}}
FLOW_LONG = 640  # flow is computed with the long side at most this many pixels (multiple of 8)
JUDGE_R = 2      # neighbours on each side the judge compares with


def _device():
    try:
        import comfy.model_management as mm
        return mm.get_torch_device()
    except Exception:
        return torch.device("cuda" if torch.cuda.is_available() else "cpu")


def _models_dir():
    try:
        import folder_paths
        base = folder_paths.models_dir
    except Exception:
        base = os.path.join(os.path.dirname(__file__), "models")
    d = os.path.join(base, "neron_clarity")
    os.makedirs(d, exist_ok=True)
    return d


def _raft():
    """RAFT large, downloaded automatically on first use. None if unavailable."""
    if _MODEL["net"] is not None:
        return _MODEL["net"]
    if _MODEL["failed"]:
        return None
    try:
        from torchvision.models.optical_flow import raft_large, Raft_Large_Weights
        url = Raft_Large_Weights.DEFAULT.url
        d = _models_dir()
        if not os.path.exists(os.path.join(d, os.path.basename(url))):
            print(f"[Neron Clarity] Скачиваю модель движения RAFT (~20 МБ) в {d} …")
        sd = torch.hub.load_state_dict_from_url(url, model_dir=d, progress=True, map_location="cpu")
        net = raft_large(weights=None, progress=False)
        net.load_state_dict(sd)
        net.train(False)
        _MODEL["net"] = net
        return net
    except Exception as e:  # never break the run over the flow model
        _MODEL["failed"] = repr(e)
        print(f"[Neron Clarity] Судья выключен, модель движения недоступна: {e!r}. Работает простая стабилизация.")
        return None


def available():
    return _raft() is not None


# ---------------------------------------------------------------- small ops (channel-first [B,C,H,W])
_K = {}


def _blur(x, sigma):
    if sigma <= 0.01:
        return x
    key = (round(float(sigma), 3), str(x.device))
    k = _K.get(key)
    if k is None:
        r = max(1, int(math.ceil(sigma * 3)))
        t = torch.arange(-r, r + 1, dtype=torch.float32, device=x.device)
        k = torch.exp(-(t * t) / (2 * sigma * sigma))
        k = k / k.sum()
        _K[key] = k
    r = (k.numel() - 1) // 2
    c = x.shape[1]
    mode = "reflect" if (x.shape[-1] > r and x.shape[-2] > r) else "replicate"
    x = F.conv2d(F.pad(x, (r, r, 0, 0), mode=mode), k.view(1, 1, 1, -1).repeat(c, 1, 1, 1), groups=c)
    x = F.conv2d(F.pad(x, (0, 0, r, r), mode=mode), k.view(1, 1, -1, 1).repeat(c, 1, 1, 1), groups=c)
    return x


def _luma(x):
    return 0.299 * x[:, 0:1] + 0.587 * x[:, 1:2] + 0.114 * x[:, 2:3]


_G = {}


def _grid(h, w, dev):
    key = (h, w, str(dev))
    g = _G.get(key)
    if g is None:
        ys, xs = torch.meshgrid(torch.arange(h, device=dev, dtype=torch.float32),
                                torch.arange(w, device=dev, dtype=torch.float32), indexing="ij")
        g = torch.stack((xs, ys), 0).unsqueeze(0)
        _G[key] = g
    return g


def warp(img, flow):
    """Sample img at p + flow(p). img [1,C,H,W], flow [1,2,H,W] in pixels. Returns (warped, inside mask)."""
    _, _, h, w = img.shape
    pos = _grid(h, w, img.device) + flow
    gx = pos[:, 0] / max(w - 1, 1) * 2 - 1
    gy = pos[:, 1] / max(h - 1, 1) * 2 - 1
    grid = torch.stack((gx, gy), -1)
    out = F.grid_sample(img, grid, mode="bilinear", padding_mode="border", align_corners=True)
    inside = ((gx.abs() <= 1) & (gy.abs() <= 1)).float().unsqueeze(1)
    return out, inside


# ---------------------------------------------------------------- Поток: adjacent flows, cached per video
def _flow_size(h, w):
    s = min(1.0, FLOW_LONG / max(h, w))
    return max(8, int(round(h * s / 8)) * 8), max(8, int(round(w * s / 8)) * 8)


def _pair(frames, m, dev):
    """Flows between frames m and m+1 at flow resolution, with forward-backward confidence.
    Returns fw (m->m+1), bw (m+1->m), cfw, cbw on dev."""
    hit = _CACHE["pairs"].get(m)
    if hit is None:
        net = _raft()
        n, h, w, _ = frames.shape
        fh, fw_ = _flow_size(h, w)
        a = frames[m:m + 2].to(dev, torch.float32).permute(0, 3, 1, 2)
        a = F.interpolate(a, size=(fh, fw_), mode="area") * 2 - 1
        net = net.to(dev)
        with torch.no_grad():
            fl = net(torch.cat([a[0:1], a[1:2]]), torch.cat([a[1:2], a[0:1]]), num_flow_updates=12)[-1].float()
        f, b = fl[0:1], fl[1:2]
        wb, _ = warp(b, f)
        wf, _ = warp(f, b)
        ef = ((f + wb) ** 2).sum(1, keepdim=True)
        eb = ((b + wf) ** 2).sum(1, keepdim=True)
        cf = torch.exp(-ef / (0.01 * ((f ** 2).sum(1, keepdim=True) + (wb ** 2).sum(1, keepdim=True)) + 0.5))
        cb = torch.exp(-eb / (0.01 * ((b ** 2).sum(1, keepdim=True) + (wf ** 2).sum(1, keepdim=True)) + 0.5))
        hit = tuple(t.half().cpu() for t in (f, b, cf, cb))
        _CACHE["pairs"][m] = hit
    return [t.to(dev, torch.float32) for t in hit]


def _up(flow, conf, h, w):
    fh, fw_ = flow.shape[-2:]
    if (fh, fw_) == (h, w):
        return flow, conf
    f = F.interpolate(flow, size=(h, w), mode="bilinear", align_corners=False)
    f = torch.cat((f[:, 0:1] * (w / fw_), f[:, 1:2] * (h / fh)), 1)
    return f, F.interpolate(conf, size=(h, w), mode="bilinear", align_corners=False)


def _path(frames, t, k, dev):
    """Flow t->k (chained from adjacent flows) and its confidence, at flow resolution."""
    if k > t:
        f, _, c, _ = _pair(frames, t, dev)
        for m in range(t + 1, k):
            fm, _, cm, _ = _pair(frames, m, dev)
            wf, ins = warp(fm, f)
            wc, _ = warp(cm, f)
            f, c = f + wf, c * wc * ins
    else:
        _, f, _, c = _pair(frames, t - 1, dev)
        for m in range(t - 2, k - 1, -1):
            _, bm, _, cm = _pair(frames, m, dev)
            wb, ins = warp(bm, f)
            wc, _ = warp(cm, f)
            f, c = f + wb, c * wc * ins
    return f, c


def _check_video(frames):
    key = (frames.data_ptr(), tuple(frames.shape))
    if _CACHE["key"] != key:
        _CACHE["key"] = key
        _CACHE["pairs"] = {}


# ---------------------------------------------------------------- Судья: physics or drift
def judge(seg, a, lo, hi, frames, strength):
    """Motion-compensated stabilisation of frames lo..hi (global indices) inside seg (starts at a).
    Coarse structure (masses, light) stays from the current frame; fine texture that only flickers
    between frames ("drift") is averaged along the motion, real motion ("physics") is left alone.
    Returns [hi-lo,H,W,3] or None when the flow model is unavailable."""
    if strength <= 0 or not available():
        return None
    dev = seg.device
    n, h, w, _ = frames.shape
    _check_video(frames)
    s = min(1.0, 0.3 + 1.4 * float(strength))
    X = seg.permute(0, 3, 1, 2)
    outs = []
    for t in range(lo, hi):
        xt = X[t - a:t - a + 1]
        hp = xt - _blur(xt, 3.0)
        yt = _luma(xt)
        acc = hp.clone()
        wsum = torch.ones_like(yt)
        for k in range(t - JUDGE_R, t + JUDGE_R + 1):
            if k == t or k < 0 or k >= n or k < a or k >= a + X.shape[0]:
                continue
            f, c = _path(frames, t, k, dev)
            f, c = _up(f, c, h, w)
            xk = X[k - a:k - a + 1]
            ak, ins = warp(xk, f)
            hk, _ = warp(xk - _blur(xk, 3.0), f)
            d = _blur((_luma(ak) - yt).abs(), 1.0)
            wk = c.clamp(0, 1) * ins * torch.exp(-(d / 0.035) ** 2) * (1.0 if abs(k - t) == 1 else 0.7)
            acc = acc + wk * hk
            wsum = wsum + wk
        avg = acc / wsum
        outs.append((xt + s * (avg - hp)).clamp(0, 1))
    return torch.cat(outs, 0).permute(0, 2, 3, 1)


# ---------------------------------------------------------------- Огранка: RCAS-style edge sharpening
def _rcas(y, sharp):
    """AMD FSR RCAS on one channel [B,1,H,W]: sharpening limited by the local min/max, so no halos."""
    p = F.pad(y, (1, 1, 1, 1), mode="replicate")
    b = p[..., :-2, 1:-1]
    d = p[..., 1:-1, :-2]
    e = y
    f = p[..., 1:-1, 2:]
    hh = p[..., 2:, 1:-1]
    mn = torch.minimum(torch.minimum(b, d), torch.minimum(f, hh))
    mx = torch.maximum(torch.maximum(b, d), torch.maximum(f, hh))
    lim = 0.25 - 1.0 / 16.0
    hit_min = mn / (4.0 * mx + 1e-5)
    hit_max = (1.0 - mx) / (4.0 * mn - 4.0 - 1e-5)
    lobe = torch.maximum(-hit_min, hit_max).clamp(-lim, 0.0)
    lobe = lobe * (2.0 ** (-2.0 * (1.0 - float(sharp))))   # sharp 1 = full RCAS, 0 = quarter
    # noise guard: flat noisy spots get less
    nz = (0.25 * (b + d + f + hh) - e).abs() / ((mx - mn) + 1e-4)
    lobe = lobe * (1.0 - 0.5 * nz.clamp(0, 1))
    return ((lobe * (b + d + f + hh) + e) / (4.0 * lobe + 1.0)).clamp(0, 1)


def edge_sharpen(x, amount, skin_protect=0.0, region=None):
    """x [N,H,W,3], region [N,1,H,W] or None. Sharpens only the skeleton (contours), leaves flat
    areas and skin alone."""
    if amount <= 0:
        return x
    from .processing import skin_mask
    X = x.permute(0, 3, 1, 2)
    skin = skin_mask(X) if skin_protect > 0 else None
    y = _luma(X)
    ys = _rcas(y, min(1.0, amount))
    if amount > 1.0:
        ys = _rcas(ys, amount - 1.0)
    g = _blur(y, 1.0)
    gx = F.pad(g[..., :, 2:] - g[..., :, :-2], (1, 1, 0, 0), mode="replicate")
    gy = F.pad(g[..., 2:, :] - g[..., :-2, :], (0, 0, 1, 1), mode="replicate")
    mag = torch.sqrt(gx * gx + gy * gy)
    edge = ((mag - 0.02) / 0.06).clamp(0, 1)
    edge = edge * edge * (3 - 2 * edge)
    wgt = edge
    if skin is not None:
        wgt = wgt * (1 - skin_protect * skin)
    if region is not None:
        wgt = wgt * region
    out = X + wgt * (ys - y)
    return out.clamp(0, 1).permute(0, 2, 3, 1)
