# -*- coding: utf-8 -*-
"""SG_QwenForge —— 源自 ComfyUI-QwenVL-Mod 的「⚒️ Qwen Forge」(QwenVL_Unified)，
在保持原节点全部能力的基础上，新增 mmproj（视觉投影器）模型选择框。

自包含设计（v2）：
  * 后端引擎已整体内置到本插件目录的 `sg_qwen_engine/`（vl_backend / gguf_backend /
    presets / chat_core / wildcard / output_cleaner + 模型清单与预设 JSON），
    不再依赖 `custom_nodes/ComfyUI-QwenVL-Mod`，该包可移动或删除；
  * 节点源码（helper / INPUT_TYPES / process）与内置引擎对接，行为与原版一致；
  * 新增 mmproj_model 下拉：列出本机所有 mmproj*.gguf，选中后仅在本次调用期间
    临时覆盖 GGUF 后端解析出的 mmproj 路径（加锁 + try/finally 还原），不改全局目录；
  * 新增 /sg_qwen_forge/unload 路由：前端「Free VRAM」按钮本地卸载 HF/GGUF 模型。
"""
import asyncio
import dataclasses
import json
import os
import sys
import threading
import time

import folder_paths
from aiohttp import web

_HERE = os.path.dirname(os.path.abspath(__file__))
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)

try:
    from sg_qwen_engine import vl_backend as _hf
    from sg_qwen_engine import gguf_backend as _gguf
    from sg_qwen_engine.presets import (
        DURATION_OPTIONS, DEFAULT_DURATION,
        TEXT_STYLE_NAMES, TEXT_PROMPTS, resolve_text_style,
    )
    _BACKEND_OK = True
except Exception as _exc:  # 内置引擎加载失败时仍允许注册节点，不拖垮整个插件加载
    print(f"[SG_QwenForge] 未能加载内置 Qwen 引擎: {_exc}")
    _hf = _gguf = None
    DURATION_OPTIONS = ["10s"]
    DEFAULT_DURATION = "10s"
    TEXT_STYLE_NAMES, TEXT_PROMPTS = [], {}
    resolve_text_style = lambda *a, **k: (None, "")
    _BACKEND_OK = False

if _BACKEND_OK:
    HF_VL_MODELS = getattr(_hf, "HF_VL_MODELS", {})
    GGUF_VL_CATALOG = getattr(_gguf, "GGUF_VL_CATALOG", {})
    PRESET_PROMPTS = getattr(_hf, "PRESET_PROMPTS") or ["Describe this image in detail."]
    Quantization = _hf.Quantization
    ATTENTION_MODES = _hf.ATTENTION_MODES
    CAMERA_TAG_OPTIONS = _hf.CAMERA_TAG_OPTIONS
    CAMERA_TAG_TOOLTIP = _hf.CAMERA_TAG_TOOLTIP
    STYLE_TAG_OPTIONS = _hf.STYLE_TAG_OPTIONS
    STYLE_TAG_TOOLTIP = _hf.STYLE_TAG_TOOLTIP
    STYLE_TAG_DESCRIPTIONS = _hf.STYLE_TAG_DESCRIPTIONS
    TOOLTIPS = _hf.TOOLTIPS
else:
    HF_VL_MODELS = {}
    GGUF_VL_CATALOG = {}
    PRESET_PROMPTS = ["Describe this image in detail."]
    Quantization = None
    ATTENTION_MODES = ["auto"]
    CAMERA_TAG_OPTIONS = ["None"]
    CAMERA_TAG_TOOLTIP = STYLE_TAG_TOOLTIP = ""
    STYLE_TAG_OPTIONS = ["None"]
    STYLE_TAG_DESCRIPTIONS = {}
    TOOLTIPS = {}

HF_PREFIX = "HF: "
GGUF_PREFIX = "GGUF: "
TEXT_PREFIX = "Text › "
MMPROJ_AUTO = "自动(跟随主模型)"


# ── 与 QwenVL_Unified.py 逐字一致的辅助函数 ─────────────────────────────────────
def _combined_prompts():
    prompts = list(PRESET_PROMPTS)
    prompts += [f"{TEXT_PREFIX}{s}" for s in TEXT_STYLE_NAMES]
    return prompts


def _resolve_face_prompt(preset_prompt, duration):
    """'Text › X' selects a text-enhancement style: resolve it to its system
    prompt so the VL backend treats it as an inline template (passthrough)."""
    if preset_prompt.startswith(TEXT_PREFIX):
        _, key = resolve_text_style(preset_prompt[len(TEXT_PREFIX):], duration)
        return TEXT_PROMPTS.get(key, preset_prompt)
    return preset_prompt


def _apply_style_tag(prompt, style_tag):
    tag = (style_tag or "").strip().upper().strip("[]")
    desc = STYLE_TAG_DESCRIPTIONS.get(tag)
    if not desc:
        return prompt
    directive = f"[{tag}] {desc}"
    return f"{directive}\n\n{prompt.strip()}" if prompt and prompt.strip() else directive


def _duration_seconds(duration):
    try:
        return float(str(duration).rstrip("s"))
    except (TypeError, ValueError):
        return float(DEFAULT_DURATION.rstrip("s"))


def _with_ui(result, duration=None):
    text = result[0] if isinstance(result, (list, tuple)) else result
    out = result if isinstance(result, (list, tuple)) else (result,)
    if duration is not None:
        out = tuple(out) + (_duration_seconds(duration),)
    return {"ui": {"text": [text]}, "result": out}


def _combined_model_list():
    hf_models = sorted(HF_VL_MODELS.keys())
    gguf_all = GGUF_VL_CATALOG.get("models") or {}
    gguf_models = sorted([k for k, e in gguf_all.items() if (e or {}).get("mmproj_filename")])
    models = []
    if gguf_models:
        models.extend([f"{GGUF_PREFIX}{m}" for m in gguf_models])
    if hf_models:
        models.extend([f"{HF_PREFIX}{m}" for m in hf_models])
    if not models:
        models = ["(no models found)"]
    return models


PREFERRED_GGUF_DEFAULT = "heretic-forge-Q6_K"


def _default_model():
    models = _combined_model_list()
    for m in models:
        if m.startswith(GGUF_PREFIX) and PREFERRED_GGUF_DEFAULT in m:
            return m
    for m in models:
        if m.startswith(GGUF_PREFIX):
            return m
    return models[0]


# ── 新增：扫描本机全部 mmproj 文件 ──────────────────────────────────────────────
def _mmproj_files():
    """返回 {文件名: 绝对路径}，扫描 ComfyUI 注册的所有 LLM 路径 + models/LLM。"""
    found = {}
    roots = []
    try:
        roots.extend(folder_paths.get_folder_paths("LLM"))
    except Exception:
        pass
    base = os.path.join(folder_paths.models_dir, "LLM")
    if base not in roots:
        roots.append(base)
    for root in roots:
        if not root or not os.path.isdir(root):
            continue
        for dirpath, _dirs, files in os.walk(root):
            for fn in files:
                if fn.lower().endswith(".gguf") and "mmproj" in fn.lower():
                    found.setdefault(fn, os.path.join(dirpath, fn))
    return found


def _mmproj_choices():
    return [MMPROJ_AUTO] + sorted(_mmproj_files().keys())


_MMPROJ_LOCK = threading.Lock()


class SG_QwenForge:
    """⚒️ Qwen Forge (SG) —— 原 QwenVL_Unified + 可选 mmproj 选择框。"""

    def __init__(self):
        self._hf = _hf.AILab_QwenVL_Advanced()
        self._gguf = _gguf.AILab_QwenVL_GGUF_Advanced()

    @classmethod
    def INPUT_TYPES(cls):
        prompts = _combined_prompts()
        preferred = "IMG › Detailed"
        default_prompt = preferred if preferred in prompts else prompts[0]
        return {
            "required": {
                "model_name": (_combined_model_list(), {"default": _default_model(), "tooltip": "HF models are prefixed with 'HF: ', GGUF models with 'GGUF: '. The prefix selects the backend."}),
                "preset_prompt": (prompts, {"default": default_prompt, "tooltip": TOOLTIPS.get("preset_prompt", "")}),
                "camera_tag": (CAMERA_TAG_OPTIONS, {"default": "None", "tooltip": CAMERA_TAG_TOOLTIP}),
                "style_tag": (STYLE_TAG_OPTIONS, {"default": "None", "tooltip": STYLE_TAG_TOOLTIP}),
                "prompt": ("STRING", {"default": "", "multiline": True, "tooltip": TOOLTIPS.get("prompt", "")}),
                "max_tokens": ("INT", {"default": 8192, "min": 64, "max": 8192, "tooltip": TOOLTIPS.get("max_tokens", "")}),
                "keep_model_loaded": ("BOOLEAN", {"default": False, "tooltip": TOOLTIPS.get("keep_model_loaded", "")}),
                "seed": ("INT", {"default": 1, "min": 1, "max": 2**32 - 1, "tooltip": TOOLTIPS.get("seed", "")}),
                "keep_last_prompt": ("BOOLEAN", {"default": False, "tooltip": "Keep the last generated prompt instead of creating a new one"}),
                "passthrough": ("BOOLEAN", {"default": False, "tooltip": "Skip Qwen model loading and return prompt directly."}),
            },
            "optional": {
                "image": ("IMAGE", {"tooltip": "First reference image (single image). For R2VA this is Picture 1 — subject (S1)."}),
                "image2": ("IMAGE", {"tooltip": "Second reference image (single image). For R2VA this is Picture 2 — subject (S2)."}),
                "image3": ("IMAGE", {"tooltip": "Third reference image (single image). For R2VA this is Picture 3 — subject (S3)."}),
                "video": ("IMAGE", {"tooltip": "Video frames input. Use frame_count to control how many frames are sampled."}),
                "frame_count": ("INT", {"default": 16, "min": 1, "max": 64, "tooltip": TOOLTIPS.get("frame_count", "")}),
                "duration": (DURATION_OPTIONS, {"default": DEFAULT_DURATION, "tooltip": "Clip length for duration-aware presets (MiniMax/LTX/Wan). Ignored by image presets."}),
                "mmproj_model": (_mmproj_choices(), {"default": MMPROJ_AUTO, "tooltip": "手动指定视觉投影器 mmproj*.gguf；选「自动(跟随主模型)」则沿用原版自动配对"}),
            },
        }

    RETURN_TYPES = ("STRING", "FLOAT")
    RETURN_NAMES = ("PROMPT", "duration")
    FUNCTION = "process"
    CATEGORY = "⚒️ QwenVL-Mod"
    DESCRIPTION = "Qwen Forge 副本 + mmproj 视觉投影器手动选择：GGUF 模型可指定任意本地 mmproj 文件配对"

    def _gguf_process_with_mmproj(self, chosen_mmproj, **kwargs):
        """仅在本次 GGUF 调用期间临时覆盖解析出的 mmproj 路径，完成后还原。"""
        if not chosen_mmproj or chosen_mmproj == MMPROJ_AUTO:
            return self._gguf.process(**kwargs)
        mm_map = _mmproj_files()
        abs_mmproj = mm_map.get(chosen_mmproj) or (
            chosen_mmproj if os.path.isabs(chosen_mmproj) else None
        )
        if not abs_mmproj or not os.path.isfile(abs_mmproj):
            raise FileNotFoundError(f"[SG_QwenForge] 找不到 mmproj 文件: {chosen_mmproj}")
        orig_resolve = _gguf._resolve_model_entry

        def _patched_resolve(name):
            resolved = orig_resolve(name)
            return dataclasses.replace(resolved, mmproj_filename=abs_mmproj)

        with _MMPROJ_LOCK:
            _gguf._resolve_model_entry = _patched_resolve
            try:
                return self._gguf.process(**kwargs)
            finally:
                _gguf._resolve_model_entry = orig_resolve

    def process(
        self,
        model_name,
        preset_prompt,
        camera_tag,
        style_tag,
        prompt,
        max_tokens,
        keep_model_loaded,
        seed,
        keep_last_prompt,
        passthrough=False,
        image=None,
        image2=None,
        image3=None,
        video=None,
        frame_count=16,
        duration=DEFAULT_DURATION,
        mmproj_model=MMPROJ_AUTO,
        **kwargs,
    ):
        preset_prompt = _resolve_face_prompt(preset_prompt, duration)
        prompt = _apply_style_tag(prompt, style_tag)
        extra_images = [kwargs[f"image{i}"] for i in range(4, 10) if kwargs.get(f"image{i}") is not None]
        if model_name.startswith(GGUF_PREFIX):
            m = model_name[len(GGUF_PREFIX):]
            return _with_ui(self._gguf_process_with_mmproj(
                mmproj_model,
                model_name=m,
                device="auto",
                preset_prompt=preset_prompt,
                camera_tag=camera_tag,
                prompt=prompt,
                max_tokens=max_tokens,
                temperature=0.25,
                top_p=0.9,
                repetition_penalty=1.0,
                frame_count=frame_count,
                ctx=32768,
                n_batch=512,
                gpu_layers=-1,
                image_max_tokens=4096,
                top_k=20,
                pool_size=4194304,
                keep_model_loaded=keep_model_loaded,
                seed=seed,
                keep_last_prompt=keep_last_prompt,
                passthrough=passthrough,
                image=image,
                image2=image2,
                image3=image3,
                video=video,
                duration=duration,
                extra_images=extra_images,
            ), duration)

        if model_name.startswith(HF_PREFIX):
            m = model_name[len(HF_PREFIX):]
        else:
            m = model_name
        return _with_ui(self._hf.process(
            model_name=m,
            quantization=Quantization.FP16.value,
            attention_mode="auto",
            use_torch_compile=False,
            device="auto",
            preset_prompt=preset_prompt,
            camera_tag=camera_tag,
            prompt=prompt,
            max_tokens=max_tokens,
            temperature=0.25,
            top_p=0.9,
            num_beams=1,
            repetition_penalty=1.0,
            keep_model_loaded=keep_model_loaded,
            seed=seed,
            keep_last_prompt=keep_last_prompt,
            passthrough=passthrough,
            image=image,
            image2=image2,
            image3=image3,
            video=video,
            frame_count=frame_count,
            duration=duration,
            extra_images=extra_images,
        ), duration)


NODE_CLASS_MAPPINGS = {
    "SG_QwenForge": SG_QwenForge,
}
NODE_DISPLAY_NAME_MAPPINGS = {
    "SG_QwenForge": "⚒️ Qwen Forge (Shanggu·mmproj选择)",
}


# ── 节点面板 Generate 按钮的纯文本直跑路由（对应原包 /qwenvl/generate） ─────────
_GENERATE_NODE = None


def _get_routes():
    srv = sys.modules.get("server")
    if srv is None:
        import importlib
        srv = importlib.import_module("server")
    instance = getattr(getattr(srv, "PromptServer", None), "instance", None)
    return getattr(instance, "routes", None)


def _diag_log_path():
    """慢运行取证日志：user/sg_run_diag.log。"""
    try:
        base = folder_paths.get_user_directory()
    except Exception:
        base = os.path.join(_HERE, "..", "..", "user")
    return os.path.join(base, "sg_run_diag.log")


_ROUTES = _get_routes()


def _install_route(routes):
    if routes is None:
        return

    @routes.post("/sg_qwen_forge/generate")
    async def _sg_generate(request):
        try:
            data = await request.json()
            if not isinstance(data, dict):
                raise ValueError("request body must be an object")
            global _GENERATE_NODE
            if _GENERATE_NODE is None:
                _GENERATE_NODE = SG_QwenForge()
            kwargs = {
                "model_name": str(data.get("model_name") or ""),
                "preset_prompt": str(data.get("preset_prompt") or ""),
                "camera_tag": str(data.get("camera_tag") or "None"),
                "style_tag": str(data.get("style_tag") or "None"),
                "prompt": str(data.get("prompt") or ""),
                "max_tokens": int(data.get("max_tokens") or 8192),
                "keep_model_loaded": bool(data.get("keep_model_loaded")),
                "seed": int(data.get("seed") or 1),
                "keep_last_prompt": bool(data.get("keep_last_prompt")),
                "passthrough": bool(data.get("passthrough")),
                "frame_count": int(data.get("frame_count") or 16),
            }
            if data.get("duration") is not None:
                kwargs["duration"] = str(data["duration"])
            if data.get("mmproj_model") is not None:
                kwargs["mmproj_model"] = str(data["mmproj_model"])
            result = await asyncio.to_thread(_GENERATE_NODE.process, **kwargs)
            if isinstance(result, dict):
                result = result.get("result")
            text = result[0] if isinstance(result, (list, tuple)) else result
            return web.json_response({"text": text})
        except ValueError as error:
            return web.json_response({"error": str(error)}, status=400)
        except Exception as error:
            print(f"[SG_QwenForge Generate] {error}")
            return web.json_response({"error": "Generation failed. Check the ComfyUI console."}, status=500)

    @routes.post("/sg_qwen_forge/unload")
    async def _sg_unload(request):
        """前端「Free VRAM」：卸载 SG_QwenForge 自己持有的 HF / GGUF 模型（原走 /qwenvl/chat/unload）。"""
        node = _GENERATE_NODE
        if node is not None:
            for attr in ("_hf", "_gguf"):
                sub = getattr(node, attr, None)
                if sub is not None and hasattr(sub, "clear"):
                    try:
                        _res = sub.clear()
                        if hasattr(_res, "__await__"):
                            await _res
                    except Exception as error:
                        print(f"[SG_QwenForge Unload] {attr}: {error}")
        return web.json_response({"status": "success", "unloaded": True})

    @routes.post("/sg_qwen_forge/diag")
    async def _sg_diag_post(request):
        """慢运行取证（前端 js/sg_fast_queue.js 上报）：追加一行 JSON 到 user/sg_run_diag.log。"""
        try:
            payload = await request.json()
        except Exception:
            try:
                payload = {"raw": (await request.text())[:4000]}
            except Exception:
                payload = {"raw": ""}
        if not isinstance(payload, dict):
            payload = {"raw": str(payload)[:4000]}
        payload.setdefault("t", time.strftime("%Y-%m-%dT%H:%M:%S"))
        path = _diag_log_path()
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "a", encoding="utf-8") as fh:
                fh.write(json.dumps(payload, ensure_ascii=False) + "\n")
        except Exception as error:
            print(f"[SG_QwenForge Diag] 写入失败: {error}")
        return web.json_response({"ok": True})

    @routes.get("/sg_qwen_forge/diag")
    async def _sg_diag_get(request):
        """读取最近的慢运行取证记录：纯文本最多 16KB；?format=json 返回最近 50 条。"""
        path = _diag_log_path()
        text = ""
        try:
            if os.path.exists(path):
                with open(path, "r", encoding="utf-8", errors="replace") as fh:
                    text = fh.read()[-16384:]
        except Exception as error:
            text = f"read failed: {error}"
        if request.query.get("format") == "json":
            rows = []
            for line in text.splitlines():
                line = line.strip()
                if not line:
                    continue
                try:
                    rows.append(json.loads(line))
                except Exception:
                    pass
            return web.json_response({"ok": True, "rows": rows[-50:]})
        return web.Response(text=text, content_type="text/plain")


_install_route(_ROUTES)
