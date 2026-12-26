"""Reference colour control and optional local detail enhancement for the driving video."""
import logging
import os

import torch
import torch.nn.functional as F

log = logging.getLogger("Neron.Animate")


def colour_stats(frames):
    # A sparse sample keeps the analysis cost independent of output resolution.
    rgb = frames[:, ::max(1, frames.size(1)//72), ::max(1, frames.size(2)//72), :3]
    rgb = rgb.reshape(len(frames), -1, 3).float().cpu()
    y = rgb @ rgb.new_tensor([.2126, .7152, .0722])
    lo, hi, peak = torch.quantile(y, y.new_tensor([.08, .92, .985]), dim=1)
    chroma = rgb - y.unsqueeze(-1)
    return y.mean(1), hi-lo, peak, chroma.mean(1), chroma.abs().mean((1, 2))


def match_reference(frames, target, strength, previous=None):
    """Correct only the new block. Never update the target from generated frames."""
    mean, span, high, tint, saturation = colour_stats(frames)
    ref_mean, ref_span, ref_high, ref_tint, ref_sat = target
    # Avoid stretching low contrast scenes. Lift high contrast shadows before compressing highlights.
    gain = ((ref_span + .08) / (span + .08)).clamp(.63, 1.12)
    shift = (ref_mean - mean).clamp(-.22, .12)
    balance = (ref_tint - tint).clamp(-.065, .065)
    sat = ((ref_sat + .04) / (saturation + .04)).clamp(.72, 1.12)
    excess = (mean + shift + (high - mean)*gain - ref_high - .015).clamp(0, .12)
    values = torch.cat([torch.stack([gain-1, shift, sat-1, excess, mean], 1), balance], 1)
    # Smooth correction parameters, never the pictures (motion stays sharp).
    v = values.T.unsqueeze(0)
    v = F.avg_pool1d(F.pad(v, (4, 4), mode="replicate"), 9, stride=1)[0].T
    for start in range(0, len(frames), 4):
        rgb = frames[start:start+4, ..., :3]
        a = v[start:start+4, None, None, :].to(rgb)
        y = (rgb @ rgb.new_tensor([.2126, .7152, .0722])).unsqueeze(-1)
        delta = (y - a[..., 4:5])*a[..., :1] + a[..., 1:2]
        delta -= a[..., 3:4] * ((y-.55)/.4).clamp(0, 1).square()
        rgb.add_(delta + (rgb-y)*a[..., 2:3] + a[..., 5:], alpha=strength).clamp_(0, 1)
    if previous is not None:
        # Ease only the colour difference at a join. Blending pixels would ghost moving subjects.
        prev_mean, _, _, prev_tint, _ = colour_stats(previous)
        first_mean, _, _, first_tint, _ = colour_stats(frames[:1])
        step = (prev_mean-first_mean).clamp(-.055, .055)
        tint_step = (prev_tint-first_tint).clamp(-.018, .018)
        n = min(10, len(frames))
        fade = torch.linspace(1, 0, n, device=frames.device, dtype=frames.dtype)
        correction = (step+tint_step).to(frames)*strength
        frames[:n, ..., :3].add_(fade[:,None,None,None].square()*correction).clamp_(0,1)
    after = colour_stats(frames[-1:])
    log.info("[Neron Animate] last frame luminance %.3f → %.3f, reference %.3f; contrast %.3f → %.3f, reference %.3f",
             mean[-1], after[0][0], ref_mean[0], span[-1], after[1][0], ref_span[0])


def face_detector(width, height):
    import folder_paths
    roots = [os.path.dirname(p) for p in folder_paths.get_folder_paths("vae")] + [folder_paths.models_dir]
    paths = [os.path.join(root, "neron_face", "yunet.onnx") for root in roots]
    path = next((p for p in paths if os.path.isfile(p)), None)
    if not path:
        log.warning("[Neron Animate] YuNet missing; using native motion guidance")
        return None
    try:
        import cv2
    except ImportError:
        log.warning("[Neron Animate] OpenCV missing; using native motion guidance")
        return None
    try:
        return cv2.FaceDetectorYN.create(path, "", (width, height), .72, .3, 500)
    except (AttributeError, cv2.error) as exc:
        log.warning("[Neron Animate] YuNet disabled: %s", exc)
        return None


def enhance_expression(frames, detector):
    """Emphasise local luminance detail around donor landmarks without copying donor pixels to the result."""
    import cv2
    import numpy as np
    count = 0
    for frame in frames:
        rgb = frame.numpy()
        bgr = cv2.cvtColor((rgb*255).clip(0,255).astype(np.uint8), cv2.COLOR_RGB2BGR)
        _, faces = detector.detect(bgr)
        if faces is None:
            continue
        face = max(faces, key=lambda f: f[2]*f[3])
        x, y, w, h = face[:4].astype(int)
        if min(w,h) < 20:
            continue
        left, top = max(x,0), max(y,0)
        roi = rgb[top:y+h, left:x+w, :3]
        if not roi.size:
            continue
        mask = np.zeros(roi.shape[:2], np.float32)
        points = face[4:14].reshape(5,2) - [left,top]
        for point in (points[0], points[1], (points[3]+points[4])*.5):
            cv2.ellipse(mask, tuple(point.astype(int)), (w//4,h//7), 0, 0, 360, 1., -1)
        mask = cv2.GaussianBlur(mask, (0,0), max(1.,w*.06))
        lum = cv2.cvtColor(roi, cv2.COLOR_RGB2GRAY)
        detail = lum - cv2.GaussianBlur(lum, (0,0), max(.8,w*.025))
        roi += (mask * (.45*detail).clip(-.055,.055))[...,None]
        np.clip(roi,0,1,out=roi)
        count += 1
    return count
