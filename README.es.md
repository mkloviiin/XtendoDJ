# XtendoDJ

[Read in English](README.md)

XtendoDJ es una aplicación local para crear **versiones extended, edits, transiciones y mashups** para sets
de DJ. Separa cada canción en stems con IA, detecta tempo, compases, tono y coro, y permite armar intros y
outros desde una interfaz web. Lo exportado conserva los tags y la carátula del original e incluye un XML
con grilla y hot cues listo para importar en rekordbox.

Está pensada para reggaetón y música urbana, y sirve para cualquier género producido sobre grilla, como
house, guaracha, pop, dembow o trap. Todo el procesamiento ocurre en tu propio computador.

![Vista general con la canción separada en stems, la grilla y la línea de tiempo del resultado](docs/img/editor.png)

<details>
<summary>Más capturas</summary>

El arreglo de abajo tiene una intro Hype con el coro en acapella, una acapella de otra canción transpuesta
al tono, una repetición que se frena antes del compás 1, y un riser y un impacto en la entrada de la canción.

![Arreglo con bloques, capas y efectos](docs/img/arreglo.png)

La vista de grilla de abajo está con zoom sobre los bombos, con una línea en cada beat y el metrónomo activado.

![Ajuste manual de la grilla](docs/img/grilla.png)

</details>

---

## Funciones

### Análisis automático
- Separación en cuatro stems (voz, batería, bajo, otros) con Demucs.
- Detección de beats y downbeats con beat_this, ajustada a una grilla de tempo constante y afinada al inicio
  real de los bombos (precisión típica de 1 ms en música producida en un DAW).
- Tonalidad en notación tradicional y Camelot.
- Detección del coro y división aproximada en secciones (intro, verso, coro, break, outro).

### Arreglo por bloques
- Intro, canción y outro se arman con loops de compases, cada uno con su inicio, largo, repeticiones y stems.
- Plantillas incluidas (DJ 32, DJ 16, Hype, solo batería, instrumental) y plantillas propias.
  Por defecto se arma solo la intro y la canción sigue hasta su final natural. La outro es opcional y se agrega
  con las plantillas "con outro" o con bloques a mano.
- El editor de estructura divide la canción por secciones para quitar, repetir o reordenar partes.
- La línea de tiempo del resultado tiene carriles Principal, Capas y FX. Las capas y los efectos se arrastran
  y se ajustan al beat.
- Deshacer y rehacer.

### Efectos
- Por bloque hay barridos de filtro (low-pass y high-pass), fades, redoble (build-up), stutter, silencio
  antes del drop y echo out.
- Efectos de sonido desde tu propia carpeta de samples, ubicados en el compás exacto.
- Riser, downlifter, impacto y sub drop generados y ajustados al tempo.
- Repetición que se frena. Un golpe corto se repite rápido y desacelera hasta caer justo en el tempo de la
  canción, y la versión que acelera hace lo inverso. Sirve como entrada de transición y puede sonar antes
  del compás 1.

### Tempo y tono
- Cambio del BPM de todo el resultado manteniendo el tono (Rubber Band).
- Rampas de tempo dentro de un bloque, por ejemplo de 95 a 128 BPM para pasar de reggaetón a guaracha.
  La grilla exportada a rekordbox sigue la rampa beat a beat.
- Transposición por semitonos con preservación de formantes en las voces.

### Mashups
- Agrega otras canciones al proyecto y usa sus stems como capas, por ejemplo una acapella sobre el
  instrumental de otro tema.
- Las capas se ajustan solas al tempo del proyecto y la app sugiere una transposición a un tono compatible
  según la rueda Camelot.

### Intro Hype
- Plantillas que ponen el coro en acapella sobre la batería de la intro, con un redoble justo antes de que
  entre la canción.

### Grilla manual
- Un metrónomo suena sobre la canción para verificar la grilla, y también sobre la vista previa del resultado.
- El primer beat de un compás se fija haciendo clic sobre la onda, y la posición se ajusta al inicio del golpe.
- BPM exacto a partir de dos downbeats lejanos, BPM manual, mitad y doble de tempo, y desplazamientos de
  2 y 10 ms.

### Exportación
- MP3 320 kbps, WAV o FLAC, con los tags y la carátula del archivo original.
- Normalización opcional por sonoridad (LUFS) con limitador de picos.
- `rekordbox_extended.xml` con la grilla (rampas incluidas), hot cues por sección y memory cues por bloque.
- El procesamiento en lote aplica una plantilla a muchas canciones y las exporta todas.

---

## Cómo funciona

| Etapa | Herramienta |
|---|---|
| Decodificación y codificación de audio | ffmpeg (incluido vía `imageio-ffmpeg`) |
| Separación de stems | [Demucs](https://github.com/facebookresearch/demucs) (`htdemucs`) |
| Beats y downbeats | [beat_this](https://github.com/CPJKU/beat_this) |
| Tonalidad y cromagrama | [librosa](https://librosa.org/) (perfiles de Krumhansl-Kessler) |
| Time-stretch, rampas y pitch-shift | [Rubber Band](https://breakfastquay.com/rubberband/) vía `pylibrb` |
| Sonoridad (LUFS) | `pyloudnorm` |
| Servidor | FastAPI y Uvicorn |
| Interfaz | HTML, CSS y JavaScript sin paso de compilación, y audio con la Web Audio API |

La grilla se modela como tempo constante. Se ajusta a los beats detectados con una regresión robusta, se
corrige cuando el detector alterna entre half-time y tempo normal, y luego se afina midiendo el inicio de unos
150 golpes del stem de batería. Las rampas de tempo usan Rubber Band en modo tiempo real con compensación de
latencia calibrada, con un error medido bajo los 3 ms en rampas de 95 a 128 BPM.

---

## Requisitos

- Windows 10 u 11. En macOS y Linux se ejecuta `server.py` directamente (ver más abajo).
- Python 3.12.
- Se recomienda una GPU NVIDIA con 4 GB de VRAM o más. La separación de stems tarda unos 20 segundos por
  canción con GPU y varios minutos con CPU.
- Unos 4 GB de disco para dependencias y modelos, más unos 100 MB de caché por canción analizada.
- Un navegador moderno (Edge, Chrome o Firefox).

---

## Instalación

La aplicación asume que su carpeta está **dentro de tu carpeta de música**. El buscador recorre la carpeta
padre y la salida por defecto es `<carpeta de música>/Extended`.

```
Música/
├── XtendoDJ/             <- este repositorio
├── Reggaeton/
├── Efectos DJ/           <- se detecta como carpeta de efectos
└── ...
```

### Windows

1. Instala [Python 3.12](https://www.python.org/downloads/) y marca la opción "Add python.exe to PATH".
2. Clona o descarga el repositorio dentro de tu carpeta de música.
3. Ejecuta `instalar.bat`. Crea un entorno virtual en `.venv` e instala PyTorch (con CUDA si detecta una GPU
   NVIDIA) y el resto de las dependencias.
4. Ejecuta `iniciar.bat`. El navegador se abre en `http://127.0.0.1:8765`.

Los modelos de Demucs y beat_this (unos 160 MB) se descargan la primera vez que analizas una canción.

### Instalación manual (cualquier sistema)

```bash
python3.12 -m venv .venv
# Windows: .venv\Scripts\activate    macOS/Linux: source .venv/bin/activate

# PyTorch con CUDA 12.4 (para CPU o macOS, omite --index-url)
pip install torch==2.5.1 torchaudio==2.5.1 --index-url https://download.pytorch.org/whl/cu124
pip install -r requirements.txt

python server.py
```

La opción `--no-browser` inicia el servidor sin abrir el navegador.

---

## Uso

### Crear una extended

1. Busca una canción en la barra superior, ábrela desde el disco o arrástrala a la ventana.
   El primer análisis tarda entre 30 y 50 segundos con GPU y después queda en caché.
2. Revisa el BPM y la grilla. Si algo no calza, ve a [Ajustar la grilla](#ajustar-la-grilla).
3. La plantilla DJ 32 se aplica por defecto. Arma una intro de 32 compases (batería, luego bajo, luego
   melodía) seguida de la canción completa. Para cambiarla, elige otra plantilla o edita los bloques.
   Arrastra sobre la onda para seleccionar compases y usa "Añadir selección a" Intro, Canción u Outro.
   Para agregar outro, usa una plantilla "con outro" o agrega bloques a la sección Outro. Cuando hay outro,
   el botón "Sugerida" de la canción la corta donde termina la batería para que la outro entre limpia.
4. Cada bloque tiene un botón de reproducción que lo escucha en loop al tempo del resultado.
5. Usa "Generar vista previa" para escuchar todo y luego "Exportar".

### Intro Hype

Aplica la plantilla **Hype 32** o **Hype 16**. Ponen la batería de la canción con el coro en acapella encima.
El coro se detecta automáticamente y queda marcado en la onda. Puedes mover la capa del coro en la línea de
tiempo o elegir otra parte con "Usar selección".

### Mashup

1. Con un proyecto abierto, busca otra canción y usa "+ Al proyecto", o arrástrala a la ventana.
2. Selecciona compases de esa canción y usa **Acapella** o **Capa**. La capa se agrega en la posición del
   cursor de la línea de tiempo.
3. La capa se estira al tempo del proyecto y se transpone a un tono compatible cuando hace falta. En
   "Efectos y tono" puedes elegir otra transposición, y las opciones compatibles aparecen marcadas.

### Transición de tempo

Agrega un bloque a la outro (por ejemplo un loop de batería), abre "Efectos y tono", activa
"Rampa de tempo hasta" e indica el BPM de destino. Para un edit de transición completo, agrega después un
bloque de la siguiente canción.

### Efectos de sonido

Haz clic en la línea de tiempo para ubicar el cursor y agrega efectos desde el panel inferior. Los efectos
marcados "Termina ahí", como el riser y la repetición que se frena, culminan en el cursor, así que conviene
ponerlo justo donde entra el drop o la canción.

Las carpetas de efectos se detectan automáticamente. Se usa cualquier carpeta junto al proyecto cuyo nombre
contenga "efecto", "fx" o "sample", y también se pueden definir en `settings.json`
(ver [Configuración](#configuración)).

### Procesar en lote

Usa el botón "Lote", elige una plantilla, busca canciones o una carpeta, agrégalas y presiona "Procesar".
Las canciones nuevas se analizan primero. Las plantillas propias también funcionan en lote, porque se definen
respecto a puntos detectados (loop de intro, loop de outro y coro) y se adaptan a cada canción.

### Ajustar la grilla

1. Activa **Clic** y reproduce. Suena un clic en cada beat, más agudo en el primero de cada compás.
2. Si el clic no coincide con los bombos, haz clic en la onda sobre un bombo que sea el primer beat de un
   compás y presiona **El 1 está aquí**. La posición se ajusta sola al inicio del golpe.
3. Para un BPM exacto, marca otro primer beat lejano (32 a 64 compases después) y presiona
   **Otro 1 aquí → BPM exacto**.
4. También puedes escribir el BPM, usar mitad o doble, desplazar la grilla 2 o 10 ms, mover el primer beat
   de a un tiempo o volver a la grilla automática.

Con Ctrl y la rueda del mouse se hace zoom sobre la onda y aparece una línea en cada beat. El arreglo se
conserva al ajustar la grilla.

### Atajos de teclado

| Tecla | Acción |
|---|---|
| Espacio | Reproducir / pausar |
| Ctrl + Z / Ctrl + Y | Deshacer / rehacer |
| Supr | Eliminar el elemento seleccionado |
| Shift + clic en la onda | Extender la selección |
| Ctrl + rueda | Zoom en la onda o en la línea de tiempo |

---

## Importar a rekordbox

Con la opción "rekordbox.xml" activa, cada exportación agrega la pista a `rekordbox_extended.xml` en la
carpeta de salida. El archivo incluye la grilla (desde el primer compás y con rampas de tempo), un hot cue
al inicio de cada sección y un memory cue al inicio de cada bloque.

1. En rekordbox, entra a Preferencias, Avanzado, Base de datos, "rekordbox xml" y elige `rekordbox_extended.xml`.
2. En el panel izquierdo aparece "rekordbox xml" con la playlist "XtendoDJ".
3. Arrastra las pistas a tu colección o usa "Importar a la colección".

---

## Configuración

Puedes crear un archivo `settings.json` junto a `server.py`.

```json
{
  "default_outdir": "D:/Musica/Extended",
  "fx_dirs": ["D:/Samples/FX", "D:/Samples/Drops"]
}
```

| Archivo o carpeta | Contenido |
|---|---|
| `cache/` | Stems y análisis de cada canción. Se puede borrar para liberar espacio. |
| `templates.json` | Plantillas guardadas por el usuario. |
| `uploads/` | Copias de los archivos arrastrados a la ventana. |
| `settings.json` | Configuración opcional (ver arriba). |

---

## Estructura del proyecto

```
server.py            Servidor FastAPI con la API, los trabajos en segundo plano y el lote
engine/
  audio.py           Decodificación y codificación con ffmpeg, tags
  store.py           Análisis (Demucs, beat_this), grilla, caché y pistas en memoria
  music.py           Tonalidad, Camelot, coro y secciones
  render.py          Render del proyecto con el mapa de tempo, bloques, capas, FX y master
  stretch.py         Time-stretch y rampas con Rubber Band, con caché
  dsp.py             Limitador, filtros, eco, redoble y efectos generados
  templates.py       Plantillas incluidas y conversión desde y hacia proyectos
  rekordbox.py       Escritura del XML de rekordbox
static/
  index.html, style.css
  js/                Interfaz (módulos ES) con la app, la línea de tiempo, la vista de onda y el reproductor
docs/img/            Capturas del README
instalar.bat         Instalación en Windows
iniciar.bat          Inicio en Windows
```

El formato de proyecto, que comparten la interfaz, las plantillas y el servidor, está documentado al inicio
de `engine/render.py`.

---

## Limitaciones

- La grilla usa tempo constante, por lo que las canciones con tempo variable (batería en vivo, grabaciones
  antiguas) se desfasan en algunas partes.
- Demucs puede dejar artefactos, como restos de voz en la batería. En una intro suelen ser sutiles.
- Estirar el tempo más de un 10 a 15 % o transponer más de 3 o 4 semitonos suena artificial, sobre todo
  en las voces.
- La detección de secciones y de tonalidad es aproximada. La tonalidad puede confundirse con su relativa
  (por ejemplo La mayor y Fa sostenido menor), y ambas son compatibles para mezclar.
- La interfaz está en español.

---

## Uso responsable

Esta herramienta está pensada para preparar material para tus propios sets. Distribuir o publicar edits de
canciones protegidas por derechos de autor requiere la autorización de sus titulares.

---

## Licencia

XtendoDJ es software libre bajo la [GNU General Public License v3.0](LICENSE). Puedes usarlo, estudiarlo,
modificarlo y compartirlo, y cualquier versión modificada que distribuyas debe publicarse también bajo
GPL-3.0 con su código fuente.

---

## Créditos y licencias de terceros

- [Demucs](https://github.com/facebookresearch/demucs) de Meta AI Research, licencia MIT.
- [beat_this](https://github.com/CPJKU/beat_this) del Institute of Computational Perception, JKU Linz, licencia MIT.
- [Rubber Band Library](https://breakfastquay.com/rubberband/) de Breakfast Quay, GPL v2 o posterior.
- [pylibrb](https://github.com/pawel-glomski/pylibrb), bindings de Python para Rubber Band.
- [librosa](https://librosa.org/), licencia ISC.
- [FFmpeg](https://ffmpeg.org/), distribuido mediante [imageio-ffmpeg](https://github.com/imageio/imageio-ffmpeg).
- [FastAPI](https://fastapi.tiangolo.com/) y [Uvicorn](https://www.uvicorn.org/), licencias MIT y BSD.
- [pyloudnorm](https://github.com/csteinmetz1/pyloudnorm), licencia MIT.
