"""Decodificación / codificación de audio con ffmpeg (binario incluido vía imageio-ffmpeg)."""
import subprocess
import sys
from pathlib import Path

import imageio_ffmpeg
import numpy as np

SR = 44100
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
_NOWIN = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
AUDIO_EXT = {".mp3", ".flac", ".wav", ".m4a", ".aac", ".aif", ".aiff", ".ogg", ".opus", ".wma"}


def decode(path, sr=SR, allow_short=False):
    """Devuelve audio estéreo float32 con forma [2, N] a `sr` Hz."""
    cmd = [FFMPEG, "-v", "error", "-nostdin", "-i", str(path), "-map", "0:a:0",
           "-f", "f32le", "-acodec", "pcm_f32le", "-ac", "2", "-ar", str(sr), "-"]
    p = subprocess.run(cmd, capture_output=True, creationflags=_NOWIN)
    if p.returncode != 0:
        raise RuntimeError("No se pudo leer el audio: " + p.stderr.decode(errors="replace")[-400:])
    x = np.frombuffer(p.stdout, dtype=np.float32).reshape(-1, 2).T.copy()
    if x.shape[1] < (64 if allow_short else sr):
        raise RuntimeError("El archivo es demasiado corto o está vacío.")
    return x


def encode(x, out_path, fmt, src_path=None, title=None):
    """Escribe `x` ([2, N] float32) en mp3/wav/flac copiando tags y carátula de `src_path`."""
    out_path = Path(out_path)
    x = np.clip(x, -1.0, 1.0).astype(np.float32)
    cmd = [FFMPEG, "-v", "error", "-nostdin", "-y",
           "-f", "f32le", "-ar", str(SR), "-ac", "2", "-i", "-"]
    has_src = src_path is not None and Path(src_path).exists()
    if has_src:
        cmd += ["-i", str(src_path)]
    cmd += ["-map", "0:a"]
    if has_src:
        cmd += ["-map_metadata", "1"]
        if fmt in ("mp3", "flac"):
            cmd += ["-map", "1:v?", "-c:v", "copy", "-disposition:v", "attached_pic"]
    if fmt == "mp3":
        # sin cabecera Xing/LAME: así todos los decodificadores (rekordbox incluido) leen el mismo comienzo
        cmd += ["-c:a", "libmp3lame", "-b:a", "320k", "-id3v2_version", "3", "-write_xing", "0"]
    elif fmt == "flac":
        cmd += ["-c:a", "flac", "-sample_fmt", "s16"]
    elif fmt == "wav":
        cmd += ["-c:a", "pcm_s16le"]
    else:
        raise ValueError(f"Formato no soportado: {fmt}")
    if title:
        cmd += ["-metadata", f"title={title}"]
    cmd += [str(out_path)]
    p = subprocess.run(cmd, input=x.T.tobytes(), capture_output=True, creationflags=_NOWIN)
    if p.returncode != 0:
        raise RuntimeError("Error al exportar: " + p.stderr.decode(errors="replace")[-400:])
    return out_path


def measure_lag(x, path):
    """Segundos que el archivo codificado suena corrido respecto de `x` (el retardo del codificador MP3).
    Se mide decodificando el archivo y comparando con el original en el tramo más fuerte."""
    try:
        y = decode(path)
    except Exception:
        return 0.0
    a, b = x.mean(axis=0), y.mean(axis=0)
    W, M = SR * 4, 6000
    n = min(len(a), len(b) - M) - W
    if n <= 0:
        return 0.0
    hop = SR // 2
    e = [float(np.mean(a[i:i + W] ** 2)) for i in range(0, n, hop)]
    i0 = int(np.argmax(e)) * hop
    ref, seg = a[i0:i0 + W], b[i0:i0 + W + M]
    L = 1 << int(np.ceil(np.log2(len(seg) + len(ref))))
    c = np.fft.irfft(np.fft.rfft(seg, L) * np.conj(np.fft.rfft(ref, L)), L)[:M]
    return float(np.argmax(c)) / SR


def read_tags(path):
    title = artist = None
    try:
        import mutagen
        f = mutagen.File(str(path), easy=True)
        if f is not None and f.tags is not None:
            def first(key):
                try:
                    v = f.tags.get(key)
                    return v[0] if v else None
                except Exception:
                    return None
            title, artist = first("title"), first("artist")
    except Exception:
        pass
    stem = Path(path).stem
    if not title:
        if " - " in stem:
            a, t = stem.split(" - ", 1)
            artist = artist or a.strip()
            title = t.strip()
        else:
            title = stem
    return {"title": str(title), "artist": str(artist or "")}
