![XtendoDJ, versiones extended, mashups y edits](docs/img/logo.png)

# XtendoDJ

[Read in English](README.md)

XtendoDJ es una aplicación local para crear **versiones extended, edits, transiciones y mashups** para sets
de DJ, sin necesidad de saber utilizar un DAW. Separa cada canción en stems con IA, detecta tempo, compases,
tono y coro, y permite armar intros y outros desde una interfaz web. Lo exportado conserva los tags y la
carátula del original e incluye un XML con grilla y hot cues listo para importar en rekordbox.

Está pensada para cualquier género o canción con tempo constante. Todo el procesamiento ocurre en tu
propio computador.

![Vista general con la canción separada en stems, la grilla y la línea de tiempo del resultado](docs/img/editor.png)

<details>
<summary>Más capturas</summary>

El arreglo de abajo tiene una intro Hype con el coro en acapella, una acapella de otra canción transpuesta
al tono, una repetición que se frena antes del compás 1, y un riser y un impacto en la entrada de la canción.

![Arreglo con bloques, capas y efectos](docs/img/arreglo.png)

La vista de grilla de abajo está con zoom sobre los bombos, con una línea en cada beat.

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
- Plantillas incluidas (DJ 8 Base, Base limpia, DJ 32, DJ 16, Hype, solo batería, instrumental) y plantillas
  propias. DJ 8 Base, ocho compases de batería, bajo y melodía sin voz, se aplica al abrir una canción. Base
  limpia repite los dos compases cuya batería más se parece al ritmo habitual de la canción, así la intro no
  trae remates, platillos ni cortes de la propia canción.
  Por defecto se arma solo la intro y la canción sigue hasta su final natural. La outro es opcional y se agrega
  con las plantillas "con outro" o con bloques a mano.
- El editor de estructura divide la canción por secciones para quitar, repetir o reordenar partes.
- La línea de tiempo del resultado tiene carriles Intro / Outro, Canción, Capas y FX. Todos los bloques se arrastran, y con
  doble clic se estiran o acortan desde sus bordes, como en un DAW. Arrastrar un bloque principal cambia su
  orden.
- Debajo de la línea de tiempo van los cuadros Intro, Canción y Outro en una fila, y Capas y Efectos abajo.
  Todos tienen altura fija y, cuando se llenan de bloques, se recorren con su propia barra, así la página no crece.
- Un selector de Snap, como en un DAW, define cómo se mueven y estiran los bloques, capas, efectos y la
  selección sobre la onda (compás, medio compás, beat, medio beat, semicorchea o libre). Con Alt apretado se
  mueven libres por un momento, y cualquier posición o largo también se puede escribir con decimales.
- Si hay un proyecto abierto y eliges otra canción en el buscador, la app pregunta si agregarla al proyecto
  actual o empezar uno nuevo.
- Cada sección tiene un botón "+" con un asistente corto para agregar bloques, capas y efectos, y una guía de
  tres pasos explica la pantalla la primera vez.
- Deshacer y rehacer.

### Efectos
- Filtros por bloque para pasar a la parte siguiente. Barridos low-pass y high-pass, un filtro de teléfono
  que deja solo los medios y un corte seco de graves como el de un mixer DJ. Cada filtro puede actuar en todo
  el bloque o solo en sus últimos 1, 2, 4 u 8 compases (los primeros, en los filtros que se abren), con
  resonancia opcional.
- Fades, redoble (build-up), stutter, silencio antes del drop y echo out.
- Reverb y eco sincronizado al tempo en cualquier bloque o capa, con tres intensidades. La cola sigue sonando
  después de que termina el bloque, así la última palabra se desvanece de forma natural.
- Efectos de sonido desde tu propia carpeta de samples, ubicados en el compás exacto.
- Riser, downlifter, impacto y sub drop generados y ajustados al tempo.
- Repetición que se frena, como bloque de la intro. Un golpe corto se repite rápido y desacelera hasta caer
  justo en el bloque siguiente, y la versión que acelera hace lo inverso. Se agrega con "+ Bloque" en la Intro
  (o en la Outro). Al acortar el bloque la curva se mantiene y se corta, así un frenado de dos compases puede
  terminar al primero. También acepta reverb, eco y filtro como cualquier otro bloque.
- Remates de batería, que se agregan desde el cuadro Capas con "+ Remate". Un patrón se va llenando y remata
  fuerte en el compás elegido, por ejemplo el coro. Hay tres tipos, típicos del reggaetón.
  - Bombo, con 11 patrones, desde dembows que se llenan y negras que pasan a semicorcheas hasta tresillos, un
    ritardando y corcheas que pasan a semicorcheas y cierran en el «4 y».
  - Redoble de caja, con 5 patrones de solo caja, desde el redoble clásico que llega a fusas hasta tresillos y
    acentos.
  - Dembow completo, con 5 patrones donde el bombo y la caja tocan un dembow que se llena, se dobla o se corta.

  Todos los patrones se pueden escuchar en [media/remates](media/remates/README.md). Los sonidos salen de los
  samples de tu pack (los golpes sueltos de un kit de batería suenan mejor) o de la batería de la misma
  canción. A los samples se les quita el silencio del comienzo para que caigan a tiempo. Un remate dura desde
  un cuarto de compás hasta cuatro compases y el final queda igual con cualquier largo. Por defecto se corta
  la batería de la canción mientras suena.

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
- Al agregar una canción, una línea bajo el título de la canción principal indica si su tonalidad es la misma,
  compatible o no compatible, y cuántos semitonos transponerla para que calce.

### Intro Hype
- Plantillas que ponen el coro en acapella sobre la batería de la intro, con reverb y eco en la voz y un
  redoble justo antes de que entre la canción.

### Grilla manual
- Si rekordbox ya analizó una canción, la app usa su grilla la primera vez que la abres, leída directo de los
  archivos de análisis de rekordbox sin exportar nada. El botón "rekordbox" la vuelve a poner cuando quieras y
  "Automática" cambia a la detección de la app.
- El primer beat de un compás se marca como en rekordbox. Dejas la línea sobre el bombo y presionas un botón
  (o la G), y el 1 queda justo en la línea. Las flechas mueven la línea de a 10 ms o de a 1 ms.
- BPM exacto a partir de dos downbeats lejanos (Shift + G), BPM manual, y mitad o doble de tempo.
- Detecta las canciones con tempo variable y muestra un aviso con su rango de BPM.

### Exportación
- MP3 320 kbps, WAV o FLAC, con los tags y la carátula del archivo original.
- El botón "Elegir" junto a la carpeta abre una ventana para escoger dónde se guardan los archivos.
- Si en la carpeta ya hay un archivo con el mismo nombre, la app pregunta si reemplazarlo o guardar el nuevo como
  "nombre (1)". En el lote pregunta una sola vez por todas las canciones.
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
| Ventana | [pywebview](https://pywebview.flowrl.com/) con Microsoft Edge WebView2 |
| Interfaz | HTML, CSS y JavaScript sin paso de compilación, audio con la Web Audio API y una onda coloreada por banda de frecuencia (graves, medios y agudos) |

La grilla se modela como tempo constante. Se ajusta a los beats detectados con una regresión robusta, se
corrige cuando el detector alterna entre half-time y tempo normal, y luego se afina midiendo el inicio de unos
150 golpes del stem de batería. Las rampas de tempo usan Rubber Band en modo tiempo real con compensación de
latencia calibrada, con un error medido bajo los 3 ms en rampas de 95 a 128 BPM.

Las grillas de rekordbox salen de los archivos `ANLZ0000.DAT` que rekordbox guarda para cada pista analizada
(la etiqueta PQTZ, documentada por Deep Symmetry). rekordbox decodifica los MP3 con cabecera LAME unos 51 ms
más tarde que ffmpeg, que descarta el retardo del codificador, así que la app corrige ese desfase al leerlos.
Los MP3 exportados se escriben sin esa cabecera, y el retardo del codificador se mide en cada exportación y se
compensa en el XML.

La separación de stems trabaja sobre trozos de la canción que se solapan. Si la GPU tiene memoria de video
libre, la app procesa hasta cuatro trozos a la vez, en media precisión en las tarjetas con núcleos tensor
(RTX 20 en adelante), y usa lotes más chicos si la memoria se acaba. Mientras la GPU detecta los beats, el
procesador ya calcula la tonalidad, comprime los stems y dibuja las ondas.

Cada análisis guarda los cuatro stems en FLAC sin pérdida, unos 60 MB por canción. La mezcla completa no se
guarda, porque es el mismo audio del archivo original, así que se vuelve a leer de ese archivo al abrir la
canción. La caché se limpia sola. Se borra el análisis que no se abre hace 7 días, y si la caché aún pasa de
5 GB, se borran primero los que llevan más tiempo sin usarse. Una canción borrada se vuelve a analizar al
abrirla, unos 10 segundos con GPU, y conserva su proyecto guardado, también las canciones de un mashup. El
análisis de una canción cuyo archivo ya no existe no se puede rehacer, así que se queda mientras un proyecto
guardado la use. Las cachés de versiones anteriores se compactan en segundo plano la primera vez que se abre
la app, sin perder nada.

---

## Requisitos

- Windows 10 u 11. En macOS y Linux se ejecuta `server.py` directamente (ver más abajo).
- Python 3.12.
- Se recomienda una GPU NVIDIA con 4 GB de VRAM o más. La separación de stems tarda unos 10 segundos por
  canción con una RTX 3050 y varios minutos con CPU.
- Unos 4 GB de disco para dependencias y modelos, más hasta 5 GB de caché para las canciones analizadas.
- Microsoft Edge WebView2, que viene con Windows 10 y 11. En otros sistemas la app se abre en un navegador
  moderno.

---

## Instalación

La aplicación asume que su carpeta está **dentro de tu carpeta de música**. El buscador recorre la carpeta
padre y la salida por defecto es `<carpeta de música>/Extended`.

Puedes renombrar o mover carpetas dentro de ella sin problema. Los sonidos que cambiaron de carpeta se vuelven
a encontrar por el nombre del archivo, y una canción movida conserva su análisis y su proyecto guardado (se
reconoce por el nombre y el largo).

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
4. Ejecuta `iniciar.bat`. La app se abre en su propia ventana, sin navegador y sin consola. Al cerrarla se
   detiene la app. Si algo falla, el detalle queda en `data/xtendodj.log`.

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

`python server.py` abre la app en el navegador en `http://127.0.0.1:8765`. La opción `--window` la abre en su
propia ventana, y `--no-browser` inicia el servidor sin abrir nada.

Los proyectos, las preferencias y las canciones recientes se guardan en la carpeta `data/`, así que la
ventana y el navegador muestran los mismos. Los proyectos de una versión anterior, que solo estaban en el
navegador, se copian ahí la primera vez que ese navegador abre `http://127.0.0.1:8765` con la versión nueva
corriendo.

---

## Uso

### Crear una extended

1. Busca una canción en la barra superior, ábrela desde el disco o arrástrala a la ventana.
   El primer análisis tarda entre 15 y 30 segundos con GPU y después queda en caché.
2. Revisa el BPM y la grilla. Si algo no calza, ve a [Ajustar la grilla](#ajustar-la-grilla).
3. La plantilla DJ 32 se aplica por defecto. Arma una intro de 32 compases (batería, luego bajo, luego
   melodía) seguida de la canción completa. Para cambiarla, elige otra plantilla o usa el botón "+ Bloque" de
   cada sección. Abre un asistente corto donde eliges la canción, la parte (coro, una sección detectada o el
   loop sugerido), qué suena (solo voz, instrumental, batería, etc.) y cuántas veces se repite.
   También puedes arrastrar sobre la onda para seleccionar compases y usar "Añadir selección a".
   Para agregar outro, usa una plantilla "con outro" o agrega bloques a la sección Outro. Cuando hay outro,
   el botón "Sugerida" de la canción la corta donde termina la batería para que la outro entre limpia.
4. Cada bloque tiene un botón de reproducción que lo escucha en loop al tempo del resultado.
5. Usa "Generar vista previa" para escuchar todo y luego "Exportar". Con "Automática" marcada, la vista previa
   se vuelve a generar un momento después de cada cambio y sigue sonando desde el mismo punto.

La primera vez que abres una canción, una guía de tres pasos explica la pantalla. El botón "Guía" de la barra
superior la vuelve a mostrar.

### Editar en la línea de tiempo

- Arrastra un bloque principal para cambiar su orden. Una línea blanca muestra dónde va a quedar, y si lo
  sueltas sobre otra sección pasa a esa sección.
- Suelta un bloque en el carril Canción para ponerlo en la canción, o en el carril Intro / Outro antes o
  después de la canción.
- Arrastra un bloque hacia la izquierda en su mismo lugar para solaparlo con el anterior, como al mezclar.
  La canción puede entrar unos compases antes de que termine la intro y suenan juntas. La tarjeta también
  tiene "Entra N compases antes" en "Efectos y tono".
- Si lo arrastras hacia la derecha queda un silencio antes de él, por ejemplo una pausa entre la intro y la
  canción. En la tarjeta aparece como "Silencio antes", hasta 64 compases.
- Las tarjetas de bloques y capas muestran dos compases juntos. "Compás original" es de dónde se toma la parte
  en la canción, y "en la mezcla" es dónde empieza en el tema final. Si escribes otro compás de mezcla en un
  bloque principal, se mueve y queda solapado con el anterior o con un silencio después de él.
- Haz doble clic en un bloque para editar su largo. Aparecen tiradores amarillos en sus bordes.
- Muchas canciones tienen sonido antes del compás 1, que en la onda aparece como compás 0. Cuando la canción
  parte en el compás 1 después de una intro, su tarjeta muestra "Compás 0 encima de lo anterior". Marcada, ese
  sonido entra encima del final de la intro, lo que sirve para una entrada corta de voz, y la línea de tiempo
  lo dibuja como un recuadro punteado delante de la canción. Desmarcada, la canción parte justo en el compás 1.
  Viene marcada solo cuando el compás 0 tiene 2 beats de sonido o menos. Para que la canción parta en el
  compás 0, pon 0 en su "Compás original".
- Los campos de compás de las tarjetas admiten cuartos de compás, así 0.5 es medio compás y 0.25 es un beat.
- Arrastra el borde derecho para alargarlo o acortarlo. En un loop que se repite, agrega o quita repeticiones.
- Arrastra el borde izquierdo para recortar el inicio del fragmento. En las capas, el resto del fragmento se
  queda en su lugar.
- Los efectos se acortan o alargan desde cualquiera de sus dos bordes, y el otro borde no se mueve. Un sonido de
  tu pack recortado por delante se salta su comienzo y lo que queda sigue sonando en el mismo lugar, como en un
  DAW. Su tarjeta también tiene los campos "desde" y "dura" en segundos, y "Entero" lo deja completo otra vez.
  Los efectos generados (riser, repetición que se frena y otros) cambian su duración en compases.
- Cada efecto tiene fade in y fade out. Su largo se elige en la tarjeta (de un cuarto de beat a 4 compases), o
  arrastrando los cuadraditos blancos de arriba del bloque mientras está en modo edición. Los fades se dibujan
  en el bloque como curvas.
- La zona morada a la izquierda es el espacio antes de que empiece la canción. Los efectos que sueltas ahí
  suenan antes del compás 1.

### Intro Hype

Aplica la plantilla **Hype 32** o **Hype 16**. Ponen la batería de la canción con el coro en acapella encima.
El coro se detecta automáticamente y queda marcado en la onda, y la voz viene con reverb y eco. Puedes mover
la capa del coro en la línea de tiempo, elegir otra parte con "Usar selección" o cambiar el efecto en
"Espacio", dentro de "Efectos y tono".

### Mashup

1. Presiona **+ Capa** en el cuadro Capas.
2. En el paso 1, usa "Buscar otra canción…" y elígela. Se analiza y queda agregada al proyecto.
3. Elige la parte (el coro se detecta solo), qué suena (normalmente solo la voz) y dónde va. El asistente
   muestra cómo se va a ajustar la capa, por ejemplo "de 118 a 95 BPM" y una transposición a un tono
   compatible, que puedes desactivar.
4. Después, en "Efectos y tono" de la tarjeta de la capa puedes elegir otra transposición, y las opciones
   compatibles aparecen marcadas.

### Transición de tempo

Agrega un bloque a la outro (por ejemplo un loop de batería), abre "Efectos y tono", activa
"Rampa de tempo hasta" e indica el BPM de destino. Para un edit de transición completo, agrega después un
bloque de la siguiente canción.

### Efectos de sonido

Presiona **+ Efecto** en el cuadro Efectos. La ventana tiene dos pestañas, Generados y Mi pack (tus propios
samples), y todos los sonidos se pueden escuchar antes. Los remates de batería abren la misma ventana desde
**+ Remate** en el cuadro Capas. El efecto nuevo empieza en el cursor de la línea de tiempo (o al inicio si no hay
cursor), y desde ahí lo mueves arrastrándolo o escribiendo su compás en la tarjeta. Los compases de las tarjetas
de capas y efectos se cuentan desde el inicio de la mezcla final y marcan dónde empieza a sonar (la tarjeta de un
remate también muestra el compás donde cae su golpe final), y un efecto que está dentro de la canción
conserva su lugar en ella aunque la intro se alargue.

Las repeticiones que se frenan o aceleran son bloques de la intro. Se agregan con "+ Bloque" en la Intro,
eligiendo como tipo "Repetición que se frena" o "Repetición que acelera". En su tarjeta puedes elegir el
sonido exacto que se repite. Haz clic en la onda justo sobre la nota y presiona "Desde el cursor".
"Fragmento" define cuánto dura ese sonido, desde un compás hasta 1/8 de beat para quedarte solo con la
primera nota, y "Ajustar al golpe" lleva la posición al inicio exacto del sonido. Para elegir el fragmento a
mano, selecciónalo en la onda (una palabra, una frase de la voz, hasta 4 compases) y presiona "Usar
selección". La repetición más lenta hace sonar el fragmento entero y las demás repiten su comienzo, cada vez
más corto. Al pasar el mouse por la tarjeta, el fragmento se marca en la onda.

Las carpetas de efectos se detectan automáticamente. Se usa cualquier carpeta junto al proyecto cuyo nombre
contenga "efecto", "fx" o "sample", y también se pueden definir en `settings.json`
(ver [Configuración](#configuración)).


### Studio de redobles

El botón **Studio** de arriba abre un editor de redobles, que también se abre con el botón del tambor de cada
tarjeta de remate.

1. A la izquierda están los redobles por tipo (bombo, caja y dembow), y los tuyos marcados con una estrella.
2. El secuenciador tiene una fila para el bombo y otra para la caja, y una columna por tiempo. El menú de cada
   tiempo lo divide en negra, corcheas, tresillo, semicorcheas, seisillo o fusas, y así se arman las
   aceleraciones. La última columna es el golpe del 1 donde remata.
3. Un clic o arrastrar por una fila pone golpes, con la intensidad elegida arriba (suave, media o fuerte). Un
   clic en un golpe lo quita. Arrastrar un golpe hacia arriba o abajo, o la rueda del mouse, cambia su
   intensidad, que se ve en porcentaje. "Crescendo" hace que los golpes crezcan parejo e "Igualar" los deja
   todos con la misma.
4. Elige el largo (1 a 4 compases), los samples de bombo y caja y el BPM. "Escuchar" lo toca con una marca que
   sigue cada tiempo, y "Repetir" lo deja en loop mientras editas.
5. La barra de arriba tiene Nuevo, Duplicar, Eliminar, Deshacer y Rehacer, Guardar y "Agregar al arreglo". Un
   punto naranja indica que hay cambios sin guardar. Los redobles que trae la app no se modifican, se guardan
   como copia tuya, y solo se pueden eliminar los tuyos. El tipo se define solo, solo bombo, solo caja o los
   dos (dembow).
6. Dentro del Studio, Espacio escucha, Ctrl + Z y Ctrl + Y deshacen y rehacen, y Ctrl + S guarda.

Tus redobles aparecen en el menú de patrones de las tarjetas de remate y se guardan en `fills.json`.

### Procesar en lote

Usa el botón "Lote", elige una plantilla, busca canciones o una carpeta, agrégalas y presiona "Procesar".
Las canciones nuevas se analizan primero. Las plantillas propias también funcionan en lote, porque se definen
respecto a puntos detectados (loop de intro, loop de outro y coro) y se adaptan a cada canción.

### Ajustar la grilla

1. Reproduce la canción con el botón al comienzo de la barra de la grilla (o Espacio) y mira si las líneas
   de compás caen con los bombos.
2. Si no calzan, pausa sobre un bombo que sea el primer beat de un compás. Haz clic en la onda para dejar la
   línea ahí y afínala con las flechas (10 ms, o 1 ms con Shift).
3. Presiona **Marcar el 1** o la tecla G. El 1 queda exactamente en la línea. Si lo presionas mientras
   suena, se ajusta al bombo más cercano para corregir el tiempo del dedo.
4. Para un BPM exacto, deja la línea sobre otro primer beat lejano (32 a 64 compases después) y presiona
   Shift + G.
5. También puedes escribir el BPM, usar mitad o doble, usar la grilla de rekordbox o volver a la automática.

Con Ctrl y la rueda del mouse se hace zoom sobre la onda y aparece una línea en cada beat. El arreglo se
conserva al ajustar la grilla.

Cuando una canción tiene tempo variable (grabaciones antiguas, batería en vivo), aparece una etiqueta naranja
junto a la grilla con su rango de BPM. Una grilla fija no puede seguirla en todas partes, así que conviene
marcar el 1 cerca de la parte que vas a usar.

### Atajos de teclado

| Tecla | Acción |
|---|---|
| Espacio | Reproducir / pausar |
| G / Shift + G | Marcar el 1 en la línea / otro 1 para el BPM exacto |
| Flecha izquierda / derecha | Mover la línea en pausa 10 ms (1 ms con Shift) |
| Ctrl + Z / Ctrl + Y | Deshacer / rehacer |
| Supr | Eliminar el elemento seleccionado |
| Shift + clic en la onda | Extender la selección |
| Ctrl + rueda | Zoom en la onda o en la línea de tiempo |
| Alt al arrastrar | Mover o estirar sin snap |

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
  "fx_dirs": ["D:/Samples/FX", "D:/Samples/Drops"],
  "rekordbox_anlz": "D:/rekordbox/share/PIONEER/USBANLZ",
  "fill_samples": {"kick": "D:/Samples/Kit/KICK (6).wav", "snare": "D:/Samples/Kit/SNARE (3).wav"},
  "cache_max_gb": 5,
  "cache_days": 7
}
```

`cache_max_gb` y `cache_days` fijan los límites de la caché, 5 GB y 7 días por defecto. Con 0 se desactiva ese
límite.

`rekordbox_anlz` solo hace falta si rekordbox guarda sus archivos de análisis en otra carpeta que la de
siempre. `fill_samples` define el bombo y la caja que usan los remates nuevos. Si no está, la app toma el
primer sample de las carpetas llamadas KICK o SNARE de tu pack, y siempre recuerda el último que
elijas en la tarjeta de un remate. Sin rekordbox instalado, la app usa su propia detección de beats.

| Archivo o carpeta | Contenido |
|---|---|
| `cache/` | Stems y análisis de cada canción. Se limpia sola, y se puede borrar sin problema. |
| `data/` | Proyectos, preferencias, datos propios de la ventana y el registro (`xtendodj.log`). |
| `templates.json` | Plantillas guardadas por el usuario. |
| `fills.json` | Redobles creados en el Studio. |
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
media/remates/       Ejemplos de audio de cada patrón de remate
instalar.bat         Instalación en Windows
iniciar.bat          Inicio en Windows (abre la app en su propia ventana)
```

El formato de proyecto, que comparten la interfaz, las plantillas y el servidor, está documentado al inicio
de `engine/render.py`.

---

## Limitaciones

- La grilla usa tempo constante, por lo que las canciones con tempo variable (batería en vivo, grabaciones
  antiguas) se desfasan en algunas partes. La app las detecta y muestra un aviso.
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
- Fuentes [Barlow](https://github.com/jpt/barlow) y [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono), incluidas en `static/fonts`, licencia SIL Open Font License 1.1.
