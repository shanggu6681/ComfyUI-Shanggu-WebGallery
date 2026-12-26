"""Per-frame colour/detail grade with people mask, highlight and skin controls."""
import torch
from .processing import blur, luma, skin_mask


def grade(x, p, region):
    """x: [N,H,W,3] float 0..1. p: dict of settings. region: [N,1,H,W] or None."""
    t = x.permute(0, 3, 1, 2).contiguous()           # [N,3,H,W]
    n, _, h, w = t.shape
    one = torch.ones(n, 1, h, w, device=t.device)
    reg = one if region is None else region.to(t.device)
    skin = skin_mask(t)

    # global: brightness / saturation
    if abs(p["brightness"] - 1.0) > 1e-4:
        t = (t * p["brightness"]).clamp(0, 1)
    if abs(p["saturation"] - 1.0) > 1e-4:
        y = luma(t)
        t = (y + (t - y) * p["saturation"]).clamp(0, 1)

    # highlights ("Света"): soft shoulder, only inside the region
    hl = p["highlights"]
    if hl > 0:
        y = luma(t)
        over = (y - 0.72).clamp_min(0) / 0.28
        squeeze = 1.0 - hl * 0.55 * over * over
        t = t * (1 - reg) + (t * squeeze) * reg

    # skin smoothing ("Кожа"): blend skin pixels toward a soft blur
    sk = p["skin"]
    if sk > 0:
        low = blur(t, 2.2)
        a = (sk * 0.6 * skin * reg).clamp(0, 1)
        t = t * (1 - a) + low * a

    # sharpness / volume / details, kept off skin by skin_protect
    prot = p["skin_protect"]
    enh_w = reg * (1 - prot * skin)
    enh = t
    if p["sharpen"] > 0:
        enh = enh + (enh - blur(enh, 1.2)) * p["sharpen"] * 1.2
    if p["contrast"] > 0:
        enh = enh + (enh - blur(enh, 12.0)) * p["contrast"] * 0.8
    if p["details"] > 0:
        hi = enh - blur(enh, 2.5)
        enh = enh + hi * p["details"] * 0.9
    t = t * (1 - enh_w) + enh.clamp(0, 1) * enh_w
    return t.clamp(0, 1).permute(0, 2, 3, 1).contiguous()


def skin_tone(frame, box_frac):
    """Mean skin colour and luma inside a crop. frame: [H,W,3]. box_frac=(x0,y0,x1,y1) 0..1.
    Returns (r,g,b,count_fraction) or None when there is no skin."""
    h, w, _ = frame.shape
    x0, y0, x1, y1 = box_frac
    c = frame[int(y0 * h):max(int(y1 * h), int(y0 * h) + 1), int(x0 * w):max(int(x1 * w), int(x0 * w) + 1)]
    t = c.permute(2, 0, 1).unsqueeze(0)
    m = skin_mask(t)[0, 0]
    s = float(m.sum())
    if s < 20:
        return None
    rgb = (c * m.unsqueeze(-1)).sum(dim=(0, 1)) / s
    return float(rgb[0]), float(rgb[1]), float(rgb[2]), s / m.numel()
