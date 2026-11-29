// Vista de onda de una canción fuente: mezcla + stems + grilla de compases + secciones
import { SECTION_COLOR, snapStep } from './util.js';

export class WaveView {
  constructor(el, opts) {
    this.el = el;
    this.o = Object.assign({ lanes: [], mixH: 84, laneH: 22, ruler: 22, secH: 16, selectable: false }, opts);
    el.classList.add('wave');
    this.canvas = document.createElement('canvas');
    this.scroller = document.createElement('div'); this.scroller.className = 'scroller';
    this.inner = document.createElement('div'); this.inner.className = 'inner';
    this.scroller.append(this.inner); el.append(this.canvas, this.scroller);
    this.pps = opts.pps || 14; this.data = null; this.sel = null; this.playhead = null; this.marks = []; this.w = 0;
    this.scroller.addEventListener('scroll', () => this.draw());
    this.scroller.addEventListener('mousedown', e => this.onDown(e));
    this.scroller.addEventListener('wheel', e => {
      if (!e.ctrlKey || !this.data) return; e.preventDefault();
      const x = e.clientX - this.scroller.getBoundingClientRect().left;
      this.setPps(this.pps * (e.deltaY < 0 ? 1.15 : 1 / 1.15), x); this.o.onZoom?.(this.pps);
    }, { passive: false });
    new ResizeObserver(() => this.resize()).observe(el);
  }
  get H() { const o = this.o; return o.ruler + o.secH + o.mixH + o.lanes.length * (o.laneH + 2) + 6; }
  resize() {
    const dpr = devicePixelRatio || 1, w = this.el.clientWidth, h = this.H;
    if (!w) return;
    this.w = w; this.canvas.width = w * dpr; this.canvas.height = h * dpr;
    this.canvas.style.width = w + 'px'; this.canvas.style.height = h + 'px';
    this.el.style.height = (h + 12) + 'px';
    this.draw();
  }
  setData(d) { this.data = d; this.sel = null; this.updateInner(); this.scroller.scrollLeft = 0; this.draw(); }
  setPps(p, anchorX) {
    if (!this.data) { this.pps = p; return; }
    const ax = anchorX ?? this.w / 2, t = this.xToT(ax);
    this.pps = Math.min(400, Math.max((this.w - 2) / this.data.duration, p));
    this.updateInner(); this.scroller.scrollLeft = t * this.pps - ax; this.draw();
  }
  updateInner() { if (this.data) this.inner.style.width = Math.ceil(this.data.duration * this.pps) + 'px'; }
  xToT(x) { return (this.scroller.scrollLeft + x) / this.pps; }
  tToX(t) { return t * this.pps - this.scroller.scrollLeft; }
  barAt(t) { const g = this.data.grid; return Math.floor((t - g.g0) / g.bar); }
  barT(n) { const g = this.data.grid; return g.g0 + n * g.bar; }
  clampBar(n) { const g = this.data.grid; return Math.max(g.first_bar, Math.min(g.n_bars, n)); }
  posBar(t) { const g = this.data.grid; return (t - g.g0) / g.bar; }   // compás (con decimales) en el tiempo t
  // ajusta un compás al snap actual (en compases); libre = milésimas
  snapBar(v, how = 'round') {
    const s = snapStep() / 4;
    if (!s) return Math.round(v * 1000) / 1000;
    return Math[how](v / s + (how === 'floor' ? 1e-9 : how === 'ceil' ? -1e-9 : 0)) * s;
  }
  // selección entre dos tiempos, ajustada al snap (siempre de al menos un paso)
  selBetween(ta, tb) {
    const a = Math.min(this.posBar(ta), this.posBar(tb)), b = Math.max(this.posBar(ta), this.posBar(tb));
    const step = snapStep() / 4 || 0.001;
    let sa = this.snapBar(a, 'floor'), sb = this.snapBar(b, 'ceil');
    if (sb - sa < step - 1e-9) sb = sa + step;
    return { a: this.clampBar(sa), b: this.clampBar(sb) };
  }
  follow(t) { const x = this.tToX(t); if (x > this.w * 0.92 || x < 0) this.scroller.scrollLeft = Math.max(0, t * this.pps - this.w * 0.1); }
  showBars(a, b) { // asegura que los compases [a,b) estén visibles
    const x0 = this.tToX(this.barT(a)), x1 = this.tToX(this.barT(b));
    if (x0 < 0 || x1 > this.w) this.scroller.scrollLeft = Math.max(0, this.barT(a) * this.pps - this.w * 0.15);
  }
  onDown(e) {
    if (!this.data || e.button !== 0) return;
    const rect = this.scroller.getBoundingClientRect(), x0 = e.clientX - rect.left, y0 = e.clientY - rect.top;
    if (y0 > this.H) return; // barra de scroll
    const t0 = this.xToT(x0), b0 = this.barAt(t0);
    const inSec = y0 >= this.o.ruler && y0 < this.o.ruler + this.o.secH;
    let moved = false;
    const move = ev => {
      const x = ev.clientX - rect.left;
      if (Math.abs(x - x0) > 4) moved = true;
      if (moved && this.o.selectable) {
        this.sel = this.selBetween(t0, this.xToT(x));
        this.draw(); this.o.onSelecting?.(this.sel);
      }
    };
    const up = () => {
      removeEventListener('mousemove', move); removeEventListener('mouseup', up);
      if (moved) { if (this.o.selectable) this.o.onSelect?.(this.sel); return; }
      if (inSec && this.data.sections) {
        const s = this.data.sections.find(s => b0 >= s.start && b0 < s.end);
        if (s) { this.sel = { a: s.start, b: s.end }; this.draw(); this.o.onSelect?.(this.sel); return; }
      }
      this.o.onClick?.(t0, e);
    };
    addEventListener('mousemove', move); addEventListener('mouseup', up);
  }
  draw() {
    const c = this.canvas.getContext('2d'), dpr = devicePixelRatio || 1, o = this.o, W = this.w, H = this.H;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = '#0d1117'; c.fillRect(0, 0, W, H);
    if (!this.data) return;
    const d = this.data, top = o.ruler, secTop = o.ruler, waveTop = o.ruler + o.secH;
    c.fillStyle = '#0a0d12'; c.fillRect(0, 0, W, top);

    // secciones detectadas
    c.font = '600 10px system-ui'; c.textBaseline = 'middle';
    for (const s of d.sections || []) {
      const x0 = this.tToX(this.barT(s.start)), x1 = this.tToX(this.barT(s.end));
      if (x1 < 0 || x0 > W) continue;
      const col = SECTION_COLOR[s.label] || '#8b98a8';
      c.fillStyle = col + '30'; c.fillRect(x0 + 1, secTop + 1, x1 - x0 - 2, o.secH - 2);
      c.fillStyle = col;
      if (x1 - x0 > 30) c.fillText(s.label, Math.max(x0 + 4, 4), secTop + o.secH / 2);
    }
    if (d.hook) {
      const x = this.tToX(this.barT(d.hook.start));
      if (x > -10 && x < W) { c.fillStyle = '#fde047'; c.fillText('★', x - 4, secTop + o.secH / 2); }
    }
    // regiones usadas por bloques
    for (const m of this.marks) {
      const x0 = this.tToX(this.barT(m.a)), x1 = this.tToX(this.barT(m.b));
      if (x1 < 0 || x0 > W) continue;
      c.fillStyle = m.color; c.fillRect(x0, top - 4, x1 - x0, 3);
      if (m.fill) { c.fillStyle = m.color + '14'; c.fillRect(x0, waveTop, x1 - x0, H - waveTop); }
    }
    // grilla de compases
    if (d.grid) {
      const g = d.grid, barPx = g.bar * this.pps;
      let step = 1; while (barPx * step < 5) step *= 2;
      let lab = 1; while (barPx * lab < 34) lab *= 2;
      const n0 = Math.floor((this.xToT(0) - g.g0) / g.bar) - 1, n1 = Math.ceil((this.xToT(W) - g.g0) / g.bar) + 1;
      c.font = '10px system-ui'; c.textBaseline = 'top';
      for (let n = Math.max(n0, g.first_bar); n <= Math.min(n1, g.n_bars); n++) {
        const major = n % 16 === 0, mid = n % 4 === 0;
        if (n % step && !mid) continue;
        const x = Math.round(this.tToX(this.barT(n))) + 0.5;
        c.strokeStyle = major ? '#ffffff45' : mid ? '#ffffff22' : '#ffffff0e';
        c.beginPath(); c.moveTo(x, top - (mid ? 8 : 4)); c.lineTo(x, top); c.moveTo(x, waveTop); c.lineTo(x, H); c.stroke();
        if (n % lab === 0) { c.fillStyle = major ? '#c9d1d9' : '#6e7b8b'; c.fillText(String(n + 1), x + 3, 3); }
      }
      // líneas de cada beat (con zoom), para ver si los golpes calzan con la grilla
      if (g.beat * this.pps >= 10) {
        c.strokeStyle = '#22d3ee66';
        c.beginPath();
        for (let n = Math.max(n0, g.first_bar); n <= Math.min(n1, g.n_bars); n++) {
          for (let k = 1; k < 4; k++) {
            const x = Math.round(this.tToX(this.barT(n) + k * g.beat)) + 0.5;
            c.moveTo(x, top - 3); c.lineTo(x, top); c.moveTo(x, waveTop); c.lineTo(x, H);
          }
        }
        c.stroke();
      }
      if (g.manual && g.anchor != null) {  // el «1» fijado a mano
        const x = this.tToX(g.anchor);
        if (x > -10 && x < W + 10) {
          c.fillStyle = '#fbbf24'; c.fillRect(Math.round(x), waveTop, 1, H - waveTop);
          c.beginPath(); c.moveTo(x - 5, top - 9); c.lineTo(x + 5, top - 9); c.lineTo(x, top - 1); c.fill();
        }
      }
    }
    // selección
    if (this.sel && d.grid) {
      const x0 = this.tToX(this.barT(this.sel.a)), x1 = this.tToX(this.barT(this.sel.b));
      c.fillStyle = '#22d3ee1f'; c.fillRect(x0, waveTop, x1 - x0, H - waveTop);
      c.strokeStyle = '#22d3eeaa'; c.strokeRect(x0 + .5, waveTop + .5, x1 - x0 - 1, H - waveTop - 1);
    }
    // ondas
    let y = waveTop + 2;
    this.wave(c, d.peaks.mix, y, o.mixH, '#a9b8cc', true); y += o.mixH + 2;
    for (const [k, label, col] of o.lanes) {
      c.fillStyle = '#ffffff05'; c.fillRect(0, y, W, o.laneH);
      this.wave(c, d.peaks[k], y, o.laneH, col, false);
      c.font = '600 10px system-ui'; c.textBaseline = 'top';
      c.fillStyle = '#0d1117cc'; c.fillRect(2, y + 2, c.measureText(label).width + 6, 13);
      c.fillStyle = col; c.fillText(label, 5, y + 3);
      y += o.laneH + 2;
    }
    if (this.playhead != null) {
      const x = Math.round(this.tToX(this.playhead));
      c.fillStyle = '#ffffff'; c.fillRect(x, 0, 1.5, H);
      c.beginPath(); c.moveTo(x - 5, 0); c.lineTo(x + 6, 0); c.lineTo(x + .5, 7); c.fill();
    }
  }
  wave(c, pk, y, h, color, sym) {
    if (!pk) return;
    const rate = this.data.rate, W = this.w;
    c.fillStyle = color;
    for (let x = 0; x < W; x++) {
      let i0 = Math.floor(this.xToT(x) * rate), i1 = Math.floor(this.xToT(x + 1) * rate);
      if (i1 <= i0) i1 = i0 + 1;
      if (i1 <= 0 || i0 >= pk.length) continue;
      i0 = Math.max(0, i0); i1 = Math.min(pk.length, i1);
      let m = 0; for (let i = i0; i < i1; i++) if (pk[i] > m) m = pk[i];
      let v = m / 255;
      if (sym) { const a = v * h / 2; c.fillRect(x, y + h / 2 - a, 1, Math.max(1, a * 2)); }
      else { v = Math.sqrt(v); const a = v * (h - 2); c.fillRect(x, y + h - a, 1, a); }
    }
  }
}
