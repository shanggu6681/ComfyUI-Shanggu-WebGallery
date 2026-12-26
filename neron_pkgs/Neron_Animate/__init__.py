# -*- coding: utf-8 -*-
"""🎬 Neron Animate — оживление фото: фото персонажа + видео-донор → персонаж повторяет движение (Wan Animate 2).
Свой пакет: ни от одной другой папки Neron не зависит (кнопка «👁 Опиши фото» лишь по возможности
пользуется llama-server и Qwen3.5-9B, если они уже стоят в ComfyUI, — но может и не быть; студия кадров
и полировка Clarity тоже по возможности берут ядро из neron-h3-full-pipeline, если оно есть)."""
from .node import NODE_CLASS_MAPPINGS, NODE_DISPLAY_NAME_MAPPINGS
from . import downloader
from . import caption
from . import studio

downloader.register_routes()
caption.register_routes()
studio.register_routes()

WEB_DIRECTORY = "./web"
__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]
