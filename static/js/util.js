// Utilidades compartidas
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];

export const STEMS = [['vocals', 'Voz', '#efe6d2'], ['drums', 'Batería', '#ffb02e'], ['bass', 'Bajo', '#e2462e'], ['other', 'Otros', '#8f8f98']];
export const ROLES = ['intro', 'song', 'outro'];
export const ROLE_COLOR = { intro: '#ff6a13', song: '#d6d6da', outro: '#8fb3d9', layer: '#ffb02e', fx: '#e2462e' };
export const ROLE_NAME = { intro: 'Intro', song: 'Canción', outro: 'Outro' };
export const SECTION_COLOR = { Coro: '#ff6a13', Verso: '#8f8f98', Intro: '#d6d6da', Outro: '#d6d6da', Break: '#6b6b74', Instrumental: '#ffb02e', 'Canción': '#d6d6da' };
export const FILTERS = [['none', 'Sin filtro'], ['lp_open', 'Se abre (low-pass ↗)'], ['lp_close', 'Se cierra (low-pass ↘)'], ['hp_open', 'Entran los graves'], ['hp_close', 'Se van los graves (high-pass ↗)'], ['bp_close', 'Teléfono (quedan los medios)'], ['bass_kill', 'Quitar graves de golpe']];
export const FILTER_OPENING = ['lp_open', 'hp_open'];   // actúan al comienzo del bloque; los demás, al final
export const FILTER_Q = [[0.707, 'Sin resonancia'], [1.8, 'Resonancia media'], [3.5, 'Resonancia fuerte']];
export const ENDS = [['none', 'Final normal'], ['roll1', 'Redoble 1 compás'], ['roll2', 'Redoble 2 compases'], ['roll4', 'Redoble 4 compases'], ['stutter', 'Stutter último beat'], ['silence', 'Silencio último beat'], ['echo', 'Echo out (eco)']];
export const FADES = [['none', 'Sin fade'], ['in', 'Fade in'], ['out', 'Fade out']];
export const SPACES = [['none', 'Sin espacio'], ['reverb', 'Reverb'], ['echo', 'Eco al tempo'], ['reverb_echo', 'Reverb + eco']];
export const AMOUNTS = [[0.25, 'Suave'], [0.5, 'Medio'], [0.85, 'Fuerte']];

export const fmtTime = s => { s = Math.max(0, s || 0); const m = Math.floor(s / 60); return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`; };
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let toastTimer;
export function toast(msg, err = false) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast' + (err ? ' err' : '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), err ? 6000 : 3000);
}

export async function errText(r) { try { const j = await r.json(); return typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail || j); } catch { return r.statusText; } }
export const api = {
  async get(u) { const r = await fetch(u); if (!r.ok) throw new Error(await errText(r)); return r.json(); },
  async post(u, body) {
    const r = await fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(await errText(r)); return r;
  },
  async postJSON(u, body) { return (await this.post(u, body)).json(); },
  async del(u) { const r = await fetch(u, { method: 'DELETE' }); if (!r.ok) throw new Error(await errText(r)); return r.json(); },
};

let kvSeq = 0;
export const store = {
  get(k, d) { try { const v = localStorage.getItem('xs:' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) {
    const raw = JSON.stringify(v);
    try { localStorage.setItem('xs:' + k, raw); } catch { }
    // también al disco (data/store); seq ordena los guardados si llegan desordenados
    const body = JSON.stringify({ k: 'xs:' + k, v: raw, seq: Date.now() * 1000 + (kvSeq = (kvSeq + 1) % 1000) });
    fetch('/api/kv', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body, keepalive: body.length < 60000 }).catch(() => { });
  },
};

const r6 = v => Math.round(v * 1e6) / 1e6;

// Snap (cuantización) al mover, estirar o seleccionar: [id, beats, nombre]. 0 = libre.
export const SNAPS = [['bar', 4, 'Compás'], ['half', 2, '½ compás'], ['beat', 1, 'Beat'], ['8th', 0.5, '½ beat'], ['16th', 0.25, 'Semicorchea'], ['free', 0, 'Libre']];
export const MIN_BARS = 1 / 16;   // lo más corto de un bloque: una semicorchea
export const snap = { id: store.get('snap', 'beat'), alt: false };
// paso actual en beats (Alt apretado = libre)
export const snapStep = () => (snap.alt ? 0 : (SNAPS.find(s => s[0] === snap.id) || SNAPS[2])[1]);
// ajusta una posición/largo en beats al paso actual; libre = milésimas de compás
export const snapBeats = (b, how = 'round', step = snapStep()) => {
  if (!step) return Math.round(b * 250) / 250;
  return Math[how](b / step + (how === 'round' ? 0 : how === 'floor' ? 1e-9 : -1e-9)) * step;
};
// compases escritos a mano: se respetan hasta la milésima
export const qBars = v => Math.round((+v || 0) * 1000) / 1000;
// paso del campo numérico (en compases) según el snap
export const snapBarsStep = () => { const s = snapStep(); return s ? s / 4 : 0.001; };

// Mapa de tempo (igual al del servidor): tiempo de cada beat de salida.
export function mainBlocks(p) { return ROLES.flatMap(r => (p[r] || []).map(b => ({ ...b, role: r }))); }
// Beat de inicio de cada bloque principal (igual que place() del servidor): uno tras otro, salvo que un
// bloque tenga `overlap` (compases), que lo hace entrar antes de que termine el anterior (negativo = silencio entre los dos).
export const MAX_GAP = 64;
export function placeBlocks(p) {
  const out = [], idx = { intro: 0, song: 0, outro: 0 };
  let prevEnd = 0, prevLen = 0;
  mainBlocks(p).forEach((b, i) => {
    const len = r6(b.bars * b.repeat * 4);   // beats (pueden ser fraccionarios)
    const ov = i === 0 ? 0 : r6(Math.min(Math.max(+b.overlap || 0, -MAX_GAP) * 4, prevLen));
    const start = prevEnd - ov;
    out.push({ b, role: b.role, index: idx[b.role]++, start, len, prevEnd: i ? prevEnd : null, prevLen });
    prevEnd = start + len; prevLen = len;
  });
  return out;
}
export function tempoMap(p) {
  const placed = placeBlocks(p);
  // igual que TempoMap del servidor: tempo beat a beat; cada bloque manda desde el beat entero donde empieza
  const endF = Math.max(0, ...placed.map(x => x.start + x.len)), end = Math.ceil(endF - 1e-9);
  const bpms = new Array(end).fill(p.bpm);
  let T = p.bpm;
  placed.forEach((x, i) => {
    const segEnd = i + 1 < placed.length ? placed[i + 1].start : endF, Te = x.b.tempo_to || T;
    for (let k = Math.floor(x.start + 1e-9); k < Math.ceil(segEnd - 1e-9); k++) bpms[k] = T + (Te - T) * Math.min(1, Math.max(0, (k - x.start) / Math.max(1, x.len)));
    T = T + (Te - T) * Math.min(1, (segEnd - x.start) / Math.max(1, x.len));
  });
  const mainBeats = endF, last = end ? bpms[end - 1] : p.bpm;
  for (let i = 0; i < 512; i++) bpms.push(last);
  const t = [0]; for (const b of bpms) t.push(t[t.length - 1] + 60 / b);
  return {
    t, bpms, mainBeats,
    time(beat) { if (beat <= 0) return beat * 60 / bpms[0]; const i = Math.floor(beat); if (i >= t.length - 1) return t[t.length - 1]; return t[i] + (t[i + 1] - t[i]) * (beat - i); },
    beatAt(time) {
      if (time <= 0) return time * bpms[0] / 60;
      let lo = 0, hi = t.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t[m] <= time) lo = m; else hi = m; }
      return lo + (time - t[lo]) / (t[lo + 1] - t[lo]);
    },
    get mainEnd() { return this.time(mainBeats); },
  };
}
export function sectionStarts(p) {
  const placed = placeBlocks(p), s = {};
  let cursor = 0;
  for (const r of ROLES) {
    const mine = placed.filter(x => x.role === r);
    s[r] = mine.length ? mine[0].start : cursor;
    if (mine.length) cursor = mine[mine.length - 1].start + mine[mine.length - 1].len;
  }
  s.end = Math.max(0, ...placed.map(x => x.start + x.len));
  return s;
}
