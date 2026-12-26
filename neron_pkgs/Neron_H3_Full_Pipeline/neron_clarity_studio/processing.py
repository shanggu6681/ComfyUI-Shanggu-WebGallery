"""Pure tensor processing for Clarity Studio. Frames are float32 [N,H,W,3] in 0..1."""
import math
import torch
import torch.nn.functional as F

MARGIN = 5          # neighbour frames needed on each side (stab half=2 + deflicker half=3)
STAB_HALF = 2
FLICK_HALF = 3


def _gauss_kernel(sigma, device):
    r = max(1, int(math.ceil(sigma * 3)))
    x = torch.arange(-r, r + 1, device=device, dtype=torch.float32)
    k = torch.exp(-(x * x) / (2 * sigma * sigma))
    return k / k.sum(), r


def blur(x, sigma):
    """x: [N,C,H,W]; separable gaussian with reflect padding."""
    if sigma <= 0.01:
        return x
    k, r = _gauss_kernel(sigma, x.device)
    c = x.shape[1]
    kh = k.view(1, 1, 1, -1).repeat(c, 1, 1, 1)
    kv = k.view(1, 1, -1, 1).repeat(c, 1, 1, 1)
    x = F.pad(x, (r, r, 0, 0), mode="reflect")
    x = F.conv2d(x, kh, groups=c)
    x = F.pad(x, (0, 0, r, r), mode="reflect")
    return F.conv2d(x, kv, groups=c)


def luma(x):
    """x: [N,3,H,W] -> [N,1,H,W]"""
    return 0.299 * x[:, 0:1] + 0.587 * x[:, 1:2] + 0.114 * x[:, 2:3]


def skin_mask(x):
    """Soft skin mask from YCbCr range. x: [N,3,H,W] -> [N,1,H,W] in 0..1."""
    r, g, b = x[:, 0:1], x[:, 1:2], x[:, 2:3]
    y = 0.299 * r + 0.587 * g + 0.114 * b
    cb = 0.5 + (b - y) * 0.564
    cr = 0.5 + (r - y) * 0.713
    inside_cb = torch.sigmoid((cb - 0.30) * 60) * torch.sigmoid((0.50 - cb) * 60)
    inside_cr = torch.sigmoid((cr - 0.52) * 60) * torch.sigmoid((0.68 - cr) * 60)
    lit = torch.sigmoid((y - 0.12) * 30) * torch.sigmoid((0.97 - y) * 30)
    return blur(inside_cb * inside_cr * lit, 2.0)


def stabilize(x, strength):
    """Temporal soft median-ish blend against neighbours, motion-aware. x: [N,H,W,3]."""
    n = x.shape[0]
    if strength <= 0 or n < 2:
        return x
    out = torch.empty_like(x)
    for i in range(n):
        lo, hi = max(0, i - STAB_HALF), min(n, i + STAB_HALF + 1)
        win = x[lo:hi]
        med = win.median(dim=0).values
        diff = (x[i] - med).abs().mean(dim=-1, keepdim=True)
        still = torch.exp(-diff / 0.08)          # moving pixels keep their own value
        w = strength * still
        out[i] = x[i] * (1 - w) + med * w
    return out


def deflicker(x, strength):
    """Match each frame's mean luma to the local temporal median of mean luma."""
    n = x.shape[0]
    if strength <= 0 or n < 2:
        return x
    m = x.mean(dim=(1, 2, 3))
    out = torch.empty_like(x)
    for i in range(n):
        lo, hi = max(0, i - FLICK_HALF), min(n, i + FLICK_HALF + 1)
        target = m[lo:hi].median()
        gain = 1.0 + strength * (target / m[i].clamp_min(1e-4) - 1.0)
        out[i] = x[i] * gain
    return out.clamp(0, 1)


def make_region_mask(n, h, w, device, area, box, mask_in):
    """Returns [N,1,H,W] float mask or None for 'whole frame'."""
    if mask_in is not None:
        m = mask_in.to(device=device, dtype=torch.float32)
        if m.dim() == 2:
            m = m.unsqueeze(0)
        if m.shape[0] not in (1, n):
            raise ValueError(
                f"people_mask has {m.shape[0]} frames but the video has {n}; "
                "they must match (or the mask must be a single frame)."
            )
        m = m.unsqueeze(1)
        if m.shape[-2:] != (h, w):
            m = F.interpolate(m, size=(h, w), mode="bilinear", align_corners=False)
        m = blur(m, max(1.0, 0.004 * max(h, w)))
        return m.expand(n, 1, h, w).clamp(0, 1)
    if area.startswith("Рамка"):
        bx, by, bw, bh = [max(0.0, min(100.0, float(v))) / 100.0 for v in box]
        m = torch.zeros(1, 1, h, w, device=device)
        x0, x1 = int(bx * w), int(min(1.0, bx + bw) * w)
        y0, y1 = int(by * h), int(min(1.0, by + bh) * h)
        m[:, :, y0:y1, x0:x1] = 1.0
        m = blur(m, 0.02 * max(h, w))
        return m.expand(n, 1, h, w)
    return None
