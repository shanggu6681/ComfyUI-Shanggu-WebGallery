# -*- coding: utf-8 -*-
"""Автодокачка моделей для ⚡ Neron H3 Fast (самодостаточно, без соседних пакетов).

Перед запуском движок проверяет пять файлов H3 (UNET, текстовый энкодер, два VAE, turbo-LoRA);
нода апскейла — выбранную модель апскейла. Чего нет из справочника MANIFEST — качается само
в обычные папки моделей ComfyUI: .part + докачка с места обрыва (HTTP Range) + проверка размера.
Чужие файлы и свои сборки не трогаются.
"""

import logging
import os
import shutil
import time
import urllib.error
import urllib.request

log = logging.getLogger("Neron.H3.Fast.Install")
TAG = "[H3 Fast]"

BASE_H3 = "https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/"
LIGHTX2V = "https://huggingface.co/lightx2v/Minimax-h3-Turbo/resolve/main/"
RESERVE_BYTES = 2 * 1024 ** 3   # запас на диске

# имя файла -> (папка моделей, размер в байтах, полный URL)
MANIFEST = {
    "minimax_h3_fl2va_pruned_int8_convrot.safetensors": (
        "diffusion_models", 20970379616, BASE_H3 + "diffusion_models/minimax_h3_fl2va_pruned_int8_convrot.safetensors"),
    "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors": (
        "text_encoders", 15687142551, BASE_H3 + "text_encoders/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors"),
    "minimax_h3_video_vae_fp16.safetensors": (
        "vae", 5207808496, BASE_H3 + "vae/minimax_h3_video_vae_fp16.safetensors"),
    "minimax_h3_audio_vae_fp32.safetensors": (
        "vae", 605254808, BASE_H3 + "vae/minimax_h3_audio_vae_fp32.safetensors"),
    "minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors": (
        "loras", 1956193000, LIGHTX2V + "minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors"),
    # модели апскейла (для ноды NeronFastUpscale, способ «модель»)
    "4xNomos8kDAT.safetensors": (
        "upscale_models", 154152604, "https://huggingface.co/Phips/4xNomos8kDAT/resolve/main/4xNomos8kDAT.safetensors"),
    "4x-UltraSharp.pth": (
        "upscale_models", 66961958, "https://huggingface.co/lokCX/4x-Ultrasharp/resolve/main/4x-UltraSharp.pth"),
}


def base(name):
    return str(name or "").replace("\\", "/").split("/")[-1]


def names_for(kind):
    return [n for n, (k, _s, _u) in MANIFEST.items() if k == kind]


def _dest_dir(kind):
    import folder_paths
    paths = folder_paths.get_folder_paths(kind) or []
    d = paths[0] if paths else os.path.join(folder_paths.models_dir, kind)
    os.makedirs(d, exist_ok=True)
    return d


def locate(kind, name):
    """Полный путь к установленному файлу или None."""
    import folder_paths
    try:
        return folder_paths.get_full_path(kind, name)
    except Exception:
        return None


def missing(names):
    out = []
    for n in names:
        entry = MANIFEST.get(base(n))
        if entry and not locate(entry[0], base(n)) and base(n) not in out:
            out.append(base(n))
    return out


def _download(name):
    kind, size, url = MANIFEST[name]
    dest_dir = _dest_dir(kind)
    final = os.path.join(dest_dir, name)
    part = final + ".part"
    last_err = None
    for attempt in range(8):
        pos = os.path.getsize(part) if os.path.exists(part) else 0
        if pos > size:
            os.remove(part)
            pos = 0
        if pos == size:
            break
        free = shutil.disk_usage(dest_dir).free
        if free < (size - pos) + RESERVE_BYTES:
            raise RuntimeError(
                f"Не хватает места на диске для {name}: нужно ещё ~{(size - pos + RESERVE_BYTES) / 1e9:.1f} ГБ, "
                f"свободно {free / 1e9:.1f} ГБ.")
        headers = {"User-Agent": "neron-h3-fast-installer/1.0"}
        if pos:
            headers["Range"] = "bytes=%d-" % pos
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60) as resp:
                if pos and getattr(resp, "status", 200) != 206:
                    pos = 0
                with open(part, "ab" if pos else "wb") as out:
                    t0, b0 = time.time(), pos
                    last_log = t0
                    while True:
                        chunk = resp.read(1 << 20)
                        if not chunk:
                            break
                        out.write(chunk)
                        pos += len(chunk)
                        now = time.time()
                        if now - last_log >= 5.0:
                            sp = (pos - b0) / max(1e-6, now - t0)
                            eta = (size - pos) / sp if sp > 0 else 0
                            log.info("%s качаю %s: %.2f / %.2f ГБ (%.0f%%) · %.1f МБ/с · осталось ~%d с",
                                     TAG, name, pos / 1e9, size / 1e9, 100.0 * pos / size, sp / 1e6, int(eta))
                            last_log = now
        except urllib.error.HTTPError as e:
            if e.code == 416:
                try:
                    os.remove(part)
                except OSError:
                    pass
                last_err = e
                continue
            if 400 <= e.code < 500 and e.code not in (408, 429):
                raise RuntimeError(f"Сервер ответил {e.code} на запрос файла {name}.")
            last_err = e
        except Exception as e:
            last_err = e
        if os.path.exists(part) and os.path.getsize(part) == size:
            break
        log.warning("%s %s: попытка %d не дошла до конца (%s), продолжаю с места обрыва",
                    TAG, name, attempt + 1, last_err)
        time.sleep(min(30, 2 ** attempt))
    if not os.path.exists(part) or os.path.getsize(part) != size:
        raise RuntimeError(f"Не удалось докачать {name} ({last_err or 'обрыв связи'}). "
                           f"Начатое сохранено в .part — при следующем запуске докачаю с того же места.")
    os.replace(part, final)
    log.info("%s скачано: %s", TAG, final)


def ensure(names):
    """Докачивает недостающее из справочника и ждёт конца. Бросает RuntimeError с понятным текстом."""
    todo = missing(names)
    if not todo:
        return
    for n in todo:
        log.info("%s не хватает модели %s — докачиваю с Hugging Face…", TAG, n)
        _download(n)
