// Utilidades compartidas
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];

export const STEMS = [['vocals', 'Voz', '#ff5d8f'], ['drums', 'Batería', '#ffb020'], ['bass', 'Bajo', '#4da3ff'], ['other', 'Otros', '#5ee08f']];
export const ROLES = ['intro', 'song', 'outro'];
export const ROLE_COLOR = { intro: '#2dd4bf', song: '#818cf8', outro: '#f472b6', layer: '#fbbf24', fx: '#a78bfa' };
export const ROLE_NAME = { intro: 'Intro', song: 'Canción', outro: 'Outro' };
export const SECTION_COLOR = { Coro: '#ff5d8f', Verso: '#4da3ff', Intro: '#2dd4bf', Outro: '#2dd4bf', Break: '#8b98a8', Instrumental: '#5ee08f', 'Canción': '#818cf8' };
export const FILTERS = [['none', 'Sin filtro'], ['lp_open', 'Se abre (low-pass ↗)'], ['lp_close', 'Se cierra (low-pass ↘)'], ['hp_open', 'Entran los graves'], ['hp_close', 'Se van los graves']];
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

export const store = {
  get(k, d) { try { const v = localStorage.getItem('xs:' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('xs:' + k, JSON.stringify(v)); } catch { } },
};

// Mapa de tempo (igual al del servidor): tiempo de cada beat de salida.
export function mainBlocks(p) { return ROLES.flatMap(r => (p[r] || []).map(b => ({ ...b, role: r }))); }
// Beat de inicio de cada bloque principal (igual que place() del servidor): uno tras otro, salvo que un
// bloque tenga `overlap` (compases), que lo hace entrar antes de que termine el anterior.
export function placeBlocks(p) {
  const out = [], idx = { intro: 0, song: 0, outro: 0 };
  let prevEnd = 0, prevLen = 0;
  mainBlocks(p).forEach((b, i) => {
    const len = Math.round(b.bars * b.repeat * 4);   // beats (los compases admiten cuartos)
    const ov = i === 0 ? 0 : Math.round(Math.min(Math.max(+b.overlap || 0, 0) * 4, prevLen));
    const start = prevEnd - ov;
    out.push({ b, role: b.role, index: idx[b.role]++, start, len, prevEnd: i ? prevEnd : null, prevLen });
    prevEnd = start + len; prevLen = len;
  });
  return out;
}
export function tempoMap(p) {
  const placed = placeBlocks(p);
  const end = Math.max(0, ...placed.map(x => x.start + x.len));
  const bpms = new Array(end).fill(p.bpm);
  let T = p.bpm;
  placed.forEach((x, i) => {
    const segEnd = i + 1 < placed.length ? placed[i + 1].start : end, Te = x.b.tempo_to || T;
    for (let k = x.start; k < segEnd; k++) bpms[k] = T + (Te - T) * Math.min(1, Math.max(0, (k - x.start) / Math.max(1, x.len)));
    T = T + (Te - T) * Math.min(1, (segEnd - x.start) / Math.max(1, x.len));
  });
  const mainBeats = end, last = end ? bpms[end - 1] : p.bpm;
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
    get mainEnd() { return t[mainBeats]; },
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
