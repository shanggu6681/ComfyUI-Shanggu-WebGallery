# -*- coding: utf-8 -*-
"""✨ Neron Animate Studio — кэш кадров рендера + полировка Clarity без перегенерации.

После генерации кадры ролика (float32 CPU) остаются в памяти сервера. Студия в панели ноды:
  • показывает превью кадров (до/после) и даёт править их карточками Clarity: яркость, насыщенность,
    света, кожа, резкость, контраст, детали, огранка — настройка с кадра N действует дальше;
  • глобально: стабилизация, антимерцание, защита кожи, судья по движению (RAFT), плавный переход;
  • Полный просмотр создаёт временный MP4. Подтверждение передаёт кадры в граф без запуска Wan.

Ядро полировки берётся из соседнего пакета neron-h3-full-pipeline (neron_clarity_studio), если он
установлен; без него студия работает как лента кадров и генератор, полировка честно недоступна.
"""
import asyncio
import json
import logging
import os
import sys
import threading
import time
import urllib.parse
import uuid

import torch

log = logging.getLogger("Neron.Animate")
TAG = "[Neron Animate]"
STUDIO_PREFIX = "video/Neron_Studio"
PREVIEW_STEP = 20

_LOCK = threading.RLock()
_CACHE = {}            # token -> entry (держим только последний рендер, чтобы не копить RAM)
_CUR = [None]          # token текущего рендера
_CLARITY = {"mod": None, "tried": False, "error": ""}

# настройки Clarity по умолчанию — те же, что в блоке Neron Clarity (look H3)
GLOBALS = {"stabilize": True, "stab_strength": 0.35, "deflicker": True, "deflick_strength": 0.5,
           "skin_protect": 0.7, "judge": True, "smooth": False}
BOX = (20.0, 5.0, 60.0, 90.0)
SWATCH = (15, 17, 22)

# запасной вид «как в H3», если Clarity ещё не импортирован
LOOK_H3 = {"cards": [{"f": 0, "p": {"brightness": 1.1, "sharpen": 0.7, "contrast": 0.05,
                                    "details": 0.3, "edge": 0.4}}]}


class StudioError(RuntimeError):
    """Понятная ошибка для ответа JSON (RU + EN)."""


# ---------------- ядро Clarity (мягкая зависимость) ----------------

def _bundle(pkg):
    import importlib
    nm = pkg.__name__
    return {k: importlib.import_module(f"{nm}.{k}") for k in ("studio2", "cards", "relay", "processing", "grade", "nodes")}


def _clarity():
    """Словарь модулей neron_clarity_studio или None, если пакета нет."""
    if _CLARITY["tried"]:
        return _CLARITY["mod"]
    _CLARITY["tried"] = True
    try:
        for name, m in list(sys.modules.items()):
            if (name == "neron_clarity_studio" or name.endswith(".neron_clarity_studio")) and \
                    getattr(m, "studio2", None) is not None:
                _CLARITY["mod"] = _bundle(m)
                return _CLARITY["mod"]
        here = os.path.dirname(os.path.abspath(__file__))
        sib = os.path.join(os.path.dirname(here), "neron-h3-full-pipeline")
        if os.path.isdir(os.path.join(sib, "neron_clarity_studio")):
            if sib not in sys.path:
                sys.path.append(sib)
            import importlib
            base = importlib.import_module("neron_clarity_studio")
            _CLARITY["mod"] = _bundle(base)
        else:
            _CLARITY["error"] = "пакет neron-h3-full-pipeline не найден рядом"
    except Exception as e:
        _CLARITY["error"] = f"{type(e).__name__}: {e}"
        log.warning("%s Clarity недоступен: %s", TAG, _CLARITY["error"])
        _CLARITY["mod"] = None
    return _CLARITY["mod"]


def _default_state(cl):
    if cl is not None:
        try:
            return json.loads(json.dumps(cl["cards"].DEFAULT_STATE))
        except Exception:
            pass
    return json.loads(json.dumps(LOOK_H3))


def _read_cards(cl, data):
    c = data.get("cards")
    if isinstance(c, str):
        text = c
    elif isinstance(c, list):
        text = json.dumps({"cards": c}, ensure_ascii=False)
    elif isinstance(c, dict):
        text = json.dumps(c, ensure_ascii=False)
    else:
        text = ""
    try:
        st = cl["cards"].parse_state(text or None)
    except Exception as e:
        raise StudioError(f"Данные карточек кадров не подходят: {e}\n\nEN: Bad frame-card data: {e}")
    return st, cl["cards"].effective(st)


def _b(v):
    if isinstance(v, str):
        return v.strip().lower() not in ("", "0", "false", "no", "off")
    return bool(v)


def _f(params, key, lo, hi):
    try:
        v = float(params.get(key, GLOBALS[key]))
    except Exception:
        v = float(GLOBALS[key])
    return max(lo, min(hi, v))


def _read_params(data):
    g = data.get("params") or {}
    if not isinstance(g, dict):
        g = {}
    cl = _clarity()
    area_all = cl["nodes"].AREA_ALL if cl is not None else "Весь кадр / Whole frame"
    p = {"stabilize": _b(g.get("stabilize", GLOBALS["stabilize"])),
         "stab_strength": _f(g, "stab_strength", 0.0, 1.0),
         "deflicker": _b(g.get("deflicker", GLOBALS["deflicker"])),
         "deflick_strength": _f(g, "deflick_strength", 0.0, 1.0),
         "skin_protect": _f(g, "skin_protect", 0.0, 1.0),
         "judge": _b(g.get("judge", GLOBALS["judge"])),
         "area": area_all}
    smooth = _b(g.get("smooth", GLOBALS["smooth"]))
    return p, smooth


def _preview_indices(n):
    indices = list(range(0, n, PREVIEW_STEP))
    if indices and indices[-1] != n - 1:
        indices.append(n - 1)
    return indices


# ---------------- файлы и метаданные ----------------

def _temp_dir():
    import folder_paths
    return folder_paths.get_temp_directory()


def _del_files(paths):
    for p in list(paths or []):
        try:
            os.remove(p)
        except OSError:
            pass


def _clear_clip_files(entry):
    for pair in entry["pv_cache"].values():
        _del_files([pair["before"][0], pair["after"][0]])
    _del_files(entry["fr_files"] + entry["thumbs_tmp"] + list(entry["movies"].values()))


def _save_jpg(frame, name, max_w, quality=93):
    """Кадр float [H,W,3] 0..1 → JPEG в temp. Возвращает (полный путь, url /view)."""
    from PIL import Image
    arr = (frame.detach().float().clamp(0, 1) * 255.0).round().byte().cpu().numpy()
    img = Image.fromarray(arr)
    if max_w and img.width > max_w:
        img = img.resize((max_w, max(1, int(round(img.height * max_w / img.width)))), Image.LANCZOS)
    fn = f"neron_studio_{name}.jpg"
    path = os.path.join(_temp_dir(), fn)
    img.save(path, quality=quality, subsampling=0)
    url = "/view?filename=" + urllib.parse.quote(fn) + "&type=temp&subfolder="
    return path, url


def _audio_seconds(audio):
    try:
        wf = audio["waveform"]
        return round(float(wf.shape[-1]) / float(audio["sample_rate"]), 3)
    except Exception:
        return 0.0


def _meta(entry):
    e = entry
    return {"token": e["token"], "node": e["node"], "n": e["n"], "fps": e["fps"], "w": e["w"], "h": e["h"],
            "seconds": round(e["n"] / e["fps"], 3) if e["fps"] else 0.0,
            "has_audio": e.get("audio") is not None,
            "audio_seconds": _audio_seconds(e.get("audio")) if e.get("audio") is not None else 0.0,
            "clarity": _clarity() is not None,
            "default_cards": e["default_cards"], "thumbs": e["thumbs"], "preview_step": PREVIEW_STEP}


def _get(token=None):
    with _LOCK:
        t = str(token or "") or _CUR[0]
        e = _CACHE.get(t) if t else None
        if e is None:
            raise StudioError("Ролика в памяти ещё нет (или ComfyUI перезапускали): сначала сгенерируй ролик, "
                              "потом правь кадры.\n\nEN: No clip in memory yet (or ComfyUI was restarted): "
                              "generate a clip first, then edit the frames.")
        return e


def _reset_relay(cl):
    """Сбросить кэш потоков «Судьи»: кадры нового ролика могут получить тот же адрес в памяти."""
    if cl is None:
        return
    try:
        cache = cl["relay"]._CACHE
        cache["key"] = None
        cache["pairs"] = {}
    except Exception:
        pass


def _free_vram():
    try:
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    except Exception:
        pass


# ---------------- публичные операции (вызываются из роутов и node.py) ----------------

def put(node_id, frames, fps, audio=None):
    """Кладёт кадры рендера в память (старый рендер освобождается) и рассылает событие панели."""
    if frames is None:
        return None
    cl = _clarity()
    f = frames.detach().to("cpu", dtype=torch.float32).contiguous()
    n, h, w = int(f.shape[0]), int(f.shape[1]), int(f.shape[2])
    token = uuid.uuid4().hex[:10]
    entry = {"token": token, "node": str(node_id if node_id is not None else ""), "frames": f, "n": n,
             "fps": float(fps) or 24.0, "w": w, "h": h, "audio": audio, "when": time.time(), "rev": 0,
              "pv_cache": {}, "fr_files": [], "thumbs": [], "default_cards": _default_state(cl),
            "thumbs_tmp": [], "movies": {}}
    for i in _preview_indices(n):
        path, url = _save_jpg(f[i], f"{token}_t{i}", 260, quality=86)
        entry["thumbs_tmp"].append(path)
        entry["thumbs"].append({"index": i, "seconds": round(i / entry["fps"], 2), "url": url})
    with _LOCK:
        for old in list(_CACHE.values()):
            _clear_clip_files(old)
        _CACHE.clear()
        _CACHE[token] = entry
        _CUR[0] = token
        _reset_relay(cl)
    meta = _meta(entry)
    log.info("%s студия: ролик в памяти (%d кадров, %dx%d, %.2f с, звук: %s)", TAG, n, w, h,
             meta["seconds"], "да" if audio is not None else "нет")
    try:
        from server import PromptServer
        PromptServer.instance.send_sync("neron_animate.render", meta)
    except Exception:
        pass
    _free_vram()
    return meta


def state():
    with _LOCK:
        e = _CACHE.get(_CUR[0]) if _CUR[0] else None
        cl = _clarity()
        return {"ok": True, "clarity": cl is not None, "clarity_error": _CLARITY["error"],
                "globals": dict(GLOBALS), "default_cards": _default_state(cl),
                "render": _meta(e) if e is not None else None}


def preview(data):
    with _LOCK:
        cl = _clarity()
        e = _get(data.get("token"))
        if cl is not None:
            st, rows = _read_cards(cl, data)
        p, smooth = _read_params(data)
        frames, n = e["frames"], e["n"]
        rev = e["rev"] + 1
        e["rev"] = rev
        t0 = time.time()
        items = []
        for i in _preview_indices(n):
            # Reuse each preview until a slider affecting this frame changes.
            key = (p, cl["cards"].params_at(i, rows, smooth)) if cl is not None else None
            cached = e["pv_cache"].get(i)
            if not cached or cached["key"] != key or not os.path.isfile(cached["after"][0]):
                out = cl["studio2"]._process(frames, i, i + 1, p, rows, smooth, None, BOX)[0] if cl else frames[i]
                after = _save_jpg(out, f"{e['token']}_r{rev}_p{i}a", 720)
                if cached:
                    _del_files([cached["after"][0]])
                cached = e["pv_cache"][i] = {"key": key, "before": cached["before"] if cached else ("", ""), "after": after}
            if not os.path.isfile(cached["before"][0]):
                cached["before"] = _save_jpg(frames[i], f"{e['token']}_p{i}b", 720)
            ub, ua = cached["before"][1], cached["after"][1]
            items.append({"index": i, "pct": round(100.0 * i / max(1, n - 1), 1),
                          "seconds": round(i / e["fps"], 2), "before": ub, "after": ua})
        _free_vram()
        return {"ok": True, "items": items, "ms": round((time.time() - t0) * 1000.0),
                "rev": rev, "clarity": cl is not None}


def frame(data):
    with _LOCK:
        cl = _clarity()
        e = _get(data.get("token"))
        n = e["n"]
        try:
            i = int(data.get("i", 0))
        except Exception:
            i = 0
        i = max(0, min(n - 1, i))
        if cl is not None:
            st, rows = _read_cards(cl, data)
        p, smooth = _read_params(data)
        fast = _b(data.get("fast"))
        rev = e["rev"] + 1
        e["rev"] = rev
        t0 = time.time()
        if cl is not None:
            pf = dict(p)
            if fast:
                # быстрый отклик ползунков: только грейдинг/карточки, без тяжёлых stabilize/deflicker/RAFT
                pf.update({"stabilize": False, "deflicker": False, "judge": False})
            out = cl["studio2"]._process(e["frames"], i, i + 1, pf, rows, smooth, None, BOX)[0]
        else:
            out = e["frames"][i]
        fb, ub = _save_jpg(e["frames"][i], f"{e['token']}_r{rev}_f{i}b", 1440)
        fa, ua = _save_jpg(out, f"{e['token']}_r{rev}_f{i}a", 1440)
        _del_files(e["fr_files"])
        e["fr_files"] = [fb, fa]
        gov = -1
        if cl is not None:
            for k, (f, _params) in enumerate(rows):
                if f <= i:
                    gov = k
        _free_vram()
        return {"ok": True, "index": i, "n": n, "fps": e["fps"], "rev": rev,
                "seconds": round(i / e["fps"], 3), "before": ub, "after": ua,
                "card": gov, "ms": round((time.time() - t0) * 1000.0), "fast": bool(fast and cl is not None)}


def _save_video(frames, fps, audio, prefix):
    """CreateVideo + SaveVideo теми же нативными классами ComfyUI (h264/aac, mp4) в output."""
    import folder_paths
    from comfy_extras import nodes_video
    from comfy_api.latest._io import HiddenHolder
    try:
        video = nodes_video.CreateVideo().execute(frames, float(fps), audio).args[0]

        class _Save(nodes_video.SaveVideo):
            # без метаданных промпта: скрытые поля ComfyUI вне графа пустые
            hidden = HiddenHolder(unique_id="0", prompt=None, extra_pnginfo=None, dynprompt=None,
                                  auth_token_comfy_org=None, api_key_comfy_org=None)

        res = _Save.execute(video, prefix, "mp4", None)
        ui = getattr(res, "ui", None)
        saved = (getattr(ui, "values", None) or [None])[0] if ui is not None else None
        fname = str(saved["filename"]) if saved and saved.get("filename") else ""
        sub = str(saved.get("subfolder") or "") if saved else ""
        path = os.path.join(folder_paths.get_output_directory(), sub, fname) if fname else ""
        if not fname or not os.path.exists(path):
            raise RuntimeError(f"SaveVideo не записал файл (путь: «{path}»)")
    except Exception as e:
        raise StudioError(f"Не удалось сохранить ролик в «{prefix}»: {type(e).__name__}: {e}\n\n"
                          f"EN: Could not save the clip to «{prefix}»: {type(e).__name__}: {e}")
    url = "/view?filename=" + urllib.parse.quote(fname) + "&type=output&subfolder=" + urllib.parse.quote(sub or "")
    rel = ((sub.replace("\\", "/") + "/") if sub else "") + fname
    size_mb = round(os.path.getsize(path) / 1048576.0, 2)
    return {"file": rel, "subfolder": sub, "filename": fname, "url": url, "folder": os.path.dirname(path), "size_mb": size_mb}


def _grade(e, cl, rows, params, smooth):
    frames = e["frames"]
    if cl is None:
        return frames
    out = torch.empty_like(frames)
    chunk = int(cl["nodes"].CHUNK)
    for lo in range(0, e["n"], chunk):
        hi = min(e["n"], lo + chunk)
        out[lo:hi] = cl["studio2"]._process(frames, lo, hi, params, rows, smooth, None, BOX)
    return out.clamp_(0.0, 1.0)


def movie(data):
    """A temporary viewing copy; the graph always receives full-precision frames."""
    from comfy_extras import nodes_video
    with _LOCK:
        e = _get(data["token"])
        raw = bool(data.get("original"))
        key = "original" if raw else "edited"
        path = os.path.join(_temp_dir(), "neron_studio_" + uuid.uuid4().hex + ".mp4")
        try:
            frames = e["frames"] if raw else for_graph(e["node"], data)[0]
            video = nodes_video.CreateVideo().execute(frames, e["fps"], e.get("audio")).args[0]
            video.save_to(path, format=nodes_video.Types.VideoContainer.MP4, codec="auto", preset="ultrafast")
        except Exception:
            _del_files([path])
            raise
        if key in e["movies"]:
            _del_files([e["movies"][key]])
        e["movies"][key] = path
        return {"ok": True, "url": "/view?type=temp&filename=" + os.path.basename(path)}


def for_graph(node_id, data):
    with _LOCK:
        if not data.get("token"):
            raise StudioError("Нет идентификатора ролика / Missing clip token")
        e = _get(data["token"])
        if str(e["node"]) != str(node_id):
            raise StudioError("Ролик другой ноды / Clip belongs to another node")
        cl = _clarity()
        if data.get("clarity") and cl is None:
            raise StudioError("Clarity недоступен / Clarity unavailable")
        rows = _read_cards(cl, data)[1] if cl else None
        p, smooth = _read_params(data)
        try:
            return _grade(e, cl, rows, p, smooth), float(e["fps"]), e.get("audio")
        finally:
            _free_vram()


def apply(data):
    with _LOCK:
        cl = _clarity()
        e = _get(data.get("token"))
        n = e["n"]
        if cl is not None:
            st, rows = _read_cards(cl, data)
            p, smooth = _read_params(data)
        prefix = str(data.get("filename_prefix") or STUDIO_PREFIX).strip()[:200] or STUDIO_PREFIX
        bad = next((ch for ch in '<>:"|?*' if ch in prefix), "")
        if bad or any(ord(ch) < 32 for ch in prefix):
            raise StudioError(f"В префиксе имени файла недопустимый символ «{bad or '?'}»: «{prefix}». Нужна папка и имя "
                              f"без <>:\"|?* (напр. video/Neron_Studio).\n\nEN: Bad character «{bad or '?'}» in the file "
                              f"prefix «{prefix}» — use a folder and name without <>:\"|?* (e.g. video/Neron_Studio).")
        segs = prefix.replace("\\", "/").split("/")
        if prefix.startswith(("/", "\\")) or ".." in segs:
            raise StudioError(f"Недопустимый префикс имени файла «{prefix}»: нужна папка внутри output и имя файла "
                              f"(напр. video/Neron_Studio), без «..» и без абсолютного пути.\n\nEN: Bad file-name prefix "
                              f"«{prefix}»: use a folder inside output and a file name (e.g. video/Neron_Studio), "
                              f"without «..» or an absolute path.")
        frames = e["frames"]
        t0 = time.time()
        t_clar = t0
        out = None
        try:
            if cl is None:
                # без Clarity: сохраняем кадры как есть (лента кадров + звук донора)
                saved = _save_video(frames, e["fps"], e.get("audio"), prefix)
            else:
                out = _grade(e, cl, rows, p, smooth)
                t_clar = time.time() - t0
                saved = _save_video(out, e["fps"], e.get("audio"), prefix)
        finally:
            del out
            _free_vram()
        res = {"ok": True, "token": e["token"], "n": n, "fps": e["fps"], "w": e["w"], "h": e["h"],
               "seconds": round(n / e["fps"], 3), "clarity_s": round(t_clar, 1) if cl is not None else 0.0,
               "total_s": round(time.time() - t0, 1), "has_audio": e.get("audio") is not None,
               "clarity": cl is not None, "cards": len(st.get("cards") or []) if cl is not None else 0,
               "prefix": prefix}
        res.update(saved)
        log.info("%s студия: сохранено %s (%d кадров, Clarity %.1f с, всего %.1f с)", TAG, res["file"], n,
                 res["clarity_s"], res["total_s"])
        return res


def reveal(data):
    """Показать сохранённый ролик в проводнике (Windows) / папке — только внутри output."""
    import folder_paths
    import subprocess
    out = os.path.abspath(folder_paths.get_output_directory())
    fname = os.path.basename(str(data.get("filename") or "").replace("\\", "/"))
    sub = str(data.get("subfolder") or "").replace("\\", "/").strip("/")
    if not fname or ".." in sub.split("/") or os.path.isabs(sub) or (len(sub) > 1 and sub[1] == ":"):
        raise StudioError("Некорректный путь к сохранённому ролику.\n\nEN: Bad saved clip path.")
    path = os.path.abspath(os.path.join(out, sub, fname))
    try:
        inside = os.path.commonpath([out, path]) == out
    except ValueError:
        inside = False
    if not inside or not os.path.isfile(path):
        raise StudioError(f"Файл «{path}» не найден в output.\n\nEN: The file «{path}» was not found in output.")
    try:
        if os.name == "nt":
            subprocess.Popen(["explorer.exe", "/select," + path])
        else:
            opener = "open" if sys.platform == "darwin" else "xdg-open"
            subprocess.Popen([opener, os.path.dirname(path)])
    except Exception as e:
        raise StudioError(f"Не удалось открыть проводник: {e}\n\nEN: Could not open the file manager: {e}")
    return {"ok": True, "path": path}


def release(data):
    with _LOCK:
        t = str(data.get("token") or "")
        e = None
        if t and t in _CACHE:
            e = _CACHE.pop(t)
            if _CUR[0] == t:
                _CUR[0] = None
        if e is not None:
            _clear_clip_files(e)
            e["frames"] = None
            _reset_relay(_clarity())
        return {"ok": True, "released": e is not None, "render": _meta(_CACHE[_CUR[0]]) if _CUR[0] in _CACHE else None}


# ---------------- HTTP-роуты ----------------

def register_routes():
    try:
        from aiohttp import web
        from server import PromptServer
    except Exception:
        return
    inst = PromptServer.instance
    if getattr(inst, "_neron_animate_studio_routes", False):
        return
    inst._neron_animate_studio_routes = True
    routes = inst.routes

    async def _call(fn, data):
        try:
            res = await asyncio.get_running_loop().run_in_executor(None, fn, data)
            return web.json_response(res)
        except StudioError as e:
            return web.json_response({"ok": False, "error": str(e)}, status=400)
        except Exception as e:
            log.exception("%s студия: ошибка", TAG)
            return web.json_response({"ok": False, "error": (
                f"Студия: {type(e).__name__}: {e}\n\nEN: Studio error: {type(e).__name__}: {e}")}, status=500)

    async def _body(request):
        try:
            d = await request.json()
            return d if isinstance(d, dict) else {}
        except Exception:
            return {}

    @routes.post("/neron_animate/studio/state")
    async def _st_state(request):
        try:
            res = await asyncio.get_running_loop().run_in_executor(None, state)
            return web.json_response(res)
        except Exception as e:
            return web.json_response({"ok": False, "error": str(e)}, status=500)

    @routes.post("/neron_animate/studio/preview")
    async def _st_preview(request):
        return await _call(preview, await _body(request))

    @routes.post("/neron_animate/studio/frame")
    async def _st_frame(request):
        return await _call(frame, await _body(request))

    @routes.post("/neron_animate/studio/movie")
    async def _st_movie(request):
        return await _call(movie, await _body(request))

    @routes.post("/neron_animate/studio/apply")
    async def _st_apply(request):
        return await _call(apply, await _body(request))

    @routes.post("/neron_animate/studio/reveal")
    async def _st_reveal(request):
        return await _call(reveal, await _body(request))

    @routes.post("/neron_animate/studio/release")
    async def _st_release(request):
        return await _call(release, await _body(request))
