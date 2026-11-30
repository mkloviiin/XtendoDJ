// Vista de onda de una canción fuente: mezcla + stems + grilla de compases + secciones
import { SECTION_COLOR, snapStep } from './util.js';

export class WaveView {
  constructor(el, opts) {
    this.el = el;
    this.o = Object.assign({ lanes: [], mixH: 104, laneH: 40, ruler: 22, secH: 18, labelW: 86, selectable: false }, opts);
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
    c.fillStyle = '#0d0d0f'; c.fillRect(0, 0, W, H);
    if (!this.data) return;
    const d = this.data, top = o.ruler, secTop = o.ruler, waveTop = o.ruler + o.secH;
    c.fillStyle = '#0a0a0b'; c.fillRect(0, 0, W, top);

    // secciones detectadas: franjas sólidas con el nombre en mayúsculas condensadas
    c.font = '600 11px "Barlow Condensed", system-ui'; c.textBaseline = 'middle';
    for (const s of d.sections || []) {
      const x0 = this.tToX(this.barT(s.start)), x1 = this.tToX(this.barT(s.end));
      if (x1 < 0 || x0 > W) continue;
      const col = SECTION_COLOR[s.label] || '#6b6b74';
      c.fillStyle = col + 'cc'; c.fillRect(x0 + 1, secTop + 1, x1 - x0 - 2, o.secH - 2);
      c.fillStyle = '#0a0a0b';
      if (x1 - x0 > 34) c.fillText(s.label.toUpperCase(), Math.max(x0 + 6, 6), secTop + o.secH / 2 + 1);
    }
    if (d.hook) {   // el coro sugerido: un rombo en la franja de secciones
      const x = this.tToX(this.barT(d.hook.start)), yc = secTop + o.secH / 2;
      if (x > -10 && x < W) { c.fillStyle = '#ffffff'; c.beginPath(); c.moveTo(x, yc - 5); c.lineTo(x + 5, yc); c.lineTo(x, yc + 5); c.lineTo(x - 5, yc); c.fill(); }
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
      c.font = '10px "JetBrains Mono", ui-monospace, monospace'; c.textBaseline = 'top';
      // líneas de beat (con zoom): grises y finas, por debajo de la onda
      const zoomed = g.beat * this.pps >= 10;
      if (zoomed) {
        c.strokeStyle = '#ffffff24'; c.lineWidth = 1;
        c.beginPath();
        for (let n = Math.max(n0, g.first_bar); n <= Math.min(n1, g.n_bars); n++) {
          for (let k = 1; k < 4; k++) {
            const x = Math.round(this.tToX(this.barT(n) + k * g.beat)) + 0.5;
            c.moveTo(x, top - 3); c.lineTo(x, top); c.moveTo(x, waveTop); c.lineTo(x, H);
          }
        }
        c.stroke();
      }
      // compases: naranja y más gruesos (se repasan encima de la onda más abajo)
      this.barLines = [];
      for (let n = Math.max(n0, g.first_bar); n <= Math.min(n1, g.n_bars); n++) {
        const major = n % 16 === 0, mid = n % 4 === 0;
        if (n % step && !mid) continue;
        const x = Math.round(this.tToX(this.barT(n)));
        const st = zoomed || major ? ['#ff7a24', 2] : mid ? ['#ff6a13aa', 1.5] : ['#ff6a1350', 1];
        if (zoomed || mid) this.barLines.push([x, st]);
        else { c.fillStyle = st[0]; c.fillRect(x - st[1] / 2, waveTop, st[1], H - waveTop); }   // los demás, debajo de la onda
        c.fillStyle = st[0]; c.fillRect(x - st[1] / 2, top - (mid || zoomed ? 8 : 4), st[1], (mid || zoomed ? 8 : 4));
        if (n % lab === 0) { c.fillStyle = major ? '#ededee' : '#a5a5ad'; c.fillText(String(n + 1), x + 4, 4); }
      }
      if (g.manual && g.anchor != null) {  // el «1» fijado a mano
        const x = this.tToX(g.anchor);
        if (x > -10 && x < W + 10) {
          c.fillStyle = '#ff6a13'; c.fillRect(Math.round(x), waveTop, 1, H - waveTop);
          c.beginPath(); c.moveTo(x - 5, top - 9); c.lineTo(x + 5, top - 9); c.lineTo(x, top - 1); c.fill();
        }
      }
    }
    // selección
    if (this.sel && d.grid) {
      const x0 = this.tToX(this.barT(this.sel.a)), x1 = this.tToX(this.barT(this.sel.b));
      c.fillStyle = '#ff6a131c'; c.fillRect(x0, waveTop, x1 - x0, H - waveTop);
      c.strokeStyle = '#ff6a13aa'; c.strokeRect(x0 + .5, waveTop + .5, x1 - x0 - 1, H - waveTop - 1);
    }
    // onda de la canción por frecuencias (graves, medios, agudos) y una franja por stem
    let y = waveTop + 2;
    if (d.peaks.lo) this.bands(c, d.peaks, y, o.mixH);
    else this.wave(c, d.peaks.mix, y, o.mixH, '#a5a5ad', true);
    y += o.mixH + 2;
    c.font = '600 12px "Barlow Condensed", system-ui'; c.textBaseline = 'middle';
    for (const [k, label, col] of o.lanes) {
      c.fillStyle = '#1c1c20'; c.fillRect(0, y - 1, W, 1);
      this.wave(c, d.peaks[k], y + 3, o.laneH - 6, col, true);
      // etiqueta del stem: chica, arriba a la izquierda, para tapar lo menos posible de la onda
      const lab = label.toUpperCase(), lw = c.measureText(lab).width + 18;
      c.fillStyle = '#0d0d0fd8'; c.fillRect(4, y + 3, lw, 16);
      c.fillStyle = col; c.fillRect(8, y + 6, 3, 10);
      c.fillStyle = '#d6d6da'; c.fillText(lab, 15, y + 11.5);
      y += o.laneH + 2;
    }
    // líneas de compás encima de la onda (como en rekordbox), para que siempre se vean
    for (const [x, [col, w]] of this.barLines || []) { c.fillStyle = col; c.fillRect(x - w / 2, waveTop, w, H - waveTop); }
    if (this.playhead != null) {
      const x = Math.round(this.tToX(this.playhead));
      c.fillStyle = '#ffffff'; c.fillRect(x, 0, 1.5, H);
      c.beginPath(); c.moveTo(x - 5, 0); c.lineTo(x + 6, 0); c.lineTo(x + .5, 7); c.fill();
    }
  }
  bands(c, pk, y, h) {
    // tres capas centradas: graves (atrás, el pico: se ven los bombos), medios y agudos (adelante, el
    // promedio, más chicos) para que las tres se distingan a cualquier zoom
    const rate = this.data.rate, W = this.w;
    const L = [[pk.lo, '#e2462e', 'max', 1], [pk.mid, '#ffb02e', 'mean', 0.9], [pk.hi, '#f3ead2', 'mean', 0.8]];
    for (const [arr, col, how, k] of L) {
      c.fillStyle = col;
      for (let x = 0; x < W; x++) {
        let i0 = Math.floor(this.xToT(x) * rate), i1 = Math.floor(this.xToT(x + 1) * rate);
        if (i1 <= i0) i1 = i0 + 1;
        if (i1 <= 0 || i0 >= arr.length) continue;
        i0 = Math.max(0, i0); i1 = Math.min(arr.length, i1);
        let m = 0;
        if (how === 'max') { for (let i = i0; i < i1; i++) if (arr[i] > m) m = arr[i]; }
        else { for (let i = i0; i < i1; i++) m += arr[i]; m /= (i1 - i0); }
        const a = m / 255 * k * h / 2;
        if (a >= 0.5) c.fillRect(x, y + h / 2 - a, 1, a * 2);
      }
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
