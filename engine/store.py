"""Análisis (stems + beats + grilla + tonalidad), caché en disco y pistas en memoria."""
import hashlib
import json
import math
import os
import shutil
import threading
import time
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import soundfile as sf

from . import music, rbgrid
from .audio import SR, decode, read_tags
from .dsp import STEMS, band_peaks, peaks

CACHE_VERSION = 1
ROOT = Path(__file__).resolve().parent.parent
CACHE = Path(os.environ.get("XTENDODJ_CACHE") or ROOT / "cache")   # (otra carpeta: para pruebas)
MAX_TRACKS = 4
# Cada análisis guarda los 4 stems en FLAC (sin pérdida). La mezcla no se guarda: se vuelve a leer del archivo
# original al abrir la canción (es el mismo audio; las cachés anteriores pueden traer mix.flac).
FLAC_LEVEL = 0.625   # nivel 5 de FLAC: ~15 % más chico que el 0 y se comprime mientras la GPU detecta los beats

_gpu_lock = threading.Lock()
_models = {}


# ---------------------------------------------------------------- modelos
def _device():
    import torch
    return "cuda" if torch.cuda.is_available() else "cpu"


def _demucs():
    if "demucs" not in _models:
        from demucs.pretrained import get_model
        m = get_model("htdemucs")
        m.eval()
        m.to(_device())
        _models["demucs"] = m
    return _models["demucs"]


def _beat_tracker():
    if "beats" not in _models:
        from beat_this.inference import Audio2Beats
        _models["beats"] = Audio2Beats(checkpoint_path="final0", device=_device(), dbn=False)
    return _models["beats"]


def warmup():
    """Carga los modelos en la GPU por adelantado."""
    with _gpu_lock:
        _demucs()
        _beat_tracker()
    import librosa  # noqa: F401  (la primera carga es lenta)


class _BatchPool:
    """Para demucs.apply_model: en vez de pasar los trozos de la canción por el modelo de a uno, los junta
    de a `bs` (todos rellenados al mismo largo) y los procesa juntos en la GPU. Mismo resultado, más rápido.
    Con `half`, la GPU calcula en media precisión (fp16): la diferencia con fp32 queda unos 60 dB por debajo de
    la señal, inaudible."""

    def __init__(self, bs, half=False):
        self.bs, self.half, self.jobs, self.out = bs, half, [], {}

    def submit(self, fn, model, chunk, **kw):
        i = len(self.jobs)
        self.jobs.append((model, chunk, kw))
        pool = self

        class _Fut:
            def result(self_):
                if i not in pool.out:
                    pool._run_from(i)
                return pool.out.pop(i)
        return _Fut()

    @staticmethod
    def _valid(model, chunk, kw):
        from demucs.htdemucs import HTDemucs
        seg = kw.get("segment")
        if isinstance(model, HTDemucs) and seg is not None:
            return int(seg * model.samplerate)
        return model.valid_length(chunk.length) if hasattr(model, "valid_length") else chunk.length

    def _run_from(self, i):
        import torch
        import demucs.apply as dapply
        group = [j for j in range(i, min(len(self.jobs), i + self.bs)) if j not in self.out]
        model, _, kw = self.jobs[group[0]]
        x = torch.stack([self.jobs[j][1].padded(self._valid(*self.jobs[j]))[0] for j in group]).to(kw.get("device"))
        with torch.no_grad():
            with torch.autocast("cuda", dtype=torch.float16, enabled=self.half):
                y = model(x).float()
            if self.half and not torch.isfinite(y).all():   # por si fp16 se desborda: ese lote en fp32
                y = model(x)
        for k, j in enumerate(group):
            self.out[j] = dapply.center_trim(y[k:k + 1], self.jobs[j][1].length)

    def shutdown(self, wait=True, cancel_futures=False):
        self.jobs.clear()
        self.out.clear()


def _gpu_plan():
    """Cuántos trozos procesar juntos y si usar fp16, según la tarjeta de video de este PC.
    Cada trozo extra ocupa unos 0,35 GB de memoria de video; más de 4 ya no acelera."""
    import torch
    if not torch.cuda.is_available():
        return 1, False
    free, _ = torch.cuda.mem_get_info()
    bs = int((free / 2**30 - 1.2) / 0.4) + 1   # deja margen para el resto (beats, otras apps)
    half = torch.cuda.get_device_capability()[0] >= 7   # núcleos tensor (RTX 20xx en adelante)
    return max(1, min(4, bs)), half


def separate(mix, cb=None):
    import torch
    import demucs.apply as dapply

    model = _demucs()
    wav = torch.from_numpy(mix)
    ref = wav.mean(0)
    mean, std = ref.mean(), ref.std() + 1e-8
    x = ((wav - mean) / std)[None]

    class _Prog:  # engancha la barra de progreso interna de demucs
        def __init__(self, it, **kw):
            self.it = list(it)

        def __iter__(self):
            n = max(1, len(self.it))
            for i, f in enumerate(self.it):
                if cb:
                    cb(i / n)
                yield f

    bs, half = _gpu_plan()
    orig = dapply.tqdm
    dapply.tqdm = type("T", (), {"tqdm": _Prog})
    try:
        while True:
            pool = _BatchPool(bs, half) if (bs > 1 or half) else None
            try:
                with torch.no_grad():
                    out = dapply.apply_model(model, x, device=_device(), shifts=1, split=True,
                                             overlap=0.25, progress=True, pool=pool)[0]
                break
            except torch.cuda.OutOfMemoryError:   # poca memoria de video libre: lotes más chicos
                torch.cuda.empty_cache()
                if bs == 1 and not half:
                    raise RuntimeError("La tarjeta de video se quedó sin memoria. Cierra otros programas que la usen "
                                       "(juegos, editores de video) y vuelve a intentar.")
                bs, half = (bs // 2, half) if bs > 1 else (1, False)
    finally:
        dapply.tqdm = orig
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    out = out * std + mean
    return {name: out[i].numpy().astype(np.float32) for i, name in enumerate(model.sources)}


def detect_beats(mix):
    mono = mix.mean(axis=0).astype(np.float32)
    beats, downbeats = _beat_tracker()(mono, SR)
    return np.asarray(beats, float), np.asarray(downbeats, float)


# ---------------------------------------------------------------- grilla
def fit_grid(beats, downbeats):
    """Ajusta una grilla de tempo constante (ideal para reggaetón) a los beats detectados."""
    b = np.asarray(beats, float)
    if len(b) < 16:
        raise RuntimeError("No se detectaron suficientes beats en la canción.")
    d = np.diff(b)
    p = float(np.median(d))
    # Si el detector alterna entre half-time y tempo normal, quedarse con el pulso fino.
    for _ in range(2):
        if np.mean(np.abs(d - p / 2) < 0.12 * p / 2) > 0.15:
            p /= 2
    while 60 / p < 70:  # rango típico DJ (como rekordbox)
        p /= 2
    k = np.concatenate([[0.0], np.cumsum(np.round(d / p))])
    t0 = b[0]
    mask = np.ones(len(b), bool)
    res = np.zeros_like(b)
    for _ in range(5):
        A = np.stack([np.ones(mask.sum()), k[mask]], 1)
        (t0, p), *_ = np.linalg.lstsq(A, b[mask], rcond=None)
        k = np.round((b - t0) / p)
        res = b - (t0 + k * p)
        new = np.abs(res) < 0.12 * p
        if new.sum() < 16:
            break
        mask = new
    residual_ms = float(np.median(np.abs(res[mask])) * 1000)
    tempo = tempo_drift(b, k, res, p)
    dbs = np.asarray(downbeats, float)
    if len(dbs):
        kd = np.round((dbs - t0) / p).astype(int)
        phase = int(np.bincount(kd % 4, minlength=4).argmax())
    else:
        phase = 0
    return {"beat": float(p), "t0": float(t0), "phase": phase, "residual_ms": residual_ms, "tempo": tempo}


DRIFT_MS = 60    # si la grilla constante se corre más que esto en algún tramo, el tempo es variable


def tempo_drift(b, k, res, p):
    """¿El tempo varía? Compara los beats detectados con la grilla constante: si en alguna parte
    se van corriendo de a poco (no un golpe suelto), la canción tiene BPM variable.
    Devuelve el corrimiento máximo (ms), el rango de BPM por tramos y si conviene avisar."""
    ok = np.abs(res) < 0.25 * p
    kk, rr, bb = k[ok], res[ok], b[ok]
    out = {"variable": False, "drift_ms": 0.0, "lo": 60 / p, "hi": 60 / p}
    if len(kk) < 64:
        return out
    W = 32  # mediana móvil de 32 beats: ignora golpes sueltos y deja solo el corrimiento lento
    sm = np.array([np.median(rr[max(0, i - W // 2):i + W // 2]) for i in range(len(rr))])
    drift = float((np.percentile(sm, 97) - np.percentile(sm, 3)) * 1000)
    bpms = []
    for s in range(0, len(kk) - 64, 16):  # BPM local en tramos de 64 beats (16 compases)
        sl = slice(s, s + 64)
        if kk[sl][-1] - kk[sl][0] >= 48:
            bpms.append(60 / np.polyfit(kk[sl], bb[sl], 1)[0])
    if bpms:
        out["lo"], out["hi"] = float(np.percentile(bpms, 5)), float(np.percentile(bpms, 95))
    out["drift_ms"] = drift
    out["variable"] = drift > DRIFT_MS
    return out


def make_grid(base, duration, overrides=None):
    """Grilla constante. `overrides` = {} (automática), {bpm, downbeat} (manual)
    o {mult, shift} (formato antiguo)."""
    o = overrides or {}
    if "bpm" in o:
        p = 60.0 / float(o["bpm"])
        first_db = float(o["downbeat"])
        mult, shift = 1.0, 0
    else:
        mult, shift = o.get("mult", 1.0), o.get("shift", 0)
        p = base["beat"] / mult
        first_db = base["t0"] + base["phase"] * base["beat"] + shift * p
    bar = 4 * p
    g0 = first_db % bar
    n_bars = int(math.ceil((duration - g0) / bar))
    first_bar = -1 if g0 > 0.15 else 0  # compás de anacrusa solo si hay audio real antes del 1er beat
    return {"bpm": 60.0 / p, "beat": p, "bar": bar, "g0": g0, "n_bars": n_bars,
            "first_bar": first_bar, "mult": mult, "shift": shift,
            "manual": "bpm" in o, "anchor": first_db if "bpm" in o else None,
            # de dónde sale: auto (detectada), manual (ajustada en la app) o rekordbox
            "source": o.get("source") or ("manual" if "bpm" in o else "auto"), "rb": o.get("rb")}


def suggest(feat, grid, L=8):
    off = -grid["first_bar"]
    n = grid["n_bars"]
    d, ba = feat["drums"][off:], feat["bass"][off:]

    def best(lo, hi):
        bs, bst = None, -1e9
        for s in range(lo - lo % 4, hi - L + 1, 4):
            if s < 0:
                continue
            dd, bb = d[s:s + L], ba[s:s + L]
            if len(dd) < L:
                break
            score = dd.mean() + 0.6 * bb.mean() - 0.8 * dd.std() - 0.4 * bb.std() - 0.001 * s
            if score > bst:
                bs, bst = s, score
        return bs if bs is not None else max(0, min(lo, n - L))

    intro = best(0, n)
    outro = best(n // 2, n)
    strong = np.where(d >= 0.45)[0]
    song_end = int(strong[-1] + 1) if len(strong) else n
    # La canción empieza en el compás 1; si hay anacrusa, el render la superpone al bloque anterior.
    return {"intro_loop": {"start": int(intro), "bars": L},
            "outro_loop": {"start": int(outro), "bars": L},
            "song_start": 0,
            "song_end": int(min(n, max(song_end, 4)))}


# ---------------------------------------------------------------- pistas
def track_id(path):
    p = Path(path).resolve()
    st = p.stat()
    return hashlib.sha1(f"{p}|{st.st_size}|{st.st_mtime_ns}|{CACHE_VERSION}".encode()).hexdigest()[:16]


class Track:
    """Audio de la canción y sus stems en memoria como int16 (para ahorrar RAM)."""

    def __init__(self, tid, meta, sig, scale, chroma_frames):
        self.tid, self.meta, self.sig, self.scale = tid, meta, sig, scale
        self.chroma = chroma_frames
        self.n = sig["mix"].shape[1]
        self.refresh()

    @property
    def dir(self):
        return CACHE / self.tid

    def get(self, name, a, b):
        """Audio float32 [2, b-a] de una señal ('mix' o un stem)."""
        return self.sig[name][:, a:b].astype(np.float32) * self.scale[name]

    def slice(self, stems, s0, n):
        """Mezcla de stems con ganancias `stems` desde la muestra s0 (silencio fuera de rango)."""
        out = np.zeros((2, n), np.float32)
        a, b = max(s0, 0), min(s0 + n, self.n)
        if b <= a:
            return out
        gains = {k: float(stems.get(k, 0)) for k in STEMS}
        if all(abs(g - 1) < 1e-3 for g in gains.values()):
            out[:, a - s0:b - s0] = self.get("mix", a, b)
        else:
            for k, g in gains.items():
                if g > 0:
                    out[:, a - s0:b - s0] += g * self.get(k, a, b)
        return out

    def bar_features(self):
        g = self.grid
        bar_s = g["bar"] * SR
        db = {k: [] for k in self.sig}
        for i in range(g["first_bar"], g["n_bars"]):
            a = max(0, int(round(g["g0"] * SR + i * bar_s)))
            b = min(self.n, int(round(g["g0"] * SR + (i + 1) * bar_s)))
            for k in self.sig:
                if b - a < 100:
                    db[k].append(-120.0)
                else:
                    seg = self.get(k, a, b)
                    db[k].append(10 * np.log10(np.mean(seg * seg) + 1e-12))
        ref = float(np.percentile(db["mix"], 95))
        return {k: np.clip((np.array(v) - ref + 30) / 30, 0, 1) for k, v in db.items()}

    def clean_loop(self, L=2, steps=32):
        """Base limpia: los L compases (alineados a la frase de la intro) cuya batería más se parece al patrón
        típico de la canción. Los compases con remate, platillo o corte se apartan de ese patrón."""
        g, f = self.grid, self.features
        lo = self.suggest["intro_loop"]["start"]
        off, bar_s = -g["first_bar"], g["bar"] * SR
        idx, pats, lvls = [], [], []
        for i in range(g["first_bar"], g["n_bars"]):
            if f["drums"][i + off] < 0.5:
                continue
            a = int(round(g["g0"] * SR + i * bar_s))
            b = int(round(a + bar_s))
            if a < 0 or b > self.n:
                continue
            x = self.get("drums", a, b).mean(axis=0)
            n = len(x) // steps
            e = np.sqrt((x[:n * steps].reshape(steps, n) ** 2).mean(axis=1)) + 1e-9
            pats.append(20 * np.log10(np.maximum(e / e.max(), 1e-3)))   # dónde caen los golpes (en fusas)
            lvls.append(20 * np.log10(np.sqrt((x ** 2).mean()) + 1e-9))
            idx.append(i)
        if len(idx) < L + 2:
            return {"start": lo, "bars": L}
        P, lv = np.array(pats), np.array(lvls)
        dev = np.sqrt(((P - np.median(P, axis=0)) ** 2).mean(axis=1)) / 10 + np.abs(lv - np.median(lv)) / 6
        d = dict(zip(idx, dev))
        best, bs = lo, 1e9
        for s in idx:
            if (s - lo) % 2 or not all(s + k in d for k in range(L)):
                continue
            sc = sum(d[s + k] for k in range(L)) + 0.01 * abs(s - lo)   # a igualdad, cerca de la intro
            if sc < bs:
                best, bs = s, sc
        return {"start": int(best), "bars": L}

    def refine(self, base):
        """Afina la grilla automática al inicio real de los golpes: el detector trabaja a 20 ms
        por cuadro, así que la grilla puede quedar algunos ms corrida respecto del bombo."""
        p, t0 = base["beat"], base["t0"]
        k0 = int(np.ceil((0.5 - t0) / p))
        k1 = int((self.meta["duration"] - 0.5 - t0) / p)
        ks = np.unique(np.linspace(k0, k1, min(160, max(0, k1 - k0))).astype(int))
        pts = []
        for k in ks:
            t = t0 + k * p
            s = self.snap_onset(t, win=0.03)
            if abs(s - t) < 0.028:
                pts.append((k, s))
        if len(pts) < 24:
            return base
        k, s = np.array(pts, float).T
        mask = np.ones(len(k), bool)
        for _ in range(4):  # ajuste robusto: descarta golpes que no son el beat
            A = np.stack([np.ones(mask.sum()), k[mask]], 1)
            (a, b), *_ = np.linalg.lstsq(A, s[mask], rcond=None)
            res = s - (a + b * k)
            mad = np.median(np.abs(res[mask])) + 1e-4
            mask = np.abs(res) < max(0.004, 3 * mad)
            if mask.sum() < 16:
                return base
        if abs(b / p - 1) > 0.002:      # el tempo no debería cambiar casi nada
            b = p
            a = float(np.median(s[mask] - k[mask] * p))
        return {**base, "beat": float(b), "t0": float(a),
                "refined_ms": float((a - t0) * 1000), "refine_hits": int(mask.sum())}

    def refresh(self):
        self.base = self.refine(fit_grid(self.meta["beats"], self.meta["downbeats"]))
        self.grid = make_grid(self.base, self.meta["duration"], self.meta.get("overrides"))
        self.features = self.bar_features()
        self.suggest = suggest(self.features, self.grid)
        self.suggest["clean_loop"] = self.clean_loop()
        g = self.grid
        bc = music.bar_chroma(self.chroma, g, g["first_bar"], g["n_bars"])
        self.suggest["hook"] = music.find_hook(self.features, bc, g)
        self.sections = music.sections(self.features, bc, g, self.suggest["hook"])
        self.suggest["pickup"] = self.pickup()

    def pickup(self):
        """Lo que suena antes del compás 1 (en el compás 0): cuántos beats dura. Si es una entrada corta
        (hasta 2 beats, un "yeah" o una anacrusa de la voz), por defecto suena encima del final del bloque
        anterior; si es más largo es música de verdad y por defecto no suena (la canción parte en el 1)."""
        g = self.grid
        n0 = int(g["g0"] * SR)
        if g["first_bar"] != -1 or n0 < 256:
            return None
        x = np.abs(self.get("mix", 0, n0)).max(axis=0)
        ref = np.abs(self.get("mix", n0, min(self.n, n0 + int(4 * g["bar"] * SR)))).max(initial=0.0)
        loud = np.flatnonzero(x > max(0.01, 0.1 * ref))
        if not len(loud):
            return None
        beats = (n0 - loud[0]) / SR / g["beat"]
        return {"beats": round(float(beats), 3), "auto": bool(beats <= 2.0)}

    def set_overrides(self, overrides):
        self.meta["overrides"] = overrides
        (self.dir / "meta.json").write_text(json.dumps(self.meta, indent=1), encoding="utf-8")
        self.refresh()

    def manual(self):
        """(bpm, tiempo de un downbeat) de la grilla actual."""
        o = self.meta.get("overrides") or {}
        if "bpm" in o:
            return float(o["bpm"]), float(o["downbeat"])
        return self.grid["bpm"], self.grid["g0"]

    def set_manual(self, bpm, downbeat):
        self.set_overrides({"bpm": float(bpm), "downbeat": float(downbeat)})

    def use_rekordbox(self, custom=None):
        """Usa la grilla que rekordbox tiene para esta canción. Devuelve sus datos o None."""
        r = rbgrid.find(self.meta["path"], self.meta["duration"], custom)
        if r is None:
            return None
        self.set_overrides({"bpm": r["bpm"], "downbeat": r["downbeat"], "source": "rekordbox",
                            "rb": {k: r[k] for k in ("dynamic", "drift_ms", "bpm_lo", "bpm_hi", "offset_ms")},
                            "markers": r["markers"]})
        return r

    def auto_rekordbox(self, custom=None):
        """La primera vez que se abre una canción: si rekordbox ya tiene su grilla, usarla."""
        if self.meta.get("rb_checked"):
            return None
        self.meta["rb_checked"] = True
        if self.meta.get("overrides"):
            (self.dir / "meta.json").write_text(json.dumps(self.meta, indent=1), encoding="utf-8")
            return None
        try:
            r = self.use_rekordbox(custom)
        except Exception:
            r = None
        if r is None:
            (self.dir / "meta.json").write_text(json.dumps(self.meta, indent=1), encoding="utf-8")
        return r

    def rekordbox_available(self, custom=None):
        try:
            return Path(self.meta["path"]).name.lower() in rbgrid.index(custom)
        except Exception:
            return False

    def snap_onset(self, t, win=0.07):
        """Inicio exacto del golpe (bombo) más marcado cerca de `t` (±win s)."""
        a, b = max(0, int((t - win) * SR)), min(self.n, int((t + win) * SR))
        if b - a < 256:
            return t
        x = np.abs(self.get("drums", a, b)).max(axis=0)
        if x.max() < 1e-3:
            x = np.abs(self.get("mix", a, b)).max(axis=0)
        hop = 32
        env = x[: len(x) // hop * hop].reshape(-1, hop).max(axis=1)
        env = np.convolve(env, np.ones(3) / 3, mode="same")
        i = int(np.argmax(np.diff(env)))
        return (a + i * hop) / SR

    def info(self):
        return {"tid": self.tid, "title": self.meta["tags"]["title"], "artist": self.meta["tags"]["artist"],
                "filename": Path(self.meta["path"]).name, "path": self.meta["path"],
                "duration": self.meta["duration"], "grid": self.grid, "suggest": self.suggest,
                "sections": self.sections, "key": self.meta.get("key"),
                "residual_ms": self.base["residual_ms"], "tempo": self.tempo_info()}

    def tempo_info(self):
        """Tempo variable, expresado en el BPM de la grilla actual (por si se usó ×2 o ÷2)."""
        t = dict(self.base.get("tempo") or {"variable": False, "drift_ms": 0.0})
        if "lo" in t:
            r = self.grid["bpm"] / (60.0 / self.base["beat"])
            r = min((0.5, 1.0, 2.0), key=lambda x: abs(x - r))
            t["lo"], t["hi"] = t["lo"] * r, t["hi"] * r
        rb = self.grid.get("rb")
        if rb and rb.get("dynamic"):   # rekordbox también la analizó con tempo variable
            t.update(variable=True, lo=rb["bpm_lo"], hi=rb["bpm_hi"], drift_ms=max(t.get("drift_ms", 0), rb["drift_ms"]), rekordbox=True)
        return t


_tracks = OrderedDict()
_tracks_lock = threading.Lock()


def _write_scaled(path, x):
    scale = max(1.0, float(np.abs(x).max()))
    sf.write(str(path), (x / scale).T, SR, subtype="PCM_16", compression_level=FLAC_LEVEL)
    return scale


def _to16(x):
    """Audio float [-1, 1] a int16, igual que al guardarlo en un FLAC de 16 bits (±1 bit)."""
    return np.ascontiguousarray(np.clip(np.round(x * 32768.0), -32768, 32767).astype(np.int16))


def _mix_from_source(meta):
    """La mezcla de una canción ya analizada, leída de su archivo original."""
    src = Path(meta["path"])
    if not src.exists() or ("size" in meta and src.stat().st_size != meta["size"]):
        raise RuntimeError(f"No encuentro el archivo original de «{src.stem}» (estaba en {src.parent}). "
                           "Si lo moviste o le cambiaste el nombre, ábrelo desde su carpeta nueva.")
    return _to16(decode(src))


def _harmonic(stems):
    return (stems["other"] + stems["bass"] + 0.5 * stems["vocals"]).mean(axis=0)


MOVED = CACHE / "moved.json"   # canciones que cambiaron de carpeta: {id nuevo: id del análisis que ya tenían}


def _duration(path):
    try:
        import mutagen
        return float(mutagen.File(str(path)).info.length)
    except Exception:
        return None


def find_moved(path, tid):
    """Una canción que se movió o cuya carpeta se renombró: su análisis (y su proyecto guardado) siguen sirviendo.
    Se busca un análisis cuyo archivo ya no existe, con el mismo nombre y el mismo largo. Devuelve su id o None."""
    try:
        moved = json.loads(MOVED.read_text(encoding="utf-8"))
    except Exception:
        moved = {}
    old = moved.get(tid)
    if old and (CACHE / old / "meta.json").exists():
        return old
    dur, st = None, path.stat()
    for m in CACHE.glob("*/meta.json"):
        try:
            meta = json.loads(m.read_text(encoding="utf-8"))
        except Exception:
            continue
        op = Path(meta.get("path", ""))
        if op.name.lower() != path.name.lower() or op.exists():
            continue
        if "size" in meta:
            if meta["size"] != st.st_size:
                continue
        else:
            dur = dur if dur is not None else _duration(path)
            if dur is None or abs(dur - meta.get("duration", -9)) > 0.5:
                continue
        old = m.parent.name
        meta.update(path=str(path.resolve()), size=st.st_size)
        m.write_text(json.dumps(meta, indent=1), encoding="utf-8")
        moved[tid] = old
        MOVED.write_text(json.dumps(moved, indent=1), encoding="utf-8")
        _tracks.pop(old, None)
        return old
    return None


def analyze(path, cb=lambda p, m: None):
    path = Path(path)
    if not path.exists():
        raise RuntimeError("El archivo no existe.")
    tid = track_id(path)
    d = CACHE / tid
    if (d / "meta.json").exists():
        touch(tid, force=True)
        cb(1.0, "Listo (desde caché)")
        return tid
    old = find_moved(path, tid)
    if old:
        touch(old, force=True)
        cb(1.0, "Listo (la canción cambió de carpeta; se usa su análisis anterior)")
        return old
    tid = _from_gone(path, tid)   # su análisis se borró para ahorrar espacio: se rehace con el mismo id
    d = CACHE / tid
    _busy.add(tid)
    try:
        return _analyze(path, tid, d, cb)
    finally:
        _busy.discard(tid)


def _analyze(path, tid, d, cb):
    d.mkdir(parents=True, exist_ok=True)
    cb(0.02, "Decodificando audio…")
    mix = decode(path)
    # La GPU separa; después, mientras la GPU detecta los beats, el procesador ya calcula la tonalidad,
    # comprime los stems a FLAC y dibuja las ondas (en paralelo, no uno tras otro).
    with ThreadPoolExecutor(6) as ex:
        fpk_mix = ex.submit(lambda: {"mix": peaks(mix).tolist(), **{k: v.tolist() for k, v in band_peaks(mix).items()}})
        with _gpu_lock:
            cb(0.05, "Separando stems (voz, batería, bajo, otros)…")
            stems = separate(mix, lambda f: cb(0.05 + 0.75 * f, "Separando stems (voz, batería, bajo, otros)…"))
            fch = ex.submit(lambda: music.chroma(_harmonic(stems)))
            futs = {k: ex.submit(_write_scaled, d / f"{k}.flac", v) for k, v in stems.items()}
            fpk = ex.submit(lambda: {k: peaks(v).tolist() for k, v in stems.items()})
            cb(0.81, "Detectando beats y compases…")
            beats, downbeats = detect_beats(mix)
        cb(0.86, "Detectando tonalidad y guardando…")
        base = fit_grid(beats, downbeats)
        ch = fch.result()
        key = music.detect_key(ch)
        scales = {k: f.result() for k, f in futs.items()}
        pk = {**fpk_mix.result(), **fpk.result()}
    np.save(d / "chroma.npy", ch.astype(np.float16))
    (d / "peaks.json").write_text(json.dumps(pk), encoding="utf-8")
    meta = {"version": CACHE_VERSION, "path": str(path.resolve()), "size": path.stat().st_size, "duration": mix.shape[1] / SR,
            "tags": read_tags(path), "beats": beats.tolist(), "downbeats": downbeats.tolist(),
            "base_grid": base, "stem_scale": scales, "key": key, "overrides": {}}
    (d / "meta.json").write_text(json.dumps(meta, indent=1), encoding="utf-8")
    touch(tid, force=True)
    (d / ".v2").touch()   # formato nuevo: no hay que compactarlo
    cb(0.97, "Cargando…")
    get(tid, mix16=_to16(mix))
    cb(1.0, "Listo")
    return tid


# ---------------------------------------------------------------- espacio en disco
GB = 2 ** 30
GONE = CACHE / "gone.json"   # análisis borrados para ahorrar espacio: {id: {path, size}} (para rehacerlos con el mismo id)
_busy = set()                # análisis en curso (no se borran)
_touched = {}
_clean_lock = threading.Lock()


def _read_json(f, default):
    try:
        return json.loads(f.read_text(encoding="utf-8"))
    except Exception:
        return default


def _write_json(f, data):
    tmp = f.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=1), encoding="utf-8")
    os.replace(tmp, f)


def touch(tid, force=False):
    """Anota que la canción se usó ahora (el archivo «used» de su análisis); la limpieza borra lo que no se usa."""
    now = time.time()
    if not force and now - _touched.get(tid, 0) < 600:
        return
    _touched[tid] = now
    try:
        (CACHE / tid / "used").touch()
    except OSError:
        pass


def last_used(d):
    try:
        return (d / "used").stat().st_mtime
    except OSError:   # cachés anteriores: lo último que se escribió (al analizarla o al cambiar su grilla)
        return max((f.stat().st_mtime for f in d.iterdir()), default=0.0)


def _entries():
    out = []
    for d in CACHE.iterdir():
        m = d / "meta.json"
        if not d.is_dir() or not m.exists():
            continue
        meta = _read_json(m, None)
        if not meta:
            continue
        src = Path(meta.get("path", ""))
        out.append({"d": d, "tid": d.name, "size": sum(f.stat().st_size for f in d.iterdir() if f.is_file()),
                    "used": last_used(d), "path": str(src), "exists": src.is_file(), "meta": meta})
    return out


def _remove(e, gone):
    if e["exists"]:   # se puede volver a analizar: se anota de qué archivo era
        gone[e["tid"]] = {"path": e["path"], "size": e["meta"].get("size"), "deleted": time.time()}
    _tracks.pop(e["tid"], None)
    try:
        (e["d"] / "meta.json").unlink()   # primero el meta: si algo no se puede borrar, queda como «sin analizar»
    except OSError:
        return False
    shutil.rmtree(e["d"], ignore_errors=True)
    return True


def cleanup(max_gb=5.0, days=7.0, keep=(), keep_missing=()):
    """Borra los análisis que no se abren hace más de `days` días y, si la caché sigue pasando de `max_gb`,
    los que llevan más tiempo sin abrirse. Se vuelven a analizar solos al abrir la canción.
    Nunca borra: lo que está abierto o analizándose, lo usado en la última hora, ni el análisis de una canción
    cuyo archivo ya no existe (no se podría rehacer) mientras un proyecto guardado (`keep_missing`) la use;
    sin proyecto, ese se borra al mes sin usarse. Devuelve un resumen."""
    with _clean_lock:
        now = time.time()
        for d in CACHE.iterdir():   # análisis que quedaron a medias (se cortó la luz, se cerró la app)
            if d.is_dir() and not (d / "meta.json").exists() and d.name not in _busy and now - d.stat().st_mtime > 86400:
                shutil.rmtree(d, ignore_errors=True)
        entries = _entries()
        total = sum(e["size"] for e in entries)
        protect = set(keep) | set(_tracks) | set(_busy)

        def can(e):
            if e["tid"] in protect or now - e["used"] < 3600:
                return False
            return e["exists"] or (e["tid"] not in set(keep_missing) and now - e["used"] > 30 * 86400)

        gone, freed, n = _read_json(GONE, {}), 0, 0
        expired = lambda e: not e["exists"] or (days and now - e["used"] > days * 86400)
        old = [e for e in entries if can(e) and expired(e)]
        rest = sorted((e for e in entries if not expired(e) and can(e)), key=lambda e: e["used"])   # el más viejo primero
        for e in old:
            if _remove(e, gone):
                freed += e["size"]; n += 1
        for e in rest:
            if not max_gb or total - freed <= max_gb * GB:
                break
            if _remove(e, gone):
                freed += e["size"]; n += 1
        if n:
            _write_json(GONE, gone)
        return {"deleted": n, "freed": freed, "total": total - freed, "count": len(entries) - n}


def _from_gone(path, tid):
    """Si el análisis de esta canción se borró para ahorrar espacio, el nuevo usa el mismo id (así sus proyectos
    guardados la siguen encontrando), aunque el archivo se haya movido después."""
    gone = _read_json(GONE, {})
    size, key = path.stat().st_size, str(path.resolve()).lower()
    old = gone.pop(tid, None) and tid
    if not old:
        for t, g in gone.items():
            gp = Path(g["path"])
            if g.get("size") == size and (str(gp).lower() == key or (gp.name.lower() == path.name.lower() and not gp.exists())):
                old = t
                break
        if old:
            gone.pop(old)
            moved = _read_json(MOVED, {})
            moved[tid] = old
            _write_json(MOVED, moved)
    if old:
        _write_json(GONE, gone)
    return old or tid


def gone_path(tid):
    """Archivo de una canción cuyo análisis se borró (o None)."""
    g = _read_json(GONE, {}).get(tid)
    return g["path"] if g and Path(g["path"]).is_file() else None


def compact_old(stop=lambda: False):
    """Cachés de versiones anteriores: se quita mix.flac (si el archivo original da el mismo audio) y los stems se
    vuelven a comprimir con más compresión (sin pérdida). Corre de a una canción, en segundo plano."""
    saved = 0
    for e in _entries():
        d = e["d"]
        if stop() or (d / ".v2").exists() or e["tid"] in _tracks or e["tid"] in _busy:
            continue
        used = e["used"]
        try:
            if (d / "mix.flac").exists() and e["exists"]:
                a = _read16(d / "mix.flac")
                b = _mix_from_source(e["meta"])
                if a.shape == b.shape and int(np.abs(a.astype(np.int32) - b).max()) <= 1:
                    saved += (d / "mix.flac").stat().st_size
                    (d / "mix.flac").unlink()
                del a, b
            if (d / "mix.flac").exists():   # sin archivo original: se queda con su mezcla
                continue
            for k in STEMS:
                f = d / f"{k}.flac"
                x = _read16(f)
                tmp = d / f"{k}.tmp.flac"
                sf.write(str(tmp), x.T, SR, subtype="PCM_16", compression_level=FLAC_LEVEL)
                if not np.array_equal(_read16(tmp), x):
                    tmp.unlink(); raise RuntimeError("la copia no quedó idéntica")
                saved += f.stat().st_size - tmp.stat().st_size
                os.replace(tmp, f)
            (d / ".v2").touch()
        except Exception as ex:
            print(f"  caché: no se pudo compactar {d.name}: {ex}")
        finally:
            for t in d.glob("*.tmp.flac"):
                t.unlink(missing_ok=True)
            u = d / "used"   # compactar no cuenta como usarla
            u.touch()
            os.utime(u, (used, used))
    return saved


def _trim():
    while len(_tracks) > MAX_TRACKS:
        _tracks.popitem(last=False)


def _read16(path):
    return np.ascontiguousarray(sf.read(str(path), dtype="int16")[0].T)


def get(tid, mix16=None):
    with _tracks_lock:
        if tid in _tracks:
            _tracks.move_to_end(tid)
            touch(tid)
            return _tracks[tid]
    d = CACHE / tid
    if not (d / "meta.json").exists():
        raise KeyError(tid)
    meta = json.loads((d / "meta.json").read_text(encoding="utf-8"))
    names = ["mix", *STEMS]
    with ThreadPoolExecutor(5) as ex:
        fmix = (None if mix16 is not None else
                ex.submit(_read16, d / "mix.flac") if (d / "mix.flac").exists() else ex.submit(_mix_from_source, meta))
        sig = dict(zip(STEMS, ex.map(lambda k: _read16(d / f"{k}.flac"), STEMS)))
        sig["mix"] = mix16 if mix16 is not None else fmix.result()
    touch(tid)
    scale = {k: (meta["stem_scale"][k] if k != "mix" else 1.0) / 32768.0 for k in names}
    # Cachés antiguas: completar cromagrama y tonalidad
    if not (d / "chroma.npy").exists() or "key" not in meta:
        stems = {k: sig[k].astype(np.float32) * scale[k] for k in STEMS}
        ch = music.chroma(_harmonic(stems))
        np.save(d / "chroma.npy", ch.astype(np.float16))
        meta["key"] = music.detect_key(ch)
        (d / "meta.json").write_text(json.dumps(meta, indent=1), encoding="utf-8")
        del stems
    ch = np.load(d / "chroma.npy").astype(np.float32)
    t = Track(tid, meta, sig, scale, ch)
    with _tracks_lock:
        _tracks[tid] = t
        _trim()
    return t


def peaks_of(tid):
    f = CACHE / tid / "peaks.json"
    pk = json.loads(f.read_text(encoding="utf-8"))
    if "lo" not in pk:   # cachés antiguas: agregar graves/medios/agudos para la onda por frecuencias
        t = get(tid)
        pk.update({k: v.tolist() for k, v in band_peaks(t.get("mix", 0, t.n)).items()})
        f.write_text(json.dumps(pk), encoding="utf-8")
    return pk
