# -*- coding: utf-8 -*-
"""站点专用适配器：给「HTML 只是壳、图片全靠 JS 调接口」的 SPA 图库用。

同时支持两个站点，按网址 host 自动分发：

* aitag.win —— 首页 HTML 里只有一张 og:image，真正的瀑布流来自
  /api/ai_works_search，每行的图片地址要在 /api/work/{id} 里才能拿到。
  一个作品 = 多张内容不同的图；检索页只给一张封面，点开才展开同系列。
* prompthero.com —— 用 /api/trpc/prompt.search 接口翻页，一个作品的
  多个尺寸变体共用同一张图；检索页只给缩略图，点开才展开各尺寸。

模块刻意只依赖 sg_scraper，不 import ComfyUI，方便单独跑测试。
"""
from __future__ import annotations

import asyncio
import datetime
import json
import re
import time
import urllib.parse
from typing import Any

import aiohttp

import sg_scraper as sg


# --------------------------------------------------------------------------- #
# 共享：作品 -> 同系列图片缓存（有上限 FIFO，缓存丢了也能按 id 现场重取）
# --------------------------------------------------------------------------- #
_GROUP_CACHE: dict[str, list[dict]] = {}
_GROUP_ORDER: list[str] = []
_GROUP_CACHE_MAX = 4000


def _remember_group(wid: str, children: list[dict]) -> None:
    if not wid or not children:
        return
    if wid not in _GROUP_CACHE:
        _GROUP_ORDER.append(wid)
    _GROUP_CACHE[wid] = children
    while len(_GROUP_ORDER) > _GROUP_CACHE_MAX:
        old = _GROUP_ORDER.pop(0)
        _GROUP_CACHE.pop(old, None)


def cached_group(wid: str) -> list[dict]:
    return _GROUP_CACHE.get(str(wid or "").strip(), [])


# =========================================================================== #
# aitag.win
# =========================================================================== #
AITAG_HOSTS = ("aitag.win", "www.aitag.win")
AITAG_ASSET_FALLBACK = "https://ai-img.10118899.xyz/"
AITAG_REFERER = "https://aitag.win/"
PIXIV_REFERER = "https://www.pixiv.net/"

_ASSET_CACHE: dict[str, Any] = {"url": "", "ts": 0.0}

# aitag.win 的真实榜单路径（已从站点前端 app.js 逆向确认）：
#   新作品 -> /api/ai_works_search
#   月榜   -> /api/rank/monthly[/real]、/api/rank/monthly?period=YYYY-MM
# 站点没有周榜/日榜/年榜接口（实测 404），所以下拉里只提供月榜的几种口径。
AITAG_RANKS = {
    "newest":     ("新作品", "search"),
    "month":      ("本月榜", "monthly"),
    "month_real": ("当月实时榜", "monthly_real"),
    "month_prev": ("上月榜", "monthly_prev"),
    "month_old":  ("往期榜", "monthly_old"),
}


def _aitag_host(url: str) -> bool:
    try:
        host = urllib.parse.urlsplit(url).netloc.lower().split(":")[0]
        return host in AITAG_HOSTS
    except Exception:
        return False


def _prev_month() -> str:
    """返回上个月的 YYYY-MM，用于「上月榜」固定榜单。"""
    today = datetime.date.today()
    first = today.replace(day=1)
    prev = first - datetime.timedelta(days=1)
    return prev.strftime("%Y-%m")


def _aitag_rank_target(rank: str) -> tuple[str, dict]:
    key = str(rank or "newest").strip().lower()
    kind = AITAG_RANKS.get(key, AITAG_RANKS["newest"])[1]
    if kind == "monthly":
        return "/api/rank/monthly", {"period": "current"}
    if kind == "monthly_real":
        return "/api/rank/monthly/real", {}
    if kind == "monthly_prev":
        return "/api/rank/monthly", {"period": _prev_month()}
    if kind == "monthly_old":
        return "/api/rank/monthly/fixed", {"month": "older"}
    return "/api/ai_works_search", {}


def _aitag_rewrite(url: str, r18: bool, rank: str) -> tuple[str, bool]:
    """网页地址 -> 同站 JSON 接口；r18 始终生效于该站。"""
    try:
        p = urllib.parse.urlsplit(url)
        host = (p.netloc or "").lower().split(":")[0]
        path = (p.path or "").rstrip("/")
    except Exception:
        return url, False
    if host not in AITAG_HOSTS:
        return url, False
    show = "1" if r18 else "0"
    q = dict(urllib.parse.parse_qsl(p.query, keep_blank_values=True))
    origin = f"{p.scheme or 'https'}://{p.netloc}"

    m = re.fullmatch(r"/i/(\d+)", path)
    if m:
        return f"{origin}/api/work/{m.group(1)}", True

    if path.startswith("/api/"):
        if ("ai_works_search" in path or "/rank/" in path or "sensitive" in path):
            want_path, want_extra = _aitag_rank_target(rank)
            if want_path and path != want_path:
                merged = dict(q)
                for k in ("period", "month", "time_range"):
                    merged.pop(k, None)
                merged.update(want_extra)
                merged["show_r18"] = show
                merged.setdefault("page", "1")
                merged.setdefault("page_size", "60")
                merged.setdefault("sort", "new")
                return f"{origin}{want_path}?" + urllib.parse.urlencode(merged), False
            fixed = sg.bump_query_param(url, "show_r18", show)
            return fixed or url, False
        return url, False

    api_path, extra = _aitag_rank_target(rank)
    params = {
        "page": q.get("page") or "1",
        "page_size": q.get("page_size") or "60",
        "sort": q.get("sort") or "new",
        "time_range": q.get("time_range") or "all",
        "show_r18": show,
    }
    params.update(extra)
    for k in ("q", "prompt", "tag", "tags", "sensitive_policy"):
        if q.get(k):
            params[k] = q[k]
    return f"{origin}{api_path}?" + urllib.parse.urlencode(params), True


def _aitag_match(url: str) -> bool:
    """这个响应要不要交给 aitag 适配器解析。"""
    try:
        p = urllib.parse.urlsplit(url)
        host = (p.netloc or "").lower().split(":")[0]
        return host in AITAG_HOSTS and p.path.startswith("/api/")
    except Exception:
        return False


def _origin(url: str) -> str:
    p = urllib.parse.urlsplit(url)
    return f"{p.scheme or 'https'}://{p.netloc}"


def _page_index(file_name: str) -> int:
    m = re.search(r"_p(\d+)$", file_name)
    return int(m.group(1)) if m else 0


def _image_url(asset: str, img: dict) -> str:
    """复刻站点 JS 的 buildImageUrl()。"""
    t = str(img.get("image_type") or "").strip()
    a = str(img.get("author_id") or "").strip()
    f = str(img.get("file_name") or "").strip()
    if t and a and f:
        return f"{asset}{t}/{a}/{f}.webp"
    p = str(img.get("image_path") or "")
    if p:
        p = re.sub(r"^/?(?:www/)?pixiv_ai_tag/", "", p)
        p = re.sub(r"\.png$", ".webp", p, flags=re.I).lstrip("/")
        return asset + p
    return ""


def _aitag_entry(url: str, work: dict, referer: str, prompt: str = "") -> dict:
    return {
        "url": url, "thumb": url, "prompt": prompt,
        "title": str(work.get("title") or ""),
        "width": None, "height": None, "nsfw": False,
        "id": str(work.get("id") or ""), "referer": referer,
    }


def _prompt_of(work: dict) -> str:
    """这个站主打「咒语」，把标题/说明/标签拼起来给 info_json 用。"""
    parts = [str(work.get(k) or "").strip() for k in ("title", "caption")]
    tags = work.get("tags")
    if isinstance(tags, str):
        try:
            parsed = json.loads(tags)
            if isinstance(parsed, list):
                tags = " ".join(str(t) for t in parsed)
        except Exception:
            pass
    if isinstance(tags, str):
        parts.append(tags.strip())
    return "\n".join(p for p in parts if p)[:2000]


def _fallback_urls(work: dict) -> list[str]:
    raw = work.get("original_urls")
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except Exception:
            raw = []
    if not isinstance(raw, list):
        return []
    return [u for u in raw if isinstance(u, str) and sg.is_image_url(u, None)]


async def _asset_base(origin: str, settings: dict) -> str:
    """CDN 域名从 /api/config 读，站点换了 CDN 也不会写死失效。"""
    now = time.time()
    if _ASSET_CACHE["url"] and now - _ASSET_CACHE["ts"] < 3600:
        return _ASSET_CACHE["url"]
    try:
        connector, proxy = sg._connector(settings)
        headers = sg.build_headers({**settings, "referer": origin + "/"},
                                   origin + "/api/config", json_mode=True)
        async with aiohttp.ClientSession(connector=connector, headers=headers) as sess:
            async with sess.get(origin + "/api/config", proxy=proxy,
                                timeout=aiohttp.ClientTimeout(total=8)) as resp:
                if resp.status == 200:
                    cfg = await resp.json(content_type=None)
                    base = str((cfg or {}).get("asset_base_url") or "").strip()
                    if base:
                        _ASSET_CACHE["url"] = base if base.endswith("/") else base + "/"
                        _ASSET_CACHE["ts"] = now
                        return _ASSET_CACHE["url"]
    except Exception:
        pass
    return AITAG_ASSET_FALLBACK


async def _aitag_details(origin: str, ids: list[str], settings: dict) -> dict[str, dict]:
    """并发取每行作品详情；复用一个 aiohttp 连接，60 条约 2~3 秒。"""
    if not ids:
        return {}
    headers = sg.build_headers({**settings, "referer": origin + "/"},
                               origin + "/api/work/1", json_mode=True)
    connector, proxy = sg._connector(settings)
    sem = asyncio.Semaphore(16)

    async def one(wid: str):
        async with sem:
            try:
                async with sess.get(f"{origin}/api/work/{wid}", proxy=proxy,
                                    timeout=aiohttp.ClientTimeout(total=10)) as resp:
                    if resp.status == 200:
                        return wid, await resp.json(content_type=None)
            except Exception:
                pass
            return wid, None

    async with aiohttp.ClientSession(connector=connector, headers=headers) as sess:
        results = await asyncio.gather(*[one(w) for w in ids])
    return {wid: d for wid, d in results if isinstance(d, dict)}


async def _parse_aitag(data: Any, url: str, settings: dict, limit: int):
    origin = _origin(url)
    asset = await _asset_base(origin, settings)

    if isinstance(data, dict) and isinstance(data.get("images"), list):
        work = data.get("work") if isinstance(data.get("work"), dict) else {}
        items = []
        for img in sorted(data["images"], key=lambda x: _page_index(str(x.get("file_name") or ""))):
            u = _image_url(asset, img) if isinstance(img, dict) else ""
            if u:
                items.append(_aitag_entry(u, work, AITAG_REFERER, _prompt_of(work)))
        return sg._finish(items, limit), None, "json"

    if not isinstance(data, dict) or not isinstance(data.get("items"), list):
        return None

    rows = [r for r in data["items"] if isinstance(r, dict)]
    ids = [str(r.get("id")) for r in rows if r.get("id")]
    details = await _aitag_details(origin, ids, settings)

    items: list[dict] = []
    for row in rows:
        wid = str(row.get("id") or "")
        detail = details.get(wid)
        images = detail.get("images") if isinstance(detail, dict) else None
        prompt = _prompt_of(row)
        children: list[dict] = []
        if isinstance(images, list) and images:
            for img in sorted(images, key=lambda x: _page_index(str(x.get("file_name") or ""))):
                u = _image_url(asset, img) if isinstance(img, dict) else ""
                if u:
                    children.append(_aitag_entry(u, row, AITAG_REFERER, prompt))
        if not children:
            for u in _fallback_urls(row)[:1]:
                children.append(_aitag_entry(u, row, PIXIV_REFERER, prompt))
        if not children:
            continue

        _remember_group(wid, children)
        cover = dict(children[0])
        cover["group_id"] = wid
        cover["group_total"] = len(children)
        cover["group_title"] = str(row.get("title") or "")
        items.append(cover)
        if len(items) >= limit:
            break

    try:
        page = int(data.get("page") or 1)
        page_size = int(data.get("page_size") or 0)
        total = int(data.get("total") or 0)
    except (TypeError, ValueError):
        page, page_size, total = 1, 0, 0
    nxt = None
    if rows and page_size > 0 and total > page * page_size:
        nxt = sg.bump_query_param(url, "page", page + 1)

    return sg._finish(items, limit), nxt, "json"


async def _aitag_expand(work_id: str, settings: dict, origin: str = "") -> list[dict]:
    """按作品 id 返回该作品的全部图片（含封面），缓存丢失就现场取详情。"""
    wid = str(work_id or "").strip()
    if not wid.isdigit():
        return []
    cached = cached_group(wid)
    if cached:
        return cached

    try:
        p = urllib.parse.urlsplit(origin or "")
        base = f"{p.scheme}://{p.netloc}" if p.scheme and p.netloc else "https://aitag.win"
    except Exception:
        base = "https://aitag.win"
    asset = await _asset_base(base, settings)
    headers = sg.build_headers({**settings, "referer": base + "/"},
                               f"{base}/api/work/{wid}", json_mode=True)
    connector, proxy = sg._connector(settings)
    try:
        async with aiohttp.ClientSession(connector=connector, headers=headers) as sess:
            async with sess.get(f"{base}/api/work/{wid}", proxy=proxy,
                                timeout=aiohttp.ClientTimeout(total=12)) as resp:
                if resp.status != 200:
                    return []
                data = await resp.json(content_type=None)
    except Exception:
        return []
    if not isinstance(data, dict) or not isinstance(data.get("images"), list):
        return []

    work = data.get("work") if isinstance(data.get("work"), dict) else {}
    prompt = _prompt_of(work)
    children: list[dict] = []
    for img in sorted(data["images"],
                      key=lambda x: _page_index(str(x.get("file_name") or ""))):
        u = _image_url(asset, img) if isinstance(img, dict) else ""
        if u:
            children.append(_aitag_entry(u, work, AITAG_REFERER, prompt))
    if not children:
        for u in _fallback_urls(work)[:1]:
            children.append(_aitag_entry(u, work, PIXIV_REFERER, prompt))
    if children:
        _remember_group(wid, children)
    return children


# =========================================================================== #
# PromptHero
# =========================================================================== #
PH_HOSTS = ("prompthero.com", "www.prompthero.com")
PH_CDN = "https://img.prompthero.com"
PH_REFERER = "https://prompthero.com/"
PH_SEARCH_PATH = "/api/trpc/prompt.search"
PH_SORTS = {"newest", "favorites", "views"}


def ph_match(url: str) -> bool:
    try:
        host = urllib.parse.urlsplit(url).netloc.lower().split(":")[0]
        return host in PH_HOSTS
    except Exception:
        return False


def _api_url(origin: str, payload: dict) -> str:
    return origin + PH_SEARCH_PATH + "?" + urllib.parse.urlencode({
        "input": json.dumps({"json": payload}, ensure_ascii=False, separators=(",", ":")),
    })


def _topic_fields(payload: dict, topic: str) -> None:
    payload.pop("category", None)
    payload.pop("model", None)
    if topic.startswith("cat:"):
        payload["category"] = topic[4:]
    elif topic.startswith("model:"):
        payload["model"] = topic[6:]


def _ph_rewrite(url: str, r18: bool, rank: str, topic: str, content_filter: str) -> tuple[str, bool]:
    if not ph_match(url):
        return url, False
    p = urllib.parse.urlsplit(url)
    if p.path == PH_SEARCH_PATH:
        query = dict(urllib.parse.parse_qsl(p.query, keep_blank_values=True))
        try:
            payload = json.loads(query.get("input") or "")["json"]
            payload["page"] = max(1, int(payload.get("page") or 1))
            payload["pageSize"] = max(1, min(100, int(payload.get("pageSize") or 24)))
            if rank in PH_SORTS:
                payload["sort"] = rank
            _topic_fields(payload, topic)
            payload["nsfw"] = content_filter != "sfw"
            return _api_url(f"{p.scheme or 'https'}://{p.netloc}", payload), False
        except (ValueError, KeyError, TypeError):
            return url, False
    query = dict(urllib.parse.parse_qsl(p.query, keep_blank_values=True))
    sort = query.get("sort") or (rank if rank in PH_SORTS else "newest")
    selected_topic = topic
    if not selected_topic and query.get("category"):
        selected_topic = "cat:" + query["category"]
    elif not selected_topic and query.get("model"):
        selected_topic = "model:" + query["model"]
    payload = {
        "query": query.get("q") or query.get("query") or "",
        "page": 1,
        "pageSize": 24,
        "sort": sort,
        "nsfw": content_filter != "sfw",
    }
    _topic_fields(payload, selected_topic)
    return _api_url(f"{p.scheme or 'https'}://{p.netloc}", payload), True


def _ph_entry(url: str, prompt_id: str, group_id: str, prompt: str,
              total: int, title: str, nsfw: bool = False) -> dict:
    return {
        "url": url, "thumb": url, "prompt": prompt,
        "title": f"PromptHero · {title}", "nsfw": nsfw, "id": prompt_id,
        "referer": PH_REFERER, "group_id": group_id, "group_total": total,
        "group_title": prompt[:80] or "PromptHero",
    }


def _asset_items(row: dict) -> list[dict]:
    prompt = row.get("prompt") if isinstance(row.get("prompt"), dict) else {}
    asset = row.get("asset") if isinstance(row.get("asset"), dict) else {}
    if not asset or asset.get("mediaType") not in (None, "image"):
        return []
    nsfw = bool(prompt.get("isNsfw"))
    prompt_id = str(prompt.get("id") or asset.get("recordId") or "")
    group_id = str(asset.get("storageKey") or "")
    if not group_id:
        match = re.fullmatch(re.escape(PH_CDN) + r"/([a-z0-9]+)/[a-z0-9]+\.webp",
                             str(asset.get("url") or ""), re.I)
        if match:
            group_id = match.group(1)
    copies = asset.get("displayCopies")
    copies = copies if isinstance(copies, list) else []
    by_name = {str(x.get("name")): str(x.get("url") or "")
               for x in copies if isinstance(x, dict) and x.get("url")}
    # 该站的 displayCopies 是同一张图的 1920/1080/640/square 四种尺寸，
    # 内容完全一样。用户要求「每个作品只显示 1 张」：只挑 640 缩略图，
    # 且不写 group_id / group_total，前端就不会再显示可展开的同系列。
    cover = by_name.get("640") or by_name.get("square") or by_name.get("1080")
    if not cover:
        cover = str(asset.get("url") or "")
    if not cover:
        return []
    prompt_text = str(prompt.get("prompt") or "")[:400]
    return [_ph_entry(cover, prompt_id, "", prompt_text, 1, "封面", nsfw)]


def _parse_ph(text: str, url: str, settings: dict, limit: int):
    try:
        data = json.loads(text)
        data = data["result"]["data"]["json"]
    except (ValueError, KeyError, TypeError):
        return [], None, "json"
    rows = data.get("items") if isinstance(data, dict) else []
    items: list[dict] = []
    for row in rows or []:
        if not isinstance(row, dict):
            continue
        group = _asset_items(row)
        if not group:
            continue
        cover = next((x for x in group if "/640.webp" in x["url"]), group[0])
        _remember_group(cover["group_id"], group)
        items.append(cover)
        if len(items) >= limit:
            break
    pagination = data.get("pagination") if isinstance(data, dict) else {}
    nxt = None
    if rows and isinstance(pagination, dict) and pagination.get("hasNextPage"):
        p = urllib.parse.urlsplit(url)
        raw_input = dict(urllib.parse.parse_qsl(p.query)).get("input") or ""
        try:
            payload = json.loads(raw_input)["json"]
            payload["page"] = int(payload.get("page") or 1) + 1
            nxt = _api_url(f"{p.scheme}://{p.netloc}", payload)
        except (ValueError, KeyError, TypeError):
            pass
    return sg._finish(items, limit), nxt, "json"


def _ph_expand(work_id: str, settings: dict, origin: str = "") -> list[dict]:
    """PromptHero 不再展开：同图的尺寸变体对用户没用，每组只保留 640 一张。

    保留这个函数只是为了兼容旧工作流里残留的带 group_id 封面——点开时
    也只回一张 640，不会再把 4~5 张尺寸变体塞进网格。
    """
    group_id = str(work_id or "").strip()
    if not group_id:
        return []
    cached = cached_group(group_id)
    if cached:
        first = dict(cached[0])
        first["group_id"] = ""
        first["group_total"] = 1
        return [first]
    if re.fullmatch(r"[a-z0-9]{20,40}", group_id) and ph_match(origin):
        return [_ph_entry(f"{PH_CDN}/{group_id}/640.webp", "", "",
                          "", 1, "封面")]
    return []


# =========================================================================== #
# 统一分发入口（sg_server 只调用这四个）
# =========================================================================== #
def match(url: str) -> bool:
    return _aitag_match(url) or ph_match(url)


def rewrite_extra(
    url: str,
    r18: bool = False,
    rank: str = "newest",
    topic: str = "",
    content_filter: str = "sfw",
) -> tuple[str, bool]:
    if _aitag_host(url):
        return _aitag_rewrite(url, r18, rank)
    if ph_match(url):
        return _ph_rewrite(url, r18, rank, topic, content_filter)
    return url, False


async def parse(url: str, text: str, settings: dict, limit: int):
    if _aitag_match(url):
        try:
            data = json.loads(text.lstrip())
        except Exception:
            return None
        try:
            return await asyncio.wait_for(
                _parse_aitag(data, url, settings, limit), timeout=35
            )
        except asyncio.TimeoutError:
            raise ValueError("aitag 图片详情请求超时，请重试或缩小每页数量")
    if ph_match(url):
        return _parse_ph(text, url, settings, limit)
    return None


async def expand(work_id: str, settings: dict, origin: str = "") -> list[dict]:
    wid = str(work_id or "").strip()
    # 前端把「网址框里的整条地址」当 origin 传过来，据此判断是哪个站。
    if ph_match(origin):
        return _ph_expand(wid, settings, origin)
    if _aitag_host(origin) or wid.isdigit():
        return await _aitag_expand(wid, settings, origin)
    # origin 为空或被用户改过：按 id 形状兜底（PH 是 20~40 位小写字母数字）
    if re.fullmatch(r"[a-z0-9]{20,40}", wid):
        return _ph_expand(wid, settings, "https://prompthero.com/")
    return []
