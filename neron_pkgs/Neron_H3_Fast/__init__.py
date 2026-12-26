# -*- coding: utf-8 -*-
"""⚡ Neron H3 Fast — быстрый движок MiniMax H3: промпт (+ кадр) → видео со звуком.
Одна нода, без обвязки: только генерация. / Fast MiniMax H3 engine: generation only."""
from .fast_engine import NODE_CLASS_MAPPINGS, NODE_DISPLAY_NAME_MAPPINGS

WEB_DIRECTORY = "./web"

__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]
