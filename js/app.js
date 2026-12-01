import { api, auth, isDemo, currentUser } from './api.js';
import { invitationData, renderInvitationHtml, renderInvitationText } from './email-invitation.js';
import {
  DAYS, buildOptions, computeRange, patternDates, occurrences, nextMonday, todayISO,
  fmtDateLong, fmtDateMedium, fmtDateNum, fmtMonth, fmtSlotTime, slotLabel, intervalLabel, rangeLabel, optionText,
  parseISO, isoDow, toISO, addDays,
} from './recurrence.js';

const app = document.getElementById('app');

/* ---------- Petits utilitaires DOM ---------- */

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const c of kids.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (['value', 'checked', 'disabled', 'selected'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  return el;
}
const mount = (...nodes) => { app.replaceChildren(...nodes.flat(Infinity).filter((n) => n != null && n !== false)); };
const fill = (el, ...nodes) => { el.replaceChildren(...nodes.flat(Infinity).filter((n) => n != null && n !== false)); };

function toast(msg, kind = 'ok') {
  const t = h('div', { class: `toast toast-${kind}`, role: 'status' }, msg);
  document.body.append(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 3200);
}

const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { localStorage.setItem(k, JSON.stringify(v)); },
};

const baseUrl = () => location.href.split('#')[0];
const publicLink = (id) => `${baseUrl()}#/s/${id}`;

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Lien copié'); }
  catch { toast('Copie impossible : sélectionnez le lien à la main', 'err'); }
}

function linkBox(label, url, hint) {
  return h('div', { class: 'linkbox' },
    h('label', null, label),
    h('div', { class: 'linkrow' },
      h('input', { type: 'text', readonly: true, value: url, onfocus: (e) => e.target.select() }),
      h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => copy(url) }, 'Copier')),
    hint && h('p', { class: 'hint' }, hint));
}

function multiline(text) {
  return String(text || '').split('\n').map((line, i) => [i ? h('br') : null, line]);
}

/* ---------- Fenêtre de confirmation de suppression ---------- */

/** Affiche un panneau d'alerte ; l'utilisateur doit recopier un code à 4 chiffres. Retourne true si confirmé. */
function confirmDelete({ title, votes }) {
  return new Promise((resolve) => {
    const code = String(1000 + Math.floor(Math.random() * 9000));
    const input = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', maxlength: 4, class: 'code-input', 'aria-label': 'Code de confirmation' });
    const ok = h('button', { type: 'submit', class: 'btn btn-danger-solid', disabled: true }, 'Supprimer définitivement');
    const close = (result) => { overlay.remove(); document.removeEventListener('keydown', onKey); resolve(result); };
    const onKey = (e) => { if (e.key === 'Escape') close(false); };
    input.addEventListener('input', () => {
      input.value = input.value.replace(/\D/g, '');
      ok.disabled = input.value !== code;
    });
    const overlay = h('div', { class: 'modal-overlay', onclick: (e) => { if (e.target === overlay) close(false); } },
      h('form', { class: 'modal', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'modal-title',
        onsubmit: (e) => { e.preventDefault(); if (input.value === code) close(true); } },
        h('div', { class: 'modal-icon', 'aria-hidden': 'true' }, '!'),
        h('h2', { id: 'modal-title' }, 'Supprimer ce sondage ?'),
        h('p', null, h('strong', null, `« ${title} »`),
          votes ? ` et ses ${votes} réponse${votes > 1 ? 's' : ''} seront effacés.` : ' sera effacé.',
          ' Cette action est irréversible.'),
        h('p', { class: 'muted' }, 'Pour confirmer, recopiez ce code :'),
        h('div', { class: 'code-show', 'aria-label': `Code : ${code.split('').join(' ')}` }, code),
        input,
        h('div', { class: 'actions' },
          h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => close(false) }, 'Annuler'),
          ok)));
    document.body.append(overlay);
    document.addEventListener('keydown', onKey);
    input.focus();
  });
}

/* ---------- Options : lettres et détail des séances ---------- */

function optionLetter(i) {
  let n = i; let out = '';
  do { out = String.fromCharCode(65 + (n % 26)) + out; n = Math.floor(n / 26) - 1; } while (n >= 0);
  return out;
}
const optionName = (i) => `Option ${optionLetter(i)}`;

/** Cartouche listant les séances d'une option récurrente, groupées par mois. */
function showSessions(o, i) {
  const dates = patternDates(o);
  const byMonth = new Map();
  for (const d of dates) {
    const k = d.date.slice(0, 7);
    if (!byMonth.has(k)) byMonth.set(k, []);
    byMonth.get(k).push(d);
  }
  const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const overlay = h('div', { class: 'modal-overlay', onclick: (e) => { if (e.target === overlay) close(); } },
    h('div', { class: 'modal sessions', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sessions-title' },
      h('div', { class: 'sessions-head' },
        h('div', null,
          h('span', { class: 'opt-letter' }, optionName(i)),
          h('h2', { id: 'sessions-title' }, o.slots.map(slotLabel).join(' + ')),
          h('p', { class: 'muted small' }, `${dates.length} séance${dates.length > 1 ? 's' : ''} · ${intervalLabel(o.interval)}, ${rangeLabel(o.from, o.to)}`)),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Fermer', onclick: close }, '×')),
      h('div', { class: 'sessions-body' },
        [...byMonth.entries()].map(([k, list]) => h('section', { class: 'sessions-month' },
          h('h3', null, fmtMonth(`${k}-01`)),
          h('ul', null, list.map((d) => h('li', null,
            h('span', { class: 'sess-day' }, fmtDateMedium(d.date)),
            h('span', { class: 'sess-time' }, d.start || d.end ? fmtSlotTime(d.start, d.end) : 'journée'))))))),
      o.excluded?.length ? h('p', { class: 'hint' }, `Dates exclues : ${o.excluded.map(fmtDateNum).join(', ')}`) : null));
  document.body.append(overlay);
  document.addEventListener('keydown', onKey);
  overlay.querySelector('.icon-btn').focus();
}

/* ---------- Mise en page ---------- */

function logo() {
  return h('a', { href: '#/', class: 'brand', 'aria-label': 'Tous Présents, accueil' },
    h('img', { src: 'img/logo.png', class: 'brand-logo', alt: 'Tous Présents', width: 195, height: 48 }),
    h('img', { src: 'img/logo-icon.png', class: 'brand-icon', alt: '' }));
}

function shell(...content) {
  return [
    h('header', { class: 'topbar' },
      h('div', { class: 'wrap topbar-inner' }, logo(),
        nav())),
    isDemo && h('div', { class: 'demo-banner' },
      h('div', { class: 'wrap' }, 'Mode démonstration : les sondages sont enregistrés uniquement dans ce navigateur et ne peuvent pas encore être partagés.')),
    h('main', { class: 'wrap main' }, ...content),
    h('footer', { class: 'footer' },
      h('div', { class: 'wrap' }, 'Tous Présents · sondage de dates, réponse sans inscription')),
  ];
}

function nav() {
  const u = currentUser();
  if (!u) {
    return h('nav', { class: 'nav' },
      h('a', { href: '#/connexion', class: 'btn btn-ghost btn-sm' }, 'Se connecter'));
  }
  return h('nav', { class: 'nav' },
    h('a', { href: '#/mes-sondages', class: 'nav-link' }, 'Mes sondages'),
    h('span', { class: 'nav-user', title: u.email }, u.email),
    h('button', { type: 'button', class: 'icon-btn nav-logout', title: 'Se déconnecter', 'aria-label': 'Se déconnecter', onclick: async () => {
      await auth.signOut();
      toast('Vous êtes déconnecté');
      if (location.hash === '#/' || !location.hash) route(); else location.hash = '#/';
    } }, logoutIcon()));
}

function medalIcon() {
  const span = document.createElement('span');
  span.className = 'best-medal';
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M8 2.5l2.6 6"/><path d="M16 2.5l-2.6 6"/><path d="M6 2.5h4l2 4 2-4h4"/>'
    + '<circle cx="12" cy="15" r="6.5"/><path d="M12 11.6l1 2.1 2.3.3-1.7 1.6.4 2.3-2-1.1-2 1.1.4-2.3-1.7-1.6 2.3-.3z"/></svg>';
  return span;
}

function trashIcon() {
  const span = document.createElement('span');
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M4 7h16"/><path d="M9 7V4.5h6V7"/><path d="M6.5 7l1 12.5h9l1-12.5"/><path d="M10 11v5"/><path d="M14 11v5"/></svg>';
  return span;
}

function logoutIcon() {
  const span = document.createElement('span');
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M8.2 8a7 7 0 1 0 7.6 0"/><path d="M12 13.5V2.8"/><path d="M9.3 5.5L12 2.8l2.7 2.7"/></svg>';
  return span;
}

/** Renvoie vers la connexion si besoin ; retourne true si l'utilisateur est connecté. */
function requireLogin() {
  if (currentUser()) return true;
  sessionStorage.setItem('tp_after_login', location.hash || '#/');
  location.hash = '#/connexion';
  return false;
}

function loading() { mount(...shell(h('p', { class: 'muted center pad' }, 'Chargement…'))); }
function errorPage(title, msg) {
  mount(...shell(h('section', { class: 'card center pad' },
    h('h1', null, title), h('p', { class: 'muted' }, msg),
    h('a', { href: '#/', class: 'btn btn-ghost' }, 'Retour à l\'accueil'))));
}

/* ---------- Accueil ---------- */

function renderHome() {
  const u = currentUser();
  mount(...shell(
    h('section', { class: 'hero' },
      h('h1', null, 'Trouvez le moment où ', h('span', { class: 'hl' }, 'tout le monde'), ' est là.'),
      h('p', { class: 'lead' }, 'Proposez des dates, ou des créneaux qui reviennent chaque semaine, partagez un lien, et laissez chacun répondre oui, peut-être ou non. Les participants répondent sans créer de compte.'),
      h('div', { class: 'actions' },
        h('a', { href: '#/nouveau', class: 'btn btn-grad btn-lg' }, h('span', null, 'Créer un sondage')),
        u ? h('a', { href: '#/mes-sondages', class: 'btn btn-ghost btn-lg' }, 'Mes sondages') : null),
      !u ? h('p', { class: 'hint' }, 'La création de sondage nécessite un compte (gratuit).') : null),
    h('section', { class: 'features' },
      feature('calendar', 'Dates précises', 'Choisissez quelques jours et, si besoin, plusieurs horaires par jour.'),
      feature('repeat', 'Créneaux récurrents', 'Combinez plusieurs jours et heures (ex. lundi 18h + jeudi 19h) répétés chaque semaine entre deux bornes.'),
      feature('link', 'Un lien à partager', 'Les participants votent depuis le lien, sans compte. Vous seul administrez vos sondages.')),
  ));
}
const FEATURE_ICONS = {
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17"/><path d="M8 3v4"/><path d="M16 3v4"/><path d="M9 15l2 2 4-4"/>',
  repeat: '<path d="M4 11V9.5A3.5 3.5 0 0 1 7.5 6H19"/><path d="M16 3l3 3-3 3"/><path d="M20 13v1.5a3.5 3.5 0 0 1-3.5 3.5H5"/><path d="M8 21l-3-3 3-3"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.66 0l3.17-3.17a4 4 0 0 0-5.66-5.66L11.6 6.7"/><path d="M14 10a4 4 0 0 0-5.66 0l-3.17 3.17a4 4 0 0 0 5.66 5.66l1.57-1.53"/>',
};
function featureIcon(name) {
  const span = document.createElement('span');
  span.className = 'feature-icon';
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = '<svg viewBox="0 0 24 24" width="44" height="44" fill="none" stroke="url(#tp-grad)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">'
    + '<defs><linearGradient id="tp-grad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff8a00"/><stop offset=".5" stop-color="#ee2a5c"/><stop offset="1" stop-color="#5b12e0"/></linearGradient></defs>'
    + FEATURE_ICONS[name] + '</svg>';
  return span;
}
const feature = (icon, title, text) => h('div', { class: 'feature' },
  featureIcon(icon),
  h('div', { class: 'feature-body' }, h('h3', null, title), h('p', null, text)));

/* ---------- Création ---------- */

function newDraft() {
  return {
    title: '', description: '', author: store.get('tp_name', ''),
    mode: 'recurring',
    dates: [{ date: '', times: [] }],
    rec: {
      propositions: [{ slots: [{ dow: 1, start: '18:00', end: '20:00' }] }],
      start: nextMonday(), endMode: 'weeks', end: '', weeks: 8, interval: 1, excluded: [], granularity: 'pattern',
    },
    allowMaybe: true, allowComments: true, deadline: '',
  };
}

/** Éditeur complet des créneaux (onglets récurrents / dates + aperçu). */
function slotsEditor(d) {
  const modeBox = h('div');
  const preview = h('div', { class: 'preview' });
  const refreshPreview = () => fill(preview, previewView(d));
  const refreshMode = () => {
    fill(modeBox, d.mode === 'dates' ? datesEditor(d, refreshMode, refreshPreview) : recurringEditor(d, refreshMode, refreshPreview));
    refreshPreview();
  };
  const tab = (mode, label, sub) => h('button', {
    type: 'button', role: 'tab', class: `tab ${d.mode === mode ? 'active' : ''}`, 'aria-selected': String(d.mode === mode),
    onclick: (e) => {
      d.mode = mode;
      e.currentTarget.parentNode.querySelectorAll('.tab').forEach((b) => { b.classList.toggle('active', b === e.currentTarget); b.setAttribute('aria-selected', String(b === e.currentTarget)); });
      refreshMode();
    },
  }, h('strong', null, label), h('small', null, sub));
  const node = h('div', { class: 'stack' },
    h('div', { class: 'tabs', role: 'tablist' },
      tab('recurring', 'Créneaux récurrents', 'jours + heures répétés chaque semaine'),
      tab('dates', 'Dates précises', 'quelques jours au calendrier')),
    modeBox,
    preview);
  refreshMode();
  return node;
}

/** Réglages « recurrence » à enregistrer avec le sondage. */
function recurrenceSettings(d) {
  if (d.mode !== 'recurring') return null;
  const range = computeRange(d.rec);
  return {
    from: range.from, to: range.to, interval: Number(d.rec.interval) || 1, granularity: d.rec.granularity, excluded: d.rec.excluded,
    propositions: d.rec.propositions.map((p) => ({ slots: p.slots.filter((x) => x.dow).map((x) => ({ dow: Number(x.dow), start: x.start || '', end: x.end || '' })) })).filter((p) => p.slots.length),
  };
}

function renderCreate() {
  if (!requireLogin()) return;
  const d = newDraft();
  const errBox = h('p', { class: 'error', role: 'alert' });

  const submit = async (e) => {
    e.preventDefault();
    errBox.textContent = '';
    if (!d.title.trim()) { errBox.textContent = 'Donnez un titre au sondage.'; return; }
    const { options, error } = buildOptions(d);
    if (error) { errBox.textContent = error; return; }
    const settings = { allowMaybe: d.allowMaybe, allowComments: d.allowComments, deadline: d.deadline || null, mode: d.mode };
    if (d.mode === 'recurring') settings.recurrence = recurrenceSettings(d);
    const btn = e.submitter || e.target.querySelector('button[type=submit]');
    btn.disabled = true; btn.textContent = 'Création…';
    try {
      if (d.author.trim()) store.set('tp_name', d.author.trim());
      const res = await api.createPoll({ title: d.title.trim(), description: d.description.trim(), author: d.author.trim(), options, settings });
      location.hash = `#/cree/${res.id}`;
    } catch (err) {
      errBox.textContent = err.message;
      btn.disabled = false; btn.textContent = 'Créer le sondage';
    }
  };

  mount(...shell(
    h('h1', null, 'Nouveau sondage'),
    h('form', { class: 'stack', onsubmit: submit, novalidate: true },
      h('section', { class: 'card stack' },
        h('h2', null, '1. Le sondage'),
        field('Titre', h('input', { type: 'text', maxlength: 200, required: true, placeholder: 'Ex. Entraînement de l\'équipe, cours de chant…', value: d.title, oninput: (e) => { d.title = e.target.value; } })),
        field('Description (facultatif)', h('textarea', { rows: 3, maxlength: 5000, placeholder: 'Lieu, contexte, consignes…', oninput: (e) => { d.description = e.target.value; } })),
        field('Votre nom (facultatif)', h('input', { type: 'text', maxlength: 80, value: d.author, oninput: (e) => { d.author = e.target.value; } }))),
      h('section', { class: 'card stack' },
        h('h2', null, '2. Les créneaux proposés'),
        slotsEditor(d)),
      h('section', { class: 'card stack' },
        h('h2', null, '3. Réglages'),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: d.allowMaybe, onchange: (e) => { d.allowMaybe = e.target.checked; } }), ' Autoriser la réponse « Peut-être »'),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: d.allowComments, onchange: (e) => { d.allowComments = e.target.checked; } }), ' Activer les commentaires des participants'),
        field('Date limite de réponse (facultatif)', h('input', { type: 'date', min: todayISO(), onchange: (e) => { d.deadline = e.target.value; } }), 'Après cette date, le sondage est automatiquement clos.')),
      errBox,
      h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'btn btn-primary btn-lg' }, 'Créer le sondage'))),
  ));
}

function field(label, control, hint) {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), control, hint && h('span', { class: 'hint' }, hint));
}

function removeBtn(label, onclick) {
  return h('button', { type: 'button', class: 'icon-btn', title: label, 'aria-label': label, onclick }, '×');
}

/* Éditeur « dates précises » */
function datesEditor(d, refresh, refreshPreview) {
  const row = (item, idx) => {
    const tStart = h('input', { type: 'time', 'aria-label': 'Heure de début' });
    const tEnd = h('input', { type: 'time', 'aria-label': 'Heure de fin' });
    const add = () => {
      if (!tStart.value && !tEnd.value) return;
      item.times.push({ start: tStart.value, end: tEnd.value });
      refresh();
    };
    return h('div', { class: 'date-row' },
      h('input', { type: 'date', value: item.date, 'aria-label': `Date ${idx + 1}`, onchange: (e) => { item.date = e.target.value; refresh(); } }),
      h('div', { class: 'chips' },
        item.times.length ? item.times.map((t, ti) => h('span', { class: 'chip' }, fmtSlotTime(t.start, t.end),
          removeBtn('Retirer cet horaire', () => { item.times.splice(ti, 1); refresh(); })))
          : h('span', { class: 'muted small' }, 'Toute la journée'),
        h('span', { class: 'time-add' }, tStart, h('span', { class: 'muted' }, 'à'), tEnd,
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: add }, '+ horaire'))),
      d.dates.length > 1 ? removeBtn('Retirer cette date', () => { d.dates.splice(idx, 1); refresh(); }) : h('span'));
  };
  return h('div', { class: 'stack' },
    h('p', { class: 'hint' }, 'Ajoutez des dates. Sans horaire, la date est proposée pour toute la journée.'),
    d.dates.map(row),
    h('div', { class: 'row-actions' },
      h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => {
        const last = d.dates[d.dates.length - 1];
        const next = last && last.date ? toISO(addDays(parseISO(last.date), 1)) : '';
        d.dates.push({ date: next, times: last ? last.times.map((t) => ({ ...t })) : [] });
        refresh();
      } }, '+ Ajouter une date'),
      d.dates.length > 1 && d.dates[0].times.length ? h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => {
        d.dates.forEach((x) => { x.times = d.dates[0].times.map((t) => ({ ...t })); });
        refresh();
      } }, 'Copier les horaires de la 1re date partout') : null));
}

/* Éditeur « créneaux récurrents » */
function recurringEditor(d, refresh, refreshPreview, opts = {}) {
  const r = d.rec;
  const letter = (i) => optionLetter(i + (opts.letterOffset || 0));

  const slotRow = (p, s, si) => h('div', { class: 'slot-row' },
    h('select', { 'aria-label': 'Jour', onchange: (e) => { s.dow = Number(e.target.value); refreshPreview(); }, value: String(s.dow) },
      DAYS.map((name, i) => h('option', { value: String(i + 1) }, name))),
    h('input', { type: 'time', value: s.start, 'aria-label': 'Début', onchange: (e) => { s.start = e.target.value; refreshPreview(); } }),
    h('span', { class: 'muted' }, 'à'),
    h('input', { type: 'time', value: s.end, 'aria-label': 'Fin', onchange: (e) => { s.end = e.target.value; refreshPreview(); } }),
    p.slots.length > 1 ? removeBtn('Retirer ce jour', () => { p.slots.splice(si, 1); refresh(); }) : h('span'));

  const propCard = (p, pi) => h('div', { class: 'prop' },
    h('div', { class: 'prop-head' },
      h('span', { class: 'prop-badge' }, letter(pi)),
      h('strong', null, `Option ${letter(pi)}`),
      h('span', { class: 'muted small' }, p.slots.length > 1 ? `combinaison de ${p.slots.length} jours/horaires` : 'un jour/horaire'),
      r.propositions.length > 1 ? removeBtn('Retirer cette proposition', () => { r.propositions.splice(pi, 1); refresh(); }) : null),
    p.slots.map((s, si) => slotRow(p, s, si)),
    h('button', { type: 'button', class: 'btn btn-link', onclick: () => {
      const last = p.slots[p.slots.length - 1];
      p.slots.push({ dow: last ? (last.dow % 7) + 1 : 1, start: last ? last.start : '', end: last ? last.end : '' });
      refresh();
    } }, '+ Combiner avec un autre jour'));

  const endDate = h('input', { type: 'date', value: r.end, min: r.start, disabled: r.endMode !== 'date', onchange: (e) => { r.end = e.target.value; refreshPreview(); } });
  const weeks = h('input', { type: 'number', min: 1, max: 104, value: r.weeks, class: 'num', disabled: r.endMode !== 'weeks', oninput: (e) => { r.weeks = e.target.value; refreshPreview(); } });
  const setEndMode = (m) => { r.endMode = m; endDate.disabled = m !== 'date'; weeks.disabled = m !== 'weeks'; refreshPreview(); };

  const exInput = h('input', { type: 'date', 'aria-label': 'Date à exclure' });

  const propsBlock = [
    r.propositions.map(propCard),
    h('div', { class: 'row-actions' },
      h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => { r.propositions.push({ slots: [{ dow: 2, start: '18:00', end: '20:00' }] }); refresh(); } }, '+ Ajouter une proposition')),
  ];
  if (opts.onlyPropositions) return h('div', { class: 'stack' }, propsBlock);

  return h('div', { class: 'stack' },
    h('p', { class: 'hint' }, 'Une proposition peut combiner plusieurs jours, par exemple « lundi 18h–20h + jeudi 19h–21h ». Elle se répète chaque semaine entre les bornes ci-dessous. Ajoutez plusieurs propositions pour les mettre en concurrence.'),
    propsBlock,
    h('fieldset', { class: 'bounds' },
      h('legend', null, 'Répétition et bornes'),
      h('div', { class: 'grid2' },
        field('Première semaine à partir du', h('input', { type: 'date', value: r.start, onchange: (e) => { r.start = e.target.value; endDate.min = r.start; refreshPreview(); } })),
        field('Fréquence', h('select', { value: String(r.interval), onchange: (e) => { r.interval = Number(e.target.value); refreshPreview(); } },
          [1, 2, 3, 4].map((n) => h('option', { value: String(n) }, intervalLabel(n).replace(/^./, (c) => c.toUpperCase())))))),
      h('div', { class: 'field' },
        h('span', { class: 'field-label' }, 'Fin'),
        h('div', { class: 'end-modes' },
          h('label', { class: 'check' }, h('input', { type: 'radio', name: 'endMode', checked: r.endMode === 'weeks', onchange: () => setEndMode('weeks') }), ' Après ', weeks, ' semaines'),
          h('label', { class: 'check' }, h('input', { type: 'radio', name: 'endMode', checked: r.endMode === 'date', onchange: () => setEndMode('date') }), ' Le ', endDate))),
      h('div', { class: 'field' },
        h('span', { class: 'field-label' }, 'Dates exclues (vacances, jours fériés…)'),
        h('div', { class: 'chips' },
          r.excluded.map((x, i) => h('span', { class: 'chip' }, fmtDateMedium(x), removeBtn('Ne plus exclure', () => { r.excluded.splice(i, 1); refresh(); }))),
          h('span', { class: 'time-add' }, exInput,
            h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => {
              if (exInput.value && !r.excluded.includes(exInput.value)) { r.excluded.push(exInput.value); r.excluded.sort(); refresh(); }
            } }, '+ exclure'))))),
    h('fieldset', { class: 'bounds' },
      h('legend', null, 'Comment les participants répondent'),
      h('label', { class: 'check block' }, h('input', { type: 'radio', name: 'gran', checked: r.granularity === 'pattern', onchange: () => { r.granularity = 'pattern'; refreshPreview(); } }),
        h('span', null, h('strong', null, ' Par proposition'), ' : une colonne par proposition, chacun indique s\'il peut s\'engager sur toute la période.')),
      h('label', { class: 'check block' }, h('input', { type: 'radio', name: 'gran', checked: r.granularity === 'occurrence', onchange: () => { r.granularity = 'occurrence'; refreshPreview(); } }),
        h('span', null, h('strong', null, ' Séance par séance'), ' : une colonne par date générée, chacun répond date par date.'))));
}

function previewView(d) {
  const { options, error } = buildOptions(d);
  if (error) return h('div', { class: 'preview-box warn' }, error);
  const total = options.reduce((n, o) => n + (o.kind === 'pattern' ? o.count : 1), 0);
  const head = d.mode === 'recurring' && d.rec.granularity === 'pattern'
    ? `${options.length} proposition${options.length > 1 ? 's' : ''} récurrente${options.length > 1 ? 's' : ''} · ${total} séance${total > 1 ? 's' : ''} au total`
    : `${options.length} colonne${options.length > 1 ? 's' : ''} à voter`;
  const shown = options.slice(0, 40);
  return h('div', { class: 'preview-box' },
    h('div', { class: 'preview-head' }, h('strong', null, 'Aperçu'), h('span', { class: 'muted' }, head)),
    h('ul', { class: 'preview-list' }, shown.map((o) => h('li', null, o.kind === 'pattern'
      ? [h('strong', null, o.slots.map(slotLabel).join(' + ')), h('span', { class: 'muted' }, ` · ${intervalLabel(o.interval)}, ${rangeLabel(o.from, o.to)} · ${o.count} séance${o.count > 1 ? 's' : ''}`)]
      : [h('strong', null, fmtDateMedium(o.date)), ' ', h('span', { class: 'muted' }, fmtSlotTime(o.start, o.end))]))),
    options.length > shown.length ? h('p', { class: 'muted small' }, `… et ${options.length - shown.length} autres.`) : null);
}

/* ---------- Sondage créé ---------- */

function renderCreated(id) {
  mount(...shell(
    h('section', { class: 'card stack' },
      h('div', { class: 'success-icon', 'aria-hidden': 'true' }, '✓'),
      h('h1', { class: 'center' }, 'Votre sondage est prêt'),
      linkBox('Lien à partager avec les participants', publicLink(id)),
      h('p', { class: 'hint center' }, 'Vous retrouverez ce sondage et son administration dans « Mes sondages », une fois connecté avec votre compte.'),
      h('div', { class: 'actions' },
        h('a', { class: 'btn btn-ghost', href: `#/s/${id}` }, 'Voir le sondage'),
        h('a', { class: 'btn btn-primary', href: `#/admin/${id}` }, 'Administrer')))));
}

/* ---------- Page d'un sondage (vote + résultats + admin) ---------- */

const CHOICES = {
  yes: { icon: '✓', label: 'Oui', cls: 'yes' },
  maybe: { icon: '~', label: 'Peut-être', cls: 'maybe' },
  no: { icon: '✕', label: 'Non', cls: 'no' },
};

/** Nom comparable : sans espaces superflus, sans accents, sans majuscules. */
function normName(name) {
  return String(name || '').trim().replace(/\s+/g, ' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function isPollClosed(poll) {
  return poll.closed || (poll.settings && poll.settings.deadline && poll.settings.deadline < todayISO());
}

/** wantAdmin : page d'administration demandée. legacyToken : ancien lien d'administration (sondages créés avant les comptes). */
async function renderPoll(id, wantAdmin, legacyToken) {
  if (wantAdmin && !legacyToken && !requireLogin()) return;
  const seq = routeSeq;
  loading();
  let poll;
  let canAdmin = false;
  let isSuper = false;
  try {
    poll = await api.getPoll(id);
    if (poll && (currentUser() || legacyToken)) canAdmin = await api.adminCheck(id, legacyToken || '');
    if (poll && currentUser()) isSuper = await api.isSuper();
  } catch (err) {
    return errorPage('Erreur', err.message);
  }
  if (seq !== routeSeq) return;
  if (!poll) return errorPage('Sondage introuvable', 'Ce sondage n\'existe pas ou a été supprimé.');
  if (wantAdmin && !canAdmin) {
    return errorPage('Accès refusé', 'Seul le compte qui a créé ce sondage peut l\'administrer. Vous pouvez néanmoins y répondre depuis son lien de partage.');
  }
  pollView(poll, wantAdmin && canAdmin, legacyToken || '', canAdmin, isSuper);
}

/** Jetons de modification des réponses : valables uniquement pendant la session (onglet) en cours. */
const sessionTokens = {
  get() { try { return JSON.parse(sessionStorage.getItem('tp_votes_session')) || {}; } catch { return {}; } },
  set(v) { sessionStorage.setItem('tp_votes_session', JSON.stringify(v)); },
};

/** Fenêtre de confirmation générique. Retourne true si confirmé. */
function confirmDialog({ title, body, okLabel = 'Confirmer', cancelLabel = 'Annuler', extra = null }) {
  return new Promise((resolve) => {
    const close = (result) => { overlay.remove(); document.removeEventListener('keydown', onKey); resolve(result); };
    const onKey = (e) => { if (e.key === 'Escape') close(false); };
    const ok = h('button', { type: 'button', class: 'btn btn-primary', onclick: () => close(true) }, okLabel);
    const overlay = h('div', { class: 'modal-overlay', onclick: (e) => { if (e.target === overlay) close(false); } },
      h('div', { class: 'modal', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'confirm-title' },
        h('div', { class: 'modal-icon info', 'aria-hidden': 'true' }, 'i'),
        h('h2', { id: 'confirm-title' }, title),
        body,
        extra,
        h('div', { class: 'actions' },
          h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => close(false) }, cancelLabel),
          ok)));
    document.body.append(overlay);
    document.addEventListener('keydown', onKey);
    ok.focus();
  });
}

function pollView(poll, isAdmin, adminToken, canAdmin, isSuper) {
  const closed = isPollClosed(poll);
  const allowMaybe = poll.settings?.allowMaybe !== false;
  const allowComments = poll.settings?.allowComments !== false;
  const myTokens = sessionTokens.get();
  const tokenFor = (vote) => (isAdmin ? adminToken : '') || myTokens[vote.id] || '';
  const logged = !!currentUser();
  const isOwn = (v) => !!myTokens[v.id] || !!v.mine;
  // Une seule ligne par session (ou par compte connecté), sauf pour le super administrateur
  const canAddRow = () => isSuper || !votes.some(isOwn);
  const options = poll.options || [];
  const votes = poll.votes || [];

  // État d'édition : null = nouvelle réponse, sinon id du vote modifié
  let editing = null;
  // Nom proposé par défaut, sauf s'il a déjà répondu à ce sondage
  const defaultName = () => {
    const n = store.get('tp_name', '');
    return votes.some((v) => normName(v.name) === normName(n)) ? '' : n;
  };
  let form = { name: defaultName(), choices: {}, comment: '' };
  // Réponse pré-cochée depuis un lien de l'e-mail d'invitation
  const prefill = pendingPrefill;
  pendingPrefill = null;
  let usedPrefill = false;
  if (prefill && !closed && canAddRow()) {
    for (const o of options) {
      const c = prefill[o.id];
      if (c && (c !== 'maybe' || allowMaybe)) { form.choices[o.id] = c; usedPrefill = true; }
    }
  }
  const tableBox = h('div');
  const commentsBox = h('div');

  const reload = async () => {
    const fresh = await api.getPoll(poll.id);
    if (!fresh) return errorPage('Sondage introuvable', 'Ce sondage a été supprimé.');
    poll = fresh;
    pollView(poll, isAdmin, adminToken, canAdmin, isSuper);
  };

  const cycle = (v) => {
    const order = allowMaybe ? ['yes', 'maybe', 'no'] : ['yes', 'no'];
    const i = order.indexOf(v);
    return order[(i + 1) % order.length];
  };

  const save = async (btn) => {
    if (!form.name.trim()) { toast('Indiquez votre nom', 'err'); return; }
    const key = normName(form.name);
    if (votes.some((v) => v.id !== editing && normName(v.name) === key)) {
      toast(`« ${form.name.trim()} » a déjà répondu. Modifiez sa réponse avec ✎ ou choisissez un autre nom.`, 'err');
      return;
    }
    const choices = {};
    for (const o of options) choices[o.id] = form.choices[o.id] || 'no';
    btn.disabled = true;
    try {
      store.set('tp_name', form.name.trim());
      if (editing) {
        await api.updateVote(editing, tokenFor({ id: editing }), { name: form.name, choices, comment: form.comment });
        toast('Réponse modifiée');
      } else {
        if (!logged) {
          const okGo = await confirmDialog({
            title: 'Valider votre réponse ?',
            body: h('p', null, 'Sans compte, vous pourrez ', h('strong', null, 'modifier ou supprimer votre réponse uniquement tant que cet onglet reste ouvert'), '. Une fois l\'onglet fermé, elle sera ', h('strong', null, 'définitive'), '.'),
            extra: h('p', { class: 'hint' }, 'Vous avez un compte ? ', h('a', { href: '#/connexion', onclick: () => sessionStorage.setItem('tp_after_login', location.hash) }, 'Connectez-vous'), ' pour pouvoir la modifier plus tard.'),
            okLabel: 'Valider ma réponse',
          });
          if (!okGo) { btn.disabled = false; return; }
        }
        const res = await api.addVote(poll.id, { name: form.name, choices, comment: form.comment });
        myTokens[res.id] = res.edit_token;
        sessionTokens.set(myTokens);
        toast('Merci, votre réponse est enregistrée');
      }
      await reload();
    } catch (err) {
      toast(err.message, 'err');
      btn.disabled = false;
    }
  };

  const remove = async (vote) => {
    try {
      await api.deleteVote(vote.id, tokenFor(vote));
      toast('Réponse supprimée');
      await reload();
    } catch (err) { toast(err.message, 'err'); }
  };

  // Totaux
  const totals = options.map((o) => {
    let yes = 0; let maybe = 0;
    for (const v of votes) {
      const c = v.choices?.[o.id];
      if (c === 'yes') yes += 1; else if (c === 'maybe') maybe += 1;
    }
    return { yes, maybe, score: yes + maybe * 0.5 };
  });
  const best = Math.max(0, ...totals.map((t) => t.score));

  const headCell = (o, i) => {
    const isBest = best > 0 && totals[i].score === best;
    if (o.kind === 'pattern') {
      const dates = patternDates(o);
      return h('th', { scope: 'col', class: `opt opt-pattern ${isBest ? 'best' : ''}` },
        h('div', { class: 'opt-letter' }, optionName(i)),
        o.slots.map((s) => h('div', { class: 'opt-slot' }, h('strong', null, DAYS[s.dow - 1]), h('span', null, fmtSlotTime(s.start, s.end)))),
        h('div', { class: 'opt-sub' }, intervalLabel(o.interval)),
        h('button', { type: 'button', class: 'sessions-btn', onclick: () => showSessions(o, i) }, `${dates.length} séance${dates.length > 1 ? 's' : ''}`));
    }
    const dt = parseISO(o.date);
    return h('th', { scope: 'col', class: `opt ${isBest ? 'best' : ''}`, title: optionText(o) },
      h('div', { class: 'opt-letter' }, optionName(i)),
      h('div', { class: 'opt-month' }, new Intl.DateTimeFormat('fr-FR', { month: 'short', year: 'numeric' }).format(dt)),
      h('div', { class: 'opt-day' }, h('small', null, DAYS[isoDow(dt) - 1].slice(0, 3)), h('b', null, dt.getDate())),
      h('div', { class: 'opt-sub' }, o.start || o.end ? fmtSlotTime(o.start, o.end) : 'journée'));
  };

  const choiceCell = (c) => {
    const k = CHOICES[c] ? c : null;
    return h('td', { class: `cell ${k ? CHOICES[k].cls : 'none'}`, title: k ? CHOICES[k].label : 'Sans réponse' },
      h('span', { 'aria-label': k ? CHOICES[k].label : 'Sans réponse' }, k ? CHOICES[k].icon : '·'));
  };

  const editRow = () => {
    const nameInput = h('input', { type: 'text', maxlength: 80, placeholder: 'Votre nom', value: form.name, 'aria-label': 'Votre nom', oninput: (e) => { form.name = e.target.value; } });
    const btn = h('button', { type: 'button', class: 'btn btn-primary btn-sm' }, editing ? 'Enregistrer' : 'Valider');
    btn.addEventListener('click', () => save(btn));
    nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(btn); } });
    return h('tr', { class: 'edit-row' },
      h('th', { scope: 'row', class: 'who' },
        h('div', { class: 'who-edit' }, nameInput, btn,
          editing ? h('button', { type: 'button', class: 'icon-btn', title: 'Annuler', 'aria-label': 'Annuler la modification', onclick: () => { editing = null; form = { name: defaultName(), choices: {}, comment: '' }; drawTable(); } }, '×') : null,
        h('div', { class: 'who-quick' },
          h('button', { type: 'button', class: 'quick-btn yes', onclick: () => { options.forEach((o) => { form.choices[o.id] = 'yes'; }); drawTable(); } }, '✓ Tout oui'),
          h('button', { type: 'button', class: 'quick-btn no', onclick: () => { options.forEach((o) => { form.choices[o.id] = 'no'; }); drawTable(); } }, '✕ Tout non')))),
      options.map((o) => {
        const c = form.choices[o.id];
        const k = CHOICES[c] ? c : null;
        const b = h('button', {
          type: 'button', class: `vote-btn ${k ? CHOICES[k].cls : 'none'}`,
          'aria-label': `${optionText(o)} : ${k ? CHOICES[k].label : 'sans réponse'} (cliquer pour changer)`,
          onclick: () => { form.choices[o.id] = cycle(form.choices[o.id]); drawTable(); },
        }, k ? CHOICES[k].icon : '?');
        return h('td', { class: 'cell edit' }, b);
      }));
  };

  const drawTable = () => {
    const rows = votes.map((v) => {
      if (editing === v.id) return editRow();
      const mine = isAdmin || (isOwn(v) && !closed);
      return h('tr', null,
        h('th', { scope: 'row', class: 'who' },
          h('span', { class: 'who-name' }, v.name, isOwn(v) ? h('span', { class: 'tag' }, 'vous') : null),
          mine ? h('span', { class: 'who-tools' },
            h('button', { type: 'button', class: 'icon-btn', title: 'Modifier', 'aria-label': `Modifier la réponse de ${v.name}`, onclick: () => {
              editing = v.id; form = { name: v.name, choices: { ...v.choices }, comment: v.comment || '' }; drawTable();
            } }, '✎'),
            h('button', { type: 'button', class: 'icon-btn', title: 'Supprimer', 'aria-label': `Supprimer la réponse de ${v.name}`, onclick: (e) => {
              const btn = e.currentTarget;
              if (btn.dataset.armed) { remove(v); return; }
              btn.dataset.armed = '1'; btn.textContent = 'Supprimer ?'; btn.classList.add('armed');
              setTimeout(() => { delete btn.dataset.armed; btn.textContent = '🗑'; btn.classList.remove('armed'); }, 3000);
            } }, '🗑')) : null),
        options.map((o) => choiceCell(v.choices?.[o.id])));
    });
    if (!closed && !editing && canAddRow()) rows.push(editRow());

    // Mention d'aide centrée au-dessus des colonnes d'options
    const legendRow = !closed ? h('tr', { class: 'legend-row' },
      h('th', { class: 'who legend-corner', 'aria-hidden': 'true' }),
      h('th', { colspan: String(options.length), class: 'legend-cell' },
        h('span', { class: 'muted small' }, 'Cliquez sur une case pour changer votre réponse : ',
          h('span', { class: 'legend yes' }, '✓ oui'), allowMaybe ? h('span', { class: 'legend maybe' }, '~ peut-être') : null, h('span', { class: 'legend no' }, '✕ non')))) : null;

    fill(tableBox,
      h('div', { class: 'table-scroll' },
        h('table', { class: 'votes' },
          h('thead', null, legendRow, h('tr', null, h('th', { class: 'who corner', scope: 'col' },
            recap ? h('div', { class: 'recap' }, `Créneaux répétés ${intervalLabel(recap.interval)} ${rangeLabel(recap.from, recap.to)}`,
              recap.excluded?.length ? `, sauf le${recap.excluded.length > 1 ? 's' : ''} ${recap.excluded.map(fmtDateNum).join(', ')}` : '', '.') : null,
            h('div', { class: 'corner-count' }, `${votes.length} participant${votes.length > 1 ? 's' : ''}`)), options.map(headCell))),
          h('tbody', null, rows),
          h('tfoot', null, h('tr', { class: 'total-row' }, h('th', { scope: 'row', class: 'who' }, h('span', { class: 'total-label' }, 'Total'), h('span', { class: 'total-hint' }, 'réponses « oui »')),
            totals.map((t) => h('td', { class: `total ${best > 0 && t.score === best ? 'best' : ''}` },
              h('b', null, t.yes), h('span', { class: 'muted' }, ' ✓'),
              allowMaybe && t.maybe ? h('div', { class: 'small muted' }, `+${t.maybe} ~`) : null)))))),
      !closed && allowComments && (editing || canAddRow()) ? h('label', { class: 'field comment-field' }, h('span', { class: 'field-label' }, 'Commentaire (facultatif)'),
        h('textarea', { rows: 2, maxlength: 1000, value: form.comment, oninput: (e) => { form.comment = e.target.value; } })) : null,
      !closed ? sessionNote() : null);
  };

  // Rappel des règles de modification
  const sessionNote = () => {
    const answered = votes.some(isOwn);
    let text;
    if (isSuper) text = 'Super administrateur : vous pouvez ajouter plusieurs réponses et modifier toutes les réponses.';
    else if (logged) text = answered ? 'Connecté : vous pouvez modifier votre réponse à tout moment avec ✎.' : 'Connecté : votre réponse restera modifiable à tout moment.';
    else text = answered
      ? 'Votre réponse reste modifiable (✎) ou supprimable (🗑) tant que cet onglet est ouvert. Ensuite, elle sera définitive.'
      : 'Sans compte, votre réponse restera modifiable uniquement tant que cet onglet est ouvert, puis elle sera définitive.';
    return h('p', { class: `session-note ${!logged ? 'warn' : ''}` }, h('span', { 'aria-hidden': 'true' }, logged ? '🔓 ' : '⏳ '), text);
  };

  // Meilleur(s) créneau(x)
  const bestOpts = best > 0 ? options.filter((_, i) => totals[i].score === best) : [];
  const recap = poll.settings?.recurrence;

  const comments = allowComments ? votes.filter((v) => v.comment) : [];
  fill(commentsBox, comments.length ? h('section', { class: 'card' },
    h('h2', null, 'Commentaires'),
    h('ul', { class: 'comments' }, comments.map((v) => h('li', null, h('strong', null, v.name), h('p', null, multiline(v.comment)))))) : null);

  mount(...shell(
    h('section', { class: 'poll-head' },
      h('div', { class: 'poll-title-row' },
      h('h1', null, poll.title),
      h('div', { class: 'badges' },
        closed ? h('span', { class: 'badge closed' }, 'Clos') : h('span', { class: 'badge open' }, 'Ouvert'),
        recap ? h('span', { class: 'badge' }, `Récurrent · ${intervalLabel(recap.interval)}`) : null,
        poll.settings?.deadline && !closed ? h('span', { class: 'badge' }, `Réponses jusqu'au ${fmtDateNum(poll.settings.deadline)}`) : null)),
      poll.author ? h('p', { class: 'muted' }, `Proposé par ${poll.author}`) : null,
      poll.description ? h('p', { class: 'desc' }, multiline(poll.description)) : null,
),
    isAdmin ? adminPanel(poll, adminToken, reload) : null,
    bestOpts.length ? h('div', { class: 'best-box' },
      medalIcon(),
      h('span', { class: 'best-label' }, bestOpts.length > 1 ? 'Meilleurs créneaux' : 'Meilleur créneau'),
      h('span', { class: 'best-opts' }, bestOpts.map((o) => optionName(options.indexOf(o))).join(', ')),
      h('span', { class: 'muted' }, ` (${totals[options.indexOf(bestOpts[0])].yes} oui)`)) : null,
    h('section', { class: 'card card-flush' }, tableBox),
    commentsBox,
    !isAdmin ? h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => copy(publicLink(poll.id)) }, 'Copier le lien du sondage'),
      canAdmin ? h('a', { class: 'btn btn-primary', href: adminToken ? `#/admin/${poll.id}/${adminToken}` : `#/admin/${poll.id}` }, 'Administrer') : null) : null,
  ));
  drawTable();
  if (usedPrefill) {
    const input = tableBox.querySelector('.edit-row input');
    if (input) {
      input.scrollIntoView({ block: 'center' });
      input.focus({ preventScroll: true });
    }
    toast('Votre choix est pré-coché : indiquez votre nom, complétez si besoin, puis validez.');
  } else if (prefill && !closed && !canAddRow()) {
    toast('Vous avez déjà répondu à ce sondage dans cette session : modifiez votre réponse avec ✎.', 'err');
  }
}

/* ---------- Invitations par e-mail ---------- */

/** Données de l'invitation (lien générique, sans jeton individuel). */
function invitationFor(poll) {
  return invitationData(poll, { pollUrl: publicLink(poll.id), siteUrl: baseUrl(), logoUrl: new URL('img/logo.png', baseUrl()).href });
}

/** Copie un contenu HTML enrichi (avec sa version texte) dans le presse-papiers. */
async function copyRich(frame, html, text) {
  // 1) Sélection du rendu affiché puis copie, comme un copier-coller manuel : la méthode la plus compatible
  let ok = false;
  try {
    const doc = frame.contentDocument;
    const sel = doc.getSelection();
    const range = doc.createRange();
    range.selectNodeContents(doc.body);
    sel.removeAllRanges(); sel.addRange(range);
    ok = doc.execCommand('copy');
    sel.removeAllRanges();
  } catch { ok = false; }
  // 2) Sinon, presse-papiers moderne (HTML + texte)
  if (!ok && window.ClipboardItem && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([text], { type: 'text/plain' }),
      })]);
      ok = true;
    } catch { ok = false; }
  }
  return ok;
}

const parseEmails = (raw) => [...new Set(String(raw || '').split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
const validEmail = (e) => /^[^@\s<>",;]+@[^@\s<>",;]+\.[a-z]{2,}$/i.test(e) && e.length <= 254;

function showInvitation(poll) {
  const data = invitationFor(poll);
  const html = renderInvitationHtml(data);
  const text = renderInvitationText(data);
  const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };

  // Aperçu isolé dans un cadre (le style de l'e-mail n'interfère pas avec le site)
  const frame = h('iframe', { class: 'invite-frame', title: 'Aperçu de l\'invitation', sandbox: 'allow-same-origin allow-popups allow-popups-to-escape-sandbox' });
  frame.srcdoc = html.replace('<head>', '<head><base target="_blank">');
  const fit = () => { try { frame.style.height = `${frame.contentDocument.documentElement.scrollHeight + 4}px`; } catch { /* ignore */ } };
  frame.addEventListener('load', () => { fit(); setTimeout(fit, 300); });
  const stage = h('div', { class: 'invite-stage' }, frame);
  const setDevice = (mobile, btn) => {
    stage.classList.toggle('mobile', mobile);
    btn.parentElement.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === btn)));
    setTimeout(fit, 50);
  };
  const deviceBtns = h('div', { class: 'seg', role: 'group', 'aria-label': 'Format de l\'aperçu' },
    h('button', { type: 'button', 'aria-pressed': 'true', onclick: (e) => setDevice(false, e.currentTarget) }, 'Ordinateur'),
    h('button', { type: 'button', 'aria-pressed': 'false', onclick: (e) => setDevice(true, e.currentTarget) }, 'Smartphone'));

  const copyBtn = h('button', { type: 'button', class: 'btn btn-primary', onclick: async () => {
    const ok = await copyRich(frame, html, text);
    toast(ok ? 'Invitation copiée : collez-la dans le corps d\'un nouveau message (Ctrl+V)' : 'Copie impossible : sélectionnez l\'aperçu à la souris puis Ctrl+C', ok ? 'ok' : 'err');
  } }, 'Copier l\'invitation');

  // Envoi direct (compte connecté uniquement : l'envoi est rattaché à l'organisateur)
  const logged = !!currentUser();
  const stats = h('p', { class: 'hint invite-stats' });
  const refreshStats = async () => {
    const st = await api.invitationStats(poll.id);
    fill(stats, st && st.sent ? `${st.sent} invitation${st.sent > 1 ? 's' : ''} envoyée${st.sent > 1 ? 's' : ''} · ${st.opened} ouverte${st.opened > 1 ? 's' : ''}` : null);
  };
  const recipients = h('textarea', { rows: 3, placeholder: 'prenom.nom@exemple.fr, autre@exemple.fr', 'aria-label': 'Adresses e-mail des destinataires' });
  const sendBtn = h('button', { type: 'button', class: 'btn btn-grad' }, h('span', null, 'Envoyer les invitations'));
  sendBtn.addEventListener('click', async () => {
    const list = parseEmails(recipients.value);
    if (!list.length) { toast('Indiquez au moins une adresse e-mail', 'err'); recipients.focus(); return; }
    const bad = list.filter((e) => !validEmail(e));
    if (bad.length) { toast(`Adresse invalide : ${bad[0]}`, 'err'); recipients.focus(); return; }
    if (list.length > 50) { toast('50 destinataires au maximum par envoi', 'err'); return; }
    if (!(await confirmDialog({
      title: `Envoyer ${list.length} invitation${list.length > 1 ? 's' : ''} ?`,
      body: h('p', null, 'Chaque destinataire recevra un lien personnel vers ce sondage. Les réponses à l\'e-mail vous parviendront directement.'),
      okLabel: 'Envoyer',
    }))) return;
    sendBtn.disabled = true;
    try {
      const r = await api.sendInvitations(poll.id, list);
      const parts = [`${r.sent} invitation${r.sent > 1 ? 's' : ''} envoyée${r.sent > 1 ? 's' : ''}`];
      if (r.skipped) parts.push(`${r.skipped} déjà invitée${r.skipped > 1 ? 's' : ''} récemment`);
      if (r.failed) parts.push(`${r.failed} en échec`);
      toast(parts.join(' · '), r.failed ? 'err' : 'ok');
      if (!r.failed) recipients.value = '';
      refreshStats();
    } catch (err) { toast(err.message, 'err'); }
    finally { sendBtn.disabled = false; }
  });

  const overlay = h('div', { class: 'modal-overlay', onclick: (e) => { if (e.target === overlay) close(); } },
    h('div', { class: 'modal invite-modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'invite-title' },
      h('div', { class: 'invite-head' },
        h('div', null,
          h('h2', { id: 'invite-title' }, 'Inviter des participants'),
          h('p', { class: 'muted small' }, 'Objet : ', h('strong', null, data.subject))),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Fermer', onclick: close }, '×')),
      h('div', { class: 'invite-body' },
        h('div', { class: 'invite-preview-col' },
          h('div', { class: 'invite-toolbar' }, h('span', { class: 'field-label' }, 'Aperçu'), deviceBtns),
          stage),
        h('div', { class: 'invite-side' },
          h('section', null,
            h('h3', null, 'Partager depuis votre messagerie'),
            h('p', { class: 'hint' }, 'Copiez l\'invitation puis collez-la dans un nouveau message (Gmail, Outlook, Apple Mail, Yahoo…).'),
            h('div', { class: 'stack-sm' },
              copyBtn,
              h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => copy(publicLink(poll.id)) }, 'Copier le lien seul'))),
          h('section', null,
            h('h3', null, 'Envoyer directement'),
            logged ? [
              h('p', { class: 'hint' }, 'Une adresse par ligne ou séparées par des virgules (50 au maximum). Chaque destinataire reçoit un lien personnel.'),
              recipients,
              sendBtn,
              stats,
            ] : h('p', { class: 'hint' }, 'Connectez-vous avec le compte qui a créé ce sondage pour envoyer les invitations depuis Tous Présents.'))))));
  document.body.append(overlay);
  document.addEventListener('keydown', onKey);
  if (logged) refreshStats();
}

/* ---------- Modification des créneaux (administration) ---------- */

/** Reconstitue un brouillon d'édition à partir d'un sondage existant. */
function draftFromPoll(poll) {
  const d = newDraft();
  const rec = poll.settings?.recurrence;
  const opts = poll.options || [];
  const asDates = () => {
    d.mode = 'dates';
    const map = new Map();
    for (const o of opts.filter((x) => x.kind === 'date')) {
      if (!map.has(o.date)) map.set(o.date, []);
      if (o.start || o.end) map.get(o.date).push({ start: o.start, end: o.end });
    }
    d.dates = [...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, times]) => ({ date, times }));
    if (!d.dates.length) d.dates = [{ date: '', times: [] }];
  };
  if (!rec) { asDates(); return d; }
  const props = rec.granularity === 'pattern'
    ? opts.filter((o) => o.kind === 'pattern').map((o) => ({ slots: o.slots.map((x) => ({ ...x })) }))
    : (rec.propositions || []).map((p) => ({ slots: p.slots.map((x) => ({ ...x })) }));
  if (!props.length) { asDates(); return d; }
  d.mode = 'recurring';
  d.rec = { propositions: props, start: rec.from, endMode: 'date', end: rec.to, weeks: 8, interval: rec.interval || 1, excluded: [...(rec.excluded || [])], granularity: rec.granularity };
  return d;
}

const optKey = (o) => (o.kind === 'pattern' ? `p|${JSON.stringify(o.slots.map((x) => [x.dow, x.start, x.end]))}` : `d|${o.date}|${o.start}|${o.end}`);

/** Ajoute des options à la liste existante sans toucher aux options déjà présentes. */
function mergeOptions(existing, added) {
  const seen = new Set(existing.map(optKey));
  let next = existing.reduce((m, o) => Math.max(m, parseInt(String(o.id).replace(/\D/g, ''), 10) || 0), 0) + 1;
  const fresh = [];
  for (const o of added) {
    const k = optKey(o);
    if (seen.has(k)) continue;
    seen.add(k);
    const { id, ...rest } = o;
    fresh.push({ id: `o${next++}`, ...rest });
  }
  const all = [...existing, ...fresh];
  const dates = all.filter((o) => o.kind === 'date').sort((a, b) => (a.date + a.start + a.end).localeCompare(b.date + b.start + b.end));
  const patterns = all.filter((o) => o.kind === 'pattern');
  return { options: [...patterns, ...dates], added: fresh.length };
}

function slotsAdmin(poll, token, reload) {
  const box = h('div', { class: 'slots-admin' });
  const votes = (poll.votes || []).length;
  const rec = poll.settings?.recurrence;
  const isPattern = rec && rec.granularity === 'pattern';

  const save = async (btn, options, settings, okMsg) => {
    btn.disabled = true;
    try {
      await api.adminSetOptions(poll.id, token, options, settings);
      toast(okMsg);
      await reload();
    } catch (err) {
      toast(err.message, 'err');
      btn.disabled = false;
    }
  };

  const closed = () => fill(box,
    h('div', { class: 'slots-admin-bar' },
      h('div', null,
        h('strong', null, 'Créneaux proposés'),
        h('p', { class: 'hint' }, votes
          ? `${votes} participant${votes > 1 ? 's ont' : ' a'} déjà répondu : les créneaux existants sont verrouillés, mais vous pouvez en ajouter${isPattern ? '' : ' ou prolonger la période'}.`
          : 'Personne n\'a encore répondu : vous pouvez tout modifier.')),
      h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => (votes ? openAdd() : openFull()) }, votes ? '+ Ajouter des créneaux' : 'Modifier les créneaux')));

  // Aucun vote : édition complète
  const openFull = () => {
    const d = draftFromPoll(poll);
    const err = h('p', { class: 'error', role: 'alert' });
    const btn = h('button', { type: 'button', class: 'btn btn-primary' }, 'Enregistrer les créneaux');
    btn.addEventListener('click', () => {
      err.textContent = '';
      const { options, error } = buildOptions(d);
      if (error) { err.textContent = error; return; }
      const settings = { ...poll.settings, mode: d.mode, recurrence: recurrenceSettings(d) };
      if (!settings.recurrence) delete settings.recurrence;
      save(btn, options, settings, 'Créneaux mis à jour');
    });
    fill(box, h('div', { class: 'stack slots-edit' },
      h('strong', null, 'Modifier les créneaux'),
      slotsEditor(d), err,
      h('div', { class: 'actions left' }, btn, h('button', { type: 'button', class: 'btn btn-ghost', onclick: closed }, 'Annuler'))));
  };

  // Des votes existent : ajouts uniquement
  const openAdd = () => {
    const err = h('p', { class: 'error', role: 'alert' });
    const btn = h('button', { type: 'button', class: 'btn btn-primary' }, 'Ajouter');
    const preview = h('div', { class: 'preview' });
    const parts = [];
    let compute;

    if (isPattern) {
      // Nouvelles propositions sur la même période
      const d = { mode: 'recurring', rec: { propositions: [{ slots: [{ dow: 3, start: '18:00', end: '20:00' }] }], start: rec.from, endMode: 'date', end: rec.to, interval: rec.interval, excluded: rec.excluded || [], granularity: 'pattern' } };
      const area = h('div');
      const nbExisting = poll.options.filter((o) => o.kind === 'pattern').length;
      const refreshPreview = () => fill(preview, addPreview());
      const refresh = () => { fill(area, recurringEditor(d, refresh, refreshPreview, { onlyPropositions: true, letterOffset: nbExisting })); refreshPreview(); };
      compute = () => {
        const { options, error } = buildOptions(d);
        return error ? { error } : { added: options, settings: poll.settings };
      };
      parts.push(h('p', { class: 'hint' }, `Nouvelles options répétées ${intervalLabel(rec.interval)} ${rangeLabel(rec.from, rec.to)}. La période ne peut plus changer : les participants se sont engagés sur celle-ci.`), area);
      setTimeout(refresh);
    } else {
      // Dates supplémentaires + prolongation de la récurrence (séance par séance)
      const d = { mode: 'dates', dates: [{ date: '', times: [] }] };
      const area = h('div');
      const props = rec?.propositions || [];
      let extendTo = '';
      const refreshPreview = () => fill(preview, addPreview());
      const refresh = () => { fill(area, datesEditor(d, refresh, refreshPreview)); refreshPreview(); };
      compute = () => {
        let added = [];
        const dated = d.dates.filter((x) => x.date);
        if (dated.length) {
          const res = buildOptions({ mode: 'dates', dates: dated });
          if (res.error) return { error: res.error };
          added = res.options;
        }
        let settings = poll.settings;
        if (extendTo) {
          if (extendTo <= rec.to) return { error: 'La nouvelle date de fin doit être après la fin actuelle.' };
          const occ = props.flatMap((p) => occurrences(p.slots, { from: rec.from, to: extendTo }, { interval: rec.interval, excluded: rec.excluded }))
            .filter((x) => x.date > rec.to)
            .map((x) => ({ kind: 'date', date: x.date, start: x.start, end: x.end }));
          added = added.concat(occ);
          settings = { ...poll.settings, recurrence: { ...rec, to: extendTo } };
        }
        if (!added.length) return { error: extendTo ? 'Aucune nouvelle séance dans la période ajoutée.' : 'Ajoutez au moins une date.' };
        return { added, settings };
      };
      if (rec && props.length) {
        parts.push(h('fieldset', { class: 'bounds' },
          h('legend', null, 'Prolonger la récurrence'),
          field(`Nouvelle date de fin (actuellement le ${fmtDateNum(rec.to)})`,
            h('input', { type: 'date', min: rec.to, onchange: (e) => { extendTo = e.target.value; refreshPreview(); } }),
            'Les séances supplémentaires sont ajoutées comme nouvelles colonnes.')));
      }
      parts.push(h('strong', { class: 'small' }, 'Dates supplémentaires'), area);
      setTimeout(refresh);
    }

    const addPreview = () => {
      const res = compute();
      if (res.error) return h('div', { class: 'preview-box warn' }, res.error);
      const { added } = mergeOptions(poll.options, res.added);
      return h('div', { class: 'preview-box' }, h('strong', null, 'Aperçu : '), `${added} nouvelle${added > 1 ? 's' : ''} colonne${added > 1 ? 's' : ''} (les doublons sont ignorés).`);
    };

    btn.addEventListener('click', () => {
      err.textContent = '';
      const res = compute();
      if (res.error) { err.textContent = res.error; return; }
      const merged = mergeOptions(poll.options, res.added);
      if (!merged.added) { err.textContent = 'Ces créneaux existent déjà.'; return; }
      save(btn, merged.options, res.settings, `${merged.added} créneau${merged.added > 1 ? 'x' : ''} ajouté${merged.added > 1 ? 's' : ''}`);
    });

    fill(box, h('div', { class: 'stack slots-edit' },
      h('strong', null, 'Ajouter des créneaux'),
      h('p', { class: 'hint' }, '🔒 Les créneaux existants restent inchangés pour ne pas fausser les réponses déjà saisies.'),
      parts, preview, err,
      h('div', { class: 'actions left' }, btn, h('button', { type: 'button', class: 'btn btn-ghost', onclick: closed }, 'Annuler'))));
  };

  closed();
  return box;
}

/* ---------- Panneau d'administration ---------- */

function adminPanel(poll, token, reload) {
  const st = { title: poll.title, description: poll.description || '', deadline: poll.settings?.deadline || '', closed: !!poll.closed, allowComments: poll.settings?.allowComments !== false };
  const saveBtn = h('button', { type: 'button', class: 'btn btn-primary' }, 'Enregistrer');
  const update = async (patch, okMsg) => {
    try {
      await api.adminUpdatePoll(poll.id, token, {
        title: patch.title ?? st.title, description: patch.description ?? st.description,
        settings: { ...poll.settings, deadline: (patch.deadline ?? st.deadline) || null, allowComments: st.allowComments },
        closed: patch.closed ?? st.closed,
      });
      toast(okMsg);
      await reload();
    } catch (err) { toast(err.message, 'err'); }
  };
  saveBtn.addEventListener('click', () => update({}, 'Sondage mis à jour'));

  const delBtn = h('button', { type: 'button', class: 'btn btn-danger' }, 'Supprimer le sondage');
  delBtn.addEventListener('click', async () => {
    if (!(await confirmDelete({ title: poll.title, votes: (poll.votes || []).length }))) return;
    try {
      await api.adminDeletePoll(poll.id, token);
      toast('Sondage supprimé');
      location.hash = currentUser() ? '#/mes-sondages' : '#/';
    } catch (err) { toast(err.message, 'err'); }
  });

  return h('details', { class: 'card admin', open: true },
    h('summary', null, h('strong', null, 'Administration'), h('span', { class: 'muted small' }, ' · visible uniquement avec votre lien privé')),
    h('div', { class: 'stack' },
      linkBox('Lien à partager', publicLink(poll.id)),
      h('div', { class: 'grid2' },
        field('Titre', h('input', { type: 'text', maxlength: 200, value: st.title, oninput: (e) => { st.title = e.target.value; } })),
        field('Date limite de réponse', h('input', { type: 'date', value: st.deadline, onchange: (e) => { st.deadline = e.target.value; } }))),
      field('Description', h('textarea', { rows: 3, maxlength: 5000, value: st.description, oninput: (e) => { st.description = e.target.value; } })),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: st.allowComments, onchange: (e) => { st.allowComments = e.target.checked; } }), ' Activer les commentaires des participants'),
      slotsAdmin(poll, token, reload),
      h('p', { class: 'hint' }, 'Vous pouvez modifier ou supprimer n\'importe quelle réponse avec les boutons ✎ et 🗑 du tableau.'),
      h('div', { class: 'actions left' },
        saveBtn,
        h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => update({ closed: !st.closed }, st.closed ? 'Sondage rouvert' : 'Sondage clos') }, st.closed ? 'Rouvrir les votes' : 'Clore les votes'),
        h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => showInvitation(poll) }, 'Inviter par e-mail'),
        h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => exportCsv(poll) }, 'Exporter en CSV'),
        delBtn)));
}

function exportCsv(poll) {
  const esc = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
  const label = { yes: 'Oui', maybe: 'Peut-être', no: 'Non' };
  const lines = [['Participant', ...poll.options.map((o, i) => `${optionName(i)} – ${optionText(o)}`), 'Commentaire'].map(esc).join(';')];
  for (const v of poll.votes) {
    lines.push([v.name, ...poll.options.map((o) => label[v.choices?.[o.id]] || ''), v.comment].map(esc).join(';'));
  }
  lines.push(['Total oui', ...poll.options.map((o) => poll.votes.filter((v) => v.choices?.[o.id] === 'yes').length), ''].map(esc).join(';'));
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `tous-presents-${poll.id}.csv` });
  document.body.append(a); a.click(); a.remove();
}

/* ---------- Comptes ---------- */

function afterLogin() {
  const next = sessionStorage.getItem('tp_after_login') || '#/mes-sondages';
  sessionStorage.removeItem('tp_after_login');
  if (location.hash === next) route(); else location.hash = next;
}

function renderLogin() {
  if (currentUser()) { afterLogin(); return; }
  let mode = 'login';
  const box = h('div');
  const draw = () => {
    const email = h('input', { type: 'email', autocomplete: 'email', required: true, maxlength: 200 });
    const pwd = h('input', { type: 'password', autocomplete: mode === 'signup' ? 'new-password' : 'current-password', minlength: 6, required: mode !== 'forgot' });
    const err = h('p', { class: 'error', role: 'alert' });
    const btn = h('button', { type: 'submit', class: 'btn btn-primary btn-lg' },
      mode === 'login' ? 'Se connecter' : mode === 'signup' ? 'Créer mon compte' : 'Recevoir le lien');
    const submit = async (e) => {
      e.preventDefault();
      err.textContent = '';
      const em = email.value.trim();
      if (!em) { err.textContent = 'Indiquez votre adresse e-mail.'; return; }
      if (mode !== 'forgot' && !pwd.value) { err.textContent = 'Indiquez votre mot de passe.'; return; }
      btn.disabled = true;
      try {
        if (mode === 'login') {
          await auth.signIn(em, pwd.value);
          toast('Vous êtes connecté');
          afterLogin();
        } else if (mode === 'signup') {
          if (pwd.value.length < 6) throw new Error('Mot de passe trop court (6 caractères minimum).');
          const res = await auth.signUp(em, pwd.value);
          if (res.confirmed) { toast('Compte créé, vous êtes connecté'); afterLogin(); return; }
          fill(box, h('div', { class: 'stack center' },
            h('div', { class: 'success-icon', 'aria-hidden': 'true' }, '✉'),
            h('h2', null, 'Vérifiez votre boîte mail'),
            h('p', null, `Un lien de confirmation a été envoyé à ${em}. Cliquez dessus pour activer votre compte, puis revenez vous connecter.`),
            h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => { mode = 'login'; draw(); } }, 'Retour à la connexion')));
        } else {
          await auth.resetPassword(em);
          fill(box, h('div', { class: 'stack center' },
            h('div', { class: 'success-icon', 'aria-hidden': 'true' }, '✉'),
            h('h2', null, 'E-mail envoyé'),
            h('p', null, `Si un compte existe pour ${em}, vous allez recevoir un lien pour choisir un nouveau mot de passe.`),
            h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => { mode = 'login'; draw(); } }, 'Retour à la connexion')));
        }
      } catch (ex) {
        err.textContent = ex.message;
        btn.disabled = false;
      }
    };
    const switchTo = (m) => () => { mode = m; draw(); };
    fill(box,
      mode !== 'forgot' ? h('div', { class: 'tabs', role: 'tablist' },
        h('button', { type: 'button', role: 'tab', class: `tab ${mode === 'login' ? 'active' : ''}`, 'aria-selected': String(mode === 'login'), onclick: switchTo('login') }, h('strong', null, 'Se connecter'), h('small', null, 'j\'ai déjà un compte')),
        h('button', { type: 'button', role: 'tab', class: `tab ${mode === 'signup' ? 'active' : ''}`, 'aria-selected': String(mode === 'signup'), onclick: switchTo('signup') }, h('strong', null, 'Créer un compte'), h('small', null, 'gratuit, avec votre e-mail'))) : h('h2', null, 'Mot de passe oublié'),
      h('form', { class: 'stack', onsubmit: submit, novalidate: true },
        field('Adresse e-mail', email),
        mode !== 'forgot' ? field('Mot de passe', pwd, mode === 'signup' ? '6 caractères minimum.' : null) : null,
        err,
        h('div', { class: 'actions left' }, btn,
          mode === 'login' ? h('button', { type: 'button', class: 'btn btn-link', onclick: switchTo('forgot') }, 'Mot de passe oublié ?') : null,
          mode === 'forgot' ? h('button', { type: 'button', class: 'btn btn-link', onclick: switchTo('login') }, 'Retour') : null)));
    email.focus();
  };
  mount(...shell(
    h('section', { class: 'card narrow stack' },
      h('h1', null, 'Votre compte'),
      h('p', { class: 'hint' }, 'Un compte est nécessaire pour créer et administrer des sondages. Pour répondre à un sondage, le lien suffit.'),
      box)));
  draw();
}

function renderNewPassword() {
  if (!currentUser()) { location.hash = '#/connexion'; return; }
  const pwd = h('input', { type: 'password', autocomplete: 'new-password', minlength: 6 });
  const err = h('p', { class: 'error', role: 'alert' });
  const btn = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Enregistrer');
  mount(...shell(h('section', { class: 'card narrow stack' },
    h('h1', null, 'Nouveau mot de passe'),
    h('form', { class: 'stack', novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = '';
      if (pwd.value.length < 6) { err.textContent = 'Mot de passe trop court (6 caractères minimum).'; return; }
      btn.disabled = true;
      try {
        await auth.updatePassword(pwd.value);
        toast('Mot de passe modifié');
        location.hash = '#/mes-sondages';
      } catch (ex) { err.textContent = ex.message; btn.disabled = false; }
    } }, field('Nouveau mot de passe', pwd, '6 caractères minimum.'), err, h('div', { class: 'actions left' }, btn)))));
}

async function handleAuthRedirect() {
  const params = new URLSearchParams(location.hash.replace(/^#\/?/, ''));
  history.replaceState(null, '', location.pathname + location.search);
  if (params.get('error') || params.get('error_description')) {
    const desc = (params.get('error_description') || '').replace(/\+/g, ' ');
    return errorPage('Lien invalide', /expired/i.test(desc) ? 'Ce lien a expiré. Recommencez depuis la page de connexion.' : `Le lien n'a pas pu être utilisé. ${desc}`);
  }
  loading();
  try {
    await auth.fromUrlHash(params);
  } catch (ex) {
    return errorPage('Connexion impossible', ex.message);
  }
  if (params.get('type') === 'recovery') { location.hash = '#/nouveau-mot-de-passe'; return; }
  toast('Adresse confirmée, vous êtes connecté');
  location.hash = '#/mes-sondages';
}

async function renderMyPolls() {
  if (!requireLogin()) return;
  const seq = routeSeq;
  loading();
  let polls;
  let isSuper = false;
  try { [polls, isSuper] = await Promise.all([api.myPolls(), api.isSuper()]); } catch (ex) { return errorPage('Erreur', ex.message); }
  if (seq !== routeSeq) return;
  if (!currentUser()) { requireLogin(); return; }
  mount(...shell(
    h('div', { class: 'page-head' },
      h('div', null, h('h1', null, isSuper ? 'Tous les sondages' : 'Mes sondages'),
        isSuper ? h('p', { class: 'hint' }, 'Compte super administrateur : vous voyez et administrez les sondages de tous les comptes.') : null),
      h('a', { href: '#/nouveau', class: 'btn btn-primary' }, '+ Nouveau sondage')),
    polls.length ? h('section', null,
      h('ul', { class: 'poll-list' }, polls.map((p) => h('li', {
        class: 'poll-card',
        onclick: (e) => { if (!e.target.closest('a, button')) location.hash = `#/s/${p.id}`; },
      },
        h('div', { class: 'poll-list-main' },
          h('a', { href: `#/s/${p.id}`, class: 'poll-list-title', title: 'Ouvrir le sondage' }, h('span', null, p.title), h('span', { class: 'poll-list-arrow', 'aria-hidden': 'true' }, '→')),
          h('span', { class: 'muted small' }, isSuper && !p.mine ? `Par ${p.owner_email || 'compte inconnu'} · ` : '', `Créé le ${fmtDateNum(String(p.created_at).slice(0, 10))} · ${p.votes} réponse${p.votes > 1 ? 's' : ''} · `,
            p.closed ? h('span', { class: 'closed-txt' }, 'clos') : 'ouvert')),
        h('div', { class: 'poll-list-actions' },
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => copy(publicLink(p.id)) }, 'Copier le lien'),
          h('a', { href: `#/admin/${p.id}`, class: 'btn btn-primary btn-sm' }, 'Administrer'),
          h('button', { type: 'button', class: 'icon-btn icon-del', title: 'Supprimer', 'aria-label': `Supprimer le sondage ${p.title}`, onclick: async () => {
            if (!(await confirmDelete({ title: p.title, votes: p.votes }))) return;
            try {
              await api.adminDeletePoll(p.id, '');
              toast('Sondage supprimé');
              renderMyPolls();
            } catch (err) { toast(err.message, 'err'); }
          } }, trashIcon()))))))
      : h('section', { class: 'card center pad' },
        h('p', { class: 'muted' }, 'Vous n\'avez pas encore créé de sondage.'),
        h('a', { href: '#/nouveau', class: 'btn btn-primary' }, 'Créer mon premier sondage')),
  ));
}

/* ---------- Routeur ---------- */

let routeSeq = 0;
let pendingPrefill = null;

function route() {
  routeSeq += 1;
  if (/[#&](access_token|error_description|error)=/.test(location.hash)) return handleAuthRedirect();
  const [path, query] = location.hash.replace(/^#\/?/, '').split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  pendingPrefill = null;
  if (query && parts[0] === 's') {
    // Réponses pré-cochées depuis un e-mail d'invitation : ?o1=oui&o2=non
    const map = { oui: 'yes', non: 'no', peut: 'maybe' };
    const pre = {};
    for (const [k, v] of new URLSearchParams(query)) if (map[v]) pre[k] = map[v];
    if (Object.keys(pre).length) pendingPrefill = pre;
    // Lien d'invitation individuel : vérification et suivi de l'ouverture
    const invite = new URLSearchParams(query).get('i');
    if (invite && parts[1]) api.openInvitation(parts[1], invite);
    // On retire ces paramètres de l'adresse (rechargement, partage du lien)
    history.replaceState(null, '', `#/${path}`);
  }
  window.scrollTo(0, 0);
  if (!parts.length) return renderHome();
  if (parts[0] === 'nouveau') return renderCreate();
  if (parts[0] === 'connexion') return renderLogin();
  if (parts[0] === 'mes-sondages') return renderMyPolls();
  if (parts[0] === 'nouveau-mot-de-passe') return renderNewPassword();
  if (parts[0] === 's' && parts[1]) return renderPoll(parts[1], false, '');
  if (parts[0] === 'admin' && parts[1]) return renderPoll(parts[1], true, parts[2] || '');
  if (parts[0] === 'cree' && parts[1]) return renderCreated(parts[1]);
  return errorPage('Page introuvable', 'Cette adresse ne correspond à rien.');
}

window.addEventListener('hashchange', route);
route();
