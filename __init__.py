# -*- coding: utf-8 -*-
"""ComfyUI-Shanggu-WebGallery —— 三个节点：网页图库选图器 + Qwen 扩图草图 + RelayVSR 超分。

选图器：输入任意网页 / JSON API 地址 -> 滚动浏览缩略图 -> 点选 -> 等价于 LoadImage。
草图节点：9:16 竖图 -> 16:9 低像素草图（Qwen2.1 outpaint），再交给 MOSS 重绘。
超分节点：RelayVSR 2x/4x 一键放大，模型/VAE 界面可见。
"""
import os
import sys

_HERE = os.path.dirname(os.path.abspath(__file__))
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)

from sg_nodes import NODE_CLASS_MAPPINGS, NODE_DISPLAY_NAME_MAPPINGS  # noqa: E402
import sg_qwen_outpaint  # noqa: E402
NODE_CLASS_MAPPINGS.update(sg_qwen_outpaint.NODE_CLASS_MAPPINGS)  # noqa: E402
NODE_DISPLAY_NAME_MAPPINGS.update(sg_qwen_outpaint.NODE_DISPLAY_NAME_MAPPINGS)  # noqa: E402
import sg_resolution  # noqa: E402
NODE_CLASS_MAPPINGS.update(sg_resolution.NODE_CLASS_MAPPINGS)  # noqa: E402
NODE_DISPLAY_NAME_MAPPINGS.update(sg_resolution.NODE_DISPLAY_NAME_MAPPINGS)  # noqa: E402
import sg_qwen_faceswap  # noqa: E402
NODE_CLASS_MAPPINGS.update(sg_qwen_faceswap.NODE_CLASS_MAPPINGS)  # noqa: E402
NODE_DISPLAY_NAME_MAPPINGS.update(sg_qwen_faceswap.NODE_DISPLAY_NAME_MAPPINGS)  # noqa: E402
import sg_relay_vsr  # noqa: E402
NODE_CLASS_MAPPINGS.update(sg_relay_vsr.NODE_CLASS_MAPPINGS)  # noqa: E402
NODE_DISPLAY_NAME_MAPPINGS.update(sg_relay_vsr.NODE_DISPLAY_NAME_MAPPINGS)  # noqa: E402
import sg_group_switch  # noqa: E402
NODE_CLASS_MAPPINGS.update(sg_group_switch.NODE_CLASS_MAPPINGS)  # noqa: E402
NODE_DISPLAY_NAME_MAPPINGS.update(sg_group_switch.NODE_DISPLAY_NAME_MAPPINGS)  # noqa: E402
import sg_save_image  # noqa: E402
NODE_CLASS_MAPPINGS.update(sg_save_image.NODE_CLASS_MAPPINGS)  # noqa: E402
NODE_DISPLAY_NAME_MAPPINGS.update(sg_save_image.NODE_DISPLAY_NAME_MAPPINGS)  # noqa: E402
import sg_multi_save  # noqa: E402
NODE_CLASS_MAPPINGS.update(sg_multi_save.NODE_CLASS_MAPPINGS)  # noqa: E402
NODE_DISPLAY_NAME_MAPPINGS.update(sg_multi_save.NODE_DISPLAY_NAME_MAPPINGS)  # noqa: E402
import sg_lora_loader  # noqa: E402
NODE_CLASS_MAPPINGS.update(sg_lora_loader.NODE_CLASS_MAPPINGS)  # noqa: E402
NODE_DISPLAY_NAME_MAPPINGS.update(sg_lora_loader.NODE_DISPLAY_NAME_MAPPINGS)  # noqa: E402
import sg_note_card  # noqa: E402
NODE_CLASS_MAPPINGS.update(sg_note_card.NODE_CLASS_MAPPINGS)  # noqa: E402
NODE_DISPLAY_NAME_MAPPINGS.update(sg_note_card.NODE_DISPLAY_NAME_MAPPINGS)  # noqa: E402
import sg_qwen_forge  # noqa: E402
NODE_CLASS_MAPPINGS.update(sg_qwen_forge.NODE_CLASS_MAPPINGS)  # noqa: E402
NODE_DISPLAY_NAME_MAPPINGS.update(sg_qwen_forge.NODE_DISPLAY_NAME_MAPPINGS)  # noqa: E402
import sg_server  # noqa: E402,F401  (导入即注册 /sg_gallery/* 路由)

# ---------- 并入 Neron 四个包（Neron_Animate / Neron_H3_Fast / Neron_H3_Full_Pipeline / Neron_Image） ----------
import sg_neron_zh  # noqa: E402
from neron_pkgs import Neron_Animate as _neron_animate  # noqa: E402
from neron_pkgs import Neron_H3_Fast as _neron_h3_fast  # noqa: E402
from neron_pkgs import Neron_H3_Full_Pipeline as _neron_h3_full  # noqa: E402
from neron_pkgs import Neron_Image as _neron_image  # noqa: E402

for _pkg in (_neron_animate, _neron_h3_fast, _neron_h3_full, _neron_image):
    NODE_CLASS_MAPPINGS.update(getattr(_pkg, "NODE_CLASS_MAPPINGS", {}))
    NODE_DISPLAY_NAME_MAPPINGS.update(getattr(_pkg, "NODE_DISPLAY_NAME_MAPPINGS", {}))

# 补齐未在原包 NODE_CLASS_MAPPINGS 中登记、但前端仍在用的模型选择节点
if hasattr(_neron_h3_full.neron_h3_engine_v2.nodes, "NeronH3ModelsV2"):
    NODE_CLASS_MAPPINGS["NeronH3ModelsV2"] = _neron_h3_full.neron_h3_engine_v2.nodes.NeronH3ModelsV2

# 显示名细致汉化（保留原 type 名，旧工作流不受影响；名称含 Shanggu 便于搜索）
for _key, _zh in sg_neron_zh.DISPLAY_NAMES_ZH.items():
    if _key in NODE_CLASS_MAPPINGS:
        NODE_DISPLAY_NAME_MAPPINGS[_key] = _zh
sg_neron_zh.localize_neron_classes(NODE_CLASS_MAPPINGS)

WEB_DIRECTORY = "./js"

__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]

print("[ShangguWebGallery] 节点已加载: 网页图库选图器 / Qwen扩图草图 / 分辨率选择器 / Qwen换脸 / Qwen Forge(带mmproj选择) / RelayVSR超分 / 组开关 / 保存图像 / 多图像保存 / LoRA加载器 / 说明卡片 / Neron四包(全中文+模型下拉)")
