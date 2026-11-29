# XtendoDJ

Aplicación local para crear **versiones extended, edits, transiciones y mashups** para sets de DJ,
sin necesidad de un DAW. Separa cada canción en stems con IA, detecta tempo, compases, tono y coro,
y permite armar intros y outros por bloques desde una interfaz web. El resultado se exporta con tags,
carátula y un XML con grilla y hot cues listo para importar en rekordbox.

Pensada para reggaetón y música urbana (tempo constante), pero funciona con cualquier género
producido sobre grilla: house, guaracha, pop, dembow, trap.

Todo corre en tu computador: no se sube audio a ningún servicio.

![Vista general: canción separada en stems, grilla y línea de tiempo del resultado](docs/img/editor.png)

<details>
<summary>Más capturas</summary>

**Arreglo:** intro Hype con el coro en acapella, acapella de otra canción transpuesta (mashup),
repetición que se frena antes del compás 1, riser e impacto en la entrada de la canción.

![Arreglo con bloques, capas y efectos](docs/img/arreglo.png)

**Ajuste de grilla:** zoom sobre los bombos con líneas en cada beat y metrónomo activado.

![Ajuste manual de la grilla](docs/img/grilla.png)

</details>

---

## Funciones

**Análisis automático**
- Separación en cuatro stems (voz, batería, bajo, otros) con Demucs.
- Detección de beats y downbeats con beat_this, ajuste a una grilla de tempo constante y afinado
  al inicio real de los bombos (precisión típica bajo 1 ms en música producida en DAW).
- Tonalidad en notación tradicional y Camelot.
- Detección del coro y división aproximada en secciones (intro, verso, coro, break, outro).

**Arreglo por bloques**
- Intro, canción y outro construidas con loops de compases: inicio, largo, repeticiones y qué stems suenan.
- Plantillas incluidas (DJ 32, DJ 16, Hype, solo batería, instrumental) y plantillas propias.
  Por defecto solo se arma la intro y la canción sigue hasta su final natural; la outro es opcional
  (plantillas "con outro" o bloques agregados a mano).
- Editor de estructura: divide la canción por secciones para quitar, repetir o reordenar partes.
- Línea de tiempo del resultado con carriles Principal, Capas y FX; las capas y efectos se arrastran
  y se ajustan al beat.
- Deshacer y rehacer.

**Efectos**
- Por bloque: barridos de filtro (low-pass / high-pass), fade in/out, redoble (build-up),
  stutter, silencio antes del drop y echo out.
- Efectos de sonido desde tu propia carpeta de samples, ubicados en el compás exacto.
- Efectos generados: riser, downlifter, impacto y sub drop, ajustados al tempo.
- Repetición que se frena (o acelera): un golpe corto que se repite rápido y desacelera hasta caer
  justo en el tempo de la canción. Útil como entrada de transición; puede sonar antes del compás 1.

**Tempo y tono**
- Cambiar el BPM de todo el resultado sin alterar el tono (Rubber Band).
- Rampas de tempo dentro de un bloque, por ejemplo de 95 a 128 BPM para pasar de reggaetón a guaracha.
  La grilla exportada a rekordbox sigue la rampa beat a beat.
- Transposición por semitonos con preservación de formantes en voces.

**Mashups**
- Agrega otras canciones al proyecto y usa sus stems como capas (por ejemplo, una acapella sobre
  el instrumental de otro tema).
- Ajuste automático al tempo del proyecto y sugerencia de transposición a una tonalidad compatible
  según la rueda Camelot.

**Intro Hype**
- Plantillas que ponen el coro en acapella sobre la batería de la intro, con redoble antes de que
  entre la canción.

**Grilla manual**
- Metrónomo sobre la reproducción para verificar la grilla (también en la vista previa del resultado).
- Fijar el primer beat de un compás haciendo clic sobre la onda, con ajuste automático al inicio del golpe.
- BPM exacto a partir de dos downbeats lejanos, BPM manual, mitad / doble, desplazamientos de 2 y 10 ms.

**Exportación**
- MP3 320 kbps, WAV o FLAC, conservando tags y carátula del original.
- Normalización opcional por sonoridad (LUFS) con limitador de picos.
- `rekordbox_extended.xml` con grilla (incluidas rampas), hot cues por sección y memory cues por bloque.
- Procesamiento en lote: aplica una plantilla a muchas canciones y exporta todas.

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
| Servidor | FastAPI + Uvicorn |
| Interfaz | HTML, CSS y JavaScript sin dependencias ni paso de compilación; audio con Web Audio API |

La grilla se modela como tempo constante: se ajusta por regresión robusta a los beats detectados,
se corrige cuando el detector alterna entre half-time y tempo normal, y luego se afina midiendo el
inicio de ~150 golpes del stem de batería. Las rampas de tempo usan Rubber Band en modo tiempo real
con compensación de latencia calibrada (error medido menor a 3 ms en rampas de 95 a 128 BPM).

---

## Requisitos

- Windows 10 u 11 (en macOS y Linux funciona ejecutando `server.py` directamente, ver más abajo).
- Python 3.12.
- Recomendado: GPU NVIDIA con 4 GB de VRAM o más. Sin GPU funciona, pero la separación de stems
  tarda varios minutos por canción en lugar de unos 20 segundos.
- Unos 4 GB de disco para dependencias y modelos, más ~100 MB de caché por canción analizada.
- Un navegador moderno (Edge, Chrome o Firefox).

---

## Instalación

La aplicación asume que su carpeta está **dentro de tu carpeta de música**: el buscador recorre la
carpeta padre, y la salida por defecto es `<carpeta de música>/Extended`.

```
Música/
├── XtendoDJ/             <- este repositorio
├── Reggaeton/
├── Efectos DJ/           <- se detecta como carpeta de efectos
└── ...
```

### Windows

1. Instala [Python 3.12](https://www.python.org/downloads/) (marca la opción "Add python.exe to PATH").
2. Clona o descarga el repositorio dentro de tu carpeta de música.
3. Ejecuta `instalar.bat`. Crea un entorno virtual en `.venv` e instala PyTorch (con CUDA si detecta
   una GPU NVIDIA) y el resto de dependencias.
4. Ejecuta `iniciar.bat`. Se abre el navegador en `http://127.0.0.1:8765`.

La primera vez que analices una canción se descargan los modelos de Demucs y beat_this (~160 MB).

### Instalación manual (cualquier sistema)

```bash
python3.12 -m venv .venv
# Windows: .venv\Scripts\activate    macOS/Linux: source .venv/bin/activate

# PyTorch con CUDA 12.4 (para CPU o macOS, omite --index-url)
pip install torch==2.5.1 torchaudio==2.5.1 --index-url https://download.pytorch.org/whl/cu124
pip install -r requirements.txt

python server.py
```

Opciones de `server.py`:
- `--no-browser`: no abre el navegador al iniciar.

---

## Uso

### Crear una extended

1. Busca una canción en la barra superior, ábrela desde el disco o arrástrala a la ventana.
   El primer análisis tarda entre 30 y 50 segundos con GPU; después queda en caché.
2. Revisa el BPM y la grilla. Si algo no calza, ve a [Ajustar la grilla](#ajustar-la-grilla).
3. Se aplica la plantilla DJ 32 por defecto: una intro de 32 compases (batería, luego bajo, luego
   melodía) y la canción completa hasta su final. Cambia la plantilla o edita los bloques:
   arrastra sobre la onda para seleccionar compases y usa "Añadir selección a" Intro, Canción u Outro.
   Si quieres outro, usa una plantilla "con outro" o agrega bloques a la sección Outro; al haber outro,
   el botón "Sugerida" de la canción la corta donde termina la batería para que la outro entre limpia.
4. Cada bloque tiene un botón de reproducción que lo escucha en loop al tempo del resultado.
5. "Generar vista previa" para escuchar todo; luego "Exportar".

### Intro Hype

Aplica la plantilla **Hype 32** o **Hype 16**. Ponen la batería de la canción con el coro en
acapella encima (el coro se detecta automáticamente y se marca en la onda). Puedes mover la capa
del coro en la línea de tiempo o elegir otra parte con "Usar selección".

### Mashup

1. Con un proyecto abierto, busca otra canción y usa "+ Al proyecto" (o arrástrala a la ventana).
2. Selecciona compases de esa canción y usa **Acapella** o **Capa**. La capa se agrega en la posición
   del cursor de la línea de tiempo.
3. La capa se estira al tempo del proyecto y, si hace falta, se transpone a un tono compatible.
   En "Efectos y tono" puedes elegir otra transposición; las opciones compatibles aparecen marcadas.

### Transición de tempo

Agrega un bloque a la outro (por ejemplo un loop de batería), abre "Efectos y tono", activa
"Rampa de tempo hasta" e indica el BPM de destino. Para un edit de transición completo, agrega después
un bloque de la siguiente canción.

### Efectos de sonido

Haz clic en la línea de tiempo para ubicar el cursor y agrega efectos desde el panel inferior.
Los efectos que "terminan ahí" (riser, repetición que se frena) se ubican para culminar en el cursor;
colócalo justo donde entra el drop o la canción.

Las carpetas de efectos se detectan automáticamente: cualquier carpeta junto al proyecto cuyo nombre
contenga "efecto", "fx" o "sample". También pueden definirse en `settings.json` (ver [Configuración](#configuración)).

### Procesar en lote

Botón "Lote": elige una plantilla, busca canciones o una carpeta, agrégalas y presiona "Procesar".
Las canciones nuevas se analizan primero. Las plantillas propias también funcionan en lote: se definen
respecto a puntos detectados (loop de intro, loop de outro y coro), así que se adaptan a cada canción.

### Ajustar la grilla

1. Activa **Clic** y reproduce: suena un clic en cada beat, más agudo en el primero de cada compás.
2. Si no coincide con los bombos, haz clic en la onda sobre un bombo que sea el primer beat de un
   compás y presiona **El 1 está aquí**. La posición se ajusta sola al inicio del golpe.
3. Para un BPM exacto, marca otro primer beat lejano (32 a 64 compases después) y presiona
   **Otro 1 aquí → BPM exacto**.
4. También puedes escribir el BPM, usar mitad / doble, desplazar la grilla 2 o 10 ms, mover el primer
   beat de a un tiempo, o volver a la grilla automática.

Con Ctrl + rueda del mouse se hace zoom sobre la onda y aparecen líneas en cada beat.
Ajustar la grilla no borra el arreglo.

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

Con la opción "rekordbox.xml" activa, cada exportación agrega la pista a
`rekordbox_extended.xml` en la carpeta de salida, con:
- la grilla (empieza en el primer compás; incluye rampas de tempo),
- hot cues en el inicio de cada sección,
- memory cues en el inicio de cada bloque.

Para importarla:
1. En rekordbox: Preferencias, Avanzado, Base de datos, "rekordbox xml": elige `rekordbox_extended.xml`.
2. En el panel izquierdo aparece "rekordbox xml", con la playlist "XtendoDJ".
3. Arrastra las pistas a tu colección o usa "Importar a la colección".

---

## Configuración

Se puede crear un archivo `settings.json` junto a `server.py`:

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
server.py            Servidor FastAPI: API, trabajos en segundo plano y lote
engine/
  audio.py           Decodificación / codificación con ffmpeg, tags
  store.py           Análisis (Demucs, beat_this), grilla, caché y pistas en memoria
  music.py           Tonalidad, Camelot, coro y secciones
  render.py          Render del proyecto: mapa de tempo, bloques, capas, FX, master
  stretch.py         Time-stretch y rampas con Rubber Band, con caché
  dsp.py             Limitador, filtros, eco, redoble, efectos generados
  templates.py       Plantillas incluidas y conversión desde/hacia proyectos
  rekordbox.py       Escritura del XML de rekordbox
static/
  index.html, style.css
  js/                Interfaz (módulos ES): app, línea de tiempo, vista de onda, reproductor
docs/img/            Capturas del README
instalar.bat         Instalación en Windows
iniciar.bat          Inicio en Windows
```

El formato de proyecto (el mismo en la interfaz, las plantillas y el servidor) está documentado al
inicio de `engine/render.py`.

---

## Limitaciones

- La grilla es de tempo constante. Canciones con tempo variable (batería en vivo, grabaciones antiguas)
  no calzan en toda su duración.
- Demucs puede dejar artefactos, por ejemplo restos de voz en la batería; suelen notarse poco en una
  intro, pero pueden aparecer.
- Estirar el tempo más de un 10 a 15 % o transponer más de 3 o 4 semitonos se nota artificial,
  sobre todo en voces.
- La detección de secciones y de tonalidad es aproximada; la tonalidad puede confundirse con su
  relativa (por ejemplo La mayor y Fa sostenido menor, que de todos modos son compatibles).
- Las etiquetas de la interfaz están en español.

---

## Uso responsable

Esta herramienta está pensada para preparar material para tus propios sets. Distribuir o publicar
edits de canciones protegidas por derechos de autor requiere la autorización de sus titulares.

---

## Licencia

XtendoDJ es software libre bajo la [GNU General Public License v3.0](LICENSE): puedes usarlo,
estudiarlo, modificarlo y compartirlo; si distribuyes una versión modificada, debe publicarse
también bajo GPL-3.0 con su código fuente.

---

## Créditos y licencias de terceros

- [Demucs](https://github.com/facebookresearch/demucs), Meta AI Research. Licencia MIT.
- [beat_this](https://github.com/CPJKU/beat_this), Institute of Computational Perception, JKU Linz. Licencia MIT.
- [Rubber Band Library](https://breakfastquay.com/rubberband/), Breakfast Quay. Licencia GPL v2 o posterior.
- [pylibrb](https://github.com/pawel-glomski/pylibrb), bindings de Python para Rubber Band.
- [librosa](https://librosa.org/). Licencia ISC.
- [FFmpeg](https://ffmpeg.org/), distribuido mediante [imageio-ffmpeg](https://github.com/imageio/imageio-ffmpeg).
- [FastAPI](https://fastapi.tiangolo.com/) y [Uvicorn](https://www.uvicorn.org/). Licencias MIT y BSD.
- [pyloudnorm](https://github.com/csteinmetz1/pyloudnorm). Licencia MIT.
