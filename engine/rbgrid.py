"""Grillas de rekordbox: lee los archivos de análisis (ANLZ) que rekordbox guarda para cada canción.

No hace falta exportar nada desde rekordbox: cada canción analizada tiene un ANLZ0000.DAT con la ruta
del archivo (etiqueta PPTH) y la grilla beat a beat (etiqueta PQTZ: número de beat en el compás,
BPM×100 y tiempo en ms). Formato documentado por Deep Symmetry (crate-digger / dysentery).

Ojo con los MP3 con cabecera LAME: ffmpeg (y por lo tanto esta app) descarta el retardo del codificador
al decodificar y rekordbox no, así que sus tiempos quedan corridos 1152 + retardo + 529 muestras.
"""
import os
import struct
import sys
import threading
import time
from pathlib import Path

import numpy as np

SR = 44100
_lock = threading.Lock()
_index = {"t": 0.0, "dir": None, "names": {}}
INDEX_TTL = 300   # s: cada cuánto se vuelve a escanear la carpeta de rekordbox
DYNAMIC_S = 0.035  # s: si su grilla se aleja más que esto de un tempo fijo, la canción tiene BPM variable


def anlz_dir(custom=None):
    """Carpeta USBANLZ de rekordbox (o la indicada en settings.json → rekordbox_anlz)."""
    if custom:
        return Path(custom)
    if sys.platform == "win32":
        return Path(os.environ.get("APPDATA", "")) / "Pioneer" / "rekordbox" / "share" / "PIONEER" / "USBANLZ"
    return Path.home() / "Library" / "Pioneer" / "rekordbox" / "share" / "PIONEER" / "USBANLZ"


def _read_path(dat):
    """Ruta (o nombre) del archivo de audio guardada en el ANLZ."""
    try:
        with open(dat, "rb") as fh:
            d = fh.read(4096)
        if d[:4] != b"PMAI":
            return None
        pos = struct.unpack(">I", d[4:8])[0]
        while pos + 12 <= len(d):
            tag, lt = d[pos:pos + 4], struct.unpack(">I", d[pos + 8:pos + 12])[0]
            if tag == b"PPTH":
                n = struct.unpack(">I", d[pos + 12:pos + 16])[0]
                return d[pos + 16:pos + 16 + n].decode("utf-16-be", "replace").rstrip("\x00")
            if lt <= 0:
                return None
            pos += lt
    except OSError:
        return None
    return None


def read_beats(dat):
    """Grilla del ANLZ: (tiempos_s, beat_en_compás, bpm) o None."""
    d = Path(dat).read_bytes()
    if d[:4] != b"PMAI":
        return None
    pos = struct.unpack(">I", d[4:8])[0]
    while pos + 12 <= len(d):
        tag, lt = d[pos:pos + 4], struct.unpack(">I", d[pos + 8:pos + 12])[0]
        if tag == b"PQTZ":
            n = struct.unpack(">I", d[pos + 20:pos + 24])[0]
            a = np.frombuffer(d[pos + 24:pos + 24 + 8 * n], dtype=">u2,>u2,>u4")
            if len(a) < 16:
                return None
            return a["f2"] / 1000.0, a["f0"].astype(int), a["f1"] / 100.0
        if lt <= 0:
            break
        pos += lt
    return None


def index(custom=None, force=False):
    """{nombre de archivo en minúsculas: [ANLZ0000.DAT, ...]} (se guarda unos minutos en memoria)."""
    base = anlz_dir(custom)
    with _lock:
        if not force and _index["dir"] == str(base) and time.time() - _index["t"] < INDEX_TTL:
            return _index["names"]
        names = {}
        if base.is_dir():
            for dat in base.glob("*/*/ANLZ0000.DAT"):
                p = _read_path(dat)
                if p:
                    names.setdefault(p.replace("\\", "/").split("/")[-1].lower(), []).append(dat)
        _index.update(t=time.time(), dir=str(base), names=names)
        return names


def mp3_offset(path):
    """Segundos que los tiempos de rekordbox van corridos respecto de esta app para este archivo
    (0 si no es un MP3 con cabecera LAME/Lavc/Lavf, que es cuando ffmpeg recorta el comienzo)."""
    path = Path(path)
    if path.suffix.lower() != ".mp3":
        return 0.0
    try:
        with open(path, "rb") as fh:
            head = fh.read(10)
            start = 0
            if head[:3] == b"ID3":
                size = (head[6] & 0x7F) << 21 | (head[7] & 0x7F) << 14 | (head[8] & 0x7F) << 7 | (head[9] & 0x7F)
                start = 10 + size + (10 if head[5] & 0x10 else 0)
            fh.seek(start)
            d = fh.read(65536)
    except OSError:
        return 0.0
    i = 0
    while i < len(d) - 4 and not (d[i] == 0xFF and d[i + 1] & 0xE0 == 0xE0):
        i += 1
    frame = d[i:i + 2900]
    x = max(frame.find(b"Xing", 0, 64), frame.find(b"Info", 0, 64))
    if x < 0:
        return 0.0
    flags = struct.unpack(">I", frame[x + 4:x + 8])[0]
    p = x + 8 + (4 if flags & 1 else 0) + (4 if flags & 2 else 0) + (100 if flags & 4 else 0) + (4 if flags & 8 else 0)
    enc = frame[p:p + 4]
    if enc not in (b"LAME", b"Lavf", b"Lavc"):
        return 0.0
    v = frame[p + 21:p + 24]
    if len(v) < 3:
        return 0.0
    delay = (v[0] << 4) | (v[1] >> 4)
    return (1152 + delay + 529) / SR


def find(audio_path, duration, custom=None):
    """Grilla de rekordbox para esta canción, o None si rekordbox no la tiene analizada.
    Devuelve {bpm, downbeat, dynamic, bpm_lo, bpm_hi, markers, offset_ms, beats}."""
    name = Path(audio_path).name.lower()
    cands = index(custom).get(name, [])
    best = None
    for dat in cands:
        try:
            r = read_beats(dat)
        except OSError:
            continue
        if r is None:
            continue
        times = r[0]
        # descarta análisis de otra canción con el mismo nombre (la grilla no calza con la duración)
        if times[-1] > duration + 2 or times[-1] < duration * 0.5:
            continue
        mt = Path(dat).stat().st_mtime
        if best is None or mt > best[0]:
            best = (mt, r)
    if best is None:
        return None
    times, nums, bpms = best[1]
    off = mp3_offset(audio_path)
    times = times - off
    k = np.arange(len(times))
    slope, icpt = np.polyfit(k, times, 1)
    dev = np.abs(times - (icpt + slope * k))
    ones = np.flatnonzero(nums == 1)
    k1 = int(ones[0]) if len(ones) else 0
    # marcadores donde cambia el tempo (para una futura grilla dinámica)
    chg = [0] + [i for i in range(1, len(bpms)) if abs(bpms[i] - bpms[i - 1]) > 0.005]
    markers = [{"time": float(times[i]), "bpm": float(bpms[i]), "beat": int(nums[i])} for i in chg]
    return {"bpm": float(60.0 / slope), "downbeat": float(icpt + slope * k1),
            # rekordbox suele variar ±0,2 BPM aunque la canción sea pareja: solo cuenta si la grilla se corre de verdad
            "dynamic": bool(dev.max() > DYNAMIC_S), "drift_ms": float(dev.max() * 1000),
            "bpm_lo": float(bpms.min()), "bpm_hi": float(bpms.max()), "markers": markers[:2000],
            "offset_ms": float(off * 1000)}
