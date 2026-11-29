"""Time-stretch y pitch-shift con Rubber Band (pylibrb), con caché en memoria.

- Ratio constante → modo offline (máxima calidad, timing exacto).
- Mapa variable (rampas de tempo) → modo realtime cambiando el ratio trozo a trozo,
  con compensación de latencia calibrada (error medido < 3 ms en rampas 95↔128 BPM).
"""
import threading
from collections import OrderedDict

import numpy as np
from pylibrb import Option, RubberBandStretcher

from .audio import SR

RAMP_LAG = -1800          # muestras; calibrado con trenes de clicks (ver pruebas)
_CHUNK = 1 << 16
_RT_CHUNK = 512


def _opts(quality, formant, realtime=False):
    o = Option.PROCESS_REALTIME if realtime else Option.PROCESS_OFFLINE
    o |= Option.ENGINE_FINER if quality == "high" else Option.ENGINE_FASTER
    o |= Option.TRANSIENTS_CRISP | Option.CHANNELS_TOGETHER
    if formant:
        o |= Option.FORMANT_PRESERVED
    return o


def stretch_const(x, ratio, semis=0.0, formant=False, quality="high"):
    """x: [C, N] float32. ratio = duración_salida / duración_entrada."""
    x = np.ascontiguousarray(x, dtype=np.float32)
    C, n = x.shape
    rb = RubberBandStretcher(SR, C, _opts(quality, formant), float(ratio), float(2 ** (semis / 12)))
    rb.set_expected_input_duration(n)
    rb.set_max_process_size(_CHUNK)
    for i in range(0, n, _CHUNK):
        rb.study(np.ascontiguousarray(x[:, i:i + _CHUNK]), final=i + _CHUNK >= n)
    outs = []
    for i in range(0, n, _CHUNK):
        rb.process(np.ascontiguousarray(x[:, i:i + _CHUNK]), final=i + _CHUNK >= n)
        a = rb.available()
        if a > 0:
            outs.append(rb.retrieve(a))
    while (a := rb.available()) > 0:
        outs.append(rb.retrieve(a))
    return np.concatenate(outs, axis=1) if outs else np.zeros((C, 0), np.float32)


def stretch_map(x, src_pts, out_pts, semis=0.0, formant=False, quality="high"):
    """Estira siguiendo un mapa monótono src→out (en muestras, ambos empezando en 0)."""
    x = np.ascontiguousarray(x, dtype=np.float32)
    C, n = x.shape
    sp, op = np.asarray(src_pts, float), np.asarray(out_pts, float)
    slope = (op[-1] - op[-2]) / (sp[-1] - sp[-2])

    def M(s):
        if s <= sp[-1]:
            return float(np.interp(s, sp, op))
        return float(op[-1] + (s - sp[-1]) * slope)

    rb = RubberBandStretcher(SR, C, _opts(quality, formant, realtime=True), 1.0, float(2 ** (semis / 12)))
    rb.set_max_process_size(_RT_CHUNK * 4)
    pad, delay = rb.get_preferred_start_pad(), rb.get_start_delay()
    xin = np.concatenate([np.zeros((C, pad), np.float32), x], axis=1)
    outs, pos = [], -pad
    for i in range(0, xin.shape[1], _RT_CHUNK):
        c = min(_RT_CHUNK, xin.shape[1] - i)
        a, b = max(pos + RAMP_LAG, 0), max(pos + c + RAMP_LAG, 0)
        r = (M(b) - M(a)) / (b - a) if b > a else (op[1] - op[0]) / (sp[1] - sp[0])
        rb.time_ratio = float(max(0.05, r))
        rb.process(np.ascontiguousarray(xin[:, i:i + c]), final=i + c >= xin.shape[1])
        pos += c
        av = rb.available()
        if av > 0:
            outs.append(rb.retrieve(av))
    while (av := rb.available()) > 0:
        outs.append(rb.retrieve(av))
    y = np.concatenate(outs, axis=1) if outs else np.zeros((C, 0), np.float32)
    return y[:, delay:]


# ---------------------------------------------------------------- caché
class _Cache:
    def __init__(self, max_bytes=900 * 1024 * 1024):
        self.d = OrderedDict()
        self.bytes = 0
        self.max = max_bytes
        self.lock = threading.Lock()

    def get(self, k):
        with self.lock:
            v = self.d.get(k)
            if v is not None:
                self.d.move_to_end(k)
            return v

    def put(self, k, v):
        with self.lock:
            if k in self.d:
                return
            self.d[k] = v
            self.bytes += v.nbytes
            while self.bytes > self.max and len(self.d) > 1:
                _, old = self.d.popitem(last=False)
                self.bytes -= old.nbytes


cache = _Cache()


def stretch_cached(key, x_fn, src_pts, out_pts, semis=0.0, formant=False, quality="high"):
    """`x_fn()` entrega el audio de entrada solo si no está en caché."""
    k = (key, tuple(np.round(src_pts, 1)), tuple(np.round(out_pts, 1)), round(semis, 3), formant, quality)
    y = cache.get(k)
    if y is not None:
        return y
    x = x_fn()
    sp, op = np.asarray(src_pts, float), np.asarray(out_pts, float)
    r = np.diff(op) / np.diff(sp)
    if np.allclose(r, r[0], rtol=1e-5):
        y = stretch_const(x, op[-1] / sp[-1] if sp[-1] > 0 else r[0], semis, formant, quality)
    else:
        y = stretch_map(x, sp, op, semis, formant, quality)
    cache.put(k, y)
    return y
