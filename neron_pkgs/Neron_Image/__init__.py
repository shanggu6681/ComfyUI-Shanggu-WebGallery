# -*- coding: utf-8 -*-
"""Shanggu 并入的 Neron Image（Krea 2 文生图 + 编辑 + 改尺寸）。

只注册 NeronImage 节点与其下载路由；主题节点 NeronThemeStudio 由
Neron_H3_Full_Pipeline/NeronTheme 统一提供，避免同名重复注册。
"""
from . import downloader, node

downloader.register_routes()

NODE_CLASS_MAPPINGS = dict(node.NODE_CLASS_MAPPINGS)
NODE_DISPLAY_NAME_MAPPINGS = dict(node.NODE_DISPLAY_NAME_MAPPINGS)
__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS"]
