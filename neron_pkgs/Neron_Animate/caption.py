# -*- coding: utf-8 -*-
"""👁 Описание фото (vision-капшен) для Neron Animate — необязательная кнопка «👁 Опиши фото».

Берёт фото персонажа (файл из папки input, который стоит в LoadImage → photo), поднимает локальный
llama-server с vision-моделью Qwen3.5-9B (GGUF + mmproj из models/LLM — те же файлы, что у
Neron H3 Full Pipeline / AutoPrompter Studio), просит описать ТОЛЬКО видимое на фото в две строки
официального формата Wan Animate 2:
    Character Description: ...
    Background description: ...
и сразу гасит сервер (VRAM освобождается; перед запуском модели ComfyUI тоже выгружаются).
Результат кэшируется по содержимому фото (sha1) в %TEMP%/neron_animate_captions.json.

llama-server.exe ищется в vendor пакета Neron H3 Full Pipeline (neron_autoprompter_studio/vendor)
или любого соседнего пакета / ComfyUI-LLM-text-processor, а также в PATH
(или путь можно задать переменной окружения NERON_ANIMATE_LLAMA_SERVER).
"""
import atexit
import base64
import collections
import hashlib
import io
import json
import logging
import os
import re
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

log = logging.getLogger("Neron.Animate")
TAG = "[Neron Animate]"

CACHE_VERSION = "qwen35-caption-v1"
CACHE_MAX = 64
MAX_SIDE = 1024
JPEG_QUALITY = 90
CTX_SIZE = 4096
MAX_TOKENS = 420         # с --reasoning-budget 0 модель отвечает сразу (~100–200 токенов)
MAX_TOKENS_THINK = 1400  # без флага (старый llama-server): запас на размышления Qwen3.5 + ответ
TEMPERATURE = 0.2
START_TIMEOUT = 240        # сколько ждать загрузку 10 ГБ модели в llama-server, с
GEN_TIMEOUT = 300          # сколько ждать ответ модели, с

SYSTEM_PROMPT = (
    "You write the prompt for an image-to-video animation model (Wan Animate 2) by looking at one character photo.\n"
    "Look ONLY at the attached photo and describe only what is clearly visible on it.\n"
    "Never guess and never invent: no unseen body parts, no imagined shoes or accessories, no hidden surroundings, "
    "no pose, no action, no gestures, no camera moves, no art style.\n"
    "Write in English. Reply with exactly two lines and nothing else (no markdown, no bullets, no extra text):\n"
    "Character Description: <the person: apparent gender and age if clear, hair, face, visible clothing and accessories, "
    "colors, distinctive details>\n"
    "Background description: <the visible environment: place, surfaces, objects, lighting and mood; if it is plain, say so>\n"
    "Rules:\n"
    "- Character Description: only the character (appearance, hair, outfit, accessories). No pose, no action, no expression changes.\n"
    "- Background description: only the environment and light.\n"
    "- If something is not visible (legs or shoes out of frame, back side, hidden items) — do not mention or guess it."
)

USER_PROMPT = (
    "Describe the attached photo for the animation prompt. "
    "Answer with exactly two lines: 'Character Description: ...' and 'Background description: ...'."
)

_RUN_LOCK = threading.Lock()
_CACHE_LOCK = threading.Lock()
_CACHE = collections.OrderedDict()
_CACHE_FILE = os.path.join(tempfile.gettempdir(), "neron_animate_captions.json")
_SERVER = {"proc": None}


class CaptionError(RuntimeError):
    """Понятная ошибка описания фото (RU + EN)."""


# ---------------- кэш ----------------

def _load_cache():
    try:
        if os.path.isfile(_CACHE_FILE):
            with open(_CACHE_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict):
                for k, v in data.items():
                    if isinstance(v, str) and v.strip():
                        _CACHE[k] = v
            while len(_CACHE) > CACHE_MAX:
                _CACHE.popitem(last=False)
    except Exception as e:
        log.warning("%s кэш описаний не прочитан: %s", TAG, e)


def _save_cache():
    try:
        tmp = _CACHE_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(dict(_CACHE), f, ensure_ascii=False)
        os.replace(tmp, _CACHE_FILE)
    except Exception as e:
        log.warning("%s кэш описаний не сохранён: %s", TAG, e)


_load_cache()


# ---------------- поиск файлов ----------------

def _llm_roots():
    """Папки с LLM-моделями (models/LLM и соседние), как в AutoPrompter Studio."""
    roots = []
    try:
        import folder_paths
    except Exception:
        folder_paths = None
    if folder_paths is not None:
        for key in ("LLM", "llm"):
            try:
                for p in folder_paths.get_folder_paths(key):
                    roots.append(Path(p))
            except Exception:
                pass
        try:
            roots.append(Path(folder_paths.models_dir) / "LLM")
        except Exception:
            pass
        for key in ("diffusion_models", "checkpoints", "text_encoders", "vae", "loras"):
            try:
                for p in folder_paths.get_folder_paths(key):
                    roots.append(Path(p).parent / "LLM")
            except Exception:
                pass
    # ComfyUI Desktop: ComfyUI-Shared/models/LLM рядом с установкой; обычная установка: ComfyUI/models/LLM
    here = Path(__file__).resolve().parent
    for up in (here.parent.parent, here.parent.parent.parent.parent):
        roots.append(up / "models" / "LLM")
        roots.append(up / "ComfyUI-Shared" / "models" / "LLM")
    out, seen = [], set()
    for r in roots:
        try:
            key = str(r.resolve()).lower()
        except Exception:
            key = str(r).lower()
        if key not in seen and r.is_dir():
            seen.add(key)
            out.append(r)
    return out


def _all_gguf():
    out = []
    for root in _llm_roots():
        try:
            for dirpath, _dirs, files in os.walk(root):
                rel = Path(dirpath).relative_to(root)
                if "prompts" in rel.parts:
                    continue
                for fn in files:
                    if fn.lower().endswith(".gguf"):
                        name = fn if str(rel) == "." else (rel / fn).as_posix()
                        out.append((name, Path(dirpath) / fn))
        except Exception:
            continue
    return out


def _model_score(name):
    low = name.lower()
    if "mmproj" in low:
        return -1000
    s = 0
    if "qwen3.5-9b" in low:
        s += 100
    elif "qwen3.5" in low:
        s += 60
    elif "qwen" in low:
        s += 40
    elif any(k in low for k in ("vision", "vl", "llava", "gemma", "minicpm", "moondream", "idefics")):
        s += 20
    if "q8_0" in low:
        s += 15
    elif "q4_k_m" in low:
        s += 5
    if any(k in low for k in ("heretic", "defiant", "unsloth")):
        s += 2
    return s


def _mmproj_score(name):
    low = name.lower()
    if "mmproj" not in low:
        return -1000
    s = 10
    if "f16" in low or "bf16" in low:
        s += 5
    if "qwen" in low:
        s += 3
    return s


def _pick_model():
    """Возвращает (путь к vision-модели, путь к mmproj)."""
    files = _all_gguf()
    models = [(n, p) for n, p in files if "mmproj" not in n.lower()]
    mmprojs = [(n, p) for n, p in files if "mmproj" in n.lower()]
    if not models:
        roots = ", ".join(str(r) for r in _llm_roots()) or "не найдены / not found"
        raise CaptionError(
            "Не нашёл vision-модель для описания фото: нужен GGUF Qwen3.5-9B (например "
            "Qwen3.5-9B-The-Defiant-Fable-Uncnr-Heretic-NEO-MAX-Q8_0.gguf) и mmproj-F16.gguf в models/LLM.\n"
            "Эти файлы уже есть, если установлен пакет Neron H3 Full Pipeline (AutoPrompter Studio). "
            "Можно и просто описать фото вручную в поле prompt.\n\n"
            f"EN: No vision model found (need Qwen3.5-9B GGUF + mmproj in models/LLM). Folders checked: {roots}.")
    if not mmprojs:
        raise CaptionError(
            "Нашёл GGUF-модель, но нет mmproj (зрение) в models/LLM — без него фото не описать. "
            "Положи mmproj-F16.gguf (из того же репозитория, что модель) в models/LLM.\n\n"
            "EN: No mmproj file found in models/LLM — the vision projector is required to read the photo.")
    model = sorted(models, key=lambda x: (-_model_score(x[0]), x[0]))[0]
    mmproj = sorted(mmprojs, key=lambda x: (-_mmproj_score(x[0]), x[0]))[0]
    return model[1], mmproj[1]


def _find_llama_server():
    env = os.environ.get("NERON_ANIMATE_LLAMA_SERVER")
    if env and os.path.isfile(env):
        return Path(env)
    w = shutil.which("llama-server") or (shutil.which("llama-server.exe") if os.name == "nt" else None)
    if w:
        return Path(w)
    exe_name = "llama-server.exe" if os.name == "nt" else "llama-server"
    dirs = []
    try:
        import folder_paths
        for cn in folder_paths.get_folder_paths("custom_nodes"):
            dirs.append(Path(cn))
    except Exception:
        pass
    dirs.append(Path(__file__).resolve().parent.parent)
    hits = []
    seen = set()
    for cn in dirs:
        try:
            key = str(cn.resolve()).lower()
        except Exception:
            key = str(cn).lower()
        if key in seen or not cn.is_dir():
            continue
        seen.add(key)
        for pat in (f"*/neron_autoprompter_studio/vendor/{exe_name}", f"*/vendor/{exe_name}",
                    f"*/*/vendor/{exe_name}", f"*/*/*/vendor/{exe_name}"):
            try:
                hits.extend(h for h in cn.glob(pat) if h.is_file())
            except Exception:
                pass
    if not hits:
        return None
    hits.sort(key=lambda p: (0 if "autoprompter" in str(p).lower() else 1, len(str(p))))
    return hits[0]


def resolve_input_image(name):
    """Имя файла из LoadImage → полный путь в папке input ComfyUI (с защитой от выхода из неё)."""
    name = str(name or "").strip().strip('"')
    if not name:
        return None
    try:
        import folder_paths
    except Exception:
        return None
    try:
        p = folder_paths.get_annotated_filepath(name)
        if p and os.path.isfile(p):
            return p
    except Exception:
        pass
    try:
        base = os.path.realpath(folder_paths.get_input_directory())
        p = os.path.realpath(os.path.join(base, name))
        if os.path.commonpath([base, p]) == base and os.path.isfile(p):
            return p
    except Exception:
        pass
    return None


# ---------------- llama-server ----------------

def _free_port():
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])
    finally:
        s.close()


def _kill_server(proc=None):
    proc = proc or _SERVER.get("proc")
    _SERVER["proc"] = None
    if proc is None:
        return
    try:
        if proc.poll() is None:
            if os.name == "nt":
                subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)], capture_output=True, timeout=15)
            else:
                proc.terminate()
                try:
                    proc.wait(timeout=8)
                except Exception:
                    proc.kill()
            try:
                proc.wait(timeout=8)
            except Exception:
                pass
            if proc.poll() is None:
                log.warning("%s llama-server не завершился после остановки (pid %s) — может держать VRAM/RAM", TAG, proc.pid)
    except Exception as e:
        log.warning("%s остановка llama-server: %s", TAG, e)


atexit.register(_kill_server)


def _start_server(exe, model, mmproj, ngl=999, reasoning_off=True):
    port = _free_port()
    cmd = [str(exe), "-m", str(model), "--host", "127.0.0.1", "--port", str(port),
           "-ngl", str(ngl), "-c", str(CTX_SIZE)]
    if mmproj:
        cmd += ["--mmproj", str(mmproj)]
    if reasoning_off:
        # Qwen3.5 по умолчанию «думает» и тратит на это весь max_tokens — режем размышления
        cmd += ["--reasoning-budget", "0"]
    env = os.environ.copy()
    path = []
    try:
        import torch
        tl = Path(torch.__file__).resolve().parent / "lib"
        if tl.is_dir():
            path.append(str(tl))
    except Exception:
        pass
    path.append(str(Path(exe).resolve().parent))
    if env.get("PATH"):
        path.append(env["PATH"])
    env["PATH"] = os.pathsep.join(path)
    logq = collections.deque(maxlen=100)
    kw = {}
    if os.name == "nt":
        kw["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, cwd=str(Path(exe).resolve().parent),
                            env=env, **kw)
    _SERVER["proc"] = proc

    def _reader():
        try:
            for raw in proc.stdout:
                try:
                    logq.append(raw.decode("utf-8", "replace").rstrip())
                except Exception:
                    pass
        except Exception:
            pass
    threading.Thread(target=_reader, daemon=True, name="neron-animate-llama-log").start()

    t0 = time.time()
    url = f"http://127.0.0.1:{port}/health"
    while time.time() - t0 < START_TIMEOUT:
        if proc.poll() is not None:
            _SERVER["proc"] = None
            tail = "\n".join(list(logq)[-10:])
            raise CaptionError(
                f"llama-server завершился при загрузке модели (код {proc.returncode}).\n"
                f"Часто это нехватка VRAM, неподходящий mmproj или старый llama-server без нужного флага. Последние строки лога:\n{tail}\n\n"
                f"EN: llama-server exited while loading (code {proc.returncode}); see the log tail above.")
        try:
            with urllib.request.urlopen(url, timeout=2) as r:
                if r.status == 200:
                    log.info("%s llama-server готов за %.1f с (порт %d, -ngl %d, ctx %d)", TAG, time.time() - t0,
                             port, ngl, CTX_SIZE)
                    return proc, port, logq
        except Exception:
            pass
        time.sleep(0.5)
    _kill_server(proc)
    tail = "\n".join(list(logq)[-10:])
    raise CaptionError(
        f"llama-server не поднялся за {START_TIMEOUT} с.\nПоследние строки лога:\n{tail}\n\n"
        f"EN: llama-server did not start within {START_TIMEOUT} s.")


def _start_server_auto(exe, model, mmproj):
    """→ (proc, port, logq, reasoning_off). Сначала с --reasoning-budget 0; если сервер старый и флаг не понял —
    без флага; если не пошёл на GPU (CUDA/OOM) — ещё раз на CPU (-ngl 0)."""
    try:
        proc, port, logq = _start_server(exe, model, mmproj, ngl=999, reasoning_off=True)
        return proc, port, logq, True
    except CaptionError as e:
        low = str(e).lower()
        if "reasoning-budget" in low or ("invalid argument" in low and "exited while loading" in low):
            log.warning("%s llama-server не знает --reasoning-budget — запускаю без него", TAG)
            proc, port, logq = _start_server(exe, model, mmproj, ngl=999, reasoning_off=False)
            return proc, port, logq, False
        if any(k in low for k in ("cuda", "ggml_cuda", "out of memory", "failed to allocate", "cudamalloc", "no capable")):
            log.warning("%s llama-server не пошёл на GPU — пробую на CPU (-ngl 0): %s", TAG, str(e)[:400])
            try:
                proc, port, logq = _start_server(exe, model, mmproj, ngl=0, reasoning_off=True)
                return proc, port, logq, True
            except CaptionError as e2:
                if "reasoning-budget" in str(e2).lower() or "invalid argument" in str(e2).lower():
                    proc, port, logq = _start_server(exe, model, mmproj, ngl=0, reasoning_off=False)
                    return proc, port, logq, False
                raise
        raise


# ---------------- описание ----------------

def _to_data_uri(raw):
    from PIL import Image, ImageOps
    im = Image.open(io.BytesIO(raw))
    im.load()
    try:
        im = ImageOps.exif_transpose(im)
    except Exception:
        pass
    im = im.convert("RGB")
    mx = max(im.size)
    if mx > MAX_SIDE:
        k = MAX_SIDE / float(mx)
        im = im.resize((max(1, int(round(im.width * k))), max(1, int(round(im.height * k)))), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, format="JPEG", quality=JPEG_QUALITY)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def _request_caption(port, data_uri, max_tokens=MAX_TOKENS):
    """→ (content, reasoning_content, finish_reason)."""
    url = f"http://127.0.0.1:{port}/v1/chat/completions"
    payload = {
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": [
                {"type": "text", "text": USER_PROMPT},
                {"type": "image_url", "image_url": {"url": data_uri}},
            ]},
        ],
        "max_tokens": int(max_tokens),
        "temperature": TEMPERATURE,
        "top_p": 0.9,
    }
    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=GEN_TIMEOUT) as r:
            data = json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        err_body = ""
        try:
            err_body = e.read().decode("utf-8", "replace")[:400]
        except Exception:
            pass
        raise CaptionError(f"llama-server вернул HTTP {e.code}: {err_body}\n\nEN: llama-server returned HTTP {e.code}.")
    except Exception as e:
        raise CaptionError(f"Не дождался ответа модели описания: {e}\n\nEN: Caption model request failed: {e}")
    choice = (data.get("choices") or [{}])[0] or {}
    msg = choice.get("message") or {}
    content = msg.get("content")
    if isinstance(content, list):
        content = "\n".join(str(p.get("text", "")) for p in content if isinstance(p, dict))
    if not content:
        content = choice.get("text") or ""
    reasoning = msg.get("reasoning_content") or msg.get("reasoning") or ""
    if isinstance(reasoning, list):
        reasoning = "\n".join(str(p.get("text", "")) for p in reasoning if isinstance(p, dict))
    return str(content or ""), str(reasoning or ""), str(choice.get("finish_reason") or "")


def _one_line(s):
    s = re.sub(r"\s+", " ", str(s or "")).strip()
    s = s.strip('"').strip("'").strip()
    s = re.sub(r"^[\-–—•\s]+", "", s)
    return s.strip()


_LABEL_C = re.compile(r"Character\s+Description\s*[:\-–—]\s*", re.I)
_LABEL_B = re.compile(r"(?:Background|Scene|Environment|Setting)\s*(?:Description\s*)?[:\-–—]\s*", re.I)


def _clean_caption(raw):
    """Оставляем две строки официального формата: Character Description / Background description."""
    text = str(raw or "")
    text = re.sub(r"<think>.*?</think>", " ", text, flags=re.S | re.I)
    text = re.sub(r"</?think>", " ", text, flags=re.I)
    text = text.replace("```", " ").replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[*_`#>]+", "", text).strip()
    if not text:
        return ""
    mc, mb = _LABEL_C.search(text), _LABEL_B.search(text)
    char = bg = ""
    if mc:
        end = mb.start() if (mb and mb.start() > mc.end()) else len(text)
        char = _one_line(text[mc.end():end])[:900]
    if mb:
        end = mc.start() if (mc and mc.start() > mb.end()) else len(text)
        bg = _one_line(text[mb.end():end])[:700]
    if char and bg:
        return f"Character Description: {char}\nBackground description: {bg}"
    return _one_line(text)[:1400]


def _extract_from_reasoning(reasoning):
    """Запасной путь, если сервер без --reasoning-budget 0 и модель не успела выдать ответ: берём последний
    черновик Character/Background из reasoning_content."""
    if not reasoning:
        return ""
    text = str(reasoning).replace("\r", "\n")
    text = re.sub(r"[*_`#]+", "", text)
    ms = list(_LABEL_C.finditer(text))
    if not ms:
        return ""
    tail = text[ms[-1].start():]
    keep = []
    for ln in tail.split("\n"):
        s = ln.strip()
        if len(keep) >= 12:
            break
        if keep and re.match(r"^(\d+[.)]\s|[-•]\s|Note\b|Wait\b|Let me\b|Final\b|Draft\b|Review\b|Thank\b|The user\b|"
                             r"Rules?\b|Check\b|Actually\b|However\b|Hold on\b|Hmm\b|Let['’]s see\b|Now let\b|"
                             r"So the final\b|Alternatively\b)", s, re.I):
            break
        keep.append(ln)
    return _clean_caption("\n".join(keep))


def caption_bytes(raw):
    """Фото (байты файла) → {'prompt', 'cached', 'seconds', 'model', 'mmproj'}."""
    key = hashlib.sha1((CACHE_VERSION + ":").encode("utf-8") + raw).hexdigest()
    with _CACHE_LOCK:
        if key in _CACHE:
            _CACHE.move_to_end(key)
            return {"prompt": _CACHE[key], "cached": True, "seconds": 0.0, "model": "", "mmproj": ""}
    with _RUN_LOCK:
        with _CACHE_LOCK:
            if key in _CACHE:
                _CACHE.move_to_end(key)
                return {"prompt": _CACHE[key], "cached": True, "seconds": 0.0, "model": "", "mmproj": ""}
        t0 = time.time()
        exe = _find_llama_server()
        if exe is None:
            raise CaptionError(
                "Не нашёл llama-server.exe — он лежит в пакете Neron H3 Full Pipeline "
                "(neron_autoprompter_studio/vendor) или ComfyUI-LLM-text-processor. Поставь один из них "
                "(или укажи путь в NERON_ANIMATE_LLAMA_SERVER). Можно и просто описать фото вручную в prompt.\n\n"
                "EN: llama-server.exe not found — install Neron H3 Full Pipeline (AutoPrompter Studio) or "
                "ComfyUI-LLM-text-processor, or set NERON_ANIMATE_LLAMA_SERVER. You can also describe the photo by hand.")
        model, mmproj = _pick_model()
        try:
            data_uri = _to_data_uri(raw)
        except Exception as e:
            raise CaptionError(f"Не удалось открыть фото как картинку: {e}\n\nEN: Could not read the photo as an image: {e}")
        # освободить VRAM от моделей ComfyUI (Wan Animate 2 и т.п.)
        try:
            from . import animate_engine as E
            E.free_memory("перед описанием фото")
        except Exception as e:
            log.warning("%s free_memory: %s", TAG, e)
        proc = None
        try:
            proc, port, _logq, reasoning_off = _start_server_auto(exe, model, mmproj)
            raw_text, reasoning_txt, finish = _request_caption(
                port, data_uri, MAX_TOKENS if reasoning_off else MAX_TOKENS_THINK)
        finally:
            _kill_server(proc)
        prompt = _clean_caption(raw_text)
        if not prompt:
            prompt = _extract_from_reasoning(reasoning_txt)
        if not prompt:
            tail = f" (finish_reason={finish})" if finish else ""
            raise CaptionError("Модель описания вернула пустой ответ" + tail + ". Попробуй ещё раз.\n\n"
                               "EN: The caption model returned an empty answer. Try again.")
        with _CACHE_LOCK:
            _CACHE[key] = prompt
            _CACHE.move_to_end(key)
            while len(_CACHE) > CACHE_MAX:
                _CACHE.popitem(last=False)
            _save_cache()
        return {"prompt": prompt, "cached": False, "seconds": round(time.time() - t0, 1),
                "model": Path(model).name, "mmproj": Path(mmproj).name}


def caption_input_file(name):
    """Файл из input ComfyUI (значение виджета LoadImage) → caption_bytes."""
    path = resolve_input_image(name)
    if not path:
        raise CaptionError(
            f"Не нашёл фото «{name}» в папке input ComfyUI. Подключи к входу photo ноду LoadImage с существующим файлом.\n\n"
            f"EN: Photo «{name}» was not found in ComfyUI's input folder. Connect a LoadImage with an existing file to photo.")
    try:
        with open(path, "rb") as f:
            raw = f.read()
    except Exception as e:
        raise CaptionError(f"Не удалось прочитать фото «{name}»: {e}\n\nEN: Could not read photo «{name}»: {e}")
    return caption_bytes(raw)


# ---------------- маршрут для кнопки в панели ----------------

def register_routes():
    try:
        import asyncio
        from aiohttp import web
        from server import PromptServer
    except Exception:
        return
    routes = PromptServer.instance.routes
    if getattr(PromptServer.instance, "_neron_animate_caption_routes", False):
        return
    PromptServer.instance._neron_animate_caption_routes = True

    @routes.post("/neron_animate/caption")
    async def _caption(request):
        try:
            data = await request.json()
        except Exception:
            data = {}
        name = str((data or {}).get("image") or "").strip()
        if not name:
            return web.json_response({"ok": False, "error": "Не передано имя фото.\n\nEN: No photo name given."}, status=400)
        busy = False
        try:
            running, queued = PromptServer.instance.prompt_queue.get_current_queue_volatile()
            busy = bool(running) or bool(queued)
        except Exception:
            pass
        if busy:
            return web.json_response({"ok": False, "error": (
                "Подожди: ComfyUI занят генерацией (очередь не пуста). Кнопка «👁 Опиши фото» работает, когда очередь свободна.\n\n"
                "EN: ComfyUI is busy (queue is not empty). «👁 Describe photo» works when the queue is idle.")}, status=409)
        try:
            res = await asyncio.get_running_loop().run_in_executor(None, caption_input_file, name)
            res["ok"] = True
            return web.json_response(res)
        except CaptionError as e:
            return web.json_response({"ok": False, "error": str(e)}, status=500)
        except Exception as e:
            log.exception("%s описание фото упало", TAG)
            return web.json_response({"ok": False, "error": (
                f"Ошибка описания фото: {e}\n\nEN: Photo caption failed: {e}")}, status=500)
