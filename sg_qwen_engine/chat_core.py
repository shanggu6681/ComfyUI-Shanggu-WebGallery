# -*- coding: utf-8 -*-
"""从 ComfyUI-QwenVL-Mod/chat_service.py 摘出的纯函数（MiniMax H3 输出归一化）。
声明的模块名保持自包含，供内置 Qwen 引擎（VL / GGUF）直接 import。"""
import re

MINIMAX_I2VA_BINDING = "For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced."


def _is_minimax_i2va(preset_name, has_image=False):
    name = str(preset_name or "").lower()
    return has_image and "minimax" in name and "r2va" not in name and "fl2va" not in name and "h3-image" not in name


def ensure_i2va_binding(text, preset_name, has_image=False):
    """Ensure MiniMax H3 I2VA outputs include the required reference binding
    line. FL2VA/R2VA presets use their own alignment format and are excluded."""
    if not _is_minimax_i2va(preset_name, has_image):
        return text
    if MINIMAX_I2VA_BINDING in text:
        return text
    return f"{MINIMAX_I2VA_BINDING}\n\n{text.lstrip()}"


def _fl2va_alignment_line(text, duration):
    """Synthesize the FL2VA reference-alignment header when the model dropped it."""
    seconds = None
    if duration:
        match = re.search(r"(\d+(?:\.\d+)?)", str(duration))
        if match:
            seconds = float(match.group(1))
    if seconds is None:
        marks = [float(v) for v in re.findall(r"(\d+(?:\.\d+)?)\s*-?\s*second mark", text)]
        if marks:
            seconds = max(marks)
    if seconds is None:
        return None
    return (
        "How the reference pictures align with the target video — "
        "Picture 1 (from [Shot 1]) aligns with the 0.00-second mark of the target video; "
        f"Picture 2 (from [Shot 1]) aligns with the {seconds:.2f}-second mark of the target video."
    )


def normalize_minimax_output(text, preset_name, has_image=False, duration=None):
    """Remove stray preface / duplicated shot blocks before the real prompt body
    and ensure the required reference alignment line is present.

    MiniMax H3 presets expect the output to start directly with the mode's
    header (I2VA binding / FL2VA alignment line / nothing for T2VA), followed
    by `integrated_multimodal_description:`, `overall_soundscape:` and
    `non_diegetic_music:`. Anything else before the first body label is noise."""
    if not preset_name or "MiniMax" not in preset_name:
        return text
    label = "integrated_multimodal_description:"
    idx = text.find(label)
    if idx < 0:
        return ensure_i2va_binding(text, preset_name, has_image)

    head, tail = text[:idx], text[idx:]
    marker = None
    if "FL2VA" in preset_name or "R2VA" in preset_name:
        marker = "reference pictures"
    elif has_image:
        marker = "For the target video"

    prefix = ""
    if _is_minimax_i2va(preset_name, has_image):
        prefix = MINIMAX_I2VA_BINDING + "\n\n"
    elif marker:
        for line in head.splitlines():
            if marker.lower() in line.lower():
                prefix = line.strip() + "\n\n"
                break
    if not prefix and "FL2VA" in preset_name:
        synthesized = _fl2va_alignment_line(text, duration)
        if synthesized:
            prefix = synthesized + "\n\n"
    return ensure_i2va_binding(prefix + tail.lstrip(), preset_name, has_image)
