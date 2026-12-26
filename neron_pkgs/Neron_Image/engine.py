# -*- coding: utf-8 -*-
"""Движок 🖼 Neron Image на Krea 2 — только родные функции ComfyUI, свой код — склейка, размеры и автопромтер.

Как работает (по официальному шаблону Comfy-Org «Krea 2 Turbo · Text to Image» и README авторов Krea):
  1. Автопромтер: тот же Qwen3-VL 4B, что кодирует текст для Krea, работает как маленькая языковая модель —
     переводит промпт на английский и расписывает его (Krea любит длинные подробные описания).
     Готовый промпт запоминается: тот же текст и режим — без повторного прогона.
  2. Текст → CLIPTextEncode (энкодер типа «krea2»). Негатив — ConditioningZeroOut (как в шаблоне; при CFG 1 не
     используется).
  3. Krea 2 Turbo: 8 шагов, CFG 1, euler / simple — рецепт авторов. Сдвиг шума 1.15 ComfyUI ставит для Krea 2 сам.
  4. Пустой латент нужного размера → KSampler → VAEDecode.
Модели между прогонами по умолчанию НЕ держим: bf16 весит 26 ГБ, и если потом запустить видео H3, оперативки
(48 ГБ) на двоих не хватит (Windows падала с ошибкой 1450). ⚙ «держать модели» — для серии картинок подряд.
"""
import logging
import math
import re

log = logging.getLogger("Neron.Image")
TAG = "[Neron Image]"
CLIP_TYPE = "krea2"
STEPS, CFG, SAMPLER, SCHEDULER = 8, 1.0, "euler", "simple"     # рецепт авторов Krea 2 Turbo
RAW_STEPS, RAW_CFG = 52, 3.5                                    # рецепт авторов для RAW (README krea-ai/krea-2)
RAW_MAX_AREA = 1024 * 1024                                      # RAW обучена «up to 1k resolution»
GRID = 16                                                       # сторона кратна 16 (VAE 8 × патч 2)

# ---- картинка → картинка (Krea 2 Identity / General Edit V2 LoRA + comfyui-krea2edit) ----
EDIT_MAX_AREA = 2_000_000                                       # LoRA правки обучены до ~2 Мп
EDIT_AUTO = "🤖 авто — под задачу / auto"
EDIT_GENERAL = "🟦 Общая правка — General Edit V2 / general edit"
EDIT_IDENTITY = "🧍 Тот же человек — Identity Edit V2 / identity edit"
EDIT_LORA_CHOICES = [EDIT_AUTO, EDIT_GENERAL, EDIT_IDENTITY]
EDIT_LORA_FILES = {
    "general": ["krea2_general_edit_v2.safetensors", "krea2_general_edit_v2_r128.safetensors",
                "krea2_general_edit_v2_r64.safetensors"],
    "identity": ["krea2_identity_edit_v2.safetensors", "krea2_identity_edit_v2_r128.safetensors",
                 "krea2_identity_edit_v2_r64.safetensors"],
}
EDIT_LORA_REPO = "https://huggingface.co/conradlocke/krea2-identity-edit"

# ---- подгонка под размер (Flux Fill дорисовывает края; опция) ----
FIT_PRESETS = [
    ("⬜ 1:1 квадрат / square", 1024, 1024),
    ("🖥 16:9 широкий / wide", 1344, 768),
    ("📱 9:16 вертикаль / vertical", 768, 1344),
    ("🖼 4:5 портрет / portrait", 1024, 1280),
    ("📷 3:4", 960, 1280),
    ("📷 4:3", 1280, 960),
    ("🎞 3:2", 1344, 896),
    ("🎞 2:3", 896, 1344),
    ("✏ свой размер / custom", 1024, 1024),
]
FIT_PRESET_NAMES = [p[0] for p in FIT_PRESETS]
FIT_CUSTOM = "✏ свой размер / custom"
FIT_MAX_AREA = 2_100_000
FIT_PROMPT_DEFAULT = ("empty studio background, soft draped fabric backdrop continuing seamlessly "
                      "to the edges, plain background, no people, no figures, soft lighting")
# старый дефолт (вызывал клонов людей в дорисованных полях) — считаем как пустой и заменяем на новый
FIT_PROMPT_OLD = ("seamless natural continuation of the same scene and background, "
                  "same lighting, same style, photorealistic")
FIT_FLUX_FILES = {
    "unet": ["flux1-fill-dev-fp8.safetensors", "flux1-fill-dev.safetensors"],
    "clip_l": ["clip_l.safetensors"],
    "t5": ["t5xxl_fp8_e4m3fn.safetensors", "t5xxl_fp8_e4m3fn_scaled.safetensors", "t5xxl_fp16.safetensors"],
    "vae": ["ae.safetensors"],
}


class FriendlyError(Exception):
    """Понятная ошибка: что случилось и что сделать — на двух языках."""


# ---------------- служебное (как в 🎭 Замене героя) ----------------

def send(stage, i=0, total=0):
    try:
        from server import PromptServer
        PromptServer.instance.send_sync("neron_image.progress", {"stage": stage, "i": int(i), "total": int(total)})
    except Exception:
        pass


def node(class_name, **kw):
    """Вызов родной ноды ComfyUI по имени."""
    import nodes as comfy_nodes
    cls = comfy_nodes.NODE_CLASS_MAPPINGS.get(class_name)
    if cls is None:
        raise FriendlyError(f"{TAG} В ComfyUI нет ноды «{class_name}». Обнови ComfyUI (нужна поддержка Krea 2).\n\n"
                            f"EN: ComfyUI has no «{class_name}» node. Update ComfyUI (Krea 2 support).")
    return getattr(cls(), cls.FUNCTION)(**kw)


def base(name):
    return str(name or "").replace("\\", "/").split("/")[-1]


def find_file(kind, name):
    """Имя модели для загрузчика ComfyUI или None (регистр букв не важен, подпапки — тоже)."""
    try:
        import folder_paths
    except Exception:
        return None
    try:
        for f in folder_paths.get_filename_list(kind):
            if base(f).lower() == base(name).lower():
                return f
    except Exception as e:
        log.warning("%s список «%s»: %s", TAG, kind, e)
    for n in (name, base(name)):
        try:
            p = folder_paths.get_full_path(kind, n)
            if p and __import__("os").path.isfile(p):
                return n
        except Exception:
            pass
    return None


def files(kind):
    try:
        import folder_paths
        return list(folder_paths.get_filename_list(kind))
    except Exception:
        return []


def comfy_has_krea2():
    """Новый ComfyUI знает тип энкодера «krea2»."""
    try:
        import nodes as comfy_nodes
        t = comfy_nodes.CLIPLoader.INPUT_TYPES()["required"]["type"][0]
        return CLIP_TYPE in t
    except Exception:
        return True          # не смогли спросить — пусть скажет сам загрузчик


# ---------------- модели: внутри прогона одна копия; между прогонами — только по ⚙ «держать модели» ----------------
_LOADED = {}             # роль → (ключ, объект)


def _cached(role, key, make):
    have = _LOADED.get(role)
    if have and have[0] == key:
        return have[1]
    _LOADED.pop(role, None)          # старый файл отпускаем до загрузки нового — не держим два сразу
    obj = make()
    _LOADED[role] = (key, obj)
    return obj


def load_unet(name):
    return _cached("unet", name, lambda: node("UNETLoader", unet_name=name, weight_dtype="default")[0])


def load_clip(name):
    return _cached("clip", name, lambda: node("CLIPLoader", clip_name=name, type=CLIP_TYPE, device="default")[0])


def load_vae(name):
    return _cached("vae", name, lambda: node("VAELoader", vae_name=name)[0])


def forget_models():
    _LOADED.clear()


# ---------------- размер кадра ----------------
ASPECTS = [
    ("⬜ 1:1 квадрат / square", 1, 1),
    ("📱 9:16 вертикаль / vertical", 9, 16),
    ("🖥 16:9 широкий / wide", 16, 9),
    ("🖼 4:5 портрет / portrait", 4, 5),
    ("📷 3:4", 3, 4),
    ("📷 4:3", 4, 3),
    ("🎞 2:3", 2, 3),
    ("🎞 3:2", 3, 2),
    ("🎬 21:9 кино / cinema", 21, 9),
]
ASPECT_NAMES = [a[0] for a in ASPECTS]
QUALITY = [
    ("⚡ 1K — черновик, быстро / draft, fast", 1024),
    ("🎯 1.5K — хорошо / good", 1536),
    ("💎 2K — максимум / maximum", 2048),
]
QUALITY_NAMES = [q[0] for q in QUALITY]


def _grid(v):
    return max(GRID * 16, int(round(v / GRID)) * GRID)


def frame_size(aspect, quality):
    """Площадь — как у квадрата side×side (1K / 1.5K / 2K), форма — по соотношению сторон."""
    aw, ah = next(((a[1], a[2]) for a in ASPECTS if a[0] == aspect), (1, 1))
    side = next((q[1] for q in QUALITY if q[0] == quality), 2048)
    r = math.sqrt(aw / ah)
    return _grid(side * r), _grid(side / r)


def cap_area(w, h, area):
    k = math.sqrt(area / float(w * h))
    return _grid(w * k), _grid(h * k)


def wired_size(width, height):
    """Размер с проводов: кратно 16, не меньше 256, не больше 2048×2048 по площади (паспорт Turbo)."""
    w, h = max(256, int(width)), max(256, int(height))
    k = min(1.0, math.sqrt(2048 * 2048 / float(w * h)))
    return _grid(w * k), _grid(h * k)


def edit_size(src_w, src_h, quality_area):
    """Размер результата правки: пропорции исходной картинки, площадь — не больше качества и ≤2 Мп (как обучена LoRA)."""
    src_w, src_h = max(16, int(src_w)), max(16, int(src_h))
    area = min(float(quality_area), float(EDIT_MAX_AREA))
    k = math.sqrt(area / float(src_w * src_h))
    w, h = max(256, _grid(src_w * k)), max(256, _grid(src_h * k))
    while w * h > area * 1.03 and min(w, h) > 256:
        if w >= h:
            w -= GRID
        else:
            h -= GRID
    return w, h


def fit_target(preset, width=1024, height=1024):
    """Целевой размер подгонки: пресет 1:1 / 16:9 / 9:16 … или свой (кратно 16, площадь ≤ FIT_MAX_AREA)."""
    for name, w, h in FIT_PRESETS:
        if preset == name and name != FIT_CUSTOM:
            return w, h
    w = max(256, min(2048, int(width)))
    h = max(256, min(2048, int(height)))
    w = max(256, int(round(w / 16.0)) * 16)
    h = max(256, int(round(h / 16.0)) * 16)
    if w * h > FIT_MAX_AREA:
        k = math.sqrt(FIT_MAX_AREA / float(w * h))
        w = max(256, _grid(w * k))
        h = max(256, _grid(h * k))
    return w, h


def _feather_mask(mask, sigma):
    import torch
    import torch.nn.functional as F
    r = max(1, int(math.ceil(sigma * 2.5)))
    x = torch.arange(-r, r + 1, dtype=torch.float32, device=mask.device)
    k = torch.exp(-(x * x) / (2.0 * sigma * sigma))
    k = k / k.sum()
    m = F.pad(mask, (r, r, 0, 0), mode="replicate")
    m = F.conv2d(m, k.view(1, 1, 1, -1))
    m = F.pad(m, (0, 0, r, r), mode="replicate")
    m = F.conv2d(m, k.view(1, 1, -1, 1))
    return m.clamp(0.0, 1.0)


def _gauss_blur(t, sigma_x, sigma_y):
    """Гауссово размытие [1,C,H,W] сепарабельно (replicate padding), разные сигмы по осям."""
    import torch
    import torch.nn.functional as F
    c = t.shape[1]
    rx = max(1, int(math.ceil(sigma_x * 2.5)))
    x = torch.arange(-rx, rx + 1, dtype=t.dtype, device=t.device)
    kx = torch.exp(-(x * x) / (2.0 * sigma_x * sigma_x))
    kx = kx / kx.sum()
    m = F.pad(t, (rx, rx, 0, 0), mode="replicate")
    m = F.conv2d(m, kx.view(1, 1, 1, -1).repeat(c, 1, 1, 1), groups=c)
    ry = max(1, int(math.ceil(sigma_y * 2.5)))
    y = torch.arange(-ry, ry + 1, dtype=t.dtype, device=t.device)
    ky = torch.exp(-(y * y) / (2.0 * sigma_y * sigma_y))
    ky = ky / ky.sum()
    m = F.pad(m, (0, 0, ry, ry), mode="replicate")
    return F.conv2d(m, ky.view(1, 1, -1, 1).repeat(c, 1, 1, 1), groups=c)


def prepare_outpaint(image, tw, th):
    """Готовит кадр к дорисовке краёв: вписывает исходник в tw×th (без обрезки), ставит по центру.
    mask: 1 — новые края (дорисовать), 0 — оригинал (сохранить). soft — вес сгенерированных краёв при вклейке."""
    import torch
    import torch.nn.functional as F
    img = image[:1, ..., :3].float().permute(0, 3, 1, 2)      # [1,3,H,W]
    _, _, h, w = img.shape
    if w == tw and h == th:
        return {"need": False, "image": image[:1, ..., :3].float()}
    sc = min(tw / float(w), th / float(h))
    nw = max(16, int(round(w * sc / 16.0)) * 16)
    nh = max(16, int(round(h * sc / 16.0)) * 16)
    nw, nh = min(tw, max(16, nw)), min(th, max(16, nh))
    if tw - nw <= 16 and th - nh <= 16:                       # формат тот же — только масштаб, без дорисовки
        out = F.interpolate(img, size=(th, tw), mode="bicubic", antialias=True).clamp(0, 1)
        return {"need": False, "image": out.permute(0, 2, 3, 1).contiguous()}
    resized = F.interpolate(img, size=(nh, nw), mode="bicubic", antialias=True).clamp(0, 1)
    x0, y0 = (tw - nw) // 2, (th - nh) // 2
    padded = F.pad(resized, (x0, tw - nw - x0, y0, th - nh - y0), mode="replicate")
    hard = torch.ones((1, 1, th, tw), dtype=torch.float32, device=img.device)
    hard[:, :, y0:y0 + nh, x0:x0 + nw] = 0.0                  # 1 = новые края (дорисовать), 0 = оригинал (сохранить)
    soft = _feather_mask(hard, 9.0)                            # вес сгенерированных краёв при вклейке оригинала
    return {"need": True, "padded": padded.permute(0, 2, 3, 1).contiguous(), "mask": hard[:, 0],
            "soft": soft[:, 0], "resized": resized, "x0": x0, "y0": y0, "nw": nw, "nh": nh}


def fit_need_outpaint(image, tw, th):
    return bool(prepare_outpaint(image, tw, th).get("need"))


def fit_resize_only(image, tw, th):
    return prepare_outpaint(image, tw, th)["image"]


def free_comfy():
    """Полная чистка памяти ComfyUI (модели, кэш CUDA) — между тяжёлыми этапами (Flux Fill → Krea)."""
    try:
        import gc
        import torch
        import comfy.model_management as mm
        try:
            mm.unload_all_models()
            mm.cleanup_models()
        except Exception:
            pass
        gc.collect()
        try:
            mm.soft_empty_cache(force=True)
        except Exception:
            pass
        if torch.cuda.is_available():
            try:
                torch.cuda.synchronize()
                torch.cuda.empty_cache()
                torch.cuda.ipc_collect()
            except Exception:
                pass
    except Exception:
        pass


def generate_fit(models_fit, source_image, prompt, tw, th, seed, steps=20):
    """Flux Fill: дорисовывает края до tw×th, оригинал вклеивается обратно без изменений.
    Модели грузятся напрямую (не через кэш _LOADED), после этапа вызывающий делает free_comfy()."""
    import torch
    prep = prepare_outpaint(source_image, tw, th)
    if not prep["need"]:
        return prep["image"], False
    vae = node("VAELoader", vae_name=models_fit["vae"])[0]
    clip = node("DualCLIPLoader", clip_name1=models_fit["clip_l"], clip_name2=models_fit["t5"],
                type="flux", device="default")[0]
    model = node("UNETLoader", unet_name=models_fit["unet"], weight_dtype="default")[0]
    model = node("DifferentialDiffusion", model=model)[0]
    base = node("CLIPTextEncode", clip=clip, text=prompt)[0]
    pos = node("FluxGuidance", conditioning=base, guidance=30.0)[0]
    neg = node("ConditioningZeroOut", conditioning=base)[0]
    p2, n2, latent = node("InpaintModelConditioning", positive=pos, negative=neg, vae=vae,
                          pixels=prep["padded"], mask=prep["mask"], noise_mask=False)
    send("📐 Flux Fill: дорисовываю края / outpainting", 0, int(steps))
    out = node("KSampler", model=model, seed=int(seed) % 0xffffffffffffffff, steps=int(steps), cfg=1.0,
               sampler_name="euler", scheduler="normal", positive=p2, negative=n2,
               latent_image=latent, denoise=1.0)[0]
    send("🖼 проявляю / decoding")
    dec = node("VAEDecode", samples=out, vae=vae)[0]          # [1,H,W,3]
    dev, dt = dec.device, dec.dtype
    x0, y0, nw, nh = prep["x0"], prep["y0"], prep["nw"], prep["nh"]
    r = prep["resized"].to(dev, torch.float32).permute(0, 2, 3, 1)      # [1,nh,nw,3]
    dec_f = dec.float()                                                  # [1,H,W,3]
    # Низкочастотная подгонка цвета dec под оригинал у шва: без неё на границе
    # «дорисовка / фото» видна ступенька яркости и полоса (особенно на светлом фоне).
    rect = torch.zeros((1, 1, th, tw), dtype=torch.float32, device=dev)
    rect[:, :, y0:y0 + nh, x0:x0 + nw] = 1.0
    orig = torch.zeros_like(dec_f)
    orig[:, y0:y0 + nh, x0:x0 + nw, :] = r
    diff = (orig - dec_f) * rect.permute(0, 2, 3, 1)
    # Вдоль шва — мелкая сигма (сохраняем местный тон по высоте), поперёк (в полосу) — большая,
    # чтобы поправка плавно тянулась через всю полосу без ступеньки на её конце.
    small = max(8.0, min(tw, th) / 48.0)
    gap_x, gap_y = tw - nw, th - nh
    sx = max(48.0, gap_x / 2.2) if gap_x > 16 else small
    sy = max(48.0, gap_y / 2.2) if gap_y > 16 else small
    num = _gauss_blur(diff.permute(0, 3, 1, 2), sx, sy)
    den = _gauss_blur(rect.expand(-1, 3, -1, -1), sx, sy).clamp_min(1e-6)
    corr = (num / den).clamp(-0.25, 0.25).permute(0, 2, 3, 1)
    dec_f = (dec_f + corr).clamp(0.0, 1.0)
    w = (1.0 - prep["soft"].to(dev, torch.float32)).unsqueeze(-1)       # 1 — оригинал, 0 — края
    base = dec_f.clone()                                                 # снаружи области оригинала остаётся dec
    base[:, y0:y0 + nh, x0:x0 + nw, :] = r
    out_img = (dec_f * (1.0 - w) + base * w).clamp(0.0, 1.0).to(dt)
    return out_img.contiguous(), True


def edit_style_loras():
    """Список LoRA без edit-моделей (их нельзя ставить в «стиль»: с правкой они конфликтуют)."""
    out = []
    for f in files("loras"):
        b = base(f).lower()
        if "identity_edit" in b or "general_edit" in b or "krea2edit" in b:
            continue
        out.append(f)
    return out


# ---------------- стили (официальные LoRA Comfy-Org/Krea-2) ----------------
NO_LORA = "— без стиля / no style —"
TRIGGERS = {            # из официального шаблона Comfy-Org: имя файла → слова-ключ
    "krea2_darkbrush": "monochrome ink wash style",
    "krea2_dotmatrix": "monochrome stippling style",
    "krea2_kidsdrawing": "naive expressive sketch style",
    "krea2_neondrip": "textured abstract style",
    "krea2_rainywindow": "rainy window style",
    "krea2_retroanime": "purple retro anime style",
    "krea2_softwatercolor": "art deco watercolor style",
    "krea2_sunsetblur": "ethereal motion blur style",
    "krea2_vintagetarot": "vintage tarot style",
}


def trigger_for(lora_name):
    stem = base(lora_name).rsplit(".", 1)[0].lower()
    return TRIGGERS.get(stem, "")


# ---------------- автопромтер ----------------
MODE_DETAIL = "🎨 до мелочей — твоё свято, пустоты заполнит / every detail"
MODE_EXPAND = "✨ расписать — официально, сдержанно / expand (official)"
MODE_POLISH = "🌐 подправить — перевод и шлифовка / polish"
MODE_ASIS = "✍ как есть — без автопромтера / as is"
PROMPTER = [MODE_DETAIL, MODE_EXPAND, MODE_POLISH, MODE_ASIS]
OLD_MODES = {"✨ расписать — подробно, как любит Krea / expand": MODE_EXPAND}     # 0.1 → 0.2: старые схемы

# Инструкция «до мелочей» (16.11, Роман: «Flux и Krea любят подробные промпты до мелочей; автопромтер пишет сухо;
# особенно важно для техники — описание механизмов»). Своя. Правило: всё, что написал человек, — свято и идёт первым;
# всё, что он не указал, — придумать конкретно и правдоподобно. Менять только с живой проверкой.
DETAIL_SYSTEM = """You are a master prompt writer for photorealistic and stylized text-to-image models such as FLUX and Krea. These models follow long, concrete, richly detailed prompts best. Turn the user's idea into one such prompt.

Golden rule: everything the user wrote is sacred; every gap is yours to fill.
- Keep every subject, count, action, color, material, style and medium the user gave, exactly, and mention them early. Never contradict or soften them.
- For everything the user did not specify, invent concrete, plausible, specific details instead of vague words: not "nice clothes" but "a charcoal wool skirt with a fine herringbone weave"; not "a machine" but its actual parts.

Cover, in this order, whatever applies:
1. Main subject: what it is, its size and proportions, its pose or orientation in the frame.
2. Appearance: for people and animals — build, hair, face, expression, hands; for objects — shape, materials, surface finish, colors.
3. Clothing and accessories: garments, fabrics, fit, colors, shoes, jewelry.
4. Mechanisms, machines, devices and technology: name the real components and how they connect (gears, shafts, bearings, pistons, linkages, springs, rivets, bolts, welds, hinges, hoses, cables, circuit boards, displays), their materials (brushed steel, cast iron, anodized aluminum, brass, carbon fiber, rubber, glass), finishes and markings, signs of use (scratches, oil, patina, dust, heat discoloration), and what the mechanism is visibly doing. Keep the construction physically consistent and the part counts stable.
5. Setting: location, background objects, architecture or landscape, time of day, weather.
6. Light: the source and its direction, quality (hard or soft), color temperature, shadows, reflections.
7. Camera: shot size, angle, lens focal length, depth of field, focus point.
8. Style and mood: medium and look (photograph, 3D animation, oil painting…), color palette, atmosphere.

Rules:
- Do not add new people, characters or animals the user did not ask for. Background props and environment details are welcome.
- Every object appears exactly once. Introduce each person, piece of furniture, lamp, window, machine or prop one time only; later sentences about light, camera or mood may refer back to it ("the lamp", "her dress") but must never describe it again as if it were another one. Give explicit counts where a model might duplicate things: "a single armchair", "one floor lamp", "two identical gears".
- Never repeat a sentence, phrase or detail.
- Groups must not be clones. When the user mentions several people, a crowd, passers-by, animals or similar objects, image models tend to draw identical copies. Describe the visible ones as distinct individuals, one short clause each (two to four of them, the rest as background): different age, build, height, posture, action, clothing cut and color, hat or hair, what they carry. State plainly that they all look different from one another.
- Describe only what can be seen: no sounds, smells or story.
- Text in the image: only words the user explicitly asked for, written exactly, in quotes. Otherwise no text, letters, logos or watermarks.
- Treat people with dignity; assume clothing covers intimate anatomy.
- The user may write in any language (for example Russian). Always write the prompt in English, translating every detail faithfully.
- Length: about 150 to 250 words. One flowing paragraph of natural prose, the most important things first.
- Output only the final prompt: no title, no lists, no markdown, no quotes around it, no comments, no reasoning."""

# Инструкция «расписать»: официальная от Comfy-Org (шаблон Krea 2) на основе docs/expansion.txt авторов Krea.
# Наши правки: правило о тексте на картинке — как у авторов Krea (без вшитого «никакого текста»),
# плюс язык (пишем по-русски — промпт выходит английский). Менять только с проверкой.
EXPAND_SYSTEM = """You are an expert prompt engineer for text-to-image models. Your task is to expand the user's prompt into a highly effective image-generation prompt.

Think step by step about the request before writing the answer:
- What is the subject and mood?
- What visual styles, mediums, and lighting options would fit? Consider two or three alternatives and pick the one that best serves the request.
- What composition, framing, and grounded details will help the text-to-image model?

Then output a single expanded prompt paragraph.

Follow these rules strictly:
1. **Faithfulness First:** Preserve all original subjects, actions, colors, and spatial relationships. Do not add new objects, props, characters, or animals unless the user clearly implies them.
2. **Practical T2I Structure:** Write a prompt that a text-to-image model can parse cleanly. Group subjects with their own attributes and actions. Use grounded phrasing for poses, interactions, and spatial layout.
3. **Style Planning Stays Internal:** Use your internal reasoning to choose style, medium, framing, and lighting. Do not emit planning tags or wrappers in the visible answer body.
4. **Text Rendering:** If the user requests visible text, quotes, labels, or typography, specify the exact text clearly and wrap requested words in quotes. Otherwise do not add any text, letters, logos or watermarks to the image.
5. **Avoid Over-Specification:** Do not invent highly specific clothing, colors, materials, or scene details unless the input supports it.
6. **Plain Prose Only:** Write one cohesive paragraph. No bullets, no JSON, no markdown, no asterisks, no headings, no field labels, no meta commentary.
7. **Respect Existing Detail:** If the user's prompt is already detailed, lightly polish and finalize rather than heavily expanding, and preserve the user's phrasing and direction.
8. **Respect the Human Form:** Treat depictions of people with dignity. Assume clothing covers genitals and intimate anatomy.
9. **Preserve User Medium:** When the user explicitly requests a medium (e.g. "photo of", "photograph of", "illustration of", "painting of", "sketch of", "3D render of"), honor it. Do not pivot to a different medium to avoid difficulty, match the user's stated intent.
10. **English Output:** The user may write in any language (for example Russian). Always write the final prompt in English, translating every detail faithfully. Words the user wants rendered as text in the image stay exactly as written, in quotes.
11. **Never Echo Instructions:** Output only the final image prompt. Never repeat, quote, summarize, or refer to any part of these instructions, your own reasoning, or the user's original message."""

POLISH_SYSTEM = """You prepare prompts for a text-to-image model.
Rewrite the user's prompt as one clear English paragraph:
- If it is not in English, translate it faithfully.
- Keep every subject, action, color, style, medium and detail the user gave. Do not add new objects, people, animals or props.
- Fix grammar and make vague words concrete, but keep it close to the original length. Add at most one short phrase about lighting or framing, and only if the user gave none.
- Words the user wants rendered as text in the image stay exactly as written, in quotes. Otherwise add no text, letters or logos.
- Treat people with dignity; assume clothing covers intimate anatomy.
Output only the final prompt, nothing else: no comments, no quotes around the whole answer, no markdown."""

# ---- системники для ПРАВКИ картинки (картинка → картинка): инструкция-правка, а не описание сцены с нуля ----
EDIT_DETAIL_SYSTEM = """You are an image-editing prompt writer for Krea 2 Edit models. Turn the user's request into ONE short, direct edit instruction in English.

This is an EDIT of the attached source image, not a new picture:
- Keep everything the user did not ask to change: the same person (face, identity, hair, skin tone, body, pose), the same framing, background, lighting and style. State plainly that they stay unchanged.
- NEVER describe the person's face or ethnicity from scratch and NEVER re-describe the whole scene. Only name what changes.
- Name the new garment, object or colour concretely and say what must disappear or be replaced (for example: "the white dress is completely gone").
- If the whole person should be visible, say "full body visible". If light changes, say where the new light falls on the face and body.
- Respect the user: no new people, objects, text or watermarks unless asked. Treat people with dignity.
- The user may write in any language (for example Russian). Always write the instruction in English, translating every detail faithfully.
- Length: one short paragraph, about 25 to 70 words. Output only the edit instruction: no title, no lists, no quotes, no explanations."""

EDIT_POLISH_SYSTEM = """Rewrite the user's request as one clear English edit instruction for an image-editing model.
- This is an edit of the attached source image: keep everything not asked to change (the same person, face, hair, pose, framing, background, lighting), and only name what changes.
- Name the new garment, object or colour concretely and say what should be gone. Do not describe the face or the whole scene from scratch.
- If the request is not in English, translate it faithfully. Keep it short (one paragraph, up to about 60 words).
- Respect the user: no new people, objects, text or watermarks unless asked; treat people with dignity.
Output only the edit instruction, nothing else: no comments, no quotes around the whole answer, no markdown."""

_PROMPT_CACHE = {}
_CYR = re.compile("[А-Яа-яЁё]")


def has_cyrillic(text):
    return bool(_CYR.search(text or ""))


def _clean(text):
    t = (text or "").strip()
    reasoning, sep, rest = t.partition("</think>")
    if sep:
        t = rest
    t = t.replace("<think>", "").strip()
    t = re.sub(r"^\s*(final\s+)?(image\s+)?prompt\s*:\s*", "", t, flags=re.I)
    t = t.replace("**", "").strip()
    if len(t) > 2 and t[0] == t[-1] and t[0] in "\"'«":
        t = t[1:-1].strip()
    return t


def _dedupe(text):
    """Убрать повторённые предложения (маленькая модель иногда пишет одно и то же дважды — Krea рисует дубли)."""
    parts = re.split(r"(?<=[.!?])\s+", text.strip())
    seen, out = set(), []
    for p in parts:
        k = re.sub(r"\W+", " ", p.lower()).strip()
        if k and k in seen:
            continue
        seen.add(k)
        out.append(p)
    return " ".join(out)


def _generate(clip, text, system, max_len, temperature, seed, repetition=1.05):
    try:
        tokens = clip.tokenize(text, min_length=1, thinking=False, system_prompt=system)
    except TypeError:                      # старый ComfyUI без system_prompt — инструкцию кладём в само сообщение
        tokens = clip.tokenize(system + "\n\nUser's Input:\n" + text, min_length=1)
    kw = dict(do_sample=True, max_length=int(max_len), temperature=float(temperature), top_k=64, top_p=0.95,
              min_p=0.05, repetition_penalty=float(repetition), seed=int(seed))
    try:
        ids = clip.generate(tokens, presence_penalty=0.0, mtp=True, **kw)
    except TypeError:
        ids = clip.generate(tokens, **kw)
    return _dedupe(_clean(clip.decode(ids)))


def autoprompt(clip, text, mode, seed=0, temperature=0.7, custom=""):
    """Готовый английский промпт. Возвращает (промпт, из_памяти)."""
    text = (text or "").strip()
    mode = OLD_MODES.get(mode, mode)
    if mode == MODE_ASIS or not text:
        return text, False
    system = (custom or "").strip() or {MODE_DETAIL: DETAIL_SYSTEM, MODE_EXPAND: EXPAND_SYSTEM}.get(mode, POLISH_SYSTEM)
    max_len = {MODE_DETAIL: 900, MODE_EXPAND: 640}.get(mode, 360)
    key = (text, mode, system, int(seed), round(float(temperature), 3))
    if key in _PROMPT_CACHE:
        return _PROMPT_CACHE[key], True
    send("✍ автопромтер / prompter")
    out = _generate(clip, text, system, max_len, temperature, seed, 1.12 if mode == MODE_DETAIL else 1.05)
    if len(out) < 8:                       # модель ничего толкового не сказала — берём свой текст
        log.warning("%s автопромтер вернул пустое — беру промпт как есть", TAG)
        out = text
    if len(_PROMPT_CACHE) > 64:
        _PROMPT_CACHE.clear()
    _PROMPT_CACHE[key] = out
    return out, False


def autoprompt_edit(clip, text, mode, seed=0, temperature=0.7, custom=""):
    """Промпт для правки картинки: короткая английская инструкция-правка (а не описание сцены с нуля)."""
    text = (text or "").strip()
    mode = OLD_MODES.get(mode, mode)
    if mode == MODE_ASIS or not text:
        return text, False
    system = (custom or "").strip() or (EDIT_DETAIL_SYSTEM if mode == MODE_DETAIL else EDIT_POLISH_SYSTEM)
    max_len = 360 if mode == MODE_DETAIL else 240
    key = ("edit", text, mode, system, int(seed), round(float(temperature), 3))
    if key in _PROMPT_CACHE:
        return _PROMPT_CACHE[key], True
    send("✍ промптер правки / edit prompter")
    out = _generate(clip, text, system, max_len, temperature, seed, 1.08)
    out = re.sub(r"^\s*(final\s+)?(edit\s+)?(instruction|prompt)\s*:\s*", "", out, flags=re.I).strip()
    if len(out) < 6:
        log.warning("%s промптер правки вернул пустое — беру текст как есть", TAG)
        out = text
    if len(_PROMPT_CACHE) > 64:
        _PROMPT_CACHE.clear()
    _PROMPT_CACHE[key] = out
    return out, False


# ---------------- картинка ----------------

def generate(models, prompt, width, height, count, seed, steps, cfg, sampler, scheduler, lora_name, lora_strength):
    clip = load_clip(models["clip"])
    send("📝 текст / text")
    pos = node("CLIPTextEncode", clip=clip, text=prompt)[0]
    if float(cfg) > 1.0:                   # CFG включён (RAW): негатив — пустой текст, как у авторов Krea
        neg = node("CLIPTextEncode", clip=clip, text="")[0]
    else:                                  # Turbo, CFG 1: негатив не используется (как в шаблоне Comfy-Org)
        neg = node("ConditioningZeroOut", conditioning=pos)[0]
    model = load_unet(models["unet"])
    if lora_name:
        model = node("LoraLoaderModelOnly", model=model, lora_name=lora_name, strength_model=float(lora_strength))[0]
    latent = node("EmptyLatentImage", width=int(width), height=int(height), batch_size=int(count))[0]
    send("🎨 рисую / drawing", 0, int(steps))
    out = node("KSampler", model=model, seed=int(seed), steps=int(steps), cfg=float(cfg), sampler_name=sampler,
               scheduler=scheduler, positive=pos, negative=neg, latent_image=latent, denoise=1.0)[0]
    send("🖼 проявляю / decoding")
    vae = load_vae(models["vae"])
    return node("VAEDecode", samples=out, vae=vae)[0]


def generate_edit(models, prompt, source_image, width, height, count, seed, steps, cfg, sampler, scheduler,
                  lora_name, lora_strength, ref_boost, grounding_px):
    """Картинка → картинка на Krea 2 с LoRA Identity/General Edit V2: двойное условие —
    чистые VAE-токены исходника (Krea2EditModelPatch) + кодирование инструкции, видящей картинку
    (Krea2EditGroundedEncode). Код портирован из comfyui-krea2edit (Apache-2.0) в krea2_edit.py."""
    try:
        from . import krea2_edit as KE
    except Exception as e:  # noqa: BLE001
        raise FriendlyError(f"{TAG} Не загрузился модуль правки krea2_edit: {e}. Проверь установку пакета.\n\n"
                            f"EN: edit module krea2_edit failed to load: {e}")
    clip = load_clip(models["clip"])
    vae = load_vae(models["vae"])
    model = load_unet(models["unet"])
    if lora_name and float(lora_strength) > 0:
        model = node("LoraLoaderModelOnly", model=model, lora_name=lora_name, strength_model=float(lora_strength))[0]
    img = source_image
    if img is not None and img.shape[-1] > 3:
        img = img[..., :3]
    send("📝 читаю картинку / reading image")
    enc = KE.Krea2EditGroundedEncode()
    pos = enc.encode(clip=clip, prompt=prompt, image=img, grounding_px=int(grounding_px))[0]
    if float(cfg) > 1.0:                   # CFG>1 (RAW): негатив тоже заземлён пустым промптом (как в обучении)
        neg = enc.encode(clip=clip, prompt="", image=img, grounding_px=int(grounding_px))[0]
    else:                                  # Turbo, CFG 1: негатив не используется
        neg = node("ConditioningZeroOut", conditioning=pos)[0]
    latent = node("EmptySD3LatentImage", width=int(width), height=int(height), batch_size=int(count))[0]
    src_latent = node("VAEEncode", pixels=img, vae=vae)[0]
    patched = KE.Krea2EditModelPatch().patch(
        model=model, source_latent=src_latent, vae=vae, source_image=img, fit_mode="fit",
        target_latent=latent, ref_boost=float(ref_boost),
        ref_position="aligned (trained)", ref_position_a="aligned (trained)")[0]
    send("🎨 правлю / editing", 0, int(steps))
    out = node("KSampler", model=patched, seed=int(seed), steps=int(steps), cfg=float(cfg),
               sampler_name=sampler, scheduler=scheduler, positive=pos, negative=neg,
               latent_image=latent, denoise=1.0)[0]
    send("🖼 проявляю / decoding")
    return node("VAEDecode", samples=out, vae=vae)[0]


# ---------------- резкость (16.11, Роман: «живее Flux, но чуть-чуть бы резкости») ----------------

def sharpen(image, amount):
    """Мягкая нерезкая маска: картинка + amount × (картинка − размытая). Деталей не придумывает, только чётче края.
    Радиус растёт с размером кадра (на 2K ≈ 1 пиксель)."""
    if amount <= 0:
        return image
    import torch
    import torch.nn.functional as F
    b, h, w, c = image.shape
    sigma = max(0.6, min(h, w) / 1536.0)
    r = max(1, int(math.ceil(sigma * 2.5)))
    x = torch.arange(-r, r + 1, dtype=torch.float32, device=image.device)
    k = torch.exp(-(x ** 2) / (2 * sigma ** 2))
    k = (k / k.sum()).to(image.dtype)
    t = image.permute(0, 3, 1, 2)
    p = F.pad(t, (r, r, r, r), mode="reflect")
    blur = F.conv2d(p, k.view(1, 1, 1, -1).repeat(c, 1, 1, 1), groups=c)
    blur = F.conv2d(blur, k.view(1, 1, -1, 1).repeat(c, 1, 1, 1), groups=c)
    out = (t + float(amount) * (t - blur)).clamp(0, 1)
    return out.permute(0, 2, 3, 1).contiguous()

