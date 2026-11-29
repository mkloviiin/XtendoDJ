"""Análisis musical: tonalidad (Camelot), coro/hook y secciones."""
import numpy as np

from .audio import SR

NOTES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]
# Perfiles de Krumhansl-Kessler
_MAJ = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
_MIN = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])
CHROMA_HOP = 2048          # a 22050 Hz → ~10.8 frames/s
CHROMA_SR = 22050


def chroma(harmonic):
    """Cromagrama [12, frames] de audio armónico (sin batería), mono 44.1 kHz."""
    import librosa
    y = librosa.resample(harmonic.astype(np.float32), orig_sr=SR, target_sr=CHROMA_SR)
    return librosa.feature.chroma_cqt(y=y, sr=CHROMA_SR, hop_length=CHROMA_HOP).astype(np.float32)


def detect_key(chroma_frames):
    prof = chroma_frames.mean(axis=1)
    best = (-2, 0, "min")
    for pc in range(12):
        for mode, p in (("maj", _MAJ), ("min", _MIN)):
            c = np.corrcoef(prof, np.roll(p, pc))[0, 1]
            if c > best[0]:
                best = (c, pc, mode)
    _, pc, mode = best
    return key_info(pc, mode)


def camelot(pc, mode):
    if mode == "min":
        pc = (pc + 3) % 12  # relativo mayor
    num = ((pc * 7) % 12 + 7) % 12 + 1
    return f"{num}{'A' if mode == 'min' else 'B'}"


def key_info(pc, mode):
    return {"pc": int(pc), "mode": mode, "name": NOTES[pc] + ("m" if mode == "min" else ""),
            "camelot": camelot(pc, mode)}


def camelot_distance(a, b):
    na, la, nb, lb = int(a[:-1]), a[-1], int(b[:-1]), b[-1]
    d = min((na - nb) % 12, (nb - na) % 12)
    return d + (0 if la == lb else 1)


def suggest_shift(src_key, dst_key):
    """Semitonos (-5..+6) para llevar `src_key` a una tonalidad compatible con `dst_key`."""
    best = None
    for s in range(-5, 7):
        k = key_info((src_key["pc"] + s) % 12, src_key["mode"])
        d = camelot_distance(k["camelot"], dst_key["camelot"])
        cand = (d, abs(s), s)
        if best is None or cand < best:
            best = cand
    d, _, s = best
    return {"semis": s, "distance": d}


# ---------------------------------------------------------------- estructura
def bar_chroma(chroma_frames, grid, first_bar, n_bars):
    fps = CHROMA_SR / CHROMA_HOP
    out = np.zeros((n_bars - first_bar, 12), np.float32)
    for j, i in enumerate(range(first_bar, n_bars)):
        a = int((grid["g0"] + i * grid["bar"]) * fps)
        b = int((grid["g0"] + (i + 1) * grid["bar"]) * fps)
        a, b = max(0, a), min(chroma_frames.shape[1], b)
        if b > a:
            v = chroma_frames[:, a:b].mean(axis=1)
            out[j] = v / (np.linalg.norm(v) + 1e-9)
    return out


def _windows(bc, L):
    n = len(bc)
    W = np.zeros((max(0, n - L + 1), 12 * L), np.float32)
    for i in range(len(W)):
        w = bc[i:i + L].reshape(-1)
        W[i] = w / (np.linalg.norm(w) + 1e-9)
    return W


def find_hook(feat, bc, grid, L=8):
    """Ventana de L compases con más voz, energía y que más se repite (el coro)."""
    off = -grid["first_bar"]
    n = grid["n_bars"]
    voc, mix = feat["vocals"][off:], feat["mix"][off:]
    b = bc[off:]
    W = _windows(b, L)
    if len(W) == 0:
        return {"start": 0, "bars": min(L, n)}
    S = W @ W.T
    best, bs = -1e9, 0
    for i in range(0, len(W), 4):
        far = [j for j in range(len(W)) if abs(j - i) >= L]
        rep = float(np.max(S[i, far])) if far else 0.0
        score = 1.0 * voc[i:i + L].mean() + 0.5 * mix[i:i + L].mean() + 1.2 * rep
        if score > best:
            best, bs = score, i
    return {"start": int(bs), "bars": L}


def sections(feat, bc, grid, hook):
    """Divide la canción en secciones (múltiplos de 4 compases) y las rotula."""
    off = -grid["first_bar"]
    n = grid["n_bars"]
    X = np.concatenate([bc[off:], np.stack([feat[k][off:] for k in ("vocals", "drums", "bass", "other", "mix")], 1) * 1.5], 1)
    if n < 8:
        return [{"start": 0, "end": n, "label": "Canción"}]
    # novedad con kernel de tablero sobre la matriz de auto-similitud
    Xn = X / (np.linalg.norm(X, axis=1, keepdims=True) + 1e-9)
    S = Xn @ Xn.T
    K = 4
    k = np.ones((2 * K, 2 * K)); k[:K, K:] = -1; k[K:, :K] = -1
    nov = np.zeros(n)
    for i in range(K, n - K):
        nov[i] = (S[i - K:i + K, i - K:i + K] * k).sum()
    cands = [i for i in range(4, n - 3, 4)]
    thr = np.percentile(nov[cands], 55) if cands else 0
    bounds = [0]
    for i in cands:
        if nov[i] >= thr and i - bounds[-1] >= 8:
            bounds.append(i)
    if n - bounds[-1] < 4 and len(bounds) > 1:
        bounds.pop()
    bounds.append(n)
    # Comparar desviaciones respecto del promedio de la canción (en reggaetón todo se parece en bruto)
    Z = (X - X.mean(0)) / (X.std(0) + 1e-6)
    hook_vec = Z[hook["start"]:hook["start"] + hook["bars"]].mean(0)
    out = []
    for si, (a, b) in enumerate(zip(bounds[:-1], bounds[1:])):
        v = Z[a:b].mean(0)
        sim = float(v @ hook_vec / (np.linalg.norm(v) * np.linalg.norm(hook_vec) + 1e-9))
        voc, drums = feat["vocals"][off + a:off + b].mean(), feat["drums"][off + a:off + b].mean()
        first, last = si == 0, si == len(bounds) - 2
        in_hook = hook["start"] < b and hook["start"] + hook["bars"] > a
        if in_hook or (sim > 0.6 and voc > 0.4):
            label = "Coro"
        elif drums < 0.35:
            label = "Intro" if first else "Outro" if last else "Break"
        elif voc < 0.3:
            label = "Intro" if first else "Outro" if last else "Instrumental"
        else:
            label = "Verso"
        out.append({"start": int(a), "end": int(b), "label": label})
    return out
