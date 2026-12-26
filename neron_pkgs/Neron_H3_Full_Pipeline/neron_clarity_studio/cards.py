"""Frame cards: a setting changed on frame N applies from N to the end (until a later card changes it)."""
import json

KEYS = ("brightness", "saturation", "highlights", "skin", "sharpen", "contrast", "details", "edge")
NEUTRAL = {"brightness": 1.0, "saturation": 1.0, "highlights": 0.0, "skin": 0.0,
           "sharpen": 0.0, "contrast": 0.0, "details": 0.0, "edge": 0.0}
# the user's preferred look, set on the first card by default ("edge" = «огранка», contour sharpening)
DEFAULT_STATE = {"cards": [
    {"f": 0, "p": {"brightness": 1.1, "sharpen": 0.7, "contrast": 0.05, "details": 0.3, "edge": 0.4}},
]}


def parse_state(text):
    if not text or not str(text).strip():
        return json.loads(json.dumps(DEFAULT_STATE))
    try:
        d = json.loads(text)
    except Exception:
        raise ValueError("Frames block data is not valid JSON; press Reset in the frames block.")
    cards = d.get("cards") if isinstance(d, dict) else None
    if not isinstance(cards, list):
        raise ValueError("Frames block data is broken; press Reset in the frames block.")
    out = []
    for c in cards:
        f = int(c.get("f", 0))
        p = {k: float(v) for k, v in (c.get("p") or {}).items() if k in KEYS}
        out.append({"f": max(0, f), "p": p})
    out.sort(key=lambda c: c["f"])
    return {"cards": out}


def effective(state):
    """Cumulative settings per card: [(frame, full_dict)]."""
    cur, rows = dict(NEUTRAL), []
    for c in state["cards"]:
        cur = {**cur, **c["p"]}
        rows.append((c["f"], dict(cur)))
    return rows


def params_at(i, rows, smooth):
    if not rows or i < rows[0][0]:
        return dict(NEUTRAL)
    k = max(j for j, r in enumerate(rows) if r[0] <= i)
    if not smooth or k == len(rows) - 1:
        return dict(rows[k][1])
    (f0, a), (f1, b) = rows[k], rows[k + 1]
    t = (i - f0) / max(1, f1 - f0)
    return {key: a[key] + (b[key] - a[key]) * t for key in KEYS}
