# XtendoDJ

[Leer en español](README.es.md)

XtendoDJ is a local app for building **extended versions, edits, transitions and mashups** for DJ sets.
It splits each song into stems with AI, detects tempo, bars, key and chorus, and lets you arrange intros
and outros from a web interface. Exports keep the original tags and cover art and come with an XML file
(beat grid and hot cues) ready to import into rekordbox.

It was built with reggaeton and Latin urban music in mind, and it works with any genre produced on a grid,
such as house, guaracha, pop, dembow or trap. All processing happens on your own computer.

![Main view with the song split into stems, the beat grid and the output timeline](docs/img/editor.png)

<details>
<summary>More screenshots</summary>

The arrangement below has a Hype intro with the chorus a cappella, an a cappella from another song
transposed into key, a slow-down repeat before bar 1, and a riser and impact where the song comes in.

![Arrangement with blocks, layers and effects](docs/img/arreglo.png)

The grid view below is zoomed in on the kicks, with a line on every beat and the metronome turned on.

![Manual beat grid adjustment](docs/img/grilla.png)

</details>

---

## Features

### Automatic analysis
- Four-stem separation (vocals, drums, bass, other) with Demucs.
- Beat and downbeat detection with beat_this, fitted to a constant-tempo grid and refined to the actual
  start of the kicks (typically within 1 ms on music produced in a DAW).
- Key detection in standard and Camelot notation.
- Chorus detection and an approximate split into sections (intro, verse, chorus, break, outro).

### Arrangement
- Intro, song and outro built from loops of bars, each with its own start, length, repeats and active stems.
- Built-in templates (DJ 32, DJ 16, Hype, drums only, instrumental) and your own saved templates.
  By default only the intro is built and the song plays through to its natural ending. Outros are optional,
  through the "con outro" templates or blocks added by hand.
- A structure editor splits the song into sections so you can remove, repeat or reorder parts.
- The output timeline has Main, Layers and FX lanes. Layers and effects can be dragged and snap to the beat.
- Undo and redo.

### Effects
- Per-block filter sweeps (low-pass and high-pass), fades, drum rolls (build-ups), stutter, a silent beat
  before the drop, and echo out.
- Sound effects from your own sample folder, placed on an exact bar.
- Generated riser, downlifter, impact and sub drop, synced to the tempo.
- Slow-down repeat. A short hit repeats fast and slows down until it lands exactly on the song's tempo,
  and a speed-up version does the opposite. It works well as a transition entry and can play before bar 1.

### Tempo and key
- Change the BPM of the whole result while keeping the key (Rubber Band).
- Tempo ramps inside a block, for example from 95 to 128 BPM to move from reggaeton into guaracha.
  The beat grid exported to rekordbox follows the ramp beat by beat.
- Pitch shifting by semitones, with formant preservation on vocals.

### Mashups
- Add other songs to the project and use their stems as layers, such as an a cappella over another
  track's instrumental.
- Layers are stretched to the project tempo automatically, and the app suggests a transposition to a
  compatible key based on the Camelot wheel.

### Hype intro
- Templates place the chorus a cappella over the intro drums, with a drum roll right before the song comes in.

### Manual beat grid
- A metronome plays over the song to check the grid, and also over the result preview.
- Set the first beat of a bar by clicking on the waveform. The position snaps to the start of the hit.
- Exact BPM from two distant downbeats, manual BPM, half and double tempo, and 2 ms or 10 ms nudges.

### Export
- MP3 320 kbps, WAV or FLAC, keeping the tags and cover art of the original file.
- Optional loudness normalization (LUFS) with a peak limiter.
- `rekordbox_extended.xml` with the beat grid (tempo ramps included), hot cues per section and memory
  cues per block.
- Batch processing applies a template to many songs and exports them all.

---

## How it works

| Stage | Tool |
|---|---|
| Audio decoding and encoding | ffmpeg (bundled through `imageio-ffmpeg`) |
| Stem separation | [Demucs](https://github.com/facebookresearch/demucs) (`htdemucs`) |
| Beats and downbeats | [beat_this](https://github.com/CPJKU/beat_this) |
| Key and chromagram | [librosa](https://librosa.org/) (Krumhansl-Kessler profiles) |
| Time-stretching, tempo ramps and pitch shifting | [Rubber Band](https://breakfastquay.com/rubberband/) through `pylibrb` |
| Loudness (LUFS) | `pyloudnorm` |
| Server | FastAPI and Uvicorn |
| Interface | Plain HTML, CSS and JavaScript with no build step, and audio through the Web Audio API |

The grid is modeled as a constant tempo. It is fitted to the detected beats with a robust regression,
corrected when the detector switches between half-time and normal time, and then refined by measuring the
onset of about 150 hits on the drum stem. Tempo ramps use Rubber Band in real-time mode with calibrated
latency compensation, with a measured error below 3 ms on ramps from 95 to 128 BPM.

---

## Requirements

- Windows 10 or 11. On macOS and Linux, run `server.py` directly (see below).
- Python 3.12.
- An NVIDIA GPU with 4 GB of VRAM or more is recommended. Stem separation takes about 20 seconds per song
  on a GPU and several minutes on a CPU.
- About 4 GB of disk space for dependencies and models, plus about 100 MB of cache per analyzed song.
- A modern browser (Edge, Chrome or Firefox).

---

## Installation

The app expects its folder to sit **inside your music folder**. The search bar scans the parent folder,
and exports go to `<music folder>/Extended` by default.

```
Music/
├── XtendoDJ/             <- this repository
├── Reggaeton/
├── DJ Effects/           <- detected as an effects folder
└── ...
```

### Windows

1. Install [Python 3.12](https://www.python.org/downloads/) and check "Add python.exe to PATH".
2. Clone or download this repository into your music folder.
3. Run `instalar.bat`. It creates a virtual environment in `.venv` and installs PyTorch (with CUDA when it
   finds an NVIDIA GPU) along with the other dependencies.
4. Run `iniciar.bat`. Your browser opens at `http://127.0.0.1:8765`.

The Demucs and beat_this models (about 160 MB) are downloaded the first time you analyze a song.

### Manual installation (any OS)

```bash
python3.12 -m venv .venv
# Windows: .venv\Scripts\activate    macOS/Linux: source .venv/bin/activate

# PyTorch with CUDA 12.4 (leave out --index-url for CPU or macOS)
pip install torch==2.5.1 torchaudio==2.5.1 --index-url https://download.pytorch.org/whl/cu124
pip install -r requirements.txt

python server.py
```

The `--no-browser` option starts the server without opening the browser.

---

## Usage

The interface is in Spanish. Button names appear below as they show in the app, with a translation where it helps.

### Making an extended version

1. Search for a song in the top bar, open it from disk or drag it into the window.
   The first analysis takes 30 to 50 seconds on a GPU and is cached after that.
2. Check the BPM and the grid. If something is off, see [Adjusting the beat grid](#adjusting-the-beat-grid).
3. The DJ 32 template is applied by default. It builds a 32-bar intro (drums, then bass, then melody)
   followed by the full song. To change it, pick another template or edit the blocks. Drag over the waveform
   to select bars and use "Añadir selección a" (add selection to) Intro, Canción (song) or Outro.
   To add an outro, pick a "con outro" template or add blocks to the Outro section. When an outro exists,
   the "Sugerida" (suggested) song button ends the song where the drums stop, so the outro comes in clean.
4. Each block has a play button that loops it at the result tempo.
5. Click "Generar vista previa" (generate preview) to hear everything, then "Exportar".

### Hype intro

Apply the **Hype 32** or **Hype 16** template. They play the song's drums with the chorus a cappella on top.
The chorus is detected automatically and marked on the waveform. You can move the chorus layer on the timeline
or choose another part with "Usar selección" (use selection).

### Mashups

1. With a project open, search for another song and click "+ Al proyecto" (add to project), or drag it into
   the window.
2. Select bars from that song and click **Acapella** or **Capa** (layer). The layer is placed at the timeline cursor.
3. The layer is stretched to the project tempo and transposed to a compatible key when needed. Under
   "Efectos y tono" (effects and key) you can choose a different transposition, and the compatible options are marked.

### Tempo transitions

Add a block to the outro (a drum loop, for example), open "Efectos y tono", enable "Rampa de tempo hasta"
(tempo ramp to) and enter the target BPM. For a full transition edit, add a block from the next song after it.

### Sound effects

Click on the timeline to place the cursor and add effects from the panel at the bottom. Effects set to
"Termina ahí" (ends there), such as risers and the slow-down repeat, finish at the cursor, so place it right
where the drop or the song comes in.

Effect folders are detected automatically. Any folder next to the project whose name contains "efecto", "fx"
or "sample" is used, and you can also list folders in `settings.json` (see [Configuration](#configuration)).

### Batch processing

Click "Lote" (batch), choose a template, search for songs or a folder, add them and click "Procesar".
New songs are analyzed first. Your own templates work in batch mode too, since they are defined relative to
detected points (intro loop, outro loop and chorus) and adapt to each song.

### Adjusting the beat grid

1. Turn on **Clic** and play the song. A click sounds on every beat, with a higher pitch on the first beat of each bar.
2. If the click does not line up with the kicks, click on the waveform over a kick that is the first beat of
   a bar and press **El 1 está aquí** ("the 1 is here"). The position snaps to the start of the hit.
3. For an exact BPM, mark another first beat far away (32 to 64 bars later) and press
   **Otro 1 aquí → BPM exacto** (another 1 here, exact BPM).
4. You can also type the BPM, halve or double it, nudge the grid by 2 or 10 ms, move the first beat by one
   beat, or go back to the automatic grid.

Ctrl and the mouse wheel zoom into the waveform and show a line on every beat. Your arrangement is kept when
you adjust the grid.

### Keyboard shortcuts

| Key | Action |
|---|---|
| Space | Play / pause |
| Ctrl + Z / Ctrl + Y | Undo / redo |
| Delete | Remove the selected item |
| Shift + click on the waveform | Extend the selection |
| Ctrl + mouse wheel | Zoom the waveform or the timeline |

---

## Importing into rekordbox

With the "rekordbox.xml" option enabled, every export adds the track to `rekordbox_extended.xml` in the
output folder. The file includes the beat grid (starting at the first bar, with tempo ramps), a hot cue at
the start of each section and a memory cue at the start of each block.

1. In rekordbox, go to Preferences, Advanced, Database, "rekordbox xml" and select `rekordbox_extended.xml`.
2. "rekordbox xml" appears in the left panel with the "XtendoDJ" playlist.
3. Drag the tracks into your collection or use "Import to Collection".

---

## Configuration

You can create a `settings.json` file next to `server.py`.

```json
{
  "default_outdir": "D:/Music/Extended",
  "fx_dirs": ["D:/Samples/FX", "D:/Samples/Drops"]
}
```

| File or folder | Contents |
|---|---|
| `cache/` | Stems and analysis for each song. Safe to delete to free up space. |
| `templates.json` | Templates saved by the user. |
| `uploads/` | Copies of files dragged into the window. |
| `settings.json` | Optional configuration (see above). |

---

## Project structure

```
server.py            FastAPI server with the API, background jobs and batch processing
engine/
  audio.py           Decoding and encoding with ffmpeg, tags
  store.py           Analysis (Demucs, beat_this), beat grid, cache and tracks in memory
  music.py           Key, Camelot, chorus and sections
  render.py          Project rendering with the tempo map, blocks, layers, FX and master
  stretch.py         Time-stretching and tempo ramps with Rubber Band, with caching
  dsp.py             Limiter, filters, echo, drum rolls and generated effects
  templates.py       Built-in templates and conversion to and from projects
  rekordbox.py       rekordbox XML writer
static/
  index.html, style.css
  js/                Interface (ES modules) with the app, timeline, waveform view and player
docs/img/            README screenshots
instalar.bat         Windows installer
iniciar.bat          Windows launcher
```

The project format, shared by the interface, the templates and the server, is documented at the top of
`engine/render.py`.

---

## Limitations

- The grid uses a constant tempo, so songs with a varying tempo (live drums, older recordings) drift out of
  sync in some sections.
- Demucs can leave artifacts, such as vocal bleed in the drum stem. They are usually subtle in an intro.
- Stretching the tempo by more than 10 to 15 % or transposing by more than 3 or 4 semitones sounds
  artificial, especially on vocals.
- Section and key detection are approximate. The key can be confused with its relative (A major and
  F sharp minor, for example), and those two are compatible for mixing anyway.
- The user interface is in Spanish.

---

## Responsible use

This tool is meant for preparing material for your own sets. Distributing or publishing edits of copyrighted
songs requires permission from the rights holders.

---

## License

XtendoDJ is free software released under the [GNU General Public License v3.0](LICENSE). You can use,
study, modify and share it, and any modified version you distribute must also be released under GPL-3.0
with its source code.

---

## Credits and third-party licenses

- [Demucs](https://github.com/facebookresearch/demucs) by Meta AI Research, MIT license.
- [beat_this](https://github.com/CPJKU/beat_this) by the Institute of Computational Perception, JKU Linz, MIT license.
- [Rubber Band Library](https://breakfastquay.com/rubberband/) by Breakfast Quay, GPL v2 or later.
- [pylibrb](https://github.com/pawel-glomski/pylibrb), Python bindings for Rubber Band.
- [librosa](https://librosa.org/), ISC license.
- [FFmpeg](https://ffmpeg.org/), distributed through [imageio-ffmpeg](https://github.com/imageio/imageio-ffmpeg).
- [FastAPI](https://fastapi.tiangolo.com/) and [Uvicorn](https://www.uvicorn.org/), MIT and BSD licenses.
- [pyloudnorm](https://github.com/csteinmetz1/pyloudnorm), MIT license.
