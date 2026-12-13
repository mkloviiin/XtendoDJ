// XtendoDJ — lógica de la interfaz
import { $, $$, STEMS, ROLES, ROLE_COLOR, ROLE_NAME, FILTERS, FILTER_OPENING, FILTER_Q, ENDS, FADES, SPACES, AMOUNTS, fmtTime, clamp, esc, toast, api, store, tempoMap, sectionStarts, placeBlocks, SNAPS, MIN_BARS, snap, snapBeats, snapStep, qBars, snapBarsStep, MAX_GAP } from './util.js';
import { player } from './player.js';
import { icon as ic } from './icons.js';
import { openStudio } from './studio.js';
import { WaveView } from './waveview.js';
import { Timeline } from './timeline.js';

// ------------------------------------------------------------------ estado
const S = {
  mainTid: null, tracks: {}, srcTid: null, proj: null, selected: null,
  cursor: 0, tlCursor: 0, loop: false,
  prev: null, prevBuf: null, prevCursor: 0, stale: true,
  history: [], future: [], templates: [], config: null, fxDur: {}, fxAll: [], lastPre: 0,
};
const LISTS = ['intro', 'song', 'outro', 'layers', 'fx'];
const NOTES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const camelot = (pc, mode) => { const p = mode === 'min' ? (pc + 3) % 12 : pc; return `${((p * 7) % 12 + 7) % 12 + 1}${mode === 'min' ? 'A' : 'B'}`; };
const keyName = (pc, mode) => NOTES[pc] + (mode === 'min' ? 'm' : '');
const camDist = (a, b) => { const na = parseInt(a), nb = parseInt(b); return Math.min((na - nb + 12) % 12, (nb - na + 12) % 12) + (a.slice(-1) === b.slice(-1) ? 0 : 1); };

const q4 = qBars;     // compases escritos a mano: se respetan hasta la milésima (el arrastre usa el snap)
const fmtB = v => +(+v).toFixed(2);                 // compases con 2 decimales: 2 → "2", 0.5 → "0.5"
const T = tid => S.tracks[tid];
const mainInfo = () => T(S.mainTid).info;
const shortTitle = tid => { const i = T(tid)?.info; return i ? i.title.slice(0, 22) : '?'; };
const stemsShort = st => STEMS.filter(([k]) => st[k]).map(([, l]) => l).join(' + ') || 'Silencio';
const blk = (list, i) => S.proj[list][i];

// ------------------------------------------------------------------ vistas
const srcView = new WaveView($('#wave-src'), {
  lanes: STEMS, selectable: true, pps: +$('#zoom').value,
  onClick(t, e) {
    if (e.shiftKey && srcView.sel) {
      const s = srcView.sel, n = srcView.selBetween(t, t);
      srcView.sel = { a: Math.min(s.a, n.a), b: Math.max(s.b, n.b) };
      updateSelInfo(); srcView.draw(); return;
    }
    S.cursor = t;
    if (player.isPlaying('src')) playSrc(t);
  },
  onSelecting: updateSelInfo,
  onSelect() { updateSelInfo(); if (player.isPlaying('src') && S.loop) playSrc(); },
  onZoom: p => { $('#zoom').value = Math.round(p); },
});

const timeline = new Timeline($('#timeline'), {
  onSelect(it) { select(it.list, it.index, { reveal: true, scroll: false }); },
  onEdit(it) { if (it) toast(`Arrastra los bordes amarillos para acortar o alargar${it.fade ? ' · los cuadraditos blancos de arriba son el fade in y el fade out' : ''} · doble clic otra vez (o clic afuera) para terminar`); },
  onMove(it, t0, pointer) {
    if (it.kind === 'main') return moveMain(it, pointer, t0);
    const L = layout();
    const item = blk(it.list, it.index);
    let anchorT = t0 - L.pre;
    if (it.list === 'fx' && fxAlign(item) === 'end') anchorT += it.t1 - it.t0;
    const minBeat = it.list === 'fx' ? -16 : 0;
    const beat = Math.max(minBeat, snapBeats(L.tm.beatAt(anchorT)));
    Object.assign(item, beatToSec(beat, L.st));
    select(it.list, it.index);
    changed();
  },
  onResize(it, edge, t) { resizeItem(it, edge, t); },
  onFade(it, which, sec) {   // tirador de fade de un efecto: se guarda en beats, ajustado al snap (como mucho a la semicorchea)
    const L = layout(), f = S.proj.fx[it.index], t0 = it.t0 - L.pre, t1 = it.t1 - L.pre;
    const raw = which === 'in' ? L.tm.beatAt(t0 + sec) - L.tm.beatAt(t0) : L.tm.beatAt(t1) - L.tm.beatAt(t1 - sec);
    const step = snapStep(), beats = Math.max(0, snapBeats(raw, 'round', step ? Math.min(step, 0.25) : 0));
    if (beats > 0.001) f[`fade_${which}`] = beats; else delete f[`fade_${which}`];
    select('fx', it.index); changed();
  },
  onCursor(t) { S.tlCursor = Math.max(0, t - (S.lastPre || 0)); if (player.isPlaying('prev')) player.play(S.prevBuf, 'prev', t); S.prevCursor = t; select(null); },
});

// Arrastrar un bloque principal: el carril donde se suelta decide la sección y el tiempo, la posición
// (target = {list, index} calculado por la línea de tiempo, con el índice sin contar el bloque arrastrado)
function moveMain(it, target, t0) {
  if (!target || !S.proj[target.list]) return;
  if (target.list === it.list && target.index === it.index) {
    // Mismo lugar: moverlo en el tiempo cambia cuánto se solapa con el bloque anterior
    if (it.prevEnd == null) return;
    const L = layout(), b = blk(it.list, it.index);
    // se ajusta al snap elegido (Alt = libre)
    const ov = clamp(snapBeats(it.prevEnd - L.tm.beatAt(t0 - L.pre)) / 4, -MAX_GAP, it.prevLen / 4);
    if (ov === (b.overlap || 0)) return;
    b.overlap = ov;
    S.selected = { list: it.list, index: it.index };
    changed();
    toast(ov > 0 ? `${b.label || ROLE_NAME[it.list]} entra ${fmtB(ov)} compases antes y suena junto con lo anterior`
      : ov < 0 ? `${fmtB(-ov)} compases de silencio antes de ${b.label || ROLE_NAME[it.list]}` : 'Empieza justo cuando termina lo anterior');
    return;
  }
  const b = S.proj[it.list].splice(it.index, 1)[0];
  b.overlap = 0;  // en otro lugar ya no tiene el mismo bloque anterior
  const ni = clamp(target.index, 0, S.proj[target.list].length);
  S.proj[target.list].splice(ni, 0, b);
  if (target.list !== it.list) toast(`Bloque movido a ${ROLE_NAME[target.list]}`);
  S.selected = { list: target.list, index: ni };
  timeline.editKey = null;
  changed();
}

// Estirar o acortar desde los bordes en la línea de tiempo
function resizeItem(it, edge, t) {
  const L = layout(), b = blk(it.list, it.index);
  const beat = L.tm.beatAt(t - L.pre);
  const s = L.tm.beatAt(it.t0 - L.pre), e = L.tm.beatAt(it.t1 - L.pre);
  // todo se ajusta al snap elegido (Alt = libre)
  const st = snapStep() || 0.004;
  if (it.kind === 'fx' && b.kind !== 'kickfill') {
    // efectos: se acortan (o alargan) por cualquiera de los dos bordes y el otro borde no se mueve
    const endA = fxAlign(b) === 'end';
    if (b.kind === 'sample') {   // como en un DAW: lo que queda del sonido sigue sonando en el mismo lugar
      const edgeT = L.tm.time(snapBeats(beat)) + L.pre, full = S.fxDur[b.path] || 1, off = +b.offset || 0, len = it.t1 - it.t0;
      if (edge === 'left') { const nOff = clamp(off + (edgeT - it.t0), 0, off + len - 0.05); trimSample(b, nOff, off + len - nOff); }
      else trimSample(b, off, clamp(edgeT - it.t0, 0.05, full - off));
    } else {                     // generados: cambia su largo en compases; el borde que no se toca no se mueve
      const nb = snapBeats(beat), s2 = edge === 'left' ? Math.min(nb, e - st) : s, e2 = edge === 'right' ? Math.max(nb, s + st) : e;
      b.bars = clamp((e2 - s2) / 4, st / 4, 64);
      if ((edge === 'left') !== endA) Object.assign(b, beatToSec(endA ? e2 : s2, L.st));
    }
  } else if (it.kind === 'fx') {  // remate: cambia su largo (el golpe final no se mueve)
    b.bars = Math.max(st / 4, snapBeats(e - beat) / 4);
    b.length = clamp(b.bars, 0.25, 4); b.bars = b.length;
  } else if (edge === 'right') {
    const nb = Math.max(Math.max(MIN_BARS, st / 4), snapBeats(beat - s) / 4);
    if (b.kind === 'repeat') { b.curve = Math.max(+b.curve || b.bars, nb); b.bars = nb; }  // acortar = cortar la curva
    else if (b.repeat === 1) b.bars = nb;
    else b.repeat = clamp(Math.round(nb / b.bars), 1, 64);
  } else {
    let d = snapBeats(beat - s) / 4;  // compases recortados desde el inicio (negativo = alargar)
    let shift = 0;
    if (b.repeat === 1) {
      const g = T(b.tid).info.grid;
      d = clamp(d, g.first_bar - b.start, b.bars - MIN_BARS);
      b.start += d; b.bars -= d; shift = d;
    } else {
      const k = clamp(Math.round(d / b.bars), b.repeat - 64, b.repeat - 1);
      b.repeat -= k; shift = k * b.bars;
    }
    if (it.kind === 'layer' && shift) {  // en las capas, lo que queda no se mueve de lugar
      Object.assign(b, beatToSec(Math.max(0, L.st[b.sec] + b.at * 4 + shift * 4), L.st));
    }
  }
  S.selected = { list: it.list, index: it.index };
  changed();
}

// Compás en la mezcla final (1 = donde empieza), para capas y efectos. Por dentro siguen guardados como
// sección + compás (así se mueven con su sección si cambia el largo de la intro), pero se muestran y editan así.
const absBar = o => +((sectionStarts(S.proj)[o.sec] + o.at * 4) / 4 + 1).toFixed(2);
const setAbsBar = (o, bar) => Object.assign(o, beatToSec((bar - 1) * 4, sectionStarts(S.proj)));
const ABS_TIP = 'Compás en la mezcla final, contando desde el inicio (admite decimales: 0.25 = un beat)';
// Efectos: el compás que se ve y se escribe es donde EMPIEZA a sonar (también en los remates y los que van
// anclados por su final, como el riser). Por dentro sigue guardado el punto de anclaje (sec + at).
function fxSpanBars(i) {
  const L = layout(), it = L.items.find(x => x.key === `fx:${i}`);
  return it ? [L.tm.beatAt(it.t0 - L.pre) / 4 + 1, L.tm.beatAt(it.t1 - L.pre) / 4 + 1] : [absBar(S.proj.fx[i]), absBar(S.proj.fx[i])];
}
function setFxStartBar(f, bar) {
  const L = layout(), b0 = (bar - 1) * 4;
  if (fxAlign(f) !== 'end') return Object.assign(f, beatToSec(b0, L.st));
  const end = f.kind === 'sample' ? L.tm.beatAt(L.tm.time(b0) + sampleLen(f)) : b0 + f.bars * 4;
  return Object.assign(f, beatToSec(end, L.st));
}

const ovSub = b => b.overlap > 0 ? ` · entra ${fmtB(b.overlap)} c. antes` : b.overlap < 0 ? ` · ${fmtB(-b.overlap)} c. de silencio antes` : '';

// Sección (y compás dentro de ella) de un beat de salida: la sección que suena ahí; si cae en un silencio entre
// secciones o después del final, la última que ya empezó; antes del inicio, la primera.
function beatToSec(beat, st) {
  const placed = placeBlocks(S.proj), used = ROLES.filter(r => S.proj[r].length);
  let sec = used[0] || 'song';
  for (const r of used) if (beat >= st[r] - 1e-9) sec = r;
  for (const r of used) {
    const mine = placed.filter(x => x.role === r), end = Math.max(...mine.map(x => x.start + x.len));
    if (beat >= st[r] && beat < end) { sec = r; break; }
  }
  return { sec, at: Math.max(-16, (beat - st[sec]) / 4) };
}

function updateSelInfo() {
  const s = srcView.sel, el = $('#sel-info');
  if (!s) { el.textContent = 'Arrastra sobre la onda para seleccionar compases · clic en una sección de colores para seleccionarla · Espacio = play'; return; }
  const n = s.b - s.a;
  el.innerHTML = `Selección en <b>${esc(shortTitle(S.srcTid))}</b>: <b>compases ${fmtB(s.a + 1)}–${fmtB(s.b + 1)}</b> (${fmtB(n)} c. · ${fmtTime(n * T(S.srcTid).info.grid.bar)}) · Shift+clic para extender`;
}

// ------------------------------------------------------------------ bloques
// Filtro del bloque: tipo, dónde actúa (todo el bloque o los últimos/primeros compases) y resonancia
function filterControls(b) {
  const f = b.filter || 'none', opening = FILTER_OPENING.includes(f);
  const spans = [['', 'todo el bloque'], ...[1, 2, 4, 8].map(n => [n, opening ? (n === 1 ? 'el primer compás' : `los primeros ${n} c.`) : (n === 1 ? 'el último compás' : `los últimos ${n} c.`)])];
  if (b.filter_bars && !spans.some(([v]) => +v === +b.filter_bars)) spans.push([b.filter_bars, `${opening ? 'los primeros' : 'los últimos'} ${fmtB(b.filter_bars)} c.`]);
  return `<span title="Filtro: para pasar a lo que viene, usa uno que se cierre en los últimos compases (y uno que se abra al comienzo del bloque siguiente)">Filtro <select class="b-filter">${opt(FILTERS, f)}</select></span>
    ${f === 'none' ? '' : `<span>en <select class="b-fspan" title="${opening ? 'Se abre durante estos compases del comienzo' : 'Actúa solo en estos compases del final; antes suena normal'}">${opt(spans, b.filter_bars || '')}</select></span>`}
    ${f === 'none' || f === 'bass_kill' ? '' : `<select class="b-fq" title="Resonancia: el barrido «silba» en la frecuencia de corte">${opt(FILTER_Q, nearestQ(b.filter_q))}</select>`}`;
}
const nearestQ = q => FILTER_Q.reduce((a, [v]) => Math.abs(v - (+q || 0.707)) < Math.abs(a - (+q || 0.707)) ? v : a, FILTER_Q[0][0]);
function bindFilter(el, b) {
  const f = $('.b-filter', el), sp = $('.b-fspan', el), q = $('.b-fq', el);
  if (f) f.onchange = e => {
    b.filter = e.target.value;
    if (b.filter === 'none') { b.filter_bars = null; b.filter_q = null; }
    else if (b.filter === 'bass_kill' && !b.filter_bars) b.filter_bars = 1;   // lo típico: sin graves el último compás
    changed();
  };
  if (sp) sp.onchange = e => { b.filter_bars = +e.target.value || null; changed(); };
  if (q) q.onchange = e => { b.filter_q = +e.target.value === 0.707 ? null : +e.target.value; changed(); };
}

function newBlock(tid, start, bars, stems, extra = {}) {
  return { tid, start, bars, repeat: 1, stems: { ...stems }, fade: 'none', filter: 'none', end: 'none', gain_db: 0, semis: 0, tempo_to: null, space: 'none', space_amt: 0.5, ...extra };
}
const stemsOf = keys => Object.fromEntries(STEMS.map(([k]) => [k, keys.includes(k) ? 1 : 0]));
const ALL = stemsOf(['vocals', 'drums', 'bass', 'other']);

function songBlocks(mode) {
  const i = mainInfo(), g = i.grid, sg = i.suggest;
  if (mode === 'sections') return i.sections.map(s => newBlock(S.mainTid, s.start, s.end - s.start, ALL, { label: s.label }));
  // Sugerida: con outro se corta donde termina la batería; sin outro sigue hasta el final natural
  const [a, b] = mode === 'full' ? [g.first_bar, g.n_bars] : [sg.song_start, S.proj?.outro?.length ? sg.song_end : g.n_bars];
  return [newBlock(S.mainTid, a, b - a, ALL, { label: 'Canción' })];
}

function clampAll() {
  const p = S.proj;
  p.bpm = clamp(+p.bpm || mainInfo().grid.bpm, 50, 200);
  for (const list of ['intro', 'song', 'outro', 'layers']) {
    p[list] = p[list].filter(b => T(b.tid));
    for (const b of p[list]) {
      const g = T(b.tid).info.grid;
      if (b.kind === 'repeat') {  // bloque «repetición»: solo tiene largo, golpe y posición en la secuencia
        b.curve = +b.curve ? clamp(q4(b.curve), clamp(q4(b.bars) || 2, MIN_BARS, 16), 16) : null;
        Object.assign(b, { start: 0, repeat: 1, bars: clamp(q4(b.bars) || 2, MIN_BARS, 16), gain_db: clamp(+b.gain_db || 0, -30, 12),
          overlap: Math.max(-MAX_GAP, q4(b.overlap)), bar: clamp(Math.round((+b.bar || 0) * 1000) / 1000, g.first_bar, g.n_bars - 1) });
        continue;
      }
      b.bars = clamp(q4(b.bars) || 1, MIN_BARS, g.n_bars - g.first_bar);
      b.start = clamp(q4(b.start), g.first_bar, g.n_bars - b.bars);
      b.repeat = clamp(Math.round(b.repeat) || 1, 1, 64);
      if (!b.filter || b.filter === 'none') { b.filter_bars = null; b.filter_q = null; }
      else { b.filter_bars = +b.filter_bars ? clamp(q4(b.filter_bars), MIN_BARS, 512) : null; b.filter_q = +b.filter_q ? clamp(+b.filter_q, 0.5, 8) : null; }
      b.gain_db = clamp(+b.gain_db || 0, -30, 12);
      b.semis = clamp(Math.round(+b.semis || 0), -12, 12);
      if (b.tempo_to != null) b.tempo_to = clamp(+b.tempo_to, 50, 200);
      if (list === 'layers') b.at = Math.max(0, q4(b.at));
      else b.overlap = Math.max(-MAX_GAP, q4(b.overlap));
    }
  }
  for (const f of p.fx) {
    f.at = q4(f.at); f.gain_db = clamp(+f.gain_db || 0, -30, 12); f.bars = clamp(+f.bars || 1, MIN_BARS, 32);
    if (f.kind === 'kickfill') {
      if (!S.config.fill_types[f.inst || 'kick']) f.inst = 'kick';
      const ft = S.config.fill_types[f.inst || 'kick'];
      if (!ft.patterns[f.pattern]) f.pattern = ft.default;
      if (f.src === 'synth') f.src = 'song';
      if (+f.length) f.length = clamp(q4(f.length), 0.25, 4);
      f.bars = fill(f);
      if (f.src !== 'sample' && !T(f.tid)) f.tid = S.mainTid;
    }
    if (f.kind === 'repeat' && f.src !== 'sample') {
      if (!T(f.tid)) f.tid = S.mainTid;
      const g = T(f.tid).info.grid;
      f.bar = clamp(Math.round((+f.bar || 0) * 1000) / 1000, g.first_bar, g.n_bars - 1);
      f.stems = f.stems || { ...ALL };
    }
  }
}

// ------------------------------------------------------------------ historial / guardado
function commit() {
  const s = JSON.stringify(S.proj);
  if (S.history[S.history.length - 1] !== s) { S.history.push(s); if (S.history.length > 150) S.history.shift(); S.future = []; }
}
function changed() { clampAll(); commit(); afterChange(); }
function afterChange() {
  store.set('proj2:' + S.mainTid, { proj: S.proj, tids: Object.keys(S.tracks), gridKey: gridKey(S.mainTid) });
  S.stale = true;
  renderAll();
  scheduleAuto();
}
function undo() { if (S.history.length < 2) return; S.future.push(S.history.pop()); S.proj = JSON.parse(S.history[S.history.length - 1]); afterChange(); }
function redo() { if (!S.future.length) return; const s = S.future.pop(); S.history.push(s); S.proj = JSON.parse(s); afterChange(); }
const gridKey = tid => { const g = T(tid).info.grid; return `${g.bpm.toFixed(4)}:${g.g0.toFixed(4)}`; };

// ------------------------------------------------------------------ render de la interfaz
function select(list, index, { reveal = false, scroll = reveal } = {}) {
  S.selected = list ? { list, index } : null;
  $$('.block.selected').forEach(e => e.classList.remove('selected'));
  timeline.selectedKey = list ? `${list}:${index}` : null;
  timeline.draw();
  if (!list) return;
  const card = $(`.block[data-key="${list}:${index}"]`);
  if (card) { card.classList.add('selected'); if (scroll) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  const b = blk(list, index);
  if (reveal && list !== 'fx' && b && b.kind !== 'repeat' && b.tid && T(b.tid) && Number.isFinite(b.start)) { showSource(b.tid); srcView.sel = { a: b.start, b: b.start + b.bars }; srcView.showBars(b.start, b.start + b.bars); updateSelInfo(); srcView.draw(); }
}

function layout() {
  const p = S.proj, tm = tempoMap(p), st = sectionStarts(p), items = [];
  for (const { b, role: r, index: i, start, len, prevEnd, prevLen } of placeBlocks(p)) {
    const other = b.tid !== S.mainTid ? ` · ${shortTitle(b.tid)}` : '';
    const pk = pickupOf(b, r, start);
    items.push({
      kind: 'main', list: r, index: i, key: `${r}:${i}`, t0: tm.time(start), t1: tm.time(start + len), color: ROLE_COLOR[r], reps: b.repeat,
      lead: pk?.on ? tm.time(start) - tm.time(Math.max(0, start - Math.min(4, pk.beats))) : 0,
      draggable: true, resizable: { left: b.kind !== 'repeat', right: true }, prevEnd, prevLen,
      label: b.kind === 'repeat' ? `${REPEAT_NAME[b.direction] || 'Repetición'}` : (b.label || ROLE_NAME[r]) + (b.repeat > 1 ? ` ×${b.repeat}` : '') + (b.end && b.end !== 'none' ? ` · ${(ENDS.find(e => e[0] === b.end) || [, ''])[1].toLowerCase()}` : ''),
      sub: b.kind === 'repeat' ? repeatSub(b) + ovSub(b) : stemsShort(b.stems) + other + (b.tempo_to ? ` → ${b.tempo_to} BPM` : '') + (b.filter && b.filter !== 'none' ? ' · filtro' : '')
        + (b.space && b.space !== 'none' ? ` · ${SPACE_SHORT[b.space]}` : '') + ovSub(b),
    });
  }
  p.layers.forEach((L, i) => {
    const beat = st[L.sec] + L.at * 4, nb = L.bars * L.repeat * 4;
    items.push({ kind: 'layer', list: 'layers', index: i, key: `layers:${i}`, t0: tm.time(beat), t1: tm.time(beat + nb), color: ROLE_COLOR.layer, reps: L.repeat,
      draggable: true, resizable: { left: true, right: true }, label: `${stemsShort(L.stems)} · ${shortTitle(L.tid)}${L.semis ? ` (${L.semis > 0 ? '+' : ''}${L.semis} st)` : ''}${L.space && L.space !== 'none' ? ` · ${SPACE_SHORT[L.space]}` : ''}` });
  });
  p.fx.forEach((f, i) => {
    const beat = st[f.sec] + f.at * 4;
    let t0 = tm.time(beat), t1;
    if (f.kind === 'sample') { const d = sampleLen(f); if (fxAlign(f) === 'end') { t1 = t0; t0 = t1 - d; } else t1 = t0 + d; }
    else if (fxAlign(f) === 'end') { t1 = t0; t0 = tm.time(beat - f.bars * 4); }
    else t1 = tm.time(beat + f.bars * 4);
    // fades en segundos para dibujarlos (se guardan en beats)
    const fade = { in: f.fade_in ? tm.time(tm.beatAt(t0) + f.fade_in) - t0 : 0, out: f.fade_out ? t1 - tm.time(tm.beatAt(t1) - f.fade_out) : 0 };
    items.push({ kind: 'fx', lane: f.kind === 'kickfill' ? 'layer' : 'fx', list: 'fx', index: i, key: `fx:${i}`, t0, t1, color: ROLE_COLOR.fx, reps: 1, label: fxLabel(f),
      draggable: true, resizable: f.kind === 'kickfill' ? { left: true } : { left: true, right: true }, fade });
  });
  // Espacio previo: efectos que suenan antes del compás 1 (igual que el servidor, máx. 16 beats)
  const pre = Math.min(16 * 60 / p.bpm, Math.max(0, -Math.min(0, ...items.map(i => i.t0))));
  if (pre > 0) items.forEach(i => { i.t0 += pre; i.t1 += pre; });
  const tmv = { bpms: tm.bpms, mainBeats: tm.mainBeats, time: b => tm.time(b) + pre, beatAt: t => tm.beatAt(t - pre), get mainEnd() { return tm.mainEnd + pre; } };
  const end = Math.max(tm.mainEnd + pre, ...items.map(i => i.t1), S.prev && !S.stale ? S.prev.duration : 0);
  return { tm, tmv, pre, st, items, duration: end + 2 };
}
// lo que suena de un sample: entero, o acortado (f.keep, en segundos)
// (recortado por delante: f.offset segundos que se salta)
// Recorta un sample (offset = segundos que se salta, keep = segundos que suenan) sin que el sonido se corra:
// cada parte que queda sigue sonando en el mismo momento de la canción, como en un DAW.
function trimSample(f, off, keep) {
  const L = layout(), full = S.fxDur[f.path] || Infinity, endA = fxAlign(f) === 'end';
  const tA = L.tm.time(L.st[f.sec] + f.at * 4), origin = (endA ? tA - sampleLen(f) : tA) - (+f.offset || 0);
  const r5 = v => Math.round(v * 1e5) / 1e5;   // 0,01 ms: el corte cae en la muestra justa
  off = clamp(off, 0, full - 0.05);
  if (off > 1e-4) f.offset = r5(off); else delete f.offset;
  if (keep && off + keep < full - 0.01) f.keep = r5(Math.max(0.05, keep)); else delete f.keep;
  const start = origin + (+f.offset || 0);
  Object.assign(f, beatToSec(L.tm.beatAt(endA ? start + sampleLen(f) : start), L.st));
}
const sampleLen = f => { const d = Math.max(0.05, (S.fxDur[f.path] || 1) - (+f.offset || 0)); return f.keep ? Math.min(f.keep, d) : d; };
const fxAlign = f => (f.kind === 'kickfill' ? 'end' : f.align || (f.kind === 'sample' ? 'start' : f.kind === 'repeat' ? 'end' : S.config.generated_fx[f.kind]?.align || 'start'));
const REPEAT_NAME = { slow: 'Repetición que se frena', fast: 'Repetición que acelera' };
const fillType = f => S.config.fill_types[f.inst || 'kick'] || S.config.fill_types.kick;
const fpat = f => { const t = fillType(f); return t.patterns[f.pattern] || t.patterns[t.default]; };
const fill = f => (+f.length ? clamp(q4(f.length), 0.25, 4) : fpat(f).len / 4);  // largo del remate, en compases
const FILL_TITLE = { kick: 'Remate de bombo', snare: 'Redoble de caja', dembow: 'Remate dembow' };
const FILL_DESC = {
  kick: 'El bombo hace un patrón que se va llenando y remata fuerte. Sale de la batería de la canción.',
  snare: 'Solo caja, acelerando (corcheas, semicorcheas, fusas): el build clásico antes del coro.',
  dembow: 'Bombo y caja tocando un dembow que se va llenando y remata.',
};
const packName = p => S.fxAll.find(x => x.path === p)?.name || 'pack';
const DUCK_OPTS = [['drums', 'Se corta la batería'], ['drums_bass', 'Se corta batería y bajo'], ['all', 'Solo suena el remate'], ['none', 'Sigue todo']];
const DUCK_SHORT = { all: ' · solo remate', drums_bass: ' · sin batería ni bajo', drums: ' · sin batería', none: '' };
const duckMode = f => (DUCK_SHORT[f.duck_mode] !== undefined ? f.duck_mode : f.duck === false ? 'none' : 'drums');
const patLabel = f => (fpat(f).mine ? `«${fpat(f).name}»` : (f.pattern || fillType(f).default));
const fxLabel = f => f.kind === 'kickfill' ? `${FILL_TITLE[f.inst || 'kick'] || 'Remate'} ${patLabel(f)} · ${fill(f)} c.${f.src === 'sample' ? ' · ' + packName(f.path) : ''}${DUCK_SHORT[duckMode(f)]}`
  : f.kind !== 'repeat' ? (f.name || f.kind)
  : `${REPEAT_NAME[f.direction] || 'Repetición'} · ${f.src === 'sample' ? packName(f.path) : `${shortTitle(f.tid)} c.${+(f.bar + 1).toFixed(2)}`}`;
// Bloque «repetición» (va en la intro o la outro): por defecto repite el primer golpe de lo que viene
// después (intro) o de lo que viene antes (outro).
function newRepeatBlock(dir, sec = 'intro', extra = {}) {
  const audio = l => S.proj[l].filter(b => b.kind !== 'repeat');
  const ref = sec === 'outro' ? [...audio('song'), ...audio('outro')].at(-1) : [...audio('intro'), ...audio('song')][0];
  return { kind: 'repeat', tid: ref ? ref.tid : S.mainTid, start: 0, bars: 2, repeat: 1,
    stems: ref ? { ...ref.stems } : stemsOf(['drums']), direction: dir, src: 'song',
    bar: ref ? ref.start : mainInfo().suggest.intro_loop.start, hit: 0.5, snap: true,
    fade: 'none', filter: 'none', end: 'none', gain_db: 0, semis: 0, tempo_to: null, space: 'none', space_amt: 0.5, overlap: 0,
    label: REPEAT_NAME[dir], ...extra };
}
const repeatSub = b => (b.src === 'sample' ? `golpe de ${packName(b.path)}`
  : `${(b.hit ?? 0.5) > 1 ? 'fragmento' : 'golpe'} de ${shortTitle(b.tid)} c.${+(b.bar + 1).toFixed(2)}`);
// largo del fragmento que se repite (en beats); si se tomó de una selección de la onda, aparece también ese largo
const HITS = [[4, '1 compás'], [2, '2 beats'], [1, '1 beat'], [0.5, '1/2 beat'], [0.25, '1/4 beat'], [0.125, '1/8 beat']];
function hitOpts(v, song) {
  v = +v || 0.5;
  const base = song ? HITS : HITS.slice(2);
  const list = base.some(([h]) => Math.abs(h - v) < 1e-3) ? base : [...base, [v, `${fmtB(v / 4)} c. (selección)`]].sort((a, b) => b[0] - a[0]);
  return list.map(([h, l]) => `<option value="${h}" ${Math.abs(h - v) < 1e-3 ? 'selected' : ''}>${l}</option>`).join('');
}
const HIT_TIP = 'Cuánto dura el fragmento que se repite. Más corto = solo la primera nota. Para elegirlo a mano, selecciónalo en la onda de arriba y presiona Usar selección.';
// toma el fragmento seleccionado en la onda (inicio y largo) para una repetición
function fragmentFromSel(o) {
  const s = srcView.sel; if (!s) { toast('Primero selecciona en la onda el fragmento que quieres repetir'); return false; }
  const beats = (s.b - s.a) * 4;
  Object.assign(o, { tid: S.srcTid, bar: s.a, hit: clamp(Math.round(beats * 1000) / 1000, 0.0625, 16) });
  toast(beats > 16 ? 'El fragmento puede durar hasta 4 compases: se usa el comienzo de la selección'
    : `Se repite el fragmento de ${fmtB(s.b - s.a)} c. desde el compás ${fmtB(s.a + 1)}`);
  return true;
}
// marca en la onda el fragmento que se repite (al pasar el mouse por su tarjeta)
function markFragment(el, o) {
  el.addEventListener('mouseenter', () => {
    if (o.src === 'sample' || o.tid !== S.srcTid) return;
    srcView.marks.push({ a: o.bar, b: o.bar + (o.hit ?? 0.5) / 4, color: '#ffffff', fill: true, hover: true }); srcView.draw();
  });
  el.addEventListener('mouseleave', () => { srcView.marks = srcView.marks.filter(m => !m.hover); srcView.draw(); });
}
// Compás 0: lo que suena antes del compás 1 de la canción. Devuelve {beats, on} si aplica a este bloque.
function pickupOf(b, role, start) {
  const t = T(b.tid), pk = t?.info.suggest.pickup;
  if (role !== 'song' || b.kind === 'repeat' || !pk || t.info.grid.first_bar !== -1 || Math.abs(b.start) > 1e-6 || start < 4) return null;
  return { beats: pk.beats, on: b.pickup ?? pk.auto };
}

const FILL_VOICE = { kick: 'kick', snare: 'snare', dembow: 'snare' };   // el sonido principal de cada remate
const VOICE_RX = { kick: /\bkick|bombo/i, snare: /\bsnare|\bcaja|\bclap/i };
// lista de samples: primero los que calzan con el sonido, y en orden natural (1, 2, … 10)
const bySound = (rx, list) => [...list].sort((a, b) => rx.test(b.folder + ' ' + b.name) - rx.test(a.folder + ' ' + a.name) || a.name.localeCompare(b.name, 'es', { numeric: true }));
// sonido preferido para una voz: el último que elegiste en una tarjeta, el de settings.json o el primero
// del pack cuya carpeta o nombre calce (KICK, SNARE...). null si el pack no tiene.
function preferredSample(voice) {
  const ok = p => p && S.fxAll.some(x => x.path === p);
  const mine = store.get('fillSample:' + voice), cfg = S.config.fill_samples?.[voice];
  if (ok(mine)) return mine;
  if (ok(cfg)) return cfg;
  return bySound(VOICE_RX[voice], S.fxAll).find(x => VOICE_RX[voice].test(x.folder + ' ' + x.name))?.path || null;
}
const rememberSample = (voice, path) => { if (path) store.set('fillSample:' + voice, path); };
function defaultFill(inst = 'kick', extra = {}) {
  const t = S.config.fill_types[inst], main = preferredSample(FILL_VOICE[inst]), kick = preferredSample('kick');
  return { kind: 'kickfill', inst, name: FILL_TITLE[inst], pattern: t.default, bars: t.patterns[t.default].len / 4,
    src: main ? 'sample' : 'song', path: main || undefined, kick_path: inst === 'dembow' && main && kick ? kick : undefined,
    tid: S.mainTid, bar: mainInfo().suggest.intro_loop.start,
    duck_mode: t.duck, align: 'end', gain_db: 0, ...extra };
}
function fxBeforeStart(f) {  // ¿el efecto suena (al menos en parte) antes del compás 1?
  const beat = sectionStarts(S.proj)[f.sec || 'intro'] + (+f.at || 0) * 4;
  return fxAlign(f) === 'end' ? beat <= 0.01 : beat < 0;
}
function defaultRepeat(dir, extra = {}) {
  const first = S.proj.intro[0] || S.proj.song[0] || S.proj.outro[0];
  const base = first ? { tid: first.tid, bar: first.start, stems: { ...first.stems } } : { tid: S.mainTid, bar: 0, stems: { ...ALL } };
  return { kind: 'repeat', name: REPEAT_NAME[dir], direction: dir, src: 'song', ...base, hit: 0.5, snap: true, bars: 2, align: 'end', gain_db: 0, ...extra };
}

// largo de los samples del arreglo que todavía no se conoce (p. ej. al abrir un proyecto guardado)
const durLoading = new Set();
function ensureSampleDurations() {
  const miss = [...new Set((S.proj?.fx || []).filter(f => f.kind === 'sample' && f.path && !S.fxDur[f.path] && !durLoading.has(f.path)).map(f => f.path))];
  if (!miss.length) return;
  miss.forEach(p => durLoading.add(p));
  Promise.all(miss.map(p => player.load(`/api/fx/audio?path=${encodeURIComponent(p)}`).then(b => { S.fxDur[p] = b.duration; }).catch(() => { })))
    .then(() => { if (S.proj) renderAll(); });
}
function renderAll() {
  const p = S.proj;
  ensureSampleDurations();
  // tarjetas
  for (const list of ROLES) {
    $(`.section[data-sec=${list}] .blocks`).replaceChildren(...(p[list].length ? p[list].map((b, i) => blockCard(list, i, b)) : [emptyHint(list)]));
  }
  const fills = p.fx.map((f, i) => [f, i]).filter(([f]) => f.kind === 'kickfill'), others = p.fx.map((f, i) => [f, i]).filter(([f]) => f.kind !== 'kickfill');
  $(`.section[data-sec=layers] .blocks`).replaceChildren(...(p.layers.length || fills.length
    ? [...p.layers.map((b, i) => blockCard('layers', i, b)), ...fills.map(([f, i]) => fxCard(i, f))] : [emptyHint('layers')]));
  $(`.section[data-sec=fx] .blocks`).replaceChildren(...(others.length ? others.map(([f, i]) => fxCard(i, f)) : [emptyHint('fx')]));
  const count = { intro: p.intro.length, song: p.song.length, outro: p.outro.length, layers: p.layers.length + fills.length, fx: others.length };
  for (const list of Object.keys(count)) {  // si el cuadro está vacío, los botones + ya están en la ayuda
    $$(`.section[data-sec=${list}] .sec-head .plus`).forEach(b => b.classList.toggle('hidden', !count[list]));
  }
  const L = layout();
  for (const r of ROLES) {
    const bars = p[r].reduce((a, b) => a + b.bars * b.repeat, 0);
    $(`.section[data-sec=${r}] .sec-sum`).textContent = bars ? `${fmtB(bars)} c. · ${fmtTime(L.tm.time((sectionStarts(p)[r] + bars * 4)) - L.tm.time(sectionStarts(p)[r]))}` : '';
  }
  const totBars = fmtB(L.tm.mainBeats / 4);
  $('#total-info').innerHTML = `Total <b>${totBars} compases · ${fmtTime(L.tm.mainEnd)}</b> (original ${fmtTime(mainInfo().duration)})`;
  $('#prev-stale').classList.toggle('hidden', !S.prev || !S.stale || $('#auto-prev').checked);
  $('#proj-bpm').value = (+p.bpm).toFixed(2);
  $('#normalize').checked = !!p.master?.normalize;
  $('#lufs').value = p.master?.lufs ?? -9;
  $('#undo').disabled = S.history.length < 2; $('#redo').disabled = !S.future.length;
  renderMixInfo();
  // línea de tiempo
  S.lastPre = L.pre;
  timeline.set({ items: L.items, tm: L.tmv, pre: L.pre, pad: 240 / p.bpm, duration: L.duration, peaks: S.prev?.peaks || null, rate: S.prev?.peak_rate || 100, stale: S.stale, cursor: S.tlCursor + L.pre });
  if (S.selected) select(S.selected.list, S.selected.index);
  updateMarks();
}

function updateMarks() {
  const p = S.proj, tid = S.srcTid, m = [];
  for (const r of ROLES) for (const b of p[r]) if (b.tid === tid && b.kind !== 'repeat') m.push({ a: b.start, b: b.start + b.bars, color: ROLE_COLOR[r] });
  for (const b of p.layers) if (b.tid === tid) m.push({ a: b.start, b: b.start + b.bars, color: ROLE_COLOR.layer });
  srcView.marks = m; srcView.draw();
}

function opt(list, val) { return list.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(val) ? 'selected' : ''}>${esc(l)}</option>`).join(''); }

function semisOptions(b) {
  const k = T(b.tid).info.key, mk = mainInfo().key;
  const out = [];
  for (let s = -6; s <= 6; s++) {
    if (!k) { out.push([s, `${s > 0 ? '+' : ''}${s} st`]); continue; }
    const pc = (k.pc + s + 12) % 12, cam = camelot(pc, k.mode);
    const d = mk && b.tid !== S.mainTid ? camDist(cam, mk.camelot) : null;
    out.push([s, `${s > 0 ? '+' : ''}${s} st · ${keyName(pc, k.mode)} (${cam})${d !== null && d <= 1 ? ' ✓' : ''}`]);
  }
  return out;
}

const nearestAmt = v => AMOUNTS.reduce((a, [x]) => (Math.abs(x - (v ?? 0.5)) < Math.abs(a - (v ?? 0.5)) ? x : a), 0.5);
const SPACE_SHORT = { reverb: 'reverb', echo: 'eco', reverb_echo: 'reverb + eco' };

// Dónde empieza un bloque principal en la mezcla final. Cambiarlo mueve el bloque respecto del anterior:
// antes = se solapa con él, después = queda un silencio entre los dos. El primero siempre empieza en el 1.
function mixField(list, i) {
  const pl = placeBlocks(S.proj).find(x => x.role === list && x.index === i);
  if (!pl) return '';
  const first = pl.prevEnd == null;
  return `<span title="${first ? 'El primer bloque siempre empieza en el compás 1 de la mezcla' : 'Compás de la mezcla final donde empieza. Si lo pones antes, se solapa con el bloque anterior; si lo pones después, queda un silencio entre los dos.'}">en la mezcla <input class="b-mix" type="number" step="${snapBarsStep()}" value="${fmtB(pl.start / 4 + 1)}" ${first ? 'disabled' : ''}></span>`;
}
function setMixBar(list, i, b, bar) {
  const pl = placeBlocks(S.proj).find(x => x.role === list && x.index === i);
  if (!pl || pl.prevEnd == null) return;
  b.overlap = Math.round(clamp((pl.prevEnd - (bar - 1) * 4) / 4, -MAX_GAP, pl.prevLen / 4) * 1e4) / 1e4;
}

function blockCard(list, i, b) {
  if (b.kind === 'repeat') return repeatBlockCard(list, i, b);
  const isLayer = list === 'layers', other = b.tid !== S.mainTid;
  const el = document.createElement('div');
  el.className = 'block'; el.dataset.key = `${list}:${i}`;
  el.style.setProperty('--sec', isLayer ? ROLE_COLOR.layer : ROLE_COLOR[list]);
  const owner = `snip:${list}:${i}`, playing = player.isPlaying(owner);
  const hasSpace = b.space && b.space !== 'none';
  const first = placeBlocks(S.proj)[0];
  const canOverlap = !isLayer && !(first && first.role === list && first.index === i);
  const placed = isLayer ? null : placeBlocks(S.proj).find(x => x.role === list && x.index === i);
  const pk = placed && pickupOf(b, list, placed.start);
  const advanced = (b.filter && b.filter !== 'none') || (b.end && b.end !== 'none') || b.gain_db || b.semis || b.tempo_to || hasSpace || b.overlap;
  el.innerHTML = `
    <div class="row">
      <button class="icon play ${playing ? 'on' : ''}" title="Escuchar en loop (al BPM del resultado)" aria-label="Escuchar">${ic(playing ? 'stop' : 'play')}</button>
      ${b.label && b.label !== ROLE_NAME[list] ? `<span class="chip">${esc(b.label)}</span>` : ''}
      ${other || isLayer ? `<span class="chip track" title="${esc(T(b.tid).info.title)}">${esc(shortTitle(b.tid))}</span>` : ''}
      ${b.overlap > 0 ? `<span class="chip ov" title="Entra antes de que termine el bloque anterior y suenan juntos">solapa ${fmtB(b.overlap)} c.</span>` : ''}
      <span title="Compás de la canción original de donde se toma">Compás original <input class="b-start" type="number" step="${snapBarsStep()}" value="${fmtB(b.start + 1)}"></span>
      ${isLayer ? `<span title="${ABS_TIP}">en la mezcla <input class="b-at" type="number" step="${snapBarsStep()}" value="${+absBar(b).toFixed(2)}"></span>` : mixField(list, i)}
      <span>largo <input class="b-bars" type="number" min="${MIN_BARS}" step="${snapBarsStep()}" value="${fmtB(b.bars)}" title="Compases del loop (admite decimales: 0.5 = medio compás, 0.25 = un beat)"></span>
      <span>× <input class="b-rep" type="number" min="1" max="64" value="${b.repeat}" title="Repeticiones"></span>
      <span class="total">= ${fmtB(b.bars * b.repeat)} c.</span>
      <span class="acts">
        ${isLayer ? '' : `<button class="icon up" title="Subir" aria-label="Subir">${ic('up')}</button><button class="icon down" title="Bajar" aria-label="Bajar">${ic('down')}</button>`}
        <button class="icon dup" title="Duplicar" aria-label="Duplicar">${ic('copy')}</button><button class="icon del" title="Eliminar (Supr)" aria-label="Eliminar">${ic('close')}</button>
      </span>
    </div>
    <div class="row">
      ${STEMS.map(([k, l, c]) => `<button class="stem ${b.stems[k] ? 'on' : ''}" data-k="${k}" style="--c:${c}">${l}</button>`).join('')}
      <select class="b-fade">${opt(FADES, b.fade || 'none')}</select>
      <button class="btn ghost small usesel" title="Tomar los compases seleccionados en la onda">Usar selección</button>
      ${pk ? `<label class="check" title="La canción tiene ${fmtB(pk.beats)} beats de sonido antes del compás 1 (en el compás 0). Marcado, ese sonido entra encima del final del bloque anterior, como una entrada de voz. Desmarcado, la canción parte justo en el compás 1."><input type="checkbox" class="b-pickup" ${pk.on ? 'checked' : ''}> Compás 0 encima de lo anterior</label>` : ''}
    </div>
    <details ${advanced ? 'open' : ''}><summary>Efectos y tono</summary>
      <div class="row flow">
        <span class="grp"><select class="b-end" title="Qué pasa al final del bloque">${opt(ENDS, b.end || 'none')}</select></span>
        <span class="grp">Volumen <input class="b-gain" type="number" step="1" value="${b.gain_db || 0}"> dB</span>
        <span class="grp grp-w">${filterControls(b)}</span>
        <span class="grp" title="Reverb y eco: dan ambiente a la voz y su final sigue sonando cuando termina el bloque">Espacio <select class="b-space">${opt(SPACES, b.space || 'none')}</select>
          ${hasSpace ? `<select class="b-amt">${opt(AMOUNTS, nearestAmt(b.space_amt))}</select>` : ''}</span>
        ${canOverlap ? `<span class="grp" title="Empieza antes de que termine el bloque anterior y suenan juntos, como al mezclar. También se ajusta arrastrando el bloque en la línea de tiempo.">Entra <input class="b-ov" type="number" min="0" step="${snapBarsStep()}" value="${fmtB(Math.max(0, b.overlap || 0))}"> compases antes</span>
        <span class="grp" title="Compases de silencio entre el bloque anterior y este. También se ajusta arrastrando el bloque hacia la derecha en la línea de tiempo.">Silencio antes <input class="b-gap" type="number" min="0" max="${MAX_GAP}" step="${snapBarsStep()}" value="${fmtB(Math.max(0, -(b.overlap || 0)))}"> c.</span>` : ''}
        <span class="grp">Tono <select class="b-semis">${opt(semisOptions(b), b.semis || 0)}</select>
          ${other ? '<button class="btn ghost small suggest">Ajustar al tono</button>' : ''}</span>
        ${isLayer ? '' : `<span class="grp"><label class="check"><input type="checkbox" class="b-ramp" ${b.tempo_to ? 'checked' : ''}> Rampa de tempo hasta</label>
          <input class="b-tempo" type="number" step="0.5" value="${b.tempo_to || ''}" placeholder="BPM" ${b.tempo_to ? '' : 'disabled'}></span>`}
      </div>
    </details>`;

  const list_ = S.proj[list];
  const on = (sel, ev, f) => { const e = $(sel, el); if (e) e.addEventListener(ev, f); };
  const num = (sel, f) => on(sel, 'change', e => { f(+e.target.value); changed(); });
  num('.b-start', v => {  // si al mover el inicio el bloque se pasa del final del tema, se recorta (el final no se mueve)
    const ns = q4(v - 1), g = T(b.tid).info.grid;
    if (ns + b.bars > g.n_bars) b.bars = Math.max(MIN_BARS, g.n_bars - ns);
    b.start = ns;
  });
  num('.b-bars', v => b.bars = v);
  num('.b-rep', v => b.repeat = v);
  num('.b-gain', v => b.gain_db = v);
  num('.b-at', v => setAbsBar(b, v));
  num('.b-mix', v => setMixBar(list, i, b, v));
  num('.b-semis', v => b.semis = v);
  num('.b-tempo', v => b.tempo_to = v || null);
  num('.b-ov', v => b.overlap = Math.max(0, v)); num('.b-gap', v => b.overlap = -clamp(v, 0, MAX_GAP));
  on('.b-fade', 'change', e => { b.fade = e.target.value; changed(); });
  on('.b-pickup', 'change', e => { b.pickup = e.target.checked; changed(); });
  bindFilter(el, b);
  on('.b-end', 'change', e => { b.end = e.target.value; changed(); });
  on('.b-space', 'change', e => { b.space = e.target.value; changed(); });
  on('.b-amt', 'change', e => { b.space_amt = +e.target.value; changed(); });
  on('.b-ramp', 'change', e => { b.tempo_to = e.target.checked ? (b.tempo_to || Math.round(S.proj.bpm + 5)) : null; changed(); });
  on('.suggest', 'click', () => {
    const opts = semisOptions(b).map(([s]) => s), k = T(b.tid).info.key, mk = mainInfo().key;
    if (!k || !mk) return toast('Falta la tonalidad de alguna canción');
    let best = [99, 99, 0];
    for (const s of opts) { const d = camDist(camelot((k.pc + s + 12) % 12, k.mode), mk.camelot); const c = [d, Math.abs(s), s]; if (c[0] < best[0] || (c[0] === best[0] && c[1] < best[1])) best = c; }
    b.semis = best[2]; changed(); toast(`Transpuesto ${b.semis > 0 ? '+' : ''}${b.semis} semitonos para calzar con ${mk.name} (${mk.camelot})`);
  });
  $$('.stem', el).forEach(btn => btn.addEventListener('click', () => { b.stems[btn.dataset.k] = b.stems[btn.dataset.k] ? 0 : 1; changed(); if (player.isPlaying(owner)) playBlock(b, owner); }));
  on('.up', 'click', () => { if (i > 0) { [list_[i - 1], list_[i]] = [list_[i], list_[i - 1]]; S.selected = null; changed(); } });
  on('.down', 'click', () => { if (i < list_.length - 1) { [list_[i + 1], list_[i]] = [list_[i], list_[i + 1]]; S.selected = null; changed(); } });
  on('.dup', 'click', () => { list_.splice(i + 1, 0, structuredClone(b)); changed(); });
  on('.del', 'click', () => { list_.splice(i, 1); S.selected = null; changed(); });
  on('.usesel', 'click', () => {
    const s = srcView.sel; if (!s) return toast('Primero selecciona compases en la onda');
    b.tid = S.srcTid; b.start = s.a; b.bars = s.b - s.a; changed();
  });
  on('.play', 'click', () => { if (player.isPlaying(owner)) player.stop(); else playBlock(b, owner); });
  el.addEventListener('click', e => { if (!e.target.closest('button,input,select,summary')) select(list, i, { reveal: true }); });
  el.addEventListener('mouseenter', () => { if (b.tid === S.srcTid) { srcView.marks.push({ a: b.start, b: b.start + b.bars, color: '#ffffff', fill: true, hover: true }); srcView.draw(); } });
  el.addEventListener('mouseleave', () => { srcView.marks = srcView.marks.filter(m => !m.hover); srcView.draw(); });
  return el;
}

function repeatBlockCard(list, i, b) {
  const el = document.createElement('div');
  el.className = 'block'; el.dataset.key = `${list}:${i}`;
  el.style.setProperty('--sec', ROLE_COLOR[list]);
  const owner = `snip:${list}:${i}`, playing = player.isPlaying(owner);
  const first = placeBlocks(S.proj)[0], canOverlap = !(first && first.role === list && first.index === i);
  el.innerHTML = `
    <div class="row">
      <button class="icon play ${playing ? 'on' : ''}" title="Escuchar" aria-label="Escuchar">${ic(playing ? 'stop' : 'play')}</button>
      <span class="chip rep">${ic('repeat', 12)} ${esc(REPEAT_NAME[b.direction] || 'Repetición')}</span>
      <span title="Cuánto ocupa en la intro. Si lo acortas, la curva se corta ahí (no se acelera).">largo <input class="b-bars" type="number" min="${MIN_BARS}" max="16" step="${snapBarsStep()}" value="${fmtB(b.bars)}"> c.</span>
      <span title="Cuánto dura el frenado (o la aceleración) completo">curva <input class="r-curve" type="number" min="${MIN_BARS}" max="16" step="${snapBarsStep()}" value="${fmtB(Math.max(+b.curve || 0, b.bars))}"> c.</span>
      ${mixField(list, i)}
      ${b.overlap > 0 ? `<span class="chip ov">solapa ${fmtB(b.overlap)} c.</span>` : ''}
      <span class="acts">
        <button class="icon up" title="Subir" aria-label="Subir">${ic('up')}</button><button class="icon down" title="Bajar" aria-label="Bajar">${ic('down')}</button>
        <button class="icon dup" title="Duplicar" aria-label="Duplicar">${ic('copy')}</button><button class="icon del" title="Eliminar (Supr)" aria-label="Eliminar">${ic('close')}</button>
      </span>
    </div>
    <div class="row">
      <select class="r-dir">${opt([['slow', 'Se frena (rápido → tempo)'], ['fast', 'Acelera (tempo → rápido)']], b.direction)}</select>
      <select class="r-src">${opt([['song', 'Sonido de una canción'], ['sample', 'Sonido del pack']], b.src)}</select>
    </div>
    <div class="row">${b.src === 'sample'
      ? `<select class="r-path" title="Sonido que se repite">${opt(S.fxAll.map(x => [x.path, x.name]), b.path)}</select>`
      : `<select class="r-tid">${opt(Object.keys(S.tracks).map(t => [t, shortTitle(t)]), b.tid)}</select>
         <span>compás <input class="f-bar r-bar" type="number" step="0.01" value="${+(b.bar + 1).toFixed(2)}" title="Dónde empieza el golpe que se repite"></span>
         <button class="btn ghost small usecur" title="Haz clic en la onda justo sobre la nota y presiona aquí">Desde el cursor</button>
         <button class="btn ghost small usesel" title="Selecciona en la onda el fragmento que quieres repetir y presiona aquí">Usar selección</button>`}
    </div>
    <div class="row">
      <span>${b.src === 'sample' ? 'Golpe' : 'Fragmento'} <select class="r-hit" title="${HIT_TIP}">${hitOpts(b.hit ?? 0.5, b.src !== 'sample')}</select></span>
      ${b.src === 'sample' ? '' : `<label class="check"><input type="checkbox" class="r-snap" ${b.snap !== false ? 'checked' : ''}> Ajustar al golpe</label>
      ${STEMS.map(([k, l, c]) => `<button class="stem ${b.stems[k] ? 'on' : ''}" data-k="${k}" style="--c:${c}">${l}</button>`).join('')}`}
    </div>
    ${+b.curve > b.bars ? `<div class="row"><span class="hint">Suena el comienzo de una curva de ${fmtB(b.curve)} c. y se corta a los ${fmtB(b.bars)} c.</span></div>` : ''}
    <details ${b.gain_db || b.overlap || (b.fade && b.fade !== 'none') || (b.filter && b.filter !== 'none') || (b.space && b.space !== 'none') ? 'open' : ''}><summary>Efectos y más opciones</summary>
      <div class="row">
        <span title="Reverb y eco: la cola sigue sonando cuando entra el bloque siguiente">Espacio <select class="b-space">${opt(SPACES, b.space || 'none')}</select></span>
        ${b.space && b.space !== 'none' ? `<select class="b-amt">${opt(AMOUNTS, nearestAmt(b.space_amt))}</select>` : ''}
        ${filterControls(b)}
      </div>
      <div class="row">
        <select class="b-fade">${opt(FADES, b.fade || 'none')}</select>
        <span>Volumen <input class="b-gain" type="number" step="1" value="${b.gain_db || 0}"> dB</span>
        ${canOverlap ? `<span class="grp" title="Empieza antes de que termine el bloque anterior y suenan juntos, como al mezclar. También se ajusta arrastrando el bloque en la línea de tiempo.">Entra <input class="b-ov" type="number" min="0" step="${snapBarsStep()}" value="${fmtB(Math.max(0, b.overlap || 0))}"> compases antes</span>
        <span class="grp" title="Compases de silencio entre el bloque anterior y este. También se ajusta arrastrando el bloque hacia la derecha en la línea de tiempo.">Silencio antes <input class="b-gap" type="number" min="0" max="${MAX_GAP}" step="${snapBarsStep()}" value="${fmtB(Math.max(0, -(b.overlap || 0)))}"> c.</span>` : ''}
      </div>
    </details>`;
  const lst = S.proj[list];
  const on = (sel, ev, fn) => { const e = $(sel, el); if (e) e.addEventListener(ev, fn); };
  const num = (sel, fn) => on(sel, 'change', e => { fn(+e.target.value); changed(); });
  num('.b-gain', v => b.gain_db = v); num('.b-ov', v => b.overlap = Math.max(0, v)); num('.b-gap', v => b.overlap = -clamp(v, 0, MAX_GAP)); num('.r-bar', v => b.bar = v - 1);
  num('.b-mix', v => setMixBar(list, i, b, v));
  on('.b-bars', 'change', e => {  // acortar el largo corta la curva (sin acelerarla); alargarlo más allá la estira
    const nb = Math.max(MIN_BARS, q4(e.target.value));
    b.curve = Math.max(+b.curve || b.bars, nb); b.bars = nb; changed();
  });
  on('.r-curve', 'change', e => {
    const c = Math.max(MIN_BARS, q4(e.target.value));
    if (c < b.bars) b.bars = c;
    b.curve = c; changed();
  });
  on('.b-space', 'change', e => { b.space = e.target.value; changed(); });
  on('.b-amt', 'change', e => { b.space_amt = +e.target.value; changed(); });
  bindFilter(el, b);
  on('.r-dir', 'change', e => { b.direction = e.target.value; b.label = REPEAT_NAME[b.direction]; changed(); });
  on('.r-src', 'change', e => { b.src = e.target.value; if (b.src === 'sample' && !b.path) b.path = S.fxAll[0]?.path; changed(); });
  on('.r-path', 'change', e => { b.path = e.target.value; changed(); });
  on('.r-tid', 'change', e => { b.tid = e.target.value; b.bar = T(b.tid).info.suggest.intro_loop.start; changed(); });
  on('.r-hit', 'change', e => { b.hit = +e.target.value; changed(); });
  on('.r-snap', 'change', e => { b.snap = e.target.checked; changed(); });
  on('.b-fade', 'change', e => { b.fade = e.target.value; changed(); });
  on('.usecur', 'click', () => {
    const g = T(S.srcTid).info.grid, t = player.isPlaying('src') ? player.time() : S.cursor;
    Object.assign(b, { tid: S.srcTid, bar: (t - g.g0) / g.bar }); changed();
    toast(`Golpe desde ${fmtTime(t)}${b.snap !== false ? ' (se ajusta al inicio exacto del sonido)' : ''}`);
  });
  on('.usesel', 'click', () => { if (fragmentFromSel(b)) changed(); });
  markFragment(el, b);
  $$('.stem', el).forEach(btn => btn.onclick = () => { b.stems[btn.dataset.k] = b.stems[btn.dataset.k] ? 0 : 1; changed(); });
  on('.up', 'click', () => { if (i > 0) { [lst[i - 1], lst[i]] = [lst[i], lst[i - 1]]; S.selected = null; changed(); } });
  on('.down', 'click', () => { if (i < lst.length - 1) { [lst[i + 1], lst[i]] = [lst[i], lst[i + 1]]; S.selected = null; changed(); } });
  on('.dup', 'click', () => { lst.splice(i + 1, 0, structuredClone(b)); changed(); });
  on('.del', 'click', () => { lst.splice(i, 1); S.selected = null; changed(); });
  on('.play', 'click', () => { if (player.isPlaying(owner)) player.stop(); else playBlock(b, owner); });
  el.addEventListener('click', e => { if (!e.target.closest('button,input,select,summary')) select(list, i); });
  return el;
}

// largos de fade en beats; si se arrastró a otro largo, aparece también en la lista
const FX_FADES = [[0, 'No'], [0.25, '¼ beat'], [0.5, '½ beat'], [1, '1 beat'], [2, '2 beats'], [4, '1 compás'], [8, '2 compases'], [16, '4 compases']];
function fadeOpts(v) {
  v = +v || 0;
  const list = FX_FADES.some(([b]) => Math.abs(b - v) < 1e-3) ? FX_FADES : [...FX_FADES, [v, `${+v.toFixed(2)} beats`]].sort((a, b) => a[0] - b[0]);
  return list.map(([b, l]) => `<option value="${b}" ${Math.abs(b - v) < 1e-3 ? 'selected' : ''}>${l}</option>`).join('');
}
function fxCard(i, f) {
  const el = document.createElement('div');
  el.className = 'block fx'; el.dataset.key = `fx:${i}`;
  el.style.setProperty('--sec', ROLE_COLOR.fx);
  const gen = f.kind !== 'sample', rep = f.kind === 'repeat', kick = f.kind === 'kickfill';
  const rx = VOICE_RX[FILL_VOICE[f.inst || 'kick']] || VOICE_RX.kick;
  const kicks = bySound(rx, S.fxAll), span = fxSpanBars(i);
  el.innerHTML = `
    <div class="row">
      <button class="icon play" title="Escuchar" aria-label="Escuchar">${ic('play')}</button>
      <span class="fxname" title="${esc(f.path || '')}">${esc(fxLabel(f))}</span>
      <span class="acts"><button class="icon dup" title="Duplicar" aria-label="Duplicar">${ic('copy')}</button><button class="icon del" title="Eliminar (Supr)" aria-label="Eliminar">${ic('close')}</button></span>
    </div>
    <div class="row">
      <span>Compás <input class="f-at" type="number" step="${snapBarsStep()}" value="${+span[0].toFixed(2)}" title="Dónde empieza a sonar. ${ABS_TIP}"></span>
      <span class="muted small" title="${kick ? 'Donde cae el golpe final del remate' : 'Hasta dónde suena'}">${kick ? 'remata en el' : 'hasta el'} ${+span[1].toFixed(2)}</span>
      ${kick ? `<span>Tipo <select class="f-inst">${opt(Object.entries(S.config.fill_types).map(([k, v]) => [k, v.name]), f.inst || 'kick')}</select></span>
        <button class="icon f-studio" title="Abrir este redoble en el Studio para verlo o editarlo" aria-label="Abrir en el Studio">${ic('drum')}</button>
        <span>Patrón <select class="f-kpat">${opt(Object.entries(fillType(f).patterns).sort(([a], [b]) => a.localeCompare(b)).map(([id, p]) => [id, p.mine ? `${p.name} (mío)` : `${id} · ${p.name}${id === fillType(f).default ? ' (por defecto)' : ''}`]), f.pattern || fillType(f).default)}</select></span>
        <span title="Cuántos compases antes del golpe final empieza el remate. Más corto: suena solo el final del patrón; más largo: se agrega el ritmo base adelante.">largo <input class="f-klen" type="number" min="0.25" max="4" step="${snapBarsStep()}" value="${fmtB(fill(f))}"> c.</span>`
        : gen ? `<span>largo <input class="f-bars" type="number" step="0.5" min="0.25" value="${f.bars}"> c.</span>`
        : `<span title="Cuántos segundos del sonido suenan. Vacío o el largo completo = entero. También se acorta arrastrando su borde libre en la línea de tiempo (doble clic en el bloque).">dura <input class="f-keep" type="number" step="0.1" min="0.05" placeholder="${sampleLen(f).toFixed(2)}" value="${f.keep ? +f.keep.toFixed(2) : ''}"> s</span>
          <span title="Segundos del comienzo del sonido que se saltan (recorte por delante). También se recorta arrastrando su borde izquierdo en la línea de tiempo.">desde <input class="f-off" type="number" step="0.1" min="0" placeholder="0" value="${f.offset ? +f.offset.toFixed(2) : ''}"> s</span>${f.keep || f.offset ? '<button class="btn ghost small f-full" title="Que vuelva a sonar entero">Entero</button>' : ''}`}
      <span>Vol <input class="f-gain" type="number" step="1" value="${f.gain_db || 0}"> dB</span>
    </div>
    <div class="row">
      <span title="El efecto entra subiendo el volumen de a poco. También se ajusta arrastrando el cuadradito de arriba del bloque en la línea de tiempo (doble clic en el bloque).">Fade in <select class="f-fin">${fadeOpts(f.fade_in)}</select></span>
      <span title="El efecto sale bajando el volumen de a poco. También se ajusta arrastrando el cuadradito de arriba del bloque en la línea de tiempo (doble clic en el bloque).">Fade out <select class="f-fout">${fadeOpts(f.fade_out)}</select></span>
    </div>
    ${fxBeforeStart(f) ? '<div class="row"><span class="hint">Suena antes del inicio de la canción</span></div>' : ''}
    ${rep ? `<div class="row">
      <select class="f-dir">${opt([['slow', 'Se frena (rápido → tempo)'], ['fast', 'Acelera (tempo → rápido)']], f.direction || 'slow')}</select>
      <select class="f-src">${opt([['song', 'Sonido de una canción'], ['sample', 'Sonido del pack']], f.src || 'song')}</select>
    </div>
    <div class="row">${f.src === 'sample'
      ? `<select class="f-path" title="Sonido que se repite">${opt(S.fxAll.map(x => [x.path, x.name]), f.path)}</select>`
      : `<select class="f-tid">${opt(Object.keys(S.tracks).map(t => [t, shortTitle(t)]), f.tid)}</select>
         <span>compás <input class="f-bar" type="number" step="0.01" value="${+(f.bar + 1).toFixed(2)}" title="Dónde empieza el golpe que se repite (admite decimales)"></span>
         <button class="btn ghost small usecur" title="Haz clic en la onda justo sobre la nota y presiona aquí">Desde el cursor</button>
         <button class="btn ghost small usesel" title="Selecciona en la onda el fragmento que quieres repetir y presiona aquí">Usar selección</button>`}
    </div>
    <div class="row">
      <span>${f.src === 'sample' ? 'Golpe' : 'Fragmento'} <select class="f-hit" title="${HIT_TIP}">${hitOpts(f.hit ?? 1, f.src !== 'sample')}</select></span>
      ${f.src === 'sample' ? '' : `<label class="check"><input type="checkbox" class="f-snap" ${f.snap !== false ? 'checked' : ''}> Ajustar al golpe</label>
      ${STEMS.map(([k, l, c]) => `<button class="stem ${f.stems?.[k] ? 'on' : ''}" data-k="${k}" style="--c:${c}">${l}</button>`).join('')}`}
    </div>` : ''}
    ${kick ? `<div class="row">
      <span>Sonido <select class="f-ksrc">${opt([['song', 'De la canción'], ['sample', 'De mi pack']], f.src || 'song')}</select></span>
      ${f.src === 'sample' ? `<select class="f-kpath" title="Sonido del remate">${opt(kicks.map(x => [x.path, x.name]), f.path)}</select>` : ''}
      ${f.src === 'sample' && f.inst === 'dembow' ? `<span>Bombo <select class="f-kickpath" title="Bombo que suena con el remate">${opt([['', 'De la canción'], ...bySound(VOICE_RX.kick, S.fxAll).map(x => [x.path, x.name])], f.kick_path || '')}</select></span>` : ''}
      <span title="Qué se silencia de la canción (y de las capas) mientras suena el remate">Mientras suena <select class="f-dmode">${opt(DUCK_OPTS, duckMode(f))}</select></span>
    </div>` : ''}`;
  if (kick) {
    $('.f-kpat', el).onchange = e => { f.pattern = e.target.value; f.bars = fill(f); changed(); previewFxItem(f); };
    $('.f-studio', el).onclick = () => openStudio(studioCtx(), { inst: f.inst || 'kick', id: f.pattern || fillType(f).default });
    $('.f-inst', el).onchange = e => {
      const v = e.target.value, t = S.config.fill_types[v];
      Object.assign(f, { inst: v, pattern: t.default, duck_mode: t.duck, name: FILL_TITLE[v] });
      if (f.src === 'synth') f.src = 'song';
      if (f.src === 'sample') {
        f.path = preferredSample(FILL_VOICE[v]) || f.path;
        f.kick_path = v === 'dembow' ? preferredSample('kick') || undefined : undefined;
      }
      f.bars = fill(f); changed(); previewFxItem(f);
    };
    $('.f-ksrc', el).onchange = e => {
      f.src = e.target.value;
      if (f.src === 'sample') {
        f.path = f.path || preferredSample(FILL_VOICE[f.inst || 'kick']) || kicks[0]?.path;
        if (f.inst === 'dembow') f.kick_path = f.kick_path || preferredSample('kick') || undefined;
      }
      changed();
    };
    const kp = $('.f-kpath', el); if (kp) kp.onchange = e => { f.path = e.target.value; rememberSample(FILL_VOICE[f.inst || 'kick'], f.path); changed(); previewFxItem(f); };
    const kk = $('.f-kickpath', el); if (kk) kk.onchange = e => { f.kick_path = e.target.value || undefined; rememberSample('kick', f.kick_path); changed(); previewFxItem(f); };
    $('.f-dmode', el).onchange = e => { f.duck_mode = e.target.value; changed(); };
    $('.f-klen', el).onchange = e => { f.length = clamp(q4(e.target.value) || 2, 0.25, 4); f.bars = f.length; changed(); };
  }
  const num = (sel, fn) => { const e = $(sel, el); if (e) e.addEventListener('change', ev => { fn(+ev.target.value); changed(); }); };
  const keepIn = $('.f-keep', el);
  if (keepIn) keepIn.onchange = e => {
    trimSample(f, +f.offset || 0, +e.target.value || 0);
    changed();
  };
  for (const [sel, k] of [['.f-fin', 'fade_in'], ['.f-fout', 'fade_out']]) {
    $(sel, el).onchange = e => { const v = +e.target.value; if (v > 0) f[k] = v; else delete f[k]; changed(); };
  }
  const offIn = $('.f-off', el);
  if (offIn) offIn.onchange = e => {
    // como arrastrar el borde izquierdo: el final de lo que suena no se mueve
    const v = Math.max(0, +e.target.value || 0), endS = (+f.offset || 0) + (+f.keep || 0);
    trimSample(f, f.keep ? Math.min(v, endS - 0.05) : v, f.keep ? Math.max(0.05, endS - v) : 0);
    changed();
  };
  const fullBtn = $('.f-full', el); if (fullBtn) fullBtn.onclick = () => { trimSample(f, 0, 0); changed(); };
  if (rep) {
    num('.f-bar', v => f.bar = v - 1);
    $('.f-dir', el).onchange = e => { f.direction = e.target.value; f.name = REPEAT_NAME[f.direction]; changed(); };
    $('.f-src', el).onchange = e => {
      f.src = e.target.value;
      if (f.src === 'sample' && !f.path) f.path = S.fxAll[0]?.path;
      if (f.src === 'song' && !f.tid) Object.assign(f, { tid: S.mainTid, bar: 0, stems: { ...ALL } });
      changed();
    };
    const pth = $('.f-path', el); if (pth) pth.onchange = e => { f.path = e.target.value; changed(); };
    const tsel = $('.f-tid', el); if (tsel) tsel.onchange = e => { f.tid = e.target.value; f.bar = 0; changed(); };
    $$('.stem', el).forEach(btn => btn.onclick = () => { f.stems = { ...(f.stems || ALL) }; f.stems[btn.dataset.k] = f.stems[btn.dataset.k] ? 0 : 1; changed(); });
    const us = $('.usesel', el); if (us) us.onclick = () => { if (fragmentFromSel(f)) changed(); };
    markFragment(el, f);
    const uc = $('.usecur', el); if (uc) uc.onclick = () => {
      const g = T(S.srcTid).info.grid, t = player.isPlaying('src') ? player.time() : S.cursor;
      Object.assign(f, { tid: S.srcTid, bar: (t - g.g0) / g.bar }); changed();
      toast(`Golpe desde ${fmtTime(t)}${f.snap !== false ? ' (se ajusta al inicio exacto del sonido)' : ''}`);
    };
    $('.f-hit', el).onchange = e => { f.hit = +e.target.value; changed(); };
    const sn = $('.f-snap', el); if (sn) sn.onchange = e => { f.snap = e.target.checked; changed(); };
  }
  num('.f-at', v => setFxStartBar(f, v));
  num('.f-bars', v => f.bars = v);
  num('.f-gain', v => f.gain_db = v);
  $('.dup', el).onclick = () => { S.proj.fx.splice(i + 1, 0, structuredClone(f)); changed(); };
  $('.del', el).onclick = () => { S.proj.fx.splice(i, 1); S.selected = null; changed(); };
  $('.play', el).onclick = () => previewFxItem(f);
  el.addEventListener('click', e => { if (!e.target.closest('button,input,select')) select('fx', i, { reveal: true }); });
  return el;
}

// ------------------------------------------------------------------ añadir desde la selección
$$('[data-add]').forEach(btn => btn.addEventListener('click', () => {
  const s = srcView.sel; if (!s) return toast('Primero selecciona compases en la onda (arrastra sobre ella)');
  const kind = btn.dataset.add, tid = S.srcTid, other = tid !== S.mainTid;
  const bars = s.b - s.a;
  if (kind === 'layer' || kind === 'acapella') {
    const L = layout();
    const beat = Math.round(L.tm.beatAt(S.tlCursor) / 4) * 4;
    const pos = beatToSec(beat, L.st);
    const b = newBlock(tid, s.a, bars, kind === 'acapella' ? stemsOf(['vocals']) : (other ? stemsOf(['vocals']) : ALL), pos);
    if (other) autoKey(b);
    S.proj.layers.push(b);
    changed(); select('layers', S.proj.layers.length - 1);
    toast(`Capa agregada en el compás ${+absBar(pos).toFixed(2)} (posición del cursor). Arrástrala en la línea de tiempo para moverla.`);
  } else {
    const stems = kind === 'song' ? ALL : stemsOf(['drums', 'bass', 'other']);
    const b = newBlock(tid, s.a, bars, stems, kind === 'song' ? { label: 'Canción' } : {});
    if (other) autoKey(b);
    S.proj[kind].push(b);
    changed(); select(kind, S.proj[kind].length - 1);
  }
}));
function autoKey(b) {
  const k = T(b.tid).info.key, mk = mainInfo().key;
  if (!k || !mk) return;
  let best = [camDist(k.camelot, mk.camelot), 0, 0];
  for (let s = -5; s <= 6; s++) { const d = camDist(camelot((k.pc + s + 12) % 12, k.mode), mk.camelot); if (d < best[0] || (d === best[0] && Math.abs(s) < best[1])) best = [d, Math.abs(s), s]; }
  if (best[2]) { b.semis = best[2]; toast(`Transpuesto ${best[2] > 0 ? '+' : ''}${best[2]} st para que calce con el tono de ${mainInfo().title} (${mk.camelot})`); }
}

$('#song-suggested').onclick = () => { S.proj.song = songBlocks('suggested'); changed(); };
$('#song-full').onclick = () => { S.proj.song = songBlocks('full'); changed(); };
$('#song-sections').onclick = () => { S.proj.song = songBlocks('sections'); changed(); toast('Canción dividida por secciones: elimina, duplica o reordena las partes'); };

// ------------------------------------------------------------------ reproducción
function playSrc(from) {
  const buf = T(S.srcTid)?.buf; if (!buf) return toast('Cargando audio…');
  const s = srcView.sel;
  const loop = S.loop && s ? [srcView.barT(s.a), srcView.barT(s.b)].map(t => Math.max(0, t)) : null;
  player.play(buf, 'src', from ?? S.cursor, loop);
}
async function playBlock(b, owner) {
  try {
    const block = { ...b }; delete block.sec; delete block.at;
    const r = await api.post('/api/snippet', { block, bpm: S.proj.bpm });
    const buf = await player.decode(await r.arrayBuffer());
    player.play(buf, owner, 0, b.kind === 'repeat' ? null : [0, buf.duration]);  // la repetición suena una vez
  } catch (e) { toast(e.message, true); }
}
async function previewFx(kind, path, bars = 2) {
  try {
    const url = kind === 'sample' ? `/api/fx/audio?path=${encodeURIComponent(path)}` : `/api/fx/generated/${kind}?bpm=${S.proj?.bpm || 95}&bars=${bars}`;
    const buf = await player.load(url);
    if (kind === 'sample') S.fxDur[path] = buf.duration;
    player.play(buf, 'fx');
  } catch (e) { toast(e.message, true); }
}
async function previewFxItem(f) {
  if (f.kind !== 'repeat' && f.kind !== 'kickfill' && !f.fade_in && !f.fade_out && !(f.kind === 'sample' && (f.keep || f.offset))) return previewFx(f.kind, f.path, f.bars);
  try {
    const r = await api.post('/api/fx/preview', { fx: f, bpm: S.proj.bpm });
    player.play(await player.decode(await r.arrayBuffer()), 'fx');
  } catch (e) { toast(e.message, true); }
}
$('#play-src').onclick = () => { if (player.isPlaying('src')) { S.cursor = player.time(); player.stop(); } else playSrc(); };
$('#play-prev').onclick = () => {
  if (player.isPlaying('prev')) { S.prevCursor = player.time(); player.stop(); }
  else if (S.prevBuf) player.play(S.prevBuf, 'prev', S.prevCursor);
};
document.addEventListener('player', () => {
  const ps = player.isPlaying('src');
  $('#play-src').innerHTML = ic(ps ? 'pause' : 'play', 16); $('#play-src').classList.toggle('on', ps); $('#play-src').setAttribute('aria-label', ps ? 'Pausa' : 'Reproducir');
  $('#play-prev').innerHTML = player.isPlaying('prev') ? `${ic('pause')} Pausa` : `${ic('play')} Escuchar`;
  $$('.block .play').forEach(btn => { btn.classList.remove('on'); if (!btn.closest('.fx')) btn.innerHTML = ic('play'); });
  if (player.owner?.startsWith('snip:') && player.isPlaying()) {
    const btn = $(`.block[data-key="${player.owner.slice(5)}"] .play`);
    if (btn) { btn.classList.add('on'); btn.innerHTML = ic('stop'); }
  }
});
document.addEventListener('keydown', e => {
  if (!S.proj || e.target.closest('input,select,textarea') || $('dialog[open]:not(.tour)')) return;
  if (e.code === 'Space') { e.preventDefault(); if (player.isPlaying('prev') || (S.prevBuf && !player.isPlaying('src') && document.activeElement?.closest?.('.arrangement'))) $('#play-prev').click(); else $('#play-src').click(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
  else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) { e.preventDefault(); redo(); }
  else if (e.key.toLowerCase() === 'g' && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); markOne(e.shiftKey ? 'second' : 'downbeat'); }
  else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !player.isPlaying('src') && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault(); nudgeCursor((e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 0.001 : 0.01));
  }
  else if ((e.key === 'Delete' || e.key === 'Backspace') && S.selected) { S.proj[S.selected.list].splice(S.selected.index, 1); S.selected = null; changed(); }
});
$('#undo').onclick = undo; $('#redo').onclick = redo;

// ------------------------------------------------------------------ Studio de redobles
function studioCtx() {
  return {
    S, preferredSample, bySound, VOICE_RX, remember: rememberSample,
    onTypes: ft => { S.config.fill_types = ft; if (S.proj) renderAll(); },
    addFill: (inst, id, bars) => addFxNow(defaultFill(inst, { pattern: id, bars })),   // agrega el redoble en el cursor
  };
}
$('#open-studio').onclick = async () => {
  if (!S.config) return;
  if (!S.fxAll.length) S.fxAll = await api.get('/api/fx').catch(() => []);
  openStudio(studioCtx());
};

// ------------------------------------------------------------------ snap (cuantización)
// Un solo ajuste para todo: mover, estirar y seleccionar. Mantener Alt = libre mientras tanto.
function renderSnap() {
  $$('.snap-sel').forEach(sel => {
    if (!sel.options.length) sel.innerHTML = SNAPS.map(([id, , name]) => `<option value="${id}">${name}</option>`).join('');
    sel.value = snap.id;
  });
}
$$('.snap-sel').forEach(sel => sel.onchange = e => {
  snap.id = e.target.value; store.set('snap', snap.id); renderSnap();
  if (S.proj) renderAll();   // los campos numéricos cambian de paso
  toast(snap.id === 'free' ? 'Snap libre: se mueve y estira sin ajustarse a la grilla' : `Snap: ${SNAPS.find(x => x[0] === snap.id)[2].toLowerCase()} · mantén Alt para mover libre`);
});
const trackAlt = e => { snap.alt = !!e.altKey; };
['keydown', 'keyup', 'mousedown', 'mousemove'].forEach(ev => addEventListener(ev, trackAlt, true));
addEventListener('keyup', e => { if (e.key === 'Alt') e.preventDefault(); });   // que Alt no abra el menú del navegador
addEventListener('blur', () => { snap.alt = false; });
renderSnap();
// displays del deck: tiempo (con décimas) y compás.beat de la canción que se está viendo
let deckLast = '';
function updateDeck(t) {
  const g = T(S.srcTid)?.info.grid; if (!g) return;
  const m = Math.floor(t / 60), sec = t - m * 60;
  const time = `${m}:${sec.toFixed(1).padStart(4, '0')}`;
  const rel = t - g.g0, bar = Math.floor(rel / g.bar), beat = Math.floor((rel - bar * g.bar) / g.beat) + 1;
  const key = time + '|' + bar + '.' + beat;
  if (key === deckLast) return;
  deckLast = key;
  $('#t-time').textContent = time;
  $('#t-bar').textContent = `${bar + 1}.${beat}`;
}
(function tick() {
  if (S.proj) {
    const ts = player.isPlaying('src') ? player.time() : null;
    srcView.playhead = ts ?? S.cursor; if (ts != null) srcView.follow(ts); srcView.draw();
    updateDeck(ts ?? S.cursor);
    const tp = player.isPlaying('prev') ? player.time() : null;
    timeline.playhead = tp ?? (S.prev ? S.prevCursor : null); timeline.cursor = S.tlCursor + (S.lastPre || 0);
    if (tp != null) timeline.follow(tp);
    timeline.draw();
  }
  requestAnimationFrame(tick);
})();
$('#zoom').oninput = e => srcView.setPps(+e.target.value);

// ------------------------------------------------------------------ tempo / master
$('#proj-bpm').onchange = e => { S.proj.bpm = +e.target.value; changed(); };
$('#bpm-reset').onclick = () => { S.proj.bpm = +mainInfo().grid.bpm.toFixed(3); changed(); };
$('#normalize').onchange = e => { S.proj.master = { ...(S.proj.master || {}), normalize: e.target.checked }; changed(); };
$('#lufs').onchange = e => { S.proj.master = { ...(S.proj.master || {}), lufs: +e.target.value }; changed(); };

// ------------------------------------------------------------------ vista previa / exportar
// Generar la vista previa. A mano: suena desde el comienzo. Automática (casilla): se genera sola un
// momento después del último cambio; si ya estaba sonando, sigue desde el mismo punto, y si no, no suena.
const R = { busy: false, again: false, timer: null };
async function renderPreview(auto = false) {
  if (R.busy) { R.again = true; return; }       // hay una generando: al terminar se hace otra con lo último
  R.busy = true; R.again = false;
  const btn = $('#render'); btn.disabled = true; btn.textContent = 'Generando…';
  const slow = setTimeout(() => { btn.textContent = 'Estirando tempo / tono…'; }, 2500);
  const sent = JSON.stringify(S.proj);
  try {
    const res = await api.postJSON('/api/render', S.proj);
    const buf = await player.load(`/api/preview.wav?t=${Date.now()}`);
    const wasPlaying = player.isPlaying('prev'), at = wasPlaying ? player.time() : S.prevCursor;
    res.peaks = Uint8Array.from(res.peaks.mix);
    S.prevBuf = buf; S.prev = res;
    S.stale = JSON.stringify(S.proj) !== sent;   // si cambiaste algo mientras se generaba, sigue desactualizada
    $('#play-prev').disabled = false;
    if (!auto) { S.prevCursor = 0; player.play(S.prevBuf, 'prev', 0); }
    else {
      S.prevCursor = Math.min(at || 0, Math.max(0, buf.duration - 0.05));
      if (wasPlaying) player.play(S.prevBuf, 'prev', S.prevCursor);
    }
    renderAll();
  } catch (e) { toast(e.message, true); }
  clearTimeout(slow); btn.disabled = false; btn.textContent = 'Generar vista previa';
  R.busy = false;
  if (R.again || (autoPrev() && S.stale)) scheduleAuto(300);
}
const autoPrev = () => $('#auto-prev').checked;
function scheduleAuto(ms = 1000) {
  clearTimeout(R.timer);
  if (autoPrev() && S.proj) R.timer = setTimeout(() => renderPreview(true), ms);
}
$('#render').onclick = () => { clearTimeout(R.timer); renderPreview(false); };
$('#auto-prev').checked = store.get('autoPrev', false);
$('#auto-prev').onchange = e => {
  store.set('autoPrev', e.target.checked);
  if (e.target.checked && S.proj && (S.stale || !S.prev)) scheduleAuto(200);
  else clearTimeout(R.timer);
  renderAll();
};

function savePrefs() { store.set('prefs', { format: $('#ex-format').value, outdir: $('#ex-dir').value, suffix: $('#ex-suffix').value, xml: $('#ex-xml').checked }); }
['#ex-format', '#ex-dir', '#ex-suffix', '#ex-xml'].forEach(s => $(s).addEventListener('change', savePrefs));
// elegir la carpeta con la ventana del sistema (la abre el servidor, que corre en esta misma PC)
$('#ex-pick').onclick = async e => {
  e.preventDefault();
  const btn = $('#ex-pick'); btn.disabled = true;
  try {
    const r = await api.postJSON('/api/pick-folder', { initial: $('#ex-dir').value });
    if (r.path) { $('#ex-dir').value = r.path; savePrefs(); toast(`Se exporta en ${r.path}`); }
  } catch (err) { toast(err.message, true); }
  finally { btn.disabled = false; }
};
// Si en la carpeta ya hay archivos con el mismo nombre, pregunta qué hacer: 'replace', 'rename' o null (cancelar)
async function askExisting(body) {
  const { existing } = await api.postJSON('/api/export/exists', body);
  if (!existing.length) return 'rename';
  const one = existing.length === 1, e = existing[0];
  return askChoice(one ? 'Ya existe un archivo con ese nombre' : `${existing.length} archivos ya existen`,
    one ? `En la carpeta ya está «${e.name}».` : `En la carpeta ya están ${existing.slice(0, 3).map(x => `«${x.name}»`).join(', ')}${existing.length > 3 ? ' y otros' : ''}.`, [
      ['replace', one ? 'Reemplazarlo' : 'Reemplazarlos', one ? 'El archivo anterior se borra y queda el nuevo.' : 'Los archivos anteriores se borran y quedan los nuevos.'],
      ['rename', one ? `Guardar como «${e.alt}»` : 'Guardar con otro nombre', one ? 'Se mantienen los dos archivos.' : `Se mantienen los anteriores y los nuevos se guardan como «${e.alt}».`],
    ]);
}
$('#export').onclick = async () => {
  const btn = $('#export'); btn.disabled = true;
  try {
    const opts = { format: $('#ex-format').value, outdir: $('#ex-dir').value, suffix: $('#ex-suffix').value };
    const on_exists = await askExisting({ tid: S.mainTid, ...opts });
    if (!on_exists) return;
    btn.textContent = 'Exportando…';
    const res = await api.postJSON('/api/export', { project: S.proj, ...opts, xml: $('#ex-xml').checked, on_exists });
    const box = $('#ex-result'); box.classList.remove('hidden');
    box.innerHTML = `✔ Guardado (${fmtTime(res.duration)}): <code></code> <button class="btn ghost small" id="reveal">Mostrar en carpeta</button>` + (res.xml ? `<br>rekordbox XML: <code class="x"></code>` : '');
    $('code', box).textContent = res.path;
    if (res.xml) $('code.x', box).textContent = res.xml;
    $('#reveal').onclick = () => api.post('/api/reveal', { path: res.path }).catch(e => toast(e.message, true));
    toast('Exportado ✔');
  } catch (e) { toast(e.message, true); }
  finally { btn.disabled = false; btn.innerHTML = `${ic('download')} Exportar`; }
};

// ------------------------------------------------------------------ plantillas
async function loadTemplates(selectId) {
  S.templates = await api.get('/api/templates');
  for (const id of ['#tpl-select', '#b-tpl']) {
    const sel = $(id), cur = selectId || sel.value || S.config.default_template;
    sel.innerHTML = S.templates.map(t => `<option value="${esc(t.id)}">${t.builtin ? '' : 'Mía · '}${esc(t.name)}</option>`).join('');
    sel.value = S.templates.some(t => t.id === cur) ? cur : S.config.default_template;
  }
  updateTplDel();
}
function updateTplDel() { const t = S.templates.find(t => t.id === $('#tpl-select').value); $('#tpl-del').classList.toggle('hidden', !t || t.builtin); }
$('#tpl-select').onchange = updateTplDel;
$('#tpl-apply').onclick = async () => {
  try {
    const p = await api.postJSON(`/api/track/${S.mainTid}/template`, { template: $('#tpl-select').value });
    p.master = S.proj.master; p.bpm = S.proj.bpm;
    S.proj = p; S.selected = null; changed();
    toast('Plantilla aplicada (Ctrl+Z para deshacer)');
  } catch (e) { toast(e.message, true); }
};
$('#tpl-save').onclick = async () => {
  const name = prompt('Nombre de la plantilla:', 'Mi intro');
  if (!name) return;
  try {
    const r = await api.postJSON('/api/templates', { name, tid: S.mainTid, project: S.proj });
    await loadTemplates(r.id);
    toast(`Plantilla «${r.name}» guardada. Úsala en otras canciones o en el procesamiento en lote.`);
  } catch (e) { toast(e.message, true); }
};
$('#tpl-del').onclick = async () => {
  const id = $('#tpl-select').value, t = S.templates.find(t => t.id === id);
  if (!t || !confirm(`¿Borrar la plantilla «${t.name}»?`)) return;
  await api.del(`/api/templates/${encodeURIComponent(id)}`); await loadTemplates(S.config.default_template);
};

// ------------------------------------------------------------------ ventana: agregar efecto
$$('dialog [data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());

function hookBeat() {  // beat de salida donde suena el coro de la canción principal (si está en el arreglo)
  const h = mainInfo().suggest.hook;
  for (const { b, role, start } of placeBlocks(S.proj)) {
    if (role === 'song' && b.tid === S.mainTid && h.start >= b.start && h.start < b.start + b.bars) return start + (h.start - b.start) * 4;
  }
  return null;
}
// lo nuevo va donde está el cursor de la línea de tiempo (o al inicio); después se mueve a mano
function addFxNow(f) {
  const L = layout(), beat = snapBeats(L.tm.beatAt(S.tlCursor));
  const nf = { gain_db: 0, bars: 1, ...f, align: fxAlign(f) };
  S.proj.fx.push(setFxStartBar(nf, beat / 4 + 1));
  $('#fx-dlg').close();
  changed(); select('fx', S.proj.fx.length - 1, { reveal: true });
  toast(`«${fxLabel(nf)}» agregado en el compás ${+fxSpanBars(S.proj.fx.length - 1)[0].toFixed(2)}`);
}
function fxOptRow(title, desc, onPlay, onAdd, extra = null) {
  const d = document.createElement('div'); d.className = 'fxopt';
  d.innerHTML = `<button class="icon play" title="Escuchar" aria-label="Escuchar">${ic('play')}</button><div class="t"><b></b><small></small></div><span class="ex"></span><button class="btn small add">Agregar</button>`;
  $('b', d).textContent = title; $('small', d).textContent = desc;
  $('.play', d).onclick = onPlay; $('.add', d).onclick = onAdd;
  if (extra) $('.ex', d).append(extra);
  return d;
}
const GEN_DESC = { riser: 'Ruido que sube y termina en el punto elegido.', downlifter: 'Ruido que baja después del punto elegido.',
  impact: 'Golpe grave con ruido, para marcar una entrada.', subdrop: 'Grave que cae, para un drop.' };
function buildFxLists() {
  const note = document.createElement('p');
  note.className = 'muted small';
  note.innerHTML = 'Las repeticiones que se frenan o aceleran ahora son bloques de la intro: <a href="#" id="go-rep">agregar una a la intro</a>.';
  $('#fx-trans').replaceChildren(...Object.keys(S.config.fill_types).map(k =>
    fxOptRow(FILL_TITLE[k], FILL_DESC[k], () => previewFxItem(defaultFill(k)), () => addFxNow(defaultFill(k)))));
  $('#fx-gen').replaceChildren(...Object.entries(S.config.generated_fx).map(([k, v]) => {
    const bars = k === 'riser' || k === 'downlifter' ? 2 : 1;
    return fxOptRow(v.name, GEN_DESC[k] || '', () => previewFx(k, null, bars), () => addFxNow({ kind: k, name: v.name, bars }));
  }), note);
  $('#go-rep').onclick = e => { e.preventDefault(); $('#fx-dlg').close(); openWizard('block', 'intro', { btype: 'slow' }); };
}
// mode 'fill': solo los remates (desde Capas); 'fx': risers, impactos y el pack (desde Efectos)
function openFxDialog(mode = 'fx') {
  if (!S.proj) return;
  buildFxLists();
  $('#fx-title').textContent = mode === 'fill' ? 'Agregar remate' : 'Agregar efecto';
  $('#fx-tabs').classList.toggle('hidden', mode === 'fill');
  $('#fx-tabs [data-tab=trans]').classList.toggle('hidden', mode !== 'fill');
  const tab = mode === 'fill' ? 'trans' : ($('#fx-tabs .tab-btn.on')?.dataset.tab === 'pack' ? 'pack' : 'gen');
  $$('#fx-dlg .tab-btn').forEach(x => x.classList.toggle('on', x.dataset.tab === tab));
  $$('#fx-dlg .tabpane').forEach(p => p.classList.toggle('hidden', p.dataset.pane !== tab));
  if (!S.fxLoaded) { S.fxLoaded = true; searchFx(); }
  $('#fx-dlg').showModal();
}
$$('#fx-dlg .tab-btn').forEach(b => b.onclick = () => {
  $$('#fx-dlg .tab-btn').forEach(x => x.classList.toggle('on', x === b));
  $$('#fx-dlg .tabpane').forEach(p => p.classList.toggle('hidden', p.dataset.pane !== b.dataset.tab));
  if (b.dataset.tab === 'pack') $('#fx-q').focus();
});
$('#add-fx').onclick = () => openFxDialog('fx');
$('#add-fill').onclick = () => openFxDialog('fill');
let fxTimer;
async function searchFx() {
  const list = await api.get('/api/fx?q=' + encodeURIComponent($('#fx-q').value.trim())).catch(() => []);
  const box = $('#fx-list');
  if (!list.length) { box.innerHTML = `<div class="muted small">No hay efectos${S.config.fx_dirs.length ? '' : ' (no encontré una carpeta de efectos junto a la app)'}.</div>`; return; }
  box.replaceChildren(...list.map(f => {
    const rep = document.createElement('button');
    rep.className = 'btn ghost small rep'; rep.innerHTML = `${ic('repeat', 12)} Intro`; rep.title = 'Usar este sonido en una repetición que se frena al comienzo de la intro';
    rep.onclick = () => {
      S.proj.intro.unshift(newRepeatBlock('slow', 'intro', { src: 'sample', path: f.path }));
      $('#fx-dlg').close(); changed(); select('intro', 0);
      toast(`Repetición con «${f.name}» agregada al comienzo de la intro`);
    };
    const row = fxOptRow(f.name, f.folder, () => previewFx('sample', f.path), async () => {
      if (!S.fxDur[f.path]) { try { const b = await player.load(`/api/fx/audio?path=${encodeURIComponent(f.path)}`); S.fxDur[f.path] = b.duration; } catch { } }
      addFxNow({ kind: 'sample', path: f.path, name: f.name, align: 'start' });
    }, rep);
    const add = $('.add', row); add.textContent = '+ Agregar'; add.title = 'Agregar en el momento elegido abajo';
    row.title = `${f.name} · ${f.folder}`;
    return row;
  }));
}
$('#fx-q').addEventListener('input', () => { clearTimeout(fxTimer); fxTimer = setTimeout(searchFx, 200); });

// ------------------------------------------------------------------ asistente: agregar capa o bloque
const WZ = {};
const STEM_OPTS = [['V', 'Solo voz', ['vocals']], ['DBO', 'Instrumental', ['drums', 'bass', 'other']], ['D', 'Batería', ['drums']],
  ['DB', 'Batería y bajo', ['drums', 'bass']], ['ALL', 'Todo', ['vocals', 'drums', 'bass', 'other']]];
const WZ_TITLE = { layer: 'Agregar capa', intro: 'Agregar bloque a la intro', song: 'Agregar parte de la canción', outro: 'Agregar bloque a la outro' };
const WZ_DESC = {
  layer: 'Una capa suena encima del arreglo, por ejemplo la acapella del coro sobre la batería o la voz de otra canción.',
  intro: 'Un bloque es un trozo de una canción que se repite. Lo típico en una intro es batería sola y después ir sumando bajo y melodía.',
  song: 'Agrega la canción completa o una parte, por ejemplo el coro, para repetirlo o cambiar el orden.',
  outro: 'La outro sirve para mezclar saliendo. Lo típico es quitar la voz y terminar con batería sola.',
};
function wizParts(tid) {
  const i = T(tid).info, sg = i.suggest, g = i.grid, out = [];
  if (WZ.kind === 'block' && WZ.sec === 'song') out.push({ id: 'full', label: 'Canción completa', name: 'Canción', start: sg.song_start, bars: g.n_bars - sg.song_start });
  out.push({ id: 'hook', label: 'Coro sugerido', name: 'Coro', start: sg.hook.start, bars: sg.hook.bars });
  if (WZ.kind === 'block' && WZ.sec !== 'song') {
    const lp = WZ.sec === 'outro' ? sg.outro_loop : sg.intro_loop;
    out.push({ id: 'loop', label: WZ.sec === 'outro' ? 'Loop sugerido para outro' : 'Loop sugerido para intro', name: 'Loop', start: lp.start, bars: lp.bars });
  }
  i.sections.forEach((s, k) => out.push({ id: 's' + k, label: `${s.label} · c.${s.start + 1}–${s.end}`, name: s.label, start: s.start, bars: s.end - s.start }));
  if (srcView.sel && S.srcTid === tid && Number.isFinite(srcView.sel.a) && Number.isFinite(srcView.sel.b)) out.push({ id: 'sel', label: `Mi selección · c.${fmtB(srcView.sel.a + 1)}–${fmtB(srcView.sel.b + 1)}`, name: 'Selección', start: srcView.sel.a, bars: srcView.sel.b - srcView.sel.a });
  return out;
}
function bestShift(tid) {  // transposición más cercana a un tono compatible con la canción principal
  const k = T(tid).info.key, mk = mainInfo().key;
  if (!k || !mk) return { semis: 0, key: mk };
  let best = [camDist(k.camelot, mk.camelot), 0, 0];
  for (let s = -5; s <= 6; s++) { const d = camDist(camelot((k.pc + s + 12) % 12, k.mode), mk.camelot); if (d < best[0] || (d === best[0] && Math.abs(s) < best[1])) best = [d, Math.abs(s), s]; }
  return { semis: best[2], key: mk };
}
function openWizard(kind, sec = null, preset = {}) {
  if (!S.proj) return;
  Object.assign(WZ, { kind, sec, tid: preset.tid || (kind === 'layer' && S.srcTid ? S.srcTid : S.mainTid), adjust: true, reps: 1, pos: 'end', search: false,
    space: kind === 'layer' ? 'reverb_echo' : 'none', amt: 0.5, btype: preset.btype || 'audio', rbars: 2 });
  if (WZ.btype !== 'audio') WZ.pos = sec === 'outro' ? 'end' : 'start';
  const parts = wizParts(WZ.tid);
  WZ.partId = kind === 'block' ? (sec === 'song' ? 'full' : 'loop') : (parts.some(p => p.id === 'sel') ? 'sel' : 'hook');
  WZ.stems = kind === 'layer' ? 'V' : sec === 'song' ? 'ALL' : 'D';
  if (kind === 'layer') {  // dónde: el cursor si lo hay; si no, la intro desde el compás 9 (estilo Hype) o la canción
    const L = layout(), introBars = S.proj.intro.reduce((a, b) => a + b.bars * b.repeat, 0);
    if (S.tlCursor > 0.01) { const p = beatToSec(Math.round(L.tm.beatAt(S.tlCursor) / 4) * 4, L.st); WZ.wsec = p.sec; WZ.wat = Math.max(0, p.at); }
    else if (introBars) { WZ.wsec = 'intro'; WZ.wat = introBars >= 16 ? 8 : 0; }
    else { WZ.wsec = 'song'; WZ.wat = 0; }
  }
  renderWizard();
  if (!$('#wiz').open) $('#wiz').showModal();
}
function chip(attr, val, label, on) { return `<button class="opt ${on ? 'on' : ''}" data-${attr}="${esc(val)}">${esc(label)}</button>`; }
function wizTypeRow() {  // intro / outro: trozo de canción o repetición
  if (WZ.kind !== 'block' || WZ.sec === 'song') return '';
  return `<div class="wrow wtype"><span class="wlabel">Tipo</span>${chip('btype', 'audio', 'Trozo de una canción', WZ.btype === 'audio')}
    ${chip('btype', 'slow', 'Repetición que se frena', WZ.btype === 'slow')}${chip('btype', 'fast', 'Repetición que acelera', WZ.btype === 'fast')}</div>`;
}
function bindWizType(dlg) {
  $$('[data-btype]', dlg).forEach(b => b.onclick = () => {
    WZ.btype = b.dataset.btype;
    WZ.pos = WZ.btype === 'audio' ? 'end' : (WZ.sec === 'outro' ? 'end' : 'start');
    renderWizard();
  });
}
function renderRepeatWizard(dlg, key) {
  dlg.innerHTML = `
    <div class="dlg-head"><h2>${WZ_TITLE[key]}</h2><button class="icon" data-close aria-label="Cerrar">${ic('close', 16)}</button></div>
    <p class="muted small">Un golpe corto se repite y ${WZ.btype === 'slow' ? 'se frena' : 'acelera'} hasta caer justo en el bloque siguiente. ${WZ.sec === 'outro' ? 'Sirve para cerrar.' : 'Es una buena forma de empezar la intro.'}</p>
    ${wizTypeRow()}
    <div class="wstep"><span class="wnum">1</span><div class="wbody"><div class="wlabel">De qué canción sale el golpe</div>
      <div class="wrow">${Object.keys(S.tracks).map(t => chip('tid', t, shortTitle(t) + (t === S.mainTid ? ' · principal' : ''), t === WZ.tid)).join('')}</div>
    </div></div>
    <div class="wstep"><span class="wnum">2</span><div class="wbody"><div class="wlabel">Largo y posición</div>
      <div class="wrow"><span>Largo <input type="number" id="wz-rbars" min="1" max="16" value="${WZ.rbars}"> compases</span>
        ${chip('pos', 'start', 'Al principio de la sección', WZ.pos === 'start')}${chip('pos', 'end', 'Al final', WZ.pos === 'end')}</div>
    </div></div>
    <p class="muted small">Por defecto repite el primer golpe de lo que viene ${WZ.sec === 'outro' ? 'antes' : 'después'}. En su tarjeta puedes elegir otro golpe, uno de tu pack o hacerlo más corto.</p>
    <div class="dlg-foot"><button class="btn ghost" data-close>Cancelar</button><span class="grow"></span>
      <button class="btn ghost" id="wz-play">${ic('play')} Escuchar</button><button class="btn primary" id="wz-add">Agregar</button></div>`;
  $$('[data-close]', dlg).forEach(b => b.onclick = () => dlg.close());
  bindWizType(dlg);
  $$('[data-tid]', dlg).forEach(b => b.onclick = () => { WZ.tid = b.dataset.tid; renderWizard(); });
  $$('[data-pos]', dlg).forEach(b => b.onclick = () => { WZ.pos = b.dataset.pos; renderWizard(); });
  $('#wz-rbars').onchange = e => { WZ.rbars = clamp(Math.round(+e.target.value) || 2, 1, 16); };
  $('#wz-play').onclick = () => playBlock(wizBlock(), 'wiz');
  $('#wz-add').onclick = wizAdd;
}
function renderWizard() {
  const dlg = $('#wiz'), key = WZ.kind === 'layer' ? 'layer' : WZ.sec;
  if (WZ.kind === 'block' && WZ.btype && WZ.btype !== 'audio') return renderRepeatWizard(dlg, key);
  const parts = wizParts(WZ.tid);
  if (!parts.some(p => p.id === WZ.partId)) WZ.partId = parts[0].id;
  const part = parts.find(p => p.id === WZ.partId);
  const ti = T(WZ.tid).info, pb = S.proj.bpm, used = ROLES.filter(r => S.proj[r].length);
  const info = [];
  if (Math.abs(ti.grid.bpm - pb) > 0.05) info.push(`Se ajusta de ${ti.grid.bpm.toFixed(1)} a ${pb.toFixed(1)} BPM.`);
  let keyRow = '';
  if (WZ.tid !== S.mainTid) {
    const s = bestShift(WZ.tid);
    keyRow = s.semis
      ? `<label class="check"><input type="checkbox" id="wz-adjust" ${WZ.adjust ? 'checked' : ''}> Ajustar el tono (${s.semis > 0 ? '+' : ''}${s.semis} semitonos para calzar con ${esc(s.key.name)} · ${esc(s.key.camelot)})</label>`
      : '<span class="muted small">El tono ya es compatible con la canción principal.</span>';
  }
  dlg.innerHTML = `
    <div class="dlg-head"><h2>${WZ_TITLE[key]}</h2><button class="icon" data-close aria-label="Cerrar">${ic('close', 16)}</button></div>
    <p class="muted small">${WZ_DESC[key]}</p>
    ${wizTypeRow()}
    <div class="wstep"><span class="wnum">1</span><div class="wbody"><div class="wlabel">Canción</div>
      <div class="wrow">${Object.keys(S.tracks).map(t => chip('tid', t, shortTitle(t) + (t === S.mainTid ? ' · principal' : ''), t === WZ.tid)).join('')}
        <button class="opt ghost" data-search>Buscar otra canción…</button></div>
      <div class="wsearch ${WZ.search ? '' : 'hidden'}"><input id="wz-q" placeholder="Nombre de la canción o carpeta" spellcheck="false"><div class="wresults" id="wz-res"></div></div>
    </div></div>
    <div class="wstep"><span class="wnum">2</span><div class="wbody"><div class="wlabel">Parte</div>
      <div class="wrow">${parts.map(p => chip('part', p.id, p.label, p.id === WZ.partId)).join('')}</div>
    </div></div>
    <div class="wstep"><span class="wnum">3</span><div class="wbody"><div class="wlabel">Qué suena</div>
      <div class="wrow">${STEM_OPTS.map(([id, l]) => chip('stems', id, l, id === WZ.stems)).join('')}
        <button class="btn ghost small" id="wz-play">${ic('play')} Escuchar</button></div>
    </div></div>
    <div class="wstep"><span class="wnum">4</span><div class="wbody"><div class="wlabel">${WZ.kind === 'layer' ? 'Dónde y cuánto' : 'Cuánto y dónde'}</div>
      <div class="wrow">
        <span>Repetir <input type="number" id="wz-reps" min="1" max="64" value="${WZ.reps}"> ${WZ.reps === 1 ? 'vez' : 'veces'} = ${part.bars * WZ.reps} compases</span>
        ${WZ.kind === 'layer'
          ? `<span>· suena desde el compás <input type="number" id="wz-at" step="1" value="${absBar({ sec: WZ.wsec, at: WZ.wat })}" title="${ABS_TIP}"></span>
             ${hookBeat() != null ? '<button class="opt" id="wz-onhook">Sobre el coro de la canción</button>' : ''}`
          : `${chip('pos', 'end', 'Al final de la sección', WZ.pos === 'end')}${chip('pos', 'start', 'Al principio', WZ.pos === 'start')}`}
      </div>
      ${WZ.kind === 'layer' ? `<div class="wrow"><span class="wlabel" title="Reverb y eco dan ambiente a la voz, como en las intros Hype">Espacio</span>
        ${SPACES.map(([id, l]) => chip('space', id, l, id === WZ.space)).join('')}
        ${WZ.space !== 'none' ? '<span class="gsep"></span>' + AMOUNTS.map(([v, l]) => chip('amt', v, l, v === WZ.amt)).join('') : ''}
      </div>` : ''}
    </div></div>
    <div class="winfo">${info.join(' ')} ${keyRow}</div>
    <div class="dlg-foot"><button class="btn ghost" data-close>Cancelar</button><span class="grow"></span><button class="btn primary" id="wz-add">Agregar</button></div>`;
  $$('[data-close]', dlg).forEach(b => b.onclick = () => dlg.close());
  $$('[data-tid]', dlg).forEach(b => b.onclick = () => { WZ.tid = b.dataset.tid; renderWizard(); });
  $$('[data-part]', dlg).forEach(b => b.onclick = () => { WZ.partId = b.dataset.part; renderWizard(); });
  $$('[data-stems]', dlg).forEach(b => b.onclick = () => { WZ.stems = b.dataset.stems; renderWizard(); });
  $$('[data-pos]', dlg).forEach(b => b.onclick = () => { WZ.pos = b.dataset.pos; renderWizard(); });
  bindWizType(dlg);
  $$('[data-space]', dlg).forEach(b => b.onclick = () => { WZ.space = b.dataset.space; renderWizard(); });
  $$('[data-amt]', dlg).forEach(b => b.onclick = () => { WZ.amt = +b.dataset.amt; renderWizard(); });
  $('[data-search]', dlg).onclick = () => { WZ.search = !WZ.search; renderWizard(); if (WZ.search) $('#wz-q').focus(); };
  $('#wz-reps').onchange = e => { WZ.reps = clamp(Math.round(+e.target.value) || 1, 1, 64); renderWizard(); };
  const adj = $('#wz-adjust'); if (adj) adj.onchange = e => { WZ.adjust = e.target.checked; };
  const wa = $('#wz-at'); if (wa) wa.onchange = e => { const p = setAbsBar({}, +e.target.value || 1); WZ.wsec = p.sec; WZ.wat = p.at; };
  const oh = $('#wz-onhook'); if (oh) oh.onclick = () => { const p = beatToSec(hookBeat(), sectionStarts(S.proj)); WZ.wsec = p.sec; WZ.wat = p.at; renderWizard(); };
  $('#wz-play').onclick = () => playBlock(wizBlock(), 'wiz');
  $('#wz-add').onclick = wizAdd;
  let t;
  $('#wz-q').oninput = () => {
    clearTimeout(t);
    t = setTimeout(async () => {
      const q = $('#wz-q').value.trim(), box = $('#wz-res');
      const res = q.length < 2 ? [] : await api.get('/api/library?q=' + encodeURIComponent(q)).catch(() => []);
      box.replaceChildren(...res.slice(0, 30).map(r => {
        const d = document.createElement('div'); d.className = 'brow';
        d.innerHTML = '<span class="n"></span><small></small>';
        $('.n', d).textContent = r.name; $('small', d).textContent = r.folder;
        d.onclick = async () => {
          dlg.close();
          const keep = { kind: WZ.kind, sec: WZ.sec };
          await openPath(r.path, r.name, 'add');
          if (S.lastAddedTid) openWizard(keep.kind, keep.sec, { tid: S.lastAddedTid });
        };
        return d;
      }));
    }, 200);
  };
}
function wizBlock() {
  if (WZ.kind === 'block' && WZ.btype && WZ.btype !== 'audio') {
    const r = newRepeatBlock(WZ.btype, WZ.sec, { bars: WZ.rbars });
    if (WZ.tid !== r.tid) Object.assign(r, { tid: WZ.tid, bar: T(WZ.tid).info.suggest.intro_loop.start, stems: stemsOf(['drums']) });
    return r;
  }
  const part = wizParts(WZ.tid).find(p => p.id === WZ.partId);
  const stems = stemsOf(STEM_OPTS.find(s => s[0] === WZ.stems)[2]);
  const extra = { repeat: WZ.reps, space: WZ.space, space_amt: WZ.amt };
  if (WZ.adjust && WZ.tid !== S.mainTid) extra.semis = bestShift(WZ.tid).semis;
  if (WZ.kind === 'block' && WZ.sec === 'song') extra.label = part.name;
  return newBlock(WZ.tid, part.start, part.bars, stems, extra);
}
function wizAdd() {
  const b = wizBlock();
  let list, idx;
  if (WZ.kind === 'layer') { Object.assign(b, { sec: WZ.wsec, at: WZ.wat }); list = 'layers'; S.proj.layers.push(b); idx = S.proj.layers.length - 1; }
  else { list = WZ.sec; if (WZ.pos === 'start') { S.proj[list].unshift(b); idx = 0; } else { S.proj[list].push(b); idx = S.proj[list].length - 1; } }
  $('#wiz').close();
  if (player.isPlaying('wiz')) player.stop();
  changed(); select(list, idx, { reveal: true });
  toast(WZ.kind === 'layer' ? `Capa agregada en el compás ${+absBar(b).toFixed(2)}. Puedes moverla en la línea de tiempo.` : `Bloque agregado a ${ROLE_NAME[list]}`);
}
$$('[data-addblk]').forEach(b => b.onclick = () => openWizard('block', b.dataset.addblk));
$('#add-layer').onclick = () => openWizard('layer');

// ------------------------------------------------------------------ ayuda en secciones vacías
const HINT = {
  intro: ['La intro suena antes de la canción y sirve para mezclar entrando. Elige una plantilla arriba o agrega un bloque, por ejemplo una repetición que se frena para empezar.', '+ Agregar bloque', () => openWizard('block', 'intro')],
  song: ['Aquí va la canción. Agrégala completa o por partes.', '+ Agregar la canción', () => openWizard('block', 'song')],
  outro: ['La outro es opcional y sirve para mezclar saliendo con un final largo de batería o instrumental.', '+ Agregar bloque', () => openWizard('block', 'outro')],
  layers: ['Las capas suenan encima del arreglo: la acapella del coro sobre la batería, la voz de otra canción (mashup) o un remate de batería antes del coro.', '+ Agregar capa', () => openWizard('layer'), '+ Agregar remate', () => openFxDialog('fill')],
  fx: ['Agrega un riser antes del drop, un impacto o sonidos de tu pack.', '+ Agregar efecto', () => openFxDialog('fx')],
};
function emptyHint(list) {
  const [txt, btn, fn, btn2, fn2] = HINT[list], d = document.createElement('div');
  d.className = 'empty-hint';
  d.innerHTML = `<p></p><div class="songtools"><button class="btn small"></button>${btn2 ? '<button class="btn small b2"></button>' : ''}</div>`;
  $('p', d).textContent = txt; $('button', d).textContent = btn; $('button', d).onclick = fn;
  if (btn2) { $('.b2', d).textContent = btn2; $('.b2', d).onclick = fn2; }
  return d;
}

// ------------------------------------------------------------------ guía de la primera vez
const TOUR = [
  { t: 'La canción separada', el: '#wave-src', d: 'Arriba ves la canción dividida en voz, batería, bajo y otros, con la grilla de compases. Puedes escucharla y seleccionar partes arrastrando sobre la onda.' },
  { t: 'Tu versión', el: '.arrangement', d: 'Abajo se arma el resultado, que ya trae una intro hecha con una plantilla. Usa los botones + de cada sección para agregar bloques, capas o efectos. En la línea de tiempo puedes arrastrar los bloques, y con doble clic acortarlos o alargarlos.' },
  { t: 'Escucha y exporta', el: '#render', d: 'Genera la vista previa para escuchar el resultado y después exporta. El archivo se guarda con sus tags, la carátula y un XML para importarlo en rekordbox.' },
];
function showTour(i = 0) {
  const s = TOUR[i], dlg = $('#tour');
  $$('.tour-hl').forEach(e => e.classList.remove('tour-hl'));
  const el = $(s.el);
  if (el) { el.classList.add('tour-hl'); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  dlg.innerHTML = `<div class="tour-step">Paso ${i + 1} de ${TOUR.length}</div><h3></h3><p></p>
    <div class="dlg-foot"><button class="btn ghost small" data-t="skip">Cerrar guía</button><span class="grow"></span>
    ${i ? '<button class="btn small" data-t="back">Atrás</button>' : ''}<button class="btn primary small" data-t="next">${i === TOUR.length - 1 ? 'Listo' : 'Siguiente'}</button></div>`;
  $('h3', dlg).textContent = s.t; $('p', dlg).textContent = s.d;
  $('[data-t=skip]', dlg).onclick = endTour;
  const back = $('[data-t=back]', dlg); if (back) back.onclick = () => showTour(i - 1);
  $('[data-t=next]', dlg).onclick = () => (i === TOUR.length - 1 ? endTour() : showTour(i + 1));
  if (!dlg.open) dlg.show();
}
function endTour() { $('#tour').close(); $$('.tour-hl').forEach(e => e.classList.remove('tour-hl')); store.set('tour_done', true); }
$('#help').onclick = () => (S.proj ? showTour(0) : toast('Abre una canción para ver la guía'));

// ------------------------------------------------------------------ canciones / proyecto
function showOnly(id) { ['#empty', '#editor'].forEach(s => $(s).classList.toggle('hidden', s !== id)); }
function setProgress(visible, title, p, msg) {
  const box = $('#progress'); box.classList.toggle('hidden', !visible);
  if (!visible) return;
  if (title != null) $('.ptitle', box).textContent = title;
  $('.pbar div', box).style.width = (p * 100) + '%'; $('.ptext', box).textContent = msg;
}

// Cargas de canciones: si eliges otra mientras una carga, la anterior se cancela (en el servidor también)
// y solo la última elegida modifica el proyecto.
const LOAD = { seq: 0, job: null };
const stale = my => my !== LOAD.seq;
function cancelLoading() {
  LOAD.seq++;
  if (LOAD.job) { api.post(`/api/job/${LOAD.job}/cancel`, {}).catch(() => { }); LOAD.job = null; }
}

async function analyzePath(path, name, my = LOAD.seq) {
  setProgress(true, name || path.split(/[\\/]/).pop(), 0, 'Iniciando…');
  try {
    const { job } = await api.postJSON('/api/analyze', { path });
    if (stale(my)) { api.post(`/api/job/${job}/cancel`, {}).catch(() => { }); return null; }
    LOAD.job = job;
    let st;
    while (true) {
      st = await api.get(`/api/job/${job}`);
      if (stale(my)) return null;
      setProgress(true, null, st.progress, st.message);
      if (st.state !== 'running') break;
      await new Promise(r => setTimeout(r, 400));
    }
    if (LOAD.job === job) LOAD.job = null;
    if (st.state === 'cancelled') return null;
    if (st.state === 'error') throw new Error(st.message);
    if (st.rekordbox) setTimeout(() => toast(st.rekordbox), 1500);   // se usó la grilla de rekordbox
    setProgress(true, null, 1, 'Cargando audio…');
    return st.tid;
  } finally { /* el llamador oculta el progreso */ }
}

async function fetchTrackData(tid) {
  const info = await api.get(`/api/track/${tid}`);
  const peaks = Object.fromEntries(Object.entries(info.peaks).map(([k, v]) => [k, Uint8Array.from(v)]));
  delete info.peaks;
  const buf = await player.load(`/api/track/${tid}/mix`);
  return { info, peaks, buf };
}
async function loadTrackData(tid) { return (S.tracks[tid] = await fetchTrackData(tid)); }

async function openPath(path, name, mode = 'new') {
  cancelLoading();                      // si había otra canción cargando, se cancela
  const my = LOAD.seq;
  player.stop();
  if (mode === 'new' || !S.proj) showOnly('#empty');
  try {
    const tid = await analyzePath(path, name, my);
    if (!tid || stale(my)) return;
    if (mode === 'add' && S.proj) {
      if (S.tracks[tid]) { setProgress(false); showSource(tid); return toast('Esa canción ya está en el proyecto'); }
      const data = await fetchTrackData(tid);
      if (stale(my)) return;
      S.tracks[tid] = data; S.lastAddedTid = tid;
      setProgress(false);
      renderTrackInfo(); renderTabs(); showSource(tid);
      const i = T(tid).info, m = keyMatch(tid);
      toast(`«${i.title}» agregada (${i.grid.bpm.toFixed(1)} BPM${i.key ? `, ${i.key.name} · ${i.key.camelot}` : ''}). ${m ? m.text + '. ' : ''}Selecciona compases y usa «Acapella» o «Capa»; se ajusta sola al tempo.`, m?.level === 'no');
      store.set('proj2:' + S.mainTid, { proj: S.proj, tids: Object.keys(S.tracks), gridKey: gridKey(S.mainTid) });
    } else {
      await startProject(tid, my);
      if (!stale(my)) setProgress(false);
    }
  } catch (e) {
    if (stale(my)) return;              // error de una carga que ya se reemplazó: no importa
    setProgress(false); toast(e.message, true);
    showOnly(S.proj ? '#editor' : '#empty');
  }
}

// Sonidos que cambiaron de carpeta (se renombró o movió): se buscan por el nombre del archivo y se actualizan
// las rutas del proyecto y los sonidos preferidos de los remates. Devuelve cuántos se arreglaron.
async function relinkSounds(proj) {
  const voices = ['kick', 'snare'], mine = voices.map(v => store.get('fillSample:' + v));
  const paths = [...(proj?.fx || []).flatMap(f => [f.path, f.kick_path]), ...mine].filter(Boolean);
  if (!paths.length) return 0;
  let map;
  try { map = (await api.postJSON('/api/relink', { paths })).paths; } catch { return 0; }
  let n = 0;
  for (const f of proj?.fx || []) for (const k of ['path', 'kick_path']) if (f[k] && map[f[k]]) { f[k] = map[f[k]]; n++; }
  voices.forEach((v, i) => { if (mine[i] && map[mine[i]]) store.set('fillSample:' + v, map[mine[i]]); });
  return n;
}

async function startProject(tid, my = LOAD.seq) {
  // se carga todo aparte y recién al final se reemplaza el proyecto (si en medio se eligió otra, se descarta)
  const tracks = { [tid]: await fetchTrackData(tid) };
  if (stale(my)) return;
  const saved = store.get('proj2:' + tid, null);
  let proj = null;
  const gk = (g => `${g.bpm.toFixed(4)}:${g.g0.toFixed(4)}`)(tracks[tid].info.grid);
  if (saved && saved.gridKey === gk) {
    const remap = {};
    for (const t of saved.tids || []) if (t !== tid) {
      try { tracks[t] = await fetchTrackData(t); } catch {
        // su análisis se borró para ahorrar espacio: se vuelve a analizar (sin esto, sus capas se perderían)
        const src = await api.get(`/api/track/${t}/source`).catch(() => null);
        if (stale(my)) return;
        if (src) {
          try {
            const t2 = await analyzePath(src.path, src.name, my);
            if (stale(my)) return;
            if (t2) { tracks[t2] = await fetchTrackData(t2); if (t2 !== t) remap[t] = t2; }
          } catch (e) { toast(`No pude volver a analizar «${src.name}»: ${e.message}`, true); }
        }
      }
      if (stale(my)) return;
    }
    proj = saved.proj;
    if (Object.keys(remap).length) {
      for (const l of ['intro', 'song', 'outro', 'layers', 'fx']) for (const x of proj[l] || []) if (remap[x.tid]) x.tid = remap[x.tid];
    }
  }
  if (!proj) proj = await api.postJSON(`/api/track/${tid}/template`, { template: S.config.default_template });
  const moved = await relinkSounds(proj);
  if (stale(my)) return;
  S.tracks = tracks; S.mainTid = tid; S.prev = null; S.prevBuf = null; S.selected = null; S.cursor = 0; S.tlCursor = 0; S.prevCursor = 0;
  if (repairProject(proj, tid)) toast('Reparé este proyecto guardado: la canción había quedado dentro de la intro o la outro');
  S.proj = proj;
  S.history = []; S.future = [];
  showOnly('#editor');
  renderTrackInfo(); renderTabs(); showSource(tid);
  $('#play-prev').disabled = true;
  $('#ex-result').classList.add('hidden');
  changed();
  if (moved) toast(moved === 1 ? 'Un sonido había cambiado de carpeta; ya lo encontré.' : `${moved} sonidos habían cambiado de carpeta; ya los encontré.`);
  if (!store.get('tour_done', false)) setTimeout(() => showTour(0), 700);
}

// Proyectos guardados con un bug anterior del arrastre: la canción quedaba dentro de la intro o la outro.
// Si la sección Canción está vacía, se devuelve la canción a su lugar sin cambiar el orden de lo demás.
function repairProject(p, tid) {
  if (p.song?.length) return false;
  const isSong = b => b.label === 'Canción' || (b.tid === tid && b.bars >= 32 && b.repeat === 1
    && ['vocals', 'drums', 'bass', 'other'].every(k => b.stems?.[k]));
  for (const sec of ['intro', 'outro']) {
    const i = (p[sec] || []).findIndex(isSong);
    if (i < 0) continue;
    const before = p[sec].slice(0, i), song = p[sec][i], after = p[sec].slice(i + 1);
    if (sec === 'intro') { p.intro = before; p.song = [song]; p.outro = [...after, ...(p.outro || [])]; }
    else { p.intro = [...(p.intro || []), ...before]; p.song = [song]; p.outro = after; }
    return true;
  }
  return false;
}

// ¿La tonalidad de una canción agregada calza con la principal? (rueda Camelot: misma o vecina = compatible)
function keyMatch(tid) {
  const k = T(tid)?.info.key, mk = mainInfo()?.key;
  if (!k || !mk || tid === S.mainTid) return null;
  const d = camDist(k.camelot, mk.camelot);
  let best = null;   // la transposición más chica que la deja compatible
  for (let s = -6; s <= 6; s++) {
    const pc = (k.pc + s + 12) % 12, cam = camelot(pc, k.mode), dd = camDist(cam, mk.camelot);
    if (dd <= 1 && (!best || Math.abs(s) < Math.abs(best.s) || (Math.abs(s) === Math.abs(best.s) && dd < best.d))) best = { s, d: dd, cam, name: keyName(pc, k.mode) };
  }
  const level = d === 0 ? 'same' : d === 1 ? 'ok' : 'no';
  const text = level === 'same' ? `Misma tonalidad que la principal (${mk.camelot})`
    : level === 'ok' ? `Tonalidad compatible: ${k.camelot} es vecina de ${mk.camelot}`
    : `Tonalidad no compatible (${k.camelot} con ${mk.camelot})` + (best ? `: transpuesta ${best.s > 0 ? '+' : ''}${best.s} st (${best.name} · ${best.cam}) sí calza` : '');
  // ¿sus capas ya van transpuestas a algo compatible?
  const layers = S.proj?.layers.filter(b => b.tid === tid) || [];
  const fixed = level === 'no' && layers.length && layers.every(b => camDist(camelot((k.pc + (+b.semis || 0) + 12) % 12, k.mode), mk.camelot) <= 1);
  return { level, text, best, fixed };
}
function renderMixInfo() {
  const box = $('#t-mix'); if (!box || !S.mainTid) return;
  box.replaceChildren(...Object.keys(S.tracks).filter(t => t !== S.mainTid).map(t => {
    const i = T(t).info, m = keyMatch(t), d = document.createElement('div');
    const ok = !m || m.level !== 'no' || m.fixed;
    d.className = 'mixline' + (ok ? '' : ' warn-key');
    d.innerHTML = `${ic(ok ? 'check' : 'alert', 13)}<span><b></b> · <span class="k"></span></span>`;
    $('b', d).textContent = i.title;
    $('.k', d).textContent = m ? m.text + (m.fixed ? ' (tus capas de esta canción ya van transpuestas a una compatible)' : '') : 'sin tonalidad detectada';
    return d;
  }));
}

function renderTrackInfo() {
  const i = mainInfo();
  $('#t-title').textContent = i.title;
  $('#t-artist').textContent = i.artist || i.filename;
  $('#t-bpm').textContent = i.grid.bpm.toFixed(2);
  $('#t-key').textContent = i.key ? `${i.key.name} · ${i.key.camelot}` : '—';
  $('#t-dur').textContent = fmtTime(i.duration);
  document.title = `${i.title} · XtendoDJ`;
  renderMixInfo();
}

function renderTabs() {
  const box = $('#src-tabs');
  box.replaceChildren(...Object.keys(S.tracks).map(tid => {
    const i = T(tid).info, main = tid === S.mainTid;
    const d = document.createElement('div');
    d.className = 'tab' + (tid === S.srcTid ? ' active' : '');
    d.innerHTML = `${main ? `<b title="Canción principal">${ic('star', 13)}</b>` : ''}<span class="t"></span> <small>${i.grid.bpm.toFixed(1)} · ${i.key ? i.key.camelot : '—'}</small>${main ? '' : `<button class="icon x" title="Quitar del proyecto" aria-label="Quitar del proyecto">${ic('close', 12)}</button>`}`;
    $('.t', d).textContent = i.title;
    d.onclick = e => { if (!e.target.closest('.x')) showSource(tid); };
    const x = $('.x', d);
    if (x) x.onclick = () => {
      if (!confirm(`¿Quitar «${i.title}» del proyecto? Se borran sus bloques y capas.`)) return;
      delete S.tracks[tid]; if (S.srcTid === tid) S.srcTid = S.mainTid;
      renderTabs(); showSource(S.srcTid); changed();
    };
    return d;
  }));
  const add = document.createElement('button'); add.className = 'btn ghost small';
  add.textContent = '+ Agregar canción (mashup)';
  add.onclick = () => { $('#q').focus(); toast('Busca la canción arriba y usa «+ Al proyecto», o arrástrala a la ventana'); };
  box.append(add);
}

function showSource(tid) {
  if (!T(tid)) return;
  const changedSrc = S.srcTid !== tid;
  S.srcTid = tid;
  if (changedSrc && player.isPlaying('src')) player.stop();
  const t = T(tid);
  $$('#src-tabs .tab').forEach((d, k) => d.classList.toggle('active', Object.keys(S.tracks)[k] === tid));
  srcView.resize();
  if (changedSrc || srcView.data?.tid !== tid) {
    srcView.setData({ tid, duration: t.info.duration, rate: t.info.peak_rate, grid: t.info.grid, peaks: t.peaks, sections: t.info.sections, hook: t.info.suggest.hook });
    S.cursor = 0;
  }
  updateSelInfo(); updateMarks(); updateGridBar();
}
// aviso de BPM variable (canciones grabadas sin metrónomo, edits antiguos, remixes con cambios de tempo)
const bpmTxt = v => v.toFixed(1).replace('.', ',');
function updateTempoWarn() {
  const t = T(S.srcTid); if (!t) return;
  const v = t.info.tempo || {}, warn = $('#t-warn'), chip = $('#grid-var');
  const range = v.hi - v.lo >= 0.15 ? `va entre ${bpmTxt(v.lo)} y ${bpmTxt(v.hi)} BPM` : 'se acelera y se frena de a poco';
  warn.classList.toggle('hidden', !v.variable); chip.classList.toggle('hidden', !v.variable);
  if (!v.variable) return;
  const msg = `«${t.info.title}» tiene BPM variable: ${range} y una grilla fija se llega a correr unos ${Math.round(v.drift_ms)} ms. `
    + 'Marca el 1 cerca de la parte que vas a usar (por ejemplo la intro) y escúchala ahí; más lejos de ese punto los beats pueden no calzar.';
  warn.innerHTML = `${ic('alert', 15)}<span>${esc(msg)}</span>`;
  chip.innerHTML = `${ic('alert', 13)} ${v.hi - v.lo >= 0.15 ? `BPM variable ${bpmTxt(v.lo)}–${bpmTxt(v.hi)}` : 'BPM variable'}`;
  chip.title = msg;
}

// ------------------------------------------------------------------ grilla manual
function updateGridBar() {
  const g = T(S.srcTid)?.info.grid; if (!g) return;
  $('#grid-bpm').value = g.bpm.toFixed(2);
  const st = $('#grid-state');
  st.textContent = g.source === 'rekordbox' ? 'de rekordbox' : g.manual ? 'ajustada a mano' : 'automática';
  st.classList.toggle('manual', !!g.manual);
  st.classList.toggle('rb', g.source === 'rekordbox');
  const rb = $('#grid-rb'), info = T(S.srcTid).info;
  rb.classList.toggle('hidden', !info.rb_available);
  rb.classList.toggle('on', g.source === 'rekordbox');
  $('#grid-auto').classList.toggle('on', g.source === 'auto');
  updateTempoWarn();
}
const srcTime = () => (player.isPlaying('src') ? player.time() : S.cursor);

async function gridOp(op, value = 0, opts = {}) {
  const tid = S.srcTid, old = T(tid).info.grid;
  const wasPlaying = player.isPlaying('src'), at = srcTime();
  try {
    const info = await api.postJSON(`/api/track/${tid}/grid`, { op, value, ...opts });
    Object.assign(T(tid).info, info);
    const g = info.grid;
    Object.assign(srcView.data, { grid: g, sections: info.sections, hook: info.suggest.hook });
    if (op === 'mult') {
      // ×2 / ÷2: los compases cambian de largo → convertir los bloques de esta canción
      const f = value;
      const conv = b => { b.start = f > 1 ? b.start * 2 : Math.floor(b.start / 2); b.bars = Math.max(1, f > 1 ? b.bars * 2 : Math.round(b.bars / 2)); };
      for (const l of ['intro', 'song', 'outro', 'layers']) S.proj[l].filter(b => b.tid === tid).forEach(conv);
      S.proj.fx.filter(x => x.kind === 'repeat' && x.tid === tid).forEach(x => { x.bar = f > 1 ? x.bar * 2 : Math.floor(x.bar / 2); });
      srcView.sel = null;
    }
    // si el resultado iba al tempo original de la canción principal, seguirlo
    if (tid === S.mainTid && Math.abs(S.proj.bpm - old.bpm) < 0.02) S.proj.bpm = +g.bpm.toFixed(3);
    if (tid === S.mainTid) renderTrackInfo();
    renderTabs(); updateGridBar();
    if (info.snapped != null && !wasPlaying) { S.cursor = info.snapped; }
    if (wasPlaying) playSrc(player.isPlaying('src') ? player.time() : at);
    changed();
    toast(info.message || `Grilla: ${g.bpm.toFixed(2)} BPM${g.manual ? ' (ajustada a mano)' : ' (automática)'}`);
  } catch (e) { toast(e.message, true); }
}
$('#bpm-half').onclick = () => gridOp('mult', 0.5);
$('#bpm-double').onclick = () => gridOp('mult', 2);
$('#grid-bpm').onchange = e => gridOp('bpm', +e.target.value);
// Como en rekordbox: marca el «1» justo donde está la línea. En pausa queda exacto; si está sonando,
// se descuenta la latencia de salida y se ajusta al golpe más cercano (±40 ms) para corregir el dedo.
function markOne(op) {
  if (player.isPlaying('src')) {
    const lat = player.ctx.outputLatency || player.ctx.baseLatency || 0;
    return gridOp(op, Math.max(0, player.time() - lat), { snap: true, win: 0.04 });
  }
  return gridOp(op, S.cursor, { snap: false });
}
$('#grid-here').onclick = () => markOne('downbeat');
// mover la línea fino con las flechas (en pausa) para dejarla justo al comienzo del bombo
function nudgeCursor(dt) {
  const d = T(S.srcTid)?.info.duration; if (!d || player.isPlaying('src')) return;
  S.cursor = clamp(S.cursor + dt, 0, d); srcView.follow(S.cursor);
}
$('#grid-auto').onclick = () => gridOp('auto');
$('#grid-rb').onclick = () => gridOp('rekordbox');

// búsqueda
let searchTimer, results = [], active = -1;
$('#q').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(async () => {
    const q = $('#q').value.trim(), box = $('#results');
    if (q.length < 2) { box.classList.add('hidden'); return; }
    results = await api.get('/api/library?q=' + encodeURIComponent(q)).catch(() => []);
    active = -1;
    box.innerHTML = results.length ? '' : '<div class="muted">Sin resultados</div>';
    results.forEach((r, i) => {
      const d = document.createElement('div'); d.className = 'res';
      d.innerHTML = `<span class="info"><span></span><small></small></span>${S.proj ? '<button class="btn ghost small add" title="Agregar al proyecto actual (mashup)">+ Al proyecto</button>' : ''}`;
      $('.info span', d).textContent = r.name; $('.info small', d).textContent = r.folder;
      d.onclick = e => pick(i, e.target.closest('.add') ? 'add' : 'new');
      box.append(d);
    });
    box.classList.remove('hidden');
  }, 180);
});
$('#q').addEventListener('keydown', e => {
  const items = $$('#results .res');
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault(); active = clamp(active + (e.key === 'ArrowDown' ? 1 : -1), 0, items.length - 1);
    items.forEach((d, i) => d.classList.toggle('active', i === active)); items[active]?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter' && results.length) pick(Math.max(0, active), e.shiftKey && S.proj ? 'add' : 'new');
  else if (e.key === 'Escape') $('#results').classList.add('hidden');
});
document.addEventListener('click', e => { if (!e.target.closest('.search')) $('#results').classList.add('hidden'); });
// Ventana para elegir entre opciones; devuelve el id elegido o null si se cancela
function askChoice(title, text, options) {
  return new Promise(resolve => {
    const dlg = $('#choice');
    dlg.innerHTML = `<h2></h2><p class="muted"></p><div class="choice-opts"></div><div class="dlg-foot"><span class="grow"></span><button class="btn ghost" data-c="">Cancelar</button></div>`;
    $('h2', dlg).textContent = title; $('p', dlg).textContent = text;
    const box = $('.choice-opts', dlg);
    for (const [id, label, desc] of options) {
      const b = document.createElement('button'); b.className = 'btn choice-btn'; b.dataset.c = id;
      b.innerHTML = '<b></b><small></small>'; $('b', b).textContent = label; $('small', b).textContent = desc;
      box.append(b);
    }
    $$('[data-c]', dlg).forEach(b => b.onclick = () => { dlg.close(); resolve(b.dataset.c || null); });
    dlg.onclose = () => resolve(null);
    dlg.showModal();
  });
}
const OPEN_CHOICES = name => ['¿Qué hacemos con esta canción?', `Tienes un proyecto abierto con «${mainInfo().title}». Elegiste «${name}».`, [
  ['add', 'Agregarla al proyecto actual', 'Para usarla como capa o mashup. Tu arreglo no cambia.'],
  ['new', 'Empezar un proyecto nuevo con ella', 'El proyecto actual queda guardado y vuelve si abres esa canción otra vez.'],
]];
async function pick(i, mode) {
  const r = results[i]; $('#results').classList.add('hidden'); $('#q').value = '';
  if (mode === 'new' && S.proj) { mode = await askChoice(...OPEN_CHOICES(r.name)); if (!mode) return; }
  openPath(r.path, r.name, mode);
}

// subir / arrastrar
async function uploadFile(f) {
  const mode = S.proj ? await askChoice(...OPEN_CHOICES(f.name)) : 'new';
  if (!mode) return;
  setProgress(true, f.name, 0, 'Copiando archivo…');
  const fd = new FormData(); fd.append('file', f);
  try {
    const r = await fetch('/api/upload', { method: 'POST', body: fd });
    if (!r.ok) throw new Error((await r.json()).detail);
    const { path } = await r.json();
    openPath(path, f.name, mode);
  } catch (e) { setProgress(false); toast(e.message, true); }
}
$('#file').onchange = e => { const f = e.target.files[0]; if (f) uploadFile(f); e.target.value = ''; };
let dragDepth = 0;
addEventListener('dragenter', e => { if (e.dataTransfer?.types.includes('Files')) { dragDepth++; $('#drop').classList.remove('hidden'); } });
addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('#drop').classList.add('hidden'); } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); dragDepth = 0; $('#drop').classList.add('hidden'); const f = e.dataTransfer.files[0]; if (f) uploadFile(f); });

// ------------------------------------------------------------------ lote
const B = { list: [], results: [], job: null };
$('#open-batch').onclick = () => { $('#batch').showModal(); renderBatch(); };
$('#batch-close').onclick = () => $('#batch').close();
let bTimer;
$('#b-q').addEventListener('input', () => {
  clearTimeout(bTimer);
  bTimer = setTimeout(async () => {
    const q = $('#b-q').value.trim();
    B.results = q.length < 2 ? [] : await api.get(`/api/library?limit=300&q=${encodeURIComponent(q)}`).catch(() => []);
    renderBatch();
  }, 200);
});
$('#b-addall').onclick = () => { for (const r of B.results) if (!B.list.some(x => x.path === r.path)) B.list.push({ ...r }); renderBatch(); };
$('#b-clear').onclick = () => { if (!B.job) { B.list = []; renderBatch(); } };
function renderBatch() {
  $('#b-results').replaceChildren(...B.results.map(r => {
    const d = document.createElement('div'); d.className = 'brow';
    const inList = B.list.some(x => x.path === r.path);
    d.innerHTML = `<span class="n"></span><small></small><button class="mini" ${inList ? 'disabled' : ''}>${inList ? '✓' : '+'}</button>`;
    $('.n', d).textContent = r.name; $('small', d).textContent = r.folder;
    $('button', d).onclick = () => { B.list.push({ ...r }); renderBatch(); };
    return d;
  }));
  const icon = { pending: '·', running: '⏳', done: '✔', error: '✖' };
  $('#b-list').replaceChildren(...B.list.map((r, i) => {
    const d = document.createElement('div'); d.className = 'brow ' + (r.state || '');
    d.innerHTML = `<span class="st">${icon[r.state || 'pending']}</span><span class="n"></span><small></small>${B.job ? '' : '<button class="mini">✕</button>'}`;
    $('.n', d).textContent = r.name; $('small', d).textContent = r.message || r.folder || '';
    const x = $('button', d); if (x) x.onclick = () => { B.list.splice(i, 1); renderBatch(); };
    return d;
  }));
  $('#b-count').textContent = `(${B.list.length})`;
  $('#b-start').disabled = !B.list.length || !!B.job;
}
$('#b-start').onclick = async () => {
  try {
    const opts = { paths: B.list.map(r => r.path), format: $('#b-format').value, outdir: $('#ex-dir').value, suffix: $('#ex-suffix').value };
    const on_exists = await askExisting(opts);
    if (!on_exists) return;
    const { job } = await api.postJSON('/api/batch', {
      ...opts, template: $('#b-tpl').value, xml: $('#b-xml').checked, normalize: $('#b-norm').checked, lufs: -9, on_exists,
    });
    B.job = job; renderBatch();
    while (true) {
      const st = await api.get(`/api/job/${job}`);
      st.items.forEach((it, i) => Object.assign(B.list[i], it));
      $('#b-status').textContent = `${Math.round(st.progress * 100)}% · ${st.message}`;
      renderBatch();
      if (st.state !== 'running') break;
      await new Promise(r => setTimeout(r, 1000));
    }
    toast('Lote terminado ✔');
  } catch (e) { toast(e.message, true); }
  B.job = null; renderBatch();
};

// ------------------------------------------------------------------ inicio
(async function init() {
  try {
    S.config = await api.get('/api/config');
    const prefs = store.get('prefs', {});
    $('#ex-format').value = prefs.format || 'mp3';
    $('#ex-dir').value = prefs.outdir || S.config.default_outdir;
    $('#ex-suffix').value = prefs.suffix ?? ' (Extended Mix)';
    $('#ex-xml').checked = prefs.xml ?? true;
    S.fxAll = await api.get('/api/fx').catch(() => []);
    await loadTemplates();
  } catch (e) { toast('No se pudo conectar con el servidor: ' + e.message, true); }
})();

// para pruebas automáticas
window.__xs = { S, openPath, changed, layout, srcView, timeline, select };
