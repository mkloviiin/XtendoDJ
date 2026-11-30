"""Procesamiento de señal: limitador, filtros con barrido, eco, efectos generados."""
import numpy as np
from scipy.signal import lfilter

from .audio import SR

STEMS = ("vocals", "drums", "bass", "other")


def peaks(x, rate=100):
    """Picos (0-255) a `rate` valores por segundo, para dibujar la onda."""
    hop = SR // rate
    mono = np.abs(x).max(axis=0) if x.ndim == 2 else np.abs(x)
    n = len(mono) // hop
    pk = mono[: n * hop].reshape(n, hop).max(axis=1)
    return (np.clip(pk, 0, 1) * 255).astype(np.uint8)


BANDS = {"lo": (None, 180), "mid": (180, 2500), "hi": (2500, None)}   # Hz
BAND_WEIGHT = {"lo": 1.0, "mid": 0.8, "hi": 0.55}   # alto relativo de cada banda en la onda


def band_peaks(x, rate=100):
    """Picos (0-255) de graves, medios y agudos para la onda por frecuencias. Cada banda se escala
    a su propio máximo (percentil 99.5) para que las tres se vean, con un peso fijo por banda."""
    mono = x.mean(axis=0) if x.ndim == 2 else x
    out = {}
    for k, (a, b) in BANDS.items():
        y = mono
        if a:
            y = highpass(highpass(y, a), a)
        if b:
            y = lowpass(lowpass(y, b), b)
        hop = SR // rate
        n = len(y) // hop
        pk = np.abs(y[: n * hop]).reshape(n, hop).max(axis=1)
        ref = float(np.percentile(pk, 99.5)) or 1.0
        out[k] = (np.clip(pk / ref * BAND_WEIGHT[k], 0, 1) * 255).astype(np.uint8)
    return out


def limit(x, ceiling=0.999, block=64, release_s=0.08):
    """Limitador de picos: solo actúa donde la señal supera `ceiling`."""
    n = x.shape[1]
    env = np.abs(x).max(axis=0)
    nb = -(-n // block)
    pad = np.zeros(nb * block, np.float32)
    pad[:n] = env
    bpk = pad.reshape(nb, block).max(axis=1)
    if bpk.max() <= ceiling:
        return x
    g = np.minimum(1.0, ceiling / np.maximum(bpk, 1e-9))
    g = np.minimum(g, np.minimum(np.r_[g[1:], 1.0], np.r_[1.0, g[:-1]]))  # look-ahead
    rel = float(np.exp(-block / (release_s * SR)))
    K = int(np.ceil(np.log(1e-3) / np.log(rel)))
    curve = rel ** np.arange(K)
    sm = g.copy()
    for i in np.flatnonzero(g < 1.0):
        e = min(nb, i + K)
        np.minimum(sm[i:e], 1.0 - (1.0 - g[i]) * curve[: e - i], out=sm[i:e])
    centers = (np.arange(nb) + 0.5) * block
    return x * np.interp(np.arange(n), centers, sm).astype(np.float32)


def loudness(x):
    import pyloudnorm
    return float(pyloudnorm.Meter(SR).integrated_loudness(x.T.astype(np.float64)))


# ---------------------------------------------------------------- filtros
def _biquad(kind, f, q=0.707):
    w = 2 * np.pi * np.clip(f, 10, SR * 0.45) / SR
    cw, sw = np.cos(w), np.sin(w)
    alpha = sw / (2 * q)
    if kind == "lp":
        b = [(1 - cw) / 2, 1 - cw, (1 - cw) / 2]
    else:
        b = [(1 + cw) / 2, -(1 + cw), (1 + cw) / 2]
    a = [1 + alpha, -2 * cw, 1 - alpha]
    return np.array(b) / a[0], np.array(a) / a[0]


FILTERS = {
    # nombre: (tipo, frecuencia inicial, final)
    "lp_open": ("lp", 250, 20000),     # entra filtrado y se abre
    "lp_close": ("lp", 20000, 250),    # se va cerrando
    "hp_open": ("hp", 1200, 20),       # entra sin graves y aparecen
    "hp_close": ("hp", 20, 1200),      # se van los graves
    "bp_close": ("bp", 0, 0),          # «teléfono»: se van los graves y los agudos, quedan los medios
    "bass_kill": ("hp", 20, 300),      # quitar graves de golpe (como el corte de graves de un mixer)
}
OPENING = {"lp_open", "hp_open"}       # filtros que actúan al comienzo del bloque (los demás, al final)


def sweep(x, f0, f1, kind, curve=None, chunk=256, q=0.707):
    """Filtro biquad con frecuencia de corte que barre exponencialmente de f0 a f1.
    `curve` (0..1 por muestra) permite controlar el avance; por defecto lineal."""
    n = x.shape[1]
    if n == 0:
        return x
    y = np.empty_like(x)
    zi = np.zeros((x.shape[0], 2))
    for i in range(0, n, chunk):
        t = (curve[min(i + chunk // 2, n - 1)] if curve is not None else (i + chunk / 2) / n)
        t = float(np.clip(t, 0, 1))
        f = f0 * (f1 / f0) ** t
        if kind == "lp" and f >= 19500:
            y[:, i:i + chunk] = x[:, i:i + chunk]  # filtro abierto: no tocar
            zi[:] = 0
            continue
        if kind == "hp" and f <= 21:
            y[:, i:i + chunk] = x[:, i:i + chunk]
            zi[:] = 0
            continue
        b, a = _biquad(kind, f, q)
        y[:, i:i + chunk], zi = lfilter(b, a, x[:, i:i + chunk], axis=1, zi=zi)
    return y


def apply_filter(x, name, curve=None, q=0.707):
    """`q` = resonancia (0.707 sin resonancia; más alto = el barrido «silba» en la frecuencia de corte)."""
    if name not in FILTERS:
        return x
    kind, f0, f1 = FILTERS[name]
    if name == "bp_close":
        return sweep(sweep(x, 20, 700, "hp", curve, q=q), 20000, 2200, "lp", curve, q=q)
    if name == "bass_kill":
        q = 0.707   # corte seco: sin resonancia
    return sweep(x, f0, f1, kind, curve, q=q)


def onepole_lp(x, f):
    a = np.exp(-2 * np.pi * f / SR)
    return lfilter([1 - a], [1, -a], x, axis=-1).astype(np.float32)


# ---------------------------------------------------------------- efectos de final de bloque
def _fade_edges(seg, k=64):
    k = min(k, seg.shape[1] // 2)
    if k > 0:
        r = np.linspace(0, 1, k, dtype=np.float32)
        seg[:, :k] *= r
        seg[:, -k:] *= r[::-1]
    return seg


def roll(region, beat_len):
    """Build-up tipo redoble: repite el inicio de la región en subdivisiones cada vez más rápidas,
    con subida de volumen y filtro de graves."""
    n = region.shape[1]
    out = np.zeros_like(region)
    plan = [(0.0, 0.5, 1.0), (0.5, 0.75, 0.5), (0.75, 0.875, 0.25), (0.875, 1.0, 0.125)]
    for a, b, div in plan:
        L = max(32, int(round(beat_len * div)))
        src = _fade_edges(region[:, :L].copy())
        p, e = int(a * n), int(b * n)
        while p < e:
            m = min(L, e - p)
            out[:, p:p + m] += src[:, :m]
            p += L
    t = np.linspace(0, 1, n, dtype=np.float32)
    out *= 0.6 + 0.4 * t
    return sweep(out, 20, 600, "hp", curve=t)


def stutter(region, beat_len, div=0.125):
    n = region.shape[1]
    L = max(32, int(round(beat_len * div)))
    src = _fade_edges(region[:, :L].copy())
    out = np.zeros_like(region)
    for p in range(0, n, L):
        m = min(L, n - p)
        out[:, p:p + m] = src[:, :m]
    return out


def echo_tail(src, delay, n_out, feedback=0.55, repeats=8):
    """Cola de eco (sin la señal seca) a partir de `src`, de largo n_out."""
    out = np.zeros((src.shape[0], n_out), np.float32)
    s = src.copy()
    for i in range(1, repeats + 1):
        s = onepole_lp(s, max(800, 9000 / i)) * feedback
        p = int(round(i * delay))
        if p >= n_out:
            break
        m = min(s.shape[1], n_out - p)
        out[:, p:p + m] += s[:, :m]
    return out


# ---------------------------------------------------------------- espacio: reverb y eco
_IR = {}


def highpass(x, f):
    b, a = _biquad("hp", f, q=0.707)
    return lfilter(b, a, x, axis=-1).astype(np.float32)


def lowpass(x, f):
    b, a = _biquad("lp", f, q=0.707)
    return lfilter(b, a, x, axis=-1).astype(np.float32)


# ---------------------------------------------------------------- remate de bombo (patrón de dembow)
def _accel_beats(total, start=1.0, end=0.125):
    iv = _geom_intervals(total, end, start)
    return [float(x) for x in np.concatenate([[0], np.cumsum(iv)[:-1]])]


_s = lambda *steps: [x / 4 for x in steps]           # semicorcheas → beats
# Patrones del remate, en beats desde el inicio; el golpe final cae en `len` (el «1» elegido).
KICK_PATTERNS = {
    "A": {"name": "Dembow que se llena", "len": 8,
          "beats": _s(0, 3, 6, 8, 11, 14, 16, 18, 19, 20, 22, 23, *range(24, 32))},
    "B": {"name": "Negras → corcheas → semicorcheas", "len": 8,
          "beats": [0, 1, 2, 3, 4, 4.5, 5, 5.5, *[6 + k / 4 for k in range(8)]]},
    "C": {"name": "Tresillo de dembow → semicorcheas", "len": 8,
          "beats": _s(0, 3, 6, 8, 11, 14, 16, 19, 22, 24, 26, 28, 29, 30, 31)},
    "D": {"name": "Acelera parejo (lentito → rápido)", "len": 8, "beats": None},   # se calcula al usarlo
    "E": {"name": "Corcheas → semicorcheas", "len": 8,
          "beats": [k / 2 for k in range(8)] + [4, 4.5, 5, 5.5] + [6 + k / 4 for k in range(8)]},
    "G": {"name": "Negras → tresillos → seisillos", "len": 8,
          "beats": [0, 1, 2, 3] + [4 + k / 3 for k in range(6)] + [6 + k / 6 for k in range(12)]},
    "H": {"name": "Corto, 1 compás", "len": 4, "beats": _s(0, 3, 6, 8, 10, 11, 12, 13, 14, 15)},
    "L": {"name": "Doble bombo por tiempo", "len": 8,
          "beats": _s(0, 3, 4, 7, 8, 11, 12, 15, 16, 18, 19, 20, 22, 23, *range(24, 32))},
    "M": {"name": "Rápido que se frena (ritardando)", "len": 8, "beats": None, "decel": True},  # se calcula al usarlo
    "R": {"name": "Corto: lento y rápido (1 compás)", "len": 4, "beats": [0, 2, 2.5, 3, 3.25, 3.5, 3.75]},
}
DEFAULT_KICK = "A"


def kick_pattern(pid):
    pat = KICK_PATTERNS.get(pid) or KICK_PATTERNS[DEFAULT_KICK]
    if pat["beats"] is None:
        pat["beats"] = _accel_beats(pat["len"], 0.125, 1.0) if pat.get("decel") else _accel_beats(pat["len"])
    return pat


def kick_times(pid, length_beats=None):
    """Golpes del remate (en beats) para un largo dado. El golpe final queda fijo al final: si es más corto
    que el patrón suena solo su final; si es más largo, se agregan compases del ritmo base adelante."""
    pat = kick_pattern(pid)
    plen = pat["len"]
    total = float(length_beats or plen)
    if total <= plen:
        cut = plen - total
        times = [b - cut for b in pat["beats"] if b >= cut - 1e-9]
    else:
        extra = total - plen
        base = [b for b in pat["beats"] if b < 4] or [0, 1, 2, 3]
        prefix = [k * 4 + b for k in range(int(np.ceil(extra / 4))) for b in base if k * 4 + b < extra - 1e-9]
        times = prefix + [b + extra for b in pat["beats"]]
    return times, total


def punch(hit):
    """Más «pegue» para el bombo: refuerza el ataque, satura levemente y normaliza."""
    x = hit.astype(np.float32).copy()
    n = x.shape[1]
    a = min(n, int(0.006 * SR))                 # primeros 6 ms: el «click» del golpe
    if a > 1:
        x[:, :a] *= np.linspace(1.8, 1.0, a, dtype=np.float32)
    peak = float(np.abs(x).max()) + 1e-9
    x = np.tanh(1.6 * x / peak) / np.tanh(1.6)  # saturación suave (más cuerpo y presencia)
    return (x * 0.95).astype(np.float32)


def gen_kickfill(hit, beat_len, pid, length_beats=None):
    """Remate de bombo: el patrón y, al final, un golpe más fuerte en el «1» siguiente.
    Devuelve (audio, muestra donde cae el remate)."""
    step = beat_len
    times, total = kick_times(pid, length_beats)
    times = list(times) + [total]
    hit = punch(hit)
    L = hit.shape[1]
    remate = int(round(total * step))
    out = np.zeros((2, remate + L), np.float32)
    for j, s in enumerate(times):
        last = j == len(times) - 1
        m = L if last else min(L, int(round((times[j + 1] - s) * step)))
        seg = hit[:, :m].copy()
        fi, fo = min(16, m // 4), min(220, m // 3)
        seg[:, :fi] *= np.linspace(0, 1, fi, dtype=np.float32)
        seg[:, m - fo:] *= np.linspace(1, 0, fo, dtype=np.float32)
        vel = 1.15 if last else 0.8 + 0.2 * s / total
        p = int(round(s * step))
        out[:, p:p + m] += seg * vel
    return out, remate


# ---------------------------------------------------------------- remates: caja, dembow, hi-hats y timbales
# Cada patrón: eventos (beat, voz, intensidad) antes del golpe final, que cae en `len` (el «1» elegido).
# Voces: kick, snare, hat, thi (timbal agudo), tlo (timbal grave).
def _ev(voice, beats, v0=0.6, v1=1.0):
    n = max(1, len(beats) - 1)
    return [(float(b), voice, v0 + (v1 - v0) * k / n) for k, b in enumerate(beats)]


def _dembow(bars=1, start=0.0, v=0.85):
    """Dembow: bombo en cada tiempo y caja en el «y-a» y en el «y» (3/16 y 6/16 de cada 2 tiempos)."""
    out = []
    for k in range(int(bars * 2)):
        b = start + k * 2
        out += [(b, "kick", v), (b + 1, "kick", v), (b + 0.75, "snare", v * 0.9), (b + 1.5, "snare", v * 0.9)]
    return out


def _alt(beats, a, b, v0=0.6, v1=1.0):
    n = max(1, len(beats) - 1)
    return [(float(x), a if k % 2 == 0 else b, v0 + (v1 - v0) * k / n) for k, x in enumerate(beats)]


FILLS = {
    "kick": {"name": "Bombo", "default": "A", "final": ("kick",), "patterns": KICK_PATTERNS},
    "snare": {"name": "Redoble de caja", "default": "A", "final": ("kick", "snare"), "patterns": {
        "A": {"name": "Corcheas → semicorcheas → fusas", "len": 8,
              "events": _ev("snare", [k / 2 for k in range(8)] + [4 + k / 4 for k in range(8)] + [6 + k / 8 for k in range(16)], 0.45, 1.0)},
        "B": {"name": "Semicorcheas que crecen (1 compás)", "len": 4, "events": _ev("snare", [k / 4 for k in range(16)], 0.3, 1.0)},
        "C": {"name": "Dembow → redoble", "len": 8,
              "events": [e for e in _dembow(1) if e[1] == "snare"] + _ev("snare", [4 + k / 4 for k in range(16)], 0.55, 1.0)},
        "D": {"name": "Tresillos → fusas", "len": 8,
              "events": _ev("snare", [k / 3 for k in range(12)] + [4 + k / 4 for k in range(8)] + [6 + k / 8 for k in range(16)], 0.45, 1.0)},
    }},
    "dembow": {"name": "Dembow completo", "default": "A", "final": ("kick", "snare"), "patterns": {
        "A": {"name": "Dembow que se llena", "len": 8,
              "events": _dembow(1) + _dembow(0.5, 4) + [(6, "kick", 0.9), (7, "kick", 0.95)] + _ev("snare", [6 + k / 4 for k in range(8)], 0.6, 1.0)},
        "B": {"name": "Dembow con bombo doble", "len": 8,
              "events": _dembow(1) + _dembow(1, 4) + [(4.5, "kick", 0.8), (5.5, "kick", 0.8), (6.5, "kick", 0.85)] + _ev("kick", [7 + k / 4 for k in range(4)], 0.8, 1.0)},
        "C": {"name": "Corto: dembow y bombo/caja alternados (1 compás)", "len": 4,
              "events": _dembow(0.5) + _alt([2 + k / 4 for k in range(8)], "kick", "snare", 0.6, 1.0)},
    }},
    "hats": {"name": "Hi-hats", "default": "A", "final": ("kick", "hat"), "patterns": {
        "A": {"name": "Corcheas → semicorcheas → fusas", "len": 8,
              "events": _ev("hat", [k / 2 for k in range(8)] + [4 + k / 4 for k in range(12)] + [7 + k / 8 for k in range(8)], 0.5, 1.0)},
        "B": {"name": "Rollo trap (tresillos y fusas, 1 compás)", "len": 4,
              "events": _ev("hat", [0, 0.5, 1, 1 + 1 / 6, 1 + 2 / 6, 1.5, 2, 2.25, 2.5, 2.75] + [3 + k / 8 for k in range(8)], 0.55, 1.0)},
        "C": {"name": "Acelera parejo (1 compás)", "len": 4, "events": None, "accel": ("hat", 4)},
    }},
    "timbal": {"name": "Timbales", "default": "A", "final": ("kick", "tlo"), "patterns": {
        "A": {"name": "Redoble old school (1 compás)", "len": 4,
              "events": _alt([k / 4 for k in range(8)], "thi", "thi", 0.5, 0.75) + [(2, "thi", 0.8), (2.25, "thi", 0.8), (2.5, "tlo", 0.85), (2.75, "tlo", 0.85),
                                                                            (3, "thi", 0.9), (3.25, "tlo", 0.9), (3.5, "tlo", 0.95), (3.75, "tlo", 1.0)]},
        "B": {"name": "Abanico y bajada (2 compases)", "len": 8,
              "events": [(0, "thi", 0.7), (0.75, "thi", 0.6), (1.5, "tlo", 0.7), (2, "thi", 0.7), (2.75, "thi", 0.6), (3.5, "tlo", 0.75)]
              + _ev("thi", [4 + k / 4 for k in range(8)], 0.55, 0.85) + _ev("tlo", [6 + k / 4 for k in range(8)], 0.8, 1.0)},
        "C": {"name": "Corto: tres golpes y redoble", "len": 4,
              "events": [(0, "thi", 0.8), (1.5, "thi", 0.8), (2, "tlo", 0.85)] + _alt([3 + k / 8 for k in range(8)], "thi", "tlo", 0.6, 1.0)},
    }},
}
FILL_DEFAULT_DUCK = {"kick": "drums", "snare": "drums", "dembow": "drums", "hats": "none", "timbal": "drums"}


def fill_pattern(inst, pid):
    spec = FILLS.get(inst) or FILLS["kick"]
    if spec is FILLS["kick"]:
        return kick_pattern(pid)
    pat = spec["patterns"].get(pid) or spec["patterns"][spec["default"]]
    if pat["events"] is None:   # «acelera parejo»: se calcula al usarlo
        voice, n = pat["accel"]
        pat["events"] = _ev(voice, _accel_beats(n, 0.5, 0.0625), 0.5, 1.0)
    return pat


def fill_events(inst, pid, length_beats=None):
    """Golpes del remate (beat, voz, intensidad) para un largo dado, con el golpe final fijo al final:
    más corto = suena solo el final del patrón; más largo = se repite su primer compás adelante."""
    if (inst or "kick") == "kick":
        times, total = kick_times(pid, length_beats)
        return [(t, "kick", 0.8 + 0.2 * t / total) for t in times], total
    pat = fill_pattern(inst, pid)
    plen, ev = pat["len"], pat["events"]
    total = float(length_beats or plen)
    if total <= plen:
        cut = plen - total
        out = [(b - cut, v, g) for b, v, g in ev if b >= cut - 1e-9]
    else:
        extra = total - plen
        base = [e for e in ev if e[0] < 4] or [(0, ev[0][1], 0.6)]
        out = [(k * 4 + b, v, g * 0.85) for k in range(int(np.ceil(extra / 4))) for b, v, g in base if k * 4 + b < extra - 1e-9]
        out += [(b + extra, v, g) for b, v, g in ev]
    return out, total


def synth_hat(n=None, seed=3):
    """Hi-hat cerrado sintético (por si la canción no tiene hi-hats claros)."""
    n = n or int(0.09 * SR)
    rng = np.random.default_rng(seed)
    x = rng.standard_normal(n).astype(np.float32)
    x = highpass(highpass(x, 7000), 7000) * np.exp(-np.arange(n) / (0.018 * SR)).astype(np.float32)
    x /= np.abs(x).max() + 1e-9
    return np.stack([x, x]) * 0.7


def synth_timbal(high=True, n=None):
    """Timbal sintético: parche metálico (parciales inarmónicos con caída de tono) y golpe del palo."""
    n = n or int(0.45 * SR)
    t = np.arange(n) / SR
    f0 = 430.0 if high else 300.0
    glide = 1 + 0.06 * np.exp(-t / 0.012)                 # el tono cae un poco justo después del golpe
    x = np.zeros(n, np.float64)
    for ratio, amp, dec in ((1.0, 1.0, 0.22), (1.51, 0.55, 0.12), (2.13, 0.35, 0.08), (2.72, 0.22, 0.05), (3.4, 0.12, 0.035)):
        ph = 2 * np.pi * np.cumsum(f0 * ratio * glide) / SR
        x += amp * np.sin(ph) * np.exp(-t / dec)
    rng = np.random.default_rng(5 if high else 6)
    stick = lowpass(highpass(rng.standard_normal(n).astype(np.float32), 1800), 6000) * np.exp(-t / 0.004)
    x = x / (np.abs(x).max() + 1e-9) + 0.12 * stick / (np.abs(stick).max() + 1e-9)
    x = (x / (np.abs(x).max() + 1e-9) * 0.9).astype(np.float32)
    return np.stack([x, x])


def gen_fill(hits, beat_len, inst, pid, length_beats=None):
    """Remate con cualquier instrumento: `hits` = {voz: audio}. Cada golpe dura hasta el siguiente de
    la misma voz. Al final, el golpe fuerte en el «1». Devuelve (audio, muestra donde cae el remate)."""
    spec = FILLS.get(inst) or FILLS["kick"]
    events, total = fill_events(inst, pid, length_beats)
    events = sorted(events + [(total, v, 1.1 if v == "kick" else 0.85) for v in spec["final"]])
    hits = {v: (punch(h) * (1.0 if inst == "kick" else 0.85) if v == "kick" else h / (np.abs(h).max() + 1e-9) * 0.7)
            for v, h in hits.items()}
    remate = int(round(total * beat_len))
    L = max(h.shape[1] for h in hits.values())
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


def _impulse(rt60, seed=7):
    """Respuesta al impulso sintética (ruido con caída exponencial, estéreo decorrelado):
    suena como una sala; más rt60 = sala más grande."""
    key = round(rt60, 2)
    if key not in _IR:
        n = int(rt60 * SR)
        t = np.arange(n, dtype=np.float32) / SR
        rng = np.random.default_rng(seed)
        ir = rng.standard_normal((2, n)).astype(np.float32) * np.exp(-6.9 * t / rt60)
        ir = onepole_lp(ir, 5500)                        # las salas apagan los agudos
        ir = np.pad(ir, ((0, 0), (int(0.02 * SR), 0)))   # pre-delay de 20 ms
        ir /= np.sqrt((ir ** 2).sum(axis=1, keepdims=True)) + 1e-9
        _IR[key] = ir
    return _IR[key]


def reverb(x, amt):
    from scipy.signal import oaconvolve
    ir = _impulse(1.2 + 2.0 * amt)
    src = highpass(x, 180)                               # sin graves, para que no embarre
    level = 0.18 + 0.32 * amt
    return np.stack([oaconvolve(src[c], ir[c]) for c in range(2)]).astype(np.float32) * level


def tempo_echo(x, beat_len, amt):
    """Eco sincronizado (corchea con puntillo) que rebota entre izquierda y derecha."""
    d = 0.75 * beat_len
    fb = 0.38 + 0.3 * amt
    level = 0.32 + 0.25 * amt
    reps = int(np.ceil(np.log(0.012) / np.log(fb)))
    n = x.shape[1]
    out = np.zeros((2, n + int(d * reps) + 1), np.float32)
    s = highpass(x, 250)
    for i in range(1, reps + 1):
        s = onepole_lp(s, max(1500, 8000 / i)) * fb
        p = int(round(i * d))
        pan = (1.0, 0.55) if i % 2 else (0.55, 1.0)
        out[0, p:p + n] += s[0] * pan[0]
        out[1, p:p + n] += s[1] * pan[1]
    return out * level


SPACES = {"none", "reverb", "echo", "reverb_echo"}


def space(x, kind, amt, beat_len, tail):
    """Señal húmeda (sin la seca) de largo len(x) + tail."""
    n = x.shape[1]
    out = np.zeros((2, n + tail), np.float32)
    amt = float(np.clip(amt, 0, 1))
    if kind in ("reverb", "reverb_echo"):
        r = reverb(x, amt)
        m = min(r.shape[1], out.shape[1])
        out[:, :m] += r[:, :m]
    if kind in ("echo", "reverb_echo"):
        e = tempo_echo(x, beat_len, amt)
        m = min(e.shape[1], out.shape[1])
        out[:, :m] += e[:, :m] * (0.8 if kind == "reverb_echo" else 1.0)
    return out


# ---------------------------------------------------------------- efectos generados
def _noise(n, seed=0):
    rng = np.random.default_rng(seed)
    return rng.standard_normal((2, n)).astype(np.float32) * 0.25


def gen_riser(n):
    t = np.linspace(0, 1, n, dtype=np.float32)
    x = sweep(_noise(n, 1), 300, 9000, "hp", curve=t) + sweep(_noise(n, 2), 400, 16000, "lp", curve=t) * 0.6
    tone = np.sin(2 * np.pi * np.cumsum(200 + 1800 * t ** 2) / SR).astype(np.float32) * 0.15
    x += tone[None]
    return (x * t ** 2 * 1.2).astype(np.float32)


def gen_downlifter(n):
    t = np.linspace(0, 1, n, dtype=np.float32)
    x = sweep(_noise(n, 3), 12000, 300, "lp", curve=t)
    return (x * (1 - t) ** 2 * 1.4).astype(np.float32)


def gen_impact(n):
    t = np.arange(n, dtype=np.float32) / SR
    boom = np.sin(2 * np.pi * np.cumsum(np.maximum(35, 120 * np.exp(-t * 8))) / SR) * np.exp(-t * 2.5)
    hit = sweep(_noise(n, 4), 8000, 800, "lp") * np.exp(-t * 6)
    return (boom[None] * 0.9 + hit * 1.5).astype(np.float32)


def gen_subdrop(n):
    t = np.arange(n, dtype=np.float32) / SR
    f = 30 + 60 * np.exp(-t * 2.2)
    x = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 1.2) * 0.9
    return np.stack([x, x]).astype(np.float32)


def _geom_intervals(span, d_end, d_start):
    """Intervalos (en orden) de una serie geométrica que termina exactamente en `d_end`,
    suma `span` y cuyo primer intervalo queda lo más cerca posible de `d_start`."""
    if span <= d_end * 1.01:
        return [float(span)]
    best = None
    hi0 = span / d_end + 1
    for m in range(2, 400):
        lo, hi = 1e-6, hi0
        for _ in range(80):  # resolver q: d_end * (1 + q + ... + q^(m-1)) = span
            q = (lo + hi) / 2
            if q > 1 and m * np.log(q) > 600:
                s = np.inf
            else:
                s = d_end * m if abs(q - 1) < 1e-9 else d_end * (q ** m - 1) / (q - 1)
            lo, hi = (q, hi) if s < span else (lo, q)
        first = d_end * q ** (m - 1)
        err = abs(np.log(first / d_start))
        if best is None or err < best[0]:
            best = (err, m, q)
    _, m, q = best
    return [d_end * q ** j for j in range(m)][::-1]


def gen_repeat(hit, beat, span, direction="slow"):
    """Repetición de un sonido corto que se frena (rápido → 1 beat) o acelera (1 beat → rápido).
    El último intervalo termina exactamente al final (donde entra la canción)."""
    if direction == "slow":
        iv = _geom_intervals(span, beat, beat / 16)
    else:
        iv = _geom_intervals(span, beat / 16, beat)
    n_out = int(round(span))
    out = np.zeros((2, n_out + 1), np.float32)
    pos, n = 0.0, len(iv)
    for i, d in enumerate(iv):
        L = int(max(32, min(hit.shape[1], d)))
        seg = hit[:, :L].copy()
        fi, fo = min(32, L // 4), min(220, L // 3)
        seg[:, :fi] *= np.linspace(0, 1, fi, dtype=np.float32)
        seg[:, L - fo:] *= np.linspace(1, 0, fo, dtype=np.float32)
        g = 1.0 if direction == "slow" else 0.55 + 0.45 * i / max(1, n - 1)
        p = int(round(pos))
        m = max(0, min(L, out.shape[1] - p))
        out[:, p:p + m] += seg[:, :m] * g
        pos += d
    return out[:, :n_out]


GENERATED = {
    "riser": ("Riser (sube)", gen_riser, "end"),
    "downlifter": ("Downlifter (baja)", gen_downlifter, "start"),
    "impact": ("Impacto", gen_impact, "start"),
    "subdrop": ("Sub drop", gen_subdrop, "start"),
}
