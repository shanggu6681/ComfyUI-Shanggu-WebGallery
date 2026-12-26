# -*- coding: utf-8 -*-
"""
🎬 Neron AutoPrompter Studio / + камера

Это «🧠 Мой AutoPrompter» (NeronMultiImageLLM из multi_llm.py этого пакета) плюс блок
управления камерой. Работа с моделью, mmproj, системником, картинками и llama-server
идёт через ту же рабочую ноду (один общий сервер, без второй копии модели в VRAM).
Камера не лезет в системник: выбранные пункты превращаются в короткую директиву,
которая дописывается к запросу пользователя.

Всё «Авто» -> директива пустая -> результат такой же, как у «Мой AutoPrompter».
"""
import sys

# ---- камера: «подпись для пользователя» -> английская фраза для промта -------------------
_AUTO = "Авто / Auto"

_MOVE = {
    _AUTO: "",
    "Статичная / Static": "Static locked-off camera, no camera movement.",
    "Наезд / Dolly in": "The camera slowly dollies in toward the subject.",
    "Отъезд / Dolly out": "The camera slowly dollies out, away from the subject.",
    "Панорама влево / Pan left": "The camera pans left.",
    "Панорама вправо / Pan right": "The camera pans right.",
    "Наклон вверх / Tilt up": "The camera tilts up.",
    "Наклон вниз / Tilt down": "The camera tilts down.",
    "Облёт / Orbit": "The camera orbits around the subject.",
    "Следование / Tracking": "The camera tracks the subject, following their movement.",
    "Кран вверх / Crane up": "The camera cranes up and rises over the scene.",
    "Кран вниз / Crane down": "The camera cranes down toward the scene.",
    "Зум вперёд / Zoom in": "The camera slowly zooms in.",
    "С рук / Handheld": "Handheld camera with subtle natural shake.",
}
_ANGLE = {
    _AUTO: "",
    "На уровне глаз / Eye level": "Eye-level camera angle.",
    "Сверху / High angle": "High camera angle, looking down at the subject.",
    "Снизу / Low angle": "Low camera angle, looking up at the subject.",
    "Вид сверху / Top-down": "Top-down overhead camera angle.",
    "Наклонная / Dutch angle": "Dutch angle, the horizon is tilted.",
    "Из-за плеча / Over the shoulder": "Over-the-shoulder camera angle.",
    "От первого лица / POV": "First-person point-of-view camera.",
    "Сбоку / Side": "Camera from the side of the subject.",
    "Сзади / Behind": "Camera from behind the subject.",
}
_SIZE = {
    _AUTO: "",
    "Общий / Wide shot": "Wide shot showing the whole scene.",
    "Полный рост / Full shot": "Full shot, the whole body is in frame.",
    "Средний / Medium shot": "Medium shot, framed from the waist up.",
    "Крупный / Close-up": "Close-up shot on the face.",
    "Очень крупный / Extreme close-up": "Extreme close-up on a detail.",
}
_LENS = {
    _AUTO: "",
    "Широкий 24 мм / Wide 24mm": "Wide-angle 24mm lens.",
    "35 мм / 35mm": "35mm lens.",
    "Портретный 50 мм / 50mm": "50mm lens, natural perspective.",
    "Телевик 85 мм / 85mm": "85mm portrait lens, shallow depth of field.",
    "Телевик 135 мм / 135mm": "135mm telephoto lens, compressed background.",
}
_SPEED = {
    _AUTO: "",
    "Медленно / Slow": "Camera movement is slow and smooth.",
    "Средне / Medium": "Camera movement is at a moderate speed.",
    "Быстро / Fast": "Camera movement is fast and dynamic.",
}


def _find_base_class():
    """Базовая нода NeronMultiImageLLM — теперь внутри этого же пакета (multi_llm.py)."""
    from .multi_llm import NeronMultiImageLLM
    return NeronMultiImageLLM


def _installer():
    from . import installer
    return installer


def _camera_directive(move, angle, size, lens, speed, extra):
    parts = [
        _MOVE.get(move, ""),
        _ANGLE.get(angle, ""),
        _SIZE.get(size, ""),
        _LENS.get(lens, ""),
        _SPEED.get(speed, "") if _MOVE.get(move, "") and "Static" not in _MOVE.get(move, "") else "",
    ]
    parts = [p for p in parts if p]
    extra = (extra or "").strip()
    if extra:
        parts.append(extra)
    return " ".join(parts)


class NeronAutoPrompterStudio:
    @classmethod
    def INPUT_TYPES(cls):
        base = _find_base_class().INPUT_TYPES()
        required = dict(base["required"])
        required.update({
            "camera_move": (list(_MOVE.keys()), {"default": _AUTO}),
            "camera_angle": (list(_ANGLE.keys()), {"default": _AUTO}),
            "shot_size": (list(_SIZE.keys()), {"default": _AUTO}),
            "lens": (list(_LENS.keys()), {"default": _AUTO}),
            "camera_speed": (list(_SPEED.keys()), {"default": _AUTO}),
            "camera_extra": ("STRING", {"multiline": True, "default": ""}),
        })
        return {"required": required, "optional": dict(base.get("optional", {}))}

    RETURN_TYPES = ("STRING", "STRING")
    RETURN_NAMES = ("RESPONSE", "CAMERA")
    FUNCTION = "generate"
    CATEGORY = "Neron/LLM"

    def generate(self, model, mmproj, system_prompt, prompt, max_tokens, temperature, n_ctx,
                 n_gpu_layers, camera_move=_AUTO, camera_angle=_AUTO, shot_size=_AUTO,
                 lens=_AUTO, camera_speed=_AUTO, camera_extra="",
                 prompt_in=None, image_0=None, image_1=None, image_2=None, last_frame=None,
                 seconds=10.0):
        directive = _camera_directive(camera_move, camera_angle, shot_size, lens,
                                      camera_speed, camera_extra)
        block = ""
        if directive:
            block += "\n\n[CAMERA DIRECTION - apply it in the shot description]\n" + directive
            print(f"[Neron AutoPrompter Studio] Камера: {directive}")
        else:
            print("[Neron AutoPrompter Studio] Камера: авто (директива не добавляется)")
        try:
            dur = max(1.0, min(15.0, float(seconds)))
        except Exception:
            dur = 10.0
        block += ("\n\n[VIDEO DURATION - mandatory]\nTarget duration: %.1f seconds. "
                  "Every timing mark in the prompt must stay within 0.00-%.1f seconds." % (dur, dur))
        print(f"[Neron AutoPrompter Studio] Длительность: {dur:.1f} с")
        if prompt_in and prompt_in.strip():
            prompt_in = prompt_in.strip() + block
        else:
            prompt = (prompt or "").strip() + block

        base = _find_base_class()()
        out = base.generate(
            model, mmproj, system_prompt, prompt, max_tokens, temperature, n_ctx, n_gpu_layers,
            prompt_in=prompt_in, image_0=image_0, image_1=image_1, image_2=image_2,
            last_frame=last_frame,
        )
        return (out[0], directive)


class NeronAutoPrompterStudioV2(NeronAutoPrompterStudio):
    """
    Та же логика, но порядок полей сделан под интерфейс: сверху «Эксперт» и «Язык»,
    затем камера, потом всё остальное (прячется JS-ом, пока Эксперт выключен).
    Старый класс оставлен как есть, чтобы не ломать сохранённые графы.
    """

    @classmethod
    def INPUT_TYPES(cls):
        base = _find_base_class().INPUT_TYPES()
        br = base["required"]
        required = {
            "camera_move": (list(_MOVE.keys()), {"default": _AUTO}),
            "camera_angle": (list(_ANGLE.keys()), {"default": _AUTO}),
            "shot_size": (list(_SIZE.keys()), {"default": _AUTO}),
            "camera_speed": (list(_SPEED.keys()), {"default": _AUTO}),
            "lens": (list(_LENS.keys()), {"default": _AUTO}),
            "camera_extra": ("STRING", {"multiline": True, "default": ""}),
        }
        for key in ("prompt", "model", "mmproj", "system_prompt",
                    "max_tokens", "temperature", "n_ctx", "n_gpu_layers"):
            if key in br:
                required[key] = br[key]
        for key, spec in br.items():
            if key not in required:
                required[key] = spec

        # модель / mmproj: то, что лежит на диске + то, что нода умеет докачать сама
        inst = _installer()
        if "model" in required:
            lst = inst.model_choices(list(required["model"][0]))
            opts = dict(required["model"][1]) if len(required["model"]) > 1 else {}
            opts["default"] = inst.default_model(lst)
            required["model"] = (lst, opts)
        if "mmproj" in required:
            lst = inst.mmproj_choices(list(required["mmproj"][0]))
            opts = dict(required["mmproj"][1]) if len(required["mmproj"]) > 1 else {}
            opts["default"] = inst.RECOMMENDED_MMPROJ if inst.RECOMMENDED_MMPROJ in lst else lst[0]
            required["mmproj"] = (lst, opts)

        # значения по умолчанию, при которых длинный системный промт не обрезается
        for key, val in (("max_tokens", 4096), ("temperature", 0.7), ("n_ctx", 20480), ("n_gpu_layers", -1)):
            if key in required:
                spec = required[key]
                opts = dict(spec[1]) if len(spec) > 1 else {}
                opts["default"] = val
                if key == "n_ctx":
                    opts["max"] = max(int(opts.get("max", 0) or 0), 131072)
                required[key] = (spec[0], opts)
        # в самый конец, чтобы не сдвигать значения уже сохранённых нод
        required["unload_after"] = ("BOOLEAN", {"default": True})
        required["seconds"] = ("FLOAT", {"default": 10.0, "min": 1.0, "max": 15.0, "step": 0.5})
        return {"required": required, "optional": dict(base.get("optional", {}))}

    # RESPONSE + кадры «насквозь»: подключённые картинки выходят из ноды и идут дальше,
    # поэтому не нужно тянуть второй провод от Load Image. Выход «камеры» убран.
    RETURN_TYPES = ("STRING", "IMAGE", "IMAGE", "IMAGE", "IMAGE", "FLOAT")
    RETURN_NAMES = ("RESPONSE", "first_frame", "mid_frame_1", "mid_frame_2", "last_frame", "seconds")

    def generate(self, model=None, mmproj=None, unload_after=True, seconds=10.0, **kwargs):
        # нужных файлов нет -> нода докачает их сама и продолжит;
        # сервер модели поднимает базовая нода сама при запуске графа
        inst = _installer()
        inst.ensure_files(model, mmproj)
        try:
            res = super().generate(model=model, mmproj=mmproj, seconds=seconds, **kwargs)
            try:
                sec = float(seconds)
            except Exception:
                sec = 10.0
            return (res[0], kwargs.get("image_0"), kwargs.get("image_1"),
                    kwargs.get("image_2"), kwargs.get("last_frame"), sec)
        finally:
            # модель отработала -> освобождаем видеопамять для следующих нод
            if unload_after:
                inst.unload_server()
