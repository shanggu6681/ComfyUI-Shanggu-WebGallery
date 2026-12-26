# -*- coding: utf-8 -*-
"""
Самостоятельная докачка файлов MiniMax H3 для Neron H3 Engine v2.

Источник: репозиторий Comfy-Org/MiniMax-H3 на Hugging Face (тот же, что в шаблонах ComfyUI).
Что умеет:
  * понять, каких файлов не хватает (диффузионная модель, текстовый кодировщик, VAE, турбо-LoRA);
  * скачать недостающее в обычные папки моделей ComfyUI (первая папка из списка ComfyUI);
  * докачать после обрыва: хранит файл как «.part» и продолжает с того же места (HTTP Range);
  * проверить размер по справочнику и только потом переименовать «.part» в готовый файл.

Скачивание начинается только когда файла нет, и только для файлов из справочника ниже.
Остальные файлы (чужие LoRA, свои сборки) не трогаются: для них просто сообщается, что файла нет.
"""

import logging
import os
import shutil
import threading
import time
import urllib.error
import urllib.request

log = logging.getLogger("Neron.H3.Installer")

BASE = "https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/"
LIGHTX2V = "https://huggingface.co/lightx2v/Minimax-h3-Turbo/resolve/main/"
RESERVE_BYTES = 2 * 1024 ** 3   # оставляем на диске запас, чтобы не забить его под ноль

# имя файла -> (папка моделей ComfyUI = папка в репозитории, размер в байтах, есть ли источник)
MANIFEST = {
    # диффузионные модели
    "minimax_h3_fl2va_pruned_int8_convrot.safetensors": ("diffusion_models", 20970379616, True),
    "minimax_h3_fl2va_pruned_fp8_scaled.safetensors": ("diffusion_models", 20958205608, True),
    "minimax_h3_fl2va_pruned_w6a8.safetensors": ("diffusion_models", 15983746636, True),
    "minimax_h3_fl2va_pruned_bf16.safetensors": ("diffusion_models", 40225724176, True),
    # текстовые кодировщики
    "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors": ("text_encoders", 15687142551, True),
    "qwen3vl_32b_minimax_h3_int8_convrot.safetensors": ("text_encoders", 27141342152, True),
    # VAE
    "minimax_h3_video_vae_fp16.safetensors": ("vae", 5207808496, True),
    "minimax_h3_video_vae_int8_convrot.safetensors": ("vae", 2811065184, True),
    "minimax_h3_audio_vae_fp32.safetensors": ("vae", 605254808, True),
    # турбо-LoRA
    "minimax_h3_fl2v_turbo_4step_v1.0_768p_comfyui_bf16.safetensors": ("loras", 1956192992, True),
    "minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors": ("loras", 1956193000, True),
    # турбо-LoRA из рабочего процесса: неофициальная, лежит у авторов lightx2v (не в Comfy-Org)
    "minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors": ("loras", 1956193000, True),
}

# Файлы, которые лежат не в Comfy-Org/MiniMax-H3, а по другому полному URL.
URLS = {
    "minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors":
        LIGHTX2V + "minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors",
}

_dl_lock = threading.Lock()
_state_lock = threading.Lock()
_state = {
    "running": False, "stage": "idle", "file": "", "done": 0, "total": 0, "speed": 0.0,
    "index": 0, "count": 0, "error": "", "finished": 0.0,
}


def names_for(kind):
    """Все имена из справочника для одной папки моделей (для списков выбора)."""
    return [n for n, (k, _s, _ok) in MANIFEST.items() if k == kind]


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
    except Exception:  # noqa: BLE001
        return None


def info(name, kind_hint=None):
    """Состояние одного файла: есть ли он, известен ли источник, сколько уже скачано."""
    entry = MANIFEST.get(name)
    kind = entry[0] if entry else kind_hint
    known = bool(entry and entry[2])
    size = entry[1] if entry else 0
    ok = bool(kind and locate(kind, name))
    part = 0
    if not ok and known:
        try:
            part = os.path.getsize(os.path.join(_dest_dir(kind), name + ".part"))
        except OSError:
            part = 0
    return {"name": name, "kind": kind or "", "ok": ok, "known": known, "size": size, "part": part}


def snapshot():
    with _state_lock:
        return dict(_state)


def _set(**kw):
    with _state_lock:
        _state.update(kw)


def _download(name, kind, size):
    dest_dir = _dest_dir(kind)
    final = os.path.join(dest_dir, name)
    part = final + ".part"
    url = URLS.get(name, BASE + kind + "/" + name)
    _set(file=name, done=0, total=size, speed=0.0)
    last_err = None
    for attempt in range(10):
        pos = os.path.getsize(part) if os.path.exists(part) else 0
        if pos > size:
            os.remove(part)
            pos = 0
        if pos == size:
            break
        free = shutil.disk_usage(dest_dir).free
        if free < (size - pos) + RESERVE_BYTES:
            raise RuntimeError("Не хватает места на диске для %s: нужно ещё около %.1f ГБ, свободно %.1f ГБ."
                               % (name, (size - pos + RESERVE_BYTES) / 1e9, free / 1e9))
        headers = {"User-Agent": "neron-h3-installer/2.1"}
        if pos:
            headers["Range"] = "bytes=%d-" % pos
        _set(done=pos)
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60) as resp:
                if pos and getattr(resp, "status", 200) != 206:
                    pos = 0   # сервер не умеет докачку: начинаем файл заново
                with open(part, "ab" if pos else "wb") as out:
                    t0, b0 = time.time(), pos
                    while True:
                        chunk = resp.read(1 << 20)
                        if not chunk:
                            break
                        out.write(chunk)
                        pos += len(chunk)
                        now = time.time()
                        _set(done=pos)
                        if now - t0 >= 1.0:
                            _set(speed=(pos - b0) / (now - t0))
                            t0, b0 = now, pos
        except urllib.error.HTTPError as e:
            if e.code == 416:   # кусок битый: качаем заново
                try:
                    os.remove(part)
                except OSError:
                    pass
                last_err = e
                continue
            if 400 <= e.code < 500 and e.code not in (408, 429):
                raise RuntimeError("Сервер ответил %s на запрос файла %s." % (e.code, name))
            last_err = e
        except Exception as e:  # noqa: BLE001 — обрыв связи, таймаут: пробуем продолжить
            last_err = e
        if os.path.exists(part) and os.path.getsize(part) == size:
            break
        log.warning("[H3 install] %s: попытка %d не дошла до конца (%s), продолжу с места обрыва", name, attempt + 1, last_err)
        time.sleep(min(30, 2 ** attempt))
    if not os.path.exists(part) or os.path.getsize(part) != size:
        if os.path.exists(part) and os.path.getsize(part) > size:
            os.remove(part)
        raise RuntimeError("Не удалось докачать %s (%s). Начатое сохранено, при следующей попытке продолжу с того же места."
                           % (name, last_err or "обрыв связи"))
    os.replace(part, final)
    log.info("[H3 install] готово: %s", final)


def _run(names):
    """Качает недостающие файлы по очереди. Блокирует вызывающий поток до конца."""
    with _dl_lock:
        todo = []
        for n in names:
            e = MANIFEST.get(n)
            if e and e[2] and not locate(e[0], n) and n not in todo:
                todo.append(n)
        if not todo:
            _set(running=False)
            return
        _set(running=True, stage="model", error="", index=0, count=len(todo), finished=0.0)
        try:
            for i, n in enumerate(todo):
                _set(index=i + 1)
                _download(n, MANIFEST[n][0], MANIFEST[n][1])
            _set(stage="done", error="", finished=time.time(), file="", speed=0.0)
        except Exception as e:  # noqa: BLE001
            log.error("[H3 install] %s", e)
            _set(stage="error", error=str(e), finished=time.time(), speed=0.0)
        finally:
            _set(running=False)


def start_install(names):
    """Запускает докачку в фоне. Если уже идёт, ничего не делает."""
    if snapshot().get("running") or _dl_lock.locked():
        return False
    t = threading.Thread(target=_run, args=(list(names),), name="neron-h3-install", daemon=True)
    t.start()
    return True


def ensure(names):
    """Перед генерацией: докачать недостающее и дождаться конца. Бросает понятную ошибку, если не вышло."""
    missing = []
    for n in names:
        e = MANIFEST.get(n)
        if e and e[2] and not locate(e[0], n):
            missing.append(n)
    if not missing:
        return
    log.info("[H3 install] перед запуском не хватает: %s. Докачиваю.", ", ".join(missing))
    _run(missing)
    still = [n for n in missing if not locate(MANIFEST[n][0], n)]
    if still:
        err = snapshot().get("error") or "файл не появился"
        raise RuntimeError("[H3 v2] Не хватает файлов: %s. %s" % (", ".join(still), err))
