// Línea de tiempo del resultado: carriles Principal / Capas / FX / Resultado
import { snapBeats, snapStep } from './util.js';
const LANE = { ruler: 22, io: 34, main: 40, layerRow: 24, fxRow: 20, wave: 58, gap: 4, label: 0 };
const isIO = it => it.kind === 'main' && (it.list === 'intro' || it.list === 'outro');  // carril Intro / Outro

export class Timeline {
  constructor(el, opts) {
    this.el = el; this.o = opts;
    el.classList.add('wave', 'timeline');
    this.canvas = document.createElement('canvas');
    this.scroller = document.createElement('div'); this.scroller.className = 'scroller';
    this.inner = document.createElement('div'); this.inner.className = 'inner';
    this.scroller.append(this.inner); el.append(this.canvas, this.scroller);
    // pad: espacio visible antes del compás 1 (para soltar efectos que suenan antes de la canción)
    // editKey: bloque en modo edición (doble clic) cuyos bordes se pueden estirar
    Object.assign(this, { items: [], tm: null, duration: 60, peaks: null, rate: 100, stale: false, selectedKey: null, editKey: null, cursor: 0, pre: 0, pad: 0, playhead: null, zoom: 1, w: 0, drag: null, layerRows: 1, fxRows: 1 });
    this.scroller.addEventListener('scroll', () => this.draw());
    this.scroller.addEventListener('mousedown', e => this.onDown(e));
    this.scroller.addEventListener('dblclick', e => {
      const r = this.scroller.getBoundingClientRect();
      const h = this.hitInfo(e.clientX - r.left, e.clientY - r.top);
      const it = h?.it;
      if (!it || !(it.resizable?.left || it.resizable?.right)) return;
      this.editKey = this.editKey === it.key ? null : it.key;
      this.o.onEdit?.(this.editKey ? it : null);
      this.draw();
    });
    this.scroller.addEventListener('mousemove', e => {  // cursor según lo que hay debajo
      if (this.drag) return;
      const r = this.scroller.getBoundingClientRect();
      const h = this.hitInfo(e.clientX - r.left, e.clientY - r.top);
      this.scroller.style.cursor = !h ? 'default' : h.mode.startsWith('fade') ? 'col-resize' : h.mode !== 'move' ? 'ew-resize' : h.it.draggable ? 'grab' : 'pointer';
    });
    this.scroller.addEventListener('wheel', e => {
      if (!e.ctrlKey) return; e.preventDefault();
      const x = e.clientX - this.scroller.getBoundingClientRect().left, t = this.xToT(x);
      this.zoom = Math.min(40, Math.max(1, this.zoom * (e.deltaY < 0 ? 1.2 : 1 / 1.2)));
      this.updateInner(); this.scroller.scrollLeft = (t + this.pad) * this.pps - x; this.draw();
    }, { passive: false });
    new ResizeObserver(() => this.resize()).observe(el);
  }
  get pps() { return Math.max(0.5, (this.w - 2) / Math.max(1, this.duration + this.pad)) * this.zoom; }
  lanes() {
    let y = LANE.ruler;
    const io = [y, LANE.io]; y += LANE.io + LANE.gap;
    const main = [y, LANE.main]; y += LANE.main + LANE.gap;
    const layer = [y, Math.max(1, this.layerRows) * LANE.layerRow]; y += layer[1] + LANE.gap;
    const fx = [y, Math.max(1, this.fxRows) * LANE.fxRow]; y += fx[1] + LANE.gap;
    const wave = [y, LANE.wave]; y += LANE.wave + 2;
    return { io, main, layer, fx, wave, H: y };
  }
  get H() { return this.lanes().H; }
  resize() {
    const dpr = devicePixelRatio || 1, w = this.el.clientWidth, h = this.H;
    if (!w) return;
    this.w = w; this.canvas.width = w * dpr; this.canvas.height = h * dpr;
    this.canvas.style.width = w + 'px'; this.canvas.style.height = h + 'px';
    this.el.style.height = (h + 12) + 'px';
    this.updateInner(); this.draw();
  }
  updateInner() { this.inner.style.width = Math.ceil((this.duration + this.pad) * this.pps) + 'px'; }
  set(model) {
    Object.assign(this, model);
    const assign = kind => {
      const rows = [];
      for (const it of this.items.filter(i => (i.lane || i.kind) === kind).sort((a, b) => a.t0 - b.t0)) {
        let r = rows.findIndex(end => end <= it.t0 + 1e-3);
        if (r < 0) { r = rows.length; rows.push(0); }
        rows[r] = it.t1; it.row = r;
      }
      return Math.max(1, rows.length);
    };
    const lr = assign('layer'), fr = assign('fx');
    const changed = lr !== this.layerRows || fr !== this.fxRows;
    this.layerRows = lr; this.fxRows = fr;
    if (changed) this.resize(); else { this.updateInner(); this.draw(); }
  }
  xToT(x) { return (this.scroller.scrollLeft + x) / this.pps - this.pad; }
  tToX(t) { return (t + this.pad) * this.pps - this.scroller.scrollLeft; }
  follow(t) { const x = this.tToX(t); if (this.zoom > 1 && (x > this.w * 0.92 || x < 0)) this.scroller.scrollLeft = Math.max(0, (t + this.pad) * this.pps - this.w * 0.1); }
  rectOf(it) {
    const L = this.lanes();
    let y, h;
    if (isIO(it)) [y, h] = L.io;
    else if (it.kind === 'main') [y, h] = L.main;
    else if ((it.lane || it.kind) === 'layer') { y = L.layer[0] + it.row * LANE.layerRow; h = LANE.layerRow - 2; }
    else { y = L.fx[0] + it.row * LANE.fxRow; h = LANE.fxRow - 2; }
    let t0 = it.t0, t1 = it.t1;
    const d = this.drag && this.drag.item === it ? this.drag : null;
    if (d) {
      if (d.mode === 'move') { t0 += d.dt; t1 += d.dt; }
      else if (d.mode === 'left') t0 = Math.min(t0 + d.dt, t1 - 0.05);
      else if (d.mode === 'right') t1 = Math.max(t1 + d.dt, t0 + 0.05);
    }
    const x0 = this.tToX(t0), x1 = Math.max(x0 + 6, this.tToX(t1));
    return { x0, x1, y, h };
  }
  // fades del elemento en segundos (con el arrastre en curso), sin pasarse del largo del bloque
  fadeOf(it) {
    let fi = it.fade?.in || 0, fo = it.fade?.out || 0;
    const d = this.drag && this.drag.item === it ? this.drag : null, len = Math.max(0.01, it.t1 - it.t0);
    if (d?.mode === 'fadein') fi = Math.min(Math.max(0, fi + d.dt), len - fo);
    if (d?.mode === 'fadeout') fo = Math.min(Math.max(0, fo - d.dt), len - fi);
    return { in: fi, out: fo };
  }
  laneAt(y) {
    const L = this.lanes();
    if (y >= L.io[0] - 2 && y < L.io[0] + L.io[1] + 2) return 'io';
    if (y >= L.main[0] - 2 && y < L.main[0] + L.main[1] + 2) return 'main';
    return null;
  }
  // Dónde queda un bloque principal al soltarlo: el carril decide la sección (CANCIÓN → canción;
  // INTRO / OUTRO → intro si es antes de la canción, outro si es después) y el tiempo, la posición.
  dropTarget(it, p, lane) {
    const mains = this.items.filter(i => i.kind === 'main' && i !== it);
    let list = it.list;
    if (lane === 'main') list = 'song';
    else if (lane === 'io') {
      const songs = mains.filter(i => i.list === 'song');
      const songStart = songs.length ? songs[0].t0 : (it.list === 'song' ? it.t0 : Infinity);
      list = p < songStart ? 'intro' : 'outro';
    }
    const same = mains.filter(i => i.list === list);
    let index = same.findIndex(i => p < (i.t0 + i.t1) / 2);
    if (index < 0) index = same.length;
    let t;
    if (same.length) t = index < same.length ? same[index].t0 : same[same.length - 1].t1;
    else if (list === 'intro') t = 0;
    else if (list === 'song') t = mains.filter(i => i.list === 'intro').at(-1)?.t1 ?? 0;
    else t = mains.filter(i => i.list !== 'outro').at(-1)?.t1 ?? 0;
    return { list, index, t };
  }
  // Qué hay bajo el puntero: un borde para redimensionar o el cuerpo de un elemento
  hitInfo(x, y) {
    // Primero el elemento bajo el puntero (así, entre dos bloques pegados, cada lado del borde
    // corresponde a su propio bloque). Los bordes solo se estiran en el bloque en modo edición.
    const items = [...this.items].reverse();
    const under = it => { const r = this.rectOf(it); return y >= r.y && y <= r.y + r.h && x >= r.x0 && x < r.x1; };
    const edgeOf = (it, slack) => {
      if (it.key !== this.editKey) return null;
      const r = this.rectOf(it), E = Math.max(4, Math.min(9, (r.x1 - r.x0) / 3));
      if (y < r.y || y > r.y + r.h) return null;
      if (it.resizable?.left && x >= r.x0 - slack && x <= r.x0 + E) return { it, mode: 'left' };
      if (it.resizable?.right && x >= r.x1 - E && x <= r.x1 + slack) return { it, mode: 'right' };
      return null;
    };
    const ed0 = this.items.find(i => i.key === this.editKey);
    if (ed0?.fade) {   // tiradores de fade: el cuadradito de arriba, donde termina el fade de entrada o empieza el de salida
      const r = this.rectOf(ed0), f = this.fadeOf(ed0);
      if (y >= r.y - 3 && y <= r.y + 9) {
        if (Math.abs(x - (r.x0 + f.in * this.pps)) <= 6) return { it: ed0, mode: 'fadein' };
        if (Math.abs(x - (r.x1 - f.out * this.pps)) <= 6) return { it: ed0, mode: 'fadeout' };
      }
    }
    const it = items.find(under);
    if (it) return edgeOf(it, 0) || { it, mode: 'move' };
    const ed = this.items.find(i => i.key === this.editKey);
    return ed ? edgeOf(ed, 5) : null;  // justo fuera de un borde del bloque en edición
  }
  onDown(e) {
    if (e.button !== 0) return;
    const rect = this.scroller.getBoundingClientRect(), x0 = e.clientX - rect.left, y0 = e.clientY - rect.top;
    if (y0 > this.H) return;
    const h = this.hitInfo(x0, y0);
    if (this.editKey && h?.it.key !== this.editKey) { this.editKey = null; this.o.onEdit?.(null); }  // salir del modo edición
    const canDrag = h && (h.mode !== 'move' || h.it.draggable);
    let moved = false;
    const move = ev => {
      const dx = ev.clientX - rect.left - x0;
      if (Math.abs(dx) > 3) moved = true;
      if (moved && canDrag) {
        this.drag = { item: h.it, mode: h.mode, dt: dx / this.pps, pointer: this.xToT(ev.clientX - rect.left), lane: this.laneAt(ev.clientY - rect.top) };
        this.scroller.style.cursor = h.mode === 'move' ? 'grabbing' : h.mode.startsWith('fade') ? 'col-resize' : 'ew-resize';
        this.draw();
      }
    };
    const up = () => {
      removeEventListener('mousemove', move); removeEventListener('mouseup', up);
      if (moved && canDrag && this.drag) {
        const { item: it, mode, dt, pointer, lane } = this.drag;
        if (mode === 'fadein' || mode === 'fadeout') {
          const f = this.fadeOf(it); this.drag = null;
          this.o.onFade?.(it, mode === 'fadein' ? 'in' : 'out', mode === 'fadein' ? f.in : f.out);
          return;
        }
        this.drag = null;
        if (mode === 'move') this.o.onMove?.(it, it.t0 + dt, it.kind === 'main' ? this.dropTarget(it, pointer, lane) : pointer);
        else this.o.onResize?.(it, mode, mode === 'left' ? it.t0 + dt : it.t1 + dt);
      } else if (h) this.o.onSelect?.(h.it);
      else { this.cursor = Math.max(-this.pad, this.xToT(x0)); this.o.onCursor?.(this.cursor); this.draw(); }
    };
    addEventListener('mousemove', move); addEventListener('mouseup', up);
  }
  draw() {
    const c = this.canvas.getContext('2d'), dpr = devicePixelRatio || 1, W = this.w, L = this.lanes(), H = L.H;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = '#0d0d0f'; c.fillRect(0, 0, W, H);
    c.fillStyle = '#0a0a0b'; c.fillRect(0, 0, W, LANE.ruler);
    for (const [k, [y, h]] of Object.entries({ io: L.io, main: L.main, layer: L.layer, fx: L.fx, wave: L.wave })) {
      c.fillStyle = '#ffffff04'; c.fillRect(0, y, W, h);
    }
    if (!this.tm) return;
    const tm = this.tm;
    {  // zona antes del compás 1: ahí se sueltan los efectos que suenan antes de la canción
      const x0 = this.tToX(-this.pad), x1 = this.tToX(this.pre);
      c.fillStyle = '#e2462e12'; c.fillRect(x0, 0, x1 - x0, H);
      c.fillStyle = '#ff8a75'; c.font = '600 11px "Barlow Condensed", system-ui'; c.textBaseline = 'top';
      if (x1 - x0 > 46) c.fillText(x1 - x0 > 90 ? 'antes del inicio' : 'antes', x0 + 4, 3);
    }
    // grilla
    const totalBeats = Math.ceil(tm.beatAt(this.duration));
    const avgBarPx = this.pps * (this.duration / Math.max(1, totalBeats / 4));
    let lab = 1; while (avgBarPx * lab < 34) lab *= 2;
    let step = 1; while (avgBarPx * step < 5) step *= 2;
    c.font = '10px "JetBrains Mono", ui-monospace, monospace'; c.textBaseline = 'top';
    const b0 = Math.max(0, Math.floor(tm.beatAt(this.xToT(0)) / 4) - 1), b1 = Math.ceil(tm.beatAt(this.xToT(W)) / 4) + 1;
    // beats (y subdivisiones del snap) cuando hay zoom suficiente: grises y finos
    const beatPx = avgBarPx / 4, sub = snapStep() && snapStep() < 1 ? snapStep() : 1, zoomed = beatPx >= 10;
    if (zoomed) {
      const k0 = b0 * 4, k1 = b1 * 4, d = beatPx * sub >= 8 ? sub : 1;
      for (let k = k0; k <= k1; k += d) {
        if (Math.abs(k % 4) < 1e-9) continue;
        const x = Math.round(this.tToX(tm.time(k))) + .5, onBeat = Math.abs(k - Math.round(k)) < 1e-9;
        c.strokeStyle = onBeat ? '#ffffff1a' : '#ffffff0b';
        c.beginPath(); c.moveTo(x, LANE.ruler - (onBeat ? 3 : 1)); c.lineTo(x, H); c.stroke();
      }
    }
    // compases: naranja, más gruesos los de cada 4 y 16 (o todos, con zoom)
    for (let n = b0; n <= b1; n++) {
      const mid = n % 4 === 0, major = n % 16 === 0;
      if (n % step && !mid) continue;
      const x = Math.round(this.tToX(tm.time(n * 4)));
      const [col, w] = major ? ['#ff7a24cc', 2] : zoomed ? ['#ff6a13aa', 1.5] : mid ? ['#ff6a1370', 1.5] : ['#ff6a1333', 1];
      c.fillStyle = col; c.fillRect(x - w / 2, LANE.ruler - (mid ? 8 : 4), w, H);
      if (n % lab === 0) { c.fillStyle = major ? '#ededee' : '#a5a5ad'; c.fillText(String(n + 1), x + 4, 4); }
    }
    // cambios de tempo
    let lastBpm = null, lastX = -999;
    c.fillStyle = '#ffb02e';
    for (let n = 0; n * 4 < tm.mainBeats; n++) {
      const bpm = tm.bpms[n * 4];
      if (lastBpm === null || Math.abs(bpm - lastBpm) > 0.05) {
        const x = this.tToX(tm.time(n * 4));
        if (n > 0 && x - lastX > 44 && x > 0 && x < W) { c.fillText(`${bpm.toFixed(1)}`, x + 3, 12); lastX = x; }
        lastBpm = bpm;
      }
    }
    // onda del resultado
    if (this.peaks) {
      const [y, h] = L.wave, pk = this.peaks;
      c.fillStyle = this.stale ? '#8f8f9855' : '#a5a5ad';
      for (let x = 0; x < W; x++) {
        let i0 = Math.floor(this.xToT(x) * this.rate), i1 = Math.floor(this.xToT(x + 1) * this.rate);
        if (i1 <= i0) i1 = i0 + 1; if (i1 <= 0 || i0 >= pk.length) continue;
        i0 = Math.max(0, i0); i1 = Math.min(pk.length, i1);
        let m = 0; for (let i = i0; i < i1; i++) if (pk[i] > m) m = pk[i];
        const a = m / 255 * h / 2; c.fillRect(x, y + h / 2 - a, 1, Math.max(1, a * 2));
      }
    } else {
      c.fillStyle = '#8f8f98'; c.font = '12px Barlow, system-ui'; c.textBaseline = 'middle';
      c.fillText('Genera la vista previa para ver y escuchar el resultado', 10, L.wave[0] + L.wave[1] / 2);
    }
    // elementos
    c.textBaseline = 'top';
    for (const it of this.items) {
      const r = this.rectOf(it);
      if (it.lead > 0) {  // compás 0 de la canción: suena encima del final del bloque anterior
        const xl = r.x0 - it.lead * this.pps;
        c.fillStyle = it.color + '30'; c.fillRect(xl, r.y, r.x0 - xl, r.h);
        c.strokeStyle = it.color; c.setLineDash([3, 3]); c.strokeRect(xl + .5, r.y + .5, r.x0 - xl - 1, r.h - 1); c.setLineDash([]);
      }
      if (r.x1 < 0 || r.x0 > W) continue;
      const sel = this.selectedKey === it.key;
      // base sólida (la grilla no se ve a través del bloque) y encima el color de la sección
      c.fillStyle = '#141416'; c.fillRect(r.x0, r.y, r.x1 - r.x0, r.h);
      c.fillStyle = it.color + (sel ? '8c' : '5c'); c.fillRect(r.x0, r.y, r.x1 - r.x0, r.h);
      c.fillStyle = it.color; c.fillRect(r.x0, r.y, 3, r.h);
      const editing = this.editKey === it.key;
      if (sel || editing) {
        c.strokeStyle = editing ? '#ffb02e' : '#ff6a13'; c.lineWidth = 1.5;
        if (editing) c.setLineDash([5, 3]);
        c.strokeRect(r.x0 + .75, r.y + .75, r.x1 - r.x0 - 1.5, r.h - 1.5);
        c.setLineDash([]); c.lineWidth = 1;
      }
      if (it.fade) {  // fades: se oscurece lo que el fade le quita al volumen y se dibuja la curva
        const f = this.fadeOf(it), xi = r.x0 + f.in * this.pps, xo = r.x1 - f.out * this.pps, yb = r.y + r.h, yt = r.y + 1;
        const ramp = (xa, xb, up) => {
          const n = Math.max(2, Math.ceil(Math.abs(xb - xa) / 3)), pts = [];
          for (let k = 0; k <= n; k++) {
            const t = k / n, g = (1 - Math.cos(Math.PI * (up ? t : 1 - t))) / 2;
            pts.push([xa + (xb - xa) * t, yb - (yb - yt) * g]);
          }
          c.fillStyle = '#0a0a0bb8'; c.beginPath(); c.moveTo(xa, yt); pts.forEach(([px, py]) => c.lineTo(px, py)); c.lineTo(xb, yt); c.closePath(); c.fill();
          c.strokeStyle = '#ededeecc'; c.lineWidth = 1.2; c.beginPath(); pts.forEach(([px, py], k) => (k ? c.lineTo(px, py) : c.moveTo(px, py))); c.stroke(); c.lineWidth = 1;
        };
        if (f.in > 0.001) ramp(r.x0, xi, true);
        if (f.out > 0.001) ramp(xo, r.x1, false);
        if (editing) { c.fillStyle = '#ededee'; c.fillRect(xi - 3, r.y + 1, 6, 6); c.fillRect(xo - 3, r.y + 1, 6, 6); }
      }
      if (editing) {  // tiradores de los bordes que se pueden estirar
        c.fillStyle = '#ffb02e';
        if (it.resizable?.left) c.fillRect(r.x0, r.y + (it.fade ? 8 : 2), 4, r.h - (it.fade ? 10 : 4));
        if (it.resizable?.right) c.fillRect(r.x1 - 4, r.y + (it.fade ? 8 : 2), 4, r.h - (it.fade ? 10 : 4));
      }
      c.save(); c.beginPath(); c.rect(r.x0, r.y, r.x1 - r.x0, r.h); c.clip();
      c.fillStyle = '#ededee'; c.font = `600 ${it.kind === 'main' ? 12 : 11}px Barlow, system-ui`;
      c.fillText(it.label, Math.max(r.x0, 0) + 5, r.y + 3);
      if (it.sub && it.kind === 'main') { c.fillStyle = '#a5a5ad'; c.font = '11px Barlow, system-ui'; c.fillText(it.sub, Math.max(r.x0, 0) + 5, r.y + (isIO(it) ? 17 : 20)); }
      // repeticiones
      if (it.reps > 1) {
        c.strokeStyle = it.color + '77';
        for (let k = 1; k < it.reps; k++) { const x = Math.round(r.x0 + (r.x1 - r.x0) * k / it.reps) + .5; c.beginPath(); c.moveTo(x, r.y + r.h - 6); c.lineTo(x, r.y + r.h); c.stroke(); }
      }
      c.restore();
    }
    // al arrastrar un bloque principal: dónde va a quedar
    if (this.drag && this.drag.mode === 'move' && this.drag.item.kind === 'main') {
      const it = this.drag.item, tg = this.dropTarget(it, this.drag.pointer, this.drag.lane);
      c.font = '600 11px "Barlow Condensed", system-ui'; c.textBaseline = 'bottom';
      const tag = (txt, x, y) => {
        c.fillStyle = '#0a0a0be0'; c.fillRect(x, y - 1, c.measureText(txt).width + 8, 14);
        c.fillStyle = '#ffffff'; c.fillText(txt, x + 4, y + 12);
      };
      if (tg.list === it.list && tg.index === it.index) {  // mismo lugar: se ajusta el solape
        if (it.prevEnd != null) {
          const n = Math.max(-64, Math.min(it.prevLen / 4, snapBeats(it.prevEnd - this.tm.beatAt(it.t0 + this.drag.dt)) / 4));
          const r = this.rectOf(it);
          tag(n > 0 ? `Entra ${+n.toFixed(2)} c. antes` : n < 0 ? `Silencio de ${+(-n).toFixed(2)} c.` : 'Pegado a lo anterior', Math.max(2, r.x0 + 4), r.y - 14);
        }
      } else {
        const [ly, lh] = tg.list === 'song' ? L.main : L.io, x = Math.round(this.tToX(tg.t));
        c.fillStyle = '#ffffff'; c.fillRect(x - 1, ly - 3, 3, lh + 6);
        tag({ intro: 'Intro', song: 'Canción', outro: 'Outro' }[tg.list], x + 4, ly - 1);
      }
    }
    // etiquetas de carril
    c.font = '600 11px "Barlow Condensed", system-ui'; c.textBaseline = 'top';
    for (const [name, [y]] of [['INTRO / OUTRO', L.io], ['CANCIÓN', L.main], ['CAPAS', L.layer], ['FX', L.fx], ['RESULTADO', L.wave]]) {
      const w = c.measureText(name).width + 8;
      c.fillStyle = '#0a0a0be0'; c.fillRect(W - w - 4, y + 2, w, 14);
      c.fillStyle = '#8f8f98'; c.fillText(name, W - w, y + 4);
    }
    // cursor y playhead
    const xc = Math.round(this.tToX(this.cursor));
    c.fillStyle = '#ff6a1399'; c.fillRect(xc, LANE.ruler, 1, H);
    if (this.playhead != null) {
      const x = Math.round(this.tToX(this.playhead));
      c.fillStyle = '#ffffff'; c.fillRect(x, 0, 1.5, H);
      c.beginPath(); c.moveTo(x - 5, 0); c.lineTo(x + 6, 0); c.lineTo(x + .5, 7); c.fill();
    }
  }
}
