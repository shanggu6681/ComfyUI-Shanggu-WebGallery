"""Audio processing for the main block: gain, low-cut, normalize, fades."""
import torch


def _low_cut(w, sr, hz):
    # smooth high-pass in the frequency domain (no extra dependencies)
    n = w.shape[-1]
    spec = torch.fft.rfft(w, dim=-1)
    f = torch.fft.rfftfreq(n, d=1.0 / sr).to(w.device)
    r = (f / max(1.0, float(hz))).clamp_min(1e-6)
    gain = (r ** 4) / (1.0 + r ** 4)          # 4th-order-like slope
    return torch.fft.irfft(spec * gain, n=n, dim=-1)


def process_audio(audio, gain_db, normalize, low_cut_hz, fade_in, fade_out):
    if audio is None:
        return None
    w = audio["waveform"].float().clone()          # [B,C,T]
    sr = int(audio["sample_rate"])
    t = w.shape[-1]
    if low_cut_hz and low_cut_hz > 0:
        w = _low_cut(w, sr, low_cut_hz)
    if abs(gain_db) > 1e-6:
        w = w * (10.0 ** (gain_db / 20.0))
    if normalize:
        peak = float(w.abs().max())
        if peak > 1e-6:
            w = w * (0.891 / peak)                 # peak at -1 dBFS
    fi, fo = int(fade_in * sr), int(fade_out * sr)
    if fi > 0:
        fi = min(fi, t)
        w[..., :fi] = w[..., :fi] * torch.linspace(0, 1, fi)
    if fo > 0:
        fo = min(fo, t)
        w[..., t - fo:] = w[..., t - fo:] * torch.linspace(1, 0, fo)
    return {"waveform": w.clamp(-1, 1), "sample_rate": sr}
