// Reproducción con Web Audio (loops con precisión de muestra)
import { errText } from './util.js';

class Player {
  constructor() { this.ctx = null; this.src = null; this.owner = null; this.gain = null; }
  ensure() {
    if (!this.ctx) { this.ctx = new AudioContext(); this.gain = this.ctx.createGain(); this.gain.connect(this.ctx.destination); }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  }
  async decode(arrayBuffer) { return this.ensure().decodeAudioData(arrayBuffer); }
  async load(url) { const r = await fetch(url); if (!r.ok) throw new Error(await errText(r)); return this.decode(await r.arrayBuffer()); }
  play(buffer, owner, offset = 0, loop = null) {
    this.stop(false);
    const ctx = this.ensure(), s = ctx.createBufferSource();
    s.buffer = buffer;
    if (loop) {
      s.loop = true; s.loopStart = loop[0]; s.loopEnd = loop[1];
      if (offset < loop[0] || offset >= loop[1]) offset = loop[0];
    }
    offset = Math.min(Math.max(0, offset), Math.max(0, buffer.duration - 0.01));
    s.connect(this.gain); s.start(0, offset);
    Object.assign(this, { src: s, owner, startedAt: ctx.currentTime, offset, loop, buffer });
    s.onended = () => { if (this.src === s) { this.src = null; this.emit(); } };
    this.emit();
  }
  stop(emit = true) { if (this.src) { const s = this.src; this.src = null; try { s.stop(); } catch { } } if (emit) this.emit(); }
  isPlaying(owner) { return !!this.src && (owner === undefined || this.owner === owner); }
  time() {
    if (!this.src) return null;
    let t = this.offset + (this.ctx.currentTime - this.startedAt);
    if (this.loop && t >= this.loop[1]) { const L = this.loop[1] - this.loop[0]; t = this.loop[0] + ((t - this.loop[0]) % L); }
    return Math.min(t, this.buffer.duration);
  }
  emit() { document.dispatchEvent(new CustomEvent('player')); }
}
export const player = new Player();
