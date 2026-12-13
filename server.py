"""XtendoDJ — servidor local. Ejecutar con iniciar.bat"""
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import traceback
import uuid
import webbrowser
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Dict, List, Literal, Optional, Union

import numpy as np
import soundfile as sf
import uvicorn
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from engine import audio, music, rekordbox, store, templates
from engine import fills
from engine.dsp import DEFAULT_KICK, GENERATED, KICK_PATTERNS, peaks
from engine.render import ROLE_NAMES, ROLES, render

ROOT = Path(__file__).resolve().parent
MUSIC = ROOT.parent
STATIC = ROOT / "static"
UPLOADS = ROOT / "uploads"
SETTINGS = ROOT / "settings.json"
# proyectos y preferencias de la interfaz, registro de la ventana (XTENDODJ_DATA: otra carpeta, para pruebas)
DATA = Path(os.environ.get("XTENDODJ_DATA") or ROOT / "data")
PORT = 8765
SKIP_DIRS = {"App", "PioneerDJ", "rekordbox", ".venv", "cache", "uploads"}

@asynccontextmanager
async def lifespan(_app):
    maintain_later(compact=True, delay=20)   # limpieza de la caché, un rato después de abrir (no compite con la primera carga)
    yield


app = FastAPI(title="XtendoDJ", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=STATIC), name="static")


@app.middleware("http")
async def no_cache_static(request, call_next):
    """El navegador revisa siempre si hay una versión nueva de la interfaz (evita quedarse con una vieja)."""
    resp = await call_next(request)
    if request.url.path.startswith("/static/"):
        resp.headers["Cache-Control"] = "no-cache"
    return resp
executor = ThreadPoolExecutor(max_workers=1)   # GPU / trabajos largos, en serie
jobs: Dict[str, dict] = {}
_preview = {"wav": None}


def settings():
    s = {"default_outdir": str(MUSIC / "Extended"),
         "fx_dirs": [str(p) for p in MUSIC.iterdir() if p.is_dir() and re.search(r"efecto|fx|sample", p.name, re.I)]}
    try:
        s.update(json.loads(SETTINGS.read_text(encoding="utf-8")))
    except Exception:
        pass
    return s


# ---------------------------------------------------------------- modelos
class Block(BaseModel):
    tid: str
    start: float                                 # compases (admite fracciones: 0.25 = 1 beat, 0.0625 = semicorchea)
    bars: float = Field(ge=0.0625, le=512)
    repeat: int = Field(1, ge=1, le=64)
    stems: Dict[str, float]
    fade: str = "none"
    filter: str = "none"
    filter_bars: Optional[float] = Field(None, ge=0.0625, le=512)   # el filtro actúa solo en los últimos/primeros N compases
    filter_q: Optional[float] = Field(None, ge=0.5, le=8)           # resonancia del filtro
    end: str = "none"
    gain_db: float = Field(0, ge=-30, le=12)
    semis: float = Field(0, ge=-12, le=12)
    tempo_to: Optional[float] = Field(None, gt=40, lt=250)
    space: str = "none"                         # reverb / eco
    space_amt: float = Field(0.5, ge=0, le=1)
    overlap: float = Field(0, ge=-64, le=512)   # compases que entra antes de que termine el anterior (negativo = silencio entre los dos)
    # bloque de tipo «repetición» (un golpe que se repite y se frena/acelera hasta el bloque siguiente)
    kind: str = "audio"                         # audio | repeat
    direction: str = "slow"
    src: str = "song"
    bar: float = 0
    hit: float = Field(1.0, gt=0, le=16)   # largo del fragmento que se repite, en beats
    snap: bool = True
    path: Optional[str] = None
    pickup: Optional[bool] = None             # canción: que el compás 0 suene encima del bloque anterior (None = automático)
    curve: Optional[float] = Field(None, ge=0.0625, le=16)   # repetición: largo de la curva (si es mayor que el bloque, se corta)
    anchor: Optional[str] = None
    label: Optional[str] = None


class Layer(Block):
    sec: str = "intro"
    at: float = Field(0, ge=0, le=2000)


class Fx(BaseModel):
    kind: str
    path: Optional[str] = None
    name: Optional[str] = None
    sec: str = "intro"
    at: float = Field(0, ge=-64, le=2000)
    bars: float = Field(2, gt=0, le=64)
    gain_db: float = Field(0, ge=-30, le=12)
    align: Optional[str] = None
    offset: Optional[float] = Field(None, ge=0, le=600)  # sample recortado por delante: segundos que se salta
    keep: Optional[float] = Field(None, gt=0, le=600)    # sample acortado: segundos que suenan (desde offset)
    fade_in: Optional[float] = Field(None, ge=0, le=256)  # fade de entrada, en beats
    fade_out: Optional[float] = Field(None, ge=0, le=256) # fade de salida, en beats
    # repetición que se frena / acelera
    direction: str = "slow"
    src: str = "song"
    tid: Optional[str] = None
    bar: float = 0
    stems: Optional[Dict[str, float]] = None
    hit: float = Field(1.0, gt=0, le=16)   # largo del fragmento que se repite, en beats
    snap: bool = True                      # ajustar al inicio exacto del golpe
    duck: bool = True                      # (antiguo) remate de bombo: cortar la batería
    duck_mode: Optional[str] = None        # remate de bombo: none | drums | drums_bass | all (qué se silencia)
    pattern: Optional[str] = None          # remate de bombo: patrón (ver dsp.KICK_PATTERNS)
    length: Optional[float] = Field(None, ge=0.25, le=4)   # remate de bombo: largo en compases
    accomp: Optional[str] = None           # remate de bombo: none | kit (caja y hi-hats de la canción)
    inst: Optional[str] = None             # remate: kick | snare | dembow (ver engine/fills.py)
    kick_path: Optional[str] = None        # remate de caja/dembow: bombo de un sample del pack


class FxPreviewReq(BaseModel):
    fx: Fx
    bpm: float = Field(gt=40, lt=250)


class Master(BaseModel):
    normalize: bool = False
    lufs: float = Field(-9.0, ge=-20, le=-4)


class Project(BaseModel):
    bpm: float = Field(gt=40, lt=250)
    intro: List[Block] = []
    song: List[Block] = []
    outro: List[Block] = []
    layers: List[Layer] = []
    fx: List[Fx] = []
    master: Master = Master()


class SnippetReq(BaseModel):
    block: Block
    bpm: float = Field(gt=40, lt=250)


class ExportReq(BaseModel):
    project: Project
    format: str = "mp3"
    outdir: str = ""
    suffix: str = " (Extended Mix)"
    xml: bool = True
    on_exists: Literal["replace", "rename"] = "rename"   # si el archivo ya existe: reemplazar o guardar como "nombre (1)"


class ExistsReq(BaseModel):
    tid: str = ""                                          # exportar: la canción principal del proyecto
    paths: List[str] = Field(default_factory=list, max_length=300)   # lote: los archivos originales
    format: str = "mp3"
    outdir: str = ""
    suffix: str = " (Extended Mix)"


class GridReq(BaseModel):
    op: str          # auto | bpm | mult | nudge | shift | downbeat | second
    value: float = 0
    snap: bool = True
    win: float = Field(0.07, ge=0.005, le=0.1)   # cuánto puede correrse para caer en el golpe (s)


class PathReq(BaseModel):
    path: str


class TemplateReq(BaseModel):
    template: Union[str, dict]


class SaveTemplateReq(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    tid: str
    project: Project


class BatchReq(BaseModel):
    paths: List[str] = Field(min_length=1, max_length=300)
    template: Union[str, dict]
    format: str = "mp3"
    outdir: str = ""
    suffix: str = " (Extended Mix)"
    xml: bool = True
    normalize: bool = False
    lufs: float = -9.0
    on_exists: Literal["replace", "rename"] = "rename"


# ---------------------------------------------------------------- utilidades
def get_track(tid):
    try:
        return store.get(tid)
    except KeyError:
        raise HTTPException(404, "Canción no encontrada en caché. Vuelve a abrirla.")
    except RuntimeError as e:   # su archivo original ya no está
        raise HTTPException(404, str(e))


# ---------------------------------------------------------------- espacio en disco
_maint = threading.Lock()


def saved_tids():
    """Canciones que usan los proyectos guardados (la principal y las de los mashups)."""
    out = set()
    for k, v in _kv_items().items():
        if k.startswith("xs:proj2:"):
            out.add(k.split(":", 2)[2])
            try:
                out.update(json.loads(v).get("tids") or [])
            except Exception:
                pass
    return out


def maintain_cache(compact=False):
    """Limpieza de la caché (settings.json: cache_max_gb, por defecto 5; cache_days, por defecto 7) y, al iniciar,
    compactación de los análisis de versiones anteriores."""
    if not _maint.acquire(blocking=False):
        return
    try:
        cfg = settings()
        r = store.cleanup(float(cfg.get("cache_max_gb", 5)), float(cfg.get("cache_days", 7)), keep_missing=saved_tids())
        if r["deleted"]:
            print(f"  caché: se borraron {r['deleted']} análisis sin usar ({r['freed'] / store.GB:.2f} GB); "
                  f"quedan {r['count']} ({r['total'] / store.GB:.2f} GB)")
        if compact:
            saved = store.compact_old()
            if saved:
                print(f"  caché: análisis anteriores compactados, {saved / store.GB:.2f} GB menos")
    except Exception:
        traceback.print_exc()
    finally:
        _maint.release()


def maintain_later(compact=False, delay=0.0):
    t = threading.Timer(delay, maintain_cache, kwargs={"compact": compact})
    t.daemon = True
    t.start()



def check_project(p: Project):
    d = p.model_dump()
    blocks = [b for r in ROLES for b in d[r]] + d["layers"]
    if not any(d[r] for r in ROLES):
        raise HTTPException(400, "El arreglo está vacío.")
    for b in blocks:
        if b.get("kind") == "repeat":
            check_fx({**b, "kind": "repeat"})
            continue
        g = get_track(b["tid"]).grid
        if b["start"] < g["first_bar"] - 1e-6 or b["start"] + b["bars"] > g["n_bars"] + 1e-6:
            raise HTTPException(400, f"Un bloque está fuera de la canción (compás {b['start'] + 1}).")
    for f in d["fx"]:
        check_fx(f)
    total = sum(b["bars"] * b["repeat"] for r in ROLES for b in d[r])
    if total > 2000:
        raise HTTPException(400, "El arreglo es demasiado largo.")
    return d


def check_fx(f):
    relink_fx([f])
    needs_file = f["kind"] == "sample" or (f["kind"] in ("repeat", "kickfill") and f["src"] == "sample")
    if f["kind"] == "kickfill" and (f.get("inst") or "kick") not in fills.TYPES:
        raise HTTPException(400, f"Remate desconocido: {f.get('inst')}")
    if f.get("kick_path") and not Path(f["kick_path"]).is_file():
        raise HTTPException(400, f"No encuentro el bombo: {f['kick_path']}")
    if needs_file:
        if not f["path"] or not Path(f["path"]).is_file():
            raise HTTPException(400, f"No encuentro el sonido: {f.get('name') or f['path']}")
    elif f["kind"] in ("repeat", "kickfill"):
        if not f["tid"]:
            raise HTTPException(400, "Falta la canción de la que sale el sonido")
        g = get_track(f["tid"]).grid
        if not g["first_bar"] <= f["bar"] < g["n_bars"]:
            raise HTTPException(400, "El sonido elegido está fuera de la canción")
    elif f["kind"] not in GENERATED:
        raise HTTPException(400, f"Efecto desconocido: {f['kind']}")


def main_track(d):
    for r in ("song", "intro", "outro"):
        if d[r]:
            return store.get(d[r][0]["tid"])


def wav_bytes(x):
    buf = io.BytesIO()
    sf.write(buf, x.T, audio.SR, format="WAV", subtype="PCM_16")
    return buf.getvalue()


def safe_name(s):
    return re.sub(r'[<>:"/\\|?*]', "_", s).strip()


def out_path(src, fmt, outdir, suffix):
    """Dónde se guarda lo exportado de `src` (sin mirar si ya existe)."""
    return Path(outdir.strip() or settings()["default_outdir"]) / f"{safe_name(Path(src).stem + suffix)}.{fmt}"


def free_path(p):
    """El primer nombre libre al estilo de Windows: "nombre (1).mp3", "nombre (2).mp3"…"""
    n, cand = 1, p
    while cand.exists():
        cand = p.with_name(f"{p.stem} ({n}){p.suffix}")
        n += 1
    return cand


def do_export(d, fmt, outdir, suffix, xml, quality="high", on_exists="rename"):
    if fmt not in ("mp3", "wav", "flac"):
        raise HTTPException(400, "Formato no válido")
    y, info = render(d, quality)
    t = main_track(d)
    src = Path(t.meta["path"])
    out = out_path(src, fmt, outdir, suffix)
    out.parent.mkdir(parents=True, exist_ok=True)
    outdir = out.parent
    if on_exists == "rename":
        out = free_path(out)
    tags = t.meta["tags"]
    title = f"{tags['title']}{suffix}"
    audio.encode(y, out, fmt, src_path=src, title=title)
    xml_path = None
    if xml:
        lag = audio.measure_lag(y, out) if fmt == "mp3" else 0.0
        cues, num, last = [], 0, None
        for m in info["markers"]:
            if m["lane"] != "main":
                continue
            if m["label"] != last and num < 8:
                cues.append({"name": m["label"], "time": m["time"], "num": num, "section": m["role"]})
                num += 1
            last = m["label"]
            cues.append({"name": m["label"], "time": m["time"], "num": -1, "section": m["role"]})
        xml_path = rekordbox.update(outdir / "rekordbox_extended.xml", out, title, tags["artist"],
                                    d["bpm"], info["duration"], cues, tempo=info["tempo"], offset=lag)
    return {"path": str(out), "xml": str(xml_path) if xml_path else None, "duration": info["duration"]}


_lib = {"time": 0, "files": []}


def library():
    if time.time() - _lib["time"] > 120:
        files = []
        for dirpath, dirnames, filenames in os.walk(MUSIC):
            dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS and not d.startswith(".")]
            for f in filenames:
                if not f.startswith("._") and Path(f).suffix.lower() in audio.AUDIO_EXT:
                    files.append(os.path.join(dirpath, f))
        _lib.update(time=time.time(), files=files)
    return _lib["files"]


def fx_files():
    out = []
    for root in settings()["fx_dirs"]:
        for dirpath, _, filenames in os.walk(root):
            for f in filenames:
                if not f.startswith("._") and Path(f).suffix.lower() in audio.AUDIO_EXT:
                    p = Path(dirpath) / f
                    out.append({"path": str(p), "name": p.stem,
                                "folder": str(p.parent.relative_to(Path(root).parent))})
    return sorted(out, key=lambda x: (x["folder"].lower(), x["name"].lower()))


_fx_names = {"time": 0, "map": {}}


def relink(path):
    """Si un sonido ya no está donde estaba (se renombró o movió la carpeta), lo busca por el nombre del archivo
    en las carpetas de efectos y en la música. Si hay varios con ese nombre, elige el que comparte más carpetas
    de la ruta anterior (p. ej. KICK/KICK (3).wav y no SNARE/... (3).wav). Devuelve la ruta encontrada o la misma."""
    if not path or Path(path).is_file():
        return path
    if time.time() - _fx_names["time"] > 30:
        m = {}
        for p in [f["path"] for f in fx_files()] + library():
            m.setdefault(Path(p).name.lower(), []).append(p)
        _fx_names.update(time=time.time(), map=m)
    old = [x.lower() for x in Path(path).parts[:-1]][::-1]
    cands = list(dict.fromkeys(_fx_names["map"].get(Path(path).name.lower(), [])))
    if not cands:
        return path

    def shared(c):   # carpetas en común contando desde el archivo hacia arriba
        n = 0
        for a, b in zip(old, [x.lower() for x in Path(c).parts[:-1]][::-1]):
            if a != b:
                break
            n += 1
        return n, -abs(len(Path(c).parts) - len(old) - 1)
    return max(cands, key=shared)


def relink_fx(fx):
    """Arregla las rutas de los sonidos de una lista de efectos (en el lugar)."""
    for f in fx:
        for k in ("path", "kick_path"):
            if f.get(k):
                f[k] = relink(f[k])
    return fx


def new_job(**kw):
    jid = uuid.uuid4().hex[:10]
    jobs[jid] = {"state": "running", "progress": 0.0, "message": "En cola…", **kw}
    return jid


# ---------------------------------------------------------------- rutas: biblioteca y análisis
@app.get("/")
def index():
    """La página con cada archivo de la interfaz marcado con su versión: si la app cambia, el navegador
    descarga todo de nuevo y nunca mezcla archivos nuevos con otros viejos guardados en su caché."""
    html = (STATIC / "index.html").read_text(encoding="utf-8")
    js = sorted((STATIC / "js").glob("*.js"))
    stamp = "".join(f"{f.name}{f.stat().st_mtime_ns}" for f in [*js, STATIC / "style.css", STATIC / "index.html"])
    v = hashlib.sha1(stamp.encode()).hexdigest()[:10]
    importmap = {"imports": {f"/static/js/{f.name}": f"/static/js/{f.name}?v={v}" for f in js}}
    html = html.replace('href="/static/style.css"', f'href="/static/style.css?v={v}"')
    html = html.replace('<script type="module" src="/static/js/app.js">',
                        f'<script type="importmap">{json.dumps(importmap)}</script>\n'
                        f'<script type="module" src="/static/js/app.js?v={v}">')
    return HTMLResponse(html, headers={"Cache-Control": "no-store"})


# ---------------------------------------------------------------- datos de la interfaz en disco
# Proyectos guardados, preferencias y sonidos elegidos. Antes vivían solo en el navegador (localStorage);
# ahora se guardan también en data/store, así los ve igual la ventana de la app que cualquier navegador.
KV_DIR = DATA / "store"
_kv = {"items": None}
_kv_lock = threading.Lock()


def _kv_file(k):
    return KV_DIR / f"{re.sub(r'[^A-Za-z0-9_.-]', '_', k)[:80]}-{hashlib.sha1(k.encode()).hexdigest()[:8]}.json"


def _kv_items():
    if _kv["items"] is None:
        items = {}
        for f in KV_DIR.glob("*.json") if KV_DIR.exists() else []:
            try:
                d = json.loads(f.read_text(encoding="utf-8"))
                items[d["k"]] = d
            except Exception:
                pass
        _kv["items"] = items
    return _kv["items"]


def _kv_put(k, v, seq):
    with _kv_lock:
        items = _kv_items()
        if k in items and seq <= items[k].get("seq", 0):
            return False          # llegó tarde una versión más vieja: se ignora
        d = {"k": k, "v": v, "seq": seq}
        KV_DIR.mkdir(parents=True, exist_ok=True)
        f = _kv_file(k)
        tmp = f.with_suffix(".tmp")
        tmp.write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, f)
        items[k] = d
        return True


class KvPut(BaseModel):
    k: str = Field(min_length=1, max_length=300)
    v: str = Field(max_length=20_000_000)
    seq: int = 0


@app.get("/api/kv")
def kv_all():
    with _kv_lock:
        return {k: d["v"] for k, d in _kv_items().items()}


@app.put("/api/kv")
def kv_put(req: KvPut):
    return {"saved": _kv_put(req.k, req.v, req.seq)}


@app.post("/api/kv/import")
def kv_import(items: Dict[str, str]):
    """Lo que había solo en un navegador se copia al disco (sin pisar lo que ya está guardado)."""
    n = 0
    for k, v in items.items():
        if k.startswith("xs:") and len(k) <= 300 and k not in _kv_items():
            n += _kv_put(k, v, 1)
    return {"imported": n}


@app.get("/api/config")
def config():
    s = settings()
    return {"music_root": str(MUSIC), "default_outdir": s["default_outdir"], "fx_dirs": s["fx_dirs"],
            "generated_fx": {k: {"name": v[0], "align": v[2]} for k, v in GENERATED.items()},
            "kick_patterns": {k: {"name": v["name"], "len": v["len"]} for k, v in KICK_PATTERNS.items()},
            "default_kick": DEFAULT_KICK,
            "default_template": templates.DEFAULT,
            "fill_samples": {k: relink(v) for k, v in (s.get("fill_samples") or {}).items() if v and Path(relink(v)).is_file()},
            "fill_types": fill_types()}


def fill_types():
    """Tipos de redoble con sus patrones (los de la app y los del usuario) para las tarjetas."""
    return {k: {"name": fills.TYPES[k], "default": fills.DEFAULT[k], "duck": fills.DEFAULT_DUCK[k],
                "patterns": {p["id"]: {"name": p["name"], "len": p["len"], "mine": not p["builtin"]} for p in pats}}
            for k, pats in fills.all_patterns().items()}


# ---------------------------------------------------------------- Studio de redobles
class FillPattern(BaseModel):
    id: Optional[str] = None
    name: str = "Mi redoble"
    len: float = 8
    events: list = []
    final: List[str] = []


class FillPreviewReq(BaseModel):
    pattern: FillPattern
    bpm: float = Field(95, gt=40, lt=250)
    kick_path: Optional[str] = None      # sample del pack para el bombo (si no, el de la canción)
    snare_path: Optional[str] = None     # sample del pack para la caja (si no, la de la canción)
    tid: Optional[str] = None
    tail_beats: float = Field(1.5, ge=0, le=8)   # silencio después del remate (4 = un compás, para repetir en loop)


@app.get("/api/fills")
def fills_list():
    return {"patterns": fills.all_patterns(), "types": fills.TYPES, "fill_types": fill_types()}


@app.post("/api/fills")
def fills_save(p: FillPattern):
    d = p.model_dump()
    if d.get("id") and not str(d["id"]).startswith("U"):
        d["id"] = None   # los de la app no se modifican: se guarda una copia del usuario
    try:
        saved = fills.save(d)
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"pattern": saved, "fill_types": fill_types()}


@app.delete("/api/fills/{pid}")
def fills_delete(pid: str):
    if not pid.startswith("U"):
        raise HTTPException(400, "Los redobles que trae la app no se pueden borrar")
    fills.delete(pid)
    return {"fill_types": fill_types()}


@app.post("/api/fills/preview")
def fills_preview(req: FillPreviewReq):
    """Escuchar un redoble del Studio (aunque no esté guardado) con los sonidos elegidos."""
    try:
        pat = fills.clean(req.pattern.model_dump())
    except ValueError as e:
        raise HTTPException(400, str(e))
    from engine.render import drum_sample, kick_hit, fill_hits
    beat_len = 60.0 / req.bpm * audio.SR
    for pth in (req.kick_path, req.snare_path):
        if pth and not Path(pth).is_file():
            raise HTTPException(400, f"No encuentro el sonido: {pth}")
    f = {"kind": "kickfill", "inst": "dembow", "tid": req.tid, "bar": None,
         "src": "sample" if req.snare_path else "song", "path": req.snare_path, "kick_path": req.kick_path}
    if not req.tid and not (req.kick_path and req.snare_path):
        raise HTTPException(400, "Elige un sonido del pack para el bombo y la caja, o abre una canción")
    hits = fill_hits(f, beat_len)
    x, roff = fills.generate(hits, beat_len, pat)
    y = np.zeros((2, roff + int(round(beat_len * max(req.tail_beats, 1.0)))), np.float32)
    m = min(y.shape[1], x.shape[1])
    y[:, :m] += x[:, :m]
    return Response(wav_bytes(y), media_type="audio/wav")


@app.get("/api/library")
def search(q: str = "", limit: int = 60):
    toks = [t for t in q.lower().split() if t]
    if not toks:
        return []
    res = []
    for f in library():
        if all(t in f.lower() for t in toks):
            p = Path(f)
            res.append({"path": f, "name": p.stem, "folder": str(p.parent.relative_to(MUSIC))})
            if len(res) >= min(limit, 500):
                break
    return res


@app.post("/api/upload")
def upload(file: UploadFile = File(...)):
    UPLOADS.mkdir(exist_ok=True)
    dest = UPLOADS / safe_name(Path(file.filename or "audio").name)
    with open(dest, "wb") as fh:
        shutil.copyfileobj(file.file, fh)
    return {"path": str(dest)}


@app.post("/api/analyze")
def analyze(req: PathReq):
    p = Path(req.path)
    if not p.is_file() or p.suffix.lower() not in audio.AUDIO_EXT:
        raise HTTPException(400, "Archivo de audio no válido.")
    jid = new_job(message="En espera (termina otra canción que se está analizando)…")

    def progress(pr, msg):
        if jobs[jid].get("cancel"):   # se eligió otra canción: se deja de analizar esta
            raise Cancelled()
        jobs[jid].update(progress=pr, message=msg)

    def run():
        try:
            progress(0.0, "Iniciando…")
            tid = store.analyze(p, progress)
            t = store.get(tid)
            rb = t.auto_rekordbox(settings().get("rekordbox_anlz"))
            jobs[jid].update(state="done", tid=tid, progress=1.0, rekordbox=rb_message(rb) if rb else None)
            maintain_later()
        except Cancelled:
            jobs[jid].update(state="cancelled", message="Cancelado")
        except Exception as e:
            traceback.print_exc()
            jobs[jid].update(state="error", message=str(e))

    executor.submit(run)
    return {"job": jid}


class Cancelled(Exception):
    pass


@app.post("/api/job/{jid}/cancel")
def job_cancel(jid: str):
    """Cancela un análisis (por ejemplo, si se eligió otra canción mientras cargaba)."""
    if jid in jobs and jobs[jid]["state"] == "running":
        jobs[jid]["cancel"] = True
    return {"ok": True}


@app.get("/api/job/{jid}")
def job(jid: str):
    if jid not in jobs:
        raise HTTPException(404, "Trabajo no encontrado")
    return jobs[jid]


@app.get("/api/track/{tid}")
def track(tid: str):
    t = get_track(tid)
    return {**t.info(), "peaks": store.peaks_of(tid), "peak_rate": 100,
            "rb_available": t.rekordbox_available(settings().get("rekordbox_anlz"))}


def rb_message(r):
    msg = f"Grilla de rekordbox: {r['bpm']:.2f} BPM"
    if r.get("offset_ms"):
        msg += f" (corregí {r['offset_ms']:.0f} ms por la cabecera del MP3)"
    if r.get("dynamic"):
        msg += f" · rekordbox la tiene con tempo variable ({r['bpm_lo']:.1f}–{r['bpm_hi']:.1f}); por ahora se usa su tempo promedio"
    return msg


@app.post("/api/track/{tid}/grid")
def set_grid(tid: str, req: GridReq):
    """Ajuste manual de la grilla (dónde está el beat)."""
    t = get_track(tid)
    bpm, db = t.manual()
    v, snapped, msg = req.value, None, None
    if req.op == "auto":
        t.set_overrides({})
    elif req.op == "bpm":
        if not 50 <= v <= 220:
            raise HTTPException(400, "BPM fuera de rango (50–220)")
        t.set_manual(v, db)
    elif req.op == "mult":
        if v not in (0.5, 2.0) or not 50 <= bpm * v <= 220:
            raise HTTPException(400, "No se puede cambiar el tempo a ese valor")
        t.set_manual(bpm * v, db)
    elif req.op == "nudge":
        if abs(v) > 0.5:
            raise HTTPException(400, "Desplazamiento demasiado grande")
        t.set_manual(bpm, db + v)
    elif req.op == "shift":
        t.set_manual(bpm, db + v * 60.0 / bpm)
    elif req.op == "rekordbox":
        r = t.use_rekordbox(settings().get("rekordbox_anlz"))
        if r is None:
            raise HTTPException(404, "rekordbox no tiene analizada esta canción (o no encontré su carpeta de análisis).")
        msg = rb_message(r)
    elif req.op in ("downbeat", "second"):
        if not 0 <= v <= t.meta["duration"]:
            raise HTTPException(400, "Posición fuera de la canción")
        snapped = t.snap_onset(v, win=req.win) if req.snap else v
        if req.op == "downbeat":
            t.set_manual(bpm, snapped)
            msg = f"El «1» quedó en {snapped:.3f}s"
        else:
            bar = 240.0 / bpm
            n = round((snapped - db) / bar)
            if n == 0:
                raise HTTPException(400, "Elige un «1» al menos un compás más lejos del primero (mientras más lejos, más exacto).")
            new_bpm = 240.0 * abs(n) / abs(snapped - db)
            if abs(new_bpm / bpm - 1) > 0.06:
                raise HTTPException(400, f"Ese punto daría {new_bpm:.2f} BPM, muy distinto de {bpm:.2f}. "
                                         "¿Marcaste un «1» (primer beat del compás)?")
            t.set_manual(new_bpm, db)
            msg = f"{abs(n)} compases entre los dos «1» → {new_bpm:.3f} BPM"
    else:
        raise HTTPException(400, "Operación de grilla desconocida")
    return {**t.info(), "snapped": snapped, "message": msg}


@app.get("/api/track/{tid}/mix")
def mix(tid: str):
    f = store.CACHE / tid / "mix.flac"
    if f.exists():   # cachés anteriores
        return FileResponse(f, media_type="audio/flac")
    buf = io.BytesIO()   # la mezcla (leída del archivo original) ya está en memoria
    sf.write(buf, get_track(tid).sig["mix"].T, audio.SR, format="WAV", subtype="PCM_16")
    return Response(buf.getvalue(), media_type="audio/wav")


@app.get("/api/track/{tid}/source")
def track_source(tid: str):
    """Archivo de una canción cuyo análisis se borró para ahorrar espacio (para volver a analizarla)."""
    p = store.gone_path(tid)
    if not p:
        raise HTTPException(404, "No sé de qué archivo era esa canción.")
    return {"path": p, "name": Path(p).stem}


@app.get("/api/keyshift")
def keyshift(src: str, dst: str):
    a, b = get_track(src).meta.get("key"), get_track(dst).meta.get("key")
    if not a or not b:
        raise HTTPException(400, "Falta la tonalidad")
    opts = []
    for s in range(-6, 7):
        k = music.key_info((a["pc"] + s) % 12, a["mode"])
        opts.append({"semis": s, "key": k, "distance": music.camelot_distance(k["camelot"], b["camelot"])})
    return {"src": a, "dst": b, "suggested": music.suggest_shift(a, b), "options": opts}


# ---------------------------------------------------------------- plantillas
@app.get("/api/templates")
def list_templates():
    return [{"id": t["id"], "name": t["name"], "builtin": t.get("builtin", False)} for t in templates.all_templates()]


@app.post("/api/track/{tid}/template")
def apply_template(tid: str, req: TemplateReq):
    t = get_track(tid)
    try:
        p = templates.apply(t, req.template)
    except KeyError:
        raise HTTPException(404, "Plantilla no encontrada")
    relink_fx(p.get("fx", []))
    return p


@app.post("/api/templates")
def save_template(req: SaveTemplateReq):
    t = get_track(req.tid)
    tpl = templates.from_project(req.project.model_dump(), t, req.name.strip())
    lst = [x for x in templates.load_user() if x["id"] != tpl["id"]]
    lst.append(tpl)
    templates.save_user(lst)
    return {"id": tpl["id"], "name": tpl["name"]}


@app.delete("/api/templates/{tpl_id}")
def delete_template(tpl_id: str):
    lst = templates.load_user()
    templates.save_user([x for x in lst if x["id"] != tpl_id])
    return {"ok": True}


# ---------------------------------------------------------------- FX
@app.get("/api/fx")
def fx_list(q: str = ""):
    toks = [t for t in q.lower().split() if t]
    return [f for f in fx_files() if all(t in (f["name"] + " " + f["folder"]).lower() for t in toks)][:300]


@app.get("/api/fx/audio")
def fx_audio(path: str):
    p = Path(path).resolve()
    if not any(str(p).lower().startswith(str(Path(r).resolve()).lower()) for r in settings()["fx_dirs"]) or not p.is_file():
        raise HTTPException(404)
    return FileResponse(p)


@app.get("/api/fx/generated/{kind}")
def fx_generated(kind: str, bpm: float = 95, bars: float = 2):
    if kind not in GENERATED:
        raise HTTPException(404)
    n = int(bars * 4 * 60 / bpm * audio.SR)
    return Response(wav_bytes(GENERATED[kind][1](n)), media_type="audio/wav")


@app.post("/api/fx/preview")
def fx_preview(req: FxPreviewReq):
    """Escuchar un efecto suelto (cualquier tipo) al BPM dado."""
    f = req.fx.model_dump()
    check_fx(f)
    from engine.render import TempoMap, _render_fx
    tm = TempoMap(req.bpm, [])
    starts = {r: 0 for r in ROLES}
    nb = float(f["bars"]) if f["kind"] != "sample" else 0
    f.update(sec="intro", at=nb if (f.get("align") or ("end" if f["kind"] in ("repeat", "riser", "kickfill") else "start")) == "end" else 0)
    _, x = _render_fx(f, starts, tm)
    return Response(wav_bytes(x), media_type="audio/wav")


# ---------------------------------------------------------------- render / exportar
@app.post("/api/snippet")
def snippet(req: SnippetReq):
    b = req.block.model_dump()
    g = get_track(b["tid"]).grid
    if b["kind"] == "repeat":
        check_fx({**b, "kind": "repeat"})
    elif b["start"] < g["first_bar"] - 1e-6 or b["start"] + b["bars"] > g["n_bars"] + 1e-6:
        raise HTTPException(400, "Bloque fuera de la canción")
    b.update(repeat=1, fade="none", end="none", tempo_to=None)
    y, _ = render({"bpm": req.bpm, "intro": [b]}, "fast", loop=True)
    return Response(wav_bytes(y), media_type="audio/wav")


@app.post("/api/render")
def do_render(p: Project):
    d = check_project(p)
    y, info = render(d, "fast")
    _preview["wav"] = wav_bytes(y)
    return {**info, "peaks": {"mix": peaks(y).tolist()}, "peak_rate": 100}


@app.get("/api/preview.wav")
def preview():
    if not _preview["wav"]:
        raise HTTPException(404, "Primero genera la vista previa")
    return Response(_preview["wav"], media_type="audio/wav", headers={"Cache-Control": "no-store"})


# Ventana para elegir una carpeta. El servidor corre en esta misma PC, así que la ventana le aparece al usuario.
# En Windows se usa la ventana moderna del sistema (engine/pick_folder.ps1); en otros sistemas, la de tkinter.
PICK_FOLDER_TK = r"""
import sys, tkinter as tk
from tkinter import filedialog
root = tk.Tk(); root.withdraw(); root.update()
p = filedialog.askdirectory(parent=root, initialdir=sys.argv[1] or None, mustexist=False, title=sys.argv[2])
sys.stdout.write(p or "")
"""
PICK_TITLE = "Elige la carpeta donde se guardan los archivos exportados"


class PickReq(BaseModel):
    initial: str = ""


@app.post("/api/pick-folder")
def pick_folder(req: PickReq):
    init = req.initial.strip()
    while init and not Path(init).is_dir():   # parte desde la carpeta más cercana que exista
        parent = str(Path(init).parent)
        init = "" if parent == init else parent
    if os.name == "nt":
        cmd = ["powershell", "-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File",
               str(ROOT / "engine" / "pick_folder.ps1"), "-Initial", init, "-Title", PICK_TITLE]
    else:
        cmd = [sys.executable, "-c", PICK_FOLDER_TK, init, PICK_TITLE]
    try:
        r = subprocess.run(cmd, capture_output=True, timeout=1800, env={**os.environ, "PYTHONIOENCODING": "utf-8"},
                           creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
    except subprocess.TimeoutExpired:
        return {"path": None}
    except OSError:
        r = None
    if r is None or r.returncode != 0:
        raise HTTPException(501, "No pude abrir la ventana para elegir carpeta; escribe la ruta a mano.")
    out = r.stdout.decode("utf-8", "replace").strip().lstrip("﻿")
    return {"path": str(Path(out)) if out else None}


@app.post("/api/export")
def export(req: ExportReq):
    d = check_project(req.project)
    return do_export(d, req.format, req.outdir, req.suffix, req.xml, on_exists=req.on_exists)


class RelinkReq(BaseModel):
    paths: List[str] = Field(default_factory=list, max_length=2000)


@app.post("/api/relink")
def relink_paths(req: RelinkReq):
    """Sonidos que cambiaron de carpeta: {ruta anterior: ruta nueva} (solo los que se encontraron en otro lugar)."""
    out = {}
    for p in dict.fromkeys(req.paths):
        n = relink(p)
        if n != p:
            out[p] = n
    return {"paths": out}


@app.post("/api/export/exists")
def export_exists(req: ExistsReq):
    """Antes de exportar: qué archivos ya están en la carpeta, y con qué nombre se guardarían si no se reemplazan."""
    srcs = list(req.paths)
    if req.tid:
        srcs.append(get_track(req.tid).meta["path"])
    res = []
    for s in srcs:
        o = out_path(s, req.format, req.outdir, req.suffix)
        if o.exists():
            res.append({"src": s, "name": o.name, "alt": free_path(o).name})
    return {"existing": res}


@app.post("/api/batch")
def batch(req: BatchReq):
    try:
        templates.find(req.template)
    except KeyError:
        raise HTTPException(404, "Plantilla no encontrada")
    items = [{"path": p, "name": Path(p).stem, "state": "pending", "message": ""} for p in req.paths]
    jid = new_job(items=items, message="Procesando…")

    def run():
        n = len(items)
        for i, it in enumerate(items):
            jobs[jid].update(progress=i / n, message=f"{i + 1}/{n}: {it['name']}")
            it["state"] = "running"
            try:
                def cb(pr, msg):
                    it["message"] = msg
                    jobs[jid]["progress"] = (i + 0.8 * pr) / n
                tid = store.analyze(Path(it["path"]), cb)
                t = store.get(tid)
                t.auto_rekordbox(settings().get("rekordbox_anlz"))
                proj = templates.apply(t, req.template)
                relink_fx(proj.get("fx", []))
                proj["master"] = {"normalize": req.normalize, "lufs": req.lufs}
                it["message"] = "Exportando…"
                res = do_export(proj, req.format, req.outdir, req.suffix, req.xml, on_exists=req.on_exists)
                it.update(state="done", message="Listo", out=res["path"])
                maintain_later()
            except Exception as e:
                traceback.print_exc()
                it.update(state="error", message=str(getattr(e, "detail", e)))
        ok = sum(it["state"] == "done" for it in items)
        jobs[jid].update(state="done", progress=1.0, message=f"Listo: {ok} de {n} canciones exportadas")

    executor.submit(run)
    return {"job": jid}


@app.post("/api/reveal")
def reveal(req: PathReq):
    p = Path(req.path)
    if not p.exists():
        raise HTTPException(404, "No existe")
    subprocess.Popen(["explorer", "/select,", str(p)])
    return {"ok": True}


def free_port(start):
    import socket
    for p in range(start, start + 50):
        with socket.socket() as s:
            try:
                s.bind(("127.0.0.1", p))
                return p
            except OSError:
                continue
    raise RuntimeError("No hay un puerto libre para la app")


LOADING_HTML = """<!doctype html><html><body style="margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;
justify-content:center;gap:18px;background:#0A0A0B;color:#8A8A93;font:15px system-ui,sans-serif">
<svg width="72" height="72" viewBox="0 0 240 240"><rect width="240" height="240" rx="60" fill="#18181B"/><rect x="36" y="56" width="80" height="40" rx="6" fill="#4A4A54"/>
<rect x="36" y="104" width="168" height="40" rx="6" fill="#FF6A13"/><rect x="36" y="152" width="112" height="40" rx="6" fill="#4A4A54"/></svg>
<div style="color:#EDEDEE;font-size:22px;letter-spacing:2px;font-weight:700"><span style="color:#FF6A13">X</span>TENDO<span style="color:#FF6A13">DJ</span></div>
<div>Abriendo…</div></body></html>"""


def run_window(port):
    """XtendoDJ en su propia ventana (con el motor de Edge, WebView2) en vez del navegador. La ventana aparece
    de inmediato con "Abriendo…" y carga la app cuando el servidor (que corre en este mismo proceso) está listo.
    Al cerrar la ventana se cierra todo."""
    t0 = time.time()
    import webview
    print(f"  ventana: pywebview cargado en {time.time() - t0:.1f}s")
    if os.name == "nt":   # la app se agrupa con su propio ícono en la barra de tareas (no como Python)
        import ctypes
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("XtendoDJ.App")
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning"))
    threading.Thread(target=server.run, daemon=True).start()
    icon = next((str(p) for p in (STATIC / "logo.ico", STATIC / "logo.ico.ico") if p.exists()), None)
    win = webview.create_window("XtendoDJ", html=LOADING_HTML, width=1500, height=950, min_size=(1000, 650),
                                background_color="#0A0A0B", text_select=True, maximized=True)

    def boot():
        for _ in range(1200):
            if server.started:
                break
            time.sleep(0.05)
        print(f"  servidor listo a los {time.time() - t0:.1f}s (puerto {port})")
        win.load_url(f"http://127.0.0.1:{port}")
        executor.submit(store.warmup)

    webview.start(boot, private_mode=False, storage_path=str(DATA / "webview"), icon=icon)
    server.should_exit = True
    os._exit(0)   # termina también los trabajos que quedaron corriendo (separación, exportación)

if __name__ == "__main__":
    if "--port" in sys.argv:
        PORT = int(sys.argv[sys.argv.index("--port") + 1])
    if "--window" in sys.argv:
        DATA.mkdir(parents=True, exist_ok=True)
        if sys.stdout is None or sys.stderr is None:   # sin consola (pythonw): los mensajes van a un archivo
            sys.stdout = sys.stderr = open(DATA / "xtendodj.log", "a", encoding="utf-8", buffering=1)
        print(f"\n---- {time.strftime('%Y-%m-%d %H:%M:%S')} XtendoDJ")
        try:
            run_window(free_port(PORT))
        except Exception as e:
            traceback.print_exc()
            if os.name == "nt":
                import ctypes
                ctypes.windll.user32.MessageBoxW(None, f"No se pudo abrir XtendoDJ en su ventana:\n{e}\n\nDetalle en {DATA / 'xtendodj.log'}.\n"
                                                 "Se abrirá en el navegador.", "XtendoDJ", 0x30)
            PORT = free_port(PORT)
        else:
            sys.exit(0)
    url = f"http://127.0.0.1:{PORT}"
    print(f"\n  XtendoDJ corriendo en {url}\n  (cierra esta ventana para detenerlo)\n")
    if "--no-browser" not in sys.argv:
        threading.Timer(1.5, lambda: webbrowser.open(url)).start()
    executor.submit(store.warmup)
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning")
