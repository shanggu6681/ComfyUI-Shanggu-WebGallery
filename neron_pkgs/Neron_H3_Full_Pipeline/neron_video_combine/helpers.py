# -*- coding: utf-8 -*-
"""Минимальные помощники для Neron Video Combine (вырезаны из Audio Studio)."""
import re
import shutil
import subprocess

import numpy as np

SAMPLE_RATE = 44100


def _num(value, default, lo, hi):
    try:
        value = float(value)
    except Exception:
        value = default
    if value != value:  # NaN
        value = default
    return max(lo, min(hi, value))


def _ffmpeg_exe():
    exe = shutil.which("ffmpeg")
    if not exe:
        try:
            import imageio_ffmpeg
            exe = imageio_ffmpeg.get_ffmpeg_exe()
        except Exception:
            exe = None
    return exe


def _resample(data, sr, target):
    try:
        import torch
        import torchaudio
        tensor = torch.from_numpy(np.ascontiguousarray(data.T))
        tensor = torchaudio.functional.resample(tensor, sr, target)
        return np.ascontiguousarray(tensor.numpy().T, dtype=np.float32)
    except Exception:
        n_new = max(1, int(round(len(data) * target / sr)))
        x_old = np.linspace(0.0, 1.0, len(data), endpoint=False)
        x_new = np.linspace(0.0, 1.0, n_new, endpoint=False)
        channels = [np.interp(x_new, x_old, data[:, c]) for c in range(data.shape[1])]
        return np.stack(channels, axis=1).astype(np.float32)


def audio_to_stereo(audio):
    """AUDIO из ComfyUI -> массив (отсчёты, 2) с частотой 44100."""
    wf = audio["waveform"]
    arr = wf.detach().cpu().numpy() if hasattr(wf, "detach") else np.asarray(wf)
    arr = np.asarray(arr, dtype=np.float32)
    if arr.ndim == 3:
        arr = arr[0]
    if arr.ndim == 1:
        arr = arr[None, :]
    data = arr.T
    if data.shape[1] == 1:
        data = np.repeat(data, 2, axis=1)
    else:
        data = data[:, :2]
    sr = int(audio.get("sample_rate", SAMPLE_RATE))
    if sr != SAMPLE_RATE and len(data):
        data = _resample(data, sr, SAMPLE_RATE)
    return np.ascontiguousarray(data, dtype=np.float32)


def _clip_len(path):
    """Длительность видео в секундах (0.0, если определить не удалось)."""
    try:
        import av
        with av.open(path) as c:
            vs = next((x for x in c.streams if x.type == "video"), None)
            if vs is not None:
                dur = None
                if vs.duration is not None and vs.time_base is not None:
                    dur = float(vs.duration * vs.time_base)
                if not dur and c.duration:
                    dur = float(c.duration) / 1_000_000.0
                if not dur and vs.frames:
                    rate = vs.average_rate or vs.guessed_rate
                    fps = float(rate) if rate else 24.0
                    dur = float(vs.frames) / fps
                if dur:
                    return float(dur)
    except Exception:
        pass
    exe = _ffmpeg_exe()
    if exe:
        try:
            r = subprocess.run([exe, "-hide_banner", "-i", path],
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            txt = r.stderr.decode("utf-8", "ignore")
            m = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", txt)
            if m:
                return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))
        except Exception:
            pass
    return 0.0
