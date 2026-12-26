# -*- coding: utf-8 -*-
"""分辨率选择器 (Shanggu)：与 ComfyUI 核心的 Resolution Selector 同款算法。

区别只在「宽高比」的取值：
- 核心节点（以及 MaxedOut 的为空 latent 版本）只能选带英文注释的 "16:9 (Widescreen)"，
  想填简写 "16:9" 时对不上；
- 本节点下拉列表直接用简写 "16:9"、"9:16"、"21:9"…，并且在被连线喂值时，
  带注释（"16:9 (Widescreen)"、"1:1 (Square)"）和不带注释（"16:9"、"1:1"）
  两种写法都能准确识别（全角冒号、16x9/16/9、小数 1.78 也兼容）。
"""
from __future__ import annotations

import math

from sg_qwen_outpaint import _parse_ratio

# 与核心 Resolution Selector 一致的 8 种比例（简写形式）
ASPECTS = ["1:1", "2:3", "3:2", "3:4", "4:3", "9:16", "16:9", "21:9"]


def _ratio_pair(aspect) -> tuple[float, float]:
    """把任意比例写法转成 (宽比, 高比)；解析不到时按 16:9 处理。"""
    ratio = _parse_ratio(aspect)
    if ratio is None or ratio <= 0:
        ratio = 16.0 / 9.0
    return ratio, 1.0


class ShangguResolutionSelector:
    """按比例 + 百万像素 + 对齐倍数计算宽高（与核心 Resolution Selector 数值一致）。"""

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "aspect_ratio": (
                    ASPECTS,
                    {
                        "default": "16:9",
                        "tooltip": "画幅比例：1:1 / 2:3 / 3:2 / 3:4 / 4:3 / 9:16 / 16:9 / 21:9。"
                                   "连线传入时也识别核心节点的写法，如 16:9 (Widescreen)、"
                                   "9:16 (Portrait Widescreen)、1:1 (Square)。",
                    },
                ),
                "megapixels": (
                    "FLOAT",
                    {
                        "default": 1.0,
                        "min": 0.1,
                        "max": 16.0,
                        "step": 0.01,
                        "tooltip": "目标总像素（百万像素）。1.0 ≈ 1024×1024（1:1 时）。",
                    },
                ),
                "multiple": (
                    "INT",
                    {
                        "default": 8,
                        "min": 8,
                        "max": 128,
                        "step": 4,
                        "tooltip": "宽高向下对齐到该倍数的整数倍（常见 8 / 16 / 32 / 64）。",
                    },
                ),
            },
        }

    RETURN_TYPES = ("INT", "INT")
    RETURN_NAMES = ("width", "height")
    OUTPUT_TOOLTIPS = ("计算出的宽度（像素）", "计算出的高度（像素）")
    FUNCTION = "calculate"
    CATEGORY = "Shanggu/Image"

    @classmethod
    def VALIDATE_INPUTS(cls, input_types, **kwargs):
        """允许 aspect_ratio 由连线传入任意写法（带/不带注释），跳过严格下拉校验。"""
        return True

    def calculate(self, aspect_ratio="16:9", megapixels=1.0, multiple=8):
        try:
            multiple = int(multiple)
        except (TypeError, ValueError):
            multiple = 8
        multiple = max(8, multiple)
        try:
            mp = float(megapixels)
        except (TypeError, ValueError):
            mp = 1.0
        mp = max(0.1, mp)

        w_ratio, h_ratio = _ratio_pair(aspect_ratio)
        total_pixels = mp * 1024 * 1024
        scale = math.sqrt(total_pixels / (w_ratio * h_ratio))
        width = int(round(w_ratio * scale / multiple) * multiple)
        height = int(round(h_ratio * scale / multiple) * multiple)
        return (max(multiple, width), max(multiple, height))


NODE_CLASS_MAPPINGS = {
    "ShangguResolutionSelector": ShangguResolutionSelector,
}
NODE_DISPLAY_NAME_MAPPINGS = {
    "ShangguResolutionSelector": "分辨率选择器 (Shanggu·16:9写法都认)",
}
