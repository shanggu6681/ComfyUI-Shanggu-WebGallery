# -*- coding: utf-8 -*-
"""Маленькое API для интерфейса нод H3: состояние файлов моделей и запуск докачки."""
from aiohttp import web
from server import PromptServer

from . import installer, pipeline

_routes = PromptServer.instance.routes

ROLES = ("unet", "clip", "vae_video", "vae_audio", "turbo_lora")
KINDS = {"unet": "diffusion_models", "clip": "text_encoders", "vae_video": "vae",
         "vae_audio": "vae", "turbo_lora": "loras"}


def _defaults():
    return {"unet": pipeline.UNET_NAME, "clip": pipeline.CLIP_NAME, "vae_video": pipeline.VAE_VIDEO_NAME,
            "vae_audio": pipeline.VAE_AUDIO_NAME, "turbo_lora": pipeline.TURBO_LORA_NAME}


def _names(src):
    out = _defaults()
    for r in ROLES:
        v = (src or {}).get(r)
        if v and v != "__not_found__":
            out[r] = str(v)
    return out


@_routes.get("/neron_h3/status")
async def neron_h3_status(request):
    names = _names(dict(request.rel_url.query))
    files = {r: installer.info(names[r], KINDS[r]) for r in ROLES}
    return web.json_response({"files": files, "install": installer.snapshot(), "defaults": _defaults()})


@_routes.post("/neron_h3/install")
async def neron_h3_install(request):
    try:
        data = await request.json()
    except Exception:  # noqa: BLE001
        data = {}
    names = _names(data)
    started = installer.start_install(list(names.values()))
    return web.json_response({"ok": True, "started": bool(started)})
