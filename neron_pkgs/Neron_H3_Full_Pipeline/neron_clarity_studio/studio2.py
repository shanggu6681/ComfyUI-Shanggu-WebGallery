"""Two-block Clarity Studio: frames block (editor) -> one bus wire -> main block (video + audio)."""
import json

import torch

from .nodes import (ExecutionBlocker, MARGIN, CHUNK, AREA_ALL, AREA_BOX, _device,
                    build_gallery, stabilize, deflicker, make_region_mask)
from .grade import grade
from .processing import FLICK_HALF
from . import relay
from .cards import parse_state, effective, params_at, DEFAULT_STATE
from .audio import process_audio

BUS = "NERON_BUS"
MODE_PREVIEW = "Кадры (превью) / Frames (preview)"
MODE_FULL = "Всё видео / Whole video"
CARRY_HOLD = "С кадра и дальше / From the frame onward"
CARRY_SMOOTH = "Плавно между кадрами / Smooth between frames"


class NeronFrameGrade:
    """Editor block: cards with sliders under every frame. Only outputs the settings on the bus."""
    CATEGORY = "Neron/Video"
    FUNCTION = "run"
    RETURN_TYPES = (BUS,)
    RETURN_NAMES = ("bus",)

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"cards_json": ("STRING", {"default": json.dumps(DEFAULT_STATE)})}}

    def run(self, cards_json):
        return (json.dumps(parse_state(cards_json)),)


def _process(frames, lo, hi, p, rows, smooth, mask_in, box):
    n, h, w, _ = frames.shape
    a, b = max(0, lo - MARGIN), min(n, hi + MARGIN)
    dev = _device()
    seg = frames[a:b].to(dev, dtype=torch.float32)
    if p["stabilize"]:
        judged = None
        if p.get("judge", True):
            # «Судья»: frames the deflicker will look at get motion-compensated stabilisation
            jl, jh = max(a, lo - FLICK_HALF), min(b, hi + FLICK_HALF)
            judged = relay.judge(seg, a, jl, jh, frames, p["stab_strength"])
            if judged is not None:
                seg = seg.clone()
                seg[jl - a:jh - a] = judged
        if judged is None:
            seg = stabilize(seg, p["stab_strength"])
    if p["deflicker"]:
        seg = deflicker(seg, p["deflick_strength"])
    region = None
    if mask_in is not None or p["area"] == AREA_BOX:
        full = make_region_mask(n, h, w, dev, p["area"], box, mask_in)
        region = None if full is None else full[a:b]
    outs = []
    for j in range(lo - a, hi - a):
        pj = {**p, **params_at(j + a, rows, smooth)}
        rj = None if region is None else region[j:j + 1]
        g = grade(seg[j:j + 1], pj, rj)
        if pj.get("edge", 0) > 0:  # «Огранка» from the frame cards: contours only, no halos, skin left alone
            g = relay.edge_sharpen(g, pj["edge"], p["skin_protect"], rj)
        outs.append(g)
    return torch.cat(outs, 0).cpu()


# Last video each main block received, kept in RAM so "Apply to whole video" can finish the job
# WITHOUT re-running the generator: the apply button queues only this block + its save nodes,
# with the video/audio links dropped, and the block picks the video up from here.
_STASH = {}
_STASH_VER = [0]


class NeronClarityMain:
    """Main block: video + audio in, apply to the chosen frames or the whole video, audio processing."""
    CATEGORY = "Neron/Video"
    FUNCTION = "run"
    OUTPUT_NODE = True
    RETURN_TYPES = ("IMAGE", "AUDIO", "IMAGE")
    RETURN_NAMES = ("image", "audio", "last_frame")

    @classmethod
    def IS_CHANGED(cls, **kwargs):
        # a new stashed video or a fresh apply click (run_nonce) must invalidate a cached run
        return "%s:%s" % (_STASH_VER[0], kwargs.get("run_nonce") or "")

    @classmethod
    def INPUT_TYPES(cls):
        f = lambda d, lo, hi, s: ("FLOAT", {"default": d, "min": lo, "max": hi, "step": s})
        return {
            "required": {
                "mode": ([MODE_PREVIEW, MODE_FULL], {"default": MODE_PREVIEW}),
                "carry": ([CARRY_HOLD, CARRY_SMOOTH], {"default": CARRY_HOLD}),
                "stabilize": ("BOOLEAN", {"default": True}),
                "stab_strength": f(0.35, 0.0, 1.0, 0.05),
                "deflicker": ("BOOLEAN", {"default": True}),
                "deflick_strength": f(0.5, 0.0, 1.0, 0.05),
                "skin_protect": f(0.7, 0.0, 1.0, 0.05),
                "area": ([AREA_ALL, AREA_BOX], {"default": AREA_ALL}),
                "box_x": f(20.0, 0.0, 100.0, 1.0),
                "box_y": f(5.0, 0.0, 100.0, 1.0),
                "box_w": f(60.0, 1.0, 100.0, 1.0),
                "box_h": f(90.0, 1.0, 100.0, 1.0),
                "audio_gain_db": f(0.0, -24.0, 24.0, 0.5),
                "audio_normalize": ("BOOLEAN", {"default": False}),
                "audio_low_cut": f(0.0, 0.0, 400.0, 5.0),
                "audio_fade_in": f(0.0, 0.0, 10.0, 0.1),
                "audio_fade_out": f(0.0, 0.0, 10.0, 0.1),
                "preview_count": ("INT", {"default": 10, "min": 2, "max": 40, "step": 1}),
            },
            "optional": {
                "image": ("IMAGE",),
                "audio": ("AUDIO",),
                "frame_bus": (BUS,),
                "people_mask": ("MASK",),
                "frames_list": ("STRING", {"default": ""}),
                # new widgets go LAST so workflows saved with older versions keep their values in place
                "judge": ("BOOLEAN", {"default": True, "tooltip":
                          "运动判定：比对当前帧与沿运动方向的相邻帧，消除纹理抖动而不影响真实运动。模型（约 20MB）首次运行时自动下载。"}),
                # unique stamp per button click: forces caching to re-run and re-save the result
                "run_nonce": ("STRING", {"default": ""}),
                # «Огранка» moved to the frame cards (key "edge"), so it is edited per frame and shows live.
            },
            "hidden": {"unique_id": "UNIQUE_ID"},
        }

    def run(self, mode, carry, stabilize, stab_strength, deflicker, deflick_strength,
            skin_protect, area, box_x, box_y, box_w, box_h, audio_gain_db, audio_normalize,
            audio_low_cut, audio_fade_in, audio_fade_out, preview_count=10, image=None, audio=None,
            frame_bus=None, people_mask=None, frames_list="", unique_id=None, judge=True, **_legacy):
        key = str(unique_id)
        fresh = image is not None
        if ExecutionBlocker is None:
            raise RuntimeError("ComfyUI слишком старый для блока Clarity (нет ExecutionBlocker): обновите ComfyUI. / "
                               "ComfyUI is too old for Clarity (no ExecutionBlocker): update ComfyUI.")
        if image is not None:
            _STASH.clear()  # keep only the newest video in RAM
            _STASH[key] = (image, audio, people_mask)
            _STASH_VER[0] += 1
        else:
            if key not in _STASH:
                raise ValueError("Нет видео в памяти блока: сначала запустите генерацию (Run), "
                                 "дождитесь кадров, потом жмите «Применить ко всему видео». / "
                                 "No video in memory: run the generation first, then press Apply.")
            image, audio, people_mask = _STASH[key]
        p = dict(stabilize=stabilize, stab_strength=stab_strength, deflicker=deflicker,
                 deflick_strength=deflick_strength, skin_protect=skin_protect, area=area,
                 judge=judge)
        box = (box_x, box_y, box_w, box_h)
        n = image.shape[0]
        if people_mask is not None and people_mask.dim() == 3 and people_mask.shape[0] not in (1, n):
            raise ValueError(f"people_mask has {people_mask.shape[0]} frames but the video has {n}.")
        state = parse_state(frame_bus)
        rows = effective(state)
        smooth = carry == CARRY_SMOOTH
        # frames pulled out for the editor: evenly spaced across the whole video, first and last included
        k = max(2, min(int(preview_count), n))
        idxs = sorted({int(round(j * (n - 1) / (k - 1))) for j in range(k)}) if n > 1 else [0]
        skipped = []
        # expert: explicit 1-based frame numbers ("1, 5, 12") replace the even spacing;
        # numbers beyond the video are reported as skipped, never guessed.
        wanted = [int(t) for t in str(frames_list or "").replace(";", ",").replace(" ", ",").split(",")
                  if t.strip().isdigit() and int(t) >= 1]
        if wanted:
            valid = sorted({t - 1 for t in wanted if t - 1 < n})
            skipped = sorted({t for t in wanted if t - 1 >= n})
            if valid:
                idxs = valid

        # A run that brings a fresh video from the generator ALWAYS stops at the frames, whatever the
        # mode widget says: nothing (video, last frame) may reach the save nodes before the edits.
        # The whole video is processed only by "Apply to whole video", which arrives without the image link.
        # Preview mode stops at the frames; "Whole video" mode renders straight through, even on a
        # fresh generation, so the video and the last frame reach the save nodes in one run.
        if mode == MODE_PREVIEW:
            after = {i: _process(image, i, i + 1, p, rows, smooth, people_mask, box)[0] for i in idxs}
            g = build_gallery(image, after, idxs, people_mask, area, box, n)
            g.update(mode="preview", skipped=skipped)
            ui = {"neron_frames": [g]}
            blk = ExecutionBlocker(None)
            return {"ui": ui, "result": (blk, blk, blk)}

        out = torch.empty_like(image, dtype=torch.float32)
        for lo in range(0, n, CHUNK):
            hi = min(n, lo + CHUNK)
            out[lo:hi] = _process(image, lo, hi, p, rows, smooth, people_mask, box)
        after = {i: out[i] for i in idxs}
        g = build_gallery(image, after, idxs, people_mask, area, box, n)
        g.update(mode="full", skipped=skipped)
        aud = process_audio(audio, audio_gain_db, audio_normalize, audio_low_cut, audio_fade_in, audio_fade_out)
        return {"ui": {"neron_frames": [g]}, "result": (out, aud, out[-1:])}


NODE_CLASS_MAPPINGS = {"NeronClarityMain": NeronClarityMain, "NeronFrameGrade": NeronFrameGrade}
NODE_DISPLAY_NAME_MAPPINGS = {"NeronClarityMain": "🎛 Neron Clarity — основной блок / Main",
                              "NeronFrameGrade": "🎞 Neron Clarity — кадры / Frames"}
