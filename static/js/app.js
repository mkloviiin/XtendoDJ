// Extended Studio — lógica de la interfaz
import { $, $$, STEMS, ROLES, ROLE_COLOR, ROLE_NAME, FILTERS, ENDS, FADES, fmtTime, clamp, esc, toast, api, store, tempoMap, sectionStarts } from './util.js';
import { player } from './player.js';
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
      const b = srcView.barAt(t), s = srcView.sel;
      srcView.sel = { a: srcView.clampBar(Math.min(s.a, b)), b: srcView.clampBar(Math.max(s.b, b + 1)) };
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
  onSelect(it) { select(it.list, it.index, { reveal: true }); },
  onMove(it, t0) {
    const L = layout();
    const item = blk(it.list, it.index);
    let anchorT = t0 - L.pre;
    if (it.list === 'fx' && fxAlign(item) === 'end') anchorT = t0 + (it.t1 - it.t0);
    const minBeat = it.list === 'fx' ? -16 : 0;
    const beat = Math.max(minBeat, Math.round(L.tm.beatAt(anchorT)));
    Object.assign(item, beatToSec(beat, L.st));
    select(it.list, it.index);
    changed();
  },
  onCursor(t) { S.tlCursor = Math.max(0, t - (S.lastPre || 0)); if (player.isPlaying('prev')) player.play(S.prevBuf, 'prev', t); S.prevCursor = t; select(null); },
});

function beatToSec(beat, st) {
  const used = ROLES.filter(r => S.proj[r].length);
  let sec = (beat < 0 ? used[0] : used[used.length - 1]) || 'song';
  for (const r of used) {
    const len = S.proj[r].reduce((a, b) => a + b.bars * b.repeat * 4, 0);
    if (beat >= st[r] && beat < st[r] + len) { sec = r; break; }
  }
  return { sec, at: Math.max(-16, (beat - st[sec]) / 4) };
}

function updateSelInfo() {
  const s = srcView.sel, el = $('#sel-info');
  if (!s) { el.textContent = 'Arrastra sobre la onda para seleccionar compases · clic en una sección de colores para seleccionarla · Espacio = play'; return; }
  const n = s.b - s.a;
  el.innerHTML = `Selección en <b>${esc(shortTitle(S.srcTid))}</b>: <b>compases ${s.a + 1}–${s.b}</b> (${n} c. · ${fmtTime(n * T(S.srcTid).info.grid.bar)}) · Shift+clic para extender`;
}

// ------------------------------------------------------------------ bloques
function newBlock(tid, start, bars, stems, extra = {}) {
  return { tid, start, bars, repeat: 1, stems: { ...stems }, fade: 'none', filter: 'none', end: 'none', gain_db: 0, semis: 0, tempo_to: null, ...extra };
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
      b.bars = clamp(Math.round(b.bars) || 1, 1, g.n_bars - g.first_bar);
      b.start = clamp(Math.round(b.start) || 0, g.first_bar, g.n_bars - b.bars);
      b.repeat = clamp(Math.round(b.repeat) || 1, 1, 64);
      b.gain_db = clamp(+b.gain_db || 0, -30, 12);
      b.semis = clamp(Math.round(+b.semis || 0), -12, 12);
      if (b.tempo_to != null) b.tempo_to = clamp(+b.tempo_to, 50, 200);
      if (list === 'layers') b.at = Math.max(0, Math.round((+b.at || 0) * 4) / 4);
    }
  }
  for (const f of p.fx) {
    f.at = Math.round((+f.at || 0) * 4) / 4; f.gain_db = clamp(+f.gain_db || 0, -30, 12); f.bars = clamp(+f.bars || 1, 0.25, 32);
    if (f.kind === 'repeat' && f.src !== 'sample') {
      if (!T(f.tid)) f.tid = S.mainTid;
      const g = T(f.tid).info.grid;
      f.bar = clamp(Math.round((+f.bar || 0) * 4) / 4, g.first_bar, g.n_bars - 1);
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
}
function undo() { if (S.history.length < 2) return; S.future.push(S.history.pop()); S.proj = JSON.parse(S.history[S.history.length - 1]); afterChange(); }
function redo() { if (!S.future.length) return; const s = S.future.pop(); S.history.push(s); S.proj = JSON.parse(s); afterChange(); }
const gridKey = tid => { const g = T(tid).info.grid; return `${g.bpm.toFixed(4)}:${g.g0.toFixed(4)}`; };

// ------------------------------------------------------------------ render de la interfaz
function select(list, index, { reveal = false } = {}) {
  S.selected = list ? { list, index } : null;
  $$('.block.selected').forEach(e => e.classList.remove('selected'));
  timeline.selectedKey = list ? `${list}:${index}` : null;
  timeline.draw();
  if (!list) return;
  const card = $(`.block[data-key="${list}:${index}"]`);
  if (card) { card.classList.add('selected'); if (reveal) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  const b = blk(list, index);
  if (reveal && b && b.tid && T(b.tid)) { showSource(b.tid); srcView.sel = { a: b.start, b: b.start + b.bars }; srcView.showBars(b.start, b.start + b.bars); updateSelInfo(); srcView.draw(); }
}

function layout() {
  const p = S.proj, tm = tempoMap(p), st = sectionStarts(p), items = [];
  let pos = 0;
  for (const r of ROLES) p[r].forEach((b, i) => {
    const nb = b.bars * b.repeat * 4;
    const other = b.tid !== S.mainTid ? ` · ${shortTitle(b.tid)}` : '';
    items.push({
      kind: 'main', list: r, index: i, key: `${r}:${i}`, t0: tm.time(pos), t1: tm.time(pos + nb), color: ROLE_COLOR[r], reps: b.repeat,
      label: (b.label || ROLE_NAME[r]) + (b.repeat > 1 ? ` ×${b.repeat}` : '') + (b.end && b.end !== 'none' ? ' ⚡' : ''),
      sub: stemsShort(b.stems) + other + (b.tempo_to ? ` → ${b.tempo_to} BPM` : '') + (b.filter && b.filter !== 'none' ? ' · filtro' : ''),
    });
    pos += nb;
  });
  p.layers.forEach((L, i) => {
    const beat = st[L.sec] + L.at * 4, nb = L.bars * L.repeat * 4;
    items.push({ kind: 'layer', list: 'layers', index: i, key: `layers:${i}`, t0: tm.time(beat), t1: tm.time(beat + nb), color: ROLE_COLOR.layer, reps: L.repeat, label: `${stemsShort(L.stems)} · ${shortTitle(L.tid)}${L.semis ? ` (${L.semis > 0 ? '+' : ''}${L.semis} st)` : ''}` });
  });
  p.fx.forEach((f, i) => {
    const beat = st[f.sec] + f.at * 4;
    let t0 = tm.time(beat), t1;
    if (f.kind === 'sample') { const d = S.fxDur[f.path] || 1; if (fxAlign(f) === 'end') { t1 = t0; t0 = t1 - d; } else t1 = t0 + d; }
    else if (fxAlign(f) === 'end') { t1 = t0; t0 = tm.time(beat - f.bars * 4); }
    else t1 = tm.time(beat + f.bars * 4);
    items.push({ kind: 'fx', list: 'fx', index: i, key: `fx:${i}`, t0, t1, color: ROLE_COLOR.fx, reps: 1, label: fxLabel(f) });
  });
  // Espacio previo: efectos que suenan antes del compás 1 (igual que el servidor, máx. 16 beats)
  const pre = Math.min(16 * 60 / p.bpm, Math.max(0, -Math.min(0, ...items.map(i => i.t0))));
  if (pre > 0) items.forEach(i => { i.t0 += pre; i.t1 += pre; });
  const tmv = { bpms: tm.bpms, mainBeats: tm.mainBeats, time: b => tm.time(b) + pre, beatAt: t => tm.beatAt(t - pre), get mainEnd() { return tm.mainEnd + pre; } };
  const end = Math.max(tm.mainEnd + pre, ...items.map(i => i.t1), S.prev && !S.stale ? S.prev.duration : 0);
  return { tm, tmv, pre, st, items, duration: end + 2 };
}
const fxAlign = f => f.align || (f.kind === 'sample' ? 'start' : f.kind === 'repeat' ? 'end' : S.config.generated_fx[f.kind]?.align || 'start');
const REPEAT_NAME = { slow: 'Repetición que se frena', fast: 'Repetición que acelera' };
const fxLabel = f => f.kind !== 'repeat' ? (f.name || f.kind)
  : `${REPEAT_NAME[f.direction] || 'Repetición'} · ${f.src === 'sample' ? (S.fxAll.find(x => x.path === f.path)?.name || 'pack') : `${shortTitle(f.tid)} c.${+(f.bar + 1).toFixed(2)}`}`;
function defaultRepeat(dir, extra = {}) {
  const first = S.proj.intro[0] || S.proj.song[0] || S.proj.outro[0];
  const base = first ? { tid: first.tid, bar: first.start, stems: { ...first.stems } } : { tid: S.mainTid, bar: 0, stems: { ...ALL } };
  return { kind: 'repeat', name: REPEAT_NAME[dir], direction: dir, src: 'song', ...base, bars: 2, align: 'end', gain_db: 0, ...extra };
}

function renderAll() {
  const p = S.proj;
  // tarjetas
  for (const list of ['intro', 'song', 'outro', 'layers']) {
    $(`.section[data-sec=${list}] .blocks`).replaceChildren(...p[list].map((b, i) => blockCard(list, i, b)));
  }
  $(`.section[data-sec=fx] .blocks`).replaceChildren(...p.fx.map((f, i) => fxCard(i, f)));
  const L = layout();
  for (const r of ROLES) {
    const bars = p[r].reduce((a, b) => a + b.bars * b.repeat, 0);
    $(`.section[data-sec=${r}] .sec-sum`).textContent = bars ? `${bars} c. · ${fmtTime(L.tm.time((sectionStarts(p)[r] + bars * 4)) - L.tm.time(sectionStarts(p)[r]))}` : '';
  }
  const totBars = L.tm.mainBeats / 4;
  $('#total-info').innerHTML = `Total <b>${totBars} compases · ${fmtTime(L.tm.mainEnd)}</b> (original ${fmtTime(mainInfo().duration)})`;
  $('#prev-stale').classList.toggle('hidden', !S.prev || !S.stale);
  $('#proj-bpm').value = (+p.bpm).toFixed(2);
  $('#normalize').checked = !!p.master?.normalize;
  $('#lufs').value = p.master?.lufs ?? -9;
  $('#undo').disabled = S.history.length < 2; $('#redo').disabled = !S.future.length;
  // línea de tiempo
  S.lastPre = L.pre;
  timeline.set({ items: L.items, tm: L.tmv, pre: L.pre, duration: L.duration, peaks: S.prev?.peaks || null, rate: S.prev?.peak_rate || 100, stale: S.stale, cursor: S.tlCursor + L.pre });
  if (S.selected) select(S.selected.list, S.selected.index);
  updateMarks();
}

function updateMarks() {
  const p = S.proj, tid = S.srcTid, m = [];
  for (const r of ROLES) for (const b of p[r]) if (b.tid === tid) m.push({ a: b.start, b: b.start + b.bars, color: ROLE_COLOR[r] });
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

function blockCard(list, i, b) {
  const isLayer = list === 'layers', other = b.tid !== S.mainTid;
  const el = document.createElement('div');
  el.className = 'block'; el.dataset.key = `${list}:${i}`;
  el.style.setProperty('--sec', isLayer ? ROLE_COLOR.layer : ROLE_COLOR[list]);
  const owner = `snip:${list}:${i}`, playing = player.isPlaying(owner);
  const advanced = (b.filter && b.filter !== 'none') || (b.end && b.end !== 'none') || b.gain_db || b.semis || b.tempo_to;
  el.innerHTML = `
    <div class="row">
      <button class="icon play ${playing ? 'on' : ''}" title="Escuchar en loop (al BPM del resultado)">${playing ? '■' : '▶'}</button>
      ${b.label && b.label !== ROLE_NAME[list] ? `<span class="chip">${esc(b.label)}</span>` : ''}
      ${other || isLayer ? `<span class="chip track" title="${esc(T(b.tid).info.title)}">${esc(shortTitle(b.tid))}</span>` : ''}
      <span>Compás <input class="b-start" type="number" value="${b.start + 1}" title="Compás de inicio en la canción"></span>
      <span>largo <input class="b-bars" type="number" min="1" value="${b.bars}" title="Compases del loop"></span>
      <span>× <input class="b-rep" type="number" min="1" max="64" value="${b.repeat}" title="Repeticiones"></span>
      <span class="total">= ${b.bars * b.repeat} c.</span>
      <span class="acts">
        ${isLayer ? '' : '<button class="icon up" title="Subir">↑</button><button class="icon down" title="Bajar">↓</button>'}
        <button class="icon dup" title="Duplicar">⧉</button><button class="icon del" title="Eliminar (Supr)">✕</button>
      </span>
    </div>
    <div class="row">
      ${STEMS.map(([k, l, c]) => `<button class="stem ${b.stems[k] ? 'on' : ''}" data-k="${k}" style="--c:${c}">${l}</button>`).join('')}
      <select class="b-fade">${opt(FADES, b.fade || 'none')}</select>
      <button class="btn ghost small usesel" title="Tomar los compases seleccionados en la onda">Usar selección</button>
    </div>
    ${isLayer ? `<div class="row">
      <span>Suena en <select class="b-sec">${opt(ROLES.map(r => [r, ROLE_NAME[r]]), b.sec)}</select></span>
      <span>desde el compás <input class="b-at" type="number" step="0.25" min="1" value="${+(b.at + 1).toFixed(2)}" title="Compás dentro de la sección (0.25 = un beat)"></span>
    </div>` : ''}
    <details ${advanced ? 'open' : ''}><summary>Efectos y tono</summary>
      <div class="row">
        <select class="b-filter" title="Barrido de filtro a lo largo del bloque">${opt(FILTERS, b.filter || 'none')}</select>
        <select class="b-end" title="Qué pasa al final del bloque">${opt(ENDS, b.end || 'none')}</select>
        <span>Volumen <input class="b-gain" type="number" step="1" value="${b.gain_db || 0}"> dB</span>
      </div>
      <div class="row">
        <span>Tono <select class="b-semis">${opt(semisOptions(b), b.semis || 0)}</select></span>
        ${other ? '<button class="btn ghost small suggest">Ajustar al tono</button>' : ''}
        ${isLayer ? '' : `<label class="check"><input type="checkbox" class="b-ramp" ${b.tempo_to ? 'checked' : ''}> Rampa de tempo hasta</label>
        <input class="b-tempo" type="number" step="0.5" value="${b.tempo_to || ''}" placeholder="BPM" ${b.tempo_to ? '' : 'disabled'}>`}
      </div>
    </details>`;

  const list_ = S.proj[list];
  const on = (sel, ev, f) => { const e = $(sel, el); if (e) e.addEventListener(ev, f); };
  const num = (sel, f) => on(sel, 'change', e => { f(+e.target.value); changed(); });
  num('.b-start', v => b.start = v - 1);
  num('.b-bars', v => b.bars = v);
  num('.b-rep', v => b.repeat = v);
  num('.b-gain', v => b.gain_db = v);
  num('.b-at', v => b.at = v - 1);
  num('.b-semis', v => b.semis = v);
  num('.b-tempo', v => b.tempo_to = v || null);
  on('.b-sec', 'change', e => { b.sec = e.target.value; changed(); });
  on('.b-fade', 'change', e => { b.fade = e.target.value; changed(); });
  on('.b-filter', 'change', e => { b.filter = e.target.value; changed(); });
  on('.b-end', 'change', e => { b.end = e.target.value; changed(); });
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

function fxCard(i, f) {
  const el = document.createElement('div');
  el.className = 'block fx'; el.dataset.key = `fx:${i}`;
  el.style.setProperty('--sec', ROLE_COLOR.fx);
  const gen = f.kind !== 'sample', rep = f.kind === 'repeat';
  el.innerHTML = `
    <div class="row">
      <button class="icon play" title="Escuchar">▶</button>
      <span class="fxname" title="${esc(f.path || '')}">${esc(fxLabel(f))}</span>
      <span class="acts"><button class="icon dup" title="Duplicar">⧉</button><button class="icon del" title="Eliminar (Supr)">✕</button></span>
    </div>
    <div class="row">
      <span>En <select class="f-sec">${opt(ROLES.map(r => [r, ROLE_NAME[r]]), f.sec)}</select></span>
      <span>compás <input class="f-at" type="number" step="0.25" value="${+(f.at + 1).toFixed(2)}"></span>
      <select class="f-align" title="Qué parte del sonido cae en esa posición">${opt([['start', 'Empieza ahí'], ['end', 'Termina ahí']], fxAlign(f))}</select>
      ${gen ? `<span>largo <input class="f-bars" type="number" step="0.5" min="0.25" value="${f.bars}"> c.</span>` : ''}
      <span>Vol <input class="f-gain" type="number" step="1" value="${f.gain_db || 0}"> dB</span>
    </div>
    ${rep ? `<div class="row">
      <select class="f-dir">${opt([['slow', 'Se frena (rápido → tempo)'], ['fast', 'Acelera (tempo → rápido)']], f.direction || 'slow')}</select>
      <select class="f-src">${opt([['song', 'Sonido de una canción'], ['sample', 'Sonido del pack']], f.src || 'song')}</select>
    </div>
    <div class="row">${f.src === 'sample'
      ? `<select class="f-path" title="Sonido que se repite">${opt(S.fxAll.map(x => [x.path, x.name]), f.path)}</select>`
      : `<select class="f-tid">${opt(Object.keys(S.tracks).map(t => [t, shortTitle(t)]), f.tid)}</select>
         <span>compás <input class="f-bar" type="number" step="0.25" value="${+(f.bar + 1).toFixed(2)}" title="Se repite 1 beat desde aquí"></span>
         ${STEMS.map(([k, l, c]) => `<button class="stem ${f.stems?.[k] ? 'on' : ''}" data-k="${k}" style="--c:${c}">${l}</button>`).join('')}
         <button class="btn ghost small usesel" title="Usar el inicio de la selección de la onda">Usar selección</button>`}
    </div>` : ''}`;
  const num = (sel, fn) => { const e = $(sel, el); if (e) e.addEventListener('change', ev => { fn(+ev.target.value); changed(); }); };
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
    const us = $('.usesel', el); if (us) us.onclick = () => {
      const s = srcView.sel; if (!s) return toast('Primero selecciona un compás en la onda');
      Object.assign(f, { tid: S.srcTid, bar: s.a }); changed();
    };
  }
  num('.f-at', v => f.at = v - 1);
  num('.f-bars', v => f.bars = v);
  num('.f-gain', v => f.gain_db = v);
  $('.f-sec', el).onchange = e => { f.sec = e.target.value; changed(); };
  $('.f-align', el).onchange = e => { f.align = e.target.value; changed(); };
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
    toast(`Capa agregada en ${ROLE_NAME[pos.sec]}, compás ${+(pos.at + 1).toFixed(2)} (posición del cursor). Arrástrala en la línea de tiempo para moverla.`);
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
    player.play(buf, owner, 0, [0, buf.duration]);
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
  if (f.kind !== 'repeat') return previewFx(f.kind, f.path, f.bars);
  try {
    const r = await api.post('/api/fx/preview', { fx: f, bpm: S.proj.bpm });
    player.play(await player.decode(await r.arrayBuffer()), 'fx');
  } catch (e) { toast(e.message, true); }
}
$('#play-src').onclick = () => { if (player.isPlaying('src')) { S.cursor = player.time(); player.stop(); } else playSrc(); };
$('#loop-sel').onclick = () => {
  S.loop = !S.loop; $('#loop-sel').classList.toggle('on', S.loop);
  if (S.loop && srcView.sel) { S.cursor = Math.max(0, srcView.barT(srcView.sel.a)); if (player.isPlaying('src')) playSrc(); }
  else if (player.isPlaying('src')) playSrc(player.time());
};
$('#play-prev').onclick = () => {
  if (player.isPlaying('prev')) { S.prevCursor = player.time(); player.stop(); }
  else if (S.prevBuf) player.play(S.prevBuf, 'prev', S.prevCursor);
};
document.addEventListener('player', () => {
  $('#play-src').textContent = player.isPlaying('src') ? '❚❚ Pausa' : '▶ Reproducir';
  $('#play-prev').textContent = player.isPlaying('prev') ? '❚❚ Pausa' : '▶ Escuchar';
  $$('.block .play').forEach(btn => { btn.classList.remove('on'); if (!btn.closest('.fx')) btn.textContent = '▶'; });
  if (player.owner?.startsWith('snip:') && player.isPlaying()) {
    const btn = $(`.block[data-key="${player.owner.slice(5)}"] .play`);
    if (btn) { btn.classList.add('on'); btn.textContent = '■'; }
  }
});
document.addEventListener('keydown', e => {
  if (!S.proj || e.target.closest('input,select,textarea') || $('#batch').open) return;
  if (e.code === 'Space') { e.preventDefault(); if (player.isPlaying('prev') || (S.prevBuf && !player.isPlaying('src') && document.activeElement?.closest?.('.arrangement'))) $('#play-prev').click(); else $('#play-src').click(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
  else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) { e.preventDefault(); redo(); }
  else if ((e.key === 'Delete' || e.key === 'Backspace') && S.selected) { S.proj[S.selected.list].splice(S.selected.index, 1); S.selected = null; changed(); }
});
$('#undo').onclick = undo; $('#redo').onclick = redo;
(function tick() {
  if (S.proj) {
    const ts = player.isPlaying('src') ? player.time() : null;
    srcView.playhead = ts ?? S.cursor; if (ts != null) srcView.follow(ts); srcView.draw();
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
$('#render').onclick = async () => {
  const btn = $('#render'); btn.disabled = true; btn.textContent = 'Generando…';
  const slow = setTimeout(() => { btn.textContent = 'Estirando tempo / tono…'; }, 2500);
  try {
    const res = await api.postJSON('/api/render', S.proj);
    S.prevBuf = await player.load(`/api/preview.wav?t=${Date.now()}`);
    res.peaks = Uint8Array.from(res.peaks.mix);
    S.prev = res; S.stale = false; S.prevCursor = 0;
    $('#play-prev').disabled = false;
    renderAll();
    player.play(S.prevBuf, 'prev', 0);
  } catch (e) { toast(e.message, true); }
  clearTimeout(slow); btn.disabled = false; btn.textContent = 'Generar vista previa';
};

function savePrefs() { store.set('prefs', { format: $('#ex-format').value, outdir: $('#ex-dir').value, suffix: $('#ex-suffix').value, xml: $('#ex-xml').checked }); }
['#ex-format', '#ex-dir', '#ex-suffix', '#ex-xml'].forEach(s => $(s).addEventListener('change', savePrefs));
$('#export').onclick = async () => {
  const btn = $('#export'); btn.disabled = true; btn.textContent = 'Exportando…';
  try {
    const res = await api.postJSON('/api/export', { project: S.proj, format: $('#ex-format').value, outdir: $('#ex-dir').value, suffix: $('#ex-suffix').value, xml: $('#ex-xml').checked });
    const box = $('#ex-result'); box.classList.remove('hidden');
    box.innerHTML = `✔ Guardado (${fmtTime(res.duration)}): <code></code> <button class="btn ghost small" id="reveal">Mostrar en carpeta</button>` + (res.xml ? `<br>rekordbox XML: <code class="x"></code>` : '');
    $('code', box).textContent = res.path;
    if (res.xml) $('code.x', box).textContent = res.xml;
    $('#reveal').onclick = () => api.post('/api/reveal', { path: res.path }).catch(e => toast(e.message, true));
    toast('Exportado ✔');
  } catch (e) { toast(e.message, true); }
  btn.disabled = false; btn.textContent = 'Exportar';
};

// ------------------------------------------------------------------ plantillas
async function loadTemplates(selectId) {
  S.templates = await api.get('/api/templates');
  for (const id of ['#tpl-select', '#b-tpl']) {
    const sel = $(id), cur = selectId || sel.value || 'dj32';
    sel.innerHTML = S.templates.map(t => `<option value="${esc(t.id)}">${t.builtin ? '' : '★ '}${esc(t.name)}</option>`).join('');
    sel.value = S.templates.some(t => t.id === cur) ? cur : 'dj32';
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
  await api.del(`/api/templates/${encodeURIComponent(id)}`); await loadTemplates('dj32');
};

// ------------------------------------------------------------------ efectos de sonido
function addFx(f) {
  const L = layout();
  const beat = Math.round(L.tm.beatAt(S.tlCursor));
  S.proj.fx.push({ gain_db: 0, bars: 1, ...f, ...beatToSec(beat, L.st) });
  changed(); select('fx', S.proj.fx.length - 1);
  const pos = S.proj.fx[S.proj.fx.length - 1];
  toast(`«${f.name}» en ${ROLE_NAME[pos.sec]}, compás ${+(pos.at + 1).toFixed(2)}`);
}
function renderFxGen() {
  const box = $('#fx-gen');
  box.innerHTML = '<span class="muted small">Generados:</span>';
  for (const [k, v] of Object.entries(S.config.generated_fx)) {
    const d = document.createElement('span'); d.className = 'fxchip';
    d.innerHTML = `<button class="icon" title="Escuchar">▶</button><span>${esc(v.name)}</span><button class="icon add" title="Agregar en el cursor">+</button>`;
    const bars = k === 'riser' || k === 'downlifter' ? 2 : 1;
    d.firstChild.onclick = () => previewFx(k, null, bars);
    $('.add', d).onclick = () => { if (!S.proj) return; addFx({ kind: k, name: v.name, bars }); };
    box.append(d);
  }
  for (const dir of ['slow', 'fast']) {
    const d = document.createElement('span'); d.className = 'fxchip rep';
    d.innerHTML = `<button class="icon" title="Escuchar">▶</button><span>⟳ ${REPEAT_NAME[dir]}</span><button class="icon add" title="Agregar: termina en el cursor (por defecto, justo donde empieza la canción)">+</button>`;
    d.title = dir === 'slow' ? 'Un golpe corto que se repite rápido y se va frenando hasta el tempo de la canción. Usa el primer beat de lo que entra (cámbialo en la tarjeta).'
      : 'Un golpe que se repite al tempo y acelera hasta que entra la canción.';
    d.firstChild.onclick = () => { if (S.proj) previewFxItem(defaultRepeat(dir)); };
    $('.add', d).onclick = () => { if (S.proj) addFx(defaultRepeat(dir)); };
    box.append(d);
  }
}
let fxTimer;
async function searchFx() {
  const list = await api.get('/api/fx?q=' + encodeURIComponent($('#fx-q').value.trim())).catch(() => []);
  const box = $('#fx-list');
  if (!list.length) { box.innerHTML = `<div class="muted small">No hay efectos${S.config.fx_dirs.length ? '' : ' (no encontré una carpeta de efectos en Música)'}.</div>`; return; }
  box.replaceChildren(...list.map(f => {
    const d = document.createElement('div'); d.className = 'fxrow';
    d.innerHTML = `<button class="icon" title="Escuchar">▶</button><span class="n"></span><small></small><button class="btn ghost small rep" title="Usar este sonido como repetición que se frena">⟳</button><button class="btn ghost small add">+ Agregar</button>`;
    $('.rep', d).onclick = () => { if (S.proj) addFx(defaultRepeat('slow', { src: 'sample', path: f.path })); };
    $('.n', d).textContent = f.name; $('small', d).textContent = f.folder;
    d.firstChild.onclick = () => previewFx('sample', f.path);
    $('.add', d).onclick = async () => {
      if (!S.proj) return;
      if (!S.fxDur[f.path]) { try { const b = await player.load(`/api/fx/audio?path=${encodeURIComponent(f.path)}`); S.fxDur[f.path] = b.duration; } catch { } }
      addFx({ kind: 'sample', path: f.path, name: f.name, align: 'start' });
    };
    return d;
  }));
}
$('#fx-q').addEventListener('input', () => { clearTimeout(fxTimer); fxTimer = setTimeout(searchFx, 200); });

// ------------------------------------------------------------------ canciones / proyecto
function showOnly(id) { ['#empty', '#editor'].forEach(s => $(s).classList.toggle('hidden', s !== id)); }
function setProgress(visible, title, p, msg) {
  const box = $('#progress'); box.classList.toggle('hidden', !visible);
  if (!visible) return;
  if (title != null) $('.ptitle', box).textContent = title;
  $('.pbar div', box).style.width = (p * 100) + '%'; $('.ptext', box).textContent = msg;
}

async function analyzePath(path, name) {
  setProgress(true, name || path.split(/[\\/]/).pop(), 0, 'Iniciando…');
  try {
    const { job } = await api.postJSON('/api/analyze', { path });
    let st;
    while (true) {
      st = await api.get(`/api/job/${job}`);
      setProgress(true, null, st.progress, st.message);
      if (st.state !== 'running') break;
      await new Promise(r => setTimeout(r, 400));
    }
    if (st.state === 'error') throw new Error(st.message);
    setProgress(true, null, 1, 'Cargando audio…');
    return st.tid;
  } finally { /* el llamador oculta el progreso */ }
}

async function loadTrackData(tid) {
  const info = await api.get(`/api/track/${tid}`);
  const peaks = Object.fromEntries(Object.entries(info.peaks).map(([k, v]) => [k, Uint8Array.from(v)]));
  delete info.peaks;
  const buf = await player.load(`/api/track/${tid}/mix`);
  S.tracks[tid] = { info, peaks, buf };
  return S.tracks[tid];
}

async function openPath(path, name, mode = 'new') {
  player.stop();
  if (mode === 'new' || !S.proj) showOnly('#empty');
  try {
    const tid = await analyzePath(path, name);
    if (mode === 'add' && S.proj) {
      if (S.tracks[tid]) { setProgress(false); showSource(tid); return toast('Esa canción ya está en el proyecto'); }
      await loadTrackData(tid);
      setProgress(false);
      renderTabs(); showSource(tid);
      const i = T(tid).info, mk = mainInfo().key;
      toast(`«${i.title}» agregada (${i.grid.bpm.toFixed(1)} BPM, ${i.key?.name || '?'}${i.key ? ' · ' + i.key.camelot : ''}). Selecciona compases y usa «Acapella» o «Capa». Se ajusta sola al tempo${mk ? ' y al tono' : ''}.`);
      store.set('proj2:' + S.mainTid, { proj: S.proj, tids: Object.keys(S.tracks), gridKey: gridKey(S.mainTid) });
    } else {
      await startProject(tid);
      setProgress(false);
    }
  } catch (e) {
    setProgress(false); toast(e.message, true);
    showOnly(S.proj ? '#editor' : '#empty');
  }
}

async function startProject(tid) {
  S.tracks = {}; S.mainTid = tid; S.prev = null; S.prevBuf = null; S.selected = null; S.cursor = 0; S.tlCursor = 0; S.prevCursor = 0;
  await loadTrackData(tid);
  const saved = store.get('proj2:' + tid, null);
  let proj = null;
  if (saved && saved.gridKey === gridKey(tid)) {
    for (const t of saved.tids || []) if (t !== tid) { try { await loadTrackData(t); } catch { } }
    proj = saved.proj;
  }
  if (!proj) proj = await api.postJSON(`/api/track/${tid}/template`, { template: 'dj32' });
  S.proj = proj;
  S.history = []; S.future = [];
  showOnly('#editor');
  renderTrackInfo(); renderTabs(); showSource(tid);
  $('#play-prev').disabled = true;
  $('#ex-result').classList.add('hidden');
  changed();
  if (!S.fxLoaded) { S.fxLoaded = true; searchFx(); }
}

function renderTrackInfo() {
  const i = mainInfo();
  $('#t-title').textContent = i.title;
  $('#t-artist').textContent = i.artist || i.filename;
  $('#t-bpm').textContent = i.grid.bpm.toFixed(2);
  $('#t-key').textContent = i.key ? `${i.key.name} · ${i.key.camelot}` : '—';
  $('#t-dur').textContent = fmtTime(i.duration);
  document.title = `${i.title} · Extended Studio`;
}

function renderTabs() {
  const box = $('#src-tabs');
  box.replaceChildren(...Object.keys(S.tracks).map(tid => {
    const i = T(tid).info, main = tid === S.mainTid;
    const d = document.createElement('div');
    d.className = 'tab' + (tid === S.srcTid ? ' active' : '');
    d.innerHTML = `${main ? '<b title="Canción principal">★</b> ' : ''}<span class="t"></span> <small>${i.grid.bpm.toFixed(1)} · ${i.key ? i.key.camelot : '—'}</small>${main ? '' : '<button class="icon x" title="Quitar del proyecto">✕</button>'}`;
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
  const warn = $('#t-warn'), r = t.info.residual_ms;
  warn.classList.toggle('hidden', r < 18);
  warn.textContent = `El tempo de «${t.info.title}» parece variar (desvío ~${Math.round(r)} ms). La grilla puede desalinearse en algunas partes; revisa con 🔔 Clic y ajústala abajo de la onda.`;
  updateSelInfo(); updateMarks(); updateGridBar();
}

// ------------------------------------------------------------------ grilla manual
function updateGridBar() {
  const g = T(S.srcTid)?.info.grid; if (!g) return;
  $('#grid-bpm').value = g.bpm.toFixed(2);
  const st = $('#grid-state');
  st.textContent = g.manual ? 'ajustada a mano' : 'automática';
  st.classList.toggle('manual', !!g.manual);
}
const srcTime = () => (player.isPlaying('src') ? player.time() : S.cursor);

async function gridOp(op, value = 0) {
  const tid = S.srcTid, old = T(tid).info.grid;
  const wasPlaying = player.isPlaying('src'), at = srcTime();
  try {
    const info = await api.postJSON(`/api/track/${tid}/grid`, { op, value });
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
    if (info.snapped != null) { S.cursor = info.snapped; }
    if (wasPlaying) playSrc(at);
    changed();
    toast(info.message || `Grilla: ${g.bpm.toFixed(2)} BPM${g.manual ? ' (ajustada a mano)' : ' (automática)'}`);
  } catch (e) { toast(e.message, true); }
}
$('#bpm-half').onclick = () => gridOp('mult', 0.5);
$('#bpm-double').onclick = () => gridOp('mult', 2);
$('#shift-l').onclick = () => gridOp('shift', -1);
$('#shift-r').onclick = () => gridOp('shift', 1);
$$('[data-nudge]').forEach(b => b.onclick = () => gridOp('nudge', +b.dataset.nudge));
$('#grid-bpm').onchange = e => gridOp('bpm', +e.target.value);
$('#grid-here').onclick = () => gridOp('downbeat', srcTime());
$('#grid-second').onclick = () => gridOp('second', srcTime());
$('#grid-auto').onclick = () => gridOp('auto');

// ------------------------------------------------------------------ metrónomo (clic en cada beat)
const metro = { on: false, until: null, src: null };
$('#metro').onclick = () => { metro.on = !metro.on; metro.until = null; $('#metro').classList.toggle('on', metro.on); };
function clickAt(t, down) {
  const ctx = player.ctx, o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = down ? 1760 : 1100;
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(down ? 0.5 : 0.3, t + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
  o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + 0.05);
}
function beatsBetween(owner, s0, s1) {  // beats (tiempo de la canción/resultado) en [s0, s1)
  const out = [];
  if (owner === 'src') {
    const g = T(S.srcTid).info.grid;
    for (let k = Math.ceil((s0 - g.g0) / g.beat); g.g0 + k * g.beat < s1; k++) out.push([g.g0 + k * g.beat, ((k % 4) + 4) % 4 === 0]);
  } else if (owner === 'prev' && S.prev) {
    const b = S.prev.beats, n = b.length, d = n > 1 ? b[n - 1] - b[n - 2] : 0.6;
    for (let i = 0; i < n + 64; i++) {
      const t = i < n ? b[i] : b[n - 1] + (i - n + 1) * d;
      if (t >= s1) break;
      if (t >= s0) out.push([t, i % 4 === 0]);
    }
  }
  return out;
}
setInterval(() => {
  if (!metro.on || !player.src || !['src', 'prev'].includes(player.owner)) { metro.until = null; return; }
  if (metro.src !== player.src) { metro.src = player.src; metro.until = null; }
  const ctx = player.ctx, now = ctx.currentTime;
  const u = x => player.offset + (x - player.startedAt);          // tiempo "desenrollado"
  let u0 = Math.max(metro.until ?? u(now), u(now)), u1 = u(now + 0.25);
  const lp = player.loop;
  while (u0 < u1) {  // con loop, la canción salta del final al inicio del loop
    let s0 = u0, segEnd = u1, base = 0;
    if (lp && u0 >= lp[1]) { const L = lp[1] - lp[0]; const k = Math.floor((u0 - lp[0]) / L); base = k * L; s0 = u0 - base; }
    if (lp) segEnd = Math.min(u1, lp[1] + base);
    for (const [t, down] of beatsBetween(player.owner, s0, segEnd - base)) clickAt(player.startedAt + (t + base - player.offset), down);
    u0 = segEnd;
  }
  metro.until = u1;
}, 50);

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
function pick(i, mode) { const r = results[i]; $('#results').classList.add('hidden'); $('#q').value = ''; openPath(r.path, r.name, mode); }

// subir / arrastrar
async function uploadFile(f) {
  const mode = S.proj && confirm(`¿Agregar «${f.name}» al proyecto actual (mashup)?\n\nAceptar = agregar · Cancelar = abrir como proyecto nuevo`) ? 'add' : 'new';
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
    const { job } = await api.postJSON('/api/batch', {
      paths: B.list.map(r => r.path), template: $('#b-tpl').value, format: $('#b-format').value,
      outdir: $('#ex-dir').value, suffix: $('#ex-suffix').value, xml: $('#b-xml').checked, normalize: $('#b-norm').checked, lufs: -9,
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
    renderFxGen();
    await loadTemplates();
  } catch (e) { toast('No se pudo conectar con el servidor: ' + e.message, true); }
})();

// para pruebas automáticas
window.__xs = { S, openPath, changed, layout, srcView, timeline, select };
