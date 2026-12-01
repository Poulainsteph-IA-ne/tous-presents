// Calcul des dates, des créneaux récurrents et des libellés (en français).

export const DAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
export const DAYS_SHORT = ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'];
export const MAX_OPTIONS = 300;
const MAX_RANGE_DAYS = 2 * 366;

const pad = (n) => String(n).padStart(2, '0');

export function parseISO(s) {
  const [y, m, d] = String(s).split('-').map(Number);
  return new Date(y, m - 1, d, 12);
}
export function toISO(dt) {
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
}
export function addDays(dt, n) {
  const d = new Date(dt);
  d.setDate(d.getDate() + n);
  return d;
}
/** Jour ISO : 1 = lundi ... 7 = dimanche */
export function isoDow(dt) {
  return ((dt.getDay() + 6) % 7) + 1;
}
function daysBetween(a, b) {
  return Math.round((b - a) / 86400000);
}
export function todayISO() {
  return toISO(new Date());
}
export function nextMonday(from = new Date()) {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate(), 12);
  const delta = (8 - isoDow(d)) % 7 || 7;
  return toISO(addDays(d, delta));
}

/** Bornes : { start, endMode: 'date'|'weeks', end, weeks } -> { from, to } ou null */
export function computeRange(b) {
  if (!b || !b.start) return null;
  const from = parseISO(b.start);
  let to;
  if (b.endMode === 'weeks') {
    const w = Math.max(1, Math.min(104, parseInt(b.weeks, 10) || 1));
    to = addDays(from, w * 7 - 1);
  } else {
    if (!b.end) return null;
    to = parseISO(b.end);
  }
  if (to < from || daysBetween(from, to) > MAX_RANGE_DAYS) return null;
  return { from: toISO(from), to: toISO(to) };
}

/** Toutes les séances d'un ensemble de créneaux hebdomadaires entre deux bornes. */
export function occurrences(slots, range, { interval = 1, excluded = [] } = {}) {
  const out = [];
  if (!range || !slots || !slots.length) return out;
  const from = parseISO(range.from);
  const to = parseISO(range.to);
  const monday = addDays(from, -(isoDow(from) - 1));
  const ex = new Set(excluded || []);
  const step = Math.max(1, parseInt(interval, 10) || 1);
  for (let d = new Date(from); d <= to; d = addDays(d, 1)) {
    const iso = toISO(d);
    if (ex.has(iso)) continue;
    if (Math.floor(daysBetween(monday, d) / 7) % step !== 0) continue;
    const dow = isoDow(d);
    for (const s of slots) {
      if (Number(s.dow) === dow) out.push({ date: iso, dow, start: s.start || '', end: s.end || '' });
    }
  }
  out.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  return out;
}

export function patternDates(o) {
  return occurrences(o.slots, { from: o.from, to: o.to }, { interval: o.interval, excluded: o.excluded });
}

/* ---------- Libellés ---------- */

const fmt = (opts) => new Intl.DateTimeFormat('fr-FR', opts);
const F_LONG = fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const F_MEDIUM = fmt({ weekday: 'short', day: 'numeric', month: 'short' });
const F_NUM = fmt({ day: '2-digit', month: '2-digit', year: 'numeric' });
const F_MONTH = fmt({ month: 'long', year: 'numeric' });

export const fmtDateLong = (iso) => F_LONG.format(parseISO(iso));
export const fmtDateMedium = (iso) => F_MEDIUM.format(parseISO(iso));
export const fmtDateNum = (iso) => F_NUM.format(parseISO(iso));
export const fmtMonth = (iso) => F_MONTH.format(parseISO(iso));

export function fmtTime(s) {
  if (!s) return '';
  const [h, m] = s.split(':');
  return `${parseInt(h, 10)}h${m && m !== '00' ? m : ''}`;
}
export function fmtSlotTime(start, end) {
  if (!start && !end) return 'toute la journée';
  if (start && end) return `${fmtTime(start)} – ${fmtTime(end)}`;
  return start ? `dès ${fmtTime(start)}` : `jusqu'à ${fmtTime(end)}`;
}
export function slotLabel(s) {
  return `${DAYS[s.dow - 1]} ${fmtSlotTime(s.start, s.end)}`;
}
export function intervalLabel(n) {
  n = parseInt(n, 10) || 1;
  return n === 1 ? 'chaque semaine' : `toutes les ${n} semaines`;
}
export function rangeLabel(from, to) {
  return `du ${fmtDateNum(from)} au ${fmtDateNum(to)}`;
}

/** Texte brut d'une option (export CSV, info-bulles). */
export function optionText(o) {
  if (o.kind === 'pattern') {
    return `${o.slots.map(slotLabel).join(' + ')} (${intervalLabel(o.interval)}, ${rangeLabel(o.from, o.to)})`;
  }
  const t = o.start || o.end ? ` ${fmtSlotTime(o.start, o.end)}` : '';
  return `${fmtDateLong(o.date)}${t}`;
}

/* ---------- Génération des options du sondage ---------- */

function sortSlots(slots) {
  return [...slots].sort((a, b) => a.dow - b.dow || (a.start || '').localeCompare(b.start || ''));
}

/**
 * cfg.mode === 'dates'     : cfg.dates = [{ date, times: [{start,end}] }]
 * cfg.mode === 'recurring' : cfg.rec = { propositions: [{slots}], start, endMode, end, weeks,
 *                                         interval, excluded, granularity: 'pattern'|'occurrence' }
 * Retourne { options, error }.
 */
export function buildOptions(cfg) {
  let options = [];
  if (cfg.mode === 'dates') {
    const seen = new Set();
    const rows = (cfg.dates || []).filter((d) => d.date).sort((a, b) => a.date.localeCompare(b.date));
    for (const d of rows) {
      const times = (d.times || []).length ? [...d.times].sort((a, b) => (a.start || '').localeCompare(b.start || '')) : [{ start: '', end: '' }];
      for (const t of times) {
        const key = `${d.date}|${t.start}|${t.end}`;
        if (seen.has(key)) continue;
        seen.add(key);
        options.push({ kind: 'date', date: d.date, start: t.start || '', end: t.end || '' });
      }
    }
    if (!options.length) return { options, error: 'Ajoutez au moins une date.' };
  } else {
    const r = cfg.rec || {};
    const range = computeRange(r);
    if (!range) return { options, error: 'Vérifiez les bornes : date de début, et date de fin postérieure (2 ans maximum).' };
    const interval = Math.max(1, parseInt(r.interval, 10) || 1);
    const excluded = (r.excluded || []).filter((x) => x >= range.from && x <= range.to).sort();
    const props = (r.propositions || [])
      .map((p) => ({ slots: sortSlots((p.slots || []).filter((s) => s.dow)) }))
      .filter((p) => p.slots.length);
    if (!props.length) return { options, error: 'Ajoutez au moins un jour à une proposition.' };
    if (r.granularity === 'occurrence') {
      const seen = new Set();
      for (const p of props) {
        for (const oc of occurrences(p.slots, range, { interval, excluded })) {
          const key = `${oc.date}|${oc.start}|${oc.end}`;
          if (seen.has(key)) continue;
          seen.add(key);
          options.push({ kind: 'date', date: oc.date, start: oc.start, end: oc.end });
        }
      }
      options.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
      if (!options.length) return { options, error: 'Aucune séance ne tombe entre ces bornes.' };
    } else {
      for (const p of props) {
        const o = { kind: 'pattern', slots: p.slots, from: range.from, to: range.to, interval, excluded };
        o.count = patternDates(o).length;
        options.push(o);
      }
    }
  }
  if (options.length > MAX_OPTIONS) {
    return { options: [], error: `Trop de colonnes (${options.length}). Le maximum est ${MAX_OPTIONS} : réduisez la période ou passez en vote par proposition.` };
  }
  options = options.map((o, i) => ({ id: `o${i + 1}`, ...o }));
  return { options, error: null };
}
