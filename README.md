![XtendoDJ, extended versions, mashups and edits](docs/img/logo.png)

# XtendoDJ

[Leer en español](README.es.md)

XtendoDJ is a local app for building **extended versions, edits, transitions and mashups** for DJ sets,
without needing to know how to use a DAW. It splits each song into stems with AI, detects tempo, bars, key
and chorus, and lets you arrange intros and outros from a web interface. Exports keep the original tags and
cover art and come with an XML file (beat grid and hot cues) ready to import into rekordbox.

It is designed for any genre or song with a constant tempo. All processing happens on your own computer.

![Main view with the song split into stems, the beat grid and the output timeline](docs/img/editor.png)

<details>
<summary>More screenshots</summary>

The arrangement below has a Hype intro with the chorus a cappella, an a cappella from another song
transposed into key, a slow-down repeat before bar 1, and a riser and impact where the song comes in.

![Arrangement with blocks, layers and effects](docs/img/arreglo.png)

The grid view below is zoomed in on the kicks, with a line on every beat.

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
- Built-in templates (DJ 8 Base, Base limpia, DJ 32, DJ 16, Hype, drums only, instrumental) and your own saved
  templates. DJ 8 Base, eight bars of drums, bass and melody without vocals, is applied when a song is opened.
  Base limpia (clean base) repeats the two bars whose drums are closest to the usual beat of the song, so the
  intro has no drum fill, crash or break from the song itself.
  By default only the intro is built and the song plays through to its natural ending. Outros are optional,
  through the "con outro" templates or blocks added by hand.
- A structure editor splits the song into sections so you can remove, repeat or reorder parts.
- The output timeline has Intro / Outro, Song, Layers and FX lanes. Every block can be dragged, and a double-click lets you
  resize it from its edges, as in a DAW. Dragging a main block changes its order.
- Below the timeline the Intro, Song and Outro panels sit in one row, with Layers and Effects below. Every panel
  has a fixed height and scrolls on its own when it fills up with blocks, so the page stays the same size.
- A Snap selector, as in a DAW, sets how blocks, layers, effects and the waveform selection move and resize
  (bar, half bar, beat, half beat, sixteenth or free). Holding Alt moves freely for a moment, and any position
  or length can also be typed with decimals.
- If a project is open and you pick another song in the search bar, the app asks whether to add it to the
  current project or start a new one.
- Each section has a "+" button with a short assistant for adding blocks, layers and effects, and a three-step
  guide explains the screen the first time.
- Undo and redo.

### Effects
- Per-block filters for the transition into the next part. Low-pass and high-pass sweeps, a telephone filter
  that leaves only the mids, and a sudden bass cut like the low EQ kill on a DJ mixer. Each filter can act on
  the whole block or only on its last 1, 2, 4 or 8 bars (the first ones for filters that open), with an
  optional resonance.
- Fades, drum rolls (build-ups), stutter, a silent beat before the drop, and echo out.
- Reverb and tempo-synced echo on any block or layer, in three amounts. The tail keeps ringing after the block
  ends, so the last word fades out naturally.
- Sound effects from your own sample folder, placed on an exact bar.
- Generated riser, downlifter, impact and sub drop, synced to the tempo.
- Slow-down repeat, as an intro block. A short hit repeats fast and slows down until it lands exactly on the
  next block, and a speed-up version does the opposite. Add it with "+ Bloque" in the Intro (or the Outro).
  Shortening the block keeps the curve and cuts it, so a two-bar slow-down can stop after one bar. It also takes
  reverb, echo and a filter like any other block.
- Drum fills, added from the Layers panel with "+ Remate". A pattern fills up and lands hard on the chosen bar,
  for example the chorus. There are three kinds, typical of reggaeton.
  - Kick, with 11 patterns, from dembow fills and quarter notes into sixteenths to triplets, a ritardando and
    eighths into sixteenths that close on the «and» of 4.
  - Snare roll, with 5 snare-only patterns, from the classic dembow roll into thirty-seconds to triplets and
    accents.
  - Full dembow, with 5 patterns where kick and snare play a dembow that fills up, doubles or stops short.

  Every pattern can be heard in [media/remates](media/remates/README.md). The sounds come from the samples of
  your pack (one-shots from a drum kit sound best) or from the song's own drums. Samples are trimmed so they hit
  right on time. A fill lasts from a quarter bar up to four bars, and the ending stays the same at any length.
  By default the song's drums are muted while it plays.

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
- When a song is added, a line under the main song's title says whether its key is the same, compatible or not
  compatible, and by how many semitones to transpose it so it fits.

### Hype intro
- Templates place the chorus a cappella over the intro drums, with reverb and echo on the vocal and a drum roll
  right before the song comes in.

### Manual beat grid
- If rekordbox has already analyzed a song, the app uses its beat grid the first time you open it, read
  straight from rekordbox's analysis files with no export needed. The "rekordbox" button brings it back at any
  time, and "Automática" switches to the app's own detection.
- Mark the first beat of a bar as in rekordbox. Leave the playhead on the kick and press one button (or G), and
  the 1 lands exactly on the line. The arrow keys move the playhead in 10 ms or 1 ms steps.
- Exact BPM from two distant downbeats (Shift + G), manual BPM, and half or double tempo.
- Songs with a variable tempo are detected and show a warning with their BPM range.

### Export
- MP3 320 kbps, WAV or FLAC, keeping the tags and cover art of the original file.
- The "Elegir" (choose) button next to the folder opens a window to pick where the files are saved.
- If a file with the same name is already in the folder, the app asks whether to replace it or save the new one
  as "name (1)". Batch processing asks once for all the songs.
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
| Window | [pywebview](https://pywebview.flowrl.com/) with Microsoft Edge WebView2 |
| Interface | Plain HTML, CSS and JavaScript with no build step, audio through the Web Audio API, and a waveform colored by frequency band (lows, mids and highs) |

The grid is modeled as a constant tempo. It is fitted to the detected beats with a robust regression,
corrected when the detector switches between half-time and normal time, and then refined by measuring the
onset of about 150 hits on the drum stem. Tempo ramps use Rubber Band in real-time mode with calibrated
latency compensation, with a measured error below 3 ms on ramps from 95 to 128 BPM.

Stem separation works on overlapping pieces of the song. When the GPU has free video memory, the app runs up
to four pieces at a time, in half precision on cards with tensor cores (RTX 20 series and later), and goes
down to smaller batches if memory runs out. While the GPU detects the beats, the processor already computes
the key, compresses the stems and draws the waveforms.

Each analysis keeps the four stems as lossless FLAC, about 60 MB per song. The full mix is not stored, since it
is the same audio as the original file, so it is decoded again from that file when the song opens. The cache
cleans itself. An analysis that has not been opened for 7 days is deleted, and if the cache still goes over
5 GB the ones unused for longest go first. A deleted song is analyzed again when you open it, about 10 seconds
on a GPU, and keeps its saved project, including the songs of a mashup. The analysis of a song whose file no
longer exists cannot be redone, so it stays while a saved project uses it. Caches from earlier versions are
compacted in the background the first time the app opens, losing nothing.

rekordbox grids come from the `ANLZ0000.DAT` files rekordbox keeps for each analyzed track (the PQTZ beat
grid tag, as documented by Deep Symmetry). MP3 files with a LAME header are decoded about 51 ms later by
rekordbox than by ffmpeg, which skips the encoder delay, so the app corrects that offset when it reads them.
Exported MP3 files are written without that header, and the delay of the encoder is measured on each export
and compensated in the XML.

---

## Requirements

- Windows 10 or 11. On macOS and Linux, run `server.py` directly (see below).
- Python 3.12.
- An NVIDIA GPU with 4 GB of VRAM or more is recommended. Stem separation takes about 10 seconds per song
  on an RTX 3050 and several minutes on a CPU.
- About 4 GB of disk space for dependencies and models, plus up to 5 GB of cache for analyzed songs.
- Microsoft Edge WebView2, which comes with Windows 10 and 11. On other systems the app opens in a modern
  browser.

---

## Installation

The app expects its folder to sit **inside your music folder**. The search bar scans the parent folder,
and exports go to `<music folder>/Extended` by default.

Renaming or moving folders inside it is safe. Sounds that changed folder are found again by their file
name, and a song that moved keeps its analysis and its saved project (it is matched by name and length).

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
4. Run `iniciar.bat`. The app opens in its own window, with no browser and no console window. Closing it
   stops the app. If something fails, the details are written to `data/xtendodj.log`.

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

`python server.py` opens the app in the browser at `http://127.0.0.1:8765`. The `--window` option opens it
in its own window instead, and `--no-browser` starts the server without opening anything.

Projects, preferences and recent songs are saved in the `data/` folder, so the window and the browser show
the same ones. Projects from an earlier version, which only lived in the browser, are copied there the first
time that browser opens `http://127.0.0.1:8765` while the new version is running.

---

## Usage

The interface is in Spanish. Button names appear below as they show in the app, with a translation where it helps.

### Making an extended version

1. Search for a song in the top bar, open it from disk or drag it into the window.
   The first analysis takes 15 to 30 seconds on a GPU and is cached after that.
2. Check the BPM and the grid. If something is off, see [Adjusting the beat grid](#adjusting-the-beat-grid).
3. The DJ 32 template is applied by default. It builds a 32-bar intro (drums, then bass, then melody)
   followed by the full song. To change it, pick another template or use the "+ Bloque" button of each
   section. It opens a short assistant where you pick the song, the part (chorus, a detected section or the
   suggested loop), what plays (vocals only, instrumental, drums and so on) and how many times it repeats.
   You can also drag over the waveform to select bars and use "Añadir selección a" (add selection to).
   To add an outro, pick a "con outro" template or add blocks to the Outro section. When an outro exists,
   the "Sugerida" (suggested) song button ends the song where the drums stop, so the outro comes in clean.
4. Each block has a play button that loops it at the result tempo.
5. Click "Generar vista previa" (generate preview) to hear everything, then "Exportar". With "Automática"
   checked, the preview is generated again a moment after each change and keeps playing from the same point.

The first time you open a song, a short three-step guide explains the screen. The "Guía" button in the top bar
shows it again.

### Editing on the timeline

- Drag a main block to change its order. A white line shows where it will land, and dropping it on another
  section moves it there.
- Drop a block on the Song lane to put it in the song, or on the Intro / Outro lane before or after the song.
- Drag a block left within its own place to make it overlap the previous one, as in a DJ mix. The song can
  come in a few bars before the intro ends, and both play together. The card also has "Entra N compases antes"
  (comes in N bars earlier) under "Efectos y tono".
- Drag it right instead to leave silence before it, for example a break between the intro and the song. The
  card shows it as "Silencio antes" (silence before), up to 64 bars.
- Block and layer cards show two bars side by side. "Compás original" is where the part is taken from in the
  source song, and "en la mezcla" (in the mix) is where it starts in the final track. Typing a new mix bar on a
  main block moves it, so it overlaps the previous block or leaves silence after it.
- Double-click a block to edit its length. Yellow handles appear on its edges.
- Many songs have sound before bar 1, shown as bar 0 on the waveform. When the song starts at bar 1 after an
  intro, the song card shows "Compás 0 encima de lo anterior" (bar 0 over the previous block). Checked, that
  sound comes in over the end of the intro, which suits a short vocal entry, and the timeline draws it as a
  dotted box in front of the song. Unchecked, the song starts exactly at bar 1. It is checked by default only
  when bar 0 holds 2 beats of sound or less. To start the song at bar 0 instead, set its "Compás original" to 0.
- Bar fields in the cards accept quarters of a bar, so 0.5 is half a bar and 0.25 is one beat.
- Drag the right edge to lengthen or shorten it. On a loop that repeats, this adds or removes repetitions.
- Drag the left edge to trim the start of a fragment. Layers keep the rest of the fragment in place.
- Effects are shortened or lengthened from either edge, and the other edge stays in place. A sound from your
  pack trimmed at the front skips its beginning and the rest keeps playing where it was, as in a DAW. Its card
  also has "desde" (from) and "dura" (lasts) fields in seconds, and "Entero" (whole) brings back the full sound.
  Generated effects (riser, slow-down repeat and others) change their length in bars.
- Every effect has a fade in and a fade out. Pick their length on the card (from a quarter beat to 4 bars), or
  drag the small white squares at the top of the block while it is in edit mode. The fades are drawn on the
  block as curves.
- The purple area at the left is the space before the song starts. Effects dropped there play before bar 1.

### Hype intro

Apply the **Hype 32** or **Hype 16** template. They play the song's drums with the chorus a cappella on top.
The chorus is detected automatically and marked on the waveform, and the vocal comes with reverb and echo.
You can move the chorus layer on the timeline, choose another part with "Usar selección" (use selection), or
change the effect under "Espacio" (space) in "Efectos y tono" (effects and key).

### Mashups

1. Click **+ Capa** (add layer) in the Layers panel.
2. In step 1, click "Buscar otra canción…" (find another song) and pick it. It is analyzed and added to the project.
3. Choose the part (the chorus is detected automatically), what plays (usually vocals only) and where it goes.
   The assistant shows how the layer will be adjusted, for example "from 118 to 95 BPM" and a transposition
   to a compatible key, which you can turn off.
4. Under "Efectos y tono" (effects and key) on the layer card you can choose a different transposition later,
   and the compatible options are marked.

### Tempo transitions

Add a block to the outro (a drum loop, for example), open "Efectos y tono", enable "Rampa de tempo hasta"
(tempo ramp to) and enter the target BPM. For a full transition edit, add a block from the next song after it.

### Sound effects

Click **+ Efecto** in the Effects panel. The window has two tabs, Generados (generated) and Mi pack (your own
samples), and every sound can be previewed. Drum fills open the same window from **+ Remate** in the Layers
panel.
The new effect starts at the timeline cursor (or at the start if the cursor is not set). From there you move it
by dragging it, or by typing its bar in the card. Bars on the layer and effect cards count from the start of the
final mix and mark where the sound starts (a drum fill card also shows the bar where its last hit lands), and an effect anchored inside the song keeps its place in the song if the intro gets longer.

The slow-down and speed-up repeats are intro blocks. Add them with "+ Bloque" in the Intro and pick
"Repetición que se frena" or "Repetición que acelera" as the type. In the block card you can pick the exact
sound that repeats. Click on the waveform right on the note and press "Desde el cursor" (from the cursor).
"Fragmento" (fragment) sets how long that sound lasts, from one bar down to 1/8 of a beat to keep only the
first note, and "Ajustar al golpe" (snap to hit) moves the position to the exact start of the sound. To pick
the fragment by hand, select it on the waveform (a word, a vocal phrase, up to 4 bars) and press "Usar
selección" (use selection). The slowest repetition plays the whole fragment and the others repeat its
beginning, shorter each time. Hovering over the card marks the fragment on the waveform.

Effect folders are detected automatically. Any folder next to the project whose name contains "efecto", "fx"
or "sample" is used, and you can also list folders in `settings.json` (see [Configuration](#configuration)).


### Drum fill Studio

The **Studio** button at the top opens an editor for drum fills, also reachable from the drum button in every
fill card.

1. On the left are the fills grouped by kind (kick, snare and dembow), with your own marked with a star.
2. The sequencer has a row for the kick and one for the snare, and a column for each beat. The menu of each
   beat splits it into quarter notes, eighths, triplets, sixteenths, sextuplets or thirty-seconds, which is how
   a fill speeds up. The last column is the hit on the 1 where the fill lands.
3. Click or drag along a row to add hits, with the intensity picked above (soft, medium or loud). Click a hit to
   remove it. Drag a hit up or down, or use the mouse wheel, to set its intensity, which is shown as a
   percentage. "Crescendo" makes the hits grow evenly and "Igualar" (even out) sets them all to the same level.
4. Pick the length (1 to 4 bars), the kick and snare samples and the BPM. "Escuchar" (listen) plays it, with a
   mark that follows each beat, and "Repetir" (repeat) loops it while you edit.
5. The bar at the top has New, Duplicate, Delete, Undo and Redo, Save and "Agregar al arreglo" (add to the
   arrangement). An orange dot means there are unsaved changes. A fill that comes with the app is never
   changed, it is saved as your own copy, and only your own fills can be deleted. The kind is set by itself,
   kick only, snare only or both (dembow).
6. Shortcuts inside the Studio are Space to listen, Ctrl + Z and Ctrl + Y to undo and redo, and Ctrl + S to save.

Your fills appear in the pattern menu of the fill cards and are kept in `fills.json`.

### Batch processing

Click "Lote" (batch), choose a template, search for songs or a folder, add them and click "Procesar".
New songs are analyzed first. Your own templates work in batch mode too, since they are defined relative to
detected points (intro loop, outro loop and chorus) and adapt to each song.

### Adjusting the beat grid

1. Play the song with the button at the start of the grid bar (or Space) and watch the bar lines against
   the kicks.
2. If they do not line up, pause on a kick that is the first beat of a bar. Click on the waveform to place
   the playhead and fine-tune it with the arrow keys (10 ms, or 1 ms with Shift).
3. Press **Marcar el 1** ("mark the 1") or the G key. The 1 lands exactly on the playhead. If you press it
   while the song is playing, it snaps to the nearest kick to make up for the timing of your finger.
4. For an exact BPM, leave the playhead on another first beat far away (32 to 64 bars later) and press
   Shift + G.
5. You can also type the BPM, halve or double it, use the rekordbox grid or go back to the automatic one.

Ctrl and the mouse wheel zoom into the waveform and show a line on every beat. Your arrangement is kept when
you adjust the grid.

When a song has a variable tempo (older recordings, live drums), an orange label next to the grid shows its
BPM range. A constant grid cannot follow it everywhere, so mark the 1 close to the part you will use.

### Keyboard shortcuts

| Key | Action |
|---|---|
| Space | Play / pause |
| G / Shift + G | Mark the 1 on the playhead / another 1 for an exact BPM |
| Left / Right arrow | Move the paused playhead by 10 ms (1 ms with Shift) |
| Ctrl + Z / Ctrl + Y | Undo / redo |
| Delete | Remove the selected item |
| Shift + click on the waveform | Extend the selection |
| Ctrl + mouse wheel | Zoom the waveform or the timeline |
| Alt while dragging | Move or resize without snapping |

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
  "fx_dirs": ["D:/Samples/FX", "D:/Samples/Drops"],
  "rekordbox_anlz": "D:/rekordbox/share/PIONEER/USBANLZ",
  "fill_samples": {"kick": "D:/Samples/Kit/KICK (6).wav", "snare": "D:/Samples/Kit/SNARE (3).wav"},
  "cache_max_gb": 5,
  "cache_days": 7
}
```

`cache_max_gb` and `cache_days` set the cache limits, 5 GB and 7 days by default. A value of 0 turns that
limit off.

`rekordbox_anlz` is only needed if rekordbox keeps its analysis files somewhere other than the default
folder. `fill_samples` sets the kick and snare that new drum fills use. Without it, the app picks the first
sample from folders named KICK or SNARE in your pack, and it always remembers the last one you choose
in a fill card. Without rekordbox installed, the app simply uses its own beat detection.

| File or folder | Contents |
|---|---|
| `cache/` | Stems and analysis for each song. It cleans itself, and it is safe to delete. |
| `data/` | Projects, preferences, the window's own data and the log (`xtendodj.log`). |
| `templates.json` | Templates saved by the user. |
| `fills.json` | Drum fills created in the Studio. |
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
  fills.py           Drum fills (built-in and from the Studio) and their audio
  templates.py       Built-in templates and conversion to and from projects
  rekordbox.py       rekordbox XML writer
static/
  index.html, style.css
  js/                Interface (ES modules) with the app, timeline, waveform view, player and fill Studio
docs/img/            README screenshots
media/remates/       Audio examples of every drum fill pattern
instalar.bat         Windows installer
iniciar.bat          Windows launcher (opens the app in its own window)
```

The project format, shared by the interface, the templates and the server, is documented at the top of
`engine/render.py`.

---

## Limitations

- The grid uses a constant tempo, so songs with a varying tempo (live drums, older recordings) drift out of
  sync in some sections. The app detects them and shows a warning.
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
- [Barlow](https://github.com/jpt/barlow) and [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) fonts, included in `static/fonts`, SIL Open Font License 1.1.
