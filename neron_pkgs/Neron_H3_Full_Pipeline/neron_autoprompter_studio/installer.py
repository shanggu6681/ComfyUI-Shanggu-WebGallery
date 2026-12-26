# -*- coding: utf-8 -*-
"""
Установка «всё сама» для Neron AutoPrompter Studio.

Что делает:
  * следит, есть ли llama-server, модель (GGUF) и mmproj (зрение);
  * докачивает недостающее с Hugging Face (с докачкой по частям, если оборвалось);
  * по кнопке или при запуске поднимает / останавливает llama-server;
  * отдаёт состояние интерфейсу ноды (маршруты /neron_ap/*).

Ничего не скачивается само по себе при старте ComfyUI. Скачивание начинается, когда
человек нажимает «Установить всё» или запускает граф, а нужного файла нет.
Сервер модели — встроенный модуль dialog_node этого же пакета (копии в VRAM нет).
"""
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

import folder_paths

REPO = "DavidAU/Qwen3.5-9B-The-Defiant-Fable-Uncensored-Heretic-NEO-IMATRIX-MAX-MTP-GGUF"
BASE_URL = "https://huggingface.co/%s/resolve/main/" % REPO
_P = "Qwen3.5-9B-The-Defiant-Fable-Uncnr-Heretic-NEO-MAX-"

# имя файла -> размер в байтах (сверено со списком файлов репозитория)
MODELS = {
    _P + "Q4_K_M.gguf": 6828993824,
    _P + "Q6_K.gguf": 8559144224,
    _P + "Q8_0.gguf": 10481052960,
}
MMPROJ = {"mmproj-F16.gguf": 918166080}
RECOMMENDED_MODEL = _P + "Q4_K_M.gguf"      # влезает в большинство видеокарт
RECOMMENDED_MMPROJ = "mmproj-F16.gguf"
ALL_FILES = {**MODELS, **MMPROJ}

_LOCK = threading.Lock()
_STATE = {
    "running": False, "stage": "", "file": "", "done": 0, "total": 0,
    "speed": 0.0, "error": "", "finished": 0.0,
}
_SERVER_OP = {"running": False, "error": "", "what": ""}


# ---------------------------------------------------------------- поиск соседнего пакета
def dn():
    """Модуль dialog_node этого же пакета (там сервер и скачивание llama-server)."""
    try:
        from . import dialog_node
        return dialog_node
    except Exception:
        return None


def _roots():
    m = dn()
    roots = []
    if m is not None:
        try:
            roots = [Path(r) for r in m._llm_roots()]
        except Exception:
            roots = []
    if not roots:
        roots = [Path(folder_paths.models_dir) / "LLM"]
    return roots


def llm_dir():
    roots = _roots()
    for r in roots:
        try:
            if r.exists():
                return r
        except Exception:
            pass
    return roots[0]


def have_file(name):
    for r in _roots():
        try:
            if (r / name).is_file():
                return True
        except Exception:
            pass
    m = dn()
    if m is not None:
        try:
            p = m._llm_find(name)
            return bool(p) and Path(p).is_file()
        except Exception:
            pass
    return False


def installed_names():
    names = []
    for r in _roots():
        try:
            for p in r.rglob("*.gguf"):
                names.append(p.name)
        except Exception:
            pass
    return names


def server_present():
    m = dn()
    if m is None:
        return False
    dirs = [Path(m._VENDOR_DIR)]
    try:
        parent = Path(m._NODE_DIR).parent
        for d in parent.iterdir():
            if d.is_dir() and (d.name.startswith("NeronStudio-AutoPrompter")
                               or d.name.startswith("ComfyUI-LLM-text-processor")):
                dirs.append(d / "vendor")
    except Exception:
        pass
    for d in dirs:
        try:
            if d.exists() and (any(d.rglob("llama-server.exe")) or any(d.rglob("llama-server"))):
                return True
        except Exception:
            pass
    return False


def server_running():
    m = dn()
    port = getattr(m, "_SERVER_PORT", 8765) if m is not None else 8765
    try:
        with urllib.request.urlopen("http://127.0.0.1:%d/health" % port, timeout=1.5) as r:
            return r.status == 200
    except Exception:
        return False


# ---------------------------------------------------------------- списки для комбо-полей
def model_choices(base_list):
    """Что уже лежит в models/LLM + то, что нода умеет докачать сама."""
    have = [m for m in base_list if m != "No_GGUF_Models_Found"]
    have_base = {Path(m).name for m in have}
    extra = [n for n in MODELS if n not in have_base]
    return have + extra


def mmproj_choices(base_list):
    base_list = list(base_list)
    have_base = {Path(m).name for m in base_list}
    return base_list + [n for n in MMPROJ if n not in have_base]


def default_model(choices):
    for c in choices:
        if have_file(Path(c).name) or have_file(c):
            return c
    return RECOMMENDED_MODEL


# ---------------------------------------------------------------- скачивание
def _log(msg):
    print("[Neron AutoPrompter Studio] " + msg, flush=True)


def _download(name, size):
    url = BASE_URL + name + "?download=true"
    target_dir = llm_dir()
    target_dir.mkdir(parents=True, exist_ok=True)
    dest = target_dir / name
    part = target_dir / (name + ".part")
    with _LOCK:
        _STATE.update(file=name, done=0, total=size, speed=0.0)
    last_print = -1
    attempts = 0
    while True:
        have = part.stat().st_size if part.exists() else 0
        if have > size:
            part.unlink()
            have = 0
        if have == size:
            break
        req = urllib.request.Request(url, headers={
            "User-Agent": "neron-autoprompter-studio/0.2",
            "Range": "bytes=%d-" % have,
        })
        try:
            t0 = time.time()
            got0 = have
            with urllib.request.urlopen(req, timeout=60) as r:
                mode = "ab"
                if have and r.status != 206:
                    have, mode = 0, "wb"
                with open(part, mode) as f:
                    while True:
                        chunk = r.read(1024 * 1024)
                        if not chunk:
                            break
                        f.write(chunk)
                        have += len(chunk)
                        dt = max(time.time() - t0, 0.001)
                        with _LOCK:
                            _STATE.update(done=have, speed=(have - got0) / dt)
                        pct = int(have * 100 / size)
                        if pct // 5 != last_print:
                            last_print = pct // 5
                            _log("%s: %d%% (%.1f / %.1f ГБ)" % (name, pct, have / 1e9, size / 1e9))
            attempts = 0
        except urllib.error.HTTPError as e:
            if e.code == 416:      # уже всё скачано
                break
            attempts += 1
            if attempts > 5:
                raise RuntimeError("Не удалось скачать %s: HTTP %s" % (name, e.code))
            time.sleep(3)
        except Exception as e:
            attempts += 1
            if attempts > 5:
                raise RuntimeError("Не удалось скачать %s: %s" % (name, e))
            _log("обрыв связи, докачиваю (%d/5): %s" % (attempts, e))
            time.sleep(3)
    got = part.stat().st_size if part.exists() else 0
    if got != size:
        raise RuntimeError("%s скачался не полностью (%d из %d байт)" % (name, got, size))
    if dest.exists():
        dest.unlink()
    part.replace(dest)
    _log("готово: " + str(dest))


def _install(files, with_server=True):
    """Синхронно: llama-server (если нет) + недостающие файлы."""
    with _LOCK:
        _STATE.update(running=True, error="", stage="start", file="", done=0, total=0)
    try:
        if with_server and not server_present():
            m = dn()
            if m is None:
                raise RuntimeError("Не найден встроенный модуль dialog_node (сервер модели).")
            with _LOCK:
                _STATE.update(stage="server")
            _log("скачиваю llama-server (маленький, один раз)…")
            m._DOWNLOAD_ATTEMPTED = False
            exe = m._find_llama_server()
            if not exe:
                raise RuntimeError("llama-server не скачался. Проверьте интернет и повторите.")
        for name in files:
            if have_file(name):
                continue
            size = ALL_FILES.get(name)
            if not size:
                raise RuntimeError("Не знаю, откуда скачать «%s». Положите файл в models/LLM вручную." % name)
            with _LOCK:
                _STATE.update(stage="model")
            _download(name, size)
        with _LOCK:
            _STATE.update(stage="done", file="", finished=time.time())
    except Exception as e:
        _log("ошибка установки: %s" % e)
        with _LOCK:
            _STATE.update(error=str(e), stage="error")
    finally:
        with _LOCK:
            _STATE["running"] = False


def missing_files(model, mmproj):
    need = []
    for name in (Path(model or "").name, Path(mmproj or "").name):
        if name and name in ALL_FILES and not have_file(name):
            need.append(name)
    return need


def start_install(model=None, mmproj=None):
    with _LOCK:
        if _STATE["running"]:
            return True
    files = missing_files(model or RECOMMENDED_MODEL, mmproj or RECOMMENDED_MMPROJ)
    threading.Thread(target=_install, args=(files,), daemon=True).start()
    return True


def ensure_files(model, mmproj):
    """Вызывается перед запуском ноды: если файла нет — докачать и дождаться."""
    need = missing_files(model, mmproj)
    if not need:
        return
    with _LOCK:
        busy = _STATE["running"]
    if busy:
        while True:
            with _LOCK:
                if not _STATE["running"]:
                    break
            time.sleep(1)
    else:
        _log("нужных файлов нет, докачиваю: " + ", ".join(need))
        _install(need)
    with _LOCK:
        err = _STATE["error"]
    still = missing_files(model, mmproj)
    if still:
        raise RuntimeError(err or ("Не хватает файлов: " + ", ".join(still)))


# ---------------------------------------------------------------- сервер модели
def _server_job(action, base_cls, model, mmproj, n_ctx, n_gpu_layers):
    _SERVER_OP.update(running=True, error="", what=action)
    try:
        m = dn()
        if m is None:
            raise RuntimeError("Не найден встроенный модуль dialog_node.")
        if action == "stop":
            m._stop_server()
        else:
            ensure_files(model, mmproj)
            exe = m._find_llama_server()
            if not exe:
                raise RuntimeError("llama-server не найден и не скачался.")
            b = base_cls()
            m._ensure_server_running(exe, b._resolve_model_path(model),
                                     b._resolve_mmproj_path(mmproj), int(n_gpu_layers), int(n_ctx))
    except Exception as e:
        _log("сервер: %s" % e)
        _SERVER_OP["error"] = str(e)
    finally:
        _SERVER_OP["running"] = False


def unload_server():
    """Синхронно остановить llama-server (освободить VRAM). Ошибки не пробрасываем."""
    try:
        m = dn()
        if m is not None and server_running():
            _log("модель отработала, выгружаю сервер из памяти")
            m._stop_server()
    except Exception as e:
        _log("не удалось выгрузить сервер: %s" % e)


def server_action(action, base_cls, model, mmproj, n_ctx, n_gpu_layers):
    if _SERVER_OP["running"]:
        return
    threading.Thread(target=_server_job, daemon=True,
                     args=(action, base_cls, model, mmproj, n_ctx, n_gpu_layers)).start()


def status(model=None, mmproj=None):
    with _LOCK:
        st = dict(_STATE)
    model = Path(model).name if model else RECOMMENDED_MODEL
    mmproj = Path(mmproj).name if mmproj and mmproj != "No_mmproj_Found" else RECOMMENDED_MMPROJ
    return {
        "server_present": server_present(),
        "server_running": server_running(),
        "server_op": dict(_SERVER_OP),
        "model": {"name": model, "ok": have_file(model), "size": ALL_FILES.get(model, 0)},
        "mmproj": {"name": mmproj, "ok": have_file(mmproj), "size": ALL_FILES.get(mmproj, 0)},
        "install": st,
        "dialog_pack": dn() is not None,
    }
