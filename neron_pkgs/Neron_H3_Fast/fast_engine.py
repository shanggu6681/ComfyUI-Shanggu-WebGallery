# -*- coding: utf-8 -*-
"""⚡ Neron H3 Fast — скоростной движок MiniMax H3 (только ядро, без обвязки).

Задача: минимальные требования (8 ГБ VRAM, 32 ГБ RAM, M.2 4 ГБ/с), максимальная скорость,
приемлемое качество. Всё, что можно вынести в RAM/диск и переиспользовать — выносится;
энкодер и VAE выгружаются сразу после использования, чтобы не держать пик памяти.

Этапы: текст (CLIP → промпт/кадры) → выгрузка → UNET + turbo-LoRA → сэмплинг → выгрузка →
видео-VAE (тайлы) → звук-VAE → выгрузка.
"""

import gc
import logging
import math
import time

import torch

import comfy.model_management

from . import installer

log = logging.getLogger("Neron.H3.Fast")
TAG = "[H3 Fast]"

# ---------------- модели (проверенная колода; ищем по имени файла) ----------------
UNET_NAME = "minimax_h3_fl2va_pruned_int8_convrot.safetensors"
CLIP_NAME = "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors"
VAE_VIDEO_NAME = "minimax_h3_video_vae_fp16.safetensors"
VAE_AUDIO_NAME = "minimax_h3_audio_vae_fp32.safetensors"
TURBO_LORA_NAME = "minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors"
CLIP_TYPE = "minimax"

FPS = 24
MIN_FRAMES = 5
MAX_SECONDS = 15.0
TURBO_SHIFT_VIDEO = 6.0
TURBO_SHIFT_AUDIO = 3.0

MODES = {
    "⚡ Быстро — 8 шагов / 8 steps": 8,
    "🎯 Средне — 6 шагов / 6 steps": 6,
}

SIZE_AUTO = "🤖 авто — 576p по кадру / auto 576p"
SIZE_PRESETS = {
    SIZE_AUTO: None,
    "🖥 1024×576 (16:9)": (1024, 576),
    "📱 576×1024 (9:16)": (576, 1024),
    "⚡ 768×448 (ультра-быстро)": (768, 448),
    "💎 1344×768 (нативно H3)": (1344, 768),
}

UPSCALE_SCALES = {"×1.5": 1.5, "×2": 2.0}
UPSCALE_METHOD_MODEL = "🤖 модель (нейросеть) / model"
UPSCALE_METHOD_DIGITAL = "🔢 Ланцош (цифровой) / Lanczos"
UPSCALE_MODEL_PREFERRED = "4xNomos8kDAT.safetensors"

AUTO_MODEL = "🤖 自动(默认推荐) / Auto (default)"


def _model_choices(kind, default, installer_kind=None):
    """列出 ComfyUI 本地已装模型 + 可自动下载的目录模型，默认推荐项排最前。"""
    import folder_paths
    try:
        files = list(folder_paths.get_filename_list(kind))
    except Exception:
        files = []
    extra = []
    if installer_kind:
        try:
            extra = list(installer.names_for(installer_kind))
        except Exception:
            extra = []
        # 同时并入 Full Pipeline 的可选 H3 模型目录，下拉里能看到全部可选项
        try:
            from neron_pkgs.Neron_H3_Full_Pipeline.neron_h3_engine_v2 import installer as _full_inst
            extra += list(_full_inst.names_for(installer_kind))
        except Exception:
            pass
    out = [AUTO_MODEL]
    seen = set()
    for name in [default] + files + extra:
        if not name or name in seen:
            continue
        seen.add(name)
        out.append(name)
    return out


def _resolve_choice(value, default, kind):
    """把界面选择解析成真实模型文件名（'自动' 或未找到时回退默认）。"""
    if not value or value == AUTO_MODEL or str(value).startswith("🤖"):
        return default
    if _find(kind, str(value), required=False):
        return str(value)
    # 目录里可自动下载的名字也允许直接传
    return str(value)


def _upscale_models():
    """Модели апскейла: установленные + из справочника автодокачки (предпочтительная — первой)."""
    try:
        import folder_paths
        files = [f for f in folder_paths.get_filename_list("upscale_models") if f]
    except Exception:
        files = []
    for n in installer.names_for("upscale_models"):
        if all(str(f).replace("\\", "/").split("/")[-1].lower() != n.lower() for f in files):
            files.append(n)
    pref = [f for f in files if str(f).replace("\\", "/").split("/")[-1].lower() == UPSCALE_MODEL_PREFERRED.lower()]
    return pref + [f for f in files if f not in pref]

OOM_EXC = getattr(comfy.model_management, "OOM_EXCEPTION", torch.cuda.OutOfMemoryError)


class FriendlyError(RuntimeError):
    pass


# ---------------- служебное ----------------
def _node(class_name, **kwargs):
    try:
        import nodes as comfy_nodes
    except Exception as e:
        raise FriendlyError(f"{TAG} ComfyUI не загружен: {e}")
    cls = comfy_nodes.NODE_CLASS_MAPPINGS.get(class_name)
    if cls is None:
        raise FriendlyError(f"{TAG} В ComfyUI нет ноды '{class_name}' — нужно свежее ядро с поддержкой MiniMax H3.")
    return getattr(cls(), cls.FUNCTION)(**kwargs)


def _find(kind, name, required=True):
    """Ищет файл в папке моделей по имени (регистр и подпапки не важны)."""
    import folder_paths
    want = name.lower()
    try:
        for f in folder_paths.get_filename_list(kind):
            if str(f).replace("\\", "/").split("/")[-1].lower() == want:
                return f
    except Exception:
        pass
    if required:
        raise FriendlyError(f"{TAG} Не найден файл модели «{name}» в папке models/{kind}. "
                            f"Положи его туда и перезапусти ComfyUI.")
    return None


def _round32(v):
    return max(32, int(round(float(v) / 32.0)) * 32)


def seconds_to_frames(seconds):
    """Секунды → корректное число кадров H3 (сетка 17k+5, как в движке H3 v2)."""
    raw = max(MIN_FRAMES, int(round(float(seconds) * FPS)))
    rem = raw % 17
    if rem != 5:
        raw += (5 - rem) if rem < 5 else (5 - rem) + 17
    return int(raw)


def _resolve_size(size, image):
    preset = SIZE_PRESETS.get(str(size))
    if preset is not None:
        return int(preset[0]), int(preset[1])
    if image is not None:
        ih, iw = int(image.shape[1]), int(image.shape[2])
        sc = 576.0 / float(min(iw, ih))
        w, h = _round32(iw * sc), _round32(ih * sc)
        if max(w, h) > 1344:
            k = 1344.0 / float(max(w, h))
            w, h = _round32(w * k), _round32(h * k)
        return w, h
    return 1024, 576


def free_memory(reason=""):
    """Выгружает модели и чистит VRAM/RAM между этапами (не трогает файлы — только память)."""
    if reason:
        log.info("%s память: %s", TAG, reason)
    try:
        comfy.model_management.unload_all_models()
        comfy.model_management.cleanup_models()
    except Exception as e:
        log.warning("%s unload_all_models: %s", TAG, e)
    gc.collect()
    try:
        comfy.model_management.soft_empty_cache(force=True)
    except Exception as e:
        log.warning("%s soft_empty_cache: %s", TAG, e)
    if torch.cuda.is_available():
        try:
            torch.cuda.synchronize()
            torch.cuda.empty_cache()
            torch.cuda.ipc_collect()
        except Exception as e:
            log.warning("%s cuda cleanup: %s", TAG, e)


def vram_free_gb():
    if not torch.cuda.is_available():
        return 0.0
    try:
        free, _ = torch.cuda.mem_get_info()
        return free / (1024 ** 3)
    except Exception:
        return 0.0


def _pick_auto_tile(free_gb):
    if free_gb > 12.0:
        return 1024
    if free_gb > 8.0:
        return 768
    if free_gb > 5.0:
        return 512
    if free_gb > 3.0:
        return 384
    return 256


def _decode_video(latent, vae):
    """Тайловый VAE-декод с авто-тайлом под свободную VRAM и уменьшением вдвое при OOM."""
    tile = _pick_auto_tile(vram_free_gb())
    temporal, temporal_overlap, overlap = 64, 8, 64
    while tile >= 128:
        try:
            log.info("%s VAE-видео: tile=%s temporal=%s (свободно VRAM %.1f ГБ)", TAG, tile, temporal, vram_free_gb())
            return _node("VAEDecodeTiled", samples=latent, vae=vae, tile_size=int(tile), overlap=int(overlap),
                         temporal_size=int(temporal), temporal_overlap=int(temporal_overlap))[0]
        except Exception as e:
            if not isinstance(e, (OOM_EXC, torch.cuda.OutOfMemoryError)) or tile <= 128:
                raise
            log.warning("%s OOM на tile=%s → уменьшаю вдвое", TAG, tile)
            free_memory("OOM VAE")
            tile //= 2
            temporal = max(16, temporal // 2)
    raise RuntimeError(f"{TAG} Не удалось декодировать видео даже с tile=128.")


# ---------------- нода ----------------
class NeronH3Fast:
    CATEGORY = "Neron/H3"
    FUNCTION = "generate"
    RETURN_TYPES = ("IMAGE", "AUDIO", "IMAGE")
    RETURN_NAMES = ("video", "audio", "last_frame")

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "prompt": ("STRING", {"default": "", "multiline": True,
                                      "tooltip": "视频中发生的内容（可写中文或俄文；H3 都懂，但英文更稳）。"}),
                "seconds": ("FLOAT", {"default": 5.0, "min": 0.0, "max": MAX_SECONDS, "step": 0.5,
                                      "tooltip": "视频长度 0–15 秒（默认 5）。H3 会自动把帧数对齐到 17k+5 网格。"}),
                "size": (list(SIZE_PRESETS.keys()), {"default": SIZE_AUTO}),
                "mode": (list(MODES.keys()), {"default": list(MODES.keys())[0],
                         "tooltip": "⚡ 快速 — 8 步（验证过的质量）；🎯 中等 — 6 步（更快、略柔和）。已移除 4 步：模型会产生幻觉。"}),
                "seed": ("INT", {"default": 1, "min": 0, "max": 0xFFFFFFFFFFFFFFFF, "control_after_generate": True}),
                # ---------- 模型选择（真实下拉，直接决定引擎加载的文件） ----------
                "unet_model": (_model_choices("diffusion_models", UNET_NAME, "diffusion_models"),
                               {"default": AUTO_MODEL,
                                "tooltip": "主模型 (UNET/Diffusion)：选择 models/diffusion_models 里的文件；选「自动」用推荐默认。"}),
                "clip_model": (_model_choices("text_encoders", CLIP_NAME, "text_encoders"),
                               {"default": AUTO_MODEL,
                                "tooltip": "文本编码器 (CLIP)：models/text_encoders；选「自动」用推荐默认。"}),
                "vae_video_model": (_model_choices("vae", VAE_VIDEO_NAME, "vae"),
                                    {"default": AUTO_MODEL,
                                     "tooltip": "视频 VAE：models/vae；选「自动」用推荐默认。"}),
                "vae_audio_model": (_model_choices("vae", VAE_AUDIO_NAME, "vae"),
                                    {"default": AUTO_MODEL,
                                     "tooltip": "音频 VAE：models/vae；选「自动」用推荐默认。"}),
                "turbo_lora_model": (_model_choices("loras", TURBO_LORA_NAME, "loras"),
                                     {"default": AUTO_MODEL,
                                      "tooltip": "Turbo 加速 LoRA：models/loras；选「自动」用推荐默认。"}),
            },
            "optional": {
                "image": ("IMAGE", {"tooltip": "视频首帧（可选）。"}),
                "last_image": ("IMAGE", {"tooltip": "视频末帧（可选）。"}),
                "mid_frame_1": ("IMAGE", {"tooltip": "约 1/3 处的中间锚点帧（分镜，可选）。"}),
                "mid_frame_2": ("IMAGE", {"tooltip": "约 2/3 处的中间锚点帧（分镜，可选）。"}),
            },
        }

    def generate(self, prompt, seconds, size, mode, seed, image=None, last_image=None,
                 mid_frame_1=None, mid_frame_2=None, unet_model=None, clip_model=None,
                 vae_video_model=None, vae_audio_model=None, turbo_lora_model=None):
        t0 = time.time()
        report = []
        prompt = str(prompt or "").strip()
        if not prompt:
            raise FriendlyError(f"{TAG} Напиши промпт — что должно быть в ролике.")

        sec = max(1.0, min(MAX_SECONDS, float(seconds)))
        frames = seconds_to_frames(sec)
        w, h = _resolve_size(size, image if image is not None else last_image)
        steps = int(MODES.get(str(mode), 8))
        seed = int(seed)
        # 按界面所选解析模型文件；「自动」或旧工作流缺省 → 用推荐默认
        unet_want = _resolve_choice(unet_model, UNET_NAME, "diffusion_models")
        clip_want = _resolve_choice(clip_model, CLIP_NAME, "text_encoders")
        vae_v_want = _resolve_choice(vae_video_model, VAE_VIDEO_NAME, "vae")
        vae_a_want = _resolve_choice(vae_audio_model, VAE_AUDIO_NAME, "vae")
        lora_want = _resolve_choice(turbo_lora_model, TURBO_LORA_NAME, "loras")
        # недостающее из справочника докачивается само (при первом запуске — один раз)
        try:
            installer.ensure([unet_want, clip_want, vae_v_want, vae_a_want, lora_want])
        except Exception as e:
            raise FriendlyError(f"{TAG} Не удалось получить модели: {e}")
        unet_file = _find("diffusion_models", unet_want)
        clip_file = _find("text_encoders", clip_want)
        vae_v_file = _find("vae", vae_v_want)
        vae_a_file = _find("vae", vae_a_want)
        lora_file = _find("loras", lora_want)

        report.append(f"Кадр {w}×{h} · {frames} кадров ({frames / FPS:.2f} с) · режим «{str(mode).split(' — ')[0]}» ({steps} шагов) · seed {seed}")
        log.info("%s старт: %s", TAG, report[-1])
        free_memory("перед стартом")

        # ---- 1. ТЕКСТ: CLIP + VAE-видео (для кадров) → промпт и латент → сразу выгружаем ----
        ts = time.time()
        clip = _node("CLIPLoader", clip_name=clip_file, type=CLIP_TYPE, device="default")[0]
        vae_video = _node("VAELoader", vae_name=vae_v_file)[0]
        kw = {}
        if image is not None:
            kw["first_frame"] = image[:1]
        if last_image is not None:
            kw["last_frame"] = last_image[:1]
        enc = _node("MiniMaxH3ImageToVideo", clip=clip, vae=vae_video, prompt=prompt,
                    width=w, height=h, length=frames, **kw)
        positive, latent = enc[0], enc[1]
        # Кадры-якоря раскадровки (~1/3 и ~2/3 ролика) — держат движение по плану.
        anchors = []
        if mid_frame_1 is not None:
            anchors.append((int(round(frames / 3.0)), mid_frame_1, "1/3"))
        if mid_frame_2 is not None:
            anchors.append((int(round(frames * 2.0 / 3.0)), mid_frame_2, "2/3"))
        for idx, frame_img, label in anchors:
            if idx <= 0 or idx >= frames:
                continue
            positive = _node("MiniMaxH3AddGuide", positive=positive, latent=latent, frame_idx=int(idx),
                             vae=vae_video, image=frame_img[:1])[0]
            report.append(f"Якорь раскадровки {label}: кадр {idx + 1}/{frames}")
        clip = None
        vae_video = None
        free_memory("после кодирования промпта")
        report.append(f"Текст и латент: {time.time() - ts:.1f} с (клип и VAE выгружены)")
        log.info("%s %s", TAG, report[-1])

        # ---- 2. МОДЕЛЬ + TURBO-LORA → СЭМПЛИНГ ----
        ts = time.time()
        unet = _node("UNETLoader", unet_name=unet_file, weight_dtype="default")[0]
        model = _node("LoraLoaderModelOnly", model=unet, lora_name=lora_file, strength_model=1.0)[0]
        model = _node("MiniMaxH3SigmaShift", model=model, shift_video=TURBO_SHIFT_VIDEO,
                      shift_audio=TURBO_SHIFT_AUDIO)[0]
        try:
            model = _node("ModelAttentionBackend", model=model, attention="comfy kitchen attention")[0]
        except Exception as e:
            log.warning("%s внимание comfy kitchen недоступно (%s) — обычное", TAG, e)
        t_load = time.time() - ts
        ts = time.time()
        sampler = _node("KSamplerSelect", sampler_name="res_multistep")[0]
        noise = _node("RandomNoise", noise_seed=seed)[0]
        sigmas = _node("BasicScheduler", model=model, scheduler="simple", steps=steps, denoise=1.0)[0]
        guider = _node("BasicGuider", model=model, conditioning=positive)[0]
        out = _node("SamplerCustomAdvanced", noise=noise, guider=guider, sampler=sampler, sigmas=sigmas,
                    latent_image=latent)[0]
        model = unet = guider = sigmas = sampler = noise = positive = latent = None
        free_memory("после сэмплинга")
        report.append(f"Модель загружена за {t_load:.1f} с · сэмплинг {time.time() - ts:.1f} с")
        log.info("%s %s", TAG, report[-1])

        # ---- 3. ДЕКОД: видео (тайлами) → выгрузка → звук → выгрузка ----
        ts = time.time()
        vae_video = _node("VAELoader", vae_name=vae_v_file)[0]
        video = _decode_video(out, vae_video)
        vae_video = None
        free_memory("после видео-VAE")
        t_v = time.time() - ts
        ts = time.time()
        vae_audio = _node("VAELoader", vae_name=vae_a_file)[0]
        audio = _node("VAEDecodeAudio", samples=out, vae=vae_audio)[0]
        vae_audio = None
        out = None
        free_memory("после аудио-VAE")
        report.append(f"Декод: видео {t_v:.1f} с · звук {time.time() - ts:.1f} с")

        last_frame = video[-1:]
        report.append(f"Готово за {time.time() - t0:.1f} с")
        for line in report:
            log.info("%s %s", TAG, line)
        return (video, audio, last_frame)


class NeronFastUpscale:
    """Апскейл-опция СНАРУЖИ движка: ставится ПОСЛЕ Clarity (по уже сглаженному/грейдованному видео),
    а не по «сырым» кадрам H3. Два способа: нейросеть-модель (4× + уменьшение до ×1.5/×2) или
    цифровой Ланцош ×1.5/×2; сверху — мягкая резкость (ImageSharpen)."""
    CATEGORY = "Neron/H3"
    FUNCTION = "upscale"
    RETURN_TYPES = ("IMAGE",)
    RETURN_NAMES = ("image",)

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "image": ("IMAGE", {"tooltip": "Clarity 处理后的帧（或任意现成帧）。"}),
                "scale": (list(UPSCALE_SCALES.keys()), {"default": "×2",
                          "tooltip": "相对原图的最终放大倍率。"}),
                "sharpness": ("FLOAT", {"default": 0.4, "min": 0.0, "max": 1.5, "step": 0.05,
                                        "tooltip": "放大后的轻度锐化（0 = 关闭）。"}),
                # новые виджеты — в конец (старые workflow со scale/sharpness не сдвигаются)
                "method": ([UPSCALE_METHOD_DIGITAL, UPSCALE_METHOD_MODEL], {"default": UPSCALE_METHOD_DIGITAL,
                           "tooltip": "🔢 Lanczos：数字放大，5 秒视频仅 2–3 秒。🤖 模型（神经网络）：细节略干净，但处理视频非常慢（单帧 4–10 秒，5 秒视频需 4–12 分钟）；适合照片和短片。"}),
                "model": (_upscale_models(), {"default": _upscale_models()[0],
                          "tooltip": "放大模型，来自 models/upscale_models（用于「模型」方式）。"}),
            },
        }

    def upscale(self, image, scale="×2", sharpness=0.4, method=UPSCALE_METHOD_DIGITAL, model=None):
        t0 = time.time()
        k = float(UPSCALE_SCALES.get(str(scale), 2.0))
        h0, w0 = int(image.shape[1]), int(image.shape[2])
        use_model = str(method).startswith("🤖")
        out = None
        if use_model:
            model_file = None if (not model or str(model).startswith("—")) else str(model)
            if model_file:
                try:
                    installer.ensure([model_file])      # нет модели — докачается сама
                    up_model = _node("UpscaleModelLoader", model_name=model_file)[0]
                    up_scale = float(getattr(up_model, "scale", 4.0) or 4.0)
                    factor = k / up_scale
                    chunks = []
                    n = int(image.shape[0])
                    step = 8
                    for i in range(0, n, step):
                        seg = image[i:i + step]
                        big = _node("ImageUpscaleWithModel", upscale_model=up_model, image=seg)[0]
                        if abs(factor - 1.0) > 1e-3:
                            big = _node("ImageScaleBy", image=big, upscale_method="lanczos", scale_by=float(factor))[0]
                        chunks.append(big)
                    out = torch.cat(chunks, dim=0) if len(chunks) > 1 else chunks[0]
                    del chunks, big
                    up_model = None
                    free_memory("после модели апскейла")
                except Exception as e:
                    log.warning("%s модель апскейла %s не сработала (%s) — откат на Ланцош", TAG, model_file, e)
                    out = None
            else:
                log.warning("%s модель апскейла не выбрана (нет в models/upscale_models) — Ланцош", TAG)
        if out is None:
            out = _node("ImageScaleBy", image=image, upscale_method="lanczos", scale_by=k)[0]
        if float(sharpness) > 0.0:
            try:
                out = _node("ImageSharpen", image=out, sharpen_radius=1, sigma=1.0, alpha=float(sharpness))[0]
            except Exception as e:
                log.warning("%s ImageSharpen недоступен (%s) — апскейл без резкости", TAG, e)
        how = ("модель " + str(model)) if use_model and model and not str(model).startswith("—") else "Ланцош"
        log.info("%s Апскейл (%s) %s: %d×%d → %d×%d за %.1f с", TAG, how, scale, w0, h0,
                 int(out.shape[2]), int(out.shape[1]), time.time() - t0)
        return (out,)


NODE_CLASS_MAPPINGS = {"NeronH3Fast": NeronH3Fast, "NeronFastUpscale": NeronFastUpscale}
NODE_DISPLAY_NAME_MAPPINGS = {
    "NeronH3Fast": "⚡ Neron H3 Fast — быстрый движок",
    "NeronFastUpscale": "🔼 Neron H3 Fast — апскейл",
}
