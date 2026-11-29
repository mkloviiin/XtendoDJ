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
def _biquad(kind, f, q=0.8):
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
}


def sweep(x, f0, f1, kind, curve=None, chunk=256):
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
        b, a = _biquad(kind, f)
        y[:, i:i + chunk], zi = lfilter(b, a, x[:, i:i + chunk], axis=1, zi=zi)
    return y


def apply_filter(x, name, curve=None):
    if name not in FILTERS:
        return x
    kind, f0, f1 = FILTERS[name]
    return sweep(x, f0, f1, kind, curve)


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
