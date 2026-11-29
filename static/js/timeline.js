// Línea de tiempo del resultado: carriles Principal / Capas / FX / Resultado
const LANE = { ruler: 22, main: 40, layerRow: 24, fxRow: 20, wave: 58, gap: 4, label: 0 };

export class Timeline {
  constructor(el, opts) {
    this.el = el; this.o = opts;
    el.classList.add('wave', 'timeline');
    this.canvas = document.createElement('canvas');
    this.scroller = document.createElement('div'); this.scroller.className = 'scroller';
    this.inner = document.createElement('div'); this.inner.className = 'inner';
    this.scroller.append(this.inner); el.append(this.canvas, this.scroller);
    Object.assign(this, { items: [], tm: null, duration: 60, peaks: null, rate: 100, stale: false, selectedKey: null, cursor: 0, pre: 0, playhead: null, zoom: 1, w: 0, drag: null, layerRows: 1, fxRows: 1 });
    this.scroller.addEventListener('scroll', () => this.draw());
    this.scroller.addEventListener('mousedown', e => this.onDown(e));
    this.scroller.addEventListener('wheel', e => {
      if (!e.ctrlKey) return; e.preventDefault();
      const x = e.clientX - this.scroller.getBoundingClientRect().left, t = this.xToT(x);
      this.zoom = Math.min(40, Math.max(1, this.zoom * (e.deltaY < 0 ? 1.2 : 1 / 1.2)));
      this.updateInner(); this.scroller.scrollLeft = t * this.pps - x; this.draw();
    }, { passive: false });
    new ResizeObserver(() => this.resize()).observe(el);
  }
  get pps() { return Math.max(0.5, (this.w - 2) / Math.max(1, this.duration)) * this.zoom; }
  lanes() {
    let y = LANE.ruler;
    const main = [y, LANE.main]; y += LANE.main + LANE.gap;
    const layer = [y, Math.max(1, this.layerRows) * LANE.layerRow]; y += layer[1] + LANE.gap;
    const fx = [y, Math.max(1, this.fxRows) * LANE.fxRow]; y += fx[1] + LANE.gap;
    const wave = [y, LANE.wave]; y += LANE.wave + 2;
    return { main, layer, fx, wave, H: y };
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
  updateInner() { this.inner.style.width = Math.ceil(this.duration * this.pps) + 'px'; }
  set(model) {
    Object.assign(this, model);
    const assign = kind => {
      const rows = [];
      for (const it of this.items.filter(i => i.kind === kind).sort((a, b) => a.t0 - b.t0)) {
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
  xToT(x) { return (this.scroller.scrollLeft + x) / this.pps; }
  tToX(t) { return t * this.pps - this.scroller.scrollLeft; }
  follow(t) { const x = this.tToX(t); if (this.zoom > 1 && (x > this.w * 0.92 || x < 0)) this.scroller.scrollLeft = Math.max(0, t * this.pps - this.w * 0.1); }
  rectOf(it) {
    const L = this.lanes();
    let y, h;
    if (it.kind === 'main') [y, h] = L.main;
    else if (it.kind === 'layer') { y = L.layer[0] + it.row * LANE.layerRow; h = LANE.layerRow - 2; }
    else { y = L.fx[0] + it.row * LANE.fxRow; h = LANE.fxRow - 2; }
    const dt = this.drag && this.drag.item === it ? this.drag.dt : 0;
    const x0 = this.tToX(it.t0 + dt), x1 = Math.max(x0 + 6, this.tToX(it.t1 + dt));
    return { x0, x1, y, h };
  }
  hit(x, y) {
    for (const it of [...this.items].reverse()) {
      const r = this.rectOf(it);
      if (x >= r.x0 && x <= r.x1 && y >= r.y && y <= r.y + r.h) return it;
    }
    return null;
  }
  onDown(e) {
    if (e.button !== 0) return;
    const rect = this.scroller.getBoundingClientRect(), x0 = e.clientX - rect.left, y0 = e.clientY - rect.top;
    if (y0 > this.H) return;
    const it = this.hit(x0, y0);
    let moved = false;
    const draggable = it && it.kind !== 'main';
    const move = ev => {
      const dx = ev.clientX - rect.left - x0;
      if (Math.abs(dx) > 3) moved = true;
      if (moved && draggable) { this.drag = { item: it, dt: dx / this.pps }; this.draw(); }
    };
    const up = () => {
      removeEventListener('mousemove', move); removeEventListener('mouseup', up);
      if (moved && draggable) {
        const t0 = it.t0 + this.drag.dt; this.drag = null;
        this.o.onMove?.(it, Math.max(0, t0));
      } else if (it) this.o.onSelect?.(it);
      else { this.cursor = Math.max(0, this.xToT(x0)); this.o.onCursor?.(this.cursor); this.draw(); }
    };
    addEventListener('mousemove', move); addEventListener('mouseup', up);
  }
  draw() {
    const c = this.canvas.getContext('2d'), dpr = devicePixelRatio || 1, W = this.w, L = this.lanes(), H = L.H;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = '#0d1117'; c.fillRect(0, 0, W, H);
    c.fillStyle = '#0a0d12'; c.fillRect(0, 0, W, LANE.ruler);
    for (const [k, [y, h]] of Object.entries({ main: L.main, layer: L.layer, fx: L.fx, wave: L.wave })) {
      c.fillStyle = '#ffffff04'; c.fillRect(0, y, W, h);
    }
    if (!this.tm) return;
    const tm = this.tm;
    if (this.pre > 0) {  // efectos que suenan antes del compás 1
      const x0 = this.tToX(0), x1 = this.tToX(this.pre);
      c.fillStyle = '#a78bfa12'; c.fillRect(x0, 0, x1 - x0, H);
      c.fillStyle = '#a78bfa'; c.font = '10px system-ui'; c.textBaseline = 'top';
      if (x1 - x0 > 70) c.fillText('antes del inicio', x0 + 4, 3);
    }
    // grilla
    const totalBeats = Math.ceil(tm.beatAt(this.duration));
    const avgBarPx = this.pps * (this.duration / Math.max(1, totalBeats / 4));
    let lab = 1; while (avgBarPx * lab < 34) lab *= 2;
    let step = 1; while (avgBarPx * step < 5) step *= 2;
    c.font = '10px system-ui'; c.textBaseline = 'top';
    const b0 = Math.max(0, Math.floor(tm.beatAt(this.xToT(0)) / 4) - 1), b1 = Math.ceil(tm.beatAt(this.xToT(W)) / 4) + 1;
    for (let n = b0; n <= b1; n++) {
      const mid = n % 4 === 0, major = n % 16 === 0;
      if (n % step && !mid) continue;
      const x = Math.round(this.tToX(tm.time(n * 4))) + .5;
      c.strokeStyle = major ? '#ffffff40' : mid ? '#ffffff1e' : '#ffffff0c';
      c.beginPath(); c.moveTo(x, LANE.ruler - (mid ? 8 : 4)); c.lineTo(x, H); c.stroke();
      if (n % lab === 0) { c.fillStyle = major ? '#c9d1d9' : '#6e7b8b'; c.fillText(String(n + 1), x + 3, 3); }
    }
    // cambios de tempo
    let lastBpm = null, lastX = -999;
    c.fillStyle = '#fbbf24';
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
      c.fillStyle = this.stale ? '#a9b8cc55' : '#a9b8cc';
      for (let x = 0; x < W; x++) {
        let i0 = Math.floor(this.xToT(x) * this.rate), i1 = Math.floor(this.xToT(x + 1) * this.rate);
        if (i1 <= i0) i1 = i0 + 1; if (i1 <= 0 || i0 >= pk.length) continue;
        i0 = Math.max(0, i0); i1 = Math.min(pk.length, i1);
        let m = 0; for (let i = i0; i < i1; i++) if (pk[i] > m) m = pk[i];
        const a = m / 255 * h / 2; c.fillRect(x, y + h / 2 - a, 1, Math.max(1, a * 2));
      }
    } else {
      c.fillStyle = '#6e7b8b'; c.font = '11px system-ui'; c.textBaseline = 'middle';
      c.fillText('Genera la vista previa para ver y escuchar el resultado', 10, L.wave[0] + L.wave[1] / 2);
    }
    // elementos
    c.textBaseline = 'top';
    for (const it of this.items) {
      const r = this.rectOf(it);
      if (r.x1 < 0 || r.x0 > W) continue;
      const sel = this.selectedKey === it.key;
      c.fillStyle = it.color + (sel ? '66' : '33'); c.fillRect(r.x0, r.y, r.x1 - r.x0, r.h);
      c.fillStyle = it.color; c.fillRect(r.x0, r.y, 2, r.h);
      if (sel) { c.strokeStyle = '#ffffff'; c.lineWidth = 1.5; c.strokeRect(r.x0 + .75, r.y + .75, r.x1 - r.x0 - 1.5, r.h - 1.5); c.lineWidth = 1; }
      c.save(); c.beginPath(); c.rect(r.x0, r.y, r.x1 - r.x0, r.h); c.clip();
      c.fillStyle = '#e6edf3'; c.font = `600 ${it.kind === 'main' ? 11 : 10}px system-ui`;
      c.fillText(it.label, Math.max(r.x0, 0) + 5, r.y + 3);
      if (it.sub && it.kind === 'main') { c.fillStyle = '#8b98a8'; c.font = '10px system-ui'; c.fillText(it.sub, Math.max(r.x0, 0) + 5, r.y + 20); }
      // repeticiones
      if (it.reps > 1) {
        c.strokeStyle = it.color + '77';
        for (let k = 1; k < it.reps; k++) { const x = Math.round(r.x0 + (r.x1 - r.x0) * k / it.reps) + .5; c.beginPath(); c.moveTo(x, r.y + r.h - 6); c.lineTo(x, r.y + r.h); c.stroke(); }
      }
      c.restore();
    }
    // etiquetas de carril
    c.font = '600 9px system-ui'; c.textBaseline = 'top';
    for (const [name, [y]] of [['PRINCIPAL', L.main], ['CAPAS', L.layer], ['FX', L.fx], ['RESULTADO', L.wave]]) {
      const w = c.measureText(name).width + 8;
      c.fillStyle = '#0d1117d0'; c.fillRect(W - w - 4, y + 2, w, 13);
      c.fillStyle = '#6e7b8b'; c.fillText(name, W - w, y + 4);
    }
    // cursor y playhead
    const xc = Math.round(this.tToX(this.cursor));
    c.fillStyle = '#22d3ee88'; c.fillRect(xc, LANE.ruler, 1, H);
    if (this.playhead != null) {
      const x = Math.round(this.tToX(this.playhead));
      c.fillStyle = '#ffffff'; c.fillRect(x, 0, 1.5, H);
      c.beginPath(); c.moveTo(x - 5, 0); c.lineTo(x + 6, 0); c.lineTo(x + .5, 7); c.fill();
    }
  }
}
