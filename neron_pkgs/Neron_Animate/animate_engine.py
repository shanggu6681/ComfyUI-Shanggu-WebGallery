# -*- coding: utf-8 -*-
"""🎬 Neron Animate — движок оживления фото на Wan Animate 2 (ядро ComfyUI 0.49+).

Фото персонажа + видео-донор → персонаж с фото повторяет движение из видео.
Без скелета и извлечения поз: модель сама берёт сырые кадры донора (reference image + driving video).
Короткий ролик (до 3.4 с = 81 кадр при 24 к/с) — одним проходом. Длиннее — кусками, как в официальном
шаблоне «Wan Animate 2» (video_wan_animate2.json): следующий кусок продолжает прошлый
(continue_motion — его последний кадр, video_frame_offset — сдвиг по донору, trim_image — выкидываем
один кадр перекрытия), в конце склейка и обрезка хвоста до точного числа кадров.

Внутри — те же нативные ноды ComfyUI, что в официальном шаблоне «Wan Animate 2»:
  UNETLoader → [LoraLoaderModelOnly] → WanAnimate2Cache → ModelSamplingSD3
  CLIPLoader(umt5, wan) → CLIPTextEncode ×3 (персонаж+фон, негатив, движение)
  CLIPVisionLoader → CLIPVisionEncode ×2 (фото и первый кадр донора)
  VAELoader → WanAnimate2ToVideo → SamplerCustom (lcm, simple) → TrimVideoLatent → VAEDecode → CreateVideo
"""
import gc
import logging
import math
import time

import torch

from . import downloader, guidance

log = logging.getLogger("Neron.Animate")
TAG = "[Neron Animate]"

MAX_FRAMES = 81        # один кусок: 81 кадр (сетка модели 4n+1, ≈ 3.4 с при 24 к/с)
CHUNK_FRAMES = 81
MIN_FRAMES = 5
DEFAULT_FPS = 24.0
MIN_SECONDS = 1.0
DEFAULT_SECONDS = 5.0
MAX_SECONDS = 30.0

# стандартный негатив Wan из официального шаблона
NEGATIVE_DEFAULT = ("色调艳丽，过曝，静态，细节模糊不清，字幕，风格，作品，画作，画面，静止，整体发灰，最差质量，低质量，"
                    "JPEG压缩残留，丑陋的，残缺的，多余的手指，画得不好的手部，画得不好的脸部，畸形的，毁容的，"
                    "形态畸形的肢体，手指融合，静止不动的画面，杂乱的背景，三条腿，背景人很多，倒着走")

# Пусто = модель сохраняет сцену, фон, свет и одежду с фото (проверено: лучший результат).
# Непустой текст перезаписывает сцену/образ по описанию — см. кнопку «👁 Опиши фото» в панели
# (vision-капшен Qwen3.5-9B, caption.py).
PROMPT_DEFAULT = ""

POSE_DEFAULT = "Follow the driving video: body motion, head turns, gaze, blinking and lip movements."

QUALITY_STANDARD = "🎯 Стандарт — 6 шагов + LoRA / 🎯 Standard — 6 steps + LoRA"
QUALITY_DISTILL = "⚡ Дистилл — 10 шагов / ⚡ Distill — 10 steps"
QUALITY_CHOICES = [QUALITY_STANDARD, QUALITY_DISTILL]

SIZE_PORTRAIT = "📱 480×848 · портрет 9:16 / 📱 480×848 · portrait 9:16"
SIZE_LANDSCAPE = "🖥 848×480 · альбом 16:9 / 🖥 848×480 · landscape 16:9"
SIZE_LANDSCAPE_TEMPLATE = "🖥 832×480 · альбом (как в шаблоне) / 🖥 832×480 · landscape (template)"
SIZE_SQUARE = "⬛ 640×640 · квадрат 1:1 / ⬛ 640×640 · square 1:1"
SIZE_AUTO = "🤖 авто по фото / 🤖 auto from photo"
SIZE_MANUAL = "🔧 свой размер / 🔧 custom size"
SIZE_PRESETS = {
    SIZE_PORTRAIT: (480, 848),
    SIZE_LANDSCAPE: (848, 480),
    SIZE_LANDSCAPE_TEMPLATE: (832, 480),
    SIZE_SQUARE: (640, 640),
}
SIZE_CHOICES = [SIZE_PORTRAIT, SIZE_AUTO, SIZE_LANDSCAPE, SIZE_LANDSCAPE_TEMPLATE, SIZE_SQUARE, SIZE_MANUAL]

# этапы для панели ноды (RU / EN — панель переводит по « / »)
ST_VIDEO = "Читаю видео донора / Reading driving video"
ST_TEXT = "Текст / Text"
ST_MODEL = "Загрузка модели / Loading model"
ST_MOTION = "Движение и похожесть / Motion & likeness"
ST_GEN = "Генерация / Generating"
ST_DECODE = "Раскодировка / Decoding"
ST_BUILD = "Сборка видео / Building video"
ST_DONE = "Готово / Done"


class FriendlyError(RuntimeError):
    """Ошибка, которую человек поймёт: что случилось и что сделать, на двух языках."""


# ---------------- служебное ----------------

def send(stage, i=0, total=0):
    try:
        from server import PromptServer
        PromptServer.instance.send_sync("neron_animate.progress", {"stage": stage, "i": int(i), "total": int(total)})
    except Exception:
        pass


def _chunk_stage(base, ci, n):
    """«Генерация / Generating» → «Кусок 2/3 · Генерация / Chunk 2/3 · Generating» (если кусков больше одного)."""
    if n <= 1:
        return base
    ru, _, en = str(base).partition(" / ")
    return f"Кусок {ci + 1}/{n} · {ru} / Chunk {ci + 1}/{n} · {en or ru}"


def free_memory(reason=""):
    """Выгружает модели и чистит VRAM/RAM (не трогает файлы — только память)."""
    if reason:
        log.info("%s память: %s", TAG, reason)
    try:
        import comfy.model_management as mm
        mm.unload_all_models()
        mm.cleanup_models()
    except Exception as e:
        log.warning("%s unload_all_models: %s", TAG, e)
    gc.collect()
    try:
        import comfy.model_management as mm
        mm.soft_empty_cache(force=True)
    except Exception as e:
        log.warning("%s soft_empty_cache: %s", TAG, e)
    if torch.cuda.is_available():
        try:
            torch.cuda.synchronize()
            torch.cuda.empty_cache()
            torch.cuda.ipc_collect()
        except Exception as e:
            log.warning("%s cuda cleanup: %s", TAG, e)


def _is_oom(e):
    # явные типы (torch: CUDA/XPU OutOfMemoryError) + текст ошибки для нестандартных обёрток
    if isinstance(e, MemoryError):
        return True
    for cls in (getattr(torch, "OutOfMemoryError", None), getattr(getattr(torch, "cuda", None), "OutOfMemoryError", None)):
        if cls is not None and isinstance(e, cls):
            return True
    s = str(e).lower()
    return "out of memory" in s or ("alloc" in s and "memory" in s)


def _node(name, **kw):
    """Прямой вызов нативной ноды ComfyUI (и V1-, и V3-ноды). Возвращает кортеж выходов."""
    try:
        import nodes as comfy_nodes
    except Exception as e:
        raise FriendlyError(f"{TAG} ComfyUI не загружен: {e}")
    cls = comfy_nodes.NODE_CLASS_MAPPINGS.get(name)
    if cls is None:
        raise FriendlyError(f"{TAG} В ComfyUI нет ноды «{name}» — нужно свежее ядро ComfyUI с поддержкой Wan Animate 2 "
                            f"(0.49+).\n\nEN: This ComfyUI kernel has no «{name}» node — update ComfyUI.")
    inst = cls()
    out = getattr(inst, "execute")(**kw) if hasattr(inst, "execute") else getattr(inst, cls.FUNCTION)(**kw)
    if hasattr(out, "args"):
        return tuple(out.args)
    return out if isinstance(out, tuple) else (out,)


# ---------------- размеры, кадры и куски ----------------

def _clamp(v, lo, hi):
    return max(lo, min(hi, int(v)))


def _round16(v):
    return max(16, int(round(float(v) / 16.0)) * 16)


def resolve_size(size, photo, width=480, height=848):
    """Размер кадра: пресет, «авто по фото» (короткая сторона 480, длинная ≤ 864) или ручной (кратно 16)."""
    preset = SIZE_PRESETS.get(str(size))
    if preset is not None:
        return int(preset[0]), int(preset[1])
    if str(size) == SIZE_MANUAL:
        return _clamp(_round16(width), 128, 1280), _clamp(_round16(height), 128, 1280)
    ih, iw = int(photo.shape[1]), int(photo.shape[2])
    sc = 480.0 / float(max(1, min(iw, ih)))
    w, h = _round16(iw * sc), _round16(ih * sc)
    if max(w, h) > 864:
        k = 864.0 / float(max(w, h))
        w, h = _round16(w * k), _round16(h * k)
    return _clamp(w, 128, 864), _clamp(h, 128, 864)


def frames_for(seconds, fps, avail=None):
    """Сколько кадров ролика нужно: секунды × fps, но не больше доступных кадров донора."""
    target = max(1, int(round(float(seconds) * float(fps))))
    if avail is not None:
        target = min(target, max(0, int(avail)))
    return max(0, int(target))


def plan_chunks(total):
    """План кусков по числу нужных кадров — та же математика, что в официальном шаблоне Wan Animate 2
    (video_wan_animate2.json, заметка «Start Loop math»): первый кусок короче (4k+1, от 5 до 81),
    дальше полные куски по 81 кадру; каждый следующий повторяет последний кадр прошлого
    (минус 1 кадр перекрытия). Сумма сгенерированного всегда ≥ total, хвост срезается.
    """
    total = int(total)
    if total < MIN_FRAMES:
        return []
    if total <= CHUNK_FRAMES:
        # один кусок: округляем вверх до сетки модели 4n+1, чтобы кадров хватило (напр. 72 → 73, хвост срежется)
        return [4 * math.ceil((total - 1) / 4) + 1]
    b = CHUNK_FRAMES
    k = (total - 2) // (b - 1)
    len0 = 4 * math.ceil((total - b * k + k - 1) / 4) + 1
    return [int(len0)] + [b] * int(k)


def _trim_audio(audio, n_samples):
    """Звук донора, подрезанный (или добитый тишиной) ровно под длину ролика."""
    if audio is None or n_samples <= 0:
        return None
    try:
        wf = audio["waveform"]
        sr = int(audio["sample_rate"])
        wf = wf[..., :n_samples]
        if wf.shape[-1] < n_samples:
            pad = torch.zeros(*wf.shape[:-1], n_samples - wf.shape[-1], dtype=wf.dtype, device=wf.device)
            wf = torch.cat([wf, pad], dim=-1)
        return {"waveform": wf.contiguous(), "sample_rate": sr}
    except Exception as e:
        log.warning("%s звук донора не приложился: %s", TAG, e)
        return None


# ---------------- основной проход ----------------

def generate(photo, video, prompt, pose_prompt, seconds, size, quality, seed, width, height, steps, cfg, shift,
             pose_strength, pose_start, pose_end, ref_strength, skip_sec, keep_audio, negative,
             cache_device, cache_dtype, color_lock=.85, expression=True, model_overrides=None):
    """Возвращает (video, frames, fps, report_lines, audio) — audio = дорожка донора, приложенная к ролику."""
    t0 = time.time()
    if photo is None:
        raise FriendlyError(f"{TAG} Подключи вход photo — фото персонажа (LoadImage → photo).\n\n"
                            f"EN: Wire a photo into the photo input (LoadImage → photo).")
    if video is None:
        raise FriendlyError(f"{TAG} Подключи вход video — видео-донор с движением (LoadVideo → video).\n\n"
                            f"EN: Wire a driving video into the video input (LoadVideo → video).")

    # ---- модели: только нужный пакет ----
    pack_id = "distill" if str(quality or "").startswith("⚡") else "standard"
    found, missing = downloader.resolve(pack_id)
    # 用户手动选的模型优先：直接覆盖对应角色，并从缺失列表移除
    for role, wanted in (model_overrides or {}).items():
        if not wanted or "自动" in str(wanted) or str(wanted).startswith("🤖"):
            continue
        kind = {"unet": "diffusion_models", "clip": "text_encoders",
                "clip_vision": "clip_vision", "vae": "vae", "lora": "loras"}.get(role)
        key = downloader.find(kind, str(wanted)) if kind else None
        if key:
            found[role] = key
            _, pack = downloader.get_pack(pack_id)
            need = [downloader.file_name(e) for e in pack["files"] if e.get("role") == role]
            missing = [m for m in missing if m not in need]
        else:
            raise FriendlyError(f"{TAG} 找不到模型文件 «{wanted}»（角色 {role}，目录 models/{kind}）。"
                                f"\n\nEN: Model file not found: {wanted} in models/{kind}.")
    if missing:
        _, pack = downloader.get_pack(pack_id)
        raise FriendlyError(f"{TAG} Не хватает моделей Wan Animate 2 ({pack['title']}):\n  • " + "\n  • ".join(missing) +
                            f"\n\nНажми «📥 Модели» в панели ноды ({pack.get('known_size_note', '')}) — она скачает только "
                            f"недостающее.\n\nEN: Missing Wan Animate 2 models. Click «📥 Models» on the node — it "
                            f"downloads only what is missing.")

    seconds = max(MIN_SECONDS, min(MAX_SECONDS, float(seconds or DEFAULT_SECONDS)))
    skip = max(0.0, float(skip_sec or 0.0))
    if float(pose_start) > float(pose_end):
        raise FriendlyError(f"{TAG} pose_start ({pose_start}) больше pose_end ({pose_end}) — окно движения должно "
                            f"начинаться раньше, чем заканчиваться.\n\nEN: pose_start must not be greater than pose_end.")

    # ---- 1. видео-донор: читаем только нужный кусок (skip_sec … skip_sec + seconds) ----
    send(ST_VIDEO)
    trimmed = False
    src = video
    if hasattr(video, "as_trimmed"):
        try:
            t = video.as_trimmed(skip, seconds + 0.75, strict_duration=False)
            if t is not None:
                src = t
                trimmed = True
        except Exception as e:
            log.warning("%s обрезка донора не вышла (%s) — читаю как есть", TAG, e)
    try:
        comp = src.get_components()
        frames = comp.images
        fps = float(comp.frame_rate) if comp.frame_rate else DEFAULT_FPS
        audio = comp.audio
        del comp, src
    except FriendlyError:
        raise
    except Exception as e:
        raise FriendlyError(f"{TAG} Не удалось прочитать видео-донор: {e}\n\nEN: Could not read the driving video: {e}")
    if not isinstance(frames, torch.Tensor) or frames.ndim != 4:
        raise FriendlyError(f"{TAG} Видео-донор не удалось прочитать как кадры (нужен обычный видеофайл).\n\n"
                            f"EN: The driving video could not be read as frames.")
    if skip > 0 and not trimmed:
        frames = frames[int(round(skip * fps)):]
        if keep_audio and audio is not None:
            start_sample = round(skip * audio["sample_rate"])
            audio = {**audio, "waveform": audio["waveform"][..., start_sample:]}
    n_src = int(frames.shape[0])
    wanted = frames_for(seconds, fps)
    total = min(wanted, n_src)
    if total < MIN_FRAMES:
        raise FriendlyError(f"{TAG} Видео-донор слишком короткий: после пропуска {skip:g} с осталось кадров: {n_src} "
                            f"при {fps:.2f} к/с, а нужно минимум {MIN_FRAMES}. Уменьши «начать с секунды» или возьми донор "
                            f"подлиннее.\n\nEN: The driving video is too short: {n_src} frames left after skipping {skip:g} s "
                            f"at {fps:.2f} fps, need at least {MIN_FRAMES}. Lower skip_sec or pick a longer video.")
    lens = plan_chunks(total)
    n_chunks = len(lens)
    if n_src < wanted:
        log.info("%s донор короче запрошенного — беру %d кадров (%.2f с)", TAG, total, total / fps)
    pose_frames = frames[:total]
    del frames

    w, h = resolve_size(size, photo, width, height)

    # ---- 2. текст ----
    send(ST_TEXT)
    clip = _node("CLIPLoader", clip_name=found["clip"], type="wan", device="default")[0]
    pos = _node("CLIPTextEncode", clip=clip, text=str(prompt or ""))[0]
    neg = _node("CLIPTextEncode", clip=clip, text=str(negative or NEGATIVE_DEFAULT))[0]
    pose_cond = _node("CLIPTextEncode", clip=clip, text=str(pose_prompt or ""))[0]
    del clip

    # ---- 3. модель (+ кэш поз + shift) ----
    send(ST_MODEL)
    n_steps = int(steps or 0)
    if n_steps <= 0:
        n_steps = 10 if pack_id == "distill" else 6
    try:
        model = _node("UNETLoader", unet_name=found["unet"], weight_dtype="default")[0]
        if found.get("lora"):
            model = _node("LoraLoaderModelOnly", model=model, lora_name=found["lora"], strength_model=1.0)[0]
        model = _node("WanAnimate2Cache", model=model, device=str(cache_device or "cpu"),
                      dtype=str(cache_dtype or "int8"))[0]
        model = _node("ModelSamplingSD3", model=model, shift=float(shift))[0]

        # ---- 4. похожесть (CLIP vision фото и первого кадра донора) + расписание ----
        send(_chunk_stage(ST_MOTION, 0, n_chunks))
        import comfy.utils as cu
        clip_vision = _node("CLIPVisionLoader", clip_name=found["clip_vision"])[0]
        vae = _node("VAELoader", vae_name=found["vae"])[0]
        photo_f = photo[:1].float().detach()
        ref = cu.common_upscale(photo_f.movedim(-1, 1), w, h, "area", "center").movedim(1, -1).contiguous()
        target = guidance.colour_stats(ref) if color_lock else None
        detected = 0
        detector = guidance.face_detector(w, h) if expression else None
        if detector is not None:
            driving = torch.empty((total, h, w, 3), dtype=torch.float32, device="cpu")
            for i in range(0, total, 8):
                batch = pose_frames[i:i+8, ..., :3].float().movedim(-1, 1)
                driving[i:i+8].copy_(cu.common_upscale(batch, w, h, "area", "center").movedim(1, -1))
            del batch
            pose_frames = driving
            del driving
            detected = guidance.enhance_expression(pose_frames, detector)
            del detector
        ref_vis = _node("CLIPVisionEncode", clip_vision=clip_vision, image=ref, crop="none")[0]
        pose_views = []
        start = 0
        for length in (lens if expression else lens[:1]):
            pose0 = cu.common_upscale(pose_frames[start:start+1].float().movedim(-1, 1), w, h, "area", "center").movedim(1, -1).contiguous()
            pose_views.append(_node("CLIPVisionEncode", clip_vision=clip_vision, image=pose0, crop="none")[0])
            start += length - 1
        del pose0, photo_f, clip_vision

        sigmas = _node("BasicScheduler", model=model, scheduler="simple", steps=int(n_steps), denoise=1.0)[0]
        sampler = _node("KSamplerSelect", sampler_name="lcm")[0]
        base_seed = int(seed) & 0xFFFFFFFFFFFFFFFF

        # ---- 5. куски: генерация → декод → склейка (как цикл в официальном шаблоне) ----
        out_frames = None
        filled = 0
        prev = None      # последний кадр прошлого куска → continue_motion
        off = 0          # video_frame_offset: с какого кадра донора начинается кусок
        for ci, L in enumerate(lens):
            cstage = lambda base, _ci=ci: _chunk_stage(base, _ci, n_chunks)
            if ci > 0:
                send(cstage(ST_MOTION))
            kw = dict(positive=pos, negative=neg, vae=vae, width=int(w), height=int(h), length=int(L),
                      batch_size=1, video_frame_offset=int(off), pose_strength=float(pose_strength),
                      pose_start_percent=float(pose_start), pose_end_percent=float(pose_end),
                      reference_image_strength=float(ref_strength), reference_image=ref, pose_video=pose_frames,
                      clip_vision_output=ref_vis, positive_pose=pose_cond, clip_vision_output_pose=pose_views[ci if expression else 0])
            if prev is not None:
                kw["continue_motion"] = prev
            positive, negative_c, latent, trim_latent, trim_image, _off_next = _node("WanAnimate2ToVideo", **kw)
            del kw

            # сэмплинг (lcm + simple, шаги BasicScheduler); сид куска = seed + номер куска
            send(cstage(ST_GEN), 0, n_steps)
            cseed = (base_seed + ci) & 0xFFFFFFFFFFFFFFFF
            samples = _node("SamplerCustom", model=model, add_noise=True, noise_seed=cseed, cfg=float(cfg),
                            positive=positive, negative=negative_c, sampler=sampler, sigmas=sigmas,
                            latent_image=latent)[0]
            del positive, negative_c, latent

            # декод и обрезка кадра перекрытия (trim_image; у первого куска 0)
            send(cstage(ST_DECODE))
            latent_trim = _node("TrimVideoLatent", samples=samples, trim_amount=int(trim_latent))[0]
            dec = _node("VAEDecode", samples=latent_trim, vae=vae)[0]
            del samples, latent_trim
            drop = int(trim_image or 0)
            seg = dec[drop:] if drop > 0 else dec
            del dec
            if out_frames is None:
                out_frames = torch.empty((int(total),) + tuple(seg.shape[1:]), dtype=seg.dtype, device="cpu")
            take = min(int(seg.shape[0]), int(total) - filled)
            if take > 0:
                out_frames[filled:filled + take].copy_(seg[:take].detach().to("cpu"))
                if target is not None:
                    guidance.match_reference(out_frames[filled:filled+take], target, float(color_lock), prev)
                filled += take
            if ci + 1 < n_chunks:
                prev = out_frames[filled-1:filled].clone()
            del seg
            off = int(_off_next)   # как в шаблоне: выход video_frame_offset → вход следующего куска
            if ci + 1 < n_chunks:
                try:
                    torch.cuda.empty_cache()
                except Exception:
                    pass
        del sigmas, sampler, pos, neg, pose_cond, ref, ref_vis, pose_views, pose_frames, model, vae, prev
        if out_frames is None or filled < int(total):
            raise FriendlyError(f"{TAG} Не удалось собрать ролик: получилось {filled} кадров из {total}.\n\n"
                                f"EN: Could not assemble the clip: got {filled} of {total} frames.")
        out_frames = out_frames[:filled]
    except FriendlyError:
        free_memory("после ошибки")
        raise
    except Exception as e:
        free_memory("после ошибки")
        if _is_oom(e):
            raise FriendlyError(f"{TAG} Не хватило памяти ({e}). Попробуй размер «📱 480×848», кэш поз cpu + int8 "
                                f"(⚙ Эксперт), длительность поменьше (меньше кусков) или закрой тяжёлые программы.\n\n"
                                f"EN: Out of memory — try 480×848, pose cache cpu + int8 (Expert), shorter length "
                                f"(fewer chunks) or close other apps.")
        raise

    # ---- 6. видео (+ звук донора на всю длину, если есть) ----
    send(ST_BUILD)
    out_audio = None
    if keep_audio and audio is not None:
        out_audio = _trim_audio(audio, int(round(total / fps * float(audio.get("sample_rate", 48000) or 48000))))
    video_out = _node("CreateVideo", images=out_frames, fps=float(fps), audio=out_audio)[0]

    mode_txt = "⚡ дистилл / distill" if pack_id == "distill" else "🎯 стандарт / standard"
    if n_chunks > 1:
        chunks_txt = f"кусков {n_chunks} (" + "+".join(str(x) for x in lens) + ")"
        seed_txt = f"сид {int(seed)} (+0…+{n_chunks - 1} по кускам)"
    else:
        chunks_txt = "один проход"
        seed_txt = f"сид {int(seed)}"
    report = [
        f"Цвет по фото: {color_lock:.0%} · мимика: {'вкл' if expression else 'выкл'} · YuNet: {detected}/{total}",
        f"Wan Animate 2 · {mode_txt} · {w}×{h} · {total} кадров ({total / fps:.2f} с при {fps:.2f} к/с) · "
        f"{n_steps} шагов, cfg {float(cfg):g}, shift {float(shift):g}",
        f"Донор: {n_src} кадров" + (f" (пропуск {skip:g} с)" if skip else "") + f", взято {total} · {chunks_txt}; фото: "
        f"{int(photo.shape[2])}×{int(photo.shape[1])}; {seed_txt}",
        f"Модели: {found['unet']}" + (f" + {found['lora']}" if found.get("lora") else "") +
        f"; кэш поз: {cache_device}/{cache_dtype}",
        f"Время: {time.time() - t0:.1f} с" + ("; звук донора приложен" if out_audio is not None else ""),
    ]
    send(ST_DONE)
    free_memory("после генерации")
    return video_out, out_frames, float(fps), report, out_audio
