# -*- coding: utf-8 -*-
"""Neron AutoPrompter Studio: «AutoPrompter + камера» + установка «всё сама» + интерфейс."""
from .node import NeronAutoPrompterStudioV2
from . import routes  # noqa: F401  (регистрирует /neron_ap/*)

NODE_CLASS_MAPPINGS = {
    "NeronAutoPrompterStudioV2": NeronAutoPrompterStudioV2,
}
NODE_DISPLAY_NAME_MAPPINGS = {
    "NeronAutoPrompterStudioV2": "🎬 AutoPrompter + камера",
}
WEB_DIRECTORY = "./web"
__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]
