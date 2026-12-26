# -*- coding: utf-8 -*-
"""Neron H3 Full Pipeline — ComfyUI custom node package.

Один пакет для ComfyUI Manager / Comfy Registry:
  * neron_h3_engine_v2     — Neron H3 Engine v2, Neron H3 LoRA Stack v2
  * neron_autoprompter_studio — AutoPrompter + камера (LLM-бэкенд внутри)
  * neron_clarity_studio   — Neron Clarity Main + Frames
  * neron_video_combine    — Neron Video Combine
  * NeronTheme             — Neron Theme
  * Промт (NeronPromptText) — текстовое поле для идеи ролика
"""
from . import neron_h3_engine_v2
from . import neron_autoprompter_studio
from . import neron_clarity_studio
from . import neron_video_combine
from . import NeronTheme


class NeronPromptText:
    """Поле для идеи ролика (замена внешней ноды CR Prompt Text)."""

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"prompt": ("STRING", {"multiline": True, "default": ""})}}

    RETURN_TYPES = ("STRING", "STRING")
    RETURN_NAMES = ("prompt", "show_help")
    FUNCTION = "run"
    CATEGORY = "Neron/Text"

    def run(self, prompt):
        return (str(prompt or ""), "")


NODE_CLASS_MAPPINGS = {}
NODE_DISPLAY_NAME_MAPPINGS = {}
for _module in (neron_h3_engine_v2, neron_autoprompter_studio, neron_clarity_studio,
                neron_video_combine, NeronTheme):
    NODE_CLASS_MAPPINGS.update(getattr(_module, "NODE_CLASS_MAPPINGS", {}))
    NODE_DISPLAY_NAME_MAPPINGS.update(getattr(_module, "NODE_DISPLAY_NAME_MAPPINGS", {}))

NODE_CLASS_MAPPINGS["NeronPromptText"] = NeronPromptText
NODE_DISPLAY_NAME_MAPPINGS["NeronPromptText"] = "Промт"

WEB_DIRECTORY = "./web"

__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]
