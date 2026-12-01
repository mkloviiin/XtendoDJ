// Studio de redobles: ver, editar y crear redobles con un secuenciador de bombo y caja.
// - Clic o arrastrar por una fila: poner golpes (con la intensidad elegida arriba).
// - Clic en un golpe: quitarlo. Arrastrar un golpe hacia arriba o abajo, o la rueda: su intensidad.
// - Cada tiempo se divide como uno quiera (negra … fusas), así se arman las aceleraciones.
// Los redobles de la app no se modifican: se guardan como copia propia.
import { $, $$, esc, toast, api, clamp } from './util.js';
import { player } from './player.js';
import { icon as ic } from './icons.js';

const VOICES = [['kick', 'Bombo'], ['snare', 'Caja']];
const DIVS = [[1, 'Negra'], [2, 'Corcheas'], [3, 'Tresillo'], [4, 'Semicorcheas'], [6, 'Seisillo'], [8, 'Fusas']];
const BRUSH = [[0.45, 'Suave'], [0.75, 'Media'], [1.0, 'Fuerte']];
const TYPE_NAME = { kick: 'Bombo', snare: 'Caja', dembow: 'Dembow' };
let ctx = null;
const ST = { patterns: null, cur: null, dirty: false, sounds: { kick: '', snare: '' }, bpm: 95, brush: 0.75, loop: false,
  undo: [], redo: [], playing: false, raf: 0 };

// ---------------------------------------------------------------- patrón ⇄ grilla
// grilla: { len (beats), div[b], cells: Map("voz|beat|k" → intensidad), final: Set(voces) }
function toGrid(p) {
  const len = p.len, div = [], cells = new Map();
  for (let b = 0; b < len; b++) {
    const fr = p.events.filter(e => e[0] >= b - 1e-6 && e[0] < b + 1 - 1e-6).map(e => e[0] - b);
    const fits = n => fr.every(x => Math.abs(x * n - Math.round(x * n)) < 0.03);
    div[b] = fr.length ? [1, 2, 4, 8, 3, 6].find(fits) || 8 : 4;   // si no calza (aceleración pareja), fusas
  }
  for (const [t, v, g] of p.events) {
    const b = Math.min(len - 1, Math.floor(t + 1e-6)), n = div[b];
    cells.set(`${v}|${b}|${clamp(Math.round((t - b) * n), 0, n - 1)}`, g);
  }
  return { len, div, cells, final: new Set(p.final) };
}
function fromGrid(g) {
  const events = [...g.cells].map(([key, vel]) => { const [v, b, k] = key.split('|'); return [+b + +k / g.div[+b], v, vel]; });
  return { len: g.len, events: events.sort((a, b) => a[0] - b[0]), final: [...g.final] };
}
const typeOf = g => {
  const used = new Set([...[...g.cells.keys()].map(k => k.split('|')[0]), ...g.final]);
  return used.has('kick') && used.has('snare') ? 'dembow' : used.has('snare') ? 'snare' : 'kick';
};
const snapshot = () => JSON.stringify({ name: ST.cur.name, len: ST.cur.grid.len, div: ST.cur.grid.div, cells: [...ST.cur.grid.cells], final: [...ST.cur.grid.final] });
function restore(s) {
  const o = JSON.parse(s);
  ST.cur.name = o.name;
  ST.cur.grid = { len: o.len, div: o.div, cells: new Map(o.cells), final: new Set(o.final) };
}
// antes de cada cambio: guardar el estado para poder deshacer
function before() { ST.undo.push(snapshot()); if (ST.undo.length > 100) ST.undo.shift(); ST.redo = []; }
function after() { ST.dirty = true; render(); }

// ---------------------------------------------------------------- abrir
export async function openStudio(context, select = null) {
  ctx = context;
  ST.bpm = Math.round(ctx.S.proj?.bpm || 95);
  ST.sounds = { kick: ctx.preferredSample('kick') || '', snare: ctx.preferredSample('snare') || '' };
  await reload();
  const first = select ? findPattern(select.inst, select.id) : null;
  load(first || ST.patterns.kick[0]);
  $('#studio').showModal();
}
async function reload() {
  const r = await api.get('/api/fills');
  ST.patterns = r.patterns;
  ctx.onTypes(r.fill_types);
}
const findPattern = (inst, id) => (ST.patterns[inst] || []).find(p => p.id === id);
function load(p, fresh = false) {
  stop();
  ST.cur = { id: p.id, builtin: !!p.builtin, name: p.name, inst: p.inst, grid: toGrid(p) };
  ST.dirty = fresh; ST.undo = []; ST.redo = [];
  render();
}
const confirmDiscard = () => !ST.dirty || confirm('Tienes cambios sin guardar en este redoble. ¿Descartarlos?');

// ---------------------------------------------------------------- dibujar
function render() {
  const dlg = $('#studio'), c = ST.cur, g = c.grid, type = typeOf(g);
  const soundOpts = v => [['', ctx.S.mainTid ? 'De la canción' : '(abre una canción o elige un sample)'],
    ...ctx.bySound(ctx.VOICE_RX[v], ctx.S.fxAll).map(x => [x.path, x.name])]
    .map(([val, l]) => `<option value="${esc(val)}" ${val === ST.sounds[v] ? 'selected' : ''}>${esc(l)}</option>`).join('');
  const list = Object.entries(TYPE_NAME).map(([inst, name]) => `
    <div class="st-group"><div class="st-gname">${name}</div>
      ${(ST.patterns[inst] || []).map(p => `<button class="st-item ${c.id === p.id && c.inst === inst ? 'on' : ''}" data-inst="${inst}" data-id="${esc(p.id)}" title="${esc(p.name)}">
        <b>${p.builtin ? esc(p.id) : ic('star', 11)}</b><span>${esc(p.name)}</span><small>${p.len / 4} c.</small></button>`).join('')}
    </div>`).join('');
  const cell = (v, b, k) => {
    const vel = g.cells.get(`${v}|${b}|${k}`), wide = g.div[b] <= 4;
    return `<div class="st-cell ${vel ? 'on ' + v : ''}" data-v="${v}" data-b="${b}" data-k="${k}" title="${vel ? `Intensidad ${Math.round(vel * 100)} % · arrastra para cambiarla, clic para quitarlo` : 'Clic o arrastra para poner golpes'}">
      ${vel ? `<i style="height:${Math.round(clamp(vel, 0.05, 1) * 100)}%"></i>${wide ? `<em>${Math.round(vel * 100)}</em>` : ''}` : ''}</div>`;
  };
  const beat = b => `
    <div class="st-beat ${b % 4 === 0 ? 'bar' : ''}" data-b="${b}">
      <div class="st-bh"><span>${b % 4 === 0 ? `<b>${b / 4 + 1}</b>` : ''}${Math.floor(b / 4) + 1}.${(b % 4) + 1}</span>
        <select class="st-div" data-b="${b}" title="En cuántos golpes se divide este tiempo">${DIVS.map(([n, l]) => `<option value="${n}" ${n === g.div[b] ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      ${VOICES.map(([v]) => `<div class="st-cells">${[...Array(g.div[b]).keys()].map(k => cell(v, b, k)).join('')}</div>`).join('')}
    </div>`;
  dlg.innerHTML = `
    <div class="dlg-head"><h2>${ic('drum', 18)} Studio de redobles</h2><button class="icon" data-x aria-label="Cerrar" title="Cerrar (Esc)">${ic('close', 16)}</button></div>
    <div class="st-body">
      <aside class="st-list">${list}</aside>
      <section class="st-main">
        <div class="st-bar">
          <button class="btn small st-new" title="Un redoble vacío">${ic('plus')} Nuevo</button>
          <button class="btn small st-dup" title="Copia de este redoble para modificarlo">${ic('copy')} Duplicar</button>
          <button class="btn small st-del" ${c.builtin || !c.id ? 'disabled' : ''} title="${c.builtin ? 'Los redobles que trae la app no se borran (puedes duplicarlos y editar la copia)' : 'Borrar este redoble'}">${ic('trash')} Eliminar</button>
          <span class="st-sep"></span>
          <button class="icon st-undo" ${ST.undo.length ? '' : 'disabled'} title="Deshacer (Ctrl+Z)" aria-label="Deshacer">${ic('undo', 16)}</button>
          <button class="icon st-redo" ${ST.redo.length ? '' : 'disabled'} title="Rehacer (Ctrl+Y)" aria-label="Rehacer">${ic('redo', 16)}</button>
          <span class="grow"></span>
          <button class="btn st-save ${ST.dirty ? 'dirty' : ''}" title="Guardar (Ctrl+S)">${ic('save')} ${c.builtin ? 'Guardar como mío' : 'Guardar'}</button>
          ${ctx.S.proj ? `<button class="btn primary st-use" title="Agregarlo donde entra la canción (o en el cursor)">Agregar al arreglo</button>` : ''}
        </div>
        <div class="st-row">
          <input class="st-name" value="${esc(c.name)}" aria-label="Nombre del redoble" spellcheck="false">
          ${ST.dirty ? '<span class="st-dirty" title="Cambios sin guardar">●</span>' : ''}
          <span class="st-type" title="Se define solo: solo bombo, solo caja o los dos (dembow)">${TYPE_NAME[type]}</span>
          <span class="muted small">${c.builtin ? 'Viene con la app · al guardar se crea una copia tuya' : c.id ? 'Tuyo' : 'Nuevo, sin guardar'}</span>
        </div>
        <div class="st-row">
          <button class="btn st-play ${ST.playing ? 'on' : ''}" title="Escuchar (Espacio)">${ST.playing ? `${ic('stop')} Parar` : `${ic('play')} Escuchar`}</button>
          <label class="check small"><input type="checkbox" class="st-loop" ${ST.loop ? 'checked' : ''}> Repetir</label>
          <label class="st-f">BPM <input class="st-bpm" type="number" min="60" max="200" step="1" value="${ST.bpm}"></label>
          <label class="st-f">Largo <select class="st-len">${[1, 2, 3, 4].map(n => `<option value="${n * 4}" ${n * 4 === g.len ? 'selected' : ''}>${n} compás${n > 1 ? 'es' : ''}</option>`).join('')}</select></label>
          <label class="st-f">Bombo <select class="st-snd" data-v="kick">${soundOpts('kick')}</select></label>
          <label class="st-f">Caja <select class="st-snd" data-v="snare">${soundOpts('snare')}</select></label>
        </div>
        <div class="st-row">
          <span class="st-f">Intensidad de los golpes nuevos
            <span class="seg st-brush">${BRUSH.map(([v, l]) => `<button class="btn small ${Math.abs(v - ST.brush) < 0.01 ? 'on' : ''}" data-brush="${v}">${l}</button>`).join('')}</span></span>
          <button class="btn ghost small st-cresc" title="Las intensidades suben parejo de principio a fin">${ic('wand')} Crescendo</button>
          <button class="btn ghost small st-all" title="Todos los golpes a la intensidad elegida">Igualar</button>
          <button class="btn ghost small st-clear">Limpiar</button>
        </div>
        <div class="st-grid">
          <div class="st-voices"><div class="st-bh"></div>${VOICES.map(([, l]) => `<div class="st-vname">${l}</div>`).join('')}</div>
          <div class="st-beats">${[...Array(g.len).keys()].map(beat).join('')}</div>
          <div class="st-final" data-b="${g.len}"><div class="st-bh"><span>Remate</span></div>
            ${VOICES.map(([v]) => `<button class="st-fin ${g.final.has(v) ? 'on ' + v : ''}" data-fin="${v}" title="Golpe fuerte en el «1» donde remata">${g.final.has(v) ? '<i></i>' : ''}</button>`).join('')}</div>
        </div>
        <p class="muted small st-help">Clic o arrastrar por una fila pone golpes · clic en un golpe lo quita · arrastrar un golpe hacia arriba o abajo (o la rueda del mouse) cambia su intensidad · el menú de cada tiempo lo divide en más golpes para acelerar.</p>
      </section>
    </div>`;
  bind();
}

// ---------------------------------------------------------------- acciones
function bind() {
  const dlg = $('#studio'), g = ST.cur.grid;
  $('[data-x]', dlg).onclick = close;
  dlg.oncancel = e => { e.preventDefault(); close(); };
  dlg.onkeydown = onKey;
  $$('.st-item', dlg).forEach(b => b.onclick = () => { if (confirmDiscard()) load(findPattern(b.dataset.inst, b.dataset.id)); });
  $('.st-new', dlg).onclick = () => {
    if (!confirmDiscard()) return;
    load({ id: null, builtin: false, name: 'Mi redoble', inst: 'snare', len: 4, events: [], final: ['snare'] }, true);
  };
  $('.st-dup', dlg).onclick = duplicate;
  $('.st-del', dlg).onclick = remove;
  $('.st-undo', dlg).onclick = undo;
  $('.st-redo', dlg).onclick = redo;
  $('.st-save', dlg).onclick = () => save();
  const use = $('.st-use', dlg); if (use) use.onclick = useInProject;
  $('.st-name', dlg).onchange = e => { before(); ST.cur.name = e.target.value; after(); };
  $('.st-play', dlg).onclick = () => (ST.playing ? stop() : play());
  $('.st-loop', dlg).onchange = e => { ST.loop = e.target.checked; if (ST.playing) play(); };
  $('.st-bpm', dlg).onchange = e => { ST.bpm = clamp(+e.target.value || 95, 60, 200); if (ST.playing) play(); };
  $('.st-len', dlg).onchange = e => {   // el remate (el final) se mantiene: se agregan o quitan compases al comienzo
    before();
    const n = +e.target.value, d = n - g.len, cells = new Map();
    for (const [key, vel] of g.cells) { const [v, b, k] = key.split('|'); if (+b + d >= 0) cells.set(`${v}|${+b + d}|${k}`, vel); }
    Object.assign(g, { len: n, cells, div: [...Array(n).keys()].map(b => g.div[b - d] || 4) }); after();
  };
  $$('.st-snd', dlg).forEach(s => s.onchange = e => { ST.sounds[s.dataset.v] = e.target.value; ctx.remember(s.dataset.v, e.target.value); if (ST.playing) play(); });
  $$('[data-brush]', dlg).forEach(b => b.onclick = () => { ST.brush = +b.dataset.brush; render(); });
  $$('.st-div', dlg).forEach(s => s.onchange = e => {   // nueva división: los golpes del tiempo se reubican
    before();
    const b = +s.dataset.b, n = +e.target.value, old = g.div[b];
    for (const [v] of VOICES) {
      const kept = [];
      for (let k = 0; k < old; k++) { const key = `${v}|${b}|${k}`; if (g.cells.has(key)) { kept.push([k / old, g.cells.get(key)]); g.cells.delete(key); } }
      for (const [x, vel] of kept) g.cells.set(`${v}|${b}|${Math.min(n - 1, Math.round(x * n))}`, vel);
    }
    g.div[b] = n; after();
  });
  $$('[data-fin]', dlg).forEach(c => c.onclick = () => { before(); const v = c.dataset.fin; g.final.has(v) ? g.final.delete(v) : g.final.add(v); after(); });
  $('.st-cresc', dlg).onclick = () => {
    before();
    for (const k of [...g.cells.keys()]) { const [, b, n] = k.split('|'); g.cells.set(k, Math.round((0.4 + 0.6 * (+b + +n / g.div[+b]) / g.len) * 100) / 100); }
    after();
  };
  $('.st-all', dlg).onclick = () => { before(); for (const k of [...g.cells.keys()]) g.cells.set(k, ST.brush); after(); };
  $('.st-clear', dlg).onclick = () => { before(); g.cells.clear(); after(); };
  $$('.st-cell', dlg).forEach(c => {
    c.onpointerdown = e => pointerDown(e, c);
    c.onwheel = e => {
      const key = keyOf(c); if (!g.cells.has(key)) return;
      e.preventDefault(); before();
      g.cells.set(key, Math.round(clamp(g.cells.get(key) + (e.deltaY < 0 ? 0.05 : -0.05), 0.05, 1) * 100) / 100); after();
    };
  });
}
const keyOf = c => `${c.dataset.v}|${c.dataset.b}|${c.dataset.k}`;

// Clic o arrastre sobre la grilla. En un golpe: arrastrar en vertical cambia la intensidad y un clic
// sin moverse lo quita. En una casilla vacía: pone golpes por donde pase el mouse en esa fila.
function pointerDown(e, c) {
  if (e.button !== 0) return;
  e.preventDefault();
  const g = ST.cur.grid, key = keyOf(c), v = c.dataset.v, y0 = e.clientY;
  before();
  if (g.cells.has(key)) {
    const v0 = g.cells.get(key); let moved = false;
    const bar = () => c.querySelector('i'), lbl = () => c.querySelector('em');
    const move = ev => {
      const dy = y0 - ev.clientY;
      if (Math.abs(dy) > 3) moved = true;
      if (!moved) return;
      const vel = Math.round(clamp(v0 + dy / 120, 0.05, 1) * 100) / 100;
      g.cells.set(key, vel);
      if (bar()) bar().style.height = `${Math.round(vel * 100)}%`;
      if (lbl()) lbl().textContent = Math.round(vel * 100);
      c.title = `Intensidad ${Math.round(vel * 100)} %`;
    };
    const up = () => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up);
      if (!moved) g.cells.delete(key);
      after();
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  } else {
    const paint = el => {
      if (!el || !el.classList.contains('st-cell') || el.dataset.v !== v) return;
      const k = keyOf(el); if (g.cells.has(k)) return;
      g.cells.set(k, ST.brush); el.classList.add('on', v);
      el.innerHTML = `<i style="height:${Math.round(ST.brush * 100)}%"></i>`;
    };
    paint(c);
    const move = ev => paint(document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.st-cell'));
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); after(); };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  }
}

function undo() { if (!ST.undo.length) return; ST.redo.push(snapshot()); restore(ST.undo.pop()); ST.dirty = true; render(); }
function redo() { if (!ST.redo.length) return; ST.undo.push(snapshot()); restore(ST.redo.pop()); ST.dirty = true; render(); }

function onKey(e) {
  if (e.target.closest('input, select')) return;
  const k = e.key.toLowerCase();
  if (e.code === 'Space') { e.preventDefault(); ST.playing ? stop() : play(); }
  else if ((e.ctrlKey || e.metaKey) && k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
  else if ((e.ctrlKey || e.metaKey) && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); redo(); }
  else if ((e.ctrlKey || e.metaKey) && k === 's') { e.preventDefault(); save(); }
}

function close() {
  if (!confirmDiscard()) return;
  stop(); $('#studio').close();
}

// ---------------------------------------------------------------- escuchar (con marca de dónde va)
function payload() { return { ...fromGrid(ST.cur.grid), id: ST.cur.builtin ? null : ST.cur.id, name: ST.cur.name }; }
async function play() {
  try {
    const r = await api.post('/api/fills/preview', { pattern: payload(), bpm: ST.bpm, kick_path: ST.sounds.kick || null,
      snare_path: ST.sounds.snare || null, tid: ctx.S.mainTid || null, tail_beats: ST.loop ? 4 : 1.5 });
    const buf = await player.decode(await r.arrayBuffer()), beat = 60 / ST.bpm, len = ST.cur.grid.len;
    player.play(buf, 'studio', 0, ST.loop ? [0, (len + 4) * beat] : null);
    ST.playing = true; render(); follow();
  } catch (e) { toast(e.message, true); }
}
function stop() {
  cancelAnimationFrame(ST.raf);
  if (player.isPlaying('studio')) player.stop();
  if (ST.playing) { ST.playing = false; if ($('#studio').open) render(); }
}
function follow() {
  cancelAnimationFrame(ST.raf);
  const tick = () => {
    if (!player.isPlaying('studio')) { stop(); return; }
    const b = Math.floor(player.time() / (60 / ST.bpm));
    $$('#studio .now').forEach(x => x.classList.remove('now'));
    const col = b < ST.cur.grid.len ? $(`#studio .st-beat[data-b="${b}"]`) : b === ST.cur.grid.len ? $('#studio .st-final') : null;
    if (col) col.classList.add('now');
    ST.raf = requestAnimationFrame(tick);
  };
  ST.raf = requestAnimationFrame(tick);
}

// ---------------------------------------------------------------- guardar, duplicar, borrar, usar
async function save(nameOverride = null, asNew = false) {
  const c = ST.cur;
  let name = (nameOverride || c.name || '').trim() || 'Mi redoble';
  if (c.builtin && !nameOverride) { const orig = findPattern(c.inst, c.id); if (orig && name === orig.name) name += ' (mío)'; }
  try {
    const r = await api.postJSON('/api/fills', { ...payload(), id: asNew || c.builtin ? null : c.id, name });
    ctx.onTypes(r.fill_types);
    await reload();
    load(findPattern(r.pattern.inst, r.pattern.id));
    toast(`Redoble «${r.pattern.name}» guardado en ${TYPE_NAME[r.pattern.inst]}`);
    return true;
  } catch (e) { toast(e.message, true); return false; }
}
// copia guardada al tiro (con los cambios que tenga), lista para modificar
const duplicate = () => save(`${(ST.cur.name || 'Mi redoble').replace(/ \((mío|copia)\)$/, '')} (copia)`, true);

async function remove() {
  const c = ST.cur;
  if (c.builtin || !c.id) return;
  if (!confirm(`¿Eliminar el redoble «${c.name}»? Los remates del arreglo que lo usan pasan al patrón por defecto.`)) return;
  try {
    const r = await api.del(`/api/fills/${encodeURIComponent(c.id)}`);
    ctx.onTypes(r.fill_types);
    await reload();
    ST.dirty = false;
    load(ST.patterns[c.inst]?.[0] || ST.patterns.kick[0]);
    toast(`Redoble «${c.name}» eliminado`);
  } catch (e) { toast(e.message, true); }
}

async function useInProject() {
  if (ST.dirty && !(await save())) return;
  const p = ST.cur;
  stop(); $('#studio').close();
  ctx.addFill(p.inst, p.id, p.grid.len / 4);
}
