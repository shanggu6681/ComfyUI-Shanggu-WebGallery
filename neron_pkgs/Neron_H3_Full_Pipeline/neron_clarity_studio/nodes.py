"""Shared helpers for the Clarity blocks (no nodes are registered here)."""
import os
import uuid

import numpy as np
import torch
from PIL import Image

import folder_paths

try:
    from comfy_execution.graph_utils import ExecutionBlocker
except Exception:  # very old ComfyUI: fall back to pass-through in preview mode
    ExecutionBlocker = None

from .processing import (MARGIN, stabilize, deflicker, make_region_mask, skin_mask)
from .grade import skin_tone

AREA_ALL = "Весь кадр / Whole frame"
AREA_BOX = "Рамка героев / Hero box"
CHUNK = 24


def _device():
    try:
        import comfy.model_management as mm
        return mm.get_torch_device()
    except Exception:
        return torch.device("cuda" if torch.cuda.is_available() else "cpu")


def _save_jpg(arr, prefix, name, max_w):
    img = Image.fromarray((arr.clamp(0, 1) * 255).round().byte().numpy())
    if img.width > max_w:
        img = img.resize((max_w, max(1, int(img.height * max_w / img.width))), Image.LANCZOS)
    fn = f"{prefix}_{name}.jpg"
    img.save(os.path.join(folder_paths.get_temp_directory(), fn), quality=95, subsampling=0)
    return {"filename": fn, "subfolder": "", "type": "temp"}


def _face_box(frame, i, mask_in, area, box, n):
    """Return (x0,y0,x1,y1) fractions for the face crop (top 35% of the people box)."""
    h, w, _ = frame.shape
    if mask_in is not None:
        m = mask_in
        m = m[0] if m.dim() == 3 and m.shape[0] == 1 else (m[min(i, m.shape[0] - 1)] if m.dim() == 3 else m)
        ys, xs = torch.nonzero(m > 0.5, as_tuple=True)
        if len(ys):
            mh, mw = m.shape
            x0, x1 = xs.min().item() / mw, (xs.max().item() + 1) / mw
            y0, y1 = ys.min().item() / mh, (ys.max().item() + 1) / mh
            return x0, y0, x1, y0 + 0.35 * (y1 - y0)
    if area == AREA_BOX:
        bx, by, bw, bh = [float(v) / 100.0 for v in box]
        return bx, by, min(1.0, bx + bw), by + 0.35 * bh
    # whole frame: centre the crop on skin found in the upper part of the frame
    t = frame.permute(2, 0, 1).unsqueeze(0)
    m = skin_mask(t)[0, 0]
    m[int(h * 0.65):] = 0
    s = float(m.sum())
    if s > 50:
        yy, xx = torch.meshgrid(torch.arange(h), torch.arange(w), indexing="ij")
        cx, cy = float((m * xx).sum() / s) / w, float((m * yy).sum() / s) / h
    else:
        cx, cy = 0.5, 0.3
    return max(0, cx - 0.15), max(0, cy - 0.15), min(1, cx + 0.15), min(1, cy + 0.15)


def _crop(frame, fb):
    h, w, _ = frame.shape
    x0, y0, x1, y1 = fb
    return frame[int(y0 * h):max(int(y1 * h), int(y0 * h) + 8), int(x0 * w):max(int(x1 * w), int(x0 * w) + 8)]


def build_gallery(before, after, idxs, mask_in, area, box, n):
    prefix = f"neron_cs_{uuid.uuid4().hex[:8]}"
    items, tones = [], []
    for i in idxs:
        fb = _face_box(before[i], i, mask_in, area, box, n)
        tb = skin_tone(before[i], fb)
        ta = skin_tone(after[i], fb)
        tones.append(tb)
        items.append({
            "index": i, "pct": round(100.0 * i / max(1, n - 1)),
            "before": _save_jpg(before[i], prefix, f"{i}_b", 1920),
            "after": _save_jpg(after[i], prefix, f"{i}_a", 1920),
            "face_before": _save_jpg(_crop(before[i], fb), prefix, f"{i}_fb", 720),
            "face_after": _save_jpg(_crop(after[i], fb), prefix, f"{i}_fa", 720),
            "tone_before": None if tb is None else [round(v, 4) for v in tb[:3]],
            "tone_after": None if ta is None else [round(v, 4) for v in ta[:3]],
            "flag": False,
        })
    valid = [t for t in tones if t is not None]
    if len(valid) >= 3:
        lum = lambda t: 0.299 * t[0] + 0.587 * t[1] + 0.114 * t[2]
        chroma = lambda t: (t[0] / max(1e-4, t[0] + t[1] + t[2]), t[1] / max(1e-4, t[0] + t[1] + t[2]))
        med_l = float(np.median([lum(t) for t in valid]))
        med_c = (float(np.median([chroma(t)[0] for t in valid])), float(np.median([chroma(t)[1] for t in valid])))
        for it, t in zip(items, tones):
            if t is None:
                continue
            c = chroma(t)
            dl = abs(lum(t) - med_l)
            dc = ((c[0] - med_c[0]) ** 2 + (c[1] - med_c[1]) ** 2) ** 0.5
            it["flag"] = bool(dl > 0.06 or dc > 0.02)
    return {"items": items, "frames": n,
            "w": int(before.shape[2]), "h": int(before.shape[1]),
            "box": [float(v) for v in box] if area == AREA_BOX else None}
