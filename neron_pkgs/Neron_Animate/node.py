# -*- coding: utf-8 -*-
"""🎬 Neron Animate — оживление фото на Wan Animate 2 (одна нода).

Фото персонажа + видео-донор → персонаж с фото повторяет движение из видео.
Без скелета и извлечения поз: движение берётся из сырых кадров донора (как в официальном шаблоне ComfyUI).
Короткий ролик (до 81 кадра ≈ 3.4 с) — одним проходом; длиннее (до 30 с) — кусками по 81 кадр
с продолжением движения (continue_motion / video_frame_offset / trim_image, как в официальном шаблоне).
Пустой prompt — сцена, фон и одежда как на фото; кнопка «👁 Опиши фото» в панели заполнит prompt по фото.
После генерации кадры остаются в RAM для «✨ Студии» (studio.py + роуты /neron_animate/studio/*): превью «до/после»,
карточки кадров и полировка Clarity (из neron-h3-full-pipeline, если стоит) + сохранение mp4 без перегенерации.
"""
import json
import logging

from comfy_execution.graph import ExecutionBlocker

from . import animate_engine as E
from . import studio

log = logging.getLogger("Neron.Animate")

AUTO_MODEL = "🤖 自动(按质量档自动选择) / Auto (by quality)"


def _model_choices(role, kind):
    """列出该角色本地已装模型 + packs.json 里可自动下载的文件名。"""
    import folder_paths
    files = []
    try:
        files = list(folder_paths.get_filename_list(kind))
    except Exception:
        pass
    catalog = []
    try:
        for pid in ("standard", "distill"):
            _, pack = E.downloader.get_pack(pid)
            for entry in pack["files"]:
                if entry.get("role") == role:
                    catalog.append(E.downloader.file_name(entry))
                    catalog.extend(entry.get("alternatives") or [])
    except Exception:
        pass
    out = [AUTO_MODEL]
    seen = set()
    for name in files + catalog:
        if not name or name in seen:
            continue
        seen.add(name)
        out.append(name)
    return out


class NeronAnimate:
    CATEGORY = "Neron/Animate"
    FUNCTION = "generate"
    RETURN_TYPES = ("VIDEO", "IMAGE", "FLOAT")
    RETURN_NAMES = ("video", "frames", "fps")
    OUTPUT_TOOLTIPS = ("Видео после подтверждения в Студии → Save Video. EN: Studio-approved video → Save Video.",
                       "Кадры картинками (IMAGE) для превью/обработки. EN: output frames as IMAGE.",
                       "Частота кадров ролика (как у видео-донора). EN: frame rate of the output clip.")
    DESCRIPTION = ("Оживление фото: фото персонажа + видео-донор → персонаж с фото повторяет движение из видео "
                   "(Wan Animate 2, без извлечения скелета). Пустой prompt — сцена и одежда как на фото; длинные "
                   "ролики — кусками (до 30 с), кнопка «👁 Опиши фото» — локальный vision-капшен. Авто-докачка "
                   "моделей, два режима: стандарт 6 шагов + LoRA и дистилл 10 шагов. Кнопка «✨ Студия»: кадры "
                   "готового ролика в RAM, превью до/после, карточки и полировка Clarity, сохранение без "
                   "перегенерации. EN: photo animation with Wan Animate 2 (empty prompt keeps the photo's scene; "
                   "long clips in chunks; optional photo caption; Studio edits and saves the rendered clip "
                   "without re-rendering).")

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                # ---------- ГЛАВНОЕ / MAIN ----------
                "prompt": ("STRING", {"multiline": True, "default": E.PROMPT_DEFAULT,
                           "tooltip": "留空：场景、背景、光线和服装保持与照片一致（效果最佳）。填写文字会按描述覆盖场景/形象，建议分两行写 Character Description（角色）与 Background description（背景）；点「👁 描述照片」可自动从 LoadImage 照片生成。"}),
                "pose_prompt": ("STRING", {"multiline": True, "default": E.POSE_DEFAULT,
                                "tooltip": "发生的动作：描述源视频的运动（跳舞、走路、手势、运镜），提示模型要复现什么，建议用英文。"}),
                "seconds": ("FLOAT", {"default": E.DEFAULT_SECONDS, "min": E.MIN_SECONDS, "max": E.MAX_SECONDS,
                            "step": 0.1,
                            "tooltip": "视频时长（1–30 秒）。≤3.4 秒（24fps 的 81 帧）一次生成；更长会按 81 帧分段并延续动作（同官方 Wan Animate 2 模板）。5 秒≈2 段≈4 分钟，10 秒≈3 段≈7–8 分钟，15 秒≈11–12 分钟，20 秒≈15 分钟（标准 480×848）。源视频较短时取「起始秒数」后的全部长度。"}),
                "size": (E.SIZE_CHOICES, {"default": E.SIZE_CHOICES[0],
                          "tooltip": "画面尺寸。默认 480×848（竖版照片、16GB 显存实测）。「自动按照片」保持照片比例、短边 480；「自定义尺寸」在 ⚙ 专家中设置宽×高（需为 16 的倍数）。"}),
                "quality": (E.QUALITY_CHOICES, {"default": E.QUALITY_CHOICES[0],
                            "tooltip": "🎯 标准：Wan Animate 2 基础模型 + lightx2v LoRA，6 步，更快、细节略锐（81 帧约 2:24）。⚡ 蒸馏：单一蒸馏模型，10 步，画质相当但更慢（约 3:30–3:45）。两种模式模型文件不同，点「📥 模型」只下载所需文件。"}),
                # ---------- ⚙ ЭКСПЕРТ / EXPERT ----------
                "seed": ("INT", {"default": 42, "min": 0, "max": 0xFFFFFFFFFFFFFFFF,
                          "tooltip": "种子（变体编号）。相同种子 + 相同输入 = 相同视频。"}),
                "width": ("INT", {"default": 480, "min": 128, "max": 1280, "step": 16,
                          "tooltip": "手动宽度，仅在「🔧 自定义尺寸」时生效，需为 16 的倍数。"}),
                "height": ("INT", {"default": 848, "min": 128, "max": 1280, "step": 16,
                           "tooltip": "手动高度，仅在「🔧 自定义尺寸」时生效，需为 16 的倍数。"}),
                "steps": ("INT", {"default": 0, "min": 0, "max": 50, "step": 1,
                          "tooltip": "采样步数。0 = 自动（标准 6 步 / 蒸馏 10 步）。越少越快越粗糙，增多通常无益（lcm）。"}),
                "cfg": ("FLOAT", {"default": 1.0, "min": 0.0, "max": 10.0, "step": 0.1,
                          "tooltip": "CFG。模板为 1.0（lcm + LoRA 几乎不响应 cfg），仅在明白用途时修改。"}),
                "shift": ("FLOAT", {"default": 5.0, "min": 0.0, "max": 20.0, "step": 0.5,
                           "tooltip": "调度偏移（ModelSamplingSD3），模板为 5.0。"}),
                "pose_strength": ("FLOAT", {"default": 1.0, "min": 0.0, "max": 10.0, "step": 0.05,
                                 "tooltip": "源视频运动的影响强度。1.0 为训练默认值；更低复现更弱，更高更强。0.0 不会完全关闭运动。"}),
                "pose_start": ("FLOAT", {"default": 0.0, "min": 0.0, "max": 1.0, "step": 0.05,
                              "tooltip": "从第百分之几步开始接入运动（0.0 = 从头开始）。窗口外跳过姿态分支，速度更快。"}),
                "pose_end": ("FLOAT", {"default": 1.0, "min": 0.0, "max": 1.0, "step": 0.05,
                            "tooltip": "运动作用到第百分之几步。例如 0.7：保留编排，同时让细节更自由。"}),
                "ref_strength": ("FLOAT", {"default": 1.0, "min": 0.0, "max": 10.0, "step": 0.05,
                                "tooltip": "对照片的绑定强度（相似度/服装）。1.0 为训练默认值；更低更自由，更高更贴合照片。"}),
                "skip_sec": ("FLOAT", {"default": 0.0, "min": 0.0, "max": 600.0, "step": 0.1,
                             "tooltip": "不从源视频开头、而从这一秒开始取运动，方便截取长视频的最佳片段。"}),
                "keep_audio": ("BOOLEAN", {"default": True,
                              "tooltip": "将源视频音轨合并到结果中（按片段长度精确裁切）。模型不生成音频，这是源视频的原声。"}),
                "negative": ("STRING", {"multiline": True, "default": E.NEGATIVE_DEFAULT,
                             "tooltip": "负面提示词。默认为官方模板的 Wan 标准负面词，通常无需改动。"}),
                "cache_device": (["cpu", "gpu"], {"default": "cpu",
                                 "tooltip": "姿态缓存（运动分支的激活值）存放位置。cpu：存在内存，16GB 显存安全（int8 约 6GB RAM）；gpu：显存够时更快。"}),
                "cache_dtype": (["int8", "default", "int4"], {"default": "int8",
                                "tooltip": "姿态缓存精度：int8 内存占用比 default(bf16) 少一半、画质相同；int4 少四分之三，但可能略糊。"}),
            },
            "optional": {
                "photo": ("IMAGE", {"forceInput": True,
                          "tooltip": "角色照片（LoadImage → photo）。建议全身、构图与源视频一致（全身对全身）。「👁 描述照片」也依据此图。"}),
                "video": ("VIDEO", {"forceInput": True,
                          "tooltip": "带运动的源视频（LoadVideo → video）。任意长度：从「起始秒数」起截取所需时长（长片段按 81 帧分段延续动作）。"}),
                "color_lock": ("FLOAT", {"default": .85, "min": 0., "max": 1., "step": .05}),
                "expression": ("BOOLEAN", {"default": True}),
                "studio_request": ("STRING", {"default": ""}),
                # ---------- 模型选择（真实下拉，直接决定引擎加载的文件；放最后以兼容旧工作流 widget 顺序） ----------
                "unet_model": (_model_choices("unet", "diffusion_models"), {"default": AUTO_MODEL,
                               "tooltip": "主动画模型 (UNET)：models/diffusion_models；「自动」按质量档选择。"}),
                "clip_model": (_model_choices("clip", "text_encoders"), {"default": AUTO_MODEL,
                               "tooltip": "文本编码器 (CLIP)：models/text_encoders；「自动」按质量档选择。"}),
                "clip_vision_model": (_model_choices("clip_vision", "clip_vision"), {"default": AUTO_MODEL,
                               "tooltip": "视觉编码器 (CLIP Vision)：models/clip_vision；「自动」按质量档选择。"}),
                "vae_model": (_model_choices("vae", "vae"), {"default": AUTO_MODEL,
                               "tooltip": "视频 VAE：models/vae；「自动」按质量档选择。"}),
                "lora_model": (_model_choices("lora", "loras"), {"default": AUTO_MODEL,
                               "tooltip": "加速 LoRA：models/loras；「自动」按质量档选择（蒸馏档不需要）。"}),
            },
            "hidden": {"unique_id": "UNIQUE_ID"},
        }

    def generate(self, prompt, pose_prompt, seconds, size, quality, seed, width, height, steps, cfg, shift,
                 pose_strength, pose_start, pose_end, ref_strength, skip_sec, keep_audio, negative,
                 cache_device, cache_dtype, photo=None, video=None, unique_id=None, color_lock=.85,
                 expression=True, studio_request="", unet_model=None, clip_model=None,
                 clip_vision_model=None, vae_model=None, lora_model=None):
        if studio_request:
            frames, fps, audio = studio.for_graph(unique_id, json.loads(studio_request))
            result = E._node("CreateVideo", images=frames, fps=fps, audio=audio)[0]
            return (result, frames, fps)
        _, frames, fps, report, audio = E.generate(
            photo=photo, video=video, prompt=prompt, pose_prompt=pose_prompt, seconds=seconds, size=size,
            quality=quality, seed=seed, width=width, height=height, steps=steps, cfg=cfg, shift=shift,
            pose_strength=pose_strength, pose_start=pose_start, pose_end=pose_end, ref_strength=ref_strength,
            skip_sec=skip_sec, keep_audio=keep_audio, negative=negative, cache_device=cache_device,
            cache_dtype=cache_dtype, color_lock=color_lock, expression=expression,
            model_overrides={"unet": unet_model, "clip": clip_model, "clip_vision": clip_vision_model,
                             "vae": vae_model, "lora": lora_model})
        for line in report:
            log.info("%s %s", E.TAG, line)
        # Выходы графа открываются только после подтверждения в Студии.
        studio.put(unique_id, frames, fps, audio)
        return {"ui": {"text": ["\n".join(report)]}, "result": (ExecutionBlocker(None),) * 3}

    @classmethod
    def IS_CHANGED(cls, **kwargs):
        # A cached blocker would leave Studio empty after the user drops the clip.
        return float("nan")


NODE_CLASS_MAPPINGS = {"NeronAnimate": NeronAnimate}
NODE_DISPLAY_NAME_MAPPINGS = {"NeronAnimate": "🎬 Neron Animate / Оживление фото (Wan Animate 2)"}
