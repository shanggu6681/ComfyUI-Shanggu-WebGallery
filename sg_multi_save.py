# -*- coding: utf-8 -*-
"""Shanggu 多图像保存 —— 1~4 张图拼成一张（或原样保存）+ 底部文字条。

- 只接 1 张：原样保存（可选加文字条，不裁切不缩放）。
- 接 2~4 张：按布局拼成一张图再保存：
  - 横排：等高排列，宽高比不变
  - 竖排：等宽排列，宽高比不变
  - 田字(2×2)：统一格子，等比留白或填满裁切
- 每张图底部可加文字条（不遮挡画面）：
  - 文字内容：仅 LoRA / LoRA+强度 / 自定义文字
  - LoRA 自动从该图上游链路读取（标准 LoraLoader / LoraLoaderModelOnly /
    本插件 LoRA 加载器栈 / 多行字典型 LoRA 节点），每张图各标各的
  - 文字颜色、文字条底色、字号、间距、画布底色、自定义 HEX 都可调
- 保存能力沿用「保存图像 (Shanggu)」：前缀/子目录/格式/嵌入工作流/命名标签。
"""
from __future__ import annotations

import json
import os
import re
from datetime import datetime
from pathlib import Path

import numpy as np
import torch
from PIL import Image, ImageDraw, ImageFont

from sg_save_image import (
    FORMAT_EXTENSIONS,
    FORMATS,
    encode_image,
    folder_paths,
    metadata_disabled,
    name_stem,
    next_free_counter,
    plan_local_names,
    require_output_path,
    resolve_output_root,
    sanitize_rel,
    strip_image_extension,
)

try:
    _LANCZOS = Image.Resampling.LANCZOS
except AttributeError:  # 旧 Pillow
    _LANCZOS = Image.LANCZOS

SLOT_NAMES = ("image_1", "image_2", "image_3", "image_4")

LAYOUT_AUTO = "自动 (1张原图 / 2-3张横排 / 4张田字)"
LAYOUT_ROW = "横排"
LAYOUT_COLUMN = "竖排"
LAYOUT_GRID = "田字 (2×2)"
LAYOUTS = (LAYOUT_AUTO, LAYOUT_ROW, LAYOUT_COLUMN, LAYOUT_GRID)

TEXT_MODE_LORA = "仅 LoRA"
TEXT_MODE_LORA_STRENGTH = "LoRA + 强度"
TEXT_MODE_CUSTOM = "自定义文字"
TEXT_MODES = (TEXT_MODE_LORA, TEXT_MODE_LORA_STRENGTH, TEXT_MODE_CUSTOM)

TEXT_FIT_WRAP = "按字号换行 (推荐)"
TEXT_FIT_CLIP = "按字号截断 (省略号)"
TEXT_FIT_SHRINK = "自动缩小字号"
TEXT_FITS = (TEXT_FIT_WRAP, TEXT_FIT_CLIP, TEXT_FIT_SHRINK)

TEXT_COLOR_CUSTOM = "自定义 (填下方HEX)"
TEXT_COLORS = {
    "白色": (255, 255, 255),
    "黑色": (0, 0, 0),
    "红色": (255, 77, 79),
    "橙色": (250, 140, 22),
    "黄色": (255, 212, 0),
    "绿色": (82, 196, 26),
    "青色": (19, 194, 194),
    "蓝色": (22, 119, 255),
    "紫色": (146, 84, 222),
    "粉色": (255, 105, 180),
    "灰色": (191, 191, 191),
    TEXT_COLOR_CUSTOM: None,
}

LABEL_BGS = {
    "半透明黑": (0, 0, 0, 168),
    "纯黑": (0, 0, 0, 255),
    "半透明白": (255, 255, 255, 185),
    "纯白": (255, 255, 255, 255),
    "无底色": None,
}
DEFAULT_LABEL_BG = "半透明黑"

BG_COLOR_CUSTOM = "自定义 (填下方HEX)"
BG_COLORS = {
    "黑色": (0, 0, 0),
    "深灰": (32, 32, 32),
    "灰色": (128, 128, 128),
    "浅灰": (220, 220, 220),
    "白色": (255, 255, 255),
    BG_COLOR_CUSTOM: None,
}

CELL_FIT_CONTAIN = "等比留白 (不裁切)"
CELL_FIT_COVER = "填满裁切"
CELL_FITS = (CELL_FIT_CONTAIN, CELL_FIT_COVER)

_FONT_FILENAMES = (
    "msyh.ttc",
    "msyhbd.ttc",
    "simhei.ttf",
    "Deng.ttf",
    "Dengb.ttf",
    "simsun.ttc",
    "NotoSansSC-VF.ttf",
)


# ---------------------------------------------------------------------------
# 颜色 / 字体
# ---------------------------------------------------------------------------
def parse_hex_color(text, fallback):
    """'#RRGGBB' / 'RRGGBB' / '#RGB' -> (r, g, b)，不合法回退 fallback。"""
    s = str(text or "").strip().lstrip("#")
    if len(s) == 3:
        s = "".join(ch * 2 for ch in s)
    if len(s) > 6:
        s = s[:6]
    if len(s) != 6:
        return fallback
    try:
        return tuple(int(s[i:i + 2], 16) for i in (0, 2, 4))
    except ValueError:
        return fallback


def resolve_text_rgb(text_color, custom_hex):
    rgb = TEXT_COLORS.get(text_color)
    if rgb is not None:
        return rgb
    return parse_hex_color(custom_hex, (255, 255, 255))


def resolve_bg_rgb(bg_color, custom_hex):
    rgb = BG_COLORS.get(bg_color)
    if rgb is not None:
        return rgb
    return parse_hex_color(custom_hex, (0, 0, 0))


def resolve_label_bg(label_bg):
    if label_bg in LABEL_BGS:
        return LABEL_BGS[label_bg]
    return LABEL_BGS[DEFAULT_LABEL_BG]


def resolve_font_path(user_path=""):
    """优先用户指定字体，其次微软雅黑/黑体/等线/Noto，最后跨平台候选。"""
    text = str(user_path or "").strip().strip('"')
    if text and os.path.isfile(text):
        return text
    windir = os.environ.get("WINDIR") or os.environ.get("SystemRoot") or "C:/Windows"
    candidates = [os.path.join(windir, "Fonts", n) for n in _FONT_FILENAMES]
    candidates += [
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/System/Library/Fonts/PingFang.ttc",
        "/System/Library/Fonts/STHeiti Medium.ttc",
        "/Library/Fonts/Arial Unicode.ttf",
    ]
    for path in candidates:
        if os.path.isfile(path):
            return path
    return ""


def load_font(font_path, size, cache):
    key = (font_path, int(size))
    if key in cache:
        return cache[key]
    font = None
    if font_path:
        try:
            font = ImageFont.truetype(font_path, size=int(size))
        except Exception:
            font = None
    if font is None:
        try:
            font = ImageFont.load_default(size=int(size))
        except Exception:
            try:
                font = ImageFont.load_default()
            except Exception:
                font = None
    cache[key] = font
    return font


# ---------------------------------------------------------------------------
# LoRA 读取（从本次执行的 prompt 图里，沿每张图的上游链路找 LoRA 节点）
# ---------------------------------------------------------------------------
def short_lora_name(name):
    """去路径去扩展名，只留 LoRA 文件名。"""
    text = str(name or "").strip().replace("\\", "/")
    text = text.rsplit("/", 1)[-1]
    low = text.lower()
    for ext in (".safetensors", ".sft", ".ckpt", ".pt", ".pth", ".bin", ".gguf"):
        if low.endswith(ext):
            return text[: -len(ext)]
    return text


def _as_float(value, default=1.0):
    try:
        if isinstance(value, bool) or isinstance(value, (list, tuple, dict)):
            return default
        return float(value)
    except (TypeError, ValueError):
        return default


def _parse_stack_rows(raw):
    """解析本插件 LoRA 加载器栈的 JSON（rows: name / strength / enabled / group_off）。"""
    try:
        data = json.loads(raw)
    except Exception:
        return []
    if not isinstance(data, list):
        return []
    rows = []
    for entry in data:
        if not isinstance(entry, dict):
            continue
        name = str(entry.get("name") or "").strip()
        if not name:
            continue
        if entry.get("enabled", True) is False or entry.get("group_off") is True:
            continue
        rows.append({
            "name": short_lora_name(name),
            "strength": _as_float(entry.get("strength", 1.0)),
        })
    return rows


def _lora_rows_from_node(node):
    """从一个 prompt 节点里提取 (名称, 强度) 列表；不是 LoRA 节点返回 []。"""
    if not isinstance(node, dict):
        return []
    ctype = str(node.get("class_type") or "")
    low = ctype.lower()
    inputs = node.get("inputs")
    if not isinstance(inputs, dict):
        return []

    rows = []
    # 1) 本插件 LoRA 栈节点：inputs["loras"] 是 JSON 字符串
    raw_stack = inputs.get("loras")
    if isinstance(raw_stack, str) and raw_stack.lstrip().startswith("["):
        stack_rows = _parse_stack_rows(raw_stack)
        if stack_rows or ("lora" in low and "stack" in low):
            rows.extend(stack_rows)

    # 2) 多行字典型（如 Power Lora Loader (rgthree)）：inputs 里嵌 {"lora": ..., "on": ...}
    for value in inputs.values():
        if isinstance(value, dict) and ("lora" in value or "lora_name" in value):
            name = value.get("lora") or value.get("lora_name") or value.get("name")
            on = value.get("on", value.get("enabled", True))
            if not name or on is False:
                continue
            strength = value.get("strength", value.get("strength_model", 1.0))
            rows.append({"name": short_lora_name(name), "strength": _as_float(strength)})

    if rows:
        return rows

    # 3) 编号列式 LoRA 块（如 UmeAiRT_LoraBlock_5：lora_1_on / lora_1_name / lora_1_strength）
    numbered = {}
    for key, value in inputs.items():
        match = re.match(r"^lora_(\d+)_(on|enabled|name|strength|strength_model)$", str(key))
        if match:
            numbered.setdefault(match.group(1), {})[match.group(2)] = value
    for index in sorted(numbered, key=lambda text: int(text)):
        fields = numbered[index]
        name = fields.get("name")
        if not isinstance(name, str) or name.strip().lower() in ("", "none", "null", "-"):
            continue
        if ("on" in fields and fields["on"] is False) or ("enabled" in fields and fields["enabled"] is False):
            continue
        strength = fields.get("strength", fields.get("strength_model", 1.0))
        rows.append({"name": short_lora_name(name), "strength": _as_float(strength)})
    if rows:
        return rows

    # 4) 标准单行 LoRA 节点：lora_name + strength_model / strength
    if "lora" not in low and "lora_name" not in inputs:
        return []
    name = inputs.get("lora_name")
    if isinstance(name, str) and name.strip():
        strength = inputs.get("strength_model", inputs.get("strength", 1.0))
        rows.append({"name": short_lora_name(name), "strength": _as_float(strength)})
    return rows


def _is_link(value, prompt):
    return (
        isinstance(value, (list, tuple))
        and len(value) == 2
        and isinstance(value[0], (str, int))
        and type(value[1]) is int
        and str(value[0]) in prompt
    )


def _collect_lora_rows(prompt, root_id):
    """从 root_id 向上游遍历整条依赖链（模型/CLIP/条件都走），按应用顺序收集 LoRA。"""
    found = []
    visited = set()

    def visit(node_id):
        node_id = str(node_id)
        if node_id in visited or node_id not in prompt:
            return
        visited.add(node_id)
        node = prompt[node_id]
        inputs = node.get("inputs") if isinstance(node, dict) else None
        if isinstance(inputs, dict):
            for key, value in inputs.items():
                if str(key).startswith("_"):
                    continue
                if _is_link(value, prompt):
                    visit(str(value[0]))
        rows = _lora_rows_from_node(node)
        if isinstance(rows, list) and rows:
            found.extend(rows)

    visit(root_id)

    deduped = []
    seen = set()
    for row in found:
        key = (row["name"], round(float(row["strength"]), 4))
        if key in seen:
            continue
        seen.add(key)
        deduped.append(row)
    return deduped


def detect_slot_loras(prompt, unique_id=None):
    """返回 {slot_name: [{"name":..., "strength":...}, ...]}；无 prompt 时全空。"""
    result = {name: [] for name in SLOT_NAMES}
    if isinstance(prompt, str):
        try:
            prompt = json.loads(prompt)
        except Exception:
            return result
    if not isinstance(prompt, dict):
        return result

    node_key = None
    if unique_id is not None and str(unique_id) in prompt:
        node_key = str(unique_id)
    else:
        hits = [
            key for key, node in prompt.items()
            if isinstance(node, dict) and node.get("class_type") == "ShangguMultiImageSave"
        ]
        if len(hits) == 1:
            node_key = hits[0]
    if node_key is None:
        return result

    node = prompt.get(node_key)
    inputs = node.get("inputs") if isinstance(node, dict) else None
    if not isinstance(inputs, dict):
        return result

    for slot in SLOT_NAMES:
        value = inputs.get(slot)
        if _is_link(value, prompt):
            result[slot] = _collect_lora_rows(prompt, str(value[0]))
    return result


def format_strength(value):
    text = f"{float(value):.2f}".rstrip("0").rstrip(".")
    return text if text not in ("", "-0", "-") else "0"


def label_from_rows(rows, text_content):
    if not rows:
        return ""
    if text_content == TEXT_MODE_LORA:
        return "LoRA: " + " + ".join(str(r["name"]) for r in rows)
    if text_content == TEXT_MODE_LORA_STRENGTH:
        return "LoRA: " + " + ".join(
            f"{r['name']} ({format_strength(r['strength'])})" for r in rows
        )
    return ""


def split_custom_text(raw):
    text = str(raw or "").replace("\r\n", "\n").replace("\r", "\n")
    return [part.strip() for part in re.split(r"[|\n]+", text) if part.strip()]


# ---------------------------------------------------------------------------
# 布局 / 绘制
# ---------------------------------------------------------------------------
def resolve_layout(layout, count):
    if layout == LAYOUT_AUTO or layout not in LAYOUTS:
        if count <= 1:
            return "single"
        if count >= 4:
            return "grid"
        return "row"
    if layout == LAYOUT_ROW:
        return "row"
    if layout == LAYOUT_COLUMN:
        return "column"
    if layout == LAYOUT_GRID:
        return "grid"
    return "single" if count <= 1 else "row"


def frame_to_image(frame):
    array = frame.detach().cpu().numpy() if torch.is_tensor(frame) else np.asarray(frame)
    array = np.clip(array * 255.0, 0, 255).astype(np.uint8)
    if array.ndim == 2:
        array = np.stack([array] * 3, axis=-1)
    return Image.fromarray(array).convert("RGB")


def _fit_into_cell(image, cell_w, cell_h, cell_fit):
    if image.width == cell_w and image.height == cell_h:
        return image
    if cell_fit == CELL_FIT_COVER:
        target_ratio = cell_w / float(cell_h)
        src_ratio = image.width / float(image.height)
        if src_ratio > target_ratio:
            new_w = max(1, int(round(image.height * target_ratio)))
            left = (image.width - new_w) // 2
            image = image.crop((left, 0, left + new_w, image.height))
        elif src_ratio < target_ratio:
            new_h = max(1, int(round(image.width / target_ratio)))
            top = (image.height - new_h) // 2
            image = image.crop((0, top, image.width, top + new_h))
        return image.resize((cell_w, cell_h), _LANCZOS)
    scale = min(cell_w / float(image.width), cell_h / float(image.height))
    new_w = max(1, int(round(image.width * scale)))
    new_h = max(1, int(round(image.height * scale)))
    return image.resize((new_w, new_h), _LANCZOS)


def _fit_label(draw, text, font_path, base_size, max_width, cache):
    """文字太长时先缩字号，缩到 8px 还放不下就截断加省略号。"""
    size = base_size
    font = load_font(font_path, size, cache)
    bbox = draw.textbbox((0, 0), text, font=font)
    while (bbox[2] - bbox[0]) > max_width and size > 8:
        size -= 1
        font = load_font(font_path, size, cache)
        bbox = draw.textbbox((0, 0), text, font=font)
    if (bbox[2] - bbox[0]) > max_width:
        lo, hi = 0, len(text)
        while lo < hi:
            mid = (lo + hi + 1) // 2
            trial = text[:mid].rstrip() + "…"
            tb = draw.textbbox((0, 0), trial, font=font)
            if (tb[2] - tb[0]) <= max_width:
                lo = mid
            else:
                hi = mid - 1
        text = (text[:lo].rstrip() + "…") if lo > 0 else "…"
        bbox = draw.textbbox((0, 0), text, font=font)
    return text, font, bbox


def _text_width(draw, text, font):
    bbox = draw.textbbox((0, 0), text, font=font)
    return bbox[2] - bbox[0]


def _ellipsize(draw, text, font, max_width):
    """固定字号，超出宽度用省略号截断。"""
    if _text_width(draw, text, font) <= max_width:
        return text
    lo, hi = 0, len(text)
    while lo < hi:
        mid = (lo + hi + 1) // 2
        trial = text[:mid].rstrip() + "…"
        if _text_width(draw, trial, font) <= max_width:
            lo = mid
        else:
            hi = mid - 1
    return (text[:lo].rstrip() + "…") if lo > 0 else "…"


def _wrap_text(draw, text, font, max_width, max_lines=None):
    """固定字号折行：优先在空格处断，单个超宽词再按字符断。"""
    text = str(text or "").strip()
    if not text:
        return []
    lines = []
    current = ""

    def hard_split(piece):
        buf = ""
        for ch in piece:
            if buf and _text_width(draw, buf + ch, font) > max_width:
                # 尽量在 _ - . / 这类分隔符处断，避免把 LoRA 名从字母中间劈开
                cut = -1
                for index in range(len(buf) - 1, len(buf) // 2 - 1, -1):
                    if buf[index] in "_-./\\":
                        cut = index + 1
                        break
                if cut > 0:
                    lines.append(buf[:cut])
                    buf = buf[cut:] + ch
                else:
                    lines.append(buf)
                    buf = ch
            else:
                buf += ch
        return buf

    for token in re.split(r"(\s+)", text):
        if not token:
            continue
        candidate = current + token
        if _text_width(draw, candidate, font) <= max_width:
            current = candidate
            continue
        if current.strip():
            lines.append(current.rstrip())
        current = hard_split(token.strip()) if _text_width(draw, token.strip(), font) > max_width else token.strip()
    if current.strip():
        lines.append(current.rstrip())
    lines = [line for line in lines if line]
    if max_lines and len(lines) > max_lines:
        lines = lines[:max_lines]
        lines[-1] = _ellipsize(draw, lines[-1], font, max_width)
    return lines


def render_collage(images, labels, *, layout=LAYOUT_AUTO, cell_fit=CELL_FIT_CONTAIN,
                   show_text=True, font_path="", font_size=32, gap=0,
                   text_fit=TEXT_FIT_WRAP, max_lines=3,
                   bg_rgb=(0, 0, 0), text_rgb=(255, 255, 255),
                   label_bg_rgba=(0, 0, 0, 168)):
    """把 1~4 张 PIL 图和对应文字标签合成一张 PIL 图。

    text_fit 决定长文字怎么处理：
    - 按字号换行：字号永远生效，文字条按行数加高（默认）
    - 按字号截断：字号生效，超出用省略号
    - 自动缩小字号：为了塞进一行而缩字号（旧行为）
    """
    n = len(images)
    if n == 0:
        raise ValueError("没有可拼接的图片。")
    mode = resolve_layout(layout, n)
    gap = max(0, int(gap))
    font_size = max(8, int(font_size))

    cache = {}
    base_font = load_font(font_path, font_size, cache)
    pad_v = max(6, int(round(font_size * 0.35)))
    pad_h = max(8, int(round(font_size * 0.55)))
    line_gap = max(2, int(round(font_size * 0.12)))
    measure_draw = ImageDraw.Draw(Image.new("RGB", (1, 1)))

    clean_labels = [str(labels[i] or "").strip() if i < len(labels) else "" for i in range(n)]
    has_label = bool(show_text and any(clean_labels))
    text_h = 0
    label_h = 0

    # 先定图片网格（此时还不知道文字条高度），y_base 是不含文字条的纵坐标
    placed = []
    rows = 1
    if mode == "single":
        img = images[0]
        total_w, base_h = img.width, img.height
        placed.append({"img": img, "x": 0, "y_base": 0, "w": img.width, "h": img.height,
                       "bar_offset": 0})
    elif mode == "row":
        target_h = max(im.height for im in images)
        resized = []
        for im in images:
            if im.height == target_h:
                resized.append(im)
            else:
                new_w = max(1, int(round(im.width * target_h / float(im.height))))
                resized.append(im.resize((new_w, target_h), _LANCZOS))
        total_w = sum(im.width for im in resized) + gap * (n - 1)
        base_h = target_h
        x = 0
        for im in resized:
            placed.append({"img": im, "x": x, "y_base": 0, "w": im.width, "h": target_h,
                           "bar_offset": 0})
            x += im.width + gap
    elif mode == "column":
        target_w = max(im.width for im in images)
        resized = []
        for im in images:
            if im.width == target_w:
                resized.append(im)
            else:
                new_h = max(1, int(round(im.height * target_w / float(im.width))))
                resized.append(im.resize((target_w, new_h), _LANCZOS))
        total_w = target_w
        base_h = sum(im.height for im in resized) + gap * (n - 1)
        y = 0
        for index, im in enumerate(resized):
            placed.append({"img": im, "x": 0, "y_base": y, "w": target_w, "h": im.height,
                           "bar_offset": index})
            y += im.height + gap
    else:  # grid 田字
        cell_w = max(im.width for im in images)
        cell_h = max(im.height for im in images)
        cells = [_fit_into_cell(im, cell_w, cell_h, cell_fit) for im in images]
        cols = 2
        rows = (n + cols - 1) // cols
        total_w = cols * cell_w + gap * (cols - 1)
        base_h = rows * cell_h + gap * (rows - 1)
        for index, im in enumerate(cells):
            row, col = divmod(index, cols)
            placed.append({"img": im, "x": col * (cell_w + gap),
                           "y_base": row * (cell_h + gap), "w": cell_w, "h": cell_h,
                           "bar_offset": row})

    # 再定文字行与文字条高度（字号始终按用户设置，除非选了"自动缩小"）
    label_lines = [[] for _ in range(n)]
    if has_label:
        try:
            ascent, descent = base_font.getmetrics()
            text_h = int(ascent) + int(descent)
        except Exception:
            bbox = base_font.getbbox("Ag中")
            text_h = int(bbox[3] - bbox[1])
        text_h = max(1, text_h)

        if text_fit == TEXT_FIT_SHRINK:
            for index, cell in enumerate(placed):
                shown, font, _bbox = _fit_label(
                    measure_draw, clean_labels[index], font_path, font_size,
                    max(1, cell["w"] - 2 * pad_h), cache
                )
                label_lines[index] = [(shown, font)] if shown else []
            label_h = text_h + 2 * pad_v
        elif text_fit == TEXT_FIT_CLIP:
            for index, cell in enumerate(placed):
                shown = _ellipsize(measure_draw, clean_labels[index], base_font,
                                   max(1, cell["w"] - 2 * pad_h))
                label_lines[index] = [(shown, base_font)] if shown else []
            label_h = text_h + 2 * pad_v
        else:  # TEXT_FIT_WRAP
            line_count = 1
            for index, cell in enumerate(placed):
                lines = _wrap_text(measure_draw, clean_labels[index], base_font,
                                   max(1, cell["w"] - 2 * pad_h), max_lines=max_lines)
                label_lines[index] = [(line, base_font) for line in lines]
                line_count = max(line_count, len(label_lines[index]))
            label_h = line_count * text_h + (line_count - 1) * line_gap + 2 * pad_v

    for cell in placed:
        cell["y"] = cell["y_base"] + cell["bar_offset"] * label_h
    if mode == "column":
        total_h = base_h + n * label_h
    elif mode == "grid":
        total_h = base_h + rows * label_h
    else:
        total_h = base_h + label_h

    canvas = Image.new("RGB", (total_w, total_h), tuple(bg_rgb))
    for cell in placed:
        im = cell["img"]
        px = cell["x"] + (cell["w"] - im.width) // 2
        py = cell["y"] + (cell["h"] - im.height) // 2
        canvas.paste(im, (px, py))

    if has_label and label_h > 0:
        overlay = Image.new("RGBA", (total_w, total_h), (0, 0, 0, 0))
        odraw = ImageDraw.Draw(overlay)
        for index, cell in enumerate(placed):
            label = clean_labels[index]
            x, y, cw, ch = cell["x"], cell["y"], cell["w"], cell["h"]
            bar_top = y + ch
            if label_bg_rgba is not None:
                odraw.rectangle(
                    [x, bar_top, x + cw - 1, bar_top + label_h - 1],
                    fill=tuple(label_bg_rgba),
                )
            lines = label_lines[index]
            if not label or not lines:
                continue
            try:
                block_h = len(lines) * text_h + (len(lines) - 1) * line_gap
                start_y = bar_top + max(0, (label_h - block_h) // 2)
                for line_index, (shown_text, font) in enumerate(lines):
                    bbox = odraw.textbbox((0, 0), shown_text, font=font)
                    text_width = bbox[2] - bbox[0]
                    drawn_h = bbox[3] - bbox[1]
                    tx = x + pad_h + max(0, (cw - 2 * pad_h - text_width) // 2)
                    line_top = start_y + line_index * (text_h + line_gap)
                    ty = line_top + (text_h - drawn_h) / 2.0
                    odraw.text((tx - bbox[0], ty - bbox[1]), shown_text, font=font,
                               fill=(int(text_rgb[0]), int(text_rgb[1]), int(text_rgb[2]), 255))
            except Exception:
                continue
        canvas = Image.alpha_composite(canvas.convert("RGBA"), overlay).convert("RGB")
    return canvas


def compose_collages(slot_tensors, labels, options):
    """按批次索引拼图；某槽位只有 1 张时在后续批次里复用同一张。"""
    max_frames = max(int(t.shape[0]) for t in slot_tensors)
    composites = []
    for index in range(max_frames):
        cells = []
        for tensor in slot_tensors:
            batch = int(tensor.shape[0])
            frame = tensor[min(index, batch - 1)]
            cells.append(frame_to_image(frame))
        composites.append(render_collage(cells, labels, **options))
    return composites


class ShangguMultiImageSave:
    """多图像保存：1~4 张图 -> 单张原图 / 横排 / 竖排 / 田字拼接，底部可标 LoRA 与强度。"""

    CATEGORY = "Shanggu/Image"
    FUNCTION = "save"
    OUTPUT_NODE = True
    RETURN_TYPES = ("STRING", "IMAGE")
    RETURN_NAMES = ("file_path", "images")
    DESCRIPTION = (
        "接 1 张=原样保存；接 2~4 张=自动拼成一张（横排/竖排/田字）。"
        "每张图底部可加文字条：自动读取该图上游 LoRA 链，显示「仅 LoRA」或「LoRA+强度」，"
        "也可用 | 或换行分隔给每张图写自定义文字；文字颜色/底色/字号/间距/画布底色可调。"
        "长文字默认按字号换行（文字条自动加高），字号始终真实生效；也可选截断或缩小字号。"
    )

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "image_1": ("IMAGE", {"tooltip": "第 1 张图（必接）。只接这一张时原样保存。"}),
                "layout": (LAYOUTS, {
                    "default": LAYOUT_AUTO,
                    "tooltip": "自动：1 张原图、2~3 张横排、4 张田字。也可强制 横排 / 竖排 / 田字。",
                }),
                "cell_fit": (CELL_FITS, {
                    "default": CELL_FIT_CONTAIN,
                    "tooltip": "田字布局里各图比例不同时：等比留白（不裁切）或居中裁切填满格子。",
                }),
                "show_text": ("BOOLEAN", {
                    "default": True,
                    "tooltip": "在每张图底部附加文字条（不遮挡画面）。关掉=纯拼图。",
                }),
                "text_content": (TEXT_MODES, {
                    "default": TEXT_MODE_LORA_STRENGTH,
                    "tooltip": "仅 LoRA：显示 LoRA 名；LoRA + 强度：再加括号强度；"
                               "自定义文字：用下方 custom_text 填写（| 或换行分给每张图）。"
                               "该图上游没检测到 LoRA 时不画文字条。",
                }),
                "text_color": (tuple(TEXT_COLORS.keys()), {
                    "default": "白色",
                    "tooltip": "文字颜色；选「自定义」时用 custom_text_color 的 HEX。",
                }),
                "label_bg": (tuple(LABEL_BGS.keys()), {
                    "default": DEFAULT_LABEL_BG,
                    "tooltip": "文字条的背景色；「无底色」= 直接画在画布底色上。",
                }),
                "text_fit": (TEXT_FITS, {
                    "default": TEXT_FIT_WRAP,
                    "tooltip": "长文字怎么处理：按字号换行（默认，字号一定生效，文字条自动加高）/ "
                               "按字号截断（超出加省略号）/ 自动缩小字号（为了塞下一行而缩字，老行为）。",
                }),
                "font_size": ("INT", {
                    "default": 32, "min": 8, "max": 200, "step": 1,
                    "tooltip": "文字字号（px，按成图实际像素）。默认按字号换行，改这里字会真的变大/变小；"
                               "只有选「自动缩小字号」时才可能被压小。",
                }),
                "label_max_lines": ("INT", {
                    "default": 3, "min": 1, "max": 12, "step": 1,
                    "tooltip": "换行模式最多显示几行（默认 3），超出部分末尾加省略号；"
                               "调大可以让长 LoRA 名完整显示，文字条也会更高。",
                }),
                "gap": ("INT", {
                    "default": 0, "min": 0, "max": 256, "step": 2,
                    "tooltip": "图片之间的间距（px），0=紧贴。",
                }),
                "bg_color": (tuple(BG_COLORS.keys()), {
                    "default": "黑色",
                    "tooltip": "间距/田字空位/文字条「无底色」处的画布底色。",
                }),
                "filename_prefix": ("STRING", {
                    "default": "Shanggu_Multi",
                    "tooltip": "保存文件名前缀，可带子文件夹（如 sets/collage）。",
                }),
                "output_dir": ("STRING", {
                    "default": "",
                    "tooltip": "output 目录下的子文件夹；留空存到 output 根目录。",
                }),
                "format": (FORMATS, {
                    "default": "png",
                    "tooltip": "png 兼容性最好；webp 无损通常更小；jxl 无损最紧凑但需 pillow-jxl-plugin。",
                }),
                "save_metadata": ("BOOLEAN", {
                    "default": True,
                    "tooltip": "把 prompt 和工作流嵌进图片（可拖回 ComfyUI）；关=干净分享图。",
                }),
                "name_counter": ("BOOLEAN", {"default": True,
                                             "tooltip": "追加 5 位递增序号，永不重名。"}),
                "name_date": ("BOOLEAN", {"default": False, "tooltip": "追加保存日期 YYYY-MM-DD。"}),
                "name_time": ("BOOLEAN", {"default": False, "tooltip": "追加保存时间 HH-MM-SS。"}),
                "name_size": ("BOOLEAN", {"default": False, "tooltip": "追加成图尺寸，如 2048x1024。"}),
                "name_batch": ("BOOLEAN", {"default": False, "tooltip": "批次成图追加 b001/b002…。"}),
                "preview": ("BOOLEAN", {"default": True, "tooltip": "在节点上显示已保存的图。纯显示。"}),
            },
            "optional": {
                "image_2": ("IMAGE", {"tooltip": "第 2 张图（可选）。"}),
                "image_3": ("IMAGE", {"tooltip": "第 3 张图（可选）。"}),
                "image_4": ("IMAGE", {"tooltip": "第 4 张图（可选）。"}),
                "custom_text": ("STRING", {
                    "default": "",
                    "multiline": False,
                    "tooltip": "text_content 选「自定义文字」时使用。用 | 或换行分隔可给每张图分别写；"
                               "只有一段则所有图共用；不能写 | （会被当分隔符）。",
                }),
                "custom_text_color": ("STRING", {
                    "default": "#FFFFFF",
                    "tooltip": "text_color 选「自定义」时的文字颜色，HEX 如 #FFFFFF。",
                }),
                "custom_bg_color": ("STRING", {
                    "default": "#000000",
                    "tooltip": "bg_color 选「自定义」时的画布底色，HEX 如 #000000。",
                }),
                "font_path": ("STRING", {
                    "default": "",
                    "tooltip": "可选：自定义 TTF/TTC 字体路径；留空自动用微软雅黑/黑体等中文字体。",
                }),
            },
            "hidden": {
                "prompt": "PROMPT",
                "extra_pnginfo": "EXTRA_PNGINFO",
                "unique_id": "UNIQUE_ID",
            },
        }

    def save(self, image_1, layout=LAYOUT_AUTO, cell_fit=CELL_FIT_CONTAIN, show_text=True,
             text_content=TEXT_MODE_LORA_STRENGTH, text_fit=TEXT_FIT_WRAP, text_color="白色",
             label_bg=DEFAULT_LABEL_BG, font_size=32, label_max_lines=3,
             gap=0, bg_color="黑色",
             filename_prefix="Shanggu_Multi", output_dir="", format="png",
             save_metadata=True, name_counter=True, name_date=False, name_time=False,
             name_size=False, name_batch=False, preview=True,
             image_2=None, image_3=None, image_4=None,
             custom_text="", custom_text_color="#FFFFFF", custom_bg_color="#000000",
             font_path="", prompt=None, extra_pnginfo=None, unique_id=None):
        if folder_paths is None:
            raise RuntimeError("多图保存需要 ComfyUI 的 folder_paths。")

        provided = {"image_1": image_1, "image_2": image_2, "image_3": image_3, "image_4": image_4}
        slot_items = []
        for name in SLOT_NAMES:
            tensor = provided.get(name)
            if tensor is None:
                continue
            if not torch.is_tensor(tensor):
                tensor = torch.as_tensor(tensor)
            if tensor.ndim == 3:
                tensor = tensor.unsqueeze(0)
            slot_items.append((name, tensor))
        if not slot_items:
            raise ValueError("多图像保存至少需要接入 image_1。")

        loras_by_slot = detect_slot_loras(prompt, unique_id)
        custom_parts = split_custom_text(custom_text)
        labels = []
        for cell_index, (slot_name, _tensor) in enumerate(slot_items):
            if text_content == TEXT_MODE_CUSTOM:
                if len(custom_parts) == 1:
                    label = custom_parts[0]
                elif len(custom_parts) > 1:
                    label = custom_parts[cell_index] if cell_index < len(custom_parts) else ""
                else:
                    label = ""
            else:
                label = label_from_rows(loras_by_slot.get(slot_name, []), text_content)
            labels.append(label)

        text_rgb = resolve_text_rgb(text_color, custom_text_color)
        bg_rgb = resolve_bg_rgb(bg_color, custom_bg_color)
        label_bg_rgba = resolve_label_bg(label_bg)
        font_file = resolve_font_path(font_path)

        options = {
            "layout": layout,
            "cell_fit": cell_fit,
            "show_text": bool(show_text),
            "font_path": font_file,
            "font_size": int(font_size),
            "text_fit": text_fit,
            "max_lines": int(label_max_lines),
            "gap": int(gap),
            "bg_rgb": bg_rgb,
            "text_rgb": text_rgb,
            "label_bg_rgba": label_bg_rgba,
        }
        composites = compose_collages([t for _n, t in slot_items], labels, options)

        ext = FORMAT_EXTENSIONS[format]
        embed = bool(save_metadata) and not metadata_disabled()
        metadata = None
        if embed:
            metadata = {"prompt": json.dumps(prompt) if prompt is not None else ""}
            if extra_pnginfo:
                for key, value in extra_pnginfo.items():
                    metadata[key] = json.dumps(value)

        output_root = Path(folder_paths.get_output_directory())
        root = resolve_output_root(output_dir, output_root)
        count = len(composites)
        height, width = composites[0].height, composites[0].width
        now = datetime.now()
        clean = sanitize_rel(strip_image_extension(filename_prefix), "文件名前缀") or "Shanggu_Multi"
        if "/" in clean:
            subfolder, base = clean.rsplit("/", 1)
        else:
            subfolder, base = "", clean
        folder = root / subfolder if subfolder else root
        require_output_path(folder, output_root)

        stem = name_stem(base, {"date": bool(name_date), "time": bool(name_time),
                                "size": bool(name_size)}, now, width, height)
        existing = [e.name for e in folder.iterdir()] if folder.is_dir() else []
        names = plan_local_names(stem, ext, count,
                                 counter=bool(name_counter), batch=bool(name_batch),
                                 next_counter=next_free_counter(existing, stem))
        planned = [folder / n for n in names]
        for path in planned:
            require_output_path(path, output_root)

        saved = []
        frames = []
        for path, composite in zip(planned, composites):
            array = np.asarray(composite.convert("RGB"), dtype=np.float32) / 255.0
            frame_tensor = torch.from_numpy(array)
            frames.append(frame_tensor)
            path.parent.mkdir(parents=True, exist_ok=True)
            encode_image(path, frame_tensor, format, metadata)
            saved.append(path)
        output_images = torch.stack(frames, dim=0)

        resolved_root = output_root.resolve()
        previews = []
        shown = []
        for path in saved:
            resolved = path.resolve()
            relative = resolved.parent.relative_to(resolved_root)
            previews.append({
                "filename": resolved.name,
                "subfolder": "" if relative == Path(".") else str(relative),
                "type": "output",
            })
            shown.append(resolved.relative_to(resolved_root).as_posix())
        if not preview:
            previews = []
        return {
            "ui": {"images": previews, "sg_saved_path": shown[:1]},
            "result": (str(saved[0]) if saved else "", output_images),
        }

    @classmethod
    def IS_CHANGED(cls, **_values):
        return float("nan")

    @classmethod
    def VALIDATE_INPUTS(cls, filename_prefix="", output_dir=""):
        try:
            if isinstance(filename_prefix, str) and filename_prefix.strip():
                sanitize_rel(strip_image_extension(filename_prefix), "文件名前缀")
            if isinstance(output_dir, str) and output_dir.strip() and folder_paths is not None:
                resolve_output_root(output_dir, Path(folder_paths.get_output_directory()))
        except ValueError as exc:
            return str(exc)
        return True


NODE_CLASS_MAPPINGS = {"ShangguMultiImageSave": ShangguMultiImageSave}
NODE_DISPLAY_NAME_MAPPINGS = {"ShangguMultiImageSave": "多图像保存 (Shanggu)"}

__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS"]
