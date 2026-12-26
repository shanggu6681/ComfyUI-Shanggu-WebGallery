"""Per-keyframe settings: values set on a check frame, linearly interpolated between check frames."""
import json

KEYS = ("brightness", "saturation", "highlights", "skin", "sharpen", "contrast", "details")


def parse_overrides(text):
    try:
        d = json.loads(text or "{}")
    except Exception:
        raise ValueError("frame_params is not valid JSON; press Reset in the node to clear it.")
    if not isinstance(d, dict):
        raise ValueError("frame_params must be a JSON object {percent: {setting: value}}.")
    out = {}
    for k, v in d.items():
        try:
            pct = int(round(float(k)))
        except (TypeError, ValueError):
            continue
        if isinstance(v, dict):
            out[pct] = {a: float(v[a]) for a in KEYS if a in v}
    return out


def key_table(idxs, n, p, over):
    rows = []
    for i in idxs:
        pct = int(round(100.0 * i / max(1, n - 1)))
        o = over.get(pct, {})
        rows.append((i, {a: o.get(a, p[a]) for a in KEYS}))
    return rows


def params_at(i, rows, p):
    if not rows:
        return p
    if i <= rows[0][0]:
        base = rows[0][1]
    elif i >= rows[-1][0]:
        base = rows[-1][1]
    else:
        base = rows[-1][1]
        for (i0, a), (i1, b) in zip(rows, rows[1:]):
            if i0 <= i <= i1:
                t = (i - i0) / max(1, i1 - i0)
                base = {k: a[k] + (b[k] - a[k]) * t for k in KEYS}
                break
    q = dict(p)
    q.update(base)
    return q
