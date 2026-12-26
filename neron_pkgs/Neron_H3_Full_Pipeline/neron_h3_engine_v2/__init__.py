import logging

from .nodes import NODE_CLASS_MAPPINGS, NODE_DISPLAY_NAME_MAPPINGS

try:
    from . import routes  # noqa: F401  (API докачки моделей для интерфейса нод)
except Exception as _error:  # noqa: BLE001 — без API ноды работают, просто без блока установки
    logging.getLogger("Neron.H3.EngineV2").warning("[H3 v2] API докачки не подключено: %s", _error)

WEB_DIRECTORY = "./web"

__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]
