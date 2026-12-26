# -*- coding: utf-8 -*-
"""Маленькое API для интерфейса ноды: статус установки, «установить всё», запуск/остановка сервера."""
from aiohttp import web
from server import PromptServer

from . import installer
from .node import _find_base_class

_routes = PromptServer.instance.routes


async def _json(request):
    try:
        return await request.json()
    except Exception:
        return {}


@_routes.get("/neron_ap/status")
async def neron_ap_status(request):
    q = request.rel_url.query
    return web.json_response(installer.status(q.get("model"), q.get("mmproj")))


@_routes.post("/neron_ap/install")
async def neron_ap_install(request):
    d = await _json(request)
    installer.start_install(d.get("model"), d.get("mmproj"))
    return web.json_response({"ok": True})


@_routes.post("/neron_ap/server")
async def neron_ap_server(request):
    d = await _json(request)
    action = "stop" if d.get("action") == "stop" else "start"
    try:
        base = _find_base_class()
    except Exception as e:
        return web.json_response({"ok": False, "error": str(e)})
    installer.server_action(action, base, d.get("model"), d.get("mmproj"),
                            d.get("n_ctx", 20480), d.get("n_gpu_layers", -1))
    return web.json_response({"ok": True})
