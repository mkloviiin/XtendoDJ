"""Render de proyectos.

Proyecto (mismo formato en la interfaz, plantillas y servidor):
{
  bpm: 95.0,                          # tempo del resultado al inicio
  intro|song|outro: [bloque, ...],    # secuencia principal, en ese orden
  layers: [capa, ...],                # bloques superpuestos (acapella, mashup, hype)
  fx: [efecto, ...],                  # samples o efectos generados
  master: {normalize: bool, lufs: -9}
}
bloque = {tid, start, bars, repeat, stems{vocals,drums,bass,other}, gain_db, semis,
          fade: none|in|out, filter: none|lp_open|lp_close|hp_open|hp_close,
          end: none|roll1|roll2|roll4|stutter|silence|echo, tempo_to: BPM|None, label,
          space: none|reverb|echo|reverb_echo, space_amt: 0..1,
          overlap: compases que entra antes de que termine el bloque anterior (suenan juntos);
                   negativo = compases de silencio entre el bloque anterior y este}
capa   = bloque + {sec: intro|song|outro, at: compás (float) dentro de esa sección}
efecto = {kind: sample|riser|downlifter|impact|subdrop|repeat|kickfill, path, name, sec, at, bars, gain_db, align}
         (kickfill: remate de bombo que cae en sec/at; src song|sample; duck = cortar la batería mientras suena)
"""
import threading
from collections import OrderedDict

import numpy as np

from . import dsp, fills, store, stretch
from .audio import SR, decode

XFADE = 256
H = XFADE // 2
PRE_MAX_BEATS = 16   # espacio previo máximo para efectos antes del compás 1
ROLES = ("intro", "song", "outro")
ROLE_NAMES = {"intro": "Intro", "song": "Canción", "outro": "Outro"}
_UP = np.linspace(0, 1, XFADE, dtype=np.float32)
_DOWN = _UP[::-1].copy()


MIN_BARS = 1 / 16   # lo más corto que puede durar un bloque: una semicorchea


def beats_of(b):
    """Largo de un bloque en beats (puede ser fraccionario: el snap llega a semicorcheas o es libre)."""
    return round(float(b["bars"]) * int(b["repeat"]) * 4, 6)


MAX_GAP = 64   # compases de silencio que puede haber entre dos bloques principales


def place(main):
    """Beat de inicio de cada bloque principal. Van uno tras otro, salvo que un bloque tenga `overlap`
    (compases): entonces entra esa cantidad de compases antes de que termine el anterior y suenan juntos.
    Un `overlap` negativo deja ese silencio entre el anterior y este."""
    out, prev_end, prev_len = [], 0, 0
    for i, b in enumerate(main):
        length = beats_of(b)
        ov = 0 if i == 0 else round(min(max(float(b.get("overlap") or 0), -MAX_GAP) * 4, prev_len), 6)
        start = prev_end - ov
        out.append((b, start, length))
        prev_end, prev_len = start + length, length
    return out


class TempoMap:
    """Tiempo de cada beat de salida. Las rampas cambian el BPM beat a beat; cada bloque manda desde
    su inicio hasta que entra el siguiente (si se solapan, el siguiente toma el tempo desde ahí)."""

    def __init__(self, bpm0, placed):
        # el tempo cambia beat a beat; los bloques pueden empezar en fracciones de beat, así que cada
        # uno manda desde el beat entero donde empieza (igual que tempoMap() en util.js)
        end_f = max([s + n for _, s, n in placed] or [0])
        end = int(np.ceil(end_f - 1e-9))
        bpms = np.full(end, float(bpm0))
        T = float(bpm0)
        for i, (b, s, n) in enumerate(placed):
            seg_end = placed[i + 1][1] if i + 1 < len(placed) else end_f
            Te = float(b.get("tempo_to") or T)
            k = np.arange(int(np.floor(s + 1e-9)), int(np.ceil(seg_end - 1e-9)))
            if len(k):
                bpms[k] = T + (Te - T) * np.clip((k - s) / max(1, n), 0, 1)
            T = T + (Te - T) * min(1.0, (seg_end - s) / max(1, n))   # tempo con que entra el siguiente
        self.main_beats = end          # beats enteros que cubren la secuencia
        self.main_end = float(end_f)   # final exacto (puede caer entre beats)
        last = bpms[-1] if end else float(bpm0)
        self.bpm = np.concatenate([bpms, np.full(512, last)])
        self.t = np.concatenate([[0.0], np.cumsum(60.0 / self.bpm)])
        self._idx = np.arange(len(self.t))

    def time(self, beat):
        return np.interp(beat, self._idx, self.t)

    def sample(self, beat):
        return self.time(beat) * SR

    def events(self):
        """[(tiempo, bpm, beat_en_compás)] para la grilla de rekordbox."""
        ev, prev = [], None
        for i in range(self.main_beats):
            if prev is None or abs(self.bpm[i] - prev) > 1e-6:
                ev.append((float(self.t[i]), float(self.bpm[i]), i % 4 + 1))
                prev = self.bpm[i]
        return ev


def flatten(project):
    return [{**b, "role": r} for r in ROLES for b in project.get(r, [])]


def section_starts(project, placed=None):
    """Beat de salida donde empieza cada sección (la de una sección vacía: donde estaría)."""
    placed = placed if placed is not None else place(flatten(project))
    starts, cursor = {}, 0
    for r in ROLES:
        mine = [(s, n) for b, s, n in placed if b["role"] == r]
        starts[r] = mine[0][0] if mine else cursor
        if mine:
            cursor = mine[-1][0] + mine[-1][1]
    return starts


def _is_vocal_only(stems):
    return stems.get("vocals", 0) > 0 and all(stems.get(k, 0) == 0 for k in ("drums", "bass", "other"))


def _render_source(track, stems, start_bar, nbars, out_beat0, tm, semis, quality, pre, post):
    """Compases [start_bar, start_bar+nbars) de la pista ubicados desde el beat de salida `out_beat0`.
    Devuelve (audio que cubre [O0-pre, O1+post], O0)."""
    g = track.grid
    nb = float(nbars) * 4
    # puntos de anclaje en cada beat (y en el final exacto, que puede caer entre beats)
    pts = np.concatenate([np.arange(0, nb - 0.05, 1.0), [nb]])
    S = (g["g0"] + float(start_bar) * g["bar"] + pts * g["beat"]) * SR
    O = tm.sample(out_beat0 + pts)
    O0, O1 = int(round(O[0])), int(round(O[-1]))
    n_out = (O1 - O0) + pre + post
    r = np.diff(O) / np.diff(S)
    if abs(semis) < 1e-6 and np.all(np.abs(r - 1) < 2e-4):
        return track.slice(stems, int(round(S[0])) - pre, n_out), O0  # sin estirar: copia exacta
    r0, r1 = r[0], r[-1]
    Ma, Mb = int(pre / r0) + 4096, int(post / r1) + 4096
    Sx = np.concatenate([[S[0] - Ma], S, [S[-1] + Mb]])
    Ox = np.concatenate([[O[0] - Ma * r0], O, [O[-1] + Mb * r1]])
    s_start = int(round(Sx[0]))
    n_in = int(round(Sx[-1])) - s_start
    key = (track.tid, tuple(sorted(stems.items())), s_start, n_in)
    y = stretch.stretch_cached(key, lambda: track.slice(stems, s_start, n_in),
                               Sx - s_start, Ox - Ox[0], semis, _is_vocal_only(stems), quality)
    i0 = int(round((O0 - pre) - Ox[0]))
    seg = y[:, max(0, i0):i0 + n_out]
    if seg.shape[1] < n_out:
        seg = np.pad(seg, ((0, 0), (0, n_out - seg.shape[1])))
    return seg, O0


def _render_block(b, out_beat0, tm, quality, at_output_start, duck=None):
    """Renderiza un bloque/capa completo (todas sus repeticiones) con sus efectos.
    Devuelve (buf, offset_absoluto, [piezas extra])."""
    track = store.get(b["tid"])
    bars, reps = float(b["bars"]), int(b["repeat"])
    total_beats = beats_of(b)
    start_bar = float(b["start"])
    Ostart = int(round(tm.sample(out_beat0)))
    Oend = int(round(tm.sample(out_beat0 + total_beats)))
    core = Oend - Ostart
    pre = 0 if at_output_start else H
    off = Ostart - pre
    buf = np.zeros((2, core + pre + H), np.float32)
    semis = float(b.get("semis") or 0)

    if b.get("kind") == "repeat":
        # bloque «repetición»: un golpe que se repite y se frena (o acelera) hasta caer en el bloque siguiente
        # largo de beat sin redondear: así una curva cortada suena idéntica al comienzo de la completa
        bl = (tm.sample(out_beat0 + total_beats) - tm.sample(out_beat0)) / total_beats
        # la curva puede ser más larga que el bloque: entonces suena solo su comienzo (se corta, no se acelera)
        curve = max(float(b.get("curve") or 0), float(b["bars"]))
        span = curve * 4 * bl
        x = dsp.gen_repeat(repeat_hit(b, bl), bl, span, b.get("direction") or "slow", fragment_len(b, bl))
        m = min(x.shape[1], buf.shape[1] - pre)
        buf[:, pre:pre + m] += x[:, :m]
        if span > core + 1:  # corte: desvanecido corto al final del bloque para que no haga «click»
            k = min(256, core)
            buf[:, pre + core - k:pre + core] *= np.linspace(1, 0, k, dtype=np.float32)
            buf[:, pre + core:] = 0
        reps = 0   # no hay repeticiones de audio de la canción que renderizar

    for r in range(reps):
        ob = out_beat0 + r * bars * 4
        p = 0 if (at_output_start and r == 0) else H
        seg, O0 = _render_source(track, b["stems"], start_bar, bars, ob, tm, semis, quality, p, H)
        if duck:
            # tramos donde se silencian algunos stems (mientras suena un remate de bombo)
            s_abs, e_abs = O0 - p, O0 - p + seg.shape[1]
            by_mute = {}
            for a, c, mute in duck:
                if a < e_abs and c > s_abs and any(b["stems"].get(k, 0) > 0 for k in mute):
                    by_mute.setdefault(mute, []).append((max(a, s_abs), min(c, e_abs)))
            for mute, regs in by_mute.items():
                kept = {k: (0 if k in mute else v) for k, v in b["stems"].items()}
                if any(v > 0 for v in kept.values()):
                    alt, _ = _render_source(track, kept, start_bar, bars, ob, tm, semis, quality, p, H)
                    alt = alt[:, :seg.shape[1]]
                else:
                    alt = np.zeros_like(seg)
                m = np.zeros(seg.shape[1], np.float32)
                for a, c in regs:
                    m[a - s_abs:c - s_abs] = 1
                m = np.convolve(m, np.ones(221, np.float32) / 221, mode="same")   # ~5 ms de transición
                seg = seg * (1 - m) + alt * m
        if p and seg.shape[1] >= XFADE:
            seg[:, :XFADE] *= _UP
        if seg.shape[1] >= XFADE:
            seg[:, -XFADE:] *= _DOWN
        a = (O0 - p) - off
        a0, a1 = max(0, a), min(buf.shape[1], a + seg.shape[1])
        if a1 > a0:
            buf[:, a0:a1] += seg[:, a0 - a:a1 - a]

    extra = []
    beat_len = core / total_beats

    def beat_pos(k):  # posición en buf del beat k (relativo al bloque)
        return pre + int(round(tm.sample(out_beat0 + k))) - Ostart

    end = b.get("end") or "none"
    if end in ("roll1", "roll2", "roll4"):
        L = min({"roll1": 1, "roll2": 2, "roll4": 4}[end], int(total_beats // 4)) * 4 or min(4, int(total_beats))
        if L:
            r0, r1 = beat_pos(total_beats - L), pre + core
            buf[:, r0:r1] = dsp.roll(buf[:, r0:r1].copy(), beat_len)
    elif end == "stutter":
        r0, r1 = beat_pos(max(0.0, total_beats - 1)), pre + core
        buf[:, r0:r1] = dsp.stutter(buf[:, r0:r1].copy(), beat_len)
    elif end == "silence":
        r0 = beat_pos(max(0.0, total_beats - 1))
        k = min(256, r0)
        buf[:, r0 - k:r0] *= np.linspace(1, 0, k, dtype=np.float32)
        buf[:, r0:] = 0
    elif end == "echo":
        r0 = beat_pos(max(0.0, total_beats - 1))
        src = buf[:, r0:pre + core].copy()
        tail = dsp.echo_tail(src, beat_len, int(beat_len * 10))
        extra.append((off + r0, tail))

    t = np.clip((np.arange(buf.shape[1]) - pre) / max(1, core), 0, 1).astype(np.float32)
    flt = b.get("filter") or "none"
    if flt != "none":
        buf = dsp.apply_filter(buf, flt, curve=filter_curve(b, flt, buf.shape[1], pre, core, total_beats, beat_pos),
                               q=float(b.get("filter_q") or 0.707))
    fade = b.get("fade") or "none"
    if fade == "in":
        buf *= t ** 2
    elif fade == "out":
        buf *= (1 - t) ** 2
    g = float(b.get("gain_db") or 0)
    if g:
        buf *= 10 ** (g / 20)
    sp = b.get("space") or "none"
    if sp in dsp.SPACES and sp != "none":  # reverb / eco: la cola sigue sonando después del bloque
        tail = int(beat_len * 8)
        wet = dsp.space(buf, sp, float(b.get("space_amt", 0.5)), beat_len, tail)
        n = buf.shape[1]
        buf = buf + wet[:, :n]
        k = min(4096, tail)
        wet[:, -k:] *= np.linspace(1, 0, k, dtype=np.float32)
        extra.append((off + n, wet[:, n:]))
    return buf, off, extra


def filter_curve(b, flt, n, pre, core, total_beats, beat_pos):
    """Avance del filtro (0..1) en cada muestra del bloque. `filter_bars` limita el barrido a los
    primeros compases (filtros que se abren) o a los últimos (los que se cierran, para pasar a lo que viene)."""
    i = np.arange(n, dtype=np.float32)
    fb = float(b.get("filter_bars") or 0)
    L = min(fb * 4, total_beats) if fb > 0 else total_beats
    if flt in dsp.OPENING:
        a, e = pre, (beat_pos(L) if L < total_beats else pre + core)
    else:
        a, e = (beat_pos(total_beats - L) if L < total_beats else pre), pre + core
    if flt == "bass_kill":   # de golpe (30 ms para que no haga «click»)
        e = a + int(0.03 * SR)
    return np.clip((i - a) / max(1, e - a), 0, 1)


# ---------------------------------------------------------------- FX
_samples = OrderedDict()
_samples_lock = threading.Lock()


def load_sample(path):
    with _samples_lock:
        if path in _samples:
            _samples.move_to_end(path)
            return _samples[path]
    x = decode(path, allow_short=True)
    with _samples_lock:
        _samples[path] = x
        while len(_samples) > 64:
            _samples.popitem(last=False)
    return x


def drum_sample(path, n):
    """Golpe de un sample del pack para los remates: sin el silencio del comienzo (deja 1 ms), con
    largo máximo `n` y un fade corto al final."""
    x = load_sample(path).astype(np.float32)
    env = np.abs(x).max(axis=0)
    lead = max(0, int(np.argmax(env > 0.05 * (env.max() + 1e-9))) - 44)
    x = x[:, lead:lead + n].copy()
    k = min(256, x.shape[1] // 4)
    if k:
        x[:, -k:] *= np.linspace(1, 0, k, dtype=np.float32)
    return x


def pickup_on(b, track):
    """¿Suena el compás 0 de la canción encima del bloque anterior?"""
    pk = track.suggest.get("pickup") if track.grid["first_bar"] == -1 else None
    if not pk:
        return False
    on = b.get("pickup")
    return bool(pk["auto"] if on is None else on)


def fragment_len(f, beat_len):
    """Largo (en muestras de salida) del fragmento de canción que se repite, si es más de un beat."""
    return float(f.get("hit") or 1.0) * beat_len if f.get("src") != "sample" else None


def repeat_hit(f, beat_len):
    """Sonido que se repite: un trozo de una canción (por defecto 1 beat, o menos para quedarse
    solo con la primera nota) o un sample del pack."""
    hit = float(f.get("hit") or 1.0)
    if f.get("src") == "sample":
        return load_sample(f["path"])[:, :max(64, int(beat_len * hit))].copy()
    t = store.get(f["tid"])
    g = t.grid
    ts = g["g0"] + float(f.get("bar") or 0) * g["bar"]
    if f.get("snap", True):
        ts = t.snap_onset(ts, win=0.06)
    stems = f.get("stems") or {k: 1 for k in dsp.STEMS}
    return t.slice(stems, int(round(ts * SR)), max(64, int(round(g["beat"] * hit * SR))))


def kick_hit(f, beat_len):
    """Golpe de bombo para el remate: un sample del pack, o el bombo más fuerte de la batería de la
    canción (busca en los primeros beats del loop de intro sugerido y se queda con el más grave)."""
    n = int(beat_len * 0.5)
    if f.get("src") == "sample":
        return drum_sample(f["path"], n)
    t = store.get(f["tid"])
    g = t.grid
    base = f.get("bar")
    base = t.suggest["intro_loop"]["start"] if base is None else float(base)
    best = None
    for k in range(16):
        ts = t.snap_onset(g["g0"] + base * g["bar"] + k * g["beat"], win=0.04)
        a = max(0, int(ts * SR))
        seg = t.get("drums", a, min(t.n, a + n))
        if seg.shape[1] < n // 2:
            continue
        e = float(np.sqrt(np.mean(dsp.lowpass(seg, 150) ** 2)))
        if best is None or e > best[0]:
            best = (e, seg)
    if best is None:
        return np.zeros((2, n), np.float32)
    return dsp.lowpass(best[1], 9000)   # quita el brillo de platillos sin apagar el «click» del bombo


def _best_hit(t, base_bar, n, score, steps=64):
    """Golpe de la batería de la canción con mejor `score`, buscando en cada semicorchea de 4 compases
    desde `base_bar` (ajustado al inicio exacto del golpe)."""
    g = t.grid
    best = None
    for k in range(steps):
        ts = t.snap_onset(g["g0"] + base_bar * g["bar"] + k * g["beat"] / 4, win=0.02)
        a = max(0, int(ts * SR))
        seg = t.get("drums", a, min(t.n, a + n))
        if seg.shape[1] < n // 2:
            continue
        s = score(seg)
        if best is None or s > best[0]:
            best = (s, seg)
    return best


_rms = lambda x: float(np.sqrt(np.mean(x ** 2)) + 1e-9)


def fill_hits(f, beat_len):
    """Sonidos del remate: el bombo y la caja salen de un sample del pack o de la batería de la canción."""
    inst = f.get("inst") or "kick"
    if inst == "kick":
        return {"kick": kick_hit(f, beat_len)}
    src_sample = f.get("src") == "sample" and f.get("path")
    t = store.get(f["tid"]) if f.get("tid") else None
    base = f.get("bar")
    base = (t.suggest["intro_loop"]["start"] if t else 0) if base is None else float(base)
    if f.get("kick_path"):   # bombo de un sample del pack también en los remates de caja y dembow
        hits = {"kick": drum_sample(f["kick_path"], int(beat_len * 0.5))}
    else:
        hits = {"kick": kick_hit({**f, "src": "song"}, beat_len) if t else None}
    if inst in ("snare", "dembow"):
        if src_sample:
            hits["snare"] = drum_sample(f["path"], int(beat_len * 0.5))
        else:   # la caja: mucho medio-agudo y poco grave (no el bombo)
            b = _best_hit(t, base, int(beat_len * 0.45),
                          lambda s: _rms(dsp.highpass(s, 1500)) * (_rms(dsp.highpass(s, 1500)) / _rms(dsp.lowpass(s, 120))) ** 0.5)
            hits["snare"] = dsp.highpass(b[1], 120) if b else dsp.synth_hat()
    return {k: v for k, v in hits.items() if v is not None}


DUCK_MODES = {  # qué se silencia mientras suena el remate de bombo
    "none": None,
    "drums": frozenset({"drums"}),
    "drums_bass": frozenset({"drums", "bass"}),
    "all": frozenset({"vocals", "drums", "bass", "other"}),
}


def duck_mode(f):
    m = f.get("duck_mode")
    if m in DUCK_MODES:
        return m
    return "drums" if f.get("duck", True) else "none"   # proyectos guardados antes de existir el modo


def fill_bars(f):
    """Largo del remate en compases: el que eligió el usuario (0.25–4) o el del patrón."""
    ln = f.get("length")
    if ln:
        return float(min(4.0, max(0.25, round(float(ln) * 4) / 4)))
    return fills.get(f.get("inst") or "kick", f.get("pattern"))["len"] / 4


def _render_fx(f, starts, tm):
    beat = starts[f.get("sec", "intro")] + float(f.get("at", 0)) * 4
    pos = int(round(tm.sample(beat)))
    kind = f["kind"]
    if kind == "sample":
        x = load_sample(f["path"]).copy()
        align = f.get("align") or "start"
        # acortado como en un DAW: se salta el comienzo (offset, s) y suena solo un tramo (keep, s)
        a = min(int(float(f.get("offset") or 0) * SR), x.shape[1] - 256)
        b = x.shape[1] if not f.get("keep") else min(x.shape[1], a + max(256, int(float(f["keep"]) * SR)))
        if a > 0 or b < x.shape[1]:
            x = x[:, max(0, a):b].copy()
            k = min(x.shape[1] // 4, int(0.015 * SR))   # sin clic en los cortes
            r = np.linspace(0, 1, k, dtype=np.float32)
            if a > 0:
                x[:, :k] *= r
            if b < load_sample(f["path"]).shape[1]:
                x[:, -k:] *= r[::-1]
    elif kind == "kickfill":  # el remate cae en el punto elegido; el patrón suena antes
        bpm = tm.bpm[int(np.clip(np.floor(beat) - 1, 0, len(tm.bpm) - 1))] if beat > 0 else tm.bpm[0]
        beat_len = 60.0 / bpm * SR
        inst = f.get("inst") or "kick"
        x, roff = fills.generate(fill_hits(f, beat_len), beat_len, fills.get(inst, f.get("pattern")), fill_bars(f) * 4)
        anchor = int(round(beat * 60.0 / tm.bpm[0] * SR)) if beat <= 0 else int(round(tm.sample(beat)))
        pos = anchor - roff
        align = "start"
    elif kind == "repeat":
        align = f.get("align") or "end"
        nb = float(f.get("bars") or 2) * 4
        a_beat = beat - nb if align == "end" else beat
        e_beat = a_beat + nb
        bpm_end = tm.bpm[int(np.clip(np.floor(e_beat) - 1, 0, len(tm.bpm) - 1))] if e_beat > 0 else tm.bpm[0]
        beat_len = 60.0 / bpm_end * SR
        span = (tm.time(e_beat) - tm.time(a_beat)) * SR if a_beat >= 0 else nb * 60.0 / tm.bpm[0] * SR
        x = dsp.gen_repeat(repeat_hit(f, beat_len), beat_len, span, f.get("direction") or "slow", fragment_len(f, beat_len))
        pos = int(round(e_beat * 60.0 / tm.bpm[0] * SR)) if e_beat <= 0 else int(round(tm.sample(e_beat)))
        pos -= x.shape[1]
        align = "start"
    else:
        _, gen, default_align = dsp.GENERATED[kind]
        align = f.get("align") or default_align
        nb = float(f.get("bars") or (2 if kind in ("riser", "downlifter") else 1)) * 4
        if align == "end":
            n = pos - int(round(tm.sample(beat - nb)))
        else:
            n = int(round(tm.sample(beat + nb))) - pos
        x = gen(max(256, n))
    if align == "end":
        pos -= x.shape[1]
    g = float(f.get("gain_db") or 0)
    if g:
        x *= 10 ** (g / 20)
    # fade de entrada y de salida (en beats), con curva suave en S
    fi, fo = float(f.get("fade_in") or 0), float(f.get("fade_out") or 0)
    if fi > 0 or fo > 0:
        bpm = tm.bpm[int(np.clip(np.floor(beat), 0, len(tm.bpm) - 1))] if beat > 0 else tm.bpm[0]
        bl, n = 60.0 / bpm * SR, x.shape[1]
        a, b = int(fi * bl), int(fo * bl)
        if a + b > n:   # los dos fades no pueden pasarse del largo del efecto
            a, b = int(n * a / (a + b)), n - int(n * a / (a + b))
        if a > 1:
            x[:, :a] *= ((1 - np.cos(np.linspace(0, np.pi, a))) / 2).astype(np.float32)
        if b > 1:
            x[:, n - b:] *= ((1 + np.cos(np.linspace(0, np.pi, b))) / 2).astype(np.float32)
    return pos, x


# ---------------------------------------------------------------- render
def render(project, quality="fast", loop=False):
    main = flatten(project)
    if not main:
        raise ValueError("El arreglo está vacío.")
    placed = place(main)
    tm = TempoMap(project["bpm"], placed)
    starts = section_starts(project, placed)
    main_end = int(round(tm.sample(tm.main_end)))
    pieces, markers = [], []

    # Remates de bombo: tramos donde se silencian stems de la canción (y de las capas) mientras suenan
    duck = []
    for f in project.get("fx", []):
        mute = DUCK_MODES.get(duck_mode(f)) if f.get("kind") == "kickfill" else None
        if mute:
            anchor = starts[f.get("sec", "intro")] + float(f.get("at", 0)) * 4
            a = int(round(tm.sample(max(0.0, anchor - fill_bars(f) * 4))))
            c = int(round(tm.sample(max(0.0, anchor))))
            if c > a:
                duck.append((a, c, mute))

    for i, (b, pos, nb) in enumerate(placed):
        buf, off, extra = _render_block(b, pos, tm, quality, at_output_start=(pos == 0), duck=duck)
        pieces += [(off, buf), *extra]
        # Compás 0 (anacrusa): si la canción arranca en el compás 1 y hay audio antes del primer beat
        # (un "yeah", una entrada de voz), puede sonar encima del final del bloque anterior. Por defecto
        # solo si es una entrada corta (ver Track.pickup); `pickup` en el bloque lo fuerza a sí o no.
        t = store.get(b["tid"])
        if (b["role"] == "song" and b.get("kind") != "repeat" and float(b["start"]) == 0 and pos >= 4
                and pickup_on(b, t)):
            seg, O0 = _render_source(t, b["stems"], -1, 1, pos - 4, tm, float(b.get("semis") or 0), quality, 0, 0)
            k = min(H, seg.shape[1])
            if k:
                seg[:, -k:] *= np.linspace(1, 0, k, dtype=np.float32)
            g = float(b.get("gain_db") or 0)
            pieces.append((O0, seg * (10 ** (g / 20)) if g else seg))
        markers.append({"lane": "main", "index": i, "role": b["role"], "time": float(tm.time(pos)),
                        "end": float(tm.time(pos + nb)), "label": b.get("label") or ROLE_NAMES[b["role"]]})

    for j, L in enumerate(project.get("layers", [])):
        beat = starts[L.get("sec", "intro")] + float(L.get("at", 0)) * 4
        nb = beats_of(L)
        buf, off, extra = _render_block(L, beat, tm, quality, at_output_start=(beat <= 0), duck=duck)
        pieces += [(off, buf), *extra]
        markers.append({"lane": "layer", "index": j, "time": float(tm.time(beat)), "end": float(tm.time(beat + nb))})

    fx_offs = []
    for k, f in enumerate(project.get("fx", [])):
        off, x = _render_fx(f, starts, tm)
        pieces.append((off, x))
        fx_offs.append(off)
        markers.append({"lane": "fx", "index": k, "time": off / SR, "end": (off + x.shape[1]) / SR})

    # Espacio previo: efectos que terminan en el compás 1 (p. ej. la repetición que se frena)
    # suenan antes del inicio; se agrega ese tiempo al comienzo (máx. 4 compases).
    pre = 0
    if fx_offs and not loop:
        pre = int(min(PRE_MAX_BEATS * 60 / tm.bpm[0] * SR, max(0, -min(fx_offs))))
    if pre:
        pieces = [(o + pre, a) for o, a in pieces]
        for m in markers:
            m["time"] += pre / SR
            m["end"] += pre / SR
    main_end += pre

    if loop:
        total = main_end
    else:
        cap = main_end + int(round(16 * 60 / tm.bpm[tm.main_beats] * SR))  # hasta 4 compases de cola
        total = min(cap, max([main_end] + [o + a.shape[1] for o, a in pieces]))
    out = np.zeros((2, total), np.float32)
    for o, a in pieces:
        a0, a1 = max(0, o), min(total, o + a.shape[1])
        if a1 > a0:
            out[:, a0:a1] += a[:, a0 - o:a1 - o]

    master = project.get("master") or {}
    lufs_in = None
    if master.get("normalize") and not loop:
        lufs_in = dsp.loudness(out)
        if np.isfinite(lufs_in):
            gdb = float(np.clip(float(master.get("lufs", -9)) - lufs_in, -12, 8))
            out *= 10 ** (gdb / 20)
    out = dsp.limit(out)
    if not loop:
        k = min(441, total)
        out[:, total - k:] *= np.linspace(1, 0, k, dtype=np.float32)
    ps = pre / SR
    info = {"duration": total / SR, "markers": markers, "main_end": main_end / SR, "pre": ps,
            "beats": (tm.t[:tm.main_beats + 1] + ps).tolist(),
            "tempo": [(t + ps, b, k) for t, b, k in tm.events()], "lufs_in": lufs_in}
    return out, info
