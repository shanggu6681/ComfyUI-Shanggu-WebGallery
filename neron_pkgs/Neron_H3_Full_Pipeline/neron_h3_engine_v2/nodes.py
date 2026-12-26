# -*- coding: utf-8 -*-
"""
Neron H3 Engine v2.

Почему v2: у старой ноды настройки «слетали» из-за фронтенд-кода, который вставлял
служебный виджет в начало списка (позиционный сдвиг сохранённых значений) и прятал
виджеты через смену типа. С версии 2.1 у нод есть интерфейс (web/h3_studio.js), но он
безопасный: служебный блок добавляется В КОНЕЦ списка и не сохраняется, значения читаются
и пишутся только по имени виджета, никогда по позиции. Настройки разнесены по трём
коротким нодам со стандартными виджетами:

  Neron H3 Models v2     -> H3_MODELS  (UNET, CLIP, VAE видео/аудио, turbo LoRA)
  Neron H3 LoRA Stack v2 -> H3_LORAS   (3 слота: вкл / файл / сила)
  Neron H3 Engine v2     -> video, audio, last_frame, frames_count

Стандартные виджеты ComfyUI сохраняются и читаются штатно, поэтому сдвигаться им нечему.
Порядок виджетов в уже выпущенных классах менять нельзя — только добавлять в конец.
"""

import logging

import torch

from .frames import (
    DEFAULT_FPS,
    DEFAULT_SECONDS,
    clamp_seconds,
    seconds_to_frames,
)
from .memory import free_between_stages, log_vram
from .lora_cache import NO_LORA
from . import pipeline
from . import hd
from . import installer

log = logging.getLogger("Neron.H3.EngineV2")

NOT_FOUND = "__not_found__"

RESOLUTION_PRESETS = {
    "Кино 16:9 (1344x768)":     (1344, 768),
    "Телефон 9:16 (768x1344)":  (768, 1344),
    "Квадрат 1:1 (1024x1024)":  (1024, 1024),
    "Классика 4:3 (1024x768)":  (1024, 768),
    "Широкий 21:9 (1536x640)":  (1536, 640),
    "Вертикаль 3:4 (768x1024)": (768, 1024),
}
RESOLUTION_MODE_PRESETS = "Пресеты / Presets"
RESOLUTION_MODE_MANUAL = "Ручной / Manual"


def _files(folder_key):
    import folder_paths
    try:
        files = list(folder_paths.get_filename_list(folder_key))
    except Exception as error:  # noqa: BLE001
        log.warning("[H3 v2] не удалось получить список %s: %s", folder_key, error)
        files = []
    return files or [NOT_FOUND]


def _with_default_first(files, default):
    """Подходящий файл по умолчанию ставим первым: если он установлен, виджет откроется на нём."""
    if default in files:
        return [default] + [f for f in files if f != default]
    return files


def _with_downloadable(files, kind):
    """К установленным файлам добавляем те, что нода умеет докачать сама (иначе значение по умолчанию
    не попадёт в список, пока файла нет). Уже сохранённые значения от этого не страдают."""
    real = [f for f in files if f != NOT_FOUND]
    extra = [n for n in installer.names_for(kind) if n not in real]
    out = real + extra
    if NOT_FOUND in files or not out:
        out.append(NOT_FOUND)
    return out


def _lora_choices():
    return [NO_LORA] + [f for f in _files("loras") if f != NOT_FOUND]


def _round_to_divisible(value, by=32):
    value = int(value)
    by = max(1, int(by))
    rounded = (value + by // 2) // by * by
    return max(by, rounded)


def _model_widgets():
    """Пять выборов файлов моделей. Одни и те же и в ноде Models v2, и прямо в ноде Engine v2."""
    return {
        "unet_model": (_with_default_first(
            _with_downloadable(_files("diffusion_models"), "diffusion_models"), pipeline.UNET_NAME),),
        "clip_model": (_with_default_first(
            _with_downloadable(_files("text_encoders"), "text_encoders"), pipeline.CLIP_NAME),),
        "vae_video_model": (_with_default_first(
            _with_downloadable(_files("vae"), "vae"), pipeline.VAE_VIDEO_NAME),),
        "vae_audio_model": (_with_default_first(
            _with_downloadable(_files("vae"), "vae"), pipeline.VAE_AUDIO_NAME),),
        "turbo_lora_model": (
            _with_default_first(
                [NO_LORA] + _with_downloadable(
                    [f for f in _files("loras") if f != NOT_FOUND], "loras"),
                pipeline.TURBO_LORA_NAME),
        ),
    }


# ----------------------------------------------------------------------
class NeronH3ModelsV2:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": _model_widgets()}

    RETURN_TYPES = ("H3_MODELS",)
    RETURN_NAMES = ("models",)
    FUNCTION = "build"
    CATEGORY = "Neron/H3 v2"

    def build(self, unet_model, clip_model, vae_video_model, vae_audio_model, turbo_lora_model):
        models = {
            "unet": unet_model,
            "clip": clip_model,
            "clip_type": pipeline.CLIP_TYPE,
            "vae_video": vae_video_model,
            "vae_audio": vae_audio_model,
            "turbo_lora": turbo_lora_model,
        }
        return (models,)


# ----------------------------------------------------------------------
class NeronH3LoraStackV2:
    @classmethod
    def INPUT_TYPES(cls):
        loras = _lora_choices()
        required = {}
        for i in (1, 2, 3):
            required["slot_%d_enabled" % i] = ("BOOLEAN", {"default": False})
            required["slot_%d_lora" % i] = (loras,)
            required["slot_%d_strength" % i] = ("FLOAT", {
                "default": 1.0, "min": -1.0, "max": 2.0, "step": 0.05,
            })
        return {
            "required": required,
            "optional": {"previous": ("H3_LORAS",)},
        }

    RETURN_TYPES = ("H3_LORAS",)
    RETURN_NAMES = ("loras",)
    FUNCTION = "build"
    CATEGORY = "Neron/H3 v2"

    def build(self, previous=None, **kwargs):
        stack = list(previous) if previous else []
        for i in (1, 2, 3):
            if not kwargs.get("slot_%d_enabled" % i, False):
                continue
            name = kwargs.get("slot_%d_lora" % i, NO_LORA)
            if not name or name == NO_LORA:
                continue
            stack.append((name, float(kwargs.get("slot_%d_strength" % i, 1.0))))
        return (stack,)


# ----------------------------------------------------------------------
class NeronH3EngineV2:
    @classmethod
    def INPUT_TYPES(cls):
        required = {
                "mode": (["Turbo / Турбо", "Normal / Обычный"] + hd.MODES,
                         {"default": "Turbo / Турбо"}),
                "seconds": ("FLOAT", {
                    "default": DEFAULT_SECONDS, "min": 1.0, "max": 15.0, "step": 0.5,
                }),
                "resolution_mode": ([RESOLUTION_MODE_PRESETS, RESOLUTION_MODE_MANUAL],
                                    {"default": RESOLUTION_MODE_PRESETS}),
                "resolution_preset": (list(RESOLUTION_PRESETS.keys()),
                                      {"default": "Кино 16:9 (1344x768)"}),
                "manual_width": ("INT", {"default": 1344, "min": 64, "max": 4096, "step": 32}),
                "manual_height": ("INT", {"default": 768, "min": 64, "max": 4096, "step": 32}),
                "divisible_by": ([8, 16, 32, 64], {"default": 32}),
                "turbo_steps": ("INT", {"default": 8, "min": 1, "max": 50}),
                "normal_steps": ("INT", {"default": 20, "min": 1, "max": 100}),
                "seed": ("INT", {"default": 1, "min": 0, "max": 0xFFFFFFFFFFFFFFFF}),
                "free_after_run": ("BOOLEAN", {"default": True}),
                "decode_tile_size": ("INT", {"default": 0, "min": 0, "max": 2048, "step": 128}),
        }
        # Модели — в КОНЦЕ списка виджетов (порядок уже сохранённых значений не сдвигается).
        # Если подключён вход «models», он главнее этих выборов.
        required.update(_model_widgets())
        return {
            "required": required,
            "optional": {
                "prompt": ("STRING", {"forceInput": True}),
                "models": ("H3_MODELS",),
                "loras": ("H3_LORAS",),
                "ref_image_0": ("IMAGE",),
                "ref_image_1": ("IMAGE",),
                "ref_image_2": ("IMAGE",),
                "ref_image_3": ("IMAGE",),
                "ref_video": ("IMAGE",),
                "ref_video_audio": ("AUDIO",),
                "ref_audio": ("AUDIO",),
                "width": ("INT", {"forceInput": True}),
                "height": ("INT", {"forceInput": True}),
                "length_in": ("INT", {"forceInput": True}),
                "seconds_in": ("FLOAT", {"forceInput": True}),
            },
        }

    RETURN_TYPES = ("IMAGE", "AUDIO", "IMAGE", "INT")
    RETURN_NAMES = ("video", "audio", "last_frame", "frames_count")
    FUNCTION = "generate"
    CATEGORY = "Neron/H3 v2"

    # ------------------------------------------------------------------
    @staticmethod
    def _default_models():
        return {
            "unet": pipeline.UNET_NAME,
            "clip": pipeline.CLIP_NAME,
            "clip_type": pipeline.CLIP_TYPE,
            "vae_video": pipeline.VAE_VIDEO_NAME,
            "vae_audio": pipeline.VAE_AUDIO_NAME,
            "turbo_lora": pipeline.TURBO_LORA_NAME,
        }

    def _resolve_models(self, models, own=None):
        resolved = self._default_models()
        # 1) выбор прямо в этой ноде; 2) подключённый вход «models» главнее (старые графы работают как раньше)
        for key, value in (own or {}).items():
            if value and value != NOT_FOUND:
                resolved[key] = value
        if models:
            for key, value in models.items():
                if value and value != NOT_FOUND:
                    resolved[key] = value
        # Явно сообщаем, с какими файлами работаем: это видно в логе при любой ошибке.
        log.info("[H3 v2] модели: unet=%s clip=%s vae_video=%s vae_audio=%s turbo=%s",
                 resolved["unet"], resolved["clip"], resolved["vae_video"],
                 resolved["vae_audio"], resolved["turbo_lora"])
        return resolved

    def _resolve_size(self, kw):
        divisible_by = int(kw.get("divisible_by", 32))
        w_in, h_in = kw.get("width"), kw.get("height")
        if w_in is not None and h_in is not None:
            w, h, source = int(w_in), int(h_in), "from_input"
        elif str(kw.get("resolution_mode")) == RESOLUTION_MODE_MANUAL:
            w, h, source = int(kw["manual_width"]), int(kw["manual_height"]), "manual"
        else:
            preset = str(kw.get("resolution_preset"))
            w, h = RESOLUTION_PRESETS.get(preset, (1344, 768))
            source = "preset: " + preset
        w = _round_to_divisible(w, divisible_by)
        h = _round_to_divisible(h, divisible_by)
        log.info("[H3 v2] размер %sx%s (%s, кратно %s)", w, h, source, divisible_by)
        return w, h

    @staticmethod
    def _black_frame(width, height):
        return torch.zeros((1, int(height), int(width), 3), dtype=torch.float32)

    # ------------------------------------------------------------------
    def generate(self, mode, seconds, resolution_mode, resolution_preset, manual_width,
                 manual_height, divisible_by, turbo_steps, normal_steps, seed,
                 free_after_run, decode_tile_size,
                 unet_model=None, clip_model=None, vae_video_model=None,
                 vae_audio_model=None, turbo_lora_model=None,
                 prompt=None, models=None, loras=None,
                 ref_image_0=None, ref_image_1=None, ref_image_2=None, ref_image_3=None,
                 ref_video=None, ref_video_audio=None, ref_audio=None,
                 width=None, height=None, length_in=None, seconds_in=None):
        prompt = str(prompt).strip() if prompt else ""
        if not prompt:
            raise ValueError("[H3 v2] Промпт не подключён: подключи вход 'prompt'.")

        if seconds_in is not None and float(seconds_in) > 0:
            seconds = float(seconds_in)
        seconds = clamp_seconds(seconds)
        if length_in is not None and int(length_in) > 0:
            total_frames = int(length_in)
        else:
            total_frames = seconds_to_frames(seconds, DEFAULT_FPS)

        kw = dict(resolution_mode=resolution_mode, resolution_preset=resolution_preset,
                  manual_width=manual_width, manual_height=manual_height,
                  divisible_by=divisible_by, width=width, height=height)
        w, h = self._resolve_size(kw)
        resolved_models = self._resolve_models(models, {
            "unet": unet_model, "clip": clip_model, "vae_video": vae_video_model,
            "vae_audio": vae_audio_model, "turbo_lora": turbo_lora_model})
        # Недостающие файлы H3 докачиваются сами (только из справочника installer.MANIFEST).
        installer.ensure([resolved_models.get(k) for k in
                          ("unet", "clip", "vae_video", "vae_audio", "turbo_lora") if resolved_models.get(k)])
        user_loras = [(str(n), float(s)) for (n, s) in (loras or [])]
        tile = int(decode_tile_size or 0)
        seed = int(seed)

        try:
            if mode in hd.PRESETS:
                hw, hh = hd.canvas(w, h)
                free_between_stages("HD: перед стартом")
                video, audio, last_frame, frames_count, report = hd.generate(
                    mode=mode, prompt=prompt,
                    ref_images=[ref_image_0, ref_image_1, ref_image_2, ref_image_3],
                    width=hw, height=hh, length=total_frames, seed=seed,
                    user_loras=user_loras, models=resolved_models,
                    decode_tile_size=tile, ref_video=ref_video,
                    ref_video_audio=ref_video_audio, ref_audio=ref_audio)
                return {"ui": {"text": ["\n".join(report)]},
                        "result": (video, audio, last_frame, frames_count)}

            is_turbo = str(mode).startswith("Turbo")
            steps = int(turbo_steps) if is_turbo else int(normal_steps)
            shift_video, shift_audio = (6, 3) if is_turbo else (12, 3)
            if ref_image_0 is None:
                ref_image_0 = self._black_frame(w, h)

            log_vram("Before generation")
            free_between_stages("Перед стартом генерации")
            video, audio, last_frame, frames_count = pipeline.generate(
                prompt=prompt,
                ref_images=[ref_image_0, ref_image_1, ref_image_2, ref_image_3],
                width=w, height=h, length=total_frames, is_turbo=is_turbo,
                steps=steps, shift_video=shift_video, shift_audio=shift_audio,
                seed=seed, user_loras=user_loras, models=resolved_models,
                decode_tile_size=tile, ref_video=ref_video,
                ref_video_audio=ref_video_audio, ref_audio=ref_audio)
            return (video, audio, last_frame, frames_count)
        finally:
            if free_after_run:
                free_between_stages("После генерации (free_after_run)")


NODE_CLASS_MAPPINGS = {
    "NeronH3LoraStackV2": NeronH3LoraStackV2,
    "NeronH3EngineV2": NeronH3EngineV2,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "NeronH3LoraStackV2": "🎨 Neron H3 LoRA Stack v2",
    "NeronH3EngineV2": "🎥 Neron H3 Engine v2",
}
