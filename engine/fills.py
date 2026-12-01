"""Redobles (remates): los que trae la app y los que crea el usuario en el Studio de redobles.

Un patrón es {id, name, inst, len, events, final, builtin}:
  len     largo en beats (4 = 1 compás); el golpe final cae justo en `len` (el «1» elegido)
  events  [(beat, voz, intensidad)] antes del final; voces: "kick" y "snare"
  final   voces que suenan en el golpe final
  inst    tipo según las voces que usa: kick (solo bombo), snare (solo caja) o dembow (los dos)
Los del usuario se guardan en fills.json (junto a la app, no se sube a git).
"""
import json
import threading
from pathlib import Path

import numpy as np

from . import dsp

ROOT = Path(__file__).resolve().parent.parent
USER_FILE = ROOT / "fills.json"
VOICES = ("kick", "snare")
TYPES = {"kick": "Bombo", "snare": "Redoble de caja", "dembow": "Dembow completo"}
DEFAULT = {"kick": "A", "snare": "A", "dembow": "A"}
DEFAULT_DUCK = {"kick": "drums", "snare": "drums", "dembow": "drums"}
_lock = threading.Lock()
_ev, _dembow, _alt = dsp._ev, dsp._dembow, dsp._alt


def _builtin_kick():
    out = {}
    for pid in dsp.KICK_PATTERNS:
        p = dsp.kick_pattern(pid)
        n = p["len"]
        out[pid] = {"name": p["name"], "len": n, "events": [(float(b), "kick", 0.8 + 0.2 * b / n) for b in p["beats"]], "final": ["kick"]}
    return out


BUILTIN = {
    "kick": _builtin_kick(),
    "snare": {   # solo caja: sin bombo, y remata con la caja
        "A": {"name": "Clásico: dembow → corcheas → semicorcheas → fusas", "len": 8,
              "events": _ev("snare", [0.75, 1.5, 2.75, 3.5], 0.5, 0.6)
              + _ev("snare", [4, 4.5, 5, 5.5] + [6 + k / 4 for k in range(6)] + [7.5 + k / 8 for k in range(4)], 0.6, 1.0)},
        "B": {"name": "Semicorcheas que crecen (1 compás)", "len": 4, "events": _ev("snare", [k / 4 for k in range(16)], 0.3, 1.0)},
        "C": {"name": "Dembow y semicorcheas al final (1 compás)", "len": 4,
              "events": _ev("snare", [0.75, 1.5, 2.75], 0.55, 0.65) + _ev("snare", [3, 3.25, 3.5, 3.75], 0.7, 1.0)},
        "D": {"name": "Tresillos: dembow → tresillos → seisillos", "len": 8,
              "events": _ev("snare", [0.75, 1.5, 2.75, 3.5], 0.5, 0.6)
              + _ev("snare", [4 + k / 3 for k in range(9)] + [7 + k / 6 for k in range(6)], 0.6, 1.0)},
        "E": {"name": "Acentos en cada tiempo y fusas al final (1 compás)", "len": 4,
              "events": [(k / 4, "snare", 0.95 if k % 4 == 0 else 0.45) for k in range(12)] + _ev("snare", [3 + k / 8 for k in range(8)], 0.6, 1.0)},
    },
    "dembow": {
        "A": {"name": "Dembow que se llena", "len": 8,
              "events": _dembow(1) + _dembow(0.5, 4) + [(6, "kick", 0.9), (7, "kick", 0.95)] + _ev("snare", [6 + k / 4 for k in range(8)], 0.6, 1.0)},
        "B": {"name": "Dembow con bombo doble", "len": 8,
              "events": _dembow(1) + _dembow(1, 4) + [(4.5, "kick", 0.8), (5.5, "kick", 0.8), (6.5, "kick", 0.85)] + _ev("kick", [7 + k / 4 for k in range(4)], 0.8, 1.0)},
        "C": {"name": "Corto: dembow y bombo/caja alternados (1 compás)", "len": 4,
              "events": _dembow(0.5) + _alt([2 + k / 4 for k in range(8)], "kick", "snare", 0.6, 1.0)},
        "D": {"name": "Dembow y bombo con caja juntos al final", "len": 8,
              "events": _dembow(1) + _dembow(0.5, 4) + [(6 + k / 4, v, 0.6 + 0.4 * k / 7) for k in range(8) for v in ("kick", "snare")]},
        "E": {"name": "Dembow con corte (un tiempo en silencio antes del remate)", "len": 8,
              "events": [e for e in _dembow(2) if e[0] < 7]},
    },
}
# sacado de un remate de reggaetón nuevo: bombo en corcheas, después en semicorcheas, y un golpe en el «4 y»
BUILTIN["kick"]["F"] = {"name": "Corcheas → semicorcheas y golpe en el «4 y»", "len": 8,
                        "events": [(k / 2, "kick", 0.9 if k % 2 == 0 else 0.7) for k in range(8)]
                        + _ev("kick", [4 + k / 4 for k in range(8)], 0.7, 1.0)
                        + [(6, "kick", 1.0), (6.25, "kick", 1.0), (6.625, "kick", 1.0), (7, "kick", 1.0), (7.5, "kick", 0.9)],
                        "final": ["kick"]}
for inst, pats in BUILTIN.items():
    for pid, p in pats.items():
        p.update(id=pid, inst=inst, builtin=True)
        p.setdefault("final", ["snare"] if inst == "snare" else ["kick", "snare"])
        p["events"] = sorted((round(float(b), 6), v, round(float(g), 3)) for b, v, g in p["events"])


def inst_of(events, final):
    used = {v for _, v, _ in events} | set(final)
    return "dembow" if used >= {"kick", "snare"} else ("snare" if "snare" in used else "kick")


# ---------------------------------------------------------------- redobles del usuario
def _load_user():
    try:
        data = json.loads(USER_FILE.read_text(encoding="utf-8"))
    except Exception:
        return []
    out = []
    for p in data if isinstance(data, list) else []:
        try:
            out.append(clean(p, keep_id=True))
        except ValueError:
            continue
    return out


def clean(p, keep_id=False):
    """Valida un redoble que llega del Studio (o de fills.json)."""
    n = float(p.get("len") or 0)
    if n not in (4, 8, 12, 16):
        raise ValueError("El largo debe ser de 1 a 4 compases")
    ev = []
    for e in p.get("events") or []:
        b, v, g = float(e[0]), str(e[1]), float(e[2])
        if v not in VOICES or not (0 <= b < n) or not (0 < g <= 1.2):
            raise ValueError("Hay un golpe fuera del redoble")
        ev.append((round(b, 6), v, round(g, 3)))
    final = [v for v in (p.get("final") or []) if v in VOICES]
    if not ev and not final:
        raise ValueError("El redoble está vacío")
    if len(ev) > 512:
        raise ValueError("Demasiados golpes")
    name = (str(p.get("name") or "").strip() or "Mi redoble")[:60]
    out = {"name": name, "len": n, "events": sorted(set(ev)), "final": final, "builtin": False}
    out["inst"] = inst_of(out["events"], final)
    if keep_id or p.get("id"):
        out["id"] = str(p.get("id"))
    return out


def save(p):
    """Guarda un redoble del usuario (nuevo si no trae id de uno suyo). Devuelve el redoble guardado."""
    with _lock:
        user = _load_user()
        p = clean(p)
        ids = {u["id"] for u in user}
        if p.get("id") in ids:
            user = [p if u["id"] == p["id"] else u for u in user]
        else:
            k = 1
            while f"U{k}" in ids:
                k += 1
            p["id"] = f"U{k}"
            user.append(p)
        USER_FILE.write_text(json.dumps(user, ensure_ascii=False, indent=1), encoding="utf-8")
        return p


def delete(pid):
    with _lock:
        user = [u for u in _load_user() if u["id"] != pid]
        USER_FILE.write_text(json.dumps(user, ensure_ascii=False, indent=1), encoding="utf-8")


def all_patterns():
    """{tipo: [redobles]}: primero los de la app, después los del usuario."""
    out = {k: [v[pid] for pid in sorted(v)] for k, v in BUILTIN.items()}
    for u in _load_user():
        out[u["inst"]].append(u)
    return out


def get(inst, pid):
    """El redoble pedido (de la app o del usuario); si no existe, el de por defecto de ese tipo."""
    inst = inst if inst in BUILTIN else "kick"
    if pid and str(pid).startswith("U"):
        for u in _load_user():
            if u["id"] == pid:
                return u
    return BUILTIN[inst].get(pid) or BUILTIN[inst][DEFAULT[inst]]


# ---------------------------------------------------------------- audio
def events_for(pat, length_beats=None):
    """Golpes para un largo dado, con el golpe final fijo al final: más corto = suena solo el final del
    patrón; más largo = se repite su primer compás adelante."""
    plen, ev = pat["len"], pat["events"]
    total = float(length_beats or plen)
    if total <= plen:
        cut = plen - total
        out = [(b - cut, v, g) for b, v, g in ev if b >= cut - 1e-9]
    else:
        extra = total - plen
        base = [e for e in ev if e[0] < 4] or ([(0.0, ev[0][1], 0.6)] if ev else [])
        out = [(k * 4 + b, v, g * 0.85) for k in range(int(np.ceil(extra / 4))) for b, v, g in base if k * 4 + b < extra - 1e-9]
        out += [(b + extra, v, g) for b, v, g in ev]
    return out, total


def generate(hits, beat_len, pat, length_beats=None):
    """Audio del redoble: `hits` = {voz: audio}. Cada golpe dura hasta el siguiente de la misma voz.
    Devuelve (audio, muestra donde cae el golpe final)."""
    events, total = events_for(pat, length_beats)
    events = sorted(events + [(total, v, 1.1 if v == "kick" else 0.85) for v in pat["final"]])
    solo_kick = pat["inst"] == "kick"
    hits = {v: (dsp.punch(h) * (1.0 if solo_kick else 0.85) if v == "kick" else h / (np.abs(h).max() + 1e-9) * 0.7)
            for v, h in hits.items() if h is not None}
    remate = int(round(total * beat_len))
    L = max([h.shape[1] for h in hits.values()] or [1])
    out = np.zeros((2, remate + L), np.float32)
    by_voice = {}
    for t, v, g in events:
        by_voice.setdefault(v, []).append((t, g))
    for v, evs in by_voice.items():
        h = hits.get(v)
        if h is None:
            continue
        for j, (t, g) in enumerate(evs):
            last = j == len(evs) - 1
            m = h.shape[1] if last else min(h.shape[1], int(round((evs[j + 1][0] - t) * beat_len)))
            if m < 16:
                continue
            seg = h[:, :m].copy()
            fi, fo = min(16, m // 4), min(220, m // 3)
            seg[:, :fi] *= np.linspace(0, 1, fi, dtype=np.float32)
            seg[:, m - fo:] *= np.linspace(1, 0, fo, dtype=np.float32)
            p = int(round(t * beat_len))
            out[:, p:p + m] += seg * g
    return out, remate
