"""Plantillas de arreglo: se definen respecto a puntos detectados (loops sugeridos y coro),
así se pueden aplicar a cualquier canción (y en lote)."""
import json
from pathlib import Path

from .dsp import STEMS

USER_FILE = Path(__file__).resolve().parent.parent / "templates.json"
MASKS = {"D": ("drums",), "DB": ("drums", "bass"), "DBO": ("drums", "bass", "other"),
         "V": ("vocals",), "ALL": STEMS}


def stems_of(mask):
    return {k: 1 if k in MASKS[mask] else 0 for k in STEMS}


def S(anchor, mask, target, **kw):
    return {"anchor": anchor, "mask": mask, "target": target, **kw}


# Por defecto las plantillas solo arman la intro y la canción sigue hasta su final natural.
# Las que llevan outro lo dicen en el nombre.
OUTRO_DJ32 = [S("outro_loop", "DBO", 8), S("outro_loop", "DB", 8), S("outro_loop", "D", 16)]

DEFAULT = "dj8"   # la que se aplica al abrir una canción

BUILTIN = [
    {"id": "dj8", "name": "DJ 8 Base · batería + bajo + melodía",
     "intro": [{"anchor": "intro_loop", "offset": 0.0, "bars": 8.0, "repeat": 1, "mask": "DBO"}]},
    # base de reggaetón sin remate: 2 compases parejos (sin redoble ni platillo) repetidos
    {"id": "clean8", "name": "Base limpia 8 · sin remate",
     "intro": [{"anchor": "clean_loop", "offset": 0.0, "bars": 2.0, "repeat": 4, "mask": "DBO"}]},
    {"id": "dj32", "name": "DJ 32 · batería → +bajo → +melodía",
     "intro": [S("intro_loop", "D", 16), S("intro_loop", "DB", 8), S("intro_loop", "DBO", 8)]},
    {"id": "hype32", "name": "Hype 32 · batería + coro acapella + redoble",
     "intro": [S("intro_loop", "D", 8, filter="lp_open"), S("intro_loop", "DB", 16),
               S("intro_loop", "DBO", 8, end="roll1")],
     "layers": [S("hook", "V", 16, sec="intro", at=8, space="reverb_echo", space_amt=0.5)]},
    {"id": "hype16", "name": "Hype 16 · batería + coro acapella",
     "intro": [S("intro_loop", "D", 8), S("intro_loop", "DB", 8, end="silence")],
     "layers": [S("hook", "V", 8, sec="intro", at=8, space="reverb_echo", space_amt=0.5)]},
    {"id": "rep32", "name": "DJ 32 + repetición que se frena al inicio",
     "intro": [{"kind": "repeat", "anchor": "intro_loop", "bar_offset": 0, "direction": "slow", "src": "song",
                "stems": stems_of("D"), "hit": 0.5, "snap": True, "bars": 2},
               S("intro_loop", "D", 16), S("intro_loop", "DB", 8), S("intro_loop", "DBO", 8)]},
    {"id": "dj16", "name": "DJ 16 · batería → +bajo",
     "intro": [S("intro_loop", "D", 8), S("intro_loop", "DB", 8)]},
    {"id": "drums16", "name": "Solo batería · 16", "intro": [S("intro_loop", "D", 16)]},
    {"id": "inst16", "name": "Instrumental · 16", "intro": [S("intro_loop", "DBO", 16)]},
    {"id": "dj32_outro", "name": "DJ 32 con outro (intro y outro de 32)",
     "intro": [S("intro_loop", "D", 16), S("intro_loop", "DB", 8), S("intro_loop", "DBO", 8)],
     "outro": OUTRO_DJ32},
    {"id": "echo", "name": "DJ 16 con outro y salida con eco",
     "intro": [S("intro_loop", "D", 8), S("intro_loop", "DB", 8)],
     "outro": [S("outro_loop", "DB", 8, filter="hp_close"), S("outro_loop", "D", 8, end="echo")]},
    {"id": "none", "name": "Sin intro ni outro", "intro": []},
]
for t in BUILTIN:
    t["builtin"] = True


def load_user():
    try:
        return json.loads(USER_FILE.read_text(encoding="utf-8"))
    except Exception:
        return []


def save_user(lst):
    USER_FILE.write_text(json.dumps(lst, indent=1, ensure_ascii=False), encoding="utf-8")


def all_templates():
    return BUILTIN + load_user()


def find(tid_or_obj):
    if isinstance(tid_or_obj, dict):
        return tid_or_obj
    for t in all_templates():
        if t["id"] == tid_or_obj:
            return t
    raise KeyError(tid_or_obj)


# ---------------------------------------------------------------- aplicar
def _anchors(track):
    sg = track.suggest
    return {"intro_loop": sg["intro_loop"], "outro_loop": sg["outro_loop"], "hook": sg["hook"],
            "clean_loop": sg.get("clean_loop") or {"start": sg["intro_loop"]["start"], "bars": 2}}


def song_blocks(track, mode="suggested"):
    g, sg = track.grid, track.suggest
    base = {"tid": track.tid, "repeat": 1, "stems": stems_of("ALL"), "fade": "none", "filter": "none",
            "end": "none", "gain_db": 0, "semis": 0, "tempo_to": None}
    if mode == "sections":
        return [{**base, "start": s["start"], "bars": s["end"] - s["start"], "label": s["label"]}
                for s in track.sections]
    if mode == "full":
        a, b = g["first_bar"], g["n_bars"]
    elif mode == "to_end":          # sin outro: la canción sigue hasta su final natural
        a, b = sg["song_start"], g["n_bars"]
    else:                           # con outro: se corta donde termina la batería
        a, b = sg["song_start"], sg["song_end"]
    return [{**base, "start": a, "bars": b - a, "label": "Canción"}]


def _repeat_block(track, spec):
    """Bloque «repetición»: el golpe sale de la canción (cerca del punto de anclaje) o de un sample."""
    g = track.grid
    anc = _anchors(track).get(spec.get("anchor", "intro_loop"), track.suggest["intro_loop"])
    bar = max(g["first_bar"], min(g["n_bars"] - 1, anc["start"] + float(spec.get("bar_offset", 0))))
    return {"kind": "repeat", "tid": track.tid, "start": 0, "bars": float(spec.get("bars", 2)), "repeat": 1,
            "stems": dict(spec.get("stems") or stems_of("D")), "direction": spec.get("direction", "slow"),
            "src": spec.get("src", "song"), "path": spec.get("path"), "bar": bar, "hit": spec.get("hit", 0.5),
            "snap": spec.get("snap", True), "fade": spec.get("fade", "none"), "filter": spec.get("filter", "none"),
            "filter_bars": spec.get("filter_bars"), "filter_q": spec.get("filter_q"), "end": "none", "gain_db": spec.get("gain_db", 0), "semis": 0, "tempo_to": None,
            "space": spec.get("space") or "none", "space_amt": spec.get("space_amt") or 0.5, "curve": spec.get("curve"),
            "overlap": spec.get("overlap", 0), "anchor": spec.get("anchor", "intro_loop")}


def _block(track, spec):
    if spec.get("kind") == "repeat":
        return _repeat_block(track, spec)
    g = track.grid
    anc = _anchors(track)[spec["anchor"]]
    L = float(spec.get("bars") or anc["bars"])
    L = max(1, min(L, g["n_bars"] - g["first_bar"]))
    start = anc["start"] + float(spec.get("offset", 0))
    start = max(g["first_bar"], min(g["n_bars"] - L, start))
    rep = int(spec.get("repeat") or max(1, round(spec.get("target", L) / L)))
    stems = stems_of(spec["mask"]) if "mask" in spec else dict(spec["stems"])
    return {"tid": track.tid, "start": start, "bars": L, "repeat": rep, "stems": stems,
            "fade": spec.get("fade", "none"), "filter": spec.get("filter", "none"),
            "filter_bars": spec.get("filter_bars"), "filter_q": spec.get("filter_q"),
            "end": spec.get("end", "none"), "gain_db": spec.get("gain_db", 0), "semis": 0,
            "tempo_to": spec.get("tempo_to"), "space": spec.get("space", "none"),
            "space_amt": spec.get("space_amt", 0.5), "overlap": spec.get("overlap", 0), "anchor": spec["anchor"]}


def apply(track, tpl):
    tpl = find(tpl)
    return {
        "bpm": round(track.grid["bpm"], 3),
        "intro": [_block(track, s) for s in tpl.get("intro", [])],
        "song": song_blocks(track, tpl.get("song") or ("suggested" if tpl.get("outro") else "to_end")),
        "outro": [_block(track, s) for s in tpl.get("outro", [])],
        "layers": [{**_block(track, s), "sec": s.get("sec", "intro"), "at": s.get("at", 0)}
                   for s in tpl.get("layers", [])],
        "fx": [_fx_for(track, f) for f in tpl.get("fx", [])],
        "master": {"normalize": False, "lufs": -9.0},
    }


def _fx_for(track, f):
    """Una repetición con sonido 'de la canción' usa la canción a la que se aplica la plantilla."""
    f = dict(f)
    if f.get("kind") in ("repeat", "kickfill") and f.get("src") != "sample":
        g, sg = track.grid, track.suggest
        base = sg["intro_loop"]["start"] if f.pop("anchor", "song") == "intro_loop" else sg["song_start"]
        bar = base + float(f.pop("bar_offset", 0))
        f.update(tid=track.tid, bar=max(g["first_bar"], min(g["n_bars"] - 1, bar)))
    return f


def _fx_to_template(f, track):
    f = dict(f)
    if f.get("kind") in ("repeat", "kickfill") and f.get("src") != "sample":
        bar, sg = float(f.get("bar", 0)), track.suggest
        lo = sg["intro_loop"]["start"]
        if lo <= bar < lo + sg["intro_loop"]["bars"]:
            f["anchor"], f["bar_offset"] = "intro_loop", bar - lo
        else:
            f["anchor"], f["bar_offset"] = "song", bar - sg["song_start"]
        f.pop("tid", None)
        f.pop("bar", None)
    return f


# ---------------------------------------------------------------- guardar desde un proyecto
_DEFAULT_ANCHOR = {"intro": "intro_loop", "outro": "outro_loop", "layer": "hook"}


def from_project(project, track, name):
    anc = _anchors(track)

    def spec(b, role):
        if b.get("kind") == "repeat":
            out = {k: b.get(k) for k in ("kind", "direction", "src", "path", "hit", "snap", "bars", "stems",
                                         "fade", "filter", "filter_bars", "filter_q", "gain_db", "overlap", "curve",
                                         "space", "space_amt")}
            out.update(anchor="intro_loop", bar_offset=float(b.get("bar", 0)) - anc["intro_loop"]["start"])
            return out
        a = b.get("anchor") if b.get("anchor") in anc else _DEFAULT_ANCHOR[role]
        out = {"anchor": a, "offset": float(b["start"]) - anc[a]["start"], "bars": float(b["bars"]),
               "repeat": int(b["repeat"]), "stems": b["stems"]}
        for k in ("fade", "filter", "filter_bars", "filter_q", "end", "gain_db", "tempo_to", "space", "space_amt", "overlap"):
            if b.get(k) not in (None, "none", 0):
                out[k] = b[k]
        return out

    mine = lambda b: b.get("tid") == track.tid
    return {
        "id": "u_" + "".join(c if c.isalnum() else "_" for c in name.lower())[:40],
        "name": name,
        "intro": [spec(b, "intro") for b in project.get("intro", []) if mine(b)],
        "outro": [spec(b, "outro") for b in project.get("outro", []) if mine(b)],
        "layers": [{**spec(b, "layer"), "sec": b.get("sec", "intro"), "at": b.get("at", 0)}
                   for b in project.get("layers", []) if mine(b)],
        "fx": [_fx_to_template(f, track) for f in project.get("fx", [])
               if not (f.get("kind") in ("repeat", "kickfill") and f.get("src") != "sample" and f.get("tid") != track.tid)],
        "song": "suggested" if any(mine(b) for b in project.get("outro", [])) else "to_end",
    }
