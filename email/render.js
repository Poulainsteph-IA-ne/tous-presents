// Rendu de l'e-mail d'invitation, partagé par le site (aperçu, copie) et la fonction d'envoi Supabase.
// Ce fichier est recopié tel quel par build.mjs : pas d'import, uniquement du JavaScript standard.
// La constante TEMPLATE_HTML (MJML compilé) est injectée juste avant ce code.

/** Échappe une valeur dynamique avant insertion dans le HTML. */
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** N'accepte que des liens http(s) : toute autre valeur est neutralisée. */
export function safeUrl(value) {
  try {
    const u = new URL(String(value));
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '#';
  } catch { return '#'; }
}

const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

function fmtDeadline(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(y, m - 1, d)));
}

/** Résumé des dates proposées : « 5 dates » ou « 2 propositions récurrentes · 24 séances ». */
export function datesSummary(options) {
  const list = Array.isArray(options) ? options : [];
  const patterns = list.filter((o) => o && o.kind === 'pattern');
  if (!patterns.length) return plural(list.length, 'date', 'dates');
  const sessions = list.reduce((n, o) => n + (o.kind === 'pattern' ? (Number(o.count) || 0) : 1), 0);
  const head = plural(list.length, 'proposition', 'propositions');
  return sessions ? `${head} · ${plural(sessions, 'séance', 'séances')}` : head;
}

/**
 * Données de l'invitation à partir du sondage.
 * @param {object} poll  sondage ({ title, description, author, options, settings })
 * @param {object} links { pollUrl, siteUrl, logoUrl }
 */
export function invitationData(poll, links) {
  const organizer = String(poll.author || '').trim() || "L'organisateur";
  const title = String(poll.title || '').trim() || 'Sondage';
  return {
    organizer,
    title,
    description: String(poll.description || '').trim(),
    datesSummary: datesSummary(poll.options),
    deadline: fmtDeadline(poll.settings && poll.settings.deadline) || 'Pas de date limite',
    pollUrl: safeUrl(links.pollUrl),
    siteUrl: safeUrl(links.siteUrl),
    logoUrl: safeUrl(links.logoUrl),
    subject: `Invitation : ${title}`,
    preheader: `${organizer} vous invite à indiquer vos disponibilités.`,
  };
}

/** Version HTML : chaque valeur est échappée avant insertion. */
export function renderInvitationHtml(data) {
  let html = TEMPLATE_HTML;
  if (!data.description) html = html.replace(/<!--#description-->[\s\S]*?<!--\/description-->/g, '');
  return html.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    const v = escapeHtml(data[key]);
    return key === 'description' ? v.replace(/\r?\n/g, '<br>') : v;
  });
}

/** Version texte alternative (multipart/alternative). */
export function renderInvitationText(data) {
  return [
    `${data.organizer} vous invite à indiquer vos disponibilités pour :`,
    data.title,
    '',
    ...(data.description ? [data.description, ''] : []),
    `Dates proposées : ${data.datesSummary}`,
    `Réponse souhaitée avant le : ${data.deadline}`,
    '',
    'Renseigner mes disponibilités :',
    data.pollUrl,
    '',
    'Aucune inscription n\'est nécessaire : indiquez simplement votre nom et cochez vos disponibilités.',
    '',
    '--',
    'Envoyé avec Tous Présents',
    data.siteUrl,
  ].join('\n');
}
