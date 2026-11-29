'use strict';
/* FitCoach – PWA für Trainingsplanung mit Apple-Watch-Daten und KI-Coach.
   Alle Daten bleiben lokal im Browser (localStorage). */

// ---------- Helpers ----------
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const uid = () => Math.random().toString(36).slice(2, 10);
const r5 = (n) => Math.max(5, Math.round(n / 5) * 5);
const fmt = (v, d = 0) => (v == null || isNaN(v) ? '–' : Number(v).toLocaleString('de-DE', { maximumFractionDigits: d, minimumFractionDigits: d }));

const store = {
  get(k, d) { try { const v = localStorage.getItem('fc_' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('fc_' + k, JSON.stringify(v)); } catch { toast('Speichern fehlgeschlagen'); } }
};

// ---------- Datum ----------
const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const WD_LONG = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
function isoDate(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function parseISO(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); }
function addDays(s, n) { const d = parseISO(s); d.setDate(d.getDate() + n); return isoDate(d); }
function mondayOf(s) { const d = parseISO(s); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return isoDate(d); }
function fmtDate(s, long) {
  const d = parseISO(s);
  return long ? d.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' }) : `${WD[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}.`;
}
const today = () => isoDate();

// ---------- State ----------
const DEFAULT_PROFILE = {
  alter: '', gewicht: '', hfmax: '', ftp: '',
  level: 'mittel', sportarten: ['rad', 'lauf', 'kraft', 'yoga'],
  tage: [1, 2, 4, 6, 0], minuten: 45, langerTag: 6,
  kurzbefehl: 'FitCoach Daten',
  ausstattung: 'Rennrad, Rollentrainer mit Zwift, Kurzhanteln, Widerstandsband, Yogamatte',
  notizen: ''
};
const state = {
  tab: 'heute',
  planWeek: 0,
  busy: false,
  profile: { ...DEFAULT_PROFILE, ...store.get('profile', {}) },
  metrics: store.get('metrics', {}),
  workouts: store.get('workouts', []),
  plan: store.get('plan', {}),
  chat: store.get('chat', []),
  settings: { apiKey: '', model: 'claude-sonnet-5-5', ...store.get('settings', {}) }
};
const save = (...keys) => keys.forEach((k) => store.set(k, state[k]));

const SPORT = {
  rad: { l: 'Radfahren', i: '🚴', c: '#a3e635' },
  lauf: { l: 'Laufen', i: '🏃', c: '#5eead4' },
  kraft: { l: 'Kraft', i: '🏋️', c: '#f472b6' },
  yoga: { l: 'Yoga & Mobility', i: '🧘', c: '#a78bfa' },
  mix: { l: 'Sonstiges', i: '⚡', c: '#fbbf24' },
  ruhe: { l: 'Ruhetag', i: '🌿', c: '#64748b' }
};
const INT_LBL = { locker: 'locker', mittel: 'mittel', hart: 'intensiv' };
const METRICS = {
  ruhepuls: { l: 'Ruhepuls', u: 'bpm', d: 0 },
  hrv: { l: 'HRV', u: 'ms', d: 0 },
  schlaf_h: { l: 'Schlaf', u: 'h', d: 1 },
  schritte: { l: 'Schritte', u: '', d: 0 },
  aktivkcal: { l: 'Aktiv', u: 'kcal', d: 0 },
  vo2max: { l: 'VO₂max', u: '', d: 1 },
  gewicht: { l: 'Gewicht', u: 'kg', d: 1 }
};

// ---------- Herzfrequenz-Zonen ----------
function hfmax() {
  const p = state.profile;
  if (+p.hfmax) return +p.hfmax;
  if (+p.alter) return Math.round(208 - 0.7 * +p.alter); // Tanaka-Formel
  return null;
}
const ZONE_PCT = [[0.5, 0.6], [0.6, 0.7], [0.7, 0.8], [0.8, 0.9], [0.9, 1]];
const ZONE_NAMES = ['Regeneration', 'Grundlage', 'Tempo', 'Schwelle', 'Maximal'];
const FTP_PCT = [[0, 0.55], [0.56, 0.75], [0.76, 0.9], [0.91, 1.05], [1.06, 1.2]];
function zones() {
  const m = hfmax();
  return m ? ZONE_PCT.map(([a, b], i) => ({ zone: i + 1, name: ZONE_NAMES[i], von: Math.round(m * a), bis: Math.round(m * b) })) : null;
}
function zoneTxt(z, sport) {
  const parts = [];
  const zs = zones();
  if (zs) parts.push(`${zs[z - 1].von}–${zs[z - 1].bis} bpm`);
  if (sport === 'rad' && +state.profile.ftp) {
    const f = +state.profile.ftp, p = FTP_PCT[z - 1];
    parts.push(`${Math.round(f * p[0])}–${Math.round(f * p[1])} W`);
  }
  return parts.length ? ` (${parts.join(' bzw. ')})` : '';
}

// ---------- Einheiten-Bausteine ----------
function sLocker(sport, min) {
  const rad = sport === 'rad';
  const kern = Math.max(10, min - 15);
  const s = [
    `10' locker ${rad ? 'einrollen' : 'einlaufen'}`,
    `${kern}' gleichmäßig in Zone 2${zoneTxt(2, sport)} – du kannst dich noch unterhalten`,
    `5' locker ${rad ? 'ausrollen' : 'auslaufen'}`
  ];
  if (sport === 'lauf' && state.profile.level === 'einsteiger') s.push('Geh-Pausen sind ausdrücklich erlaubt');
  if (rad) s.push('Drinnen: freie Fahrt auf Zwift, flache Strecke');
  return { sport, titel: `${SPORT[sport].l} locker`, dauer: min, intensitaet: 'locker', beschreibung: s.join(' · ') };
}
function sLang(sport, min) {
  const dauer = r5(sport === 'rad' ? min * 1.8 : min * 1.35);
  const s = [
    'Ruhig starten, die ersten 10 Minuten bewusst langsam',
    `${dauer - 15}' in Zone 2${zoneTxt(2, sport)}, kurze Anstiege ruhig hochfahren statt drücken`,
    sport === 'rad' ? 'Alle 20–30 Minuten trinken, ab 90 Minuten etwas essen' : 'Trinken mitnehmen, wenn länger als 60 Minuten',
    'Letzte 5 Minuten ganz locker'
  ];
  return { sport, titel: sport === 'rad' ? 'Lange Grundlagenausfahrt' : 'Langer ruhiger Lauf', dauer, intensitaet: 'locker', beschreibung: s.join(' · ') };
}
function sIntervall(sport, min) {
  const s = sport === 'rad'
    ? ['15\' einrollen, zum Schluss 2 kurze Antritte', `4 × 4' in Zone 4${zoneTxt(4, 'rad')}, dazwischen je 3' locker`, `Restliche Zeit locker in Zone 1–2`, 'Drinnen ideal als strukturiertes Zwift-Workout']
    : ['15\' einlaufen, dann 3 kurze Steigerungsläufe', `6 × 2' zügig in Zone 4${zoneTxt(4, 'lauf')}, dazwischen je 2' traben`, '10\' locker auslaufen'];
  return { sport, titel: `${SPORT[sport].l} Intervalle`, dauer: Math.max(min, sport === 'rad' ? 50 : 45), intensitaet: 'hart', beschreibung: s.join(' · ') };
}
function sKraft(v, min, deload) {
  const lvl = state.profile.level;
  const sets = deload || lvl === 'einsteiger' ? 2 : 3;
  const A = [`Goblet-Kniebeuge ${sets}×10`, `Liegestütz ${sets}×8–12 (erhöht, falls nötig)`, `Kurzhantel-Rudern ${sets}×10 je Seite`, 'Ausfallschritte rückwärts 2×10 je Seite', `Unterarmstütz ${sets}×40 s`, 'Glute Bridge 2×15'];
  const B = [`Rumänisches Kreuzheben ${sets}×10`, `Schulterdrücken ${sets}×10`, `Step-ups ${sets}×10 je Seite`, `Band-Latzug oder Klimmzug-Negativ ${sets}×8`, 'Seitstütz 2×30 s je Seite', 'Dead Bug 2×10 je Seite'];
  const s = ['5\' aufwärmen: Hampelmann, Armkreisen, Kniebeugen ohne Gewicht', ...(v === 'A' ? A : B), 'Pausen 60–90 s; die letzten 2 Wiederholungen sollen fordernd, aber sauber sein'];
  return { sport: 'kraft', titel: `Kraft Ganzkörper ${v}${deload ? ' (leicht)' : ''}`, dauer: clamp(min, 30, 50), intensitaet: 'mittel', beschreibung: s.join(' · ') };
}
function sYoga(min) {
  const s = ['Katze-Kuh 1\'', 'Herabschauender Hund 1\'', 'Hüftbeuger-Dehnung im Ausfallschritt je Seite 1\'', 'Taube je Seite 1–2\'', 'Brustwirbelsäulen-Rotation im Vierfüßlerstand je Seite 10×', 'Rückseitige Oberschenkel im Liegen mit Band je Seite 1\'', 'Kindhaltung 1\'', 'Zum Schluss 5\' ruhig liegen und langsam ausatmen'];
  return { sport: 'yoga', titel: 'Yoga & Mobility', dauer: clamp(min, 20, 40), intensitaet: 'locker', beschreibung: s.join(' · ') };
}
const sRuhe = () => ({ sport: 'ruhe', titel: 'Ruhetag', dauer: 0, intensitaet: 'locker', beschreibung: 'Erholung · Gern ein lockerer Spaziergang von 20–30 Minuten' });

// ---------- Planer ----------
function generatePlan(weeks = 4) {
  const p = state.profile;
  const t = today();
  const start = mondayOf(t);
  const ends = p.sportarten.filter((s) => s === 'rad' || s === 'lauf');
  const hasK = p.sportarten.includes('kraft');
  const hasY = p.sportarten.includes('yoga');
  const days = (p.tage || []).map(Number);
  const base = +p.minuten || 45;
  const next = {};
  // Vergangene Tage behalten
  for (const [d, s] of Object.entries(state.plan)) if (d < t) next[d] = s;

  for (let w = 0; w < weeks; w++) {
    const deload = w === 3;
    const min = r5(base * [1, 1.08, 1.15, 0.75][w]);
    let ei = w;
    const nextE = () => ends[(ei++) % ends.length];
    const want = [];
    if (ends.length) want.push({ h: false, mk: () => sLocker(nextE(), min) });
    if (hasK) want.push({ h: true, mk: () => sKraft('A', min, deload) });
    if (ends.length) want.push({ h: false, long: true, mk: () => sLang(ends.includes('rad') ? 'rad' : ends[0], min) });
    if (hasY) want.push({ h: false, mk: () => sYoga(Math.min(min, 35)) });
    if (hasK) want.push({ h: true, mk: () => sKraft('B', min, deload) });
    if (ends.length && p.level !== 'einsteiger' && !deload) want.push({ h: true, mk: () => sIntervall(nextE(), min) });
    if (ends.length) want.push({ h: false, mk: () => sLocker(nextE(), min) });
    if (hasY) want.push({ h: false, mk: () => sYoga(Math.min(min, 35)) });
    if (ends.length) want.push({ h: false, mk: () => sLocker(nextE(), min) });
    if (!want.length) want.push({ h: false, mk: () => ({ ...sYoga(30), sport: 'mix', titel: 'Bewegung nach Wahl' }) });

    const chosen = [];
    for (let i = 0; i < days.length; i++) chosen.push(want[i % want.length]);

    const assign = {};
    const li = chosen.findIndex((x) => x.long);
    const order = [1, 2, 3, 4, 5, 6, 0].filter((d) => days.includes(d));
    let free = [...order];
    if (li >= 0) {
      const ld = free.includes(+p.langerTag) ? +p.langerTag : free[free.length - 1];
      assign[ld] = chosen.splice(li, 1)[0];
      free = free.filter((d) => d !== ld);
    }
    const hard = chosen.filter((x) => x.h), easy = chosen.filter((x) => !x.h);
    let prevHard = false;
    const wkStart = addDays(start, w * 7);
    [1, 2, 3, 4, 5, 6, 0].forEach((wd, idx) => {
      const date = addDays(wkStart, idx);
      let slot = assign[wd];
      if (!slot && free.includes(wd)) {
        slot = (!prevHard && hard.length) ? hard.shift() : (easy.length ? easy.shift() : hard.shift());
      }
      const s = slot ? slot.mk() : sRuhe();
      prevHard = !!(slot && slot.h);
      if (date >= t) next[date] = { ...s, id: uid(), datum: date, erledigt: false, woche: w + 1, deload };
    });
  }
  state.plan = next;
  save('plan');
}

// ---------- Erholung / Readiness ----------
function series(key, end, n) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = addDays(end, -i);
    const v = state.metrics[d]?.[key];
    out.push({ d, v: v == null || isNaN(v) ? null : +v });
  }
  return out;
}
function stats(arr) {
  const v = arr.filter((x) => x != null);
  if (!v.length) return null;
  const m = v.reduce((a, b) => a + b, 0) / v.length;
  const sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length);
  return { m, sd, n: v.length };
}
function readiness(date = today()) {
  const m = state.metrics[date];
  if (!m) return null;
  const base = (k) => stats(series(k, addDays(date, -1), 28).map((x) => x.v));
  let score = 72, used = 0;
  const why = [];
  if (m.hrv != null) {
    used++;
    const b = base('hrv');
    if (b && b.n >= 5) {
      const z = (m.hrv - b.m) / Math.max(b.sd, b.m * 0.05);
      score += clamp(z * 10, -25, 15);
      why.push(`HRV ${fmt(m.hrv)} ms – ${z > 0.5 ? 'über' : z < -0.5 ? 'unter' : 'im Rahmen von'} deinem Schnitt (${fmt(b.m)} ms)`);
    } else why.push(`HRV ${fmt(m.hrv)} ms – Vergleichswert entsteht nach ein paar Tagen`);
  }
  if (m.ruhepuls != null) {
    used++;
    const b = base('ruhepuls');
    if (b && b.n >= 5) {
      const diff = m.ruhepuls - b.m;
      score -= clamp(diff * 3, -8, 25);
      why.push(`Ruhepuls ${fmt(m.ruhepuls)} – ${diff >= 3 ? 'erhöht' : diff <= -2 ? 'niedriger als sonst' : 'normal'} (Schnitt ${fmt(b.m)})`);
    } else why.push(`Ruhepuls ${fmt(m.ruhepuls)} bpm`);
  }
  if (m.schlaf_h != null) {
    used++;
    score += clamp((m.schlaf_h - 7) * 7, -25, 8);
    why.push(`${fmt(m.schlaf_h, 1)} h Schlaf${m.schlaf_h < 6 ? ' – eher knapp' : ''}`);
  }
  const gestern = state.workouts.filter((w) => w.datum === addDays(date, -1));
  if (gestern.some((w) => +w.rpe >= 8)) { score -= 6; why.push('Gestern harte Einheit'); }
  if (!used) return null;
  score = Math.round(clamp(score, 0, 100));
  const level = score >= 70 ? 'gruen' : score >= 45 ? 'gelb' : 'rot';
  return { score, level, why };
}
const LEVEL_TXT = { gruen: 'Gut erholt', gelb: 'Etwas angeschlagen', rot: 'Erholung nötig' };
const LEVEL_COL = { gruen: 'var(--green)', gelb: 'var(--yellow)', rot: 'var(--red)' };

function adjusted(s, r) {
  if (!s || !r || s.sport === 'ruhe') return { s, note: '' };
  const keep = { id: s.id, datum: s.datum, erledigt: s.erledigt };
  if (r.level === 'rot' && s.sport === 'yoga') return { s: { ...s, dauer: Math.min(s.dauer, 25) }, note: 'Wenig Erholung – heute nur ganz ruhig und kurz.' };
  if (r.level === 'rot') return { s: { ...sYoga(30), ...keep, titel: 'Regeneration statt ' + s.titel }, note: 'Deine Werte sprechen für wenig Erholung – heute nur ruhige Mobility oder ganz frei.' };
  if (r.level === 'gelb') {
    if (s.intensitaet === 'hart' && (s.sport === 'rad' || s.sport === 'lauf')) return { s: { ...sLocker(s.sport, r5(s.dauer * 0.8)), ...keep }, note: 'Intervalle heute durch eine lockere Einheit ersetzt.' };
    if (s.sport === 'kraft') return { s, note: 'Heute pro Übung einen Satz weniger und etwas leichter.' };
    return { s: { ...s, dauer: r5(s.dauer * 0.85) }, note: 'Heute etwas kürzer und ruhig halten.' };
  }
  return { s, note: 'Gute Erholung – Einheit wie geplant.' };
}

// ---------- Import (Kurzbefehl) ----------
function num(v, key) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  let s = String(v).trim();
  if (['schritte', 'aktivkcal'].includes(key)) s = s.replace(/(\d)[.'’ ](?=\d{3}\b)/g, '$1');
  const m = s.match(/-?\d+(?:[.,]\d+)?/);
  return m ? parseFloat(m[0].replace(',', '.')) : null;
}
function parseDate(v) {
  if (!v) return today();
  const s = String(v);
  let m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/(\d{1,2})\.(\d{1,2})\.(\d{2,4})/);
  if (m) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  return today();
}
const KEY_ALIASES = {
  ruhepuls: ['ruhepuls', 'restinghr', 'resting_heart_rate', 'ruheherzfrequenz', 'rhr'],
  hrv: ['hrv', 'herzfrequenzvariabilitaet', 'herzfrequenzvariabilität'],
  schlaf_h: ['schlaf_h', 'schlaf', 'sleep', 'schlafstunden'],
  schritte: ['schritte', 'steps'],
  aktivkcal: ['aktivkcal', 'aktivenergie', 'active_energy', 'kcal'],
  vo2max: ['vo2max', 'vo2'],
  gewicht: ['gewicht', 'weight']
};
function sportFrom(name) {
  const n = String(name || '').toLowerCase();
  if (/rad|cycl|bike|zwift/.test(n)) return 'rad';
  if (/lauf|run|jog/.test(n)) return 'lauf';
  if (/kraft|strength|funktion|hiit/.test(n)) return 'kraft';
  if (/yoga|pilates|dehn|mobil|cool/.test(n)) return 'yoga';
  return 'mix';
}
function normText(t) {
  return String(t || '')
    .replace(/[“”„‟″«»]/g, '"').replace(/[‘’‚‛]/g, "'")
    .replace(/[   ]/g, ' ').replace(/\r/g, '').trim();
}
// Findet "schlüssel": "wert" bzw. schlüssel: wert überall im Text – auch wenn das JSON kaputt ist
function looseExtract(t) {
  const out = {};
  const re = /"?([A-Za-zÄÖÜäöüß_0-9]+)"?\s*[:=]\s*(?:"([^"]*)"|([^,;\n}]+))/g;
  let m;
  while ((m = re.exec(t))) {
    const k = m[1].toLowerCase();
    if (out[k] == null) out[k] = (m[2] !== undefined ? m[2] : m[3]).trim();
  }
  return out;
}
// Schlafdauer in Stunden – versteht 7,2 | 25920 (s) | 432 (min) | 7:12 | 7 Std. 12 Min. | 7h 12m
function parseHours(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v > 1000 ? v / 3600 : v > 24 ? v / 60 : v;
  const s = String(v);
  let m = s.match(/(\d+):(\d{2})(?::(\d{2}))?/);
  if (m) return +m[1] + +m[2] / 60 + (m[3] ? +m[3] / 3600 : 0);
  const h = s.match(/(\d+(?:[.,]\d+)?)\s*(?:h|std|stunde)/i);
  const mi = s.match(/(\d+)\s*(?:m(?!s)|min)/i);
  if (h || mi) return (h ? parseFloat(h[1].replace(',', '.')) : 0) + (mi ? +mi[1] / 60 : 0);
  const n = num(s);
  return n == null ? null : n > 1000 ? n / 3600 : n > 24 ? n / 60 : n;
}
function parseImport(text) {
  const t = normText(text);
  let data = null;
  try { data = JSON.parse(t); } catch {
    const obj = t.match(/\{[\s\S]*\}/);
    if (obj) { try { data = JSON.parse(obj[0].replace(/\n/g, ' ')); } catch { data = null; } }
  }
  if (!data || typeof data !== 'object') data = looseExtract(t);
  const days = Array.isArray(data) ? data : Array.isArray(data?.tage) ? data.tage : [data];
  let nDays = 0, nWo = 0, lastDate = null, found = {}, keys = [];
  for (const raw of days) {
    if (!raw || typeof raw !== 'object') continue;
    const lower = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k.toLowerCase().trim(), v]));
    keys = Object.keys(lower);
    const datum = parseDate(lower.datum || lower.date);
    const entry = {};
    for (const [key, aliases] of Object.entries(KEY_ALIASES)) {
      const a = aliases.find((x) => lower[x] != null && lower[x] !== '');
      if (!a) continue;
      const v = key === 'schlaf_h' ? parseHours(lower[a]) : num(lower[a], key);
      if (v == null || isNaN(v)) continue;
      entry[key] = Math.round(v * 10) / 10;
    }
    if (Object.keys(entry).length) {
      state.metrics[datum] = { ...(state.metrics[datum] || {}), ...entry };
      nDays++; lastDate = datum; found = entry;
    }
    const wos = Array.isArray(lower.workouts) ? lower.workouts : [];
    for (const w of wos) {
      const wl = Object.fromEntries(Object.entries(w).map(([k, v]) => [k.toLowerCase(), v]));
      const wo = {
        id: uid(), datum: parseDate(wl.datum || datum), sport: sportFrom(wl.sport || wl.typ || wl.type),
        dauer: Math.round(num(wl.dauer_min ?? wl.dauer ?? wl.minuten) || 0), kcal: num(wl.kcal), puls: num(wl.puls ?? wl.hf), rpe: num(wl.rpe), notiz: wl.notiz || ''
      };
      if (!wo.dauer) continue;
      if (state.workouts.some((x) => x.datum === wo.datum && x.sport === wo.sport && Math.abs(x.dauer - wo.dauer) <= 2)) continue;
      state.workouts.push(wo); nWo++;
    }
  }
  save('metrics', 'workouts');
  return { nDays, nWo, lastDate, found, keys, raw: t };
}
const IMPORT_FIELDS = ['ruhepuls', 'hrv', 'schlaf_h', 'schritte', 'aktivkcal'];
function importResult(r) {
  const missing = IMPORT_FIELDS.filter((k) => r.found[k] == null);
  if (!missing.length) {
    closeModal();
    toast(`✓ Werte für ${fmtDate(r.lastDate)} übernommen${r.nWo ? ` · ${r.nWo} Training(s)` : ''}`);
    render();
    return;
  }
  render();
  modal(`<h3>${r.nDays ? 'Teilweise übernommen' : 'Keine Werte erkannt'}</h3>
    ${r.nDays ? `<p class="muted small">Für ${fmtDate(r.lastDate, true)}:</p>` : ''}
    <div class="metrics" style="grid-template-columns:repeat(2,1fr)">${IMPORT_FIELDS.map((k) => `<div class="metric"><div class="k">${METRICS[k].l}</div>
      <div class="v ${r.found[k] == null ? 'lvl-rot' : 'lvl-gruen'}">${r.found[k] == null ? 'fehlt' : fmt(r.found[k], METRICS[k].d) + ' <small>' + METRICS[k].u + '</small>'}</div></div>`).join('')}</div>
    <div class="note">${importHint(r, missing)}</div>
    <details><summary>Empfangenen Text anzeigen</summary><pre>${esc(r.raw.slice(0, 1500)) || '(leer)'}</pre>
    <button class="btn small" data-action="copyRaw">Text kopieren</button></details>
    <div class="btns"><button class="btn primary" data-action="close">OK</button><button class="btn" data-action="metricForm" data-date="${r.lastDate || today()}">Fehlendes manuell eintragen</button></div>`);
  window._lastRaw = r.raw;
}
function importHint(r, missing) {
  if (!r.raw) return 'Die Zwischenablage war leer. Führe zuerst den Kurzbefehl aus und öffne dann FitCoach.';
  if (!r.keys.length) return 'Im Text wurde kein Format wie <code>"ruhepuls":"52"</code> gefunden. Prüfe die Text-Aktion am Ende deines Kurzbefehls.';
  const unknown = r.keys.filter((k) => !Object.values(KEY_ALIASES).flat().includes(k) && !['datum', 'date', 'workouts', 'tage'].includes(k));
  let h = `Fehlende Werte sind meist leer, weil die Watch für diesen Zeitraum nichts gespeichert hat (z. B. HRV wird nicht jeden Tag gemessen) oder weil der Filter im Kurzbefehl nichts findet.`;
  if (unknown.length) h += ` Unbekannte Bezeichnungen im Text: <b>${esc(unknown.join(', '))}</b> – bitte genau wie in der Anleitung schreiben.`;
  return h + ' Du kannst mir den empfangenen Text auch schicken.';
}
function backFromShortcut() {
  modal(`<h3>Daten abgeholt? ⌚</h3><p>Tippe auf <b>Jetzt einfügen</b> und danach auf die kleine Blase <b>„Einsetzen“</b>, die iOS einblendet.</p>
    <div class="btns"><button class="btn primary block" data-action="importClip">Jetzt einfügen</button><button class="btn ghost block" data-action="close">Abbrechen</button></div>
    <p class="muted small">Kam eine Fehlermeldung im Kurzbefehl? Prüfe, ob er genau „${esc(state.profile.kurzbefehl || 'FitCoach Daten')}“ heißt (Profil → Name deines Kurzbefehls).</p>`);
}
async function importClipboard() {
  let text = null;
  try { text = await navigator.clipboard.readText(); } catch { text = null; }
  if (text == null) return openPaste('Die App durfte die Zwischenablage nicht lesen. Auf dem iPhone musst du nach dem Tippen auf „Watch-Daten einfügen“ kurz auf die Blase „Einsetzen“ tippen. Alternativ hier einfügen:');
  importResult(parseImport(text));
}

// ---------- KI-Coach ----------
const SYSTEM = `Du bist „FitCoach“, ein erfahrener, freundlicher Ausdauer- und Fitnesscoach in einer persönlichen Trainings-App. Du duzt den Nutzer und antwortest auf Deutsch, klar, konkret und eher knapp (keine langen Einleitungen).

Hauptziel des Nutzers: fit und gesund bleiben – ausgewogen aus Ausdauer (Rad/Zwift, Laufen), Kraft und Yoga/Mobility. Er nutzt eine Apple Watch; Werte kommen per Kurzbefehl in die App.

Trainingsprinzipien:
- etwa 80 % locker (Zone 1–2), 20 % intensiv; nie zwei harte Tage direkt hintereinander, wenn vermeidbar
- Umfang höchstens ca. 10 % pro Woche steigern, alle 3–4 Wochen eine leichtere Woche
- Kraft 2× pro Woche Ganzkörper, Mobility/Yoga zur Regeneration
- Erholung über HRV-Trend (sinkend = Vorsicht), Ruhepuls (mehrere Schläge über Schnitt = Vorsicht) und Schlaf beurteilen; Einzelwerte nicht überbewerten, Trends zählen
- Profilangaben (Trainingstage, Zeit, Ausstattung, Notizen zu Beschwerden) respektieren

Nutze die mitgelieferten Daten konkret (Zahlen, Trends, Datum). Wenn Daten fehlen, sag kurz, welche, statt zu raten.
Du stellst keine Diagnosen. Bei Schmerzen, Brustdruck, Schwindel, Atemnot, Fieber/Infekt oder über mehrere Tage deutlich erhöhtem Ruhepuls: Training pausieren und ärztlich abklären lassen.

Planänderungen: Wenn der Nutzer eine Anpassung möchte oder du eine konkrete Änderung vorschlägst, hänge am Ende genau EINEN Codeblock in diesem Format an (nur geänderte Tage, Datum im Format JJJJ-MM-TT, Schritte in "beschreibung" mit " · " trennen):
\`\`\`json
{"plan":[{"datum":"2026-01-05","sport":"rad","titel":"Rad locker","dauer":45,"intensitaet":"locker","beschreibung":"10' einrollen · 30' Zone 2 · 5' ausrollen"}]}
\`\`\`
Erlaubte Werte: sport = rad | lauf | kraft | yoga | mix | ruhe; intensitaet = locker | mittel | hart. Die App zeigt dann einen Button zum Übernehmen.`;

function aiContext() {
  const t = today();
  const metriken = [];
  for (let i = 27; i >= 0; i--) { const d = addDays(t, -i); if (state.metrics[d]) metriken.push({ datum: d, ...state.metrics[d] }); }
  const trainings = state.workouts.filter((w) => w.datum >= addDays(t, -28)).sort((a, b) => a.datum.localeCompare(b.datum)).map(({ id, planId, ...w }) => w);
  const plan = Object.values(state.plan).filter((s) => s.datum >= addDays(t, -7) && s.datum <= addDays(t, 21))
    .sort((a, b) => a.datum.localeCompare(b.datum)).map(({ id, woche, deload, ...s }) => s);
  const p = { ...state.profile, trainingstage: (state.profile.tage || []).map((d) => WD_LONG[d]), langer_tag: WD_LONG[state.profile.langerTag] };
  delete p.tage; delete p.langerTag;
  return { heute: t, wochentag: WD_LONG[parseISO(t).getDay()], profil: p, hfmax: hfmax(), zonen: zones(), erholung_heute: readiness(t), metriken_letzte_28_tage: metriken, trainings_letzte_28_tage: trainings, trainingsplan: plan };
}

async function askClaude(userText) {
  const key = state.settings.apiKey.trim();
  if (!key) { handoff(userText); return; }
  state.chat.push({ role: 'user', content: userText, t: Date.now() });
  state.busy = true; save('chat'); render();
  try {
    const history = state.chat.filter((m) => !m.error).slice(-16).map((m) => ({ role: m.role, content: m.content }));
    while (history.length && history[0].role !== 'user') history.shift();
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      },
      body: JSON.stringify({
        model: state.settings.model || 'claude-sonnet-5-5',
        max_tokens: 2500,
        system: [{ type: 'text', text: SYSTEM }, { type: 'text', text: 'AKTUELLE DATEN (JSON):\n' + JSON.stringify(aiContext()) }],
        messages: history
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data?.error?.message || res.statusText;
      const hint = res.status === 401 ? 'API-Key ungültig – bitte im Profil prüfen.' : res.status === 429 ? 'Zu viele Anfragen oder Guthaben aufgebraucht.' : res.status === 404 ? 'Modell nicht gefunden – bitte im Profil ein anderes Modell wählen.' : '';
      throw new Error(`${hint} (${res.status}: ${msg})`);
    }
    const text = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    state.chat.push({ role: 'assistant', content: text || '(keine Antwort)', t: Date.now() });
  } catch (e) {
    state.chat.push({ role: 'assistant', content: 'Fehler: ' + (e.message || 'Keine Verbindung'), error: true, t: Date.now() });
  }
  state.busy = false; save('chat'); render();
}

function extractPlan(text) {
  const m = String(text).match(/```(?:json)?\s*([\s\S]*?)```/);
  if (!m) return null;
  try {
    const obj = JSON.parse(m[1]);
    const arr = Array.isArray(obj) ? obj : obj.plan;
    if (!Array.isArray(arr)) return null;
    return arr.filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s.datum) && SPORT[s.sport]);
  } catch { return null; }
}
function mdLite(text) {
  const plan = extractPlan(text);
  let t = String(text).replace(/```(?:json)?[\s\S]*?```/g, plan ? `\n[[PLAN]]\n` : '');
  const lines = esc(t).split('\n');
  let html = '', inList = false;
  for (let l of lines) {
    l = l.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
    const li = l.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)/);
    if (li) { if (!inList) { html += '<ul>'; inList = true; } html += `<li>${li[1]}</li>`; continue; }
    if (inList) { html += '</ul>'; inList = false; }
    if (/^#{1,4}\s/.test(l)) { html += `<p><b>${l.replace(/^#+\s/, '')}</b></p>`; continue; }
    if (l.trim() === '[[PLAN]]') { html += `<p class="note">📋 Planvorschlag für ${plan.length} Tag(e)</p>`; continue; }
    if (l.trim()) html += `<p>${l}</p>`;
  }
  if (inList) html += '</ul>';
  return html;
}
function applyPlan(items) {
  for (const s of items) {
    const ex = state.plan[s.datum];
    state.plan[s.datum] = {
      ...(ex || {}), sport: s.sport, titel: s.titel || SPORT[s.sport].l, dauer: +s.dauer || 0,
      intensitaet: ['locker', 'mittel', 'hart'].includes(s.intensitaet) ? s.intensitaet : 'mittel',
      beschreibung: s.beschreibung || '', datum: s.datum, id: ex?.id || uid(), erledigt: ex?.erledigt || false, ki: true
    };
  }
  save('plan');
}

// ---------- UI-Bausteine ----------
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg; el.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.remove('show'), 2600);
}
function modal(html) { $('#modal-body').innerHTML = html; const d = $('#modal'); if (!d.open) d.showModal(); }
function closeModal() { const d = $('#modal'); if (d.open) d.close(); }

function ring(score, color) {
  const r = 42, c = 2 * Math.PI * r, off = c * (1 - score / 100);
  return `<div class="ring"><svg width="96" height="96" viewBox="0 0 96 96"><circle cx="48" cy="48" r="${r}" fill="none" stroke="var(--line)" stroke-width="9"/>
    <circle cx="48" cy="48" r="${r}" fill="none" stroke="${color}" stroke-width="9" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${off}"/></svg>
    <div class="val">${score}</div></div>`;
}
function spark(data, color = 'var(--accent2)', w = 170, h = 34) {
  const vals = data.map((x) => x.v).filter((v) => v != null);
  if (vals.length < 2) return `<svg width="${w}" height="${h}"></svg>`;
  const min = Math.min(...vals), max = Math.max(...vals), span = max - min || 1;
  const step = w / (data.length - 1);
  let path = '', pen = false, last = null;
  data.forEach((p, i) => {
    if (p.v == null) { pen = false; return; }
    const x = i * step, y = h - 4 - ((p.v - min) / span) * (h - 8);
    path += `${pen ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)} `; pen = true; last = [x, y];
  });
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><path d="${path}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    ${last ? `<circle cx="${last[0]}" cy="${last[1]}" r="3" fill="${color}"/>` : ''}</svg>`;
}
function stepsList(desc) {
  const parts = String(desc || '').split(/\s·\s|\n/).map((s) => s.trim()).filter(Boolean);
  return parts.length > 1 ? `<ol class="steps">${parts.map((p) => `<li>${esc(p)}</li>`).join('')}</ol>` : `<p>${esc(desc)}</p>`;
}
function sessionHead(s) {
  const sp = SPORT[s.sport] || SPORT.mix;
  return `<div class="row"><span style="font-size:30px">${sp.i}</span><div class="grow"><h3>${esc(s.titel)}</h3>
    <div class="row wrap" style="gap:6px">${s.dauer ? `<span class="badge">${s.dauer} min</span>` : ''}
    ${s.sport !== 'ruhe' ? `<span class="badge ${s.intensitaet}">${INT_LBL[s.intensitaet] || s.intensitaet}</span>` : ''}
    ${s.ki ? '<span class="badge ki">KI</span>' : ''}${s.deload ? '<span class="badge">Erholungswoche</span>' : ''}</div></div></div>`;
}

// ---------- Views ----------
function viewHeute() {
  const t = today();
  const p = state.profile;
  let html = '';
  if (!+p.alter && !+p.hfmax) {
    html += `<div class="card"><h2>Los geht's</h2><p>Trag kurz dein Alter, deine Trainingstage und Sportarten ein – dann erstellt FitCoach deinen Plan und berechnet deine Pulszonen.</p>
      <div class="btns"><button class="btn primary" data-action="tab" data-tab="profil">Profil einrichten</button></div></div>`;
  }
  const r = readiness(t);
  if (r) {
    html += `<div class="card"><h2>Erholung heute</h2><div class="ready">${ring(r.score, LEVEL_COL[r.level])}
      <div><div class="lvl-${r.level}" style="font-weight:700;font-size:18px">${LEVEL_TXT[r.level]}</div><ul>${r.why.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div></div></div>`;
  } else {
    html += `<div class="card"><h2>Erholung heute</h2><p class="muted">Noch keine Watch-Werte für heute. Führe deinen Kurzbefehl aus und tippe dann auf „Watch-Daten einfügen“.</p></div>`;
  }
  html += `<div class="btns" style="margin-top:0"><button class="btn primary grow" data-action="runShortcut">⌚ Health-Daten holen</button><button class="btn" data-action="importClip">Einfügen</button><button class="btn" data-action="metricForm">Manuell</button></div>`;

  const s = state.plan[t];
  if (s) {
    const a = adjusted(s, r);
    html += `<div class="card"><h2>Heutige Einheit</h2>${sessionHead(a.s)}
      ${a.note ? `<div class="note">${esc(a.note)}${a.s !== s ? `<br><span class="muted small">Ursprünglich: ${esc(s.titel)}, ${s.dauer} min</span>` : ''}</div>` : ''}
      ${stepsList(a.s.beschreibung)}
      <div class="btns">${s.sport !== 'ruhe' ? (s.erledigt ? '<span class="badge locker">✓ erledigt</span>' : `<button class="btn primary" data-action="logForm" data-date="${t}" data-adj="1">✓ Erledigt</button>`) : ''}
      <button class="btn" data-action="askAbout" data-date="${t}">✦ Coach fragen</button></div></div>`;
  } else {
    html += `<div class="card"><h2>Heutige Einheit</h2><p class="muted">Für heute ist nichts geplant.</p><div class="btns"><button class="btn" data-action="genPlan">Plan erstellen</button></div></div>`;
  }

  const m = state.metrics[t] || {};
  html += `<div class="card"><h2>Werte heute</h2><div class="metrics">${['ruhepuls', 'hrv', 'schlaf_h', 'schritte', 'aktivkcal', 'vo2max'].map((k) =>
    `<div class="metric"><div class="k">${METRICS[k].l}</div><div class="v">${fmt(m[k], METRICS[k].d)} <small>${METRICS[k].u}</small></div></div>`).join('')}</div></div>`;

  const tr = [['ruhepuls', 'var(--red)'], ['hrv', 'var(--accent2)'], ['schlaf_h', '#a78bfa'], ['schritte', 'var(--accent)']];
  html += `<div class="card"><h2>Trend 14 Tage</h2>${tr.map(([k, c]) => {
    const d = series(k, t, 14); const st = stats(d.map((x) => x.v));
    return `<div class="trend"><div><div class="lbl">${METRICS[k].l}</div><div class="muted small">Ø ${st ? fmt(st.m, METRICS[k].d) : '–'} ${METRICS[k].u}</div></div>${spark(d, c)}</div>`;
  }).join('')}</div>`;

  const next = Object.values(state.plan).filter((x) => x.datum > t && x.sport !== 'ruhe').sort((a, b) => a.datum.localeCompare(b.datum)).slice(0, 3);
  if (next.length) html += `<div class="card"><h2>Als Nächstes</h2>${next.map((x) => `<div class="wo" data-action="openSession" data-date="${x.datum}" style="cursor:pointer"><span style="font-size:22px">${SPORT[x.sport].i}</span><div class="grow"><b>${esc(x.titel)}</b><div class="muted small">${fmtDate(x.datum)} · ${x.dauer} min</div></div><span class="badge ${x.intensitaet}">${INT_LBL[x.intensitaet]}</span></div>`).join('')}</div>`;
  return html;
}

function viewPlan() {
  const t = today();
  const start = addDays(mondayOf(t), state.planWeek * 7);
  const end = addDays(start, 6);
  let html = `<div class="weeknav"><button class="btn small" data-action="week" data-d="-1">‹</button>
    <div style="text-align:center"><b>${state.planWeek === 0 ? 'Diese Woche' : state.planWeek === 1 ? 'Nächste Woche' : state.planWeek === -1 ? 'Letzte Woche' : 'Woche'}</b><div class="muted small">${fmtDate(start)} – ${fmtDate(end)}</div></div>
    <button class="btn small" data-action="week" data-d="1">›</button></div>`;
  let mins = 0, done = 0, total = 0;
  for (let i = 0; i < 7; i++) {
    const d = addDays(start, i);
    const s = state.plan[d];
    const dd = parseISO(d);
    if (s && s.sport !== 'ruhe') { mins += +s.dauer || 0; total++; if (s.erledigt) done++; }
    html += `<div class="day ${d === t ? 'today' : ''} ${s?.erledigt ? 'done' : ''}" data-action="openSession" data-date="${d}">
      <div class="date"><b>${dd.getDate()}</b><span>${WD[dd.getDay()]}</span></div>
      <div class="ico">${s ? SPORT[s.sport]?.i || '⚡' : '·'}</div>
      <div class="grow"><div class="t">${s ? esc(s.titel) : '<span class="muted">nichts geplant</span>'}</div>
      <div class="muted small">${s && s.dauer ? s.dauer + ' min · ' + (INT_LBL[s.intensitaet] || '') : ''}${s?.ki ? ' · KI' : ''}</div></div>
      ${s && s.sport !== 'ruhe' ? `<div class="check ${s.erledigt ? 'on' : ''}">${s.erledigt ? '✓' : ''}</div>` : ''}</div>`;
  }
  html += `<p class="muted small" style="text-align:center">${total} Einheiten · ${Math.round(mins / 6) / 10} h geplant · ${done} erledigt</p>`;
  html += `<div class="btns"><button class="btn primary grow" data-action="aiPlan">✦ Mit KI anpassen</button><button class="btn grow" data-action="genPlan">↻ Neu erstellen</button></div>`;
  const zs = zones();
  html += `<div class="card"><h2>Deine Pulszonen</h2>${zs ? `<div class="zones">${zs.map((z) => `<b>Zone ${z.zone}</b><span>${z.von}–${z.bis} bpm · ${z.name}</span>`).join('')}</div>
    <p class="muted small">Basis: max. Herzfrequenz ${hfmax()} bpm ${+state.profile.hfmax ? '(eigene Angabe)' : '(geschätzt aus dem Alter – eigener Messwert ist genauer)'}${+state.profile.ftp ? ` · FTP ${state.profile.ftp} W` : ''}</p>`
    : '<p class="muted">Trag im Profil dein Alter oder deine maximale Herzfrequenz ein.</p>'}</div>`;
  return html;
}

const CHIPS = [
  'Wie fit bin ich heute – soll ich wie geplant trainieren?',
  'Analysiere meine letzten 4 Wochen: Was läuft gut, was sollte ich ändern?',
  'Passe meinen Plan für die nächsten 7 Tage an meine aktuellen Werte an.',
  'Ich habe diese Woche wenig Zeit – kürze den Plan sinnvoll.',
  'Erklär mir, wie ich meine HRV- und Ruhepuls-Werte lesen soll.'
];
function viewCoach() {
  const direct = !!state.settings.apiKey;
  let html = `<div class="card"><h2>So funktioniert's</h2><ol class="steps" style="margin-top:0">
    <li>Frage eintippen oder unten einen Vorschlag antippen</li>
    <li><b>„An Claude übergeben“</b> kopiert Frage und Daten. Dann in der Claude-App einen neuen Chat öffnen und einfügen</li>
    <li>Claudes Antwort kopieren (Kopieren-Symbol unter der Antwort) und hier <b>„Antwort einfügen“</b> tippen. Planvorschläge übernimmst du dann mit einem Tipp</li></ol></div>`;
  html += '<div class="chat">';
  state.chat.forEach((m, i) => {
    if (m.role === 'user') { html += `<div class="msg user">${esc(m.content)}${m.pending ? '<div class="small" style="opacity:.7;margin-top:4px">↗ an Claude übergeben – Antwort ausstehend</div>' : ''}</div>`; return; }
    const plan = !m.error && extractPlan(m.content);
    html += `<div class="msg assistant ${m.error ? 'error' : ''}">${m.error ? esc(m.content) : mdLite(m.content)}
      ${plan && plan.length ? `<div class="btns">${m.applied ? '<span class="badge locker">✓ in den Plan übernommen</span>' : `<button class="btn primary small" data-action="applyAI" data-i="${i}">Vorschlag übernehmen</button><button class="btn small" data-action="previewAI" data-i="${i}">Ansehen</button>`}</div>` : ''}</div>`;
  });
  if (state.busy) html += `<div class="msg assistant typing">Coach denkt nach …</div>`;
  html += '</div>';
  html += `<div class="chips">${CHIPS.map((c) => `<button class="chip" data-action="chip">${esc(c)}</button>`).join('')}</div>`;
  html += `<form class="composer" data-form="chat" style="flex-direction:column"><textarea name="q" rows="2" placeholder="Was möchtest du deinen Coach fragen?" ${state.busy ? 'disabled' : ''}></textarea>
    <div class="row"><button class="btn primary grow" data-action="handoff">↗ An Claude übergeben</button>${direct ? `<button class="btn" ${state.busy ? 'disabled' : ''}>Direkt (API)</button>` : ''}</div></form>`;
  html += `<div class="btns" style="margin-top:0"><button class="btn block" data-action="pasteAnswer">⤓ Antwort von Claude einfügen</button></div>`;
  if (state.chat.length) html += `<div style="text-align:center;margin-top:8px"><button class="btn ghost small" data-action="clearChat">Verlauf leeren</button></div>`;
  return html;
}

// ---------- Übergabe an die Claude-App (kostenlos, ohne API-Key) ----------
function buildHandoff(q) {
  const ctx = aiContext();
  ctx.trainingsplan = ctx.trainingsplan.filter((x) => x.datum >= addDays(ctx.heute, -3) && x.datum <= addDays(ctx.heute, 14));
  return `${SYSTEM}

Wichtig: Diese Nachricht kommt aus meiner Trainings-App FitCoach. Antworte direkt auf meine Frage unten. Erstelle KEINE App, kein Artefakt und keine Datei – nur eine normale Chat-Antwort (ggf. mit dem json-Codeblock am Ende), die ich in die App zurückkopiere.

AKTUELLE DATEN (JSON):
${JSON.stringify(ctx)}

MEINE FRAGE:
${q}`;
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}
async function handoff(q) {
  const text = buildHandoff(q);
  const ok = await copyText(text);
  state.chat.push({ role: 'user', content: q, pending: true, t: Date.now() });
  save('chat'); render();
  if (ok) {
    modal(`<h3>Kopiert ✓</h3><p>Frage und deine Daten liegen in der Zwischenablage. Öffne jetzt die Claude-App, starte einen <b>neuen Chat</b> und füge den Text ein.</p>
      <p class="muted small">Danach Claudes Antwort kopieren und hier auf „Antwort von Claude einfügen“ tippen.</p>
      <div class="btns"><a class="btn primary" href="https://claude.ai/new" target="_blank" rel="noopener">Claude öffnen</a><button class="btn ghost" data-action="close">Schließen</button></div>`);
  } else {
    modal(`<h3>Bitte manuell kopieren</h3><p class="muted small">Text markieren (lange tippen → Alles auswählen → Kopieren) und in einen neuen Claude-Chat einfügen.</p>
      <textarea rows="8" readonly onfocus="this.select()">${esc(text)}</textarea>
      <div class="btns"><a class="btn primary" href="https://claude.ai/new" target="_blank" rel="noopener">Claude öffnen</a><button class="btn ghost" data-action="close">Schließen</button></div>`);
  }
}
function addAnswer(text) {
  const t = String(text || '').trim();
  if (!t) return false;
  const pend = [...state.chat].reverse().find((m) => m.pending);
  if (pend) pend.pending = false;
  state.chat.push({ role: 'assistant', content: t, t: Date.now() });
  save('chat'); render();
  const plan = extractPlan(t);
  toast(plan?.length ? `Antwort übernommen – Planvorschlag für ${plan.length} Tag(e)` : 'Antwort übernommen');
  return true;
}
function pasteAnswerModal() {
  modal(`<h3>Antwort von Claude einfügen</h3><p class="muted small">Zwischenablage war leer oder nicht lesbar. Füge Claudes Antwort hier ein:</p>
    <form data-form="answer"><textarea name="t" rows="8"></textarea>
    <div class="btns"><button class="btn primary">Übernehmen</button><button type="button" class="btn ghost" data-action="close">Abbrechen</button></div></form>`);
}

function viewVerlauf() {
  const t = today();
  let html = `<div class="btns" style="margin-top:0"><button class="btn primary grow" data-action="logForm">+ Training eintragen</button><button class="btn" data-action="metricForm">+ Werte</button></div>`;
  // Wochenbalken (letzte 6 Wochen)
  const weeks = [];
  for (let w = 5; w >= 0; w--) {
    const s = addDays(mondayOf(t), -7 * w), e = addDays(s, 6);
    const by = {};
    state.workouts.filter((x) => x.datum >= s && x.datum <= e).forEach((x) => { by[x.sport] = (by[x.sport] || 0) + (+x.dauer || 0); });
    weeks.push({ s, by, tot: Object.values(by).reduce((a, b) => a + b, 0) });
  }
  const max = Math.max(60, ...weeks.map((w) => w.tot));
  html += `<div class="card"><h2>Trainingszeit pro Woche</h2><div class="bars">${weeks.map((w) => `<div class="bar"><div class="muted small" style="text-align:center">${w.tot ? Math.round(w.tot / 6) / 10 + 'h' : ''}</div>
    <div class="stack">${Object.entries(w.by).map(([k, v]) => `<div style="height:${(v / max) * 90}px;background:${SPORT[k].c}"></div>`).join('')}</div><div class="lbl">${fmtDate(w.s).slice(3)}</div></div>`).join('')}</div>
    <div class="legend">${['rad', 'lauf', 'kraft', 'yoga', 'mix'].map((k) => `<span><i style="background:${SPORT[k].c}"></i>${SPORT[k].l}</span>`).join('')}</div></div>`;

  const list = [...state.workouts].sort((a, b) => b.datum.localeCompare(a.datum)).slice(0, 30);
  html += `<div class="card"><h2>Trainings</h2>${list.length ? list.map((w) => `<div class="wo"><span style="font-size:22px">${SPORT[w.sport]?.i || '⚡'}</span>
    <div class="grow"><b>${SPORT[w.sport]?.l || w.sport}</b> · ${w.dauer} min<div class="muted small">${fmtDate(w.datum)}${w.puls ? ' · Ø ' + w.puls + ' bpm' : ''}${w.kcal ? ' · ' + Math.round(w.kcal) + ' kcal' : ''}${w.rpe ? ' · Anstrengung ' + w.rpe + '/10' : ''}${w.notiz ? ' · ' + esc(w.notiz) : ''}</div></div>
    <button class="btn ghost small danger" data-action="delWorkout" data-id="${w.id}">✕</button></div>`).join('') : '<p class="muted">Noch keine Trainings eingetragen.</p>'}</div>`;

  const rows = [];
  for (let i = 0; i < 14; i++) { const d = addDays(t, -i); if (state.metrics[d]) rows.push([d, state.metrics[d]]); }
  html += `<div class="card"><h2>Watch-Werte</h2>${rows.length ? `<div style="overflow-x:auto"><table><tr><th>Tag</th><th>Ruhe</th><th>HRV</th><th>Schlaf</th><th>Schritte</th><th>kcal</th></tr>
    ${rows.map(([d, m]) => `<tr data-action="metricForm" data-date="${d}" style="cursor:pointer"><td>${fmtDate(d)}</td><td>${fmt(m.ruhepuls)}</td><td>${fmt(m.hrv)}</td><td>${fmt(m.schlaf_h, 1)}</td><td>${fmt(m.schritte)}</td><td>${fmt(m.aktivkcal)}</td></tr>`).join('')}</table></div>` : '<p class="muted">Noch keine Werte importiert.</p>'}</div>`;
  return html;
}

function shortcutGuide() {
  const n = esc(state.profile.kurzbefehl || 'FitCoach Daten');
  return `<details><summary>⌚ Kurzbefehl einrichten (einmalig, ca. 10 Min.)</summary>
  <p class="muted small">App „Kurzbefehle“ öffnen → „+“ → oben den Namen auf <b>${n}</b> ändern. Dann diese Aktionen über die Suche unten hinzufügen. Bezeichnungen können je nach iOS-Version leicht abweichen.</p>
  <ol>
    <li><b>Ruhepuls:</b> „Gesundheitsproben suchen“ → Typ auf <i>Ruheherzfrequenz</i>, Startdatum <i>ist heute</i>, Sortieren nach <i>Startdatum</i>, Reihenfolge <i>Neueste zuerst</i>, Begrenzen an, <i>1</i>.</li>
    <li><b>HRV:</b> „Gesundheitsproben suchen“ → Typ <i>Herzfrequenzvariabilität</i>, Startdatum <i>ist in den letzten 1 Tage</i>. Darunter „Statistik berechnen“ → <i>Durchschnitt</i>.</li>
    <li><b>Schritte:</b> „Gesundheitsproben suchen“ → Typ <i>Schritte</i>, Startdatum <i>ist heute</i>. Darunter „Statistik berechnen“ → <i>Summe</i>.</li>
    <li><b>Aktivenergie:</b> wie Schritte, nur Typ <i>Aktive Energie</i>, wieder mit „Statistik berechnen“ → <i>Summe</i>.</li>
    <li><b>Schlaf (optional):</b> „Gesundheitsproben suchen“ → Typ <i>Schlafanalyse</i>, Startdatum <i>ist in den letzten 1 Tage</i>, Filter hinzufügen: Wert <i>ist nicht</i> „Im Bett“ und Wert <i>ist nicht</i> „Wach“. Darunter „Details von Gesundheitsproben abrufen“ → <i>Dauer</i>, darunter „Statistik berechnen“ → <i>Summe</i>.</li>
    <li><b>Wörterbuch:</b> Aktion „Wörterbuch“ hinzufügen und mit „Neues Objekt hinzufügen“ → <i>Text</i> diese Schlüssel anlegen:
      <pre>datum
ruhepuls
hrv
schritte
aktivkcal
schlaf_h</pre>
      Als Wert jeweils ins Feld tippen → <i>Variable auswählen</i> → das Ergebnis der passenden Aktion von oben antippen (bei HRV, Schritten, Energie und Schlaf das Ergebnis von „Statistik berechnen“). Bei <i>datum</i> die Variable <i>Aktuelles Datum</i> wählen, sie antippen und das Format auf <i>Eigenes</i> mit <code>yyyy-MM-dd</code> stellen.</li>
    <li>„In Zwischenablage kopieren“ hinzufügen (Eingabe: <i>Wörterbuch</i>). Fertig.</li>
    <li>Einmal mit ▶︎ testen: iOS fragt nach dem Zugriff auf Health-Daten → <b>Erlauben</b> (alle Kategorien einschalten).</li>
  </ol>
  <p class="muted small">Danach in FitCoach auf „⌚ Health-Daten holen“ tippen. Die App startet den Kurzbefehl; oben links erscheint „◀ FitCoach“ – antippen, dann „Jetzt einfügen“ → „Einsetzen“. Workouts trägst du mit „✓ Erledigt“ ein.</p></details>`;
}

function viewProfil() {
  const p = state.profile, st = state.settings;
  const chk = (name, val, label, list) => `<label><input type="checkbox" name="${name}" value="${val}" ${list.map(String).includes(String(val)) ? 'checked' : ''}>${label}</label>`;
  return `<form class="card" data-form="profile"><h2>Über dich</h2>
    <div class="grid2"><div><label>Alter</label><input name="alter" type="number" inputmode="numeric" value="${esc(p.alter)}"></div>
    <div><label>Gewicht (kg)</label><input name="gewicht" type="number" inputmode="decimal" step="0.1" value="${esc(p.gewicht)}"></div>
    <div><label>Max. Herzfrequenz (optional)</label><input name="hfmax" type="number" inputmode="numeric" placeholder="${hfmax() ? 'geschätzt ' + hfmax() : ''}" value="${esc(p.hfmax)}"></div>
    <div><label>FTP Rad in Watt (optional)</label><input name="ftp" type="number" inputmode="numeric" value="${esc(p.ftp)}"></div></div>
    <label>Trainingsstand</label><select name="level">${[['einsteiger', 'Einsteiger / Wiedereinstieg'], ['mittel', 'Regelmäßig aktiv'], ['fortgeschritten', 'Fortgeschritten']].map(([v, l]) => `<option value="${v}" ${p.level === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <h2 style="margin-top:18px">Training</h2>
    <label>Sportarten</label><div class="checks">${['rad', 'lauf', 'kraft', 'yoga'].map((k) => chk('sportarten', k, SPORT[k].i + ' ' + SPORT[k].l, p.sportarten)).join('')}</div>
    <label>Trainingstage</label><div class="checks">${[1, 2, 3, 4, 5, 6, 0].map((d) => chk('tage', d, WD[d], p.tage)).join('')}</div>
    <div class="grid2"><div><label>Minuten pro Einheit</label><input name="minuten" type="number" inputmode="numeric" value="${esc(p.minuten)}"></div>
    <div><label>Tag für die lange Einheit</label><select name="langerTag">${[6, 0, 5, 3].map((d) => `<option value="${d}" ${+p.langerTag === d ? 'selected' : ''}>${WD_LONG[d]}</option>`).join('')}</select></div></div>
    <label>Name deines Kurzbefehls</label><input name="kurzbefehl" value="${esc(p.kurzbefehl || 'FitCoach Daten')}">
    <label>Ausstattung</label><input name="ausstattung" value="${esc(p.ausstattung)}">
    <label>Notizen für den Coach (Beschwerden, Vorlieben, Termine)</label><textarea name="notizen" rows="3" placeholder="z. B. Knie zwickt beim Laufen bergab, Mittwoch nur 30 Minuten">${esc(p.notizen)}</textarea>
    <div class="btns"><button class="btn primary block">Speichern</button></div></form>

  <div class="card"><h2>KI-Coach</h2><p class="small">Der Coach läuft kostenlos über deine Claude-App: Im Coach-Tab auf „An Claude übergeben“ tippen, in Claude einfügen und die Antwort zurückkopieren.</p>
  <details><summary>Optional: direkte Antworten per API-Key (kostenpflichtig)</summary><form data-form="settings">
    <label>Anthropic-API-Key</label><input name="apiKey" type="password" autocomplete="off" placeholder="sk-ant-…" value="${esc(st.apiKey)}">
    <p class="muted small">Bekommst du unter console.anthropic.com → API Keys. Der Key wird nur auf diesem Gerät gespeichert und direkt an Anthropic geschickt. Tipp: In der Console ein monatliches Ausgabenlimit setzen.</p>
    <label>Modell</label><select name="model">${[['claude-sonnet-5-5', 'Claude Sonnet 5.5 – empfohlen'], ['claude-haiku-5-5', 'Claude Haiku 5.5 – schnell & günstig'], ['claude-opus-5-5', 'Claude Opus 5.5 – am gründlichsten']].map(([v, l]) => `<option value="${v}" ${st.model === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <div class="btns"><button class="btn primary">Speichern</button><button type="button" class="btn" data-action="testKey">Verbindung testen</button></div></form></details></div>

  <div class="card"><h2>Apple Watch</h2>${shortcutGuide()}
    <details><summary>Testdaten zum Ausprobieren</summary><p class="muted small">Füllt die letzten 21 Tage mit Beispielwerten, damit du alles ausprobieren kannst. Echte Werte überschreiben sie später.</p>
    <button class="btn small" data-action="demo">Beispieldaten laden</button></details></div>

  <div class="card"><h2>Daten</h2><p class="muted small">Alles liegt nur in diesem Browser. Mach ab und zu ein Backup – z. B. bevor du die App neu installierst.</p>
    <div class="btns"><button class="btn" data-action="exportData">Backup exportieren</button><label class="btn" style="margin:0;color:var(--text)">Backup laden<input type="file" accept="application/json,.json" data-action-change="importFile" hidden></label>
    <button class="btn danger" data-action="wipe">Alles löschen</button></div></div>
  <p class="muted small" style="text-align:center">FitCoach 1.0 · kein Ersatz für ärztlichen Rat</p>`;
}

// ---------- Modals ----------
function openSession(date) {
  const s = state.plan[date] || { ...sRuhe(), datum: date, id: uid(), sport: 'ruhe' };
  modal(`<div class="muted small">${fmtDate(date, true)}</div>${sessionHead(s)}${stepsList(s.beschreibung)}
    <div class="btns">${s.sport !== 'ruhe' ? (s.erledigt ? `<button class="btn" data-action="undone" data-date="${date}">Nicht erledigt</button>` : `<button class="btn primary" data-action="logForm" data-date="${date}">✓ Erledigt</button>`) : ''}
    <button class="btn" data-action="editSession" data-date="${date}">Bearbeiten</button><button class="btn" data-action="askAbout" data-date="${date}">✦ Coach</button><button class="btn ghost" data-action="close">Schließen</button></div>`);
}
function editSession(date) {
  const s = state.plan[date] || { sport: 'ruhe', titel: 'Ruhetag', dauer: 0, intensitaet: 'locker', beschreibung: '' };
  modal(`<h3>Einheit bearbeiten</h3><div class="muted small">${fmtDate(date, true)}</div><form data-form="session" data-date="${date}">
    <label>Sportart</label><select name="sport">${Object.entries(SPORT).map(([k, v]) => `<option value="${k}" ${s.sport === k ? 'selected' : ''}>${v.i} ${v.l}</option>`).join('')}</select>
    <label>Titel</label><input name="titel" value="${esc(s.titel)}">
    <div class="grid2"><div><label>Dauer (min)</label><input name="dauer" type="number" value="${esc(s.dauer)}"></div>
    <div><label>Intensität</label><select name="intensitaet">${Object.entries(INT_LBL).map(([k, v]) => `<option value="${k}" ${s.intensitaet === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div></div>
    <label>Ablauf (Schritte mit „ · “ trennen)</label><textarea name="beschreibung" rows="5">${esc(s.beschreibung)}</textarea>
    <div class="btns"><button class="btn primary">Speichern</button><button type="button" class="btn ghost" data-action="close">Abbrechen</button></div></form>`);
}
function logForm(date, useAdjusted) {
  const d = date || today();
  let s = state.plan[d];
  if (s && useAdjusted) s = { ...adjusted(s, readiness(d)).s };
  const sp = s && s.sport !== 'ruhe' ? s.sport : 'rad';
  modal(`<h3>Training eintragen</h3><form data-form="workout" data-plan="${s && s.sport !== 'ruhe' ? d : ''}">
    <div class="grid2"><div><label>Datum</label><input name="datum" type="date" value="${d}"></div>
    <div><label>Sportart</label><select name="sport">${['rad', 'lauf', 'kraft', 'yoga', 'mix'].map((k) => `<option value="${k}" ${sp === k ? 'selected' : ''}>${SPORT[k].i} ${SPORT[k].l}</option>`).join('')}</select></div>
    <div><label>Dauer (min)</label><input name="dauer" type="number" inputmode="numeric" value="${s?.dauer || ''}" required></div>
    <div><label>Ø Puls (optional)</label><input name="puls" type="number" inputmode="numeric"></div>
    <div><label>kcal (optional)</label><input name="kcal" type="number" inputmode="numeric"></div>
    <div><label>Anstrengung 1–10</label><input name="rpe" type="number" min="1" max="10" inputmode="numeric" placeholder="z. B. 6"></div></div>
    <label>Notiz</label><input name="notiz" placeholder="Wie lief's?">
    <div class="btns"><button class="btn primary">Speichern</button><button type="button" class="btn ghost" data-action="close">Abbrechen</button></div></form>`);
}
function metricForm(date) {
  const d = date || today();
  const m = state.metrics[d] || {};
  modal(`<h3>Werte eintragen</h3><form data-form="metrics"><label>Datum</label><input name="datum" type="date" value="${d}">
    <div class="grid2">${Object.entries(METRICS).map(([k, v]) => `<div><label>${v.l}${v.u ? ' (' + v.u + ')' : ''}</label><input name="${k}" type="number" step="any" inputmode="decimal" value="${m[k] ?? ''}"></div>`).join('')}</div>
    <div class="btns"><button class="btn primary">Speichern</button><button type="button" class="btn ghost" data-action="close">Abbrechen</button></div></form>`);
}
function openPaste(msg) {
  modal(`<h3>Watch-Daten einfügen</h3><p class="muted small">${esc(msg || 'Füge den Text aus deinem Kurzbefehl hier ein (lange tippen → Einsetzen):')}</p>
    <form data-form="paste"><textarea name="t" rows="6" placeholder='{"datum":"2026-11-29","ruhepuls":"52", …}'></textarea>
    <div class="btns"><button class="btn primary">Übernehmen</button><button type="button" class="btn ghost" data-action="close">Abbrechen</button></div></form>`);
}

// ---------- Aktionen ----------
const actions = {
  tab: (el) => { state.tab = el.dataset.tab; closeModal(); render(); window.scrollTo(0, 0); },
  close: closeModal,
  copyRaw: async () => { try { await navigator.clipboard.writeText(window._lastRaw || ''); toast('Text kopiert'); } catch { toast('Kopieren nicht möglich'); } },
  importClip: importClipboard,
  runShortcut: () => {
    const name = state.profile.kurzbefehl || 'FitCoach Daten';
    try { sessionStorage.setItem('fc_sc', String(Date.now())); } catch {}
    location.href = 'shortcuts://run-shortcut?name=' + encodeURIComponent(name);
    setTimeout(() => { if (!document.hidden) { try { sessionStorage.removeItem('fc_sc'); } catch {} toast('Kurzbefehle-App ließ sich nicht öffnen'); } }, 2500);
  },
  metricForm: (el) => metricForm(el.dataset.date),
  logForm: (el) => logForm(el.dataset.date, el.dataset.adj === '1'),
  openSession: (el) => openSession(el.dataset.date),
  editSession: (el) => editSession(el.dataset.date),
  undone: (el) => { const s = state.plan[el.dataset.date]; if (s) { s.erledigt = false; save('plan'); } closeModal(); render(); },
  week: (el) => { state.planWeek += +el.dataset.d; render(); },
  genPlan: () => {
    if (Object.keys(state.plan).some((d) => d >= today()) && !confirm('Plan ab heute neu erstellen? Eigene und KI-Änderungen für die kommenden Tage gehen verloren.')) return;
    generatePlan(); state.planWeek = 0; toast('Neuer 4-Wochen-Plan erstellt'); render();
  },
  aiPlan: () => { state.tab = 'coach'; render(); const inp = $('textarea[name=q]'); if (inp) { inp.value = 'Schau dir meine aktuellen Werte und die letzten Trainings an und passe meinen Plan für die nächsten 7 Tage sinnvoll an. Begründe kurz die Änderungen.'; inp.focus(); } },
  handoff: () => {
    const inp = $('textarea[name=q]'); const q = (inp?.value || '').trim();
    if (!q) { toast('Bitte zuerst eine Frage eintippen'); inp?.focus(); return; }
    handoff(q);
  },
  pasteAnswer: async () => {
    try { const t = await navigator.clipboard.readText(); if (!t || t.trim().startsWith(SYSTEM.slice(0, 20)) || !addAnswer(t)) throw 0; }
    catch { pasteAnswerModal(); }
  },
  askAbout: (el) => {
    const s = state.plan[el.dataset.date];
    closeModal(); state.tab = 'coach'; render();
    const inp = $('textarea[name=q]');
    if (inp && s) { inp.value = `Zur Einheit am ${fmtDate(s.datum)} („${s.titel}“): `; inp.focus(); }
  },
  chip: (el) => { const inp = $('textarea[name=q]'); if (inp) { inp.value = el.textContent; inp.focus(); } },
  applyAI: (el) => {
    const m = state.chat[+el.dataset.i]; const plan = extractPlan(m.content);
    if (!plan?.length) return;
    applyPlan(plan); m.applied = true; save('chat'); toast(`${plan.length} Tag(e) im Plan aktualisiert`); render();
  },
  previewAI: (el) => {
    const plan = extractPlan(state.chat[+el.dataset.i].content) || [];
    modal(`<h3>Planvorschlag</h3>${plan.map((s) => `<div class="card"><div class="muted small">${fmtDate(s.datum, true)}</div>${sessionHead(s)}${stepsList(s.beschreibung)}</div>`).join('')}
      <div class="btns"><button class="btn primary" data-action="applyAI" data-i="${el.dataset.i}">Übernehmen</button><button class="btn ghost" data-action="close">Schließen</button></div>`);
  },
  clearChat: () => { if (confirm('Unterhaltung löschen?')) { state.chat = []; save('chat'); render(); } },
  delWorkout: (el) => { if (!confirm('Training löschen?')) return; state.workouts = state.workouts.filter((w) => w.id !== el.dataset.id); save('workouts'); render(); },
  testKey: async (el) => {
    const key = ($('input[name=apiKey]')?.value || '').trim();
    if (!key) return toast('Bitte zuerst einen Key eintragen');
    el.disabled = true; el.textContent = 'Teste …';
    try {
      const res = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
        body: JSON.stringify({ model: $('select[name=model]').value, max_tokens: 10, messages: [{ role: 'user', content: 'Sag nur: ok' }] }) });
      const d = await res.json().catch(() => ({}));
      toast(res.ok ? '✓ Verbindung klappt' : `Fehler ${res.status}: ${d?.error?.message || ''}`);
    } catch { toast('Keine Verbindung zu Anthropic'); }
    el.disabled = false; el.textContent = 'Verbindung testen';
  },
  demo: () => {
    const t = today();
    for (let i = 20; i >= 0; i--) {
      const d = addDays(t, -i), n = Math.sin(i * 1.3);
      state.metrics[d] = { ruhepuls: Math.round(54 + n * 2 + (i < 2 ? 3 : 0)), hrv: Math.round(48 + n * 6 - (i < 2 ? 8 : 0)), schlaf_h: Math.round((7.1 + Math.cos(i) * 0.7) * 10) / 10, schritte: Math.round(7000 + Math.abs(n) * 5000), aktivkcal: Math.round(450 + n * 150), ...(state.metrics[d] || {}) };
      if (i > 0 && i % 2 === 0) state.workouts.push({ id: uid(), datum: d, sport: ['rad', 'kraft', 'lauf', 'yoga'][i % 4], dauer: 40 + (i % 3) * 15, rpe: 5 + (i % 4), notiz: 'Beispiel' });
    }
    save('metrics', 'workouts'); toast('Beispieldaten geladen'); state.tab = 'heute'; render();
  },
  exportData: () => {
    const data = JSON.stringify({ app: 'FitCoach', version: 1, exportiert: new Date().toISOString(), profile: state.profile, metrics: state.metrics, workouts: state.workouts, plan: state.plan, chat: state.chat }, null, 1);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    a.download = `fitcoach-backup-${today()}.json`; document.body.appendChild(a); a.click(); a.remove();
  },
  wipe: () => {
    if (!confirm('Wirklich alle Daten (Werte, Trainings, Plan, Chat, Profil) löschen? Das lässt sich nicht rückgängig machen.')) return;
    ['profile', 'metrics', 'workouts', 'plan', 'chat'].forEach((k) => localStorage.removeItem('fc_' + k));
    location.reload();
  }
};

const forms = {
  profile: (f) => {
    const fd = new FormData(f);
    const before = JSON.stringify([state.profile.sportarten, state.profile.tage, state.profile.minuten, state.profile.level, state.profile.langerTag, state.profile.alter, state.profile.hfmax, state.profile.ftp]);
    Object.assign(state.profile, {
      alter: fd.get('alter'), gewicht: fd.get('gewicht'), hfmax: fd.get('hfmax'), ftp: fd.get('ftp'), level: fd.get('level'),
      sportarten: fd.getAll('sportarten'), tage: fd.getAll('tage').map(Number), minuten: +fd.get('minuten') || 45,
      langerTag: +fd.get('langerTag'), ausstattung: fd.get('ausstattung'), kurzbefehl: (fd.get('kurzbefehl') || 'FitCoach Daten').trim(), notizen: fd.get('notizen')
    });
    save('profile');
    const after = JSON.stringify([state.profile.sportarten, state.profile.tage, state.profile.minuten, state.profile.level, state.profile.langerTag, state.profile.alter, state.profile.hfmax, state.profile.ftp]);
    const hasPlan = Object.keys(state.plan).some((d) => d >= today());
    if (!hasPlan || (before !== after && confirm('Profil gespeichert. Plan ab heute mit den neuen Angaben neu erstellen?'))) { generatePlan(); toast('Profil gespeichert, Plan erstellt'); }
    else toast('Profil gespeichert');
    render();
  },
  settings: (f) => { const fd = new FormData(f); state.settings.apiKey = fd.get('apiKey').trim(); state.settings.model = fd.get('model'); save('settings'); toast('KI-Einstellungen gespeichert'); },
  chat: (f) => { const q = f.q.value.trim(); if (!q || state.busy) return; if (state.settings.apiKey) askClaude(q); else handoff(q); },
  answer: (f) => { if (addAnswer(f.t.value)) closeModal(); else toast('Kein Text eingefügt'); },
  paste: (f) => { importResult(parseImport(f.t.value)); },
  metrics: (f) => {
    const fd = new FormData(f); const d = fd.get('datum') || today(); const e = {};
    for (const k of Object.keys(METRICS)) { const v = num(fd.get(k)); if (v != null) e[k] = v; }
    state.metrics[d] = e; if (!Object.keys(e).length) delete state.metrics[d];
    save('metrics'); closeModal(); toast('Werte gespeichert'); render();
  },
  workout: (f) => {
    const fd = new FormData(f);
    const w = { id: uid(), datum: fd.get('datum'), sport: fd.get('sport'), dauer: +fd.get('dauer') || 0, puls: num(fd.get('puls')), kcal: num(fd.get('kcal')), rpe: num(fd.get('rpe')), notiz: fd.get('notiz') };
    state.workouts.push(w);
    const pd = f.dataset.plan; if (pd && state.plan[pd]) state.plan[pd].erledigt = true;
    save('workouts', 'plan'); closeModal(); toast('Training gespeichert 💪'); render();
  },
  session: (f) => {
    const fd = new FormData(f); const d = f.dataset.date; const ex = state.plan[d] || {};
    state.plan[d] = { ...ex, datum: d, id: ex.id || uid(), sport: fd.get('sport'), titel: fd.get('titel'), dauer: +fd.get('dauer') || 0, intensitaet: fd.get('intensitaet'), beschreibung: fd.get('beschreibung'), erledigt: ex.erledigt || false };
    save('plan'); closeModal(); toast('Einheit gespeichert'); render();
  }
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const fn = actions[el.dataset.action];
  if (fn) { e.preventDefault(); fn(el, e); }
});
document.addEventListener('submit', (e) => {
  const f = e.target;
  if (f.dataset.form && forms[f.dataset.form]) { e.preventDefault(); forms[f.dataset.form](f); }
});
document.addEventListener('change', (e) => {
  if (e.target.dataset.actionChange !== 'importFile') return;
  const file = e.target.files[0]; if (!file) return;
  file.text().then((txt) => {
    const d = JSON.parse(txt);
    if (d.app !== 'FitCoach') throw new Error();
    ['profile', 'metrics', 'workouts', 'plan', 'chat'].forEach((k) => { if (d[k]) state[k] = d[k]; });
    save('profile', 'metrics', 'workouts', 'plan', 'chat'); toast('Backup geladen'); render();
  }).catch(() => toast('Datei ist kein FitCoach-Backup'));
});
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && e.target.matches('.composer textarea')) { e.preventDefault(); e.target.form.requestSubmit(); }
});

// ---------- Render ----------
const TITLES = { heute: 'Heute', plan: 'Plan', coach: 'Coach', verlauf: 'Verlauf', profil: 'Profil' };
const VIEWS = { heute: viewHeute, plan: viewPlan, coach: viewCoach, verlauf: viewVerlauf, profil: viewProfil };
function render() {
  $('#title').textContent = TITLES[state.tab];
  $('#subtitle').textContent = state.tab === 'heute' ? fmtDate(today(), true) : '';
  $('#view').innerHTML = VIEWS[state.tab]();
  $$('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === state.tab));
  if (state.tab === 'coach') window.scrollTo(0, document.body.scrollHeight);
}

// ---------- Start ----------
(function init() {
  const hasFuture = Object.keys(state.plan).some((d) => d >= today());
  if (!hasFuture && (+state.profile.alter || +state.profile.hfmax || Object.keys(state.plan).length)) generatePlan();
  if (!+state.profile.alter && !+state.profile.hfmax && !Object.keys(state.metrics).length) state.tab = 'heute';
  render();
  // Bei Rückkehr in die App aktualisieren (z. B. neuer Tag)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    let t0 = 0; try { t0 = +sessionStorage.getItem('fc_sc') || 0; sessionStorage.removeItem('fc_sc'); } catch {}
    if (t0 && Date.now() - t0 < 10 * 60 * 1000) { state.tab = 'heute'; render(); backFromShortcut(); return; }
    if (!$('#modal').open) render();
  });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('./sw.js').catch(() => {});
})();
