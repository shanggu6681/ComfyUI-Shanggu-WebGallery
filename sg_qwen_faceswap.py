# -*- coding: utf-8 -*-
"""Qwen 2.1 一键换脸节点（Shanggu）。

来源：用户工作流「Face Swap Qwen 2.1 .json」的完整机制封装。该工作流能只换头
不换身体，靠的不是遮罩，而是三件事叠加：

    ① 头部替换 LoRA：bfs_head_v1.1_qwen_2.1（训练目标就是「换头、其余不动」）
    ② head_swap: 专用提示词 + <image1>/<image2> 双图引用
       image1 = 基图（身体/背景/光照/衣服），image2 = 目标头/脸
    ③ TextEncodeQwenImage21 把两张图一起编码，并把 image1 的 VAE latent 当
       起始 latent —— 所以构图/体态由基图钉住，头由 image2 提供身份

工作流实测配置：8步 / CFG1 / euler+simple / denoise=1；模型链为
Turbo加速 LoRA → 头部替换 LoRA → 角色一致性 LoRA(0.65) → 图像修复 LoRA(0.65)。

本节点把它封装成一步：

    base_image(要被换脸的图) + face_image(目标脸) → 换脸结果 IMAGE

与扩图节点 sg_qwen_outpaint.py 保持同一套写法（内置 loader 缓存、LoRA 名自动
纠正子目录前缀、VAEDecode 版本兼容），可以直接替换掉工作流里那一长串节点。
"""
from __future__ import annotations

import numpy as np
import torch
from PIL import Image

# ---------------------------------------------------------------- 默认配置

# 工作流节点 496 的完整正向提示词（head_swap 触发句，<image1>/<image2> 是
# Qwen3-VL 的图引用标记，不能改写成别的写法）
TRIGGER = (
    "head_swap: start with <image1> as the base image, keeping its lighting, "
    "environment, background, clothing and body unchanged. remove the head from "
    "<image1> completely and replace it with the head from <image2>, strictly "
    "preserving the face identity, hair, eye color and nose structure from <image2>. "
    "copy the eye direction, head rotation and micro expressions from <image1>. "
    "match the skin tone and lighting of the new head to the neck and body of "
    "<image1>, seamless neck transition, keep the original image grain and color grading."
)

NEGATIVE = (
    "ugly, blurry, deformed, plastic, artifacts, bad anatomy, bad hands, "
    "missing fingers, extra limbs, oversaturated, color clipping blurry text, "
    "distorted text, garbled characters, watermark, signature"
)

QUALITIES = ["标准(8步·工作流原版)", "精细(20步·不加速)"]
FACE_FITS = ["拉伸贴合(工作流原版)", "等比填充灰底(不变形)", "中心裁剪填满"]

UNET_NAME = "qwen_image_2.1_int8_convrot.safetensors"
CLIP_NAME = "qwen3vl_8b_fp8_scaled.safetensors"
VAE_NAME = "qwen_image_2.1_vae_bf16.safetensors"

# ComfyUI 实际认的名字（带子目录前缀），来自本机 /object_info 实测
LORA_HEAD = "Krea2\\头部替换编辑 [0.8-1.0] bfs_head_v1.1_qwen_2.1.safetensors"
LORA_TURBO = "Krea2\\Turbo加速 [1.0-1.0] p_qwen_image_2.1_8step_v0.1-comfyui-T8.safetensors"
LORA_CONSIST = "Qwen\\角色一致性 [0.5-0.9] qwen-image-2.1-consistency.safetensors"
LORA_RESTORE = "Qwen\\图像修复 [0.5-0.9] qwen-image-2.1-restore.safetensors"


# ---------------------------------------------------------------- 工具函数

def _fl(kind: str, fallback):
    """读 folder_paths 列表，并把已知可用的文件名补进列表最前。

    绘世启动器会用 extra_model_paths.yaml 加载共享模型目录（F 盘），但某些
    启动方式没加载时共享目录模型会缺席，导致默认选中错误模型。
    """
    items = []
    try:
        import folder_paths
        items = list(folder_paths.get_filename_list(kind))
    except Exception:
        pass
    for fb in fallback:
        if fb not in items:
            items.insert(0, fb)
    return items


UNETS = _fl("unet", [UNET_NAME])
CLIPS = _fl("clip", [CLIP_NAME, "qwen3vl_8b_int8_convrot.safetensors"])
VAES = _fl("vae", [VAE_NAME])
LORAS = _fl("loras", [LORA_HEAD, LORA_TURBO, LORA_CONSIST, LORA_RESTORE])


def _default_choice(options, keyword):
    for name in options:
        if keyword in name.lower():
            return name
    return options[0] if options else keyword


def _resolve_lora(requested, keyword):
    """把缺子目录前缀的 LoRA 名字纠正成 folder_paths 真实名字。"""
    try:
        import folder_paths
        names = list(folder_paths.get_filename_list("loras"))
    except Exception:
        names = []
    if not names:
        names = list(LORAS)
    if requested in names:
        return requested
    base = str(requested or "").replace("\\", "/").split("/")[-1].lower()
    for name in names:
        if base and name.replace("\\", "/").split("/")[-1].lower() == base:
            return name
    for name in names:
        if keyword in name.lower():
            return name
    return requested


def _vae_decode(vae, latent):
    """兼容 ComfyUI 两种 VAEDecode 参数顺序（新版 vae 在前，旧版 samples 在前）。"""
    import inspect
    import nodes as comfy_nodes
    fn = comfy_nodes.VAEDecode().decode
    try:
        first = next(iter(inspect.signature(fn).parameters.keys()))
        if first == "vae":
            return fn(vae, latent)[0]
    except (ValueError, TypeError, StopIteration):
        pass
    return fn(latent, vae)[0]


def _align32(n: int) -> int:
    return max(32, int(round(n / 32.0)) * 32)


def _to_pil(t: torch.Tensor) -> Image.Image:
    arr = (t.detach().clamp(0, 1).cpu().numpy() * 255).astype(np.uint8)
    return Image.fromarray(arr[0] if arr.ndim == 4 else arr)


def _to_tensor(pil: Image.Image) -> torch.Tensor:
    return torch.from_numpy(
        np.asarray(pil.convert("RGB"), dtype=np.float32) / 255.0
    ).unsqueeze(0)


def _fit_image(t: torch.Tensor, tw: int, th: int, mode: str) -> torch.Tensor:
    """把单张图变成 (tw, th)，三种适配方式。

    工作流原版用 ImageResizeKJv2 的 resize（直接拉伸到 512×512），所以默认
    拉伸贴合；但目标脸常和基图比例不同，另提供等比填充/中心裁剪避免变形。
    """
    pil = _to_pil(t)
    sw, sh = pil.size
    if str(mode).startswith("等比") or str(mode).startswith("中心"):
        scale = (min if str(mode).startswith("等比") else max)(tw / float(sw), th / float(sh))
        nw, nh = max(1, int(round(sw * scale))), max(1, int(round(sh * scale)))
        r = pil.resize((nw, nh), Image.LANCZOS)
        if str(mode).startswith("等比"):
            canvas = Image.new("RGB", (tw, th), (128, 128, 128))
            canvas.paste(r, ((tw - nw) // 2, (th - nh) // 2))
            r = canvas
        else:
            x, y = (nw - tw) // 2, (nh - th) // 2
            r = r.crop((x, y, x + tw, y + th))
    else:
        r = pil.resize((tw, th), Image.LANCZOS)
    return _to_tensor(r)


class ShangguQwenFaceSwap:
    """Qwen 2.1 一键换脸：基图 + 目标脸 → 只换头、身体背景不变。"""

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "base_image": ("IMAGE", {
                    "tooltip": "基图：要被换脸的图。身体/背景/光照/衣服/构图全部由它决定（对应工作流的 image1）"}),
                "face_image": ("IMAGE", {
                    "tooltip": "目标头/脸图：提供身份、五官、发色。裁成脸部特写效果最好；工作流 image2"}),
                "seed": ("INT", {"default": 0, "min": 0, "max": 0xffffffffffffffff}),
                "quality": (QUALITIES, {"default": QUALITIES[0],
                                        "tooltip": "标准=8步+turbo（原工作流设置）；精细=20步不加速"}),
            },
            "optional": {
                "prompt": ("STRING", {"multiline": True, "default": "",
                                      "tooltip": "追加提示词（可留空）。节点自动加 head_swap 触发句；"
                                                 "触发句里的 <image1>=基图、<image2>=目标脸，别改写"}),
                "negative": ("STRING", {"multiline": True, "default": NEGATIVE,
                                        "tooltip": "负面词，已预填工作流原版"}),
                "auto_prefix": ("BOOLEAN", {"default": True,
                                            "tooltip": "自动加 head_swap 触发句；自己写了完整提示词可关掉"}),
                "long_side": ("INT", {"default": 768, "min": 0, "max": 2048, "step": 32,
                                      "tooltip": "输出长边像素。0=用基图原尺寸（对齐32）。"
                                                 "默认 768 够换脸用，后面还能再放大"}),
                "face_fit": (FACE_FITS, {"default": FACE_FITS[0],
                                         "tooltip": "目标脸图与基图比例不同时怎么适配"}),
                "unet_name": (UNETS, {"default": _default_choice(UNETS, "qwen_image_2.1_int8")}),
                "clip_name": (CLIPS, {"default": _default_choice(CLIPS, "qwen3vl_8b_fp8")}),
                "vae_name": (VAES, {"default": _default_choice(VAES, "qwen_image_2.1_vae_bf16")}),
                "head_lora": (LORAS, {"default": _default_choice(LORAS, "bfs_head")}),
                "turbo_lora": (LORAS, {"default": _default_choice(LORAS, "8step")}),
                "consistency_lora": (LORAS, {"default": _default_choice(LORAS, "consistency")}),
                "restore_lora": (LORAS, {"default": _default_choice(LORAS, "restore")}),
                "head_strength": ("FLOAT", {"default": 1.0, "min": 0.0, "max": 2.0, "step": 0.05,
                                            "tooltip": "头部替换 LoRA 强度。官方推荐 0.8~1.0"}),
                "consistency_strength": ("FLOAT", {"default": 0.65, "min": 0.0, "max": 2.0, "step": 0.05,
                                                   "tooltip": "角色一致性 LoRA 强度，工作流原值 0.65"}),
                "restore_strength": ("FLOAT", {"default": 0.65, "min": 0.0, "max": 2.0, "step": 0.05,
                                               "tooltip": "图像修复 LoRA 强度，工作流原值 0.65"}),
            },
        }

    RETURN_TYPES = ("IMAGE",)
    RETURN_NAMES = ("image",)
    OUTPUT_TOOLTIPS = ("换脸结果：身体/背景/衣服沿用基图，头部换成目标脸的身份",)
    FUNCTION = "swap"
    CATEGORY = "Shanggu/Image"

    @staticmethod
    def _load_models(unet_name, clip_name, vae_name, head_lora, turbo_lora,
                     consistency_lora, restore_lora, head_strength,
                     consistency_strength, restore_strength, fast):
        """走 ComfyUI 内置 loader（有缓存，不会重复占显存）。

        叠加顺序严格照工作流：UNET → Turbo → 头部替换 → 角色一致性 → 图像修复。
        """
        import nodes as comfy_nodes
        model = comfy_nodes.UNETLoader().load_unet(unet_name, "default")[0]
        clip = comfy_nodes.CLIPLoader().load_clip(clip_name, "qwen_image")[0]
        vae = comfy_nodes.VAELoader().load_vae(vae_name)[0]

        if fast and turbo_lora:
            model = comfy_nodes.LoraLoaderModelOnly().load_lora_model_only(
                model, turbo_lora, 1.0)[0]
        if head_lora:
            model = comfy_nodes.LoraLoaderModelOnly().load_lora_model_only(
                model, head_lora, head_strength)[0]
        if consistency_lora:
            model = comfy_nodes.LoraLoaderModelOnly().load_lora_model_only(
                model, consistency_lora, consistency_strength)[0]
        if restore_lora:
            model = comfy_nodes.LoraLoaderModelOnly().load_lora_model_only(
                model, restore_lora, restore_strength)[0]
        return model, clip, vae

    def swap(self, base_image=None, face_image=None, seed=0, quality=QUALITIES[0],
             prompt="", negative=NEGATIVE, auto_prefix=True, long_side=768,
             face_fit=FACE_FITS[0], unet_name=None, clip_name=None, vae_name=None,
             head_lora=None, turbo_lora=None, consistency_lora=None,
             restore_lora=None, head_strength=1.0, consistency_strength=0.65,
             restore_strength=0.65):
        import nodes as comfy_nodes
        from comfy_extras.nodes_qwen import TextEncodeQwenImage21

        if base_image is None or face_image is None:
            raise RuntimeError(
                "[Shanggu 换脸] base_image 或 face_image 是空的：按 Ctrl+R 刷新浏览器页面"
                "（清掉旧版节点缓存）后重新加载工作流即可。")

        unet_name = unet_name or UNET_NAME
        clip_name = clip_name or CLIP_NAME
        vae_name = vae_name or VAE_NAME
        head_lora = _resolve_lora(
            head_lora if head_lora is not None else LORA_HEAD, "bfs_head")
        turbo_lora = _resolve_lora(
            turbo_lora if turbo_lora is not None else LORA_TURBO, "8step")
        consistency_lora = _resolve_lora(
            consistency_lora if consistency_lora is not None else LORA_CONSIST, "consistency")
        restore_lora = _resolve_lora(
            restore_lora if restore_lora is not None else LORA_RESTORE, "restore")

        fast = str(quality).startswith("标准")
        steps = 8 if fast else 20
        cfg = 1.0

        # 触发句 + 追加描述
        scene = (prompt or "").strip()
        if auto_prefix:
            full_prompt = TRIGGER + ("\n" + scene if scene else "")
        else:
            full_prompt = scene or TRIGGER

        model, clip, vae = self._load_models(
            unet_name, clip_name, vae_name, head_lora, turbo_lora,
            consistency_lora, restore_lora, head_strength,
            consistency_strength, restore_strength, fast)

        # 目标尺寸：默认长边 768；long_side=0 表示沿用基图原尺寸
        bh, bw = base_image.shape[1], base_image.shape[2]
        if long_side and long_side > 0:
            if bw >= bh:
                tw, th = _align32(long_side), _align32(round(long_side * bh / bw))
            else:
                tw, th = _align32(round(long_side * bw / bh)), _align32(long_side)
        else:
            tw, th = _align32(bw), _align32(bh)

        results = []
        n = max(int(base_image.shape[0]), int(face_image.shape[0]))
        for i in range(n):
            # 两张图都 resize 到同一尺寸；image1 的 VAE latent 会成为起始 latent，
            # 所以基图决定构图/体态，face_image 只通过注意力提供身份。
            base_ref = _fit_image(base_image[min(i, base_image.shape[0] - 1)], tw, th, "拉伸")
            face_ref = _fit_image(face_image[min(i, face_image.shape[0] - 1)], tw, th, face_fit)

            enc = TextEncodeQwenImage21.execute(
                clip, full_prompt, negative or "", vae, 0,
                {"image_1": base_ref, "image_2": face_ref})
            positive, negative_cond, latent = enc[0], enc[1], enc[2]

            sampled = comfy_nodes.KSampler().sample(
                model, (int(seed) + i) & 0xffffffffffffffff, steps, cfg,
                "euler", "simple", positive, negative_cond, latent, 1.0)[0]
            results.append(_vae_decode(vae, sampled))

        return (torch.cat(results, 0),)


NODE_CLASS_MAPPINGS = {
    "ShangguQwenFaceSwap": ShangguQwenFaceSwap,
}
NODE_DISPLAY_NAME_MAPPINGS = {
    "ShangguQwenFaceSwap": "Qwen换脸→IMAGE (Shanggu)",
}
